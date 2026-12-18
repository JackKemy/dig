import type { CadmixDocument, DuctElement, Entity, MepElement, Vec2, Vec3 } from './types';
import { rotatePoint } from './geom';
import { newId } from './ids';
import { isEditable, layerOf } from './layers';
import { connectedRun } from './pipe';
import { entitySegments } from './entities';
import { Draft } from './draft';

/**
 * 動かす・複写・回転の対象：配管はつながり全体に広げる（一部だけ動かすとつながりが切れるため）。
 * ダクトは同じ道のり（runId）のダクトとエルボ全部に広げる。ロックは除く
 */
export function expandSelection(doc: CadmixDocument, ids: string[]): { ent: string[]; mep: string[]; duct: string[] } {
  const ent = ids.filter((id) => doc.entities[id] && isEditable(doc, id));
  const mep = new Set<string>();
  for (const id of ids) if (doc.mep[id]) for (const r of connectedRun(doc, id)) mep.add(r);
  const runs = new Set(ids.map((id) => doc.ducts?.[id]?.runId).filter((r): r is string => !!r));
  const duct = runs.size ? Object.values(doc.ducts!).filter((e) => runs.has(e.runId) && isEditable(doc, e.id)).map((e) => e.id) : [];
  return { ent, mep: [...mep].filter((id) => isEditable(doc, id)), duct };
}

/** ダクト1つの点を f で写す（高さはそのまま） */
function xfDuct(e: DuctElement, f: Xf): void {
  const g = (p: Vec3): Vec3 => ({ ...f(p), z: p.z });
  if (e.kind === 'duct') { e.start = g(e.start); e.end = g(e.end); } else e.at = g(e.at);
}

/**
 * 消す。管は接続口ごと消し、相手の接続口のつながりを外す。
 * つながりが1つも無くなった継手も消す（ひとりぼっちの継手を残さない）。ロックしたレイヤーの物は消さない。
 */
export function deleteElements(doc: CadmixDocument, ids: string[]): { doc: CadmixDocument; count: number } {
  const d = new Draft(doc);
  const out = d.doc;
  let count = 0;
  const touchedFits = new Set<string>();
  const removeMep = (id: string) => {
    const e = out.mep[id];
    if (!e) return;
    for (const pid of e.portIds) {
      const to = out.ports[pid]?.connectedTo;
      if (to && out.ports[to]) { delete d.port(to)!.connectedTo; touchedFits.add(out.ports[to]!.ownerId); }
      d.delPort(pid);
    }
    d.delMep(id);
    count++;
  };
  for (const id of ids) {
    if (layerOf(doc, id)?.locked) continue;
    if (out.entities[id]) { d.delEnt(id); count++; } else removeMep(id);
  }
  for (const fid of touchedFits) {
    const e = out.mep[fid];
    if (e?.kind === 'fitting' && e.portIds.every((pid) => !out.ports[pid]?.connectedTo)) {
      for (const pid of e.portIds) d.delPort(pid);
      d.delMep(e.id);
    }
  }
  return { doc: count ? d.done() : doc, count };
}

type Xf = (p: Vec2) => Vec2;

function xfEntity(e: Entity, f: Xf, ang: number): void {
  switch (e.kind) {
    case 'line': case 'dim': e.a = f(e.a); e.b = f(e.b); break;
    case 'circle': e.c = f(e.c); break;
    case 'arc': e.c = f(e.c); e.start += ang; e.end += ang; break;
    case 'polyline': e.pts = e.pts.map(f); break;
    case 'text': e.at = f(e.at); e.angle += ang; break;
    case 'adim': e.c = f(e.c); e.a = f(e.a); e.b = f(e.b); break;
    case 'rdim': e.c = f(e.c); e.angle += ang; break;
  }
}
const f3 = (f: Xf) => <T extends { x: number; y: number; z: number }>(p: T): T => ({ ...p, ...f(p) });
function xfMep(d: Draft, e: MepElement, f: Xf): void {
  const g = f3(f);
  if (e.kind === 'segment') { e.start = g(e.start); e.end = g(e.end); } else e.at = g(e.at);
  for (const pid of e.portIds) { const p = d.port(pid)!; p.at = g(p.at); }
}

function transform(doc: CadmixDocument, ids: string[], f: Xf, ang: number): CadmixDocument {
  const sel = expandSelection(doc, ids);
  const d = new Draft(doc);
  for (const id of sel.ent) xfEntity(d.ent(id)!, f, ang);
  for (const id of sel.mep) xfMep(d, d.mep(id)!, f);
  const out = d.done();
  if (sel.duct.length) {
    const ducts = { ...out.ducts! };
    for (const id of sel.duct) { const e = structuredClone(ducts[id]!); xfDuct(e, f); ducts[id] = e; }
    out.ducts = ducts;
  }
  return out;
}

export const moveElements = (doc: CadmixDocument, ids: string[], d: Vec2) =>
  transform(doc, ids, (p) => ({ x: p.x + d.x, y: p.y + d.y }), 0);

export const rotateElements = (doc: CadmixDocument, ids: string[], center: Vec2, ang: number) =>
  transform(doc, ids, (p) => rotatePoint({ x: p.x, y: p.y }, center, ang), ang);

/** 複写。新しい id を振り直し、複写した物どうしのつながりは保つ。返す ids は新しい物 */
export function copyElements(doc: CadmixDocument, ids: string[], d: Vec2): { doc: CadmixDocument; ids: string[] } {
  const sel = expandSelection(doc, ids);
  const dr = new Draft(doc);
  const f: Xf = (p) => ({ x: p.x + d.x, y: p.y + d.y });
  const newIds: string[] = [];
  for (const id of sel.ent) {
    const e = structuredClone(doc.entities[id]!);
    e.id = newId();
    xfEntity(e, f, 0);
    dr.addEnt(e);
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
      dr.addPort(p);
    }
    dr.addMep(e);
    xfMep(dr, e, f);
    newIds.push(e.id);
  }
  const out = dr.done();
  if (sel.duct.length) {
    // ダクトは道のりごとに新しい runId。エルボのつながる先も新しい id に付けかえる
    const ducts = { ...out.ducts! };
    const dMap = new Map(sel.duct.map((id) => [id, newId()]));
    const runMap = new Map<string, string>();
    for (const id of sel.duct) {
      const e = structuredClone(doc.ducts![id]!);
      e.id = dMap.get(id)!;
      if (!runMap.has(e.runId)) runMap.set(e.runId, newId());
      e.runId = runMap.get(e.runId)!;
      if (e.kind === 'ductElbow') e.segIds = e.segIds.map((s) => dMap.get(s) ?? s) as [string, string];
      xfDuct(e, f);
      ducts[e.id] = e;
      newIds.push(e.id);
    }
    out.ducts = ducts;
  }
  return { doc: out, ids: newIds };
}

/** 動かす・複写・回転の途中に見せる「影」の線（つながり全体に広げた後の形） */
export function previewSegments(doc: CadmixDocument, ids: string[]): [Vec2, Vec2][] {
  const sel = expandSelection(doc, ids);
  const out: [Vec2, Vec2][] = [];
  for (const id of sel.ent) out.push(...entitySegments(doc.entities[id]!));
  for (const id of sel.mep) { const e = doc.mep[id]!; if (e.kind === 'segment') out.push([e.start, e.end]); }
  for (const id of sel.duct) { const e = doc.ducts![id]!; if (e.kind === 'duct') out.push([e.start, e.end]); }
  return out;
}
