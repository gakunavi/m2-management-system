# 本番の設定を直す前の控え

事業マスタのカスタム項目定義など、**本番 DB の設定を直す前の状態**をそのまま置く。
お客様のデータ（案件・顧客の値）は置かない。

## ファイル

| ファイル | 中身 | 取った日 |
|---------|------|---------|
| `light-project-fields-20261107-before.json` | ライト事業の案件カスタム項目定義 29件（「中企庁ステータス」への改名と工業会・中企庁の日付8件を足す前） | 2026-11-07 |
| `light-project-fields-20261130-before.json` | ライト事業の案件カスタム項目定義 37件（「着金ステータス」を足す前。事業 version=98） | 2026-11-30 |
| `loca-business-20261224-prod-apply.txt` | ロケ営業用の事業 LOCA（本番 id=7）を足したときの dump・dry・apply の出力。足す前後の LIGHT・RAKU の指紋（FP）と、入れた定義の全文。戻すときは `scripts/add-business-loca.js` の `MODE=rollback`（案件・顧客リンク・代理店リンクが1件でもあれば止まるので、そのときは事業を無効にして隠す） | 2026-12-24 |
| `loca-operations-20261224-prod-apply.txt` | 本番 LOCA（id=7）の設定を運用できる形に直したときの前後（適用前の dump・apply の出力・適用後の dump）。前後の LIGHT・RAKU の指紋（FP）つき。戻すときは `scripts/loca-operations-config.js` の `MODE=rollback`（設定だけ戻す。案件は消さない）。ローカルの前後の画面は `images/loca-*.jpg` | 2026-12-24 |

## 戻し方

`scripts/light-project-date-fields.js` の `MODE=restore` に控えをそのまま渡す。
`projectFields` を控えの内容で置き換え、`version` を1つ上げる（他の設定は触らない）。

```bash
sh scripts/run-prod-task.sh scripts/light-project-date-fields.js \
  MODE=restore RESTORE_JSON="$(python3 -c 'import json,sys;print(json.dumps(json.load(open("docs/backups/light-project-fields-20261107-before.json")),ensure_ascii=False))')"
```

- 戻すと足した8項目は画面から消えるが、**入力済みの値は `project_custom_data` に残る**
  （定義が無い間は画面に出ないだけ）。同じキーで定義を足し直せばまた出る
- ECS の command 上書きは 8192 バイト上限。控えが大きいときは項目を分けて渡すこと

## 「着金ステータス」を足した分（2026-11-30）の戻し方

`scripts/light-payment-status-field.js` にも `MODE=restore` はあるが、**`run-prod-task.sh` では渡せない**。
ECS の command 上書きは 8192 バイト上限で、スクリプト本文 6,079B + 控えJSON 8,133B = 約14.4KB になる
（コメントを全部削っても約11.3KB で入らない）。そのため戻すときは次のどちらかにする。

1. **事業マスタ画面から消す**（推奨）。ライト事業 → 案件項目で「着金ステータス」を削除する。
   画面の PATCH も `projectFields` を入れ替えて `version` を上げるので、スクリプトと同じ書き込みになる
2. 並び番号まで控えの通りに戻したいときは、`payment_status` を抜いて `sortOrder` を振り直すだけの
   逆操作スクリプトを書いて流す（`RESTORE_JSON` を渡さないので上限に収まる）

どちらでも、入力済みの値は `projects.project_custom_data` に残る（定義が無い間は画面に出ないだけ）。
同じキーで定義を足し直せばまた出る。
