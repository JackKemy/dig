// 自動保存：ブラウザの中（IndexedDB）に、最後の図面を1つだけ置いておく。
// 急にタブが閉じた・PC が止まった時に、次に開いた時「続きから」戻せるようにする。
// サーバーには何も送らない。
const DB = 'cadmix', STORE = 'drafts', KEY = 'last';
export type Draft = { savedAt: string; name: string; text: string };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const saveDraft = (d: Draft) => run('readwrite', (s) => s.put(d, KEY)).then(() => undefined);
export const loadDraft = () => run<Draft | undefined>('readonly', (s) => s.get(KEY) as IDBRequest<Draft | undefined>).catch(() => undefined);
export const clearDraft = () => run('readwrite', (s) => s.delete(KEY)).then(() => undefined).catch(() => undefined);
