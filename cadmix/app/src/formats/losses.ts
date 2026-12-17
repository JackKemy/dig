// 書き出す形式ごとに、欠ける（形が変わる）情報を、図面にある物だけ数えて知らせる（画面 S12 で保存の前に見せる）
import type { CadmixDocument, ForeignItem } from '../core/types';
import { isRiser } from '../core/pipe';
import { sjis } from './jww';
import { R12_FOREIGN, r12ForeignCodes } from './dxf';

export type ExportFormat = 'dxf-r12' | 'dxf-r2018' | 'jww' | 'ifc4' | 'ifc2x3';
export type LossItem = { level: 'warning' | 'info'; text: string; count?: number };

/** Shift_JIS にない文字の数（DXF R12・JWW で ? になる）。そのファイルに書く名前と文字だけを数える。
 *  JWW：レイヤーは 256 枚まで、図面の名前は1枚目だけ、物件名はメモに入る */
function nonSjis(doc: CadmixDocument, jww: boolean, kept: ForeignItem[] = []): number {
  const c = { replaced: 0 };
  for (const l of jww ? doc.layers.slice(0, 256) : doc.layers) sjis(l.name, c);
  for (const e of Object.values(doc.entities)) if (e.kind === 'text') sjis(e.text, c);
  if (jww) { sjis(doc.project.name, c); if (doc.sheets[0]) sjis(doc.sheets[0].name, c); }
  // DXF R12：保管した相手の CAD の情報のうち、書く物（おまけ情報と R12 にある図形）の文字も数える
  for (const f of kept) if (f.source === 'dxf') for (const [code, v] of f.kind === 'entity' ? r12ForeignCodes(f.codes) : f.codes) if (code !== 1005) sjis(v, c);
  return c.replaced;
}

export function exportLosses(doc: CadmixDocument, format: ExportFormat): LossItem[] {
  const out: LossItem[] = [];
  const add = (level: LossItem['level'], text: string, count?: number) => out.push({ level, text, count });
  const mep = Object.values(doc.mep);
  const segs = mep.filter((e) => e.kind === 'segment');
  const nSeg = segs.length, nFit = mep.length - nSeg;
  const risers = segs.filter((s) => s.kind === 'segment' && isRiser(s)).length;
  const ents = Object.values(doc.entities);
  const dims = ents.filter((e) => e.kind === 'dim' || e.kind === 'adim' || e.kind === 'rdim').length;
  const polys = ents.filter((e) => e.kind === 'polyline').length;
  const links = Object.values(doc.ports).filter((p) => p.connectedTo).length / 2;
  // 相手の CAD の情報（持ち主の図形が消えたおまけ情報は、どの形式でも書かないので数えない）
  const foreign = (doc.foreign ?? []).filter((f) => f.source === 'dxf' && (f.kind === 'entity' || !!doc.entities[f.ownerId]));
  const notInR12 = new Map<string, number>();
  for (const f of foreign) if (f.kind === 'entity' && !R12_FOREIGN.has(f.type)) notInR12.set(f.type, (notInR12.get(f.type) ?? 0) + 1);
  const foreignLost = () => { if (foreign.length) add('info', `DXF から保管した相手の CAD の情報 ${foreign.length} 個は書き出せません（.cadmix と DXF には残ります）`, foreign.length); };
  // IFC・JWW から保管した物（ほかの形式には書けない。IFC は同じ版の時だけ書ける）
  const ifcKept = (doc.foreign ?? []).filter((f) => f.source === 'ifc');
  const jwwKept = (doc.foreign ?? []).filter((f) => f.source === 'jww');
  const schemaName = (s: string) => (s === 'IFC2X3' ? 'IFC2x3' : s);
  const ifcSchemas = [...new Set(ifcKept.map((f) => f.schema))];
  const ifcWhere = (schemas: string[]) => { const w = schemas.filter((s) => s === 'IFC4' || s === 'IFC2X3').map(schemaName); return w.length ? `.cadmix と ${w.join('・')} には残ります` : '.cadmix には残ります'; };
  const otherLost = (ifc: boolean, jww: boolean) => {
    if (ifc && ifcKept.length) add('info', `IFC から保管した物（${ifcKept.length} 個）は、この形式には書けません（${ifcWhere(ifcSchemas)}）`, ifcKept.length);
    if (jww && jwwKept.length) add('info', `JWW から保管した物（${jwwKept.length} 個）は、この形式には書けません（.cadmix と JWW には残ります）`, jwwKept.length);
  };

  if (format === 'dxf-r12' || format === 'dxf-r2018') {
    const keptEnts = foreign.filter((f) => f.kind === 'entity').length;
    if (keptEnts) add('info', `保管した相手の CAD の図形（${keptEnts} 個）は、読み込んだ時の位置のまま書きます。下図を動かした時は、レイヤーの設定で消せます`, keptEnts);
    if (nSeg) add('info', `管・継手は線・点と文字になります。管径・材料・高さはおまけ情報に入れるので、CAD MIX で開けば配管に戻せます（管 ${nSeg} 本・継手 ${nFit} 個）`, nSeg);
    if (risers) add('info', `立て管は平面の丸で書きます（${risers} 本）。高さはおまけ情報だけに入ります`, risers);
    if (dims) add('warning', `寸法は線と文字に分けて書きます（${dims} 個）。相手の CAD では寸法として直せません`, dims);
    otherLost(true, true);
    if (format === 'dxf-r12') {
      const n = nonSjis(doc, false, foreign.filter((f) => f.kind === 'xdata' || R12_FOREIGN.has(f.type)));
      if (n) add('warning', `Shift_JIS にない文字を「?」（レイヤー名では「_」）にします（${n} 文字）`, n);
      const lost = [...notInR12.values()].reduce((a, b) => a + b, 0);
      if (lost) add('info', `R12 には無い種類の相手の CAD の図形（${[...notInR12].map(([t, c]) => `${t} ${c} 個`).join('・')}）は書けません。R2018 なら残ります`, lost);
    }
    return out;
  }

  if (format === 'jww') {
    if (nSeg) add('warning', `管径・材料・高さは文字だけになり、CAD MIX で配管に戻せません（管 ${nSeg} 本・継手 ${nFit} 個）。戻したい時は .cadmix か DXF で保存してください`, nSeg);
    if (dims) add('warning', `寸法は線と文字に分けて書きます（${dims} 個）。相手の CAD では寸法として直せません`, dims);
    const n = nonSjis(doc, true);
    if (n) add('warning', `Shift_JIS にない文字を「?」にします（${n} 文字）`, n);
    if (doc.layers.length > 256) add('warning', `Jw_cad のレイヤーは 256 までなので、超えた ${doc.layers.length - 256} 個は最後のレイヤー（F-F）にまとめます`, doc.layers.length - 256);
    if (polys) add('info', `折れ線は1本ずつの線に分けます（${polys} 本）`, polys);
    if (nSeg || ents.length) add('info', '色は Jw_cad の線色 1〜8 の近い色に、線の種類は近い線種になります');
    foreignLost();
    otherLost(true, false);
    // 画像の大きさは用紙の mm で書いてあるので、縮尺が読み込んだ時と違うと大きさが変わる。その時は書かない
    const scale = doc.sheets[0]?.scale ?? 1;
    const badImages = jwwKept.filter((f) => f.type === '画像' && f.scale !== scale);
    const okKept = jwwKept.length - badImages.length;
    if (okKept) add('info', `JWW から保管した物（点・ソリッドなど ${okKept} 個）は、そのまま書き戻します`, okKept);
    if (badImages.length) {
      const was = [...new Set(badImages.map((f) => `1/${f.scale}`))].join('・');
      add('warning', `JWW から保管した画像 ${badImages.length} 個は、縮尺が読み込んだ時（${was}）と違うので書けません。縮尺を戻すと残ります`, badImages.length);
    }
    return out;
  }

  // IFC
  if (ents.length) add('warning', `線・円・文字・寸法など（${ents.length} 個）は入りません。IFC には管と継手だけを入れます`, ents.length);
  if (nSeg) add('info', `管 ${nSeg} 本・継手 ${nFit} 個・つながり ${links} か所を、形・接続口・系統つきで出します。CAD MIX の「開く」で IFC を開けば配管に戻せます`, nSeg);
  const schema = format === 'ifc4' ? 'IFC4' : 'IFC2X3';
  const ifcSame = ifcKept.filter((f) => f.schema === schema).length;
  if (!nSeg && ents.length && !ifcSame) add('warning', '管がありません。IFC には管と継手だけが入るので、中身のないファイルになります');
  if (format === 'ifc2x3' && nSeg) add('info', 'IFC2x3 では、管と継手を IfcFlowSegment・IfcFlowFitting（管の型つき）として出します');
  foreignLost();
  otherLost(false, true);
  if (ifcSame) add('info', `IFC から保管した物（壁・部屋など ${ifcSame} 個）は、そのまま書き戻します`, ifcSame);
  for (const s of ifcSchemas.filter((x) => x !== schema)) {
    const n = ifcKept.filter((f) => f.schema === s).length;
    const other = s === 'IFC4' || s === 'IFC2X3' ? `${schemaName(s)} で書き出すと残ります` : '.cadmix には残ります';
    add('warning', `${schemaName(s)} の IFC から保管した物（${n} 個）は、${schemaName(schema)} では書けません（${other}）`, n);
  }
  return out;
}
