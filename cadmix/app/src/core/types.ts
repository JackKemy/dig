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
export type FittingType = 'elbow90' | 'elbow45';
export interface Fitting {
  id: string; kind: 'fitting'; systemId: string; sheetId: string;
  type: FittingType; at: Vec3; sizes: NominalSize[]; material: MaterialCode; portIds: string[];
}
export type MepElement = PipeSegment | Fitting;

export interface Port {
  id: string; ownerId: string; at: Vec3; size: NominalSize; connectedTo?: string;
}

export interface CadmixDocument {
  format: 'cadmix';
  formatVersion: 1;
  id: string;
  project: { name: string; createdAt: string; updatedAt: string };
  levels: Level[];
  sheets: Sheet[];
  layers: Layer[];
  systems: PipeSystem[];
  mep: Record<string, MepElement>;
  ports: Record<string, Port>;
}
