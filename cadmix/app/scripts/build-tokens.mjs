// replica/design/tokens*.json（見た目の決まりの元データ）から src/ui/tokens.css を作る。
// 色を直す時は JSON を直してこれを動かす。CSS を直接書き換えない。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const designDir = join(here, '..', '..', 'replica', 'design');
const read = (f) => JSON.parse(readFileSync(join(designDir, f), 'utf8'));

function flat(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('_')) continue;
    const key = prefix ? `${prefix}-${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flat(v, key));
    else out[key] = v;
  }
  return out;
}

const t = read('tokens.json');
const light = read('tokens-canvas-light.json');
const lines = [];
const add = (name, value) => lines.push(`  --${name}: ${value};`);

for (const [k, v] of Object.entries(flat(t.color))) add(`color-${k}`, v);
add('font-sans', t.font.sans);
add('font-mono', t.font.mono);
for (const [k, v] of Object.entries(t.type)) {
  add(`text-${k}-size`, `${v.size}px`);
  add(`text-${k}-line`, `${v.line}px`);
  add(`text-${k}-weight`, v.weight);
}
t.space.forEach((v, i) => add(`space-${i}`, `${v}px`));
for (const [k, v] of Object.entries(t.radius)) add(`radius-${k}`, `${v}px`);
for (const [k, v] of Object.entries(t.shadow)) add(`shadow-${k}`, v);
for (const [k, v] of Object.entries(t.motion)) add(`motion-${k}`, v);
for (const [k, v] of Object.entries(t.layout)) if (typeof v === 'number') add(`layout-${k}`, `${v}px`);

const lightLines = Object.entries(flat(light.color.canvas)).map(([k, v]) => `  --color-canvas-${k}: ${v};`);

const css = `/* 自動で作られるファイル。直す時は cadmix/replica/design/tokens*.json を直して npm run tokens */
:root {
${lines.join('\n')}
}

/* 作図領域を白（紙と同じ）にする設定 */
[data-canvas='light'] {
${lightLines.join('\n')}
}
`;
writeFileSync(join(here, '..', 'src', 'ui', 'tokens.css'), css);
console.log(`tokens.css: ${lines.length + lightLines.length} 個の値を書き出しました`);
