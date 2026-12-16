import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  disabled?: boolean;
  children: ComponentChildren;
};

/** ふつうのボタン。処理中（loading）は押せなくなるが、文字は残して読み上げにも伝える */
export function Button({ variant = 'secondary', size = 'md', loading = false, disabled, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      class={`btn btn--${variant} ${size === 'sm' ? 'btn--sm' : ''} ${rest.class ?? ''}`}
      disabled={disabled || loading}
      aria-busy={loading ? 'true' : undefined}
    >
      {loading && <span class="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'label'> & {
  /** 画面読み上げと吹き出しに使う名前（必須） */
  label: string;
  /** ショートカットキー（表示だけ） */
  shortcut?: string;
  /** 押しっぱなし型（今使っている道具）の時に true / false を渡す */
  pressed?: boolean;
  disabled?: boolean;
  children: ComponentChildren;
};

/** 道具の帯に並ぶ、絵だけのボタン。名前は必ず label で渡す */
export function IconButton({ label, shortcut, pressed, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      class={`icon-btn tip ${rest.class ?? ''}`}
      aria-label={shortcut ? `${label}（${shortcut}）` : label}
      aria-pressed={pressed === undefined ? undefined : pressed ? 'true' : 'false'}
      data-tip={shortcut ? `${label}  ${shortcut}` : label}
    >
      {children}
      {shortcut && shortcut.length <= 2 && <span class="key" aria-hidden="true">{shortcut}</span>}
    </button>
  );
}
