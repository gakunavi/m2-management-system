import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSession } from 'next-auth';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { handleApiError, ApiError } from '@/lib/error-handler';
import {
  serializeRewardLinkFields,
  rewardLinkInputSchema,
  rewardLinkUpdateData,
  validateCompanyShareTier,
} from '@/lib/reward-link-serializer';
import {
  generateBusinessTierNumber,
  validateBusinessTierHierarchy,
  detectBusinessCircularReference,
  recalculateBusinessDescendantTierNumbers,
  clearBusinessHierarchyDescendants,
} from '@/lib/business-partner-hierarchy';
import {
  mergePartnerProjectDefaults,
  projectFieldsOf,
  serializePartnerProjectDefaults,
} from '@/lib/partner-project-defaults';
import { reapplyPartnerDefaultsToProjects } from '@/lib/derived-fields';

// ============================================
// PATCH /api/v1/partners/:id/business-links/:linkId
// ============================================

const updateLinkSchema = z.object({
  linkStatus: z.string().max(20).optional(),
  ...rewardLinkInputSchema,
  contactPerson: z.string().max(100).nullable().optional(),
  linkCustomData: z.record(z.unknown()).optional(),
  // 案件の基本の値（基本の報酬の型など）。キーは案件項目のキー、null は未設定
  projectDefaults: z.record(z.string().max(200).nullable()).optional(),
  businessTier: z.string().max(50).nullable().optional(),
  businessParentId: z.number().int().positive().nullable().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; linkId: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) throw ApiError.unauthorized();

    const user = session.user as { id: number; role: string };
    if (!['admin', 'staff'].includes(user.role)) throw ApiError.forbidden();

    const { id, linkId } = await params;
    const partnerId = parseInt(id, 10);
    const linkIdNum = parseInt(linkId, 10);
    if (isNaN(partnerId) || isNaN(linkIdNum)) throw ApiError.notFound('事業リンクが見つかりません');

    const existing = await prisma.partnerBusinessLink.findFirst({
      where: { id: linkIdNum, partnerId },
      include: { partner: { select: { partnerCode: true } } },
    });
    if (!existing) throw ApiError.notFound('事業リンクが見つかりません');

    const body = await request.json();
    const data = updateLinkSchema.parse(body);

    // 案件の基本の値は link_custom_data に入れる。同じ保存で linkCustomData も送られて
    // きたときは、そちらを土台にして基本の値を重ねる
    let linkCustomDataUpdate: Record<string, unknown> | undefined = data.linkCustomData;
    let projectDefaultsChanged = false;
    let projectFields: ReturnType<typeof projectFieldsOf> = [];
    if (data.projectDefaults !== undefined) {
      const business = await prisma.business.findUnique({
        where: { id: existing.businessId },
        select: { businessConfig: true },
      });
      projectFields = projectFieldsOf(business?.businessConfig);
      const merged = mergePartnerProjectDefaults(
        projectFields,
        data.linkCustomData ?? existing.linkCustomData,
        data.projectDefaults,
      );
      if (!merged.ok) throw ApiError.badRequest(merged.message);
      linkCustomDataUpdate = merged.linkCustomData;
      projectDefaultsChanged = merged.changed;
    }

    // 階層変更の有無を判定
    const tierChanged = data.businessTier !== undefined;
    const parentChanged = data.businessParentId !== undefined;

    // 自社受取率は1次代理店にのみ保存できる。階層を同時に変更する場合は
    // 変更後の階層で判定する（2次へ降格しながら受取率を入れる、を防ぐ）
    const tierAfterUpdate = {
      businessTier: tierChanged ? data.businessTier ?? null : existing.businessTier,
      businessParentId: parentChanged ? data.businessParentId ?? null : existing.businessParentId,
    };
    const companyShareTierError = validateCompanyShareTier(data.companyShareSlots, tierAfterUpdate);
    if (companyShareTierError) throw ApiError.badRequest(companyShareTierError);

    if (tierChanged || parentChanged) {
      // 階層変更はトランザクション内で処理
      let newTier = tierChanged ? data.businessTier ?? null : existing.businessTier;
      let newParentId = parentChanged ? data.businessParentId ?? null : existing.businessParentId;

      // 自己参照チェック（自分自身を親に設定できない）
      if (newParentId === partnerId) {
        throw ApiError.badRequest('自分自身を親代理店に設定することはできません');
      }

      // 1次代理店は親を持てない
      if (newTier === '1次代理店') {
        newParentId = null;
      }

      await prisma.$transaction(async (tx) => {
        // 親代理店が指定された場合、階層を自動判定（N次対応）
        if (newParentId) {
          const parentLink = await tx.partnerBusinessLink.findFirst({
            where: { businessId: existing.businessId, partnerId: newParentId },
            include: { partner: { select: { partnerCode: true } } },
          });
          if (!parentLink) {
            throw ApiError.badRequest('指定された親代理店はこの事業にリンクされていません');
          }

          let parentTier = parentLink.businessTier;

          // 親が階層未設定の場合、自動的に1次代理店に昇格
          if (!parentTier) {
            const parentTierNumber = await generateBusinessTierNumber(
              tx, existing.businessId, '1次代理店', null, parentLink.partner.partnerCode,
            );
            await tx.partnerBusinessLink.update({
              where: { id: parentLink.id },
              data: {
                businessTier: '1次代理店',
                businessTierNumber: parentTierNumber,
                businessParentId: null,
              },
            });
            parentTier = '1次代理店';
          }

          const parentMatch = parentTier.match(/^(\d+)次代理店$/);
          if (!parentMatch) {
            throw ApiError.badRequest('親代理店の階層ラベルが不正です');
          }
          const parentDepth = parseInt(parentMatch[1], 10);
          newTier = `${parentDepth + 1}次代理店`;
        }

        // バリデーション
        const tierError = await validateBusinessTierHierarchy(tx, existing.businessId, newTier, newParentId);
        if (tierError) throw ApiError.badRequest(tierError);

        // 循環参照チェック
        if (newParentId) {
          const isCircular = await detectBusinessCircularReference(tx, existing.businessId, partnerId, newParentId);
          if (isCircular) throw ApiError.badRequest('循環参照が検出されました');
        }

        // 階層番号生成
        const businessTierNumber = await generateBusinessTierNumber(tx, existing.businessId, newTier, newParentId, existing.partner.partnerCode);

        // 更新
        await tx.partnerBusinessLink.update({
          where: { id: linkIdNum },
          data: {
            ...(data.linkStatus !== undefined ? { linkStatus: data.linkStatus } : {}),
            ...rewardLinkUpdateData(data),
            ...(data.contactPerson !== undefined ? { contactPerson: data.contactPerson } : {}),
            ...(linkCustomDataUpdate !== undefined ? { linkCustomData: linkCustomDataUpdate as Prisma.InputJsonValue } : {}),
            // 1次代理店から降格したら受取率を消す。降格後は参照されない値なので、
            // 残すと「設定は見えているのに効いていない」状態が残り続ける
            ...(newParentId != null ? { companyShareSlots: Prisma.DbNull } : {}),
            businessTier: newTier,
            businessTierNumber,
            businessParentId: newParentId,
          },
        });

        // 子孫の階層番号を再計算
        await recalculateBusinessDescendantTierNumbers(tx, existing.businessId, partnerId);
      });
    } else {
      // 階層以外のフィールドのみ更新
      await prisma.partnerBusinessLink.update({
        where: { id: linkIdNum },
        data: {
          ...(data.linkStatus !== undefined ? { linkStatus: data.linkStatus } : {}),
          ...rewardLinkUpdateData(data),
          ...(data.contactPerson !== undefined ? { contactPerson: data.contactPerson } : {}),
          ...(linkCustomDataUpdate !== undefined ? { linkCustomData: linkCustomDataUpdate as Prisma.InputJsonValue } : {}),
        },
      });
    }

    // 基本の値を変えたら、この代理店の未確定の案件を合わせ直す
    // （「この案件だけの設定」の案件と確定済みの案件は動かさない）
    const reappliedProjects = projectDefaultsChanged
      ? await reapplyPartnerDefaultsToProjects(
          prisma,
          existing.businessId,
          partnerId,
          projectFields,
          linkCustomDataUpdate ?? null,
        )
      : 0;

    const updated = await prisma.partnerBusinessLink.findUnique({
      where: { id: linkIdNum },
      include: {
        business: { select: { businessName: true, businessCode: true, businessConfig: true } },
        businessParent: { select: { id: true, partnerCode: true, partnerName: true } },
      },
    });

    return NextResponse.json({
      success: true,
      data: {
        id: updated!.id,
        partnerId: updated!.partnerId,
        businessId: updated!.businessId,
        businessName: updated!.business.businessName,
        businessCode: updated!.business.businessCode,
        linkStatus: updated!.linkStatus,
        ...serializeRewardLinkFields(updated!),
        contactPerson: updated!.contactPerson,
        linkCustomData: updated!.linkCustomData,
        projectDefaultFields: serializePartnerProjectDefaults(
          projectFieldsOf(updated!.business.businessConfig),
          updated!.linkCustomData,
        ),
        reappliedProjects,
        businessTier: updated!.businessTier,
        businessTierNumber: updated!.businessTierNumber,
        businessParentId: updated!.businessParentId,
        businessParentName: updated!.businessParent?.partnerName ?? null,
        businessParentCode: updated!.businessParent?.partnerCode ?? null,
        createdAt: updated!.createdAt.toISOString(),
        updatedAt: updated!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

// ============================================
// DELETE /api/v1/partners/:id/business-links/:linkId
// ============================================

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; linkId: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) throw ApiError.unauthorized();

    const user = session.user as { id: number; role: string };
    if (!['admin', 'staff'].includes(user.role)) throw ApiError.forbidden();

    const { id, linkId } = await params;
    const partnerId = parseInt(id, 10);
    const linkIdNum = parseInt(linkId, 10);
    if (isNaN(partnerId) || isNaN(linkIdNum)) throw ApiError.notFound('事業リンクが見つかりません');

    const existing = await prisma.partnerBusinessLink.findFirst({
      where: { id: linkIdNum, partnerId },
    });
    if (!existing) throw ApiError.notFound('事業リンクが見つかりません');

    // トランザクション内で子孫クリーンアップ + 削除
    await prisma.$transaction(async (tx) => {
      await clearBusinessHierarchyDescendants(tx, existing.businessId, partnerId);
      await tx.partnerBusinessLink.delete({ where: { id: linkIdNum } });
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error);
  }
}
