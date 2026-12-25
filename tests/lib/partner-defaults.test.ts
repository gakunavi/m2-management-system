import { describe, it, expect } from 'vitest';
import { applyPartnerDefaults, deriveCustomData, partnerDefaultValue } from '@/lib/derived-fields';
import { mergePartnerProjectDefaults, serializePartnerProjectDefaults } from '@/lib/partner-project-defaults';
import { partnerDefaultSuffix, buildFormFields } from '@/lib/dynamic-field-helpers';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

const CLOSING = 'クロージング型';
const TOSS = 'トスアップ型';
const FLAG = 'reward_type_is_override';

const fields: ProjectFieldDefinition[] = [
  {
    key: 'reward_type', label: '報酬の型', type: 'select', options: [CLOSING, TOSS], sortOrder: 1,
    partnerDefault: { linkKey: 'default_reward_type', overrideFlagKey: FLAG },
  },
  { key: 'unit_count', label: '設置台数', type: 'number', sortOrder: 2 },
  {
    key: 'reward_unit_price', label: '報酬単価', type: 'number', sortOrder: 3,
    autoFill: { sourceField: 'reward_type', values: { [CLOSING]: 72000, [TOSS]: 48000 } },
  },
  { key: 'reward_base_amount', label: '報酬基準額', type: 'formula', formula: 'unit_count * reward_unit_price', sortOrder: 4 },
];
const closingPartner = { default_reward_type: CLOSING };
const tossPartner = { default_reward_type: TOSS };

describe('案件を作るとき', () => {
  it('型が空なら代理店の基本が入り、単価も入る（印なし）', () => {
    const data = deriveCustomData(fields, { unit_count: 2 }, { partnerDefaults: closingPartner });
    expect(data.reward_type).toBe(CLOSING);
    expect(data.reward_unit_price).toBe(72000);
    expect(data.reward_base_amount).toBe(144000);
    expect(FLAG in data).toBe(false);
  });

  it('基本と同じ型を選んでも印は付かない', () => {
    const data = deriveCustomData(fields, { reward_type: CLOSING }, { partnerDefaults: closingPartner });
    expect(FLAG in data).toBe(false);
  });

  it('基本と違う型を選ぶと「この案件だけの設定」になり、その型の単価が入る', () => {
    const data = deriveCustomData(fields, { reward_type: TOSS }, { partnerDefaults: closingPartner });
    expect(data.reward_type).toBe(TOSS);
    expect(data.reward_unit_price).toBe(48000);
    expect(data[FLAG]).toBe(true);
  });

  it('代理店が無い／基本が未設定のとき、空は空のまま。選んだ型は案件だけの設定', () => {
    expect(deriveCustomData(fields, {}, { partnerDefaults: null }).reward_type).toBeNull();
    const chosen = deriveCustomData(fields, { reward_type: TOSS }, { partnerDefaults: {} });
    expect(chosen.reward_type).toBe(TOSS);
    expect(chosen[FLAG]).toBe(true);
  });

  it('送られてきた印は使わない', () => {
    const data = deriveCustomData(fields, { reward_type: CLOSING, [FLAG]: true }, { partnerDefaults: closingPartner });
    expect(FLAG in data).toBe(false);
  });

  it('選択肢に無い基本は無いものとして扱う', () => {
    expect(partnerDefaultValue(fields[0], { default_reward_type: '昔の型' })).toBeNull();
  });
});

describe('案件を保存し直すとき', () => {
  it('その案件だけ別の型に変えると 48,000円になり、印が付く', () => {
    const existing = { reward_type: CLOSING, reward_unit_price: 72000 };
    const data = deriveCustomData(fields, { ...existing, reward_type: TOSS }, { existing, partnerDefaults: closingPartner });
    expect(data.reward_unit_price).toBe(48000);
    expect(data[FLAG]).toBe(true);
  });

  it('基本と同じ型へ戻すと印が外れる', () => {
    const existing = { reward_type: TOSS, [FLAG]: true };
    const data = deriveCustomData(fields, { ...existing, reward_type: CLOSING }, { existing, partnerDefaults: closingPartner });
    expect(FLAG in data).toBe(false);
  });

  it('型を空にすると代理店の基本へ戻る', () => {
    const existing = { reward_type: TOSS, [FLAG]: true };
    const data = deriveCustomData(fields, { ...existing, reward_type: null }, { existing, partnerDefaults: closingPartner });
    expect(data.reward_type).toBe(CLOSING);
    expect(FLAG in data).toBe(false);
  });

  it('担当代理店を付け替えると、手で変えていない案件は新しい代理店の基本になる', () => {
    const existing = { reward_type: CLOSING };
    const data = deriveCustomData(fields, { ...existing }, { existing, partnerDefaults: tossPartner });
    expect(data.reward_type).toBe(TOSS);
    expect(data.reward_unit_price).toBe(48000);
  });

  it('partnerDefaults を渡さない呼び出し（単価改定の入れ直し）は型も印も動かさない', () => {
    const existing = { reward_type: TOSS, [FLAG]: true };
    const data = deriveCustomData(fields, { ...existing }, { existing });
    expect(data.reward_type).toBe(TOSS);
    expect(data[FLAG]).toBe(true);
  });
});

describe('代理店の基本を後から変えたとき（クロージング型 → トスアップ型）', () => {
  it('未確定・手で変えていない案件: 新しい基本に合わせる', () => {
    const existing = { reward_type: CLOSING, unit_count: 2, reward_unit_price: 72000 };
    const data = deriveCustomData(fields, existing, { existing, frozen: false, partnerDefaults: tossPartner });
    expect(data.reward_type).toBe(TOSS);
    expect(data.reward_unit_price).toBe(48000);
    expect(data.reward_base_amount).toBe(96000);
  });

  it('未確定・手で変えた案件: 変えない', () => {
    const existing = { reward_type: TOSS, [FLAG]: true, reward_unit_price: 48000 };
    const toClosing = deriveCustomData(fields, existing, { existing, frozen: false, partnerDefaults: closingPartner });
    expect(toClosing.reward_type).toBe(TOSS);
    // 基本がたまたま同じ値になっても、手で選んだ案件のまま。次に基本が変わっても動かない
    expect(toClosing[FLAG]).toBe(true);
  });

  it('収益確定済みの案件: 変えない', () => {
    const existing = { reward_type: CLOSING, unit_count: 2, reward_unit_price: 72000 };
    const data = deriveCustomData(fields, existing, { existing, frozen: true, partnerDefaults: tossPartner });
    expect(data.reward_type).toBe(CLOSING);
    expect(data.reward_unit_price).toBe(72000);
    expect(data.reward_base_amount).toBe(144000);
  });

  it('基本を未設定に戻しても、入っている型は消さない', () => {
    const existing = { reward_type: CLOSING };
    const data = deriveCustomData(fields, existing, { existing, frozen: false, partnerDefaults: {} });
    expect(data.reward_type).toBe(CLOSING);
  });
});

describe('対象の項目が無い事業（ライト事業など）', () => {
  const plain: ProjectFieldDefinition[] = [
    { key: 'reward_type', label: '型', type: 'select', options: [CLOSING, TOSS], sortOrder: 1 },
  ];
  it('代理店の値があっても何もしない', () => {
    const input = { reward_type: null, other: 1 };
    expect(deriveCustomData(plain, input, { partnerDefaults: closingPartner })).toEqual(input);
    expect(applyPartnerDefaults(plain, input, { partnerDefaults: closingPartner })).toEqual(input);
    expect(partnerDefaultSuffix(plain[0], { reward_type: CLOSING }, {})).toBe('');
    expect(serializePartnerProjectDefaults(plain, closingPartner)).toEqual([]);
  });
});

describe('代理店リンクへの読み書き', () => {
  it('対象の項目と今の値を返す', () => {
    expect(serializePartnerProjectDefaults(fields, closingPartner)).toEqual([
      { key: 'reward_type', label: '報酬の型', options: [CLOSING, TOSS], value: CLOSING },
    ]);
    expect(serializePartnerProjectDefaults(fields, null)[0].value).toBeNull();
  });

  it('値を入れる・未設定に戻す。ほかのキーは保つ', () => {
    const set = mergePartnerProjectDefaults(fields, { memo: 'x' }, { reward_type: TOSS });
    expect(set).toEqual({ ok: true, changed: true, linkCustomData: { memo: 'x', default_reward_type: TOSS } });
    const unset = mergePartnerProjectDefaults(fields, { memo: 'x', default_reward_type: TOSS }, { reward_type: null });
    expect(unset).toEqual({ ok: true, changed: true, linkCustomData: { memo: 'x' } });
    const same = mergePartnerProjectDefaults(fields, tossPartner, { reward_type: TOSS });
    expect(same.ok && same.changed).toBe(false);
  });

  it('選択肢に無い値・対象でない項目は受け付けない', () => {
    expect(mergePartnerProjectDefaults(fields, {}, { reward_type: '別の型' }).ok).toBe(false);
    expect(mergePartnerProjectDefaults(fields, {}, { unit_count: '3' }).ok).toBe(false);
  });
});

describe('一覧・詳細・フォームでの見え方', () => {
  it('基本どおりか、この案件だけの設定かを値に添える', () => {
    const row = { partnerLink_default_reward_type: CLOSING };
    expect(partnerDefaultSuffix(fields[0], { reward_type: CLOSING }, row)).toBe('（代理店の基本どおり）');
    expect(partnerDefaultSuffix(fields[0], { reward_type: TOSS, [FLAG]: true }, row)).toBe('（この案件だけの設定）');
    expect(partnerDefaultSuffix(fields[0], {}, row)).toBe('');
  });

  it('代理店の基本が未設定なら「基本どおり」と出さない', () => {
    // 基本を未設定に戻した（型は残る・印なし）
    expect(partnerDefaultSuffix(fields[0], { reward_type: CLOSING }, {})).toBe('（代理店の基本は未設定）');
    // 基本が無いうちに人が選んだ（印あり）
    expect(partnerDefaultSuffix(fields[0], { reward_type: TOSS, [FLAG]: true }, {})).toBe('（代理店の基本は未設定）');
    // 選択肢に無い値が残っている・空文字も未設定の扱い
    expect(partnerDefaultSuffix(fields[0], { reward_type: CLOSING }, { partnerLink_default_reward_type: '別の型' })).toBe('（代理店の基本は未設定）');
    expect(partnerDefaultSuffix(fields[0], { reward_type: CLOSING }, { partnerLink_default_reward_type: '' })).toBe('（代理店の基本は未設定）');
    expect(partnerDefaultSuffix(fields[0], { reward_type: CLOSING }, null)).toBe('（代理店の基本は未設定）');
    // 型が空なら何も付けない
    expect(partnerDefaultSuffix(fields[0], {}, {})).toBe('');
  });

  it('フォームの項目に代理店の基本の設定が乗る', () => {
    const form = buildFormFields(fields).find((f) => f.key === 'projectCustomData.reward_type');
    expect(form?.partnerDefault).toEqual({
      fieldKey: 'reward_type',
      overrideFlagFormKey: `projectCustomData.${FLAG}`,
    });
  });
});
