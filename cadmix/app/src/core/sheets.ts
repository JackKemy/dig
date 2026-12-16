import type { CadmixDocument, Sheet } from './types';

export const SCALES = [1, 2, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000] as const;
export const PAPERS: Sheet['paper'][] = ['A1', 'A2', 'A3', 'A4'];

/** 図面の縮尺・用紙を変える（縮尺は 1/n の n。正の整数だけ） */
export function setSheet(doc: CadmixDocument, id: string, change: Partial<Pick<Sheet, 'scale' | 'paper' | 'name'>>): CadmixDocument {
  if (change.scale !== undefined && !(Number.isInteger(change.scale) && change.scale > 0)) throw new Error('縮尺は 1/50 のように、正の整数で入れてください');
  if (change.paper !== undefined && !PAPERS.includes(change.paper)) throw new Error('使えない用紙です');
  const out = structuredClone(doc);
  const s = out.sheets.find((x) => x.id === id);
  if (!s) throw new Error('図面がありません');
  Object.assign(s, change);
  out.project.updatedAt = new Date().toISOString();
  return out;
}
