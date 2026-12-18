// M8：操作モード（標準・Jw_cad 風・AutoCAD 風）のキーと打ち込む命令
import { describe, expect, test } from 'vitest';
import { OP_MODES, STANDARD_KEYS, commandAction, keyAction, keyHint, loadMode, saveMode } from '../../src/app/modes';

describe('標準のモード', () => {
  test('今までのキーのまま（1文字で道具が変わる）', () => {
    expect(STANDARD_KEYS).toMatchObject({ p: 'pipe', s: 'select', l: 'line', a: 'arc', o: 'polyline', c: 'circle', t: 'text', d: 'dim', m: 'move', k: 'copy', r: 'rotate', g: 'slope', x: 'trim', e: 'extend', f: 'fit', v: 'view3d' });
    expect(keyAction('standard', 'l', { busy: false })).toBe('line');
    expect(keyAction('standard', 'L', { busy: false })).toBe('line');
    expect(keyAction('standard', 'Escape', { busy: false })).toBeNull(); // Esc は今までどおり App が「やめる」に使う
  });

  test('打ち込む命令（L・CO など）は使わない（今までと同じ動き）', () => {
    expect(commandAction('standard', 'L')).toBeNull();
    expect(commandAction('standard', 'co')).toBeNull();
  });
});

describe('オートキャド風', () => {
  test('文字のキーは命令の欄に入る（すぐには道具を変えない）', () => {
    expect(keyAction('acad', 'l', { busy: false })).toBe('typeToCommand');
    expect(keyAction('acad', 'P', { busy: false })).toBe('typeToCommand');
    expect(keyAction('acad', '1', { busy: false })).toBeNull();
  });

  test('よくある短い命令（大文字小文字・全角を問わない）', () => {
    const cases: [string, string][] = [
      ['L', 'line'], ['line', 'line'], ['C', 'circle'], ['A', 'arc'], ['PL', 'polyline'], ['T', 'text'], ['MT', 'text'], ['DIM', 'dim'], ['DLI', 'dim'],
      ['M', 'move'], ['CO', 'copy'], ['CP', 'copy'], ['RO', 'rotate'], ['TR', 'trim'], ['EX', 'extend'], ['E', 'delete'], ['ERASE', 'delete'],
      ['Z', 'fit'], ['ZE', 'fit'], ['U', 'undo'], ['PI', 'pipe'], ['PIPE', 'pipe'], ['SL', 'slope'], ['ｃｏ', 'copy'],
    ];
    for (const [t, a] of cases) expect([t, commandAction('acad', t)]).toEqual([t, a]);
  });

  test('管径（75A）や座標は命令にしない', () => {
    expect(commandAction('acad', '75A')).toBeNull();
    expect(commandAction('acad', '0,0')).toBeNull();
    expect(commandAction('acad', '@100<90')).toBeNull();
  });
});

describe('ジェイダブリューキャド風', () => {
  test('何もしていない時のエスケープは「元に戻す」、描いている途中のエスケープは「やめる」のまま', () => {
    expect(keyAction('jww', 'Escape', { busy: false })).toBe('undo');
    expect(keyAction('jww', 'Escape', { busy: true })).toBeNull();
  });

  test('ほかのキーは標準と同じ', () => {
    expect(keyAction('jww', 'p', { busy: false })).toBe('pipe');
    expect(commandAction('jww', 'L')).toBeNull();
  });
});

describe('画面の表示と保存', () => {
  test('モードは3つ。名前と一言の説明がある', () => {
    expect(OP_MODES.map((m) => m.id)).toEqual(['standard', 'jww', 'acad']);
    for (const m of OP_MODES) { expect(m.name).toBeTruthy(); expect(m.hint).toBeTruthy(); }
  });

  test('ボタンのキーの表示はモードで変わる', () => {
    expect(keyHint('standard', 'line')).toBe('L');
    expect(keyHint('acad', 'copy')).toBe('CO');
    expect(keyHint('acad', 'pipe')).toBe('PI');
    expect(keyHint('jww', 'line')).toBe('L');
  });

  test('選んだモードを覚える。知らない値や壊れた値は標準に戻る', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(loadMode(store)).toBe('standard');
    saveMode(store, 'acad');
    expect(loadMode(store)).toBe('acad');
    mem.set('cadmix-op-mode', 'nazo');
    expect(loadMode(store)).toBe('standard');
    expect(loadMode({ getItem: () => { throw new Error('使えない'); }, setItem: () => {} })).toBe('standard');
  });
});
