// M4 Task 5：JWW 読み込み（下図）
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { routePipe } from '../../src/core/pipe';
import { exportJww } from '../../src/formats/jww';
import { importJww, readJww } from '../../src/formats/jww-import';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument, Entity } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';
import { block, buildJww, enko, moji, sen, solid, sunpou, ten } from './helpers/jwwBuild';

const P = (x: number, y: number) => ({ x, y });
const ents = (d: CadmixDocument) => Object.values(d.entities);
const kinds = (d: CadmixDocument) => ents(d).map((e) => e.kind).sort();
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe('JWW 読み込み（下図）', () => {
  test('自分で書いた JWW を読み戻すと、実寸の座標・文字・レイヤー名が同じ', () => {
    let d = createDocument('往復');
    const L = drawLayerId(d);
    d = addEntity(d, { kind: 'line', layerId: L, a: P(1000, 500), b: P(6000, 500) }).doc;
    d = addEntity(d, { kind: 'circle', layerId: L, c: P(500, 500), r: 250 }).doc;
    d = addEntity(d, { kind: 'arc', layerId: L, c: P(0, 0), r: 900, start: 0, end: Math.PI / 2 }).doc;
    d = addEntity(d, { kind: 'text', layerId: L, at: P(100, 200), text: '便所', height: 150, angle: Math.PI / 2 }).doc;
    d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(0, 0), P(3000, 0)] }).doc;
    const r = importJww(createDocument('受け'), exportJww(d).bytes);
    expect(validateDocument(r.doc)).toEqual([]);
    expect(r.report).toMatchObject({ version: 'JWW 7.00', encoding: 'shift_jis' });
    expect(kinds(r.doc)).toEqual(['arc', 'circle', 'line', 'line', 'text', 'text']);
    const line = ents(r.doc).find((e) => e.kind === 'line' && e.a.y === 500) as Extract<Entity, { kind: 'line' }>;
    expect([line.a, line.b]).toEqual([P(1000, 500), P(6000, 500)]);
    const c = ents(r.doc).find((e) => e.kind === 'circle') as Extract<Entity, { kind: 'circle' }>;
    expect([c.c, c.r]).toEqual([P(500, 500), 250]);
    const a = ents(r.doc).find((e) => e.kind === 'arc') as Extract<Entity, { kind: 'arc' }>;
    expect(near(a.start, 0) && near(a.end, Math.PI / 2) && a.r === 900).toBe(true);
    const t = ents(r.doc).find((e) => e.kind === 'text' && e.text === '便所') as Extract<Entity, { kind: 'text' }>;
    expect(near(t.height, 150) && near(t.angle, Math.PI / 2)).toBe(true);
    expect(ents(r.doc).some((e) => e.kind === 'text' && e.text === 'D 75A')).toBe(true);
    expect(r.report.layers).toEqual(expect.arrayContaining(['下図_1階 平面図_作図', '下図_1階 平面図_排水']));
    expect(r.doc.layers.filter((l) => l.name.startsWith('下図_')).every((l) => l.locked)).toBe(true);
    expect(r.report.skipped).toEqual({}); // 管が1本なので継手の点は無い
  });

  test.each([230, 300, 351, 420, 600, 700])('版 %i：線・円弧・楕円・文字・点・仮点を読む', (ver) => {
    const bytes = buildJww(ver, [
      sen(0, 0, 10, 0),
      enko(0, 0, 5, 0, Math.PI / 2, 0, 1, false),
      enko(20, 0, 4, 0, Math.PI * 2, Math.PI / 6, 0.5, true),
      moji(1, 2, 3, 0, '浴室'),
      ten(5, 5, false),
      ten(6, 6, true),
      ten(7, 7, false, 3),
    ], [], { scales: [100] });
    const r = importJww(createDocument('a'), bytes);
    expect(kinds(r.doc)).toEqual(['arc', 'line', 'polyline', 'text']);
    const line = ents(r.doc).find((e) => e.kind === 'line') as Extract<Entity, { kind: 'line' }>;
    expect(line.b).toEqual(P(1000, 0)); // 用紙 10mm × 縮尺 100
    const poly = ents(r.doc).find((e) => e.kind === 'polyline') as Extract<Entity, { kind: 'polyline' }>;
    expect(poly.closed).toBe(true);
    // 楕円：長い方の半径 400（傾き 30°）、短い方 200
    const far = Math.max(...poly.pts.map((p) => Math.hypot(p.x - 2000, p.y)));
    const close = Math.min(...poly.pts.map((p) => Math.hypot(p.x - 2000, p.y)));
    expect([Math.round(far), Math.round(close)]).toEqual([400, 200]);
    expect(r.report.kept).toMatchObject({ 点: 2, 仮点: 1 }); // 描かないが保管する（JWW で書き出すと戻る）
    expect(r.report.skipped).toEqual({});
    expect(r.report.version).toBe(`JWW ${(ver / 100).toFixed(2)}`);
  });

  test('グループごとの縮尺を掛け、名前のないレイヤーは番号で名付ける', () => {
    const bytes = buildJww(700, [sen(0, 0, 10, 0, { glayer: 0, layer: 0 }), sen(0, 0, 10, 0, { glayer: 1, layer: 10 })], [], {
      scales: [100, 20], groupNames: { 0: '1階' }, layerNames: { '0-0': '壁' },
    });
    const r = importJww(createDocument('a'), bytes);
    const lens = ents(r.doc).map((e) => (e.kind === 'line' ? e.b.x : 0)).sort((a, b) => a - b);
    expect(lens).toEqual([200, 1000]);
    expect(r.report.layers.sort()).toEqual(['下図_1階_壁', '下図_グループ1_レイヤーA']);
  });

  test('寸法は線と文字に、ソリッドと画像は描かずに保管する', () => {
    const bytes = buildJww(700, [
      sunpou(0, 0, 30, 0, '3000'),
      solid([[0, 0], [1, 0], [1, 1], [0, 1]]),
      solid([[0, 0], [1, 0], [1, 1], [0, 1]], 10),
      moji(0, 0, 3, 0, '^@BMfile.bmp,100,100'),
      sen(0, 0, 1, 1),
    ], [], { scales: [100] });
    const r = importJww(createDocument('a'), bytes);
    expect(kinds(r.doc)).toEqual(['line', 'line', 'line', 'line', 'text']);
    expect(ents(r.doc).some((e) => e.kind === 'text' && e.text === '3000')).toBe(true);
    expect(r.report.skipped).toEqual({});
    expect(r.report.kept).toEqual({ 'ソリッド（塗りつぶし）': 2, 画像: 1 });
  });

  test('ジェイダブリューキャドが補助線色で隠し書きする設定の文字（例：Printer_Orientation = 0）は描かずに保管する', () => {
    const bytes = buildJww(700, [
      moji(0, -1000, 3, 0, 'Printer_Orientation = 0', { color: 9 }),
      moji(0, -1000, 3, 0, 'View_Direct2d = 1', { color: 9 }),
      moji(0, 0, 3, 0, 'A = 1', { color: 2 }),        // 普通の色の文字は図面の中身
      moji(0, 0, 3, 0, '補助の書き込み', { color: 9 }), // 設定の形でない補助線色の文字も中身
    ], [], { scales: [100] });
    const r = importJww(createDocument('a'), bytes);
    const texts = ents(r.doc).flatMap((e) => (e.kind === 'text' ? [e.text] : [])).sort();
    expect(texts).toEqual(['A = 1', '補助の書き込み']);
    expect(r.report.skipped).toEqual({});
    expect(r.report.kept).toEqual({ 'ジェイダブリューキャドの設定の文字': 2 });
  });

  test('本物のジェイダブリューキャド 10.03.8 が保存し直した JWW を読むと、元の図形がそのまま戻り、設定の文字は入らない', () => {
    const real = new Uint8Array(readFileSync(new URL('../fixtures/m5/jwcad-resaved.jww', import.meta.url)));
    const orig = new Uint8Array(readFileSync(new URL('../../../replica/samples/cadmix-sample-M4.jww', import.meta.url)));
    const a = readJww(orig), b = readJww(real);
    expect(b.encoding).toBe('utf-16');
    const key = (it: (typeof a.items)[number]) => `${it.layer}|${JSON.stringify(it.e)}`;
    expect(b.items.map(key)).toEqual(a.items.map(key));
    expect(b.skipped).toMatchObject({ 'ジェイダブリューキャドの設定の文字': 6 });
  });

  test('ブロックは展開する（位置・倍率・回転・入れ子）。作った時刻が 8 バイトの形も読む', () => {
    for (const time8 of [false, true]) {
      const bytes = buildJww(700, [
        block(100, 0, 2, 2, Math.PI / 2, 1),
        block(0, 0, 1, 1, 0, 2),
      ], [
        { number: 1, name: '便器', time8, recs: [sen(0, 0, 10, 0), sen(0, 0, 0, 10), enko(0, 0, 1, 0, Math.PI * 2, 0, 1, true)] },
        { number: 2, name: '外', time8, recs: [block(50, 50, 1, 1, 0, 1)] },
      ], { scales: [10] });
      const r = importJww(createDocument('a'), bytes);
      const lines = ents(r.doc).filter((e): e is Extract<Entity, { kind: 'line' }> => e.kind === 'line');
      const r1 = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 });
      expect(lines.map((l) => [r1(l.a), r1(l.b)])).toEqual(expect.arrayContaining([
        [P(1000, 0), P(1000, 200)],   // (100,0) に 2 倍・90° 回して置いた線（10mm → 用紙 20mm、×10）
        [P(1000, 0), P(800, 0)],      // 縦の線は 90° 回すと左向き
        [P(500, 500), P(600, 500)],   // 入れ子：外のブロックの中の (50,50)
      ]));
      const circles = ents(r.doc).filter((e): e is Extract<Entity, { kind: 'circle' }> => e.kind === 'circle');
      expect(circles.map((c) => c.r).sort()).toEqual([10, 20]);
    }
  });

  test('Unicode の文字（ジェイダブリューキャド Ver.10 の形）も読む', () => {
    const bytes = buildJww(700, [moji(0, 0, 3, 0, '𠮷野家・洗面', {}, true)], [], { unicode: true, layerNames: { '0-0': '設備' } });
    const r = importJww(createDocument('a'), bytes);
    expect(r.report.encoding).toBe('utf-16');
    expect(ents(r.doc).map((e) => (e.kind === 'text' ? e.text : ''))).toEqual(['𠮷野家・洗面']);
    expect(r.report.layers).toEqual(['下図_グループ0_設備']);
  });

  test('JWW でない・途中で切れた・古すぎる版・知らない図形は理由を出す', () => {
    const doc = createDocument('a');
    expect(() => importJww(doc, new TextEncoder().encode('0\nSECTION\n'))).toThrow('JWW ファイルではありません');
    const ok = buildJww(700, [sen(0, 0, 1, 1)]);
    expect(() => importJww(doc, ok.subarray(0, ok.length - 30))).toThrow('途中で切れているか、壊れています');
    expect(() => importJww(doc, ok.subarray(0, 2000))).toThrow('途中で切れているか、壊れています');
    expect(() => importJww(doc, buildJww(200, []))).toThrow('この版（JWW 2.00）には対応していません');
    expect(() => importJww(doc, buildJww(700, [{ cls: 'CDataNazo', body: () => undefined }]))).toThrow('読めない種類の図形があります（CDataNazo）');
  });

  test('元の図面は変えない', () => {
    const doc = createDocument('a');
    const before = JSON.stringify(doc);
    importJww(doc, buildJww(700, [sen(0, 0, 1, 1)]));
    expect(JSON.stringify(doc)).toBe(before);
    expect(readJww(buildJww(700, [sen(0, 0, 1, 1)])).items).toHaveLength(1);
  });
  test('下図が 4 万本あり、継手（点）のクラスが後で初めて出る JWW も読み戻せる', () => {
    const d = toiletDrain();
    const L = d.layers[0]!.id, sheetId = d.sheets[0]!.id;
    const under: Record<string, Entity> = {};
    for (let i = 0; i < 40_000; i++) under[`u${i}`] = { id: `u${i}`, kind: 'line', layerId: L, sheetId, a: { x: i, y: 0 }, b: { x: i, y: 1000 } };
    d.entities = { ...under, ...d.entities };
    const r = readJww(exportJww(d).bytes);
    expect(r.items.length).toBeGreaterThanOrEqual(40_000);
    expect(r.skipped['点']).toBe(Object.values(d.mep).filter((m) => m.kind !== 'segment').length);
  });
  test('中身のないブロックの入れ子が何重にも広がる JWW でも、止まらずに途中までで終える', () => {
    // ブロック n は、ブロック n+1 を 10 個置くだけ（15 段）。全部広げると 10 の 15 乗回になる
    const defs = Array.from({ length: 15 }, (_, i) => ({ number: i + 1, name: `b${i + 1}`, recs: i < 14 ? Array.from({ length: 10 }, () => block(0, 0, 1, 1, 0, i + 2)) : [sen(0, 0, 1, 0)] }));
    const bytes = buildJww(700, [block(0, 0, 1, 1, 0, 1)], defs);
    const t0 = performance.now();
    const r = readJww(bytes);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(r.truncated).toBe(true);
  }, 20_000);
});
