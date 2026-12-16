// つながりの確認：開いた端・管径の食い違い・勾配（無い・緩い・逆）を一覧にする。図面は変えない。
import type { CadmixDocument, PipeSegment } from './types';
import { DRAIN_MIN_SLOPE, OD_MM, SIZES, TOL } from './catalog';
import { samePoint3 } from './geom';
import { connectedRun, isRiser } from './pipe';
import { slopeOf, slopeText } from './slope';

export type CheckItem = { id: string; level: 'danger' | 'warning' | 'info'; title: string; detail: string; targetId: string };

/** 2つの管径を太い順に（文が毎回同じになるように） */
const bigFirst = (a: string, b: string) => {
  const r = (s: string) => SIZES.indexOf(s as (typeof SIZES)[number]);
  return r(a) >= r(b) ? `${a} と ${b}` : `${b} と ${a}`;
};
const fl = (z: number) => `FL${z >= 0 ? '+' : '−'}${Math.abs(Math.round(z * 10) / 10)}`;

export function checkConnections(doc: CadmixDocument): CheckItem[] {
  const out: CheckItem[] = [];
  const sysOf = (systemId: string) => doc.systems.find((s) => s.id === systemId)!;
  const drainLike = (systemId: string) => ['drain', 'rain'].includes(sysOf(systemId).kind);

  // 重要：つながっているのに管径・位置が合わない（1組につき1回）
  for (const p of Object.values(doc.ports)) {
    const to = p.connectedTo;
    if (!to || p.id > to) continue;
    const q = doc.ports[to];
    if (!q) continue;
    const a = doc.mep[p.ownerId], b = doc.mep[q.ownerId];
    if (!a || !b) continue;
    if (!samePoint3(p.at, q.at)) {
      out.push({ id: `pos:${p.id}`, level: 'danger', title: '接続口の位置がずれています', detail: `(${Math.round(p.at.x)}, ${Math.round(p.at.y)}) 付近`, targetId: a.id });
    }
    if (a.kind === 'segment' && b.kind === 'segment' && a.size !== b.size) {
      out.push({ id: `size:${p.id}`, level: 'danger', title: `管径が違うまま、じかにつながっています（${bigFirst(a.size, b.size)}）`, detail: 'レジューサを入れてください（管径を選び直すと自動で入ります）', targetId: a.id });
    } else if (p.size !== q.size) {
      const fit = a.kind === 'fitting' ? a : b;
      out.push({ id: `size:${p.id}`, level: 'danger', title: `継手の口と管の管径が違います（${bigFirst(p.size, q.size)}）`, detail: '管径を選び直すと、継手が合わせて変わります', targetId: fit.id });
    }
  }

  // 系統ごとのつながり（かたまり）に分けて、開いた端と勾配を調べる
  const seen = new Set<string>();
  for (const start of Object.values(doc.mep)) {
    if (seen.has(start.id)) continue;
    const run = connectedRun(doc, start.id);
    for (const id of run) seen.add(id);
    const free = [...run].flatMap((id) => doc.mep[id]!.portIds.filter((pid) => !doc.ports[pid]!.connectedTo).map((pid) => ({ id, pid })));
    const drain = drainLike(start.systemId);
    const invert = (f: { id: string; pid: string }) => doc.ports[f.pid]!.at.z - (OD_MM[doc.ports[f.pid]!.size] ?? 0) / 2;
    const outlet = drain ? free.filter((f) => doc.mep[f.id]!.kind === 'segment').sort((a, b) => invert(a) - invert(b))[0] : undefined;
    for (const f of free) {
      const at = doc.ports[f.pid]!.at;
      const isOutlet = f === outlet;
      const isFit = doc.mep[f.id]!.kind === 'fitting';
      out.push({
        id: `free:${f.pid}`, level: 'info',
        title: isOutlet ? `${sysOf(start.systemId).name}の出口（いちばん低い端）` : isFit ? 'つながっていない継手の口' : 'つながっていない管の端',
        detail: `(${Math.round(at.x)}, ${Math.round(at.y)})・管底 ${fl(invert(f))}`, targetId: f.id,
      });
    }
    if (!drain) continue;

    // 出口から上流へたどり、逆勾配を見つける
    const reverse = new Set<string>();
    if (outlet) {
      const stack: [string, string][] = [[outlet.id, outlet.pid]];
      const visited = new Set<string>();
      while (stack.length) {
        const [id, entry] = stack.pop()!;
        if (visited.has(id)) continue;
        visited.add(id);
        const e = doc.mep[id]!;
        if (e.kind === 'segment' && !isRiser(e)) {
          const entryIsStart = e.portIds[0] === entry;
          const zIn = entryIsStart ? e.start.z : e.end.z, zOut = entryIsStart ? e.end.z : e.start.z;
          if (zOut < zIn - TOL) reverse.add(id);
        }
        for (const pid of e.portIds) {
          const to = doc.ports[pid]!.connectedTo;
          if (pid !== entry && to) stack.push([doc.ports[to]!.ownerId, to]);
        }
      }
    }
    for (const id of run) {
      const s = doc.mep[id]!;
      if (s.kind !== 'segment' || isRiser(s)) continue;
      const seg = s as PipeSegment;
      const name = sysOf(seg.systemId).name;
      if (reverse.has(id)) {
        out.push({ id: `rev:${id}`, level: 'warning', title: '逆勾配です（上流の方が低くなっています）', detail: `${name} ${seg.size}`, targetId: id });
        continue;
      }
      const k = slopeOf(seg), min = DRAIN_MIN_SLOPE[seg.size] ?? 1 / 100;
      if (k <= 1e-6) out.push({ id: `flat:${id}`, level: 'warning', title: `${name}の横管に勾配がありません`, detail: `${seg.size}・勾配の道具（G）で出口から勾配をつけられます`, targetId: id });
      else if (k < min - 1e-9) out.push({ id: `gentle:${id}`, level: 'warning', title: `勾配が緩すぎます（${slopeText(seg)}、${seg.size} は 1/${Math.round(1 / min)} 以上）`, detail: name, targetId: id });
    }
  }
  const rank = { danger: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
