// 排水の勾配と管底高。高さ z は管の中心（M1 からの決まり）、管底高＝中心−外径/2。
import type { CadmixDocument, PipeSegment, Vec2 } from './types';
import { DRAIN_MIN_SLOPE, OD_MM } from './catalog';
import { Draft } from './draft';
import { isRiser } from './pipe';

export type Outlet = { segmentId: string; end: 0 | 1 };

const od = (size: string) => OD_MM[size] ?? 0;
const planLen = (s: PipeSegment) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y);

/** 水平の長さあたりの高さの差（立て管は NaN） */
export const slopeOf = (s: PipeSegment) => (isRiser(s) ? NaN : Math.abs(s.end.z - s.start.z) / planLen(s));

/** 管の端（0＝始まり、1＝終わり）の管底高 */
export const invertAt = (s: PipeSegment, end: 0 | 1) => (end === 0 ? s.start.z : s.end.z) - od(s.size) / 2;

/** 勾配の書き方（1/100）。勾配が無ければ空 */
export function slopeText(s: PipeSegment): string {
  const k = slopeOf(s);
  return k > 1e-6 ? `1/${Math.round(1 / k)}` : '';
}

/** 管の横に書く文字（例：D 75A 1/100） */
export const pipeLabel = (s: PipeSegment, mark: string) => [mark, s.size, slopeText(s)].filter(Boolean).join(' ');

const isDrainLike = (doc: CadmixDocument, systemId: string) => {
  const k = doc.systems.find((x) => x.id === systemId)?.kind;
  return k === 'drain' || k === 'rain';
};

/** 点の近く（tol 以内）の、何もつながっていない排水・雨水の管の端 */
export function findOutlet(doc: CadmixDocument, p: Vec2, tol: number): Outlet | null {
  let best: (Outlet & { d: number }) | null = null;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment' || !isDrainLike(doc, e.systemId)) continue;
    e.portIds.forEach((pid, i) => {
      const q = doc.ports[pid]!;
      if (q.connectedTo) return;
      const d = Math.hypot(q.at.x - p.x, q.at.y - p.y);
      if (d <= tol && (!best || d < best.d)) best = { segmentId: e.id, end: i as 0 | 1, d };
    });
  }
  return best ? { segmentId: (best as Outlet).segmentId, end: (best as Outlet).end } : null;
}

/**
 * 出口（何もつながっていない管の端）の管底高から、つながり全体を上流へたどって勾配をつける。
 * 水平の管は「水平の長さ×勾配」ずつ上がる（勾配は管径ごとの表、opts.slope があればそれ）。
 * 立て管は長さと向きを保って動く。継手は入ってきた所の高さ（管の中心がそろう）。
 */
export function applySlope(doc: CadmixDocument, outlet: Outlet, invertMm: number, opts: { slope?: number } = {}): { doc: CadmixDocument; count: number } {
  const seg0 = doc.mep[outlet.segmentId];
  if (!seg0 || seg0.kind !== 'segment') throw new Error('管が見つかりません');
  if (!isDrainLike(doc, seg0.systemId)) throw new Error('勾配は排水・雨水の管につけます');
  const outPort = seg0.portIds[outlet.end];
  if (doc.ports[outPort]!.connectedTo) throw new Error('出口は、何もつながっていない管の端を選んでください');

  const d = new Draft(doc);
  const visited = new Set<string>();
  let count = 0;
  // 深さ優先で、[部材, 入ってきた接続口, その高さ（中心）] を順に処理する
  const stack: [string, string, number][] = [[seg0.id, outPort, invertMm + od(seg0.size) / 2]];
  while (stack.length) {
    const [id, entry, z] = stack.pop()!;
    if (visited.has(id)) throw new Error('配管が輪になっているので、勾配をつけられません');
    visited.add(id);
    const orig = doc.mep[id]!;
    const e = d.mep(id)!;
    const zAt = new Map<string, number>();
    if (e.kind === 'segment' && orig.kind === 'segment') {
      const entryIsStart = orig.portIds[0] === entry;
      const other = entryIsStart ? orig.portIds[1] : orig.portIds[0];
      const zo = isRiser(orig)
        ? z + ((entryIsStart ? orig.end.z : orig.start.z) - (entryIsStart ? orig.start.z : orig.end.z))
        : z + (opts.slope ?? DRAIN_MIN_SLOPE[orig.size] ?? 1 / 100) * planLen(orig);
      if (entryIsStart) { e.start.z = z; e.end.z = zo; } else { e.end.z = z; e.start.z = zo; }
      zAt.set(entry, z); zAt.set(other, zo);
      count++;
    } else if (e.kind === 'fitting') {
      e.at.z = z;
      for (const pid of e.portIds) zAt.set(pid, z);
    }
    for (const pid of orig.portIds) {
      d.port(pid)!.at.z = zAt.get(pid)!;
      if (pid === entry) continue;
      const to = doc.ports[pid]!.connectedTo;
      if (!to) continue;
      d.port(to)!.at.z = zAt.get(pid)!;
      stack.push([doc.ports[to]!.ownerId, to, zAt.get(pid)!]);
    }
  }
  return { doc: d.done(), count };
}
