import { describe, expect, test } from 'vitest';
import { parseHeight, snapToSegment } from '../../src/app/input';

describe('高さの入力（parseHeight）', () => {
  test('z2500・Z=-300・高さ１５００・ｚ－３００ を読む', () => {
    expect(parseHeight('z2500')).toBe(2500);
    expect(parseHeight('Z=-300')).toBe(-300);
    expect(parseHeight('高さ１５００')).toBe(1500);
    expect(parseHeight('ｚ－３００')).toBe(-300);
    expect(parseHeight('z 1200.5')).toBe(1200.5);
  });
  test('座標や数字だけは高さではない', () => {
    expect(parseHeight('1500,0')).toBeNull();
    expect(parseHeight('1500')).toBeNull();
    expect(parseHeight('z')).toBeNull();
  });
});

describe('管の途中に吸着（snapToSegment）', () => {
  const main: [{ x: number; y: number }, { x: number; y: number }][] = [[{ x: 0, y: 0 }, { x: 6000, y: 0 }]];
  test('前の点から真下に向かう線と管が交わる点', () => {
    expect(snapToSegment({ x: 3020, y: 30 }, { x: 3000, y: 30 }, { x: 3000, y: 2000 }, main, 100)).toEqual({ x: 3000, y: 0 });
  });
  test('前の点が無ければ、管へ垂直に下ろした点', () => {
    expect(snapToSegment({ x: 1234, y: 40 }, { x: 1250, y: 50 }, undefined, main, 100)).toEqual({ x: 1234, y: 0 });
  });
  test('遠ければ null', () => {
    expect(snapToSegment({ x: 1234, y: 400 }, { x: 1250, y: 400 }, undefined, main, 100)).toBeNull();
  });
});
