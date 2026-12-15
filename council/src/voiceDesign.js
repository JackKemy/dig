// 各AI専用の声を「声のデザイン」（Google Gemini の Voices API・無料枠）で作り、data/voices.json に記録する。
// 声は agents.js の voice.design（年齢・声質・話し方のイメージ）から作る。実在の人の声は複製しない。
//   node src/voiceDesign.js            … まだ専用の声がないAIだけ作る
//   node src/voiceDesign.js grok       … 指定したAIを作り直す
// 作ったあと、各AIのサンプル文を専用の声で読んだ音声を data/audio/voice-check-<AI>.wav に保存する（試聴用）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS } from './agents.js';
import { ProviderError } from './providers.js';
import { geminiTts, TTS_PROVIDERS } from './voice.js';
import { loadDotEnv, KEY_ENV } from './env.js';
import { applyVaultKeys } from './vault.js';

export const GEMINI_VOICES_URL = 'https://generativelanguage.googleapis.com/v1beta/voices';

export function voicesFile(dataDir) {
  return path.join(dataDir, 'voices.json');
}

/** 作った専用の声の記録 { chatgpt: 'voice_…', … } を読む。なければ空 */
// name：Google の専用の声は voices.json、ElevenLabs で作った専用の声は voices_elevenlabs.json
export function loadDesignedVoices(dataDir, name = 'voices.json') {
  try {
    const file = name === 'voices.json' ? voicesFile(dataDir) : path.join(dataDir, name);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pattern = name === 'voices.json' ? /^voice_[A-Za-z0-9_-]{1,80}$/ : /^[A-Za-z0-9_-]{8,80}$/;
    const out = {};
    for (const [id, v] of Object.entries(data || {})) {
      if (typeof v === 'string' && pattern.test(v)) out[id] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDesignedVoices(dataDir, voices) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(voicesFile(dataDir), `${JSON.stringify(voices, null, 2)}\n`);
}

/** 声のデザインで1人分の声を作る。返り値は { id, preview }（preview は試聴用 WAV） */
export async function designVoice({ apiKey, agent, model = TTS_PROVIDERS.gemini.model, fetchImpl = fetch, signal }) {
  if (!apiKey) throw new ProviderError('未接続（GeminiのAPIキーが未設定）');
  const d = agent.voice?.design;
  if (!d?.prompt) throw new ProviderError(`${agent.name}の声の説明がありません`);
  const res = await fetchImpl(GEMINI_VOICES_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      store: true,
      voice: {
        model,
        type: 'prompted',
        display_name: `KEMY ${agent.name}`,
        gender: d.gender || 'male',
        language_code: 'ja-JP',
        prompted: { input: d.prompt },
      },
    }),
    signal,
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new ProviderError(`声のデザイン HTTP ${res.status}: ${body}`, { status: res.status });
  }
  const data = await res.json();
  const id = data?.id || String(data?.name || '').split('/').pop();
  if (!/^voice_[A-Za-z0-9_-]{1,80}$/.test(id || '')) throw new ProviderError('声のデザインの応答に声のIDがありません');
  return { id, preview: data?.sample_audio?.data ? Buffer.from(data.sample_audio.data, 'base64') : null };
}

/** まだ専用の声がないAI（または指定したAI）の声を作り、記録とサンプル音声を保存する */
// Google 側が混んでいる時（503・429）は、少し待って作り直す
async function withRetry(fn, { log, wait, tries = 3 }) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries || ![429, 500, 503].includes(err.status)) throw err;
      log(`  混んでいるようです（${err.status}）。${i * 20}秒後にもう一度試します…`);
      await wait(i * 20000);
    }
  }
}

export async function designAll({ apiKey, dataDir, only = [], fetchImpl = fetch, log = console.log, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const voices = loadDesignedVoices(dataDir);
  const targets = AGENTS.filter((a) => a.voice?.design && (only.length ? only.includes(a.id) : !voices[a.id]));
  const audioDir = path.join(dataDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  for (const agent of targets) {
    try {
      log(`${agent.name} の声を作っています…`);
      const { id } = await withRetry(() => designVoice({ apiKey, agent, fetchImpl, signal: AbortSignal.timeout(120000) }), { log, wait });
      voices[agent.id] = id;
      saveDesignedVoices(dataDir, voices);
      const wav = await geminiTts({ apiKey, text: agent.voice.sample, voiceId: id, direction: agent.voice.direction, fetchImpl, signal: AbortSignal.timeout(60000) });
      const file = path.join(audioDir, `voice-check-${agent.id}.wav`);
      fs.writeFileSync(file, wav);
      log(`  できました（${id}）。試聴：${file}`);
    } catch (err) {
      log(`  ${agent.name} は作れませんでした：${err.message}`);
    }
  }
  if (!targets.length) log('専用の声はすでに全員分あります（作り直すときは AI の名前を指定：例 grok）');
  return voices;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  loadDotEnv();
  if (process.platform === 'win32') applyVaultKeys(process.env, KEY_ENV, { log: () => {} });
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const only = process.argv.slice(2).map((s) => s.toLowerCase());
  const unknown = only.filter((id) => !AGENTS.some((a) => a.id === id));
  if (unknown.length) {
    console.log(`知らない名前です：${unknown.join(', ')}（使える名前：${AGENTS.map((a) => a.id).join(' / ')}）`);
    process.exit(1);
  }
  if (!process.env.GEMINI_API_KEY) {
    console.log('Gemini の APIキーがありません。set-key.bat で gemini を保存してから実行してください。');
    process.exit(1);
  }
  await designAll({ apiKey: process.env.GEMINI_API_KEY, dataDir: path.join(ROOT, 'data'), only });
  console.log('会議室を起動し直すと、新しい声が使われます。');
}
