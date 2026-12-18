import type { ComponentChildren } from 'preact';
import { createContext } from 'preact';
import { useCallback, useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import { AlertTriangle, CheckCircle2, Sparkles, X, XCircle } from 'lucide-preact';
import { Button } from './Button';

/* ---------- ダイアログ ---------- */
type DialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  footer: ComponentChildren;
};

/**
 * ブラウザ標準の <dialog> を使う。開いている間は後ろを操作できない。
 * Esc で閉じ、閉じたら開く前の場所にキーボードの位置を戻す。
 */
export function Dialog({ open, title, onClose, children, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId(); // ダイアログが2つ以上あっても名前が混ざらないよう、毎回ちがう id
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { opener.current = document.activeElement as HTMLElement; d.showModal(); }
    if (!open && d.open) { d.close(); opener.current?.focus(); }
  }, [open]);
  return (
    <dialog ref={ref} class="dialog" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div class="dialog__head" id={titleId}>{title}</div>
      <div class="dialog__body">{children}</div>
      <div class="dialog__foot">{footer}</div>
    </dialog>
  );
}

/* ---------- お知らせ（トースト） ---------- */
type ToastKind = 'success' | 'warning' | 'danger';
type ToastItem = { id: number; kind: ToastKind; text: string };
const ToastCtx = createContext<(kind: ToastKind, text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

/**
 * 画面の右下に出る短いお知らせ。成功は5秒で消える。
 * 注意・失敗は自分で閉じるまで残す（見落とし防止）。失敗だけはすぐ読み上げる。
 */
export function ToastProvider({ children }: { children: ComponentChildren }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const close = (id: number) => setItems((l) => l.filter((t) => t.id !== id));
  const push = useCallback((kind: ToastKind, text: string) => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l.slice(-3), { id, kind, text }]);
    if (kind === 'success') setTimeout(() => close(id), 5000);
  }, []);
  const Icon = { success: CheckCircle2, warning: AlertTriangle, danger: XCircle };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div class="toasts" role="status" aria-live="polite">
        {items.filter((t) => t.kind !== 'danger').map((t) => {
          const I = Icon[t.kind];
          return (
            <div key={t.id} class={`toast toast--${t.kind}`}>
              <I size={18} aria-hidden="true" />
              <span class="grow">{t.text}</span>
              <button type="button" class="icon-btn" style={{ width: '24px', height: '24px' }} aria-label="お知らせを閉じる" onClick={() => close(t.id)}><X size={14} /></button>
            </div>
          );
        })}
      </div>
      <div class="toasts" role="alert" style={{ bottom: 'calc(var(--layout-statusbar) + 120px)' }}>
        {items.filter((t) => t.kind === 'danger').map((t) => (
          <div key={t.id} class="toast toast--danger">
            <XCircle size={18} aria-hidden="true" />
            <span class="grow">{t.text}</span>
            <button type="button" class="icon-btn" style={{ width: '24px', height: '24px' }} aria-label="お知らせを閉じる" onClick={() => close(t.id)}><X size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- AIの変更案カード ---------- */
export type AiChange = { target: string; from: string; to: string };
type AiCardProps = {
  request: string;
  steps: string[];
  changes: AiChange[];
  state: 'thinking' | 'review' | 'applied' | 'failed';
  onApply?: () => void;
  onReject?: () => void;
  onUndo?: () => void;
};

/**
 * AIが作った変更案。適用されるまで図面は変わらない（仕様書：重要な変更は利用者の確認を経て適用）。
 * 適用後も「元に戻す」で取り消せる。
 */
export function AiProposalCard({ request, steps, changes, state, onApply, onReject, onUndo }: AiCardProps) {
  const stateText = { thinking: '考えています…', review: '確認待ち', applied: '適用しました', failed: 'できませんでした' }[state];
  const badge = { thinking: 'info', review: 'warning', applied: 'success', failed: 'danger' }[state];
  return (
    <article class="ai-card" aria-label="エーアイの変更案" aria-busy={state === 'thinking' ? 'true' : undefined}>
      <div class="ai-card__head">
        <Sparkles size={16} aria-hidden="true" />
        <span class="grow" style={{ flex: 1 }}>{request}</span>
        <span class={`badge badge--${badge}`}>{stateText}</span>
      </div>
      <div class="ai-card__body">
        {state === 'thinking' ? (
          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}><span class="spinner" aria-hidden="true" />図面を読んでいます</div>
        ) : (
          <>
            <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            {changes.length > 0 && (
              <table class="table" style={{ marginTop: 'var(--space-3)' }}>
                <caption class="sr-only">変更の内容</caption>
                <thead><tr><th scope="col">対象</th><th scope="col">今</th><th scope="col">変更後</th></tr></thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i}><td>{c.target}</td><td class="diff-old">{c.from}</td><td class="diff-new">{c.to}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
      {state === 'review' && (
        <div class="ai-card__foot">
          <Button variant="ghost" size="sm" onClick={onReject}>やめる</Button>
          <Button variant="primary" size="sm" onClick={onApply}>この内容で適用</Button>
        </div>
      )}
      {state === 'applied' && (
        <div class="ai-card__foot"><Button variant="secondary" size="sm" onClick={onUndo}>元に戻す</Button></div>
      )}
    </article>
  );
}
