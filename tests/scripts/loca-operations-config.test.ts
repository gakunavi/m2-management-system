import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { deriveCustomData, missingForRevenueConfirm } from '@/lib/derived-fields';
import { validateFormula } from '@/lib/formula-evaluator';
import { getKpiDefinitions, getPrimaryKpiDefinition, getActiveFieldKeys } from '@/lib/revenue-helpers';
import { getRewardConfig } from '@/lib/reward-helpers';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

// 変換だけを取り出す（このフラグを立てずに require すると DB へ繋ぎにいく）
process.env.FIELD_SCRIPT_EXPORT_ONLY = '1';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const base = require('../../scripts/add-business-loca.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ops = require('../../scripts/loca-operations-config.js');

// ============================================
// LOCA の設定を運用できる形に直すスクリプトの検証
//
// 出発点は本番に入れた設定（add-business-loca.js の build(DEF)）。
// ここから transform した結果を、アプリの実物のロジックに通して確かめる。
// ============================================

const before = base.build(base.DEF).businessConfig as Record<string, unknown> & {
  projectFields: ProjectFieldDefinition[];
};
const after = ops.transform(before) as typeof before;
const fields = after.projectFields;
const byKey = (k: string) => fields.find((f) => f.key === k)!;

describe('loca-operations-config: 案件項目', () => {
  it('21件 → 23件。足すのは見込みの2件だけで、他のキーと並びは変えない', () => {
    expect(before.projectFields).toHaveLength(21);
    expect(fields).toHaveLength(23);
    const added = ['expected_unit_count', 'expected_reward_amount'];
    expect(fields.map((f) => f.key).filter((k) => !added.includes(k))).toEqual(before.projectFields.map((f) => f.key));
    expect(fields.map((f) => f.sortOrder)).toEqual(fields.map((_, i) => i + 1));
  });
  it('見込みの2件は報酬基準額のすぐ後ろ', () => {
    const keys = fields.map((f) => f.key);
    const i = keys.indexOf('reward_base_amount');
    expect(keys.slice(i + 1, i + 3)).toEqual(['expected_unit_count', 'expected_reward_amount']);
  });
  it('報酬単価は型ごとの表を持つ（72,000 / 48,000）。型は number のまま', () => {
    expect(byKey('reward_unit_price').type).toBe('number');
    expect(byKey('reward_unit_price').autoFill).toEqual({
      sourceField: 'reward_type',
      values: { 'クロージング型': 72000, 'トスアップ型': 48000 },
    });
  });
  it('表の選択肢は、報酬の型の選択肢と同じ', () => {
    expect(Object.keys(ops.PRICES)).toEqual(byKey('reward_type').options);
  });
  it('設置済にするとき必須なのは、報酬の型と設置台数だけ', () => {
    expect(fields.filter((f) => f.requiredOnRevenueConfirm).map((f) => f.key)).toEqual(['reward_type', 'unit_count']);
    expect(missingForRevenueConfirm(fields, {})).toEqual(['報酬の型', '設置台数']);
  });
  it('数式は全部アプリで読める', () => {
    const numeric = fields.filter((f) => f.type === 'number' || f.type === 'formula').map((f) => f.key);
    for (const f of fields.filter((x) => x.type === 'formula')) {
      expect(validateFormula(f.formula!, numeric), f.key).toEqual({ valid: true });
    }
  });
  it('他の項目の定義は1文字も変えない', () => {
    const touched = new Set(['reward_type', 'unit_count', 'reward_unit_price']);
    for (const f of before.projectFields.filter((x) => !touched.has(x.key))) {
      const now = { ...byKey(f.key), sortOrder: 0 };
      const was = { ...f, sortOrder: 0 };
      expect(now).toEqual(was);
    }
  });
});

describe('loca-operations-config: 金額', () => {
  it('クロージング型2台・トスアップ型3台は、見込みも確定も 144,000円', () => {
    for (const data of [{ reward_type: 'クロージング型', unit_count: 2 }, { reward_type: 'トスアップ型', unit_count: 3 }]) {
      const d = deriveCustomData(fields, data);
      expect(d.reward_base_amount).toBe(144000);
      expect(d.expected_reward_amount).toBe(144000);
    }
  });
  it('スクリプトの入れ直しは、アプリの保存時と同じ結果になる', () => {
    const cases: Record<string, unknown>[] = [
      {},
      { facility_name: '川崎市', reward_base_amount: null },
      { reward_type: 'クロージング型' },
      { reward_type: 'トスアップ型', desired_unit_count: 3 },
      { reward_type: 'クロージング型', desired_unit_count: 5, unit_count: 2, reward_unit_price: 1 },
      { unit_count: 2, reward_unit_price: 72000, reward_base_amount: 144000 },
    ];
    for (const data of cases) {
      expect(ops.derive(data), JSON.stringify(data)).toEqual(deriveCustomData(fields, data));
    }
  });
});

describe('loca-operations-config: KPI と報酬設定', () => {
  const kpis = getKpiDefinitions(after);
  it('6件。主KPIは報酬額（設置済）のまま', () => {
    expect(kpis.map((k) => k.key)).toEqual([
      'units', 'reward_amount', 'expected_units_firm', 'expected_reward_firm', 'expected_units_all', 'expected_reward_all',
    ]);
    expect(getPrimaryKpiDefinition(after)?.key).toBe('reward_amount');
    expect(kpis.filter((k) => k.isPrimary)).toHaveLength(1);
  });
  it('設置済の2件は、キー・集計する項目・対象ステータスを変えない', () => {
    const was = getKpiDefinitions(before);
    for (const key of ['units', 'reward_amount']) {
      const a = kpis.find((k) => k.key === key)!;
      const b = was.find((k) => k.key === key)!;
      expect([a.sourceField, a.statusFilter, a.dateField, a.unit, a.isPrimary]).toEqual(
        [b.sourceField, b.statusFilter, b.dateField, b.unit, b.isPrimary],
      );
    }
  });
  it('集計する項目は全部、案件項目にある', () => {
    const keys = getActiveFieldKeys(after);
    for (const k of kpis) expect(keys.has(k.sourceField!), k.key).toBe(true);
  });
  it('見込みは進行中を含み、未着手と NG は含まない', () => {
    const all = kpis.find((k) => k.key === 'expected_reward_all')!.statusFilter as string[];
    expect(all).toEqual(['appointment', 'negotiation', 'informal_approval', 'install_scheduling', 'installed', 'on_hold']);
    const firm = kpis.find((k) => k.key === 'expected_reward_firm')!.statusFilter as string[];
    expect(firm).toEqual(['informal_approval', 'install_scheduling', 'installed']);
    const statusCodes = base.build(base.DEF).statuses.map((s: { statusCode: string }) => s.statusCode);
    for (const code of all) expect(statusCodes).toContain(code);
  });
  it('全部、受注予定月が空の案件も数え、カードの見出しを持つ', () => {
    for (const k of kpis) {
      expect(k.includeUndated, k.key).toBe(true);
      expect(k.cardLabel, k.key).toBe(k.label);
    }
  });
  it('報酬設定は「自社取り分なし」の印だけ足す。料率・基準・支払は変えない', () => {
    const { noCompanyShare, ...rest } = after.rewardConfig as Record<string, unknown>;
    expect(noCompanyShare).toBe(true);
    expect(rest).toEqual(before.rewardConfig);
    expect(getRewardConfig(after)).toEqual(getRewardConfig(before));
  });
  it('顧客項目・収益計上の設定は変えない', () => {
    expect(after.customerFields).toEqual(before.customerFields);
    expect(after.revenueRecognition).toEqual(before.revenueRecognition);
  });
});

describe('loca-operations-config: 戻し方', () => {
  it('rollback で適用前の設定に戻る', () => {
    expect(ops.revert(after, ops.ORIGINAL_PRICE_HINT)).toEqual(before);
  });
  it('元の入力ヒントは、本番に入れたものと同じ', () => {
    expect(before.projectFields.find((f) => f.key === 'reward_unit_price')!.description).toBe(ops.ORIGINAL_PRICE_HINT);
  });
  it('適用済みかどうかを見分ける', () => {
    expect(ops.isApplied(before)).toBe(false);
    expect(ops.isApplied(after)).toBe(true);
  });
  it('引数を書き換えない', () => {
    const snapshot = JSON.stringify(before);
    ops.transform(before);
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe('loca-operations-config: 書き込みの範囲', () => {
  const src = readFileSync(join(__dirname, '../../scripts/loca-operations-config.js'), 'utf8');
  it('消す処理・作る処理を持たない（設定と未確定の案件の更新だけ）', () => {
    expect(src).not.toMatch(/\b(prisma|tx)\.\w+\.(delete|deleteMany|create|createMany|upsert|updateMany)\(/);
  });
  it('更新するのは事業の行と案件の行だけ', () => {
    const targets = Array.from(src.matchAll(/\b(?:prisma|tx)\.(\w+)\.update\(/g)).map((m) => m[1]);
    expect(Array.from(new Set(targets)).sort()).toEqual(['business', 'project']);
  });
});
