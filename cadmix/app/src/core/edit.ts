import type { CadmixDocument, Entity, MepElement, Vec2 } from './types';
import { rotatePoint } from './geom';
import { newId } from './ids';
import { isEditable, layerOf } from './layers';
import { connectedRun } from './pipe';
import { entitySegments } from './entities';

const touch = (d: CadmixDocument) => { d.project.updatedAt = new Date().toISOString(); };

/** 動かす・複写・回転の対象：配管はつながり全体に広げる（一部だけ動かすとつながりが切れるため）。ロックは除く */
export function expandSelection(doc: CadmixDocument, ids: string[]): { ent: string[]; mep: string[] } {
  const ent = ids.filter((id) => doc.entities[id] && isEditable(doc, id));
  const mep = new Set<string>();
  for (const id of ids) if (doc.mep[id]) for (const r of connectedRun(doc, id)) mep.add(r);
  return { ent, mep: [...mep].filter((id) => isEditable(doc, id)) };
}

/**
 * 消す。管は接続口ごと消し、相手の接続口のつながりを外す。
 * つながりが1つも無くなった継手も消す（ひとりぼっちの継手を残さない）。ロックしたレイヤーの物は消さない。
 */
export function deleteElements(doc: CadmixDocument, ids: string[]): { doc: CadmixDocument; count: number } {
  const out = structuredClone(doc);
  let count = 0;
  const removeMep = (id: string) => {
    const e = out.mep[id];
    if (!e) return;
    for (const pid of e.portIds) {
      const to = out.ports[pid]?.connectedTo;
      if (to && out.ports[to]) delete out.ports[to]!.connectedTo;
      delete out.ports[pid];
    }
    delete out.mep[id];
    count++;
  };
  for (const id of ids) {
    if (layerOf(doc, id)?.locked) continue;
    if (out.entities[id]) { delete out.entities[id]; count++; } else removeMep(id);
  }
  for (const e of Object.values(out.mep)) {
    if (e.kind === 'fitting' && e.portIds.every((pid) => !out.ports[pid]?.connectedTo)) {
      for (const pid of e.portIds) delete out.ports[pid];
      delete out.mep[e.id];
    }
  }
  if (count) touch(out);
  return { doc: out, count };
}

type Xf = (p: Vec2) => Vec2;

function xfEntity(e: Entity, f: Xf, ang: number): void {
  switch (e.kind) {
    case 'line': case 'dim': e.a = f(e.a); e.b = f(e.b); break;
    case 'circle': e.c = f(e.c); break;
    case 'arc': e.c = f(e.c); e.start += ang; e.end += ang; break;
    case 'polyline': e.pts = e.pts.map(f); break;
    case 'text': e.at = f(e.at); e.angle += ang; break;
  }
}
function xfMep(d: CadmixDocument, e: MepElement, f: Xf): void {
  const f3 = <T extends { x: number; y: number; z: number }>(p: T): T => ({ ...p, ...f(p) });
  if (e.kind === 'segment') { e.start = f3(e.start); e.end = f3(e.end); } else e.at = f3(e.at);
  for (const pid of e.portIds) { const p = d.ports[pid]!; p.at = f3(p.at); }
}

function transform(doc: CadmixDocument, ids: string[], f: Xf, ang: number): CadmixDocument {
  const sel = expandSelection(doc, ids);
  const out = structuredClone(doc);
  for (const id of sel.ent) xfEntity(out.entities[id]!, f, ang);
  for (const id of sel.mep) xfMep(out, out.mep[id]!, f);
  touch(out);
  return out;
}

export const moveElements = (doc: CadmixDocument, ids: string[], d: Vec2) =>
  transform(doc, ids, (p) => ({ x: p.x + d.x, y: p.y + d.y }), 0);

export const rotateElements = (doc: CadmixDocument, ids: string[], center: Vec2, ang: number) =>
  transform(doc, ids, (p) => rotatePoint({ x: p.x, y: p.y }, center, ang), ang);

/** 複写。新しい id を振り直し、複写した物どうしのつながりは保つ。返す ids は新しい物 */
export function copyElements(doc: CadmixDocument, ids: string[], d: Vec2): { doc: CadmixDocument; ids: string[] } {
  const sel = expandSelection(doc, ids);
  const out = structuredClone(doc);
  const f: Xf = (p) => ({ x: p.x + d.x, y: p.y + d.y });
  const newIds: string[] = [];
  for (const id of sel.ent) {
    const e = structuredClone(doc.entities[id]!);
    e.id = newId();
    xfEntity(e, f, 0);
    out.entities[e.id] = e;
    newIds.push(e.id);
  }
  const idMap = new Map<string, string>();
  for (const id of sel.mep) { idMap.set(id, newId()); for (const pid of doc.mep[id]!.portIds) idMap.set(pid, newId()); }
  for (const id of sel.mep) {
    const e = structuredClone(doc.mep[id]!);
    e.id = idMap.get(id)!;
    const oldPorts = e.portIds;
    e.portIds = oldPorts.map((pid) => idMap.get(pid)!) as typeof e.portIds;
    for (const pid of oldPorts) {
      const p = structuredClone(doc.ports[pid]!);
      p.id = idMap.get(pid)!;
      p.ownerId = e.id;
      p.connectedTo = p.connectedTo ? idMap.get(p.connectedTo) : undefined;
      if (p.connectedTo === undefined) delete p.connectedTo;
      out.ports[p.id] = p;
    }
    out.mep[e.id] = e;
    xfMep(out, e, f);
    newIds.push(e.id);
  }
  touch(out);
  return { doc: out, ids: newIds };
}

/** 動かす・複写・回転の途中に見せる「影」の線（つながり全体に広げた後の形） */
export function previewSegments(doc: CadmixDocument, ids: string[]): [Vec2, Vec2][] {
  const sel = expandSelection(doc, ids);
  const out: [Vec2, Vec2][] = [];
  for (const id of sel.ent) out.push(...entitySegments(doc.entities[id]!));
  for (const id of sel.mep) { const e = doc.mep[id]!; if (e.kind === 'segment') out.push([e.start, e.end]); }
  return out;
}
