import type { Vec2 } from '../core/types';

/** 画面の見え方。scale は「1mm が何px か」、ox/oy は図面の原点が画面のどこにあるか */
export type View = { scale: number; ox: number; oy: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export const MIN_SCALE = 0.001;
export const MAX_SCALE = 20;

export const worldToScreen = (v: View, p: Vec2): Vec2 => ({ x: v.ox + p.x * v.scale, y: v.oy - p.y * v.scale });
export const screenToWorld = (v: View, p: Vec2): Vec2 => ({ x: (p.x - v.ox) / v.scale, y: (v.oy - p.y) / v.scale });

/** カーソルの位置を中心に拡大・縮小する */
export function zoomAt(v: View, at: Vec2, factor: number): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
  const w = screenToWorld(v, at);
  return { scale, ox: at.x - w.x * scale, oy: at.y + w.y * scale };
}

/** 範囲全体が画面に収まるようにする（まわりに 8% のすき間） */
export function fitView(b: Bounds, width: number, height: number): View {
  const w = Math.max(b.maxX - b.minX, 1), h = Math.max(b.maxY - b.minY, 1);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(width / w, height / h) * 0.92));
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  return { scale, ox: width / 2 - cx * scale, oy: height / 2 + cy * scale };
}
