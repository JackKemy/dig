import type { CadmixDocument } from './types';
import { dist3, samePoint3 } from './geom';
import { TOL } from './catalog';
import { entityProblem } from './entities';

/**
 * 図面の中身の確認（architecture.md 2-1 の決まり）。保存・読み込みの前に必ず通す。
 * 問題があれば、やさしい日本語の文の一覧を返す。問題がなければ空。
 * ※管径の違い（異径）はここでは問題にしない（check.connections で知らせる）
 */
export function validateDocument(d: CadmixDocument): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const dup = (id: string) => { if (ids.has(id)) out.push(`id が重複しています：${id}`); ids.add(id); };
  for (const x of [...d.levels, ...d.sheets, ...d.layers, ...d.systems]) dup(x.id);
  const layerIds = new Set(d.layers.map((l) => l.id));
  const sheetIds = new Set(d.sheets.map((s) => s.id));
  const sysIds = new Set(d.systems.map((s) => s.id));
  for (const s of d.systems) if (!layerIds.has(s.layerId)) out.push(`系統「${s.name}」のレイヤーがありません`);

  for (const [key, e] of Object.entries(d.mep)) {
    if (key !== e.id) out.push(`部材の id が合っていません：${key}`);
    dup(e.id);
    if (!sysIds.has(e.systemId)) out.push(`部材 ${e.id} の系統がありません`);
    if (!sheetIds.has(e.sheetId)) out.push(`部材 ${e.id} の図面がありません`);
    for (const pid of e.portIds) {
      const p = d.ports[pid];
      if (!p) out.push(`部材 ${e.id} の接続口 ${pid} がありません`);
      else if (p.ownerId !== e.id) out.push(`接続口 ${pid} の持ち主が合っていません`);
    }
    if (e.kind === 'segment') {
      if (dist3(e.start, e.end) <= TOL) out.push(`管 ${e.id} の長さが0です`);
      const [p0, p1] = e.portIds.map((id) => d.ports[id]);
      if (p0 && !samePoint3(p0.at, e.start)) out.push(`管 ${e.id} の始まりの接続口の位置がずれています`);
      if (p1 && !samePoint3(p1.at, e.end)) out.push(`管 ${e.id} の終わりの接続口の位置がずれています`);
    }
  }

  for (const [key, e] of Object.entries(d.entities)) {
    if (key !== e.id) out.push(`図形の id が合っていません：${key}`);
    dup(e.id);
    if (!layerIds.has(e.layerId)) out.push(`図形 ${e.id} のレイヤーがありません`);
    if (!sheetIds.has(e.sheetId)) out.push(`図形 ${e.id} の図面がありません`);
    const bad = entityProblem(e);
    if (bad) out.push(`図形 ${e.id}：${bad}`);
  }

  for (const [key, p] of Object.entries(d.ports)) {
    if (key !== p.id) out.push(`接続口の id が合っていません：${key}`);
    if (!d.mep[p.ownerId]) out.push(`接続口 ${p.id} の持ち主（部材）がありません`);
    if (p.connectedTo === undefined) continue;
    const q = d.ports[p.connectedTo];
    if (!q) { out.push(`接続口 ${p.id} のつながり先がありません`); continue; }
    if (q.connectedTo !== p.id) out.push(`接続口 ${p.id} のつながりが片方だけです`);
    if (!samePoint3(p.at, q.at)) out.push(`接続口 ${p.id} とつながり先の位置がずれています`);
    const a = d.mep[p.ownerId], b = d.mep[q.ownerId];
    if (a && b && a.systemId !== b.systemId) out.push(`違う系統の部材がつながっています（${p.id}）`);
  }
  // 相手の CAD の情報：形と、図形ならレイヤー。持ち主の図形が消えたおまけ情報は、書き出さないだけで問題にしない
  for (const f of d.foreign ?? []) {
    const okCodes = Array.isArray(f?.codes) && f.codes.every((c) => Array.isArray(c) && c.length === 2 && Number.isInteger(c[0]) && typeof c[1] === 'string');
    if (!f || f.source !== 'dxf' || typeof f.type !== 'string' || !okCodes || (f.kind !== 'entity' && f.kind !== 'xdata') || (f.kind === 'xdata' && typeof f.ownerId !== 'string')) { out.push('相手の CAD の情報の形が違います'); continue; }
    if (f.kind === 'entity' && !layerIds.has(f.layerId)) out.push(`相手の CAD の図形（${f.type}）のレイヤーがありません`);
  }
  return out;
}
