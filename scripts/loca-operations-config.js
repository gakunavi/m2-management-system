// ============================================
// LOCA（ライト事業（ロケ営業））の設定を、運用できる形に直す（本番 DB 用の単発スクリプト）
// ============================================
//
// 2026-12-24 石井さん「本番に入れた LOCA が、このままでは運用できない」
// アプリ側の改修（型ごとの単価の自動入力・設置済にするときの必須・見込みの KPI）に
// 合わせて、事業の設定だけを書き換える。**新しいアプリをデプロイしたあとに流す**
// （古いアプリは見込みの数式 coalesce を読めず、見込みが空になるだけで壊れはしない）。
//
// 変えるもの（businesses.business_config の中だけ）:
//   案件項目  報酬の型・設置台数 … 設置済にするとき必須
//             報酬単価          … 報酬の型から自動で入れる（表: PRICES）
//             見込み台数・見込み報酬額 … 足す（数式）
//   KPI       設置済の2件に見出しを足し、見込みの4件を足す
//   報酬設定  自社取り分が無い事業の印
// あわせて、未確定の案件の単価と数式の値を入れ直す（確定済みの案件には触らない）。
// 案件・顧客・代理店の紐づけ・ステータス・段階は消さない。
//
// 使い方:
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=dump     今の設定と案件を出す（控え）
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=dry      書く中身を出す（書かない）
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=apply    書く。適用済みなら止まる
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=rollback 設定を適用前の形へ戻す
//   縮め方: npx esbuild scripts/loca-operations-config.js --minify --charset=utf8 --outfile=<先>

const CODE = 'LOCA';
const PRICES = { 'クロージング型': 72000, 'トスアップ型': 48000 };
const DATE = 'projectExpectedCloseMonth';
const FIRM = ['informal_approval', 'install_scheduling', 'installed'];
const ACTIVE = ['appointment', 'negotiation', ...FIRM, 'on_hold'];
const ADDED_FIELDS = [
  { key: 'expected_unit_count', label: '見込み台数', formula: 'coalesce(unit_count, desired_unit_count)' },
  { key: 'expected_reward_amount', label: '見込み報酬額', formula: 'expected_unit_count * reward_unit_price' },
];
const PRICE_HINT = '報酬の型から自動で入ります';

// KPI: キー|名前|単位|集計する項目|対象ステータス|印
const kpi = (key, label, unit, sourceField, statusFilter, isPrimary, sortOrder) => ({
  key, label, unit, aggregation: 'sum', sourceField, statusFilter, dateField: DATE, isPrimary, sortOrder,
  includeUndated: true, cardLabel: label,
});
const KPIS = [
  kpi('units', '設置台数（設置済）', '台', 'unit_count', ['installed'], false, 0),
  kpi('reward_amount', '報酬額（設置済）', '円', 'reward_base_amount', ['installed'], true, 1),
  kpi('expected_units_firm', '見込み台数（内諾以上）', '台', 'expected_unit_count', FIRM, false, 2),
  kpi('expected_reward_firm', '見込み報酬額（内諾以上）', '円', 'expected_reward_amount', FIRM, false, 3),
  kpi('expected_units_all', '見込み台数（進行中すべて）', '台', 'expected_unit_count', ACTIVE, false, 4),
  kpi('expected_reward_all', '見込み報酬額（進行中すべて）', '円', 'expected_reward_amount', ACTIVE, false, 5),
];
const ORIGINAL_KPI_LABELS = { units: '設置台数', reward_amount: '報酬額' };

const isApplied = (config) => (config.projectFields || []).some((f) => f.autoFill);
// 並び番号は本番に入れたときと同じ 1 始まり
const renumber = (fields) => fields.map((f, i) => ({ ...f, sortOrder: i + 1 }));

/** 適用後の設定を返す（引数は書き換えない） */
function transform(config) {
  const byKey = Object.fromEntries(config.projectFields.map((f) => [f.key, f]));
  for (const key of ['reward_type', 'unit_count', 'desired_unit_count', 'reward_unit_price', 'reward_base_amount']) {
    if (!byKey[key]) throw new Error(`案件項目 ${key} がありません`);
  }
  const fields = [];
  for (const f of config.projectFields) {
    if (f.key === 'reward_type' || f.key === 'unit_count') fields.push({ ...f, requiredOnRevenueConfirm: true });
    else if (f.key === 'reward_unit_price') {
      fields.push({ ...f, description: PRICE_HINT, autoFill: { sourceField: 'reward_type', values: PRICES } });
    } else fields.push(f);
    if (f.key === 'reward_base_amount') {
      for (const a of ADDED_FIELDS) {
        fields.push({ ...a, type: 'formula', required: false, sortOrder: 0, visibleToPartner: f.visibleToPartner !== false });
      }
    }
  }
  return {
    ...config,
    projectFields: renumber(fields),
    kpiDefinitions: KPIS,
    rewardConfig: { ...config.rewardConfig, noCompanyShare: true },
  };
}

/** 指定したキーを除いた写しを返す */
const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

/** 適用前の形へ戻した設定を返す（引数は書き換えない）。originalHint は元の入力ヒント */
function revert(config, originalHint) {
  const added = new Set(ADDED_FIELDS.map((a) => a.key));
  const fields = config.projectFields
    .filter((f) => !added.has(f.key))
    .map((f) => {
      const rest = omit(f, ['autoFill', 'requiredOnRevenueConfirm']);
      return f.key === 'reward_unit_price' ? { ...rest, description: originalHint } : rest;
    });
  return {
    ...config,
    projectFields: renumber(fields),
    kpiDefinitions: KPIS.filter((k) => ORIGINAL_KPI_LABELS[k.key]).map((k) => ({
      ...omit(k, ['includeUndated', 'cardLabel']),
      label: ORIGINAL_KPI_LABELS[k.key],
    })),
    rewardConfig: omit(config.rewardConfig || {}, ['noCompanyShare']),
  };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const mul = (a, b) => (a === null || b === null ? null : a * b);

/**
 * 案件1件の単価と数式の値を入れ直す（アプリの保存時と同じ結果になる）。
 * この事業の数式は3つだけなので、ここに直接書く。
 */
function derive(data) {
  const price = typeof data.reward_type === 'string' ? num(PRICES[data.reward_type]) : null;
  const units = num(data.unit_count);
  const expected = units !== null ? units : num(data.desired_unit_count);
  return {
    ...data,
    reward_unit_price: price,
    reward_base_amount: mul(units, price),
    expected_unit_count: expected,
    expected_reward_amount: mul(expected, price),
  };
}

const ORIGINAL_PRICE_HINT = 'クロージング型=72000、トスアップ型=48000（税別）';

module.exports = { PRICES, KPIS, transform, revert, derive, isApplied, ORIGINAL_PRICE_HINT };

// 実行部。テストは FIELD_SCRIPT_EXPORT_ONLY=1 を立てて変換だけを取り出す
// （run-prod-task.sh は本文を `node -e` に流すので require.main では判定できない）
if (!process.env.FIELD_SCRIPT_EXPORT_ONLY) {
  const { PrismaClient } = require('@prisma/client');
  const { createHash } = require('crypto');
  const prisma = new PrismaClient();
  const log = (line) => console.log(line);
  const fp = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

  /** 他の事業が変わっていないことを見る指紋（事業の行・ステータス・段階） */
  const fingerprints = async () => {
    const all = await prisma.business.findMany({
      orderBy: { id: 'asc' },
      include: { statusDefinitions: { orderBy: { id: 'asc' } }, movementTemplates: { orderBy: { id: 'asc' } } },
    });
    return all.map((b) => `FP ${b.businessCode} id=${b.id} v=${b.version} ${fp(b)}`);
  };

  (async () => {
    const mode = process.env.MODE || 'dump';
    const biz = await prisma.business.findFirst({ where: { businessCode: CODE } });
    if (!biz) throw new Error(`${CODE} がありません`);
    const config = biz.businessConfig;
    const applied = isApplied(config);
    log(`MODE=${mode} CODE=${CODE} id=${biz.id} v=${biz.version} APPLIED=${applied ? 'yes' : 'no'}`);
    for (const line of await fingerprints()) log(line);

    const projects = await prisma.project.findMany({
      where: { businessId: biz.id },
      orderBy: { id: 'asc' },
      select: { id: true, projectNo: true, version: true, projectSalesStatus: true, revenueConfirmedAt: true, projectCustomData: true },
    });

    if (mode === 'dump') {
      log('CONFIG=' + JSON.stringify(config));
      log('PROJECTS=' + JSON.stringify(projects));
      return;
    }

    if (mode === 'rollback') {
      if (!applied) throw new Error('適用されていません（戻すものが無い）');
      const next = revert(config, ORIGINAL_PRICE_HINT);
      await prisma.business.update({ where: { id: biz.id }, data: { businessConfig: next, version: { increment: 1 } } });
      log(`DONE ROLLBACK FIELDS=${next.projectFields.length} KPIS=${next.kpiDefinitions.length}`);
      for (const line of await fingerprints()) log(line);
      return;
    }

    if (applied) throw new Error('既に適用済みです（二重に適用しない）');
    const next = transform(config);
    // 未確定の案件だけ入れ直す。確定済みは保存してある単価のまま
    const changes = projects
      .filter((p) => !p.revenueConfirmedAt)
      .map((p) => ({ p, data: derive(p.projectCustomData || {}) }))
      .filter(({ p, data }) => JSON.stringify(data) !== JSON.stringify(p.projectCustomData || {}));

    log('FIELDS=' + JSON.stringify(next.projectFields));
    log('KPIS=' + JSON.stringify(next.kpiDefinitions));
    log('REWARD=' + JSON.stringify(next.rewardConfig));
    log(`PROJECTS total=${projects.length} confirmed=${projects.filter((p) => p.revenueConfirmedAt).length} rederive=${changes.length}`);
    for (const { p, data } of changes) {
      log(`REDERIVE ${p.projectNo} ` + JSON.stringify({
        reward_unit_price: data.reward_unit_price, reward_base_amount: data.reward_base_amount,
        expected_unit_count: data.expected_unit_count, expected_reward_amount: data.expected_reward_amount,
      }));
    }
    if (mode === 'dry') return;
    if (mode !== 'apply') throw new Error(`MODE が不正です: ${mode}`);

    await prisma.$transaction(async (tx) => {
      await tx.business.update({ where: { id: biz.id }, data: { businessConfig: next, version: { increment: 1 } } });
      for (const { p, data } of changes) {
        await tx.project.update({ where: { id: p.id }, data: { projectCustomData: data, version: { increment: 1 } } });
      }
    });
    log(`DONE FIELDS=${next.projectFields.length} KPIS=${next.kpiDefinitions.length} REDERIVED=${changes.length}`);
    for (const line of await fingerprints()) log(line);
  })()
    .catch((error) => {
      log('FATAL=' + (error && error.message));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
