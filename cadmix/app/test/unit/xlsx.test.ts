import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { buildXlsx, crc32, takeoffXlsx } from '../../src/formats/xlsx';

const hasOpenpyxl = spawnSync('python3', ['-c', 'import openpyxl'], { encoding: 'utf8' }).status === 0;
const readBack = (bytes: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), 'cadmix-')), 'a.xlsx');
  writeFileSync(file, bytes);
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_xlsx.py'), file], { encoding: 'utf8' }));
};
const sample = (name = '小さな現場') => {
  let d = createDocument(name);
  d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }] }).doc;
  d = routePipe(d, { systemKind: 'supply', size: '20A', material: 'HIVP', z: 0, points: [{ x: 0, y: 900 }, { x: 1500, y: 900 }] }).doc;
  return d;
};

describe('Excel（xlsx）', () => {
  test('CRC32 は決まった値', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  test('ZIP の形：先頭は PK、最後は中央ディレクトリの終わり', () => {
    const b = buildXlsx([{ name: 'A', rows: [['x', 1]] }]);
    expect([...b.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const end = b.length - 22;
    expect([...b.slice(end, end + 4)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });

  test.skipIf(!hasOpenpyxl)('openpyxl で開け、シート名・見出し・数量が合う', () => {
    const r = readBack(takeoffXlsx(sample()));
    expect(r.warnings).toEqual([]);
    expect(r.sheets).toEqual(['材料表', '系統別']);
    const main = r.rows['材料表'];
    expect(main[0]).toEqual(['物件名', '小さな現場']);
    expect(main[2]).toEqual(['品名', '管径', '材質', '数量', '単位']);
    expect(main).toContainEqual(['直管', '75A', 'VP', 5.5, 'm']);
    expect(main).toContainEqual(['直管', '20A', 'HIVP', 1.5, 'm']);
    expect(main).toContainEqual(['エルボ 90°', '75A', 'VP', 1, '個']);
    const sys = r.rows['系統別'];
    expect(sys[2]).toEqual(['系統', '品名', '管径', '材質', '数量', '単位']);
    expect(sys[3]).toEqual(['給水', '直管', '20A', 'HIVP', 1.5, 'm']);
  });

  test.skipIf(!hasOpenpyxl)('物件名に & < " が入っても壊れない', () => {
    const r = readBack(takeoffXlsx(sample('A&B <ビル> "新館"')));
    expect(r.rows['材料表'][0]).toEqual(['物件名', 'A&B <ビル> "新館"']);
  });
});
