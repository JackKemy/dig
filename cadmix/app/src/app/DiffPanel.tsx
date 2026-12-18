// 確認タブの「相手の CAD で直された図面と比べる」。JWW・DXF を選ぶと、いまの図面との違いを一覧にする。
// 押すとその場所へ移り、画面に印が付く。いまの図面は変えない。
import { useRef } from 'preact/hooks';
import { Panel } from '../ui/components/Layout';
import { Button } from '../ui/components/Button';
import { DIFF_TOLERANCE_MM, DIFF_TYPE_NAME, type DiffType, type DrawingDiff } from '../formats/diff';

const BADGE: Record<DiffType, string> = { added: 'info', missing: 'danger', moved: 'warning', textChanged: 'warning' };
const ORDER: DiffType[] = ['added', 'missing', 'moved', 'textChanged'];
const mm = (v: number) => (Math.round(v * 10) / 10).toString();

export function DiffPanel({ diff, stale, focus, onFile, onShow, onRecompare, onClear }: {
  diff: DrawingDiff | null;
  /** 比べた後に図面が変わったか */
  stale: boolean;
  focus: number | null;
  onFile: (name: string, bytes: Uint8Array) => void;
  onShow: (index: number) => void;
  onRecompare: () => void;
  onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = async (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) onFile(f.name, new Uint8Array(await f.arrayBuffer()));
  };
  return (
    <Panel title="相手の CAD で直された図面と比べる">
      <input ref={input} type="file" accept=".jww,.JWW,.dxf,.DXF" hidden onChange={(e) => void pick(e)} aria-label="比べる JWW・DXF ファイル" />
      <div class="panel-actions">
        <Button size="sm" onClick={() => input.current?.click()}>比べるファイルを選ぶ（JWW・DXF）</Button>
        {diff && <Button size="sm" variant="ghost" onClick={onClear}>比べるのをやめる</Button>}
      </div>
      {diff && (
        <>
          <p>{`「${diff.fileName}」と比べました：${ORDER.map((t) => `${DIFF_TYPE_NAME[t]} ${diff.counts[t]}`).join('・')}（同じ図形 ${diff.matched} 個）`}</p>
          {diff.shift && <p class="muted">{`相手の図面は全体が (${mm(diff.shift.x)}, ${mm(diff.shift.y)}) mm ずれていたので、ずれを引いて比べました。`}</p>}
          {stale && (
            <div class="panel-actions">
              <span class="muted">図面が変わったので、印が古いかもしれません</span>
              <Button size="sm" variant="ghost" onClick={onRecompare}>比べ直す</Button>
            </div>
          )}
          {diff.marks.length ? (
            <ul class="list" aria-label={`違い ${diff.marks.length} 件`}>
              {diff.marks.map((m, i) => (
                <li key={i} class="list__item" style={{ alignItems: 'flex-start', padding: 'var(--space-2)' }} aria-current={focus === i ? 'true' : undefined}>
                  <span class={`badge badge--${BADGE[m.type]}`}>{DIFF_TYPE_NAME[m.type]}</span>
                  <div class="grow" style={{ whiteSpace: 'normal' }}>
                    <div>{m.label}</div>
                    {m.to && <div class="muted">{`→ ${m.to}${m.deviation ? `（${mm(m.deviation)} mm）` : ''}`}</div>}
                    <div class="muted">{`レイヤー：${m.layer}`}</div>
                  </div>
                  <button type="button" class="btn btn--ghost btn--sm" onClick={() => onShow(i)}>場所を見る</button>
                </li>
              ))}
            </ul>
          ) : (
            <div class="empty">違いはありません</div>
          )}
        </>
      )}
      <p class="panel-note">{`相手の CAD で直して保存した JWW・DXF を、いまの図面を書き出した物と比べます。いまの図面は変えません。${DIFF_TOLERANCE_MM} mm より小さい動きは違いにしません。画面の印は、増えた＝太い実線「増」、消えた＝細かい点線「消」、動いた＝元が点線で後が実線「動」、文字が変わった＝「文」です。`}</p>
    </Panel>
  );
}
