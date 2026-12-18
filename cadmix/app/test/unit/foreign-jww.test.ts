// M7 助手E：JWW を下図で読む時、描かない記録（点・ソリッド・画像・設定の文字）を保管して、JWW に書き戻す
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { keptOnLayer, removeKept } from '../../src/core/layers';
import { exportJww } from '../../src/formats/jww';
import { importJww, readJww } from '../../src/formats/jww-import';
import { exportLosses } from '../../src/formats/losses';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { exportIfc } from '../../src/formats/ifc';
import type { CadmixDocument, ForeignItem } from '../../src/core/types';
import { block, buildJww, moji, sen, solid, ten } from './helpers/jwwBuild';

type JwwKept = Extract<ForeignItem, { source: 'jww' }>;
const IMG = Uint8Array.from([0x42, 0x4d, 1, 2, 3, 4, 5, 6, 7, 8]);
const kept = (d: CadmixDocument) => (d.foreign ?? []).filter((f): f is JwwKept => f.source === 'jww');
const kinds = (d: CadmixDocument) => kept(d).map((f) => f.type).sort();
const doubles = (f: JwwKept, n: number) => { const b = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)); const v = new DataView(b.buffer); return Array.from({ length: n }, (_, i) => v.getFloat64(i * 8, true)); };
/** 実寸の座標（用紙 mm × 読んだ時の縮尺） */
const real = (f: JwwKept, n: number) => doubles(f, n).map((x) => Math.round(x * f.scale * 1000) / 1000);
const withScale = (d: CadmixDocument, scale: number): CadmixDocument => ({ ...d, sheets: d.sheets.map((s, i) => (i === 0 ? { ...s, scale } : s)) });

/** 点・仮点・矢印つきの点・ソリッド2つ（任意色つき）・同梱の画像・設定の文字と、線1本。縮尺 1/100 */
const source = (o: { unicode?: boolean } = {}) => buildJww(700, [
  ten(5, 5, false, 0, { layer: 1 }), ten(6, 6, true), ten(7, 7, false, 3),
  solid([[0, 0], [1, 0], [1, 1], [0, 1]]), solid([[2, 0], [3, 0], [3, 1], [2, 1]], 10),
  moji(10, 10, 3, 0, '^@BM%temp%pic.bmp,100,80', undefined, o.unicode),
  moji(0, -1000, 3, 0, 'Printer_Orientation = 0', { color: 9 }, o.unicode),
  sen(0, 0, 1, 1),
], [{ number: 1, name: 'blk', recs: [ten(1, 1, false)] }], { scales: [100], layerNames: { '0-0': '壁', '0-1': '仕上' }, groupNames: { 0: '1階' }, images: [{ name: 'pic.bmp', data: IMG }], unicode: o.unicode });
const ALL = ['ジェイダブリューキャドの設定の文字', 'ソリッド（塗りつぶし）', 'ソリッド（塗りつぶし）', '仮点', '点', '点', '画像'];

describe('JWW を読む時に保管する', () => {
  test('点・ソリッド・画像・設定の文字を、レイヤーつきで保管する。ブロックの中の点は保管しない', () => {
    const r = importJww(createDocument('a'), source());
    expect(validateDocument(r.doc)).toEqual([]);
    expect(kinds(r.doc)).toEqual(ALL);
    expect(r.report.kept).toEqual({ 点: 2, 仮点: 1, 'ソリッド（塗りつぶし）': 2, 画像: 1, 'ジェイダブリューキャドの設定の文字': 1 });
    expect(r.report.skipped).toEqual({ 点: 1 }); // ブロックの中の点（ブロックは展開するので、中の点は保管しない）
    const finish = r.doc.layers.find((l) => l.name === '下図_1階_仕上')!;
    expect(keptOnLayer(r.doc, finish.id)).toEqual({ 点: 1 });
    const pt = kept(r.doc).find((f) => f.type === '点' && f.layerId === finish.id)!;
    expect(real(pt, 2)).toEqual([500, 500]);
    expect(pt).toMatchObject({ cls: 'CDataTen', scale: 100, attrs: { group: 0, style: 1, color: 2, width: 0, flag: 0 } });
    const img = kept(r.doc).find((f) => f.type === '画像')!;
    expect(img.images).toEqual([{ name: 'pic.bmp', data: btoa(String.fromCharCode(...IMG)) }]);
  });

  test('.cadmix に保存して開いても同じ', () => {
    const { doc } = importJww(createDocument('a'), source());
    expect(parseDocument(serializeDocument(doc)).foreign).toEqual(doc.foreign);
  });
});

describe('JWW に書き戻す', () => {
  test('同じ縮尺なら、読む → 書く → 読む で、保管した物の種類・数・中身・同梱の画像が同じ', () => {
    const first = importJww(withScale(createDocument('a'), 100), source()).doc;
    const bytes = exportJww(first).bytes;
    const again = importJww(createDocument('b'), bytes).doc;
    expect(validateDocument(again)).toEqual([]);
    expect(kinds(again)).toEqual(ALL);
    // CAD MIX の JWW では図面の名前がレイヤーグループの名前になるので、読み直すとレイヤー名は「下図_1階 平面図_下図_1階_壁」になる
    const layer = (d: CadmixDocument, id: string) => d.layers.find((l) => l.id === id)!.name.replace(/^下図_1階 平面図_/, '');
    const key = (d: CadmixDocument) => kept(d).map((f) => `${f.type}|${layer(d, f.layerId)}|${f.data}|${JSON.stringify(f.attrs)}|${JSON.stringify(f.images ?? [])}`).sort();
    expect(key(again)).toEqual(key(first));
    // 線も今までどおり
    expect(Object.values(again.entities).filter((e) => e.kind === 'line')).toHaveLength(1);
    // 書いた JWW は最後まで読める（物の数・クラスの番号が合っている）
    expect(readJww(bytes).items.length).toBeGreaterThan(0);
  });

  test('縮尺が違う時は、点・ソリッドの実寸の位置を保って書く。画像は大きさが変わるので書かず、知らせる', () => {
    const first = importJww(createDocument('a'), source()).doc; // 図面の縮尺は 1/50、読んだ JWW は 1/100
    const again = importJww(createDocument('b'), exportJww(first).bytes).doc;
    expect(kinds(again)).toEqual(ALL.filter((k) => k !== '画像'));
    const pos = (d: CadmixDocument, type: string, n: number) => kept(d).filter((f) => f.type === type).map((f) => real(f, n).join(',')).sort();
    expect(pos(again, '点', 2)).toEqual(pos(first, '点', 2));
    expect(pos(again, 'ソリッド（塗りつぶし）', 8)).toEqual(pos(first, 'ソリッド（塗りつぶし）', 8));
    expect(kept(again).every((f) => f.scale === 50)).toBe(true);
    const texts = exportLosses(first, 'jww').map((x) => x.text);
    expect(texts).toContain('JWW から保管した画像 1 個は、縮尺が読み込んだ時（1/100）と違うので書けません。縮尺を戻すと残ります');
    expect(texts).toContain('JWW から保管した物（点・ソリッドなど 6 個）は、そのまま書き戻します');
  });

  test('Unicode の文字（ジェイダブリューキャド Ver.10 の形）の画像・設定の文字も、そのまま書いて読み戻せる', () => {
    const first = importJww(withScale(createDocument('a'), 100), source({ unicode: true })).doc;
    const again = importJww(createDocument('b'), exportJww(first).bytes).doc;
    expect(kinds(again)).toEqual(ALL);
    expect(kept(again).find((f) => f.type === '画像')!.images).toEqual(kept(first).find((f) => f.type === '画像')!.images);
  });

  test('読む → 書く を2回くり返しても、保管した物は増えたり減ったりしない', () => {
    const first = importJww(withScale(createDocument('a'), 100), source()).doc;
    const twice = importJww(createDocument('c'), exportJww(importJww(withScale(createDocument('b'), 100), exportJww(first).bytes).doc).bytes).doc;
    expect(kinds(twice)).toEqual(ALL);
  });

  test('本物のジェイダブリューキャド 10.03.8 が保存した JWW（Unicode）の点と設定の文字も、書いて読み戻せる', () => {
    const real = new Uint8Array(readFileSync(new URL('../fixtures/m5/jwcad-resaved.jww', import.meta.url)));
    const first = importJww(createDocument('a'), real);
    expect(first.report.kept).toEqual({ 点: 3, 'ジェイダブリューキャドの設定の文字': 6 }); // 点は CAD MIX が書いた継手
    const again = readJww(exportJww(first.doc).bytes);
    expect(again.kept.map((k) => k.type).sort()).toEqual(kinds(first.doc));
  });

  test('レイヤーの保管を消すと、その記録は書かない', () => {
    const doc = importJww(withScale(createDocument('a'), 100), source()).doc;
    const wall = doc.layers.find((l) => l.name === '下図_1階_壁')!.id;
    const again = importJww(createDocument('b'), exportJww(removeKept(doc, wall).doc).bytes).doc;
    expect(kinds(again)).toEqual(['点']);
  });

  test('ブロックの定義がある JWW も、保管した記録と一緒に正しく書ける（クラスの番号が合う）', () => {
    const bytes = buildJww(700, [block(0, 0, 1, 1, 0, 1), ten(3, 3, false), solid([[0, 0], [1, 0], [1, 1], [0, 1]])], [{ number: 1, name: 'b', recs: [sen(0, 0, 1, 0)] }], { scales: [50] });
    const doc = importJww(createDocument('a'), bytes).doc;
    const again = readJww(exportJww(doc).bytes);
    expect(again.kept.map((k) => k.type).sort()).toEqual(['ソリッド（塗りつぶし）', '点']);
  });
});

describe('ほかの形式に書き出す時', () => {
  test('DXF・IFC には書けないと知らせ、DXF はそのまま正しく書ける', () => {
    const doc = importJww(createDocument('a'), source()).doc;
    for (const f of ['dxf-r12', 'dxf-r2018', 'ifc4', 'ifc2x3'] as const) {
      expect(exportLosses(doc, f).map((x) => x.text)).toContain('JWW から保管した物（7 個）は、この形式には書けません（.cadmix と JWW には残ります）');
    }
    const tmp = mkdtempSync(join(tmpdir(), 'cadmix-keep-jww-'));
    const file = join(tmp, 'kept.dxf');
    writeFileSync(file, encodeDxf(exportDxf(doc, { version: 'R2018' }), 'R2018'));
    const out = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' })) as { errors: string[]; fixes: string[] };
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
    expect(exportIfc(doc, { schema: 'IFC4' })).not.toContain('CDataTen');
  });
});
