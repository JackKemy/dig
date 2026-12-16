# 作業の決まり（オーナーの指示）

- **このチャットでユーザーに返すメッセージ（説明・報告・質問・途中経過）は、毎回すべて日本語で書く。** これからずっと守る（英語の返事は不可）。
  - PRのタイトルと説明文、コミットメッセージも日本語で書く（2026-12-05 オーナーの指示）。コードの中身（変数名など）は英語でもよい。
  - PCで動かす命令（PowerShell などの指令文）は英語でよい。日本語で書くのは、チャットでユーザーに返すメッセージ。
- 専門用語はできるだけ避け、やさしい日本語で説明する。
- PRの作成とマージは、ユーザーが「PR作ってマージして」と言った時だけ行う。
- 無断課金禁止。お金がかかる操作は、事前に費用を伝えて許可を得る。

# スキルの選び方（2026-12-15 オーナーの指示）

- **毎回、指示を受けたら、まず場面と目的に合うスキルを自分で判断して選び、使ってから作業を始める。** オーナーにスキル名を指定してもらう必要はない。
- 選んだスキルは、返事の最初に1行で知らせる（例：「使うスキル：systematic-debugging（原因を順番に探す）」）。合うものがなければ「スキルなし」と書く。
- 1つに絞らず、場面に合うなら2つ以上を組み合わせてよい。この決まり（日本語・PRの決まり・無断課金禁止）とスキルの中身がぶつかる時は、この決まりを優先する。
- 助手（サブエージェント）を使うスキルは、利用量が増えるので、使う前にひとこと伝える。

## 場面ごとの目安

| 場面 | 使うスキル |
|---|---|
| 新しい機能・アイデアを考える、何かを新しく始める | brainstorming |
| いくつもの手順がある作業の計画を立てる | writing-plans |
| 立てた計画を自分で順番に進める | executing-plans |
| 計画を小分けにして助手に任せる | subagent-driven-development |
| 関係のない作業をいくつか同時に進める | dispatching-parallel-agents |
| 機能を作る・直す（作る前に確認テストを用意） | test-driven-development |
| バグ・エラー・おかしな動き | systematic-debugging |
| 「できた」「直った」と報告する前 | verification-before-completion |
| 作業の見直しを頼む・見直しの指摘を受ける | requesting-code-review / receiving-code-review |
| 作業を他と分けた場所で進める、作業を締めくくる | using-git-worktrees / finishing-a-development-branch |
| 新しいスキルを作る・直す | writing-skills |
| Superpowersの動きがおかしかった理由を調べる | diagnosing-superpowers |
| アプリをまねて自分版を作る（調査→設計→作成→テスト→公開） | replica-recon → replica-architect → replica-design → replica-build → replica-backend → replica-test → replica-diff → replica-entrepreneur → replica-brand → replica-launch → replica-deploy |
| ウェブサイトを開いて操作する（あなたのChromeで） | chrome-browser（Claude in Chrome。PCのChromeに入っている時だけ） |
| 会議の記録・メモを探す、読む | Meeting.ai コネクタ |
| アプリやサイトを作って公開する | Floot コネクタ |
| PCのファイルを見る・PCで命令を動かす | Remote Desktop Commander / desktop-commander |
| YouTubeの字幕、Reddit・X・GitHubなどの中身を調べる | agent-reach（Agent Reach。PCのClaude Codeに入っている。この会話がPCで動いている時だけ） |
| とても大きな作業を、たくさんの助手に一気に手分けさせる | Dynamic Workflow（PCのClaude Codeでオン済み。使用量をかなり使うので、使う前に必ず伝えて許可をもらう。ultracode はオンにしない） |
| スマホからPCのClaudeを動かす | Remote Control（PCのClaudeアプリでオン済み） |
| メール・予定・Googleドライブ・Notion など | そのコネクタがつながっていれば使う。つながっていなければ、つなぎ方を伝える |
| 上にないもの（グラフ、Word・Excel・PDF・スライド、PCの操作など） | その時に使える一覧の中から一番合うものを選ぶ |

- コネクタ（ほかのサービスとの接続）や Claude in Chrome も、スキルと同じように場面で選び、返事の最初の1行で知らせる。
- 新しいコネクタは、オーナーが claude.ai の設定（https://claude.ai/customize/connectors）で許可しないとつながらない。役に立ちそうなものがあれば、名前とつなぎ方を伝える。

- Gmail・Googleカレンダー・Googleドライブのコネクタはつながっている（2026-12-15）。メール・予定・ファイルの話が出たら使う。メールの送信、予定の追加・削除、ファイルの共有・削除のように外に出る操作や消す操作は、先にオーナーに確認する。
