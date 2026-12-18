// 版の置き場所：ブラウザの中（IndexedDB）。自動保存とは別の入れ物にする（入れ物の作りを変えても、互いに困らないように）。
// 一覧を早く出すため、名前などの情報（meta）と、図面の中身（texts）を分けて置く。サーバーには何も送らない。
import type { VersionMeta, VersionStore } from './versions';

const DB = 'cadmix-versions', META = 'meta', TEXTS = 'texts';

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(Object.assign(new Error('ブラウザの中の保存場所が使えません'), { name: 'NoIndexedDB' }));
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const meta = req.result.createObjectStore(META, { keyPath: 'id' });
      meta.createIndex('docId', 'docId');
      req.result.createObjectStore(TEXTS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 2つの入れ物をまとめて扱う。途中で失敗したら全部取り消す（いっぱいの時も） */
async function run<T>(mode: IDBTransactionMode, fn: (meta: IDBObjectStore, texts: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction([META, TEXTS], mode);
      let req: IDBRequest<T> | undefined;
      try { req = fn(tx.objectStore(META), tx.objectStore(TEXTS)); } catch (e) { try { tx.abort(); } catch { /* もう終わっている */ } reject(e); return; }
      tx.oncomplete = () => resolve(req?.result);
      // 失敗した頼みの理由（tx.error はこの時まだ null のことがある）
      tx.onerror = (ev) => reject((ev.target as IDBRequest | null)?.error ?? tx.error);
      tx.onabort = () => reject(tx.error ?? new DOMException('取り消されました', 'AbortError'));
    });
  } finally { db.close(); }
}

export const idbVersionStore: VersionStore = {
  list: async (docId) => (await run<VersionMeta[]>('readonly', (m) => m.index('docId').getAll(docId) as IDBRequest<VersionMeta[]>)) ?? [],
  read: (id) => run<string>('readonly', (_m, t) => t.get(id) as IDBRequest<string>),
  put: async (meta, text) => { await run('readwrite', (m, t) => { m.put(meta); t.put(text, meta.id); return undefined; }); },
  remove: async (id) => { await run('readwrite', (m, t) => { m.delete(id); t.delete(id); return undefined; }); },
};
