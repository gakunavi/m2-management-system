import type { KpiDefinition } from '@/types/dashboard';

/** 人がタブで選んだ KPI。どの事業で選んだものかを一緒に持つ */
export interface KpiSelection {
  businessId: number;
  key: string;
}

/**
 * ダッシュボードでいま表示する KPI のキーを決める。
 *
 * 人が選んだ KPI は「その事業で選んだもの」である間だけ効く。事業を切り替えたら、
 * 切り替え先の主 KPI（isPrimary。無ければ先頭）にする。前の事業のキーを持ち越すと、
 * 切り替え先に同じキーが無いときにタブがどれも選ばれず、カード・グラフ・パイプラインが
 * 既定の見出し（「売上」）とデータなしになる。
 *
 * KPI 定義がまだ読み込めていない・1つも無い事業では空文字を返す。
 */
export function resolveSelectedKpiKey(
  definitions: Pick<KpiDefinition, 'key' | 'isPrimary'>[],
  selection: KpiSelection | null,
  businessId: number,
): string {
  if (definitions.length === 0) return '';
  if (
    selection &&
    selection.businessId === businessId &&
    definitions.some((k) => k.key === selection.key)
  ) {
    return selection.key;
  }
  return (definitions.find((k) => k.isPrimary) ?? definitions[0]).key;
}
