/**
 * エンティティ固有フィールドの定義。
 * businesses.businessConfig.{projectFields|customerFields|partnerFields} に格納される。
 * グローバル定義は system_settings.globalCustomerFields / globalPartnerFields に格納。
 */
export interface EntityFieldDefinition {
  /** JSONキー（custom_data のキー） */
  key: string;
  /** 表示ラベル */
  label: string;
  /** フィールドの型 */
  type: 'text' | 'textarea' | 'number' | 'date' | 'month' | 'select' | 'checkbox' | 'url' | 'formula';
  /** select型の選択肢 */
  options?: string[];
  /** formula型のみ: 計算式（例: 'unit_price * quantity'） */
  formula?: string;
  /** 入力必須か */
  required?: boolean;
  /** 入力ヒント・プレースホルダー */
  description?: string;
  /** 表示順 */
  sortOrder: number;
  /** 代理店ユーザーに表示するか */
  visibleToPartner?: boolean;
  /** 一覧画面のフィルターに表示するか */
  filterable?: boolean;
  /** 契約マスタ一覧にも表示するか（顧客/代理店フィールドのみ） */
  showOnProject?: boolean;
  /** 案件ムーブメントの案件情報欄に表示するか（案件フィールドのみ） */
  showOnMovement?: boolean;
  /**
   * number型のみ: 別の選択項目の値に応じて、保存時にサーバーが値を入れる（型ごとの単価など）。
   * 人は入力しない（フォーム・インライン編集・CSV取り込みに出さない）。
   * 解決と凍結の規則は src/lib/derived-fields.ts。
   */
  autoFill?: AutoFillRule;
  /** 収益確定のステータスにするとき、この項目が空なら保存を止める */
  requiredOnRevenueConfirm?: boolean;
}

/** 選択項目の値 → 入れる数値 の対応表 */
export interface AutoFillRule {
  /** 参照する選択項目のキー（例: reward_type） */
  sourceField: string;
  /** 選択肢 → 値（例: { 'クロージング型': 72000 }）。表に無い選択肢・未選択は null */
  values: Record<string, number>;
}

/**
 * 後方互換エイリアス。
 * 既存コードの ProjectFieldDefinition 参照をそのまま維持する。
 */
export type ProjectFieldDefinition = EntityFieldDefinition;
