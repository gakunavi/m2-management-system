// ============================================
// Phase 4: ダッシュボード + 予実管理 型定義
// ============================================

// --- 売上計上ルール（後方互換） ---

export interface RevenueRecognition {
  statusCode: string;
  amountField: string;
  dateField: string;
}

// --- KPI 定義（複数KPI対応） ---

export interface KpiDefinition {
  key: string;
  label: string;
  unit: string;
  aggregation: 'sum' | 'count';
  sourceField: string | null;
  statusFilter: string | string[] | null;
  dateField: string;
  isPrimary: boolean;
  sortOrder: number;
  /**
   * 計上月（dateField）が空の案件も数えるか。既定は数えない。
   * true のとき、月が空の案件は「いま見ている期間」に含める（カード・パイプライン・代理店別ランキング）。
   * 月ごとの推移グラフには載らない（どの月にも置けないため）。
   * 進行中の案件は月がまだ決まっていないことが多い事業（ロケ営業）で、見込みが画面から消えないようにする。
   */
  includeUndated?: boolean;
  /** ダッシュボードのカードの見出し。指定があればそのまま使う（無ければ従来どおり） */
  cardLabel?: string;
}

/** 代理店ポータルに返す KPI 定義。集計の作り（集計元・対象ステータス・月の項目）は含めない */
export type PartnerKpiDefinition = Pick<
  KpiDefinition,
  'key' | 'label' | 'unit' | 'isPrimary' | 'sortOrder' | 'cardLabel'
>;

// --- 売上目標 ---

export interface SalesTargetMonth {
  month: string;
  targetAmount: number;
  actualAmount: number;
  achievementRate: number | null;
  projectCount: number;
}

export interface SalesTargetResponse {
  businessId: number;
  year: number;
  kpiKey: string;
  kpiDefinition: KpiDefinition | null;
  months: SalesTargetMonth[];
  yearTotal: {
    targetAmount: number;
    actualAmount: number;
    achievementRate: number | null;
    projectCount: number;
  };
}

export interface SalesTargetBulkRequest {
  year: number;
  kpiKey: string;
  targets: {
    month: string;
    targetAmount: number;
  }[];
}

// --- ダッシュボード ---

export interface KpiChange {
  current: number;
  previous: number;
  changeType: 'positive' | 'negative' | 'neutral';
}

export interface KpiSummaryItem {
  kpiKey: string;
  label: string;
  unit: string;
  current: number;
  previous: number;
  changeRate: number;
  changeType: 'positive' | 'negative' | 'neutral';
  targetAmount: number;
  achievementRate: number;
}

export interface DashboardSummary {
  currentMonth: string;
  revenue: KpiChange & { changeRate: number };
  achievementRate: KpiChange & { changePoints: number };
  totalProjects: KpiChange & { change: number };
  wonProjects: KpiChange & { change: number };
  kpiSummaries?: KpiSummaryItem[];
  businessSummaries?: BusinessSummaryItem[];
}

export interface BusinessSummaryItem {
  businessId: number;
  businessName: string;
  actualAmount: number;
  targetAmount: number;
  achievementRate: number | null;
  projectCount: number;
}

export interface RevenueTrendMonth {
  month: string;
  monthLabel: string;
  targetAmount: number;
  actualAmount: number;
}

export interface RevenueTrendResponse {
  year: number;
  kpiKey: string;
  kpiLabel: string;
  kpiUnit: string;
  months: RevenueTrendMonth[];
}

// --- 収益（自社売上・粗利）---
// 取扱高(GMV) → 自社売上（取り分適用後）→ 粗利（自社売上 − 代理店支払手数料）。
// すべて発生月ベース（支払月ではない）。

export interface ProfitTotals {
  gmv: number;
  companyRevenue: number;
  rewardDirect: number;
  rewardIndirect: number;
  rewardTotal: number;
  grossProfit: number;
  /** 粗利率（自社売上比）。粗利 ÷ 自社売上 */
  grossMargin: number | null;
  /** 粗利率（取扱高比）。粗利 ÷ 取扱高（GMV）。自社取り分を考慮しない参考値 */
  grossMarginOnGmv: number | null;
  projectCount: number;
}

export interface ProfitMonth extends ProfitTotals {
  month: string;
  monthLabel: string;
}

export interface ProfitBusinessItem extends ProfitTotals {
  businessId: number;
  businessName: string;
}

export interface ProfitProjectRow {
  projectId: number;
  projectNo: string;
  customerName: string | null;
  /** null は代理店が紐づいていない案件（＝手数料が発生しない） */
  partnerName: string | null;
  /** 台数。事業に台数フィールドが無ければ null（0 と区別する） */
  units: number | null;
  gmv: number;
  companyRevenue: number;
  rewardTotal: number;
  grossProfit: number;
  grossMargin: number | null;
  grossMarginOnGmv: number | null;
}

export interface ProfitResponse {
  /** 自社取り分が設定済みの事業が1つ以上あるか。false なら画面に収益を出さない */
  enabled: boolean;
  /** 事業を1つに絞っていて、その事業に自社取り分が無い（代理店へ払うだけ）。画面は区画ごと出さない */
  notApplicable?: boolean;
  currentMonth: string;
  /** グラフの対象年度（4月開始） */
  year: number;
  /** 年度の12ヶ月ぶん。実績が無い月も0で埋める（グラフ用） */
  months: ProfitMonth[];
  /** 単月モードのとき、グラフで強調する月 */
  highlightMonth: string | null;
  /** 期間フィルターに基づく合計（カード用。グラフの年度とは別軸） */
  totals: ProfitTotals;
  /** 単月モードのみ。前月の実績（前月比の算出用） */
  previous: ProfitTotals | null;
  /** 会社全体モードのみ。事業別の内訳 */
  businesses?: ProfitBusinessItem[];
  /** 期間内に計上のあった案件の内訳（金額の大きい順・上限あり） */
  projects: ProfitProjectRow[];
}

export interface PipelineStatus {
  statusCode: string;
  statusLabel: string;
  statusColor: string;
  statusSortOrder: number;
  projectCount: number;
  totalAmount: number;
}

export interface PipelineResponse {
  statuses: PipelineStatus[];
  total: {
    projectCount: number;
    totalAmount: number;
  };
  kpiUnit?: string;
  kpiLabel?: string;
}

export interface PartnerRankingItem {
  rank: number;
  partnerId: number | null;
  partnerName: string;
  totalAmount: number;
  projectCount: number;
}

export interface PartnerRankingResponse {
  rankings: PartnerRankingItem[];
  kpiUnit?: string;
  kpiLabel?: string;
}

export interface ActivityItem {
  id: number;
  type: 'status_change' | 'created' | 'updated';
  projectId: number;
  projectNo: string;
  customerName: string;
  description: string;
  timestamp: string;
  userName: string;
}

export interface ActivityResponse {
  activities: ActivityItem[];
}

// --- 代理店ポータル ---

export interface PortalBusinessSummary {
  businessId: number;
  businessName: string;
  totalAmount: number;
  projectCount: number;
  wonProjectCount: number;
  kpiUnit?: string;
}

export interface PortalSummaryResponse {
  businesses: PortalBusinessSummary[];
  totals: {
    totalAmount: number;
    projectCount: number;
    wonProjectCount: number;
  };
  kpiUnit?: string;
}

export interface PortalProject {
  projectId: number;
  projectNo: string;
  customerName: string;
  partnerName: string;
  businessName: string;
  projectSalesStatus: string;
  projectSalesStatusLabel: string;
  projectSalesStatusColor: string;
  projectExpectedCloseMonth: string | null;
  amount: number | null;
  projectAssignedUserName: string | null;
  updatedAt: string;
  customFields?: Record<string, unknown>;
}

export interface PortalFieldDefinition {
  key: string;
  label: string;
  type: string;
}
