import type { TakeoffRow } from '../core/takeoff';
import type { OrderRow } from '../core/order';

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 材料表の CSV。Excel で文字化けしないよう UTF-8 の BOM を先頭に付け、改行は CRLF */
export function takeoffCsv(rows: TakeoffRow[]): string {
  const lines = [['品名', '管径', '材質', '数量', '単位'], ...rows.map((r) => [r.kind, r.size, r.material, r.qty, r.unit])];
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** 発注用の材料表の見出し（CSV と Excel で同じ） */
export const ORDER_HEAD = ['品名', '管径', '材質', '図面の数', '単位', '割り増し(%)', '定尺(ミリ)', '定尺の本数', '発注の数', '発注の単位', '手直しの数', '発注数', 'メモ', '図面に無い'];
/** 発注用の材料表の1行（無い値は空） */
export const orderCells = (r: OrderRow): (string | number | null)[] =>
  [r.kind, r.size, r.material, r.drawingQty, r.unit, r.allowance, r.stockLength, r.pieces, r.orderQty, r.orderUnit, r.override, r.finalQty, r.note, r.missing ? '図面に無い' : null];

/** 発注用の材料表の CSV（材料表と同じく BOM・CRLF） */
export function orderCsv(rows: OrderRow[]): string {
  const lines = [ORDER_HEAD, ...rows.map((r) => orderCells(r).map((v) => v ?? ''))];
  return '\uFEFF' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
