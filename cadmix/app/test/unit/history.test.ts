import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { History } from '../../src/core/history';

const pipe = (d: ReturnType<typeof createDocument>, x: number) =>
  routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [{ x, y: 0 }, { x: x + 1000, y: 0 }] }).doc;

test('元に戻す・やり直す', () => {
  const h = new History(createDocument('a'));
  h.push('配管1', pipe(h.current, 0));
  h.push('配管2', pipe(h.current, 5000));
  expect(Object.keys(h.current.mep)).toHaveLength(2);
  expect(h.undo()).toBe('配管2');
  expect(Object.keys(h.current.mep)).toHaveLength(1);
  expect(h.redo()).toBe('配管2');
  expect(Object.keys(h.current.mep)).toHaveLength(2);
});

test('戻したあとに新しく描くと、やり直しは消える', () => {
  const h = new History(createDocument('a'));
  h.push('配管1', pipe(h.current, 0));
  h.undo();
  h.push('配管2', pipe(h.current, 5000));
  expect(h.canRedo).toBe(false);
  expect(h.redo()).toBeNull();
});

test('何もない時に戻しても壊れない', () => {
  const h = new History(createDocument('a'));
  expect(h.canUndo).toBe(false);
  expect(h.undo()).toBeNull();
});

test('保存した時点から変わったかがわかる', () => {
  const h = new History(createDocument('a'));
  expect(h.dirty).toBe(false);
  h.push('配管1', pipe(h.current, 0));
  expect(h.dirty).toBe(true);
  h.markSaved();
  expect(h.dirty).toBe(false);
  h.undo();
  expect(h.dirty).toBe(true);
});

describe('下書きから戻した図面', () => {
  test('unsaved を付けて作ると、最初から「未保存」になる', () => {
    const h = new History(createDocument('a'), { unsaved: true });
    expect(h.dirty).toBe(true);
    h.markSaved();
    expect(h.dirty).toBe(false);
  });
});
