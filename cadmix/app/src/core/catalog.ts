// 部品マスタ（最初の範囲：VP の給水・排水など、20A〜150A）。
// 実務の決まりはオーナーに確認しながら増やす（推測で継手を作らない）。
import type { DuctSystemKind, SystemKind } from './types';

export const SIZES = ['20A', '25A', '30A', '40A', '50A', '65A', '75A', '100A', '125A', '150A'] as const;

/** 管の外径（mm）。VP・HIVP（JIS K 6741）の値。管底高＝中心の高さ−外径/2、立て管の丸の大きさに使う */
export const OD_MM: Record<string, number> = {
  '20A': 26, '25A': 32, '30A': 38, '40A': 48, '50A': 60, '65A': 76, '75A': 89, '100A': 114, '125A': 140, '150A': 165,
};

/**
 * 排水の横管の最小勾配（空気調和・衛生工学会規格 SHASE-S206 の目安）。
 * 会社の決まりで変えられるよう、ここだけに書く（オーナーに確認する）
 */
export const DRAIN_MIN_SLOPE: Record<string, number> = {
  '20A': 1 / 50, '25A': 1 / 50, '30A': 1 / 50, '40A': 1 / 50, '50A': 1 / 50, '65A': 1 / 50,
  '75A': 1 / 100, '100A': 1 / 100, '125A': 1 / 150, '150A': 1 / 200,
};

export const MATERIALS = [
  { code: 'VP', name: 'VP（硬質ポリ塩化ビニル管）' },
  { code: 'HIVP', name: 'HIVP（耐衝撃性硬質ポリ塩化ビニル管）' },
] as const;

/** 系統の決まり。color は DXF の色番号（ACI）、lineType は DXF の線の種類 */
export const SYSTEM_DEFS: Record<SystemKind, { name: string; mark: string; aci: number; lineType: string }> = {
  supply: { name: '給水', mark: 'W', aci: 5, lineType: 'CONTINUOUS' },
  hot: { name: '給湯', mark: 'HW', aci: 1, lineType: 'DASHED' },
  drain: { name: '排水', mark: 'D', aci: 30, lineType: 'CONTINUOUS' },
  vent: { name: '通気', mark: 'V', aci: 6, lineType: 'DOT' },
  rain: { name: '雨水', mark: 'RD', aci: 4, lineType: 'DASHDOT' },
};

/** ダクトの系統の決まり（色・線の種類は管と同じ決め方）。mark は図面の文字に使う */
export const DUCT_SYSTEMS: Record<DuctSystemKind, { name: string; mark: string; aci: number; lineType: string }> = {
  sa: { name: '給気', mark: 'SA', aci: 4, lineType: 'CONTINUOUS' },
  ra: { name: '還気', mark: 'RA', aci: 3, lineType: 'DASHED' },
  ea: { name: '排気', mark: 'EA', aci: 2, lineType: 'DASHDOT' },
  oa: { name: '外気', mark: 'OA', aci: 6, lineType: 'DOT' },
};

/** 継手の名前（材料表に出す）。呼び方は会社に合わせて後で直せるよう、ここだけに書く */
export const FITTING_NAMES = { elbow90: 'エルボ 90°', elbow45: 'エルボ 45°', tee: 'チーズ', wye: 'Y管 45°', reducer: 'レジューサ' } as const;

/** 長さ・位置の許容差（mm）。比較はすべてこれを使う */
export const TOL = 0.001;

/** 線の種類（用紙の上の mm。正＝線、負＝すき間、0＝点）。DXF の LTYPE と印刷で同じものを使う */
/** DXF の色番号（ACI）のうち、選べる色。画面の色見本と印刷で使う（紙の上で読める濃さ） */
export const ACI_COLORS: Record<number, { name: string; hex: string }> = {
  1: { name: '赤', hex: '#ff0000' }, 2: { name: '黄', hex: '#a08000' }, 3: { name: '緑', hex: '#00a000' },
  4: { name: '水色', hex: '#008080' }, 5: { name: '青', hex: '#0000ff' }, 6: { name: '紫', hex: '#c000c0' },
  7: { name: '白／黒', hex: '#000000' }, 8: { name: '灰色', hex: '#808080' }, 9: { name: '薄い灰色', hex: '#808080' },
  30: { name: '橙', hex: '#ff7f00' },
};

export const LINE_TYPES: { name: string; desc: string; pattern: number[] }[] = [
  { name: 'CONTINUOUS', desc: 'Solid line', pattern: [] },
  { name: 'DASHED', desc: '__ __ __', pattern: [4, -2] },
  { name: 'DOT', desc: '. . . .', pattern: [0, -1.5] },
  { name: 'DASHDOT', desc: '__ . __ .', pattern: [6, -1.5, 0, -1.5] },
];
