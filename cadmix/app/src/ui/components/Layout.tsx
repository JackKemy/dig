import type { ComponentChildren, Ref } from 'preact';
import { useId, useRef, useState } from 'preact/hooks';

/** 横の箱（属性・レイヤー・部品など） */
export function Panel({ title, actions, children }: { title: string; actions?: ComponentChildren; children: ComponentChildren }) {
  const id = useId();
  return (
    <section class="panel" aria-labelledby={id}>
      <div class="panel__head"><span id={id}>{title}</span>{actions}</div>
      <div class="panel__body">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ComponentChildren }) {
  return <div class="empty">{children}</div>;
}

/**
 * 道具の帯。中のボタンは Tab で1回だけ止まり、← → で移動する（ロービング・タブインデックス）。
 * Home / End で端へ。
 */
export function Toolbar({ label, children }: { label: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
  const focusAt = (i: number) => {
    const list = items();
    if (!list.length) return;
    const n = (i + list.length) % list.length;
    list.forEach((b, j) => (b.tabIndex = j === n ? 0 : -1));
    list[n]!.focus();
  };
  return (
    <div
      ref={ref}
      class="toolbar"
      role="toolbar"
      aria-label={label}
      onFocusCapture={(e) => {
        const list = items();
        const i = list.indexOf(e.target as HTMLButtonElement);
        if (i >= 0) list.forEach((b, j) => (b.tabIndex = j === i ? 0 : -1));
      }}
      onKeyDown={(e) => {
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0) return;
        if (e.key === 'ArrowRight') { e.preventDefault(); focusAt(i + 1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); focusAt(i - 1); }
        else if (e.key === 'Home') { e.preventDefault(); focusAt(0); }
        else if (e.key === 'End') { e.preventDefault(); focusAt(list.length - 1); }
      }}
    >
      {children}
    </div>
  );
}

export function ToolGroup({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="toolgroup" role="group" aria-label={label}>
      <span class="toolgroup__label" aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

/** タブ。← → で切り替え（選んだタブだけが Tab で止まる） */
export function Tabs({ label, tabs }: { label: string; tabs: { id: string; title: string; content: ComponentChildren }[] }) {
  const base = useId();
  const [active, setActive] = useState(tabs[0]?.id ?? '');
  const move = (d: number) => {
    const i = tabs.findIndex((t) => t.id === active);
    const next = tabs[(i + d + tabs.length) % tabs.length]!;
    setActive(next.id);
    document.getElementById(`${base}-tab-${next.id}`)?.focus();
  };
  return (
    <div>
      <div class="tabs__list" role="tablist" aria-label={label}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${base}-tab-${t.id}`}
            class="tabs__tab"
            role="tab"
            type="button"
            aria-selected={t.id === active ? 'true' : 'false'}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={t.id === active ? 0 : -1}
            onClick={() => setActive(t.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
              if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
            }}
          >
            {t.title}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} id={`${base}-panel-${t.id}`} class="tabs__panel" role="tabpanel" aria-labelledby={`${base}-tab-${t.id}`} hidden={t.id !== active}>
          {t.content}
        </div>
      ))}
    </div>
  );
}

export function StatusBar({ children }: { children: ComponentChildren }) {
  return <div class="statusbar" role="status" aria-live="off">{children}</div>;
}

type CommandLineProps = {
  prompt: string;
  error?: boolean;
  onSubmit?: (text: string) => void;
  /** 外から中身を持つ時（作図中に数字を打つと、ここへ入れる） */
  value?: string;
  onValueChange?: (v: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  onEscape?: () => void;
  /** 空白でも決める（AutoCAD 風）。文字を打つ時は false にする */
  submitOnSpace?: boolean;
};

/** 命令入力欄。数字や座標を打って Enter。Esc で消す（空の時は onEscape） */
export function CommandLine({ prompt, error, onSubmit, value, onValueChange, inputRef, onEscape, submitOnSpace }: CommandLineProps) {
  const id = useId();
  const [own, setOwn] = useState('');
  const text = value ?? own;
  const set = (v: string) => (onValueChange ? onValueChange(v) : setOwn(v));
  return (
    <div class="cmdline" data-error={error ? 'true' : undefined}>
      <label class="cmdline__prompt" for={id}>{prompt}</label>
      <input
        id={id}
        ref={inputRef}
        value={text}
        autocomplete="off"
        spellcheck={false}
        placeholder="例：1500,0 ／ @2000<90 ／ 75A"
        onInput={(e) => set(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === ' ' && submitOnSpace && text.trim())) { e.preventDefault(); onSubmit?.(text); set(''); }
          if (e.key === 'Escape') { if (text) set(''); else onEscape?.(); }
        }}
      />
    </div>
  );
}
