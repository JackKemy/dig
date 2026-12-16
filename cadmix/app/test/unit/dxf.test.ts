import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';

const sample = () => {
  let d = createDocument('DXF試験');
  d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 2500, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }] }).doc;
  d = routePipe(d, { systemKind: 'supply', size: '20A', material: 'HIVP', z: 2700, points: [{ x: 0, y: 1000 }, { x: 1000, y: 1000 }, { x: 2000, y: 2000 }] }).doc;
  return d;
};

/** DXF を「グループコードと値の組」に分ける */
const pairs = (dxf: string) => {
  const l = dxf.split('\r\n');
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < l.length; i += 2) out.push([Number(l[i]!.trim()), l[i + 1]!]);
  return out;
};
const entities = (dxf: string, type: string) => {
  const p = pairs(dxf);
  const start = p.findIndex(([c, v], i) => c === 2 && v === 'ENTITIES' && p[i - 1]?.[1] === 'SECTION');
  const list: [number, string][][] = [];
  for (let i = start + 1; i < p.length && p[i]![1] !== 'ENDSEC'; i++) {
    if (p[i]![0] === 0) list.push([p[i]!]); else list[list.length - 1]!.push(p[i]!);
  }
  return list.filter((e) => e[0]![1] === type);
};
const val = (e: [number, string][], code: number) => e.find(([c]) => c === code)?.[1];

describe('DXF 書き出し（R12・Shift_JIS）', () => {
  test('版は R12（AC1009）、文字コードは日本語（ANSI_932）、最後は EOF', () => {
    const dxf = exportDxf(sample());
    expect(dxf).toContain('$ACADVER\r\n  1\r\nAC1009');
    expect(dxf).toContain('$DWGCODEPAGE\r\n  3\r\nANSI_932');
    expect(dxf.endsWith('  0\r\nEOF\r\n')).toBe(true);
  });

  test('管1本ごとに LINE が1つ、系統のレイヤー（日本語名）に入る', () => {
    const lines = entities(exportDxf(sample()), 'LINE');
    expect(lines).toHaveLength(4);
    expect(lines.map((e) => val(e, 8)).sort()).toEqual(['排水', '排水', '給水', '給水']);
  });

  test('管の属性を、おまけ情報（XDATA・CADMIX）として付ける', () => {
    const line = entities(exportDxf(sample()), 'LINE').find((e) => val(e, 8) === '排水')!;
    expect(val(line, 1001)).toBe('CADMIX');
    const strings = line.filter(([c]) => c === 1000).map(([, v]) => v);
    expect(strings).toContain('kind=segment');
    expect(strings).toContain('size=75A');
    expect(strings).toContain('material=VP');
    expect(strings).toContain('z=2500');
  });

  test('管の横に記号と管径の文字（例：D 75A）を、1/50 で 2.5mm の大きさで入れる', () => {
    const texts = entities(exportDxf(sample()), 'TEXT').map((e) => [val(e, 1), Number(val(e, 40))]);
    expect(texts).toContainEqual(['D 75A', 125]);
    expect(texts).toContainEqual(['W 20A', 125]);
  });

  test('継手は POINT として、種類と管径をおまけ情報に入れる', () => {
    const pts = entities(exportDxf(sample()), 'POINT');
    expect(pts).toHaveLength(2);
    const types = pts.map((e) => e.filter(([c]) => c === 1000).map(([, v]) => v).find((s) => s.startsWith('type=')));
    expect(types.sort()).toEqual(['type=elbow45', 'type=elbow90']);
  });

  test('空の図面でも正しい DXF になる', () => {
    const dxf = exportDxf(createDocument('空'));
    expect(entities(dxf, 'LINE')).toHaveLength(0);
    expect(dxf.endsWith('  0\r\nEOF\r\n')).toBe(true);
  });

  test('Shift_JIS の文字に変える（排水 → 94 72 90 85）', () => {
    const bytes = encodeDxf('排水');
    expect(Array.from(bytes)).toEqual([0x94, 0x72, 0x90, 0x85]);
  });
});

const hasEzdxf = spawnSync('python3', ['-c', 'import ezdxf'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!hasEzdxf)('ほかのソフト（ezdxf）で開いて検査する', () => {
  test('エラーなしで開け、レイヤー名・管・おまけ情報が読める', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
    const file = join(dir, 'sample.dxf');
    writeFileSync(file, encodeDxf(exportDxf(sample())));
    const out = execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' });
    const r = JSON.parse(out);
    expect(r.errors).toEqual([]);
    expect(r.fixes).toEqual([]);
    expect(r.version).toBe('AC1009');
    expect(r.layers).toEqual(expect.arrayContaining(['給水', '給湯', '排水', '通気', '雨水']));
    expect(r.lines).toBe(4);
    expect(r.lines_with_xdata).toBe(4);
    expect(r.drain_sizes).toEqual(['75A', '75A']);
  });
});
