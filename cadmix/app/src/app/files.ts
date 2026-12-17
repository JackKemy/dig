// ファイルの保存・読み込み。Chrome・Edge は「上書き保存」ができる（File System Access API）。
// それ以外のブラウザは、毎回ダウンロードで保存する。
type Handle = { name: string; createWritable: () => Promise<{ write: (d: BlobPart) => Promise<void>; close: () => Promise<void> }> };
type Picker = (o: unknown) => Promise<Handle>;
type OpenPicker = (o: unknown) => Promise<{ getFile: () => Promise<File> }[]>;
const w = window as unknown as { showSaveFilePicker?: Picker; showOpenFilePicker?: OpenPicker };

const CADMIX_TYPE = [{ description: 'CAD MIX 図面', accept: { 'application/json': ['.cadmix'] } }];
const OPEN_TYPES = [{ description: 'CAD MIX 図面・IFC', accept: { 'application/json': ['.cadmix'], 'application/x-step': ['.ifc'] } }];

export function download(name: string, data: BlobPart, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); // ページに付けないと、ファイル名が無視されるブラウザがある
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** 図面を保存する。handle があれば上書き、なければ保存先を聞く。戻り値は次回の上書き用 handle */
export async function saveCadmix(text: string, suggestedName: string, handle: Handle | null): Promise<{ handle: Handle | null; name: string } | null> {
  if (w.showSaveFilePicker) {
    let h = handle;
    if (!h) {
      try { h = await w.showSaveFilePicker({ suggestedName, types: CADMIX_TYPE }); } catch { return null; } // 利用者がやめた
    }
    const ws = await h.createWritable(); // 一時ファイルに書いて、閉じた時に入れ替わる
    await ws.write(text);
    await ws.close();
    return { handle: h, name: h.name };
  }
  download(suggestedName, text, 'application/json');
  return { handle: null, name: suggestedName };
}

/** 図面を開く。やめた時は null */
export async function openCadmix(): Promise<{ text: string; name: string; handle: Handle | null } | null> {
  if (w.showOpenFilePicker) {
    try {
      const [h] = await w.showOpenFilePicker({ types: OPEN_TYPES, multiple: false });
      const f = await h!.getFile();
      return { text: await f.text(), name: f.name, handle: h as unknown as Handle };
    } catch { return null; }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.cadmix,.ifc,application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { text: await f.text(), name: f.name, handle: null } : null);
    };
    input.click();
  });
}

export type { Handle };
