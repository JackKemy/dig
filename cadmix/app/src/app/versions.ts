// 版を残す・版に戻す：名前をつけた図面の写しを、図面ごとにブラウザの中に置いておく。
// .cadmix ファイルの中には入れない（ファイルが大きくならないように）。サーバーには何も送らない。
// 保存の係（VersionStore）は差しかえられる。本物は IndexedDB（versionStore.ts）、試験ではメモリの中。
import type { CadmixDocument } from '../core/types';
import { parseDocument, serializeDocument } from '../core/doc';
import { newId } from '../core/ids';

export type VersionMeta = { id: string; docId: string; name: string; savedAt: string; pipes: number; shapes: number };
export interface VersionStore {
  /** その図面の版（順番は問わない） */
  list(docId: string): Promise<VersionMeta[]>;
  /** 版の中身（.cadmix と同じ形の文字）。無ければ undefined */
  read(id: string): Promise<string | undefined>;
  put(meta: VersionMeta, text: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** 1つの図面に残せる版の数。超えると一番古い物から消す */
export const MAX_VERSIONS = 30;
/** 版の名前の長さの上限（文字） */
export const MAX_NAME = 40;

const two = (n: number) => String(n).padStart(2, '0');
/** 版の名前。空なら「2026/12/17 09:05」のような日付と時刻 */
export function versionName(input: string, now: Date): string {
  const name = input.replace(/\s+/g, ' ').trim();
  if (name) return [...name].slice(0, MAX_NAME).join('');
  return `${now.getFullYear()}/${two(now.getMonth() + 1)}/${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`;
}

/** 管の本数と図形の数（一覧に出す） */
export function summarize(doc: CadmixDocument): { pipes: number; shapes: number } {
  return { pipes: Object.values(doc.mep).filter((e) => e.kind === 'segment').length, shapes: Object.keys(doc.entities).length };
}

const newestFirst = (a: VersionMeta, b: VersionMeta) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0);

/** その図面の版。新しい順 */
export async function listVersions(store: VersionStore, docId: string): Promise<VersionMeta[]> {
  return (await store.list(docId)).sort(newestFirst);
}

/** 版を残す。数が上限を超えたら一番古い物から消し、消した物を返す */
export async function keepVersion(store: VersionStore, doc: CadmixDocument, name: string, now = new Date()): Promise<{ kept: VersionMeta; removed: VersionMeta[] }> {
  const before = await listVersions(store, doc.id);
  // 同じ時刻に続けて残しても順番がゆれないよう、一番新しい版より必ず後の時刻にする
  const latest = before[0] ? Date.parse(before[0].savedAt) : -Infinity;
  const savedAt = new Date(Math.max(now.getTime(), latest + 1)).toISOString();
  const kept: VersionMeta = { id: newId(), docId: doc.id, name: versionName(name, now), savedAt, ...summarize(doc) };
  await store.put(kept, serializeDocument(doc)); // 先に残す（いっぱいで失敗しても、前の版は消えない）
  const removed = [kept, ...before].slice(MAX_VERSIONS);
  for (const v of removed) await store.remove(v.id);
  return { kept, removed };
}

/** 版の中身で図面を作る。図面の番号（id）と物件の情報は今のまま（同じ図面の続きとして扱う） */
export async function restoreVersion(store: VersionStore, current: CadmixDocument, id: string): Promise<CadmixDocument> {
  const text = await store.read(id);
  if (text === undefined) throw new Error('版が見つかりませんでした（ほかの画面で消された可能性があります）');
  const d = parseDocument(text);
  return { ...d, id: current.id, project: current.project };
}

export const removeVersion = (store: VersionStore, id: string) => store.remove(id);

/** 失敗の理由を、やさしい日本語にする */
export function versionError(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return 'ブラウザの保存の場所がいっぱいで、版を残せませんでした。古い版を消してから、もう一度ためしてください';
  if (name === 'NoIndexedDB') return 'このブラウザでは版を残せません（ブラウザの中に保存する仕組みが使えません）';
  const why = (e as Error | null | undefined)?.message || (e === null || e === undefined ? '' : String(e));
  return `ブラウザの中に保存できませんでした（${why || '理由は分かりませんでした'}）`;
}
