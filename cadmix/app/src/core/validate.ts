import type { CadmixDocument } from './types';
import { dist3, samePoint3 } from './geom';
import { TOL } from './catalog';
import { entityProblem } from './entities';
import { orderProblems } from './order';
import { ductProblems } from './duct';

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
  out.push(...foreignProblems(d.foreign, layerIds));
  out.push(...orderProblems(d.order));
  out.push(...ductProblems(d));
  return out;
}

// 繰り返しの組（(?:...{4})*）を使う形は、長い文字（約 800 万字＝6 MB の画像）でブラウザの呼び出しの深さを超えて止まるので、
// 長さが 4 の倍数か・使える文字か・= は最後の 2 つまでか、を別々に見る
const BASE64 = { test: (s: string) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s) };
const isInt = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const JWW_CLASSES = new Set(['CDataTen', 'CDataSolid', 'CDataMoji']);

/**
 * 相手の CAD の情報（foreign）の確認。.cadmix は人の手で書きかえられることもあるので、形を細かく見る。
 * 持ち主の図形が消えたおまけ情報は、書き出さないだけで問題にしない
 */
function foreignProblems(foreign: unknown, layerIds: Set<string>): string[] {
  if (foreign === undefined) return [];
  if (!Array.isArray(foreign)) return ['相手の CAD の情報の形が違います（一覧になっていません）'];
  const out: string[] = [];
  const shape = '相手の CAD の情報の形が違います';
  for (const f of foreign as Record<string, unknown>[]) {
    if (!f || typeof f !== 'object' || typeof f.type !== 'string' || !f.type) { out.push(shape); continue; }
    const type = f.type;
    if (f.source === 'dxf') {
      const codes = f.codes;
      const okCodes = Array.isArray(codes) && codes.every((c) => Array.isArray(c) && c.length === 2 && typeof c[0] === 'number' && typeof c[1] === 'string');
      if (!okCodes || (f.kind !== 'entity' && f.kind !== 'xdata') || (f.kind === 'xdata' && typeof f.ownerId !== 'string') || (f.kind === 'entity' && typeof f.layerId !== 'string')) { out.push(shape); continue; }
      // 0 は次の図形の始まり、1072 から上は DXF に無い。改行が入ると、書いた時に組がずれる
      const badCode = (codes as [number, string][]).find(([c]) => !isInt(c, 1, 1071));
      if (badCode) out.push(`相手の CAD の情報（${type}）の組の番号がおかしいです（${badCode[0]}）`);
      if ((codes as [number, string][]).some(([, v]) => /[\r\n]/.test(v))) out.push(`相手の CAD の情報（${type}）の値に改行が入っています`);
    } else if (f.source === 'ifc') {
      const ok = f.kind === 'product' && /^IFC[A-Z0-9_]+$/.test(type) && typeof f.layerId === 'string' && typeof f.schema === 'string' && /^IFC[A-Z0-9_]+$/.test(f.schema)
        && typeof f.file === 'string' && isInt(f.root, 1, Number.MAX_SAFE_INTEGER) && typeof f.step === 'string';
      const v3 = (v: unknown) => !!v && typeof v === 'object' && ['x', 'y', 'z'].every((key) => Number.isFinite((v as Record<string, unknown>)[key]));
      const box = f.box as Record<string, unknown> | undefined;
      const okBox = box === undefined || (!!box && typeof box === 'object' && ['o', 'x', 'y', 'z', 'min', 'max'].every((key) => v3(box[key])));
      if (!ok || !okBox || (f.name !== undefined && typeof f.name !== 'string')) { out.push(shape); continue; }
      if (!new RegExp(`(?:^|[;\\s])#${f.root as number}\\s*=`).test(f.step as string)) out.push(`相手の CAD の情報（${type}）の中身に、元の物（#${f.root as number}）がありません`);
    } else if (f.source === 'jww') {
      const a = f.attrs as Record<string, unknown> | null;
      const images = f.images;
      const okImages = images === undefined || (Array.isArray(images) && images.every((x) => x && typeof x.name === 'string' && typeof x.data === 'string' && BASE64.test(x.data)));
      const ok = f.kind === 'record' && typeof f.layerId === 'string' && JWW_CLASSES.has(f.cls as string) && typeof f.data === 'string' && BASE64.test(f.data)
        && typeof f.scale === 'number' && Number.isFinite(f.scale) && f.scale > 0 && okImages
        && !!a && typeof a === 'object' && isInt(a.group, 0, 0xffffffff) && isInt(a.style, 0, 0xff) && isInt(a.color, 0, 0xffff) && isInt(a.width, 0, 0xffff) && isInt(a.flag, 0, 0xffff);
      if (!ok) { out.push(shape); continue; }
    } else { out.push(shape); continue; }
    if (f.kind !== 'xdata' && !layerIds.has(f.layerId as string)) out.push(`相手の CAD の図形（${type}）のレイヤーがありません`);
  }
  return out;
}
