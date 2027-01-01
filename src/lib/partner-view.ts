// ============================================
// 代理店ユーザーに見せる範囲（ここ1か所で決める）
// ============================================
//
// 事業の設定（businessConfig）には、自社受取の率・取扱高・代理店に出さない項目の定義が
// 入っている。代理店ユーザーに返す口は、設定をそのまま返さず必ずここを通すこと。
//
// - 事業そのもの: 事業の切り替えに要る id・コード・名前だけ（toPartnerBusiness）。
//   設定から見せないものを「削る」のではなく、見せるものを「選ぶ」。設定にキーが増えても漏れない
// - KPI: 代理店に出さない項目を集計元にする KPI は、定義も集計値も出さない
// - 案件カスタム項目: 絞り込み・並び替えも、見せる項目だけ受け付ける。
//   値を返さなくても、絞り込みの件数や並び順から値を当てられるため

import { getKpiDefinitions } from '@/lib/revenue-helpers';
import type { KpiDefinition, PartnerKpiDefinition } from '@/types/dashboard';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

/** 案件カスタム項目の並び替えキーの接頭辞（ポータルの一覧が送る形） */
const CUSTOM_SORT_PREFIX = 'customData_';

export interface PartnerBusiness {
  id: number;
  businessCode: string;
  businessName: string;
}

/** 代理店ユーザーに返す事業 */
export function toPartnerBusiness(business: PartnerBusiness): PartnerBusiness {
  return {
    id: business.id,
    businessCode: business.businessCode,
    businessName: business.businessName,
  };
}

function projectFieldsOf(businessConfig: unknown): ProjectFieldDefinition[] {
  const config = businessConfig as { projectFields?: ProjectFieldDefinition[] } | null;
  return config?.projectFields ?? [];
}

/** 代理店に見せる案件項目のキー。印（visibleToPartner）が無い項目は見せない */
export function getPartnerVisibleFieldKeys(businessConfig: unknown): Set<string> {
  return new Set(
    projectFieldsOf(businessConfig)
      .filter((f) => f.visibleToPartner)
      .map((f) => f.key),
  );
}

/** 案件項目として定義されていて、代理店に見せない項目か（定義に無いキーは false） */
export function isHiddenFromPartner(businessConfig: unknown, fieldKey: string): boolean {
  const field = projectFieldsOf(businessConfig).find((f) => f.key === fieldKey);
  return field != null && !field.visibleToPartner;
}

/** 代理店に見せる KPI。代理店に出さない項目を集計元にするものを除く */
export function getPartnerKpiDefinitions(businessConfig: unknown): KpiDefinition[] {
  return getKpiDefinitions(businessConfig).filter(
    (k) => !k.sourceField || !isHiddenFromPartner(businessConfig, k.sourceField),
  );
}

/** 指定した KPI（指定が無ければ主 KPI）。代理店に見せないものを指定されたら null */
export function resolvePartnerKpiDefinition(
  businessConfig: unknown,
  kpiKey: string | null,
): KpiDefinition | null {
  const definitions = getPartnerKpiDefinitions(businessConfig);
  if (kpiKey) return definitions.find((k) => k.key === kpiKey) ?? null;
  return definitions.find((k) => k.isPrimary) ?? definitions[0] ?? null;
}

/** 応答に載せる KPI 定義。画面が使う項目だけ（集計元・対象ステータス・月の項目は出さない） */
export function toPartnerKpiDefinition(kpi: KpiDefinition): PartnerKpiDefinition {
  return {
    key: kpi.key,
    label: kpi.label,
    unit: kpi.unit,
    isPrimary: kpi.isPrimary,
    sortOrder: kpi.sortOrder,
    ...(kpi.cardLabel && { cardLabel: kpi.cardLabel }),
  };
}

/** 案件カスタム項目の値を、見せる項目だけにする */
export function pickPartnerVisibleData(
  customData: unknown,
  visibleKeys: ReadonlySet<string>,
): Record<string, unknown> {
  const data = (customData ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(data).filter(([key]) => visibleKeys.has(key)));
}

/** 並び替えキーが指す案件カスタム項目が、代理店に見せる項目か */
export function isPartnerSortableCustomField(
  sortBy: string,
  visibleKeys: ReadonlySet<string>,
): boolean {
  return (
    sortBy.startsWith(CUSTOM_SORT_PREFIX) && visibleKeys.has(sortBy.slice(CUSTOM_SORT_PREFIX.length))
  );
}
