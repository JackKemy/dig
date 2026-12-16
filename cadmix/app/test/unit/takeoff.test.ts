import { expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { computeTakeoff } from '../../src/core/takeoff';
import { takeoffCsv } from '../../src/formats/csv';

const base = { systemKind: 'drain' as const, material: 'VP', z: 2500 };

test('空の図面の材料表は空', () => {
  expect(computeTakeoff(createDocument('a'))).toEqual([]);
});

test('直管は管径・材質ごとに長さを m で合計、継手は個数', () => {
  let d = createDocument('a');
  d = routePipe(d, { ...base, size: '75A', points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }] }).doc;
  d = routePipe(d, { ...base, size: '75A', points: [{ x: 0, y: 5000 }, { x: 1250, y: 5000 }] }).doc;
  d = routePipe(d, { ...base, size: '100A', points: [{ x: 0, y: 9000 }, { x: 4000, y: 9000 }, { x: 5000, y: 10000 }] }).doc;
  expect(computeTakeoff(d)).toEqual([
    { kind: '直管', size: '75A', material: 'VP', qty: 6.75, unit: 'm' },
    { kind: '直管', size: '100A', material: 'VP', qty: 5.41, unit: 'm' },
    { kind: 'エルボ 90°', size: '75A', material: 'VP', qty: 1, unit: '個' },
    { kind: 'エルボ 45°', size: '100A', material: 'VP', qty: 1, unit: '個' },
  ]);
});

test('CSV は Excel で文字化けしないよう先頭に BOM、見出しつき', () => {
  const csv = takeoffCsv([{ kind: 'エルボ 90°', size: '75A', material: 'VP', qty: 2, unit: '個' }]);
  expect(csv.startsWith('﻿品名,管径,材質,数量,単位\r\n')).toBe(true);
  expect(csv).toContain('エルボ 90°,75A,VP,2,個\r\n');
});

test('CSV の値にカンマや引用符があれば囲む', () => {
  const csv = takeoffCsv([{ kind: 'チーズ "特殊",A', size: '75A', material: 'VP', qty: 1, unit: '個' }]);
  expect(csv).toContain('"チーズ ""特殊"",A",75A');
});
