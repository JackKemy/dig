# 作りの設計：CAD MIX 最初の範囲（7つの設備CADの中心機能を、独自に作り直す）

- 日付：2026-12-15
- もとにした調査：[recon.md](./recon.md)、[features.csv](./features.csv)
- 最初の範囲（オーナー承認 2026-12-15）：**2D給排水配管 → 属性 → 材料表 → DXF・JWW・IFC で保存して、相手のCADで開ける**
- 対象の流れ：F01（下図に配管を描く）、F02（継手・勾配・高さ）、F04（材料拾い）、F05（相手のCAD向けに保存）、F07（印刷）。F06（相手から戻す）は一部（DXF）だけ。

---

## 0. 大事な考え方（なぜふつうのWebアプリの作りにしないか）

replica の標準の作り（サーバー＋データベース＋会員登録＋決済）は、予約サイトのような「データをサーバーに集めるアプリ」向けです。CAD は逆で、**計算と描画のほとんどが利用者のPCのブラウザの中**で行われます。そこで最初の範囲は次のようにします。

1. **サーバーなし・アカウントなし・お金ゼロ。** ブラウザだけで動き、図面はPCのファイルに保存する。（無断課金禁止の決まりにも合う）
2. **CADの心臓部（エンジン）は画面と切り離す。** 図形・配管・継手・材料計算・ファイル変換は、画面がなくても動く部品にする。テストしやすく、あとでAIや別の画面からも同じ部品を使える。
3. **すべての操作を「命令（コマンド）」にする。** 人がマウスで描いても、AIが日本語で頼んでも、同じ命令を通る。だから「元に戻す」「履歴」「AIの変更案を確認してから適用」が最初から自然にできる。
4. **共通データ（第1層）を正にして、各ファイル形式（第2層）はそこからの変換にする。** 仕様書 1-3 の3層構造どおり。

---

## 1. 道具の選び方（Stack）

| 層 | 選んだもの | 理由（1行） |
|---|---|---|
| 言語 | TypeScript | 図形や配管のデータの型をまちがえにくくする。CADは数字と形が多いので、型の確認が効く |
| 開発・組み立て | Vite | 無料・速い・設定が少ない。ブラウザ向けの定番 |
| 画面の部品（パネル・表） | Preact | React と同じ書き方で、とても小さい（約3KB）。CADの重さを増やさない |
| 2D描画 | Canvas 2D（ブラウザ標準） | 追加の部品なしで線・円・文字が描ける。図形が非常に多くなったら WebGL に切り替える |
| 図形の探索（クリックした図形を探す） | rbush（MIT） | 大きな図面でも、どの図形をクリックしたかすぐ見つけられる |
| 図面の保存 | PCのファイル（`.cadmix`＝中身はJSON）＋ブラウザ内の自動保存（IndexedDB） | サーバー不要・お金ゼロ。v0.1 の JSON 保存の考えを引きつぐ |
| ファイルの読み書き | File System Access API（Chrome・Edge）、使えないブラウザはダウンロード保存 | 「上書き保存」ができる |
| DXF 書き出し | 自作（DXF は公開仕様の文字ファイル） | どの版・どの文字コードで出すかを自分で決められる。相手のCADで開けるかの調整がしやすい |
| （変更 2026-12-16） | M1 は **R12（AC1009）・Shift_JIS** で出す | 日本のCAD（とくに Jw_cad）が一番安定して読め、作りも単純なため。R2000・R2018 は M4 で追加 |
| DXF 読み込み | dxf-parser（MIT）＋ 文字コードの変換はブラウザ標準（TextDecoder で Shift_JIS を読める） | 読み込みは既製品で十分 |
| （変更 2026-12-16） | DXF 読み込みも**自作**にした（文字コードの変換はブラウザ標準のまま） | 文字コードの見分け（UTF-8／Shift_JIS）を自分で決めたい。M4 で CAD MIX のおまけ情報（XDATA）から配管を読み戻す時にも同じ部品を使う。必要な図形だけなので小さい |
| （変更 2026-12-16） | 図形の探索は rbush を入れず、図形ごとの囲みの覚えと画面外の省略で始めた | 5万本の下図で問題が出なかったため。遅くなったら rbush を入れる |
| （変更 2026-12-16・M3） | Excel 出力も**自作**にした（exceljs を入れない） | 材料表は文字と数だけで、xlsx は決まった XML を ZIP に入れた物なので小さく作れる。部品を増やさない。openpyxl で開いて中身と警告0を確かめている |
| （変更 2026-12-16・M3） | 図面の変え方を「変えた物だけ写す」（Draft）にした | 図面全体を毎回複製すると、5万本の下図で1本描くのに約0.6秒かかった。今は約0.2秒 |
| （変更 2026-12-16・M4） | DXF は **R12 と R2018** の2つにし、R2000 は作らない | R12 で Jw_cad、R2018 で AutoCAD・Rebro が読める。R2000 は R2018 と文字コードが違うだけなので、必要になったら小さく足せる |
| （変更 2026-12-16・M4） | IFC・JWW は**部品を入れずに自作** | IFC は文字の決まった並び（STEP）、JWW は Jw_cad 公式の説明書がある。製品に入る部品を増やさない。IFC は IfcOpenShell の検査で確かめる |
| （変更 2026-12-16・M4） | JWW を別の道具（ezjww）で確かめる予定をやめた | 入れる操作が自動の安全確認で断られた。説明書どおりに試験の中で JWW を組み立てて確かめ、本物は Jw_cad でオーナーが確かめる |
| Shift_JIS で書き出す | encoding-japanese（MIT） | ブラウザ標準は UTF-8 でしか書けないため。日本のCADは Shift_JIS の DXF を期待するものが多い |
| JWW 読み書き | 自作（Jw_cad 公式サイトで公開されているとされる形式説明にそって） | 公開説明を確認してから着手。確認できなければ、Jw_cad 利用者には DXF で渡す |
| IFC 書き出し | 自作（IFC の中身は公開仕様の文字ファイル） | 配管・継手・接続口を、ねらった形で正確に出すため |
| IFC 読み込み（後の段階） | web-ifc（MPL-2.0） | ブラウザで動く定番。MPL-2.0 は製品に入れて売ってよい（その部品自体を直した場合だけ公開が必要） |
| （変更 2026-12-17・M6） | IFC 読み込みも**自作**にした（web-ifc を入れない） | 配管と継手だけを読めばよく、IFC は文字の決まった並び（STEP）なので小さく作れる。6 MB・管 1,800 本の IFC を約 0.5 秒で開ける |
| PDF 下図の読み込み（M6） | pdfjs-dist（Apache-2.0・無料） | PDF の中の線と文字を取り出す定番。製品に入れて売ってよい（著作権の表示を残す）。PDF を開く時にだけ読み込むので、普段の起動は重くならない |
| （変更 2026-12-17・M6） | 相手の CAD 固有の情報は、DXF の生の組のまま `.cadmix` の `foreign` に保管する | CAD MIX が描かない図形（ハッチ・点など）とほかのアプリのおまけ情報を、DXF に書き戻す時に元の形で戻せる。単位が mm の時だけ（位置を直せないため） |
| （変更 2026-12-17・M7） | IFC・JWW から保管する物も、元の生の形のまま `foreign` に入れる（IFC は STEP の文字、JWW は記録のバイト） | 書き戻す時に元の形で戻せる。IFC は単位が mm で同じ版の時だけ、JWW の画像は縮尺が同じ時だけ書き戻す |
| 3D 表示（M7） | 部品を入れず、Canvas 2D に自前の遠近法で描く | 管と立て管を見るだけなら、3D の部品（three.js など）を入れるほどではない。起動も重くならない |
| 版の保管（M7） | ブラウザの中（IndexedDB）に図面ごと 30 版まで。サーバーには送らない | `.cadmix` ファイルを大きくしない。お金のかかるクラウド保存を使わない |
| Excel 出力 | exceljs（MIT） | 材料表を .xlsx で出す。CSV は自作（Excelで文字化けしないよう BOM 付き UTF-8） |
| 印刷・PDF | ブラウザの印刷機能（SVGで描き、用紙サイズを指定） | 日本語の文字がそのまま出る。PDF保存もブラウザ標準でできる |
| 確認テスト | Vitest（エンジンの部品）、Playwright（画面の操作） | 両方とも無料。Playwright はこの作業環境に入っている |
| 出力ファイルの検査 | ezdxf（MIT）の audit で DXF、IfcOpenShell（LGPL）の validate で IFC | テストの時だけ使う道具。製品には入れない |
| 動かし方 | 最初はオーナーのPCで `start-cadmix.bat`（会議室と同じ形）。あとで GitHub Pages（無料）で公開 | お金ゼロ |
| サーバー・会員登録・決済・メール | **最初の範囲では使わない** | 販売の段階で決める。その時は費用を先に伝えて許可をもらう（候補：Supabase の無料枠、Stripe） |

ライセンス（使用条件）の確認：MIT・MPL-2.0・Apache-2.0 は製品に入れて販売してよい（Apache-2.0 は著作権と使用条件の文を一緒に配る）。**GPL の部品（例：LibreDWG）は CAD MIX 全体の公開義務が生まれるので使わない。** DWG は最初の範囲の外（理由は 4章）。

---

## 2. データの形（Schema）

### 2-1. 図面ファイルの中身（最初の範囲はこれが本体）

サーバーのデータベースは使わないので、「表」の代わりに、`.cadmix` ファイル（JSON）の型を決めます。長さはすべて **mm**、角度は**ラジアン**、高さは **FL（床）からの mm**。

```ts
// 図面ファイル全体
interface CadmixDocument {
  format: 'cadmix';
  formatVersion: 1;              // 形を変えたら上げる。古いファイルを読む変換を必ず用意する
  id: string;                    // uuid
  project: { name: string; site?: string; createdAt: string; updatedAt: string }; // 時刻は UTC の ISO 文字列
  levels: Level[];               // 階（1FL, 2FL…）
  sheets: Sheet[];               // 図面（平面図など）
  layers: Layer[];
  systems: PipeSystem[];         // 系統（給水・排水…）
  entities: Record<string, Entity>;   // 線・文字・寸法などの図形
  mep: Record<string, MepElement>;    // 管・継手・器具
  ports: Record<string, Port>;        // 接続口
  foreign: Record<string, ForeignData>; // 相手のCAD固有の情報の保管箱
  history: HistoryEntry[];       // 変更履歴（人・AIのどちらがやったかも記録）
}

interface Level  { id: string; name: string; elevation: number }          // 例：2FL = 3500
interface Sheet  { id: string; name: string; kind: 'plan'|'section'|'elevation'|'detail';
                   levelId?: string; scale: number; paper: 'A1'|'A2'|'A3'|'A4' } // scale: 50 → 1/50
interface Layer  { id: string; name: string; color: number; lineType: string; visible: boolean; locked: boolean }

type Entity =
  | { id: string; sheetId: string; layerId: string; kind: 'line';   a: Vec2; b: Vec2; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'arc';    c: Vec2; r: number; start: number; end: number; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'circle'; c: Vec2; r: number; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'polyline'; pts: Vec2[]; closed: boolean; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'text';   at: Vec2; text: string; height: number; angle: number; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'dim';    a: Vec2; b: Vec2; offset: number; style: Style }
  | { id: string; sheetId: string; layerId: string; kind: 'underlay'; source: 'dxf'|'jww'|'pdf'; ref: string; locked: true }; // 下図

interface PipeSystem { id: string; kind: '給水'|'給湯'|'排水'|'通気'|'雨水'; name: string; color: number }

type MepElement = PipeSegment | Fitting | Fixture;

interface PipeSegment {        // 管のひと区間（まっすぐ）
  id: string; kind: 'segment'; systemId: string; sheetId: string;
  start: Vec3; end: Vec3;      // z は管の中心の高さ（FLから）
  size: NominalSize;           // '20A' | '25A' | ... | '150A'
  material: MaterialCode;      // 'VP' | 'HIVP' | 'SGP-VA' | 'SUS' | ...（表は部品マスタで管理）
  insulation?: { kind: string; thickness: number };
  slope?: { ratio: number; direction: 'down-to-end' | 'down-to-start' }; // 1/100 → 0.01
  portIds: [string, string];   // 両端の接続口
}

interface Fitting {            // 継手・バルブ
  id: string; kind: 'fitting'; systemId: string; sheetId: string;
  type: 'elbow90'|'elbow45'|'tee'|'wye'|'reducer'|'socket'|'cap'|'valve';
  at: Vec3; rotation: number;
  sizes: NominalSize[]; material: MaterialCode; partCode?: string;
  portIds: string[];
}

interface Fixture {            // 器具（便器・洗面器・掃除口など）。最初は最小限
  id: string; kind: 'fixture'; partCode: string; at: Vec3; rotation: number; portIds: string[];
}

interface Port {               // 接続口（IFC の IfcDistributionPort にあたる）
  id: string; ownerId: string; at: Vec3; dir: Vec3;
  size: NominalSize; flow: 'in'|'out'|'both';
  connectedTo?: string;        // 相手の Port の id。つながりは必ず両方向に書く（下の決まり参照）
}

interface ForeignData { ownerId: string; format: 'dxf'|'jww'|'ifc'|'be-bridge'; raw: unknown; importedAt: string }

interface HistoryEntry { id: string; at: string; actor: 'user'|'ai'; command: string; args: unknown; undo: unknown }
```

**データの決まり（データベースの「制約」の代わりに、保存の前に毎回チェックする）：**
- 管の長さは 0 より大きい（`start ≠ end`、許容差 0.001mm）。
- `Port.connectedTo` は必ず**お互いに**指し合う（A→B なら B→A）。片方だけなら保存しない。
- つながった接続口は、位置が許容差内で一致し、管径が同じ（異径はレデューサーを通す）。
- 系統の違う管（給水と排水など）はつながない。
- 勾配のある管は、`start.z` と `end.z` の差が「長さ×勾配」と許容差内で一致する。
- id の重複なし、参照先（layerId・systemId など）が必ず存在する。
- この確認は `validateDocument()` という1つの部品にまとめ、保存・読み込み・変換の前に必ず通す。

### 2-2. サーバーのデータベース（販売・共有の段階で使う。最初の範囲では作らない）

[schema.sql](./schema.sql) に用意しました。図面の中身は上の JSON のまま「ファイル」として保管し、データベースには会社・利用者・物件・図面の版だけを置きます。アクセスの決まりは Postgres の行ごとの制限（RLS）。表は6つ。**使う時は、費用を伝えて許可をもらってから。**

---

## 3. 命令の一覧（API）

最初の範囲にはサーバーがないので、「API」は**エンジンの命令**です。画面のボタンも、あとで作るAIも、すべてこの命令を呼びます。命令はすべて「元に戻す」ことができ、履歴に残ります（`file.open` `file.save` `takeoff.*` `export.*` `print.sheet` は図面を変えないので履歴に残さない。`file.importUnderlay` は図面を変えるので残す）。

| 命令 | すること | 呼べる人 | 入力 | 出力 | 流れ |
|---|---|---|---|---|---|
| `doc.new` | 新しい物件・図面を作る | 利用者 | 物件名、縮尺、用紙 | 新しい図面 | F01 |
| `file.open` / `file.save` | `.cadmix` を開く・保存する | 利用者 | ファイル | 図面／ファイル | 全部 |
| `file.importUnderlay` | DXF・JWW を下図として取り込む（あとで PDF） | 利用者 | ファイル、縮尺、基準点 | 下図（ロックされた図形） | F01 |
| `draw.line` `draw.arc` `draw.circle` `draw.polyline` `draw.text` `draw.dim` | 図形を描く | 利用者・AI | 座標、レイヤー | 図形の id | F01 |
| `edit.move` `edit.copy` `edit.rotate` `edit.stretch` `edit.trim` `edit.delete` | 図形・配管を直す | 利用者・AI | 対象の id、量 | 変わった id | F01 |
| `pipe.route` | 点をつないで配管を描く。曲がり角に継手を自動で入れる | 利用者・AI | 点の列、系統、管径、材質、高さ、勾配 | 管と継手の id | F01, F02 |
| `pipe.branch` | 既存の管の途中から枝を出す（チーズ・Y を自動で入れる） | 利用者・AI | 管の id、分岐点、枝のルート | 管と継手の id | F02 |
| `mep.setProps` | 管径・材質・系統・保温などを変える（複数まとめて可） | 利用者・AI | id の一覧、変える値 | 変わった id、自動で入れ替えた継手 | F01, F02 |
| `pipe.setSlope` | 勾配を決めて、つながった管の高さを順に計算し直す | 利用者・AI | 起点の管、勾配、基準高さ | 変わった id、高さが足りない所の警告 | F02 |
| `check.connections` | つながっていない端・管径違い・系統違いを探す | 利用者・AI | 図面 | 問題の一覧 | F02 |
| `takeoff.compute` | 材料を拾う（管の長さ、継手の数） | 利用者・AI | 範囲（全体・系統・選択） | 材料表の行 | F04 |
| `takeoff.exportCsv` / `takeoff.exportXlsx` | 材料表をファイルにする | 利用者 | 材料表 | CSV／xlsx | F04 |
| `export.dxf` | DXF で保存 | 利用者・AI | 版（R2000 Shift_JIS／R2018 UTF-8）、範囲 | DXF ファイル＋欠ける情報の報告 | F05 |
| `export.jww` | JWW で保存 | 利用者・AI | 範囲 | JWW ファイル＋欠ける情報の報告 | F05 |
| `export.ifc` | IFC で保存 | 利用者・AI | 版（IFC4／IFC2x3） | IFC ファイル＋欠ける情報の報告 | F05 |
| `import.dxf` | DXF を開いて、続きを編集する（CAD MIX が出した印が残っていれば配管に戻す） | 利用者 | ファイル | 図面＋戻せなかった情報の報告 | F06（一部） |
| `print.sheet` | 施工図として印刷・PDF | 利用者 | 用紙、縮尺、範囲 | 印刷画面 | F07 |
| `history.undo` / `history.redo` | 元に戻す・やり直す | 利用者 | — | — | 全部 |
| `mode.set` | 操作モードを切り替える（道具の並びとキーだけ変わる。図面は同じ） | 利用者 | モード名 | — | F09（あとの段階） |

- 外から入ってくる通知（Webhook）：なし。外へ出す通知：なし。
- 定期的に動く処理：**自動保存**だけ（ブラウザの中で 30秒ごと＋変更があった時。サーバーではない）。
- 他社の非公開の仕組みは使わない。公開仕様（DXF・IFC・JWW の公開説明）だけを使う。

### 3-1. 相手のCADで「配管」として残す工夫（いちばん大事）

| 形式 | 管の出し方 | 相手のCADでできること | CAD MIX に戻した時 |
|---|---|---|---|
| DXF | 系統ごとのレイヤーに線として出し、管径・材質などを **XDATA（図形に付けられるおまけ情報。公開仕様）** として付ける。管径の文字も添える | 線として編集できる。おまけ情報は AutoCAD では残りやすいが、ほかのCADでは消えることがある（**要検証**） | おまけ情報が残っていれば配管に戻す。消えていればレイヤー名と文字から推測して、推測したことを知らせる |
| JWW | 系統ごとのレイヤーに線、管径の文字を添える | 線として編集できる（Jw_cad は2Dなので、これが上限） | 文字とレイヤーから推測（後の段階） |
| IFC | **IfcPipeSegment・IfcPipeFitting・IfcDistributionPort（接続口）・IfcRelConnectsPorts（つながり）**。形は管の中心線に沿った円柱（3D）。管径・材質は属性セット | IFC に対応した設備CAD（Rebro・Revit など）で、配管として認識される可能性がいちばん高い（**要検証**） | 後の段階（web-ifc で読む） |

IFC4 と IFC2x3 では書き方が違う（2x3 には IfcPipeSegment がなく、IfcFlowSegment＋型の指定で表す）。両方の書き出しを用意する。Rebro が合格している「設備基本IFC検定」の条件を調べて、合わせにいく。

---

## 4. つまずきやすいところ（The parts that bite）

- **文字コード（文字化け）：** 日本のCADは Shift_JIS の DXF（R2000以前）を期待するものが多い。R2007以降の DXF は UTF-8。Jw_cad も v10 から UTF-16 に変わった。→ 書き出し時に版と文字コードを選べるようにし、両方をテストする。
- **単位と縮尺：** DXF には単位の指定（$INSUNITS）があるが、無視するCADもある。→ 常に mm（$INSUNITS=4）で、実寸で出す。縮尺は印刷の時だけかける。読み込み時は単位を確認する画面を出す。
- **計算の誤差：** 小数の計算では「同じ点」がわずかにずれる。→ 許容差（0.001mm）を1か所で決め、すべての比較でそれを使う。
- **継手の決まり：** どの材質のどの管径に、どの継手があるか（排水用のDV継手、大曲がりYなど）は、実務の知識が必要。→ **推測で作らず、オーナーに確認しながら部品マスタを作る。** 最初は VP（塩ビ管）の給水・排水だけ。
- **排水の勾配：** 一般に、管径ごとに最小勾配の目安がある（例：65A以下 1/50、75A・100A 1/100 など）。→ 目安の表は設定で変えられるようにし、オーナーに確認してから初期値にする。
- **大きな図面で重くなる：** 下図に何万本もの線がある。→ 図形探索の部品（rbush）、画面に見えている所だけ描く、下図は1枚の絵にして描く。
- **データ消失：** CADで一番まずいこと。→ 自動保存、保存前の `validateDocument()`、保存は「一時ファイルに書いてから入れ替える」、古い版の自動保存を5つ残す。
- **ブラウザの違い：** 「上書き保存」は Chrome・Edge だけ。→ ほかのブラウザでは毎回ダウンロード保存にする。推奨ブラウザは Chrome・Edge と明記。
- **同時編集の競合：** 最初の範囲は1人で使うので起きない。同じファイルを2つの画面で開いた時だけ、警告を出す。
- **DWG：** 正規に読み書きする部品（ODA）は会員制で、商用は初年度 約3,000ドル〜。無料の LibreDWG は GPL で使えない。→ **最初の範囲では DWG は作らない**（DXF は AutoCAD で開ける）。必要になったら、費用を伝えて許可をもらう。
- **相手のCADで本当に開けるかの確認：** 自分のテストだけでは不十分。→ 自動テスト（ezdxf・IfcOpenShell で検査）に加え、オーナーのPCで Jw_cad（無料）・レブロビューア（無料）・AutoCAD 体験版で開いて確かめる（体験版は入れる前に費用と規約を確認）。
- **v0.1 との関係：** v0.1 のソースはこのリポジトリにない。→ もらえたら、使える考え方を確認してから取り入れる。もらえなくても進められる設計にしてある。
- **AIを後から足す：** 最初の範囲では作らないが、すべての操作が「命令」なので、AIはその命令を呼ぶだけでよい。AIの操作は `actor: 'ai'` で履歴に残り、確認してから適用・取り消しができる。

---

## 5. 作る順番（Build order）

フォルダの形：

```
cadmix/app/
  src/core/      エンジン（画面なし）：データの型、validateDocument、命令、継手の自動挿入、勾配、材料拾い
  src/formats/   変換：dxf/、jww/、ifc/、csv・xlsx
  src/render/    描画：Canvas 2D、SVG（印刷）
  src/ui/        画面：道具の帯、属性パネル、レイヤー、材料表
  test/          確認テスト（Vitest）、e2e/（Playwright）、fixtures/（試験用の図面）
start-cadmix.bat   オーナーのPCで起動する
```

| 段階 | 内容 | 画面（S番号） | 主な命令 | 完成の確かめ方 |
|---|---|---|---|---|
| **M0 土台** | 何もない図面を開いて、拡大・移動・保存・読み込みができる | S01, S02 | `doc.new` `file.open` `file.save` | 保存→読み込みで中身が完全に一致するテスト |
| **M1 縦に1本通す（いちばん大事）** | 配管を1本描く → 曲がり角に自動でエルボ → 材料表に出る → DXF で保存 → Jw_cad で開ける。見た目は気にしない | S02, S03, S06, S10, S12 | `pipe.route` `takeoff.compute` `export.dxf` | ezdxf の検査に合格、Jw_cad・レブロビューアで開ける（オーナーのPC） |
| **M2 2D作図の必須機能** | 線・円・文字・寸法、移動・複写・回転・伸縮・トリミング、レイヤー、スナップ、数値入力、元に戻す、自動保存、DXF 下図の読み込み、印刷 | S02, S04, S11, S13, S15 | `draw.*` `edit.*` `file.importUnderlay` `print.sheet` `history.*` | 試験用の建築図を下図にして、オーナーが実際に描ける |
| **M3 配管の必須機能** | チーズ・Y・レデューサー、接続口とつながり、勾配と管底高、まとめて属性変更、つながりチェック、CSV・Excel 出力 | S03, S05, S06, S10 | `pipe.branch` `mep.setProps` `pipe.setSlope` `check.connections` `takeoff.export*` | 小さな現場1つ分の排水配管を描いて、材料表が手計算と一致 |
| **M4 ファイル変換の必須機能** | DXF の読み込み（配管に戻す）、IFC4・IFC2x3 書き出し、欠ける情報の報告、JWW 読み書き（公開説明を確認できたら） | S11, S12 | `import.dxf` `export.ifc` `export.jww` | IfcOpenShell の検査に合格。レブロビューアで配管として見える |
| **M5 往復の試験（ラウンドトリップ）** | 仕様書 3-1 の試験を Jw_cad・AutoCAD（体験版）・Rebro（ビューア）で行い、結果を互換性一覧にする | — | — | 結果の一覧（合格・不合格・理由） |
| **M6 必須の機能の仕上げ** | 交点・垂線の吸着、円弧・折れ線を描く、角度・半径・直径の寸法、異径エルボ、レイヤーの名前・色・線種、印刷の範囲とまとめて印刷、IFC を開いて配管に戻す、PDF の下図、相手の CAD の情報の保管 | S01, S02, S05, S10, S13 | `draw.arc` `draw.polyline` `dim.angle` `dim.radius` `file.openIfc` `file.importUnderlay(pdf)` | features.csv の must がすべて yes（残り2つは理由つきの partial） |
| **M7 should の一部（助手5人で手分け）** | 管どうしの干渉チェック、3D 表示、PNG の書き出し、版を残して戻す、IFC・JWW の相手の CAD の情報の保管、M6 の残りの直し | S07, S09, S12 | `check.clash` `view.3d` `export.png` `version.save` `version.restore` | 相手の CAD の情報の保管が DXF・IFC・JWW でそろい、must は残り1つ（AutoCAD・Rebro 本体の確認）だけ |
| **M8 should の続き** | 操作モード（標準・Jw_cad 風・AutoCAD 風）、発注用の材料表、相手の CAD で直された図面との違いの表示、ダクト（描く・材料表・書き出し・3D・干渉・印刷）、IFC の壁・梁・柱・床との干渉 | S02, S06, S07, S09, S10, S11, S12, S13 | `mode.set` `takeoff.order` `check.diff` `duct.route` | should が yes 8・partial 3。建築（IFC の壁・梁・柱・床）との干渉も入れた |
| その後（should） | Rebro 風のモード、BE-Bridge、PDF 下図、DWG（費用の許可後）、AIの指示欄 | S07, S14, S16 | `mode.set` ほか | features.csv の should |
| その後（could） | 複数人で同時作業、ルート候補の自動作成、音声操作、クラウド保存 | — | — | features.csv の could |
| 直し | replica-entrepreneur（利用者の声の調査）で見つかった改善 | — | — | — |

**決めてもらいたいこと（作り始める前に）：**
1. 最初の部品マスタは「VP（塩ビ管）の給水・排水、20A〜150A」でよいか。よく使う材質と継手を教えてほしい。
2. v0.1 の HTML があれば、もらえるか。
3. 試験用の図面（建築図の DXF か JWW を1枚）をもらえるか。
