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
  /**
   * select型の案件項目のみ: 代理店ごとの「基本の値」を初期値にする（報酬の型など）。
   * 基本の値は代理店×事業のリンクに持ち、案件ではそれを初期値にして案件ごとに変えられる。
   * 解決の規則は src/lib/derived-fields.ts。
   */
  partnerDefault?: PartnerDefaultRule;
}

/** 代理店ごとの基本の値を案件の初期値にする規則 */
export interface PartnerDefaultRule {
  /** 代理店×事業リンクの link_custom_data 上のキー（例: default_reward_type） */
  linkKey: string;
  /**
   * 案件の project_custom_data 上の印のキー（例: reward_type_is_override）。
   * true = この案件だけの設定（代理店の基本を変えても動かさない）。
   * 無い／false = 代理店の基本どおり。既存の「案件別の報酬上書き」と同じ考え方。
   */
  overrideFlagKey: string;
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
