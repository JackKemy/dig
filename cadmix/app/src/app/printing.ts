// 印刷：見えない枠（iframe）に印刷用の SVG を入れ、ブラウザの印刷画面を開く。
// 用紙の大きさは @page で指定する（プリンタ側の設定で「実際のサイズ」「余白なし」を選ぶと縮尺どおり）。
export function printSvg(svg: string, widthMm: number, heightMm: number): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.title = '印刷用';
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>印刷</title><style>@page{size:${widthMm}mm ${heightMm}mm;margin:0}html,body{margin:0;padding:0}svg{display:block}</style></head><body>${svg}</body></html>`;
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) return;
    w.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0));
    w.focus();
    w.print();
  };
  document.body.appendChild(frame);
}
