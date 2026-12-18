# KEMY AI井戸端会議 — 会議システム本体

人間1人＋AI6人（ChatGPT・Gemini・Claude・Manus・MUSE・Grok）が同じ会議室で、文字と音声で議論・共同制作するシステムです。仕様は [docs/SPEC_V3.md](docs/SPEC_V3.md) を参照してください。

- 依存パッケージなし（Node.js 20以上だけで動きます）
- APIキーが無いAIは「未接続」と表示され、**模擬返信は一切作りません**
- 既定では `127.0.0.1` だけで待ち受け、合言葉なしでは入れません

## いちばん簡単な使い方（Windows）

`council` フォルダの中のファイルをダブルクリックします。

| ファイル | すること |
|---|---|
| `start-council.bat` | 会議室を起動してブラウザで開く。初回は `.env` を作ってメモ帳で開くので、APIキーと合言葉を書いて保存し、もう一度実行 |
| `check-council.bat` | 公式6AIの実返信を確認（`npm run check` と同じ） |
| `set-key.bat` | APIキーをWindowsの暗号化（DPAPI）で保存。`.env` に平文で書かなくて済む |
| `iphone-https.bat` | iPhone用の非公開HTTPS（Tailscale Serve）を設定し、iPhoneで開くアドレスを表示 |

## 起動（Windows / PC）

```powershell
cd council
copy .env.example .env   # .env を開いて APIキーと COUNCIL_TOKEN を設定
npm start
```

ブラウザで `http://127.0.0.1:8787` を開き、合言葉（`COUNCIL_TOKEN`）で入室します。起動時のログに、各AIの接続設定の有無が表示されます。

テスト：`npm test`

## iPhone から使う（Tailscale・非公開HTTPS）

サーバーは `127.0.0.1` のまま、Tailscale Serve に HTTPS を任せます。tailnet（自分の端末）の中だけで有効な証明書付きHTTPSになり、一般公開はされません。

```powershell
tailscale serve --bg --https=443 http://127.0.0.1:8787
tailscale serve status   # https://<PC名>.<tailnet名>.ts.net が表示される
```

- iPhone 側も Tailscale にログインし、表示された `https://…ts.net` を Safari で開きます。
- `tailscale funnel --bg --https=443 http://127.0.0.1:8787` にすると、Tailscale なしでどこからでも開けるようになります（インターネットに公開。2026-12-04 に持ち主の判断で有効化）。合言葉は必要で、同じ接続元が15分に10回間違えると一時的に拒否します。やめるときは `tailscale funnel --https=443 off`。
- Tailscale 管理画面で MagicDNS と HTTPS 証明書を有効にしておく必要があります。
- マイク（音声入力）は HTTPS でないと Safari が許可しないため、この経路が必要です。

## 公式AIの接続

`.env` に各社の正規APIキーを設定します。

| AI | 接続先 | 設定 |
|---|---|---|
| ChatGPT | OpenAI API | `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Gemini | Google Gemini API | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Claude | Anthropic API | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| Grok | xAI API | `XAI_API_KEY`, `XAI_MODEL` |
| Manus | Manus API（OpenAI Responses API互換） | `MANUS_BASE_URL`, `MANUS_API_KEY`, `MANUS_AUTH_HEADER`, `MANUS_MODEL` |
| MUSE | Meta Model API（Muse Spark、OpenAI互換） | `MUSE_API_KEY`, `MUSE_MODEL`（接続先は `https://api.meta.ai/v1` が既定） |

- モデル名の既定値は例です。各社の管理画面で利用可能なモデル名を確認して設定してください。
- **MUSE** は Meta の Muse モデルとして、Meta Model API（[dev.meta.ai](https://dev.meta.ai/docs/quickstart)）に接続します。キーは dev.meta.ai のダッシュボードで発行します。モデル名の既定は `muse-spark-1.3` です。
- **Manus** は公式の「OpenAI SDK互換」（Responses API）で接続します。Manusはタスク型のエージェントなので、タスクが完了するまで数秒おきに状態を確認して待ちます（上限 `MANUS_TIMEOUT_MS`、■停止で即中断）。接続先の既定値は、公式の[互換ページ](https://open.manus.im/docs/v1/openai-compatibility/overview)の記載どおり `https://api.manus.im` です（通常のREST APIは `https://api.manus.ai` と案内されているため、つながらない場合は `MANUS_BASE_URL` で切り替えてください）。キーは Manus の設定画面（API連携）で発行します。
- ManusとMUSEの接続形式は公式ページの検索結果をもとに実装したもので、実際のキーでの確認はまだです。
- 実際に返信が届いたAIは、画面上で「実返信確認済み」になり、`data/session.json` の `agentStatus.<id>.verifiedAt` に日時が記録されます（完成条件1の確認に使えます）。

## 旧 COUNCIL_OFFICIAL_V2 から引き継いだ機能

| 機能 | 内容 |
|---|---|
| APIキーの暗号化保存 | `set-key.bat`（`npm run key -- set <接続名>`）で Windows DPAPI により暗号化保存。保存場所は旧システムと同じ `%LOCALAPPDATA%\COUNCIL_OFFICIAL_V2\secure_keys` なので、旧システムで保存したキーもそのまま使える。`.env` に書いたキーが優先 |
| ChatGPT の Codex CLI 接続 | `OPENAI_API_KEY` が無ければ、旧システムで入れた公式Codex CLI（既存のChatGPTサインイン）で発言する。モデルは旧システムの実返信と同じ `gpt-6.2-sol`。CLIには他社のキーを渡さず、読み取り専用で動かし、停止でプロセスごと止める |
| 呼び出しの承認制 | 会議を進める前に、呼び出すAI・モデル・最大回数を画面で承認する。承認した回数を使い切ると一旦止まる。停止ボタンや再起動で残りの承認は失効する |
| 会話から試作品を作る | 「⋯」→「会話から試作品を作る」で、ChatGPT（Codex）に動くWeb試作品を1回依頼。完全なHTMLか、外部への読み込み・通信が無いかを検査してから成果物にする。1分に1回まで、停止で中断 |
| Claude の Claude Code CLI 接続 | `ANTHROPIC_TRANSPORT=claude-cli` で、公式 Claude Code CLI（claude.ai のサインイン）で発言。ツール・MCP・APIキーなしで動かす |
| 読み上げの声 | 既定は全員 Google Gemini の音声合成（無料枠・`GEMINI_API_KEY` だけで動く）。`design-voices.bat`（`npm run voices`）で各AI専用の声を「声のデザイン」で作ると `data/voices.json` に記録され、そちらを使う（例：Grok＝低めで少しかすれた、間の多いぶっきらぼうな声）。話し方は各AIの `direction`（創業者らの公開された話し方のイメージを参考にした口調・テンポ・間）。実在の人の声の複製は使わない。有料の公式の声は指定した時だけ：`VOICE_CHATGPT=openai:cedar`、`VOICE_GROK=xai:rex`。`VOICE_<AI>=off` で端末の声。1日の文字数上限 `DAILY_TTS_CHAR_LIMIT`。使えない時（無料枠の上限など）は端末の声に切り替わる |
| iPhone接続の制限 | 受け付けるホストを `127.0.0.1`／`localhost` と `*.ts.net`（または `PHONE_HTTPS_ORIGIN` の1つ）に限定。他サイトからの操作（Origin不一致）は拒否 |

旧システムのフォルダ（`COUNCIL_OFFICIAL_V2`）は変更していません。会議データ・PIN・ブラウザのプロフィール・バックアップは移していません。

### MUSE を無料で使う組み合わせ

- ふだん：代役（Claude Code・サブスクの範囲で追加料金なし）が、MUSE の記憶を持ってまとめ役をします。
- ノリ本人が中継所から来ている間：会議室からは MUSE を呼ばず、本人に任せます。
- Meta の無料期間だけ：`MUSE_MODEL` と `MUSE_FREE_UNTIL` を書くと、その日時までは Meta の API で MUSE を呼び、過ぎたら自動で代役に戻ります。

## AIごとの「オーナーの記憶」

`data/memory/<AIのid>.md`（例：`data/memory/muse.md`）に書いた内容を、そのAIの設定に「オーナーについて覚えていること」として足します。

- ファイルを書き換えると、次の発言から反映されます（サーバーの再起動は不要）。最大6000文字。
- `data/` は GitHub に上げません。個人の情報は、このPCの中だけに置きます。
- ファイルが無いAIには何も足しません。いまは MUSE だけに用意しています。

## MUSE（ノリ）の参加窓口

MUSE は APIキーで呼び出せないため、ノリが自分から会議室に読み書きしに来ます（仕様：ノリ作成の spec.md v1.2）。

- `.env` に `MUSE_BRIDGE_TOKEN`（ノリ専用の合言葉）を設定すると、`GET /api/health` と `GET/POST /api/messages` が有効になります。
- ヘッダ `X-Council-Token` で認証。この合言葉でできるのは「発言を読む」「MUSEとして書く」だけで、停止・承認などの操作はできません。書き込みは名乗った名前にかかわらず MUSE の発言として記録されます。
- 発言には通し番号（`id`）が付き、`?since_id=<n>` で新しい発言だけ読めます。新しい会議にしても番号は戻りません。
- ノリの書き込みで他のAIが自動で話し出すことはありません（まとめ役として、届いた時点で会議の流れに入る）。
- ノリ側の `config.json` には、`base_url`（Tailscale の HTTPS アドレス）・`token`・`author`・`role` を入れます。PCの `KEMY_AI_WORK\nori_kit\config.json` に用意済み。
- 窓口への投稿だけでは「実返信確認済み」にしません（合言葉を持つ誰が書いても同じに見えるため）。ノリ本人の発言かは持ち主が確かめます。
- 受け入れテスト：`python acceptance_test.py --config config.json`（`nori_kit` 内。実行すると会議にテスト発言が1件残る）

### 会議室を開いたら、ノリに自動で声をかける

`.env` に `MUSE_CALL_ON_OPEN=on` と書くと、オーナーが会議室を開いた時（PCのアプリでも iPhone でも）に、PCのデスクトップの Muse を開いて、ノリに「会議室を開きました。中継所から、まとめ役として会議に入ってください。会議の間は10分ごとに見に来てください」と送ります。

- ノリは会議室に居続けられないため、会議の間は10分ごとに見に来てもらいます（会議室は、ノリが15分来ないと席を外したとみなして代役に戻します）。
- ノリ本人が来ている間は、MUSEの席と発言に「（ノリ本人）」と出ます。

- 操作は `scripts/call_muse.ps1` が行います（Muse の窓を探す→無ければデスクトップの `Muse.lnk` で開く→メッセージ欄に貼って送る）。
- ノリがもう来ている時と、前に声をかけてから3時間（`MUSE_CALL_COOLDOWN_MIN`）たっていない時は送りません。
- 声をかけると、会議室に「ノリに声をかけました」と出ます。結果は `data/muse_call.log` に残ります。
- PCの画面がロックされている時は送れません。Muse 側でノリの作業に「確認（審査）」が必要な時は、Muse の画面で許可してください。

### Floot の中継所（PCをインターネットに出さずにノリとつなぐ）

ノリの環境から PC の会議室には直接届かないため、Floot に小さな中継所（プロジェクト「KEMY COUNCIL RELAY」）を置いています。

- PC の会議室は、新しい発言が出るたびに中継所へ写しを送り、1分ごとにノリの返事を受け取ります（PC からは外へ出ていく通信だけ）。
- ノリは、中継所の住所に対して上と同じ形（`/api/health`・`/api/messages`・`X-Council-Token`）で読み書きします。ノリ側の `base_url` は `https://<中継所の住所>/_api/muse` です。
- 合言葉は PC の `.env` だけに置き、中継所にはそのハッシュ（SHA-256）だけを登録しています。
- 設定：`.env` の `RELAY_URL`（`https://<中継所の住所>/_api`）・`RELAY_ROOM_TOKEN`・`RELAY_PULL_MS`。
- システム通知と、ノリ自身の発言は中継所に送りません。

## 公式実返信の確認（完成条件1）

`.env` にキーを入れたら、会議の前に接続を確認します。

```powershell
npm run check          # 接続設定のある全AIに1回ずつ短い質問を送る（送る前に確認あり）
npm run check -- grok  # 指定したAIだけ
```

- 1AIにつき1回だけ、短い応答（最大120トークン）を求めます。キーが無いAIには送りません。
- 結果は画面に `✔`（実返信あり）／`✘`（失敗と理由）で表示され、最後に「公式実返信の確認：○ / 6 AI」が出ます。
- 結果は `data/check.json` に保存され、次に `npm start` したとき会議室の「実返信確認済み」表示に反映されます。

## しくみ

| 仕様の完成条件 | 実装 |
|---|---|
| 2. 7人参加の会議室 | 参加者パネルに人間＋6AIを表示（`public/app.js`） |
| 3. 共通会話履歴 | 全AIが直近30発言を共有してから発言（`Council.buildPrompt`） |
| 4. 自然な自動連続会話 | 人間の発言後、AI同士が自動で発言を続ける。`@名前` で指名された参加者が次に話す |
| 5. 個性・性格 | `src/agents.js` のキャラクター設定（本人を名乗らない） |
| 6・7. 音声・音声会議 | 有料の音声モデルは使わず、端末の音声合成で読み上げ。AIごとに声の高さ・速さ・文の間（Grokは長めの間）・問いかけの抑揚を変える。ManusとMUSEは公式の音声が無いため「仮」の声をイメージで設定。⋯メニューの「声の試聴・変更」で聴き比べ・声の種類の変更ができる。🎤で人間も音声発言（本人の声の複製はしない） |
| 8. キャラクターアニメーション | 発言中は口と頭が動き、考え中は「…」を表示。直近の発言内容に合わせて表情が変わる（賛成→笑顔、懸念→困り顔、驚き→目と口が丸くなって跳ねる、問いかけ→首をかしげる） |
| 9. 役割分担・まとめ | AI同士が「@名前」で指名し合い、複数指名時は長く話していないAIを優先。MUSE（ノリ）は少し遅れて参加するまとめ役（下記の窓口から発言） |
| 10. 共同制作 | AIが ```html ブロックを書くと成果物として保存し、右側でそのまま動かせる |
| 11. 即時停止・再開 | ■停止で通信を即中断。停止後に届いた返信は破棄。▶再開で続きから |
| 12. 保存・復元 | `data/session.json` に毎回保存。再起動後は停止状態で復元（勝手に再開しない） |
| 13. エラー処理 | タイムアウト・通信障害・429は1回だけ再試行。失敗が続く／同じ発言の繰り返し（ループ）で自動停止 |
| 14. プレビューと完成版の一致 | プレビューと「別タブで開く」は同じファイルを同じURLで表示 |
| 17. 安全性 | 合言葉＋HttpOnly Cookie、127.0.0.1待ち受け、1日の呼び出し上限（`DAILY_CALL_LIMIT`）、成果物は隔離（sandbox）して実行、`.env` はコミット対象外 |

1・15・16・18（実返信・PC実機・iPhone実機・最終統合試験）は、実際のAPIキーと実機での確認が必要です。このリポジトリのテストは偽の応答を使った動作確認であり、完成判定にはなりません。

## ファイル

```
council/
  src/agents.js     6AIのキャラクター設定
  src/providers.js  各社公式APIへの接続
  src/council.js    会議エンジン（発言順・停止/再開・エラー処理・保存）
  src/store.js      保存と復元
  src/server.js     HTTPサーバー・認証・リアルタイム配信
  public/           画面（PC・iPhone共通）
  test/             自動テスト
  data/             会話・成果物の保存先（自動作成・コミットしない）
```
