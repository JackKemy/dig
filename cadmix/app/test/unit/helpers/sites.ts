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
