import type { CadmixDocument, Vec2 } from './types';
import { distToSegment } from './geom';

/** クリックした場所に一番近い部材の id（tol mm より遠ければ null）。継手は管より先に選ぶ */
export function pickElement(doc: CadmixDocument, p: Vec2, tol: number): string | null {
  let best: { id: string; d: number } | null = null;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'fitting') continue;
    const d = Math.hypot(p.x - e.at.x, p.y - e.at.y);
    if (d <= tol * 0.5 && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return best.id;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment') continue;
    const d = distToSegment(p, e.start, e.end);
    if (d <= tol && (!best || d < best.d)) best = { id: e.id, d };
  }
  return best?.id ?? null;
}
