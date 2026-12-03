// 公式APIへの接続部。キーが無いAIは「未接続」として扱い、模擬返信は一切作らない。

export class ProviderError extends Error {
  constructor(message, { status, retryable = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function trimSlash(url) {
  return url.replace(/\/+$/, '');
}

// 各AIの接続設定を環境変数から組み立てる
export function providerConfigs(env = process.env) {
  return {
    openai: {
      kind: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL || 'gpt-4o-mini',
    },
    gemini: {
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-2.5-flash',
    },
    anthropic: {
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    },
    xai: {
      kind: 'openai-chat',
      baseUrl: 'https://api.x.ai/v1',
      apiKey: env.XAI_API_KEY,
      model: env.XAI_MODEL || 'grok-3-mini',
    },
    manus: {
      kind: 'openai-chat',
      baseUrl: env.MANUS_BASE_URL,
      apiKey: env.MANUS_API_KEY,
      model: env.MANUS_MODEL,
    },
    muse: {
      kind: 'openai-chat',
      baseUrl: env.MUSE_BASE_URL,
      apiKey: env.MUSE_API_KEY,
      model: env.MUSE_MODEL,
    },
  };
}

export function isConfigured(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.baseUrl && cfg.model);
}

async function postJson(url, headers, body, signal) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') throw err;
    throw new ProviderError(`通信エラー: ${err.message}`, { retryable: true });
  }
  const text = await res.text();
  if (!res.ok) {
    const retryable = res.status === 429 || res.status >= 500;
    const label = res.status === 429 ? '利用制限(429)' : `HTTP ${res.status}`;
    throw new ProviderError(`${label}: ${text.slice(0, 300)}`, { status: res.status, retryable });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError('応答がJSONではありません');
  }
}

// system: システムプロンプト, prompt: 会話履歴を含むユーザー側の指示
export async function callProvider(cfg, { system, prompt, maxTokens = 800, signal, fetchImpl }) {
  if (!isConfigured(cfg)) throw new ProviderError('未接続（APIキー等が未設定）');
  const base = trimSlash(cfg.baseUrl);
  const doPost = fetchImpl || postJson;
  let data;
  let text;

  if (cfg.kind === 'openai-chat') {
    data = await doPost(
      `${base}/chat/completions`,
      { authorization: `Bearer ${cfg.apiKey}` },
      {
        model: cfg.model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      },
      signal,
    );
    text = data?.choices?.[0]?.message?.content;
  } else if (cfg.kind === 'gemini') {
    data = await doPost(
      `${base}/models/${encodeURIComponent(cfg.model)}:generateContent`,
      { 'x-goog-api-key': cfg.apiKey },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      },
      signal,
    );
    text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  } else if (cfg.kind === 'anthropic') {
    data = await doPost(
      `${base}/messages`,
      { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      {
        model: cfg.model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: prompt }],
      },
      signal,
    );
    text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  } else {
    throw new ProviderError(`未知の接続方式: ${cfg.kind}`);
  }

  if (typeof text !== 'string' || !text.trim()) throw new ProviderError('空の応答');
  return { text: text.trim(), model: cfg.model };
}
