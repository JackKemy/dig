// KEMY AI井戸端会議 クライアント（PC・iPhone Safari 共通）
const $ = (id) => document.getElementById(id);

let state = null;
let es = null;
let voiceOn = localStorage.getItem('voiceOn') === '1';
let selectedArtifact = null;
const spoken = new Set();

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
async function connect() {
  try {
    state = await api('/api/state');
  } catch {
    return;
  }
  // 起動前の発言は読み上げない
  state.messages.forEach((m) => spoken.add(m.id));
  renderAll();
  if (!selectedArtifact && state.artifacts.length) selectArtifact(state.artifacts.at(-1).id);
  es?.close();
  es = new EventSource('/api/events');
  es.onmessage = (e) => handleEvent(JSON.parse(e.data));
  es.onerror = () => {
    $('status').textContent = '再接続中…';
    $('status').className = 'status';
  };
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
    speakMessage(ev.message);
    renderSeats();
  } else if (ev.type === 'status') {
    state.status = ev.status;
    state.thinking = ev.thinking;
    if (ev.status === 'stopped') stopSpeech();
    renderStatus();
    renderSeats();
  } else if (ev.type === 'artifact') {
    state.artifacts.push(ev.artifact);
    renderArtifacts();
    selectArtifact(ev.artifact.id);
  }
}

const participant = (id) => state?.participants.find((p) => p.id === id);

// ---------- 描画 ----------
function renderAll() {
  renderStatus();
  renderSeats();
  $('log').innerHTML = '';
  state.messages.forEach(appendMessage);
  renderArtifacts();
  $('auto').checked = state.settings.auto;
  $('topic').value = state.topic || '';
  $('max-turns').value = state.settings.maxTurns;
  $('turn-delay').value = state.settings.turnDelayMs;
  $('usage').textContent = `本日のAI呼び出し：${state.usage.calls} / ${state.usage.limit} 回`;
}

function renderStatus() {
  const map = { running: '会議進行中', stopped: '停止中', idle: '待機中' };
  $('status').textContent = map[state.status] || state.status;
  $('status').className = `status ${state.status}`;
}

function renderSeats() {
  const seats = $('seats');
  seats.innerHTML = '';
  for (const p of state.participants) {
    const el = document.createElement('div');
    el.className = 'seat';
    el.dataset.id = p.id;
    el.style.setProperty('--c', p.color);
    if (!p.connected) el.classList.add('offline');
    if (state.thinking === p.id) el.classList.add('thinking');
    if (speakingId === p.id) el.classList.add('speaking');
    let stateText;
    let err = false;
    if (p.id === 'human') stateText = '参加中';
    else if (!p.connected) stateText = '未接続';
    else if (state.thinking === p.id) stateText = '考え中…';
    else if (p.lastError) {
      stateText = `エラー：${p.lastError.slice(0, 40)}`;
      err = true;
    } else if (p.verifiedAt) stateText = '実返信確認済み';
    else stateText = '接続設定あり（未確認）';
    el.innerHTML = `
      <div class="avatar" style="--c:${p.color}">
        <span class="eye l"></span><span class="eye r"></span><span class="mouth"></span>
        ${p.moderator ? '<span class="badge" title="司会">🎙</span>' : ''}
      </div>
      <div class="meta">
        <div class="name"></div>
        <div class="title"></div>
        <div class="state${err ? ' err' : ''}"></div>
      </div>`;
    el.querySelector('.name').textContent = p.name;
    el.querySelector('.title').textContent = p.title;
    el.querySelector('.state').textContent = stateText;
    seats.appendChild(el);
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
  el.style.setProperty('--c', p?.color || '#888');
  const time = new Date(m.ts).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const text = escapeHtml(m.text).replace(/@([A-Za-z]+)/g, '<span class="mention">@$1</span>');
  el.innerHTML = isSystem
    ? `<div class="bubble">${text}</div>`
    : `<span class="dot"></span><div class="bubble">
         <div class="who"><b>${escapeHtml(p?.name || m.speaker)}</b> ${p?.title ? escapeHtml(p.title) : ''} · ${time}</div>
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
$('btn-run').onclick = () => api('/api/run', {});
$('auto').onchange = (e) => api('/api/settings', { auto: e.target.checked });
$('btn-menu').onclick = () => {
  const m = $('menu');
  m.hidden = !m.hidden;
  $('btn-menu').setAttribute('aria-expanded', String(!m.hidden));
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
  await api('/api/message', { text });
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
  jaVoices = synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('ja'));
}
if (synth) {
  loadVoices();
  synth.onvoiceschanged = loadVoices;
}

function updateVoiceButton() {
  $('btn-voice').textContent = voiceOn ? '🔊 音声ON' : '🔈 音声OFF';
  $('btn-voice').setAttribute('aria-pressed', String(voiceOn));
}
updateVoiceButton();

$('btn-voice').onclick = () => {
  if (!synth) {
    alert('このブラウザは音声読み上げに対応していません');
    return;
  }
  voiceOn = !voiceOn;
  localStorage.setItem('voiceOn', voiceOn ? '1' : '0');
  if (voiceOn) synth.speak(new SpeechSynthesisUtterance('')); // iPhone: タップ操作で音声を有効化
  else stopSpeech();
  updateVoiceButton();
};

function speakMessage(m) {
  if (spoken.has(m.id)) return;
  spoken.add(m.id);
  if (!voiceOn || !synth || m.speaker === 'human' || m.speaker === 'system') return;
  const p = participant(m.speaker);
  if (!p) return;
  const u = new SpeechSynthesisUtterance(m.text.replace(/@/g, ''));
  u.lang = 'ja-JP';
  const idx = state.participants.filter((x) => x.id !== 'human').findIndex((x) => x.id === p.id);
  if (jaVoices.length) u.voice = jaVoices[idx % jaVoices.length];
  u.pitch = p.voice?.pitch ?? 1;
  u.rate = p.voice?.rate ?? 1;
  u.onstart = () => setSpeaking(p.id);
  u.onend = u.onerror = () => setSpeaking(null);
  synth.speak(u);
}

function setSpeaking(id) {
  speakingId = id;
  document.querySelectorAll('.seat').forEach((el) => el.classList.toggle('speaking', el.dataset.id === id));
}

function stopSpeech() {
  synth?.cancel();
  setSpeaking(null);
}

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
