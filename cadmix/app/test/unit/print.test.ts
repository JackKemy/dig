import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { setLayer } from '../../src/core/layers';
import { PAPER_MM, sheetToSvg } from '../../src/formats/print';

const doc = () => {
  let d = createDocument('A&B <ビル>');
  d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 }).doc;
  return d;
};
const lines = (svg: string) => [...svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"([^>]*)>/g)]
  .map((m) => ({ x1: +m[1]!, y1: +m[2]!, x2: +m[3]!, y2: +m[4]!, rest: m[5]! }));

describe('印刷用の図（sheetToSvg）', () => {
  test('A3 横は 420×297mm、内側の座標も mm', () => {
    const { svg } = sheetToSvg(doc());
    expect(PAPER_MM.A3).toEqual([420, 297]);
    expect(svg).toContain('width="420mm"');
    expect(svg).toContain('height="297mm"');
    expect(svg).toContain('viewBox="0 0 420 297"');
  });

  test('1/50 なら 3000mm の管は用紙の上で 60mm', () => {
    const pipe = lines(sheetToSvg(doc()).svg).find((l) => l.rest.includes('data-kind="pipe"'))!;
    expect(Math.hypot(pipe.x2 - pipe.x1, pipe.y2 - pipe.y1)).toBeCloseTo(60);
  });

  test('表題欄に物件名・図面名・縮尺。文字はエスケープする', () => {
    const { svg } = sheetToSvg(doc());
    expect(svg).toContain('A&amp;B &lt;ビル&gt;');
    expect(svg).toContain('1階 平面図');
    expect(svg).toContain('1/50');
    expect(svg).toContain('D 75A');
  });

  test('隠したレイヤーの物は印刷しない', () => {
    let d = doc();
    d = addEntity(d, { kind: 'text', at: { x: 0, y: 500 }, text: '隠す文字', height: 100, angle: 0, layerId: drawLayerId(d) }).doc;
    expect(sheetToSvg(d).svg).toContain('隠す文字');
    expect(sheetToSvg(setLayer(d, drawLayerId(d), { visible: false })).svg).not.toContain('隠す文字');
  });

  test('用紙に入りきらない時は fits=false で知らせる', () => {
    let d = doc();
    expect(sheetToSvg(d).fits).toBe(true);
    d = addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 30000, y: 0 }, layerId: drawLayerId(d) }).doc; // 1/50 で 600mm
    expect(sheetToSvg(d).fits).toBe(false);
  });

  test('白黒にすると、黒と灰色だけになる', () => {
    const { svg } = sheetToSvg(doc(), { color: false });
    const colors = new Set([...svg.matchAll(/(?:stroke|fill)="(#[0-9a-f]{6})"/gi)].map((m) => m[1]!.toLowerCase()));
    for (const c of colors) expect(['#000000', '#808080', '#ffffff']).toContain(c);
  });
});

describe('立て管の印刷', () => {
  test('立て管は丸で描く', () => {
    const d = routePipe(createDocument('a'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0,
      points: [{ x: 0, y: 0, z: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, z: 2500 }] }).doc;
    const { svg } = sheetToSvg(d);
    expect(svg).toMatch(/<circle [^>]*data-kind="riser"/);
    expect(lines(svg).filter((l) => l.rest.includes('data-kind="pipe"'))).toHaveLength(1);
  });
});
