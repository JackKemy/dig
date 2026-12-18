// 確認タブの「干渉チェック」の一覧。押すと、ぶつかっている2本（建築の物との時は管かダクト）を選んで、その場所を画面の真ん中に持ってくる
import { Panel } from '../ui/components/Layout';
import { CLASH_CLEARANCE, clashText, type Clash } from '../core/clash';
import { isBuildingId } from '../core/building';
import type { CadmixDocument } from '../core/types';

const levelName = { danger: '重なり', warning: '近すぎ', sleeve: '貫通' } as const;
const badge = { danger: 'danger', warning: 'warning', sleeve: 'info' } as const;

export function ClashPanel({ doc, clashes, onShow }: { doc: CadmixDocument; clashes: Clash[]; onShow: (c: Clash) => void }) {
  return (
    <Panel title="干渉チェック（管・ダクト・建築）">
      {clashes.length ? (
        <ul class="list" aria-label={`干渉 ${clashes.length} 件`}>
          {clashes.map((c) => {
            const t = clashText(doc, c);
            const building = isBuildingId(c.b);
            return (
              <li key={c.id} class="list__item" style={{ alignItems: 'flex-start', padding: 'var(--space-2)' }}>
                <span class={`badge badge--${badge[c.level]}`}>{levelName[c.level]}</span>
                <div class="grow" style={{ whiteSpace: 'normal' }}>
                  <div>{t.title}</div>
                  <div class="muted">{t.detail}</div>
                </div>
                <button type="button" class="btn btn--ghost btn--sm" onClick={() => onShow(c)}>
                  {building ? (doc.ducts?.[c.a] ? 'ダクトを選ぶ' : '管を選ぶ') : '2本を選ぶ'}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div class="empty">ぶつかっている管はありません</div>
      )}
      <p class="panel-note">{`同じ図面の管・ダクトどうしで、外形が重なる所（重なり）と、すき間が ${CLASH_CLEARANCE} mm より狭い所（近すぎ）を、高さも入れて調べます。つながっている物どうしは比べません。IFC から開いた梁・柱とも同じように比べ、壁・床は通り抜ける所（貫通：スリーブか開口が要る所）を出します。`}</p>
    </Panel>
  );
}
