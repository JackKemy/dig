import { describe, expect, test } from 'vitest';
import { parseHeight } from '../../src/app/input';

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
