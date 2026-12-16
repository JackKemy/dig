// M3 の「できた」の基準：小さな現場1つ分の排水配管を描いて、材料表が手計算と一致する
import { expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { applySlope, findOutlet, invertAt } from '../../src/core/slope';
import { computeTakeoff } from '../../src/core/takeoff';
import { checkConnections } from '../../src/core/check';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument, PipeSegment } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });

/** 便所1か所の排水：本管 100A（出口→6000→曲がって3000→大便器の立て管 300 上がる）、途中から 75A の枝 2000 */
export function toiletDrain(): CadmixDocument {
  let d = createDocument('小さな現場（便所1か所）');
  d = routePipe(d, { systemKind: 'drain', size: '100A', material: 'VP', z: 0, points: [P(0, 0), P(6000, 0), P(6000, 3000), { x: 6000, y: 3000, z: 300 }] }).doc;
  d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(3000, 0), P(3000, 2000)] }).doc;
  d = applySlope(d, findOutlet(d, P(0, 0), 1)!, -500).doc;
  return d;
}

test('便所1か所の排水：材料表が手計算と一致', () => {
  const d = toiletDrain();
  expect(validateDocument(d)).toEqual([]);

  // ---- 手計算 ----
  // 高さ（管の中心）：出口の管底 FL−500、100A の外径 114 → 中心 −443
  //   本管は 1/100：x=3000 で −413、x=6000 で −383、曲がって 3000 先で −353
  //   立て管 300 → 上の端 −53
  //   枝 75A は 1/100：チーズ（中心 −413）から 2000 先で −393
  // 直管の長さ（斜めの分は 3m で 0.15mm なので、cm に丸めると変わらない）
  //   100A：3.00 + 3.00 + 3.00 + 0.30（立て管）= 9.30 m
  //   75A ：2.00 m
  // 継手：エルボ 90° 100A × 2（x=6000 の角、立て管の根元）、チーズ 100A×75A × 1
  const hand = [
    { kind: '直管', size: '75A', material: 'VP', qty: 2.0, unit: 'm' },
    { kind: '直管', size: '100A', material: 'VP', qty: 9.3, unit: 'm' },
    { kind: 'エルボ 90°', size: '100A', material: 'VP', qty: 2, unit: '個' },
    { kind: 'チーズ', size: '100A×75A', material: 'VP', qty: 1, unit: '個' },
  ];
  expect(computeTakeoff(d)).toEqual(hand);

  const segs = Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
  const branch = segs.find((s) => s.size === '75A')!;
  expect(branch.end.z).toBeCloseTo(-393, 6);
  const riser = segs.find((s) => s.start.x === 6000 && s.end.x === 6000 && s.start.y === 3000 && s.end.y === 3000)!;
  expect(Math.max(riser.start.z, riser.end.z)).toBeCloseTo(-53, 6);
  const outlet = segs.find((s) => s.start.x === 0 && s.start.y === 0)!;
  expect(invertAt(outlet, 0)).toBeCloseTo(-500, 6);

  // 確認：重要・注意は 0（情報＝出口と、立て管の上・枝の先のあいた端だけ）
  const items = checkConnections(d);
  expect(items.filter((i) => i.level !== 'info')).toEqual([]);
  expect(items.map((i) => i.title).sort()).toEqual(['つながっていない管の端', 'つながっていない管の端', '排水の出口（いちばん低い端）'].sort());
});
