// 試験で何度も使う図面
import { createDocument } from '../../../src/core/doc';
import { routePipe } from '../../../src/core/pipe';
import { applySlope, findOutlet } from '../../../src/core/slope';
import type { CadmixDocument } from '../../../src/core/types';

const P = (x: number, y: number) => ({ x, y });

/** 便所1か所の排水：本管 100A（出口→6000→曲がって3000→大便器の立て管 300 上がる）、途中から 75A の枝 2000 */
export function toiletDrain(): CadmixDocument {
  let d = createDocument('小さな現場（便所1か所）');
  d = routePipe(d, { systemKind: 'drain', size: '100A', material: 'VP', z: 0, points: [P(0, 0), P(6000, 0), P(6000, 3000), { x: 6000, y: 3000, z: 300 }] }).doc;
  d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(3000, 0), P(3000, 2000)] }).doc;
  d = applySlope(d, findOutlet(d, P(0, 0), 1)!, -500).doc;
  return d;
}

/** 便所の排水に、Y 管・レジューサ・給水（エルボ）を足した図面（継手の種類が全部そろう） */
export function mixedSite(): CadmixDocument {
  let d = toiletDrain();
  d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(1000, 0), P(2000, 1000)] }).doc; // Y 管
  d = routePipe(d, { systemKind: 'supply', size: '20A', material: 'HIVP', z: 2700, points: [P(0, 1000), P(1000, 1000), P(1000, 2500)] }).doc;
  d = routePipe(d, { systemKind: 'supply', size: '25A', material: 'HIVP', z: 2700, points: [P(1000, 2500), P(1000, 3500)] }).doc; // レジューサ
  return d;
}
