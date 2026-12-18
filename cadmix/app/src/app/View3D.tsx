// 3D 表示の画面（見るだけ。描く・直すは平面で行う）
// ドラッグか矢印キーで回す、ホイールか＋・−で寄る。全体表示（F）は fitRequest が増えた時に行う。
// 平面に戻るキー（Esc・V）は App のキーの受け手が受ける
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CadmixDocument } from '../core/types';
import { readColors } from '../render/draw';
import { drawScene3D } from '../render/draw3d';
import { boundsRadius, buildScene, fitCamera, orbit, sceneBounds, zoomCamera, type Camera3D, type Viewport } from '../render/view3d';

const DEG = Math.PI / 180;
const DRAG_RAD_PER_PX = 0.4 * DEG;
const KEY_YAW = 15 * DEG, KEY_PITCH = 10 * DEG, KEY_ZOOM = 1.25;
const EMPTY_BOUNDS = { minX: -1000, minY: -1000, minZ: 0, maxX: 20000, maxY: 12000, maxZ: 3000 }; // App の DEFAULT_AREA と同じ広さ

export function View3D({ doc, selection, fitRequest }: { doc: CadmixDocument; selection: Set<string>; fitRequest: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scene = useMemo(() => buildScene(doc), [doc]);
  const bounds = useMemo(() => sceneBounds(scene) ?? EMPTY_BOUNDS, [scene]);
  const empty = !scene.pipes.length && !scene.fittings.length && !scene.ducts.length && !scene.buildings.length && !scene.flat.length && !scene.underlay.length;
  const [cam, setCam] = useState<Camera3D>(() => fitCamera(bounds, { w: 1, h: 1 }));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const frame = useRef(0);

  // はじめに入ったら、キーで回せるように 3D の画面に入る
  useEffect(() => { ref.current?.focus(); }, []);
  // 全体表示（向きはそのまま、真ん中と距離だけ合わせる）
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setCam((c) => fitCamera(bounds, { w: 1, h: 1 }, c.yaw, c.pitch));
  }, [fitRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // 描く（続けて動かしても、画面の書きかえ 1 回につき 1 回だけ）
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const vp: Viewport = { w, h };
      c.dataset.drawn = String(drawScene3D(g, vp, readColors(c), scene, cam, selection));
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(draw);
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(draw); });
    ro.observe(c);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); };
  }, [scene, cam, selection]);

  const radius = boundsRadius(bounds);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    ref.current?.focus();
    ref.current?.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    setCam((c) => orbit(c, dx * DRAG_RAD_PER_PX, dy * DRAG_RAD_PER_PX));
  };
  const endDrag = (e: PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null; setDragging(false);
  };
  const onWheel = (e: WheelEvent) => { e.preventDefault(); setCam((c) => zoomCamera(c, Math.pow(1.0015, e.deltaY), radius)); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowLeft') setCam((c) => orbit(c, -KEY_YAW, 0));
    else if (k === 'ArrowRight') setCam((c) => orbit(c, KEY_YAW, 0));
    else if (k === 'ArrowUp') setCam((c) => orbit(c, 0, KEY_PITCH));
    else if (k === 'ArrowDown') setCam((c) => orbit(c, 0, -KEY_PITCH));
    else if (k === '+' || k === ';' || k === '=') setCam((c) => zoomCamera(c, 1 / KEY_ZOOM, radius));
    else if (k === '-') setCam((c) => zoomCamera(c, KEY_ZOOM, radius));
    else return;
    e.preventDefault();
  };

  const deg = (r: number) => Math.round(r / DEG);
  return (
    <>
      <canvas
        ref={ref}
        class="canvas3d"
        tabIndex={0}
        role="application"
        aria-label={`3D 表示（見るだけ）。ドラッグか矢印キーで回す、ホイールか＋−で寄る、F で全体、Esc か V で平面に戻る。今の向き ${deg(cam.yaw)}°、見下ろす角度 ${deg(cam.pitch)}°`}
        data-yaw={String(deg(cam.yaw))}
        data-pitch={String(deg(cam.pitch))}
        data-dist={String(Math.round(cam.dist))}
        data-dragging={dragging ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      />
      {empty && <div class="hint" role="note">3D で見せる物がまだありません。平面で配管を描くか、下図を読み込んでください。</div>}
    </>
  );
}
