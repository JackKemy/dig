// 画像（PNG）の書き出し：用紙の大きさと細かさ（dpi）から画素の数を決める・ファイル名・解像度の書き込み。
// 絵を描くのはブラウザ（src/app/image.ts）。ここは計算だけ。

/** 選べる細かさ（1インチあたりの点の数） */
export const PNG_DPIS = [100, 150, 200, 300] as const;
/** ブラウザが作れる絵の広さの上限（画素）。一番きびしい Safari（iPhone・iPad）に合わせる */
export const MAX_CANVAS_PIXELS = 4096 * 4096;
/** 絵の1辺の上限（画素） */
export const MAX_CANVAS_SIDE = 16384;

export type PngSize = { width: number; height: number; dpi: number; capped: boolean };

const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
const fitsLimit = (w: number, h: number) => w * h <= MAX_CANVAS_PIXELS && w <= MAX_CANVAS_SIDE && h <= MAX_CANVAS_SIDE;

/** 用紙（mm）を dpi で絵にした時の画素の数。上限を超える時は、入る一番細かい dpi に下げる（capped=true） */
export function pngSize([wMm, hMm]: readonly [number, number], dpi: number): PngSize {
  let d = Math.max(1, Math.floor(dpi));
  while (d > 1 && !fitsLimit(px(wMm, d), px(hMm, d))) d--;
  return { width: px(wMm, d), height: px(hMm, d), dpi: d, capped: d !== Math.floor(dpi) };
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim() || '無題';
/** 「物件名-図面名.png」。ファイル名に使えない文字は _ にする */
export function pngFileName(project: string, sheet: string): string {
  return `${safe(project)}-${safe(sheet)}.png`;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * PNG に解像度（pHYs）を書き込む。画像ソフトや印刷で、用紙と同じ大きさ（縮尺どおり）になる。
 * IHDR のすぐ後に入れ、もとからある pHYs は外す。PNG でない物はそのまま返す。
 */
export function withDpi(png: Uint8Array, dpi: number): Uint8Array {
  if (png.length < 33 || SIG.some((v, i) => png[i] !== v)) return png;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  const ppm = Math.round(dpi / 0.0254);
  const phys = new Uint8Array(21);
  const pv = new DataView(phys.buffer);
  pv.setUint32(0, 9);
  phys.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  pv.setUint32(8, ppm); pv.setUint32(12, ppm); phys[16] = 1; // 単位：メートル
  pv.setUint32(17, crc32(phys.subarray(4, 17)));
  for (let i = 8; i + 12 <= png.length;) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(...png.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > png.length) return png; // 壊れている
    if (type !== 'pHYs') parts.push(png.subarray(i, end));
    if (type === 'IHDR') parts.push(phys);
    i = end;
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
