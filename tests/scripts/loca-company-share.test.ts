import { describe, it, expect } from 'vitest';
import { deriveCustomData } from '@/lib/derived-fields';
import {
  computeMonthlyPL,
  computeProjectFinancials,
  computeUndatedPL,
  resolveProfitBasis,
  sumMonthlyPL,
} from '@/lib/profit-helpers';
import {
  getRewardConfig,
  resolvePartnerChain,
  type BusinessRewardContext,
  type ConfirmedProjectRow,
} from '@/lib/reward-helpers';
import { injectFormulaValues, UNDATED_MONTH } from '@/lib/revenue-helpers';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

// 変換だけを取り出す（このフラグを立てずに require すると DB へ繋ぎにいく）
process.env.FIELD_SCRIPT_EXPORT_ONLY = '1';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const base = require('../../scripts/add-business-loca.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ops = require('../../scripts/loca-operations-config.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const partnerType = require('../../scripts/loca-partner-reward-type.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const script = require('../../scripts/loca-company-share.js');

// 出発点は本番の今の設定（これまでの3本を順に通したもの）
type Config = Record<string, unknown> & {
  projectFields: ProjectFieldDefinition[];
  rewardConfig: Record<string, unknown>;
};
const before = partnerType.transform(ops.transform(base.build(base.DEF).businessConfig)) as Config;
const after = script.transform(before) as Config;

const CLOSING = 'クロージング型';
const TOSS = 'トスアップ型';
const PARTNER_ID = 100;

/** アプリの保存時と同じ処理で案件のカスタム項目を作る */
function customData(input: Record<string, unknown>): Record<string, unknown> {
  return deriveCustomData(after.projectFields, input, {});
}

function row(
  id: number,
  status: string,
  month: string | null,
  data: Record<string, unknown>,
): ConfirmedProjectRow {
  return {
    id,
    projectNo: `LOCA-${String(id).padStart(4, '0')}`,
    customerId: 1,
    partnerId: PARTNER_ID,
    projectSalesStatus: status,
    projectExpectedCloseMonth: month,
    projectCustomData: customData(data),
    revenueConfirmedAt: null,
    cancelledAt: null,
    stockTermMonths: null,
    rewardOverride: null,
    companyShareOverride: null,
    rewardSnapshot: null,
    customer: { customerName: 'ロケオーナー' },
    partner: { partnerName: '代理店' },
  };
}

function context(config: Config, projects: ConfirmedProjectRow[]): BusinessRewardContext {
  const rewardConfig = getRewardConfig(config);
  if (!rewardConfig) throw new Error('報酬設定が読めません');
  const ctx: BusinessRewardContext = {
    config: rewardConfig,
    businessConfig: config,
    linkByPartner: new Map([
      [PARTNER_ID, {
        partnerId: PARTNER_ID, rewardSlots: null, companyShareSlots: null,
        paymentTiming: null, closingDay: null, businessParentId: null,
      }],
    ]),
    projects,
  };
  injectFormulaValues(ctx.projects, config.projectFields);
  return ctx;
}

describe('loca-company-share: 設定', () => {
  it('足すのは案件項目「取扱高」だけ。ほかの項目は並び番号のほか変えない', () => {
    expect(script.isApplied(before)).toBe(false);
    expect(script.isApplied(after)).toBe(true);
    const added = after.projectFields.filter((f) => !before.projectFields.some((b) => b.key === f.key));
    expect(added.map((f) => f.key)).toEqual(['handling_amount']);
    expect(added[0].formula).toBe('expected_unit_count * 2400000');
    expect(added[0].visibleToPartner).toBe(false);
    // 「アタック審査」の選択肢は別のテストで見る
    const noOrder = (fields: ProjectFieldDefinition[]) =>
      fields.map((f) => ({ ...f, sortOrder: 0, ...(f.key === 'attack_screening' ? { options: [] } : {}) }));
    expect(noOrder(after.projectFields.filter((f) => f.key !== 'handling_amount'))).toEqual(
      noOrder(before.projectFields),
    );
    expect(after.projectFields.map((f) => f.sortOrder)).toEqual(after.projectFields.map((_, i) => i + 1));
  });

  it('「アタック審査」の選択肢に「要相談」を 2_OK の次に足す。ほかの選択肢は変えない', () => {
    const options = (c: Config) => c.projectFields.find((f) => f.key === 'attack_screening')?.options;
    expect(options(before)).toEqual(['0_照合待ち', '1_調査中', '2_OK', '3_保留', '9_NG（当会で対応中）', '9_NG（設置対象外）']);
    expect(options(after)).toEqual([
      '0_照合待ち', '1_調査中', '2_OK', '要相談', '3_保留', '9_NG（当会で対応中）', '9_NG（設置対象外）',
    ]);
    // 既に入っている値はそのまま通り、新しい値も入る
    expect(deriveCustomData(after.projectFields, { attack_screening: '2_OK' }, {}).attack_screening).toBe('2_OK');
    expect(deriveCustomData(after.projectFields, { attack_screening: '要相談' }, {}).attack_screening).toBe('要相談');
  });

  it('報酬設定は、印を外して自社受取 5％（基準＝取扱高）と計上対象ステータスを入れる', () => {
    expect(before.rewardConfig.noCompanyShare).toBe(true);
    expect('noCompanyShare' in after.rewardConfig).toBe(false);
    expect(after.rewardConfig.companyShare).toEqual({
      shot: { type: 'rate', value: 5 },
      shotBaseField: 'handling_amount',
      statusFilter: ['informal_approval', 'install_scheduling', 'installed'],
      shareBaseIsGmv: true,
    });
    expect(after.rewardConfig.shotBaseField).toBe('expected_reward_amount');
    // 代理店報酬の率・税・支払タイミングは変えない
    const keep = (rc: Record<string, unknown>) => ({
      defaults: rc.defaults, taxRate: rc.taxRate, paymentTiming: rc.paymentTiming, closingDay: rc.closingDay,
    });
    expect(keep(after.rewardConfig)).toEqual(keep(before.rewardConfig));
  });

  it('報酬設定と案件項目のほか（KPI など）は変えない', () => {
    const rest = (c: Config) => ({ ...c, rewardConfig: undefined, projectFields: undefined });
    expect(JSON.stringify(rest(after))).toBe(JSON.stringify(rest(before)));
  });

  it('戻すと適用前と同じになる', () => {
    expect(script.revert(after)).toEqual(before);
  });

  it('自社取り分が既に入っている設定には上書きしない', () => {
    expect(() => script.transform(after)).toThrow();
  });
});

describe('loca-company-share: アプリの実物のロジックでの金額', () => {
  const basis = resolveProfitBasis(after);

  it('計上対象は 内諾・設置日調整中・設置済。計上月が空の案件も数える事業', () => {
    expect(basis?.statusCodes).toEqual(['informal_approval', 'install_scheduling', 'installed']);
    expect(basis?.includeUndated).toBe(true);
  });

  it('クロージング型2台: 自社受取 240,000／代理店報酬 144,000／粗利 96,000（見込み・確定とも）', () => {
    // 見込み: 設置台数は空で設置希望台数だけ。計上月も空
    const prospect = row(1, 'informal_approval', null, { reward_type: CLOSING, desired_unit_count: 2 });
    // 確定: 設置台数が入り、設置済
    const installed = row(2, 'installed', null, { reward_type: CLOSING, unit_count: 2 });
    for (const project of [prospect, installed]) {
      const ctx = context(after, [project]);
      const pl = computeUndatedPL(ctx, basis, '2026-12');
      expect(pl?.totals.gmv).toBe(4_800_000);
      expect(pl?.totals.companyRevenue).toBe(240_000);
      expect(pl?.totals.rewardTotal).toBe(144_000);
      expect(pl?.totals.grossProfit).toBe(96_000);
      expect(pl?.totals.month).toBe(UNDATED_MONTH);
      expect(pl?.projects).toHaveLength(1);
    }
  });

  it('トスアップ型3台: 自社受取 360,000／代理店報酬 144,000／粗利 216,000（見込み・確定とも）', () => {
    const prospect = row(3, 'install_scheduling', null, { reward_type: TOSS, desired_unit_count: 3 });
    const installed = row(4, 'installed', null, { reward_type: TOSS, unit_count: 3 });
    for (const project of [prospect, installed]) {
      const pl = computeUndatedPL(context(after, [project]), basis, '2026-12');
      expect(pl?.totals.companyRevenue).toBe(360_000);
      expect(pl?.totals.rewardTotal).toBe(144_000);
      expect(pl?.totals.grossProfit).toBe(216_000);
    }
  });

  it('設置予定月が入っている案件は、その月に計上する（計上月が空の側には入らない）', () => {
    const ctx = context(after, [row(5, 'installed', '2026-12', { reward_type: CLOSING, unit_count: 2 })]);
    const total = sumMonthlyPL(computeMonthlyPL(ctx, basis, '2026-12', '2026-12'));
    expect(total.gmv).toBe(4_800_000);
    expect(total.companyRevenue).toBe(240_000);
    expect(total.rewardTotal).toBe(144_000);
    expect(total.grossProfit).toBe(96_000);
    expect(computeUndatedPL(ctx, basis, '2026-12')?.totals.projectCount).toBe(0);
  });

  it('計上対象でないステータス（商談中など）は数えない', () => {
    const ctx = context(after, [row(6, 'negotiation', null, { reward_type: CLOSING, desired_unit_count: 2 })]);
    expect(computeUndatedPL(ctx, basis, '2026-12')?.totals.projectCount).toBe(0);
  });

  it('案件一覧の列（自社売上・報酬・粗利）も、計上月が空の見込み案件で同じ金額になる', () => {
    const project = row(7, 'informal_approval', null, { reward_type: CLOSING, desired_unit_count: 2 });
    const ctx = context(after, [project]);
    const financials = computeProjectFinancials(
      {
        id: project.id, projectNo: project.projectNo, customerName: 'ロケオーナー', partnerId: PARTNER_ID,
        projectExpectedCloseMonth: null, projectCustomData: project.projectCustomData as Record<string, unknown>,
        revenueConfirmedMonth: null, revenueConfirmedDay: null, cancelledMonth: null, stockTermMonths: null,
        rewardOverride: null, companyShareOverride: null, rewardSnapshot: null,
      },
      resolvePartnerChain(PARTNER_ID, ctx.linkByPartner),
      ctx.config,
      basis,
      true,
    );
    expect(financials.companyRevenueShot).toBe(240_000);
    expect(financials.rewardShotTotal).toBe(144_000);
    expect(financials.grossProfitShot).toBe(96_000);
  });
});

describe('印の無い事業は今までどおり', () => {
  it('適用前の LOCA（自社取り分なし）では、計上月が空の案件ぶんに自社売上は立たない', () => {
    const ctx = context(before, [row(8, 'installed', null, { reward_type: CLOSING, unit_count: 2 })]);
    expect(computeUndatedPL(ctx, resolveProfitBasis(before), '2026-12')?.totals.companyRevenue).toBe(0);
  });

  it('includeUndated の無い KPI の事業では、計上月が空の案件は数えない', () => {
    const plain = {
      ...after,
      kpiDefinitions: (after.kpiDefinitions as Record<string, unknown>[]).map((k) => ({ ...k, includeUndated: undefined })),
    } as Config;
    const basis = resolveProfitBasis(plain);
    expect(basis?.includeUndated).toBe(false);
    const ctx = context(plain, [row(9, 'installed', null, { reward_type: CLOSING, unit_count: 2 })]);
    expect(computeUndatedPL(ctx, basis, '2026-12')).toBeNull();
    expect(computeMonthlyPL(ctx, basis, '2026-01', '2026-12')).toEqual([]);
  });
});
