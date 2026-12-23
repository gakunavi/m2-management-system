import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { computeAllFormulas } from '@/lib/formula-evaluator';
import { applyRewardSetting, getRewardConfig } from '@/lib/reward-helpers';
import { getKpiDefinitions, getPrimaryKpiDefinition } from '@/lib/revenue-helpers';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';

// 本番 DB 用の単発スクリプトから変換だけを取り出す。
// このフラグを立てずに require すると DB へ繋ぎにいくので、require より前に置く
// （スクリプト側は `node -e` で走るため require.main では判定できない）
process.env.FIELD_SCRIPT_EXPORT_ONLY = '1';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DEF, build } = require('../../scripts/add-business-loca.js');

// ============================================
// ロケ営業用の事業（LOCA）を足すスクリプトの検証
//
// 入れる中身を仕様（2026-12-24 石井さん）に固定する。キー・コードは作ったあと
// 変えられないので、流す前にここで食い違いを止める。
// ============================================

interface StatusDef {
  statusCode: string;
  statusLabel: string;
  statusIsFinal: boolean;
  statusIsLost: boolean;
  isRevenueConfirmed: boolean;
  statusSortOrder: number;
}
interface MovementDef {
  stepNumber: number;
  stepCode: string;
  stepName: string;
  visibleToPartner: boolean;
}

const built = build(DEF);
const config = built.businessConfig;
const fields: ProjectFieldDefinition[] = config.projectFields;
const statuses: StatusDef[] = built.statuses;
const movements: MovementDef[] = built.movements;

describe('add-business-loca: 事業と営業ステータス', () => {
  it('事業コードと事業名', () => {
    expect(built.code).toBe('LOCA');
    expect(built.name).toBe('ライト事業（ロケ営業）');
  });

  it('ステータス8件。名前は仕様のまま、コードは決めたとおり', () => {
    expect(statuses.map((s) => `${s.statusCode}:${s.statusLabel}`)).toEqual([
      'not_started:0_未着手',
      'appointment:1_アポ中',
      'negotiation:2_商談中',
      'informal_approval:3_内諾',
      'install_scheduling:4_設置日調整中',
      'installed:5_設置済',
      'on_hold:8_保留',
      'ng:9_NG',
    ]);
  });

  it('最終は 5_設置済 と 9_NG、失注は 9_NG だけ、収益確定は 5_設置済 だけ', () => {
    expect(statuses.filter((s) => s.statusIsFinal).map((s) => s.statusCode)).toEqual(['installed', 'ng']);
    expect(statuses.filter((s) => s.statusIsLost).map((s) => s.statusCode)).toEqual(['ng']);
    expect(statuses.filter((s) => s.isRevenueConfirmed).map((s) => s.statusCode)).toEqual(['installed']);
  });
});

describe('add-business-loca: 項目', () => {
  it('顧客の事業別項目は LO番号 だけ。必須でなく、代理店に見せない', () => {
    expect(config.customerFields).toEqual([
      { key: 'lo_no', type: 'text', label: 'LO番号', required: false, sortOrder: 1, visibleToPartner: false },
    ]);
  });

  it('案件項目21件。キー・型・並びは仕様のまま', () => {
    expect(fields.map((f) => `${f.key}:${f.type}`)).toEqual([
      'facility_name:text',
      'reward_type:select',
      'attack_screening:select',
      'screening_memo:text',
      'research_doc_url:url',
      'attractiveness:select',
      'attractiveness_reason:text',
      'progress:text',
      'facility_type:select',
      'prefecture:text',
      'city:text',
      'contact_department:text',
      'ad_permission:select',
      'desired_unit_count:number',
      'unit_count:number',
      'reward_unit_price:number',
      'reward_base_amount:formula',
      'oogosho_meeting_date:date',
      'contract_date:date',
      'first_install_date:date',
      'loca_folder_url:url',
    ]);
    expect(fields.map((f) => f.sortOrder)).toEqual(fields.map((_, i) => i + 1));
  });

  it('必須は施設名だけ、代理店に見せないのはロケフォルダだけ', () => {
    expect(fields.filter((f) => f.required).map((f) => f.key)).toEqual(['facility_name']);
    expect(fields.filter((f) => !f.visibleToPartner).map((f) => f.key)).toEqual(['loca_folder_url']);
  });

  it('選べる値は仕様のまま', () => {
    const options = (key: string) => fields.find((f) => f.key === key)?.options;
    expect(options('reward_type')).toEqual(['クロージング型', 'トスアップ型']);
    expect(options('attack_screening')).toEqual([
      '0_照合待ち',
      '1_調査中',
      '2_OK',
      '3_保留',
      '9_NG（当会で対応中）',
      '9_NG（設置対象外）',
    ]);
    expect(options('attractiveness')).toEqual(['1_S', '2_A', '3_B', '4_C', '5_D']);
    expect(options('facility_type')).toEqual([
      '役所', '城', '神社仏閣', '観光地', '公園', '道の駅', '学校', '公共施設', '民間施設', '駐車場', 'その他',
    ]);
    expect(options('ad_permission')).toEqual(['要確認', '両方OK', 'ガイドのみ', '看板のみ']);
  });
});

describe('add-business-loca: ムーブメント', () => {
  it('9段階。全て代理店に見せ、担当は名前の先頭に付く', () => {
    expect(movements.map((m) => `${m.stepNumber}:${m.stepCode}:${m.stepName}`)).toEqual([
      '1:candidate_shared:【代理店】アプローチ可能な場所を共有',
      '2:feasibility_review:【弊社】候補地の設置可否を精査',
      '3:review_result_shared:【弊社】精査結果を代理店に共有',
      '4:approach:【代理店／トスアップ型は弊社】設置候補先へアプローチ',
      '5:informal_consent:【代理店／トスアップ型は弊社】設置の内諾を取得',
      '6:site_photos_shared:【代理店】設置予定場所の写真・Googleマップのスクリーンショットを共有',
      '7:priority_decided:【弊社】設置希望箇所の優先順位を決定し共有',
      '8:location_fixed:【弊社】設置先と協議し、設置場所・設置位置を決定',
      '9:contract_signed:【弊社】設置先と設置契約を締結',
    ]);
    expect(movements.every((m) => m.visibleToPartner)).toBe(true);
  });

  it('ステータス・項目との連動は付けない', () => {
    for (const m of movements) {
      expect(Object.keys(m).sort()).toEqual(['stepCode', 'stepName', 'stepNumber', 'visibleToPartner']);
    }
  });

  it('段階のコードは営業ステータスのコードと重ならない（3_内諾 は informal_approval）', () => {
    const statusCodes = new Set(statuses.map((s) => s.statusCode));
    expect(movements.filter((m) => statusCodes.has(m.stepCode))).toEqual([]);
  });
});

describe('add-business-loca: 報酬とKPI（アプリの計算に通す）', () => {
  it('数式は 設置台数×報酬単価。クロージング型 72,000円×2台＝144,000円', () => {
    const result = computeAllFormulas(fields, { unit_count: 2, reward_unit_price: 72000 });
    expect(result.reward_base_amount).toBe(144000);
  });

  it('基準額は報酬基準額、担当代理店へ100%、上位代理店ぶんは無し、当月払い、税10%', () => {
    const reward = getRewardConfig(config);
    expect(reward?.shotBaseField).toBe('reward_base_amount');
    expect(reward?.defaults).toEqual({ shot: { direct: { type: 'rate', value: 100 } } });
    expect(reward?.paymentTiming).toBe('same');
    expect(reward?.taxRate).toBe(10);
    expect(applyRewardSetting(reward!.defaults.shot!.direct!, 144000)).toBe(144000);
  });

  it('自社受取率は設定しない', () => {
    expect(getRewardConfig(config)?.companyShare).toEqual({});
  });

  it('KPIは 設置台数 と 報酬額 の2つだけ。どちらも 5_設置済 の合計', () => {
    const kpis = getKpiDefinitions(config);
    expect(kpis.map((k) => `${k.label}:${k.unit}:${k.aggregation}:${k.sourceField}`)).toEqual([
      '設置台数:台:sum:unit_count',
      '報酬額:円:sum:reward_base_amount',
    ]);
    expect(kpis.every((k) => JSON.stringify(k.statusFilter) === '["installed"]')).toBe(true);
    // 主KPIは金額の方（契約マスタ一覧の報酬額の列は主KPIの対象・計上月で出る）
    expect(getPrimaryKpiDefinition(config)?.key).toBe('reward_amount');
  });
});

describe('add-business-loca: 表の読み取りと書き込みの範囲', () => {
  it('表の列がずれていない（型が決めた6種類に収まる）', () => {
    for (const f of [...fields, ...config.customerFields]) {
      expect(['text', 'select', 'url', 'number', 'formula', 'date']).toContain(f.type);
    }
  });

  it('スクリプトは既存の事業を書き換える処理を持たない', () => {
    const source = readFileSync(join(__dirname, '../../scripts/add-business-loca.js'), 'utf-8');
    // 更新系は一切呼ばない。消すのは rollback の、足した事業に絞った3つだけ
    expect(source).not.toMatch(/\b(prisma|tx)\.\w+\.(update|updateMany|upsert)\(/);
    expect(source.match(/\bprisma\.\w+\.(delete|deleteMany)\(/g)).toHaveLength(3);
  });
});
