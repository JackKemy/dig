import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { addLayer } from '../../src/core/layers';
import type { CadmixDocument } from '../../src/core/types';

/** 線・円・円弧・折れ線・文字・寸法を1つずつ足した図面 */
const withShapes = (): CadmixDocument => {
  let d = sample();
  const L = drawLayerId(d);
  for (const e of [
    { kind: 'line' as const, a: { x: 0, y: -1000 }, b: { x: 4000, y: -1000 }, layerId: L },
    { kind: 'circle' as const, c: { x: 500, y: 500 }, r: 250, layerId: L },
    { kind: 'arc' as const, c: { x: 0, y: 0 }, r: 900, start: 0, end: Math.PI / 2, layerId: L },
    { kind: 'polyline' as const, pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], closed: true, layerId: L },
    { kind: 'text' as const, at: { x: 10, y: 20 }, text: '便所', height: 150, angle: Math.PI / 2, layerId: L },
    { kind: 'dim' as const, a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, offset: -500, layerId: L },
  ]) d = addEntity(d, e).doc;
  return d;
};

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

describe('DXF 書き出し：一般の図形', () => {
  test('線は「作図」レイヤーの LINE（おまけ情報なし）', () => {
    const lines = entities(exportDxf(withShapes()), 'LINE').filter((e) => val(e, 8) === '作図');
    // 線1本＋寸法の線3本（寸法線・引出線2本）
    expect(lines).toHaveLength(4);
    expect(lines.every((e) => val(e, 1001) === undefined)).toBe(true);
  });

  test('円は CIRCLE、円弧は ARC（角度は度）', () => {
    const dxf = exportDxf(withShapes());
    const c = entities(dxf, 'CIRCLE')[0]!;
    expect([val(c, 10), val(c, 20), val(c, 40)]).toEqual(['500', '500', '250']);
    const a = entities(dxf, 'ARC')[0]!;
    expect([val(a, 40), val(a, 50), val(a, 51)]).toEqual(['900', '0', '90']);
  });

  test('折れ線は R12 の POLYLINE＋VERTEX＋SEQEND（閉じた形は 70=1）', () => {
    const dxf = exportDxf(withShapes());
    const pl = entities(dxf, 'POLYLINE')[0]!;
    expect(val(pl, 66)).toBe('1');
    expect(val(pl, 70)).toBe('1');
    expect(entities(dxf, 'VERTEX')).toHaveLength(3);
    expect(entities(dxf, 'SEQEND')).toHaveLength(1);
  });

  test('文字は TEXT（高さと角度つき）、寸法は長さの文字が入る', () => {
    const texts = entities(exportDxf(withShapes()), 'TEXT');
    const t = texts.find((e) => val(e, 1) === '便所')!;
    expect([val(t, 40), val(t, 50)]).toEqual(['150', '90']);
    expect(texts.map((e) => val(e, 1))).toContain('3000');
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

  test('一般の図形が入っても、エラーなしで開け、数が合う', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
    const file = join(dir, 'shapes.dxf');
    writeFileSync(file, encodeDxf(exportDxf(withShapes())));
    const r = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' }));
    expect(r.errors).toEqual([]);
    expect(r.fixes).toEqual([]);
    expect(r.counts).toMatchObject({ LINE: 8, CIRCLE: 1, ARC: 1, POLYLINE: 1 });
    expect(r.texts).toEqual(expect.arrayContaining(['便所', '3000']));
  });
});

describe('立て管の書き出し', () => {
  const riserDoc = () => routePipe(createDocument('立て管'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0,
    points: [{ x: 0, y: 0, z: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, z: 2500 }, { x: 3000, y: 2000 }] }).doc;

  test('立て管は系統レイヤーの CIRCLE（半径＝外径/2）で、XDATA に z と z2', () => {
    const dxf = exportDxf(riserDoc());
    const circles = entities(dxf, 'CIRCLE');
    expect(circles).toHaveLength(1);
    const c = circles[0]!;
    expect(val(c, 8)).toBe('排水');
    expect(Number(val(c, 10))).toBe(3000);
    expect(Number(val(c, 40))).toBe(44.5);
    expect(c.map(([, v]) => v)).toEqual(expect.arrayContaining(['kind=segment', 'z=0', 'z2=2500']));
    expect(entities(dxf, 'LINE').filter((e) => val(e, 8) === '排水')).toHaveLength(2);
  });

  test.skipIf(!hasEzdxf)('立て管の入った DXF も ezdxf でエラーなく開ける', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
    const file = join(dir, 'riser.dxf');
    writeFileSync(file, encodeDxf(exportDxf(riserDoc())));
    const r = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' }));
    expect(r.errors).toEqual([]);
    expect(r.fixes).toEqual([]);
    expect(r.counts).toMatchObject({ LINE: 2, CIRCLE: 1 });
  });
});

describe('勾配の書き出し', () => {
  test('勾配のある管の文字は「D 75A 1/100」、XDATA の z と z2 は両端の高さ', async () => {
    const { applySlope, findOutlet } = await import('../../src/core/slope');
    let d = routePipe(createDocument('勾配'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] }).doc;
    d = applySlope(d, findOutlet(d, { x: 0, y: 0 }, 1)!, -300).doc;
    const dxf = exportDxf(d);
    expect(entities(dxf, 'TEXT').map((e) => val(e, 1))).toContain('D 75A 1/100');
    const line = entities(dxf, 'LINE')[0]!.map(([, v]) => v);
    expect(line).toEqual(expect.arrayContaining(['z=-255.5', 'z2=-225.5']));
  });
});

describe('DXF 書き出し（R2018・UTF-8）', () => {
  const r18 = (d: CadmixDocument) => exportDxf(d, { version: 'R2018' });
  const check = (d: CadmixDocument, name: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
    const file = join(dir, name);
    writeFileSync(file, encodeDxf(r18(d), 'R2018'));
    return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' }));
  };

  test('版は AC1032、文字は UTF-8 のまま（Shift_JIS にしない）', () => {
    const dxf = r18(sample());
    expect(dxf).toContain('$ACADVER\r\n  1\r\nAC1032');
    expect(dxf).toContain('$INSUNITS\r\n 70\r\n4');
    const bytes = encodeDxf(dxf, 'R2018');
    expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toContain('排水');
  });

  test('図形には目印（ハンドル）が付き、重ならない', () => {
    const p = pairs(r18(withShapes()));
    const body = p.slice(p.findIndex(([, v]) => v === 'ENDSEC')); // 見出し（$HANDSEED の値）より後
    const handles = body.filter(([c]) => c === 5 || c === 105).map(([, v]) => v);
    expect(handles.length).toBeGreaterThan(20);
    expect(new Set(handles).size).toBe(handles.length);
    const seed = parseInt(p[p.findIndex(([, v]) => v === '$HANDSEED') + 1]![1], 16);
    expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBeLessThan(seed);
  });

  test.skipIf(!hasEzdxf)('ezdxf の検査でエラー0・修正0、日本語のレイヤー名・文字・おまけ情報がそのまま', () => {
    const r = check(withShapes(), 'r2018.dxf');
    expect(r.errors).toEqual([]);
    expect(r.fixes).toEqual([]);
    expect(r.version).toBe('AC1032');
    expect(r.layers).toEqual(expect.arrayContaining(['給水', '排水', '作図']));
    expect(r.counts).toMatchObject({ LINE: 8, CIRCLE: 1, ARC: 1, LWPOLYLINE: 1, POINT: 2 });
    expect(r.lines_with_xdata).toBe(4);
    expect(r.drain_sizes).toEqual(['75A', '75A']);
    expect(r.texts).toEqual(expect.arrayContaining(['便所', '3000', 'D 75A']));
  });

  test.skipIf(!hasEzdxf)('立て管・勾配の入った図面も R2018 でエラー0・修正0', async () => {
    const { toiletDrain } = await import('./helpers/sites');
    const r = check(toiletDrain(), 'toilet.dxf');
    expect(r.errors).toEqual([]);
    expect(r.fixes).toEqual([]);
    expect(r.counts.CIRCLE).toBe(1);
  });

  test('R2018 から配管に戻すと、R12 から戻したのと同じ', async () => {
    const { toiletDrain } = await import('./helpers/sites');
    const { openCadmixDxf } = await import('../../src/formats/dxf-restore');
    const d = toiletDrain();
    const a = openCadmixDxf(encodeDxf(exportDxf(d)), 'a.dxf');
    const b = openCadmixDxf(encodeDxf(r18(d), 'R2018'), 'a.dxf');
    const shape = (x: CadmixDocument) => Object.values(x.mep).map((e) => e.kind === 'segment' ? `${e.size}${JSON.stringify([e.start, e.end])}` : `${e.type}${JSON.stringify(e.at)}`).sort();
    expect(shape(b.doc)).toEqual(shape(a.doc));
    expect(b.report).toEqual(a.report);
  });

  test('下図5万本の図面を R2018 で出すのが 3 秒未満', () => {
    const d = sample();
    const L = drawLayerId(d);
    const sheetId = d.sheets[0]!.id;
    for (let i = 0; i < 50_000; i++) d.entities[`u${i}`] = { id: `u${i}`, kind: 'line', layerId: L, sheetId, a: { x: i, y: 0 }, b: { x: i, y: 1000 } };
    const t0 = performance.now();
    const bytes = encodeDxf(r18(d), 'R2018');
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(bytes.length).toBeGreaterThan(1_000_000);
  });
});

describe('レイヤー名に使えない文字', () => {
  const named = () => {
    let d = createDocument('名前');
    d = addLayer(d, 'トイレ🚽').doc;
    d = addLayer(d, '1F/給水').doc;
    for (const l of d.layers.filter((x) => x.name === 'トイレ🚽' || x.name === '1F/給水')) {
      d = addEntity(d, { kind: 'line', layerId: l.id, sheetId: d.sheets[0]!.id, a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }).doc;
    }
    return d;
  };
  /** 表の中の LAYER の名前（R2018 は 0 LAYER と 2 の間に 5・330・100 が入る） */
  const layerNames = (dxf: string) => {
    const p = pairs(dxf), out: string[] = [];
    p.forEach(([c, v], i) => {
      if (c !== 0 || v !== 'LAYER') return;
      for (let j = i + 1; j < p.length && p[j]![0] !== 0; j++) if (p[j]![0] === 2) { out.push(p[j]![1]); break; }
    });
    return out;
  };
  const entityLayers = (dxf: string) => entities(dxf, 'LINE').map((e) => e.find(([c]) => c === 8)![1]);
  test('R12：Shift_JIS にない文字と、AutoCAD が名前に使えない記号は「_」にする（表と図形の両方）', () => {
    const dxf = exportDxf(named());
    expect(layerNames(dxf)).toContain('トイレ_');
    expect(layerNames(dxf)).toContain('1F_給水');
    expect(layerNames(dxf).some((n) => n.includes('?') || n.includes('/'))).toBe(false);
    expect(entityLayers(dxf).sort()).toEqual(['1F_給水', 'トイレ_']);
  });
  test('R2018：UTF-8 なので絵文字は残し、使えない記号だけ「_」にする', () => {
    const dxf = exportDxf(named(), { version: 'R2018' });
    expect(layerNames(dxf)).toContain('トイレ🚽');
    expect(layerNames(dxf)).toContain('1F_給水');
  });
});
