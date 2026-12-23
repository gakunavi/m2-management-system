// ============================================
// 事業を1つ追加する（本番 DB 用の単発スクリプト）: ライト事業（ロケ営業）= LOCA
// ============================================
//
// 2026-12-24 石井さん「今のライト事業（LIGHT）はマシン販売用。これとは別に、代理店が
// 設置先（ロケ）を開拓する営業を管理する事業を足す。広告営業用も同じ形で足す予定」
//
// 画面（事業マスタ）で入れるのと同じものを、同じ形で書く。コードの改修は無い:
//   businesses                   1行（business_config に 案件項目・顧客項目・KPI・報酬設定）
//   business_status_definitions  営業ステータス
//   movement_templates           ムーブメントの段階
// 既にある事業（LIGHT など）の行には触らない。案件・顧客・代理店のデータも作らない。
//
// **別の事業を足すときは、この下の DEF だけ差し替えた写しを作る**（処理は共通）。
//
// 使い方（本番は VPC 内からしか RDS に届かないので ECS の単発タスクで回す）:
//   sh scripts/run-prod-task.sh <このスクリプトを縮めたもの> MODE=dump
//     MODE=dump     … 今の状態を出すだけ（同じコードの事業があるか・他の事業の指紋）
//     MODE=dry      … 入れる中身を出すだけ（書かない）
//     MODE=apply    … 書く。同じコードの事業が既にあれば何も書かずに止まる
//     MODE=rollback … 足した事業を消す。案件・顧客リンク・代理店リンクが1件でもあれば止まる
//
// ECS の command 上書きは 8192 バイト上限で、このままでは超える。縮めてから渡す:
//   npx esbuild scripts/add-business-loca.js --minify --charset=utf8 --outfile=<縮めた先>
//
// 出力の `FP <事業コード> <指紋>` は、その事業の設定（事業の行・ステータス・段階）の
// ハッシュ。apply の前後で他の事業の指紋が同じなら、他の事業は変わっていない。

// 表は「1行＝1件、項目は | 区切り」で書く（ECS の上書きは 8192 バイトまでで、
// 配列で書くと引用符のぶんで収まらない）。値に | と改行は使えない。
const DEF = {
  code: 'LOCA',
  name: 'ライト事業（ロケ営業）',
  // 営業ステータス: コード|名前|色|印（最終・失注・収益確定）。並びは上から。
  // 3_内諾 はライト事業と同じコード（段階の informal_consent と同じ名前にしない）
  statuses: `
not_started|0_未着手|#94a3b8|
appointment|1_アポ中|#3b82f6|
negotiation|2_商談中|#f59e0b|
informal_approval|3_内諾|#8b5cf6|
install_scheduling|4_設置日調整中|#06b6d4|
installed|5_設置済|#22c55e|最終,収益確定
on_hold|8_保留|#64748b|
ng|9_NG|#ef4444|最終,失注`,
  // 顧客の事業別項目（customer_business_links.link_custom_data に入る）。形は案件項目と同じ
  customerFields: `
lo_no|LO番号|text||代理店×`,
  // 案件項目: キー|名前|型|中身|印
  //   中身 … select は選べる値（/ 区切り）、formula は数式、それ以外は入力のヒント
  //   印   … 必須 / 代理店×（代理店に見せない）。印が無ければ「必須でない・代理店に見せる」
  projectFields: `
facility_name|施設名|text||必須
reward_type|報酬の型|select|クロージング型/トスアップ型
attack_screening|アタック審査|select|0_照合待ち/1_調査中/2_OK/3_保留/9_NG（当会で対応中）/9_NG（設置対象外）
screening_memo|審査メモ|text
research_doc_url|調査資料|url
attractiveness|魅力度|select|1_S/2_A/3_B/4_C/5_D
attractiveness_reason|魅力度の理由|text
progress|進捗|text
facility_type|種別|select|役所/城/神社仏閣/観光地/公園/道の駅/学校/公共施設/民間施設/駐車場/その他
prefecture|都道府県|text
city|市区町村|text
contact_department|窓口部署|text
ad_permission|広告許可|select|要確認/両方OK/ガイドのみ/看板のみ
desired_unit_count|設置希望台数|number
unit_count|設置台数|number
reward_unit_price|報酬単価|number|クロージング型=72000、トスアップ型=48000（税別）
reward_base_amount|報酬基準額|formula|unit_count * reward_unit_price
oogosho_meeting_date|大御所会打合せ日|date
contract_date|契約締結日|date
first_install_date|初回設置日|date
loca_folder_url|ロケフォルダ|url||代理店×`,
  // ムーブメント: step_code|名前。全て代理店に見せる。担当は名前の先頭に付ける
  // （担当を出す専用の欄が無いため）。ステータス・項目との連動は付けない
  movements: `
candidate_shared|【代理店】アプローチ可能な場所を共有
feasibility_review|【弊社】候補地の設置可否を精査
review_result_shared|【弊社】精査結果を代理店に共有
approach|【代理店／トスアップ型は弊社】設置候補先へアプローチ
informal_consent|【代理店／トスアップ型は弊社】設置の内諾を取得
site_photos_shared|【代理店】設置予定場所の写真・Googleマップのスクリーンショットを共有
priority_decided|【弊社】設置希望箇所の優先順位を決定し共有
location_fixed|【弊社】設置先と協議し、設置場所・設置位置を決定
contract_signed|【弊社】設置先と設置契約を締結`,
  // KPI: キー|名前|単位|集計する項目|印（主）。集計は合計。
  // 対象ステータスは kpiStatus、計上月の基準は受注予定月（画面の既定と同じ）。
  // 主KPIは金額の方（契約マスタ一覧の報酬額の列は主KPIの対象・計上月で出るため）
  kpis: `
units|設置台数|台|unit_count
reward_amount|報酬額|円|reward_base_amount|主`,
  kpiStatus: 'installed',
  kpiDateField: 'projectExpectedCloseMonth',
  // 報酬: 基準額の100%を担当代理店へ、当月払い。自社受取率（companyShare）は設定しない
  rewardConfig: {
    defaults: { shot: { direct: { type: 'rate', value: 100 } } },
    shotBaseField: 'reward_base_amount',
    stockBaseField: null,
    taxRate: 10,
    paymentTiming: 'same',
    closingDay: null,
    companyShare: {},
  },
};

const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

function unique(values, what) {
  if (new Set(values).size !== values.length) throw new Error(`${what} が重複しています`);
  for (const v of values) if (!KEY_PATTERN.test(v)) throw new Error(`${what} の形式が不正です: ${v}`);
}

/** 表（1行＝1件、| 区切り）を配列にする */
const rows = (table) => table.trim().split('\n').map((line) => line.split('|'));

/** 項目の定義（案件・顧客で同じ形）。JSON のキーの並びは既存の定義にそろえている */
const toFields = (table) =>
  rows(table).map(([key, label, type, body = '', marks = ''], i) => ({
    key,
    type,
    label,
    ...(type === 'select' ? { options: body.split('/') } : {}),
    ...(type === 'formula' ? { formula: body } : {}),
    ...(body && type !== 'select' && type !== 'formula' ? { description: body } : {}),
    required: marks.includes('必須'),
    sortOrder: i + 1,
    visibleToPartner: !marks.includes('代理店×'),
  }));

/** DEF から、DB に書く形（画面が保存するのと同じ形）を作る。DB は読まない */
function build(def) {
  const statuses = rows(def.statuses).map(([statusCode, statusLabel, statusColor, marks = ''], i) => ({
    statusCode,
    statusLabel,
    statusPriority: i + 1,
    statusColor,
    statusIsFinal: marks.includes('最終'),
    statusIsLost: marks.includes('失注'),
    isRevenueConfirmed: marks.includes('収益確定'),
    statusSortOrder: i,
    statusIsActive: true,
  }));
  const projectFields = toFields(def.projectFields);
  const customerFields = toFields(def.customerFields);
  const movements = rows(def.movements).map(([stepCode, stepName], i) => ({
    stepNumber: i + 1,
    stepCode,
    stepName,
    visibleToPartner: true,
  }));
  const kpiDefinitions = rows(def.kpis).map(([key, label, unit, sourceField, marks = ''], i) => ({
    key,
    label,
    unit,
    aggregation: 'sum',
    sourceField,
    statusFilter: [def.kpiStatus],
    dateField: def.kpiDateField,
    isPrimary: marks.includes('主'),
    sortOrder: i,
  }));

  // 書く前に確かめる。キー・コードは作ったあと変えられない
  unique(statuses.map((s) => s.statusCode), 'ステータスのコード');
  unique(projectFields.map((f) => f.key), '案件項目のキー');
  unique(customerFields.map((f) => f.key), '顧客項目のキー');
  unique(movements.map((m) => m.stepCode), '段階のコード');
  unique(kpiDefinitions.map((k) => k.key), 'KPIのキー');
  const fieldKeys = new Set(projectFields.map((f) => f.key));
  const statusCodes = new Set(statuses.map((s) => s.statusCode));
  for (const f of projectFields) {
    if (f.type === 'select' && new Set(f.options).size !== (f.options || []).length) {
      throw new Error(`${f.key} の選べる値が重複しています`);
    }
    for (const ref of f.formula ? f.formula.match(/[a-z_][a-z0-9_]*/g) : []) {
      if (!fieldKeys.has(ref)) throw new Error(`${f.key} の数式が無い項目を見ています: ${ref}`);
    }
  }
  for (const m of movements) if (m.stepName.length > 100) throw new Error(`段階名が長すぎます: ${m.stepCode}`);
  for (const k of kpiDefinitions) {
    if (!fieldKeys.has(k.sourceField)) throw new Error(`KPI ${k.key} が無い項目を見ています`);
  }
  if (!statusCodes.has(def.kpiStatus)) throw new Error('KPI の対象ステータスがありません');
  if (!fieldKeys.has(def.rewardConfig.shotBaseField)) throw new Error('報酬の基準額の項目がありません');
  if (kpiDefinitions.filter((k) => k.isPrimary).length !== 1) throw new Error('主KPIは1つにしてください');

  // 画面の KPI 保存と同じ: 主KPIから revenueRecognition も作る（後方互換のキー）
  const primary = kpiDefinitions.find((k) => k.isPrimary);
  const businessConfig = {
    projectFields,
    customerFields,
    kpiDefinitions,
    revenueRecognition: {
      statusCode: def.kpiStatus,
      amountField: primary.sourceField,
      dateField: primary.dateField,
    },
    rewardConfig: def.rewardConfig,
  };
  return { code: def.code, name: def.name, businessConfig, statuses, movements };
}

module.exports = { DEF, build };

// ここから下は実行したときだけ。テスト（tests/scripts/）は変換だけを取り出したいので
// `FIELD_SCRIPT_EXPORT_ONLY=1` を立ててから require する。
// （`require.main === module` では判定できない。run-prod-task.sh は本文を `node -e` に
//   流し込み、そのとき `require.main` は undefined になる）
if (!process.env.FIELD_SCRIPT_EXPORT_ONLY) {
  const { PrismaClient } = require('@prisma/client');
  const { createHash } = require('crypto');
  const prisma = new PrismaClient();
  const log = (line) => console.log(line);

  /** 事業ごとの設定の指紋（事業の行・ステータス・段階）。前後で比べて変わっていないことを見る */
  const fingerprints = async () => {
    const businesses = await prisma.business.findMany({
      orderBy: { id: 'asc' },
      include: {
        statusDefinitions: { orderBy: { id: 'asc' } },
        movementTemplates: { orderBy: { id: 'asc' } },
      },
    });
    return businesses.map((b) => {
      const hash = createHash('sha256').update(JSON.stringify(b)).digest('hex').slice(0, 16);
      return `FP ${b.businessCode} id=${b.id} v=${b.version} ${hash}`;
    });
  };

  (async () => {
    const mode = process.env.MODE || 'dump';
    const next = build(DEF);
    const existing = await prisma.business.findFirst({
      where: { businessCode: { equals: next.code, mode: 'insensitive' } },
      select: { id: true, businessCode: true, businessName: true, version: true },
    });
    log(`MODE=${mode} CODE=${next.code} EXISTS=${existing ? `id=${existing.id}` : 'no'}`);
    for (const line of await fingerprints()) log(line);
    if (mode === 'dump') return;

    if (mode === 'rollback') {
      if (!existing) throw new Error(`${next.code} がありません（消すものが無い）`);
      const where = { businessId: existing.id };
      const used = {
        projects: await prisma.project.count({ where }),
        customerLinks: await prisma.customerBusinessLink.count({ where }),
        partnerLinks: await prisma.partnerBusinessLink.count({ where }),
      };
      log('USED=' + JSON.stringify(used));
      if (used.projects + used.customerLinks + used.partnerLinks > 0) {
        throw new Error('案件かリンクがあるので消しません（事業を無効にして隠すこと）');
      }
      await prisma.$transaction([
        prisma.movementTemplate.deleteMany({ where }),
        prisma.businessStatusDefinition.deleteMany({ where }),
        prisma.business.delete({ where: { id: existing.id } }),
      ]);
      log(`DONE ROLLBACK id=${existing.id}`);
      for (const line of await fingerprints()) log(line);
      return;
    }

    // 入れる中身をそのまま出す（1行＝1種類。dry の出力が apply で書く内容）
    const { businessConfig: cfg } = next;
    log('STATUSES=' + JSON.stringify(next.statuses));
    log('MOVEMENTS=' + JSON.stringify(next.movements));
    for (const key of Object.keys(cfg)) log(`CONFIG.${key}=` + JSON.stringify(cfg[key]));
    if (mode === 'dry') return;
    if (mode !== 'apply') throw new Error(`MODE が不正です: ${mode}`);
    if (existing) throw new Error(`${next.code} は既にあります（二重に作らない）`);

    // 表示順は今ある事業の最後。事業の行と定義は1つのトランザクションで書く
    const max = await prisma.business.aggregate({ _max: { businessSortOrder: true } });
    const created = await prisma.$transaction(async (tx) => {
      const business = await tx.business.create({
        data: {
          businessCode: next.code,
          businessName: next.name,
          businessConfig: cfg,
          businessSortOrder: (max._max.businessSortOrder ?? 0) + 1,
        },
      });
      const businessId = business.id;
      await tx.businessStatusDefinition.createMany({
        data: next.statuses.map((s) => ({ ...s, businessId })),
      });
      await tx.movementTemplate.createMany({
        data: next.movements.map((m) => ({ ...m, businessId })),
      });
      return business;
    });
    log(`DONE id=${created.id} STATUSES=${next.statuses.length} FIELDS=${cfg.projectFields.length} MOVEMENTS=${next.movements.length}`);
    for (const line of await fingerprints()) log(line);
  })()
    .catch((error) => {
      log('FATAL=' + (error && error.message));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
