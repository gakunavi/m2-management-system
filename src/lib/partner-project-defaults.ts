/**
 * 代理店×事業のリンクに持つ「案件の基本の値」（基本の報酬の型など）の読み書き。
 *
 * どの項目が対象かは事業マスタの案件項目の定義（partnerDefault）が決める。
 * 値は link_custom_data の partnerDefault.linkKey に入れる。
 * 案件側の解決は src/lib/derived-fields.ts。
 */

import type { ProjectFieldDefinition } from '@/types/dynamic-fields';
import { partnerDefaultValue } from '@/lib/derived-fields';

type CustomData = Record<string, unknown>;

/** 画面へ返す形。key は案件項目のキー */
export interface PartnerProjectDefaultField {
  key: string;
  label: string;
  options: string[];
  value: string | null;
}

export function projectFieldsOf(businessConfig: unknown): ProjectFieldDefinition[] {
  const config = businessConfig as { projectFields?: ProjectFieldDefinition[] } | null;
  return config?.projectFields ?? [];
}

export function serializePartnerProjectDefaults(
  fields: ProjectFieldDefinition[],
  linkCustomData: unknown,
): PartnerProjectDefaultField[] {
  const data = (linkCustomData ?? {}) as CustomData;
  return fields
    .filter((f) => f.partnerDefault)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => ({
      key: f.key,
      label: f.label,
      options: f.options ?? [],
      value: partnerDefaultValue(f, data),
    }));
}

export type MergePartnerProjectDefaultsResult =
  | { ok: true; linkCustomData: CustomData; changed: boolean }
  | { ok: false; message: string };

/**
 * 入力（案件項目のキー → 値。null・空文字は未設定）を link_custom_data へ入れた新しい値を返す。
 * 対象でない項目・選択肢に無い値は受け付けない。
 */
export function mergePartnerProjectDefaults(
  fields: ProjectFieldDefinition[],
  linkCustomData: unknown,
  input: Record<string, string | null>,
): MergePartnerProjectDefaultsResult {
  const next: CustomData = { ...((linkCustomData ?? {}) as CustomData) };
  let changed = false;

  for (const [fieldKey, raw] of Object.entries(input)) {
    const field = fields.find((f) => f.key === fieldKey && f.partnerDefault);
    if (!field?.partnerDefault) {
      return { ok: false, message: `「${fieldKey}」は代理店ごとの基本を持てる項目ではありません` };
    }
    const value = raw === '' ? null : raw;
    if (value !== null && !(field.options ?? []).includes(value)) {
      return { ok: false, message: `基本の${field.label}「${value}」は選択肢にありません` };
    }
    const { linkKey } = field.partnerDefault;
    if (partnerDefaultValue(field, next) !== value) changed = true;
    if (value === null) delete next[linkKey];
    else next[linkKey] = value;
  }
  return { ok: true, linkCustomData: next, changed };
}
