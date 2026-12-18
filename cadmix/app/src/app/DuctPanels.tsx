// M8 A：ダクトの画面の部品。これから描くダクトの設定・選んだダクトの属性・ダクトの材料表
import { Panel } from '../ui/components/Layout';
import { NumberField, Select } from '../ui/components/Field';
import { PropertyTable } from '../ui/components/Data';
import { DUCT_SYSTEMS } from '../core/catalog';
import { DUCT_SIZE_MAX, DUCT_SIZE_MIN, ductSizeText, type DuctPropChange, type DuctTakeoffRow } from '../core/duct';
import type { DuctElement, DuctShape, DuctSystemKind } from '../core/types';
import type { DuctDefaults } from './tools';

const systemOptions = (Object.keys(DUCT_SYSTEMS) as DuctSystemKind[]).map((k) => ({ value: k, label: `${DUCT_SYSTEMS[k].name}（${DUCT_SYSTEMS[k].mark}）` }));
const shapeOptions = [{ value: 'rect', label: '角ダクト' }, { value: 'round', label: '丸ダクト' }];
const fl = (z: number) => `FL${z >= 0 ? '+' : '−'}${Math.abs(Math.round(z))}`;

export function DuctDefaultsPanel({ value, onChange, prompt }: { value: DuctDefaults; onChange: (v: DuctDefaults) => void; prompt: string }) {
  const round = value.shape === 'round';
  const size = (label: string, key: 'width' | 'height') => (
    <NumberField hideLabel size="sm" label={label} value={value[key]} unit="ミリ" step={50} min={DUCT_SIZE_MIN} max={DUCT_SIZE_MAX} onCommit={(v) => onChange({ ...value, [key]: v })} />
  );
  return (
    <Panel title="これから描くダクト">
      <PropertyTable caption="これから描くダクトの設定" rows={[
        { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="これから描くダクトの系統" value={value.system} options={systemOptions} onChange={(v) => onChange({ ...value, system: v as DuctSystemKind })} /> },
        { kind: 'row', label: '形', control: <Select hideLabel size="sm" label="ダクトの形" value={value.shape} options={shapeOptions} onChange={(v) => onChange({ ...value, shape: v as DuctShape })} /> },
        ...(round
          ? [{ kind: 'row' as const, label: '直径', control: size('ダクトの直径', 'width') }]
          : [{ kind: 'row' as const, label: '幅', control: size('ダクトの幅', 'width') }, { kind: 'row' as const, label: '高さ', control: size('ダクトの高さ', 'height') }]),
        { kind: 'row', label: '中心の高さ', control: <NumberField hideLabel size="sm" label="ダクトの中心の高さ（FLから）" value={value.z} unit="ミリ（FL）" step={50} min={-5000} max={20000} onCommit={(v) => onChange({ ...value, z: v })} /> },
      ]} />
      <p class="panel-note">{prompt}。曲がり角にはエルボが自動で入ります（45° か 90°）。大きさは内のりで {DUCT_SIZE_MIN}〜{DUCT_SIZE_MAX} ミリ。</p>
    </Panel>
  );
}

export function DuctSelectionPanel({ items, onChange }: { items: DuctElement[]; onChange: (c: DuctPropChange) => void }) {
  const segs = items.filter((e) => e.kind === 'duct');
  const elbows = items.length - segs.length;
  const first = items[0]!;
  const same = <K extends keyof DuctElement>(k: K) => items.every((e) => e[k] === first[k]);
  const zOf = (e: DuctElement) => (e.kind === 'duct' ? e.start.z : e.at.z);
  const sameZ = items.every((e) => zOf(e) === zOf(first));
  const round = same('shape') && first.shape === 'round';
  const size = (label: string, key: 'width' | 'height') => (
    <NumberField hideLabel size="sm" label={label} value={same(key) ? first[key] : null} mixed={!same(key)} unit="ミリ" step={50} min={DUCT_SIZE_MIN} max={DUCT_SIZE_MAX}
      onCommit={(v) => onChange({ [key]: v })} />
  );
  const title = `ダクト ${segs.length} 本${elbows ? `・エルボ ${elbows} 個` : ''}を選択中`;
  return (
    <Panel title={title}>
      <PropertyTable caption="選んだダクトの属性" rows={[
        { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="選んだダクトの系統" value={first.system} mixed={!same('system')} options={systemOptions} onChange={(v) => onChange({ system: v as DuctSystemKind })} /> },
        { kind: 'row', label: '形', control: <Select hideLabel size="sm" label="選んだダクトの形" value={first.shape} mixed={!same('shape')} options={shapeOptions} onChange={(v) => onChange({ shape: v as DuctShape })} /> },
        ...(round
          ? [{ kind: 'row' as const, label: '直径', control: size('選んだダクトの直径', 'width') }]
          : [{ kind: 'row' as const, label: '幅', control: size('選んだダクトの幅', 'width') }, { kind: 'row' as const, label: '高さ', control: size('選んだダクトの高さ', 'height') }]),
        { kind: 'row', label: '中心の高さ', control: <NumberField hideLabel size="sm" label="選んだダクトの中心の高さ（FLから）" value={sameZ ? zOf(first) : null} mixed={!sameZ} unit="ミリ（FL）" step={50} min={-5000} max={20000} onCommit={(v) => onChange({ z: v })} /> },
        { kind: 'row', label: '大きさ', control: <span class="num">{same('shape') && same('width') && same('height') ? `${first.shape === 'rect' ? '角' : '丸'} ${ductSizeText(first)}` : '（いろいろ）'}</span> },
      ]} />
      <p class="panel-note">系統・形・大きさ・高さを変えると、一緒に描いた道のり全体（ダクトとエルボ）が変わります。デリートで消せます（くっついたエルボも消えます）。M で移動、K で複写、R で回転もできます。</p>
    </Panel>
  );
}

export function DuctTakeoffPanel({ rows }: { rows: DuctTakeoffRow[] }) {
  return (
    <Panel title="ダクトの材料表">
      <table class="table">
        <caption class="sr-only">ダクトの材料表</caption>
        <thead><tr><th scope="col">品名</th><th scope="col">大きさ</th><th scope="col">系統</th><th scope="col" class="n">長さ（メートル）</th><th scope="col" class="n">板の面積（平方メートル）</th><th scope="col" class="n">個数</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}><td>{r.kind}</td><td class="num">{r.size}</td><td>{r.system}</td>
              <td class="n">{r.qty ? '' : r.length.toFixed(2)}</td><td class="n">{r.qty ? '' : r.area.toFixed(2)}</td><td class="n">{r.qty || ''}</td></tr>
          ))}
        </tbody>
      </table>
      <p class="panel-note">長さはダクトの中心の線の長さ（エルボの分は引いていません）。板の面積は、外まわりの長さ（角は 2×（幅＋高さ）、丸は円周）×長さです。</p>
    </Panel>
  );
}
