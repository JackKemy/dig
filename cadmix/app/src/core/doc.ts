import type { CadmixDocument, PipeSystem, Layer, SystemKind } from './types';
import { SYSTEM_DEFS } from './catalog';
import { newId } from './ids';
import { validateDocument } from './validate';

/** 新しい図面：平面図1枚（1/50・A3）、系統5つとそのレイヤー、下図用レイヤー */
export function createDocument(name: string): CadmixDocument {
  const now = new Date().toISOString();
  const level = { id: newId(), name: '1FL', elevation: 0 };
  const layers: Layer[] = [
    { id: newId(), name: '下図', color: 8, lineType: 'CONTINUOUS', visible: true, locked: true },
    { id: newId(), name: '作図', color: 7, lineType: 'CONTINUOUS', visible: true, locked: false },
  ];
  const systems: PipeSystem[] = [];
  for (const kind of Object.keys(SYSTEM_DEFS) as SystemKind[]) {
    const def = SYSTEM_DEFS[kind];
    const layer: Layer = { id: newId(), name: def.name, color: def.aci, lineType: def.lineType, visible: true, locked: false };
    layers.push(layer);
    systems.push({ id: newId(), kind, name: def.name, layerId: layer.id });
  }
  return {
    format: 'cadmix',
    formatVersion: 2,
    id: newId(),
    project: { name, createdAt: now, updatedAt: now },
    levels: [level],
    sheets: [{ id: newId(), name: '1階 平面図', kind: 'plan', levelId: level.id, scale: 50, paper: 'A3' }],
    layers,
    systems,
    entities: {},
    mep: {},
    ports: {},
  };
}

export function serializeDocument(d: CadmixDocument): string {
  return JSON.stringify(d, null, 1);
}

/** .cadmix の文字列を読む。形が違う・中身が壊れている時は、理由つきで断る */
export function parseDocument(text: string): CadmixDocument {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('ファイルが壊れているか、形が違います'); }
  const d = raw as CadmixDocument;
  if (!d || typeof d !== 'object' || d.format !== 'cadmix') throw new Error('CAD MIX の図面ファイルではありません');
  // 前の版からの読み替え（v1 には一般の図形が無い）
  if ((d.formatVersion as number) === 1) { (d as { formatVersion: number }).formatVersion = 2; d.entities = {}; }
  if (d.formatVersion !== 2 || typeof d.entities !== 'object' || d.entities === null) throw new Error(`この版の図面（formatVersion ${String(d.formatVersion)}）にはまだ対応していません`);
  const problems = validateDocument(d);
  if (problems.length) throw new Error(`図面の中身に問題があります：\n${problems.slice(0, 5).join('\n')}`);
  return d;
}
