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
    // Manus：OpenAI Responses API 互換（タスク型のため完了まで待つ）。
    // 接続先ホストは公式ドキュメントの記載が分かれているため既定値なし（README参照）。
    manus: {
      kind: 'openai-responses',
      baseUrl: env.MANUS_BASE_URL,
      apiKey: env.MANUS_API_KEY,
      authHeader: env.MANUS_AUTH_HEADER || 'API_KEY',
      model: env.MANUS_MODEL || 'manus-1.6-lite',
      timeoutMs: Number(env.MANUS_TIMEOUT_MS) || 600000,
    },
    // MUSE：Meta の Muse（Meta Model API、OpenAI互換）
    muse: {
      kind: 'openai-chat',
      baseUrl: env.MUSE_BASE_URL || 'https://api.meta.ai/v1',
      apiKey: env.MUSE_API_KEY,
      model: env.MUSE_MODEL || 'muse-spark-1.3',
    },
  };
}

export function isConfigured(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.baseUrl && cfg.model);
}

async function httpJson(method, url, headers, body, signal) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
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
function authHeaders(cfg) {
  const name = cfg.authHeader || 'authorization';
  return name.toLowerCase() === 'authorization' ? { authorization: `Bearer ${cfg.apiKey}` } : { [name]: cfg.apiKey };
}

function responsesText(data) {
  if (typeof data?.output_text === 'string') return data.output_text;
  return (data?.output || [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content || [])
    .filter((c) => c.type === 'output_text' || c.type === 'text')
    .map((c) => c.text)
    .join('');
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(signal.reason);
    }, { once: true });
  });
}

export async function callProvider(cfg, { system, prompt, maxTokens = 800, signal, fetchImpl, pollMs = 3000 }) {
  if (!isConfigured(cfg)) throw new ProviderError('未接続（APIキー等が未設定）');
  const base = trimSlash(cfg.baseUrl);
  const http = fetchImpl || httpJson;
  const doPost = (url, headers, body, sig) => http('POST', url, headers, body, sig);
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
  } else if (cfg.kind === 'openai-responses') {
    const h = authHeaders(cfg);
    data = await doPost(
      `${base}/responses`,
      h,
      { model: cfg.model, instructions: system, input: prompt, max_output_tokens: maxTokens },
      signal,
    );
    // 非同期タスクは完了するまで状態を確認する（停止・タイムアウトで中断）
    while (data && ['queued', 'in_progress', 'running', 'pending'].includes(data.status)) {
      await abortableSleep(pollMs, signal);
      data = await http('GET', `${base}/responses/${encodeURIComponent(data.id)}`, h, undefined, signal);
    }
    if (data?.status && data.status !== 'completed') {
      throw new ProviderError(`タスクが完了しませんでした（${data.status}）`);
    }
    text = responsesText(data);
  } else {
    throw new ProviderError(`未知の接続方式: ${cfg.kind}`);
  }

  if (typeof text !== 'string' || !text.trim()) throw new ProviderError('空の応答');
  return { text: text.trim(), model: cfg.model };
}
