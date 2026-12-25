/**
 * 案件のカスタム項目のうち、人が入力せずサーバーが決める値の扱い。
 *
 * 1. 自動入力（autoFill）… 選択項目の値に応じた数値を保存時に入れる。
 *    例: 報酬の型（クロージング型 / トスアップ型）→ 報酬単価。
 *    単価の表は項目定義（事業マスタ）が持ち、案件には「その時点の単価」を数値で保存する。
 *
 *    凍結の規則は手数料の凍結（RewardSnapshot）と同じ考え方にそろえる:
 *      - 収益確定前 … 保存のたびに表から入れ直す。事業マスタで表を変えたときは
 *        未確定の案件をまとめて入れ直す（rederiveUnconfirmedProjects）
 *      - 収益確定後 … 入れ直さない。事業マスタの単価を変えても確定済みの金額は動かない。
 *        例外は参照元（型）を人が変えたときだけ。型を変えるのは明示的な訂正なので、
 *        そのときの表の値を入れる
 *
 * 2. 収益確定時の必須（requiredOnRevenueConfirm）… 収益確定のステータスにするとき、
 *    空なら保存を止める。入れ忘れたまま 0 円で確定するのを防ぐ。
 *
 * 3. 代理店ごとの基本の値（partnerDefault）… 選択項目の初期値を代理店×事業のリンクから取る。
 *    例: 代理店の「基本の報酬の型」→ 案件の「報酬の型」。
 *    案件には実際に効いている値をそのまま持ち（自動入力・必須チェック・集計は今までどおり
 *    その値を読む）、別に「この案件だけの設定か」の印を持つ。
 *      - 値が空で保存された … 代理店の基本を入れる（印なし＝基本どおり）
 *      - 人が値を変えた … 基本と違えば印を付ける。基本と同じ値に戻せば印を外す
 *      - 値を変えずに保存した … 印が無ければ代理店の基本に合わせ直す。印があれば動かさない
 *      - 収益確定後 … 合わせ直さない
 *
 * 数式項目（formula）はここでは扱わない。呼び出し側はこの後に computeAllFormulas を呼ぶ。
 * 順序は必ず「代理店の基本 → 自動入力 → 数式」（後ろが前の値を参照するため）。
 */

import type { PrismaClient, Prisma } from '@prisma/client';
import type { ProjectFieldDefinition } from '@/types/dynamic-fields';
import { computeAllFormulas } from '@/lib/formula-evaluator';

type CustomData = Record<string, unknown>;

export function hasAutoFillFields(fields: ProjectFieldDefinition[]): boolean {
  return fields.some((f) => f.autoFill);
}

/** 人が入力しない項目か（フォーム・インライン編集・CSV取り込みから外す判定） */
export function isServerDerivedField(field: ProjectFieldDefinition): boolean {
  return field.type === 'formula' || !!field.autoFill;
}

function lookup(field: ProjectFieldDefinition, data: CustomData): number | null {
  const rule = field.autoFill;
  if (!rule) return null;
  const source = data[rule.sourceField];
  if (typeof source !== 'string' || source === '') return null;
  const value = rule.values[source];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface ApplyAutoFillOptions {
  /** 保存前の値。新規作成のときは null */
  existing?: CustomData | null;
  /** 収益確定済みか。true なら参照元が変わったときだけ入れ直す */
  frozen?: boolean;
  /**
   * 案件の代理店が持つ基本の値（代理店×事業リンクの link_custom_data）。
   * null = 代理店なし／リンクなし。undefined = 代理店の基本を解決しない
   * （事業マスタの単価改定のように、代理店と関係なく入れ直す場面）。
   */
  partnerDefaults?: CustomData | null;
}

export function hasPartnerDefaultFields(fields: ProjectFieldDefinition[]): boolean {
  return fields.some((f) => f.partnerDefault);
}

function optionOrNull(field: ProjectFieldDefinition, value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  // 選択肢から外れた値（事業マスタで選択肢を消したあとの古い基本など）は無いものとして扱う
  if (field.options && !field.options.includes(value)) return null;
  return value;
}

/** 代理店の基本の値。未設定なら null */
export function partnerDefaultValue(
  field: ProjectFieldDefinition,
  partnerDefaults: CustomData | null | undefined,
): string | null {
  if (!field.partnerDefault) return null;
  return optionOrNull(field, partnerDefaults?.[field.partnerDefault.linkKey]);
}

/**
 * 代理店ごとの基本の値を解決した新しいカスタムデータを返す（引数は書き換えない）。
 * 印（overrideFlagKey）は送られてきた値を使わず、ここで決める。
 */
export function applyPartnerDefaults(
  fields: ProjectFieldDefinition[],
  customData: CustomData,
  options: ApplyAutoFillOptions = {},
): CustomData {
  if (options.partnerDefaults === undefined) return { ...customData };
  const existing = options.existing ?? null;
  const result: CustomData = { ...customData };

  for (const field of fields) {
    const rule = field.partnerDefault;
    if (!rule) continue;

    const base = partnerDefaultValue(field, options.partnerDefaults);
    const submitted = typeof customData[field.key] === 'string' && customData[field.key] !== ''
      ? (customData[field.key] as string)
      : null;
    const previous = existing === null ? null : ((existing[field.key] as string | null | undefined) || null);
    const wasOverride = existing?.[rule.overrideFlagKey] === true;
    const changedByHand = existing === null || submitted !== previous;

    let value = submitted;
    let isOverride = wasOverride;
    if (changedByHand) {
      // 空にした＝代理店の基本へ戻す。確定済みでも人が直したものはそのまま受ける
      if (value === null) value = base;
      isOverride = value !== null && value !== base;
    } else if (!options.frozen && !wasOverride && base !== null) {
      value = base;
    }

    result[field.key] = value;
    if (isOverride) result[rule.overrideFlagKey] = true;
    else delete result[rule.overrideFlagKey];
  }
  return result;
}

/** 代理店の基本を取るための、案件の代理店×事業リンクの読み出し。対象の項目が無い事業では引かない */
export async function loadPartnerDefaults(
  prisma: PrismaClient | Prisma.TransactionClient,
  fields: ProjectFieldDefinition[],
  businessId: number,
  partnerId: number | null | undefined,
): Promise<CustomData | null | undefined> {
  if (!hasPartnerDefaultFields(fields)) return undefined;
  if (!partnerId) return null;
  const link = await prisma.partnerBusinessLink.findFirst({
    where: { businessId, partnerId },
    select: { linkCustomData: true },
  });
  return (link?.linkCustomData ?? null) as CustomData | null;
}

/**
 * 自動入力の項目を解決した新しいカスタムデータを返す（引数は書き換えない）。
 * 送られてきた値は使わない——自動入力の項目は人が決めるものではないため。
 */
export function applyAutoFill(
  fields: ProjectFieldDefinition[],
  customData: CustomData,
  options: ApplyAutoFillOptions = {},
): CustomData {
  const existing = options.existing ?? null;
  const result: CustomData = { ...customData };

  for (const field of fields) {
    const rule = field.autoFill;
    if (!rule) continue;

    const sourceUnchanged =
      existing !== null && (existing[rule.sourceField] ?? null) === (customData[rule.sourceField] ?? null);

    if (options.frozen && sourceUnchanged) {
      // 確定済み: 保存してある単価をそのまま保つ（送られてきた値でも上書きしない）
      result[field.key] = existing?.[field.key] ?? null;
      continue;
    }
    result[field.key] = lookup(field, customData);
  }
  return result;
}

/** 代理店の基本 → 自動入力 → 数式 の順で全部解決したカスタムデータを返す */
export function deriveCustomData(
  fields: ProjectFieldDefinition[],
  customData: CustomData,
  options: ApplyAutoFillOptions = {},
): CustomData {
  const based = hasPartnerDefaultFields(fields) ? applyPartnerDefaults(fields, customData, options) : customData;
  const filled = hasAutoFillFields(fields) ? applyAutoFill(fields, based, options) : { ...based };
  if (!fields.some((f) => f.type === 'formula')) return filled;
  return { ...filled, ...computeAllFormulas(fields, filled) };
}

function isBlank(field: ProjectFieldDefinition, value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true;
  // 台数 0 のまま確定しても報酬 0 円になるだけなので、数値は 0 以下も未入力と同じに扱う
  if (field.type === 'number') return typeof value !== 'number' || !Number.isFinite(value) || value <= 0;
  return false;
}

/** 収益確定に必要なのに空の項目の表示名。全部そろっていれば空配列 */
export function missingForRevenueConfirm(
  fields: ProjectFieldDefinition[],
  customData: CustomData | null,
): string[] {
  const data = customData ?? {};
  return fields
    .filter((f) => f.requiredOnRevenueConfirm && isBlank(f, data[f.key]))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => f.label);
}

/** 画面・CSV・ML で同じ文言にするための組み立て */
export function revenueConfirmBlockedMessage(statusLabel: string, missingLabels: string[]): string {
  return `「${statusLabel}」にするには ${missingLabels.map((l) => `「${l}」`).join('・')} の入力が必要です`;
}

/** 自動入力の表（項目キー → 表）が前後で変わったか */
export function autoFillRulesChanged(
  before: ProjectFieldDefinition[],
  after: ProjectFieldDefinition[],
): boolean {
  const pick = (fields: ProjectFieldDefinition[]): string =>
    JSON.stringify(
      fields
        .filter((f) => f.autoFill)
        .map((f) => [
          f.key,
          f.autoFill!.sourceField,
          Object.entries(f.autoFill!.values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        ])
        .sort(),
    );
  return pick(before) !== pick(after);
}

/**
 * 事業マスタで自動入力の表を変えたあと、未確定の案件を入れ直す。
 * 確定済み（revenueConfirmedAt あり）には触らない。
 *
 * 値が変わった案件だけ更新し、version を上げる（画面で開いたままの人の保存を
 * 409 にして、古い単価で上書きさせないため）。
 * 戻り値は更新した件数。
 */
export async function rederiveUnconfirmedProjects(
  prisma: PrismaClient | Prisma.TransactionClient,
  businessId: number,
  fields: ProjectFieldDefinition[],
): Promise<number> {
  const projects = await prisma.project.findMany({
    where: { businessId, revenueConfirmedAt: null },
    select: { id: true, projectCustomData: true },
  });

  let updated = 0;
  for (const project of projects) {
    const current = (project.projectCustomData ?? {}) as CustomData;
    const next = deriveCustomData(fields, current, { existing: current, frozen: false });
    if (JSON.stringify(next) === JSON.stringify(current)) continue;
    await prisma.project.update({
      where: { id: project.id },
      data: { projectCustomData: next as Prisma.InputJsonValue, version: { increment: 1 } },
    });
    updated += 1;
  }
  return updated;
}

/**
 * 代理店の基本の値を変えたあと、その代理店の未確定の案件を合わせ直す。
 * 「この案件だけの設定」の印がある案件と、確定済みの案件には触らない。
 * 値が変わった案件だけ更新して version を上げる。戻り値は更新した件数。
 */
export async function reapplyPartnerDefaultsToProjects(
  prisma: PrismaClient | Prisma.TransactionClient,
  businessId: number,
  partnerId: number,
  fields: ProjectFieldDefinition[],
  partnerDefaults: CustomData | null,
): Promise<number> {
  if (!hasPartnerDefaultFields(fields)) return 0;
  const projects = await prisma.project.findMany({
    where: { businessId, partnerId, revenueConfirmedAt: null },
    select: { id: true, projectCustomData: true },
  });

  let updated = 0;
  for (const project of projects) {
    const current = (project.projectCustomData ?? {}) as CustomData;
    const next = deriveCustomData(fields, current, { existing: current, frozen: false, partnerDefaults });
    if (JSON.stringify(next) === JSON.stringify(current)) continue;
    await prisma.project.update({
      where: { id: project.id },
      data: { projectCustomData: next as Prisma.InputJsonValue, version: { increment: 1 } },
    });
    updated += 1;
  }
  return updated;
}
