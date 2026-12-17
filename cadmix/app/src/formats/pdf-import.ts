// PDF の建築図を下図にする（pdf.js で読む。PDF を開く時にだけ読み込む）。
// - 線：描く命令（getOperatorList）の constructPath を読み、save/restore/transform の行列を追いかけて実寸の線・折れ線にする。
//   曲線は8つに分けた折れ線。塗りだけ（線を引かない）の形と画像は読まず、数を知らせる。
//   線が上限（PDF_MAX_LINES）を超えたら、そこから先の線は読まない（文字は全部読む）。
// - 文字：getTextContent（位置・高さ・向き）。
// - 座標：PDF の 1pt = 25.4/72 mm（用紙の上）× 縮尺の分母＝実寸。ページの回転（/Rotate）も見たままの向きに直す。
import type { CadmixDocument, Vec2 } from '../core/types';
import type { ImportReport } from './dxf-import';
import { addUnderlay, type UnderlayItem } from './underlay';

/** notes：画面に出す知らせ（線を切った・絵だけで読める物が無い、など）。images：画像を描く命令の数 */
export type PdfUnderlayReport = { pages: number; lines: number; texts: number; images: number; skipped: Record<string, number>; truncated: boolean; notes: string[] };
type Item = UnderlayItem;
/** 読む線の上限（DXF の下図と同じく、重くなりすぎないように） */
export const PDF_MAX_LINES = 50_000;
const PT_MM = 25.4 / 72;
const CURVE_STEPS = 8;

// pdf.js の命令の番号（OPS）と、パスの中の命令（DrawOPS）
const OP = { save: 10, restore: 11, transform: 12, constructPath: 91, formBegin: 74, formEnd: 75 } as const;
const STROKE_OPS = new Set([20, 21, 24, 25, 26, 27]); // stroke・closeStroke・fillStroke など
const CLOSE_OPS = new Set([21, 26, 27]);
const FILL_OPS = new Set([22, 23]);
// 画像を描く命令（paintImageMaskXObject 83 〜 paintSolidColorImageMask 90）
const IMAGE_OPS = new Set([83, 84, 85, 86, 87, 88, 89, 90]);
const D = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const;

type M6 = [number, number, number, number, number, number];
const I: M6 = [1, 0, 0, 1, 0, 0];
/** m1 × m2（先に m2、次に m1） */
const mul = (m1: M6, m2: M6): M6 => [
  m1[0] * m2[0] + m1[2] * m2[1], m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3], m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4], m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];
const apply = (m: M6, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let loading: Promise<PdfJs> | null = null;
/** pdf.js を読み込む（最初の1回だけ）。ブラウザでは裏で動く部分（worker）の場所も教える */
function loadPdfJs(): Promise<PdfJs> {
  loading ??= (async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    return lib;
  })();
  return loading;
}

export async function pdfToUnderlay(bytes: Uint8Array, opts: { page?: number; scale: number; layerPrefix?: string }): Promise<{ items: Item[]; report: PdfUnderlayReport }> {
  const lib = await loadPdfJs();
  const layer = `${opts.layerPrefix ?? ''}PDF`;
  // pdf.js は渡したバイト列を取り込んでしまうので、写しを渡す
  const task = lib.getDocument({ data: bytes.slice(), useSystemFonts: false, verbosity: 0 });
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (e) {
    void task.destroy(); // 読めなかった時も、pdf.js が持っている物を片付ける
    const name = (e as { name?: string }).name;
    if (name === 'PasswordException') throw new Error('パスワードのかかった PDF は読めません。パスワードを外した PDF にしてください');
    throw new Error('PDF のファイルではないか、壊れています');
  }
  try {
    const n = opts.page ?? 1;
    if (!Number.isInteger(n) || n < 1 || n > pdf.numPages) throw new Error(`${n} ページ目はありません（この PDF は ${pdf.numPages} ページです）`);
    const page = await pdf.getPage(n);
    const [x0, y0, x1, y1] = page.view as [number, number, number, number];
    const rot = ((page.rotate % 360) + 360) % 360;
    const k = PT_MM * opts.scale;
    /** PDF の点 → 見たままの向きの実寸（mm） */
    const toWorld = (p: { x: number; y: number }): Vec2 => {
      const q = rot === 90 ? { x: p.y - y0, y: x1 - p.x } : rot === 180 ? { x: x1 - p.x, y: y1 - p.y } : rot === 270 ? { x: y1 - p.y, y: p.x - x0 } : { x: p.x - x0, y: p.y - y0 };
      return { x: q.x * k, y: q.y * k };
    };
    const report: PdfUnderlayReport = { pages: pdf.numPages, lines: 0, texts: 0, images: 0, skipped: {}, truncated: false, notes: [] };
    let droppedLines = 0;
    const skip = (why: string) => { report.skipped[why] = (report.skipped[why] ?? 0) + 1; };
    const items: Item[] = [];

    // ---- 線 ----
    const ops = await page.getOperatorList();
    let ctm: M6 = I;
    const stack: M6[] = [];
    const pushPath = (pts: Vec2[], closed: boolean) => {
      // 同じ点が続く所はまとめる
      const clean = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) > 1e-9);
      if (closed && clean.length > 2 && Math.hypot(clean[0]!.x - clean[clean.length - 1]!.x, clean[0]!.y - clean[clean.length - 1]!.y) <= 1e-9) clean.pop();
      const nSeg = closed && clean.length > 2 ? clean.length : clean.length - 1;
      if (nSeg < 1) return;
      // 上限を超えたら、そこから先の線は全部読まない（数だけ数える）
      if (report.truncated || report.lines + nSeg > PDF_MAX_LINES) { report.truncated = true; droppedLines += nSeg; return; }
      report.lines += nSeg;
      if (clean.length === 2) items.push({ layer, e: { kind: 'line', a: clean[0]!, b: clean[1]! } });
      else items.push({ layer, e: { kind: 'polyline', pts: clean, closed } });
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i]!, args = ops.argsArray[i] as unknown[];
      if (IMAGE_OPS.has(fn)) { report.images++; skip('画像'); }
      else if (fn === OP.save) stack.push(ctm);
      else if (fn === OP.restore) ctm = stack.pop() ?? I;
      else if (fn === OP.transform) ctm = mul(ctm, args as M6);
      else if (fn === OP.formBegin) { stack.push(ctm); if (Array.isArray(args[0])) ctm = mul(ctm, args[0] as M6); }
      else if (fn === OP.formEnd) ctm = stack.pop() ?? I;
      else if (fn === OP.constructPath) {
        const paint = args[0] as number;
        const data = (args[1] as (ArrayLike<number> | null)[] | undefined)?.[0];
        if (!data) continue;
        if (!STROKE_OPS.has(paint)) { if (FILL_OPS.has(paint)) skip('塗りだけの形'); continue; }
        const closeAll = CLOSE_OPS.has(paint);
        let cur: Vec2[] = [];
        let last = { x: 0, y: 0 }, start = last; // 今の点と、今の形の始まり（PDF の座標）
        const P = (x: number, y: number) => { last = { x, y }; return toWorld(apply(ctm, x, y)); };
        const flush = (closed: boolean) => { if (cur.length) pushPath(cur, closed || closeAll); cur = []; };
        for (let j = 0; j < data.length;) {
          const c = data[j++];
          if (c === D.moveTo) { flush(false); cur.push(P(data[j]!, data[j + 1]!)); start = last; j += 2; }
          else if (c === D.lineTo) { if (!cur.length) cur.push(toWorld(apply(ctm, last.x, last.y))); cur.push(P(data[j]!, data[j + 1]!)); j += 2; }
          else if (c === D.curveTo || c === D.quadraticCurveTo) {
            const p0 = last;
            const cps = c === D.curveTo ? [data[j]!, data[j + 1]!, data[j + 2]!, data[j + 3]!, data[j + 4]!, data[j + 5]!] : [data[j]!, data[j + 1]!, data[j + 2]!, data[j + 3]!];
            j += cps.length;
            if (!cur.length) cur.push(toWorld(apply(ctm, p0.x, p0.y)));
            for (let s = 1; s <= CURVE_STEPS; s++) {
              const t = s / CURVE_STEPS, u = 1 - t;
              const q = cps.length === 6
                ? { x: u * u * u * p0.x + 3 * u * u * t * cps[0]! + 3 * u * t * t * cps[2]! + t * t * t * cps[4]!, y: u * u * u * p0.y + 3 * u * u * t * cps[1]! + 3 * u * t * t * cps[3]! + t * t * t * cps[5]! }
                : { x: u * u * p0.x + 2 * u * t * cps[0]! + t * t * cps[2]!, y: u * u * p0.y + 2 * u * t * cps[1]! + t * t * cps[3]! };
              cur.push(toWorld(apply(ctm, q.x, q.y)));
            }
            last = { x: cps[cps.length - 2]!, y: cps[cps.length - 1]! };
          } else if (c === D.closePath) { flush(true); last = start; }
          else break; // 知らない命令：このパスはここまで
        }
        flush(false);
      }
    }

    // ---- 文字（数が少ないので、線を切った時も全部読む） ----
    {
      const tc = await page.getTextContent();
      for (const it of tc.items) {
        if (!('str' in it) || !it.str.trim()) continue;
        const [a, b, c, d, e, f] = it.transform as M6;
        const h = Math.hypot(c, d) * k;
        if (!(h > 0)) { skip('大きさ0の文字'); continue; }
        const angle = Math.atan2(b, a) - (rot * Math.PI) / 180;
        items.push({ layer, e: { kind: 'text', at: toWorld({ x: e, y: f }), text: it.str, height: h, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) } });
        report.texts++;
      }
    }
    if (report.truncated) report.notes.push(`線が多すぎるため、${PDF_MAX_LINES.toLocaleString('ja-JP')} 本で止めました（残りの線 ${droppedLines.toLocaleString('ja-JP')} 本は読みません。文字は全部読みます）`);
    if (!report.lines && !report.texts) {
      report.notes.push(report.images
        ? 'この PDF のページは絵（スキャンした図面など）だけで、読める線や文字がありません。CAD から書き出した PDF を使うか、ほかのページを選んでください'
        : 'このページには、読める線や文字がありません。ほかのページを選んでください');
    }
    return { items, report };
  } finally {
    void task.destroy();
  }
}

/** PDF を「下図_PDF」レイヤー（ロック・灰色）に足す。元の図面は変えない */
export async function importPdf(doc: CadmixDocument, bytes: Uint8Array, opts: { scale: number; page?: number }): Promise<{ doc: CadmixDocument; report: ImportReport }> {
  const page = opts.page ?? 1;
  const r = await pdfToUnderlay(bytes, { scale: opts.scale, page });
  const u = addUnderlay(doc, r.items, { prefix: '下図_', layerProps: () => ({ color: 8 }) });
  const skipped = { ...r.report.skipped };
  for (const [k, n] of Object.entries(u.skipped)) skipped[k] = (skipped[k] ?? 0) + n;
  return {
    doc: u.doc,
    report: { encoding: 'utf-8', version: 'PDF', unitsMm: PT_MM * opts.scale, added: u.added, layers: u.layers, skipped, truncated: r.report.truncated, pdf: { pages: r.report.pages, page, scale: opts.scale, texts: r.report.texts, notes: r.report.notes } },
  };
}
