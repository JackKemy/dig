import type { CadmixDocument } from './types';

/** 元に戻す・やり直す。図面はまるごと持つ（図面を直接書き換えない作りなので安全） */
export class History {
  private past: { label: string; doc: CadmixDocument }[] = [];
  private future: { label: string; doc: CadmixDocument }[] = [];
  private savedDoc: CadmixDocument | null;
  current: CadmixDocument;

  /** unsaved：ファイルに保存されていない図面（自動保存の下書きから戻した時など） */
  constructor(doc: CadmixDocument, opts: { unsaved?: boolean } = {}) { this.current = doc; this.savedDoc = opts.unsaved ? null : doc; }

  push(label: string, next: CadmixDocument) {
    this.past.push({ label, doc: this.current });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.current = next;
  }
  undo(): string | null {
    const last = this.past.pop();
    if (!last) return null;
    this.future.push({ label: last.label, doc: this.current });
    this.current = last.doc;
    return last.label;
  }
  redo(): string | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push({ label: next.label, doc: this.current });
    this.current = next.doc;
    return next.label;
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get dirty() { return this.current !== this.savedDoc; }
  markSaved() { this.savedDoc = this.current; }
}
