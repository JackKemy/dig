// KEMY AI井戸端会議 クライアント（PC・iPhone Safari 共通）
import { createStage, gestureOf } from './stage.js';
const $ = (id) => document.getElementById(id);

let state = null;
let es = null;
// 声は最初からオン（オフにした時だけ、その端末で覚えておく）
let voiceOn = localStorage.getItem('voiceOn') !== '0';
let selectedArtifact = null;
const spoken = new Set();

// 声の動きの記録（iPhone で鳴らない時に、どこで止まったかを PC で読めるようにする）
const diagBuffer = [];
let diagTimer = null;
function dlog(event, detail = {}) {
  diagBuffer.push({ t: new Date().toISOString(), event, ...detail });
  if (diagBuffer.length > 50) diagBuffer.shift();
  clearTimeout(diagTimer);
  diagTimer = setTimeout(flushDiag, 3000);
}
function flushDiag() {
  if (!diagBuffer.length) return;
  const lines = diagBuffer.splice(0);
  fetch('/api/client-log', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ua: navigator.userAgent.slice(0, 200), lines }),
  }).catch(() => {});
}

// ---------- API ----------
async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    showLogin();
    throw new Error('unauthorized');
  }
  return res.json();
}

function showLogin() {
  $('login').hidden = false;
  $('login-token').focus();
  es?.close();
  es = null;
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: $('login-token').value }),
  });
  if (!res.ok) {
    $('login-error').textContent = '合言葉が違います';
    return;
  }
  $('login').hidden = true;
  connect();
});

// ---------- リアルタイム受信 ----------
// PCにつながらない時（PCが寝ている・電波が無い）も、画面は開いたまま前回の会議を見せ、
// つながったら自動で続きを出す。「使えません」とは出さない。
let online = false;
let retryMs = 3000;
let retryTimer = null;
const SNAPSHOT_KEY = 'lastState';

function saveSnapshot() {
  if (!state) return;
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ ...state, messages: state.messages.slice(-150) }));
  } catch {}
}
function loadSnapshot() {
  try {
    return JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || 'null');
  } catch {
    return null;
  }
}
function showConnecting() {
  online = false;
  $('status').textContent = 'PCにつないでいます…';
  $('status').className = 'status';
}
// 画面を開いている間だけ、少しずつ間をあけてつなぎ直す（アプリを閉じている間は何もしない）
function retryLater() {
  clearTimeout(retryTimer);
  if (document.hidden) return;
  retryTimer = setTimeout(connect, retryMs);
  retryMs = Math.min(retryMs * 2, 30000);
}

async function connect() {
  clearTimeout(retryTimer);
  let fresh;
  try {
    fresh = await api('/api/state');
  } catch (err) {
    if (err.message === 'unauthorized') return; // 合言葉の画面を出している
    if (!state) {
      state = loadSnapshot();
      if (state) {
        state.messages.forEach((m) => spoken.add(m.id));
        renderAll();
      }
    }
    showConnecting();
    retryLater();
    return;
  }
  state = fresh;
  online = true;
  retryMs = 3000;
  // 起動前の発言は読み上げない
  state.messages.forEach((m) => spoken.add(m.id));
  renderAll();
  if (!selectedArtifact && state.artifacts.length) selectArtifact(state.artifacts.at(-1).id);
  es?.close();
  es = new EventSource('/api/events');
  es.onmessage = (e) => {
    online = true;
    handleEvent(JSON.parse(e.data));
  };
  es.onerror = () => showConnecting();
  es.onopen = () => {
    online = true;
    flushOutbox();
  };
  flushOutbox();
}

// アプリを開き直した時・電波が戻った時は、すぐつなぎ直す
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !online) {
    retryMs = 3000;
    connect();
  }
});
window.addEventListener('online', () => {
  if (!online) {
    retryMs = 3000;
    connect();
  }
});

// つながっていない間に書いた発言は、つながったら順番に送る
const OUTBOX_KEY = 'outbox';
const outbox = () => {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
  } catch {
    return [];
  }
};
function renderOutbox() {
  const n = outbox().length;
  const el = $('outbox');
  if (!el) return;
  el.hidden = n === 0;
  el.textContent = `送信待ち ${n} 件（PCにつながったら送ります）`;
}
let flushing = false;
async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  try {
    let list = outbox();
    while (list.length) {
      await api('/api/message', { text: list[0] });
      list = outbox().slice(1);
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
      renderOutbox();
    }
  } catch {
    // まだつながらない：残しておいて、次につながった時に送る
  } finally {
    flushing = false;
    renderOutbox();
  }
}

function handleEvent(ev) {
  if (ev.type === 'state') {
    state = ev.state;
    renderAll();
  } else if (!state) {
    return;
  } else if (ev.type === 'message') {
    if (!state.messages.some((m) => m.id === ev.message.id)) state.messages.push(ev.message);
    if (ev.message.speaker !== 'human' && ev.message.speaker !== 'system') {
      const p = participant(ev.message.speaker);
      if (p) Object.assign(p, { lastReplyAt: ev.message.ts, lastError: undefined, verifiedAt: p.verifiedAt || ev.message.ts });
    }
    appendMessage(ev.message);
    saveSnapshot();
    if (ev.message.speaker !== 'system') showLine(ev.message);
    if (state.thinking === ev.message.speaker) state.thinking = null; // 返事が来たら「考え中」は終わり
    else if (ev.message.forAi && PC_RESULT.test(ev.message.text)) {
      stage.produce({ kind: 'pc', label: 'PC操作の結果', open: { type: 'msg', id: ev.message.id } });
    }
    speakMessage(ev.message);
    renderSeats();
  } else if (ev.type === 'status') {
    state.status = ev.status;
    state.thinking = ev.thinking;
    if (ev.approval) state.approval = ev.approval;
    if (ev.building !== undefined) state.building = ev.building;
    if (ev.usage) {
      state.usage = ev.usage;
      renderUsage();
    }
    if (ev.status === 'stopped') stopSpeech();
    renderStatus();
    renderSeats();
  } else if (ev.type === 'approval-required') {
    showApproval(ev.suggested);
  } else if (ev.type === 'pc-actions') {
    renderPcActions(ev.actions);
    renderSeats();
  } else if (ev.type === 'artifact') {
    state.artifacts.push(ev.artifact);
    stage.produce({ kind: 'web', label: ev.artifact.title, open: { type: 'artifact', id: ev.artifact.id } });
    renderArtifacts();
    selectArtifact(ev.artifact.id);
  }
}

const participant = (id) => state?.participants.find((p) => p.id === id);

// ---------- 描画 ----------
// ---------- PC操作（AIの依頼を、オーナーが1つずつ許可する） ----------
let pcActions = [];
function loadPcActions() {
  fetch('/api/pc-actions', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => d?.enabled && renderPcActions(d.actions))
    .catch(() => {});
}
function renderPcActions(actions) {
  pcActions = actions || [];
  const shown = pcActions.filter((a) => a.status === 'pending' || a.status === 'running');
  const panel = $('pc-panel');
  panel.hidden = shown.length === 0;
  const list = $('pc-list');
  list.innerHTML = '';
  for (const a of shown) {
    const p = participant(a.by);
    const card = document.createElement('div');
    card.className = `pc-card ${a.sensitive ? 'sensitive' : ''}`;
    card.innerHTML = `
      <div class="pc-who"><b></b> の依頼 <span class="pc-status"></span></div>
      <div class="pc-purpose"></div>
      <pre class="pc-cmd"></pre>
      ${a.sensitive ? '<label class="pc-warn"><input type="checkbox" class="pc-allow"> ⚠ 鍵・設定に触る操作です。触ることを許可する</label>' : ''}
      <div class="pc-buttons">
        <button type="button" class="pc-approve">許可して実行</button>
        <button type="button" class="pc-reject danger">却下</button>
      </div>`;
    card.querySelector('b').textContent = p?.name || a.by;
    card.querySelector('.pc-purpose').textContent = a.purpose ? `目的：${a.purpose}` : '';
    card.querySelector('.pc-cmd').textContent = a.command;
    card.querySelector('.pc-status').textContent = a.status === 'running' ? '（実行中…）' : '';
    const approve = card.querySelector('.pc-approve');
    const reject = card.querySelector('.pc-reject');
    if (a.status === 'running') approve.disabled = reject.disabled = true;
    approve.onclick = async () => {
      const allowSensitive = card.querySelector('.pc-allow')?.checked === true;
      if (a.sensitive && !allowSensitive) {
        alert('鍵・設定に触る操作です。許可する場合は、チェックを入れてから押してください。');
        return;
      }
      approve.disabled = reject.disabled = true;
      const res = await fetch('/api/pc-actions/approve', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: a.id, allowSensitive }),
      });
      if (!res.ok) alert((await res.json().catch(() => ({}))).error || '実行できませんでした');
    };
    reject.onclick = async () => {
      approve.disabled = reject.disabled = true;
      await fetch('/api/pc-actions/reject', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: a.id }),
      });
    };
    list.appendChild(card);
  }
}

function renderAll() {
  loadPcActions();
  renderStatus();
  renderSeats();
  fillShelf();
  $('log').innerHTML = '';
  state.messages.forEach(appendMessage);
  renderArtifacts();
  $('auto').checked = state.settings.auto;
  $('topic').value = state.topic || '';
  $('max-turns').value = state.settings.maxTurns;
  $('turn-delay').value = state.settings.turnDelayMs;
  renderUsage();
  renderOutbox();
  saveSnapshot();
}

function renderUsage() {
  const a = state.approval;
  const approval = a?.required ? `／承認残り：${a.remaining} 回` : '';
  $('usage').textContent = `本日のAI呼び出し：${state.usage.calls} / ${state.usage.limit} 回${approval}`;
}

function renderStatus() {
  const map = { running: '会議進行中', stopped: '停止中', idle: '待機中' };
  $('status').textContent = (map[state.status] || state.status) + (state.building ? '・試作品を制作中' : '');
  $('status').className = `status ${state.status}`;
}

// ---------- 会議の舞台（井戸のまわりの7人） ----------
const stage = createStage($('stage-box'), { onOpen: openProduct });
// 吹き出しに出す発言（声がオフの時は、発言が来てから少しの間だけ出す）
let shown = { id: null, line: '', timer: null };
const PC_RESULT = /^PC操作の結果/;

function bubbleLine(text) {
  const t = String(text || '').replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim();
  const first = t.split(/(?<=[。！？!?])/)[0] || t;
  return first.length > 42 ? `${first.slice(0, 41)}…` : first;
}
function showLine(m) {
  clearTimeout(shown.timer);
  shown = { id: m.speaker, line: bubbleLine(m.text), msg: m, timer: null };
  const ms = Math.min(10000, Math.max(4000, m.text.length * 120));
  shown.timer = setTimeout(() => { if (speakingId !== shown.id) { shown = { id: null, line: '', timer: null }; renderSeats(); } }, ms);
}
function renderSeats() {
  if (!state) return;
  const running = pcActions.find((a) => a.status === 'running');
  const speaker = speakingId || shown.id;
  const msg = speaker === shown.id ? shown.msg : [...state.messages].reverse().find((m) => m.speaker === speaker);
  const gesture = msg ? gestureOf(msg.text) : 'talk';
  // 「作ります」と言った人は、話している間ハンマーを持つ
  const building = running?.by || (state.building ? 'chatgpt' : null) || (gesture === 'build' ? speaker : null);
  stage.update({
    participants: state.participants,
    speaker,
    thinking: state.thinking || null,
    building,
    gesture,
    key: msg?.id,
    line: (msg && bubbleLine(msg.text)) || (building ? (running ? 'PCで作業しています…' : '試作品を作っています…') : ''),
  });
}
/** 会議を読み込んだ時に、これまでに作ったものを棚に並べる（動きなし） */
function fillShelf() {
  stage.clearShelf();
  const list = [
    ...state.artifacts.map((a) => ({ ts: a.ts, kind: 'web', label: a.title, open: { type: 'artifact', id: a.id } })),
    ...state.messages.filter((m) => m.speaker === 'system' && m.forAi && PC_RESULT.test(m.text))
      .map((m) => ({ ts: m.ts, kind: 'pc', label: 'PC操作の結果', open: { type: 'msg', id: m.id } })),
  ].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)).slice(-6);
  for (const it of list) stage.produce(it, { animate: false });
}
function openProduct(open) {
  if (!open) return;
  if (open.type === 'artifact') {
    selectArtifact(open.id);
    document.querySelector('.artifacts')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else if (open.type === 'msg') {
    const el = document.querySelector(`.msg[data-mid="${CSS.escape(open.id)}"]`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function appendMessage(m) {
  const log = $('log');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const el = document.createElement('div');
  const isSystem = m.speaker === 'system';
  const p = isSystem ? null : participant(m.speaker);
  el.className = `msg ${m.speaker === 'human' ? 'human' : ''} ${isSystem ? 'system' : ''}`;
  el.dataset.mid = m.id;
  el.style.setProperty('--c', p?.color || '#888');
  const time = new Date(m.ts).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const text = escapeHtml(m.text).replace(/@([A-Za-z]+)/g, '<span class="mention">@$1</span>');
  el.innerHTML = isSystem
    ? `<div class="bubble">${text}${m.artifactId ? ` <button class="art-link" data-art="${escapeHtml(m.artifactId)}">開く</button>` : ''}</div>`
    : `<span class="dot"></span><div class="bubble">
         <div class="who"><b>${escapeHtml((p?.name || m.speaker) + (m.standin ? '（代役）' : m.speaker === 'muse' && (m.via === 'relay' || m.via === 'bridge') ? '（ノリ本人）' : ''))}</b> ${p?.title ? escapeHtml(p.title) : ''} · ${time}</div>
         <div class="text">${text}</div>
         ${m.artifactId ? `<button class="art-link" data-art="${escapeHtml(m.artifactId)}">成果物を開く</button>` : ''}
       </div>`;
  log.appendChild(el);
  if (nearBottom || m.speaker === 'human') log.scrollTop = log.scrollHeight;
}

$('log').addEventListener('click', (e) => {
  const id = e.target.dataset?.art;
  if (id) selectArtifact(id);
});

function renderArtifacts() {
  const list = $('artifact-list');
  list.innerHTML = '';
  for (const a of [...state.artifacts].reverse()) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    const by = participant(a.by)?.name || a.by;
    b.textContent = `${a.title}（${by}）`;
    b.dataset.art = a.id;
    if (a.id === selectedArtifact) b.classList.add('active');
    b.onclick = () => selectArtifact(a.id);
    li.appendChild(b);
    list.appendChild(li);
  }
  document.querySelector('.artifacts').classList.toggle('has-items', state.artifacts.length > 0);
}

function selectArtifact(id) {
  selectedArtifact = id;
  // プレビューと完成版は同じURL（同一ソース）
  const url = `/artifacts/${encodeURIComponent(id)}`;
  $('preview').src = url;
  $('open-artifact').href = url;
  $('open-artifact').hidden = false;
  renderArtifacts();
}

// ---------- 操作 ----------
$('btn-stop').onclick = () => {
  stopSpeech();
  api('/api/stop', {});
};
$('btn-run').onclick = () => {
  // 承認制の時は、▶を押すたびに必ず確認の画面を出す（確認なしにAIを呼ばない）
  if (state?.approval?.required) showApproval(state.settings.maxTurns);
  else api('/api/run', {});
};

// ---------- 承認（AIを呼ぶ前に、相手・モデル・回数を確認） ----------
function showApproval(suggested) {
  const dlg = $('approve-dialog');
  if (dlg.open) return;
  const list = $('approve-list');
  list.innerHTML = '';
  const connected = state.participants.filter((p) => p.id !== 'human' && p.connected);
  for (const p of connected) {
    const li = document.createElement('li');
    li.textContent = `${p.name}：${p.transport || 'API'} / ${p.model || '-'}`;
    list.appendChild(li);
  }
  if (!connected.length) {
    const li = document.createElement('li');
    li.textContent = '接続済みのAIがいません';
    list.appendChild(li);
  }
  $('approve-calls').value = suggested || state.settings.maxTurns;
  $('approve-calls').disabled = $('approve-continuous').checked;
  dlg.showModal();
}
$('approve-ok').onclick = async (e) => {
  e.preventDefault();
  await api('/api/approve', { calls: Number($('approve-calls').value), continuous: $('approve-continuous').checked });
  $('approve-dialog').close();
  await api('/api/run', {});
};
$('approve-continuous').onchange = (e) => { $('approve-calls').disabled = e.target.checked; };
$('approve-cancel').onclick = (e) => {
  e.preventDefault();
  $('approve-dialog').close();
};

// ---------- 試作品の制作（ChatGPT / Codex に1回依頼） ----------
$('btn-build').onclick = async () => {
  const idea = $('build-idea').value.trim() || state.topic;
  if (!idea) {
    alert('作りたいものを書いてください');
    return;
  }
  const chat = participant('chatgpt');
  const ok = confirm(`ChatGPT（${chat?.transport || 'API'} / ${chat?.model || '-'}）に試作品の制作を1回依頼します。利用料金が発生する場合があります。よろしいですか？`);
  if (!ok) return;
  const res = await api('/api/build', { idea, approved: true });
  if (res.error) alert(res.error);
  else {
    $('build-idea').value = '';
    $('menu').hidden = true;
  }
};
$('btn-pc-test').onclick = async () => {
  const res = await api('/api/pc-actions/test', {});
  if (res.error) return alert(res.error);
  $('menu').hidden = true;
};
$('auto').onchange = (e) => api('/api/settings', { auto: e.target.checked });
$('btn-menu').onclick = () => {
  const m = $('menu');
  m.hidden = !m.hidden;
  $('btn-menu').setAttribute('aria-expanded', String(!m.hidden));
  if (!m.hidden) renderVoiceLab();
};
$('btn-save-settings').onclick = async () => {
  await api('/api/settings', {
    topic: $('topic').value,
    maxTurns: Number($('max-turns').value),
    turnDelayMs: Number($('turn-delay').value),
  });
  $('menu').hidden = true;
};
$('btn-reset').onclick = async () => {
  if (!confirm('現在の会議を保存して、新しい会議を始めますか？')) return;
  stopSpeech();
  await api('/api/reset', {});
  $('menu').hidden = true;
};

const input = $('input');
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  autosize();
  try {
    if (!online) throw new Error('offline');
    await api('/api/message', { text });
  } catch (err) {
    if (err.message === 'unauthorized') return;
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([...outbox(), text]));
    renderOutbox();
    connect();
  }
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
});
function autosize() {
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}
input.addEventListener('input', autosize);

// ---------- 音声（独自の合成音声：声の高さ・テンポで個性付け） ----------
let speakingId = null;
const synth = window.speechSynthesis;
let jaVoices = [];

function loadVoices() {
  if (!synth) return;
  jaVoices = synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('ja'))
    .sort((a, b) => a.voiceURI.localeCompare(b.voiceURI, 'ja'));
}
if (synth) {
  loadVoices();
  synth.addEventListener?.('voiceschanged', loadVoices);
}

function updateVoiceButton() {
  // 今の状態と、押すとどうなるかを両方書く（「音声ON」だけだと、押すとオンになると読めてしまう）
  $('btn-voice').textContent = voiceOn ? '🔊 声：オン（押すと消す）' : '🔇 声：オフ（押すと出す）';
  $('btn-voice').setAttribute('aria-pressed', String(voiceOn));
}
updateVoiceButton();

$('btn-voice').onclick = () => {
  voiceOn = !voiceOn;
  localStorage.setItem('voiceOn', voiceOn ? '1' : '0');
  dlog('voice-button', { voiceOn });
  if (voiceOn) unlockAudio();
  else stopSpeech();
  updateVoiceButton();
};

function speakMessage(m) {
  if (spoken.has(m.id)) return;
  spoken.add(m.id);
  if (m.speaker === 'human' || m.speaker === 'system') return;
  if (!voiceOn) {
    dlog('skip-voice-off', { who: m.speaker });
    return;
  }
  const p = participant(m.speaker);
  if (!p) return;
  if (!p.officialVoice && !synth) return;
  if (p.officialVoice) enqueueMessageAudio(p, m.id);
  else enqueueSpeech(p, m.text);
}

// 各AIの声（サーバーで作った音声）の再生。Web Audio を使う。
// iPhone は画面をタップした時にだけ音を出す許可が出るので、タップのたびに許可を取り直しておく。
// 一度許可が出れば、そのあと届いた発言の声も自動で鳴る。
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
let currentSource = null;
let playToken = 0;
let playingQueuedAt = null;
const audioCache = new Map();

function ctx() {
  if (!audioCtx && AudioCtx) audioCtx = new AudioCtx();
  return audioCtx;
}

// 確認ページで鳴ったのと同じやり方：タップの中で resume() し、許可が出てから続きを鳴らす
function unlockAudio() {
  const c = ctx();
  if (!c) return;
  const before = c.state;
  // iPhone：無音を一瞬鳴らすと、その後の再生が許可される
  try {
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch {}
  c.resume()
    .then(() => {
      if (before !== c.state) dlog('audio-unlocked', { from: before, to: c.state });
      if (c.state === 'running') {
        hideTapHint();
        if (voiceOn && speechQueue.length && !speechBusy) playNext();
      }
    })
    .catch((err) => dlog('audio-unlock-failed', { state: c.state, err: String(err) }));
}
for (const type of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(type, unlockAudio, { passive: true });

// 声のデータは届いたらすぐ取りに行く（前の人が話している間に用意しておく）
function loadAudio(url) {
  if (!audioCache.has(url)) {
    const job = fetch(url, { credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) {
          const detail = await r.json().catch(() => ({}));
          throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, detail: detail.error });
        }
        return r.arrayBuffer();
      })
      .then((buf) => new Promise((resolve, reject) => ctx().decodeAudioData(buf, resolve, reject)));
    job.catch(() => audioCache.delete(url));
    audioCache.set(url, job);
    if (audioCache.size > 40) audioCache.delete(audioCache.keys().next().value);
  }
  return audioCache.get(url);
}

// 発言の声：まず「まとめて1つか、1文ずつか」を聞き、1文ずつなら順番に並べる
// （1文目ができたらすぐ流し始め、流している間に次の文を取りに行く）
function enqueueMessageAudio(p, msgId) {
  if (!ctx()) {
    dlog('no-web-audio');
    return;
  }
  const id = encodeURIComponent(msgId);
  const plan = fetch(`/api/tts-plan?msg=${id}`, { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : { mode: 'whole' }))
    .catch(() => ({ mode: 'whole' }))
    .then((pl) => {
      const urls = pl.mode === 'parts'
        ? Array.from({ length: pl.parts }, (_, k) => `/api/tts?msg=${id}&part=${k}`)
        : [`/api/tts?msg=${id}`];
      loadAudio(urls[0]).catch(() => {});
      dlog('plan', { who: p.id, mode: pl.mode, parts: urls.length });
      return urls;
    });
  // 声が遅れて、45秒以上待っている古い発言の声が並んでいたら、飛ばして新しい発言に進む
  const now = Date.now();
  for (let i = speechQueue.length - 1; i >= 0; i--) {
    const q = speechQueue[i].queuedAt || now;
    if (now - q > 45000 && q !== playingQueuedAt) {
      dlog('skip-old', { who: speechQueue[i].p?.id });
      speechQueue.splice(i, 1);
    }
  }
  speechQueue.push({ p, plan, queuedAt: now });
  reportVoice();
  if (!speechBusy) playNext();
}

// サーバーに「まだ流していない声の数」を知らせる（会議の速さを声に合わせるため）
const clientId = Math.random().toString(36).slice(2, 12);
let voiceStatusTimer = null;
let lastPending = -1;
function reportVoice() {
  clearTimeout(voiceStatusTimer);
  voiceStatusTimer = setTimeout(() => {
    const waitingTap = audioCtx && audioCtx.state !== 'running';
    const pending = !voiceOn || waitingTap ? 0 : speechQueue.length + (speechBusy ? 1 : 0);
    if (pending === lastPending && pending === 0) return;
    lastPending = pending;
    fetch('/api/voice-status', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client: clientId, pending }),
    }).catch(() => {});
  }, 300);
}
// 流している間は、ときどき知らせ直す（サーバーは30秒知らせがない画面を数えない）
setInterval(() => { if (voiceOn) { lastPending = -1; reportVoice(); } }, 10000);

function enqueueAudio(p, url) {
  if (!ctx()) {
    dlog('no-web-audio');
    return;
  }
  dlog('enqueue', { who: p.id, state: audioCtx.state, queue: speechQueue.length, busy: speechBusy });
  loadAudio(url).catch(() => {});
  speechQueue.push({ p, url });
  if (!speechBusy) playNext();
}

// 「タップすると声が出ます」の案内（iPhone で音の許可がまだない時）
function showTapHint(text = '🔊 画面をタップすると声が出ます') {
  let el = document.getElementById('tap-hint');
  if (!el) {
    el = document.createElement('button');
    el.id = 'tap-hint';
    el.type = 'button';
    el.onclick = unlockAudio;
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.hidden = false;
}
function hideTapHint() {
  const el = document.getElementById('tap-hint');
  if (el) el.hidden = true;
}

// 声の選択：端末の日本語音声から各AIに割り当て（試聴メニューで変更でき、端末に保存）
function voiceFor(p) {
  const saved = localStorage.getItem(`voice:${p.id}`);
  const found = jaVoices.find((v) => v.voiceURI === saved);
  if (found) return found;
  // 端末側の一覧や会議の席順が変わっても、同じ声を優先する。
  const male = jaVoices.filter((v) => /otoya|ichiro|keita|daichi|naoki|男声|男性|\bmale\b/i.test(v.name));
  const pool = p.voice?.design?.gender === 'male' && male.length ? male : jaVoices;
  const idx = state.participants.filter((x) => x.id !== 'human').map((x) => x.id).sort().indexOf(p.id);
  return pool.length ? pool[Math.max(0, idx) % pool.length] : null;
}

function voiceSetting(p, key) {
  const saved = Number(localStorage.getItem(`${key}:${p.id}`));
  return saved >= 0.5 && saved <= 1.5 ? saved : (p.voice?.[key] ?? 1);
}

function addVoiceControls(row, p) {
  for (const [key, title] of [['pitch', '高さ'], ['rate', '速さ']]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const value = document.createElement('span');
    input.type = 'range';
    input.min = '0.5';
    input.max = '1.5';
    input.step = '0.01';
    input.value = voiceSetting(p, key);
    input.setAttribute('aria-label', `${p.name}の声の${title}`);
    const display = () => { value.textContent = `${title} ${Number(input.value).toFixed(2)}`; };
    display();
    input.oninput = () => {
      localStorage.setItem(`${key}:${p.id}`, input.value);
      display();
    };
    label.append(value, input);
    row.append(label);
  }
  const reset = document.createElement('button');
  reset.textContent = '初期値に戻す';
  reset.className = 'voice-reset';
  reset.onclick = () => {
    for (const key of ['voice', 'pitch', 'rate']) localStorage.removeItem(`${key}:${p.id}`);
    renderVoiceLab();
  };
  row.append(reset);
}

// 文ごとに区切り、AIごとの「間」と、問いかけの抑揚を付けて順番に読み上げる
const speechQueue = [];
let speechTimer = null;
let speechBusy = false;

function splitSentences(text) {
  return text
    .replace(/@/g, '')
    .split(/(?<=[。！？!?])[\s…]*|…+|\n+/) // 「……」は読まずに間として扱う
    .map((t) => t.trim())
    .filter(Boolean);
}

function enqueueSpeech(p, text) {
  for (const sentence of splitSentences(text)) speechQueue.push({ p, sentence });
  if (!speechBusy) playNext();
}

function playNext() {
  reportVoice();
  const item = speechQueue.shift();
  if (!item) {
    speechBusy = false;
    setSpeaking(null);
    return;
  }
  speechBusy = true;
  if (item.plan) {
    // 流し方が決まったら、その順番で並べ直して続ける
    const token = playToken;
    item.plan.then((urls) => {
      if (token !== playToken) return;
      speechQueue.unshift(...urls.map((url) => ({ p: item.p, url, queuedAt: item.queuedAt })));
      speechBusy = false;
      playNext();
    });
    return;
  }
  if (item.url) {
    const { p } = item;
    const token = ++playToken;
    playingQueuedAt = item.queuedAt; // 流している発言の続きの文は飛ばさない
    // 次の文の声を先に取りに行く
    if (speechQueue[0]?.url) loadAudio(speechQueue[0].url).catch(() => {});
    const c = ctx();
    // まだ音の許可がない（iPhone でタップしていない）時は、順番を保ったまま待つ
    if (c.state !== 'running') {
      // パソコンなど、タップなしで許可が出る端末は、許可が出しだい続きを鳴らす
      c.resume().then(() => {
        if (c.state === 'running' && voiceOn && !speechBusy && speechQueue.length) {
          hideTapHint();
          playNext();
        }
      }).catch(() => {});
      if (c.state !== 'running') {
        dlog('waiting-for-tap', { state: c.state });
        speechQueue.unshift(item);
        speechBusy = false;
        showTapHint();
        return;
      }
    }
    const next = () => {
      if (token !== playToken) return;
      currentSource = null;
      // 同じ人の続きの文なら、間を空けずにつなぐ（顔も話しているまま）
      const same = speechQueue[0]?.p?.id === p.id;
      if (!same) setSpeaking(null);
      speechTimer = setTimeout(playNext, same ? 60 : 350);
    };
    loadAudio(item.url)
      .then((buf) => {
        if (token !== playToken) return;
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        src.onended = next;
        currentSource = src;
        setSpeaking(p.id);
        src.start(0);
        dlog('play', { who: p.id, sec: Math.round(buf.duration), state: c.state });
      })
      .catch((err) => {
        dlog('play-failed', { who: p.id, status: err.status, err: String(err).slice(0, 120) });
        // 声を作れなかった時（上限など）は機械の声に切り替えず、文字だけにする
        showTapHint(err.status === 503 && /AivisSpeech/.test(err.detail || '')
          ? '🔇 PCの声のソフト（AivisSpeech）が起動していません。PCで開いてください'
          : err.status === 504
            ? '🔇 PCが混んでいて、声が間に合いませんでした（文字で表示しています）'
          : err.status === 429
            ? '🔇 今日の声の回数を使い切りました（文字で表示しています）'
            : '🔇 この発言の声を作れませんでした（文字で表示しています）');
        setTimeout(hideTapHint, 4000);
        next();
      });
    return;
  }
  const { p, sentence } = item;
  const v = p.voice || {};
  const u = new SpeechSynthesisUtterance(sentence);
  u.lang = 'ja-JP';
  const voice = voiceFor(p);
  if (voice) u.voice = voice;
  const question = /[？?]$/.test(sentence);
  u.pitch = Math.min(2, voiceSetting(p, 'pitch') + (question ? 0.12 : 0));
  u.rate = voiceSetting(p, 'rate');
  u.onstart = () => setSpeaking(p.id);
  u.onend = u.onerror = () => {
    const next = speechQueue[0];
    const gap = next && next.p.id === p.id ? (v.pauseMs ?? 250) : 500;
    if (!next || next.p.id !== p.id) setSpeaking(null);
    speechTimer = setTimeout(playNext, gap);
  };
  synth.speak(u);
}

function setSpeaking(id) {
  speakingId = id;
  renderSeats();
}

function stopSpeech() {
  speechQueue.length = 0;
  clearTimeout(speechTimer);
  speechBusy = false;
  synth?.cancel();
  playToken++;
  try { currentSource?.stop(); } catch {}
  currentSource = null;
  hideTapHint();
  setSpeaking(null);
  lastPending = -1;
  reportVoice();
}

// ---------- 声の試聴 ----------
function renderVoiceLab() {
  const box = $('voice-lab');
  if (!box || !state) return;
  box.innerHTML = '';
  for (const p of state.participants.filter((x) => x.id !== 'human')) {
    const row = document.createElement('div');
    row.className = 'voice-row';
    row.style.setProperty('--c', p.color);
    const label = document.createElement('div');
    label.innerHTML = `<b></b>${p.officialVoice ? ` <span class="tag official">${p.voiceTag || '公式の声'}</span>` : p.voice?.provisional ? ' <span class="tag">仮</span>' : ''}<div class="style"></div>`;
    label.querySelector('b').textContent = p.name;
    label.querySelector('.style').textContent = p.officialVoice || p.voice?.style || '';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `${p.name}の声`);
    const current = voiceFor(p);
    if (!jaVoices.length && !p.officialVoice) select.add(new Option('端末の標準音声（日本語）', ''));
    for (const v of jaVoices) {
      const o = document.createElement('option');
      o.value = v.voiceURI;
      o.textContent = v.name;
      if (current && v.voiceURI === current.voiceURI) o.selected = true;
      select.appendChild(o);
    }
    if (!jaVoices.length || p.officialVoice) select.disabled = true;
    select.onchange = () => localStorage.setItem(`voice:${p.id}`, select.value);
    const play = document.createElement('button');
    play.textContent = p.hasReference ? '▶ 今の声' : '▶ 試聴';
    play.disabled = !p.officialVoice && !synth;
    play.onclick = () => {
      stopSpeech();
      if (p.officialVoice) enqueueAudio(p, `/api/tts?agent=${encodeURIComponent(p.id)}`);
      else enqueueSpeech(p, p.voice?.sample || `${p.name}です。`);
    };
    row.append(label, play);
    // 「見本」：保存しておいた録音。「今の声」と聴き比べて、声がずれていないか耳で確かめる
    if (p.hasReference) {
      const reference = document.createElement('button');
      reference.textContent = '▶ 見本';
      reference.className = 'voice-reference';
      reference.onclick = () => {
        stopSpeech();
        unlockAudio();
        enqueueAudio(p, `/api/voice-reference?agent=${encodeURIComponent(p.id)}`);
      };
      row.append(reference);
    }
    if (!p.officialVoice && synth) {
      row.append(select);
      addVoiceControls(row, p);
    }
    box.appendChild(row);
  }
}
if (synth) synth.addEventListener?.('voiceschanged', renderVoiceLab);

// ---------- マイク（人間の音声参加） ----------
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const mic = $('btn-mic');
  mic.hidden = false;
  let rec = null;
  mic.onclick = () => {
    if (rec) {
      rec.stop();
      return;
    }
    stopSpeech(); // AIの声を拾わないように
    rec = new Recognition();
    rec.lang = 'ja-JP';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      input.value = finalText + interim;
      autosize();
    };
    rec.onend = () => {
      mic.classList.remove('listening');
      rec = null;
      if (finalText.trim()) $('composer').requestSubmit();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed') alert('マイクの使用が許可されていません。HTTPSで開き、マイクを許可してください。');
    };
    mic.classList.add('listening');
    rec.start();
  };
}

connect();

// ホーム画面のアプリとして使う時、PCが寝ていたら「つながりません」の画面を出す見張り役
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
