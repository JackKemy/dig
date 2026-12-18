// 作図画面の右の箱「レイヤー」（S04）と、下図の読み込み・印刷の画面
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '../ui/components/Button';
import { Checkbox, Select, TextField } from '../ui/components/Field';
import { Panel } from '../ui/components/Layout';
import { LayerList, type LayerItem } from '../ui/components/Data';
import { Dialog, useToast } from '../ui/components/Overlay';
import type { CadmixDocument, Layer, Sheet } from '../core/types';
import { ACI_COLORS, LINE_TYPES } from '../core/catalog';
import { PAPERS, SCALES } from '../core/sheets';
import { keptOnLayer } from '../core/layers';
import type { ImportReport } from '../formats/dxf-import';
import { PAPER_MM, sheetToSvg, sheetsToPages } from '../formats/print';
import type { PrintPage } from './printing';
import { PNG_DPIS, pngFileName, pngSize } from '../formats/png';
import { svgToPng } from './image';
import { download } from './files';
import type { Box } from '../core/geom';

const SYS_TOKEN: Record<string, string> = {
  supply: 'var(--color-canvas-sys-supply)', hot: 'var(--color-canvas-sys-hot)', drain: 'var(--color-canvas-sys-drain)',
  vent: 'var(--color-canvas-sys-vent)', rain: 'var(--color-canvas-sys-rain)',
};
const isUnderlay = (name: string) => name === '下図' || name.startsWith('下図_');

/** IFC を開いた時に保管した物の呼び名（IFC の型の名前も添える） */
const IFC_NAME: Record<string, string> = Object.fromEntries(Object.entries({
  IFCWALL: ['壁', 'IfcWall'], IFCWALLSTANDARDCASE: ['壁', 'IfcWallStandardCase'], IFCSLAB: ['床・屋根の板', 'IfcSlab'], IFCBEAM: ['梁', 'IfcBeam'],
  IFCCOLUMN: ['柱', 'IfcColumn'], IFCDOOR: ['戸', 'IfcDoor'], IFCWINDOW: ['窓', 'IfcWindow'], IFCSPACE: ['部屋', 'IfcSpace'], IFCROOF: ['屋根', 'IfcRoof'],
  IFCSTAIR: ['階段', 'IfcStair'], IFCRAILING: ['手すり', 'IfcRailing'], IFCCOVERING: ['仕上げ', 'IfcCovering'], IFCFURNISHINGELEMENT: ['家具', 'IfcFurnishingElement'],
  IFCBUILDINGELEMENTPROXY: ['そのほかの物', 'IfcBuildingElementProxy'], IFCDUCTSEGMENT: ['ダクト', 'IfcDuctSegment'], IFCDUCTFITTING: ['ダクトの継手', 'IfcDuctFitting'],
  IFCAIRTERMINAL: ['吹出口・吸込口', 'IfcAirTerminal'], IFCSANITARYTERMINAL: ['衛生器具', 'IfcSanitaryTerminal'], IFCVALVE: ['弁', 'IfcValve'],
  IFCFLOWTERMINAL: ['器具', 'IfcFlowTerminal'], IFCFLOWSEGMENT: ['流れの部材', 'IfcFlowSegment'],
}).map(([k, [ja, cls]]) => [k, `${ja}（${cls}）`]));

export type LayerChange = Partial<Pick<Layer, 'name' | 'color' | 'lineType'>>;

const LINE_TYPE_NAME: Record<string, string> = { CONTINUOUS: '実線', DASHED: '破線', DOT: '点線', DASHDOT: '一点鎖線' };

/** 色見本の色。7（白／黒）は背景で白黒が入れかわるので、作図の線の色にする */
const swatchOf = (aci: number) => (aci === 7 ? 'var(--color-canvas-line)' : ACI_COLORS[aci]?.hex ?? 'var(--color-canvas-line)');

export function LayersPanel({ doc, current, onToggle, onCurrent, onAdd, onChange, onRemoveKept }: {
  doc: CadmixDocument;
  current: string;
  onToggle: (id: string, what: 'visible' | 'locked') => void;
  onCurrent: (id: string) => void;
  onAdd: (name: string) => boolean;
  onChange: (id: string, change: LayerChange) => boolean;
  /** そのレイヤーに保管している相手の CAD の図形を消す */
  onRemoveKept: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const items: LayerItem[] = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of Object.values(doc.entities)) count.set(e.layerId, (count.get(e.layerId) ?? 0) + 1);
    for (const e of Object.values(doc.mep)) {
      const l = doc.systems.find((s) => s.id === e.systemId)?.layerId;
      if (l) count.set(l, (count.get(l) ?? 0) + 1);
    }
    return doc.layers.map((l) => {
      const sys = doc.systems.find((s) => s.layerId === l.id);
      const color = sys ? SYS_TOKEN[sys.kind]! : isUnderlay(l.name) ? 'var(--color-canvas-underlay)' : swatchOf(l.color);
      return { id: l.id, name: l.name, color, visible: l.visible, locked: l.locked, count: count.get(l.id) ?? 0 };
    });
  }, [doc]);
  const cur = doc.layers.find((l) => l.id === current);
  const target = doc.layers.find((l) => l.id === editing) ?? null;
  return (
    <Panel title="レイヤー">
      <LayerList layers={items} current={current} onToggle={onToggle} onSelect={onCurrent} onSettings={setEditing} />
      <p class="panel-note">線・円・文字・寸法は「今のレイヤー」（{cur?.name ?? '—'}）に描きます。名前を押すと切り替わります。配管は系統のレイヤーに自動で入ります。歯車のボタンで名前・色・線種を変えられます。</p>
      <div class="panel-actions">
        <TextField label="新しいレイヤーの名前" value={name} placeholder="例：衛生器具" onInput={setName} />
        <Button size="sm" disabled={!name.trim()} onClick={() => { if (onAdd(name)) setName(''); }}>レイヤーを足す</Button>
      </div>
      <LayerDialog layer={target} kept={target ? keptOnLayer(doc, target.id) : {}} onRemoveKept={() => target && onRemoveKept(target.id)}
        onClose={() => setEditing(null)} onSave={(change) => { if (target && onChange(target.id, change)) setEditing(null); }} />
    </Panel>
  );
}

function LayerDialog({ layer, kept, onRemoveKept, onClose, onSave }: {
  layer: Layer | null; kept: Record<string, number>; onRemoveKept: () => void; onClose: () => void; onSave: (change: LayerChange) => void;
}) {
  const keptList = Object.entries(kept);
  const [name, setName] = useState('');
  const [color, setColor] = useState(7);
  const [lineType, setLineType] = useState('CONTINUOUS');
  useEffect(() => { if (layer) { setName(layer.name); setColor(layer.color); setLineType(layer.lineType); } }, [layer?.id]);
  const known = !!ACI_COLORS[color];
  return (
    <Dialog open={!!layer} title={`レイヤーの設定：${layer?.name ?? ''}`} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>やめる</Button>
        <Button variant="primary" disabled={!name.trim()} onClick={() => onSave({ name, color, lineType })}>変える</Button>
      </>
    }>
      <TextField label="名前" value={name} onInput={setName} />
      <fieldset class="color-choices">
        <legend class="field__label">色（DXF の色番号）</legend>
        {Object.entries(ACI_COLORS).map(([n, c]) => (
          <label key={n} class="color-choice">
            <input type="radio" name="layer-color" value={n} checked={color === Number(n)} onChange={() => setColor(Number(n))} />
            <span class="swatch" style={{ background: swatchOf(Number(n)) }} aria-hidden="true" />
            <span>{c.name}（{n}）</span>
          </label>
        ))}
        {!known && <p class="panel-note">今の色は {color} 番です（ほかの CAD で付いた色）。変えなければそのまま残ります。</p>}
      </fieldset>
      <Select label="線種" value={lineType} options={LINE_TYPES.map((t) => ({ value: t.name, label: LINE_TYPE_NAME[t.name] ?? t.name }))} onChange={setLineType} />
      {keptList.length > 0 && (
        <div class="notice" role="note" aria-label="保管している物">
          <div>
            このレイヤーには、描かずに保管している相手の CAD の物があります（読み込んだ時と同じ形式で書き出すと、読み込んだ時の位置のまま戻ります）。
            <ul>{keptList.map(([k, n]) => <li key={k}>{SKIP_NAME[k] ?? k}：{n} 個</li>)}</ul>
            <Button size="sm" onClick={onRemoveKept}>保管した図形を消す</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

const UNIT_OPTIONS = [
  { value: 'auto', label: 'ファイルの設定どおり' },
  { value: '1', label: 'ミリ（1単位 = 1 ミリ）' },
  { value: '10', label: 'センチ（1単位 = 10 ミリ）' },
  { value: '1000', label: 'メートル（1単位 = 1000 ミリ）' },
];
/** DXF の版の記号（AC1032 など）を、よく使う呼び名（R2018 など）にする */
const DXF_VERSION: Record<string, string> = { AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: 'R2000', AC1018: 'R2004', AC1021: 'R2007', AC1024: 'R2010', AC1027: 'R2013', AC1032: 'R2018' };
const ENC_NAME = { 'utf-8': 'ユニコード（UTF-8）', shift_jis: 'シフトJIS', 'utf-16': 'ユニコード（UTF-16）' } as const;
const SKIP_NAME: Record<string, string> = { 塗りだけの形: '塗りつぶしだけの形（線の無い物）', HATCH: 'ハッチ（塗りつぶし）', POINT: '点', IMAGE: '画像', MTEXT: '複数行の文字', VIEWPORT: 'ビューポート', '3DFACE': '立体の面', RAY: '半直線', XLINE: '無限の線', REGION: '領域', WIPEOUT: 'ワイプアウト', ...IFC_NAME };

export function ImportDialog({ open, kind, fileName, report, units, onUnits, onPdf, onCancel, onConfirm }: {
  open: boolean; kind: 'DXF' | 'JWW' | 'PDF'; fileName: string; report: ImportReport | null; units: string;
  onUnits: (v: string) => void;
  /** PDF の縮尺・ページを変えた時 */
  onPdf?: (change: { scale?: number; page?: number }) => void;
  onCancel: () => void; onConfirm: () => void;
}) {
  const skipped = report ? Object.entries(report.skipped) : [];
  const kept = report ? Object.entries(report.kept ?? {}) : [];
  return (
    <Dialog open={open} title={`下図を読み込む（${kind}）`} onClose={onCancel} footer={
      <>
        <Button onClick={onCancel}>キャンセル</Button>
        <Button variant="primary" disabled={!report?.added} onClick={onConfirm}>読み込む</Button>
      </>
    }>
      {report && (
        <>
          <p>ファイル：{fileName}</p>
          <ul class="panel-note">
            {kind !== 'PDF' && <li>文字コード：{ENC_NAME[report.encoding]}（{kind === 'DXF' ? `DXF の版 ${DXF_VERSION[report.version] ?? report.version}` : report.version}）</li>}
            <li>読み込む図形：{report.added.toLocaleString('ja-JP')} 個（レイヤー {report.layers.length} 枚を新しく作ります）</li>
          </ul>
          {kind === 'DXF' && (
            <>
              <Select label="単位" value={units} options={UNIT_OPTIONS} onChange={onUnits} />
              <p class="panel-note">いまは 1単位 = {report.unitsMm} ミリとして読みます。建物の大きさがおかしい時は、ここを変えてください。</p>
            </>
          )}
          {kind === 'JWW' && <p class="panel-note">JWW は用紙の上の長さと縮尺から、実際の長さ（ミリ）に直して読みます。</p>}
          {kind === 'PDF' && report.pdf && (
            <>
              <div class="print-opts">
                <Select label="縮尺" value={String(report.pdf.scale)} options={SCALES.map((s) => ({ value: String(s), label: `1/${s}` }))} onChange={(v) => onPdf?.({ scale: Number(v) })} />
                {report.pdf.pages > 1 && (
                  <Select label="ページ" value={String(report.pdf.page)} options={Array.from({ length: report.pdf.pages }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ページ目` }))} onChange={(v) => onPdf?.({ page: Number(v) })} />
                )}
              </div>
              <p class="panel-note">
                PDF は用紙の上の長さに縮尺をかけて、実際の長さ（ミリ）に直します。いまは 1ポイント（1/72 インチ）＝ {report.unitsMm.toFixed(2)} ミリです。
                図面に書いてある縮尺を選んでください（文字 {report.pdf.texts} 個も読みます）。
              </p>
            </>
          )}
          <p class="panel-note">読み込んだ図形は{kind === 'PDF' ? '「下図_PDF」' : '「下図_元のレイヤー名」'}に入り、ロックされます（配管を描く時に誤って動かさないため）。</p>
          {kept.length > 0 && (
            <div class="notice" role="note" aria-label="保管する物">
              <div>
                次の物は描きませんが、図面に保管します。{kind} で書き出すと戻ります。
                <ul>
                  {kept.map(([k, n]) => <li key={k}>{SKIP_NAME[k] ?? k}：{n} 個</li>)}
                </ul>
                {kind === 'JWW' && kept.some(([k]) => k === '画像') && <p>画像は、縮尺を変えずに JWW で書き出した時だけ戻ります（画像の大きさが用紙の上の長さで決まっているため）。</p>}
              </div>
            </div>
          )}
          {report.pdf && report.pdf.notes.length > 0 && (
            <div class="notice notice--warning" role="note" aria-label="PDF の知らせ">
              <div><ul>{report.pdf.notes.map((t) => <li key={t}>{t}</li>)}</ul></div>
            </div>
          )}
          {(skipped.length > 0 || (report.truncated && !report.pdf)) && (
            <div class="notice notice--warning" role="note" aria-label="読み込まない物">
              <div>
                次の物は読み込みません（形が CAD MIX にまだ無いため）。
                <ul>
                  {skipped.map(([k, n]) => <li key={k}>{SKIP_NAME[k] ?? k}：{n} 個</li>)}
                  {report.truncated && !report.pdf && <li>図形が多すぎるため、途中までにしました</li>}
                </ul>
              </div>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

const DPI_NAME: Record<number, string> = { 100: '（軽い）', 150: '（ふつう）', 200: '（細かい）', 300: '（とても細かい）' };
/** 細かさの数（dpi）は「1インチ（約25ミリ）に並ぶ点の数」。画面では英語を出さない */

export function PrintDialog({ open, doc, window: win, onClose, onSheet, onPickWindow, onClearWindow, onPrint, onSaveSvg }: {
  open: boolean; doc: CadmixDocument;
  /** 四角で指定した印刷の範囲（実寸）。null なら図面全体 */
  window: Box | null;
  onClose: () => void;
  onSheet: (change: Partial<Pick<Sheet, 'scale' | 'paper'>>) => void;
  onPickWindow: () => void;
  onClearWindow: () => void;
  onPrint: (pages: PrintPage[]) => void;
  onSaveSvg: (svg: string) => void;
}) {
  const [color, setColor] = useState(true);
  const [which, setWhich] = useState<'current' | 'all'>('current');
  const [dpi, setDpi] = useState(150);
  const [pngBusy, setPngBusy] = useState(false);
  const toast = useToast();
  const sheet = doc.sheets[0]!;
  const many = which === 'all' && doc.sheets.length > 1;
  const pages = useMemo(() => (open
    ? sheetsToPages(doc, which === 'all' ? doc.sheets.map((x) => x.id) : [sheet.id], { color, ...(win && which === 'current' ? { window: win } : {}) })
    : []), [open, doc, color, win, which]);
  const r = useMemo(() => (open ? sheetToSvg(doc, { color, ...(win && which === 'current' ? { window: win } : {}) }) : null), [open, doc, color, win, which]);
  const useWin = !!win && which === 'current';
  const png = pngSize(PAPER_MM[sheet.paper], dpi);
  /** PNG：今の図面1枚を、白い背景の画像にして保存する */
  const savePng = async () => {
    if (!r) return;
    const name = pngFileName(doc.project.name, sheet.name);
    setPngBusy(true);
    try {
      download(name, await svgToPng(r.svg, png.width, png.height, png.dpi) as BlobPart, 'image/png');
      toast('success', `PNG で保存しました（${name}・${png.width} × ${png.height} 画素）`);
    } catch (e) { toast('danger', `PNG で保存できませんでした：${(e as Error).message}`); }
    setPngBusy(false);
  };
  return (
    <Dialog open={open} title="印刷" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>閉じる</Button>
        <Button disabled={!r} onClick={() => r && onSaveSvg(r.svg)}>SVG で保存</Button>
        <Button disabled={!r} loading={pngBusy} onClick={() => void savePng()}>PNG で保存</Button>
        <Button variant="primary" disabled={!pages.length} onClick={() => onPrint(pages)}>{many ? `${pages.length} 枚を印刷する` : '印刷する'}</Button>
      </>
    }>
      <div class="print-opts">
        <Select label="用紙" value={sheet.paper} options={PAPERS.map((p) => ({ value: p, label: `${p} 横（${PAPER_MM[p][0]}×${PAPER_MM[p][1]} ミリ）` }))} onChange={(v) => onSheet({ paper: v as Sheet['paper'] })} />
        <Select label="縮尺" value={String(sheet.scale)} options={SCALES.map((s) => ({ value: String(s), label: `1/${s}` }))} onChange={(v) => onSheet({ scale: Number(v) })} />
        <Select label="範囲" value={win ? 'window' : 'all'} options={[{ value: 'all', label: '図面全体' }, { value: 'window', label: '四角で指定（作図領域で2点）' }]}
          onChange={(v) => (v === 'window' ? onPickWindow() : onClearWindow())} />
        <Select label="印刷する図面" value={which} options={[{ value: 'current', label: `今の図面（${sheet.name}）` }, { value: 'all', label: `全部（${doc.sheets.length} 枚）` }]}
          onChange={(v) => setWhich(v as 'current' | 'all')} />
        <Select label="PNG の細かさ（1インチに並ぶ点の数）" value={String(dpi)} options={PNG_DPIS.map((d) => ({ value: String(d), label: `${d}${DPI_NAME[d]}` }))} onChange={(v) => setDpi(Number(v))} />
        <Checkbox label="色をつける（外すと白黒）" checked={color} onChange={setColor} />
      </div>
      {win && (
        <p class="panel-note">
          範囲：{Math.round(win.maxX - win.minX)} × {Math.round(win.maxY - win.minY)} ミリ{' '}
          <Button size="sm" onClick={onPickWindow}>範囲を指定し直す</Button>
          {which === 'all' && '（全部を印刷する時は、範囲を使わず図面全体を印刷します）'}
        </p>
      )}
      {r && <img class="print-preview" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`} alt={`印刷のプレビュー（${sheet.paper}・1/${sheet.scale}${useWin ? '・範囲' : ''}）`} />}
      {r && !r.fits && (
        <div class="notice notice--warning" role="note">{useWin ? '指定した範囲' : '図面'}が用紙の枠に入りきりません。縮尺を小さく（1/100 など）するか、大きな用紙にしてください。</div>
      )}
      <p class="panel-note">PNG：{png.width} × {png.height} 画素（細かさ {png.dpi}・白い背景{many ? '・今の図面1枚だけ' : ''}）</p>
      {png.capped && (
        <div class="notice notice--warning" role="note">用紙が大きすぎるため、細かさ {dpi} の PNG は作れません（ブラウザが作れる絵の大きさに上限があります）。細かさ {png.dpi} に下げて作ります。</div>
      )}
      <p class="panel-note">縮尺どおりに印刷するには、印刷画面で「実際のサイズ（100%）」と「余白なし」を選んでください。縮尺や用紙を変えると、DXF の文字の大きさも合わせて変わります。</p>
    </Dialog>
  );
}
