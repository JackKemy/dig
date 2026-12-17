import type { CadmixDocument, Layer } from './types';
import { newId } from './ids';
import { Draft } from './draft';
import { LINE_TYPES } from './catalog';

export function addLayer(doc: CadmixDocument, name: string, opts: Partial<Omit<Layer, 'id' | 'name'>> = {}): { doc: CadmixDocument; id: string } {
  const n = name.trim();
  if (!n) throw new Error('レイヤーの名前を入れてください');
  if (doc.layers.some((l) => l.name === n)) throw new Error(`同じ名前のレイヤーがもうあります：${n}`);
  const d = new Draft(doc);
  const layer: Layer = { id: newId(), name: n, color: 7, lineType: 'CONTINUOUS', visible: true, locked: false, ...opts };
  d.addLayer(layer);
  return { doc: d.done(false), id: layer.id };
}

export function setLayer(doc: CadmixDocument, id: string, change: Partial<Pick<Layer, 'visible' | 'locked' | 'color' | 'name' | 'lineType'>>): CadmixDocument {
  const c = { ...change };
  if (c.name !== undefined) {
    c.name = c.name.trim();
    if (!c.name) throw new Error('レイヤーの名前を入れてください');
    if (doc.layers.some((l) => l.id !== id && l.name === c.name)) throw new Error(`同じ名前のレイヤーがもうあります：${c.name}`);
  }
  if (c.lineType !== undefined && !LINE_TYPES.some((t) => t.name === c.lineType)) throw new Error(`使えない線種です：${c.lineType}`);
  if (c.color !== undefined && !(Number.isInteger(c.color) && c.color >= 1 && c.color <= 255)) throw new Error('色の番号は 1〜255 にしてください');
  const d = new Draft(doc);
  const l = d.layer(id);
  if (!l) throw new Error('レイヤーがありません');
  Object.assign(l, c);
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
