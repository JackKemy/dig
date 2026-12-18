// 操作モード：ほかの CAD に慣れた人が使いやすいように、キーと打ち込む命令だけを変える（見た目・言葉は CAD MIX のまま）。
// 標準：1文字のキーで道具が変わる（今までどおり）。
// Jw_cad 風：何もしていない時の Esc で「元に戻す」。ほかは標準と同じ。
// AutoCAD 風：文字のキーは命令の欄に入り、L・CO などの短い命令を打って Enter（か空白）で決める。
// ※Rebro 風は、キーの決まりの公開の情報が少ないので、オーナーの使い方を聞いてから足す。
import type { Tool } from './tools';

export type OpMode = 'standard' | 'jww' | 'acad';
/** キーや命令でできること：道具のほか、全体を表示・3D・元に戻す・消す */
export type Action = Tool | 'fit' | 'view3d' | 'undo' | 'delete';

export const OP_MODES: { id: OpMode; name: string; hint: string }[] = [
  { id: 'standard', name: '標準', hint: '1文字のキーで道具が変わります（P で配管、L で線など）' },
  { id: 'jww', name: 'ジェイダブリューキャド風', hint: '何もしていない時のエスケープで、1つ前に戻ります。ほかのキーは標準と同じです' },
  { id: 'acad', name: 'オートキャド風', hint: 'L・CO などの短い命令を打ってエンターか空白で決めます' },
];

/** 標準のキー（今までの割り当て。新しい道具はここに足すと、ほかのモードにも出る） */
export const STANDARD_KEYS: Readonly<Record<string, Action>> = {
  p: 'pipe', u: 'duct', s: 'select', l: 'line', a: 'arc', o: 'polyline', c: 'circle', t: 'text', d: 'dim', m: 'move', k: 'copy', r: 'rotate', g: 'slope', x: 'trim', e: 'extend', f: 'fit', v: 'view3d',
};

/** AutoCAD 風の短い命令（よく知られた打ち方。配管・勾配は CAD MIX だけの物） */
const ACAD_COMMANDS: Readonly<Record<string, Action>> = {
  L: 'line', LINE: 'line', C: 'circle', CIRCLE: 'circle', A: 'arc', ARC: 'arc', PL: 'polyline', PLINE: 'polyline',
  T: 'text', MT: 'text', TEXT: 'text', DIM: 'dim', DLI: 'dim', M: 'move', MOVE: 'move', CO: 'copy', CP: 'copy', COPY: 'copy',
  RO: 'rotate', ROTATE: 'rotate', TR: 'trim', TRIM: 'trim', EX: 'extend', EXTEND: 'extend', E: 'delete', ERASE: 'delete',
  Z: 'fit', ZE: 'fit', U: 'undo', PI: 'pipe', PIPE: 'pipe', DU: 'duct', DUCT: 'duct', SL: 'slope', SELECT: 'select', '3D': 'view3d',
};
/** ボタンに出す命令（一番短い物） */
const ACAD_HINT: Partial<Record<Action, string>> = {};
for (const [cmd, a] of Object.entries(ACAD_COMMANDS)) if (!ACAD_HINT[a] || cmd.length < ACAD_HINT[a]!.length) ACAD_HINT[a] = cmd;

const half = (s: string) => s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/**
 * キーを押した時にすること。null なら App の今までの扱い（Enter・Esc・数字など）。
 * busy：描いている途中・選んでいる物がある時
 */
export function keyAction(mode: OpMode, key: string, state: { busy: boolean }): Action | 'typeToCommand' | null {
  if (key === 'Escape') return mode === 'jww' && !state.busy ? 'undo' : null;
  if (mode === 'acad') return /^[a-zA-Z]$/.test(key) ? 'typeToCommand' : null;
  return key.length === 1 ? STANDARD_KEYS[key.toLowerCase()] ?? null : null;
}

/** 命令の欄に打った文字が命令なら、その動き。AutoCAD 風の時だけ */
export function commandAction(mode: OpMode, text: string): Action | null {
  if (mode !== 'acad') return null;
  const t = half(text.trim()).toUpperCase();
  return Object.hasOwn(ACAD_COMMANDS, t) ? ACAD_COMMANDS[t]! : null;
}

/** ボタンの横に出すキー */
export function keyHint(mode: OpMode, action: Action): string | undefined {
  if (mode === 'acad') return ACAD_HINT[action];
  const k = Object.entries(STANDARD_KEYS).find(([, a]) => a === action)?.[0];
  return k?.toUpperCase();
}

/** モードの一覧の表（画面の「キーの一覧」に出す） */
export function keyTable(mode: OpMode): { action: Action; keys: string[] }[] {
  const map = new Map<Action, string[]>();
  if (mode === 'acad') for (const [cmd, a] of Object.entries(ACAD_COMMANDS)) map.set(a, [...(map.get(a) ?? []), cmd]);
  else for (const [k, a] of Object.entries(STANDARD_KEYS)) map.set(a, [...(map.get(a) ?? []), k.toUpperCase()]);
  if (mode === 'jww') map.set('undo', ['エスケープ（何もしていない時）', ...(map.get('undo') ?? [])]);
  return [...map].map(([action, keys]) => ({ action, keys }));
}

const KEY = 'cadmix-op-mode';
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
export function loadMode(store: Store): OpMode {
  try { const v = store.getItem(KEY); return OP_MODES.some((m) => m.id === v) ? (v as OpMode) : 'standard'; } catch { return 'standard'; }
}
export function saveMode(store: Store, mode: OpMode): void {
  try { store.setItem(KEY, mode); } catch { /* 保存できなくても今の間は使える */ }
}
