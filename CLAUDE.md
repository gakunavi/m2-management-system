# m2-management-system プロジェクト指示

## 機能実装時の必須チェックリスト

新機能を実装した際、「ビルド成功」で完了とせず、以下の全経路を検証すること。

### データフロー全経路チェック（CRUD）

1. **CREATE（POST）**: スキーマに新フィールドがあるか → create処理で値を渡しているか → スキーマ外データ（linkCustomData, businessId等）は`.parse()`前に取り出しているか → 事業選択時にBusinessLinkが自動作成されるか
2. **READ（GET一覧）**: 新フィールドがselectに含まれるか → フォーマッターで正しく返るか
3. **READ（GET詳細）**: 同上 → 詳細画面に表示されるか
4. **UPDATE（PATCH）**: スキーマ外のフィールドは明示的に取り出しているか → マージ更新で既存値が消えないか
5. **インライン編集**: customPatchのbody生成 → API側の受け取り → 必要な付帯情報（businessId等）が欠落していないか
6. **フォーム編集**: unflattenDotKeysの変換 → APIへの送信 → 必要な付帯情報が含まれるか
7. **CSVエクスポート**: 一覧に絞り込みを追加したら、CSV APIでも同じ条件が効くか。**一覧APIとCSV APIは絞り込みロジックを共有すること**（`src/lib/project-filters.ts` / `src/lib/master-filters.ts`）。別々に `searchParams` を読むと「画面では絞れるがCSVは全件」になる

### テーブル設計からの逆算

中間テーブル（CustomerBusinessLink等）に属するデータを操作する場合、**常に外部キー（businessId等）が必要**。
以下の問いに答えること：
- そのデータはどのテーブルに格納されるか？
- 操作に必要な外部キーは何か？
- その外部キーはフロントから送信されるか？

### 呼び出し元の全画面差し替え確認

フックやユーティリティを作成・変更した場合、**古い静的importを使っている全画面をgrepで検出**し、全て差し替えること。
対象画面: 一覧 / 詳細 / 編集 / 新規 / クロスエンティティタブ（例: 案件詳細→顧客情報タブ）

```bash
# 例: customerDetailConfig を useCustomerConfig に差し替えた場合
grep -r "customerDetailConfig" src/app/ src/components/
# → ヒットした全ファイルを更新するまでタスク未完了
```

### 既存パターンとの対比

新エンティティにフィールドを追加する際、**既に同機能が動いているエンティティ（例: Project）のコードと対比**し、漏れを検出すること。

## アーキテクチャ概要

### Config駆動アーキテクチャ
- `EntityListConfig` / `EntityDetailConfig` / `EntityFormConfig` で一覧・詳細・フォームを宣言的に定義
- 動的フック（`useCustomerConfig`, `usePartnerConfig`, `useProjectConfig`）がカスタムフィールドを注入

### カスタムフィールドの3層構造

| レイヤー | 格納先 | スコープ | フック |
|---------|--------|---------|-------|
| グローバル定義 | `SystemSetting` | 全事業共通 | `useGlobalFieldDefinitions` |
| 事業別定義 | `Business.businessConfig` | 事業固有 | `useEntityFieldDefinitions` |
| グローバルデータ | `Customer.customerCustomData` / `Partner.partnerCustomData` | 本体モデル | 直接CRUD |
| 事業別データ | `CustomerBusinessLink.linkCustomData` / `PartnerBusinessLink.linkCustomData` | 中間テーブル | **businessId必須** |

### フラット展開キー命名規則

| 種別 | フォーマッターキー | 列キー | フォームキー |
|------|-------------------|--------|-------------|
| 顧客グローバル | `customerGlobal_xxx` | `customerGlobal_xxx` | `customerCustomData.xxx` |
| 顧客事業別 | `customerLink_xxx` | `customerLink_xxx` | `linkCustomData.xxx` |
| 代理店グローバル | `partnerGlobal_xxx` | `partnerGlobal_xxx` | `partnerCustomData.xxx` |
| 代理店事業別 | `partnerLink_xxx` | `partnerLink_xxx` | `linkCustomData.xxx` |

### 主要パターン

- **インラインPATCH**: `customPatch.extraBody` で付帯情報（businessId等）を送信。関数型も可（`(row) => ({ version, businessId })`）
- **クロスエンティティPATCH**: 案件一覧から顧客/代理店フィールドを直接編集。`customPatch.endpoint` で別エンティティのAPIを指定し、`extraBody` 関数で対象エンティティの `version` を動的に渡す
- **ダブルクリック編集**: `ColumnDef.doubleClickToEdit` + `singleClickHref` でリンク列（顧客名・代理店名）をシングルクリック→**別タブで開く** / ダブルクリック→編集に対応。250ms遅延タイマーでダブルクリック検出時に `window.open` をキャンセル。同一タブ遷移にすると一覧の絞り込み・列固定が失われるため `router.push` は使わないこと
- **通常PATCH**: `patchEndpoint` に `?businessId=X` クエリパラメータを付与（レスポンスで事業別データも展開するため）
- **フォームPATCH**: `config.extraSubmitData` で付帯情報を自動マージ
- **PATCHレスポンス整合性**: GETで返す全フィールドをPATCHレスポンスにも含めること（行全体置換でデータ消失防止）。特に案件PATCHではクロスエンティティのフラット展開フィールド（`customerName`, `customerVersion`, `partnerName`, `partnerVersion`等）を明示的に返す必要がある（`formatProject`だけではネスト構造のみで不足）
- **子エンティティPATCH**: 連絡先等の子テーブルPATCHレスポンスは親行と別スキーマ。行置換せず一覧invalidate（`isSameEntity`判定）
- **クロスエンティティキャッシュ**: 案件一覧から顧客/代理店を編集時、顧客/代理店の詳細・一覧キャッシュも無効化
- **案件のコピー**（`POST /api/v1/projects/:id/copy`）: 案件番号のみ新規採番し、**営業ステータスもそのまま引き継ぐ**。ムーブメントは pending で作り直し、進捗・ファイル・コメント・リマインダー・`revenueConfirmedAt`・`rewardSnapshot` は引き継がない。**収益確定ステータスのままコピーした場合は必ず `latchRevenueConfirmation` を通すこと**（省くと「確定ステータスなのに未確定」の不整合案件ができ、`/api/v1/rewards/warnings` が鳴り続ける）。当月計上になる旨は確認モーダルで警告している
- **Zodスキーマ外フィールド**: `body.xxx` で手動取り出し → マージ更新（POST/PATCH共通パターン）
- **新規作成時の事業リンク**: 顧客・代理店POST APIで `businessId` がある場合、自動的に `CustomerBusinessLink` / `PartnerBusinessLink` を作成。`linkCustomData` がある場合はカスタムデータも同時保存
- **楽観的ロック**: `version: { increment: 1 }` + 409 Conflict
- **手数料の凍結**: 収益確定時に実効料率を案件へ焼き付ける（下記「会計（手数料）の2系統と凍結」）。バックフィルは `version` を上げない（実効値が変わらないので編集中ユーザーに409を出す理由が無い）
- **ドット記法**: `unflattenDotKeys` / `flattenNestedToFormKeys` で変換

### 会計（手数料）の2系統と凍結

向きの違う2種類の手数料を扱う。混同すると粗利が逆側にズレるので、画面のラベルも必ず区別すること。

| | 意味 | 解決レイヤー（後勝ち） | 保存先 |
|---|---|---|---|
| **自社受取率** `CompanyShare` | メーカー → 自社。取扱高のうち自社売上になる分 | 事業デフォルト → **1次代理店** → 案件別上書き | `rewardConfig.companyShare` / `PartnerBusinessLink.companyShareSlots` / `Project.companyShareOverride` |
| **代理店支払手数料** `RewardSlots` | 自社 → 代理店 | 事業デフォルト → 代理店リンク → 案件別上書き | `rewardConfig.defaults` / `PartnerBusinessLink.rewardSlots` / `Project.rewardOverride` |

- **受取率は「代理店グループ単位」**。メーカーとの手数料は1次代理店との契約で決まるため、案件の担当が2次・3次でも階層を最上位まで遡って**1次代理店の値**を使う（`resolveTopPartnerCompanyShare`）。途中の段の設定は参照しない
- **受取率を保存できるのは1次代理店のリンクだけ**。2次以降に書けると「入力したのに効かない設定」が残るため、`validateCompanyShareTier` で API 入口から弾き、1次から降格したときは値をクリアする
- **P/L の表示判定は事業デフォルトだけで見ない**。`isCompanyShareUsedInBusiness` で代理店リンク・案件上書き・スナップショットまで見る。デフォルト未設定でも代理店別に設定している事業があるため

#### 収益確定のラッチ（どこで発火するか）

`revenueConfirmedAt` のセットと凍結は2箇所で行う。**片方だけに足すと取りこぼす**。

| 経路 | 実装 |
|---|---|
| `PATCH /projects/[id]` | ルート内にインライン。手動の日付訂正・確定解除・管理者によるスナップショット訂正まで扱う |
| 新規作成 POST / CSV取り込み | `latchRevenueConfirmation`（`src/lib/revenue-confirm-latch.ts`）を書き込み後に呼ぶ |

- **作成系にラッチが無いと永久に未確定のまま残る**。実際に本番で CSV 取り込み由来の5件を取りこぼしていた（2026-08-19に修復）。`/api/v1/rewards/warnings` は検出するだけの安全網で、人が見て直す前提
- ラッチはトランザクションの外で呼ぶ。スナップショットの組み立てが事業設定・代理店階層を読むため、案件が確定済みで存在している必要がある
- CSVのドライランは中身をロールバックするので対象外
- 確定日は `projectStatusChangedAt`（＝そのステータスになった月を計上月にする）。PATCH 経由と揃えている
- `version` は上げない。呼び出し元が直前に更新しており、二重に上がるため
- `batch` ルートは論理削除のみでステータスを変えないのでラッチ不要

#### 収益確定時の凍結（RewardSnapshot）

`revenueConfirmedAt` が **null → 非null** になった瞬間、その時点の実効料率を `Project.rewardSnapshot` へ丸ごと焼き付ける。

- **凍結する**: 自社受取率 / 階層各段の支払率 / 基準金額フィールド / 支払タイミング
- **凍結しない**: 取扱高そのもの（金額の入力ミスは直したら直ってほしい）/ 消費税率（明細書単位で小計に掛かるため案件ごとに持たせても合成できない）
- 凍結済み案件は**マスタも案件別上書きも参照しない**。訂正はスナップショットを直接編集する（案件詳細の報酬タブ・**管理者のみ**）
- 確定解除（null 化）でスナップショットも消え、再確定で最新料率を取り込み直せる
- 凍結後に階層へ新しい段が現れた場合、その段だけマスタから解決する（`snapshotNodeFor` が undefined を返す）。実在しない代理店に払い続けないため
- **受取と支払はセットで凍結する**。片方だけ凍結すると粗利＝受取−支払が結局動き、発行済み明細（`RewardEntry` は率・金額を保存済み）と画面の粗利が食い違う
- 既存の確定済み案件は `POST /api/v1/admin/backfill-reward-snapshots`（管理者・冪等・`dryRun` 可）で一括付与。実行時点の実効値を焼くので前後で金額は変わらない

解決の入口は `resolveEffectiveCompanyShare` / `settingForNode` / `effectiveRewardBaseField` / `effectiveCompanyShareBaseField` に集約されている。**料率を読む新しいコードはこれらを経由すること**（`config.shotBaseField` を直接読むと凍結が効かない）。`tests/lib/reward-snapshot.test.ts` に検証あり。

### 自動入力の項目と、収益確定時の必須（ロケ営業 LOCA）

2026-12-24 石井さん。LOCA は「報酬の型」で設置手数料の単価が決まる（クロージング型 72,000円／トスアップ型 48,000円・税別）。

- **単価は案件項目の定義に持つ**（`EntityFieldDefinition.autoFill = { sourceField, values }`）。事業マスタ→代理店支払手数料設定の「型ごとの単価」で直す。案件には保存のたびにサーバーが数値で入れる——**送られてきた値は使わない**（フォーム・一覧・CSV からは入力できない）
- **解決の入口は `src/lib/derived-fields.ts` の `deriveCustomData`**（自動入力 → 数式の順）。案件のカスタム項目を保存する新しい経路は `computeAllFormulas` を直接呼ばずにここを通すこと。通さないと単価が入らない
- **収益確定済みの案件は入れ直さない**（`frozen`）。事業マスタで単価を変えたら、未確定の案件だけ `rederiveUnconfirmedProjects` で入れ直す。確定済みで動くのは、その案件の型を変えたときだけ
- **設置済にするときの必須は項目の印 `requiredOnRevenueConfirm`**。収益確定ステータスにする保存（PATCH・POST・CSV）で、印の付いた項目が空なら止める。印の編集画面は無い（設定スクリプトで付ける）
- **見込みは数式項目**（`coalesce(unit_count, desired_unit_count)`）。`coalesce` は最初の空でない値を返す
- **KPI の `includeUndated`**: 計上月が空の案件も「いま見ている期間」に数える（カード・パイプライン・代理店別ランキング。推移グラフには載らない）。**印の無い事業では今までどおり月が空の案件は数えない**。`cardLabel` はカードの見出し——無い事業は今までどおり「最初の KPI の名前＋実績」
- **`rewardConfig.noCompanyShare`**: 自社取り分が無い事業の印。ダッシュボードの収益区画を案内文ごと出さない
- **LOCA には自社受取がある**（2026-12-25 石井さん。「自社取り分が無い事業」としたのは誤りだった）。設置1台あたり 2,400,000円 × 5％。案件項目「取扱高」（`handling_amount` = `expected_unit_count * 2400000`・代理店に見せない）を取り分の基準にして率 5％。単価は 事業マスタ→案件項目「取扱高」の数式、率は 事業マスタ→代理店支払手数料設定 で直す。計上対象は 3_内諾・4_設置日調整中・5_設置済。代理店報酬の基準は「見込み報酬額」（`expected_reward_amount`）——設置台数が空で設置希望台数だけの見込み案件でも報酬を粗利から引くため（設置済は設置台数が必須なので確定後は同じ金額）。設定を移すスクリプトは `scripts/loca-company-share.js`（同じスクリプトで「アタック審査」の選択肢に「要相談」も足した）
  - **`rewardConfig.companyShare.shareBaseIsGmv`**: 取扱高を「取り分の基準金額フィールド」から取る印。既定は手数料の基準金額から取る（取り分も手数料も同じ取扱高に掛ける事業が前提）。LOCA は手数料が「台数 × 型ごとの単価」で取扱高と別の金額なので、印が無いと取扱高の欄に報酬額が出る。印の編集画面は無い
  - **収益の区画も、計上月が空の案件を数える**（プライマリ KPI が `includeUndated` の事業だけ。`computeUndatedPL`）。KPI カードと同じく「いま見ている期間」の合計と案件別の内訳に足し、前月にも同じだけ足す。推移グラフには載らない。案件一覧の収益列も同じ。印の無い事業では読み出しもしない
  - **取扱高そのものは凍結されない**（凍結するのは率と基準項目の名前）。「取扱高」の数式の単価を変えると、確定済みの案件の自社受取も動く
- LOCA の設定を移したスクリプトは `scripts/loca-operations-config.js`（dump / dry / apply / rollback）
- **LOCA の案件は「顧客＝運営元（将来の LO）、案件＝施設（1施設1案件）」で入れる**（2026-12-31 石井さん）。ML管理システムが契約時に付ける LO番号（LO-008）は顧客項目 `lo_no`、施設番号（LO-008-001）は案件項目 `facility_no`（text・必須でない・代理店に出さない・ムーブメントに出さない）に持つ。**形の検査は入れない**（ML 側で番号を直すことがあるため）。項目を足したスクリプトは `scripts/loca-facility-no-field.js`
- **報酬の型は「代理店ごとの基本」＋「案件ごとの設定」の2段**（2026-12-24 石井さん）。案件項目の印 `partnerDefault = { linkKey, overrideFlagKey }` が付いた選択項目が対象。代理店の基本は代理店×事業リンクの `link_custom_data[linkKey]`（代理店詳細→関連事業の行で選ぶ。口は `PATCH /partners/:id/business-links/:linkId` の `projectDefaults`）、案件には**実際に効いている型をそのまま**持ち（自動入力・必須・集計は今までどおりその値を読む）、別に「この案件だけの設定」の印 `project_custom_data[overrideFlagKey]` を持つ——既存の「案件別の報酬上書き」と同じ考え方
  - 印はサーバーが決める（送られてきた値は使わない）。型が空→代理店の基本を入れる／人が基本と違う型にした→印を付ける／基本と同じ型に戻した→印を外す／型を変えずに保存→印が無ければ基本に合わせ直す
  - 代理店の基本を変えると、その代理店の**未確定かつ印の無い案件だけ**合わせ直す（`reapplyPartnerDefaultsToProjects`）。確定済み・印のある案件は動かさない
  - 解決は `deriveCustomData` の中（**代理店の基本 → 自動入力 → 数式** の順）。呼び出し側は `loadPartnerDefaults` で引いた値を `partnerDefaults` に渡す。**渡さない呼び出し（単価改定の入れ直し・コピー）は型も印も動かさない**。案件のカスタム項目を保存する新しい経路を作るときは必ず渡すこと
  - 一覧・詳細の表示（`partnerDefaultSuffix`）は、代理店の基本を案件の応答のフラット展開 `partnerLink_<linkKey>` から読む。**基本が未設定のときは印に関係なく「（代理店の基本は未設定）」**——基本が無いのに「基本どおり」と読めないように。型の値は消さない
  - 本番の設定を移すスクリプトは `scripts/loca-partner-reward-type.js`（dump / dry / apply / rollback）。適用時点で型が入っていた案件には印を付ける（基本が無いうちに人が選んだ型なので）

### 一覧の状態管理（EntityListTemplate）

- **URLが正**: 絞り込み・検索・ソート・ページ・表示件数・**選択中のビューID（`?view=`）** を `useEntityList` がURLに同期する。戻る操作・ブックマークでの復元がこれで成立する
- **デフォルトビューの自動適用**: URLに一覧状態がある場合はスキップする。適用すると戻ってきた直後にURL由来の状態を上書きしてしまうため
- **既定の絞り込み（`EntityListConfig.defaultFilters`）**: 適用の優先順位は **URL > デフォルトビュー > defaultFilters**。ただしビューとの優先は**キー単位**で判定する（`mergeViewFilters`）。ビューが値を持つキーはビューが勝ち、**持たないキーは defaultFilters で補う**。全体で後勝ちにすると、既定絞り込み機能より前に作られた `filters: {}` のビューが標準フィルタを丸ごと打ち消す（本番のデフォルトビューがこれで失注除外が効かなくなっていた）。絞り込み解除はキーごと削除されるため「未設定」と「意図的に解除」は区別できない——区別が必要になったらビュー側に解除マーカーを持たせること。契約マスタは失注ステータスを外した状態で開く（`useProjectConfig`）。**最終（受注済み等）は除外しない**——契約マスタは受注後こそ見る台帳で、ムーブメント（`excludeFinal: true`）とは除外の強さが違う。判定は `src/lib/status-defaults.ts` に集約
- **列設定のスコープ分離**: 「すべて」タブ＝グローバル設定（`user-preferences/table`）、自分のビュー＝ビューの `columnSettings`、共有ビュー＝セッション内ローカルのみ。**ビュー適用時にグローバル設定を書き換えないこと**（書き換えると「すべて」タブがビューの列構成に固定される）
- **「すべて」タブは全列強制表示**: `SpreadsheetTable` の `forceAllColumnsVisible` で `defaultVisible: false` も含め全列を表示し、非表示操作を受け付けない。CSVの対象列・ビュー新規保存時の初期状態も全列に揃える
- **デバウンス保存はunmountでフラッシュ**: `useTablePreferences` / `useSavedViews.updateViewSettings` は1秒デバウンス。クリーンアップで `clearTimeout` だけすると、列固定直後に画面遷移した場合に保存が消える
- **列設定のZodスキーマは共有する**: グローバル設定（`user-preferences/table`）と保存済みビュー（`saved-views` POST/PATCH）は同じ `PersistedColumnSettings` を保存する。スキーマを各ルートに書くと片方への追加を忘れ、**zodが未定義キーを黙って削除する**（保存レスポンスでキャッシュが上書きされ「設定した瞬間に元に戻る」）。定義は `src/lib/table-settings-schema.ts` に集約し、`tests/lib/table-settings-schema.test.ts` にドリフト検知あり
- **列設定の保存は「読み込み中」だけスキップ**: `preferences === null` は「未ロード」ではなく「保存レコード未作成」も含む。`if (!preferences) return` にすると新規ユーザーは列固定・列幅・列順を永久に保存できない。ロード完了フラグで判定する（`SpreadsheetTable` の `preferencesReady`）
- **パンくず `?from=`**: `buildFromParam(label, fallbackPath)` で生成し、遷移時点の `location.search` を含める。値は必ずURLエンコードし、ラベルは「最後のカンマ以降」で切り出す（クエリ内にカンマが入るため）。`Link href` での使用はSSRとのhydration不一致になるのでイベントハンドラ内でのみ使う

### 案件ムーブメントの並び替え

- 「案件情報」列の並び替え候補は **`showOnMovement` を立てた項目と一致させる**（受注予定月・顧客名・代理店名＋案件カスタム項目）。表示していない項目で並ぶと何順なのか画面から分からないため、候補用の新しいフラグは作らない
- 既定の並び順だけ事業ごとに `businessConfig.movementSettings.defaultSort` に保存する（事業マスタ→ムーブメントタブ）。候補から外れたキーは `resolveMovementDefaultSort` が無視する
- 並び替えは**取得済みの行に対するクライアント側ソート**。`GET /api/v1/projects/movements` は `updatedAt desc` で最大200件しか取らないため、1事業の案件が200件を超えたらAPI側の並べ替えへ移すこと
- 比較は `src/lib/movement-sort.ts` に集約。空値は昇順・降順とも常に末尾（`compareMovementSortValues` が direction ごと受け取るのはこのため）

### 一覧APIとCSVエクスポートAPIの絞り込み共有

一覧とCSVで別々に `searchParams` を読むと、**「画面では絞り込めるがCSVは全件」**という不一致が必ず発生する。絞り込みロジックは共通モジュールに集約すること。

| エンティティ | 共通モジュール | 関数 |
|-------------|--------------|------|
| 案件 | `src/lib/project-filters.ts` | `applyProjectListFilters` / `matchesCustomFieldFilters` |
| 顧客・代理店 | `src/lib/master-filters.ts` | `buildCustomerListWhere` / `buildPartnerListWhere` |

- **ロール別スコープは共通モジュールに含めない**。API ごとに要件が違うため呼び出し側の責務とする
- **適用順は「絞り込み → ロールスコープ」**。逆にするとユーザー指定の `filter[projectAssignedUserId]` 等でスコープを上書きできてしまう（実際に権限の穴になっていた）
- **カスタムフィールド絞り込み**はJSONカラムのためPrismaでは絞れない。取得後に `matchesCustomFieldFilters` でアプリ側フィルターを両APIに適用する
- `tests/lib/project-filters.test.ts` / `tests/lib/master-filters.test.ts` に**ドリフト検知**あり。ルート内で `searchParams.get('filter[...]')` を直接読むとテストが落ちる

### 代理店ユーザーに返す範囲（`src/lib/partner-view.ts`）

2026-12-31 石井さん。事業の設定（`businessConfig`）には自社受取の率・取扱高・代理店に出さない項目の定義が入っている。**代理店ユーザーが呼べる口は、設定をそのまま返さず必ず `src/lib/partner-view.ts` を通すこと**（口ごとに絞り込みを書かない）。

- **`GET /businesses` は id・事業コード・事業名だけ**。見せないものを削るのではなく見せるものを選ぶので、設定にキーが増えても漏れない。社内ユーザーの応答は変えない
- **代理店に出さない項目（`visibleToPartner` が無い項目も含む）を集計元にする KPI は、定義も集計値も出さない**。`kpiKey` で名指しされても出さない。主 KPI は残った中から選ぶ。該当の KPI しか無い事業では、金額と受注案件数が0になる
- **絞り込みと並び替えも見せる項目だけ受け付ける**。それ以外は無視する——値を返さなくても、件数や並び順から値を当てられるため。同じキーでも事業によって見せる・見せないが違うので、値は案件の事業ごとに絞ってから使う
- 数式の再計算はサーバー内部で全項目を使う（絞るのは応答と受け付けるキーだけ）
- 口ごとの検証は `tests/api/partner-visibility.test.ts`。**代理店が呼べる口を足したら、ここの一覧にも足すこと**

### ML管理システムとの双方向連携（ライト事業）

詳細は `docs/ml-sync-api.md`。設計上の勘所だけここに置く。

- **ライト事業の案件・顧客・顧客担当者は、画面と ML のどちらからでも直せ、いつも同じ値にする**（2026-11-06 石井さん）。**m2 に新しい項目を足したら ML の口にも入れること。** 事業マスタのカスタム項目は定義ごと返しているので項目追加だけなら自動で出るが、専用カラムを足したときは `src/lib/ml-project-fields.ts` / `src/lib/ml-customer-fields.ts` と仕様書の受付項目表に手で足す。閉じる項目は**理由を仕様書に書く**（今閉じているのは計算項目・表示用・顧客側の項目・社内の会計・営業担当の割り当て）
- **カスタム項目の入出力は `src/lib/ml-custom-fields.ts` に集約**。返すのは定義されている項目だけ（取り込みAPIの内部キー `contact_roles` / `mo_no_history` は返さない）、未入力は null でキーは落とさない、値と定義はキー集合も並びも同じ。書き込みは定義と突き合わせ（未定義キー・計算項目・型違い・選択肢違反は422）
- **専用のトップレベルキーがある項目は `custom_fields` から書かせない**（422）。2経路から違う値が来たときにどちらを採るか決めずに済ませるため。MO番号も同じ扱い（トップレベルの `mo_no` のみ）
- **顧客担当者の携帯（`customer_contacts.contact_mobile`）も両方に持ち、同じ値にする**（2026-11-07 石井さん）。ML の読み出しは `mobile`・書き込みは `contactMobile`、契約の読み出しは `contact_mobile` / `representative_mobile`。画面（一覧の「担当者携帯」列・担当者タブ・顧客CSV）も同じ列を通る。**代理店の担当者には足していない**（指示が顧客担当者だけだったため。足すときは `src/config/entities/partner.ts` / `format-partner.ts` / 代理店CSVも同じ形で揃える）
- **工業会・中企庁の日付は営業管理システムと ML の両方に持ち、同じ値にする**（2026-11-07 石井さん）。本番のライト事業に `industry_assoc_request_date` / `industry_assoc_application_date` / `industry_assoc_received_date` / `industry_assoc_fee_payment_date` / `industry_assoc_original_mailed_date` / `sme_agency_shared_date` / `sme_agency_application_date` / `sme_agency_approval_date` を追加済み（`custom_fields` 経由で読み書きできる）。**`tax_incentive_status` のキーは変えていない**——画面の名前だけ「強化税制ステータス」→「中企庁ステータス」に変えたので、キー名から中身を推し量らないこと
- **案件の着金ステータス（`payment_status`）も営業管理システムと ML の両方に持ち、同じ値にする**（2026-11-09 石井さん）。ML の「MO受注」の段階「着金確認」（`payment_received`）と対応する項目で、ほかの書類のステータス（申込書・販売契約書・運用契約書）と**同じ形**（select・必須でない・代理店に出さない・**初期値の仕組みは作らない**ので新しい案件は空のまま）。事業マスタのカスタム項目なので `custom_fields` にそのまま乗り、**ML の口のコードは足していない**。本番への追加は `scripts/light-payment-status-field.js`。**似た名前が3つあるので混ぜないこと**——`payment_status`（ステータス・カスタム項目）/ `payment_received_date`（着金日・`custom_fields` 外の専用キー）/ `payment_received`（段階の `step_code`）
- **事業マスタのカスタム項目を本番で直すときは `scripts/light-project-date-fields.js`**（`sh scripts/run-prod-task.sh <スクリプト> MODE=dump|dry|apply`）。本番 RDS は非公開サブネットかつ ECS Exec 無効なので、稼働中サービスと同じネットワークの単発タスクで回す。`MODE=dump` の出力が戻すための控えで、`docs/backups/` に残す。画面の PATCH と同じ書き込み（`projectFields` を入れ替えて `version` を+1）だけをする——お客様のデータ（`project_custom_data`）には触らない
- **`meta.project_custom_field_defs` は0件のときも返す**。`mo_no` が当たらない早期 return で meta を削ると「MO番号で絞ると ML の入力欄が消える」ことになる

- **受注予定月（`project_expected_close_month`）も ML から読み書きできる**（2026-11-09 石井さん。ML のマシン管理マスタでは「販売予定月」）。キーは `expected_close_month`、形式は `YYYY-MM` のみで他は422。**`projects` の専用カラムなので `custom_fields` には入らない**——カスタム項目と混ぜると保存先を間違える
- **案件の段階（ムーブメント）も両方から直せ、同じ値にする**（2026-11-08 石井さん）。ML の「MO受注」とライト事業の段階（工業会証明書発行〜共有フォルダ案内）は同じもの。口は `GET /api/integrations/projects/{project_no}/movements` と `PATCH .../movements/{step_code}`（状態・開始日・完了日）。段階の指定は **step_code**（ML は m2 の内部 id を持たない）。楽観ロックは `updated_at`（`project_movements` に version カラムが無いため）で**必須**。代理店向けの表示はこれまでどおりポータル
- **段階の変更は `project.movements.updated` で知らせる**（`project.updated` に混ぜない）。ML が読み直す口が別だから。顧客と担当者を分けているのと同じ理由
- **状態の自動日付は画面の編集モーダルと同じ規則にする**（`src/lib/project-movement-update.ts`）。編集モーダルは必ず両方の日付を送ってくるのでこの分岐を通るのは ML だけ。**規則がズレると「ML で飛ばすと完了日が入り、画面で飛ばすと入らない」になる**
- **段階の状態（未着手・進行中・完了・スキップ・不要）は札でしかない**。営業ステータス・報酬・収益確定・進捗の計算には影響しない。`skipped` と `unnecessary` の差は見た目（取り消し線の有無）と自動日付（`skipped` は開始日を残す）だけで、使う条件はコードに無い
- **更新ロジックは画面とMLで共有する**。案件は `src/lib/project-update.ts` の `applyProjectUpdate`、段階は `src/lib/project-movement-update.ts` の `applyMovementUpdate`、顧客は `src/lib/customer-update.ts` の `applyCustomerUpdate`、担当者は `src/lib/customer-contact-update.ts`。ルートはレスポンス整形と権限チェックだけを持つ。**コピーして別経路を書くと、ステータス変更の副作用（確定日ラッチ・手数料の凍結・通知）が片方だけに入る**
- **「誰が更新したか」は `UpdateActor`**（`src/lib/update-actor.ts`）に押し出してある。画面は `updated_by` に user.id が入り、ML は FK に載せられないので `integration_change_logs` に `ML：<名前>` と**項目名だけ**を残す（値は残さない）
- **ML 利用者名のヘッダー（`X-ML-User`）は UTF-8 のパーセントエンコード**。HTTP ヘッダーの値は Latin-1 しか運べないため、日本語をそのまま入れると落ちるか文字化けする
- **作成・CSV取り込み・コピー・一括削除でも知らせる**（2026-11-08 石井さん）。ML は知らせで来たまだ無い案件を、内諾・申請中・購入済みならその場で入れるので、**作成の知らせが無いと ML 側に写しができない**。論理削除・復元も同じ種別（`project.updated` / `customer.updated`）で送り、ML は読み直したときの 404 で「消えた」と判断する。**件数が何件あっても1件＝1通**（まとめると控え・再送の単位が崩れる）。まとめて送る入口は `notifyProjectsChangedToMl` / `notifyCustomersChangedToMl`、事業リンクの増減は `notifyCustomerLinkChangedToMl`（リンクが消えたあとは通常の入口では送れない）
- **`updateMany` で一括更新するときは、対象の行を更新の前に控える**。`updateMany` は影響した行を返さないため、あとから引くと「もともと消えていた分」と区別できない
- **通知のループ防止は実行者で判定する**（`isMlActor`）。判定は通知の入口（`src/lib/ml-scope.ts`）1箇所にあり、呼び出し側は条件を持たない。更新経路を増やしても漏れない
- **計算項目への書き戻しは 422 で弾く**。ライト事業の購入金額は「購入単価×台数」の数式項目で、共通の更新処理が保存前に再計算する。受け付けると ML が送った値が黙って消える（`assertNoFormulaFields`）
- **担当者の楽観ロックは `updated_at`**。`CustomerContact` に `version` カラムが無いため。案件・顧客は `version`
- **既存の契約読み出しAPI（`GET /api/integrations/contracts`）は version を返さない**。挙動を変えないため足していない。ML は編集直前に `GET /api/integrations/projects/{project_no}` を読む
- `/api/integrations/customers/[id]` は **GET が数値ID・PATCH が顧客コード**。Next.js が同じ階層で別名の動的セグメントを持てないため同じ `[id]` を共有している。顧客コードでの**読み出し**だけ `by-code/{customer_code}` に分けてある（既存の数値ID GET は取り込みの読み戻し検算用で口座を返すため、挙動を変えない）
- **MO番号は変えられるが、前の番号を必ず残す**。顧客取り込みAPIがこれをキーに顧客を引くため、履歴（`link_custom_data.mo_no_history`・古い順）を残し、取り込み・照合・契約の `mo_no` 絞り込みは「今の番号 → 前の番号」の順で探す。**前の番号で当たったときは今の番号を送信値へ戻さない**（人が意図した変更を巻き戻さない。warningsで知らせる）。他の顧客の今／前の番号との重複は画面400・ML422で止める。実装は `src/lib/mo-number.ts` に集約——**MO番号を読み書きする新しいコードはここを経由すること**
- ML への入口は**トップレベルの `mo_no` だけ**。`custom_fields.mo_no` は 422（2箇所から違う値が来たときにどちらを採るか決めずに済ませるため）。顧客の他の項目は画面で人が直せるもの全部を受け付ける（`src/lib/ml-customer-fields.ts`）
- **顧客の業種は名前でやり取りする**。m2 の内部IDを ML に覚えさせないため、読み出しで `industry_options`（選べる名前）も返し、書き込みは名前を解決する。未登録の名前は 422
- 通知の送信は `integration_outbox_events` 経由。**控えの作成だけ同期**で送信はレスポンス後。本番の cron が実運用されていないため、次の通知の発生時に期限の来た pending 行を拾う

## 技術スタック

- Next.js 14 App Router + TypeScript
- Prisma + PostgreSQL
- TanStack Query（キャッシュは `predicate` で前方一致無効化）
- Radix UI（`<SelectItem value="">` 禁止）
- Zustand（事業スコープ管理）
