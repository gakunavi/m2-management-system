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
 * 数式項目（formula）はここでは扱わない。呼び出し側はこの後に computeAllFormulas を呼ぶ。
 * 順序は必ず「自動入力 → 数式」（数式が自動入力の値を参照するため）。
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

/** 自動入力 → 数式 の順で全部解決したカスタムデータを返す */
export function deriveCustomData(
  fields: ProjectFieldDefinition[],
  customData: CustomData,
  options: ApplyAutoFillOptions = {},
): CustomData {
  const filled = hasAutoFillFields(fields) ? applyAutoFill(fields, customData, options) : { ...customData };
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
