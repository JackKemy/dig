import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { ChevronDown, ChevronRight, Eye, EyeOff, Lock, LockOpen, Settings2 } from 'lucide-preact';

/* ---------- 属性の表 ---------- */
export type PropRow =
  | { kind: 'group'; title: string }
  | { kind: 'row'; label: string; changed?: boolean; control: ComponentChildren };

/** 選んだ部材の属性。見出し（th）と入力欄の組。値を変えた行には ● を付ける */
export function PropertyTable({ rows, caption }: { rows: PropRow[]; caption: string }) {
  return (
    <table class="props">
      <caption class="sr-only">{caption}</caption>
      <tbody>
        {rows.map((r, i) =>
          r.kind === 'group' ? (
            <tr key={i} class="group"><th colSpan={2} scope="colgroup">{r.title}</th></tr>
          ) : (
            <tr key={i} class={r.changed ? 'changed' : ''}>
              <th scope="row">{r.label}{r.changed && <span class="sr-only">（変更あり）</span>}</th>
              <td>{r.control}</td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

/* ---------- レイヤー一覧 ---------- */
export type LayerItem = { id: string; name: string; color: string; visible: boolean; locked: boolean; count: number };

export function LayerList({ layers, current, onToggle, onSelect, onSettings }: {
  layers: LayerItem[];
  current: string;
  onToggle?: (id: string, what: 'visible' | 'locked') => void;
  onSelect?: (id: string) => void;
  onSettings?: (id: string) => void;
}) {
  if (!layers.length) return <div class="empty">レイヤーがありません</div>;
  return (
    <ul class="list" aria-label="レイヤー">
      {layers.map((l) => (
        <li key={l.id} class="list__item" data-current={l.id === current ? 'true' : undefined}>
          <button type="button" class="icon-btn icon-btn--plain" aria-label={`${l.name} を${l.visible ? '隠す' : '表示する'}`} aria-pressed={l.visible ? 'true' : 'false'} onClick={() => onToggle?.(l.id, 'visible')}>
            {l.visible ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button type="button" class="icon-btn icon-btn--plain" aria-label={`${l.name} を${l.locked ? 'ロック解除' : 'ロック'}`} aria-pressed={l.locked ? 'true' : 'false'} onClick={() => onToggle?.(l.id, 'locked')}>
            {l.locked ? <Lock size={16} /> : <LockOpen size={16} />}
          </button>
          <span class="swatch" style={{ background: l.color }} aria-hidden="true" />
          <button type="button" class="btn btn--ghost btn--sm grow list__name" onClick={() => onSelect?.(l.id)} aria-current={l.id === current ? 'true' : undefined}>
            {l.name}
          </button>
          <span class="muted num" aria-label={`図形 ${l.count} 個`}>{l.count}</span>
          {onSettings && (
            <button type="button" class="icon-btn icon-btn--plain" aria-label={`${l.name} の設定`} onClick={() => onSettings(l.id)}>
              <Settings2 size={16} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ---------- 結果リスト（干渉・つながり・変換で欠ける情報） ---------- */
export type ResultItem = { id: string; level: 'danger' | 'warning' | 'info'; title: string; detail: string };
const levelName = { danger: '重要', warning: '注意', info: '情報' } as const;

export function ResultList({ items, onJump }: { items: ResultItem[]; onJump?: (id: string) => void }) {
  if (!items.length) return <div class="empty">問題は見つかりませんでした</div>;
  return (
    <ul class="list" aria-label={`結果 ${items.length} 件`}>
      {items.map((r) => (
        <li key={r.id} class="list__item" style={{ alignItems: 'flex-start', padding: 'var(--space-2)' }}>
          <span class={`badge badge--${r.level}`}>{levelName[r.level]}</span>
          <div class="grow" style={{ whiteSpace: 'normal' }}>
            <div>{r.title}</div>
            <div class="muted">{r.detail}</div>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" onClick={() => onJump?.(r.id)}>図で見る</button>
        </li>
      ))}
    </ul>
  );
}

/* ---------- 木（部品ライブラリ） ---------- */
export type TreeNode = { id: string; label: string; children?: TreeNode[] };

/**
 * 部品の木。↑↓ で移動、→ で開く／子へ、← で閉じる／親へ、Enter で選ぶ。
 * 見えている項目だけが順番の対象。Tab で止まるのは選んでいる1つだけ。
 */
export function Tree({ label, nodes, onPick }: { label: string; nodes: TreeNode[]; onPick?: (id: string) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set(nodes.map((n) => n.id)));
  const [focus, setFocus] = useState<string>(nodes[0]?.id ?? '');
  const [picked, setPicked] = useState<string | null>(null);
  const ref = useRef<HTMLUListElement>(null);

  const visible: { node: TreeNode; parent: string | null }[] = [];
  const walk = (list: TreeNode[], parent: string | null) => {
    for (const n of list) {
      visible.push({ node: n, parent });
      if (n.children && open.has(n.id)) walk(n.children, n.id);
    }
  };
  walk(nodes, null);

  const go = (id: string) => {
    setFocus(id);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus());
  };
  const toggle = (id: string, to?: boolean) => {
    const s = new Set(open);
    (to ?? !s.has(id)) ? s.add(id) : s.delete(id);
    setOpen(s);
  };

  const onKey = (e: KeyboardEvent) => {
    const i = visible.findIndex((v) => v.node.id === focus);
    const cur = visible[i];
    if (!cur) return;
    const hasKids = !!cur.node.children?.length;
    if (e.key === 'ArrowDown' && visible[i + 1]) go(visible[i + 1]!.node.id);
    else if (e.key === 'ArrowUp' && visible[i - 1]) go(visible[i - 1]!.node.id);
    else if (e.key === 'ArrowRight' && hasKids) { if (!open.has(cur.node.id)) toggle(cur.node.id, true); else go(cur.node.children![0]!.id); }
    else if (e.key === 'ArrowLeft') { if (hasKids && open.has(cur.node.id)) toggle(cur.node.id, false); else if (cur.parent) go(cur.parent); }
    else if (e.key === 'Enter' || e.key === ' ') { if (hasKids) toggle(cur.node.id); else { setPicked(cur.node.id); onPick?.(cur.node.id); } }
    else return;
    e.preventDefault();
  };

  const render = (list: TreeNode[], depth: number): ComponentChildren =>
    list.map((n) => {
      const kids = !!n.children?.length;
      const isOpen = open.has(n.id);
      return (
        <li
          key={n.id}
          data-id={n.id}
          role="treeitem"
          aria-level={depth}
          aria-expanded={kids ? (isOpen ? 'true' : 'false') : undefined}
          aria-selected={picked === n.id ? 'true' : 'false'}
          tabIndex={focus === n.id ? 0 : -1}
          onClick={(e) => { e.stopPropagation(); setFocus(n.id); if (kids) toggle(n.id); else { setPicked(n.id); onPick?.(n.id); } }}
        >
          <div class="tree__row">
            {kids ? (isOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />) : <span style={{ width: '14px' }} />}
            {n.label}
          </div>
          {kids && isOpen && <ul role="group">{render(n.children!, depth + 1)}</ul>}
        </li>
      );
    });

  return <ul ref={ref} class="tree" role="tree" aria-label={label} onKeyDown={onKey}>{render(nodes, 1)}</ul>;
}

/* ---------- 集計表（材料表） ---------- */
export type TakeoffRow = { system?: string; kind: string; size: string; material: string; qty: number; unit: string };

export function TakeoffTable({ rows, caption }: { rows: TakeoffRow[]; caption: string }) {
  if (!rows.length) return <div class="empty">まだ配管がありません。配管を描くと、ここに材料が出ます。</div>;
  const bySys = rows.some((r) => r.system);
  return (
    <table class="table">
      <caption class="sr-only">{caption}</caption>
      <thead><tr>{bySys && <th scope="col">系統</th>}<th scope="col">品名</th><th scope="col">管径</th><th scope="col">材質</th><th scope="col" class="n">数量</th><th scope="col">単位</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>{bySys && <td>{r.system}</td>}<td>{r.kind}</td><td class="num">{r.size}</td><td>{r.material}</td><td class="n">{r.unit === 'm' ? r.qty.toFixed(2) : r.qty}</td><td>{r.unit === 'm' ? 'メートル' : r.unit}</td></tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={bySys ? 4 : 3}>行数</td><td class="n">{rows.length}</td><td /></tr></tfoot>
    </table>
  );
}
