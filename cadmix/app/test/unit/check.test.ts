import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe, setProps, type RouteInput } from '../../src/core/pipe';
import { applySlope, findOutlet } from '../../src/core/slope';
import { checkConnections } from '../../src/core/check';
import { Draft } from '../../src/core/draft';
import type { CadmixDocument, PipeSegment } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });
const R = (points: RouteInput['points'], size = '75A', systemKind: RouteInput['systemKind'] = 'drain'): RouteInput => ({ systemKind, size, material: 'VP', z: 0, points });
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const levels = (d: CadmixDocument, level: string) => checkConnections(d).filter((i) => i.level === level);
const sloped = (d: CadmixDocument, at = P(0, 0)) => applySlope(d, findOutlet(d, at, 1)!, -300).doc;

describe('つながりの確認（checkConnections）', () => {
  test('勾配が無い排水の横管を注意で出す', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0)])).doc;
    const w = levels(d, 'warning');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ title: '排水の横管に勾配がありません', targetId: segs(d)[0]!.id });
  });

  test('給水の横管は勾配が無くてよい', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0)], '20A', 'supply')).doc;
    expect(levels(d, 'warning')).toEqual([]);
  });

  test('表の最小勾配より緩いと注意', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0)])).doc;
    d = applySlope(d, findOutlet(d, P(0, 0), 1)!, -300, { slope: 1 / 200 }).doc;
    expect(levels(d, 'warning').map((i) => i.title)).toEqual(['勾配が緩すぎます（1/200、75A は 1/100 以上）']);
  });

  test('逆勾配を注意で出す（いちばん低いあいた端を出口とみる）', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0), P(3000, 2000)])).doc;
    d = sloped(d);
    // 上流の管だけ、上流側の端を下げて逆勾配にする
    const dr = new Draft(d);
    const up = segs(d).find((s) => s.end.y === 2000)!;
    const e = dr.mep(up.id) as PipeSegment;
    e.end.z -= 30; // 上流の端の管底は FL−280（出口 FL−300 よりは高いまま）
    dr.port(e.portIds[1])!.at.z -= 30;
    const w = levels(dr.done(), 'warning');
    expect(w.map((i) => i.title)).toEqual(['逆勾配です（上流の方が低くなっています）']);
    expect(w[0]!.targetId).toBe(up.id);
  });

  test('開いた端を情報で出す', () => {
    const d = sloped(routePipe(createDocument('a'), R([P(0, 0), P(3000, 0), P(3000, 2000)])).doc);
    const info = levels(d, 'info');
    expect(info).toHaveLength(2);
    expect(info.map((i) => i.title).sort()).toEqual(['つながっていない管の端', '排水の出口（いちばん低い端）'].sort());
  });

  test('管径が違うまま直につながっていると重要', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(1000, 0)])).doc;
    d = routePipe(d, R([P(1000, 0), P(2000, 0)])).doc;
    // setProps はレジューサを入れるので、わざと管径だけ書き換える
    const dr = new Draft(d);
    const s = dr.mep(segs(d).find((x) => x.start.x === 1000)!.id) as PipeSegment;
    s.size = '50A';
    for (const pid of s.portIds) dr.port(pid)!.size = '50A';
    const danger = levels(dr.done(), 'danger');
    expect(danger.map((i) => i.title)).toEqual(['管径が違うまま、じかにつながっています（75A と 50A）']);
  });

  test('問題が無ければ注意・重要は0（勾配をつけた排水、継手入り）', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(6000, 0)], '100A')).doc;
    d = routePipe(d, R([P(3000, 0), P(3000, 2000)])).doc;
    d = setProps(d, [segs(d).find((s) => s.end.y === 2000)!.id], { size: '75A' });
    d = sloped(d);
    expect(levels(d, 'danger')).toEqual([]);
    expect(levels(d, 'warning')).toEqual([]);
  });

  test('項目の id は重ならない', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0)])).doc;
    const ids = checkConnections(d).map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
