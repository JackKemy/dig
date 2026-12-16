# 調査地図：設備CAD 7種類（Windows のデスクトップCAD → CAD MIX はブラウザで作る）

- 範囲：7つのCAD（Rebro・Tfas・Linx・Revit・AutoCAD・Jw_cad・FILDER）を**浅く広く**。画面の細かい動きより、「何ができるか」「どのファイルでやり取りできるか」「いくらか」を横並びにする。
- 誰のため：まず自社・自分の施工図の仕事用。ただし最初から販売も考え、価格と他社との違いも比べる。
- 日付：2026-12-15
- 仕様書：[../docs/SPEC.md](../docs/SPEC.md)
- 機能一覧（点数をつける表）：[features.csv](./features.csv)

---

## 0. 調べ方の決まり（オーナーの希望と、守る線）

オーナーの希望：「公開情報＋オーナーの体験＋体験版。ログインが必要な画面の中も、のぞける限りのぞく。人が使っている動画も見る。」

| やること（OK） | やらないこと（NG） |
|---|---|
| 公式サイト・操作説明書・技術資料（PDF）を、すみずみまで読む | ソフトの中身（プログラム）を分解・解読する |
| ファイル形式の**公開仕様**（DXF・IFC・BE-Bridgeなど）を読む | 他人のアカウントでログインする・パスワードを聞く |
| 公開されているオープンソース（例：Autodesk が公開している Revit の IFC 出力プログラム）を読む | 有料の壁やログインを、すり抜ける |
| **オーナー本人の**体験版・無償ビューア・正規ライセンスの画面を、オーナーと一緒に見る（ログイン後の画面も、本人のものならOK） | ソフトの通信をのぞいて、裏の仕組みを写し取る |
| 公開されている使い方の動画の題名・説明文・章立てを調べる | 大量に自動で集める（ロボットで吸い出す） |

- 理由：多くのCADの利用規約には「分解・解読の禁止」「競合製品づくりへの利用禁止」がある。仕様書（1-1）にも「適法な範囲で、他社のプログラムやデザインを写さない」とある。ここを越えると、CAD MIX を売れなくなるおそれがある。
- **体験版の規約に「競合製品の開発に使ってはいけない」とあれば、その製品は公開情報だけで調べる。** 体験版を入れる前に、規約をオーナーと一緒に確認する。
- 動画：私は動画を再生して見ることはできない。題名・説明文・章立てまでは調べられる。中身は、オーナーが見て気づいたことを教えてもらう形にする。

---

## 1. 情報源（Sources）

| # | 種類 | 対象 | URL | わかったこと |
|---|---|---|---|---|
| 1 | 公式の更新情報 | Rebro | https://www.nyk-systems.co.jp/dl-dev/document/ReleaseNote_2025.pdf | DXF・DWG・JWW・BE-Bridge(.ceq)・IFC(.ifc/.ifczip) を開ける |
| 2 | 公式の技術資料 | Rebro | https://www.nyk-systems.co.jp/dl-sup/technicalguide/tecguide_IFC_2026_1.pdf | 外部ファイルの読み込み・保存の設定（形式ごと）。DXF/DWG の3D保存もある |
| 3 | 公式の更新情報 | Rebro | https://nyk-systems.co.jp/dl-dev/document/ReleaseNote_2023.pdf | IFC の外部参照に対応、DWG/DXF読み込み時の保温厚の設定 |
| 4 | 公式の紹介資料（英語） | Rebro | https://www.nyk-systems.co.jp/site_main/wp-content/uploads/2022/06/2022-An-Introduction-to-Rebro-eng-US.pdf | 製品全体の紹介 |
| 5 | 公式の操作説明 | Rebro（無償ビューア） | https://www.nyk-systems.co.jp/site_main/wp-content/uploads/2026/03/RebroViewer_OperationGuide.pdf | 無償の「レブロビューア」がある（申込みフォーム→メールでURL） |
| 6 | 価格の口コミサイト | Rebro | https://www.itreview.jp/products/rebro/price | 価格は「調査中」 |
| 7 | 契約書の例 | Rebro | https://lawinsider.com/ja/contracts/cnTyx7FWClB | 2022年版：月額レンタル 16,500円/本、アドイン 5,500円/本（古い情報） |
| 8 | 製品まとめ | Tfas | https://it-trend.jp/3d_cad/13515 | DWG/DXF・SXF・Jw_cad を読み込み。Revit と直接つなぐ機能（IFCを通さない） |
| 9 | 発表文 | Tfas 15 | https://prtimes.jp/main/html/rd/p/000000098.000095448.html | 作図編集の強化、部品の追加、Box連携、DRA-CADファイル対応、配管ルート時の継手切替 |
| 10 | 価格の口コミサイト | Tfas | https://www.itreview.jp/products/tfas/price | 「時間課金レンタル（使った分だけカード払い）」がある |
| 11 | 機能一覧 | Tfas | https://www.itreview.jp/products/tfas/feature | 機能の一覧（形式名は書かれていない） |
| 12 | 製品紹介 | Linx | https://www.ipros.com/product/detail/2001176973 | Tfas の後継（2020年3月発売、2025年4月 Ver6）。1つのモデルで運用、複数人が別シートで同時作業、モデルをデータベースとして使う |
| 13 | 発表文 | FILDER Cube | https://kyodonewsprwire.jp/release/201501156883 | ダイキン工業。2015年。BIM対応、複数階を3Dで編集、PDFの建築図を読み込んで編集 |
| 14 | 発表文 | FILDER CeeD | https://kyodonewsprwire.jp/release/202001155693 | 2020年。紙の青焼き図面から3D図面を作る |
| 15 | カタログ | FILDER CeeD | https://www.jecafair.jp/online2022/wp-content/uploads/2022/03/FILDER-CeeD総合版カタログ.pdf | 冷媒配管の自動サイズ決め、機器表の自動作成など |
| 16 | 発表文 | FILDER×Rebro | https://kyodonewsprwire.jp/release/201902263521 | 2019年、ダイキンと NYKシステムズが業務提携（互換性を高める） |
| 17 | 公式 | Revit | https://www.autodesk.com/jp/products/revit/free-trial | 30日間の無償体験版 |
| 18 | 公式（オープンソース） | Revit | https://github.com/Autodesk/revit-ifc | Revit の IFC 出力・読み込みのプログラムが公開されている（LGPLv2）。配管・継手がIFCでどう表されるか読める |
| 19 | 公式の開発者向け説明 | Revit | https://help.autodesk.com/cloudhelp/2024/PTB/Revit-API/files/Revit_API_Developers_Guide/Advanced_Topics/Export/Revit_API_Revit_API_Developers_Guide_Advanced_Topics_Export_IFC_Export_html.html | Revit API で IFC 出力を自分で作れる |
| 20 | 公式 | AutoCAD | https://www.autodesk.com/jp/small-business | AutoCAD 月額 11,000円（キャンペーン表示）、AutoCAD Web 月額 1,100円 |
| 21 | 他社の互換説明 | Jw_cad（JWW） | https://ijcad.jp/dl_files/ijcad/tool/jwwinout-IJ2014.pdf | IJCAD が JWW の読み書きに対応（どこまで対応かの説明） |
| 22 | 他社の互換説明 | Jw_cad（JWW） | https://community.graphisoft.com/t5/Extensions-JPN/JWW%E5%85%A5%E5%87%BA%E5%8A%9B/ta-p/674073 | Archicad の JWW 入出力（Jw_cad 3.51以降のみ） |
| 23 | ニュース | Jw_cad | https://forest.watch.impress.co.jp/docs/news/2025271.html | 最新 v10.01、文字コードを UTF-16 に変更 |
| 24 | 国の資料 | BE-Bridge | https://www.mlit.go.jp/common/001289040.pdf | ダクト・配管の部材は BLCJ が定めた BE-Bridge がある、という位置づけ |
| 25 | 国の資料 | IFC | https://www.mlit.go.jp/common/001341609.pdf | IFC の作り方・表示は各CADメーカーの判断なので、ソフトごとに結果が違う |
| 26 | 部品データ | Stem | https://www2.panasonic.biz/jp/ai/cad/download/zip/mei_air/stem/index.jsp | 設備機器の部品データの決まり（Stem：設備機器ライブラリ体系仕様書） |
| 27 | DWG部品の価格 | DWG（ODA） | https://www.opendesign.com/pricing | DWG を正規に読み書きする部品（ODA）は会員制。商用は初年度 約3,000ドル〜 |
| 28 | オープンソース一覧 | 部品全般 | https://wiki.osarch.org/index.php/Free_software_libraries_for_AEC_software_development | IFC・DXF・DWG を扱える無料の部品の一覧と、使用条件（ライセンス） |
| 29 | オープンソース | IFC（ブラウザ） | https://github.com/ifcjs/web-ifc | ブラウザで IFC を読み書きできる |

**まだ見つかっていない情報（次に調べる）：**
- Jw_cad の JWW 形式の公式な説明（公式サイト http://www.jwcad.net/ と、配布物の中の資料を確認する）
- BE-Bridge の仕様書の入手先（BLCJ／建築設備技術者協会など）
- Tfas・Linx・FILDER の IFC・BE-Bridge 対応の公式な一覧と、価格
- 「FILDER Rise」という名前の製品があるか（見つかったのは Cube と CeeD）
- Rebro・Tfas・Linx・FILDER の体験版の有無（Rebro は無償ビューアのみ確認）

---

## 2. 7つのCADの横並び比較（浅く広く）

| | Rebro | Tfas | Linx | Revit | AutoCAD | Jw_cad | FILDER |
|---|---|---|---|---|---|---|---|
| 作っている会社 | NYKシステムズ | ダイテック | ダイテック | オートデスク | オートデスク | 個人開発（清水治郎氏・田中善文氏） | ダイキン工業 |
| 種類 | 3D設備BIM | 設備施工図（2D中心＋3D） | 3D設備BIM（Tfas後継） | 建築＋設備BIM | 汎用2D/3D | 汎用2D | 3D設備CAD |
| 得意なこと | 3D作図・干渉・多形式の読み書き | 施工図の作図の速さ・操作性 | 1モデルを複数人で同時作業、属性のデータベース化 | 部材の属性・建築との連携・API | 精密作図・DWG | 軽い・無料・日本で広く普及 | 空調（冷媒配管の自動サイズ）、PDF・紙図面からの起こし |
| DXF/DWG | 読み書き | 読み込み確認 | 未確認 | 読み書き | 本家（DWG） | DXF | 未確認 |
| JWW | 読み書き | 読み込み確認 | 未確認 | ×（アドイン次第） | × | 本家 | 未確認 |
| IFC | 読み書き（IFC検定合格） | 未確認（Revitとは直接連携） | 未確認 | 読み書き（出力プログラムが公開） | △ | × | BIM対応（詳細は未確認） |
| BE-Bridge | 読み書き | 未確認 | 未確認 | × | × | × | 未確認 |
| 他社が使える正規の入口 | 無償ビューア | 時間課金レンタル | 問い合わせ | 公開API・SDK・30日体験版 | 公開API・DXF仕様・30日体験版 | 無料ソフト | 問い合わせ |
| 価格（わかった範囲） | 月額16,500円/本（2022年の資料、古い） | 時間課金あり（金額は未確認） | 未確認 | 未確認（Revit LT と組み合わせ割引あり） | 月額11,000円（キャンペーン表示） | 無料 | 未確認 |

「未確認」は、ないという意味ではなく、今回の調べで公式の確かな情報が見つからなかったという意味。

---

## 3. 中心になる流れ（Core loop）

設備業者がお金を払う理由は、**「建築図を下に敷いて、配管・ダクトを描き、継手と高さを決め、材料を拾い、施工図として出して、相手先のCADに渡す」**こと。7つとも、この流れを中心に作られている。

---

## 4. 画面の一覧（Screens）

7つのCADに共通する画面を、CAD MIX で作る画面の単位としてまとめた。根拠は公式資料と発表文。画面の写しはまだない（オーナーの体験版で撮る）。

| ID | 画面 | 開き方 | 目的 | 主な部品 | 見るべき状態 |
|---|---|---|---|---|---|
| S01 | 起動・物件一覧 | 起動時 | 物件（現場）を作る・開く | 物件リスト、新規ボタン、最近使った図面 | 空、一覧あり、開けない |
| S02 | 作図メイン画面（平面） | 物件を開く | 描く・直す | 道具の帯（リボン/ツールバー）、作図領域、命令入力欄、状態表示 | 空図面、下図あり、選択中、大きい図面で重い |
| S03 | 属性（プロパティ）パネル | 部材を選ぶ | 管径・材質・高さ・系統などを見る・変える | 項目の表、単位、一括変更 | 1つ選択、複数選択、値が混在、入力ミス |
| S04 | レイヤー（画層）・系統の管理 | パネル | 表示切替・色・系統（給水・排水など） | 一覧、目のマーク、ロック | 多数、非表示、ロック中 |
| S05 | 部品（部材）ライブラリ | パネル | 継手・バルブ・器具・機器を置く | 分類の木、検索、絵、メーカー部品（Stem） | 見つからない、部品読込中 |
| S06 | 配管・ダクトの作図モード | 道具の帯 | ルートを描くと継手が自動で入る | 管径・高さの入力、勾配、継手の種類切替 | 接続OK、接続できない、異径 |
| S07 | 3D表示 | 切替ボタン | 立体で確認・回す・断面 | 視点操作、断面ボックス | 軽い、重い、表示切れ |
| S08 | 断面・立面図 | 範囲を指定 | 平面から断面を作る | 切断線、自動作成 | 自動、手修正 |
| S09 | 干渉チェック結果 | 道具の帯 | ぶつかり（配管と梁・ダクトなど）を一覧で見る | 結果リスト、該当部へ移動、許容値 | 0件、多数、誤判定 |
| S10 | 材料拾い・集計表 | 道具の帯 | 配管長・継手数を数える | 表、分類、CSV/Excel出力 | 0件、多数、図面と不一致 |
| S11 | 外部ファイルを開く・読み込み | ファイルメニュー | DXF/DWG/JWW/IFC/BE-Bridge/PDF を取り込む | 形式選択、読み込み設定（縮尺・レイヤー対応・保温厚など） | 成功、一部失敗、文字化け |
| S12 | 外部ファイルへ保存 | ファイルメニュー | 相手のCAD向けに出す | 形式選択、保存設定、欠ける情報の警告 | 成功、欠けあり |
| S13 | 印刷・PDF出力 | ファイルメニュー | 施工図として出す | 用紙、縮尺、範囲、線の太さ | 1枚、まとめて |
| S14 | 設定 | メニュー | 単位・図面の決まり・ショートカット・操作モード | タブ、モード切替（Rebro風・Jw_cad風など） | 初期値、変更後 |
| S15 | 履歴・版の管理 | メニュー | 前に戻す・版を比べる | 履歴一覧、復元 | 履歴なし、復元 |
| S16 | AIの指示欄 | 横のパネル | 日本語で頼む・結果を確認して適用 | 入力欄、変更案の一覧、適用/取消 | 考え中、確認待ち、失敗 |

---

## 5. 作業の流れ（Flows）

```
F01 建築図を下に敷いて、給排水の配管を描く
    S01 → S11（建築図のDXF/JWW/PDFを読み込む）→ S02 → S06（配管を描く）→ S03（管径・材質）
    主な道筋のクリック数：約12回（目標：これより少なく）
    つまずき：下図の縮尺違い、文字化け、PDFが画像だけ

F02 継手を自動で入れ、勾配と高さを決める
    S06 → S03（勾配・管底高）→ S07（3Dで確認）
    つまずき：つながらない角度、異径、勾配で高さが足りない

F03 3Dで干渉を見つけて直す
    S07 → S09 → S02（直す）→ S09（再チェック）
    つまずき：梁のデータがない、誤判定が多すぎる

F04 材料を拾って、材料表を出す
    S10 → CSV/Excel 出力
    つまずき：図面と数が合わない、継手の数え方の違い

F05 相手のCADに渡せる形で保存する（双方向の行き）
    S12（DXF/DWG/JWW/IFC/BE-Bridge を選ぶ）→ 欠ける情報の警告を確認 → 保存
    つまずき：配管が「ただの線」になって、相手のCADで管径を直せない

F06 相手のCADで直された図面を戻して、続きを編集する（双方向の帰り）
    S11 → 差分の確認 → S02 で編集を続ける
    つまずき：元の属性が消えている、同じ部材が二重になる

F07 施工図として印刷・PDFにする
    S13
    つまずき：線の太さ・文字の大きさが縮尺で変わる

F08 AIに日本語で頼んで直す
    S16（「この排水管を75Aにして」）→ 変更案 → 確認 → 適用 → F02・F03・F04 を自動でやり直す
    つまずき：対象を取り違える、元に戻せない

F09 操作モードを切り替える（Jw_cad風 ⇄ Rebro風 など）
    S14 → S02（同じ図面のまま、道具の並びとキーが変わる）
    つまずき：キーの割り当てがぶつかる
```

ラウンドトリップ試験（仕様書 3-1）は、F05 → 相手のCADで編集 → F06 をつないだもの。

---

## 6. 部品（Components）

| 部品 | 種類 | 状態 | 使う画面 |
|---|---|---|---|
| 道具の帯（リボン／ツールバー） | モード別の並び（統合・7種類） | 通常、選択中、使えない | S02, S06, S07 |
| 命令入力欄（数値・座標入力） | 長さ・角度・座標 | 入力中、エラー | S02, S06 |
| 作図領域（キャンバス） | 2D、3D | 拡大・移動・選択・スナップ表示 | S02, S07, S08 |
| 属性の表 | 1件、複数件 | 混在、ロック、エラー | S03 |
| レイヤー一覧 | 系統別、図面別 | 表示/非表示、ロック | S04 |
| 部品ライブラリの木 | 分類、検索結果 | 読込中、なし | S05 |
| 結果リスト（干渉・警告） | 重さ別 | 0件、多数 | S09, S12 |
| 集計表 | 部材別、系統別 | 0件、多数 | S10 |
| 形式選択と設定の画面 | 読み込み、保存 | 成功、一部失敗 | S11, S12 |
| 確認の画面（モーダル） | 普通、危険 | — | 全体 |
| お知らせ（トースト） | 成功、注意、失敗 | — | 全体 |
| AIの変更案カード | 1件、まとめ | 確認待ち、適用済み、取消 | S16 |

---

## 7. 推測したデータの形（Data model）

根拠は主に公開仕様：IFC（buildingSMART）、Revit の公開プログラム（revit-ifc）、Rebro の技術資料。

```
Project（物件）  id, name, units(mm), base_levels[]
                 根拠：S01、各CADの物件管理   確からしさ：高

Sheet（図面・シート）  id, project_id, kind(plan|section|elevation|detail), scale, paper
                 根拠：S02, S08, S13、Linx の「別シートで同時作業」   確からしさ：高

Layer（画層）  id, name, color, line_type, visible, locked
                 根拠：DXF/JWW の仕様、S04   確からしさ：高

Entity（図形）  id, sheet_id, layer_id, type(line|arc|circle|polyline|text|dim|hatch), geometry, style
                 根拠：DXF の公開仕様、JWW 互換の説明   確からしさ：高

System（系統）  id, kind(給水|給湯|排水|通気|冷温水|冷媒|ダクト|電気|消火), name, color
                 根拠：仕様書 1-4、IFC の IfcDistributionSystem   確からしさ：高

Segment（管・ダクトのひと区間）  id, system_id, start(x,y,z), end(x,y,z), size(例:75A), material, insulation, slope
                 根拠：IFC の IfcPipeSegment / IfcDuctSegment、Rebro の保温厚の設定   確からしさ：高

Fitting（継手・バルブ）  id, kind(エルボ|チーズ|レジューサ|バルブ…), sizes[], part_id
                 根拠：IFC の IfcPipeFitting、Tfas の継手切替   確からしさ：高

Port（接続口）  id, owner_id, position, direction, size, flow_direction, connected_port_id
                 根拠：IFC の IfcDistributionPort と IfcRelConnectsPorts、Revit の Connector   確からしさ：高

Equipment（機器・器具）  id, part_id, position, rotation, ports[]
                 根拠：S05、Stem の部品データ   確からしさ：中

Part（部品マスタ）  id, maker, model, kind, sizes, shape_2d, shape_3d, attributes(json)
                 根拠：Stem、S05   確からしさ：中

TakeoffRow（材料表の1行）  kind, size, material, quantity, unit   ← Segment/Fitting から計算する
                 根拠：S10   確からしさ：高

ForeignData（相手のCAD固有の情報の保管箱）  entity_id, format(jww|ifc|ceq…), raw(json)
                 根拠：仕様書 1-3「変換できない属性は元データを保持する」   確からしさ：推測（CAD MIX 独自の工夫）

History（変更履歴）  id, at, actor(人|AI), change(json), undo_of
                 根拠：S15、仕様書の完了条件   確からしさ：高
```

関係：Project 1-n Sheet、Sheet 1-n Entity、System 1-n Segment、Segment/Fitting/Equipment 1-n Port、Port 1-1 Port（つながり）、Entity 0-1 ForeignData

---

## 8. 機能一覧（Feature matrix）

[features.csv](./features.csv) を参照。must：28、should：22、could：10、skip：8。

---

## 9. まねできないもの・するべきでないもの（Out of scope）

- 各社のプログラムそのもの・画面のデザイン・アイコン・製品名（中身は写さず、操作の考え方だけを参考にする）
- 各社の専用形式（REB・TFS・RVT・LINX・FILDER専用形式）を、解読して直接読み書きすること → 公式の書き出し機能（DXF/IFC/BE-Bridge）や、公式API・SDK・提携で対応する
- メーカーの部品カタログ（各メーカーが持つデータ。Stem で正規に配られているものは使える可能性あり→規約確認）
- 各社の利用者・サポート網・販売代理店
- Revit の RVT を CAD MIX だけで直接開くこと（オートデスクの正規の手段＝Revit 本体＋API が必要）

---

## 10. 規模（Size）

- 画面 16、流れ 9、データの種類 13
- 難しいところ：
  1. **相手のCADで「配管として」編集できる形で渡すこと**（DXF/JWW だと線になってしまう。IFC・BE-Bridge でも、各社の解釈がバラバラ）
  2. **DWG の正規の読み書き**（無料の部品は使用条件が厳しく、正規の部品は年額のお金がかかる＝オーナーの許可が必要）
  3. **継手の自動接続・勾配・干渉の計算を、実務で使える正確さにすること**
  4. ブラウザで大きな図面・3Dを軽く動かすこと
- 大きさ：**XL（このままでは大きすぎる）**。最初に作る範囲をしぼる必要がある。

### おすすめのしぼり方（次の段階 replica-architect への提案）

最初の完成目標を「**2D給排水配管 → 属性 → 材料表 → DXF・JWW・IFC で出して、相手のCADで開ける**」にする。7つのCADすべてに共通する中心の流れ（F01・F02・F04・F05・F07）で、ここが動けば施工図の仕事に使い始められる。3D・干渉・AI・双方向の帰り道（F06）は、その次。

---

## 11. 次にオーナーにお願いしたいこと

1. オーナーのPCに入っている（または入れられる）CADを教えてほしい。体験版を入れる前に、規約を一緒に確認する。
   - すぐ使えそうなもの：Jw_cad（無料）、レブロビューア（無料・申込み制）、AutoCAD と Revit の30日体験版（**自動更新を切らないと課金になる場合があるので、入れる時に必ず確認**）、Tfas の時間課金（**使った分だけお金がかかる**）
2. よく見る使い方の動画があれば、題名かURLを教えてほしい（中身はオーナーに見てもらい、気づいたことを聞く）。
3. 実際の施工図（DXF・JWW など）を1〜2枚、試験用にもらえると、ラウンドトリップ試験の準備ができる（社外秘なら、外に出さない形で扱う）。
