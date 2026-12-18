// 版を残す・版に戻す：保存の係はにせ物（メモリの中）で試す
import { describe, expect, test } from 'vitest';
import { createDocument, serializeDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addEntity, drawLayerId } from '../../src/core/entities';
import type { CadmixDocument } from '../../src/core/types';
import {
  MAX_NAME, MAX_VERSIONS, keepVersion, listVersions, removeVersion, restoreVersion, summarize, versionError, versionName,
  type VersionMeta, type VersionStore,
} from '../../src/app/versions';

/** にせの保存の係。fail を入れると、次の put でその例外を出す */
class FakeStore implements VersionStore {
  metas = new Map<string, VersionMeta>();
  texts = new Map<string, string>();
  fail: unknown = null;
  async list(docId: string) { return [...this.metas.values()].filter((m) => m.docId === docId); }
  async read(id: string) { return this.texts.get(id); }
  async put(meta: VersionMeta, text: string) {
    if (this.fail) { const e = this.fail; this.fail = null; throw e; }
    this.metas.set(meta.id, meta); this.texts.set(meta.id, text);
  }
  async remove(id: string) { this.metas.delete(id); this.texts.delete(id); }
}

const pipe = (d: CadmixDocument, x: number) =>
  routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x, y: 0 }, { x: x + 1000, y: 0 }] }).doc;
const line = (d: CadmixDocument) => addEntity(d, { kind: 'line', layerId: drawLayerId(d), a: { x: 0, y: 500 }, b: { x: 900, y: 500 } }).doc;
const at = (min: number) => new Date(2026, 11, 17, 9, min, 0);

describe('版の名前（versionName）', () => {
  test('空なら日付と時刻', () => {
    expect(versionName('', new Date(2026, 11, 17, 9, 5))).toBe('2026/12/17 09:05');
    expect(versionName('   ', new Date(2026, 0, 2, 23, 59))).toBe('2026/01/02 23:59');
  });
  test('前後の空白を取り、改行は空白にし、長すぎる名前は切る', () => {
    expect(versionName('  提出前\n確認 ', at(0))).toBe('提出前 確認');
    expect(versionName('あ'.repeat(100), at(0))).toHaveLength(MAX_NAME);
  });
});

describe('版の中身の数（summarize）', () => {
  test('管の本数と図形の数（継手は数えない）', () => {
    let d = createDocument('a');
    d = pipe(d, 0); d = pipe(d, 5000); d = line(d);
    expect(summarize(d)).toEqual({ pipes: 2, shapes: 1 });
  });
});

describe('版を残す・一覧（keepVersion・listVersions）', () => {
  test('残した版は、その図面の一覧に新しい順で出る。ほかの図面の版は出ない', async () => {
    const s = new FakeStore();
    let d = createDocument('a');
    const other = createDocument('b');
    await keepVersion(s, d, '最初', at(0));
    d = pipe(d, 0);
    await keepVersion(s, d, '', at(10));
    await keepVersion(s, other, 'ほか', at(20));
    const list = await listVersions(s, d.id);
    expect(list.map((v) => v.name)).toEqual(['2026/12/17 09:10', '最初']);
    expect(list.map((v) => v.pipes)).toEqual([1, 0]);
    expect(list.every((v) => v.docId === d.id)).toBe(true);
  });

  test('同じ時刻に続けて残しても、後の物が新しい（順番がゆれない）', async () => {
    const s = new FakeStore();
    const d = createDocument('a');
    for (const n of ['1', '2', '3']) await keepVersion(s, d, n, at(0));
    expect((await listVersions(s, d.id)).map((v) => v.name)).toEqual(['3', '2', '1']);
  });

  test(`${MAX_VERSIONS} 個を超えると、一番古い物から消し、消した物を返す`, async () => {
    const s = new FakeStore();
    const d = createDocument('a');
    for (let i = 0; i < MAX_VERSIONS; i++) await keepVersion(s, d, `版${i}`, at(i));
    const r = await keepVersion(s, d, '新しい', at(MAX_VERSIONS));
    expect(r.removed.map((v) => v.name)).toEqual(['版0']);
    const list = await listVersions(s, d.id);
    expect(list).toHaveLength(MAX_VERSIONS);
    expect(list[0]!.name).toBe('新しい');
    expect(list.at(-1)!.name).toBe('版1');
    expect(s.texts.size).toBe(MAX_VERSIONS); // 中身も消えている
  });

  test('保存の場所がいっぱいの時は、やさしい日本語の理由で断る（残っている版はそのまま）', async () => {
    const s = new FakeStore();
    const d = createDocument('a');
    await keepVersion(s, d, '前の', at(0));
    s.fail = new DOMException('full', 'QuotaExceededError');
    const err = await keepVersion(s, d, '新しい', at(1)).catch((e: unknown) => e);
    expect(versionError(err)).toMatch(/保存の場所がいっぱい/);
    expect((await listVersions(s, d.id)).map((v) => v.name)).toEqual(['前の']);
  });

  test('ほかの失敗も日本語で知らせる', () => {
    expect(versionError(new Error('boom'))).toMatch(/^ブラウザの中に保存できませんでした/);
    expect(versionError({ name: 'QuotaExceededError' })).toMatch(/保存の場所がいっぱい/);
    // ブラウザによっては、失敗の理由が null のまま届く。「（null）」とは出さない
    expect(versionError(null)).toBe('ブラウザの中に保存できませんでした（理由は分かりませんでした）');
    expect(versionError(undefined)).not.toMatch(/undefined|null/);
  });
});

describe('版に戻す・消す（restoreVersion・removeVersion）', () => {
  test('戻した図面は版の中身で、図面の番号（id）と物件名は今のまま', async () => {
    const s = new FakeStore();
    const d0 = createDocument('ビル');
    const { kept } = await keepVersion(s, pipe(d0, 0), '管1本', at(0));
    const now = { ...pipe(pipe(d0, 0), 5000), project: { ...d0.project, name: '名前を変えた' } };
    const back = await restoreVersion(s, now, kept.id);
    expect(summarize(back)).toEqual({ pipes: 1, shapes: 0 });
    expect(back.id).toBe(now.id);
    expect(back.project.name).toBe('名前を変えた');
    expect(back).not.toBe(now);
  });

  test('版の中身が無い・壊れている時は、理由つきで断る', async () => {
    const s = new FakeStore();
    const d = createDocument('a');
    await expect(restoreVersion(s, d, 'nothing')).rejects.toThrow(/版が見つかりませんでした/);
    await s.put({ id: 'x', docId: d.id, name: 'x', savedAt: at(0).toISOString(), pipes: 0, shapes: 0 }, '{壊れた');
    await expect(restoreVersion(s, d, 'x')).rejects.toThrow(/壊れて/);
  });

  test('版を消すと一覧から消える', async () => {
    const s = new FakeStore();
    const d = createDocument('a');
    const { kept } = await keepVersion(s, d, '消す版', at(0));
    await keepVersion(s, d, '残す版', at(1));
    await removeVersion(s, kept.id);
    expect((await listVersions(s, d.id)).map((v) => v.name)).toEqual(['残す版']);
  });

  test('版には .cadmix と同じ形の文字を残す（ファイルの中には入れない）', async () => {
    const s = new FakeStore();
    const d = pipe(createDocument('a'), 0);
    const { kept } = await keepVersion(s, d, 'x', at(0));
    expect(s.texts.get(kept.id)).toBe(serializeDocument(d));
    expect(JSON.parse(serializeDocument(d))).not.toHaveProperty('versions');
  });
});
