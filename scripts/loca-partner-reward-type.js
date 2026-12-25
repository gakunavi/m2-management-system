// ============================================
// LOCA（ライト事業（ロケ営業））の「報酬の型」を、代理店ごとの基本＋案件ごとの設定の2段にする
// （本番 DB 用の単発スクリプト）
// ============================================
//
// 2026-12-24 石井さん「代理店によって基本の型が決まっているので、基本を代理店に持たせ、
// 案件ではそれを初期値にして、案件ごとに変えられるようにする」
// **新しいアプリをデプロイしたあとに流す**（古いアプリは印を読まないだけで壊れはしない）。
//
// 変えるもの:
//   事業の設定  案件項目「報酬の型」に、代理店の基本を初期値にする印（partnerDefault）を足す
//   案件        既に型が入っている案件に「この案件だけの設定」の印を付ける
//               （基本が無いうちに人が選んだ型なので、あとで代理店の基本を入れても動かさない）
// 型が空の案件・確定済みの金額・顧客・代理店の紐づけには触らない。消すものは無い。
// 代理店の基本の型そのものは入れない（画面の 代理店詳細 → 関連事業 で人が選ぶ）。
//
// 使い方:
//   sh scripts/run-prod-task.sh <このファイル> MODE=dump     今の設定・案件・代理店リンクを出す（控え）
//   sh scripts/run-prod-task.sh <このファイル> MODE=dry      書く中身を出す（書かない）
//   sh scripts/run-prod-task.sh <このファイル> MODE=apply    書く。適用済みなら止まる
//   sh scripts/run-prod-task.sh <このファイル> MODE=rollback 印を外して適用前の形へ戻す

const CODE = 'LOCA';
const FIELD = 'reward_type';
const RULE = { linkKey: 'default_reward_type', overrideFlagKey: 'reward_type_is_override' };

const isApplied = (config) => (config.projectFields || []).some((f) => f.partnerDefault);
const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

/** 適用後の設定を返す（引数は書き換えない） */
function transform(config) {
  if (!config.projectFields.some((f) => f.key === FIELD && f.type === 'select')) {
    throw new Error(`案件項目 ${FIELD}（選択）がありません`);
  }
  return {
    ...config,
    projectFields: config.projectFields.map((f) => (f.key === FIELD ? { ...f, partnerDefault: RULE } : f)),
  };
}

/** 適用前の設定へ戻す */
function revert(config) {
  return { ...config, projectFields: config.projectFields.map((f) => omit(f, ['partnerDefault'])) };
}

/** 既に型が入っている案件に印を付けた値。変えないときは null */
function markProject(data) {
  if (typeof data[FIELD] !== 'string' || data[FIELD] === '' || data[RULE.overrideFlagKey] === true) return null;
  return { ...data, [RULE.overrideFlagKey]: true };
}

/** 案件の印と、代理店リンクの基本の値を外した値。変えないときは null */
const strip = (data, key) => (data && key in data ? omit(data, [key]) : null);

module.exports = { RULE, transform, revert, markProject, strip, isApplied };

// 実行部。テストは FIELD_SCRIPT_EXPORT_ONLY=1 を立てて変換だけを取り出す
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
      select: { id: true, projectNo: true, version: true, partnerId: true, revenueConfirmedAt: true, projectCustomData: true },
    });
    const links = await prisma.partnerBusinessLink.findMany({
      where: { businessId: biz.id },
      orderBy: { id: 'asc' },
      select: { id: true, partnerId: true, linkCustomData: true },
    });

    if (mode === 'dump') {
      log('FIELD=' + JSON.stringify(config.projectFields.find((f) => f.key === FIELD)));
      log('PROJECTS=' + JSON.stringify(projects));
      log('LINKS=' + JSON.stringify(links));
      return;
    }

    if (mode === 'rollback') {
      if (!applied) throw new Error('適用されていません（戻すものが無い）');
      const next = revert(config);
      const projectChanges = projects
        .map((p) => ({ p, data: strip(p.projectCustomData, RULE.overrideFlagKey) }))
        .filter((c) => c.data);
      const linkChanges = links
        .map((l) => ({ l, data: strip(l.linkCustomData, RULE.linkKey) }))
        .filter((c) => c.data);
      await prisma.$transaction(async (tx) => {
        await tx.business.update({ where: { id: biz.id }, data: { businessConfig: next, version: { increment: 1 } } });
        for (const { p, data } of projectChanges) {
          await tx.project.update({ where: { id: p.id }, data: { projectCustomData: data, version: { increment: 1 } } });
        }
        for (const { l, data } of linkChanges) {
          await tx.partnerBusinessLink.update({ where: { id: l.id }, data: { linkCustomData: data } });
        }
      });
      log(`DONE ROLLBACK PROJECTS=${projectChanges.length} LINKS=${linkChanges.length}`);
      for (const line of await fingerprints()) log(line);
      return;
    }

    if (applied) throw new Error('既に適用済みです（二重に適用しない）');
    const next = transform(config);
    const changes = projects
      .map((p) => ({ p, data: markProject(p.projectCustomData || {}) }))
      .filter((c) => c.data);

    log('FIELD=' + JSON.stringify(next.projectFields.find((f) => f.key === FIELD)));
    log(`PROJECTS total=${projects.length} mark=${changes.length}`);
    for (const { p, data } of changes) log(`MARK ${p.projectNo} ${data[FIELD]}`);
    if (mode === 'dry') return;
    if (mode !== 'apply') throw new Error(`MODE が不正です: ${mode}`);

    await prisma.$transaction(async (tx) => {
      await tx.business.update({ where: { id: biz.id }, data: { businessConfig: next, version: { increment: 1 } } });
      for (const { p, data } of changes) {
        await tx.project.update({ where: { id: p.id }, data: { projectCustomData: data, version: { increment: 1 } } });
      }
    });
    log(`DONE MARKED=${changes.length}`);
    for (const line of await fingerprints()) log(line);
  })()
    .catch((error) => {
      log('FATAL=' + (error && error.message));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
