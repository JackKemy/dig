// M7 助手A：M6 の後回しの直し（DXF の保管した図形の順番・APPID・1005、R12 の欠ける文字）
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importDxf } from '../../src/formats/dxf-import';
import { encodeDxf, exportDxf, type DxfVersion } from '../../src/formats/dxf';
import { exportLosses } from '../../src/formats/losses';
import type { CadmixDocument, ForeignItem } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';
import { createDocument } from '../../src/core/doc';
import { drawLayerId } from '../../src/core/entities';
import { clickPoint } from '../../src/app/tools';

const fx = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', 'm6', name)));
const tmp = mkdtempSync(join(tmpdir(), 'cadmix-m7a-'));
type Check = { errors: string[]; fixes: string[]; appids: string[]; other_xdata: [string, string, unknown[]][] };
function check(d: CadmixDocument, version: DxfVersion): Check {
  const f = join(tmp, `x-${version}-${Math.random().toString(36).slice(2)}.dxf`);
  writeFileSync(f, encodeDxf(exportDxf(d, { version }), version));
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), f], { encoding: 'utf8' })) as Check;
}
/** DXF の組を [番号, 値] の並びにする */
const groups = (text: string): [number, string][] => {
  const ls = text.split(/\r?\n/);
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < ls.length; i += 2) out.push([Number(ls[i]!.trim()), ls[i + 1]!]);
  return out;
};
/** ENTITIES の図形を [種類, レイヤー] の並びで */
const entityList = (text: string): [string, string][] => {
  const g = groups(text);
  const s = g.findIndex(([c, v], i) => c === 2 && v === 'ENTITIES' && g[i - 1]?.[1] === 'SECTION');
  const out: [string, string][] = [];
  for (let i = s + 1; i < g.length; i++) {
    const [c, v] = g[i]!;
    if (c !== 0) continue;
    if (v === 'ENDSEC') break;
    let layer = '';
    for (let j = i + 1; j < g.length && g[j]![0] !== 0; j++) if (g[j]![0] === 8) { layer = g[j]![1]; break; }
    out.push([v, layer]);
  }
  return out;
};
/** APPID 表の名前 */
const appIds = (text: string): string[] => {
  const g = groups(text);
  const out: string[] = [];
  for (let i = 0; i < g.length; i++) if (g[i]![0] === 0 && g[i]![1] === 'APPID') { for (let j = i + 1; j < g.length && g[j]![0] !== 0; j++) if (g[j]![0] === 2) { out.push(g[j]![1]); break; } }
  return out;
};

describe('1. 保管した図形（ハッチなど）は、管と一般の図形より先に書く', () => {
  test.each(['R12', 'R2018'] as const)('%s：保管した図形が、管の線・一般の線より前にある', (version) => {
    const { doc } = importDxf(toiletDrain(), fx('foreign-r2018.dxf'));
    const text = exportDxf(doc, { version });
    const ents = entityList(text);
    const kept = version === 'R2018' ? ents.findIndex(([t]) => t === 'HATCH') : ents.findIndex(([t, l]) => t === 'POINT' && l === '下図_壁');
    const firstLine = ents.findIndex(([t]) => t === 'LINE');
    expect(kept).toBeGreaterThanOrEqual(0);
    expect(firstLine).toBeGreaterThanOrEqual(0);
    expect(kept).toBeLessThan(firstLine);
    const out = check(doc, version);
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
  });
});

/** 線1本と、そのおまけ情報を足した図面 */
function withXdata(apps: { app: string; codes: [number, string][] }[]): CadmixDocument {
  const { doc } = importDxf(toiletDrain(), fx('foreign-r2018.dxf'));
  const owner = Object.values(doc.entities).find((e) => e.kind === 'line')!.id;
  const extra: ForeignItem[] = apps.map((a) => ({ source: 'dxf', kind: 'xdata', type: a.app, ownerId: owner, codes: [[1001, a.app], ...a.codes] }));
  return { ...doc, foreign: [...(doc.foreign ?? []).filter((f) => f.kind === 'entity'), ...extra] };
}

describe('2. APPID の名前は、大文字小文字をまとめて1つにする', () => {
  test.each(['R12', 'R2018'] as const)('%s：MyApp と MYAPP は1つ。cadmix・acad（小文字）も重ねない', (version) => {
    const doc = withXdata([
      { app: 'MyApp', codes: [[1000, 'a']] }, { app: 'MYAPP', codes: [[1000, 'b']] },
      { app: 'cadmix', codes: [[1000, 'c']] }, { app: 'Acad', codes: [[1000, 'd']] },
    ]);
    const ids = appIds(exportDxf(doc, { version })).map((s) => s.toUpperCase());
    expect(ids.filter((s) => s === 'MYAPP')).toHaveLength(1);
    expect(ids.filter((s) => s === 'CADMIX')).toHaveLength(1);
    expect(ids.filter((s) => s === 'ACAD')).toHaveLength(version === 'R2018' ? 1 : 0);
    expect(new Set(ids).size).toBe(ids.length);
    const out = check(doc, version);
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
  });
});

describe('3. 宙に浮く目印（1005）は書かない', () => {
  test.each(['R12', 'R2018'] as const)('%s：おまけ情報の 1005 を外し、ほかの組は残す', (version) => {
    const doc = withXdata([{ app: 'OTHERAPP', codes: [[1000, 'keep-me'], [1005, '1A2B'], [1070, '5']] }]);
    const text = exportDxf(doc, { version });
    expect(groups(text).filter(([c]) => c === 1005)).toEqual([]);
    expect(text).toContain('keep-me');
    const out = check(doc, version);
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
    expect(out.other_xdata).toContainEqual(['LINE', 'OTHERAPP', ['OTHERAPP', 'keep-me', 5]]);
  });
});

describe('4. R12：保管したおまけ情報の文字も、Shift_JIS に無い文字を数える', () => {
  test('おまけ情報の 1000 の文字に、Shift_JIS に無い文字が2つあれば数える', () => {
    const doc = withXdata([{ app: 'OTHERAPP', codes: [[1000, '😀と🎉']] }]);
    const base = withXdata([{ app: 'OTHERAPP', codes: [[1000, 'ふつう']] }]);
    const count = (d: CadmixDocument) => exportLosses(d, 'dxf-r12').find((x) => x.text.startsWith('Shift_JIS にない文字'))?.count ?? 0;
    expect(count(doc) - count(base)).toBe(2);
  });
  test('持ち主の消えたおまけ情報・R12 に書かないハッチの文字は数えない', () => {
    const doc = withXdata([{ app: 'OTHERAPP', codes: [[1000, '😀']] }]);
    const gone = { ...doc, foreign: doc.foreign!.map((f) => (f.kind === 'xdata' ? { ...f, ownerId: 'nobody' } : f)) };
    const hatch = { ...doc, foreign: doc.foreign!.map((f) => (f.kind === 'xdata' ? f : { ...f, codes: [...f.codes, [1001, 'X'], [1000, '😀']] as [number, string][] })) };
    const count = (d: CadmixDocument) => exportLosses(d, 'dxf-r12').find((x) => x.text.startsWith('Shift_JIS にない文字'))?.count ?? 0;
    expect(count(gone)).toBe(0);
    // ハッチ（R12 に書かない）に付けた 😀 は数えず、点（書く）に付けた 😀 は数える。xdata の 😀 で 1
    const types = (hatch.foreign ?? []).filter((f) => f.kind === 'entity').map((f) => f.type).sort();
    expect(types).toEqual(['HATCH', 'POINT']);
    expect(count(hatch)).toBe(1 + 1);
  });
});

describe('7. 円弧の道具：前と同じ点のクリックは使わない', () => {
  const P = (x: number, y: number) => ({ x, y });
  test('1点目と同じ点をクリックしても点を増やさず、短く知らせる。次のクリックで円弧が描ける', () => {
    const d = createDocument('a');
    const c = { doc: d, selection: [], layerId: drawLayerId(d), textHeight: 125 };
    let r = clickPoint('arc', [], P(0, 0), c);
    r = clickPoint('arc', r.pts, P(0, 0), c);
    expect(r.pts).toEqual([P(0, 0)]);
    expect(r.message).toContain('同じ点');
    r = clickPoint('arc', r.pts, P(1000, 1000), c);
    expect(r.pts).toHaveLength(2);
    r = clickPoint('arc', r.pts, P(2000, 0), c);
    expect(r.error).toBeFalsy();
    expect(Object.values(r.doc!.entities).filter((e) => e.kind === 'arc')).toHaveLength(1);
  });
  test('2点目と同じ点を3回目にクリックしても、一直線の知らせにしない', () => {
    const d = createDocument('a');
    const c = { doc: d, selection: [], layerId: drawLayerId(d), textHeight: 125 };
    let r = clickPoint('arc', [], P(0, 0), c);
    r = clickPoint('arc', r.pts, P(1000, 1000), c);
    r = clickPoint('arc', r.pts, P(1000, 1000), c);
    expect(r.pts).toEqual([P(0, 0), P(1000, 1000)]);
    expect(r.message).toContain('同じ点');
    expect(r.message).not.toContain('一直線');
  });
});
