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

/** ダクトの系統：給気・還気・排気・外気 */
export type DuctSystemKind = 'sa' | 'ra' | 'ea' | 'oa';
/** 角ダクト・丸ダクト。丸は width が直径（height も同じ） */
export type DuctShape = 'rect' | 'round';
interface DuctBase {
  id: string; sheetId: string; layerId: string; system: DuctSystemKind; shape: DuctShape;
  /** 幅・高さ（mm、内のり）。丸は直径 */
  width: number; height: number;
  /** 一緒に描いた道のりの印（まとめて選ぶ時に使う） */
  runId: string;
}
/** まっすぐなダクト。高さはダクトの中心の高さ（FL から mm） */
export interface DuctSegment extends DuctBase { kind: 'duct'; start: Vec3; end: Vec3 }
/** ダクトの曲がり（エルボ）。segIds は入ってくるダクトと出ていくダクト */
export interface DuctFitting extends DuctBase { kind: 'ductElbow'; at: Vec3; angle: 45 | 90; segIds: [string, string] }
export type DuctElement = DuctSegment | DuctFitting;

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
  /** 相手の CAD 固有の情報（CAD MIX では描かないが、DXF に書き戻すために保管する）。無い図面もある */
  foreign?: ForeignItem[];
  /** 発注用の材料表の設定と手直し（無い図面もある。中身は core/order.ts） */
  order?: OrderSettings;
  /** ダクト（無い図面もある。中身は core/duct.ts） */
  ducts?: Record<string, DuctElement>;
}

/** 発注用の材料表の設定。割り増しは %、定尺は mm（0 は丸めない）。手直しは材料表の行（品名・管径・材質・単位）ごと */
export interface OrderSettings {
  allowance?: number;
  allowanceByMaterial?: Record<string, number>;
  stockLength?: Record<string, number>;
  overrides?: OrderOverride[];
}
/** 発注数の手直し。qty は発注の単位（本・m・個）で数える。無ければ図面からの数のまま（メモだけ） */
export interface OrderOverride { kind: string; size: string; material: string; unit: string; qty?: number; note?: string }

/** DXF の組（グループコードと値）。値は読んだままの文字 */
export type ForeignCodes = [number, string][];
/** Jw_cad の記録の共通部分（レイヤーとレイヤーグループは書く時に付け直すので持たない） */
export type JwwAttrs = { group: number; style: number; color: number; width: number; flag: number };
/** 保管する Jw_cad の記録のクラス */
export type JwwKeptClass = 'CDataTen' | 'CDataSolid' | 'CDataMoji';
/**
 * 相手の CAD 固有の情報。
 * - dxf entity：CAD MIX が読まない図形（ハッチ・点など）。持ち主・目印・レイヤー（8）は外して保管し、書く時に付け直す
 * - dxf xdata：CAD MIX が読んだ図形に付いていた、ほかのアプリのおまけ情報（1001 から次の 1001 の前まで）。type はアプリ名
 * - ifc product：IFC を開いた時に配管にしなかった物（壁・床・ダクトなど）。root の物と、それが指す物全部を
 *   STEP の文のまま（元の #番号で）持つ。schema が同じ IFC で書き出す時に、新しい番号を付けて書き戻す。file は元のファイルの印
 * - jww record：JWW を下図で読んだ時に描かない記録（点・ソリッド・画像・設定の文字）。共通部分の後ろの中身を base64 で持つ。
 *   座標は用紙の mm なので、読んだ時の縮尺（scale）も持つ。画像なら同梱の画像も持つ
 * レイヤーは名前ではなく id で持つ（名前を変えても切れないように）
 */
/**
 * 向きの付いた箱：o（原点）と x・y・z（互いに直角の長さ1の向き）で決まる座標で、min〜max の範囲。
 * 実寸の点 p は、o + x·u + y·v + z·w（u・v・w は min〜max の中）
 */
export interface IfcBox { o: Vec3; x: Vec3; y: Vec3; z: Vec3; min: Vec3; max: Vec3 }

export type ForeignItem =
  | { source: 'dxf'; kind: 'entity'; type: string; layerId: string; codes: ForeignCodes }
  | { source: 'dxf'; kind: 'xdata'; type: string; ownerId: string; codes: ForeignCodes }
  | { source: 'ifc'; kind: 'product'; type: string; layerId: string; schema: string; file: string; root: number; step: string;
      /** 壁・梁・柱・床の形の囲み（開いた時に計算。無い物もある）と、元の名前 */
      box?: IfcBox; name?: string }
  | { source: 'jww'; kind: 'record'; type: string; layerId: string; cls: JwwKeptClass; attrs: JwwAttrs; scale: number; data: string; images?: { name: string; data: string }[] };
