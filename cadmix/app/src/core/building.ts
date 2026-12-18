// 建築の物（壁・梁・柱・床）：IFC を開いた時に保管した物のうち、形の囲み（向きの付いた箱）を持つ物。
// 画面に薄く描き、管・ダクトとの干渉に使う。図面は変えない（保管した物は読むだけ）。
import type { CadmixDocument, ForeignItem, IfcBox, Vec2, Vec3 } from './types';

export type BuildingKind = 'wall' | 'beam' | 'column' | 'slab';

/** IFC の種類 → 建築の物の種類 */
export const BUILDING_TYPES: Readonly<Record<string, BuildingKind>> = {
  IFCWALL: 'wall', IFCWALLSTANDARDCASE: 'wall', IFCWALLELEMENTEDCASE: 'wall',
  IFCBEAM: 'beam', IFCBEAMSTANDARDCASE: 'beam',
  IFCCOLUMN: 'column', IFCCOLUMNSTANDARDCASE: 'column',
  IFCSLAB: 'slab', IFCSLABSTANDARDCASE: 'slab', IFCSLABELEMENTEDCASE: 'slab',
};

export const BUILDING_NAME: Readonly<Record<BuildingKind, string>> = { wall: '壁', beam: '梁', column: '柱', slab: '床' };

export interface BuildingElement {
  /** `bld:ファイルの印:元の番号`（同じファイルの同じ物は1つ） */
  id: string;
  kind: BuildingKind;
  /** IFC の種類（IFCWALL など） */
  type: string;
  layerId: string;
  name?: string;
  box: IfcBox;
  /** 箱の8つの角（実寸） */
  corners: Vec3[];
  /** 平面に映した形（角を囲む凸の多角形、左回り） */
  footprint: Vec2[];
}

export const buildingId = (file: string, root: number) => `bld:${file}:${root}`;
export const isBuildingId = (id: string) => id.startsWith('bld:');

/** 箱の8つの角。i の 1 の位が x、2 の位が y、4 の位が z の大きい側 */
export function boxCorners(b: IfcBox): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const u = i & 1 ? b.max.x : b.min.x, v = i & 2 ? b.max.y : b.min.y, w = i & 4 ? b.max.z : b.min.z;
    out.push({
      x: b.o.x + b.x.x * u + b.y.x * v + b.z.x * w,
      y: b.o.y + b.x.y * u + b.y.y * v + b.z.y * w,
      z: b.o.z + b.x.z * u + b.y.z * v + b.z.z * w,
    });
  }
  return out;
}

/** 点を囲む凸の多角形（左回り。一直線に並ぶ点は除く） */
export function convexHull(points: Vec2[]): Vec2[] {
  const ps = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq: Vec2[] = [];
  for (const p of ps) { const q = uniq[uniq.length - 1]; if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-6) uniq.push(p); }
  if (uniq.length < 3) return uniq;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Vec2[]) => {
    const h: Vec2[] = [];
    for (const p of list) {
      while (h.length >= 2 && cross(h[h.length - 2]!, h[h.length - 1]!, p) <= 1e-9) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(uniq), ...half([...uniq].reverse())];
}

const memo = new WeakMap<ForeignItem[], { list: BuildingElement[]; byId: Map<string, BuildingElement> }>();

function index(foreign: ForeignItem[]) {
  let m = memo.get(foreign);
  if (m) return m;
  const list: BuildingElement[] = [];
  const byId = new Map<string, BuildingElement>();
  for (const f of foreign) {
    if (f.source !== 'ifc' || !f.box) continue;
    const kind = BUILDING_TYPES[f.type];
    if (!kind) continue;
    const id = buildingId(f.file, f.root);
    if (byId.has(id)) continue; // 同じファイルの同じ物は1つだけ
    const corners = boxCorners(f.box);
    const el: BuildingElement = { id, kind, type: f.type, layerId: f.layerId, box: f.box, corners, footprint: convexHull(corners), ...(f.name ? { name: f.name } : {}) };
    list.push(el);
    byId.set(id, el);
  }
  m = { list, byId };
  memo.set(foreign, m);
  return m;
}

/** 図面の建築の物（保管した IFC の物のうち、形の囲みを持つ壁・梁・柱・床） */
export function buildingElements(doc: CadmixDocument): BuildingElement[] {
  return doc.foreign ? index(doc.foreign).list : [];
}

export function buildingById(doc: CadmixDocument, id: string): BuildingElement | undefined {
  return doc.foreign ? index(doc.foreign).byId.get(id) : undefined;
}

/** 一覧に出す名前。例：「梁 B-1」「壁」 */
export function buildingText(el: BuildingElement): string {
  return el.name ? `${BUILDING_NAME[el.kind]} ${el.name}` : BUILDING_NAME[el.kind];
}
