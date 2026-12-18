// 会議の舞台：井戸のまわりに7人が輪になって座り、話す人が前に出て吹き出しで話す。
// 真ん中の井戸は「作る場所」。制作中は光って渦が巻き、できあがると作ったものの形で出てきて棚に並ぶ。
// 絵は SVG、文字（名札・吹き出し・棚）は読みやすいように HTML を重ねて表示する。
const NS = 'http://www.w3.org/2000/svg';
const W = 800, H = 535;
const CX = 400, CY = 292, RX = 325, RY = 152;
const INK = '#0f172a';
// 席の角度（上が奥）
const SEAT = { muse: -90, chatgpt: -38, gemini: 14, manus: 62, human: 90, claude: 118, grok: 166 };
const COLOR = { muse: '#e11d48', chatgpt: '#10a37f', gemini: '#4285f4', manus: '#8b5cf6', human: '#f59e0b', claude: '#d97757', grok: '#94a3b8' };

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const div = (cls, parent, text) => {
  const e = document.createElement('div');
  e.className = cls;
  if (text != null) e.textContent = text;
  parent?.appendChild(e);
  return e;
};
const shade = (hex, f) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f));
  return `rgb(${c.join(',')})`;
};
const pos = (id) => {
  const r = ((SEAT[id] ?? 0) * Math.PI) / 180;
  return { x: CX + RX * Math.cos(r), y: CY + RY * Math.sin(r) - 22 };
};
const pct = (x, y) => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` });

const DEFS = `
  <radialGradient id="st-wellg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fffbeb"/><stop offset=".35" stop-color="#fde68a"/><stop offset=".7" stop-color="#f59e0b"/><stop offset="1" stop-color="#78350f"/></radialGradient>
  <radialGradient id="st-table" cx=".5" cy=".35" r=".75"><stop offset="0" stop-color="#7c5a3a"/><stop offset="1" stop-color="#3f2b1b"/></radialGradient>
  <linearGradient id="st-stone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e7dcc8"/><stop offset="1" stop-color="#a8977c"/></linearGradient>
  <linearGradient id="st-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e2e8f0"/></linearGradient>
  <filter id="st-blur"><feGaussianBlur stdDeviation="10"/></filter>`;

function accessory(g, id, c) {
  switch (id) {
    case 'muse': // 司会のヘッドセット
      el('path', { d: 'M-36 -44 Q0 -86 36 -44', fill: 'none', stroke: INK, 'stroke-width': 6, 'stroke-linecap': 'round' }, g);
      el('rect', { x: -42, y: -50, width: 13, height: 22, rx: 5, fill: '#1e293b', stroke: INK, 'stroke-width': 2 }, g);
      el('rect', { x: 29, y: -50, width: 13, height: 22, rx: 5, fill: '#1e293b', stroke: INK, 'stroke-width': 2 }, g);
      el('path', { d: 'M-36 -30 Q-34 -8 -12 -10', fill: 'none', stroke: INK, 'stroke-width': 4, 'stroke-linecap': 'round' }, g);
      el('circle', { cx: -10, cy: -10, r: 5, fill: '#1e293b', stroke: INK, 'stroke-width': 2 }, g);
      break;
    case 'chatgpt': // 四角いメガネ
      el('rect', { x: -26, y: -46, width: 22, height: 16, rx: 4, fill: '#fff', 'fill-opacity': .25, stroke: INK, 'stroke-width': 3.5 }, g);
      el('rect', { x: 4, y: -46, width: 22, height: 16, rx: 4, fill: '#fff', 'fill-opacity': .25, stroke: INK, 'stroke-width': 3.5 }, g);
      el('line', { x1: -4, y1: -39, x2: 4, y2: -39, stroke: INK, 'stroke-width': 3.5 }, g);
      break;
    case 'gemini': // 星の付いた2本のアンテナ
      for (const dx of [-16, 16]) {
        el('line', { x1: dx, y1: -66, x2: dx * 1.55, y2: -90, stroke: INK, 'stroke-width': 7, 'stroke-linecap': 'round' }, g);
        el('line', { x1: dx, y1: -66, x2: dx * 1.55, y2: -90, stroke: c, 'stroke-width': 4, 'stroke-linecap': 'round' }, g);
        el('path', { d: `M${dx * 1.55} -104 l3.5 9 l9 3.5 l-9 3.5 l-3.5 9 l-3.5 -9 l-9 -3.5 l9 -3.5 Z`, fill: '#fde047', stroke: INK, 'stroke-width': 2, 'stroke-linejoin': 'round' }, g);
      }
      break;
    case 'manus': // ヘルメット
      el('path', { d: 'M-38 -62 Q-36 -104 0 -104 Q36 -104 38 -62 Z', fill: '#facc15', stroke: INK, 'stroke-width': 3 }, g);
      el('path', { d: 'M-6 -104 L-6 -64 M6 -104 L6 -64', stroke: '#eab308', 'stroke-width': 4 }, g);
      el('rect', { x: -46, y: -66, width: 92, height: 10, rx: 5, fill: '#eab308', stroke: INK, 'stroke-width': 3 }, g);
      break;
    case 'claude': // マフラー
      el('path', { d: 'M-34 -6 Q0 8 34 -6 L34 6 Q0 20 -34 6 Z', fill: '#fef3c7', stroke: INK, 'stroke-width': 2.5 }, g);
      el('rect', { x: 14, y: 2, width: 12, height: 26, rx: 4, fill: '#fde68a', stroke: INK, 'stroke-width': 2.5 }, g);
      break;
    case 'grok': // サングラスと、とがったアンテナ
      el('path', { d: 'M0 -66 L-10 -86 L0 -82 L9 -104 L7 -80 L14 -83 Z', fill: c, stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, g);
      el('path', { d: 'M-31 -48 H31 V-37 Q22 -28 7 -34 L0 -38 L-7 -34 Q-22 -28 -31 -37 Z', fill: '#0b1120', stroke: INK, 'stroke-width': 2 }, g);
      el('path', { d: 'M-24 -45 L-12 -45', stroke: '#fff', 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: .7 }, g);
      break;
    case 'human': // 髪
      el('path', { d: 'M-33 -40 Q-33 -84 0 -84 Q34 -84 33 -40 Q22 -62 -6 -58 Q-22 -56 -33 -40 Z', fill: '#3f2a1d', stroke: INK, 'stroke-width': 3, 'stroke-linejoin': 'round' }, g);
      break;
  }
}

function drawCharacter(layer, id) {
  const c = COLOR[id];
  const { x, y } = pos(id);
  const scale = 0.84 + ((y - (CY - RY)) / (2 * RY)) * 0.34;
  const g = el('g', { class: 'st-ch' }, layer);
  g.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  el('ellipse', { class: 'st-glow', cx: 0, cy: -20, rx: 66, ry: 74, fill: c, filter: 'url(#st-blur)' }, g);
  el('ellipse', { cx: 0, cy: 50, rx: 44, ry: 9, fill: '#000', opacity: .35 }, g);
  const body = el('g', { class: 'st-body' }, g);
  el('path', { d: 'M-34 50 Q-38 4 -22 -2 H22 Q38 4 34 50 Z', fill: c, stroke: INK, 'stroke-width': 3, 'stroke-linejoin': 'round' }, body);
  el('path', { d: 'M8 0 H22 Q38 4 34 50 H14 Q20 20 8 0 Z', fill: shade(c, -0.18) }, body);
  el('rect', { x: -13, y: 14, width: 26, height: 18, rx: 6, fill: '#fff', opacity: .3 }, body);
  const head = el('g', {}, body);
  if (id === 'human') {
    el('circle', { cx: 0, cy: -36, r: 33, fill: '#fcd9b6', stroke: INK, 'stroke-width': 3 }, head);
    el('circle', { cx: -20, cy: -26, r: 5, fill: '#fca5a5', opacity: .6 }, head);
    el('circle', { cx: 20, cy: -26, r: 5, fill: '#fca5a5', opacity: .6 }, head);
  } else {
    if (!['gemini', 'grok', 'manus'].includes(id)) {
      el('line', { x1: 0, y1: -68, x2: 0, y2: -84, stroke: INK, 'stroke-width': 7, 'stroke-linecap': 'round' }, head);
      el('line', { x1: 0, y1: -68, x2: 0, y2: -84, stroke: c, 'stroke-width': 4, 'stroke-linecap': 'round' }, head);
      el('circle', { cx: 0, cy: -88, r: 7, fill: c, stroke: INK, 'stroke-width': 2.5 }, head);
    }
    el('rect', { x: -10, y: -6, width: 20, height: 8, fill: shade(c, -0.3), stroke: INK, 'stroke-width': 2 }, head);
    el('rect', { x: -38, y: -70, width: 76, height: 64, rx: id === 'chatgpt' ? 32 : 20, fill: c, stroke: INK, 'stroke-width': 3 }, head);
    el('rect', { x: -38, y: -70, width: 76, height: 22, rx: 12, fill: '#fff', opacity: .14 }, head);
    el('rect', { x: -29, y: -59, width: 58, height: 42, rx: 13, fill: 'url(#st-screen)', stroke: INK, 'stroke-width': 2.5 }, head);
    el('rect', { x: -44, y: -48, width: 8, height: 20, rx: 3, fill: shade(c, -0.25), stroke: INK, 'stroke-width': 2 }, head);
    el('rect', { x: 36, y: -48, width: 8, height: 20, rx: 3, fill: shade(c, -0.25), stroke: INK, 'stroke-width': 2 }, head);
  }
  const pupils = [];
  for (const dx of [-12, 12]) {
    const pg = el('g', { class: 'st-pupil' }, head);
    el('circle', { cx: dx, cy: -38, r: id === 'claude' ? 4 : 5, fill: INK }, pg);
    el('circle', { cx: dx + 1.6, cy: -40, r: 1.6, fill: '#fff' }, pg);
    pupils.push(pg);
    el('rect', { class: 'st-lid', x: dx - 8, y: -46, width: 16, height: 16, fill: id === 'human' ? '#fcd9b6' : '#f8fafc' }, head);
  }
  if (id === 'claude') for (const dx of [-12, 12]) el('path', { d: `M${dx - 7} -41 Q${dx} -45 ${dx + 7} -41`, stroke: INK, 'stroke-width': 2.5, fill: 'none', 'stroke-linecap': 'round' }, head);
  el('rect', { class: 'st-mouth', x: -9, y: -27, width: 18, height: 6, rx: 3, fill: id === 'human' ? '#9a3412' : INK }, head);
  accessory(head, id, c);
  // 制作中のハンマー（だれでも持てる）
  const tool = el('g', { class: 'st-tool' }, g);
  const hammer = el('g', { class: 'st-hammer' }, el('g', { transform: 'translate(62 6)' }, tool));
  el('rect', { x: -4, y: -32, width: 8, height: 38, rx: 3, fill: '#a16207', stroke: INK, 'stroke-width': 2 }, hammer);
  el('rect', { x: -14, y: -42, width: 28, height: 14, rx: 3, fill: '#64748b', stroke: INK, 'stroke-width': 2 }, hammer);
  for (const [sx, sy] of [[80, 8], [86, 20], [74, 24]]) el('circle', { class: 'st-spark', cx: sx, cy: sy, r: 3.5, fill: '#fde047' }, tool);
  // 考え中の歯車
  const th = el('g', { class: 'st-think', transform: 'translate(40 -104)' }, g);
  el('circle', { r: 19, fill: '#fff', stroke: INK, 'stroke-width': 2.5 }, th);
  el('circle', { cx: -16, cy: 18, r: 5, fill: '#fff', stroke: INK, 'stroke-width': 2 }, th);
  const gear = el('g', { class: 'st-gear' }, th);
  el('circle', { r: 9, fill: 'none', stroke: '#475569', 'stroke-width': 5, 'stroke-dasharray': '4.5 3' }, gear);
  el('circle', { r: 3.5, fill: '#475569' }, gear);
  const badge = el('text', { class: 'st-badge', x: -44, y: -100, 'font-size': 30, 'text-anchor': 'middle' }, g);
  return { g, x, y, scale, pupils, color: c, badge };
}

/** 作ったものの形（web：Webページ / file：ファイル / pc：PC操作の結果） */
function productShape(parent, kind, s = 1) {
  const g = el('g', {}, parent);
  const w = 64 * s, h = 78 * s;
  if (kind === 'web') {
    el('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: 6 * s, fill: '#fff', stroke: INK, 'stroke-width': 3 * s }, g);
    el('rect', { x: -w / 2, y: -h / 2, width: w, height: 14 * s, rx: 6 * s, fill: '#8b5cf6', stroke: INK, 'stroke-width': 3 * s }, g);
    for (const k of [0, 1, 2]) el('circle', { cx: -w / 2 + (8 + k * 8) * s, cy: -h / 2 + 7 * s, r: 2.2 * s, fill: '#fff' }, g);
    el('rect', { x: -w / 2 + 8 * s, y: -h / 2 + 22 * s, width: w - 16 * s, height: 18 * s, rx: 3 * s, fill: '#ddd6fe' }, g);
    for (const k of [0, 1, 2]) el('rect', { x: -w / 2 + 8 * s, y: -h / 2 + (46 + k * 9) * s, width: (w - 16 * s) * (k === 2 ? 0.6 : 1), height: 4 * s, rx: 2 * s, fill: '#cbd5e1' }, g);
  } else if (kind === 'file') {
    el('path', { d: `M${-w / 2} ${-h / 2} H${w / 2 - 16 * s} L${w / 2} ${-h / 2 + 16 * s} V${h / 2} H${-w / 2} Z`, fill: '#fff', stroke: INK, 'stroke-width': 3 * s, 'stroke-linejoin': 'round' }, g);
    el('path', { d: `M${w / 2 - 16 * s} ${-h / 2} V${-h / 2 + 16 * s} H${w / 2}`, fill: '#e2e8f0', stroke: INK, 'stroke-width': 3 * s, 'stroke-linejoin': 'round' }, g);
    for (const k of [0, 1, 2, 3]) el('rect', { x: -w / 2 + 9 * s, y: -h / 2 + (24 + k * 11) * s, width: (w - 18 * s) * (k === 3 ? 0.55 : 1), height: 4 * s, rx: 2 * s, fill: '#e11d48', opacity: k ? .35 : .9 }, g);
  } else {
    el('rect', { x: -w / 2 - 6 * s, y: -h / 2 + 8 * s, width: w + 12 * s, height: h - 16 * s, rx: 6 * s, fill: '#0b1120', stroke: INK, 'stroke-width': 3 * s }, g);
    el('text', { x: -w / 2, y: -h / 2 + 30 * s, 'font-size': 14 * s, fill: '#4ade80', 'font-family': 'monospace', 'font-weight': 700 }, g).textContent = '>_';
    for (const k of [0, 1]) el('rect', { x: -w / 2, y: -h / 2 + (40 + k * 10) * s, width: (w - 10 * s) * (k ? 0.5 : 0.9), height: 4 * s, rx: 2 * s, fill: '#4ade80', opacity: .6 }, g);
  }
  return g;
}

export function createStage(box, { onOpen = () => {} } = {}) {
  box.innerHTML = '';
  box.classList.add('st-box');
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'st-svg', 'aria-hidden': 'true' }, box);
  svg.innerHTML = `<defs>${DEFS}</defs>
    <ellipse cx="400" cy="300" rx="262" ry="98" fill="#2a1d12"/>
    <ellipse cx="400" cy="292" rx="262" ry="96" fill="url(#st-table)" stroke="#a07850" stroke-width="3"/>
    <ellipse cx="400" cy="292" rx="236" ry="84" fill="none" stroke="#5e4329" stroke-width="2" opacity=".7"/>
    <g class="st-well">
      <ellipse class="st-well-light" cx="400" cy="282" rx="110" ry="46" fill="#f59e0b" opacity=".35" filter="url(#st-blur)"/>
      <ellipse cx="400" cy="296" rx="78" ry="30" fill="#5b4a36"/>
      <path d="M322 284 L322 298 A78 30 0 0 0 478 298 L478 284 Z" fill="url(#st-stone)" stroke="#6b5a42" stroke-width="2"/>
      <g stroke="#8d7b60" stroke-width="1.5" opacity=".8"><line x1="345" y1="290" x2="345" y2="318"/><line x1="375" y1="296" x2="375" y2="326"/><line x1="425" y1="296" x2="425" y2="326"/><line x1="455" y1="290" x2="455" y2="318"/></g>
      <ellipse cx="400" cy="284" rx="78" ry="30" fill="#efe4cf" stroke="#6b5a42" stroke-width="2"/>
      <ellipse class="st-well-light" cx="400" cy="284" rx="62" ry="22" fill="url(#st-wellg)"/>
      <g class="st-swirl"></g>
    </g>
    <g class="st-people"></g>
    <g class="st-product" opacity="0"></g>`;
  const swirl = svg.querySelector('.st-swirl');
  for (let k = 0; k < 14; k++) {
    const c = el('circle', { cx: 400 + Math.cos(k) * (20 + (k * 7) % 40), cy: 282 + Math.sin(k) * 10, r: 2 + (k % 3), fill: k % 2 ? '#fde68a' : '#fff' }, swirl);
    c.style.animationDelay = `${-(k / 14) * 1.4}s`;
  }
  const layer = svg.querySelector('.st-people');
  const productLayer = svg.querySelector('.st-product');
  // 文字は HTML で重ねる
  const overlay = div('st-overlay', box);
  const bubble = div('st-bubble', overlay);
  const bubbleName = div('st-bubble-name', bubble);
  const bubbleText = div('st-bubble-text', bubble);
  const productLabel = div('st-product-label', overlay);
  const shelf = div('st-shelf', overlay);
  div('st-shelf-title', shelf, '作ったもの');
  const shelfItems = div('st-shelf-items', shelf);

  const chars = {};
  const plates = {};
  for (const id of Object.keys(SEAT).sort((a, b) => pos(a).y - pos(b).y)) {
    chars[id] = drawCharacter(layer, id);
    const plate = div('st-plate', overlay);
    plate.style.setProperty('--c', COLOR[id]);
    plates[id] = plate;
  }

  // 話す人が出てくる場所（あなたの両側）。となりの席の人は少し横によける
  const SPOT = { left: { x: 300, y: 372 }, right: { x: 500, y: 372 } };
  const spotOf = (id) => (pos(id).x <= 400 ? 'left' : 'right');
  const NEIGHBOR = { left: 'claude', right: 'manus' };
  const OFF = (id) => ({ x: pos(id).x <= 400 ? -90 : W + 90, y: 380 });
  const BADGE = { agree: '👍', disagree: '✋', question: '❓', surprise: '❗', research: '🔍', summary: '📋', back: '🔍', away: '🔍' };
  const away = {};
  const timers = {};
  let temp = null; // 一時的な吹き出し（「戻りました」など）
  let last = {};
  let lastKey = null;
  const target = {};

  function place(id, t, { instant = false } = {}) {
    const c = chars[id];
    const prev = target[id];
    target[id] = t;
    if (instant) {
      c.g.style.transition = 'none';
      c.g.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.s})`;
      void c.g.getBBox();
      c.g.style.transition = '';
      return;
    }
    if (prev && (Math.abs(prev.x - t.x) > 8 || Math.abs(prev.y - t.y) > 8)) {
      // 歩いて移動する
      c.g.classList.add('st-walk');
      clearTimeout(timers[`walk-${id}`]);
      timers[`walk-${id}`] = setTimeout(() => c.g.classList.remove('st-walk'), 950);
    }
    c.g.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.s})`;
  }

  function apply() {
    const { participants = [], speaker = null, thinking = null, building = null, line = '', gesture = 'talk' } = last;
    const focus = speaker || thinking || building;
    const spot = speaker && !away[speaker] ? spotOf(speaker) : null;
    for (const [id, c] of Object.entries(chars)) {
      const p = participants.find((x) => x.id === id);
      const offline = id !== 'human' && p && !p.connected;
      c.g.classList.toggle('st-speaking', id === speaker && !away[id]);
      c.g.classList.toggle('st-thinking', id === thinking);
      c.g.classList.toggle('st-building', id === building);
      c.g.classList.toggle('st-offline', Boolean(offline));
      c.g.classList.toggle('st-dim', Boolean(focus) && id !== focus && id !== 'human');
      for (const gname of ['agree', 'disagree', 'surprise', 'question']) c.g.classList.toggle(`st-${gname}`, id === speaker && gesture === gname);
      // 頭の上の印（動作に合わせて）
      const mark = id === speaker ? BADGE[gesture] : away[id] ? '' : null;
      c.badge.textContent = mark || '';
      c.g.classList.toggle('st-badge-on', Boolean(mark));
      // 立つ場所
      let t = { x: c.x, y: c.y, s: c.scale };
      if (away[id]) t = { ...OFF(id), s: 1 };
      else if (id === speaker && id !== 'human') t = { ...SPOT[spot], s: 1.12 };
      else if (id === speaker) t = { x: c.x, y: c.y - 8, s: c.scale * 1.08 };
      else if (spot && NEIGHBOR[spot] === id) t = { x: c.x + (spot === 'left' ? -72 : 72), y: c.y + 6, s: c.scale };
      place(id, t);
      // 目線：話している人のほうを見る
      const f = focus && target[focus];
      for (const pu of c.pupils) {
        if (!f || id === focus) { pu.style.transform = ''; continue; }
        const dx = f.x - t.x, dy = f.y - t.y, d = Math.hypot(dx, dy) || 1;
        pu.style.transform = `translate(${(dx / d) * 3}px, ${(dy / d) * 2.5}px)`;
      }
      const plate = plates[id];
      const standin = p?.transport?.startsWith('代役');
      const real = p?.transport === 'ノリ本人';
      plate.textContent = `${p?.name || id}${standin ? '（代役）' : real ? '（ノリ本人）' : ''}${offline ? '・不在' : ''}${away[id] ? '・調査中' : ''}`;
      plate.classList.toggle('on', id === speaker);
      plate.classList.toggle('off', Boolean(offline));
      plate.classList.toggle('err', Boolean(p?.lastError));
      plate.classList.toggle('away', Boolean(away[id]));
      // 出かけている間は、名札だけ画面の端に残す
      Object.assign(plate.style, pct(Math.min(W - 60, Math.max(60, t.x)), away[id] ? 300 : t.y + 66 * t.s));
      plate.title = p ? `${p.title || ''}${p.model ? `／${p.transport || 'API'} / ${p.model}` : ''}${p.lastError ? `／エラー：${p.lastError}` : ''}` : '';
    }
    box.classList.toggle('st-making', Boolean(building));
    // 吹き出し
    const b = temp || ((speaker || building) && line ? { id: speaker || building, line } : null);
    if (b && chars[b.id] && !away[b.id]) {
      const t = target[b.id];
      bubbleName.textContent = participants.find((x) => x.id === b.id)?.name || b.id;
      bubbleName.style.color = chars[b.id].color;
      bubbleText.textContent = b.line;
      bubble.style.left = `${Math.min(78, Math.max(22, (t.x / W) * 100))}%`;
      bubble.style.top = `${Math.max(1, ((t.y - 150 * t.s) / H) * 100)}%`;
      bubble.classList.add('show');
    } else bubble.classList.remove('show');
  }

  function hop(id) {
    const g = chars[id]?.g;
    if (!g) return;
    g.classList.remove('st-hop');
    void g.getBBox();
    g.classList.add('st-hop');
  }

  /**
   * 舞台を更新する。key は発言ごとに変わる目印（同じ発言で動作を繰り返さないため）。
   * gesture：talk / agree / disagree / question / surprise / research / summary / build / away（出かける）/ back（戻ってくる）
   */
  function update(args = {}) {
    const prevSpeaker = last.speaker;
    last = { ...args };
    const { speaker, gesture, key } = last;
    if (speaker && key && key !== lastKey) {
      lastKey = key;
      if (gesture === 'back' && speaker !== 'human') {
        // 画面の外から歩いて戻ってくる
        away[speaker] = false;
        place(speaker, { ...OFF(speaker), s: 1 }, { instant: true });
      } else if (gesture === 'away' && speaker !== 'human') {
        // 言い終わったら画面の外へ出かけ、しばらくして戻ってくる
        clearTimeout(timers[`away-${speaker}`]);
        clearTimeout(timers[`back-${speaker}`]);
        timers[`away-${speaker}`] = setTimeout(() => {
          away[speaker] = true;
          apply();
          timers[`back-${speaker}`] = setTimeout(() => {
            away[speaker] = false;
            temp = { id: speaker, line: '戻りました！' };
            apply();
            setTimeout(() => { temp = null; apply(); }, 2200);
          }, 7000);
        }, 2600);
      } else if (away[speaker]) {
        away[speaker] = false; // 出かけている人が話したら戻ってくる
      }
    }
    if (speaker && speaker !== prevSpeaker) setTimeout(() => hop(speaker), 700);
    apply();
  }

  // 作ったものが井戸から出てきて、棚に並ぶ
  const items = [];
  let productTimer = null;
  function produce({ kind, label, open }, { animate = true } = {}) {
    items.push({ kind, label, open });
    if (items.length > 6) items.shift();
    const addToShelf = () => {
      shelfItems.innerHTML = '';
      for (const it of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'st-item';
        b.title = it.label;
        const s = el('svg', { viewBox: '-20 -24 40 48', width: 22, height: 26 }, b);
        productShape(s, it.kind, 0.5);
        b.onclick = () => onOpen(it.open);
        shelfItems.appendChild(b);
      }
      shelf.classList.toggle('has', items.length > 0);
    };
    if (!animate) return addToShelf();
    clearTimeout(productTimer);
    productLayer.innerHTML = '';
    productShape(productLayer, kind, 1);
    productLayer.style.transition = 'none';
    productLayer.style.transform = 'translate(400px, 300px) scale(.2)';
    productLayer.setAttribute('opacity', 1);
    productLabel.textContent = label;
    productLabel.classList.remove('show');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      productLayer.style.transition = '';
      productLayer.style.transform = 'translate(400px, 205px) scale(.95)';
      productLabel.classList.add('show');
    }));
    productTimer = setTimeout(() => {
      productLayer.setAttribute('opacity', 0);
      productLabel.classList.remove('show');
      addToShelf();
      shelfItems.lastElementChild?.classList.add('st-new');
    }, 3200);
  }
  function clearShelf() {
    items.length = 0;
    shelfItems.innerHTML = '';
    shelf.classList.remove('has');
  }
  return { update, produce, clearShelf };
}

/** 発言の言葉から、動作を決める */
export function gestureOf(text) {
  const t = String(text || '').slice(0, 200);
  if (/(調べ|調査し|リサーチし|探し|確認し|見)て(き|来)ます|行ってきます|行ってくる/.test(t)) return 'away';
  if (/(調べ|調査し|リサーチし|探し|見)て(き|来)ました|戻りました|ただいま/.test(t)) return 'back';
  if (/調べ|調査|検索|リサーチ|データ|出典/.test(t)) return 'research';
  if (/作り|作っ|作ります|試作|実装/.test(t)) return 'build';
  if (/まとめ|整理|論点|結論/.test(t)) return 'summary';
  if (/反対|違う|いや[、。]|ちょっと待|無理|弱い|甘い|無難/.test(t)) return 'disagree';
  if (/賛成|いいね|同意|なるほど|その通り|いいと思/.test(t)) return 'agree';
  if (/[？?]\s*$/.test(t.split(/(?<=[。！!])/)[0] || t)) return 'question';
  if (/！|!|驚|えっ|すごい/.test(t)) return 'surprise';
  return 'talk';
}
