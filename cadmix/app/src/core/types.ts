// CAD MIX の図面データの形（architecture.md 2-1）。長さは mm、高さは FL からの mm。
export type Vec2 = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };

export type SystemKind = 'supply' | 'hot' | 'drain' | 'vent' | 'rain';
export type NominalSize = string; // '20A' など
export type MaterialCode = string; // 'VP' など

export interface Level { id: string; name: string; elevation: number }
export interface Sheet {
  id: string; name: string; kind: 'plan' | 'section' | 'elevation' | 'detail';
  levelId?: string; scale: number; paper: 'A1' | 'A2' | 'A3' | 'A4';
}
export interface Layer { id: string; name: string; color: number; lineType: string; visible: boolean; locked: boolean }
export interface PipeSystem { id: string; kind: SystemKind; name: string; layerId: string }

export interface PipeSegment {
  id: string; kind: 'segment'; systemId: string; sheetId: string;
  start: Vec3; end: Vec3; size: NominalSize; material: MaterialCode;
  portIds: [string, string];
}
export type FittingType = 'elbow90' | 'elbow45' | 'tee' | 'wye' | 'reducer';
export interface Fitting {
  id: string; kind: 'fitting'; systemId: string; sheetId: string;
  type: FittingType; at: Vec3; sizes: NominalSize[]; material: MaterialCode; portIds: string[];
}
export type MepElement = PipeSegment | Fitting;

export interface Port {
  id: string; ownerId: string; at: Vec3; size: NominalSize; connectedTo?: string;
}

// ---- 一般の図形（線・円・文字・寸法）。下図（読み込んだ建築図）もこれで持つ ----
interface EntityBase { id: string; layerId: string; sheetId: string }
export type Entity =
  | (EntityBase & { kind: 'line'; a: Vec2; b: Vec2 })
  | (EntityBase & { kind: 'circle'; c: Vec2; r: number })
  | (EntityBase & { kind: 'arc'; c: Vec2; r: number; start: number; end: number }) // 角度はラジアン、反時計回り
  | (EntityBase & { kind: 'polyline'; pts: Vec2[]; closed: boolean })
  | (EntityBase & { kind: 'text'; at: Vec2; text: string; height: number; angle: number })
  | (EntityBase & { kind: 'dim'; a: Vec2; b: Vec2; offset: number }) // 平行寸法：a-b の長さ、offset は線からの離れ（左側が正）
  | (EntityBase & { kind: 'adim'; c: Vec2; a: Vec2; b: Vec2; r: number }) // 角度の寸法：c が頂点。c→a の向きから反時計回りに c→b の向きまで。弧の半径 r
  | (EntityBase & { kind: 'rdim'; c: Vec2; r: number; angle: number; diameter: boolean }); // 半径（diameter なら直径）の寸法：円の中心 c・半径 r、angle の向きに引き出す

export interface CadmixDocument {
  format: 'cadmix';
  formatVersion: 2;
  id: string;
  project: { name: string; createdAt: string; updatedAt: string };
  levels: Level[];
  sheets: Sheet[];
  layers: Layer[];
  systems: PipeSystem[];
  entities: Record<string, Entity>;
  mep: Record<string, MepElement>;
  ports: Record<string, Port>;
}
