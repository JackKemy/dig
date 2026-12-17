// 確認タブの「干渉チェック（管どうし）」の一覧。押すと、ぶつかっている2本を選んで、その場所を画面の真ん中に持ってくる
import { Panel } from '../ui/components/Layout';
import { CLASH_CLEARANCE, clashText, type Clash } from '../core/clash';
import type { CadmixDocument } from '../core/types';

const levelName = { danger: '重なり', warning: '近すぎ' } as const;

export function ClashPanel({ doc, clashes, onShow }: { doc: CadmixDocument; clashes: Clash[]; onShow: (c: Clash) => void }) {
  return (
    <Panel title="干渉チェック（管どうし）">
      {clashes.length ? (
        <ul class="list" aria-label={`干渉 ${clashes.length} 件`}>
          {clashes.map((c) => {
            const t = clashText(doc, c);
            return (
              <li key={c.id} class="list__item" style={{ alignItems: 'flex-start', padding: 'var(--space-2)' }}>
                <span class={`badge badge--${c.level}`}>{levelName[c.level]}</span>
                <div class="grow" style={{ whiteSpace: 'normal' }}>
                  <div>{t.title}</div>
                  <div class="muted">{t.detail}</div>
                </div>
                <button type="button" class="btn btn--ghost btn--sm" onClick={() => onShow(c)}>2本を選ぶ</button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div class="empty">ぶつかっている管はありません</div>
      )}
      <p class="panel-note">{`同じ図面の管どうしで、外径が重なる所（重なり）と、外径のすき間が ${CLASH_CLEARANCE} mm より狭い所（近すぎ）を、高さも入れて調べます。つながっている管どうしは比べません。`}</p>
    </Panel>
  );
}
