// 公式の声：AIを作った会社自身の音声合成で読み上げる（現在は Grok = xAI Text to Speech）。
// 本人の声の複製（ボイスクローン）は使わない。xAI が用意している既定の声だけを使う。
import { ProviderError } from './providers.js';

export const XAI_TTS_URL = 'https://api.x.ai/v1/tts';

/** 読み上げ用に整える：コードブロック・@・余分な空白を除き、長すぎる文は切る */
export function speechText(text, max = 1200) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/@/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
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
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new ProviderError(`xAI音声 HTTP ${res.status}: ${body}`, { status: res.status });
  }
  const type = res.headers.get('content-type') || '';
  if (type.includes('json')) {
    const data = await res.json();
    if (!data?.audio) throw new ProviderError('xAI音声の応答に音声がありません');
    return Buffer.from(data.audio, 'base64');
  }
  return Buffer.from(await res.arrayBuffer());
}
