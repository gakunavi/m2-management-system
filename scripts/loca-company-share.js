// ============================================
// LOCA（ライト事業（ロケ営業））に自社受取（メーカー → 自社）を設定する
// （本番 DB 用の単発スクリプト）
// ============================================
//
// 2026-12-25 石井さん「LOCA を『自社取り分が無い事業』として作ったが、誤りだった。自社受取がある」
//   自社受取 = 設置1台あたり 2,400,000円 × 5％ = 120,000円（税別）。案件ごとは 台数 × 120,000円
//   粗利     = 自社受取 − 代理店報酬
// **新しいアプリをデプロイしたあとに流す**（古いアプリは、計上月が空の案件を収益に数えず、
// 取扱高の欄に報酬額を出す。壊れはしない）。
//
// 変えるもの（businesses.business_config の中だけ）:
//   案件項目  「取扱高」を足す（数式: 見込み台数 × 2,400,000。代理店には見せない）
//   報酬設定  「自社取り分が無い」の印を外す
//             自社取り分（ショット）= 率 5％、基準 = 取扱高、取扱高もこの項目から取る
//             収益の計上対象ステータス = 3_内諾・4_設置日調整中・5_設置済
//             代理店報酬の基準を「報酬基準額」→「見込み報酬額」にする
//             （設置台数が空で設置希望台数だけの見込み案件でも、報酬を粗利から引くため。
//               設置済にするとき設置台数は必須なので、確定後は同じ金額になる）
// あわせて（2026-12-25 石井さん）:
//   案件項目  「アタック審査」の選択肢に「要相談」を足す（2_OK の次）。既に入っている案件の値は変えない
// 案件・顧客・代理店の紐づけ・代理店の基本の型・ステータス・段階には触らない。消すものは無い。
// 単価（2,400,000）は 事業マスタ → 案件項目「取扱高」の数式、率（5％）は 事業マスタ → 報酬設定 で直せる。
//
// 使い方:
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=dump     今の設定と案件を出す（控え）
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=dry      書く中身を出す（書かない）
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=apply    書く。適用済みなら止まる
//   sh scripts/run-prod-task.sh <縮めたもの> MODE=rollback 設定を適用前の形へ戻す
//   縮め方: npx esbuild scripts/loca-company-share.js --minify --charset=utf8 --outfile=<先>

const CODE = 'LOCA';
const UNIT_GMV = 2400000;
const RATE = 5;
const GMV_FIELD = {
  key: 'handling_amount',
  label: '取扱高',
  type: 'formula',
  formula: `expected_unit_count * ${UNIT_GMV}`,
  description: '見込み台数 × 1台あたりの取扱高。自社受取はこの金額に率を掛けます',
  required: false,
  visibleToPartner: false,
};
const AFTER_FIELD = 'expected_reward_amount';
const REWARD_BASE = { before: 'reward_base_amount', after: 'expected_reward_amount' };
const STATUSES = ['informal_approval', 'install_scheduling', 'installed'];
const COMPANY_SHARE = {
  shot: { type: 'rate', value: RATE },
  shotBaseField: GMV_FIELD.key,
  statusFilter: STATUSES,
  shareBaseIsGmv: true,
};

// 「アタック審査」に足す選択肢（AFTER の次に入れる）
const SCREENING = { key: 'attack_screening', option: '要相談', after: '2_OK' };

const isApplied = (config) => (config.projectFields || []).some((f) => f.key === GMV_FIELD.key);
const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
// 並び番号は本番に入れたときと同じ 1 始まり
const renumber = (fields) => fields.map((f, i) => ({ ...f, sortOrder: i + 1 }));

/** 適用後の設定を返す（引数は書き換えない）。想定と違う設定なら止める */
function transform(config) {
  const fields = config.projectFields || [];
  for (const key of ['expected_unit_count', AFTER_FIELD, REWARD_BASE.before]) {
    if (!fields.some((f) => f.key === key)) throw new Error(`案件項目 ${key} がありません`);
  }
  const rc = config.rewardConfig || {};
  if (rc.shotBaseField !== REWARD_BASE.before) {
    throw new Error(`代理店報酬の基準が想定と違います: ${rc.shotBaseField}`);
  }
  const share = rc.companyShare || {};
  if (share.shot || share.stock || share.shotBaseField || (share.statusFilter || []).length > 0) {
    throw new Error('自社取り分が既に設定されています（上書きしない）');
  }
  const screening = fields.find((f) => f.key === SCREENING.key && f.type === 'select');
  if (!screening) throw new Error(`案件項目 ${SCREENING.key}（選択）がありません`);
  const options = screening.options || [];
  const at = options.indexOf(SCREENING.after);
  if (at < 0) throw new Error(`「アタック審査」に ${SCREENING.after} がありません`);
  if (options.includes(SCREENING.option)) throw new Error(`「アタック審査」に ${SCREENING.option} が既にあります`);
  const nextOptions = [...options.slice(0, at + 1), SCREENING.option, ...options.slice(at + 1)];

  const next = [];
  for (const f of fields) {
    next.push(f.key === SCREENING.key ? { ...f, options: nextOptions } : f);
    if (f.key === AFTER_FIELD) next.push({ ...GMV_FIELD, sortOrder: 0 });
  }
  return {
    ...config,
    projectFields: renumber(next),
    rewardConfig: {
      ...omit(rc, ['noCompanyShare']),
      shotBaseField: REWARD_BASE.after,
      companyShare: COMPANY_SHARE,
    },
  };
}

/** 適用前の形へ戻した設定を返す（引数は書き換えない） */
function revert(config) {
  return {
    ...config,
    projectFields: renumber(
      config.projectFields
        .filter((f) => f.key !== GMV_FIELD.key)
        .map((f) =>
          f.key === SCREENING.key ? { ...f, options: f.options.filter((o) => o !== SCREENING.option) } : f,
        ),
    ),
    rewardConfig: {
      ...config.rewardConfig,
      shotBaseField: REWARD_BASE.before,
      companyShare: {},
      noCompanyShare: true,
    },
  };
}

module.exports = { UNIT_GMV, RATE, GMV_FIELD, COMPANY_SHARE, STATUSES, SCREENING, transform, revert, isApplied };

// 実行部。テストは FIELD_SCRIPT_EXPORT_ONLY=1 を立てて変換だけを取り出す
// （run-prod-task.sh は本文を `node -e` に流すので require.main では判定できない）
if (!process.env.FIELD_SCRIPT_EXPORT_ONLY) {
  const { PrismaClient } = require('@prisma/client');
  const { createHash } = require('crypto');
  const prisma = new PrismaClient();
  const log = (line) => console.log(line);
  const fp = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

  /** 他の事業が変わっていないことを見る指紋（事業の行・ステータス・段階）と、最後に保存された時刻 */
  const fingerprints = async () => {
    const all = await prisma.business.findMany({
      orderBy: { id: 'asc' },
      include: { statusDefinitions: { orderBy: { id: 'asc' } }, movementTemplates: { orderBy: { id: 'asc' } } },
    });
    return all.map(
      (b) => `FP ${b.businessCode} id=${b.id} v=${b.version} ${fp(b)} updatedAt=${b.updatedAt.toISOString()}`,
    );
  };
  const fieldLines = (config) =>
    config.projectFields.map((f) => `${f.sortOrder} ${f.key} ${f.type}${f.formula ? ' = ' + f.formula : ''}`).join(' | ');
  const screeningOptions = (config) =>
    JSON.stringify((config.projectFields.find((f) => f.key === SCREENING.key) || {}).options);
  // 案件項目のうち、足す項目・選択肢・並び番号のほかは変えていないこと
  const fieldsRest = (config) =>
    JSON.stringify(
      config.projectFields
        .filter((f) => f.key !== GMV_FIELD.key)
        .map((f) => ({ ...f, sortOrder: 0, ...(f.key === SCREENING.key ? { options: [] } : {}) })),
    );

  (async () => {
    const mode = process.env.MODE || 'dump';
    const biz = await prisma.business.findFirst({ where: { businessCode: CODE } });
    if (!biz) throw new Error(`${CODE} がありません`);
    const config = biz.businessConfig;
    const applied = isApplied(config);
    log(`MODE=${mode} CODE=${CODE} id=${biz.id} v=${biz.version} APPLIED=${applied ? 'yes' : 'no'}`);
    for (const line of await fingerprints()) log(line);

    if (mode === 'dump') {
      const projects = await prisma.project.findMany({
        where: { businessId: biz.id },
        orderBy: { id: 'asc' },
        select: {
          id: true, projectNo: true, version: true, partnerId: true, projectSalesStatus: true,
          projectExpectedCloseMonth: true, revenueConfirmedAt: true, projectCustomData: true,
        },
      });
      const links = await prisma.partnerBusinessLink.findMany({
        where: { businessId: biz.id },
        orderBy: { id: 'asc' },
        select: { id: true, partnerId: true, linkCustomData: true, companyShareSlots: true },
      });
      log('REWARD=' + JSON.stringify(config.rewardConfig));
      log('FIELDS=' + fieldLines(config));
      log('SCREENING=' + screeningOptions(config));
      log(
        'PROJECTS=' +
          JSON.stringify(
            projects.map(({ projectCustomData, ...p }) => ({ ...p, [SCREENING.key]: (projectCustomData || {})[SCREENING.key] })),
          ),
      );
      log('LINKS=' + JSON.stringify(links));
      return;
    }

    if (mode !== 'dry' && mode !== 'apply' && mode !== 'rollback') throw new Error(`MODE が不正です: ${mode}`);
    if (mode === 'rollback' && !applied) throw new Error('適用されていません（戻すものが無い）');
    if (mode !== 'rollback' && applied) throw new Error('既に適用済みです（二重に適用しない）');

    const next = mode === 'rollback' ? revert(config) : transform(config);
    log('REWARD_BEFORE=' + JSON.stringify(config.rewardConfig));
    log('REWARD_AFTER=' + JSON.stringify(next.rewardConfig));
    log('FIELDS_AFTER=' + fieldLines(next));
    // 報酬設定と案件項目のほかは変えていないこと
    const rest = (c) => JSON.stringify(omit(c, ['rewardConfig', 'projectFields']));
    log(`OTHER_KEYS_SAME=${rest(config) === rest(next) ? 'yes' : 'no'}`);
    log('SCREENING_BEFORE=' + screeningOptions(config));
    log('SCREENING_AFTER=' + screeningOptions(next));
    log(`OTHER_FIELDS_SAME=${fieldsRest(config) === fieldsRest(next) ? 'yes' : 'no'}`);
    if (mode === 'dry') return;

    await prisma.business.update({
      where: { id: biz.id },
      data: { businessConfig: next, version: { increment: 1 } },
    });
    log(`DONE ${mode.toUpperCase()}`);
    for (const line of await fingerprints()) log(line);
  })()
    .catch((error) => {
      log('FATAL=' + (error && error.message));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
