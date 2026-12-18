// CAD MIX の作図画面
// S02 作図メイン、S03 属性、S04 レイヤー、S05 下図の読み込み、S06 配管の作図、S07 印刷、S10 材料表、S11 DXF・JWW を開く、S12 外部ファイルへ保存、S01 新規
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import {
  Circle, Copy, FileInput, FileOutput, FilePlus, FolderOpen, Maximize, Minus, MousePointer2, Move, Printer, Redo2,
  ArrowRightToLine, RotateCw, Ruler, Save, Scissors, Spline, Trash2, TrendingDown, Type, Undo2, Waypoints, Activity, Box as Box3d, Fan,
} from 'lucide-preact';
import { IconButton, Button } from '../ui/components/Button';
import { Checkbox, NumberField, Select, TextField } from '../ui/components/Field';
import { CommandLine, Empty, Panel, StatusBar, Tabs, ToolGroup, Toolbar } from '../ui/components/Layout';
import { PropertyTable, ResultList, TakeoffTable, type PropRow } from '../ui/components/Data';
import { Dialog, useToast } from '../ui/components/Overlay';
import { createDocument, parseDocument, serializeDocument } from '../core/doc';
import { History } from '../core/history';
import { invertAt, slopeText } from '../core/slope';
import { checkCorner, routePipe, setProps, withZ, RouteError, type PropChange, type RoutePoint } from '../core/pipe';
import { computeTakeoff } from '../core/takeoff';
import { checkConnections } from '../core/check';
import { findClashes, type Clash } from '../core/clash';
import { buildingElements, isBuildingId } from '../core/building';
import { orderXlsx, takeoffXlsx } from '../formats/xlsx';
import { pickAt, rectSelect, segmentIndex, snapCandidates } from '../core/pick';
import { changeLayer, drawLayerId, entityBox, setText } from '../core/entities';
import { addLayer, removeKept, setLayer } from '../core/layers';
import { deleteElements } from '../core/edit';
import { setSheet } from '../core/sheets';
import { FITTING_NAMES, MATERIALS, SIZES, SYSTEM_DEFS } from '../core/catalog';
import { dist3, type Box } from '../core/geom';
import type { CadmixDocument, Entity, PipeSegment, SystemKind, Vec2 } from '../core/types';
import { encodeDxf, exportDxf } from '../formats/dxf';
import { importDxf, type ImportReport } from '../formats/dxf-import';
import { hasCadmixPipes, openCadmixDxf, RESTORE_KEPT } from '../formats/dxf-restore';
import { openIfc } from '../formats/ifc-import';
import { importJww } from '../formats/jww-import';
import { exportJww } from '../formats/jww';
import { exportIfc } from '../formats/ifc';
import { exportLosses, type ExportFormat } from '../formats/losses';
import { orderCsv, takeoffCsv } from '../formats/csv';
import { drawOverlay, drawStatic, readColors } from '../render/draw';
import { fitView, screenToWorld, zoomAt, type Bounds, type View } from '../render/view';
import { parseCoord, parseHeight, snapIntersection, snapPerpendicular, snapPoint, snapToPoints, snapToSegment } from './input';
import { download, openCadmix, saveCadmix, type Handle } from './files';
import { clickPoint, ductHeight, enterNumber, enterText, finishDuct, finishPolyline, ghostFor, promptFor, usesRubber, DIM_MODE_NAMES, TOOL_NAMES, type DimMode, type StepResult, type Tool, type ToolCtx, type DuctDefaults } from './tools';
import { DuctDefaultsPanel, DuctSelectionPanel, DuctTakeoffPanel } from './DuctPanels';
import { computeDuctTakeoff, deleteDucts, ductLayerName, setDuctProps, type DuctPropChange } from '../core/duct';
import type { DuctElement, DuctSystemKind } from '../core/types';
import { DUCT_SYSTEMS } from '../core/catalog';
import { clearDraft, loadDraft, saveDraft, type Draft } from './autosave';
import { printPages } from './printing';
import { ImportDialog, LayersPanel, PrintDialog } from './panels';
import { ClashPanel } from './ClashPanel';
import { VersionsButton } from './versions-panel';
import { View3D } from './View3D';
import { OrderPanel } from './OrderPanel';
import { DiffPanel } from './DiffPanel';
import { diffDrawings, DIFF_TYPE_NAME, type DrawingDiff } from '../formats/diff';
import { OP_MODES, commandAction, keyAction, keyHint, keyTable, loadMode, saveMode, type Action, type OpMode } from './modes';

const GRID = 50; // スナップの間隔（mm）
const DEFAULT_AREA: Bounds = { minX: -1000, minY: -1000, maxX: 20000, maxY: 12000 };
const LABEL_MM = 2.5; // 用紙の上での文字の高さ
const AUTOSAVE_MS = 1500;

const sizeOptions = SIZES.map((s) => ({ value: s, label: s }));
const materialOptions = MATERIALS.map((m) => ({ value: m.code, label: m.name }));
const systemOptions = (Object.keys(SYSTEM_DEFS) as SystemKind[]).map((k) => ({ value: k, label: SYSTEM_DEFS[k].name }));
const fmt = (n: number) => n.toLocaleString('ja-JP', { maximumFractionDigits: 1 });
const ENTITY_NAMES: Record<Entity['kind'], string> = { line: '線', circle: '円', arc: '円弧', polyline: '折れ線', text: '文字', dim: '寸法', adim: '角度の寸法', rdim: '半径・直径の寸法' };
const DRAW_TOOLS: Tool[] = ['pipe', 'duct', 'line', 'arc', 'polyline', 'circle', 'text', 'dim', 'slope', 'trim', 'extend'];
const EDIT_TOOLS: Tool[] = ['move', 'copy', 'rotate'];
type ImportKind = 'DXF' | 'JWW' | 'PDF';
const FORMAT_NAME: Record<ExportFormat, string> = { 'dxf-r12': 'DXF R12', 'dxf-r2018': 'DXF R2018', jww: 'JWW', ifc4: 'IFC4', ifc2x3: 'IFC2x3' };
const EXPORT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: 'dxf-r12', label: 'DXF R12（ディーエックスエフ）・シフトJIS：ジェイダブリューキャドなど日本のキャド向け' },
  { value: 'dxf-r2018', label: 'DXF R2018（ディーエックスエフ）・ユニコード（UTF-8）：オートキャドなど新しいキャド向け' },
  { value: 'jww', label: 'JWW（ジェイダブリューダブリュー）：ジェイダブリューキャドの形式' },
  { value: 'ifc4', label: 'IFC4（アイエフシー）：レブロなどのビムソフト向け' },
  { value: 'ifc2x3', label: 'IFC2x3（アイエフシー）：IFC4 が読めない少し古いビムソフト向け' },
];

function docBounds(d: CadmixDocument): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const e of Object.values(d.mep)) for (const p of e.kind === 'segment' ? [e.start, e.end] : [e.at]) add(p.x, p.y);
  for (const e of Object.values(d.entities)) { const b = entityBox(e); add(b.minX, b.minY); add(b.maxX, b.maxY); }
  for (const e of Object.values(d.ducts ?? {})) for (const p of e.kind === 'duct' ? [e.start, e.end] : [e.at]) { add(p.x - e.width / 2, p.y - e.width / 2); add(p.x + e.width / 2, p.y + e.width / 2); }
  for (const el of buildingElements(d)) if (el.kind !== 'slab') for (const p of el.footprint) add(p.x, p.y);
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** キーの一覧に出す、することの名前 */
const ACTION_NAMES: Record<Action, string> = { ...TOOL_NAMES, fit: '全体を表示', view3d: '立体表示', undo: '元に戻す', delete: '消す' };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');

export function App() {
  const toast = useToast();
  const hist = useRef(new History(createDocument('無題の物件')));
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const doc = hist.current.current;

  const [tool, setTool] = useState<Tool>('pipe');
  const [pts, setPts] = useState<RoutePoint[]>([]);
  const [waitingText, setWaitingText] = useState(false);
  const [cursor, setCursor] = useState<Vec2 | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [rect, setRect] = useState<{ a: Vec2; b: Vec2; sx: number; sy: number; shift: boolean } | null>(null);
  const [pipeDefaults, setPipeDefaults] = useState({ systemKind: 'drain' as SystemKind, size: '75A', material: 'VP', z: 0 });
  const [ductDefaults, setDuctDefaults] = useState<DuctDefaults>({ system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700 });
  const [currentLayer, setCurrentLayer] = useState(() => drawLayerId(hist.current.current));
  const [snapGrid, setSnapGrid] = useState(true);
  const [snapAngle, setSnapAngle] = useState(true);
  const [view, setView] = useState<View | null>(null);
  const [cmd, setCmd] = useState('');
  const [cmdError, setCmdError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [dlgNew, setDlgNew] = useState(false);
  const [dlgExport, setDlgExport] = useState(false);
  const [exportFmt, setExportFmt] = useState<ExportFormat>('dxf-r12');
  const [restoreAsk, setRestoreAsk] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  /** 相手の CAD で直された図面との違い（doc は比べた時の図面） */
  const [diff, setDiff] = useState<{ file: { name: string; bytes: Uint8Array }; doc: CadmixDocument; result: DrawingDiff } | null>(null);
  const [diffFocus, setDiffFocus] = useState<number | null>(null);
  const [dlgPrint, setDlgPrint] = useState(false);
  const [printWin, setPrintWin] = useState<Box | null>(null);
  /** 印刷の範囲を作図領域で指定している途中の点（null なら指定していない） */
  const [printPick, setPrintPick] = useState<Vec2[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [imp, setImp] = useState<{ name: string; kind: ImportKind; bytes: Uint8Array; units: string; report: ImportReport; doc: CadmixDocument } | null>(null);
  const [newName, setNewName] = useState('');
  const [editText, setEditText] = useState('');
  const [panning, setPanning] = useState(false);
  /** 3D 表示（見るだけ）。fit3d が増えると 3D の全体表示 */
  const [mode3d, setMode3d] = useState(false);
  const [opMode, setOpModeState] = useState<OpMode>(() => loadMode(localStorage));
  const setOpMode = (m: OpMode) => { setOpModeState(m); saveMode(localStorage, m); setMessage(`操作モードを「${OP_MODES.find((x) => x.id === m)!.name}」にしました（図面と元に戻すの記録はそのまま）`); };
  const [dlgKeys, setDlgKeys] = useState(false);
  const [fit3d, bumpFit3d] = useReducer((x: number) => x + 1, 0);
  const fileHandle = useRef<Handle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef<{ canvas: HTMLCanvasElement; key: unknown[]; view: View } | null>(null);
  const redrawTimer = useRef(0);
  const pendingView = useRef<View | null>(null);
  const forceRedraw = useRef(false);
  const [redrawTick, bumpRedraw] = useReducer((x: number) => x + 1, 0);
  const cmdRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const spaceDown = useRef(false);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const panFrom = useRef<{ x: number; y: number; v: View } | null>(null);

  const commit = (label: string, next: CadmixDocument) => { hist.current.push(label, next); rerender(0); };
  const layerId = doc.layers.some((l) => l.id === currentLayer) ? currentLayer : drawLayerId(doc);
  const [dimMode, setDimMode] = useState<DimMode>('linear');
  const ctx: ToolCtx = { doc, selection: [...selection], layerId, textHeight: LABEL_MM * doc.sheets[0]!.scale, pickTol: view ? 12 / view.scale : 100, dimMode };

  // ---------- 描画 ----------
  const routeError = useMemo(() => {
    if (tool !== 'pipe' || pts.length < 2 || !cursor) return false;
    const z = withZ(pts, pipeDefaults.z);
    return checkCorner(z[z.length - 2]!, z[z.length - 1]!, cursor) !== null;
  }, [tool, pts, cursor, pipeDefaults.z]);
  const ghost = useMemo(() => ghostFor(tool, pts, cursor, ctx), [tool, pts, cursor, doc, selection]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      let v = view;
      if (!v) { v = fitView(docBounds(doc) ?? DEFAULT_AREA, w, h); setView(v); }
      const colors = readColors(c);
      // 動かない物は、図面・見え方・選択・大きさが変わった時だけ描き直す。
      // 拡大・移動の途中（見え方だけが変わった時）は、前の絵を伸び縮みさせて見せ、
      // 手が止まって少ししたら描き直す（図形が多い下図でも引っかからないように）
      const key = [doc, selection, W, H, colors.bg];
      let cache = cacheRef.current;
      const sameContent = !!cache && cache.key.every((k, i) => k === key[i]);
      const redraw = () => {
        const off = cache?.canvas ?? document.createElement('canvas');
        off.width = W; off.height = H;
        const og = off.getContext('2d')!;
        og.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStatic(og, w, h, colors, doc, v!, selection);
        cache = { canvas: off, key, view: v! };
        cacheRef.current = cache;
      };
      let quick = false;
      if (!sameContent || forceRedraw.current) { forceRedraw.current = false; redraw(); }
      else if (cache!.view !== v) {
        quick = true;
        // 見え方が変わった時だけ時計をかけ直す（マウスを動かし続けても、描き直しが遅れないように）
        if (pendingView.current !== v) {
          pendingView.current = v;
          clearTimeout(redrawTimer.current);
          redrawTimer.current = window.setTimeout(() => { forceRedraw.current = true; bumpRedraw(0); }, 150);
        }
      }
      const g = c.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (quick) {
        const v0 = cache!.view, k = v.scale / v0.scale;
        g.fillStyle = colors.bg; g.fillRect(0, 0, W, H);
        g.setTransform(k, 0, 0, k, (v.ox - v0.ox * k) * dpr, (v.oy - v0.oy * k) * dpr);
        g.drawImage(cache!.canvas, 0, 0);
        g.setTransform(1, 0, 0, 1, 0, 0);
      } else g.drawImage(cache!.canvas, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawOverlay(g, colors, v, {
        pts, cursor: tool === 'select' ? null : cursor, cursorError: routeError,
        rubber: usesRubber(tool, pts.length) && !(tool === 'dim' && dimMode !== 'linear'), ghost, rect: rect ? { a: rect.a, b: rect.b } : printPick?.length && cursor ? { a: printPick[0]!, b: cursor } : null,
        diff: diff ? { marks: diff.result.marks, focus: diffFocus } : undefined,
      });
    };
    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    return () => ro.disconnect();
  }, [doc, view, selection, pts, cursor, routeError, ghost, rect, tool, redrawTick, printPick, diff, diffFocus]);
  useEffect(() => () => clearTimeout(redrawTimer.current), []);

  // ---------- 道具の結果を画面に反映 ----------
  const apply = (r: StepResult) => {
    if (r.doc && r.label) commit(r.label, r.doc);
    setPts(r.pts);
    setWaitingText(!!r.needText);
    if (r.message) { if (r.error) setCmdError(r.message); else { setCmdError(null); setMessage(r.message); } }
    else setCmdError(null);
    if (r.newSelection) setSelection(new Set(r.newSelection));
    if (r.finished) setTool('select');
    if (r.needText) { setCmd(''); setTimeout(() => cmdRef.current?.focus(), 0); }
  };

  // ---------- 配管の点 ----------
  const addPipePoint = (p: RoutePoint) => {
    setCmdError(null);
    const z = withZ([...pts, p], pipeDefaults.z);
    const q = z[z.length - 1]!, last = z[z.length - 2];
    if (last && Math.hypot(last.x - q.x, last.y - q.y, last.z - q.z) < 0.001) return;
    if (last && Math.hypot(last.x - q.x, last.y - q.y) >= 0.001 && Math.abs(last.z - q.z) >= 0.001) { setCmdError('斜めに上がる管は描けません'); return; }
    if (z.length >= 3) {
      const err = checkCorner(z[z.length - 3]!, last!, q);
      if (err) { setCmdError(err); return; }
    }
    setPts([...pts, p]);
  };

  const finishRoute = () => {
    if (pts.length < 2) { setPts([]); return; }
    try {
      const { doc: next, ids, attached } = routePipe(doc, { points: pts, ...pipeDefaults });
      const nSeg = ids.filter((id) => next.mep[id]!.kind === 'segment').length;
      const nElbow = ids.filter((id) => { const e = next.mep[id]!; return e.kind === 'fitting' && e.type.startsWith('elbow'); }).length;
      commit('配管を描く', next);
      const joined = attached.map((a) => (a.type ? `${FITTING_NAMES[a.type]} ${a.sizes!.join('×')}` : 'そのまま')).join('・');
      setMessage(`配管を描きました（管 ${nSeg} 本・エルボ ${nElbow} 個）${attached.length ? `。既存の管につなぎました（${joined}）` : ''}`);
    } catch (e) {
      if (e instanceof RouteError) toast('danger', e.message); else throw e;
    }
    setPts([]);
  };

  /** Enter・右クリック・ダブルクリック：配管は確定、線は終わり */
  const finish = () => {
    if (tool === 'pipe') finishRoute();
    else if (tool === 'duct' && pts.length) apply(finishDuct(pts, ductDefaults, ctx));
    else if (tool === 'line' && pts.length) { setPts([]); setMessage('線を終えました'); }
    else if (tool === 'polyline' && pts.length) apply(finishPolyline(pts, false, ctx));
  };

  const cancel = () => {
    if (printPick) { endPrintPick(); setMessage('印刷の範囲の指定をやめました'); return; }
    if (pts.length || waitingText) { setPts([]); setWaitingText(false); setMessage(`${TOOL_NAMES[tool]}をやめました`); }
    else if (EDIT_TOOLS.includes(tool)) setTool('select');
    else if (selection.size) setSelection(new Set());
    setCmdError(null);
  };

  const switchTool = (t: Tool) => {
    if (mode3d) setMode3d(false); // 描く道具を選んだら平面に戻る
    setPts([]); setWaitingText(false); setCmdError(null); setRect(null);
    if (EDIT_TOOLS.includes(t) && !selection.size) {
      setTool('select');
      setCmdError(`先に物を選んでから、${TOOL_NAMES[t]}を押してください`);
      return;
    }
    setTool(t);
    if (DRAW_TOOLS.includes(t)) setSelection(new Set());
  };

  const deleteSelected = () => {
    if (!selection.size) return;
    const r0 = deleteElements(doc, [...selection]);
    const r1 = deleteDucts(r0.doc, [...selection]);
    const r = { doc: r1.doc, count: r0.count + r1.count };
    if (!r.count) { toast('warning', 'ロックされたレイヤーの物は消せません'); return; }
    commit('消す', r.doc);
    setSelection(new Set());
    setMessage(`${r.count} 個消しました${r.count < selection.size ? '（ロックされた物は残しました）' : ''}`);
  };

  // ---------- 印刷の範囲（2点の四角） ----------
  const endPrintPick = () => { setPrintPick(null); setCmdError(null); setDlgPrint(true); };
  const addPrintPick = (p: Vec2) => {
    if (!printPick) return;
    if (!printPick.length) { setPrintPick([p]); setCmdError(null); return; }
    const a = printPick[0]!;
    if (Math.abs(p.x - a.x) < 1 || Math.abs(p.y - a.y) < 1) { setCmdError('幅と高さのある四角にしてください（反対の角を選びます）'); return; }
    setPrintWin({ minX: Math.min(a.x, p.x), minY: Math.min(a.y, p.y), maxX: Math.max(a.x, p.x), maxY: Math.max(a.y, p.y) });
    setMessage('印刷の範囲を決めました');
    endPrintPick();
  };

  // ---------- 命令入力欄 ----------
  const submitCmd = (text: string) => {
    const t = text.trim();
    if (mode3d) { setCmdError('立体表示の間は描けません（エスケープか V で平面に戻ってください）'); return; }
    if (printPick) {
      if (!t) { endPrintPick(); return; }
      const p = parseCoord(t, printPick[printPick.length - 1]);
      if (typeof p === 'string') { setCmdError(p); return; }
      addPrintPick(p); return;
    }
    if (waitingText && tool === 'text') { if (t) apply(enterText(pts, t, ctx)); return; }
    if (!t) { finish(); return; }
    if (tool === 'polyline' && /^(c|ｃ|C|Ｃ|閉じる?)$/.test(t)) { apply(finishPolyline(pts, true, ctx)); return; }
    const named = commandAction(opMode, t);
    if (named) { runAction(named); return; }
    const size = t.toUpperCase().replace(/Ａ/g, 'A');
    if ((SIZES as readonly string[]).includes(size)) {
      if (selection.size) applyProps({ size }); else { setPipeDefaults({ ...pipeDefaults, size }); setMessage(`これから描く配管を ${size} にしました`); }
      return;
    }
    const n = Number(t.replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    if (Number.isFinite(n) && /^[-－]?[0-9０-９.．]+$/.test(t)) {
      const r = enterNumber(tool, pts, n, ctx);
      if (r) { apply(r); return; }
    }
    const h = parseHeight(t);
    if (h !== null && tool === 'pipe') {
      if (!pts.length) { setPipeDefaults({ ...pipeDefaults, z: h }); setMessage(`これから描く高さを FL${h >= 0 ? '+' : ''}${h} にしました`); }
      else addPipePoint({ ...pts[pts.length - 1]!, z: h });
      return;
    }
    if (h !== null && tool === 'duct') {
      if (!pts.length) { setDuctDefaults({ ...ductDefaults, z: h }); setCmdError(null); setMessage(`これから描くダクトの高さ（中心）を FL${h >= 0 ? '+' : ''}${h} にしました`); }
      else apply(ductHeight(pts, h, ductDefaults.z));
      return;
    }
    if (tool === 'select') { setCmdError('座標は描く道具の時に使えます（P で配管、L で線）'); return; }
    const last = EDIT_TOOLS.includes(tool) ? pts[0] : pts[pts.length - 1];
    const p = parseCoord(t, last);
    if (typeof p === 'string') { setCmdError(p); return; }
    if (tool === 'pipe') addPipePoint(p); else apply(clickPoint(tool, pts, p, ctx));
  };

  // ---------- 属性 ----------
  const selSegs = [...selection].map((id) => doc.mep[id]).filter((e): e is PipeSegment => e?.kind === 'segment');
  const selEnts = [...selection].map((id) => doc.entities[id]).filter((e): e is Entity => !!e);
  const applyProps = (change: PropChange) => {
    const ids = selSegs.map((s) => s.id);
    if (!ids.length) return;
    try { commit('属性の変更', setProps(doc, ids, change)); setMessage('属性を変えました'); }
    catch (e) { toast('danger', (e as Error).message); }
  };
  const applyDuctProps = (change: DuctPropChange) => {
    try {
      const r = setDuctProps(doc, [...selection], change);
      if (!r.count) return;
      commit('ダクトの属性の変更', r.doc);
      setMessage(`ダクトの属性を変えました（ダクトとエルボ ${r.count} 個）`);
    } catch (e) { toast('danger', (e as Error).message); }
  };
  const singleText = selEnts.length === 1 && selEnts[0]!.kind === 'text' ? selEnts[0] : null;
  useEffect(() => { if (singleText?.kind === 'text') setEditText(singleText.text); }, [singleText?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- ファイル ----------
  const fileBase = doc.project.name.replace(/[\\/:*?"<>|]/g, '_') || '無題';
  const resetView = () => { setSelection(new Set()); setPts([]); setWaitingText(false); setView(null); };
  const save = async () => {
    try {
      const r = await saveCadmix(serializeDocument(doc), `${fileBase}.cadmix`, fileHandle.current);
      if (!r) return;
      fileHandle.current = r.handle;
      hist.current.markSaved(); rerender(0);
      void clearDraft();
      toast('success', `保存しました（${r.name}）`);
    } catch (e) { toast('danger', `保存できませんでした：${(e as Error).message}`); }
  };
  const open = async () => {
    if (hist.current.dirty && !confirm('保存していない変更があります。開くと消えますが、よいですか？')) return;
    const r = await openCadmix();
    if (!r) return;
    if (/\.ifc$/i.test(r.name)) { openIfcFile(r.name, r.text); return; }
    try {
      const d = parseDocument(r.text);
      hist.current = new History(d); fileHandle.current = r.handle;
      setCurrentLayer(drawLayerId(d)); resetView(); rerender(0);
      void clearDraft();
      toast('success', `開きました（${r.name}）`);
    } catch (e) { toast('danger', (e as Error).message); }
  };
  /** IFC を配管に戻して、新しい図面として開く（元の IFC には上書きしない） */
  const openIfcFile = (fileName: string, text: string) => {
    try {
      const { doc: d, report: r } = openIfc(new TextEncoder().encode(text), fileName);
      hist.current = new History(d, { unsaved: true }); fileHandle.current = null;
      setSelection(new Set()); setCurrentLayer(drawLayerId(d)); resetView(); rerender(0);
      void clearDraft();
      toast('success', `IFC から配管に戻して開きました（管 ${r.segments} 本・継手 ${r.fittings} 個・つながり ${r.links} か所）`);
      const other = Object.values(r.skipped).reduce((a, b) => a + b, 0);
      const parts = [
        r.unconnected ? `つながらなかった口 ${r.unconnected} か所` : '',
        r.lostFittings ? `近くに管が無く消えた継手 ${r.lostFittings} 個` : '',
        r.guessedSystem ? `系統が分からず排水にした物 ${r.guessedSystem} 個` : '',
        r.missingTypes ? `型の情報が見つからず、型なしで読んだ物 ${r.missingTypes} 個` : '',
        other ? `管でない設備などで入れなかった物 ${other} 個` : '',
        r.notKept.units ? `うち ${r.notKept.units} 個は、長さの単位がミリでないため保管できませんでした` : '',
        r.notKept.angles ? `うち ${r.notKept.angles} 個は、角度を「度」で書いた値を持つため保管できませんでした` : '',
      ].filter(Boolean);
      const kept = Object.values(r.kept).reduce((a, b) => a + b, 0);
      const back = r.schema === 'IFC4' ? 'IFC4 で書き出すと戻ります' : r.schema === 'IFC2X3' ? 'IFC2x3 で書き出すと戻ります' : '.cadmix で保存すると残ります';
      const shown = buildingElements(d).length;
      if (kept) toast('success', shown
        ? `配管でない物 ${kept} 個（壁など）を保管しました。壁・梁・柱・床 ${shown} 個は干渉チェックに使い、床のほかは薄く描きます。${back}`
        : `配管でない物 ${kept} 個（壁など）は、描かずに保管しました。${back}`);
      if (!r.segments) toast('warning', 'この IFC には、読める管がありませんでした');
      else if (parts.length) toast('warning', `一部は元どおりに戻せませんでした（${parts.join('・')}）。「確認」で場所を見られます`);
    } catch (e) { toast('danger', `開けませんでした：${(e as Error).message}`); }
  };
  const createNew = () => {
    const d = createDocument(newName.trim() || '無題の物件');
    hist.current = new History(d);
    fileHandle.current = null;
    setCurrentLayer(drawLayerId(d)); resetView(); setDlgNew(false); rerender(0);
    void clearDraft();
    setMessage('新しい図面を作りました');
  };
  const exportName = (f: ExportFormat) => (f === 'jww' ? `${fileBase}.jww` : f === 'ifc4' ? `${fileBase}.ifc` : f === 'ifc2x3' ? `${fileBase}-IFC2x3.ifc` : `${fileBase}.dxf`);
  const exportFile = () => {
    const name = exportName(exportFmt);
    try {
      if (exportFmt === 'dxf-r12' || exportFmt === 'dxf-r2018') {
        const version = exportFmt === 'dxf-r12' ? 'R12' : 'R2018';
        download(name, encodeDxf(exportDxf(doc, { version }), version) as BlobPart, 'application/dxf');
      } else if (exportFmt === 'jww') {
        download(name, exportJww(doc).bytes as BlobPart, 'application/octet-stream');
      } else {
        download(name, exportIfc(doc, { schema: exportFmt === 'ifc4' ? 'IFC4' : 'IFC2X3' }), 'application/x-step');
      }
      setDlgExport(false);
      toast('success', `${FORMAT_NAME[exportFmt]} で書き出しました（${name}）`);
    } catch (e) { toast('danger', `書き出せませんでした：${(e as Error).message}`); }
  };
  const losses = useMemo(() => (dlgExport ? exportLosses(doc, exportFmt) : []), [dlgExport, doc, exportFmt]);

  // 下図の読み込み
  const runImport = (name: string, kind: ImportKind, bytes: Uint8Array, units: string) => {
    try {
      const r = kind === 'JWW' ? importJww(doc, bytes) : importDxf(doc, bytes, units === 'auto' ? {} : { unitsMm: Number(units) });
      setImp({ name, kind, bytes, units, report: r.report, doc: r.doc });
    } catch (e) { toast('danger', `読み込めませんでした：${(e as Error).message}`); setImp(null); }
  };
  const runPdfImport = async (name: string, bytes: Uint8Array, scale: number, page: number) => {
    try {
      const { importPdf } = await import('../formats/pdf-import'); // pdf.js は PDF を開く時にだけ読み込む
      const r = await importPdf(doc, bytes, { scale, page });
      setImp({ name, kind: 'PDF', bytes, units: 'auto', report: r.report, doc: r.doc });
    } catch (e) { toast('danger', `読み込めませんでした：${(e as Error).message}`); setImp(null); }
  };
  const onImportFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.jww$/i.test(f.name)) { runImport(f.name, 'JWW', bytes, 'auto'); return; }
    if (/\.pdf$/i.test(f.name)) { void runPdfImport(f.name, bytes, 100, 1); return; }
    // CAD MIX が出した DXF なら、配管に戻すか下図にするかを聞く
    if (hasCadmixPipes(bytes)) { setRestoreAsk({ name: f.name, bytes }); return; }
    runImport(f.name, 'DXF', bytes, 'auto');
  };
  const restoreDxf = () => {
    if (!restoreAsk) return;
    try {
      const { doc: d, report: r } = openCadmixDxf(restoreAsk.bytes, restoreAsk.name);
      hist.current = new History(d, { unsaved: true }); // まだ .cadmix に保存していない
      fileHandle.current = null;
      setSelection(new Set()); setCurrentLayer(drawLayerId(d)); resetView(); rerender(0);
      void clearDraft();
      toast('success', `配管に戻して開きました（管 ${r.segments} 本・継手 ${r.fittings} 個・つながり ${r.links} か所${r.ducts ? `・ダクト ${r.ducts} 本・ダクトのエルボ ${r.ductElbows ?? 0} 個` : ''}）`);
      const kept = r.skipped[RESTORE_KEPT] ?? 0;
      if (r.unconnected || r.lostFittings || kept) {
        const parts = [
          kept ? `おまけ情報が欠けていて線のまま残した管 ${kept} 本` : '',
          r.unconnected ? `つながらなかった口 ${r.unconnected} か所` : '',
          r.lostFittings ? `近くに管が無く消えた継手 ${r.lostFittings} 個` : '',
        ].filter(Boolean);
        toast('warning', `一部は元どおりに戻せませんでした（${parts.join('・')}）。「確認」で場所を見られます`);
      }
    } catch (e) { toast('danger', `開けませんでした：${(e as Error).message}`); }
    setRestoreAsk(null);
  };
  const restoreAsUnderlay = () => {
    if (!restoreAsk) return;
    const { name, bytes } = restoreAsk;
    setRestoreAsk(null);
    runImport(name, 'DXF', bytes, 'auto');
  };
  const confirmImport = () => {
    if (!imp) return;
    commit('下図の読み込み', imp.doc);
    const c = canvasRef.current;
    if (c) setView(fitView(docBounds(imp.doc) ?? DEFAULT_AREA, c.clientWidth, c.clientHeight));
    toast('success', `下図を読み込みました（図形 ${imp.report.added.toLocaleString('ja-JP')} 個）`);
    setImp(null);
  };

  // 自動保存：変更が止まって少ししたら、ブラウザの中に下書きを置く
  useEffect(() => {
    if (!hist.current.dirty) return;
    const t = setTimeout(() => { void saveDraft({ savedAt: new Date().toISOString(), name: doc.project.name, text: serializeDocument(doc) }).catch(() => undefined); }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [doc]);
  useEffect(() => { void loadDraft().then((d) => { if (d) setDraft(d); }); }, []);
  const restoreDraft = () => {
    if (!draft) return;
    try {
      const d = parseDocument(draft.text);
      hist.current = new History(d, { unsaved: true });
      setCurrentLayer(drawLayerId(d)); resetView(); rerender(0);
      setMessage('前回の続きから戻しました（まだファイルには保存されていません）');
    } catch (e) { toast('danger', `戻せませんでした：${(e as Error).message}`); }
    setDraft(null);
  };

  const runAction = (a: Action) => {
    if (a === 'fit') fit(); else if (a === 'view3d') toggle3d(); else if (a === 'undo') undo(); else if (a === 'delete') deleteSelected(); else switchTool(a);
  };
  const undo = () => { const l = hist.current.undo(); if (l) { setSelection(new Set()); setMessage(`元に戻しました：${l}`); rerender(0); } };
  const redo = () => { const l = hist.current.redo(); if (l) { setMessage(`やり直しました：${l}`); rerender(0); } };
  const fit = () => { if (mode3d) { bumpFit3d(0); return; } const c = canvasRef.current; if (c) setView(fitView(docBounds(doc) ?? DEFAULT_AREA, c.clientWidth, c.clientHeight)); };
  const toggle3d = () => {
    setPts([]); setWaitingText(false); setRect(null); setPrintPick(null); setCmdError(null); setCursor(null);
    if (mode3d) { setMode3d(false); setMessage('平面の表示に戻りました'); setTimeout(() => canvasRef.current?.focus(), 0); }
    else { setMode3d(true); setMessage('立体表示にしました'); }
  };

  // ---------- キーボード ----------
  // 受け手は毎回の描画で最新に差しかえる（useEffect だと画面を描き終わるまで古い状態を見るため）
  keyRef.current = (e: KeyboardEvent) => {
    if (e.key === ' ' && !isTyping(e.target)) { spaceDown.current = true; }
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
    if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); void open(); return; }
    if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { if (isTyping(e.target)) return; e.preventDefault(); undo(); return; }
    if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { if (isTyping(e.target)) return; e.preventDefault(); redo(); return; }
    if (e.key === 'F8') { e.preventDefault(); setSnapAngle((x) => !x); return; }
    if (e.key === 'F9') { e.preventDefault(); setSnapGrid((x) => !x); return; }
    if (isTyping(e.target) || ctrl || e.altKey || document.querySelector('dialog[open]')) return;
    if (mode3d) { // 3D は見るだけ：回す・寄るは 3D の画面が受ける。ここでは戻る・全体だけ
      const k3 = e.key.toLowerCase();
      if (k3 === 'v' || e.key === 'Escape') { e.preventDefault(); toggle3d(); } else if (k3 === 'f') fit();
      return;
    }
    const k = e.key.toLowerCase();
    // 操作モードごとのキー（modes.ts）。AutoCAD 風は文字を命令の欄へ、Jw_cad 風は何もしていない時の Esc で元に戻す
    const act = keyAction(opMode, e.key, { busy: pts.length > 0 || selection.size > 0 || !!printPick || waitingText });
    if (act === 'typeToCommand') { e.preventDefault(); setCmd(cmd + e.key); cmdRef.current?.focus(); return; }
    if (tool === 'polyline' && pts.length && k === 'c' && opMode !== 'acad') apply(finishPolyline(pts, true, ctx)); // 描いている途中の c は「閉じる」
    else if (act) runAction(act);
    else if (e.key === 'Escape') cancel();
    else if (e.key === 'Enter') finish();
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
    else if (/^[0-9@.\-０-９＠]$/.test(e.key) && tool !== 'select') {
      e.preventDefault(); setCmd(cmd + e.key); cmdRef.current?.focus();
    } else return;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    const onUp = (e: KeyboardEvent) => { if (e.key === ' ') spaceDown.current = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp); };
  }, []);

  useEffect(() => {
    document.title = `${doc.project.name}${hist.current.dirty ? '（未保存）' : ''} - CAD MIX`;
    const warn = (e: BeforeUnloadEvent) => { if (hist.current.dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // ---------- マウス ----------
  const snapPts = useMemo(() => snapCandidates(doc), [doc]);
  const segIdx = useMemo(() => segmentIndex(doc), [doc]);
  const snapKind = useRef<string | null>(null);
  const local = (e: MouseEvent) => { const r = canvasRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const snapAt = (screen: Vec2): Vec2 => {
    const v = view!;
    const raw = screenToWorld(v, screen);
    snapKind.current = null;
    const onPt = snapToPoints(raw, pts, 10 / v.scale) ?? snapToPoints(raw, snapPts, 10 / v.scale);
    if (onPt) { snapKind.current = '点'; return onPt; }
    const last = EDIT_TOOLS.includes(tool) ? pts[0] : pts[pts.length - 1];
    // 交点・垂線（カーソルの近くの線だけで探す）
    const nearSegs = segIdx.near(raw, 10 / v.scale);
    const x = snapIntersection(raw, nearSegs, 10 / v.scale);
    if (x) { snapKind.current = '交点'; return x; }
    if (last) {
      const perp = snapPerpendicular(raw, last, nearSegs, 10 / v.scale);
      if (perp) { snapKind.current = '垂線'; return perp; }
    }
    const useAngle = snapAngle && tool !== 'circle' && tool !== 'text';
    const q = snapPoint(raw, { grid: snapGrid ? GRID : undefined, last: useAngle ? last : undefined, angleStep: 45 });
    if (tool === 'pipe') {
      // 同じ系統の管の近くなら、管の上に乗せる（枝を出す・管の途中で終える）
      const sys = doc.systems.find((x) => x.kind === pipeDefaults.systemKind);
      const lines = Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment' && e.systemId === sys?.id).map((e): [Vec2, Vec2] => [e.start, e.end]);
      const on = snapToSegment(raw, q, useAngle ? last : undefined, lines, 8 / v.scale);
      if (on) return on;
    }
    return q;
  };
  const onMouseDown = (e: MouseEvent) => {
    if (!view) return;
    if (e.button === 1 || (e.button === 0 && spaceDown.current)) {
      e.preventDefault(); panFrom.current = { ...local(e), v: view }; setPanning(true); return;
    }
    if (e.button !== 0) return;
    canvasRef.current?.focus();
    const s = local(e);
    if (printPick) { addPrintPick(snapAt(s)); return; }
    if (tool === 'select') {
      const w = screenToWorld(view, s);
      const id = pickAt(doc, w, 8 / view.scale);
      if (!id) { setRect({ a: w, b: w, sx: s.x, sy: s.y, shift: e.shiftKey }); return; }
      const next = new Set(e.shiftKey ? selection : []);
      if (e.shiftKey && next.has(id)) next.delete(id); else next.add(id);
      setSelection(next);
      return;
    }
    if (tool === 'pipe') addPipePoint(snapAt(s));
    else if (tool === 'trim' || tool === 'extend') apply(clickPoint(tool, pts, screenToWorld(view, s), ctx)); // 切る・伸ばすはクリックした所そのまま
    else if (!(tool === 'text' && waitingText)) apply(clickPoint(tool, pts, snapAt(s), ctx));
  };
  const onMouseMove = (e: MouseEvent) => {
    if (!view || panFrom.current || rect) return; // ドラッグ中は下の window のほうで受ける
    const p = local(e);
    setCursor(tool === 'select' || tool === 'trim' || tool === 'extend' ? screenToWorld(view, p) : snapAt(p));
  };
  // ドラッグ（画面の移動・四角で選ぶ）の途中は、作図領域の外（お知らせや右の箱の上）で
  // マウスを動かしたり離したりしても受け取れるよう、window で聞く
  const dragging = panning || !!rect;
  useEffect(() => {
    if (!dragging || !view) return;
    const move = (e: MouseEvent) => {
      const p = local(e);
      if (panFrom.current) { const f = panFrom.current; setView({ ...f.v, ox: f.v.ox + p.x - f.x, oy: f.v.oy + p.y - f.y }); return; }
      if (rect) { const w = screenToWorld(view, p); setRect({ ...rect, b: w }); setCursor(w); }
    };
    const up = (e: MouseEvent) => {
      if (panFrom.current) { panFrom.current = null; setPanning(false); return; }
      if (!rect) return;
      const p = local(e);
      if (Math.hypot(p.x - rect.sx, p.y - rect.sy) > 4) {
        const ids = rectSelect(doc, rect.a, screenToWorld(view, p));
        setSelection(new Set(rect.shift ? [...selection, ...ids] : ids));
        setMessage(`${ids.length} 個選びました`);
      } else if (!rect.shift) setSelection(new Set());
      setRect(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  });
  const onWheel = (e: WheelEvent) => { if (!view) return; e.preventDefault(); setView(zoomAt(view, local(e), Math.pow(1.0015, -e.deltaY))); };
  const onCanvasKey = (e: KeyboardEvent) => {
    if (!view) return;
    const d = 60, k = e.key;
    if (k === 'ArrowLeft') setView({ ...view, ox: view.ox + d }); else if (k === 'ArrowRight') setView({ ...view, ox: view.ox - d });
    else if (k === 'ArrowUp') setView({ ...view, oy: view.oy + d }); else if (k === 'ArrowDown') setView({ ...view, oy: view.oy - d });
    else if (k === '+' || k === ';') { const c = canvasRef.current!; setView(zoomAt(view, { x: c.clientWidth / 2, y: c.clientHeight / 2 }, 1.25)); }
    else if (k === '-' && tool === 'select') { const c = canvasRef.current!; setView(zoomAt(view, { x: c.clientWidth / 2, y: c.clientHeight / 2 }, 0.8)); }
    else return;
    e.preventDefault();
  };

  // ---------- 右の箱 ----------
  const [bySystem, setBySystem] = useState(false);
  const takeoff = useMemo(() => computeTakeoff(doc), [doc]);
  const ductTakeoff = useMemo(() => computeDuctTakeoff(doc), [doc]);
  const takeoffShown = useMemo(() => (bySystem ? computeTakeoff(doc, { bySystem: true }) : takeoff), [doc, bySystem, takeoff]);
  const checks = useMemo(() => checkConnections(doc), [doc]);
  const nProblems = checks.filter((c) => c.level !== 'info').length;
  /** 確認の項目から図へ：その物を選んで、画面の真ん中に持ってくる */
  const jumpTo = (itemId: string) => {
    const item = checks.find((c) => c.id === itemId);
    const e = item && doc.mep[item.targetId];
    const c = canvasRef.current;
    if (!item || !e || !c || !view) return;
    const p = e.kind === 'segment' ? { x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 } : e.at;
    setTool('select'); setPts([]);
    setSelection(new Set([e.id]));
    setView({ ...view, ox: c.clientWidth / 2 - p.x * view.scale, oy: c.clientHeight / 2 + p.y * view.scale });
    setMessage(`「${item.title}」の場所を選びました`);
  };
  const clashes = useMemo(() => findClashes(doc), [doc]);
  /** 干渉の項目から図へ：ぶつかっている2本を選んで、その場所を画面の真ん中に持ってくる */
  const showClash = (k: Clash) => {
    const c = canvasRef.current;
    const has = (id: string) => !!(doc.mep[id] ?? doc.ducts?.[id]);
    const building = isBuildingId(k.b);
    if (!c || !view || !has(k.a) || (!building && !has(k.b))) return;
    setMode3d(false); setTool('select'); setPts([]);
    setSelection(new Set(building ? [k.a] : [k.a, k.b]));
    setView({ ...view, ox: c.clientWidth / 2 - k.at.x * view.scale, oy: c.clientHeight / 2 + k.at.y * view.scale });
    setMessage(building ? `${doc.ducts?.[k.a] ? 'ダクト' : '管'}を選びました（${k.level === 'sleeve' ? '壁・床を通る所' : '建築の物とぶつかる所'}を真ん中に出しています）` : 'ぶつかっている2本を選びました');
  };
  /** 相手の CAD で直された図面と比べる（いまの図面は変えない） */
  const runDiff = (file: { name: string; bytes: Uint8Array }) => {
    try {
      const result = diffDrawings(doc, file);
      setDiff({ file, doc, result }); setDiffFocus(null);
      setMessage(result.marks.length ? `「${file.name}」と比べました：違い ${result.marks.length} 件（「確認」タブと画面の印で見られます）` : `「${file.name}」と比べました：違いはありません`);
    } catch (e) { toast('danger', (e as Error).message); }
  };
  /** 違いの項目から図へ：その場所を画面の真ん中に持ってくる（選びはしない） */
  const showDiff = (i: number) => {
    const m = diff?.result.marks[i];
    const c = canvasRef.current;
    if (!m || !c || !view) return;
    setMode3d(false); setDiffFocus(i);
    setView({ ...view, ox: c.clientWidth / 2 - m.at.x * view.scale, oy: c.clientHeight / 2 + m.at.y * view.scale });
    setMessage(`${DIFF_TYPE_NAME[m.type]}図形の場所に移りました（${m.label}）`);
  };
  const sysLayerIds = new Set(doc.systems.map((s) => s.layerId));
  for (const k of Object.keys(DUCT_SYSTEMS) as DuctSystemKind[]) { const l = doc.layers.find((x) => x.name === ductLayerName(k)); if (l) sysLayerIds.add(l.id); }
  const drawLayerOptions = doc.layers.filter((l) => !sysLayerIds.has(l.id) && (!l.locked || l.id === layerId)).map((l) => ({ value: l.id, label: `${l.name}${l.locked ? '（ロック中）' : ''}` }));
  const propsPanel = () => {
    const selDucts = [...selection].map((id) => doc.ducts?.[id]).filter((e): e is DuctElement => !!e);
    if (selDucts.length && selDucts.length === selection.size) return <DuctSelectionPanel items={selDucts} onChange={applyDuctProps} />;
    if ([...selection].some((id) => doc.mep[id])) {
      const fits = [...selection].map((id) => doc.mep[id]).filter((e) => e?.kind === 'fitting');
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
      const sysKinds = uniq(selSegs.map((s) => doc.systems.find((x) => x.id === s.systemId)!.kind));
      const total = selSegs.reduce((a, s) => a + dist3(s.start, s.end), 0);
      const rows: PropRow[] = [
        { kind: 'group', title: '基本' },
        { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="系統" value={sysKinds[0]!} mixed={sysKinds.length > 1} options={systemOptions} onChange={(v) => applyProps({ systemKind: v as SystemKind })} /> },
        { kind: 'row', label: '管径', control: <Select hideLabel size="sm" label="管径" value={sizes[0]!} mixed={sizes.length > 1} options={sizeOptions} onChange={(v) => applyProps({ size: v })} /> },
        { kind: 'row', label: '材質', control: <Select hideLabel size="sm" label="材質" value={mats[0]!} mixed={mats.length > 1} options={materialOptions} onChange={(v) => applyProps({ material: v })} /> },
        { kind: 'group', title: '高さ' },
        { kind: 'row', label: '高さ', control: <NumberField hideLabel size="sm" label="高さ（FLから）" value={zs.length === 1 ? zs[0]! : null} mixed={zs.length > 1} unit="ミリ（FL）" step={50} min={-5000} max={20000} onCommit={(v) => applyProps({ z: v })} /> },
        { kind: 'row', label: '長さ（合計）', control: <span class="num">{fmt(total)} ミリ</span> },
      ];
      const sloped = selSegs.filter((x) => slopeText(x));
      if (sloped.length) {
        const slopes = uniq(sloped.map(slopeText));
        const inv = selSegs.flatMap((x) => [invertAt(x, 0), invertAt(x, 1)]);
        const fl = (z: number) => `FL${z >= 0 ? '+' : '−'}${fmt(Math.abs(Math.round(z * 10) / 10))}`;
        rows.push(
          { kind: 'group', title: '勾配' },
          { kind: 'row', label: '勾配', control: <span class="num">{slopes.join('・')}</span> },
          { kind: 'row', label: '管底高', control: <span class="num">{fl(Math.min(...inv))}〜{fl(Math.max(...inv))}</span> },
        );
      }
      return (
        <Panel title={`属性（管 ${selSegs.length} 本を選択中）`}>
          <PropertyTable caption="選んだ管の属性" rows={rows} />
          {selEnts.length > 0 && <p class="panel-note">ほかに図形 {selEnts.length} 個を選んでいます。</p>}
          <p class="panel-note">系統と高さは、つながっている管全体に入ります（高さは同じだけ上げ下げし、立て管の長さは保ちます）。</p>
        </Panel>
      );
    }
    if (selEnts.length) {
      const kinds = [...new Set(selEnts.map((e) => ENTITY_NAMES[e.kind]))];
      const layers = [...new Set(selEnts.map((e) => e.layerId))];
      const rows: PropRow[] = [
        { kind: 'row', label: '種類', control: kinds.join('・') },
        { kind: 'row', label: 'レイヤー', control: (
          <Select hideLabel size="sm" label="レイヤー" value={layers[0]!} mixed={layers.length > 1}
            options={doc.layers.filter((l) => !sysLayerIds.has(l.id) && (!l.locked || layers.includes(l.id))).map((l) => ({ value: l.id, label: l.name }))}
            onChange={(v) => { try { commit('レイヤーを変える', changeLayer(doc, selEnts.map((e) => e.id), v)); setMessage('レイヤーを変えました'); } catch (err) { toast('danger', (err as Error).message); } }} />
        ) },
      ];
      const one = selEnts.length === 1 ? selEnts[0]! : null;
      if (one?.kind === 'line') rows.push({ kind: 'row', label: '長さ', control: <span class="num">{fmt(Math.hypot(one.b.x - one.a.x, one.b.y - one.a.y))} ミリ</span> });
      if (one?.kind === 'circle' || one?.kind === 'arc') rows.push({ kind: 'row', label: '半径', control: <span class="num">{fmt(one.r)} ミリ</span> });
      if (one?.kind === 'dim') rows.push({ kind: 'row', label: '寸法', control: <span class="num">{fmt(Math.hypot(one.b.x - one.a.x, one.b.y - one.a.y))} ミリ</span> });
      return (
        <Panel title={`属性（図形 ${selEnts.length} 個を選択中）`}>
          <PropertyTable caption="選んだ図形の属性" rows={rows} />
          {singleText && (
            <div class="panel-actions">
              <TextField label="文字" value={editText} onInput={setEditText} />
              <Button size="sm" disabled={!editText.trim() || (singleText.kind === 'text' && editText === singleText.text)}
                onClick={() => { try { commit('文字を直す', setText(doc, singleText.id, editText)); setMessage('文字を直しました'); } catch (err) { toast('danger', (err as Error).message); } }}>文字を直す</Button>
            </div>
          )}
          <p class="panel-note">M で移動、K で複写、R で回転、デリートで消せます。</p>
        </Panel>
      );
    }
    if (tool === 'duct') return <DuctDefaultsPanel value={ductDefaults} onChange={setDuctDefaults} prompt={promptFor(tool, pts.length, waitingText, dimMode)} />;
    if (tool === 'pipe') {
      return (
        <Panel title="これから描く配管">
          <PropertyTable caption="これから描く配管の設定" rows={[
            { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="系統" value={pipeDefaults.systemKind} options={systemOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, systemKind: v as SystemKind })} /> },
            { kind: 'row', label: '管径', control: <Select hideLabel size="sm" label="これから描く管径" value={pipeDefaults.size} options={sizeOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, size: v })} /> },
            { kind: 'row', label: '材質', control: <Select hideLabel size="sm" label="これから描く材質" value={pipeDefaults.material} options={materialOptions} onChange={(v) => setPipeDefaults({ ...pipeDefaults, material: v })} /> },
            { kind: 'row', label: '高さ', control: <NumberField hideLabel size="sm" label="これから描く高さ（FLから）" value={pipeDefaults.z} unit="ミリ（FL）" step={50} min={-5000} max={20000} onCommit={(v) => setPipeDefaults({ ...pipeDefaults, z: v })} /> },
          ]} />
          <p class="panel-note">クリックで点を置き、エンター・右クリック・ダブルクリックで終わり。曲がり角にはエルボが自動で入ります。</p>
        </Panel>
      );
    }
    if (tool === 'line' || tool === 'arc' || tool === 'polyline' || tool === 'circle' || tool === 'text' || tool === 'dim') {
      return (
        <Panel title={`これから描く${TOOL_NAMES[tool]}`}>
          <PropertyTable caption="これから描く図形の設定" rows={[
            { kind: 'row', label: 'レイヤー', control: <Select hideLabel size="sm" label="描くレイヤー" value={layerId} options={drawLayerOptions} onChange={setCurrentLayer} /> },
            ...(tool === 'dim' ? [{ kind: 'row' as const, label: '寸法の種類', control: <Select hideLabel size="sm" label="寸法の種類" value={dimMode}
              options={(Object.keys(DIM_MODE_NAMES) as DimMode[]).map((k) => ({ value: k, label: DIM_MODE_NAMES[k] }))} onChange={(v) => { setDimMode(v as DimMode); setPts([]); }} /> }] : []),
            ...(tool === 'text' || tool === 'dim' ? [{ kind: 'row' as const, label: '文字の高さ', control: <span class="num">{fmt(ctx.textHeight)} ミリ（用紙で {LABEL_MM} ミリ）</span> }] : []),
          ]} />
          <p class="panel-note">{promptFor(tool, pts.length, waitingText, dimMode)}</p>
        </Panel>
      );
    }
    return <Panel title="属性"><Empty>物をクリックすると、ここに属性が出ます。<br />ドラッグで四角に囲んで、まとめて選べます。</Empty></Panel>;
  };

  const prompt = mode3d ? '立体表示：ドラッグか矢印キーで回す、ホイールか＋−で寄る、F で全体、エスケープか V で平面に戻る' : printPick ? (printPick.length ? '印刷の範囲：反対の角（エスケープでやめる）' : '印刷の範囲：1つ目の角（エスケープでやめる）') : promptFor(tool, pts.length, waitingText, dimMode);
  const nothingYet = Object.keys(doc.mep).length === 0 && Object.keys(doc.entities).length === 0 && pts.length === 0;
  const nSeg = Object.values(doc.mep).filter((e) => e.kind === 'segment').length;

  return (
    <div class="shell">
      <Toolbar label="作図の道具">
        <ToolGroup label="ファイル">
          <IconButton label="新しい図面" onClick={() => { setNewName(''); setDlgNew(true); }}><FilePlus size={18} /></IconButton>
          <IconButton label="開く" shortcut="コントロール＋O" onClick={() => void open()}><FolderOpen size={18} /></IconButton>
          <IconButton label="保存" shortcut="コントロール＋S" onClick={() => void save()}><Save size={18} /></IconButton>
          <IconButton label="下図を読み込む（DXF・JWW・PDF）" onClick={() => importRef.current?.click()}><FileInput size={18} /></IconButton>
          <IconButton label="書き出す（DXF・JWW・IFC）" onClick={() => setDlgExport(true)}><FileOutput size={18} /></IconButton>
          <IconButton label="印刷" onClick={() => setDlgPrint(true)}><Printer size={18} /></IconButton>
          <VersionsButton doc={doc} onRestore={(d, name) => { commit('版に戻す', d); setSelection(new Set()); setPts([]); setMessage(`版「${name}」に戻しました（「元に戻す」で戻す前に戻れます）`); }} />
        </ToolGroup>
        <ToolGroup label="描く">
          <IconButton label="選ぶ" shortcut={keyHint(opMode, 'select')} pressed={tool === 'select'} onClick={() => switchTool('select')}><MousePointer2 size={18} /></IconButton>
          <IconButton label="配管を描く" shortcut={keyHint(opMode, 'pipe')} pressed={tool === 'pipe'} onClick={() => switchTool('pipe')}><Waypoints size={18} /></IconButton>
          <IconButton label="ダクトを描く" shortcut={keyHint(opMode, 'duct')} pressed={tool === 'duct'} onClick={() => switchTool('duct')}><Fan size={18} /></IconButton>
          <IconButton label="線" shortcut={keyHint(opMode, 'line')} pressed={tool === 'line'} onClick={() => switchTool('line')}><Minus size={18} /></IconButton>
          <IconButton label="円弧（3点）" shortcut={keyHint(opMode, 'arc')} pressed={tool === 'arc'} onClick={() => switchTool('arc')}><Spline size={18} /></IconButton>
          <IconButton label="折れ線" shortcut={keyHint(opMode, 'polyline')} pressed={tool === 'polyline'} onClick={() => switchTool('polyline')}><Activity size={18} /></IconButton>
          <IconButton label="円" shortcut={keyHint(opMode, 'circle')} pressed={tool === 'circle'} onClick={() => switchTool('circle')}><Circle size={18} /></IconButton>
          <IconButton label="文字" shortcut={keyHint(opMode, 'text')} pressed={tool === 'text'} onClick={() => switchTool('text')}><Type size={18} /></IconButton>
          <IconButton label="寸法" shortcut={keyHint(opMode, 'dim')} pressed={tool === 'dim'} onClick={() => switchTool('dim')}><Ruler size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="直す">
          <IconButton label="移動" shortcut={keyHint(opMode, 'move')} pressed={tool === 'move'} onClick={() => switchTool('move')}><Move size={18} /></IconButton>
          <IconButton label="複写" shortcut={keyHint(opMode, 'copy')} pressed={tool === 'copy'} onClick={() => switchTool('copy')}><Copy size={18} /></IconButton>
          <IconButton label="回転" shortcut={keyHint(opMode, 'rotate')} pressed={tool === 'rotate'} onClick={() => switchTool('rotate')}><RotateCw size={18} /></IconButton>
          <IconButton label="トリミング" shortcut={keyHint(opMode, 'trim')} pressed={tool === 'trim'} onClick={() => switchTool('trim')}><Scissors size={18} /></IconButton>
          <IconButton label="伸ばす" shortcut={keyHint(opMode, 'extend')} pressed={tool === 'extend'} onClick={() => switchTool('extend')}><ArrowRightToLine size={18} /></IconButton>
          <IconButton label="勾配をつける" shortcut={keyHint(opMode, 'slope')} pressed={tool === 'slope'} onClick={() => switchTool('slope')}><TrendingDown size={18} /></IconButton>
          <IconButton label="消す" shortcut="デリート" disabled={!selection.size} onClick={deleteSelected}><Trash2 size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="履歴">
          <IconButton label="元に戻す" shortcut="コントロール＋Z" disabled={!hist.current.canUndo} onClick={undo}><Undo2 size={18} /></IconButton>
          <IconButton label="やり直す" shortcut="コントロール＋Y" disabled={!hist.current.canRedo} onClick={redo}><Redo2 size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="表示">
          <IconButton label="全体を表示" shortcut={keyHint(opMode, 'fit')} onClick={fit}><Maximize size={18} /></IconButton>
          <IconButton label="立体表示" shortcut={keyHint(opMode, 'view3d')} pressed={mode3d} onClick={toggle3d}><Box3d size={18} /></IconButton>
        </ToolGroup>
        <ToolGroup label="操作モード">
          <Select label="操作モード" hideLabel size="sm" value={opMode} options={OP_MODES.map((m) => ({ value: m.id, label: m.name }))} onChange={(v) => setOpMode(v as OpMode)} />
          <Button size="sm" variant="ghost" onClick={() => setDlgKeys(true)}>キーの一覧</Button>
        </ToolGroup>
        <div class="shell__title"><strong>{doc.project.name}</strong>{hist.current.dirty ? '（未保存の変更あり）' : ''}</div>
      </Toolbar>
      <input ref={importRef} type="file" accept=".dxf,.DXF,.jww,.JWW,.pdf,.PDF" hidden onChange={(e) => void onImportFile(e)} aria-label="下図にする DXF・JWW・PDF ファイル" />

      <div class="shell__main">
        <div class="shell__canvas" data-tool={tool} data-panning={panning ? 'true' : undefined}>
          <canvas
            ref={canvasRef}
            class={mode3d ? 'behind3d' : undefined}
            tabIndex={0}
            role="application"
            aria-label="作図領域。P 配管、L 線、C 円、T 文字、D 寸法、S 選ぶ、M 移動、K 複写、R 回転、デリート消す、F 全体表示、V 立体表示、矢印キーで移動、＋で拡大"
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseLeave={() => { if (!dragging) setCursor(null); }}
            onDblClick={finish}
            onContextMenu={(e) => { e.preventDefault(); finish(); }}
            onWheel={onWheel}
            onKeyDown={onCanvasKey}
          />
          {mode3d && <View3D doc={doc} selection={selection} fitRequest={fit3d} />}
          {nothingYet && !mode3d && (
            <div class="hint" role="note">
              <strong>はじめかた</strong>
              <ol>
                <li>建築図があれば、上の「下図を読み込む」で DXF・JWW・PDF を読み込む</li>
                <li>右の箱で系統・管径・材質を選び、作図領域をクリックして点を置く（45°・90°に自動でそろいます）</li>
                <li>エンターか右クリックで終わり。曲がり角にエルボが入ります</li>
                <li>「材料表」タブで数量を確認、上のボタンで DXF 書き出し・印刷</li>
              </ol>
            </div>
          )}
        </div>
        <aside class="shell__panel" aria-label="属性・レイヤー・確認・材料表">
          <Tabs label="右の箱" tabs={[
            { id: 'props', title: '属性', content: propsPanel() },
            { id: 'layers', title: 'レイヤー', content: (
              <LayersPanel doc={doc} current={layerId}
                onToggle={(id, what) => {
                  const l = doc.layers.find((x) => x.id === id)!;
                  commit(what === 'visible' ? 'レイヤーの表示' : 'レイヤーのロック', setLayer(doc, id, { [what]: !l[what] }));
                  if ((what === 'visible' && l.visible) || (what === 'locked' && !l.locked)) setSelection(new Set());
                }}
                onCurrent={(id) => {
                  const l = doc.layers.find((x) => x.id === id)!;
                  if (sysLayerIds.has(id)) { toast('warning', `「${l.name}」は配管の系統のレイヤーです。配管は系統を選んで描いてください`); return; }
                  if (l.locked) { toast('warning', `「${l.name}」はロックされています。ロックを外してから選んでください`); return; }
                  setCurrentLayer(id); setMessage(`今のレイヤーを「${l.name}」にしました`);
                }}
                onAdd={(name) => {
                  try { const r = addLayer(doc, name); commit('レイヤーを足す', r.doc); setCurrentLayer(r.id); setMessage(`レイヤー「${name.trim()}」を足しました`); return true; }
                  catch (err) { toast('danger', (err as Error).message); return false; }
                }}
                onChange={(id, change) => {
                  try { commit('レイヤーの設定', setLayer(doc, id, change)); setMessage(`レイヤー「${change.name?.trim() ?? ''}」の設定を変えました`); return true; }
                  catch (err) { toast('danger', (err as Error).message); return false; }
                }}
                onRemoveKept={(id) => {
                  const r = removeKept(doc, id);
                  if (!r.removed) return;
                  commit('保管した図形を消す', r.doc);
                  setMessage(`保管していた相手のキャドの図形を ${r.removed} 個消しました（元に戻せます）`);
                }} />
            ) },
            { id: 'check', title: `確認（${nProblems + clashes.length}）`, content: (
              <>
              <Panel title="つながりの確認">
                <ResultList items={checks} onJump={jumpTo} />
                <p class="panel-note">開いた端・管径の食い違い・排水の勾配（無い・緩い・逆）を調べます。図を変えるたびに調べ直します。</p>
              </Panel>
              <ClashPanel doc={doc} clashes={clashes} onShow={showClash} />
              <DiffPanel diff={diff?.result ?? null} stale={!!diff && diff.doc !== doc} focus={diffFocus}
                onFile={(name, bytes) => runDiff({ name, bytes })} onShow={showDiff}
                onRecompare={() => diff && runDiff(diff.file)}
                onClear={() => { setDiff(null); setDiffFocus(null); setMessage('比べるのをやめました（画面の印を消しました）'); }} />
              </>
            ) },
            { id: 'takeoff', title: `材料表（${takeoff.length}）`, content: (
              <>
              <Panel title="材料表（図面全体）">
                <Checkbox label="系統ごとに分ける" checked={bySystem} onChange={setBySystem} />
                <TakeoffTable caption="材料表" rows={takeoffShown} />
                <div class="panel-actions">
                  <Button size="sm" disabled={!takeoff.length} onClick={() => download(`${fileBase}_材料表.csv`, takeoffCsv(takeoff), 'text/csv')}>CSV で保存</Button>
                  <Button size="sm" disabled={!takeoff.length} onClick={() => download(`${fileBase}_材料表.xlsx`, takeoffXlsx(doc), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>エクセルで保存</Button>
                </div>
                <p class="panel-note">直管の長さは管の中心線の長さです（立て管も入ります。継手の差し込み分は引いていません）。エクセルには「材料表」と「系統別」の2枚のシートが入ります。</p>
              </Panel>
              {ductTakeoff.length > 0 && <DuctTakeoffPanel rows={ductTakeoff} />}
              <Panel title="発注用の材料表">
                <details class="order">
                  <summary>開く（割り増し・定尺の本数・手直し）</summary>
                  <OrderPanel doc={doc} onChange={commit}
                    onCsv={(rows) => download(`${fileBase}_発注用.csv`, orderCsv(rows), 'text/csv')}
                    onXlsx={() => download(`${fileBase}_発注用.xlsx`, orderXlsx(doc), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')} />
                </details>
              </Panel>
              </>
            ) },
          ]} />
        </aside>
      </div>

      <CommandLine prompt={cmdError ?? prompt} error={!!cmdError} value={cmd} onValueChange={(v) => { setCmd(v); if (v) setCmdError(null); }} inputRef={cmdRef}
        onSubmit={submitCmd} onEscape={() => { cancel(); canvasRef.current?.focus(); }} submitOnSpace={opMode === 'acad' && !(waitingText && tool === 'text')} />
      <StatusBar>
        <span class="num">{cursor ? `X ${fmt(cursor.x)}　Y ${fmt(cursor.y)}` : 'X —　Y —'}</span>
        {tool !== 'select' && pts.length > 0 && cursor && (
          <span class="num">長さ {fmt(Math.hypot(cursor.x - pts[pts.length - 1]!.x, cursor.y - pts[pts.length - 1]!.y))} ミリ</span>
        )}
        {tool !== 'select' && cursor && snapKind.current && <span>吸着：{snapKind.current}</span>}
        <button type="button" aria-pressed={snapAngle ? 'true' : 'false'} onClick={() => setSnapAngle(!snapAngle)}>角度 45°（F8）</button>
        <button type="button" aria-pressed={snapGrid ? 'true' : 'false'} onClick={() => setSnapGrid(!snapGrid)}>グリッド {GRID} ミリ（F9）</button>
        <span class="spacer" />
        {mode3d && <span>立体表示の間は、描く・直すはできません</span>}
        <span>{message}</span>
        <span>レイヤー：{doc.layers.find((l) => l.id === layerId)?.name}</span>
        <span>縮尺 1/{doc.sheets[0]!.scale}</span>
      </StatusBar>

      <Dialog open={dlgKeys} title={`キーの一覧（${OP_MODES.find((m) => m.id === opMode)!.name}）`} onClose={() => setDlgKeys(false)}
        footer={<Button variant="primary" onClick={() => setDlgKeys(false)}>閉じる</Button>}>
        <p class="panel-note">{OP_MODES.find((m) => m.id === opMode)!.hint}</p>
        <table class="table">
          <caption class="sr-only">キーの一覧</caption>
          <thead><tr><th scope="col">すること</th><th scope="col">{opMode === 'acad' ? '打つ命令' : 'キー'}</th></tr></thead>
          <tbody>
            {keyTable(opMode).map((r) => (
              <tr key={r.action}><td>{ACTION_NAMES[r.action]}</td><td>{r.keys.join('・')}</td></tr>
            ))}
          </tbody>
        </table>
        <p class="panel-note">どのモードでも：コントロール＋Z 元に戻す、コントロール＋Y やり直す、コントロール＋S 保存、デリート消す、エンター決める、エスケープやめる。</p>
      </Dialog>
      <Dialog open={dlgNew} title="新しい図面" onClose={() => setDlgNew(false)} footer={
        <>
          <Button onClick={() => setDlgNew(false)}>キャンセル</Button>
          <Button variant="primary" onClick={createNew}>作る</Button>
        </>
      }>
        <TextField label="物件名" value={newName} placeholder="例：〇〇ビル新築工事" onInput={setNewName} />
        <p class="panel-note">縮尺 1/50・A3 の平面図を1枚作ります（縮尺と用紙は「印刷」で変えられます）。</p>
        {hist.current.dirty && <div class="notice notice--warning" role="note">保存していない変更は消えます。</div>}
      </Dialog>

      <Dialog open={dlgExport} title="書き出す" onClose={() => setDlgExport(false)} footer={
        <>
          <Button onClick={() => setDlgExport(false)}>キャンセル</Button>
          <Button variant="primary" onClick={exportFile}>書き出す</Button>
        </>
      }>
        <Select label="形式" value={exportFmt} options={EXPORT_OPTIONS} onChange={(v) => setExportFmt(v as ExportFormat)} />
        <p class="panel-note">ファイル名：{exportName(exportFmt)}（管 {nSeg} 本・図形 {Object.keys(doc.entities).length} 個）</p>
        {losses.some((l) => l.level === 'warning') && (
          <div class="notice notice--warning" role="note">
            <div>
              この形式では、次の情報が欠けたり形が変わったりします。
              <ul>{losses.filter((l) => l.level === 'warning').map((l) => <li key={l.text}>{l.text}</li>)}</ul>
            </div>
          </div>
        )}
        {losses.some((l) => l.level === 'info') && (
          <ul class="panel-note" aria-label="書き出し方のお知らせ">
            {losses.filter((l) => l.level === 'info').map((l) => <li key={l.text}>{l.text}</li>)}
          </ul>
        )}
        {losses.length === 0 && <p class="panel-note">この形式では、欠ける情報はありません。</p>}
      </Dialog>

      <Dialog open={!!restoreAsk} title="CAD MIX の配管が入った DXF です" onClose={() => setRestoreAsk(null)} footer={
        <>
          <Button onClick={() => setRestoreAsk(null)}>キャンセル</Button>
          <Button onClick={restoreAsUnderlay}>下図にする</Button>
          <Button variant="primary" onClick={restoreDxf}>配管に戻して新しい図面として開く</Button>
        </>
      }>
        <p>ファイル：{restoreAsk?.name}</p>
        <p class="panel-note">このファイルは CAD MIX で書き出した物です。管径・材料・高さのおまけ情報から、管と継手とつながりを元どおりに戻せます。</p>
        <p class="panel-note">「下図にする」を選ぶと、線と文字のまま、いまの図面の下に敷きます。</p>
        {hist.current.dirty && <div class="notice notice--warning" role="note">配管に戻して開くと、いまの図面は閉じます。保存していない変更は消えます。</div>}
      </Dialog>

      <ImportDialog open={!!imp} kind={imp?.kind ?? 'DXF'} fileName={imp?.name ?? ''} report={imp?.report ?? null} units={imp?.units ?? 'auto'}
        onUnits={(u) => imp && runImport(imp.name, imp.kind, imp.bytes, u)}
        onPdf={(c) => imp?.report.pdf && void runPdfImport(imp.name, imp.bytes, c.scale ?? imp.report.pdf.scale, c.page ?? imp.report.pdf.page)} onCancel={() => setImp(null)} onConfirm={confirmImport} />

      <PrintDialog open={dlgPrint} doc={doc} onClose={() => setDlgPrint(false)}
        window={printWin}
        onSheet={(change) => { try { commit('図面の設定', setSheet(doc, doc.sheets[0]!.id, change)); } catch (err) { toast('danger', (err as Error).message); } }}
        onPickWindow={() => { setDlgPrint(false); setMode3d(false); setPts([]); setPrintPick([]); setCmdError(null); setTimeout(() => canvasRef.current?.focus(), 0); }}
        onClearWindow={() => setPrintWin(null)}
        onPrint={(pages) => printPages(pages)}
        onSaveSvg={(svg) => { download(`${fileBase}_印刷.svg`, svg, 'image/svg+xml'); toast('success', `SVG で保存しました（${fileBase}_印刷.svg）`); }} />

      <Dialog open={!!draft} title="前回の続きがあります" onClose={() => { setDraft(null); void clearDraft(); }} footer={
        <>
          <Button onClick={() => { setDraft(null); void clearDraft(); }}>捨てる</Button>
          <Button variant="primary" onClick={restoreDraft}>続きから戻す</Button>
        </>
      }>
        {draft && <p>「{draft.name}」の保存していない変更が、{new Date(draft.savedAt).toLocaleString('ja-JP')} に自動で残されています。戻しますか？</p>}
        <p class="panel-note">自動保存は、このパソコンのブラウザの中だけに置いています（どこにも送っていません）。</p>
      </Dialog>
    </div>
  );
}
