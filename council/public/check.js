// 動作確認ページ：iPhone と PC で同じものを開き、結果を PC に保存する
const $ = (id) => document.getElementById(id);
const isIphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
const device = isIphone ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'PC';
$('device').textContent = `この端末：${device}（${location.protocol === 'https:' ? '安全な接続' : 'PC内の接続'}）`;

const results = {};

// ---- 入室 ----
async function loggedIn() {
  const r = await fetch('/api/state', { credentials: 'same-origin' });
  if (!r.ok) return null;
  return r.json();
}

$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: $('login-token').value }),
  });
  if (r.ok) return start();
  $('login-error').textContent = (await r.json().catch(() => ({}))).error || '入れませんでした';
};

// ---- 「できた／だめ」のボタンを各項目に付ける ----
function addJudge(card) {
  const id = card.dataset.id;
  const box = document.createElement('div');
  box.className = 'judge';
  box.innerHTML = '<button type="button" data-v="ok">✅ できた</button><button type="button" data-v="ng">❌ だめ</button><input type="text" placeholder="メモ（だめな時はどうなったか）">';
  const memo = box.querySelector('input');
  for (const b of box.querySelectorAll('button')) {
    b.onclick = () => {
      results[id] = { ok: b.dataset.v === 'ok', memo: memo.value };
      box.querySelectorAll('button').forEach((x) => x.classList.toggle('chosen', x === b));
      card.classList.toggle('done-ok', b.dataset.v === 'ok');
      card.classList.toggle('done-ng', b.dataset.v === 'ng');
    };
  }
  memo.oninput = () => { if (results[id]) results[id].memo = memo.value; };
  card.appendChild(box);
}

// ---- 声（会議室と同じ再生方法：Web Audio） ----
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
let current = null;
const heard = new Set();

async function playVoice(p, btn) {
  try {
    audioCtx ??= new AudioCtx();
    await audioCtx.resume();
    try { current?.stop(); } catch {}
    $('voice-status').textContent = `${p.name}の声を読み込み中…`;
    const r = await fetch(`/api/tts?agent=${encodeURIComponent(p.id)}`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(r.status === 429 ? '今日の声の回数を使い切りました' : `HTTP ${r.status}`);
    const buf = await new Promise(async (ok, ng) => audioCtx.decodeAudioData(await r.arrayBuffer(), ok, ng));
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    src.start(0);
    current = src;
    heard.add(p.id);
    btn.classList.add('played');
    $('voice-status').textContent = `${p.name}の声を再生しました（${heard.size}/6人）`;
  } catch (err) {
    $('voice-status').textContent = `${p.name}の声を再生できませんでした：${err.message}`;
  }
}

// ---- マイク ----
function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    $('mic-btn').disabled = true;
    $('mic-text').textContent = 'このブラウザはマイク入力に対応していません';
    return;
  }
  $('mic-btn').onclick = () => {
    const rec = new SR();
    rec.lang = 'ja-JP';
    rec.interimResults = true;
    $('mic-text').textContent = '聞いています…';
    rec.onresult = (e) => { $('mic-text').textContent = [...e.results].map((x) => x[0].transcript).join(''); };
    rec.onerror = (e) => { $('mic-text').textContent = `マイクを使えませんでした（${e.error}）`; };
    rec.start();
  };
}

// ---- PC操作の許可カードの試験 ----
$('pc-test-btn').onclick = async () => {
  const r = await fetch('/api/pc-actions/test', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' });
  const d = await r.json().catch(() => ({}));
  $('pc-test-status').textContent = r.ok
    ? 'カードを出しました。「会議室を開く」で会議室を見てください。'
    : `出せませんでした：${d.error || r.status}`;
};

// ---- 送信 ----
$('send').onclick = async () => {
  const body = {
    device,
    userAgent: navigator.userAgent.slice(0, 300),
    results,
    voicesHeard: [...heard],
    micText: $('mic-text').textContent.slice(0, 200),
    note: $('note').value,
  };
  const r = await fetch('/api/device-check', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  $('send-status').textContent = r.ok
    ? `送りました（${Object.keys(results).length}項目）。ありがとうございます。Claude に「結果を送った」と伝えてください。`
    : '送れませんでした。もう一度押してください。';
};

async function start() {
  const state = await loggedIn();
  if (!state) {
    $('login-box').hidden = false;
    return;
  }
  $('login-box').hidden = true;
  $('checks').hidden = false;
  const box = $('voice-buttons');
  box.innerHTML = '';
  for (const p of state.participants.filter((x) => x.id !== 'human')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `▶ ${p.name}`;
    b.style.setProperty('--c', p.color);
    if (!p.officialVoice) {
      b.disabled = true;
      b.title = '声が設定されていません';
    }
    b.onclick = () => playVoice(p, b);
    box.appendChild(b);
  }
  if (!document.querySelector('.judge')) document.querySelectorAll('.card[data-id]').forEach(addJudge);
  setupMic();
}

start();
