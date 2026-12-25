'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { useToast } from '@/hooks/use-toast';
import { useBusiness } from '@/hooks/use-business';
import { BusinessParentPartnerSelect } from './business-parent-partner-select';
import { LinkRewardSettingsDialog } from './link-reward-settings-dialog';
import { formatRewardSetting, type RewardSlots } from '@/lib/reward-slots';
import type { CompanyShare } from '@/lib/company-share';

// ============================================
// 型定義
// ============================================

interface PartnerBusinessLink {
  id: number;
  partnerId: number;
  businessId: number;
  businessName: string;
  businessCode: string;
  linkStatus: string;
  rewardSlots: RewardSlots | null;
  businessDefaultRewardSlots: RewardSlots;
  // 自社受取率（メーカー → 自社）。値を持てるのは1次代理店のリンクのみ
  companyShareSlots: CompanyShare | null;
  businessDefaultCompanyShare: CompanyShare;
  companyShareIsEditable: boolean;
  effectiveCompanyShare: CompanyShare;
  companyShareGroupPartnerId: number | null;
  companyShareGroupPartnerName: string | null;
  paymentTiming: string | null;
  closingDay: number | null;
  contactPerson: string | null;
  linkCustomData: Record<string, unknown>;
  /** 案件の基本の値（基本の報酬の型など）。対象の項目がある事業のリンクだけ中身が入る */
  projectDefaultFields: { key: string; label: string; options: string[]; value: string | null }[];
  businessTier: string | null;
  businessTierNumber: string | null;
  businessParentId: number | null;
  businessParentName: string | null;
  businessParentCode: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================
// Props
// ============================================

interface Props {
  entityId: number;
}

// ============================================
// ヘルパー
// ============================================

/** 「未設定」の選択肢の値（Radix の SelectItem は空文字を値にできない） */
const UNSET_DEFAULT = '__unset__';

const REWARD_SLOT_LABELS: Record<'shot' | 'stock', Record<'direct' | 'indirect', string>> = {
  shot: { direct: 'ショット直', indirect: 'ショット上位代理店' },
  stock: { direct: 'ストック直', indirect: 'ストック上位代理店' },
};

/**
 * テーブル表示用に手数料設定を短く要約する。
 * リンク自身の上書きが無いスロットは、事業デフォルトに実際に値があるかを見て
 * 「デフォルトを継承した実効値」と「本当に何も設定が無い」を区別する
 * （事業デフォルトが未設定なのに「デフォルトを使用」と表示すると誤解を招くため）。
 */
function summarizeRewardSlots(linkSlots: RewardSlots | null, businessDefaults: RewardSlots): string {
  const parts: string[] = [];
  for (const kind of ['shot', 'stock'] as const) {
    for (const side of ['direct', 'indirect'] as const) {
      const override = linkSlots?.[kind]?.[side];
      const fallback = businessDefaults[kind]?.[side];
      const label = REWARD_SLOT_LABELS[kind][side];
      if (override) {
        parts.push(`${label}:${formatRewardSetting(override)}`);
      } else if (fallback) {
        parts.push(`${label}:${formatRewardSetting(fallback)}（デフォルト）`);
      }
    }
  }
  return parts.length > 0 ? parts.join(', ') : '未設定';
}

// ============================================
// コンポーネント
// ============================================

export function PartnerBusinessLinksTab({ entityId }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { businesses } = useBusiness();

  const [selectedBusinessId, setSelectedBusinessId] = useState<string>('');
  const [deletingLinkId, setDeletingLinkId] = useState<number | null>(null);
  const [editingField, setEditingField] = useState<{
    linkId: number;
    field: 'contactPerson';
  } | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [rewardDialogLinkId, setRewardDialogLinkId] = useState<number | null>(null);

  // 事業リンク一覧取得
  const { data: links = [], isLoading } = useQuery<PartnerBusinessLink[]>({
    queryKey: ['partner-business-links', entityId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/partners/${entityId}/business-links`);
      if (!res.ok) throw new Error('事業リンクの取得に失敗しました');
      const json = await res.json();
      return json.data;
    },
  });

  // 紐付け済みの事業IDセット
  const linkedBusinessIds = new Set(links.map((l) => l.businessId));

  // 未紐付けの事業のみ選択肢に表示
  const availableBusinesses = businesses.filter((b) => !linkedBusinessIds.has(b.id));

  // 事業リンク追加
  const createMutation = useMutation({
    mutationFn: async (businessId: number) => {
      const res = await fetch(`/api/v1/partners/${entityId}/business-links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId, linkStatus: 'active' }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error?.message ?? '事業の紐付けに失敗しました');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['partner-business-links', entityId] });
      toast({ message: '事業を紐付けました', type: 'success' });
      setSelectedBusinessId('');
    },
    onError: (err: Error) => {
      toast({ message: err.message, type: 'error' });
    },
  });

  // ステータス変更 / フィールド更新
  const updateMutation = useMutation({
    mutationFn: async ({
      linkId,
      data,
    }: {
      linkId: number;
      data: Record<string, unknown>;
    }) => {
      const res = await fetch(`/api/v1/partners/${entityId}/business-links/${linkId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error?.message ?? '更新に失敗しました');
      }
      return res.json();
    },
    onSuccess: (json: { data?: { reappliedProjects?: number } }) => {
      queryClient.invalidateQueries({ queryKey: ['partner-business-links', entityId] });
      setEditingField(null);
      // 基本の値を変えると未確定の案件が合わせ直され、一覧・詳細の
      // 「代理店の基本どおり／未設定」の表示も変わる。案件側のキャッシュも捨てる
      queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[0] === 'project' || q.queryKey[0] === 'projects',
      });
      const reapplied = json.data?.reappliedProjects ?? 0;
      if (reapplied > 0) {
        toast({ message: `未確定の案件 ${reapplied} 件を新しい基本に合わせました`, type: 'success' });
      }
    },
    onError: (err: Error) => {
      toast({ message: err.message, type: 'error' });
    },
  });

  // 事業リンク解除
  const deleteMutation = useMutation({
    mutationFn: async (linkId: number) => {
      const res = await fetch(`/api/v1/partners/${entityId}/business-links/${linkId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('事業リンクの解除に失敗しました');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['partner-business-links', entityId] });
      toast({ message: '事業リンクを解除しました', type: 'success' });
      setDeletingLinkId(null);
    },
    onError: (err: Error) => {
      toast({ message: err.message, type: 'error' });
      setDeletingLinkId(null);
    },
  });

  const handleAddLink = () => {
    if (!selectedBusinessId) return;
    createMutation.mutate(parseInt(selectedBusinessId, 10));
  };

  const startEditing = (
    linkId: number,
    field: 'contactPerson',
    currentValue: string | number | null,
  ) => {
    setEditingField({ linkId, field });
    setEditValue(currentValue != null ? String(currentValue) : '');
  };

  const commitEdit = () => {
    if (!editingField) return;
    const { linkId } = editingField;
    updateMutation.mutate({ linkId, data: { contactPerson: editValue || null } });
  };

  // 手数料設定ダイアログの保存（4スロット + 支払いタイミング特例を一括更新）
  const handleSaveRewardSettings = (
    linkId: number,
    data: {
      rewardSlots: RewardSlots;
      companyShareSlots?: CompanyShare | null;
      paymentTiming: string | null;
      closingDay: number | null;
    },
  ) => {
    updateMutation.mutate(
      { linkId, data },
      { onSuccess: () => setRewardDialogLinkId(null) },
    );
  };

  // 事業別親代理店を選択 → 階層を自動判定（API側）
  const handleSelectParent = (link: PartnerBusinessLink, parentId: number) => {
    updateMutation.mutate({
      linkId: link.id,
      data: { businessParentId: parentId },
    });
  };

  // 1次代理店（親なし）として設定
  const handleSetAsPrimary = (link: PartnerBusinessLink) => {
    updateMutation.mutate({
      linkId: link.id,
      data: { businessTier: '1次代理店', businessParentId: null },
    });
  };

  // 階層設定をクリア（未設定に戻す）
  const handleClearHierarchy = (link: PartnerBusinessLink) => {
    updateMutation.mutate({
      linkId: link.id,
      data: { businessTier: null, businessParentId: null },
    });
  };

  // 「基本の報酬の型」の列は、対象の項目を持つ事業が紐付いているときだけ出す
  const defaultFieldLabels = Array.from(
    new Set(links.flatMap((l) => l.projectDefaultFields ?? []).map((f) => f.label)),
  );

  if (isLoading) return <LoadingSpinner />;

  return (
    <div className="space-y-4">
      {/* 事業紐付け追加エリア */}
      {availableBusinesses.length > 0 && (
        <div className="flex items-center gap-2">
          <Select value={selectedBusinessId} onValueChange={setSelectedBusinessId}>
            <SelectTrigger className="w-[200px]">
              <SelectValue placeholder="事業を選択..." />
            </SelectTrigger>
            <SelectContent>
              {availableBusinesses.map((b) => (
                <SelectItem key={b.id} value={String(b.id)}>
                  {b.businessName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            onClick={handleAddLink}
            disabled={!selectedBusinessId || createMutation.isPending}
          >
            <Plus className="mr-1 h-4 w-4" />
            {createMutation.isPending ? '追加中...' : '事業を紐付け'}
          </Button>
        </div>
      )}

      {/* 事業リンクテーブル */}
      {links.length === 0 ? (
        <EmptyState
          title="紐付いている事業がありません"
          description="上のセレクトボックスから事業を選択して紐付けてください。"
        />
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>事業名</TableHead>
                <TableHead>事業コード</TableHead>
                <TableHead>ステータス</TableHead>
                {defaultFieldLabels.length > 0 && (
                  <TableHead>{defaultFieldLabels.map((l) => `基本の${l}`).join('・')}</TableHead>
                )}
                <TableHead>手数料設定</TableHead>
                <TableHead>担当者/窓口</TableHead>
                <TableHead>事業別親代理店</TableHead>
                <TableHead>事業別階層</TableHead>
                <TableHead>事業別階層番号</TableHead>
                <TableHead>紐付け日</TableHead>
                <TableHead className="w-[80px]">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {links.map((link) => (
                <TableRow key={link.id}>
                  <TableCell className="font-medium">{link.businessName}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {link.businessCode}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={link.linkStatus}
                      onValueChange={(val) =>
                        updateMutation.mutate({ linkId: link.id, data: { linkStatus: val } })
                      }
                    >
                      <SelectTrigger className="w-[110px] h-7 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">
                          <Badge variant="default" className="text-xs">有効</Badge>
                        </SelectItem>
                        <SelectItem value="inactive">
                          <Badge variant="secondary" className="text-xs">無効</Badge>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>

                  {/* 案件の基本の値（基本の報酬の型など）。案件を作るときの初期値になる */}
                  {defaultFieldLabels.length > 0 && (
                    <TableCell>
                      {(link.projectDefaultFields ?? []).length === 0 ? (
                        <span className="text-sm text-muted-foreground">-</span>
                      ) : (
                        <div className="space-y-1">
                          {link.projectDefaultFields.map((f) => (
                            <Select
                              key={f.key}
                              value={f.value ?? UNSET_DEFAULT}
                              onValueChange={(val) =>
                                updateMutation.mutate({
                                  linkId: link.id,
                                  data: { projectDefaults: { [f.key]: val === UNSET_DEFAULT ? null : val } },
                                })
                              }
                            >
                              <SelectTrigger className="w-[150px] h-7 text-xs" aria-label={`基本の${f.label}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={UNSET_DEFAULT}>未設定</SelectItem>
                                {f.options.map((opt) => (
                                  <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ))}
                        </div>
                      )}
                    </TableCell>
                  )}

                  {/* 手数料設定（ショット/ストック×直/上位代理店 の4スロット + 支払いタイミング特例） */}
                  <TableCell>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs font-normal justify-start max-w-full"
                      onClick={() => setRewardDialogLinkId(link.id)}
                    >
                      <Pencil className="mr-1.5 h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {summarizeRewardSlots(link.rewardSlots, link.businessDefaultRewardSlots)}
                      </span>
                    </Button>
                  </TableCell>

                  {/* 担当者/窓口 */}
                  <TableCell>
                    {editingField?.linkId === link.id && editingField.field === 'contactPerson' ? (
                      <Input
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onBlur={commitEdit}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitEdit();
                          if (e.key === 'Escape') setEditingField(null);
                        }}
                        className="h-7 w-[140px] text-sm"
                        autoFocus
                      />
                    ) : (
                      <button
                        className="text-sm hover:underline cursor-pointer text-left"
                        onClick={() => startEditing(link.id, 'contactPerson', link.contactPerson)}
                      >
                        {link.contactPerson || '-'}
                      </button>
                    )}
                  </TableCell>

                  {/* 事業別親代理店（メインの操作列） */}
                  <TableCell>
                    <BusinessParentPartnerSelect
                      businessId={link.businessId}
                      excludePartnerId={entityId}
                      value={link.businessParentId}
                      valueName={link.businessParentName}
                      valueCode={link.businessParentCode}
                      currentTier={link.businessTier}
                      onSelectParent={(parentId) => handleSelectParent(link, parentId)}
                      onSetAsPrimary={() => handleSetAsPrimary(link)}
                      onClear={() => handleClearHierarchy(link)}
                    />
                  </TableCell>

                  {/* 事業別階層（読み取り専用・自動判定） */}
                  <TableCell>
                    {link.businessTier ? (
                      <Badge variant="outline" className="text-xs">
                        {link.businessTier}
                      </Badge>
                    ) : (
                      <span className="text-sm text-muted-foreground">-</span>
                    )}
                  </TableCell>

                  {/* 事業別階層番号（読み取り専用・自動生成） */}
                  <TableCell>
                    {link.businessTierNumber ? (
                      <Badge variant="outline" className="font-mono text-xs">
                        {link.businessTierNumber}
                      </Badge>
                    ) : (
                      <span className="text-sm text-muted-foreground">-</span>
                    )}
                  </TableCell>

                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(link.createdAt).toLocaleDateString('ja-JP')}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:text-destructive"
                      onClick={() => setDeletingLinkId(link.id)}
                      aria-label="削除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* 解除確認モーダル */}
      <ConfirmModal
        open={deletingLinkId !== null}
        onOpenChange={(open) => !open && setDeletingLinkId(null)}
        title="事業リンクを解除しますか？"
        description="この操作は元に戻せません。事業別の階層情報も削除されます。"
        confirmLabel="解除する"
        variant="destructive"
        onConfirm={() => {
          if (deletingLinkId !== null) {
            deleteMutation.mutate(deletingLinkId);
          }
        }}
        isLoading={deleteMutation.isPending}
      />

      {/* 手数料設定ダイアログ */}
      {(() => {
        const editingLink = links.find((l) => l.id === rewardDialogLinkId);
        if (!editingLink) return null;
        return (
          <LinkRewardSettingsDialog
            open={rewardDialogLinkId !== null}
            onOpenChange={(open) => !open && setRewardDialogLinkId(null)}
            linkId={editingLink.id}
            businessName={editingLink.businessName}
            businessDefaults={editingLink.businessDefaultRewardSlots}
            currentSlots={editingLink.rewardSlots}
            currentPaymentTiming={editingLink.paymentTiming}
            currentClosingDay={editingLink.closingDay}
            companyShareIsEditable={editingLink.companyShareIsEditable}
            currentCompanyShare={editingLink.companyShareSlots}
            businessDefaultCompanyShare={editingLink.businessDefaultCompanyShare}
            effectiveCompanyShare={editingLink.effectiveCompanyShare}
            companyShareGroupPartnerName={editingLink.companyShareGroupPartnerName}
            onSave={(data) => handleSaveRewardSettings(editingLink.id, data)}
            isSaving={updateMutation.isPending}
          />
        );
      })()}
    </div>
  );
}
