// 発注用の材料表：図面から拾った材料表に、割り増し・定尺の本数・手で直した数とメモを足す。
// 図面からの数はいつも残し、手直しは図面とは別に .cadmix の order に残す。どの関数も元の図面は変えず、新しい図面を返す。
import type { CadmixDocument, OrderOverride, OrderSettings } from './types';
import { computeTakeoff } from './takeoff';

/**
 * 決まりの定尺（mm）。VP・HIVP は 4m、SGP（配管用炭素鋼鋼管）は 5.5m。
 * ※よくある長さを決まりにしただけ。会社・問屋に合わせてオーナーに確かめてもらう（材質ごとに画面で変えられる）
 */
export const DEFAULT_STOCK_MM: Readonly<Record<string, number>> = { VP: 4000, HIVP: 4000, SGP: 5500 };
/** 定尺の上限（mm）。100 m */
export const MAX_STOCK_MM = 100_000;

export type OrderRow = {
  /** 行の印（品名・管径・材質・単位から決まる。描き直しても変わらない） */
  key: string;
  kind: string; size: string; material: string; unit: string;
  /** 図面からの数（図面に無い行は null） */
  drawingQty: number | null;
  /** 割り増し（%）。継手は 0 */
  allowance: number;
  /** 定尺（mm）。丸めない時は null */
  stockLength: number | null;
  /** 定尺の本数。丸めない時は null */
  pieces: number | null;
  /** 割り増し・丸めをした発注の数（図面に無い行は null） */
  orderQty: number | null;
  orderUnit: string;
  /** 手で直した数（無ければ null） */
  override: number | null;
  note: string;
  /** 最後の発注の数（手直しがあればそれ） */
  finalQty: number | null;
  /** 手直しだけが残り、図面には無い行 */
  missing: boolean;
};

type RowId = { kind: string; size: string; material: string; unit: string };
export const rowKey = (r: RowId) => JSON.stringify([r.kind, r.size, r.material, r.unit]);

const own = <T>(rec: Record<string, T> | undefined, k: string): T | undefined => (rec && Object.hasOwn(rec, k) ? rec[k] : undefined);

/** その材質の定尺（mm）。丸めない時は null */
export function stockLengthFor(doc: CadmixDocument, material: string): number | null {
  const set = own(doc.order?.stockLength, material);
  const mm = set ?? own(DEFAULT_STOCK_MM, material);
  return mm && mm > 0 ? mm : null;
}

const allowanceFor = (doc: CadmixDocument, material: string) => own(doc.order?.allowanceByMaterial, material) ?? doc.order?.allowance ?? 0;
/** 小数のずれ（9.9 / 4 = 2.4750000001 など）で1つ多く数えないように、少しだけ引いて切り上げる */
const ceil = (x: number) => Math.ceil(x - 1e-9);

/** 発注用の材料表。図面にある行のあとに、手直しだけが残った「図面に無い」行を並べる */
export function computeOrder(doc: CadmixDocument): OrderRow[] {
  const overrides = new Map((doc.order?.overrides ?? []).map((o) => [rowKey(o), o]));
  const seen = new Set<string>();
  const rows: OrderRow[] = computeTakeoff(doc).map((t) => {
    const key = rowKey(t);
    seen.add(key);
    const o = overrides.get(key);
    let allowance = 0, stockLength: number | null = null, pieces: number | null = null, orderQty: number, orderUnit: string = t.unit;
    if (t.unit === 'm') {
      allowance = allowanceFor(doc, t.material);
      const need = t.qty * (1 + allowance / 100);
      stockLength = stockLengthFor(doc, t.material);
      if (stockLength) { pieces = ceil((need * 1000) / stockLength); orderQty = pieces; orderUnit = '本'; }
      else orderQty = ceil(need * 100) / 100;
    } else orderQty = t.qty;
    const override = o?.qty ?? null;
    return { key, kind: t.kind, size: t.size, material: t.material, unit: t.unit, drawingQty: t.qty, allowance, stockLength, pieces, orderQty, orderUnit,
      override, note: o?.note ?? '', finalQty: override ?? orderQty, missing: false };
  });
  for (const [key, o] of overrides) {
    if (seen.has(key)) continue;
    const override = o.qty ?? null;
    rows.push({ key, kind: o.kind, size: o.size, material: o.material, unit: o.unit, drawingQty: null, allowance: 0, stockLength: null, pieces: null, orderQty: null,
      orderUnit: o.unit === 'm' ? (stockLengthFor(doc, o.material) ? '本' : 'm') : o.unit, override, note: o.note ?? '', finalQty: override, missing: true });
  }
  return rows;
}

const withOrder = (doc: CadmixDocument, order: OrderSettings): CadmixDocument => ({ ...doc, order });
const checkNum = (v: number, lo: number, hi: number, what: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what}は ${lo}〜${hi} の数で入れてください`);
};

/** 割り増し（%）。material が null なら全体。value が null なら設定を外す */
export function setOrderAllowance(doc: CadmixDocument, material: string | null, value: number | null): CadmixDocument {
  if (value !== null) checkNum(value, 0, 100, '割り増し');
  const order: OrderSettings = { ...doc.order };
  if (material === null) {
    if (value === null) delete order.allowance; else order.allowance = value;
  } else {
    const by = { ...order.allowanceByMaterial };
    if (value === null) delete by[material]; else by[material] = value;
    order.allowanceByMaterial = by;
  }
  return withOrder(doc, order);
}

/** 材質ごとの定尺（mm）。0 は丸めない。null なら決まりの値に戻す */
export function setStockLength(doc: CadmixDocument, material: string, mm: number | null): CadmixDocument {
  if (mm !== null) checkNum(mm, 0, MAX_STOCK_MM, '定尺（ミリ）');
  const stock = { ...doc.order?.stockLength };
  if (mm === null) delete stock[material]; else stock[material] = mm;
  return withOrder(doc, { ...doc.order, stockLength: stock });
}

/**
 * 行の手直し。qty：数（null で外す）、note：メモ（'' で外す）。書いていない方はそのまま。
 * 数もメモも無くなったら、その行の記録ごと消す
 */
export function setOrderOverride(doc: CadmixDocument, row: RowId, change: { qty?: number | null; note?: string }): CadmixDocument {
  if (change.qty !== undefined && change.qty !== null) checkNum(change.qty, 0, Number.MAX_SAFE_INTEGER, '発注の数');
  const key = rowKey(row);
  const list = doc.order?.overrides ?? [];
  const old = list.find((o) => rowKey(o) === key);
  const next: OrderOverride = { kind: row.kind, size: row.size, material: row.material, unit: row.unit };
  const qty = change.qty === undefined ? old?.qty : change.qty ?? undefined;
  const note = change.note === undefined ? old?.note : change.note || undefined;
  if (qty !== undefined) next.qty = qty;
  if (note !== undefined) next.note = note;
  const rest = list.filter((o) => rowKey(o) !== key);
  const overrides = next.qty === undefined && next.note === undefined ? rest : old ? list.map((o) => (rowKey(o) === key ? next : o)) : [...list, next];
  return withOrder(doc, { ...doc.order, overrides });
}

/** 行の手直しを消す（図面に無い行を消す時など） */
export function removeOrderOverride(doc: CadmixDocument, key: string): CadmixDocument {
  return withOrder(doc, { ...doc.order, overrides: (doc.order?.overrides ?? []).filter((o) => rowKey(o) !== key) });
}

/** 手で書きかえた .cadmix の発注の設定の確認（validate から呼ぶ） */
export function orderProblems(order: unknown): string[] {
  if (order === undefined) return [];
  if (!order || typeof order !== 'object' || Array.isArray(order)) return ['発注の設定の形が違います'];
  const o = order as Record<string, unknown>;
  const out: string[] = [];
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const record = (v: unknown, lo: number, hi: number, what: string) => {
    if (v === undefined) return;
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.values(v).some((x) => !num(x, lo, hi))) out.push(`発注の設定の${what}がおかしいです（${lo}〜${hi} の数）`);
  };
  if (o.allowance !== undefined && !num(o.allowance, 0, 100)) out.push('発注の設定の割り増しがおかしいです（0〜100 の数）');
  record(o.allowanceByMaterial, 0, 100, '材質ごとの割り増し');
  record(o.stockLength, 0, MAX_STOCK_MM, '定尺');
  if (o.overrides !== undefined) {
    if (!Array.isArray(o.overrides)) out.push('発注の手直しの形が違います（一覧になっていません）');
    else {
      const keys = new Set<string>();
      for (const x of o.overrides as unknown[]) {
        const v = x as Record<string, unknown> | null;
        if (!v || typeof v !== 'object' || ['kind', 'size', 'material', 'unit'].some((k) => typeof v[k] !== 'string')
          || (v.qty !== undefined && !num(v.qty, 0, Number.MAX_SAFE_INTEGER)) || (v.note !== undefined && typeof v.note !== 'string')) {
          out.push('発注の手直しの中に、形のおかしい行があります');
          continue;
        }
        const k = rowKey(v as RowId);
        if (keys.has(k)) out.push(`発注の手直しに同じ行が2つあります（${String(v.kind)} ${String(v.size)} ${String(v.material)}）`);
        keys.add(k);
      }
    }
  }
  return out;
}
