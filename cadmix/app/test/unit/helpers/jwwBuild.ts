// 試験用：公式の説明書（Ver.7.02）の「版による違い」どおりに、いろいろな版の JWW を組み立てる
import { ArchiveWriter, sjis } from '../../../src/formats/jww';

export type Base = { style?: number; color?: number; width?: number; layer?: number; glayer?: number; flag?: number };
export type Rec = { cls: string; base?: Base; body: (ar: ArchiveWriter, ver: number) => void };
export type Def = { number: number; name: string; time8?: boolean; recs: Rec[] };
export type BuildOpts = { scales?: number[]; layerNames?: Record<string, string>; groupNames?: Record<number, string>; unicode?: boolean; memo?: string; images?: { name: string; data: Uint8Array }[] };

/** CString（unicode の時は MFC の Unicode の印 0xFF 0xFFFE を付けて UTF-16） */
export function cstr(ar: ArchiveWriter, s: string, unicode = false) {
  if (!unicode) { ar.cstring(s); return; }
  const u = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) { u[i * 2] = s.charCodeAt(i) & 0xff; u[i * 2 + 1] = s.charCodeAt(i) >> 8; }
  ar.byte(0xff).word(0xfffe);
  if (s.length < 0xff) ar.byte(s.length); else ar.byte(0xff).word(s.length);
  ar.bytes(u);
}

export function writeBase(ar: ArchiveWriter, ver: number, b: Base = {}) {
  ar.dword(0).byte(b.style ?? 1).word(b.color ?? 2);
  if (ver >= 351) ar.word(b.width ?? 0);
  ar.word(b.layer ?? 0).word(b.glayer ?? 0).word(b.flag ?? 0);
}

export const sen = (x1: number, y1: number, x2: number, y2: number, base?: Base): Rec => ({ cls: 'CDataSen', base, body: (ar) => { ar.double(x1).double(y1).double(x2).double(y2); } });
export const enko = (cx: number, cy: number, r: number, start: number, sweep: number, tilt: number, flat: number, full: boolean, base?: Base): Rec =>
  ({ cls: 'CDataEnko', base, body: (ar) => { ar.double(cx).double(cy).double(r).double(start).double(sweep).double(tilt).double(flat).dword(full ? 1 : 0); } });
export const ten = (x: number, y: number, kari: boolean, code = 0, base?: Base): Rec =>
  ({ cls: 'CDataTen', base: { ...base, style: code ? 100 : 1 }, body: (ar) => { ar.double(x).double(y).dword(kari ? 1 : 0); if (code) ar.dword(code).double(0).double(1); } });
export const moji = (x: number, y: number, size: number, deg: number, text: string, base?: Base, unicode = false): Rec =>
  ({ cls: 'CDataMoji', base, body: (ar) => { ar.double(x).double(y).double(x + size * text.length).double(y).dword(0).double(size).double(size).double(0).double(deg); cstr(ar, 'ＭＳ ゴシック', unicode); cstr(ar, text, unicode); } });
export const solid = (pts: [number, number][], color = 2, base?: Base): Rec =>
  ({ cls: 'CDataSolid', base: { ...base, color }, body: (ar) => { for (const [x, y] of [pts[0]!, pts[3]!, pts[1]!, pts[2]!]) ar.double(x).double(y); if (color === 10) ar.dword(0x00ff00); } });
export const block = (x: number, y: number, sx: number, sy: number, rot: number, number: number, base?: Base): Rec =>
  ({ cls: 'CDataBlock', base, body: (ar) => { ar.double(x).double(y).double(sx).double(sy).double(rot).dword(number); } });
/** 寸法：線（m_Sen）と文字（m_Moji）。4.20 以降は SXF の補助線2本と点4つも */
export const sunpou = (x1: number, y1: number, x2: number, y2: number, label: string): Rec => ({
  cls: 'CDataSunpou', body: (ar, ver) => {
    const base = (b: Base = {}) => writeBase(ar, ver, b);
    base(); // CDataSunpou そのものの共通部分
    base(); ar.double(x1).double(y1).double(x2).double(y2); // m_Sen
    base(); ar.double(x1).double(y1 + 1).double(x1 + 5).double(y1 + 1).dword(0).double(2.5).double(2.5).double(0).double(0); ar.cstring('ＭＳ ゴシック'); ar.cstring(label);
    if (ver >= 420) {
      ar.word(0);
      base(); ar.double(x1).double(y1 - 5).double(x1).double(y1);
      base(); ar.double(x2).double(y2 - 5).double(x2).double(y2);
      for (let i = 0; i < 4; i++) { base({ style: 1 }); ar.double(x1).double(y1).dword(0); }
    }
  },
});

export function buildJww(ver: number, recs: Rec[], defs: Def[] = [], o: BuildOpts = {}): Uint8Array {
  const ar = new ArchiveWriter();
  const u = o.unicode ?? false;
  ar.bytes(new TextEncoder().encode('JwwData.')).dword(ver);
  cstr(ar, o.memo ?? 'memo', u);
  ar.dword(3).dword(0);
  for (let g = 0; g < 16; g++) { ar.dword(2).dword(0).double(o.scales?.[g] ?? 1).dword(0); for (let l = 0; l < 16; l++) ar.dword(2).dword(0); }
  for (let i = 0; i < 14 + 5 + 1 + 1; i++) ar.dword(0);
  ar.double(0).double(0).double(1).dword(0).dword(0).double(0).double(0).double(0).double(0).double(0);
  for (let g = 0; g < 16; g++) for (let l = 0; l < 16; l++) cstr(ar, o.layerNames?.[`${g}-${l}`] ?? '', u);
  for (let g = 0; g < 16; g++) cstr(ar, o.groupNames?.[g] ?? '', u);
  ar.double(0).double(0).dword(0).double(0);
  if (ver >= 300) ar.double(0).double(0);
  ar.dword(0);
  ar.double(1).double(0).double(0).double(1).double(0).double(0);
  if (ver >= 300) for (let i = 0; i < 8; i++) ar.double(1).double(0).double(0).dword(0);
  else for (let i = 0; i < 4; i++) ar.double(1).double(0).double(0);
  if (ver >= 300) ar.double(0).double(0).double(0).dword(0).double(0).double(0).double(0).dword(0);
  for (let i = 0; i < 11; i++) ar.double(0);
  for (let i = 0; i < 10; i++) ar.dword(0).dword(1);
  for (let i = 0; i < 10; i++) ar.dword(0).dword(1).double(0.3);
  for (let i = 0; i < 8; i++) ar.dword(0).dword(0).dword(0).dword(0);
  for (let i = 0; i < 5; i++) ar.dword(0).dword(0).dword(0).dword(0).dword(0);
  for (let i = 0; i < 4; i++) ar.dword(0).dword(0).dword(0).dword(0);
  for (let i = 0; i < 11; i++) ar.dword(0);
  if (ver >= 223) { ar.dword(0).dword(0).dword(0).dword(0).dword(0); for (let i = 0; i < 5; i++) ar.double(0); }
  if (ver >= 225) ar.double(0).double(0).double(0).double(0);
  if (ver >= 230) ar.dword(0).dword(0);
  if (ver >= 420) {
    for (let i = 0; i <= 256; i++) ar.dword(0).dword(1);
    for (let i = 0; i <= 256; i++) { cstr(ar, '', u); ar.dword(0).dword(1).double(0.3); }
    for (let i = 0; i <= 32; i++) ar.dword(0).dword(0).dword(0).dword(0);
    for (let i = 0; i <= 32; i++) { cstr(ar, '', u); ar.dword(0); for (let j = 0; j < 10; j++) ar.double(0); }
  }
  for (let i = 0; i < 10; i++) ar.double(2).double(2).double(0).dword(2);
  ar.double(2.5).double(2.5).double(0).dword(2).dword(2);
  ar.double(1).double(0).dword(0).double(0).double(0).double(0).double(0).double(0).double(0);
  const writeRecs = (list: Rec[]) => {
    ar.count(list.length);
    for (const r of list) { ar.objectTag(r.cls, ver); if (r.cls !== 'CDataSunpou') writeBase(ar, ver, r.base); r.body(ar, ver); }
  };
  writeRecs(recs);
  ar.count(defs.length);
  for (const d of defs) {
    ar.objectTag('CDataList', ver);
    writeBase(ar, ver);
    ar.dword(d.number).dword(1);
    if (d.time8) ar.dword(1700000000).dword(0); else ar.dword(1700000000);
    ar.cstring(d.name);
    writeRecs(d.recs);
  }
  if (ver >= 700) {
    // 同梱の画像（名前と中身）
    ar.dword(o.images?.length ?? 0);
    for (const im of o.images ?? []) { cstr(ar, im.name, u); ar.dword(im.data.length).bytes(im.data); }
  }
  return ar.result();
}

export { sjis };
