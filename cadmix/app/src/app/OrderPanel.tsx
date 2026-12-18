// 発注用の材料表の画面：割り増し・定尺の設定、行ごとの手直し（数とメモ）、CSV・Excel で保存。
// 図面を変える時はいつもの道（onChange → commit）を通すので、元に戻す・やり直しができる。
import { useMemo, useState } from 'preact/hooks';
import type { CadmixDocument } from '../core/types';
import { computeOrder, removeOrderOverride, setOrderAllowance, setOrderOverride, setStockLength, stockLengthFor, MAX_STOCK_MM, type OrderRow } from '../core/order';
import { Button } from '../ui/components/Button';
import { NumberField, TextField } from '../ui/components/Field';
import { Dialog } from '../ui/components/Overlay';

const fmt = (n: number | null, unit: string) => (n === null ? '—' : unit === 'm' ? `${n.toFixed(2)} メートル` : `${n} ${unit}`);

export function OrderPanel({ doc, onChange, onCsv, onXlsx }: {
  doc: CadmixDocument;
  onChange: (label: string, next: CadmixDocument) => void;
  onCsv: (rows: OrderRow[]) => void;
  onXlsx: () => void;
}) {
  const rows = useMemo(() => computeOrder(doc), [doc]);
  const materials = useMemo(() => [...new Set(rows.filter((r) => r.unit === 'm' && !r.missing).map((r) => r.material))], [rows]);
  const [editing, setEditing] = useState<OrderRow | null>(null);
  if (!rows.length) return <div class="empty">配管を描くと、ここに発注用の数が出ます。</div>;
  return (
    <>
      <div class="order-settings">
        <NumberField label="割り増し（全体）" unit="%" size="sm" min={0} max={100} value={doc.order?.allowance ?? 0}
          onCommit={(v) => onChange('割り増しを変える', setOrderAllowance(doc, null, v))} />
        {materials.map((m) => (
          <NumberField key={m} label={`定尺 ${m}`} unit="ミリ" size="sm" step={500} min={0} max={MAX_STOCK_MM} value={stockLengthFor(doc, m) ?? 0}
            onCommit={(v) => onChange(`定尺（${m}）を変える`, setStockLength(doc, m, v))} />
        ))}
      </div>
      <table class="table">
        <caption class="sr-only">発注用の材料表</caption>
        <thead><tr><th scope="col">品名</th><th scope="col">管径</th><th scope="col">材質</th><th scope="col" class="n">図面</th><th scope="col" class="n">発注</th><th scope="col">メモ</th><th scope="col"><span class="sr-only">操作</span></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.kind}</td><td class="num">{r.size}</td><td>{r.material}</td>
              <td class="n">{r.missing ? '図面に無い' : fmt(r.drawingQty, r.unit)}</td>
              <td class="n">
                {r.override !== null ? <><s aria-label={`図面からの数 ${fmt(r.orderQty, r.orderUnit)}`}>{r.orderQty === null ? '' : fmt(r.orderQty, r.orderUnit)}</s> {fmt(r.override, r.orderUnit)}</> : fmt(r.orderQty, r.orderUnit)}
              </td>
              <td>{r.note}</td>
              <td>
                {r.missing
                  ? <Button size="sm" variant="ghost" onClick={() => onChange('発注の手直しを消す', removeOrderOverride(doc, r.key))}>消す</Button>
                  : <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>直す</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="panel-actions">
        <Button size="sm" onClick={() => onCsv(rows)}>発注用を CSV で保存</Button>
        <Button size="sm" onClick={onXlsx}>発注用をエクセルで保存</Button>
      </div>
      <p class="panel-note">直管は、割り増しを足した長さを定尺で割って切り上げた本数です（定尺を 0 にするとメートルのまま）。定尺の決まり（VP・HIVP は 4000 ミリ、SGP は 5500 ミリ）は、問屋に合わせて変えてください。手直しした数は図面とは別に残り、図面からの数も横に出ます。</p>
      {editing && <OverrideDialog row={editing} onClose={() => setEditing(null)}
        onSave={(qty, note) => { onChange('発注の数を直す', setOrderOverride(doc, editing, { qty, note })); setEditing(null); }} />}
    </>
  );
}

function OverrideDialog({ row, onClose, onSave }: { row: OrderRow; onClose: () => void; onSave: (qty: number | null, note: string) => void }) {
  const [qty, setQty] = useState(row.override === null ? '' : String(row.override));
  const [note, setNote] = useState(row.note);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const t = qty.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    if (t === '') { onSave(null, note.trim()); return; }
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) { setError('0 以上の数字を入れてください（空にすると図面からの数に戻ります）'); return; }
    onSave(n, note.trim());
  };
  return (
    <Dialog open title={`発注の数を直す：${row.kind} ${row.size} ${row.material}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>やめる</Button><Button variant="primary" onClick={save}>決める</Button></>}>
      <p class="panel-note">図面からの発注の数：{fmt(row.orderQty, row.orderUnit)}。手直しの数を空にすると、図面からの数に戻ります。</p>
      <TextField label={`手直しの数（${row.orderUnit}）`} value={qty} onInput={(v) => { setQty(v); setError(null); }} />
      {error && <p class="field__msg" role="alert">{error}</p>}
      <TextField label="メモ" value={note} onInput={setNote} />
    </Dialog>
  );
}
