# 連携トークンの入れ替え手順（案）

ML管理システムと営業管理システム（m2）の間で使う Bearer トークン2本を入れ替えるときの
段取り。**まだ実行していない案**。

> 2026-12-06 石井さん：「ML の公開が落ち着いたあとで入れ替えます。今日は触らないでください。」

入れ替えが必要になった理由: 2026-12-06 の作業中、`~/.m2_env` の変数名を見るつもりで
かけた `grep` が、書き込み用・読み出し用の両トークンの値をセッションのログへ出した。
外部へは出ていないが、記録に残ったため入れ替える。

---

## 1. 対象と持ち主

| 用途 | m2 の env | Secrets Manager | ML（Vercel）の env |
|---|---|---|---|
| 書き込み（顧客取り込み・案件/顧客/担当者/段階の更新） | `INTEGRATION_API_TOKEN` | `m2/integration-api-token` | `M2_WRITE_TOKEN` |
| 読み出し（契約・顧客・担当者・段階の読み出し） | `INTEGRATION_READONLY_TOKEN` | `m2/integration-readonly-token` | `M2_READONLY_TOKEN` |

- **2本は必ず別の値にする。** 相互に通らない分離（読み出しトークンで書き込みAPIは401、
  逆も401）が、同じ値にすると意味を失う
- ほかの持ち主: **このMacの `~/.m2_env`**（`M2_API_TOKEN_PROD` /
  `M2_API_TOKEN_READ_PROD`・手で curl 検証する用・600・git管理外）。入れ替えたらここも直す
- 把握しているのは ML と `~/.m2_env` だけ。**ほかに持っている所があれば同時に差し替える**

---

## 2. 先に知っておくこと（これを外すと詰む）

1. **m2 は1本しか受け付けない。** `src/lib/integration-auth.ts` が env の単一値と
   `timingSafeEqual` で比べるだけで、新旧の同時受付は無い。素のままだと必ず401の窓ができる
2. **ECS は secret をタスクの起動時にだけ読む。** 値を変えてもタスクを入れ替えないと効かない。
   `valueFrom` に版を固定していないので**タスク定義の新規登録は不要**で、
   `aws ecs update-service --force-new-deployment` で足りる
3. **ローリング中は新旧2本のタスクが同時に ALB に入る。** その間の呼び出しは当たったタスク
   次第で通る／401が混ざる（全滅ではなく断続）
4. **Vercel の env を変えても、デプロイし直すまで効かない**
5. **ML の書き込みは `ML_M2_WRITE_ENABLED` で止められる。** 窓の被害を「読み出しだけ」に絞れる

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

---

## 3. 案A（推奨）: 新旧どちらも受け付けられるようにしてから入れ替える（401ゼロ）

**Phase 0（コード・PR 1本）**: `INTEGRATION_API_TOKEN` / `INTEGRATION_READONLY_TOKEN` を
**カンマ区切りの複数値**に対応させる（`src/lib/integration-auth.ts`。候補それぞれに
`timingSafeEqual`。長さ不一致は今と同じく false）。入れ替えが済んだら1本に戻す。

1. **m2**: 秘密を `新,旧` にする → `update-service --force-new-deployment` → 安定待ち（約3分）。
   この時点で新旧どちらも通る
2. **ML**: Vercel の `M2_WRITE_TOKEN` / `M2_READONLY_TOKEN` を新しい値へ → 再デプロイ →
   ML から1回読んで 200 を確認
3. **m2**: 秘密を `新` だけにする → `update-service --force-new-deployment` → 安定待ち
4. **`~/.m2_env`** を新しい値へ差し替え

- 止まる時間: m2 の画面 0秒 / ML→m2 の 401 も **0件**
- 所要: 1 と 3 で各3〜5分 + ML の再デプロイ
- 戻す間も新旧を受け付けるので、切り戻しでも401が出ない

---

## 4. 案B: コードを変えずに入れ替える（401の窓を受け入れる）

1. **ML**: `ML_M2_WRITE_ENABLED` を外して再デプロイ（**書き込みを止める**。窓の間に
   保存が失敗するのを避ける）
2. **m2**: 新しい値を入れる

   ```bash
   aws secretsmanager put-secret-value --secret-id m2/integration-api-token --secret-string file://<新しい値のファイル>
   ```

   （旧の値は `AWSPREVIOUS` に残る。読み出し用も同様に `m2/integration-readonly-token`）
3. **m2**: `aws ecs update-service --cluster m2-cluster --service m2-service --force-new-deployment`
4. **ML**: Vercel の2つを新しい値へ → 再デプロイ
5. **ML**: `ML_M2_WRITE_ENABLED` を戻して再デプロイ → 1件読んで 200・1件書いて 200 を確認
6. **`~/.m2_env`** を差し替え

- **401の窓**: 3 の約50秒後（新タスクが ALB に入った時点）から、4 の ML 再デプロイが
  終わるまで。段取りが良ければ**3〜5分**。うち最初の約50秒は新旧が混ざる（断続的に通る）
- 窓の間、**通知を受けた ML の読み直しは失敗する**。m2→ML の通知そのものは控えに残って
  再送される（30秒・5分・30分・3時間）が、**ML→m2 の読み出しの失敗は ML 側の再試行に
  委ねられる**。窓が明けたあとで ML 側から読み直すこと
- ML を先に切り替えても、窓が「ML 切り替え完了〜m2 の新タスク登録」へ移るだけで無くならない

---

## 5. 戻し方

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

**最後の再デプロイを忘れると、値を戻しても効かない**（2 の理由）。タスク定義は :268 の
ままで良い（秘密の ARN は版を固定していない）。

**ML**: Vercel の env を旧の値に戻して再デプロイ。急ぐときは `ML_M2_WRITE_ENABLED` を
外して書き込みだけ止める。

---

## 6. 新しい値の作り方と扱い

```bash
openssl rand -hex 32
```

- 64文字。今の2本と同じ形（JSON ではなく文字列1本）
- **値は画面・報告・コミット・docs・チャットに出さない。** Secrets Manager と Vercel に
  直接入れる。ファイルに落とすなら 600 でリポジトリ外に置き、入れ終わったら消す
- `put-secret-value` は `--secret-string file://…` を使い、値をコマンド行に置かない

---

## 7. まだ決めていないこと

- 案A の Phase 0（複数値対応のコード）を入れるか、案B で3〜5分の窓を受け入れるか
- `ML_WEBHOOK_SECRET`（m2 → ML の署名鍵・`m2/ml-webhook-secret`）の入れ替えは**別件**。
  こちらは検証するのが ML 側なので、**ML が新旧2つの鍵で検証できるようにしてから m2 を
  切り替える**と署名エラーが出ない。向きが逆なだけで考え方は案A と同じ
