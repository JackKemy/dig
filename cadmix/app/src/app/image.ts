// 印刷用の SVG を、白い背景の PNG にする（ブラウザの見えない絵の板で描く）。
// 大きさ（画素）と解像度の計算は formats/png.ts。
import { withDpi } from '../formats/png';

const PAPER_WHITE = '#ffffff'; // 用紙の色（画面の色ではない）

export async function svgToPng(svg: string, width: number, height: number, dpi: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const g = c.getContext('2d');
    if (!g) throw new Error('ブラウザが絵を作れませんでした（大きすぎる可能性があります。細かさを下げてください）');
    g.fillStyle = PAPER_WHITE;
    g.fillRect(0, 0, width, height);
    g.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
    c.width = 0; c.height = 0; // 大きな絵の記憶をすぐ返す
    if (!blob) throw new Error('ブラウザが PNG を作れませんでした（大きすぎる可能性があります。細かさを下げてください）');
    return withDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
  } finally { URL.revokeObjectURL(url); }
}
