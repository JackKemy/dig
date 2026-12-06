// 読み上げの声：各社の音声合成を呼ぶ。
//   Google Gemini TTS（既定・無料枠） / OpenAI Text to Speech（有料） / xAI Text to Speech
//   AivisSpeech（PCの中で動く無料の音声合成ソフト。回数の制限なし。VOICEVOX と同じ呼び出し方）
// 実在の人の声の複製（ボイスクローン）は使わない。既製の声か、声のデザインで作った専用の声を使い、
// 話し方（テンポ・間・雰囲気）は「読み方の指示」で付ける。
import { ProviderError } from './providers.js';

export const XAI_TTS_URL = 'https://api.x.ai/v1/tts';
export const OPENAI_TTS_URL = 'https://api.openai.com/v1/audio/speech';
export const GEMINI_TTS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';

// 会社ごとの表示名・既定のモデル・音声の形式
export const TTS_PROVIDERS = {
  openai: { company: 'OpenAI', keyEnv: 'OPENAI_API_KEY', modelEnv: 'OPENAI_TTS_MODEL', model: 'gpt-4o-mini-tts', mime: 'audio/mpeg', ext: 'mp3' },
  gemini: { company: 'Google', keyEnv: 'GEMINI_API_KEY', modelEnv: 'GEMINI_TTS_MODEL', model: 'gemini-3.8-flash-tts', mime: 'audio/wav', ext: 'wav' },
  xai: { company: 'xAI', keyEnv: 'XAI_API_KEY', modelEnv: null, model: null, mime: 'audio/mpeg', ext: 'mp3' },
  // キーの代わりに、PCで動いている AivisSpeech の場所（例 http://127.0.0.1:10101）がある時だけ使う
  aivis: { company: 'AivisSpeech', keyEnv: 'AIVIS_URL', modelEnv: null, model: null, mime: 'audio/wav', ext: 'wav' },
};

/**
 * 1文ずつ声にするための区切り。短すぎる文は次とまとめ、長すぎる文は読点で分ける。
 * 最初の1文ができたらすぐ流し始め、流している間に次を作るために使う
 */
export function splitSpeech(text, { min = 12, max = 80 } = {}) {
  const sentences = String(text || '')
    .split(/(?<=[。！？!?])|\n+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const pieces = [];
  for (const sentence of sentences) {
    if (sentence.length <= max) {
      pieces.push(sentence);
      continue;
    }
    let rest = sentence;
    while (rest.length > max) {
      const cut = rest.lastIndexOf('、', max);
      const at = cut > min ? cut + 1 : max;
      pieces.push(rest.slice(0, at));
      rest = rest.slice(at);
    }
    if (rest) pieces.push(rest);
  }
  const out = [];
  for (const piece of pieces) {
    if (out.length && out.at(-1).length < min) out[out.length - 1] += piece;
    else out.push(piece);
  }
  return out;
}

/** 読み上げ用に整える：コードブロック・@・余分な空白を除き、長すぎる文は切る */
export function speechText(text, max = 1200) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/@/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

async function failIfBad(res, who) {
  if (res.ok) return;
  const body = (await res.text()).slice(0, 300);
  throw new ProviderError(`${who}音声 HTTP ${res.status}: ${body}`, { status: res.status });
}

/** xAI TTS で MP3 を作る。応答が JSON（base64）でも音声そのものでも受け取れるようにする */
export async function xaiTts({ apiKey, text, voiceId = 'rex', language = 'ja', fetchImpl = fetch, signal }) {
  if (!apiKey) throw new ProviderError('未接続（xAIのAPIキーが未設定）');
  const res = await fetchImpl(XAI_TTS_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text, voice_id: voiceId, language, output_format: { codec: 'mp3', sample_rate: 24000 } }),
    signal,
  });
  await failIfBad(res, 'xAI');
  const type = res.headers.get('content-type') || '';
  if (type.includes('json')) {
    const data = await res.json();
    if (!data?.audio) throw new ProviderError('xAI音声の応答に音声がありません');
    return Buffer.from(data.audio, 'base64');
  }
  return Buffer.from(await res.arrayBuffer());
}

/** OpenAI Text to Speech で MP3 を作る。instructions で読み方（口調・テンポ）を指示できる */
export async function openaiTts({ apiKey, text, voiceId = 'cedar', direction, model = 'gpt-4o-mini-tts', fetchImpl = fetch, signal }) {
  if (!apiKey) throw new ProviderError('未接続（OpenAIのAPIキーが未設定）');
  const body = { model, voice: voiceId, input: text, response_format: 'mp3' };
  if (direction) body.instructions = direction;
  const res = await fetchImpl(OPENAI_TTS_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  await failIfBad(res, 'OpenAI');
  return Buffer.from(await res.arrayBuffer());
}

/** Gemini TTS（Interactions API）で WAV を作る。style で読み方を指示できる */
export async function geminiTts({ apiKey, text, voiceId = 'Charon', direction, model = 'gemini-3.8-flash-tts', fetchImpl = fetch, signal }) {
  if (!apiKey) throw new ProviderError('未接続（GeminiのAPIキーが未設定）');
  const part = { type: 'text', text };
  if (direction) part.annotations = [{ type: 'speech_metadata', style: direction }];
  const res = await fetchImpl(GEMINI_TTS_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      input: [{ type: 'user_input', content: [part] }],
      response_format: { type: 'audio', mime_type: 'audio/wav' },
      generation_config: { speech_config: [{ voice: voiceId }] },
    }),
    signal,
  });
  await failIfBad(res, 'Gemini');
  const data = await res.json();
  let audio = data?.output_audio?.data;
  if (!audio) {
    const outs = (data?.steps || []).filter((s) => s.type === 'model_output').flatMap((s) => s.content || []);
    audio = outs.filter((c) => c.type === 'audio').at(-1)?.data;
  }
  if (!audio) throw new ProviderError('Gemini音声の応答に音声がありません');
  const buf = Buffer.from(audio, 'base64');
  // 念のため：ヘッダーのない PCM が返ってきたら WAV の形に包む（24kHz・モノラル・16bit）
  return buf.subarray(0, 4).toString('latin1') === 'RIFF' ? buf : pcmToWav(buf);
}

export function pcmToWav(pcm, sampleRate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // モノラル
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/**
 * 「VOICE_CHATGPT=openai:cedar」のような設定を読む。off なら公式の声を使わない（端末の声）。
 * 書式が違う・知らない会社の時は null（＝既定の設定を使う）
 */
export function parseVoiceSpec(spec) {
  const s = String(spec ?? '').trim();
  if (!s) return null;
  if (s === 'off') return { off: true };
  const m = s.match(/^(openai|gemini|xai|aivis):([A-Za-z0-9_-]{1,90})$/);
  return m ? { provider: m[1], voiceId: m[2] } : null;
}

/**
 * AivisSpeech（PCの中の無料の音声合成）で WAV を作る。
 * ① 読み方の設計図（audio_query）をもらい ② それを声にする（synthesis）。voiceId は声（スタイル）の番号
 */
export async function aivisTts({ baseUrl, text, voiceId, speed, tune, fetchImpl = fetch, signal }) {
  if (!baseUrl) throw new ProviderError('未接続（AivisSpeech の場所が未設定）');
  const base = baseUrl.replace(/\/+$/, '');
  const id = encodeURIComponent(voiceId);
  const q = await fetchImpl(`${base}/audio_query?text=${encodeURIComponent(text)}&speaker=${id}`, { method: 'POST', signal });
  await failIfBad(q, 'AivisSpeech');
  const query = await q.json();
  // 話し方の調整（感情の強さ・テンポの緩急・間など）。決まった項目だけ、決まった範囲で受け付ける
  const RANGES = { speedScale: [0.5, 2], intonationScale: [0, 2], tempoDynamicsScale: [0, 2], pitchScale: [-0.15, 0.15], pauseLengthScale: [0, 2], prePhonemeLength: [0, 1], postPhonemeLength: [0, 1], volumeScale: [0, 2] };
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    const v = Number(tune?.[k]);
    if (tune && k in tune && Number.isFinite(v)) query[k] = Math.min(hi, Math.max(lo, v));
  }
  if (speed) query.speedScale = speed;
  const res = await fetchImpl(`${base}/synthesis?speaker=${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'audio/wav' },
    body: JSON.stringify(query),
    signal,
  });
  await failIfBad(res, 'AivisSpeech');
  return Buffer.from(await res.arrayBuffer());
}

/** 会社ごとの音声合成を呼ぶ。返り値は音声のバイト列 */
export function synthesize({ provider, env, text, voiceId, direction, tune, language = 'ja', fetchImpl, signal }) {
  const def = TTS_PROVIDERS[provider];
  if (!def) throw new ProviderError(`未対応の音声：${provider}`);
  const apiKey = env[def.keyEnv];
  const model = (def.modelEnv && env[def.modelEnv]) || def.model;
  if (provider === 'openai') return openaiTts({ apiKey, text, voiceId, direction, model, fetchImpl, signal });
  if (provider === 'aivis') return aivisTts({ baseUrl: apiKey, text, voiceId, tune, speed: Number(env.AIVIS_SPEED) || undefined, fetchImpl, signal });
  if (provider === 'gemini') {
    // 無料枠はモデルごとに1日の回数が決まっている。上限（429）なら、もう一方のモデルで同じ声を作る
    const fallback = env.GEMINI_TTS_FALLBACK_MODEL ?? 'gemini-3.8-flash-lite-tts';
    return geminiTts({ apiKey, text, voiceId, direction, model, fetchImpl, signal }).catch((err) => {
      if (err.status !== 429 || !fallback || fallback === model) throw err;
      return geminiTts({ apiKey, text, voiceId, direction, model: fallback, fetchImpl, signal });
    });
  }
  return xaiTts({ apiKey, text, voiceId, language, fetchImpl, signal });
}
