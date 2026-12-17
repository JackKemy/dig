// 下図の図形を図面に足す（DXF・PDF で同じ流れ）。元の図面は変えない。
// レイヤーは「前につける名前＋元のレイヤー名」。無ければロックして作る。形の問題がある図形は数えて飛ばす。
import type { CadmixDocument, Entity, ForeignCodes, ForeignItem, Layer } from '../core/types';
import { entityProblem } from '../core/entities';
import { Draft } from '../core/draft';
import { newId } from '../core/ids';

/** 図形（id・レイヤー・図面はまだ無い） */
export type UnderlayEntity = Entity extends infer T ? (T extends unknown ? Omit<T, 'id' | 'layerId' | 'sheetId'> : never) : never;
export type UnderlayItem = { layer: string; e: UnderlayEntity };

export function addUnderlay(doc: CadmixDocument, items: UnderlayItem[], opts: {
  prefix: string; layerProps?: (src: string) => Partial<Omit<Layer, 'id' | 'name'>>;
  /** 保管する相手の CAD の情報。xdata の index は items の何番目の図形の物か */
  foreign?: { entities: { layer: string; type: string; codes: ForeignCodes }[]; xdata: { index: number; app: string; codes: ForeignCodes }[] };
}): { doc: CadmixDocument; added: number; layers: string[]; skipped: Record<string, number> } {
  const d = new Draft(doc);
  const out = d.doc;
  const layerIds = new Map<string, string>();
  const created: string[] = [];
  const skipped: Record<string, number> = {};
  const layerFor = (src: string) => {
    let id = layerIds.get(src);
    if (id) return id;
    const name = opts.prefix + src;
    const exist = out.layers.find((l) => l.name === name);
    if (exist) id = exist.id;
    else {
      const layer: Layer = { id: newId(), name, color: 7, lineType: 'CONTINUOUS', visible: true, locked: true, ...opts.layerProps?.(src) };
      d.addLayer(layer);
      created.push(name);
      id = layer.id;
    }
    layerIds.set(src, id);
    return id;
  };
  const sheetId = out.sheets[0]!.id;
  let added = 0;
  const idOf: (string | undefined)[] = [];
  for (const { layer, e } of items) {
    const ent = { ...e, id: newId(), layerId: '', sheetId } as Entity;
    if (entityProblem(ent)) { skipped['長さ0などの形'] = (skipped['長さ0などの形'] ?? 0) + 1; idOf.push(undefined); continue; }
    ent.layerId = layerFor(layer);
    d.addEnt(ent);
    idOf.push(ent.id);
    added++;
  }
  if (opts.foreign) {
    const kept: ForeignItem[] = opts.foreign.entities.map((f) => ({ source: 'dxf', kind: 'entity', type: f.type, layerId: layerFor(f.layer), codes: f.codes }));
    for (const x of opts.foreign.xdata) {
      const ownerId = idOf[x.index];
      if (ownerId) kept.push({ source: 'dxf', kind: 'xdata', type: x.app, ownerId, codes: x.codes });
    }
    d.addForeign(kept);
  }
  return { doc: d.done(), added, layers: created, skipped };
}
