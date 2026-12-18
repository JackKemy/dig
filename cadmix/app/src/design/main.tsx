// 部品の見本帳（/design.html）。画面を作る前に、ここで部品の見た目と動きを確かめる。
import { render } from 'preact';
import { useState } from 'preact/hooks';
import {
  Circle, FolderOpen, Minus, MousePointer2, Redo2, Ruler, Save, Spline, Type, Undo2, Waypoints,
} from 'lucide-preact';
import '../ui/tokens.css';
import '../ui/base.css';
import '../ui/components.css';
import { Button, IconButton } from '../ui/components/Button';
import { Checkbox, NumberField, Select, TextField } from '../ui/components/Field';
import { CommandLine, Empty, Panel, StatusBar, Tabs, ToolGroup, Toolbar } from '../ui/components/Layout';
import { LayerList, PropertyTable, ResultList, TakeoffTable, Tree, type LayerItem } from '../ui/components/Data';
import { AiProposalCard, Dialog, ToastProvider, useToast } from '../ui/components/Overlay';
import { CanvasPreview } from '../ui/components/CanvasPreview';

const sizes = ['20A', '25A', '30A', '40A', '50A', '65A', '75A', '100A', '125A', '150A'].map((s) => ({ value: s, label: s }));
const materials = [
  { value: 'VP', label: 'VP（硬質ポリ塩化ビニル管）' },
  { value: 'HIVP', label: 'HIVP（耐衝撃性）' },
  { value: 'SGP-VA', label: 'SGP-VA（ライニング鋼管）' },
];

function Section({ id, title, children }: { id: string; title: string; children: preact.ComponentChildren }) {
  return (
    <section id={id} style={{ padding: 'var(--space-6) 0', borderBottom: '1px solid var(--color-border)' }}>
      <h2 style={{ fontSize: 'var(--text-lg-size)', margin: '0 0 var(--space-4)' }}>{title}</h2>
      {children}
    </section>
  );
}
const row = { display: 'flex', gap: 'var(--space-4)', alignItems: 'flex-end', flexWrap: 'wrap' } as const;

function Page() {
  const toast = useToast();
  const [tool, setTool] = useState('pipe');
  const [dlg, setDlg] = useState(false);
  const [aiState, setAiState] = useState<'thinking' | 'review' | 'applied' | 'failed'>('review');
  const [lightCanvas, setLightCanvas] = useState(false);
  const [layers, setLayers] = useState<LayerItem[]>([
    { id: 'u', name: '下図（建築）', color: '#8b939e', visible: true, locked: true, count: 1240 },
    { id: 'w', name: '給水', color: '#4ea8ff', visible: true, locked: false, count: 38 },
    { id: 'd', name: '排水', color: '#e0a94a', visible: true, locked: false, count: 52 },
    { id: 'v', name: '通気', color: '#bb94ff', visible: false, locked: false, count: 11 },
  ]);
  const [current, setCurrent] = useState('d');

  const tools = [
    { id: 'select', label: '選ぶ', key: 'S', Icon: MousePointer2 },
    { id: 'line', label: '線', key: 'L', Icon: Minus },
    { id: 'circle', label: '円', key: 'C', Icon: Circle },
    { id: 'text', label: '文字', key: 'T', Icon: Type },
    { id: 'dim', label: '寸法', key: 'D', Icon: Ruler },
  ];

  return (
    <main style={{ maxWidth: '1180px', margin: '0 auto', padding: 'var(--space-6)' }}>
      <h1 style={{ fontSize: 'var(--text-display-size)', lineHeight: 'var(--text-display-line)', margin: 0 }}>CAD MIX 部品の見本帳</h1>
      <p style={{ color: 'var(--color-text-muted)' }}>画面を作る前に、部品の見た目・状態・キーボード操作をここで確かめます。色や大きさは、決めた値の一覧から作られています。</p>

      <Section id="toolbar" title="道具の帯（← → で移動、タブで帯の外へ）">
        <Toolbar label="作図の道具">
          <ToolGroup label="ファイル">
            <IconButton label="開く" shortcut="コントロール＋O"><FolderOpen size={18} /></IconButton>
            <IconButton label="保存" shortcut="コントロール＋S"><Save size={18} /></IconButton>
          </ToolGroup>
          <ToolGroup label="作図">
            {tools.map(({ id, label, key, Icon }) => (
              <IconButton key={id} label={label} shortcut={key} pressed={tool === id} onClick={() => setTool(id)}><Icon size={18} /></IconButton>
            ))}
          </ToolGroup>
          <ToolGroup label="配管">
            <IconButton label="配管を描く" shortcut="P" pressed={tool === 'pipe'} onClick={() => setTool('pipe')}><Waypoints size={18} /></IconButton>
            <IconButton label="枝を出す" shortcut="B" pressed={tool === 'branch'} onClick={() => setTool('branch')}><Spline size={18} /></IconButton>
          </ToolGroup>
          <ToolGroup label="履歴">
            <IconButton label="元に戻す" shortcut="コントロール＋Z"><Undo2 size={18} /></IconButton>
            <IconButton label="やり直す" shortcut="コントロール＋Y" disabled><Redo2 size={18} /></IconButton>
          </ToolGroup>
        </Toolbar>
      </Section>

      <Section id="buttons" title="ボタン">
        <div style={row}>
          <Button variant="primary">保存する</Button>
          <Button>キャンセル</Button>
          <Button variant="ghost">詳しく</Button>
          <Button variant="danger">削除する</Button>
          <Button variant="primary" loading>書き出し中</Button>
          <Button disabled>使えない</Button>
          <Button size="sm">小さいボタン</Button>
        </div>
      </Section>

      <Section id="fields" title="入力欄（エンターで確定・エスケープで戻す・↑↓ で増減）">
        <div style={row}>
          <div style={{ width: '180px' }}><NumberField label="長さ" value={1500} unit="ミリ" step={10} onCommit={(v) => toast('success', `長さを ${v} ミリにしました`)} /></div>
          <div style={{ width: '180px' }}><NumberField label="高さ（FLから）" value={null} mixed unit="ミリ" /></div>
          <div style={{ width: '180px' }}><NumberField label="勾配の分母" value={100} unit="分の1" min={10} max={500} /></div>
          <div style={{ width: '180px' }}><NumberField label="使えない欄" value={0} unit="ミリ" disabled /></div>
          <div style={{ width: '160px' }}><Select label="管径" value="75A" options={sizes} /></div>
          <div style={{ width: '260px' }}><Select label="材質" value="VP" options={materials} mixed /></div>
          <div style={{ width: '220px' }}><TextField label="物件名" value="" placeholder="例：〇〇ビル新築工事" /></div>
          <Checkbox label="保温あり" checked={true} />
        </div>
      </Section>

      <Section id="panels" title="横の箱（属性・レイヤー・部品）とタブ">
        <div style={{ ...row, alignItems: 'flex-start' }}>
          <Panel title="属性（管 3本を選択中）">
            <PropertyTable caption="選んだ管の属性" rows={[
              { kind: 'group', title: '基本' },
              { kind: 'row', label: '系統', control: <Select hideLabel size="sm" label="系統" value="drain" options={[{ value: 'supply', label: '給水' }, { value: 'drain', label: '排水' }]} /> },
              { kind: 'row', label: '管径', changed: true, control: <Select hideLabel size="sm" label="管径" value="75A" options={sizes} /> },
              { kind: 'row', label: '材質', control: <Select hideLabel size="sm" label="材質" value="VP" options={materials} mixed /> },
              { kind: 'group', title: '高さ・勾配' },
              { kind: 'row', label: '管底高', control: <NumberField hideLabel size="sm" label="管底高" value={null} mixed unit="ミリ" /> },
              { kind: 'row', label: '勾配', control: <NumberField hideLabel size="sm" label="勾配の分母" value={100} unit="分の1" /> },
              { kind: 'row', label: '長さ（合計）', control: <span class="num">4,250 ミリ</span> },
            ]} />
          </Panel>
          <Panel title="レイヤー">
            <LayerList layers={layers} current={current} onSelect={setCurrent}
              onToggle={(id, what) => setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, [what]: !l[what] } : l)))} />
          </Panel>
          <Panel title="部品">
            <Tabs label="部品の種類" tabs={[
              { id: 'fit', title: '継手', content: (
                <Tree label="継手の一覧" onPick={(id) => toast('success', `${id} を選びました`)} nodes={[
                  { id: 'vp', label: 'VP（塩ビ）', children: [
                    { id: 'elbow90', label: 'エルボ 90°' }, { id: 'elbow45', label: 'エルボ 45°' },
                    { id: 'tee', label: 'チーズ' }, { id: 'reducer', label: 'レデューサー' },
                  ] },
                  { id: 'sgp', label: 'SGP-VA（鋼管）', children: [{ id: 'sgp-elbow', label: 'エルボ 90°' }] },
                ]} />
              ) },
              { id: 'fix', title: '器具', content: <Empty>器具の部品は、これから追加します</Empty> },
            ]} />
          </Panel>
        </div>
      </Section>

      <Section id="results" title="結果リストと材料表（空の時の表示も）">
        <div style={{ ...row, alignItems: 'flex-start' }}>
          <div style={{ width: '520px' }}>
            <ResultList onJump={(id) => toast('success', `${id} の場所へ移動します`)} items={[
              { id: 'r1', level: 'danger', title: '管がつながっていません', detail: '排水 75A の端（X 12,400 / Y 3,200）' },
              { id: 'r2', level: 'warning', title: '勾配で高さが足りません', detail: '排水 100A：梁の下まで 35 ミリ足りない' },
              { id: 'r3', level: 'info', title: '異径の接続にレデューサーを入れました', detail: '給水 25A → 20A' },
            ]} />
          </div>
          <div style={{ width: '280px' }}><ResultList items={[]} /></div>
        </div>
        <div style={{ ...row, alignItems: 'flex-start', marginTop: 'var(--space-5)' }}>
          <div style={{ width: '560px' }}>
            <TakeoffTable caption="材料表" rows={[
              { kind: '直管', size: '75A', material: 'VP', qty: 12.45, unit: 'm' },
              { kind: '直管', size: '100A', material: 'VP', qty: 8.2, unit: 'm' },
              { kind: 'エルボ 90°', size: '75A', material: 'VP', qty: 6, unit: '個' },
              { kind: 'チーズ', size: '100A×75A', material: 'VP', qty: 2, unit: '個' },
            ]} />
          </div>
          <div style={{ width: '360px' }}><TakeoffTable caption="材料表（空）" rows={[]} /></div>
        </div>
      </Section>

      <Section id="dialog" title="ダイアログ（エスケープで閉じる）とお知らせ">
        <div style={row}>
          <Button variant="primary" onClick={() => setDlg(true)}>DXF で保存…</Button>
          <Button onClick={() => toast('success', '保存しました')}>成功のお知らせ</Button>
          <Button onClick={() => toast('warning', '2つの情報は DXF に入りません')}>注意のお知らせ</Button>
          <Button onClick={() => toast('danger', 'ファイルを書き込めませんでした')}>失敗のお知らせ</Button>
        </div>
        <Dialog open={dlg} title="DXF で保存" onClose={() => setDlg(false)} footer={
          <>
            <Button onClick={() => setDlg(false)}>キャンセル</Button>
            <Button variant="primary" onClick={() => { setDlg(false); toast('success', 'DXF を保存しました'); }}>保存する</Button>
          </>
        }>
          <Select label="DXF の版と文字コード" value="r2000" options={[
            { value: 'r2000', label: 'R2000・シフトJIS（日本のキャド向け・おすすめ）' },
            { value: 'r2018', label: 'R2018・ユニコード（UTF-8）：新しいキャド向け' },
          ]} />
          <div class="notice notice--warning" role="note">
            <div>
              次の情報は DXF には入らないため、線と文字として保存されます。
              <ul><li>管と管のつながり（接続口）</li><li>勾配の向き</li></ul>
            </div>
          </div>
        </Dialog>
      </Section>

      <Section id="ai" title="エーアイの変更案（確認してから適用・あとから取り消し）">
        <div style={{ ...row, marginBottom: 'var(--space-3)' }}>
          {(['thinking', 'review', 'applied', 'failed'] as const).map((s) => (
            <Button key={s} size="sm" variant={aiState === s ? 'primary' : 'secondary'} onClick={() => setAiState(s)}>{s}</Button>
          ))}
        </div>
        <div style={{ width: '560px' }}>
          <AiProposalCard
            state={aiState}
            request="この排水管を75Aにして、勾配を確認して"
            steps={['選んでいる排水管 3本を特定', '管径を 65A → 75A に変更、継手を入れ替え', '勾配 1/100 で高さを計算し直し']}
            changes={[{ target: '排水管 3本', from: '65A', to: '75A' }, { target: 'エルボ 2個', from: '65A', to: '75A' }]}
            onApply={() => setAiState('applied')}
            onReject={() => toast('success', '変更案をやめました')}
            onUndo={() => setAiState('review')}
          />
        </div>
      </Section>

      <Section id="canvas" title="作図領域の色（黒／白を切り替え）">
        <div style={{ ...row, marginBottom: 'var(--space-3)' }}>
          <Checkbox label="作図領域を白にする（紙と同じ）" checked={lightCanvas} onChange={(v) => {
            setLightCanvas(v);
            if (v) document.documentElement.dataset.canvas = 'light'; else delete document.documentElement.dataset.canvas;
          }} />
        </div>
        <CanvasPreview />
      </Section>

      <Section id="shell" title="命令入力欄と状態表示">
        <div style={{ border: '1px solid var(--color-border)' }}>
          <CommandLine prompt="配管：次の点" onSubmit={(t) => toast('success', `「${t}」を受け取りました`)} />
          <CommandLine prompt="座標の形がちがいます" error />
          <StatusBar>
            <span class="num">X 12,400.0　Y 3,200.0</span>
            <span class="on">スナップ</span><span>直交</span><span class="on">グリッド</span>
            <span class="spacer" />
            <span>レイヤー：排水</span><span>縮尺 1/50</span><span>自動保存 12:04</span>
          </StatusBar>
        </div>
      </Section>
    </main>
  );
}

render(<ToastProvider><Page /></ToastProvider>, document.getElementById('app')!);
