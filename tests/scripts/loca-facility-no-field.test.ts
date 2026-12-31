import { describe, it, expect } from 'vitest';
import { deriveCustomData } from '@/lib/derived-fields';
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
const companyShare = require('../../scripts/loca-company-share.js');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const script = require('../../scripts/loca-facility-no-field.js');

// 出発点は本番の今の設定（これまでの4本を順に通したもの）
type Config = Record<string, unknown> & { projectFields: ProjectFieldDefinition[] };
const before = companyShare.transform(
  partnerType.transform(ops.transform(base.build(base.DEF).businessConfig)),
) as Config;
const after = script.transform(before) as Config;
const keys = (c: Config) => c.projectFields.map((f) => f.key);

describe('loca-facility-no-field: 設定', () => {
  it('「施設番号」を loca_folder_url の手前に1つ足す', () => {
    expect(script.isApplied(before)).toBe(false);
    expect(script.isApplied(after)).toBe(true);
    expect(after.projectFields).toHaveLength(before.projectFields.length + 1);
    const at = keys(after).indexOf('facility_no');
    expect(keys(after)[at + 1]).toBe('loca_folder_url');
    expect(at).toBe(keys(before).indexOf('loca_folder_url'));
  });

  it('項目は text・必須でない・代理店に出さない・ムーブメントに出さない。形の検査も持たない', () => {
    const field = after.projectFields.find((f) => f.key === 'facility_no');
    expect(field).toEqual({
      key: 'facility_no',
      type: 'text',
      label: '施設番号',
      required: false,
      sortOrder: keys(after).indexOf('facility_no') + 1,
      visibleToPartner: false,
    });
    // 既存の定義（ロケフォルダ）と同じキーの並びで保存する
    const neighbor = after.projectFields.find((f) => f.key === 'loca_folder_url');
    expect(Object.keys(field ?? {})).toEqual(Object.keys(neighbor ?? {}));
  });

  it('並び番号は 1 からの連番。ほかの項目の中身と、案件項目のほかの設定は変えない', () => {
    expect(after.projectFields.map((f) => f.sortOrder)).toEqual(after.projectFields.map((_, i) => i + 1));
    const noOrder = (fields: ProjectFieldDefinition[]) => fields.map((f) => ({ ...f, sortOrder: 0 }));
    expect(noOrder(after.projectFields.filter((f) => f.key !== 'facility_no'))).toEqual(noOrder(before.projectFields));
    expect({ ...after, projectFields: null }).toEqual({ ...before, projectFields: null });
  });

  it('引数は書き換えない。戻すと適用前と同じになる', () => {
    const snapshot = JSON.stringify(before);
    script.transform(before);
    expect(JSON.stringify(before)).toBe(snapshot);
    expect(script.revert(after)).toEqual(before);
  });

  it('二重に適用しない。手前に入れる項目が無ければ止まる', () => {
    expect(() => script.transform(after)).toThrow('既にあります');
    const broken = { ...before, projectFields: before.projectFields.filter((f) => f.key !== 'loca_folder_url') };
    expect(() => script.transform(broken)).toThrow('loca_folder_url');
  });
});

describe('loca-facility-no-field: 案件の値', () => {
  it('アプリの実物のロジックで、入れた値がそのまま通る（形は検査しない）', () => {
    const data = deriveCustomData(after.projectFields, { facility_no: 'LO-008-001', unit_count: 2 }, {});
    expect(data.facility_no).toBe('LO-008-001');
    expect(deriveCustomData(after.projectFields, { facility_no: '仮の番号' }, {}).facility_no).toBe('仮の番号');
  });

  it('ほかの項目の自動入力・数式は今までどおり', () => {
    const input = { reward_type: 'クロージング型', unit_count: 2 };
    const a = deriveCustomData(after.projectFields, input, {});
    const b = deriveCustomData(before.projectFields, input, {});
    expect(a).toEqual(b);
    expect(a.reward_base_amount).toBe(144000);
  });
});
