# 連携トークンの入れ替え手順（案）

> **2026-12-09 見送り。次に本番へ出すとき、または外に出た疑いが出たときに行う。**

ML管理システムと営業管理システム（m2）の間で使う Bearer トークン2本を入れ替えるときの
段取り。**まだ実行していない。やり方は案B で確定（2026-12-09）**。

> 2026-12-06 石井さん：「ML の公開が落ち着いたあとで入れ替えます。今日は触らないでください。」
> 2026-12-09 石井さん：「案A で、`m2/integration-api-token`（書き込み用）を作り直す準備を」
> 2026-12-09 石井さん（同日・後）：「**案B で進めます**（Phase 0 のコードは書かない・main には
> 出さない）。今 ML にログインできるのは石井さんだけで、窓のあいだ石井さんが ML の画面で
> 保存しなければ、拾えない失敗は0件になるため。スタッフにアカウントを渡す前に済ませます」

入れ替えが必要になった理由: 2026-12-06 の作業中、`~/.m2_env` の変数名を見るつもりで
かけた `grep` が、書き込み用・読み出し用の両トークンの値をセッションのログへ出した。
外部へは出ていないが、記録に残ったため入れ替える。

**読み出し用も同じときに記録へ出ている。** 2本とも同じ回で入れ替える（2026-12-09 決定）。

**当日やるのは §4（案B）**。案A は今回使わないので §10 に付録として残した
（スタッフに ML のアカウントを渡したあとに入れ替えるなら案A が必要）。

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
5. **`ML_M2_WRITE_ENABLED` で ML の書き込みを止められるが、止めると決まりの書き戻しが
   控えに積まれず消える**（§3 の表）。**案B では外さない**
6. **コードを変える回（案A の Phase 0）は、`.aws/task-definition.json` の未反映分を
   先に main へ入れてからにする。** main への push で CI がタスク定義を
   リポジトリのファイルから作り直すため（§8）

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

- つまり**自動で拾えないのは「人がその場で保存した分」だけ**。案B では、窓のあいだ
  石井さんが ML の画面で保存しないことで0件にする（2026-12-09 決定）
- 6回読めなかった知らせは**読み直しが1日1回に落ちる**。窓を長く取ると、窓が明けても
  すぐには追いつかない
- **前提**: ML の `ML_CRON_JOBS` に `m2-events-retry` が入っていること。入っていない入口は
  呼ばれても `{"skipped":"disabled"}` で何もしない。**2026-12-09 時点の本番の値は未確認**
  （入れ替えの日に、ML 側で確かめてから始める）

### 窓のあいだ `ML_M2_WRITE_ENABLED` を外すか → **外さない**（2026-12-09 コードで確認）

「書き込みを止めておけば安全」ではない。**外すほうが拾えない分が増える**。

| | 外さない（401 が返る） | 外す（`ML_M2_WRITE_ENABLED` を落とす） |
|---|---|---|
| ML 内での扱い | 401 は `kind: "unavailable"`（`toResult` の既定。`src/server/m2-api.ts`） | `kind: "blocked"`（`m2WriteBlock` が理由を返して送らない） |
| 決まりの書き戻し | **控えに積まれて、5分ごとに送り直される** | **控えを作らない**（`queueRuleWrite` が `blocked` のとき `false` を返す。`src/server/m2-rule-writes.ts`）→ その分は消える |
| 段階の送り | 控えの回数が増えて送り直される | 同じく送り直される（失敗として扱われる） |
| ML の画面の文 | 「営業管理システムに保存できませんでした。少し待ってからもう一度試してください」＝**窓のあいだの正しい案内** | 「今は営業管理システムに書き込めない設定です。事業管理者に知らせてください」＝待てば直ると分からない |
| 手間と窓の長さ | 無し | env の変更は公開し直しで初めて効くので、**公開し直しが2回増える**（窓がその分伸びる）。戻し忘れの危険もある |

- `blocked` で控えを作らないのは、手元の確認用（ずっと書き込まない設定）で控えが
  たまらないようにするための作り。**一時的な窓には向かない**
- したがって案B では**フラグはそのままにして、401 を返させる**

---

## 4. 案B（今回これで行う）: m2 を替えてから ML を替える

コードは直さない。main にも出さない。**m2 の秘密を替えてから ML を替えるまでの短い間だけ、
ML → m2 の書き込み・読み出しが 401 になる**。その間、石井さんは ML の画面で保存しない。

- 止まる時間: m2 の画面 **0秒** / ML の画面 0秒（ML 自身は動く）
- 401 になるのは **ML → m2 の呼び出しだけ**。自動の分は §3 の拾いで追いつく
- `ML_M2_WRITE_ENABLED` は**そのままにする**（§3 の表）

### 窓の長さの見込み

| 区間 | 何が起きるか | 時間 |
|---|---|---|
| `update-service` 直後〜約50秒 | 新しいタスクと古いタスクが並ぶ。ML の呼び出しは**当たったタスク次第で通る/401**（半分くらい通る） | 約50秒（2026-12-06 実測） |
| 古いタスクが抜けてから、ML の公開し直しが終わるまで | **ML → m2 は全部 401** | **おおよそ30秒〜1分30秒**（ML 側の作業が ECS の入れ替えと重なるため） |
| 公開し直しのあと | 元どおり | — |

遅れが出ても**3分以内**に収まる見込み。ML 側が詰まったときは、m2 を旧の値へ戻せば
いつでも窓を閉じられる（§7）。

### 前日までにやること（窓を作らない作業）

| # | 誰 | すること | 状態 |
|---|---|---|---|
| A1 | ML の Code | `ML_CRON_JOBS` に `m2-events-retry` が入っているか確かめる | **済み（12/7 ML 側で確認）**。今の並びは `m2-events-retry,m2-sync,drive-folders,m2-movements-import,plan-b-kind,owner-payment-records` |
| A2 | m2 の Code | 2本の秘密の**今の版ID**を控える | **済み（2026-12-09）。下の表** |
| A3 | m2 の Code | 新しい値を2本作る（§6）。600 のファイルに置く。**Vercel にはまだ入れない** | **当日**（石井さんの「始めて」のあと）。ファイルの長さが 64 |

#### A2 の控え（2026-12-09 読むだけで取得。**値は読んでいない**）

| 秘密 | 版ID | ステージ | 作られた日 |
|---|---|---|---|
| `m2/integration-api-token`（書き込み用） | `4415db9a-fb69-4149-82f1-8e219a6d7be6` | `AWSCURRENT` | 2026-07-30 01:00:22 JST |
| 同上 | `356baadb-319f-4097-a6d0-6df0a9e957c2` | `AWSPREVIOUS` | 2026-07-30 01:00:07 JST |
| `m2/integration-readonly-token`（読み出し用） | `e8e72953-54df-43d9-a68f-fecacb2a8c8a` | `AWSCURRENT` | 2026-09-18 04:17:32 JST |

- **読み出し用は1版しか無い**（`AWSPREVIOUS` 無し）。`--include-deprecated` を付けても
  他の版は出ない
- **入れ替えのあと、戻す先はこの `AWSCURRENT` の版ID**。書き込み用は入れ替えると
  `356baadb…` がステージ無し（deprecated）に落ちるので、**`AWSPREVIOUS` という名前ではなく
  版IDを明示して戻す**（§7）

- **A3 で Vercel に先に入れないこと。** env は公開し直しで初めて効くので入れた時点では
  何も起きないが、別の用でだれかが ML を公開し直すと**誰も見ていないところで窓が開く**
- **値の渡し方**: ML の Code が同じ Mac から `aws secretsmanager get-secret-value` で直接読み、
  パイプで `vercel` に渡す（値がチャット・記録・画面を通らない）。ML 側で AWS が使えない
  場合だけ、600 のファイル経由で渡し、終わったら消す

### 当日の手順（石井さんが「始めて」と言ってから）

| # | 誰 | すること（コマンドは下） | 時間 | その手の確かめ | 失敗したときの戻し方 |
|---|---|---|---|---|---|
| 1 | m2 の Code | 旧の値をシェル変数に取る（**長さだけ**表示） | 10秒 | `len=64` が2本 | まだ何も変えていない。やり直すだけ |
| 2 | m2 の Code | 2本の秘密に新しい値を書く（`put-secret-value` ×2）。**同時に `~/.m2_env` も新しい値へ**（§5 の確かめがこのファイルを読むため） | 30秒 | `VersionId` が返る | **本番はまだ動かない**（動いているタスクは古い値を持ったまま）。版ステージと `~/.m2_env` を戻すだけ |
| 3 | m2 の Code | `update-service --force-new-deployment` → **ここから窓** | 10秒（返るまで） | `deployments` に新しい PRIMARY が出る | §7（旧の版へ戻す + もう一度 `force-new-deployment`） |
| 4 | ML の Code | **3 の直後に**`M2_WRITE_TOKEN` / `M2_READONLY_TOKEN` を入れ替え → 公開し直し → **窓が閉じる** | 1分30秒〜2分 | 公開し直しが Ready | ML の env を旧へ戻して公開し直し（m2 も旧へ戻す） |
| 5 | m2 の Code | 新で 200・旧で 401（**2本とも**） | 1分 | §5 の表どおり | 旧が 200 のまま → 古いタスクがまだ居る。1分待って再確認 |
| 6 | 石井さん | ML の画面で1件直す（LIGHT-0137 の「中企庁申請者」など） | 2分 | m2 の画面に入っている + 変更履歴に `ML：<名前>` | 入らなければ 4 の戻し |
| 7 | 石井さん | m2 の画面で1項目直す → ML の写しが変わる（知らせ1件） | 2分 | ML 側に入っている | 知らせは控えで再送される（最大5回） |
| 8 | m2 の Code | §5 の読み出しをもう一度（落ち着いたあとの念押し） | 1分 | 新で 200 が2本・旧で 401 が2本 | — |
| 9 | ML の Code | 窓のあいだに積まれた控えが 0 に戻ったこと（`ml.m2_events` / `ml.m2_rule_writes` / `ml.m2_outbox` の pending） | 5〜10分後 | 0件 | 残っていれば定期の入口を1回叩く |
| 10 | 両方 | 新しい値のファイルを消す（`rm -P`）。シェル変数を `unset` | 10秒 | ファイルが無い | — |

**1 と 5 のあいだ、石井さんは ML の画面で保存しない**（これが案B の前提）。

- **2 が済んだら、3（窓が開く手）の前で1度止まり、石井さんの「進めて」を待つ**
  （2026-12-09 石井さん）。1手ごとの報告は要らないが、ここだけは止まる
- **手順と違うことが起きたら、続けずに m2 を旧の値へ戻して報告する**（§7。石井さんの指示）
- **3 を流す前に、ML の Code を待機させておく**（env の入れ替えコマンドを用意した状態で、
  合図を待つ）。3 と 4 の間が開くほど窓が伸びる
- **`~/.m2_env` を step 2 で替えるので、3 が終わるまでは「新 → 401」が正しい**
  （まだ古い値のタスクが動いている）。3 のあとに 200 へ変わる

### コマンド（m2 側）

1（旧の値を控える。値は出さない）

```bash
OLD_W=$(aws secretsmanager get-secret-value --secret-id m2/integration-api-token --query SecretString --output text); OLD_R=$(aws secretsmanager get-secret-value --secret-id m2/integration-readonly-token --query SecretString --output text); echo "write len=${#OLD_W} read len=${#OLD_R}"
```

2（新しい値を書く。ファイル経由にして値をコマンド行に置かない）

```bash
aws secretsmanager put-secret-value --secret-id m2/integration-api-token --secret-string file://<書き込み用の新しい値のファイル>
```

```bash
aws secretsmanager put-secret-value --secret-id m2/integration-readonly-token --secret-string file://<読み出し用の新しい値のファイル>
```

3（ECS に読ませる。**これをしないと秘密を替えても効かない**。§2 の 2）

```bash
aws ecs update-service --cluster m2-cluster --service m2-service --force-new-deployment --no-cli-pager --query 'service.deployments[].{status:status,desired:desiredCount,running:runningCount}'
```

安定したかを見る（`PRIMARY` が `COMPLETED`・`1/1` になる）

```bash
aws ecs describe-services --cluster m2-cluster --services m2-service --query 'services[0].deployments[].{st:status,ro:rolloutState,d:desiredCount,r:runningCount}' --output table
```

- **タスク定義の新規登録は不要**（:268 のまま。13個の秘密はどれも版を固定していない）
- m2 の画面は止まらない（`minimumHealthyPercent=100`）

### ML の Code に渡す依頼文

```
【ML管理システム（ml-management-system）で作業】

営業管理システムの連携トークン2本（書き込み用・読み出し用）を作り直します。
案B（m2 を替えてから ML を替える）で、ML → 営業管理システムが数十秒〜1分30秒ほど 401 になります。
本番の秘密・値は画面・記録に出さないでください。

■ 前日までに
1. 本番の ML_CRON_JOBS に m2-events-retry が入っているか確かめてください。
   入っていなければ入れて公開し直してください（これは窓と関係なく先に）。
2. M2_WRITE_TOKEN / M2_READONLY_TOKEN の入れ替えコマンドだけ用意し、**まだ実行しない**。
   env を先に替えると、別の公開し直しで誰も見ていないところで窓が開きます。

■ 当日（営業管理システム側から「替えました」の合図が来たら、すぐに）
3. 2本の env を新しい値に替えて、公開し直してください。新しい値は、同じ Mac の
   aws secretsmanager get-secret-value から直接パイプで渡し、画面・記録に出さないでください。
   （AWS が使えなければ、600 のファイルで渡すので言ってください）
4. 公開し直しが終わったら合図をください。
5. そのあと、ML の画面から1件書いて 200・1回読んで 200 を確かめてください。
6. 5〜10分後、窓のあいだに積まれた控えが 0 に戻ったことを確かめてください
   （ml.m2_events / ml.m2_rule_writes / ml.m2_outbox の pending）。
   残っていれば m2-events-retry の入口を1回叩いてください。

■ 守ること
ML_M2_WRITE_ENABLED は外さないでください（外すと決まりの書き戻しが控えに積まれず消えます）。
本番の DB の中身は変えないでください。値は画面・記録に出さないでください。

■ 報告に書くこと
直した範囲／影響した範囲／確かめたこと／未確認のこと。
```

### 後始末

| 対象 | すること |
|---|---|
| `~/.m2_env`（600） | `M2_API_TOKEN_PROD` / `M2_API_TOKEN_READ_PROD` を新しい値へ（2本とも入っている。2026-12-09 確認）。**当日の step 2 で替える** |
| 新しい値の一時ファイル | `rm -P` で消す。シェル変数も `unset` |
| `~/.ml-release/prod.env`（600） | **今回のトークンは入っていない**（入っているのは `M2_WEBHOOK_SECRET` ほか。2026-12-09 確認）。ML 側の手順書どおり、公開が落ち着いたら消す |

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
OLD_W=$(aws secretsmanager get-secret-value --secret-id m2/integration-api-token --query SecretString --output text); OLD_R=$(aws secretsmanager get-secret-value --secret-id m2/integration-readonly-token --query SecretString --output text); echo "write len=${#OLD_W} read len=${#OLD_R}"
```

```bash
set -a; . ~/.m2_env; set +a; curl -s -o /dev/null -w 'old-write=%{http_code}\n' -H "Authorization: Bearer $OLD_W" "$M2_API_BASE_PROD/api/integrations/customers?mo_no=MO-139"; curl -s -o /dev/null -w 'old-read=%{http_code}\n' -H "Authorization: Bearer $OLD_R" "$M2_API_BASE_PROD/api/integrations/projects/LIGHT-0137"
```

**案B の 5 では、2本とも `401`**（新しい値は `200`）。まだ `200` が返るなら、古いタスクが
まだ抜けていないか、秘密を読ませる再デプロイが済んでいない（§2 の 2）。
確かめ終わったら `unset OLD_W OLD_R`（シェルも閉じる）。

案A（§10）の 3 では `old=200`（両方受け付ける）・7 で `401` になる。

**ML → m2 の書き込み1件**

ML の画面で、影響の小さい案件の「中企庁申請者」を直す → m2 の画面で変わっている →
ML で元に戻す。または段階「購入代金の着金確認」を開始→未着手に戻す（着金ステータスが
`2_請求書送付済` → `3_請求書未送付`）。**どちらも石井さんが操作する**。

**m2 → ML の知らせ1件**

m2 の画面で同じ案件を1項目保存 → ML の写しが数秒で変わる。詰まりが無いことは
ML 側で `ml.m2_events`（`processed_at` が入って `result=ok`）と
m2 側で `integration_outbox_events`（`status=sent`）を見る。

**窓が明けたあとの確かめ（案B の 9）**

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

- 案B は1本の値をそのまま書く（改行を入れない）。案A（§10）のときだけ「新,旧」の1行を作る

---

## 7. 戻し方

**m2（旧の値へ）**

版IDを確かめる（新しく書いた版が `AWSCURRENT`、旧が `AWSPREVIOUS` になっている）

```bash
aws secretsmanager list-secret-version-ids --secret-id m2/integration-api-token --include-deprecated --query 'Versions[].{VersionId:VersionId,Stages:VersionStages,Created:CreatedDate}' --output table
```

旧へ戻す（**版IDは §4 の A2 の控えのもの**。書き込み用 `4415db9a-…` / 読み出し用 `e8e72953-…`）

```bash
aws secretsmanager update-secret-version-stage --secret-id m2/integration-api-token --version-stage AWSCURRENT --move-to-version-id 4415db9a-fb69-4149-82f1-8e219a6d7be6 --remove-from-version-id <新しく書いた版ID>
```

```bash
aws secretsmanager update-secret-version-stage --secret-id m2/integration-readonly-token --version-stage AWSCURRENT --move-to-version-id e8e72953-54df-43d9-a68f-fecacb2a8c8a --remove-from-version-id <新しく書いた版ID>
```

```bash
aws ecs update-service --cluster m2-cluster --service m2-service --force-new-deployment
```

**最後の再デプロイを忘れると、値を戻しても効かない**（§2 の 2）。タスク定義は :268 の
ままで良い（秘密の ARN は版を固定していない）。

- `AWSPREVIOUS` は**1つ前だけ**。案B は秘密を1回だけ書くので、旧の値がそのまま
  `AWSPREVIOUS` に入る（ステージを戻すだけで済む）。案A（§10）は2回書くため、
  `旧` だけの版へは版IDを指定して戻す（`list-secret-version-ids` に残っている）
- **`m2/integration-readonly-token` は今1版しか無い**（`AWSPREVIOUS` が無い）。
  入れ替えると今の値が `AWSPREVIOUS` になり、そこから戻せる。版IDは控えた（§4 の A2）
- 案B ではコードを出さないので、main を revert する必要は無い

**ML**: Vercel の env を旧の値に戻して公開し直す。

- **`ML_M2_WRITE_ENABLED` を外して止めるのは最後の手**。外すと決まりの書き戻しが控えに
  積まれず消える（§3 の表）。窓を閉じたいだけなら、**m2 を旧の値に戻すほうが安全**
  （ML 側は何も触らずに元へ戻る）

---

## 8. main に入れていないコミット（2026-12-09 確認）

`feature/ml-bidirectional-sync` には main 未反映のコミットが残っている
（`origin/main` の先端は `9f1184c`）。数はこの手順書を直すたびに変わるので、
**その時の数は毎回これで数える**（手順書自身のコミットも含まれる）。

```bash
git log --oneline origin/main..HEAD        # main 未反映
git log --oneline origin/feature/ml-bidirectional-sync..HEAD   # まだ push していない分
```

`2440b8d` は GitHub のブランチには届いていて main に入っていないだけ
（2026-12-09 石井さん確認）。**本番に関わるのは下の `c3a7bd5` だけ**。

**案B では main に出さないので、今回これは触らない。** 次に main へ出すときの注意として残す。

| コミット | 中身 | main に入れないと |
|---|---|---|
| `c3a7bd5` | `.aws/task-definition.json` に `ML_WEBHOOK_URL` / `ML_WEBHOOK_SECRET` を足す + docs | **次に main へ push した時点で、本番のタスク定義からこの2つが落ちる**（CI がリポジトリのファイルからタスク定義を作り直す）→ m2 → ML の知らせが止まる |
| `58700a0` | この手順書と docs のリンク | 手順書が共有されない（本番への影響は無い） |
| `2440b8d` | ライト事業の着金ステータスを足す前の控え（`docs/backups/`）。**push 済み・main 未反映** | 控えが main に入らない（本番への影響は無い） |
| 手順書の更新（2026-12-09・複数） | この手順書と `ml-sync-api.md` の記録 | 手順書が共有されない（本番への影響は無い） |

**次に main へ出す前に必ずすること**（案B の作り直しとは別件。急がない）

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

## 9. 決まったこと（2026-12-09 石井さん）

| # | 決めごと | 決定 |
|---|---|---|
| 1 | 読み出し用も同じ回で替えるか | **同じ回で替える** |
| 2 | 案A か案B か | **案B**（コードを直さない・main に出さない）。`ML_M2_WRITE_ENABLED` は**外さない**（§3） |
| 3 | やる日時 | **12/10 の日中**。ML の朝の取り込み（5:00〜6:15 JST）とその確かめが済んだあと、石井さんが「始めて」と言ってから |
| 4 | 誰が流すか | AWS は営業管理システムの Code、Vercel は ML の Code。石井さんは ML の画面で1件保存して確かめる |
| 5 | 窓のあいだの保存 | **最長3分、石井さんは ML の画面で保存しない** |
| 6 | 当日の止まる所 | **`update-service`（窓が開く手）の前で1度止まり、「進めて」を待つ**。1手ごとの報告は要らない。手順と違うことが起きたら、続けずに m2 を旧の値へ戻して報告 |
| 7 | 前日までの作業 | A1 済み（12/7・ML 側）／**A2 済み（2026-12-09・§4 の控え）**／A3 は当日 |

**残っているのは当日の実行だけ。** 決めていないことは無い。

### 別件: `ML_WEBHOOK_SECRET`（m2 → ML の署名鍵）

- `m2/ml-webhook-secret`。こちらは検証するのが ML 側なので、**ML が新旧2つの鍵で
  検証できるようにしてから m2 を切り替える**と署名エラーが出ない。向きが逆なだけで
  考え方は案A と同じ
- この鍵は**このMacの `~/.ml-release/prod.env`（600）にも入っている**（2026-12-09 確認）。
  ML 側の手順書では公開の日のあとに消す予定のファイル。入れ替えるときはここも対象

---

## 10. 付録: 案A（今回は使わない）

新旧どちらも受け付けられるようにしてから入れ替える（401ゼロ）。
**スタッフに ML のアカウントを渡したあとに入れ替えるなら、こちらが必要**（窓のあいだに誰が保存するか分からないため）。

**Phase 0（コード・PR 1本）**: `INTEGRATION_API_TOKEN` / `INTEGRATION_READONLY_TOKEN` を
**カンマ区切りの複数値**に対応させる（`src/lib/integration-auth.ts`。候補それぞれに
`timingSafeEqual`。長さ不一致は今と同じく false）。入れ替えが済んだら1本に戻す。

- **Phase 0 を main へ push する前に、`.aws/task-definition.json` の未反映分（`c3a7bd5`）を
  main に入れておくこと**（§8）。入れずに push すると `ML_WEBHOOK_URL` /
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
