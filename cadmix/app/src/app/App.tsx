// CAD MIX の作図画面（S02 作図メイン、S03 属性、S06 配管の作図、S10 材料表、S12 外部ファイルへ保存、S01 新規）
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import {
  FileOutput, FilePlus, FolderOpen, Maximize, MousePointer2, Redo2, Save, Undo2, Waypoints,
} from 'lucide-preact';
import { IconButton, Button } from '../ui/components/Button';
import { NumberField, Select, TextField } from '../ui/components/Field';
import { CommandLine, Empty, Panel, StatusBar, Tabs, ToolGroup, Toolbar } from '../ui/components/Layout';
import { PropertyTable, TakeoffTable, type PropRow } from '../ui/components/Data';
import { Dialog, useToast } from '../ui/components/Overlay';
import { createDocument, parseDocument, serializeDocument } from '../core/doc';
import { History } from '../core/history';
import { checkCorner, routePipe, setProps, RouteError } from '../core/pipe';
import { computeTakeoff } from '../core/takeoff';
import { pickElement } from '../core/pick';
import { FITTING_NAMES, MATERIALS, SIZES, SYSTEM_DEFS } from '../core/catalog';
import { dist3 } from '../core/geom';
import type { CadmixDocument, PipeSegment, SystemKind, Vec2 } from '../core/types';
import { encodeDxf, exportDxf } from '../formats/dxf';
import { takeoffCsv } from '../formats/csv';
import { drawScene, readColors } from '../render/draw';
import { fitView, screenToWorld, zoomAt, type Bounds, type View } from '../render/view';
import { parseCoord, snapPoint, snapToPoints } from './input';
import { download, openCadmix, saveCadmix, type Handle } from './files';

type Tool = 'select' | 'pipe';
const GRID = 50; // スナップの間隔（mm）
const DEFAULT_AREA: Bounds = { minX: -1000, minY: -1000, maxX: 20000, maxY: 12000 };

const sizeOptions = SIZES.map((s) => ({ value: s, label: s }));
const materialOptions = MATERIALS.map((m) => ({ value: m.code, label: m.name }));
const systemOptions = (Object.keys(SYSTEM_DEFS) as SystemKind[]).map((k) => ({ value: k, label: SYSTEM_DEFS[k].name }));
const fmt = (n: number) => n.toLocaleString('ja-JP', { maximumFractionDigits: 1 });

function docBounds(d: CadmixDocument): Bounds | null {
  const xs: number[] = [], ys: number[] = [];
  for (const e of Object.values(d.mep)) {
    const pts = e.kind === 'segment' ? [e.start, e.end] : [e.at];
    for (const p of pts) { xs.push(p.x); ys.push(p.y); }
  }
  if (!xs.length) return null;
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');

export function App() {
  const toast = useToast();
  const hist = useRef(new History(createDocument('無題の物件')));
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const doc = hist.current.current;

  const [tool, setTool] = useState<Tool>('pipe');
  const [route, setRoute] = useState<Vec2[]>([]);
  const [cursor, setCursor] = useState<Vec2 | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [pipeDefaults, setPipeDefaults] = useState({ systemKind: 'drain' as SystemKind, size: '75A', material: 'VP', z: 0 });
  const [snapGrid, setSnapGrid] = useState(true);
  const [snapAngle, setSnapAngle] = useState(true);
  const [view, setView] = useState<View | null>(null);
  const [cmd, setCmd] = useState('');
  const [cmdError, setCmdError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [dlgNew, setDlgNew] = useState(false);
  const [dlgDxf, setDlgDxf] = useState(false);
  const [newName, setNewName] = useState('');
  const [panning, setPanning] = useState(false);
  const fileHandle = useRef<Handle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cmdRef = useRef<HTMLInputElement>(null);
  const spaceDown = useRef(false);
  const panFrom = useRef<{ x: number; y: number; v: View } | null>(null);

  const commit = (label: string, next: CadmixDocument) => { hist.current.push(label, next); rerender(0); };

  // ---------- 描画 ----------
  const routeError = useMemo(() => {
    if (route.length < 2 || !cursor) return false;
    return checkCorner(route[route.length - 2]!, route[route.length - 1]!, cursor) !== null;
  }, [route, cursor]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      let v = view;
      if (!v) { v = fitView(docBounds(doc) ?? DEFAULT_AREA, w, h); setView(v); }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawScene(g, w, h, readColors(c), doc, v, { selection, route, cursor: tool === 'pipe' ? cursor : null, routeKind: pipeDefaults.systemKind, routeError });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [doc, view, selection, route, cursor, routeError, pipeDefaults.systemKind, tool]);

  // ---------- 配管の点 ----------
  const addPoint = (p: Vec2) => {
    setCmdError(null);
    const last = route[route.length - 1];
    if (last && Math.hypot(last.x - p.x, last.y - p.y) < 0.001) return;
    if (route.length >= 2) {
      const err = checkCorner(route[route.length - 2]!, last!, p);
      if (err) { setCmdError(err); return; }
    }
    setRoute([...route, p]);
  };

  const finishRoute = () => {
    if (route.length < 2) { setRoute([]); return; }
    try {
      const { doc: next, ids } = routePipe(doc, { points: route, ...pipeDefaults });
      const nSeg = ids.filter((id) => next.mep[id]!.kind === 'segment').length;
      commit('配管を描く', next);
      setMessage(`配管を描きました（管 ${nSeg} 本・エルボ ${ids.length - nSeg} 個）`);
    } catch (e) {
      if (e instanceof RouteError) toast('danger', e.message); else throw e;
    }
    setRoute([]);
  };

  const cancel = () => {
    if (route.length) { setRoute([]); setMessage('描いている配管をやめました'); }
    else if (selection.size) setSelection(new Set());
    setCmdError(null);
  };

  const switchTool = (t: Tool) => { setTool(t); setRoute([]); setCmdError(null); if (t === 'pipe') setSelection(new Set()); };

  // ---------- 命令入力欄 ----------
  const submitCmd = (text: string) => {
    const t = text.trim();
    if (!t) { if (tool === 'pipe') finishRoute(); return; }
    const size = t.toUpperCase().replace(/Ａ/g, 'A');
    if ((SIZES as readonly string[]).includes(size)) {
      if (selection.size) applyProps({ size }); else { setPipeDefaults({ ...pipeDefaults, size }); setMessage(`これから描く配管を ${size} にしました`); }
      return;
    }
    if (tool !== 'pipe') { setCmdError('座標は配管を描く時に使えます（P キーで配管）'); return; }
    const p = parseCoord(t, route[route.length - 1]);
    if (typeof p === 'string') { setCmdError(p); return; }
    addPoint(p);
  };

  // ---------- 属性 ----------
  const selSegs = [...selection].map((id) => doc.mep[id]).filter((e): e is PipeSegment => e?.kind === 'segment');
  const applyProps = (change: { size?: string; material?: string; z?: number }) => {
    const ids = selSegs.map((s) => s.id);
    if (!ids.length) return;
    try { commit('属性の変更', setProps(doc, ids, change)); setMessage('属性を変えました'); }
    catch (e) { toast('danger', (e as Error).message); }
  };

  // ---------- ファイル ----------
  const fileBase = doc.project.name.replace(/[\\/:*?"<>|]/g, '_') || '無題';
  const save = async () => {
    try {
      const r = await saveCadmix(serializeDocument(doc), `${fileBase}.cadmix`, fileHandle.current);
      if (!r) return;
      fileHandle.current = r.handle;
      hist.current.markSaved(); rerender(0);
      toast('success', `保存しました（${r.name}）`);
    } catch (e) { toast('danger', `保存できませんでした：${(e as Error).message}`); }
  };
  const open = async () => {
    if (hist.current.dirty && !confirm('保存していない変更があります。開くと消えますが、よいですか？')) return;
    const r = await openCadmix();
    if (!r) return;
    try {
      const d = parseDocument(r.text);
      hist.current = new History(d); fileHandle.current = r.handle;
      setSelection(new Set()); setRoute([]); setView(null); rerender(0);
      toast('success', `開きました（${r.name}）`);
    } catch (e) { toast('danger', (e as Error).message); }
  };
  const createNew = () => {
    hist.current = new History(createDocument(newName.trim() || '無題の物件'));
    fileHandle.current = null;
    setSelection(new Set()); setRoute([]); setView(null); setDlgNew(false); rerender(0);
    setMessage('新しい図面を作りました');
  };
  const exportDxfFile = () => {
    download(`${fileBase}.dxf`, encodeDxf(exportDxf(doc)) as BlobPart, 'application/dxf');
    setDlgDxf(false);
    toast('success', `DXF を書き出しました（${fileBase}.dxf）`);
  };

  const undo = () => { const l = hist.current.undo(); if (l) { setSelection(new Set()); setMessage(`元に戻しました：${l}`); rerender(0); } };
  const redo = () => { const l = hist.current.redo(); if (l) { setMessage(`やり直しました：${l}`); rerender(0); } };
  const fit = () => { const c = canvasRef.current; if (c) setView(fitView(docBounds(doc) ?? DEFAULT_AREA, c.clientWidth, c.clientHeight)); };

  // ---------- キーボード ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' && !isTyping(e.target)) { spaceDown.current = true; }
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
      if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); void open(); return; }
      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { if (isTyping(e.target)) return; e.preventDefault(); undo(); return; }
      if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { if (isTyping(e.target)) return; e.preventDefault(); redo(); return; }
      if (e.key === 'F8') { e.preventDefault(); setSnapAngle((x) => !x); return; }
      if (e.key === 'F9') { e.preventDefault(); setSnapGrid((x) => !x); return; }
      if (isTyping(e.target) || ctrl || e.altKey || document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      if (k === 'p') switchTool('pipe');
      else if (k === 's') switchTool('select');
      else if (k === 'f') fit();
      else if (e.key === 'Escape') cancel();
      else if (e.key === 'Enter' && tool === 'pipe') finishRoute();
      else if (e.key === 'Delete' || e.key === 'Backspace') { if (selection.size) toast('warning', '削除は次の段階（M2）で作ります。今は「元に戻す」（Ctrl+Z）を使ってください'); }
      else if (/^[0-9@.\-０-９＠]$/.test(e.key) && tool === 'pipe') {
        e.preventDefault(); setCmd(cmd + e.key); cmdRef.current?.focus();
      } else return;
    };
    const onUp = (e: KeyboardEvent) => { if (e.key === ' ') spaceDown.current = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp); };
  });

  useEffect(() => {
    document.title = `${doc.project.name}${hist.current.dirty ? '（未保存）' : ''} - CAD MIX`;
    const warn = (e: BeforeUnloadEvent) => { if (hist.current.dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // ---------- マウス ----------
  const local = (e: MouseEvent) => { const r = canvasRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const snapAt = (screen: Vec2): Vec2 => {
    const v = view!;
    const raw = screenToWorld(v, screen);
    const ends = Object.values(doc.ports).filter((p) => !p.connectedTo).map((p) => p.at);
    const onEnd = snapToPoints(raw, [...ends, ...route], 10 / v.scale);
    if (onEnd) return onEnd;
    const last = route[route.length - 1];
    return snapPoint(raw, { grid: snapGrid ? GRID : undefined, last: tool === 'pipe' && snapAngle ? last : undefined, angleStep: 45 });
  };
  const onMouseDown = (e: MouseEvent) => {
    if (!view) return;
    if (e.button === 1 || (e.button === 0 && spaceDown.current)) {
      e.preventDefault(); panFrom.current = { ...local(e), v: view }; setPanning(true); return;
    }
    if (e.button !== 0) return;
    canvasRef.current?.focus();
    if (tool === 'pipe') addPoint(snapAt(local(e)));
    else {
      const id = pickElement(doc, screenToWorld(view, local(e)), 8 / view.scale);
      if (!id) { if (!e.shiftKey) setSelection(new Set()); return; }
      const s = new Set(e.shiftKey ? selection : []);
      if (e.shiftKey && s.has(id)) s.delete(id); else s.add(id);
      setSelection(s);
    }
  };
  const onMouseMove = (e: MouseEvent) => {
    if (!view) return;
    const p = local(e);
    if (panFrom.current) {
      const f = panFrom.current;
      setView({ ...f.v, ox: f.v.ox + p.x - f.x, oy: f.v.oy + p.y - f.y }); return;
    }
    setCursor(tool === 'pipe' ? snapAt(p) : screenToWorld(view, p));
  };
  const endPan = () => { panFrom.current = null; setPanning(false); };
  const onWheel = (e: WheelEvent) => { if (!view) return; e.preventDefault(); setView(zoomAt(view, local(e), Math.pow(1.0015, -e.deltaY))); };
  const onCanvasKey = (e: KeyboardEvent) => {
    if (!view) return;
    const d = 60, k = e.key;
    if (k === 'ArrowLeft') setView({ ...view, ox: view.ox + d }); else if (k === 'ArrowRight') setView({ ...view, ox: view.ox - d });
    else if (k === 'ArrowUp') setView({ ...view, oy: view.oy + d }); else if (k === 'ArrowDown') setView({ ...view, oy: view.oy - d });
    else if (k === '+' || k === ';') { const c = canvasRef.current!; setView(zoomAt(view, { x: c.clientWidth / 2, y: c.clientHeight / 2 }, 1.25)); }
    else if (k === '-' && tool !== 'pipe') { const c = canvasRef.current!; setView(zoomAt(view, { x: c.clientWidth / 2, y: c.clientHeight / 2 }, 0.8)); }
    else return;
    e.preventDefault();
  };

  // ---------- 右の箱 ----------
  const takeoff = useMemo(() => computeTakeoff(doc), [doc]);
  const propsPanel = () => {
    const selected = [...selection].map((id) => doc.mep[id]).filter(Boolean);
    if (selected.length) {
      const fits = selected.filter((e) => e?.kind === 'fitting');
      if (!selSegs.length && fits.length) {
        const f = fits[0]!;
        return (
          <Panel title={`属性（継手 ${fits.length} 個を選択中）`}>
            <PropertyTable caption="選んだ継手の属性" rows={[
              { kind: 'row', label: '種類', control: f.kind === 'fitting' ? FITTING_NAMES[f.type] : '' },
              { kind: 'row', label: '管径', control: <span class="num">{f.kind === 'fitting' ? f.sizes.join('×') : ''}</span> },
              { kind: 'row', label: '材質', control: f.kind === 'fitting' ? f.material : '' },
            ]} />
            <p class="panel-note">継手は、つながっている管に合わせて自動で変わります。</p>
          </Panel>
        );
      }
      const uniq = <T,>(xs: T[]) => [...new Set(xs)];
      const sizes = uniq(selSegs.map((s) => s.size)), mats = uniq(selSegs.map((s) => s.material)), zs = uniq(selSegs.map((s) => s.start.z));
      const sysNames = uniq(selSegs.map((s) => doc.systems.find((x) => x.id === s.systemId)!.name));
      const total = selSegs.reduce((a, s) => a + dist3(s.start, s.end), 0);
      const rows: PropRow[] = [
        { kind: 'group', title: '基本' },
        { kind: 'row', label: '系統', control: sysNames.join('・') },
        { kind: 'row', label: '管径', control: <Select hideLabel size="sm" label="管径" value={sizes[0]!} mixed={sizes.length > 1} options={sizeOptions} onChange={(v) => applyProps({ size: v })} /> },
        { kind: 'row', label: '材質', control: <Select hideLabel size="sm" label="材質" value={mats[0]!} mixed={mats.length > 1} options={materialOptions} onChange={(v) => applyProps({ material: v })} /> },
        { kind: 'group', title: '高さ' },
        { kind: 'row', label: '高さ', control: <NumberField hideLabel size="sm" label="高さ（FLから）" value={zs.length === 1 ? zs[0]! : null} mixed={zs.length > 1} unit="mm（FL）" step={50} min={-5000} max={20000} onCommit={(v) => applyProps({ z: v })} /> },
        { kind: 'row', label: '長さ（合計）', control: <span class="num">{fmt(total)} mm</span> },
      ];
      return (
        <Panel title={`属性（管 ${selSegs.length} 本を選択中）`}>
          <PropertyTable caption="選んだ管の属性" rows={rows} />
          <p class="panel-note">高さは、つながっている管全体に入ります（立て管は次の段階で作ります）。</p>
        </Panel>
      );
    }
    if (tool === 'pipe') {
      return (
        <Panel title="これから描く配管">
          <PropertyTable caption="これから描く配管の設定" rows={[
            { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="系統" value={pipeDefaults.systemKind} options={systemOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, systemKind: v as SystemKind })} /> },
            { kind: 'row', label: '管径', control: <Select hideLabel size="sm" label="これから描く管径" value={pipeDefaults.size} options={sizeOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, size: v })} /> },
            { kind: 'row', label: '材質', control: <Select hideLabel size="sm" label="これから描く材質" value={pipeDefaults.material} options={materialOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, material: v })} /> },
            { kind: 'row', label: '高さ', control: <NumberField hideLabel size="sm" label="これから描く高さ（FLから）" value={pipeDefaults.z} unit="mm（FL）" step={50} min={-5000} max={20000} onCommit={(v) => setPipeDefaults({ ...pipeDefaults, z: v })} /> },
          ]} />
          <p class="panel-note">クリックで点を置き、Enter・右クリック・ダブルクリックで終わり。曲がり角にはエルボが自動で入ります。</p>
        </Panel>
      );
    }
    return <Panel title="属性"><Empty>部材をクリックすると、ここに属性が出ます。<br />P キーで配管を描けます。</Empty></Panel>;
  };

  const prompt = tool === 'select'
    ? '選ぶ：部材をクリック（Shift で追加）'
    : route.length === 0 ? '配管：始まりの点' : '配管：次の点（Enter で終わり）';
  const nothingYet = Object.keys(doc.mep).length === 0 && route.length === 0;

  return (
    <div class="shell">
      <Toolbar label="作図の道具">
        <ToolGroup label="ファイル">
          <IconButton label="新しい図面" onClick={() => { setNewName(''); setDlgNew(true); }}><FilePlus size={18} /></IconButton>
          <IconButton label="開く" shortcut="Ctrl+O" onClick={() => void open()}><FolderOpen size={18} /></IconButton>
          <IconButton label="保存" shortcut="Ctrl+S" onClick={() => void save()}><Save size={18} /></IconButton>
          <IconButton label="DXF で書き出す" onClick={() => setDlgDxf(true)}><FileOutput size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="道具">
          <IconButton label="選ぶ" shortcut="S" pressed={tool === 'select'} onClick={() => switchTool('select')}><MousePointer2 size={18} /></IconButton>
          <IconButton label="配管を描く" shortcut="P" pressed={tool === 'pipe'} onClick={() => switchTool('pipe')}><Waypoints size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="履歴">
          <IconButton label="元に戻す" shortcut="Ctrl+Z" disabled={!hist.current.canUndo} onClick={undo}><Undo2 size={18} /></IconButton>
          <IconButton label="やり直す" shortcut="Ctrl+Y" disabled={!hist.current.canRedo} onClick={redo}><Redo2 size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="表示">
          <IconButton label="全体を表示" shortcut="F" onClick={fit}><Maximize size={18} /></IconButton>
        </ToolGroup>
        <div class="shell__title"><strong>{doc.project.name}</strong>{hist.current.dirty ? '（未保存の変更あり）' : ''}</div>
      </Toolbar>

      <div class="shell__main">
        <div class="shell__canvas" data-tool={tool} data-panning={panning ? 'true' : undefined}>
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="application"
            aria-label="作図領域。P で配管、S で選ぶ、F で全体表示、矢印キーで移動、＋で拡大"
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={endPan}
            onMouseLeave={() => { endPan(); setCursor(null); }}
            onDblClick={() => tool === 'pipe' && finishRoute()}
            onContextMenu={(e) => { e.preventDefault(); if (tool === 'pipe') finishRoute(); }}
            onWheel={onWheel}
            onKeyDown={onCanvasKey}
          />
          {nothingYet && (
            <div class="hint" role="note">
              <strong>はじめかた</strong>
              <ol>
                <li>右の箱で系統・管径・材質を選ぶ</li>
                <li>作図領域をクリックして点を置く（45°・90°に自動でそろいます）</li>
                <li>Enter か右クリックで終わり。曲がり角にエルボが入ります</li>
                <li>「材料表」タブで数量を確認、上の DXF ボタンで書き出し</li>
              </ol>
            </div>
          )}
        </div>
        <aside class="shell__panel" aria-label="属性と材料表">
          <Tabs label="右の箱" tabs={[
            { id: 'props', title: '属性', content: propsPanel() },
            { id: 'takeoff', title: `材料表（${takeoff.length}）`, content: (
              <Panel title="材料表（図面全体）">
                <TakeoffTable caption="材料表" rows={takeoff} />
                <div class="panel-actions">
                  <Button size="sm" disabled={!takeoff.length} onClick={() => download(`${fileBase}_材料表.csv`, takeoffCsv(takeoff), 'text/csv')}>CSV で保存</Button>
                </div>
                <p class="panel-note">直管の長さは管の中心線の長さです（継手の差し込み分は引いていません）。</p>
              </Panel>
            ) },
          ]} />
        </aside>
      </div>

      <CommandLine prompt={cmdError ?? prompt} error={!!cmdError} value={cmd} onValueChange={(v) => { setCmd(v); if (v) setCmdError(null); }} inputRef={cmdRef}
        onSubmit={submitCmd} onEscape={() => { cancel(); canvasRef.current?.focus(); }} />
      <StatusBar>
        <span class="num">{cursor ? `X ${fmt(cursor.x)}　Y ${fmt(cursor.y)}` : 'X —　Y —'}</span>
        {tool === 'pipe' && route.length > 0 && cursor && (
          <span class="num">長さ {fmt(Math.hypot(cursor.x - route[route.length - 1]!.x, cursor.y - route[route.length - 1]!.y))} mm</span>
        )}
        <button type="button" aria-pressed={snapAngle ? 'true' : 'false'} onClick={() => setSnapAngle(!snapAngle)}>角度 45°（F8）</button>
        <button type="button" aria-pressed={snapGrid ? 'true' : 'false'} onClick={() => setSnapGrid(!snapGrid)}>グリッド {GRID}mm（F9）</button>
        <span class="spacer" />
        <span>{message}</span>
        <span>縮尺 1/{doc.sheets[0]!.scale}</span>
      </StatusBar>

      <Dialog open={dlgNew} title="新しい図面" onClose={() => setDlgNew(false)} footer={
        <>
          <Button onClick={() => setDlgNew(false)}>キャンセル</Button>
          <Button variant="primary" onClick={createNew}>作る</Button>
        </>
      }>
        <TextField label="物件名" value={newName} placeholder="例：〇〇ビル新築工事" onInput={setNewName} />
        <p class="panel-note">縮尺 1/50・A3 の平面図を1枚作ります。</p>
        {hist.current.dirty && <div class="notice notice--warning" role="note">保存していない変更は消えます。</div>}
      </Dialog>

      <Dialog open={dlgDxf} title="DXF で書き出す" onClose={() => setDlgDxf(false)} footer={
        <>
          <Button onClick={() => setDlgDxf(false)}>キャンセル</Button>
          <Button variant="primary" onClick={exportDxfFile}>書き出す</Button>
        </>
      }>
        <Select label="DXF の版と文字コード" value="r12" options={[{ value: 'r12', label: 'R12・Shift_JIS（Jw_cad など日本のCAD向け）' }]} />
        <p class="panel-note">ファイル名：{fileBase}.dxf（管 {Object.values(doc.mep).filter((e) => e.kind === 'segment').length} 本）</p>
        <div class="notice notice--warning" role="note">
          <div>
            DXF には次の情報が「そのままの形」では入りません。管は系統のレイヤーの線＋「D 75A」のような文字になります。
            <ul>
              <li>管と管のつながり（接続口）</li>
              <li>高さ（線には入れず、おまけ情報として付けます）</li>
            </ul>
            管径・材質・高さは、おまけ情報（XDATA）として線に付けます。AutoCAD などでは残りやすく、ほかのCADでは消えることがあります。
          </div>
        </div>
      </Dialog>
    </div>
  );
}
