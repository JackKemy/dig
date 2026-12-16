import type { CadmixDocument, Layer } from './types';
import { newId } from './ids';
import { Draft } from './draft';

export function addLayer(doc: CadmixDocument, name: string, opts: Partial<Omit<Layer, 'id' | 'name'>> = {}): { doc: CadmixDocument; id: string } {
  const n = name.trim();
  if (!n) throw new Error('レイヤーの名前を入れてください');
  if (doc.layers.some((l) => l.name === n)) throw new Error(`同じ名前のレイヤーがもうあります：${n}`);
  const d = new Draft(doc);
  const layer: Layer = { id: newId(), name: n, color: 7, lineType: 'CONTINUOUS', visible: true, locked: false, ...opts };
  d.addLayer(layer);
  return { doc: d.done(false), id: layer.id };
}

export function setLayer(doc: CadmixDocument, id: string, change: Partial<Pick<Layer, 'visible' | 'locked' | 'color' | 'name'>>): CadmixDocument {
  if (change.name !== undefined && doc.layers.some((l) => l.id !== id && l.name === change.name)) throw new Error(`同じ名前のレイヤーがもうあります：${change.name}`);
  const d = new Draft(doc);
  const l = d.layer(id);
  if (!l) throw new Error('レイヤーがありません');
  Object.assign(l, change);
  return d.done(false);
}

/** 部材（配管）や図形が載っているレイヤー */
export function layerOf(doc: CadmixDocument, id: string): Layer | undefined {
  const e = doc.entities[id];
  if (e) return doc.layers.find((l) => l.id === e.layerId);
  const m = doc.mep[id];
  if (!m) return undefined;
  const sys = doc.systems.find((s) => s.id === m.systemId);
  return doc.layers.find((l) => l.id === sys?.layerId);
}

/** 選べる・動かせる（表示されていて、ロックされていない） */
export const isEditable = (doc: CadmixDocument, id: string) => { const l = layerOf(doc, id); return !!l && l.visible && !l.locked; };
