// M6 Task 9：相手の CAD 固有の情報（CAD MIX が読まない図形・ほかのアプリのおまけ情報）を保管して、DXF に書き戻す
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { importDxf } from '../../src/formats/dxf-import';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { openCadmixDxf } from '../../src/formats/dxf-restore';
import { exportLosses } from '../../src/formats/losses';
import type { CadmixDocument } from '../../src/core/types';
import { keptOnLayer, removeKept } from '../../src/core/layers';

const fx = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', 'm6', name)));
const tmp = mkdtempSync(join(tmpdir(), 'cadmix-foreign-'));
type Check = { errors: string[]; fixes: string[]; hatches: { layer: string; color: number; pattern: string; solid: number; paths: unknown[] }[]; points: [number, number, string][]; other_xdata: [string, string, unknown[]][]; appids: string[] };
function check(d: CadmixDocument, version: 'R12' | 'R2018'): Check {
  const f = join(tmp, `x-${version}-${Math.random().toString(36).slice(2)}.dxf`);
  writeFileSync(f, encodeDxf(exportDxf(d, { version }), version));
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), f], { encoding: 'utf8' })) as Check;
}
const under = (name: string) => importDxf(createDocument('a'), fx(name));

describe('読む時に保管する', () => {
  test('R2018：ハッチ・点は保管し、線に付いたほかのアプリのおまけ情報も、その線の物として残す', () => {
    const { doc, report } = under('foreign-r2018.dxf');
    expect(validateDocument(doc)).toEqual([]);
    const ents = (doc.foreign ?? []).filter((f) => f.kind === 'entity');
    expect(ents.map((f) => f.type).sort()).toEqual(['HATCH', 'POINT']);
    const layerName = (id: string) => doc.layers.find((l) => l.id === id)!.name;
    expect(ents.map((f) => (f.kind === 'entity' ? [f.type, layerName(f.layerId)] : [])).sort()).toEqual([['HATCH', '下図_仕上'], ['POINT', '下図_壁']]);
    const xd = (doc.foreign ?? []).filter((f) => f.kind === 'xdata');
    expect(xd).toHaveLength(1);
    const owner = xd[0]!.kind === 'xdata' ? doc.entities[xd[0]!.ownerId] : undefined;
    expect(owner?.kind).toBe('line');
    expect(xd[0]!.type).toBe('OTHERAPP');
    expect(report.kept).toEqual({ HATCH: 1, POINT: 1 });
    expect(report.skipped.HATCH).toBeUndefined();
    expect(report.skipped.POINT).toBeUndefined();
  });

  test('単位が mm でない時は、位置がずれるので保管しない（数だけ知らせる）', () => {
    const { doc, report } = importDxf(createDocument('a'), fx('foreign-r2018.dxf'), { unitsMm: 10 });
    expect(doc.foreign ?? []).toEqual([]);
    expect(report.skipped).toMatchObject({ HATCH: 1, POINT: 1 });
  });

  test('.cadmix に保存して開いても同じ。foreign の無い古い図面も開ける', () => {
    const { doc } = under('foreign-r2018.dxf');
    expect(parseDocument(serializeDocument(doc)).foreign).toEqual(doc.foreign);
    const old = createDocument('古い');
    expect('foreign' in old).toBe(false);
    expect(parseDocument(serializeDocument(old)).foreign).toBeUndefined();
  });

  test('foreign の形がおかしい図面は、理由を出す', () => {
    const { doc } = under('foreign-r2018.dxf');
    const bad = { ...doc, foreign: [{ source: 'dxf', kind: 'entity', type: 'HATCH', layerId: 'nope', codes: [[8, 'x']] }] } as unknown as CadmixDocument;
    expect(validateDocument(bad).join('\n')).toContain('相手の CAD の図形（HATCH）のレイヤーがありません');
    const bad2 = { ...doc, foreign: [{ source: 'dxf', kind: 'entity', type: 'HATCH', layerId: doc.layers[0]!.id, codes: [['8', 1]] }] } as unknown as CadmixDocument;
    expect(validateDocument(bad2).join('\n')).toContain('相手の CAD の情報の形が違います');
  });
});

describe('DXF に書き戻す', () => {
  test('R2018 で書き出すと、同じハッチ・点・おまけ情報が ezdxf で読める（エラー0・修正0）', () => {
    const out = check(under('foreign-r2018.dxf').doc, 'R2018');
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
    expect(out.hatches).toEqual([{ layer: '下図_仕上', color: 3, pattern: 'SOLID', solid: 1, paths: [[[0, 0], [500, 0], [500, 500], [0, 500]]] }]);
    expect(out.points).toEqual([[100, 100, '下図_壁']]);
    expect(out.other_xdata).toEqual([['LINE', 'OTHERAPP', ['OTHERAPP', 'wall-id=42', 3.5]]]);
    expect(out.appids).toContain('OTHERAPP');
  });

  test('R12 で書き出すと、R12 にある点とおまけ情報は残り、ハッチは書かない（エラー0・修正0）', () => {
    const out = check(under('foreign-r2018.dxf').doc, 'R12');
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
    expect(out.hatches).toEqual([]);
    expect(out.points).toEqual([[100, 100, '下図_壁']]);
    expect(out.other_xdata).toEqual([['LINE', 'OTHERAPP', ['OTHERAPP', 'wall-id=42', 3.5]]]);
  });

  test('R12 の DXF から保管した点とおまけ情報を、R2018 でも書ける', () => {
    const out = check(under('foreign-r12.dxf').doc, 'R2018');
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
    expect(out.points).toEqual([[300, 400, '下図_WALL']]);
    expect(out.other_xdata).toEqual([['LINE', 'OTHERAPP', ['OTHERAPP', 'r12-wall', 7]]]);
  });

  test('CAD MIX の DXF を「開く」で開き直しても、保管した情報は残る（R2018）', () => {
    const { doc } = under('foreign-r2018.dxf');
    const back = openCadmixDxf(encodeDxf(exportDxf(doc, { version: 'R2018' }), 'R2018'), 'x.dxf').doc;
    expect(validateDocument(back)).toEqual([]);
    const name = (id: string) => back.layers.find((l) => l.id === id)!.name;
    expect((back.foreign ?? []).filter((f) => f.kind === 'entity').map((f) => (f.kind === 'entity' ? [f.type, name(f.layerId)] : [])).sort()).toEqual([['HATCH', '下図_仕上'], ['POINT', '下図_壁']]);
    const out = check(back, 'R2018');
    expect(out.errors).toEqual([]);
    expect(out.hatches).toHaveLength(1);
    expect(out.other_xdata).toEqual([['LINE', 'OTHERAPP', ['OTHERAPP', 'wall-id=42', 3.5]]]);
  });

  test('おまけ情報の持ち主の線を消すと、おまけ情報は書かない', () => {
    const { doc } = under('foreign-r2018.dxf');
    const xd = doc.foreign!.find((f) => f.kind === 'xdata')!;
    const owner = xd.kind === 'xdata' ? xd.ownerId : '';
    const { [owner]: _gone, ...rest } = doc.entities;
    const out = check({ ...doc, entities: rest }, 'R2018');
    expect(out.errors).toEqual([]);
    expect(out.other_xdata).toEqual([]);
  });
});

describe('欠ける情報の報告', () => {
  test('JWW・IFC では書き出せない、R12 ではハッチを書けないと知らせる', () => {
    const { doc } = under('foreign-r2018.dxf');
    const texts = (f: Parameters<typeof exportLosses>[1]) => exportLosses(doc, f).map((x) => x.text);
    for (const f of ['jww', 'ifc4', 'ifc2x3'] as const) expect(texts(f)).toContain('DXF から保管した相手の CAD の情報 3 個は書き出せません（.cadmix と DXF には残ります）');
    expect(texts('dxf-r12')).toContain('R12 には無い種類の相手の CAD の図形（HATCH 1 個）は書けません。R2018 なら残ります');
    expect(texts('dxf-r2018').join('\n')).not.toMatch(/書き出せません|書けません/);
  });
});

describe('保管した図形を見る・消す', () => {
  test('レイヤーごとに数え、消せる。消しても元の図面は変わらない（元に戻せる）', () => {
    const { doc } = under('foreign-r2018.dxf');
    const finish = doc.layers.find((l) => l.name === '下図_仕上')!.id;
    expect(keptOnLayer(doc, finish)).toEqual({ HATCH: 1 });
    const r = removeKept(doc, finish);
    expect(r.removed).toBe(1);
    expect(keptOnLayer(r.doc, finish)).toEqual({});
    expect(keptOnLayer(doc, finish)).toEqual({ HATCH: 1 });
    // ほかのレイヤーの点と、線のおまけ情報は残る
    expect((r.doc.foreign ?? []).map((f) => f.type).sort()).toEqual(['OTHERAPP', 'POINT']);
    expect(check(r.doc, 'R2018').hatches).toEqual([]);
  });

  test('DXF で書き出す時、保管した図形は読み込んだ時の位置のまま書くと知らせる', () => {
    const { doc } = under('foreign-r2018.dxf');
    for (const f of ['dxf-r12', 'dxf-r2018'] as const) {
      expect(exportLosses(doc, f).map((x) => x.text)).toContain('保管した相手の CAD の図形（2 個）は、読み込んだ時の位置のまま書きます。下図を動かした時は、レイヤーの設定で消せます');
    }
  });
});
