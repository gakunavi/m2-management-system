# 連携トークンの入れ替え手順（案）

ML管理システムと営業管理システム（m2）の間で使う Bearer トークン2本を入れ替えるときの
段取り。**まだ実行していない案**。

> 2026-12-06 石井さん：「ML の公開が落ち着いたあとで入れ替えます。今日は触らないでください。」
> 2026-12-09 石井さん：「案A で、`m2/integration-api-token`（書き込み用）を作り直す準備を」

入れ替えが必要になった理由: 2026-12-06 の作業中、`~/.m2_env` の変数名を見るつもりで
かけた `grep` が、書き込み用・読み出し用の両トークンの値をセッションのログへ出した。
外部へは出ていないが、記録に残ったため入れ替える。

**読み出し用も同じときに記録へ出ている。** 2026-12-09 の指示は書き込み用だけだが、
この手順書は2本とも同じ回で入れ替える形で書いてある（§8 の決めてほしいこと）。

---

## 1. 対象と持ち主

| 用途 | m2 の env | Secrets Manager | ML（Vercel）の env |
|---|---|---|---|
| 書き込み（顧客取り込み・案件/顧客/担当者/段階の更新） | `INTEGRATION_API_TOKEN` | `m2/integration-api-token` | `M2_WRITE_TOKEN` |
| 読み出し（契約・案件・顧客・担当者・段階の読み出し） | `INTEGRATION_READONLY_TOKEN` | `m2/integration-readonly-token` | `M2_READONLY_TOKEN` |

- **2本は必ず別の値にする。** 相互に通らない分離（読み出しトークンで書き込みAPIは401、
  逆も401）が、同じ値にすると意味を失う
- ほかの持ち主: **このMacの `~/.m2_env`**（`M2_API_BASE_PROD` / `M2_API_TOKEN_PROD` /
  `M2_API_TOKEN_READ_PROD`・手で curl 検証する用・600・git管理外）。入れ替えたらここも直す
- 把握しているのは ML と `~/.m2_env` だけ。**ほかに持っている所があれば同時に差し替える**

### どの口がどちらのトークンか（2026-12-09 確認）

書き込みは `src/lib/integration-write.ts` の `handleIntegrationWrite` が
`kind: 'write'` で受ける。読み出しは各 GET が `kind: 'read'` を指定する。
**例外**: 顧客の照合・取り込みの口は GET も**書き込み用**トークン。

| 口 | トークン |
|---|---|
| `GET /api/integrations/customers`（照合）・`GET /api/integrations/customers/{id}`・`POST /api/integrations/customers/import` | 書き込み用 |
| `PATCH /api/integrations/projects/{project_no}`・`PATCH .../movements/{step_code}`・`PATCH /api/integrations/customers/{customer_code}`・担当者の `POST`/`PATCH` | 書き込み用 |
| `GET /api/integrations/contracts`・`GET .../projects/{project_no}`・`GET .../movements`・`GET .../customers/by-code/{code}`・`GET .../customers/{id}/contacts` | 読み出し用 |

---

## 2. 先に知っておくこと（これを外すと詰む）

1. **m2 は1本しか受け付けない。** `src/lib/integration-auth.ts` が env の単一値と
   `timingSafeEqual` で比べるだけで、新旧の同時受付は無い。素のままだと必ず401の窓ができる
2. **ECS は secret をタスクの起動時にだけ読む。** 値を変えてもタスクを入れ替えないと効かない。
   `valueFrom` に版を固定していない（2026-12-09 確認：タスク定義 :268 の秘密13個すべて版なし）ので
   **タスク定義の新規登録は不要**で、`aws ecs update-service --force-new-deployment` で足りる
3. **ローリング中は新旧2本のタスクが同時に ALB に入る。** その間の呼び出しは当たったタスク
   次第で通る／401が混ざる（全滅ではなく断続）
4. **Vercel の env を変えても、デプロイし直すまで効かない**
5. **ML の書き込みは `ML_M2_WRITE_ENABLED` で止められる。** 窓の被害を「読み出しだけ」に絞れる
6. **コードを変える回（案A の Phase 0）は、`.aws/task-definition.json` の未反映分を
   先に main へ入れてからにする。** main への push で CI がタスク定義を
   リポジトリのファイルから作り直すため（§7）

### 本番の今の状態（2026-12-09 読むだけで確認）

| 見たもの | 値 |
|---|---|
| ECS サービス `m2-service`（クラスタ `m2-cluster`） | タスク定義 **:268**・desired 1 / running 1・デプロイは PRIMARY 1本（COMPLETED） |
| ローリングの設定 | `minimumHealthyPercent=100` / `maximumPercent=200` |
| `m2/integration-api-token` | 2版（`AWSCURRENT` / `AWSPREVIOUS`）・最後の変更 2026-07-30 |
| `m2/integration-readonly-token` | **1版のみ（`AWSCURRENT` だけ・`AWSPREVIOUS` が無い）**・最後の変更 2026-09-18 |
| `m2/ml-webhook-url` / `m2/ml-webhook-secret` | 各1版・2026-12-06 に投入 |
| タスク定義 :268 の秘密 | `INTEGRATION_API_TOKEN` / `INTEGRATION_READONLY_TOKEN` / `ML_WEBHOOK_URL` / `ML_WEBHOOK_SECRET` を含む13個。`.aws/task-definition.json` と名前・ARN が一致 |
| ML（Vercel） | Production の env に `M2_WRITE_TOKEN` / `M2_READONLY_TOKEN` / `ML_M2_WRITE_ENABLED`。値の入れ替えは `vercel env update <名前> production`（削除は人の承認が要る）。効かせるには公開し直し |
| ML の公開し直し | `~/.ml-release/prod-src`（worktree）で `node scripts/deploy.mjs --url https://ml.oogosho.com --skip-checks`。**Vercel のコマンドは 48.2.0 固定**（違う版なら道具が何もせず止まる） |

### 入れ替えにかかる時間（2026-12-06 実測・タスク1本のローリング）

| 経過 | 起きること |
|---|---|
| 0:00 | `update-service` を実行（デプロイ作成） |
| 0:20 | 新しいタスクが起動 |
| **0:51** | **新しいタスクが ALB に登録される＝ここから新しい値で応答が返り始める** |
| 1:31 | 古いタスクを停止 |
| **1:41** | **古いタスクが ALB から外れる＝ここまでは新旧が混ざる（約50秒）** |
| 2:34 | デプロイ完了・steady state |

m2 の画面・APIが**止まる時間は0秒**（`minimumHealthyPercent=100`・`maximumPercent=200`）。
ML の公開し直しも、Vercel が切り替えるので ML の画面が止まる時間は0秒
（2026-11-30 の試しでは道具の実行が35〜47秒。本番での実測は未確認）。

---

## 3. 失敗した呼び出しは拾えるか

401 の窓ができたとき、何が自動で拾われ、何が拾われないか。

| 呼び出し | 使うもの | 窓の影響 | 拾い |
|---|---|---|---|
| m2 → ML の知らせ（webhook の受け取り） | 署名の鍵（`ML_WEBHOOK_SECRET`）。**トークンは使わない** | 受け取り自体は影響なし | m2 側の控え（`integration_outbox_events`）が30秒・5分・30分・3時間で再送（最大5回） |
| ML が知らせを受けて m2 を読み直す | **読み出し用** | 401 で失敗 | `ml.m2_events` に試した回数と次の時刻が入り、**`/api/cron/m2-events-retry`（5分ごと）が読み直す** |
| ML の決まりの書き戻し（書類ステータス・工業会・中企庁） | **書き込み用** | 401 で失敗 | `ml.m2_rule_writes` に控えが残り、同じ定期の `retryRuleWrites` が試し直す |
| ML → m2 の段階の送り | **書き込み用** | 401 で失敗 | `ml.m2_outbox` に試した回数が積まれ、同じ定期の `flushM2MovementsOnce` が送り直す（上限まで） |
| 1日1回の取り込み（`m2-sync` 5:00 JST・`m2-movements-import` 5:30 JST） | 読み出し用 | 窓が重なれば失敗 | 次の日に取り込む。**窓を日中に取れば当たらない** |
| **ML の画面で人が保存した書き込み** | 書き込み用 | 401 で失敗 | **拾えない。** 読んで → PATCH → 失敗なら ML も m2 も直さず、画面にエラーを出すだけ（控えに積まない）。もう一度保存してもらうしかない |

- つまり**自動で拾えないのは「人がその場で保存した分」だけ**。これを0にするのが案A
- 6回読めなかった知らせは**読み直しが1日1回に落ちる**。窓を長く取ると、窓が明けても
  すぐには追いつかない
- **前提**: ML の `ML_CRON_JOBS` に `m2-events-retry` が入っていること。入っていない入口は
  呼ばれても `{"skipped":"disabled"}` で何もしない。**2026-12-09 時点の本番の値は未確認**
  （入れ替えの日に、ML 側で確かめてから始める）

---

## 4. 案A（推奨）: 新旧どちらも受け付けられるようにしてから入れ替える（401ゼロ）

**Phase 0（コード・PR 1本）**: `INTEGRATION_API_TOKEN` / `INTEGRATION_READONLY_TOKEN` を
**カンマ区切りの複数値**に対応させる（`src/lib/integration-auth.ts`。候補それぞれに
`timingSafeEqual`。長さ不一致は今と同じく false）。入れ替えが済んだら1本に戻す。

- **Phase 0 を main へ push する前に、`.aws/task-definition.json` の未反映分（`c3a7bd5`）を
  main に入れておくこと**（§7）。入れずに push すると `ML_WEBHOOK_URL` /
  `ML_WEBHOOK_SECRET` がタスク定義から落ちて、m2 → ML の知らせが止まる
- テストを足す（旧だけ→200・新だけ→200・両方の候補以外→401・空の候補は無視）

### 順番（止まる時間0秒・401ゼロ）

| # | どこ | すること | かかる時間 |
|---|---|---|---|
| 0 | ML | `ML_CRON_JOBS` に `m2-events-retry` が入っていることを確かめる（§3 の前提） | 1分 |
| 1 | m2 | Phase 0 を main へ（CI が出す）。出たあと、今のトークンで 200 が返ることを確かめる | CI 10〜15分 |
| 2 | m2 | 新しい値を作る（§6）。秘密を **`新,旧`** にする → `update-service --force-new-deployment` → 安定待ち | 3〜5分 |
| 3 | m2 | **新で200・旧でも200**（どちらも通る）ことを確かめる | 1分 |
| 4 | ML | `vercel env update M2_WRITE_TOKEN production`（読み出し用も入れ替えるなら `M2_READONLY_TOKEN` も）→ 公開し直し | 5〜10分 |
| 5 | ML | ML から1回読んで 200・1件書いて 200 を確かめる（§5） | 5分 |
| 6 | m2 | 秘密を **`新`** だけにする → `update-service --force-new-deployment` → 安定待ち | 3〜5分 |
| 7 | m2 | **新で200・旧で401** を確かめる | 1分 |
| 8 | 両方 | `~/.m2_env` を新しい値へ。ML からもう1件読み／書きして 200 | 5分 |
| 9 | m2 | 複数値対応を1本に戻す（別の PR。急がない） | 後日 |

- **どちらを先に替えるか**: m2 を先（2）。m2 が新旧どちらも受け付ける状態を作ってから
  ML を替えるので、どの瞬間でも ML の呼び出しは通る
- 止まる時間: m2 の画面 0秒 / ML の画面 0秒 / ML→m2 の 401 **0件**
- 失敗する呼び出し: **無い**（2 と 6 のローリング中も、新旧どちらのタスクも新旧両方の
  値を受け付ける）。拾いの仕組み（§3）に頼らない
- 戻す間も新旧を受け付けるので、切り戻しでも401が出ない

---

## 5. 確かめ方

値を画面に出さないため、トークンは環境変数に入れて使う（`~/.m2_env` を `source` する）。
**どれもデータを変えない読み出し**。

**新しい合言葉 → 200**

```bash
set -a; . ~/.m2_env; set +a; curl -s -o /dev/null -w 'write=%{http_code}\n' -H "Authorization: Bearer $M2_API_TOKEN_PROD" "$M2_API_BASE_PROD/api/integrations/customers?mo_no=MO-139"
```

```bash
set -a; . ~/.m2_env; set +a; curl -s -o /dev/null -w 'read=%{http_code}\n' -H "Authorization: Bearer $M2_API_TOKEN_READ_PROD" "$M2_API_BASE_PROD/api/integrations/projects/LIGHT-0137"
```

**古い合言葉 → 401**

旧の値は、新しい値を入れる**前**にシェルの変数へ取っておく（画面に出さない）。

```bash
OLD_WRITE=$(aws secretsmanager get-secret-value --secret-id m2/integration-api-token --query SecretString --output text); echo "len=${#OLD_WRITE}"
```

```bash
set -a; . ~/.m2_env; set +a; curl -s -o /dev/null -w 'old=%{http_code}\n' -H "Authorization: Bearer $OLD_WRITE" "$M2_API_BASE_PROD/api/integrations/customers?mo_no=MO-139"
```

案A の 3 では `old=200`（両方受け付ける）・7 では `old=401` になること。
確かめ終わったら `unset OLD_WRITE`（シェルも閉じる）。

**ML → m2 の書き込み1件**

ML の画面で、影響の小さい案件の「中企庁申請者」を直す → m2 の画面で変わっている →
ML で元に戻す。または段階「購入代金の着金確認」を開始→未着手に戻す（着金ステータスが
`2_請求書送付済` → `3_請求書未送付`）。**どちらも石井さんが操作する**。

**m2 → ML の知らせ1件**

m2 の画面で同じ案件を1項目保存 → ML の写しが数秒で変わる。詰まりが無いことは
ML 側で `ml.m2_events`（`processed_at` が入って `result=ok`）と
m2 側で `integration_outbox_events`（`status=sent`）を見る。

**窓が明けたあとの確かめ（案B のときだけ）**

ML の `/api/cron/m2-events-retry` を手で1回呼び（POST・`CRON_SECRET`）、読み直しと
書き戻しのやり直しが0件になること。`ml.m2_rule_writes` と `ml.m2_outbox` に
残っていないこと。

---

## 6. 新しい値の作り方と扱い

```bash
openssl rand -hex 32
```

- 64文字。今の2本と同じ形（JSON ではなく文字列1本）
- **値は画面・報告・コミット・docs・チャットに出さない。** Secrets Manager と Vercel に
  直接入れる。ファイルに落とすなら 600 でリポジトリ外に置き、入れ終わったら消す
- `put-secret-value` は `--secret-string file://…` を使い、値をコマンド行に置かない

```bash
aws secretsmanager put-secret-value --secret-id m2/integration-api-token --secret-string file://<新しい値のファイル>
```

- 案A の 2 では「新,旧」の1行を作る（改行を入れない）。6 では「新」だけの1行

---

## 7. 戻し方

**m2（旧の値へ）**

```bash
aws secretsmanager list-secret-version-ids --secret-id m2/integration-api-token
```

```bash
aws secretsmanager update-secret-version-stage --secret-id m2/integration-api-token --version-stage AWSCURRENT --move-to-version-id <旧の版ID> --remove-from-version-id <新の版ID>
```

```bash
aws ecs update-service --cluster m2-cluster --service m2-service --force-new-deployment
```

**最後の再デプロイを忘れると、値を戻しても効かない**（§2 の 2）。タスク定義は :268 の
ままで良い（秘密の ARN は版を固定していない）。

- `AWSPREVIOUS` は**1つ前だけ**。案A は秘密を2回書く（`新,旧` → `新`）ので、2回目のあとに
  戻せるのは `新,旧` までで、`旧` だけの版へは版IDを指定して戻す（`list-secret-version-ids`
  に残っている）
- **`m2/integration-readonly-token` は今1版しか無い**（`AWSPREVIOUS` が無い）。
  入れ替えると今の値が `AWSPREVIOUS` になり、そこから戻せる。入れ替える前に
  版IDを控えておくこと
- 案A の Phase 0（コード）まで戻すなら、main を revert して CI を回す。**そのときも
  `.aws/task-definition.json` の内容が本番へ出る**ので、`c3a7bd5` が main に入っていること

**ML**: Vercel の env を旧の値に戻して公開し直す。急ぐときは `ML_M2_WRITE_ENABLED` を
外して書き込みだけ止める（読み出しは続く）。

---

## 8. main に入れていないコミット（2026-12-09 確認）

`feature/ml-bidirectional-sync` に、**main 未反映のコミットが4つ**ある
（`origin/main` の先端は `9f1184c`。どれも push していない。4つめはこの手順書の更新そのもの）。

| コミット | 中身 | main に入れないと |
|---|---|---|
| `c3a7bd5` | `.aws/task-definition.json` に `ML_WEBHOOK_URL` / `ML_WEBHOOK_SECRET` を足す + docs | **次に main へ push した時点で、本番のタスク定義からこの2つが落ちる**（CI がリポジトリのファイルからタスク定義を作り直す）→ m2 → ML の知らせが止まる |
| `58700a0` | この手順書と docs のリンク | 手順書が共有されない（本番への影響は無い） |
| `2440b8d` | ライト事業の着金ステータスを足す前の控え（`docs/backups/`） | 控えが共有されない（本番への影響は無い） |
| （先頭） | この手順書の更新（2026-12-09） | 手順書が共有されない（本番への影響は無い） |

**次に main へ出す前に必ずすること**

1. `feature/ml-bidirectional-sync` を push（石井さんが手で行う）
2. PR を作って main へマージ（`c3a7bd5` を含めること）
3. マージで CI が走る → 新しいタスク定義（:269 以降）が出る →
   **動いているタスクに `ML_WEBHOOK_URL` / `ML_WEBHOOK_SECRET` が入っていることを確かめる**

```bash
aws ecs describe-task-definition --task-definition m2-management-system --query 'taskDefinition.containerDefinitions[0].secrets[].name' --output text
```

4. m2 の画面で1項目保存 → ML の写しが変わる（知らせが生きている）

これが済むまで、**main への push は `c3a7bd5` を含むものだけにする**。

---

## 9. まだ決めていないこと（石井さんに決めてほしいこと）

| # | 決めること | 補足 |
|---|---|---|
| 1 | **読み出し用（`m2/integration-readonly-token`）も同じ回で入れ替えるか** | 2本とも同じ記録に出ている。別の回にすると、案A の Phase 0（コード）と ML の公開し直しを2回ずつやることになる。**同じ回を勧める** |
| 2 | **案A の Phase 0（複数値対応のコード）を入れるか、案B で3〜5分の窓を受け入れるか** | 案B は ML の画面で保存した分が失敗する（§3 の最後の行）。案A なら0件 |
| 3 | **やる日時** | 日中（ML の1日1回の取り込みは 5:00・5:30 JST）。石井さんが ML で1件読み／書きを確かめられる時間に。`c3a7bd5` の main 反映（§8）が先 |
| 4 | **誰がどのコマンドを流すか** | m2 の AWS（`put-secret-value`・`update-service`）/ ML の Vercel（`env update`・公開し直し）/ `~/.m2_env` の差し替え / ML の画面での1件確認。新しい値を作る人（`openssl rand`）も決める |

### 別件: `ML_WEBHOOK_SECRET`（m2 → ML の署名鍵）

- `m2/ml-webhook-secret`。こちらは検証するのが ML 側なので、**ML が新旧2つの鍵で
  検証できるようにしてから m2 を切り替える**と署名エラーが出ない。向きが逆なだけで
  考え方は案A と同じ
- この鍵は**このMacの `~/.ml-release/prod.env`（600）にも入っている**（2026-12-09 確認）。
  ML 側の手順書では公開の日のあとに消す予定のファイル。入れ替えるときはここも対象
