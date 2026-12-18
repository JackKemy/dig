// M5：往復の試験（ラウンドトリップ）の判定の係。
// ほかの CAD が保存し直したファイルを、元の図面と比べて、仕様書 3-1 の項目ごとに結果を出す。
// ほかの CAD のまねは2つ：CAD MIX 自身で JWW を読み戻して少し直して書き直す／ezdxf で DXF を保存し直す。
import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CadmixDocument, Entity } from '../../src/core/types';
import { parseDocument } from '../../src/core/doc';
import { exportJww } from '../../src/formats/jww';
import { readJww } from '../../src/formats/jww-import';
import { encodeDxf, exportDxf, type DxfVersion } from '../../src/formats/dxf';
import { checkRoundTrip, formatReport, ROUNDTRIP_TOLERANCE_MM, type RoundTripReport } from '../../src/formats/roundtrip';

const SAMPLES = join(__dirname, '..', '..', '..', 'replica', 'samples');
/** M4 の見本（.jww・.dxf）の元の図面。見本はこの図面を CAD MIX で書き出した物 */
const original = () => parseDocument(readFileSync(join(SAMPLES, 'cadmix-sample-M3.cadmix'), 'utf8'));
const item = (r: RoundTripReport, name: string) => {
  const it = r.items.find((i) => i.item === name);
  if (!it) throw new Error(`項目がありません：${name}`);
  return it;
};

/** ほかの CAD のまね（JWW）：CAD MIX の JWW を読み戻し、図形を直して、同じレイヤーの並びで書き直す。
 *  読み戻すと継手の点は消える（CAD MIX は JWW の点を読まないため）ので、点の消えたことも試せる */
function resaveJww(doc: CadmixDocument, edit: (ents: Entity[]) => Entity[] = (e) => e): Uint8Array {
  const rd = readJww(exportJww(doc).bytes);
  const sheet = doc.sheets[0]!;
  const byName = new Map(doc.layers.map((l) => [l.name, l.id] as const));
  const ents = rd.items.map((it, i) => ({ ...it.e, id: `e${i}`, layerId: byName.get(it.layer.slice(sheet.name.length + 1))!, sheetId: sheet.id }) as Entity);
  const edited = edit(ents);
  return exportJww({ ...doc, entities: Object.fromEntries(edited.map((e) => [e.id, e])), mep: {}, ports: {} }).bytes;
}
const moveLine = (dx: number) => (ents: Entity[]) => ents.map((e) => (e.kind === 'line' && e.a.x === 7000 && e.a.y === -800 ? { ...e, b: { x: e.b.x + dx, y: e.b.y } } : e));

describe('M5 往復の試験：JWW', () => {
  test('M4 の見本の JWW は、元の図面（M3 の .cadmix）を書き出した物と同じ', () => {
    expect(Buffer.from(exportJww(original()).bytes).equals(readFileSync(join(SAMPLES, 'cadmix-sample-M4.jww')))).toBe(true);
  });

  test('CAD MIX の JWW そのものは、ファイルから分かる項目がすべて合格', () => {
    const doc = original();
    const r = checkRoundTrip({ original: doc, resaved: { bytes: exportJww(doc).bytes, name: 'そのまま.jww' } });
    expect(r.format).toBe('jww');
    for (const name of ['ファイル認識', '図面表示', '座標・寸法', '再読み込み', '情報欠損']) expect(item(r, name).verdict, name).toBe('合格');
    for (const name of ['図形編集', '再保存']) expect(item(r, name).verdict).toBe('相手のキャドで確認');
    expect(item(r, '配管編集').verdict).toBe('対象外');
    expect(item(r, '属性情報').verdict).toBe('対象外');
    expect(item(r, '接続情報').verdict).toBe('対象外');
    expect(r.shapes.missing).toEqual([]);
    expect(r.shapes.moved).toEqual([]);
    expect(r.shapes.added).toEqual([]);
    // 線 3（作図）＋管 4 本の線、円 1（立て管）、文字 2＋管の文字 5
    expect(r.shapes.counts.line).toEqual({ expected: 7, actual: 7 });
    expect(r.shapes.counts.circle).toEqual({ expected: 1, actual: 1 });
    expect(r.shapes.counts.text).toEqual({ expected: 7, actual: 7 });
    expect(r.points).toEqual({ expected: 3, actual: 3 });
    expect(r.shapes.maxDeviation).toBeLessThan(1e-6);
    expect(r.scale).toEqual({ expected: 50, actual: 50 });
  });

  test('元の見本ファイル（.jww）を元にしても比べられる', () => {
    const bytes = readFileSync(join(SAMPLES, 'cadmix-sample-M4.jww'));
    const r = checkRoundTrip({ original: { bytes, name: 'cadmix-sample-M4.jww' }, resaved: { bytes, name: 'x.jww' } });
    expect(item(r, '図面表示').verdict).toBe('合格');
    expect(item(r, '座標・寸法').verdict).toBe('合格');
  });

  test('線を動かし、文字を1つ消して保存し直すと、動いた線・消えた文字・消えた継手の点を知らせる', () => {
    const doc = original();
    const bytes = resaveJww(doc, (ents) => moveLine(5)(ents).filter((e) => !(e.kind === 'text' && e.text === '洗面器')));
    const r = checkRoundTrip({ original: doc, resaved: { bytes, name: 'jwcad-resaved.jww' } });
    expect(item(r, 'ファイル認識').verdict).toBe('合格');
    expect(item(r, '図面表示').verdict).toBe('不合格');
    expect(r.shapes.missing).toHaveLength(1);
    expect(r.shapes.missing[0]).toMatchObject({ kind: 'text', layer: '1階 平面図_作図' });
    expect(r.shapes.missing[0]!.label).toContain('洗面器');
    expect(r.shapes.moved).toHaveLength(1);
    expect(r.shapes.moved[0]).toMatchObject({ kind: 'line', layer: '1階 平面図_作図' });
    expect(r.shapes.moved[0]!.deviation).toBeCloseTo(5, 6);
    expect(item(r, '座標・寸法').verdict).toBe('要確認');
    expect(item(r, '図形編集').detail).toContain('動いた図形 1');
    expect(item(r, '図形編集').detail).toContain('消えた図形 1');
    expect(r.points).toEqual({ expected: 3, actual: 0 });
    expect(item(r, '情報欠損').verdict).toBe('要確認');
    expect(r.losses.join('\n')).toContain('点（継手の印）3 個');
    expect(r.losses.join('\n')).toContain('文字 1 個');
    expect(item(r, '再読み込み').verdict).toBe('合格');
  });

  test(`許容誤差（${ROUNDTRIP_TOLERANCE_MM} ミリ）より小さいずれは合格、大きいずれは知らせる`, () => {
    const doc = original();
    const small = checkRoundTrip({ original: doc, resaved: { bytes: resaveJww(doc, moveLine(0.004)), name: 'a.jww' } });
    expect(small.shapes.moved).toEqual([]);
    expect(item(small, '座標・寸法').verdict).toBe('合格');
    expect(small.shapes.maxDeviation).toBeCloseTo(0.004, 6);
    const big = checkRoundTrip({ original: doc, resaved: { bytes: resaveJww(doc, moveLine(0.02)), name: 'b.jww' } });
    expect(big.shapes.moved).toHaveLength(1);
    expect(item(big, '座標・寸法').verdict).toBe('要確認');
  });

  test('ほかのキャドがレイヤーの名前を変えた時は、名前の変化として知らせる（図形は欠けていない）', () => {
    const doc = original();
    const renamed = { ...doc, layers: doc.layers.map((l) => (l.name === '作図' ? { ...l, name: '0-1' } : l)) };
    const r = checkRoundTrip({ original: doc, resaved: { bytes: exportJww(renamed).bytes, name: 'c.jww' } });
    expect(item(r, '図面表示').verdict).toBe('合格');
    expect(r.shapes.layerRenames).toEqual([{ from: '1階 平面図_作図', to: '1階 平面図_0-1', count: 5 }]);
    expect(r.losses.join('\n')).toContain('レイヤーの名前');
  });

  test('図面全体が同じだけずれた時は、ずれを見つけて、形と寸法はずれを引いて比べる', () => {
    const doc = original();
    const shift = (ents: Entity[]) => ents.map((e) => {
      const t = (p: { x: number; y: number }) => ({ x: p.x + 100, y: p.y + 200 });
      return e.kind === 'line' ? { ...e, a: t(e.a), b: t(e.b) } : e.kind === 'circle' ? { ...e, c: t(e.c) } : e.kind === 'text' ? { ...e, at: t(e.at) } : e;
    });
    const r = checkRoundTrip({ original: doc, resaved: { bytes: resaveJww(doc, shift), name: 'e.jww' } });
    expect(r.shapes.shift!.x).toBeCloseTo(100, 6);
    expect(r.shapes.shift!.y).toBeCloseTo(200, 6);
    expect(r.shapes.moved).toEqual([]);
    expect(r.shapes.missing).toEqual([]);
    expect(item(r, '図面表示').verdict).toBe('合格');
    expect(item(r, '座標・寸法').verdict).toBe('要確認');
    expect(item(r, '座標・寸法').detail).toContain('図面全体が (100, 200) ミリずれていた');
  });

  test('開けないファイルは、ファイル認識が不合格で理由を出す（落ちない）', () => {
    const r = checkRoundTrip({ original: original(), resaved: { bytes: new TextEncoder().encode('JwwData.\x2c\x01\x00\x00broken'), name: 'd.jww' } });
    expect(item(r, 'ファイル認識').verdict).toBe('不合格');
    expect(item(r, 'ファイル認識').detail).toContain('JWW');
    expect(item(r, '図面表示').verdict).toBe('判定できない');
    expect(item(r, '再読み込み').verdict).toBe('不合格');
  });

  test('結果を表の文にする', () => {
    const doc = original();
    const r = checkRoundTrip({ original: doc, resaved: { bytes: resaveJww(doc, moveLine(5)), name: 'jwcad-resaved.jww' } });
    const md = formatReport(r);
    expect(md).toContain('| 確かめること | 結果 | くわしく |');
    expect(md).toContain('| ファイル認識 | 合格 |');
    expect(md).toContain('jwcad-resaved.jww');
    expect(md).toContain('動いた図形');
  });
});

const hasEzdxf = spawnSync('python3', ['-c', 'import ezdxf'], { encoding: 'utf8' }).status === 0;

/** ezdxf（別の作り手の道具）で DXF を開いて保存し直す */
function resaveWithEzdxf(doc: CadmixDocument, version: DxfVersion, stripXdata: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'cadmix-m5-'));
  const src = join(dir, 'in.dxf'), dst = join(dir, 'out.dxf');
  writeFileSync(src, encodeDxf(exportDxf(doc, { version }), version));
  const info = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'resave_dxf.py'), src, dst, ...(stripXdata ? ['--strip-xdata'] : [])], { encoding: 'utf8' }));
  return { bytes: new Uint8Array(readFileSync(dst)), info };
}

describe.skipIf(!hasEzdxf)('M5 往復の試験：ezdxf で保存し直した DXF', () => {
  test('M4 の見本の DXF は、元の図面（M3 の .cadmix）を R2018 で書き出した物と同じ', () => {
    expect(Buffer.from(encodeDxf(exportDxf(original(), { version: 'R2018' }), 'R2018')).equals(readFileSync(join(SAMPLES, 'cadmix-sample-M4.dxf')))).toBe(true);
  });

  for (const version of ['R12', 'R2018'] as const) {
    test(`${version}：おまけ情報が残れば、管 5・継手 3・つながり 7 が管径などごと戻る`, () => {
      const doc = original();
      const { bytes, info } = resaveWithEzdxf(doc, version, false);
      expect(info.stripped).toBe(0);
      const r = checkRoundTrip({ original: doc, resaved: { bytes, name: `ezdxf-${version}.dxf` } });
      expect(r.format).toBe('dxf');
      for (const name of ['ファイル認識', '図面表示', '座標・寸法', '属性情報', '接続情報', '再読み込み', '情報欠損']) expect(item(r, name).verdict, name).toBe('合格');
      expect(item(r, '配管編集').verdict).toBe('相手のキャドで確認');
      expect(r.pipes).toMatchObject({ xdata: true, expected: { segments: 5, fittings: 3, links: 7 }, restored: { segments: 5, fittings: 3, links: 7, unconnected: 0, lostFittings: 0, keptAsLines: 0 }, sameAttrs: 5, diffAttrs: [] });
      expect(r.shapes.missing).toEqual([]);
      expect(r.points).toEqual({ expected: 3, actual: 3 });
    });

    test(`${version}：おまけ情報が消えると、管は線のまま。属性・接続は不合格と知らせる`, () => {
      const doc = original();
      const { bytes, info } = resaveWithEzdxf(doc, version, true);
      expect(info.stripped).toBe(5 + 5 + 3); // 管 5・管の文字 5・継手 3
      const r = checkRoundTrip({ original: doc, resaved: { bytes, name: `ezdxf-${version}-noxdata.dxf` } });
      expect(item(r, '図面表示').verdict).toBe('合格'); // 線・円・文字としては全部ある
      expect(item(r, '座標・寸法').verdict).toBe('合格');
      expect(item(r, '属性情報').verdict).toBe('不合格');
      expect(item(r, '接続情報').verdict).toBe('不合格');
      expect(item(r, '再読み込み').verdict).toBe('合格');
      expect(r.pipes).toMatchObject({ xdata: false, restored: { segments: 0, fittings: 0, links: 0 } });
      expect(item(r, '情報欠損').verdict).toBe('要確認');
      expect(r.losses.join('\n')).toContain('管 5 本');
    });
  }

  test('DXF の管の線を1本消すと、戻らなかった管・つながりを数で知らせる', () => {
    const doc = original();
    const { bytes } = resaveWithEzdxf(doc, 'R2018', false);
    // 75A の枝管（3000,0 → 3000,2000）の LINE を消す：ezdxf が書いた文字の中から、その図形のまとまりを取り除く
    const text = new TextDecoder().decode(bytes);
    const parts = text.split(/\r?\n(?=[ ]*0\r?\n[A-Z_]+\r?\n)/);
    const kept = parts.filter((p) => !(/^\s*0\r?\nLINE\r?\n/.test(p) && p.includes('size=75A') && /\n\s*11\r?\n\s*3000(\.0)?\r?\n\s*21\r?\n\s*2000(\.0)?\r?\n/.test(p)));
    expect(kept.length).toBe(parts.length - 1);
    const r = checkRoundTrip({ original: doc, resaved: { bytes: new TextEncoder().encode(kept.join('\n')), name: 'cut.dxf' } });
    expect(r.pipes!.restored.segments).toBe(4);
    expect(r.pipes!.missingSegments).toBe(1);
    expect(r.pipes!.restored.links).toBeLessThan(7);
    expect(item(r, '属性情報').verdict).toBe('不合格');
    expect(item(r, '接続情報').verdict).toBe('不合格');
    expect(item(r, '図面表示').verdict).toBe('不合格');
  });
});

// 本物の Jw_cad 10.03.8 が保存し直したファイル（オーナーのPCで、cadmix-sample-M4.jww を開いて直さずに保存した物）
const M5 = join(__dirname, '..', 'fixtures', 'm5');
describe('M5 往復の試験：本物のジェイダブリューキャドが保存し直したファイル', () => {
  test('JWW：図形はすべて同じ位置のまま。ジェイダブリューキャドが足した設定の文字 6 個は、欠けた情報ではなく知らせるだけ', () => {
    const r = checkRoundTrip({ original: original(), resaved: { bytes: new Uint8Array(readFileSync(join(M5, 'jwcad-resaved.jww'))), name: 'jwcad-resaved.jww' } });
    expect(r.version).toBe('JWW 7.00');
    expect(r.encoding).toBe('utf-16'); // Jw_cad 10 は文字を Unicode で書く
    for (const name of ['ファイル認識', '図面表示', '座標・寸法', '再読み込み', '情報欠損']) expect(item(r, name).verdict, name).toBe('合格');
    expect(r.shapes.matched).toBe(15);
    expect(r.shapes.maxDeviation).toBeLessThan(1e-6);
    expect(r.shapes.added).toEqual([]);
    expect(r.shapes.layerRenames).toEqual([]);
    expect(r.points).toEqual({ expected: 3, actual: 3 });
    expect(r.scale).toEqual({ expected: 50, actual: 50 });
    expect(r.notes.join('\n')).toContain('設定の文字 6 個');
  });

  test('JWW：ジェイダブリューキャドで文字「洗面器」を消して保存した物は、消えた文字 1 個だけを見つけ、ほかの 14 個は同じ位置のまま', () => {
    const r = checkRoundTrip({ original: original(), resaved: { bytes: new Uint8Array(readFileSync(join(M5, 'jwcad-edited.jww'))), name: 'jwcad-edited.jww' } });
    expect(item(r, 'ファイル認識').verdict).toBe('合格');
    expect(item(r, '図面表示').verdict).toBe('不合格');
    expect(r.shapes.missing).toHaveLength(1);
    expect(r.shapes.missing[0]).toMatchObject({ kind: 'text', layer: '1階 平面図_作図' });
    expect(r.shapes.missing[0]!.label).toContain('洗面器');
    expect(r.shapes.moved).toEqual([]);
    expect(r.shapes.added).toEqual([]);
    expect(r.shapes.matched).toBe(14);
    expect(r.shapes.maxDeviation).toBeLessThan(1e-6);
    expect(item(r, '座標・寸法').verdict).toBe('合格');
    expect(item(r, '図形編集').detail).toContain('消えた図形 1');
    expect(r.points).toEqual({ expected: 3, actual: 3 });
    expect(item(r, '情報欠損').verdict).toBe('要確認');
    expect(item(r, '再読み込み').verdict).toBe('合格');
  });

  test('DXF：ジェイダブリューキャドは原点を用紙の左下に動かす（A3・1/50 で 10500, 7425 ミリ）。形と寸法は同じ。管の情報は消える', () => {
    const r = checkRoundTrip({ original: original(), resaved: { bytes: new Uint8Array(readFileSync(join(M5, 'jwcad-resaved.dxf'))), name: 'jwcad-resaved.dxf' } });
    expect(r.version).toBe('AC1009');
    expect(r.encoding).toBe('shift_jis');
    expect(item(r, 'ファイル認識').verdict).toBe('合格');
    expect(item(r, '図面表示').verdict).toBe('合格');
    expect(r.shapes.shift!.x).toBeCloseTo(10500, 6);
    expect(r.shapes.shift!.y).toBeCloseTo(7425, 6);
    expect(r.shapes.matched).toBe(15);
    expect(r.shapes.maxDeviation).toBeLessThan(1e-6);
    expect(item(r, '座標・寸法').verdict).toBe('要確認');
    expect(r.shapes.layerRenames).toEqual(expect.arrayContaining([expect.objectContaining({ to: '_0-1_作図', count: 5 }), expect.objectContaining({ to: '_0-4_排水', count: 10 })]));
    expect(r.points).toEqual({ expected: 3, actual: 3 });
    expect(r.pipes).toMatchObject({ xdata: false, restored: { segments: 0 } });
    expect(item(r, '属性情報').verdict).toBe('不合格');
    expect(item(r, '接続情報').verdict).toBe('不合格');
    expect(item(r, '再読み込み').verdict).toBe('合格');
  });
});
