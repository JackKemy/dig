// .env の読み込みと、APIキーの環境変数名（server.js・check.js・voiceDesign.js で共通）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadDotEnv(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

// 各接続のAPIキーの環境変数名（暗号化保存から補うとき用）
export const KEY_ENV = {
  openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY',
  xai: 'XAI_API_KEY', manus: 'MANUS_API_KEY', muse: 'MUSE_API_KEY',
  // 無料枠の予備：頭脳（Groq）と声（Microsoft Azure の音声・ElevenLabs）
  groq: 'GROQ_API_KEY', azure: 'AZURE_SPEECH_KEY', elevenlabs: 'ELEVENLABS_API_KEY',
};
