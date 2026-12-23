import { describe, it, expect } from 'vitest';
import {
  applyAutoFill,
  deriveCustomData,
  missingForRevenueConfirm,
  revenueConfirmBlockedMessage,
  autoFillRulesChanged,
  isServerDerivedField,
} from '@/lib/derived-fields';
import {
  evaluateFormula,
  extractFieldReferences,
  validateFormula,
  computeAllFormulas,
} from '@/lib/formula-evaluator';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

const PRICES = { 'クロージング型': 72000, 'トスアップ型': 48000 };

const fields: ProjectFieldDefinition[] = [
  { key: 'reward_type', label: '報酬の型', type: 'select', options: Object.keys(PRICES), sortOrder: 0, requiredOnRevenueConfirm: true },
  { key: 'desired_unit_count', label: '設置希望台数', type: 'number', sortOrder: 1 },
  { key: 'unit_count', label: '設置台数', type: 'number', sortOrder: 2, requiredOnRevenueConfirm: true },
  { key: 'reward_unit_price', label: '報酬単価', type: 'number', sortOrder: 3, autoFill: { sourceField: 'reward_type', values: PRICES } },
  { key: 'reward_base_amount', label: '報酬基準額', type: 'formula', formula: 'unit_count * reward_unit_price', sortOrder: 4 },
  { key: 'expected_unit_count', label: '見込み台数', type: 'formula', formula: 'coalesce(unit_count, desired_unit_count)', sortOrder: 5 },
  { key: 'expected_reward_amount', label: '見込み報酬額', type: 'formula', formula: 'expected_unit_count * reward_unit_price', sortOrder: 6 },
];

describe('数式: これまでの挙動を変えない', () => {
  it('四則演算・括弧・単項マイナス', () => {
    expect(evaluateFormula('a * b', { a: 3, b: 4 })).toBe(12);
    expect(evaluateFormula('(a + b) * 2 - -1', { a: 1, b: 2 })).toBe(7);
    expect(evaluateFormula('a / b', { a: 9, b: 3 })).toBe(3);
  });
  it('参照先が空・ゼロ除算は null', () => {
    expect(evaluateFormula('a * b', { a: 3 })).toBeNull();
    expect(evaluateFormula('a * b', { a: 3, b: null })).toBeNull();
    expect(evaluateFormula('a / b', { a: 3, b: 0 })).toBeNull();
  });
  it('構文エラーは null', () => {
    expect(evaluateFormula('a *', { a: 1 })).toBeNull();
    expect(evaluateFormula('a b', { a: 1, b: 2 })).toBeNull();
  });
  it('参照の抽出', () => {
    expect(extractFieldReferences('a * b + a')).toEqual(['a', 'b']);
  });
});

describe('数式: coalesce', () => {
  it('最初に値のある引数を返す', () => {
    expect(evaluateFormula('coalesce(a, b)', { a: 2, b: 5 })).toBe(2);
    expect(evaluateFormula('coalesce(a, b)', { a: null, b: 5 })).toBe(5);
    expect(evaluateFormula('coalesce(a, b)', { b: 5 })).toBe(5);
    expect(evaluateFormula('coalesce(a, b, 1)', {})).toBe(1);
  });
  it('0 は値として扱う（空ではない）', () => {
    expect(evaluateFormula('coalesce(a, b)', { a: 0, b: 5 })).toBe(0);
  });
  it('全部空なら null。外の式も null', () => {
    expect(evaluateFormula('coalesce(a, b)', {})).toBeNull();
    expect(evaluateFormula('coalesce(a, b) * 2', {})).toBeNull();
  });
  it('外で起きた null は coalesce で消えない', () => {
    expect(evaluateFormula('c * coalesce(a, b)', { a: 1 })).toBeNull();
    expect(evaluateFormula('coalesce(a, b) * c', { b: 3, c: 2 })).toBe(6);
  });
  it('関数名は項目の参照に数えない。知らない関数は不正', () => {
    expect(extractFieldReferences('coalesce(a, b) * c')).toEqual(['a', 'b', 'c']);
    expect(validateFormula('coalesce(a, b)', ['a', 'b']).valid).toBe(true);
    expect(validateFormula('nope(a)', ['a']).valid).toBe(false);
    expect(validateFormula('coalesce(a, z)', ['a']).valid).toBe(false);
  });
});

describe('自動入力（型ごとの単価）', () => {
  it('型を選ぶと単価が入る。送られてきた単価は使わない', () => {
    expect(applyAutoFill(fields, { reward_type: 'クロージング型', reward_unit_price: 1 }).reward_unit_price).toBe(72000);
    expect(applyAutoFill(fields, { reward_type: 'トスアップ型' }).reward_unit_price).toBe(48000);
  });
  it('型が空・表に無い選択肢なら単価は null', () => {
    expect(applyAutoFill(fields, {}).reward_unit_price).toBeNull();
    expect(applyAutoFill(fields, { reward_type: '別の型' }).reward_unit_price).toBeNull();
  });
  it('引数を書き換えない', () => {
    const input = { reward_type: 'クロージング型' };
    applyAutoFill(fields, input);
    expect(input).toEqual({ reward_type: 'クロージング型' });
  });
  it('クロージング型2台・トスアップ型3台は、見込みも確定も 144,000円', () => {
    const closing = deriveCustomData(fields, { reward_type: 'クロージング型', unit_count: 2 });
    expect(closing.reward_base_amount).toBe(144000);
    expect(closing.expected_reward_amount).toBe(144000);
    const tossUp = deriveCustomData(fields, { reward_type: 'トスアップ型', unit_count: 3 });
    expect(tossUp.reward_base_amount).toBe(144000);
    expect(tossUp.expected_reward_amount).toBe(144000);
  });
  it('設置台数が空なら、見込みは設置希望台数で数える。確定の額は空のまま', () => {
    const d = deriveCustomData(fields, { reward_type: 'トスアップ型', desired_unit_count: 3 });
    expect(d.expected_unit_count).toBe(3);
    expect(d.expected_reward_amount).toBe(144000);
    expect(d.reward_base_amount).toBeNull();
  });
  it('設置台数が入ったら、見込みは設置台数に切り替わる', () => {
    const d = deriveCustomData(fields, { reward_type: 'クロージング型', desired_unit_count: 5, unit_count: 2 });
    expect(d.expected_unit_count).toBe(2);
    expect(d.expected_reward_amount).toBe(144000);
  });
});

describe('自動入力の凍結（収益確定後）', () => {
  const raised: ProjectFieldDefinition[] = fields.map((f) =>
    f.autoFill ? { ...f, autoFill: { ...f.autoFill, values: { 'クロージング型': 80000, 'トスアップ型': 50000 } } } : f,
  );
  const saved = { reward_type: 'クロージング型', unit_count: 2, reward_unit_price: 72000, reward_base_amount: 144000 };

  it('確定済みは、事業マスタの単価を変えても保存し直しても金額が動かない', () => {
    const d = deriveCustomData(raised, { ...saved, city: '川崎市' }, { existing: saved, frozen: true });
    expect(d.reward_unit_price).toBe(72000);
    expect(d.reward_base_amount).toBe(144000);
  });
  it('確定済みでも、送られてきた単価では上書きできない', () => {
    const d = deriveCustomData(raised, { ...saved, reward_unit_price: 1 }, { existing: saved, frozen: true });
    expect(d.reward_unit_price).toBe(72000);
  });
  it('確定済みで型を変えたときは、そのときの表の単価を入れる', () => {
    const d = deriveCustomData(raised, { ...saved, reward_type: 'トスアップ型' }, { existing: saved, frozen: true });
    expect(d.reward_unit_price).toBe(50000);
    expect(d.reward_base_amount).toBe(100000);
  });
  it('未確定は、新しい単価に入れ直す', () => {
    const d = deriveCustomData(raised, saved, { existing: saved, frozen: false });
    expect(d.reward_unit_price).toBe(80000);
    expect(d.reward_base_amount).toBe(160000);
  });
  it('表の変更を検知する。表と関係ない変更は検知しない', () => {
    expect(autoFillRulesChanged(fields, raised)).toBe(true);
    expect(autoFillRulesChanged(fields, fields.map((f) => ({ ...f, label: f.label + '!' })))).toBe(false);
  });
});

describe('収益確定に必要な項目', () => {
  it('型と台数が空なら両方を返す', () => {
    expect(missingForRevenueConfirm(fields, {})).toEqual(['報酬の型', '設置台数']);
    expect(missingForRevenueConfirm(fields, null)).toEqual(['報酬の型', '設置台数']);
  });
  it('台数 0 は未入力と同じ', () => {
    expect(missingForRevenueConfirm(fields, { reward_type: 'クロージング型', unit_count: 0 })).toEqual(['設置台数']);
  });
  it('そろっていれば空', () => {
    expect(missingForRevenueConfirm(fields, { reward_type: 'クロージング型', unit_count: 2 })).toEqual([]);
  });
  it('印の無い事業（ライト事業など）は何も止めない', () => {
    const plain = fields.map((f) => ({ ...f, requiredOnRevenueConfirm: undefined }));
    expect(missingForRevenueConfirm(plain, {})).toEqual([]);
  });
  it('止めるときの文言', () => {
    expect(revenueConfirmBlockedMessage('5_設置済', ['報酬の型', '設置台数'])).toBe(
      '「5_設置済」にするには 「報酬の型」・「設置台数」 の入力が必要です',
    );
  });
});

describe('人が入力しない項目', () => {
  it('数式と自動入力は対象。ふつうの数値は対象外', () => {
    const by = (k: string) => fields.find((f) => f.key === k)!;
    expect(isServerDerivedField(by('reward_base_amount'))).toBe(true);
    expect(isServerDerivedField(by('reward_unit_price'))).toBe(true);
    expect(isServerDerivedField(by('unit_count'))).toBe(false);
  });
  it('自動入力が無い事業では computeAllFormulas と同じ結果', () => {
    const plain: ProjectFieldDefinition[] = [
      { key: 'p', label: 'p', type: 'number', sortOrder: 0 },
      { key: 'q', label: 'q', type: 'number', sortOrder: 1 },
      { key: 'amt', label: 'amt', type: 'formula', formula: 'p * q', sortOrder: 2 },
    ];
    const data = { p: 3, q: 4, other: 'x' };
    expect(deriveCustomData(plain, data)).toEqual({ ...data, ...computeAllFormulas(plain, data) });
  });
});
