// ============================================
// LOCA（ライト事業（ロケ営業））の案件項目に「施設番号」を足す
// （本番 DB 用の単発スクリプト）
// ============================================
//
// 2026-12-31 石井さん「LOCA の案件は 顧客＝運営元（将来の LO）、案件＝施設（1施設1案件）で入れる」
// ML管理システムは契約になった時に LO番号（LO-008）と施設番号（LO-008-001）を付ける。
// 1つの LO に施設が複数あるので、m2 の案件と ML の施設を結ぶ項目を案件に持つ。
// LO番号は顧客項目 lo_no として既にある。
//
// 変えるもの:
//   事業の設定  案件項目「施設番号」（facility_no・text・必須でない・代理店に出さない・
//               案件ムーブメントに出さない）を loca_folder_url の手前に足す
// 値の形（LO-008-001）の検査は入れない（ML 側で番号を直すことがあるため）。
// 案件のデータ（project_custom_data）・顧客・代理店・報酬の設定・ほかの事業には触らない。
// 戻すときも項目の定義を外すだけで、案件に入っている値は消さない。
//
// 使い方:
//   sh scripts/run-prod-task.sh <このファイル> MODE=dump     今の設定を出す（控え）
//   sh scripts/run-prod-task.sh <このファイル> MODE=dry      書く中身を出す（書かない）
//   sh scripts/run-prod-task.sh <このファイル> MODE=apply    書く。適用済みなら止まる
//   sh scripts/run-prod-task.sh <このファイル> MODE=rollback 項目の定義を外して適用前の形へ戻す

const CODE = 'LOCA';

// 足す項目。キーの並びは既存の定義（画面が保存する形）にそろえている。
// showOnMovement を持たない＝案件ムーブメントに出さない
const FIELD = {
  key: 'facility_no',
  type: 'text',
  label: '施設番号',
  required: false,
  visibleToPartner: false,
};
// この項目の手前に入れる
const BEFORE_FIELD = 'loca_folder_url';

const isApplied = (config) => (config.projectFields || []).some((f) => f.key === FIELD.key);
const renumber = (fields) => fields.map((f, i) => ({ ...f, sortOrder: i + 1 }));
/** 既存の定義と同じキーの並び（key, type, label, required, sortOrder, visibleToPartner）にする */
const withOrder = ({ visibleToPartner, ...rest }, sortOrder) => ({ ...rest, sortOrder, visibleToPartner });

/** 適用後の設定を返す（引数は書き換えない） */
function transform(config) {
  const fields = config.projectFields || [];
  if (isApplied(config)) throw new Error(`案件項目 ${FIELD.key} が既にあります`);
  if (!fields.some((f) => f.key === BEFORE_FIELD)) throw new Error(`案件項目 ${BEFORE_FIELD} がありません`);
  const next = [];
  for (const f of fields) {
    if (f.key === BEFORE_FIELD) next.push(withOrder(FIELD, 0));
    next.push(f);
  }
  return { ...config, projectFields: renumber(next) };
}

/** 適用前の設定へ戻す（項目の定義を外す） */
function revert(config) {
  return { ...config, projectFields: renumber(config.projectFields.filter((f) => f.key !== FIELD.key)) };
}

module.exports = { FIELD, BEFORE_FIELD, transform, revert, isApplied };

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
    return all.map(
      (b) => `FP ${b.businessCode} id=${b.id} v=${b.version} ${fp(b)} updatedAt=${b.updatedAt.toISOString()}`,
    );
  };

  const fieldList = (config) => config.projectFields.map((f) => `${f.sortOrder} ${f.key} ${f.type}`).join(' | ');
  // projectFields のほかは変えていないこと
  const rest = (config) => JSON.stringify({ ...config, projectFields: null });
  // 案件項目のうち、足す項目と並び番号のほかは変えていないこと
  const fieldsRest = (config) =>
    JSON.stringify(config.projectFields.filter((f) => f.key !== FIELD.key).map((f) => ({ ...f, sortOrder: 0 })));

  (async () => {
    const mode = process.env.MODE || 'dump';
    const biz = await prisma.business.findFirst({ where: { businessCode: CODE } });
    if (!biz) throw new Error(`${CODE} がありません`);
    const config = biz.businessConfig;
    const applied = isApplied(config);
    log(`MODE=${mode} CODE=${CODE} id=${biz.id} v=${biz.version} APPLIED=${applied ? 'yes' : 'no'}`);
    for (const line of await fingerprints()) log(line);

    if (mode === 'dump') {
      log('FIELDS=' + fieldList(config));
      log('FIELD=' + JSON.stringify(config.projectFields.find((f) => f.key === FIELD.key) || null));
      log('PROJECT_FIELDS_JSON=' + JSON.stringify(config.projectFields));
      // 案件には書かない。値が入っている件数だけ出す（戻すときに値を消さないことの確認用）
      const projects = await prisma.project.findMany({
        where: { businessId: biz.id },
        orderBy: { id: 'asc' },
        select: { projectNo: true, version: true, projectCustomData: true },
      });
      log(
        'PROJECTS=' +
          JSON.stringify(
            projects.map((p) => ({
              projectNo: p.projectNo,
              version: p.version,
              [FIELD.key]: (p.projectCustomData || {})[FIELD.key] ?? null,
            })),
          ),
      );
      return;
    }

    let next;
    if (mode === 'rollback') {
      if (!applied) throw new Error('適用されていません（戻すものが無い）');
      next = revert(config);
    } else {
      if (applied) throw new Error('既に適用済みです（二重に適用しない）');
      next = transform(config);
    }

    log('FIELDS_BEFORE=' + fieldList(config));
    log('FIELDS_AFTER=' + fieldList(next));
    log('FIELD=' + JSON.stringify(next.projectFields.find((f) => f.key === FIELD.key) || null));
    log(`OTHER_KEYS_SAME=${rest(config) === rest(next) ? 'yes' : 'no'}`);
    log(`OTHER_FIELDS_SAME=${fieldsRest(config) === fieldsRest(next) ? 'yes' : 'no'}`);
    if (mode === 'dry') return;
    if (mode !== 'apply' && mode !== 'rollback') throw new Error(`MODE が不正です: ${mode}`);

    // 画面の保存と同じ書き込み（設定を入れ替えて version を +1）。案件には書かない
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
