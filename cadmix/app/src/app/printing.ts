// 印刷：見えない枠（iframe）に印刷用の SVG を入れ、ブラウザの印刷画面を開く。
// 用紙の大きさは @page で指定する（プリンタ側の設定で「実際のサイズ」「余白なし」を選ぶと縮尺どおり）。
export type PrintPage = { svg: string; widthMm: number; heightMm: number };

/** 印刷用の HTML。ページごとに名前付きの @page で用紙の大きさを決め、ページの間で改ページする */
export function pagesHtml(pages: PrintPage[]): string {
  const sizes = pages.map((p, i) => `@page p${i}{size:${p.widthMm}mm ${p.heightMm}mm;margin:0}`).join('');
  const first = pages[0];
  const base = first ? `@page{size:${first.widthMm}mm ${first.heightMm}mm;margin:0}` : '';
  const body = pages.map((p, i) => `<div class="page" style="page:p${i}">${p.svg}</div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>印刷</title><style>${base}${sizes}html,body{margin:0;padding:0}svg{display:block}.page{break-after:page}.page:last-child{break-after:auto}</style></head><body>${body}</body></html>`;
}

export function printPages(pages: PrintPage[]): void {
  if (!pages.length) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.title = '印刷用';
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.srcdoc = pagesHtml(pages);
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) return;
    w.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0));
    w.focus();
    w.print();
  };
  document.body.appendChild(frame);
}

/** 1枚だけ印刷する */
export function printSvg(svg: string, widthMm: number, heightMm: number): void {
  printPages([{ svg, widthMm, heightMm }]);
}
