// 公式APIへの接続部。キーが無いAIは「未接続」として扱い、模擬返信は一切作らない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';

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

// 旧システムで公式Codex CLIを入れた場所
export function defaultCodexCli(env = process.env) {
  const home = env.USERPROFILE || os.homedir();
  return path.join(home, 'Documents', 'KEMY_AI_WORK', 'COUNCIL_OFFICIAL_TOOLS', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
}

// ChatGPT の接続方式：APIキーがあれば OpenAI API、無ければ公式Codex CLI（既存のChatGPTサインイン）
function openaiConfig(env, exists) {
  const transport = env.OPENAI_TRANSPORT || (env.OPENAI_API_KEY ? 'api' : 'codex-cli');
  if (transport === 'codex-cli') {
    const cliPath = env.CODEX_CLI_PATH || defaultCodexCli(env);
    return {
      kind: 'codex-cli',
      cliPath: exists(cliPath) ? cliPath : null,
      model: env.CODEX_MODEL || 'gpt-6.2-sol',
      timeoutMs: Number(env.CODEX_TIMEOUT_MS) || 120000,
    };
  }
  return {
    kind: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: env.OPENAI_API_KEY,
    model: env.OPENAI_MODEL || 'gpt-4o-mini',
  };
}

// PATH から実行ファイルを探す（Windows は .exe/.cmd も）
export function findOnPath(name, env = process.env, exists = fs.existsSync) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const d of dirs) for (const e of exts) {
    const f = path.join(d, name + e);
    if (exists(f)) return f;
  }
  return null;
}

// Claude の接続方式：ANTHROPIC_TRANSPORT=claude-cli なら公式 Claude Code CLI（claude.ai のサインイン）、
// 指定が無ければ APIキーがあれば API、無ければ CLI
function anthropicConfig(env, exists) {
  const transport = env.ANTHROPIC_TRANSPORT || (env.ANTHROPIC_API_KEY ? 'api' : 'claude-cli');
  if (transport === 'claude-cli') {
    const cliPath = env.CLAUDE_CLI_PATH || findOnPath('claude', env, exists);
    return {
      kind: 'claude-cli',
      cliPath: cliPath && exists(cliPath) ? cliPath : null,
      model: env.CLAUDE_CLI_MODEL || 'sonnet',
      timeoutMs: Number(env.CLAUDE_CLI_TIMEOUT_MS) || 120000,
    };
  }
  return {
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  };
}

// 各AIの接続設定を環境変数から組み立てる
export function providerConfigs(env = process.env, { exists = fs.existsSync } = {}) {
  return {
    openai: openaiConfig(env, exists),
    gemini: {
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    },
    anthropic: anthropicConfig(env, exists),
    xai: {
      kind: 'openai-chat',
      baseUrl: 'https://api.x.ai/v1',
      apiKey: env.XAI_API_KEY,
      model: env.XAI_MODEL || 'grok-3-mini',
    },
    // Manus：公式の OpenAI SDK 互換（Responses API）。タスク型のため完了まで待つ。
    manus: {
      kind: 'openai-responses',
      baseUrl: env.MANUS_BASE_URL || 'https://api.manus.im/v1',
      apiKey: env.MANUS_API_KEY,
      authHeader: env.MANUS_AUTH_HEADER || 'API_KEY',
      model: env.MANUS_MODEL || 'manus-1.6-lite',
      timeoutMs: Number(env.MANUS_TIMEOUT_MS) || 600000,
      // 互換APIは返事を返さないため、返事は Manus 本来の v2 API（task.listMessages）から読む
      messagesUrl: env.MANUS_MESSAGES_URL || 'https://api.manus.ai/v2',
      // Manus は入力が約5000トークンまで。キャラクター設定の分を残して、会議の流れはこの文字数まで
      historyChars: Number(env.MANUS_HISTORY_CHARS) || 2500,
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

/**
 * 無料枠の予備の頭脳：いつもの頭脳が上限・不調の時だけ、同じキャラクター設定と「話し方のお手本」で話す。
 * Groq の無料枠（OpenAI が公開しているモデル gpt-oss・1日1,000回ほど）。GROQ_API_KEY がある時だけ使う
 */
export function fallbackConfig(env) {
  return {
    kind: 'openai-chat',
    baseUrl: env.FALLBACK_BASE_URL || 'https://api.groq.com/openai/v1',
    apiKey: env.FALLBACK_API_KEY || env.GROQ_API_KEY,
    model: env.FALLBACK_MODEL || 'openai/gpt-oss-120b',
    // gpt-oss は考える分も返事の文字数に入るので、考えすぎて返事が空にならないよう軽く考えさせる
    extraBody: { reasoning_effort: env.FALLBACK_REASONING || 'low' },
    fallback: true,
  };
}

export function isConfigured(cfg) {
  if (cfg?.kind === 'codex-cli' || cfg?.kind === 'claude-cli') return Boolean(cfg.cliPath && cfg.model);
  return Boolean(cfg && cfg.apiKey && cfg.baseUrl && cfg.model);
}

// ---- 公式Codex CLI（旧 codex_bridge.js から移植） ----

// CLIに渡す環境変数は最小限。他社のAPIキーは渡さない。
const CLI_ENV_ALLOW = ['SystemRoot', 'WINDIR', 'COMSPEC', 'Path', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'CODEX_HOME', 'LANG'];
export function safeCliEnv(env = process.env) {
  const out = { NO_COLOR: '1' };
  for (const k of CLI_ENV_ALLOW) if (env[k]) out[k] = env[k];
  return out;
}

// CLIは子プロセスを起動するため、停止時はプロセスツリーごと止める
function stopTree(proc) {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    try {
      const k = cp.spawn(path.join(root, 'System32', 'taskkill.exe'), ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      k.once('error', () => proc.kill());
    } catch {
      proc.kill();
    }
  } else {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {
      proc.kill();
    }
  }
}

export async function runCodex(cfg, prompt, { signal, spawn = cp.spawn } = {}) {
  if (!cfg.cliPath) throw new ProviderError('未接続（Codex CLIが見つかりません）');
  if (signal?.aborted) throw signal.reason;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'council_codex_'));
  const replyFile = path.join(temp, 'reply.txt');
  try {
    const args = [cfg.cliPath, 'exec', '--model', cfg.model, '--ephemeral', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--ignore-user-config', '-C', temp, '--output-last-message', replyFile, '-'];
    await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, args, {
        cwd: temp, detached: process.platform !== 'win32', windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'], env: safeCliEnv(),
      });
      let stderr = '';
      const onAbort = () => stopTree(proc);
      signal?.addEventListener('abort', onAbort, { once: true });
      proc.stderr?.on('data', (b) => { stderr = (stderr + b.toString('utf8')).slice(-4000); });
      proc.stdin?.on('error', () => {});
      proc.once('error', () => { signal?.removeEventListener('abort', onAbort); reject(new ProviderError('Codex CLIを起動できませんでした')); });
      proc.once('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) return reject(signal.reason);
        if (code !== 0) {
          const hint = /login|auth|sign in/i.test(stderr) ? '（ChatGPTへのサインインが必要）' : '';
          return reject(new ProviderError(`Codex CLIが応答しませんでした${hint}`));
        }
        resolve();
      });
      proc.stdin?.end(Buffer.from(prompt, 'utf8'));
    });
    if (fs.statSync(replyFile).size > 1500000) throw new ProviderError('Codexの出力が大きすぎます');
    return fs.readFileSync(replyFile, 'utf8').trim();
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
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
// ---- 公式 Claude Code CLI（claude.ai のサインインを使う。本人のPCでの個人利用） ----
// ツール・MCP・セッション保存をすべて無効にし、会議の発言だけを返させる。
// APIキーは渡さない（渡すと API 課金側で動いてしまうため）。
export async function runClaude(cfg, system, prompt, { signal, spawn = cp.spawn } = {}) {
  if (!cfg.cliPath) throw new ProviderError('未接続（Claude Code CLIが見つかりません）');
  if (signal?.aborted) throw signal.reason;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'council_claude_'));
  try {
    const args = ['-p', '--output-format', 'text', '--model', cfg.model,
      '--system-prompt', system, '--tools', '', '--strict-mcp-config', '--no-session-persistence'];
    return await new Promise((resolve, reject) => {
      const isCmd = /\.cmd$/i.test(cfg.cliPath);
      const proc = spawn(cfg.cliPath, args, {
        cwd: temp, detached: process.platform !== 'win32', windowsHide: true, shell: isCmd,
        stdio: ['pipe', 'pipe', 'pipe'], env: safeCliEnv(),
      });
      let out = '';
      let err = '';
      const onAbort = () => stopTree(proc);
      signal?.addEventListener('abort', onAbort, { once: true });
      proc.stdout?.on('data', (b) => { out += b.toString('utf8'); if (out.length > 1500000) stopTree(proc); });
      proc.stderr?.on('data', (b) => { err = (err + b.toString('utf8')).slice(-4000); });
      proc.stdin?.on('error', () => {});
      proc.once('error', () => { signal?.removeEventListener('abort', onAbort); reject(new ProviderError('Claude Code CLIを起動できませんでした')); });
      proc.once('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) return reject(signal.reason);
        if (code !== 0) {
          const text = (err || out).trim();
          const hint = /log ?in|auth|sign in/i.test(text) ? '（claude.ai へのサインインが必要）'
            : /limit|usage|quota/i.test(text) ? '（プランの利用上限）' : '';
          return reject(new ProviderError(`Claude Code CLIが応答しませんでした${hint}: ${text.slice(0, 200)}`));
        }
        resolve(out.trim());
      });
      proc.stdin?.end(Buffer.from(prompt, 'utf8'));
    });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function authHeaders(cfg) {
  const name = cfg.authHeader || 'authorization';
  return name.toLowerCase() === 'authorization' ? { authorization: `Bearer ${cfg.apiKey}` } : { [name]: cfg.apiKey };
}

// Manus：タスクの会話履歴から、エージェントが止まった後の返事を取り出す
export async function waitManusReply(cfg, taskId, { http, signal, pollMs = 3000 }) {
  const url = `${trimSlash(cfg.messagesUrl)}/task.listMessages?task_id=${encodeURIComponent(taskId)}`;
  const h = { 'x-manus-api-key': cfg.apiKey };
  for (;;) {
    await abortableSleep(pollMs, signal);
    const data = await http('GET', url, h, undefined, signal);
    const msgs = [...(data?.messages || [])].sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
    const statuses = msgs.filter((m) => m.type === 'status_update');
    const last = statuses.at(-1)?.status_update?.agent_status;
    if (!last || last === 'running') continue;
    if (/error|fail/i.test(last)) throw new ProviderError(`Manusのタスクが失敗しました（${last}）`);
    const replies = msgs.filter((m) => m.type === 'assistant_message' && m.assistant_message?.content);
    const results = replies.filter((m) => m.assistant_message.delivery_kind === 'result');
    return (results.length ? results : replies).map((m) => m.assistant_message.content).join('\n').trim();
  }
}

function responsesText(data) {
  if (typeof data?.output_text === 'string') return data.output_text;
  return (data?.output || [])
    .filter((o) => o.type === 'message' && o.role !== 'user') // 自分が送った問いは返事ではない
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
  if (cfg.kind === 'claude-cli') {
    const run = fetchImpl ? (c, sp, p, o) => fetchImpl('CLAUDE', c, { system: sp, prompt: p }, o) : runClaude;
    const out = await run(cfg, system, prompt, { signal });
    if (typeof out !== 'string' || !out.trim()) throw new ProviderError('空の応答');
    return { text: out.trim(), model: cfg.model };
  }
  if (cfg.kind === 'codex-cli') {
    const run = fetchImpl ? (c, p, o) => fetchImpl('CODEX', c, p, o) : runCodex;
    const out = await run(cfg, `${system}\n\n${prompt}`, { signal });
    if (typeof out !== 'string' || !out.trim()) throw new ProviderError('空の応答');
    return { text: out.trim(), model: cfg.model };
  }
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
        ...(cfg.extraBody || {}),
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
      // Manus は instructions を使わないため、キャラクター設定は本文の先頭に入れる
      cfg.messagesUrl
        ? { model: cfg.model, input: `【あなたの設定】\n${system}\n\n${prompt}` }
        : { model: cfg.model, instructions: system, input: prompt, max_output_tokens: maxTokens },
      signal,
    );
    if (cfg.messagesUrl) {
      if (!data?.id) throw new ProviderError('Manusのタスクが作成されませんでした');
      text = await waitManusReply(cfg, data.id, { http, signal, pollMs });
      if (typeof text !== 'string' || !text.trim()) throw new ProviderError('空の応答');
      return { text: text.trim(), model: cfg.model };
    }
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
