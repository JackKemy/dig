import type { CadmixDocument, SystemKind } from './types';
import { FITTING_NAMES, SIZES, SYSTEM_DEFS } from './catalog';
import { dist3 } from './geom';

export type TakeoffRow = { system?: string; kind: string; size: string; material: string; qty: number; unit: 'm' | '個' };

/**
 * 材料を拾う。直管は管径・材質ごとに長さ（m・小数2桁）、継手は種類・管径・材質ごとに個数。
 * 長さは管の中心線どうしの長さ（立て管も入る。継手の差し込み分は引かない）。差し引きの決まりは後で会社に合わせる。
 * bySystem：系統ごとに分ける（給水・給湯・排水・通気・雨水の順）
 */
export function computeTakeoff(doc: CadmixDocument, opts: { bySystem?: boolean } = {}): TakeoffRow[] {
  const kinds = Object.keys(SYSTEM_DEFS) as SystemKind[];
  const sysKind = (id: string) => doc.systems.find((s) => s.id === id)?.kind ?? 'drain';
  const groups = opts.bySystem ? kinds.map((k) => [k]) : [kinds];
  return groups.flatMap((ks) => {
    const rows = takeoffOf(doc, (systemId) => ks.includes(sysKind(systemId)));
    return opts.bySystem ? rows.map((r) => ({ system: SYSTEM_DEFS[ks[0]!].name, ...r })) : rows;
  });
}

function takeoffOf(doc: CadmixDocument, use: (systemId: string) => boolean): TakeoffRow[] {
  const pipes = new Map<string, number>();
  const fittings = new Map<string, number>();
  for (const e of Object.values(doc.mep)) {
    if (!use(e.systemId)) continue;
    if (e.kind === 'segment') {
      const k = `${e.size}\t${e.material}`;
      pipes.set(k, (pipes.get(k) ?? 0) + dist3(e.start, e.end));
    } else {
      const k = `${e.type}\t${e.sizes.join('×')}\t${e.material}`;
      fittings.set(k, (fittings.get(k) ?? 0) + 1);
    }
  }
  const sizeOrder = (s: string) => SIZES.indexOf(s.split('×')[0] as (typeof SIZES)[number]);
  const rows: TakeoffRow[] = [];
  for (const [k, mm] of pipes) {
    const [size, material] = k.split('\t') as [string, string];
    rows.push({ kind: '直管', size, material, qty: Math.round(mm / 10) / 100, unit: 'm' });
  }
  rows.sort((a, b) => sizeOrder(a.size) - sizeOrder(b.size) || a.material.localeCompare(b.material));
  const fitRows: TakeoffRow[] = [];
  for (const [k, n] of fittings) {
    const [type, size, material] = k.split('\t') as [keyof typeof FITTING_NAMES, string, string];
    fitRows.push({ kind: FITTING_NAMES[type], size, material, qty: n, unit: '個' });
  }
  const typeOrder = Object.values(FITTING_NAMES) as string[];
  fitRows.sort((a, b) => typeOrder.indexOf(a.kind) - typeOrder.indexOf(b.kind) || sizeOrder(a.size) - sizeOrder(b.size));
  return [...rows, ...fitRows];
}
