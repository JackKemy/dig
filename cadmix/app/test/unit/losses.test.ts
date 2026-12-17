// M4 Task 6：形式ごとに、書き出すと欠ける情報を図面から数えて知らせる
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { addLayer } from '../../src/core/layers';
import { exportJww } from '../../src/formats/jww';
import { exportLosses, type ExportFormat } from '../../src/formats/losses';
import type { CadmixDocument } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';

const P = (x: number, y: number) => ({ x, y });
const texts = (d: CadmixDocument, f: ExportFormat) => exportLosses(d, f).map((x) => x.text);
const ALL: ExportFormat[] = ['dxf-r12', 'dxf-r2018', 'jww', 'ifc4', 'ifc2x3'];

/** 便所の排水（管5本・継手3個・立て管1本）＋線・寸法・折れ線・Shift_JIS にない文字 */
function full(): CadmixDocument {
  let d = toiletDrain();
  const L = drawLayerId(d);
  d = addEntity(d, { kind: 'line', layerId: L, a: P(0, 0), b: P(1, 0) }).doc;
  d = addEntity(d, { kind: 'dim', layerId: L, a: P(0, 0), b: P(3000, 0), offset: 500 }).doc;
  d = addEntity(d, { kind: 'polyline', layerId: L, pts: [P(0, 0), P(1, 0), P(1, 1)], closed: false }).doc;
  d = addEntity(d, { kind: 'text', layerId: L, at: P(0, 0), text: '𠮷野家🚽', height: 100, angle: 0 }).doc;
  return d;
}

describe('欠ける情報の報告', () => {
  test('何も無い図面では、どの形式でも何も出さない', () => {
    for (const f of ALL) expect(exportLosses(createDocument('空'), f)).toEqual([]);
  });

  test('DXF（R12）：配管はおまけ情報で戻せること、寸法、Shift_JIS にない文字、立て管', () => {
    const t = texts(full(), 'dxf-r12');
    expect(t).toContain('管・継手は線・点と文字になります。管径・材料・高さはおまけ情報に入れるので、CAD MIX で開けば配管に戻せます（管 5 本・継手 3 個）');
    expect(t).toContain('寸法は線と文字に分けて書きます（1 個）。相手の CAD では寸法として直せません');
    expect(t).toContain('Shift_JIS にない文字を「?」（レイヤー名では「_」）にします（2 文字）');
    expect(t).toContain('立て管は平面の丸で書きます（1 本）。高さはおまけ情報だけに入ります');
  });

  test('DXF（R2018）：文字は UTF-8 なので置き換えは無い', () => {
    const t = texts(full(), 'dxf-r2018');
    expect(t.some((x) => x.includes('Shift_JIS'))).toBe(false);
    expect(t).toContain('寸法は線と文字に分けて書きます（1 個）。相手の CAD では寸法として直せません');
  });

  test('JWW：配管には戻せない・折れ線・色と線種・レイヤーの数', () => {
    let d = full();
    const t = texts(d, 'jww');
    expect(t).toContain('管径・材料・高さは文字だけになり、CAD MIX で配管に戻せません（管 5 本・継手 3 個）。戻したい時は .cadmix か DXF で保存してください');
    expect(t).toContain('Shift_JIS にない文字を「?」にします（2 文字）');
    expect(t).toContain('折れ線は1本ずつの線に分けます（1 本）');
    expect(t).toContain('色は Jw_cad の線色 1〜8 の近い色に、線の種類は近い線種になります');
    expect(t.some((x) => x.includes('256'))).toBe(false);
    const more = 260 - d.layers.length;
    for (let i = 0; i < more; i++) d = addLayer(d, `L${i}`).doc;
    expect(texts(d, 'jww')).toContain('Jw_cad のレイヤーは 256 までなので、超えた 4 個は最後のレイヤー（F-F）にまとめます');
  });

  test('IFC：2D の図形は入らない、管が無ければその旨', () => {
    for (const f of ['ifc4', 'ifc2x3'] as const) {
      const t = texts(full(), f);
      expect(t).toContain('線・円・文字・寸法など（4 個）は入りません。IFC には管と継手だけを入れます');
      expect(t).toContain('管 5 本・継手 3 個・つながり 7 か所を、形・接続口・系統つきで出します。CAD MIX の「開く」で IFC を開けば配管に戻せます');
    }
    let d = createDocument('線だけ');
    d = addEntity(d, { kind: 'line', layerId: drawLayerId(d), a: P(0, 0), b: P(1, 0) }).doc;
    expect(texts(d, 'ifc4')).toContain('管がありません。IFC には管と継手だけが入るので、中身のないファイルになります');
    expect(exportLosses(d, 'ifc4').find((x) => x.text.startsWith('管がありません'))!.level).toBe('warning');
  });

  test('IFC2x3 は管の型つきで出すことを知らせる', () => {
    expect(texts(full(), 'ifc2x3')).toContain('IFC2x3 では、管と継手を IfcFlowSegment・IfcFlowFitting（管の型つき）として出します');
    expect(texts(full(), 'ifc4').some((x) => x.includes('IFC2x3'))).toBe(false);
  });
  test('JWW の「?」の数は、書き出す時に本当に置き換える数と同じ（書かないレイヤー・2枚目の図面の名前は数えない）', () => {
    let d = full();
    for (let i = d.layers.length; i < 258; i++) d = addLayer(d, `L${i}`).doc;
    d = addLayer(d, '🚽').doc; // 257 枚目より後：JWW には書かない
    d = { ...d, sheets: [...d.sheets, { ...d.sheets[0]!, id: 'sheet2', name: '二枚目🚽' }] };
    const item = exportLosses(d, 'jww').find((x) => x.text.startsWith('Shift_JIS'))!;
    expect(item.count).toBe(exportJww(d).replaced);
  });
});
