import { useEffect, useId, useState } from 'preact/hooks';

type NumberFieldProps = {
  label: string;
  value: number | null;
  /** 複数の部材を選んで値がばらばらの時 */
  mixed?: boolean;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  size?: 'sm' | 'md';
  disabled?: boolean;
  /** 横に並べる時は見出しを隠す（表の中など）。読み上げには残す */
  hideLabel?: boolean;
  onCommit?: (v: number) => void;
};

/**
 * 数値の入力欄（長さ・高さ・勾配など）。
 * Enter か欄から出た時に確定、Esc で元に戻す、↑↓ で step ずつ増減。
 * 数字でない・範囲外の時は確定せず、赤い枠と理由を出す。
 */
export function NumberField({ label, value, mixed, unit, step = 1, min, max, size = 'md', disabled, hideLabel, onCommit }: NumberFieldProps) {
  const id = useId();
  const msgId = `${id}-msg`;
  const shown = value === null || value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(shown); setError(null); }, [shown]);

  const check = (t: string): number | string => {
    const n = Number(t.trim().replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    if (t.trim() === '' || Number.isNaN(n)) return '数字を入れてください';
    if (min !== undefined && n < min) return `${min} 以上にしてください`;
    if (max !== undefined && n > max) return `${max} 以下にしてください`;
    return n;
  };
  const commit = () => {
    if (text === shown) return;
    if (mixed && text === '') return;
    const r = check(text);
    if (typeof r === 'string') { setError(r); return; }
    setError(null);
    onCommit?.(r);
  };

  return (
    <div class={`field ${size === 'sm' ? 'field--sm' : ''}`}>
      <label class={hideLabel ? 'sr-only' : 'field__label'} for={id}>{label}</label>
      <div class="field__box" data-invalid={error ? 'true' : undefined} data-disabled={disabled ? 'true' : undefined}>
        <input
          id={id}
          class="field__input num"
          inputMode="decimal"
          value={text}
          placeholder={mixed ? '（複数の値）' : ''}
          disabled={disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? msgId : undefined}
          onInput={(e) => setText(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') { setText(shown); setError(null); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              const r = check(text === '' ? '0' : text);
              if (typeof r === 'number') {
                e.preventDefault();
                const next = +(r + (e.key === 'ArrowUp' ? step : -step)).toFixed(6);
                setText(String(next));
              }
            }
          }}
        />
        {unit && <span class="field__unit" aria-hidden="true">{unit}</span>}
      </div>
      {error && <span id={msgId} class="field__msg" role="alert">{error}</span>}
    </div>
  );
}

type SelectProps = {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  mixed?: boolean;
  size?: 'sm' | 'md';
  disabled?: boolean;
  hideLabel?: boolean;
  onChange?: (v: string) => void;
};

/** 選ぶ欄（管径・材質・系統など）。ブラウザ標準の select なのでキーボード・読み上げがそのまま使える */
export function Select({ label, value, options, mixed, size = 'md', disabled, hideLabel, onChange }: SelectProps) {
  const id = useId();
  return (
    <div class={`field ${size === 'sm' ? 'field--sm' : ''}`}>
      <label class={hideLabel ? 'sr-only' : 'field__label'} for={id}>{label}</label>
      <select id={id} class="select" value={mixed ? '' : value} disabled={disabled} onChange={(e) => onChange?.(e.currentTarget.value)}>
        {mixed && <option value="" disabled>（複数の値）</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

type TextFieldProps = { label: string; value: string; placeholder?: string; hideLabel?: boolean; onInput?: (v: string) => void };

export function TextField({ label, value, placeholder, hideLabel, onInput }: TextFieldProps) {
  const id = useId();
  return (
    <div class="field">
      <label class={hideLabel ? 'sr-only' : 'field__label'} for={id}>{label}</label>
      <div class="field__box">
        <input id={id} class="field__input" value={value} placeholder={placeholder} onInput={(e) => onInput?.(e.currentTarget.value)} />
      </div>
    </div>
  );
}

export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange?: (v: boolean) => void }) {
  return (
    <label class="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange?.(e.currentTarget.checked)} />
      {label}
    </label>
  );
}
