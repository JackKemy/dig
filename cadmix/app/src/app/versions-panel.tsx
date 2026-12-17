// 版を残す・版に戻す（S13）：道具の帯のボタンと、版の一覧の画面。
// 戻すのは、ふつうの変更として図面に入れる（「元に戻す」で戻す前に戻れる）。それは呼ぶ側（App）がする。
import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { History as HistoryIcon } from 'lucide-preact';
import { Button, IconButton } from '../ui/components/Button';
import { TextField } from '../ui/components/Field';
import { Dialog } from '../ui/components/Overlay';
import type { CadmixDocument } from '../core/types';
import { MAX_VERSIONS, keepVersion, listVersions, removeVersion, restoreVersion, summarize, versionError, type VersionMeta, type VersionStore } from './versions';
import { idbVersionStore } from './versionStore';

const TITLE = '版（残す・戻す）';
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

export function VersionsButton({ doc, onRestore, store = idbVersionStore }: {
  doc: CadmixDocument;
  /** 版の中身で作った図面と、版の名前。呼ぶ側で元に戻せる変更として入れる */
  onRestore: (next: CadmixDocument, name: string) => void;
  store?: VersionStore;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<VersionMeta[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const reload = async () => {
    try { setList(await listVersions(store, doc.id)); } catch (e) { setList([]); setNote({ kind: 'error', text: versionError(e) }); }
  };
  useEffect(() => { if (open) { setNote(null); void reload(); } }, [open, doc.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const keep = async () => {
    setBusy(true);
    try {
      const r = await keepVersion(store, doc, name);
      setName('');
      setNote(r.removed.length
        ? { kind: 'warn', text: `版「${r.kept.name}」を残しました。版は ${MAX_VERSIONS} 個までなので、一番古い「${r.removed.map((v) => v.name).join('」「')}」を消しました` }
        : { kind: 'ok', text: `版「${r.kept.name}」を残しました` });
    } catch (e) { setNote({ kind: 'error', text: versionError(e) }); }
    await reload();
    setBusy(false);
  };
  const restore = async (v: VersionMeta) => {
    try {
      const next = await restoreVersion(store, doc, v.id);
      setOpen(false);
      onRestore(next, v.name);
    } catch (e) { setNote({ kind: 'error', text: `戻せませんでした：${(e as Error).message}` }); }
  };
  const remove = async (v: VersionMeta) => {
    if (!confirm(`版「${v.name}」を消しますか？消した版は元に戻せません。`)) return;
    try { await removeVersion(store, v.id); setNote({ kind: 'ok', text: `版「${v.name}」を消しました` }); } catch (e) { setNote({ kind: 'error', text: versionError(e) }); }
    await reload();
  };

  const now = summarize(doc);
  return (
    <>
      <IconButton label={TITLE} onClick={() => setOpen(true)}><HistoryIcon size={18} /></IconButton>
      {/* 画面は道具の帯の外（body）に出す。帯の中だと、帯の ← → の移動が画面のボタンまで巻きこむため */}
      {createPortal(<Dialog open={open} title={TITLE} onClose={() => setOpen(false)} footer={<Button onClick={() => setOpen(false)}>閉じる</Button>}>
        <p>いまの図面：管 {now.pipes} 本・図形 {now.shapes} 個</p>
        <div class="panel-actions versions-keep">
          <TextField label="版の名前" value={name} placeholder="空なら日付と時刻（例：提出前）" onInput={setName} />
          <Button variant="primary" loading={busy} onClick={() => void keep()}>版を残す</Button>
        </div>
        {note?.kind === 'error' && <div class="notice notice--danger" role="alert">{note.text}</div>}
        <div role="status">{note && note.kind !== 'error' && <div class={`notice ${note.kind === 'warn' ? 'notice--warning' : ''}`}>{note.text}</div>}</div>
        {list.length
          ? (
            <ul class="list versions" aria-label="残した版">
              {list.map((v) => (
                <li key={v.id} class="list__item">
                  <div class="grow">
                    <div class="list__name">{v.name}</div>
                    <div class="muted">{when(v.savedAt)}・管 {v.pipes} 本・図形 {v.shapes} 個</div>
                  </div>
                  <Button size="sm" onClick={() => void restore(v)}>この版に戻す</Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove(v)}>消す</Button>
                </li>
              ))}
            </ul>
          )
          : <p class="empty">まだ版はありません</p>}
        <p class="panel-note">
          版は、このパソコンのブラウザの中だけに置きます（.cadmix ファイルには入りません。どこにも送りません）。
          1つの図面に {MAX_VERSIONS} 個まで残せて、それより多くなると古い物から消えます。
          戻した後でも「元に戻す」で、戻す前の図面に戻れます。
        </p>
      </Dialog>, document.body)}
    </>
  );
}
