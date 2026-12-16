import type { TakeoffRow } from '../core/takeoff';

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 材料表の CSV。Excel で文字化けしないよう UTF-8 の BOM を先頭に付け、改行は CRLF */
export function takeoffCsv(rows: TakeoffRow[]): string {
  const lines = [['品名', '管径', '材質', '数量', '単位'], ...rows.map((r) => [r.kind, r.size, r.material, r.qty, r.unit])];
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
