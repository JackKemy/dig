// M8 A：ダクト（角・丸）。点を順に置くと、まっすぐな所はダクト、45°・90° に曲がる所はエルボになる。
// 高さはダクトの中心の高さで、1つの道のりは同じ高さ。系統（給気・還気・排気・外気）ごとにレイヤーを作る。
import { describe, expect, test } from 'vitest';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import type { CadmixDocument, DuctFitting, DuctSegment } from '../../src/core/types';
import { addDuctRun, ductOutlines, ductSizeText, DUCT_SIZE_MAX, DUCT_SIZE_MIN, ductProblems, deleteDucts, computeDuctTakeoff } from '../../src/core/duct';
import { DUCT_SYSTEMS } from '../../src/core/catalog';
import { validateDocument } from '../../src/core/validate';

const base = () => createDocument('ダクト');
const run = (doc: CadmixDocument, pts: [number, number][], o: Partial<Parameters<typeof addDuctRun>[1]> = {}) =>
  addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: pts.map(([x, y]) => ({ x, y })), system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700, ...o });
const segs = (d: CadmixDocument) => Object.values(d.ducts ?? {}).filter((e): e is DuctSegment => e.kind === 'duct');
const elbows = (d: CadmixDocument) => Object.values(d.ducts ?? {}).filter((e): e is DuctFitting => e.kind === 'ductElbow');

describe('M8 ダクト：addDuctRun', () => {
  test('系統は給気・還気・排気・外気の4つ', () => {
    expect(Object.keys(DUCT_SYSTEMS)).toEqual(['sa', 'ra', 'ea', 'oa']);
    expect(DUCT_SYSTEMS.sa.name).toBe('給気');
    expect(DUCT_SYSTEMS.oa.mark).toBe('OA');
  });

  test('L 字に3点置くと、ダクト2本と 90° のエルボ1つ。中心の高さと大きさが入る', () => {
    const r = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    const s = segs(r.doc), e = elbows(r.doc);
    expect(s).toHaveLength(2);
    expect(e).toHaveLength(1);
    expect(e[0]!.angle).toBe(90);
    expect(e[0]!.at).toEqual({ x: 5000, y: 0, z: 2700 });
    expect(s[0]!.start).toEqual({ x: 0, y: 0, z: 2700 });
    expect(s.every((x) => x.width === 400 && x.height === 300 && x.shape === 'rect' && x.system === 'sa')).toBe(true);
    expect(new Set([...s, ...e].map((x) => x.runId)).size).toBe(1);
    expect(r.ids).toHaveLength(3);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('まっすぐ続く点はつないで1本、45° の曲がりは 45° のエルボ', () => {
    const r = run(base(), [[0, 0], [1000, 0], [2000, 0], [3000, 1000]]);
    expect(segs(r.doc)).toHaveLength(2);
    expect(elbows(r.doc).map((e) => e.angle)).toEqual([45]);
  });

  test('系統ごとにレイヤーを作り、同じ系統の2本目は同じレイヤーに載る', () => {
    const a = run(base(), [[0, 0], [1000, 0]]);
    const b = run(a.doc, [[0, 1000], [1000, 1000]]);
    const c = run(b.doc, [[0, 2000], [1000, 2000]], { system: 'ea' });
    const layers = c.doc.layers.filter((l) => l.name.startsWith('ダクト'));
    expect(layers.map((l) => l.name)).toEqual(['ダクト 給気', 'ダクト 排気']);
    expect(new Set(segs(c.doc).filter((s) => s.system === 'sa').map((s) => s.layerId)).size).toBe(1);
  });

  test('丸ダクトは直径1つ（幅＝高さ）。大きさの書き方は 400×300 と φ250', () => {
    const r = run(base(), [[0, 0], [1000, 0]], { shape: 'round', width: 250, height: 999 });
    const s = segs(r.doc)[0]!;
    expect(s.height).toBe(250);
    expect(ductSizeText(s)).toBe('φ250');
    expect(ductSizeText({ shape: 'rect', width: 400, height: 300 })).toBe('400×300');
  });

  test('だめな入力は日本語で断る：点が1つ・同じ点・曲がりが 45° でも 90° でもない・大きさが範囲の外', () => {
    const d = base();
    expect(() => run(d, [[0, 0]])).toThrow(/2 つ以上/);
    expect(() => run(d, [[0, 0], [0, 0]])).toThrow(/長さが 0/);
    expect(() => run(d, [[0, 0], [1000, 0], [0, 100]])).toThrow(/45° か 90°/);
    expect(() => run(d, [[0, 0], [1000, 0]], { width: DUCT_SIZE_MIN - 1 })).toThrow(/ダクトの幅/);
    expect(() => run(d, [[0, 0], [1000, 0]], { height: DUCT_SIZE_MAX + 1 })).toThrow(/ダクトの高さ/);
  });
});

describe('M8 ダクト：形・保存・消す・材料表', () => {
  test('平面の形：角ダクトは中心から幅の半分ずつ離れた2本の線。曲がり角では外と内の線が角で合う', () => {
    const r = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    const out = ductOutlines(r.doc);
    expect(out).toHaveLength(2);
    const first = out.find((o) => o.start.x === 0)!;
    const ys = first.lines.map(([p, q]) => [p.y, q.y]).flat().sort((a, b) => a - b);
    expect(ys).toEqual([-200, -200, 200, 200]);
    // 曲がり角の側：外側の線は x=5200 まで、内側は x=4800 まで
    const xs = first.lines.map(([, q]) => q.x).sort((a, b) => a - b);
    expect(xs).toEqual([4800, 5200]);
    expect(first.label).toBe('SA 400×300');
  });

  test('保存して開き直しても同じ。古い図面（ダクトの無い物）はそのまま開ける', () => {
    const r = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    expect(parseDocument(serializeDocument(r.doc)).ducts).toEqual(r.doc.ducts);
    const old = base();
    expect(old.ducts).toBeUndefined();
    expect(parseDocument(serializeDocument(old)).ducts).toBeUndefined();
  });

  test('こわれたダクトの中身は日本語で断る', () => {
    const r = run(base(), [[0, 0], [1000, 0]]);
    const s = segs(r.doc)[0]!;
    expect(ductProblems({ ...r.doc, ducts: { [s.id]: { ...s, width: -1 } } })).toEqual([expect.stringMatching(/ダクト .* の大きさ/)]);
    expect(ductProblems({ ...r.doc, ducts: { [s.id]: { ...s, layerId: 'none' } } })).toEqual([expect.stringMatching(/レイヤーがありません/)]);
    expect(ductProblems({ ...r.doc, ducts: { x: { ...s } } })).toEqual([expect.stringMatching(/番号（id）が合っていません/)]);
    expect(validateDocument({ ...r.doc, ducts: { [s.id]: { ...s, end: { ...s.start } } } }).join()).toMatch(/長さが0/);
  });

  test('ダクトを消すと、そこにくっついたエルボも消える。ほかの道のりは残る', () => {
    const a = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    const b = run(a.doc, [[0, 5000], [1000, 5000]]);
    const first = segs(b.doc).find((s) => s.start.x === 0 && s.start.y === 0)!;
    const r = deleteDucts(b.doc, [first.id]);
    expect(r.count).toBe(1);
    expect(segs(r.doc)).toHaveLength(2);
    expect(elbows(r.doc)).toHaveLength(0);
  });

  test('材料表：ダクトは種類・大きさ・系統ごとの長さ（m）と板の面積（m²）、エルボは個数', () => {
    const a = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    const b = run(a.doc, [[0, 5000], [2000, 5000]], { shape: 'round', width: 200 });
    const rows = computeDuctTakeoff(b.doc);
    expect(rows).toEqual([
      { kind: '角ダクト', size: '400×300', system: '給気', length: 8, area: 11.2, qty: 0 },
      { kind: '丸ダクト', size: 'φ200', system: '給気', length: 2, area: 1.26, qty: 0 },
      { kind: '角エルボ 90°', size: '400×300', system: '給気', length: 0, area: 0, qty: 1 },
    ]);
  });
});

describe('M8 ダクト：選ぶ・レイヤー・道具', () => {
  test('クリックで選べる（ダクトの幅の中）。四角でも選べる。レイヤーはダクトの系統のレイヤー', async () => {
    const { pickAt, rectSelect } = await import('../../src/core/pick');
    const { layerOf, setLayer } = await import('../../src/core/layers');
    const r = run(base(), [[0, 0], [5000, 0]]);
    const s = segs(r.doc)[0]!;
    expect(pickAt(r.doc, { x: 2500, y: 150 }, 10)).toBe(s.id);
    expect(pickAt(r.doc, { x: 2500, y: 400 }, 10)).toBeNull();
    expect(rectSelect(r.doc, { x: -500, y: -500 }, { x: 5500, y: 500 })).toEqual([s.id]);
    expect(rectSelect(r.doc, { x: 3000, y: 500 }, { x: 2000, y: -500 })).toEqual([s.id]);
    expect(layerOf(r.doc, s.id)?.name).toBe('ダクト 給気');
    const locked = setLayer(r.doc, s.layerId, { locked: true });
    expect(pickAt(locked, { x: 2500, y: 0 }, 10)).toBeNull();
  });

  test('道具：点を置いて終えるとダクトを描く。曲がり角が 45°・90° でない点は置けない', async () => {
    const { clickPoint, finishDuct } = await import('../../src/app/tools');
    const doc = base();
    const ctx = { doc, selection: [], layerId: doc.layers[1]!.id, textHeight: 125 };
    let pts = clickPoint('duct', [], { x: 0, y: 0 }, ctx).pts;
    pts = clickPoint('duct', pts, { x: 3000, y: 0 }, ctx).pts;
    const bad = clickPoint('duct', pts, { x: 0, y: 100 }, ctx);
    expect(bad.error).toBe(true);
    expect(bad.message).toMatch(/45° か 90°/);
    pts = clickPoint('duct', pts, { x: 3000, y: 2000 }, ctx).pts;
    const r = finishDuct(pts, { system: 'ea', shape: 'round', width: 200, height: 200, z: 2800 }, ctx);
    expect(r.label).toBe('ダクトを描く');
    expect(r.message).toBe('ダクトを描きました（排気 φ200・ダクト 2 本・エルボ 1 個）');
    expect(Object.keys(r.doc!.ducts!)).toHaveLength(3);
    expect(r.pts).toEqual([]);
    const one = finishDuct([{ x: 0, y: 0 }], { system: 'sa', shape: 'rect', width: 400, height: 300, z: 0 }, ctx);
    expect(one.error).toBe(true);
  });
});
