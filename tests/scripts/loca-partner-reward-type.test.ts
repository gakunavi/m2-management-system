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
const script = require('../../scripts/loca-partner-reward-type.js');

// 出発点は本番の今の設定（add-business-loca → loca-operations-config を通したもの）
type Config = Record<string, unknown> & { projectFields: ProjectFieldDefinition[] };
const before = ops.transform(base.build(base.DEF).businessConfig) as Config;
const after = script.transform(before) as Config;

describe('loca-partner-reward-type: 設定', () => {
  it('変えるのは「報酬の型」に足す印だけ', () => {
    expect(script.isApplied(before)).toBe(false);
    expect(script.isApplied(after)).toBe(true);
    const strip = (c: Config) => ({
      ...c,
      projectFields: c.projectFields.map((f) => ({ ...f, partnerDefault: undefined })),
    });
    expect(JSON.stringify(strip(after))).toBe(JSON.stringify(strip(before)));
    expect(after.projectFields.filter((f) => f.partnerDefault).map((f) => f.key)).toEqual(['reward_type']);
  });

  it('戻すと適用前と同じになる', () => {
    expect(script.revert(after)).toEqual(before);
  });

  it('アプリの実物のロジックで、代理店の基本から型と単価が入る', () => {
    const data = deriveCustomData(after.projectFields, { unit_count: 2 }, {
      partnerDefaults: { [script.RULE.linkKey]: 'クロージング型' },
    });
    expect(data.reward_type).toBe('クロージング型');
    expect(data.reward_unit_price).toBe(72000);
    expect(data.reward_base_amount).toBe(144000);
  });
});

describe('loca-partner-reward-type: 既にある案件', () => {
  it('型が入っている案件には「この案件だけの設定」の印を付ける', () => {
    expect(script.markProject({ reward_type: 'トスアップ型', unit_count: 3 })).toEqual({
      reward_type: 'トスアップ型', unit_count: 3, [script.RULE.overrideFlagKey]: true,
    });
  });
  it('型が空の案件（本番の LOCA-0001）と、印が付いている案件は変えない', () => {
    expect(script.markProject({ reward_type: null })).toBeNull();
    expect(script.markProject({})).toBeNull();
    expect(script.markProject({ reward_type: 'トスアップ型', [script.RULE.overrideFlagKey]: true })).toBeNull();
  });
  it('戻すときは印と代理店の基本だけを外す', () => {
    expect(script.strip({ reward_type: 'x', reward_type_is_override: true }, script.RULE.overrideFlagKey)).toEqual({ reward_type: 'x' });
    expect(script.strip({ memo: 1 }, script.RULE.linkKey)).toBeNull();
  });
});
