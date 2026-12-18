// 干渉チェック（管どうし）：同じ図面（シート）の管の中心線どうしの3次元の距離を測り、
// 外径の半分どうしの和より近ければ「重なり」、外径どうしのすき間が決まり（CLASH_CLEARANCE）より狭ければ「近すぎ」。
// つながっている管（じかに、または継手だけをはさんで）は比べない。1本の短い管をはさんだ管どうしが端と端で近いだけの時も比べない。図面は変えない。
// 速さのため、平面を升目に分け、同じ升目に入る（囲みが重なる）管だけを比べる。
// M8：ダクトも比べる。角ダクトは幅（横）と高さ（上下）の箱とみなし、横と上下の両方で重なる深さの小さい方を「重なり」にする
// （ダクトは水平に描くので、横の向きと上下の向きに分けて測れば足りる）。同じ道のりのダクトどうしは比べない。
// M8 B：IFC から保管した建築の物（壁・梁・柱・床の向きの付いた箱）とも比べる。梁・柱は「重なり」「近すぎ」、
// 壁・床は通る所を「貫通」（スリーブか開口が要る所）として出す（壁・床に沿わせるのはふつうなので「近すぎ」は出さない）。
// 建築の物は1枚目の図面（IFC を開いた時に管を入れる図面）に置く。建築の物どうしは比べない。
import type { CadmixDocument, DuctSegment, PipeSegment, Vec3 } from './types';
import { DUCT_SYSTEMS, OD_MM } from './catalog';
import { ductSizeText } from './duct';
import { buildingById, buildingElements, buildingText, type BuildingElement } from './building';

/** 外径どうしのすき間の決まり（mm）。これより狭いと「近すぎ」。保温材の厚み（20〜25 mm）ほどを目安にした */
export const CLASH_CLEARANCE = 20;

export type Clash = {
  id: string;
  /** danger：重なっている。warning：重なってはいないが、すき間が決まりより狭い。sleeve：壁・床を通る（スリーブか開口が要る） */
  level: 'danger' | 'warning' | 'sleeve';
  /** 2本の管の id。外径の太い方が a（同じなら id の順）。建築の物との時は、a が管・ダクト、b が建築の物（bld:…） */
  a: string; b: string;
  /** いちばん近い所（2本の中心線のいちばん近い点の真ん中） */
  at: Vec3;
  /** 重なりの深さ（mm）。0 以下はすき間（−overlap がすき間の mm） */
  overlap: number;
  /** 中心線どうしの距離（mm） */
  distance: number;
  /** 2本の系統の id（a, b の順） */
  systems: [string, string];
};

export type ClashOptions = { clearance?: number; /** 試験用：升目を使わず全部の組を比べる */ bruteForce?: boolean };

/** 管径の外径（mm）。表に無い管径は、呼び径の数字を外径とみなす */
const odOf = (size: string) => OD_MM[size] ?? (parseFloat(size) || 0);

type V = Vec3;
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y + a.z * b.z;
const at = (p: V, d: V, s: number): V => ({ x: p.x + d.x * s, y: p.y + d.y * s, z: p.z + d.z * s });
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 2本の線分 p1-q1 と p2-q2 の3次元のいちばん近い距離と、その点（pa は1本目、pb は2本目の上）。
 * 平行で重なる時は、重なっている所の真ん中で測る（印が端に寄らないように）
 */
export function segmentDistance(p1: V, q1: V, p2: V, q2: V): { d: number; pa: V; pb: V } {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const EPS = 1e-9;
  let s: number, t: number;
  if (a <= EPS && e <= EPS) { s = 0; t = 0; }
  else if (a <= EPS) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= EPS) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      if (denom > 1e-12 * a * e) {
        s = clamp01((b * f - c * e) / denom);
      } else {
        // 平行：2本目を1本目の上に映した範囲と、1本目の重なりの真ん中
        const u = dot(d1, sub(p2, p1)) / a, w = dot(d1, sub(q2, p1)) / a;
        const lo = Math.max(0, Math.min(u, w)), hi = Math.min(1, Math.max(u, w));
        s = lo <= hi ? (lo + hi) / 2 : 0;
      }
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const pa = at(p1, d1, s), pb = at(p2, d2, t);
  return { d: Math.sqrt(dot(sub(pa, pb), sub(pa, pb))), pa, pb };
}

/** その管と、じかに、または継手だけをはさんでつながっている管の id */
function neighbours(doc: CadmixDocument, id: string): Set<string> {
  const out = new Set<string>();
  const fits = new Set<string>();
  const stack = [...doc.mep[id]!.portIds];
  while (stack.length) {
    const to = doc.ports[stack.pop()!]?.connectedTo;
    const owner = to ? doc.mep[doc.ports[to]?.ownerId ?? ''] : undefined;
    if (!owner || owner.id === id) continue;
    if (owner.kind === 'segment') out.add(owner.id);
    else if (!fits.has(owner.id)) { fits.add(owner.id); for (const q of owner.portIds) if (q !== to) stack.push(q); }
  }
  return out;
}

/** 点が管の端（1 mm 以内）か */
const atEnd = (s: PipeSegment, p: V) => {
  const d = (q: V) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
  return d(s.start) <= 1 || d(s.end) <= 1;
};

/** 比べる物：管（丸）かダクト（角は箱、丸は丸）。hw は横の半分、hh は上下の半分の大きさ */
type Item = {
  id: string; a: Vec3; b: Vec3; hw: number; hh: number; round: boolean; size: number; system: string;
  pipe?: PipeSegment; runId?: string; bld?: BuildingElement;
  minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number;
};

export function findClashes(doc: CadmixDocument, opts: ClashOptions = {}): Clash[] {
  const clearance = opts.clearance ?? CLASH_CLEARANCE;
  const bySheet = new Map<string, Item[]>();
  const push = (sheetId: string, it: Omit<Item, 'minX' | 'minY' | 'minZ' | 'maxX' | 'maxY' | 'maxZ'>) => {
    const m = Math.max(it.hw, it.hh) + clearance / 2, mz = it.hh + clearance / 2; // 2つの囲みが重なる ⇔ 近いかもしれない
    const full: Item = {
      ...it,
      minX: Math.min(it.a.x, it.b.x) - m, maxX: Math.max(it.a.x, it.b.x) + m,
      minY: Math.min(it.a.y, it.b.y) - m, maxY: Math.max(it.a.y, it.b.y) + m,
      minZ: Math.min(it.a.z, it.b.z) - mz, maxZ: Math.max(it.a.z, it.b.z) + mz,
    };
    const list = bySheet.get(sheetId);
    if (list) list.push(full); else bySheet.set(sheetId, [full]);
  };
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment') continue;
    const od = odOf(e.size);
    push(e.sheetId, { id: e.id, a: e.start, b: e.end, hw: od / 2, hh: od / 2, round: true, size: od, system: e.systemId, pipe: e });
  }
  const firstSheet = doc.sheets[0]?.id;
  if (firstSheet) for (const el of buildingElements(doc)) {
    const m = clearance / 2, xs = el.corners.map((p) => p.x), ys = el.corners.map((p) => p.y), zs = el.corners.map((p) => p.z);
    const it: Item = {
      id: el.id, a: el.corners[0]!, b: el.corners[7]!, hw: 0, hh: 0, round: false, size: 0, system: `building:${el.kind}`, bld: el,
      minX: Math.min(...xs) - m, maxX: Math.max(...xs) + m, minY: Math.min(...ys) - m, maxY: Math.max(...ys) + m, minZ: Math.min(...zs) - m, maxZ: Math.max(...zs) + m,
    };
    const list = bySheet.get(firstSheet);
    if (list) list.push(it); else bySheet.set(firstSheet, [it]);
  }
  for (const e of Object.values(doc.ducts ?? {})) {
    if (e.kind !== 'duct') continue;
    push(e.sheetId, { id: e.id, a: e.start, b: e.end, hw: e.width / 2, hh: e.height / 2, round: e.shape === 'round', size: Math.max(e.width, e.height), system: `duct:${e.system}`, runId: e.runId });
  }

  const out: Clash[] = [];
  const nb = new Map<string, Set<string>>();
  const near = (id: string) => { let n = nb.get(id); if (!n) nb.set(id, (n = neighbours(doc, id))); return n; };
  /** 管・ダクトと建築の物：箱の座標に移して、中心の線の上でいちばん深く入る（近い）所を探す */
  const testBuilding = (P: Item, el: BuildingElement) => {
    const bx = el.box;
    const loc = (p: V): V => { const d = sub(p, bx.o); return { x: dot(d, bx.x), y: dot(d, bx.y), z: dot(d, bx.z) }; };
    const la = loc(P.a), lb = loc(P.b);
    // 丸は中心の線から半径。角ダクトは、箱の向きごとに、ダクトの幅（横）と高さ（上下）の分だけ箱を広げる
    const r = P.round ? P.hw : 0;
    const grow = (u: V) => (P.round ? 0 : P.hw * Math.hypot(u.x, u.y) + P.hh * Math.abs(u.z));
    const ex = grow(bx.x), ey = grow(bx.y), ez = grow(bx.z);
    const sd = (t: number) => {
      const px = la.x + (lb.x - la.x) * t, py = la.y + (lb.y - la.y) * t, pz = la.z + (lb.z - la.z) * t;
      const qx = Math.max(bx.min.x - ex - px, px - bx.max.x - ex), qy = Math.max(bx.min.y - ey - py, py - bx.max.y - ey), qz = Math.max(bx.min.z - ez - pz, pz - bx.max.z - ez);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
    };
    // 箱からの符号付きの距離は、線の上で下に凸なので、3つに分けて狭めていけば一番小さい所に着く
    let lo = 0, hi = 1;
    for (let i = 0; i < 60; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (sd(m1) <= sd(m2)) hi = m2; else lo = m1; }
    const t = (lo + hi) / 2, dmin = sd(t), overlap = r - dmin;
    const wallLike = el.kind === 'wall' || el.kind === 'slab';
    // 壁・床は、両端が外にあって通り抜ける時だけ「貫通」。端が中にある（横に走って食い込む・中で止まる）時は「重なり」
    const through = wallLike && r - sd(0) <= 0 && r - sd(1) <= 0;
    const level = overlap > 0.5 ? (through ? 'sleeve' : 'danger') : !wallLike && overlap > -clearance ? 'warning' : null;
    if (!level) return;
    out.push({
      id: `clash:${P.id}:${el.id}`, level, a: P.id, b: el.id, at: at(P.a, sub(P.b, P.a), t),
      overlap, distance: dmin, systems: [P.system, `building:${el.kind}`],
    });
  };
  const test = (A: Item, B: Item) => {
    if (A.minX > B.maxX || B.minX > A.maxX || A.minY > B.maxY || B.minY > A.maxY || A.minZ > B.maxZ || B.minZ > A.maxZ) return;
    if (A.bld || B.bld) { if (!(A.bld && B.bld)) testBuilding(A.bld ? B : A, (A.bld ?? B.bld)!); return; }
    if (A.runId && A.runId === B.runId) return; // 同じ道のりのダクトどうし
    const r = segmentDistance(A.a, A.b, B.a, B.b);
    // 別に描いたダクトでも、端と端が付いていれば、続けて描いた（つながっている）とみなす
    const end = (it: Item, p: V) => Math.hypot(p.x - it.a.x, p.y - it.a.y, p.z - it.a.z) <= 1 || Math.hypot(p.x - it.b.x, p.y - it.b.y, p.z - it.b.z) <= 1;
    if (A.runId && B.runId && r.d <= 1 && end(A, r.pa) && end(B, r.pb)) return;
    // 丸どうしは中心の線の距離で。角ダクトがあれば、横と上下に分けて、重なりの浅い方
    const overlap = A.round && B.round ? A.hw + B.hw - r.d
      : Math.min(A.hw + B.hw - Math.hypot(r.pb.x - r.pa.x, r.pb.y - r.pa.y), A.hh + B.hh - Math.abs(r.pb.z - r.pa.z));
    if (!(overlap > -clearance)) return;
    if (A.pipe && B.pipe) {
      const na = near(A.id);
      if (na.has(B.id)) return;
      // 1本の管をはさんだ管どうしが、端と端で近いだけ（短い管で段を付けた時）なら比べない
      if (atEnd(A.pipe, r.pa) && atEnd(B.pipe, r.pb)) { const nbB = near(B.id); for (const id of na) if (nbB.has(id)) return; }
    }
    const [x, y] = A.size > B.size || (A.size === B.size && A.id < B.id) ? [A, B] : [B, A];
    out.push({
      id: `clash:${x.id}:${y.id}`, level: overlap > 0.5 ? 'danger' : 'warning', a: x.id, b: y.id,
      at: { x: (r.pa.x + r.pb.x) / 2, y: (r.pa.y + r.pb.y) / 2, z: (r.pa.z + r.pb.z) / 2 },
      overlap, distance: r.d, systems: [x.system, y.system],
    });
  };

  for (const items of bySheet.values()) {
    if (opts.bruteForce) {
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) test(items[i]!, items[j]!);
      continue;
    }
    // 升目の大きさ：囲みの平均の大きさ（升目が多くなりすぎないよう、全体の 1/2000 以上・500 mm 以上）
    let ext = 0, gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
    for (const it of items) {
      ext += Math.max(it.maxX - it.minX, it.maxY - it.minY);
      gx0 = Math.min(gx0, it.minX); gy0 = Math.min(gy0, it.minY); gx1 = Math.max(gx1, it.maxX); gy1 = Math.max(gy1, it.maxY);
    }
    const cell = Math.max(500, ext / Math.max(1, items.length), (gx1 - gx0) / 2000, (gy1 - gy0) / 2000);
    const ci = (v: number, o: number) => Math.floor((v - o) / cell);
    const grid = new Map<number, number[]>();
    const W = ci(gx1, gx0) + 1;
    const range = items.map((it) => [ci(it.minX, gx0), ci(it.maxX, gx0), ci(it.minY, gy0), ci(it.maxY, gy0)] as const);
    items.forEach((_, k) => {
      const [i0, i1, j0, j1] = range[k]!;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const key = j * W + i;
        const l = grid.get(key);
        if (l) l.push(k); else grid.set(key, [k]);
      }
    });
    for (const [key, list] of grid) {
      const i = key % W, j = Math.floor(key / W);
      for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) {
        const ka = list[p]!, kb = list[q]!;
        const ra = range[ka]!, rb = range[kb]!;
        // 同じ組を何度も比べないよう、2本が共に入るいちばん左下の升目でだけ比べる
        if (i !== Math.max(ra[0], rb[0]) || j !== Math.max(ra[2], rb[2])) continue;
        test(items[ka]!, items[kb]!);
      }
    }
  }
  const rank = { danger: 0, warning: 1, sleeve: 2 };
  return out.sort((p, q) => rank[p.level] - rank[q.level] || q.overlap - p.overlap || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
}

const fl = (z: number) => `FL${z >= 0 ? '+' : '−'}${Math.abs(Math.round(z))}`;

/** 一覧に出す文。例：「排水 75A と 給水 20A が 12 mm 重なっています」 */
export function clashText(doc: CadmixDocument, c: Clash, opts: { clearance?: number } = {}): { title: string; detail: string } {
  const name = (id: string) => {
    const bl = buildingById(doc, id);
    if (bl) return buildingText(bl);
    const du = doc.ducts?.[id] as DuctSegment | undefined;
    if (du) return `ダクト ${DUCT_SYSTEMS[du.system].name} ${ductSizeText(du)}`;
    const s = doc.mep[id] as PipeSegment | undefined;
    const sys = s && doc.systems.find((x) => x.id === s.systemId);
    return `${sys?.name ?? '系統なし'} ${s?.size ?? ''}`.trim();
  };
  const pair = `${name(c.a)} と ${name(c.b)}`;
  const title = c.level === 'sleeve'
    ? `${name(c.a)} が ${name(c.b)} を通ります（スリーブか開口が要ります）`
    : c.level === 'danger'
    ? `${pair} が ${Math.max(1, Math.round(c.overlap))} mm 重なっています`
    : `${pair} のすき間が ${Math.max(0, Math.round(-c.overlap))} mm しかありません（${opts.clearance ?? CLASH_CLEARANCE} mm 以上あけてください）`;
  return { title, detail: `(${Math.round(c.at.x)}, ${Math.round(c.at.y)}) 付近・管の中心 ${fl(c.at.z)}` };
}
