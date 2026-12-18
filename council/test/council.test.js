import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Council, extractHtml, detectMood } from '../src/council.js';
import { Store } from '../src/store.js';
import { callProvider, providerConfigs, isConfigured } from '../src/providers.js';
import { createApp } from '../src/server.js';
import { runCheck } from '../src/check.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-'));
const ALL = () => true;

// テスト専用の呼び出し関数（本番では使わない）
function scripted(replies) {
  const calls = [];
  let i = 0;
  const fn = async (id, req) => {
    calls.push({ id, prompt: req.prompt });
    const r = typeof replies === 'function' ? replies(id, i, req) : replies[i % replies.length];
    i++;
    return { text: await r, model: 'test' };
  };
  fn.calls = calls;
  return fn;
}

test('人間の発言のあとMUSEが司会として最初に話し、@指名が次の発言者になる', async () => {
  const call = scripted((id, i) => (id === 'muse' ? '論点を整理します。@Grok どう思いますか？' : `${id}の意見${i}`));
  const c = new Council({ call, isConnected: ALL, maxTurns: 3, turnDelayMs: 0 });
  c.humanSays('新しいアプリを考えよう');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(call.calls.map((x) => x.id), ['muse', 'grok', 'chatgpt']);
  assert.equal(c.state.status, 'idle');
  // 共通会話履歴：後の発言者は前の発言をプロンプトで受け取っている
  assert.match(call.calls[1].prompt, /論点を整理します/);
  assert.match(call.calls[1].prompt, /新しいアプリを考えよう/);
});

test('未接続のAIは発言しない（模擬返信を作らない）', async () => {
  const call = scripted((id, i) => `発言${i}`);
  const c = new Council({ call, isConnected: (id) => id === 'chatgpt' || id === 'claude', maxTurns: 4, turnDelayMs: 0 });
  c.humanSays('テスト');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(call.calls.every((x) => ['chatgpt', 'claude'].includes(x.id)));
  const ps = c.publicState().participants;
  assert.equal(ps.find((p) => p.id === 'grok').connected, false);
  assert.ok(ps.find((p) => p.id === 'chatgpt').verifiedAt);
});

test('接続AIがいなければ会議を進めず案内を出す', async () => {
  const c = new Council({ call: scripted(['x']), isConnected: () => false, turnDelayMs: 0 });
  c.humanSays('こんにちは');
  await new Promise((r) => setTimeout(r, 10));
  assert.match(c.state.messages.at(-1).text, /公式接続済みのAIがいない/);
});

test('停止は即座に効き、停止後に届いた返信は破棄される', async () => {
  let release;
  const call = async (id, { signal }) =>
    new Promise((resolve, reject) => {
      release = () => resolve({ text: '遅れて届いた返信', model: 'test' });
      signal.addEventListener('abort', () => {
        // 中断を無視して後から返信が来るケースも想定し、ここでは reject しない
      });
    });
  const c = new Council({ call, isConnected: ALL, turnDelayMs: 0 });
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 10));
  const t0 = Date.now();
  c.stop();
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(c.state.status, 'stopped');
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!c.state.messages.some((m) => m.text === '遅れて届いた返信'));
});

test('停止で発言間の待機も解除され、再開できる', async () => {
  const call = scripted((id, i) => `意見${i}`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 3, turnDelayMs: 60000 });
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 10));
  c.stop();
  assert.equal(c.running, false);
  c.updateSettings({ turnDelayMs: 0 });
  await c.resume();
  assert.equal(c.state.status, 'idle');
  assert.equal(call.calls.length, 4);
});

test('同じ発言の繰り返しはループとして止める', async () => {
  const call = scripted(['同じことを言います', '同じことを言います']);
  const c = new Council({ call, isConnected: ALL, maxTurns: 5, turnDelayMs: 0 });
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.state.status, 'stopped');
  assert.match(c.state.messages.at(-1).text, /ループ防止/);
});

test('失敗は1回再試行し、続けば止める', async () => {
  let n = 0;
  const call = async () => {
    n++;
    throw Object.assign(new Error('HTTP 500'), { retryable: true, status: 500 });
  };
  const c = new Council({ call, isConnected: (id) => id === 'claude', maxTurns: 5, turnDelayMs: 0 });
  c.sleep = async () => {};
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(n, 4); // 2発言 × (初回+再試行)
  assert.equal(c.state.status, 'stopped');
  assert.ok(c.publicState().participants.find((p) => p.id === 'claude').lastError);
});

test('1日の呼び出し上限で止まる（無断課金防止）', async () => {
  const call = scripted((id, i) => `意見${i}`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 10, turnDelayMs: 0, dailyCallLimit: 2 });
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(call.calls.length, 2);
  assert.match(c.state.messages.at(-1).text, /上限/);
});

test('HTML成果物を抽出して保存し、再起動後に履歴を復元する', async () => {
  const dir = tmpDir();
  const store = new Store(dir);
  const call = scripted(['作りました。\n```html\n<!DOCTYPE html><title>タイマー</title><p>hi</p>\n```']);
  const c = new Council({ call, isConnected: (id) => id === 'manus', store, maxTurns: 1, turnDelayMs: 0 });
  c.humanSays('タイマーを作って');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.state.artifacts.length, 1);
  const art = c.state.artifacts[0];
  assert.equal(art.title, 'タイマー');
  assert.match(fs.readFileSync(store.artifactPath(art.id), 'utf8'), /<p>hi<\/p>/);

  const c2 = new Council({ call, isConnected: ALL, store: new Store(dir) });
  assert.equal(c2.state.messages.length, 2);
  assert.equal(c2.state.status, 'stopped'); // 再起動直後は勝手に進まない
  assert.ok(c2.state.agentStatus.manus.verifiedAt);
});

test('extractHtml はコードブロックが無ければ null', () => {
  assert.equal(extractHtml('ただの文章'), null);
});

test('providers: 各公式APIの形式でリクエストし、応答を取り出す', async () => {
  const cfgs = providerConfigs({
    OPENAI_API_KEY: 'k1', GEMINI_API_KEY: 'k2', ANTHROPIC_API_KEY: 'k3', XAI_API_KEY: 'k4',
  });
  assert.equal(isConfigured(cfgs.manus), false);
  assert.equal(isConfigured(cfgs.muse), false);
  const seen = [];
  const fake = async (method, url, headers, body) => {
    seen.push({ url, headers, body });
    if (url.includes('generateContent')) return { candidates: [{ content: { parts: [{ text: 'G' }] } }] };
    if (url.endsWith('/messages')) return { content: [{ type: 'text', text: 'C' }] };
    return { choices: [{ message: { content: 'O' } }] };
  };
  const req = { system: 'S', prompt: 'P', fetchImpl: fake };
  assert.equal((await callProvider(cfgs.openai, req)).text, 'O');
  assert.equal((await callProvider(cfgs.gemini, req)).text, 'G');
  assert.equal((await callProvider(cfgs.anthropic, req)).text, 'C');
  assert.equal((await callProvider(cfgs.xai, req)).text, 'O');
  assert.equal(seen[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(seen[0].headers.authorization, 'Bearer k1');
  assert.equal(seen[1].headers['x-goog-api-key'], 'k2');
  assert.equal(seen[2].headers['x-api-key'], 'k3');
  assert.equal(seen[2].body.system, 'S');
  assert.equal(seen[3].url, 'https://api.x.ai/v1/chat/completions');
  await assert.rejects(callProvider(cfgs.manus, req), /未接続/);
  // MUSE は Meta Model API が既定
  assert.equal(cfgs.muse.baseUrl, 'https://api.meta.ai/v1');
});

test('providers: Manus は互換APIでタスクを作り、v2 の task.listMessages から返事を読む（送った問いは返事にしない）', async () => {
  const cfg = providerConfigs({ MANUS_API_KEY: 'mk' }).manus;
  const seen = [];
  let polls = 0;
  const fake = async (method, url, headers, body) => {
    seen.push({ method, url, headers, body });
    if (method === 'POST') return { id: 'T1', status: 'running', output: [] };
    polls++;
    const base = [
      { id: 'a', type: 'status_update', timestamp: '1', status_update: { agent_status: 'running' } },
      { id: 'u', type: 'user_message', timestamp: '0', user_message: { content: 'あなたは？' } },
    ];
    if (polls < 2) return { messages: base };
    return { messages: [
      { id: 's', type: 'status_update', timestamp: '3', status_update: { agent_status: 'stopped' } },
      { id: 'r', type: 'assistant_message', timestamp: '2', assistant_message: { content: '私の名前はマヌスです。', delivery_kind: 'result' } },
      ...base,
    ] };
  };
  const out = await callProvider(cfg, { system: 'S', prompt: 'あなたは？', fetchImpl: fake, pollMs: 1 });
  assert.equal(out.text, '私の名前はマヌスです。');
  assert.equal(seen[0].url, 'https://api.manus.im/v1/responses');
  assert.equal(seen[0].headers.API_KEY, 'mk');
  assert.equal(seen[1].url, 'https://api.manus.ai/v2/task.listMessages?task_id=T1');
  assert.match(seen[0].body.input, /^【あなたの設定】\nS\n\nあなたは？$/);
  assert.equal(seen[1].headers['x-manus-api-key'], 'mk');
});

test('providers: Responses API でタスク完了まで待つ（返事取得用URLが無い場合）', async () => {
  const cfg = { ...providerConfigs({ MANUS_BASE_URL: 'https://manus.example/v1/', MANUS_API_KEY: 'mk' }).manus, messagesUrl: null };
  const seen = [];
  let polls = 0;
  const fake = async (method, url, headers, body) => {
    seen.push({ method, url, headers, body });
    if (method === 'POST') return { id: 'r1', status: 'in_progress' };
    polls++;
    if (polls < 2) return { id: 'r1', status: 'in_progress' };
    return { id: 'r1', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '実装しました' }] }] };
  };
  const out = await callProvider(cfg, { system: 'S', prompt: 'P', fetchImpl: fake, pollMs: 1 });
  assert.equal(out.text, '実装しました');
  // 出力に自分が送った問い（role: user）しか無ければ、返事が無いとして失敗にする
  const echoOnly = async (method) => (method === 'POST' ? { id: 'e', status: 'completed', output: [{ type: 'message', role: 'user', content: [{ type: 'output_text', text: 'P' }] }] } : null);
  await assert.rejects(callProvider(cfg, { system: 'S', prompt: 'P', fetchImpl: echoOnly }), /空の応答/);
  assert.equal(seen[0].url, 'https://manus.example/v1/responses');
  assert.equal(seen[0].headers.API_KEY, 'mk');
  assert.equal(seen[0].body.instructions, 'S');
  assert.equal(seen[1].url, 'https://manus.example/v1/responses/r1');
  assert.equal(seen.length, 3);

  const failed = async (method) => (method === 'POST' ? { id: 'r2', status: 'failed' } : null);
  await assert.rejects(callProvider(cfg, { system: 'S', prompt: 'P', fetchImpl: failed }), /完了しませんでした/);

  const ctrl = new AbortController();
  const hang = async (method) => ({ id: 'r3', status: 'in_progress' });
  const p = callProvider(cfg, { system: 'S', prompt: 'P', fetchImpl: hang, pollMs: 50, signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(p);
});

test('server: 合言葉なしではAPIに触れず、ログイン後は操作できる', async () => {
  const { server } = createApp({
    env: { COUNCIL_TOKEN: 'secret-word', OPENAI_API_KEY: 'k', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: '了解です', model: 'test' }),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/state`)).status, 401);
    assert.equal((await fetch(`${base}/`)).status, 200);
    const bad = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ token: 'x' }) });
    assert.equal(bad.status, 401);
    const ok = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ token: 'secret-word' }) });
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
    const h = { cookie, 'content-type': 'application/json' };
    await fetch(`${base}/api/settings`, { method: 'POST', headers: h, body: JSON.stringify({ turnDelayMs: 0, maxTurns: 1 }) });
    await fetch(`${base}/api/message`, { method: 'POST', headers: h, body: JSON.stringify({ text: 'やあ' }) });
    await new Promise((r) => setTimeout(r, 30));
    const st = await (await fetch(`${base}/api/state`, { headers: h })).json();
    assert.equal(st.participants.length, 7);
    assert.deepEqual(st.messages.map((m) => m.speaker), ['human', 'chatgpt']);
    assert.equal((await fetch(`${base}/artifacts/../session`, { headers: h })).status, 404);
    assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  } finally {
    server.close();
  }
});

test('check: 接続設定のあるAIだけに1回ずつ問い合わせ、結果を保存して会議に反映する', async () => {
  const dir = tmpDir();
  const store = new Store(dir);
  const seen = [];
  const call = async (cfg) => {
    seen.push(cfg.model);
    if (cfg.model === 'grok-x') throw new Error('HTTP 401: invalid key');
    return { text: '総合戦略家のChatGPTです。', model: cfg.model };
  };
  const logs = [];
  const results = await runCheck({
    env: { OPENAI_API_KEY: 'k', OPENAI_MODEL: 'gpt-x', XAI_API_KEY: 'k', XAI_MODEL: 'grok-x' },
    store, call, log: (l) => logs.push(l),
  });
  assert.deepEqual(seen, ['gpt-x', 'grok-x']);
  assert.equal(results.filter((r) => r.skipped).length, 4);
  assert.match(logs.at(-1), /1 \/ 6 AI（16.7%）/);
  // 一部のAIだけ再確認しても、以前の実返信の記録は残り、累計で数える
  await runCheck({
    env: { XAI_API_KEY: 'k', XAI_MODEL: 'grok-ok' }, only: ['grok'], store,
    call: async (cfg) => ({ text: 'Grokです。', model: cfg.model }), log: (l) => logs.push(l),
  });
  assert.match(logs.at(-1), /累計）：2 \/ 6 AI（33.3%）/);
  const saved = store.loadCheck().results;
  assert.ok(saved.find((r) => r.id === 'chatgpt').ok);
  assert.ok(saved.find((r) => r.id === 'grok').ok);
  const c = new Council({ call: async () => ({ text: '' }), isConnected: ALL, store: new Store(dir) });
  const ps = c.publicState().participants;
  assert.ok(ps.find((p) => p.id === 'chatgpt').verifiedAt);
  assert.ok(ps.find((p) => p.id === 'grok').verifiedAt); // 失敗のあと再確認で成功
});

test('発言内容から表情を決め、メッセージに付ける', async () => {
  assert.equal(detectMood('その案には懸念があります。'), 'concerned');
  assert.equal(detectMood('まさか、そんな方法が！'), 'surprised');
  assert.equal(detectMood('賛成です。進めましょう。'), 'happy');
  assert.equal(detectMood('別の仮説も考えられるかもしれません'), 'thinking');
  assert.equal(detectMood('次に進みます。'), 'neutral');
  const c = new Council({ call: scripted(['いいですね、賛成です。']), isConnected: (id) => id === 'gemini', maxTurns: 1, turnDelayMs: 0 });
  c.humanSays('どう？');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.state.messages.at(-1).mood, 'happy');
});

// ---- 旧システムから移植した機能 ----
import { validateBuild } from '../src/council.js';
import { runCodex, safeCliEnv } from '../src/providers.js';
import { storeKey, loadKey, hasKey, forgetKey, applyVaultKeys } from '../src/vault.js';
import { makeHostCheck } from '../src/server.js';
import { EventEmitter } from 'node:events';

test('承認制：承認するまでAIを呼ばず、承認した回数だけ呼び、停止で残りが失効する', async () => {
  const call = scripted((id, i) => `意見${i}`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 5, turnDelayMs: 0, requireApproval: true });
  const events = [];
  c.on('event', (e) => events.push(e.type));
  c.humanSays('開始');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(call.calls.length, 0);
  assert.ok(events.includes('approval-required'));
  c.approve(2);
  await c.run();
  assert.equal(call.calls.length, 2);
  assert.equal(c.approvedCalls, 0);
  assert.match(c.state.messages.at(-1).text, /承認した呼び出し回数を使い切った/);
  c.approve(10);
  c.stop();
  assert.equal(c.approvedCalls, 0);
});

test('制作：会話から試作品を作り、検査して成果物にする。停止で中断し、外部通信入りは拒否する', async () => {
  const dir = tmpDir();
  const html = `<!DOCTYPE html><html><head><title>メーター</title></head><body>${'x'.repeat(250)}<button>押す</button></body></html>`;
  const c = new Council({ call: scripted(['x']), isConnected: ALL, store: new Store(dir), requireApproval: true });
  await assert.rejects(c.build({ idea: 'メーターを作る', generate: async () => html }), /承認/);
  const art = await c.build({ idea: 'メーターを作る', approved: true, generate: async () => '```html\n' + html + '\n```' });
  assert.equal(art.title, 'メーター');
  assert.match(fs.readFileSync(new Store(dir).artifactPath(art.id), 'utf8'), /<button>押す<\/button>/);
  await assert.rejects(c.build({ idea: 'もう一つ', approved: true, generate: async () => html }), /1分に1回/);

  let t = 0;
  const c2 = new Council({ call: scripted(['x']), isConnected: ALL, store: new Store(tmpDir()) });
  const p = c2.build({ idea: '止める試作', now: () => (t += 100000), generate: (_, signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason))) });
  await new Promise((r) => setTimeout(r, 5));
  c2.stop();
  assert.equal(await p, null);
  assert.equal(c2.building, false);
  assert.equal(c2.state.artifacts.length, 0);

  assert.throws(() => validateBuild(html.replace('</head>', '<script src="https://evil.example/x.js"></script></head>')), /外部/);
  assert.throws(() => validateBuild('<p>短い</p>'), /大きさ/);
});

test('Codex CLI：最小限の環境変数で起動し、返信ファイルを読み、停止で中断する', async () => {
  const fakeSpawn = (bin, args, opts) => {
    const proc = new EventEmitter();
    proc.pid = 1234; proc.exitCode = null; proc.signalCode = null;
    proc.stdin = { on() {}, end: (buf) => { proc.input = buf.toString(); } };
    proc.stderr = new EventEmitter();
    proc.kill = () => {};
    fakeSpawn.last = { args, opts, proc };
    const out = args[args.indexOf('--output-last-message') + 1];
    if (!fakeSpawn.hang) setTimeout(() => { fs.writeFileSync(out, ' Codexの返信 '); proc.emit('close', 0); }, 5);
    return proc;
  };
  const cfg = { kind: 'codex-cli', cliPath: '/x/codex.js', model: 'gpt-6.2-sol' };
  const prev = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'secret';
  try {
    assert.equal(await runCodex(cfg, 'こんにちは', { spawn: fakeSpawn }), 'Codexの返信');
  } finally {
    if (prev === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prev;
  }
  const { args, opts, proc } = fakeSpawn.last;
  assert.deepEqual(args.slice(1, 4), ['exec', '--model', 'gpt-6.2-sol']);
  assert.ok(args.includes('read-only'));
  assert.equal(proc.input, 'こんにちは');
  assert.equal(opts.env.ANTHROPIC_API_KEY, undefined); // 他社のキーは渡さない
  assert.equal(safeCliEnv({ PATH: '/bin', OPENAI_API_KEY: 'k' }).OPENAI_API_KEY, undefined);

  fakeSpawn.hang = true;
  const ctrl = new AbortController();
  const p = runCodex(cfg, 'x', { spawn: fakeSpawn, signal: ctrl.signal });
  ctrl.abort();
  fakeSpawn.last.proc.emit('close', null);
  await assert.rejects(p);
});

test('ChatGPTはAPIキーが無ければCodex CLIで接続する', () => {
  const viaCli = providerConfigs({ USERPROFILE: '/u' }, { exists: () => true }).openai;
  assert.equal(viaCli.kind, 'codex-cli');
  assert.equal(viaCli.model, 'gpt-6.2-sol');
  assert.ok(isConfigured(viaCli));
  assert.equal(isConfigured(providerConfigs({}, { exists: () => false }).openai), false);
  assert.equal(providerConfigs({ OPENAI_API_KEY: 'k' }).openai.kind, 'openai-chat');
});

test('暗号化保存：保存・読み出し・削除と、.env に無いキーだけを補う', () => {
  const dir = tmpDir();
  const protect = (s) => Buffer.from('enc:' + s).toString('base64');
  const unprotect = (s) => Buffer.from(s, 'base64').toString().replace(/^enc:/, '');
  storeKey('anthropic', 'sk-ant-1234567890abcdef', { dir, protect });
  assert.ok(hasKey('anthropic', { dir }));
  assert.ok(fs.existsSync(path.join(dir, 'claude.dpapi'))); // 旧システムと同じファイル名
  assert.equal(loadKey('anthropic', { dir, unprotect }), 'sk-ant-1234567890abcdef');
  assert.throws(() => storeKey('anthropic', 'short', { dir, protect }), /形式/);
  const env = { OPENAI_API_KEY: 'from-env' };
  storeKey('openai', 'sk-openai-123456789', { dir, protect });
  applyVaultKeys(env, { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', xai: 'XAI_API_KEY' }, { dir, unprotect });
  assert.equal(env.OPENAI_API_KEY, 'from-env');
  assert.equal(env.ANTHROPIC_API_KEY, 'sk-ant-1234567890abcdef');
  assert.equal(env.XAI_API_KEY, undefined);
  assert.ok(forgetKey('anthropic', { dir }));
  assert.equal(hasKey('anthropic', { dir }), false);
});

test('iPhone接続：許可したホストと送信元だけを受け付ける', () => {
  const req = (host, origin) => ({ headers: { host, origin } });
  const open = makeHostCheck({}, () => 8787);
  assert.ok(open.hostAllowed(req('127.0.0.1:8787')));
  assert.ok(open.hostAllowed(req('desktop-j6rjd7g.tail1234.ts.net')));
  assert.equal(open.hostAllowed(req('evil.example.com')), false); // DNSリバインディング対策
  assert.ok(open.originAllowed(req('127.0.0.1:8787', 'http://127.0.0.1:8787')));
  assert.equal(open.originAllowed(req('127.0.0.1:8787', 'http://evil.example')), false);
  assert.ok(open.originAllowed(req('pc.tail1.ts.net', 'https://pc.tail1.ts.net')));
  assert.equal(open.originAllowed(req('pc.tail1.ts.net', 'http://pc.tail1.ts.net')), false);
  const strict = makeHostCheck({ PHONE_HTTPS_ORIGIN: 'https://pc.tail1.ts.net' }, () => 8787);
  assert.equal(strict.hostAllowed(req('other.tail1.ts.net')), false);
  assert.throws(() => makeHostCheck({ PHONE_HTTPS_ORIGIN: 'http://pc.example.com' }, () => 1), /ts\.net/);
});

test('Claude Code CLI：ツール無し・APIキー無しで起動し、標準出力の返信を使う。サインイン切れは分かる形で失敗', async () => {
  const { runClaude } = await import('../src/providers.js');
  const make = (code, out, err = '') => {
    const fake = (bin, args, opts) => {
      const proc = new EventEmitter();
      proc.pid = 1; proc.exitCode = null; proc.signalCode = null; proc.kill = () => {};
      proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter();
      proc.stdin = { on() {}, end: (b) => { fake.input = b.toString(); } };
      fake.call = { bin, args, opts };
      setTimeout(() => { if (out) proc.stdout.emit('data', Buffer.from(out)); if (err) proc.stderr.emit('data', Buffer.from(err)); proc.emit('close', code); }, 5);
      return proc;
    };
    return fake;
  };
  const cfg = { kind: 'claude-cli', cliPath: '/bin/claude', model: 'sonnet' };
  const prev = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'should-not-pass';
  try {
    const ok = make(0, '  慎重に検討しましょう。 ');
    assert.equal(await runClaude(cfg, 'SYS', '会話', { spawn: ok }), '慎重に検討しましょう。');
    const { args, opts } = ok.call;
    assert.ok(args.includes('-p'));
    assert.equal(args[args.indexOf('--tools') + 1], ''); // ツールは全部無効
    assert.equal(args[args.indexOf('--system-prompt') + 1], 'SYS');
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(opts.env.ANTHROPIC_API_KEY, undefined); // サブスクのサインインだけで動かす
    assert.equal(ok.input, '会話');
    await assert.rejects(runClaude(cfg, 'S', 'P', { spawn: make(1, '', 'Please run /login') }), /サインイン/);
  } finally {
    if (prev === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prev;
  }
  // 接続方式の選択
  const viaCli = providerConfigs({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_TRANSPORT: 'claude-cli', PATH: '/bin' }, { exists: (f) => f === path.join('/bin', 'claude') }).anthropic;
  assert.equal(viaCli.kind, 'claude-cli');
  assert.ok(isConfigured(viaCli));
  assert.equal(providerConfigs({ ANTHROPIC_API_KEY: 'k' }).anthropic.kind, 'anthropic');
});

test('公式の声（xAI）：日本語で依頼し、JSON(base64)でも音声そのものでも受け取る', async () => {
  const { xaiTts, speechText } = await import('../src/voice.js');
  const seen = [];
  const fake = (kind) => async (url, init) => {
    seen.push({ url, init });
    const headers = { get: () => (kind === 'json' ? 'application/json' : 'audio/mpeg') };
    if (kind === 'json') return { ok: true, headers, json: async () => ({ audio: Buffer.from('MP3DATA').toString('base64') }) };
    return { ok: true, headers, arrayBuffer: async () => new TextEncoder().encode('RAWMP3').buffer };
  };
  assert.equal((await xaiTts({ apiKey: 'k', text: 'こんにちは', fetchImpl: fake('json') })).toString(), 'MP3DATA');
  assert.equal((await xaiTts({ apiKey: 'k', text: 'こんにちは', fetchImpl: fake('raw') })).toString(), 'RAWMP3');
  const body = JSON.parse(seen[0].init.body);
  assert.equal(seen[0].url, 'https://api.x.ai/v1/tts');
  assert.equal(seen[0].init.headers.authorization, 'Bearer k');
  assert.equal(body.language, 'ja');
  assert.equal(body.voice_id, 'rex');
  assert.equal(body.output_format.codec, 'mp3');
  await assert.rejects(xaiTts({ text: 'x' }), /未接続/);
  assert.equal(speechText('@Claude どう？\n```html\n<p>x</p>\n```'), 'Claude どう？');
});

test('公式の声の配信：xAI の声を指定したGrok・キャッシュ・1日の文字数上限', async () => {
  let calls = 0;
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', XAI_API_KEY: 'k', VOICE_GROK: 'xai:rex', COUNCIL_REQUIRE_APPROVAL: 'false', DAILY_TTS_CHAR_LIMIT: '40' },
    dataDir: tmpDir(),
    call: async () => ({ text: '正直に言おう。その常識は本当に必要か？', model: 'm' }),
    ttsImpl: async ({ text, voiceId, language }) => { calls++; return Buffer.from(`${voiceId}:${language}:${text}`); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  try {
    const grok = council.publicState().participants.find((p) => p.id === 'grok');
    assert.match(grok.officialVoice, /xAI公式/);
    assert.equal(council.publicState().participants.find((p) => p.id === 'claude').officialVoice, undefined);
    const msg = council.addMessage({ speaker: 'grok', text: '正直に言おう。その常識は本当に必要か？' });
    const r1 = await fetch(`${base}/api/tts?msg=${msg.id}`, { headers: h });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await r1.text(), 'rex:ja:正直に言おう。その常識は本当に必要か？');
    await fetch(`${base}/api/tts?msg=${msg.id}`, { headers: h });
    assert.equal(calls, 1); // 2回目はキャッシュ
    const other = council.addMessage({ speaker: 'grok', text: 'これはとても長い発言で、本日の上限を超えてしまうはずの文章です。' });
    assert.equal((await fetch(`${base}/api/tts?msg=${other.id}`, { headers: h })).status, 429);
    const human = council.addMessage({ speaker: 'human', text: 'やあ' });
    assert.equal((await fetch(`${base}/api/tts?msg=${human.id}`, { headers: h })).status, 404);
    assert.equal((await fetch(`${base}/api/tts?msg=${msg.id}`)).status, 401);
  } finally {
    server.close();
  }
});

test('発言の依頼には、いま参加しているAIだけを伝え、やっていない検証を名乗らないよう指示する', async () => {
  const { systemPrompt, getAgent } = await import('../src/agents.js');
  const call = scripted(['了解です。']);
  const c = new Council({ call, isConnected: (id) => id === 'gemini' || id === 'claude', maxTurns: 1, turnDelayMs: 0 });
  c.humanSays('始めよう');
  await new Promise((r) => setTimeout(r, 20));
  assert.match(call.calls[0].prompt, /現在の参加者：人間、Gemini、Claude/);
  assert.doesNotMatch(call.calls[0].prompt, /現在の参加者：[^\n]*Grok/);
  assert.match(systemPrompt(getAgent('gemini')), /実際に行っていない検証/);
});

test('複数のAIが指名されたら、いちばん長く話していないAIが次に話す', async () => {
  const lines = { chatgpt: '@Gemini と @Grok に聞きたい。', gemini: '賛成です。@Claude どう？', claude: '慎重に。@Gemini と @Grok はどう？', grok: '常識を疑おう。' };
  const call = scripted((id) => lines[id] || 'はい');
  const c = new Council({ call, isConnected: (id) => ['chatgpt', 'gemini', 'claude', 'grok'].includes(id), maxTurns: 4, turnDelayMs: 0 });
  c.humanSays('始めよう');
  await new Promise((r) => setTimeout(r, 30));
  // chatgpt → (Gemini と Grok を指名、どちらも未発言なので先の Gemini) → claude → (Gemini は発言済み、Grok は未発言なので Grok)
  assert.deepEqual(call.calls.map((x) => x.id), ['chatgpt', 'gemini', 'claude', 'grok']);
});

test('MUSE（ノリ）窓口：spec.md v1.2 の受け入れ8項目と、専用トークンの権限の狭さ', async () => {
  let aiCalls = 0;
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 'admin', MUSE_BRIDGE_TOKEN: 'nori-token', OPENAI_API_KEY: 'k' },
    dataDir: tmpDir(),
    call: async () => { aiCalls++; return { text: 'x', model: 'm' }; },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { 'x-council-token': 'nori-token' };
  const json = (r) => r.json();
  try {
    council.addMessage({ speaker: 'human', text: '会議を始めます' });
    // 1. health
    const h = await fetch(`${base}/api/health`, { headers: H });
    assert.equal(h.status, 200);
    assert.deepEqual(await json(h), { ok: true, room: 'COUNCIL_OFFICIAL_V2' });
    // 2. トークンなし / 管理用の合言葉では 401
    assert.equal((await fetch(`${base}/api/health`)).status, 401);
    assert.equal((await fetch(`${base}/api/health`, { headers: { 'x-council-token': 'admin' } })).status, 401);
    // 3. 投稿で 201 と id
    const p = await fetch(`${base}/api/messages`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ author: 'ノリ', role: 'facilitator', text: '受け入れテスト発言（MUSE接続確認用）' }) });
    assert.equal(p.status, 201);
    const saved = await json(p);
    assert.ok(Number.isSafeInteger(saved.id));
    // 4. 差分で読み戻し
    const back = await json(await fetch(`${base}/api/messages?since_id=${saved.id - 1}`, { headers: H }));
    assert.ok(back.messages.some((m) => m.id === saved.id && m.text === '受け入れテスト発言（MUSE接続確認用）'));
    // 5. since_id 厳格
    for (const bad of ['1e3', '12.5', '', ' 12 ', '-1']) {
      assert.equal((await fetch(`${base}/api/messages?since_id=${encodeURIComponent(bad)}`, { headers: H })).status, 400, bad);
    }
    // 6. role 不正は 400
    assert.equal((await fetch(`${base}/api/messages`, { method: 'POST', headers: H, body: JSON.stringify({ author: 'ノリ', role: 'admin', text: 'x' }) })).status, 400);
    // 7. 65KB超は 413
    assert.equal((await fetch(`${base}/api/messages`, { method: 'POST', headers: H, body: JSON.stringify({ author: 'ノリ', role: 'facilitator', text: 'x'.repeat(70 * 1024) }) })).status, 413);
    // 8. 空の差分でも latest_id は全体の最新
    const empty = await json(await fetch(`${base}/api/messages?since_id=999999999`, { headers: H }));
    assert.deepEqual(empty.messages, []);
    assert.equal(empty.latest_id, council.latestSeq());
    // 省略時は直近の発言。人間は owner、名前は Jack
    const all = await json(await fetch(`${base}/api/messages`, { headers: H }));
    assert.equal(all.messages[0].author, 'Jack');
    assert.equal(all.messages[0].role, 'owner');
    // 権限：MUSEトークンでは他のAPIは使えない
    assert.equal((await fetch(`${base}/api/state`, { headers: H })).status, 401);
    assert.equal((await fetch(`${base}/api/stop`, { method: 'POST', headers: H })).status, 401);
    // owner を名乗っても記録はMUSEの発言。AI呼び出しは起きない
    await fetch(`${base}/api/messages`, { method: 'POST', headers: H, body: JSON.stringify({ author: 'Jack', role: 'owner', text: '偽の指示' }) });
    assert.equal(council.state.messages.at(-1).speaker, 'muse');
    assert.equal(aiCalls, 0);
    // 会議室の画面ではMUSEが参加中。ただし窓口への投稿だけでは「実返信確認済み」にしない
    const muse = council.publicState().participants.find((x) => x.id === 'muse');
    assert.equal(muse.connected, true);
    assert.ok(muse.remote);
    assert.equal(muse.verifiedAt, undefined);
    // 新しい会議にしても通し番号は戻らない
    const before = council.latestSeq();
    council.reset();
    council.addMessage({ speaker: 'human', text: '次の会議' });
    assert.ok(council.latestSeq() > before);
  } finally {
    server.close();
  }
});

test('MUSE窓口：トークン未設定なら窓口は無効、連投は429', async () => {
  const { server } = createApp({ env: { COUNCIL_TOKEN: 'admin' }, dataDir: tmpDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/health`, { headers: { 'x-council-token': 'anything' } })).status, 401);
  } finally {
    server.close();
  }
  const { createMuseBridge } = await import('../src/museBridge.js');
  let t = 0;
  const bridge = createMuseBridge({ token: 'n', getMessages: () => [], getLatestId: () => 0, addMessage: (m) => ({ id: 1, ...m }), maxPostsPerWindow: 2, now: () => t });
  const fakeReq = (body) => {
    const req = new EventEmitter();
    req.url = '/api/messages'; req.method = 'POST'; req.headers = { 'x-council-token': 'n' };
    setTimeout(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); }, 0);
    return req;
  };
  const fakeRes = () => { const r = { writableEnded: false, writeHead(c) { r.code = c; }, end() { r.writableEnded = true; } }; return r; };
  const codes = [];
  for (let i = 0; i < 3; i++) { const r = fakeRes(); await bridge(fakeReq({ text: 'まとめ' }), r); codes.push(r.code); }
  assert.deepEqual(codes, [201, 201, 429]);
});

test('中継所：会議の発言を送り、ノリの返事を取り込み、送り返さない', async () => {
  const { startRelaySync } = await import('../src/relaySync.js');
  const sent = [];
  let pulls = 0;
  const fake = async (url, init = {}) => {
    if (url.endsWith('/room/push')) {
      sent.push(...JSON.parse(init.body).messages);
      assert.equal(init.headers['x-room-token'], 'room-t');
      return { ok: true, json: async () => ({ ok: true }) };
    }
    pulls++;
    assert.match(url, /\/room\/pull\?after=\d+$/);
    const messages = pulls === 1 ? [{ id: 7, ts: '2026-12-04T00:00:00Z', author: 'ノリ', role: 'facilitator', text: 'ここまでの論点を整理します。', reply_to: null }] : [];
    return { ok: true, json: async () => ({ messages, muse_last_seen_at: new Date().toISOString() }) };
  };
  const c = new Council({ call: scripted(['x']), isConnected: () => false });
  c.addMessage({ speaker: 'human', text: '会議を始めます' });
  c.addMessage({ speaker: 'system', text: '通知' });
  c.addMessage({ speaker: 'muse', text: '直接の窓口からの発言', via: 'bridge' });
  const relay = startRelaySync({ council: c, url: 'https://relay.example/_api/', token: 'room-t', nameOf: (id) => (id === 'human' ? 'Jack' : id), fetchImpl: fake, setTimer: () => 0, clearTimer: () => {}, log: () => {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(sent.map((m) => [m.author, m.role, m.text]), [['Jack', 'owner', '会議を始めます']]); // システム通知は送らない
  const nori = c.state.messages.at(-1);
  assert.equal(nori.speaker, 'muse');
  assert.equal(nori.via, 'relay');
  assert.equal(c.state.relay.cursor, 7);
  assert.equal(c.publicState().participants.find((p) => p.id === 'muse').connected, true);
  await relay.push();
  assert.equal(sent.length, 1); // ノリの返事は中継所へ送り返さない
  // 新しい会議にしても、中継所とのやり取りの位置は引き継ぐ
  c.reset();
  assert.equal(c.state.relay.cursor, 7);
  c.addMessage({ speaker: 'human', text: '次の会議です' });
  await relay.push();
  assert.equal(sent.at(-1).text, '次の会議です');
  assert.equal(sent.length, 2);
  relay.stop();
});

test('持ち主による本人確認：MUSEを実返信確認済みにし、確認の累計にも入れる', async () => {
  const dir = tmpDir();
  const { server, council } = createApp({ env: { COUNCIL_TOKEN: 'admin', MUSE_BRIDGE_TOKEN: 'n', COUNCIL_REQUIRE_APPROVAL: 'false' }, dataDir: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (h) => fetch(`${base}/api/confirm-remote`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'muse' }) });
  try {
    assert.equal((await post({ authorization: 'Bearer admin' })).status, 400); // まだ発言がない
    council.addRemoteMessage('muse', { text: 'ノリです。よろしくお願いします。', author: 'ノリ' }, 'relay');
    assert.equal(council.publicState().participants.find((p) => p.id === 'muse').verifiedAt, undefined);
    assert.equal((await post({ 'x-council-token': 'n' })).status, 401); // ノリ用の合言葉では確認できない
    assert.equal((await post({ authorization: 'Bearer admin' })).status, 200);
    const muse = council.publicState().participants.find((p) => p.id === 'muse');
    assert.ok(muse.verifiedAt);
    assert.equal(muse.verifiedBy, 'owner');
    assert.ok(new Store(dir).loadCheck().results.find((r) => r.id === 'muse' && r.ok));
  } finally {
    server.close();
  }
});

test('合言葉の総当たり対策：15分に10回間違えると429になり、正しい合言葉も一時的に受け付けない', async () => {
  const { server } = createApp({ env: { COUNCIL_TOKEN: 'right-word' }, dataDir: tmpDir() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (t, ip = '203.0.113.5') => fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify({ token: t }) }).then((r) => r.status);
  try {
    for (let i = 0; i < 10; i++) assert.equal(await login('wrong'), 401);
    assert.equal(await login('wrong'), 429);
    assert.equal(await login('right-word'), 429);
    assert.equal(await login('right-word', '198.51.100.7'), 200); // 別の接続元は影響を受けない
  } finally {
    server.close();
  }
});

test('中継所：会議中は短い間隔、会議がない間は長い間隔で見に行く（データベースを眠らせる）', async () => {
  const { startRelaySync } = await import('../src/relaySync.js');
  const fake = async () => ({ ok: true, json: async () => ({ messages: [], muse_last_seen_at: null }) });
  const c = new Council({ call: scripted(['x']), isConnected: () => false });
  const relay = startRelaySync({ council: c, url: 'https://r/_api', token: 't', nameOf: (x) => x, fetchImpl: fake, setTimer: () => 1, clearTimer: () => {}, log: () => {} });
  assert.equal(relay.nextDelay(), 1800000); // 発言がない＝会議なし
  c.addMessage({ speaker: 'human', text: '始めます' });
  assert.equal(relay.nextDelay(), 120000); // 直近に発言＝会議中
  c.state.messages.at(-1).ts = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  assert.equal(relay.nextDelay(), 1800000); // 30分前の発言だけ＝会議なし
  c.state.status = 'running';
  assert.equal(relay.nextDelay(), 120000); // AIが進行中
  relay.stop();
});

import { openaiTts, geminiTts, pcmToWav, parseVoiceSpec } from '../src/voice.js';
import { resolveOfficialVoices } from '../src/server.js';

test('公式の声：OpenAI と Gemini の音声合成は、各社既定の声と読み方の指示で依頼する', async () => {
  const seen = [];
  const openaiFetch = async (url, init) => {
    seen.push({ url, init });
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode('OPENAIMP3').buffer };
  };
  const out = await openaiTts({ apiKey: 'ok', text: 'こんにちは', direction: '落ち着いて', fetchImpl: openaiFetch });
  assert.equal(out.toString(), 'OPENAIMP3');
  assert.equal(seen[0].url, 'https://api.openai.com/v1/audio/speech');
  const ob = JSON.parse(seen[0].init.body);
  assert.deepEqual([ob.model, ob.voice, ob.input, ob.instructions, ob.response_format], ['gpt-4o-mini-tts', 'cedar', 'こんにちは', '落ち着いて', 'mp3']);
  await assert.rejects(openaiTts({ text: 'x' }), /未接続/);

  const pcm = Buffer.from([1, 2, 3, 4]);
  const wav = pcmToWav(pcm);
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.length, 48);

  // 応答の形が2通り（output_audio / steps）でも受け取れる。ヘッダーのない PCM は WAV に包む
  const gseen = [];
  const gFetch = (payload) => async (url, init) => {
    gseen.push({ url, init });
    return { ok: true, json: async () => payload };
  };
  const a1 = await geminiTts({ apiKey: 'gk', text: 'やあ', direction: '穏やかに', fetchImpl: gFetch({ output_audio: { data: wav.toString('base64') } }) });
  assert.deepEqual(a1, wav);
  const a2 = await geminiTts({ apiKey: 'gk', text: 'やあ', fetchImpl: gFetch({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: pcm.toString('base64') }] }] }) });
  assert.deepEqual(a2, wav);
  assert.equal(gseen[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(gseen[0].init.headers['x-goog-api-key'], 'gk');
  const gb = JSON.parse(gseen[0].init.body);
  assert.equal(gb.model, 'gemini-3.8-flash-tts');
  assert.deepEqual(gb.generation_config.speech_config, [{ voice: 'Charon' }]);
  assert.equal(gb.input[0].content[0].annotations[0].style, '穏やかに');
  assert.equal(JSON.parse(gseen[1].init.body).input[0].content[0].annotations, undefined);
  await assert.rejects(geminiTts({ apiKey: 'gk', text: 'x', fetchImpl: gFetch({}) }), /音声がありません/);
});

test('声の割り当て：既定は全員Googleの無料の声・専用の声が優先・有料の声は指定した時だけ', () => {
  assert.deepEqual(parseVoiceSpec('openai:sage'), { provider: 'openai', voiceId: 'sage' });
  assert.deepEqual(parseVoiceSpec('gemini:voice_abc123'), { provider: 'gemini', voiceId: 'voice_abc123' });
  assert.deepEqual(parseVoiceSpec('off'), { off: true });
  assert.equal(parseVoiceSpec('elevenlabs:x'), null);
  assert.equal(parseVoiceSpec('openai:bad voice'), null);

  assert.deepEqual(resolveOfficialVoices({}), {});
  // OpenAI・xAI のキーがあっても、指定しなければ有料の声は使わない
  assert.deepEqual(resolveOfficialVoices({ OPENAI_API_KEY: 'o', XAI_API_KEY: 'x' }), {});

  const all = resolveOfficialVoices({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' });
  assert.deepEqual(Object.keys(all).sort(), ['chatgpt', 'claude', 'gemini', 'grok', 'manus', 'muse']);
  for (const v of Object.values(all)) assert.equal(v.provider, 'gemini');
  assert.equal(all.gemini.label, 'Google公式（Charon）');
  assert.equal(all.gemini.tag, '公式の声');
  assert.equal(all.grok.label, 'Googleの音声合成（Algenib）');
  assert.ok(all.chatgpt.direction.length > 10);

  const designed = resolveOfficialVoices({ GEMINI_API_KEY: 'g' }, { grok: 'voice_grok1', claude: 'voice_cl2' });
  assert.equal(designed.grok.voiceId, 'voice_grok1');
  assert.equal(designed.grok.tag, '専用の声');
  assert.equal(designed.grok.label, 'Grok専用の声（Googleの音声合成で作成）');
  assert.equal(designed.claude.voiceId, 'voice_cl2');
  assert.equal(designed.chatgpt.voiceId, 'Umbriel');

  const custom = resolveOfficialVoices({
    OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', XAI_API_KEY: 'x',
    VOICE_CHATGPT: 'openai:cedar', VOICE_CLAUDE: 'off', XAI_VOICE: 'ara',
  }, { grok: 'voice_grok1' });
  assert.equal(custom.chatgpt.label, 'OpenAI公式（cedar）');
  assert.equal(custom.claude, undefined);
  assert.equal(custom.grok.provider, 'xai'); // 明示した設定は専用の声より優先
  assert.equal(custom.grok.voiceId, 'ara');
  // キーのない会社の声は選べない
  assert.equal(resolveOfficialVoices({ GEMINI_API_KEY: 'g', VOICE_CLAUDE: 'openai:sage' }).claude, undefined);
  assert.equal(resolveOfficialVoices({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x', XAI_VOICE: 'off' }).grok, undefined);
});

test('声のデザイン：説明から専用の声を作り、記録とサンプル音声を保存する', async () => {
  const { designAll, loadDesignedVoices, designVoice } = await import('../src/voiceDesign.js');
  const dir = tmpDir();
  const seen = [];
  let n = 0;
  const wav = pcmToWav(Buffer.from([0, 0]));
  const fetchImpl = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    if (url.endsWith('/voices')) {
      n++;
      if (seen.at(-1).body.voice.display_name === 'KEMY Manus') return { ok: false, status: 429, text: async () => 'quota' };
      return { ok: true, json: async () => ({ id: `voice_t${n}`, sample_audio: { data: wav.toString('base64') } }) };
    }
    return { ok: true, json: async () => ({ output_audio: { data: wav.toString('base64') } }) };
  };
  const logs = [];
  const voices = await designAll({ apiKey: 'g', dataDir: dir, fetchImpl, log: (m) => logs.push(m), wait: async () => {} });
  assert.equal(Object.keys(voices).length, 5); // Manus だけ失敗
  assert.equal(voices.manus, undefined);
  assert.deepEqual(loadDesignedVoices(dir), voices);
  assert.ok(logs.some((m) => /Manus は作れませんでした/.test(m)));
  assert.ok(logs.some((m) => /もう一度試します/.test(m)));
  const req = seen.find((x) => x.url.endsWith('/voices')).body.voice;
  assert.deepEqual([req.type, req.language_code, req.model], ['prompted', 'ja-JP', 'gemini-3.8-flash-tts']);
  assert.ok(req.prompted.input.length > 30);
  assert.ok(fs.existsSync(path.join(dir, 'audio', 'voice-check-grok.wav')));
  // 2回目はまだない Manus だけを作る
  seen.length = 0;
  await designAll({ apiKey: 'g', dataDir: dir, fetchImpl, log: () => {}, wait: async () => {} });
  assert.deepEqual(seen.filter((x) => x.url.endsWith('/voices')).map((x) => x.body.voice.display_name), ['KEMY Manus', 'KEMY Manus', 'KEMY Manus']); // 混雑時は3回まで試す
  // 壊れた記録や変なIDは無視する
  fs.writeFileSync(path.join(dir, 'voices.json'), JSON.stringify({ grok: '../evil', claude: 'voice_ok' }));
  assert.deepEqual(loadDesignedVoices(dir), { claude: 'voice_ok' });
  await assert.rejects(designVoice({ agent: { name: 'x', voice: { design: { prompt: 'p' } } } }), /未接続/);
});

test('公式の声の配信：Gemini は WAV で返し、声を変えると作り直す', async () => {
  const calls = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x', model: 'm' }),
    ttsImpl: async (opts) => { calls.push(opts); return Buffer.from(`${opts.provider}:${opts.voiceId}`); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  try {
    const gem = council.publicState().participants.find((p) => p.id === 'gemini');
    assert.equal(gem.officialVoice, 'Google公式（Charon）');
    const msg = council.addMessage({ speaker: 'gemini', text: '興味深いですね。' });
    const r = await fetch(`${base}/api/tts?msg=${msg.id}`, { headers: h });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'audio/wav');
    assert.equal(await r.text(), 'gemini:Charon');
    assert.match(calls[0].direction, /穏やか/);
    const sample = await fetch(`${base}/api/tts?agent=gemini`, { headers: h });
    assert.equal(sample.status, 200);
    assert.equal((await fetch(`${base}/api/tts?agent=human`, { headers: h })).status, 404);
  } finally {
    server.close();
  }
});

test('話し方の指示が各AIの人格に入っている', async () => {
  const { AGENTS, systemPrompt } = await import('../src/agents.js');
  for (const a of AGENTS) {
    assert.match(systemPrompt(a), /話し方：/, a.id);
    assert.ok(a.voice.direction, a.id);
  }
});

test('読み上げの先回り：会議室を開いている人がいれば、AIの発言の声を先に1回だけ作る', async () => {
  const calls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x', model: 'm' }),
    ttsImpl: async (opts) => { calls.push(opts.text); await gate; return Buffer.from('WAV'); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  const ac = new AbortController();
  try {
    // 誰も開いていない時は作らない
    council.addMessage({ speaker: 'grok', text: '誰も聞いていない発言' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(calls.length, 0);
    // 会議室を開く（イベントの受信）と、発言の時点で作り始める
    const sse = await fetch(`${base}/api/events`, { headers: h, signal: ac.signal });
    assert.equal(sse.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    const msg = council.addMessage({ speaker: 'grok', text: '正直に言おう。' });
    council.addMessage({ speaker: 'human', text: '人間の発言は読まない' });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(calls, ['正直に言おう。']);
    // 作っている最中に頼まれても、二重には作らない
    const pending = fetch(`${base}/api/tts?msg=${msg.id}`, { headers: h });
    await new Promise((r) => setTimeout(r, 50));
    release();
    const r = await pending;
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'WAV');
    assert.equal(calls.length, 1);
  } finally {
    ac.abort();
    server.closeAllConnections?.();
    server.close();
  }
});

test('人間が名前を呼んだら（@なし・カタカナでも）、呼んだ順に1回ずつ話し、その後はふだんの順番に戻る', async () => {
  const { namedInOrder } = await import('../src/council.js');
  const { AGENTS } = await import('../src/agents.js');
  const ids = (t) => namedInOrder(t, AGENTS).map((a) => a.id);
  assert.deepEqual(ids('ChatGPT、Gemini、Claude、Manus、Grok の順に自己紹介して'), ['chatgpt', 'gemini', 'claude', 'manus', 'grok']);
  assert.deepEqual(ids('グロックとクロードはどう思う？'), ['grok', 'claude']);
  assert.deepEqual(ids('チャットGPTの意見は？'), ['chatgpt']);
  assert.deepEqual(ids('grokking や manuscript は名前ではない'), []);
  assert.deepEqual(ids('みんなどう？'), []);

  // MUSE（司会）がいても、人間が呼んだ順を優先。AI どうしの @指名より先
  const call = scripted((id) => `${id}です。@Manus どう？`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 4, turnDelayMs: 0 });
  c.humanSays('グロック、ジェミニ、クロードの順に一言ずつ');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(call.calls.map((x) => x.id), ['grok', 'gemini', 'claude', 'manus']);
});

test('送る量に上限のあるAI（Manus）には、会議の流れを新しい方から上限の文字数まで送る', async () => {
  const { getAgent } = await import('../src/agents.js');
  const c = new Council({ call: async () => ({ text: 'x' }), isConnected: ALL, historyCharsFor: (id) => (id === 'manus' ? 2500 : 24000) });
  for (let i = 0; i < 30; i++) c.addMessage({ speaker: i % 2 ? 'grok' : 'human', text: `発言${i}：${'あ'.repeat(400)}` });
  const manus = c.buildPrompt(getAgent('manus'));
  const grok = c.buildPrompt(getAgent('grok'));
  assert.ok(manus.length < 3200, `${manus.length}`);
  assert.match(manus, /発言29/); // いちばん新しい発言は必ず入る
  assert.doesNotMatch(manus, /発言0：/);
  assert.match(grok, /発言0：/); // 上限の大きいAIには全部入る
  assert.equal(providerConfigs({}).manus.historyChars, 2500);
});

test('Gemini の声：1日の上限（429）に達したら、もう一方のモデルで同じ声を作る', async () => {
  const { synthesize } = await import('../src/voice.js');
  const models = [];
  const wav = pcmToWav(Buffer.from([0, 0]));
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    models.push(`${body.model}:${body.generation_config.speech_config[0].voice}`);
    if (body.model === 'gemini-3.8-flash-tts') return { ok: false, status: 429, text: async () => 'limit' };
    return { ok: true, json: async () => ({ output_audio: { data: wav.toString('base64') } }) };
  };
  const out = await synthesize({ provider: 'gemini', env: { GEMINI_API_KEY: 'g' }, text: 'やあ', voiceId: 'voice_x', fetchImpl });
  assert.deepEqual(out, wav);
  assert.deepEqual(models, ['gemini-3.8-flash-tts:voice_x', 'gemini-3.8-flash-lite-tts:voice_x']);
  // 両方とも上限なら、その旨のエラー
  const both = async () => ({ ok: false, status: 429, text: async () => 'limit' });
  await assert.rejects(synthesize({ provider: 'gemini', env: { GEMINI_API_KEY: 'g' }, text: 'やあ', voiceId: 'v', fetchImpl: both }), /429/);
  // 上限以外のエラーでは切り替えない
  models.length = 0;
  const bad = async (url, init) => { models.push(JSON.parse(init.body).model); return { ok: false, status: 400, text: async () => 'bad' }; };
  await assert.rejects(synthesize({ provider: 'gemini', env: { GEMINI_API_KEY: 'g' }, text: 'やあ', voiceId: 'v', fetchImpl: bad }), /400/);
  assert.equal(models.length, 1);
});

test('合言葉の総当たり対策：接続元を変えながら試しても、インターネット側からは全体で止める（PCからの直接の入室は止めない）', async () => {
  const { server } = createApp({ env: { COUNCIL_TOKEN: 'right-token' }, dataDir: tmpDir(), call: async () => ({ text: 'x' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (token, xff) => fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(xff ? { 'x-forwarded-for': xff } : {}) },
    body: JSON.stringify({ token }),
  }).then((r) => r.status);
  try {
    for (let i = 0; i < 30; i++) assert.equal(await login('wrong', `203.0.113.${i}`), 401);
    // 新しい接続元でも、正しい合言葉でも、インターネット側からはしばらく受け付けない
    assert.equal(await login('wrong', '198.51.100.7'), 429);
    assert.equal(await login('right-token', '198.51.100.8'), 429);
    // PC から直接（プロキシを通らない）なら入れる
    assert.equal(await login('right-token'), 200);
  } finally {
    server.close();
  }
});

test('動作確認ページ：合言葉があれば結果を保存・読み出しでき、ページ自体は誰でも開ける', async () => {
  const { server } = createApp({ env: { COUNCIL_TOKEN: 't' }, dataDir: tmpDir(), call: async () => ({ text: 'x' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t', 'content-type': 'application/json' };
  try {
    const page = await fetch(`${base}/check.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /動作確認/);
    assert.equal((await fetch(`${base}/check.js`)).status, 200);
    const body = { device: 'iPhone', results: { voices: { ok: true, memo: '' }, mic: { ok: false, memo: '反応なし' }, 'bad key!': { ok: true } }, voicesHeard: ['grok'], note: 'よし' };
    assert.equal((await fetch(`${base}/api/device-check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, 401);
    const r = await fetch(`${base}/api/device-check`, { method: 'POST', headers: h, body: JSON.stringify(body) });
    assert.equal(r.status, 200);
    const list = await (await fetch(`${base}/api/device-check`, { headers: h })).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].device, 'iPhone');
    assert.deepEqual(list[0].results, { voices: { ok: true, memo: '' }, mic: { ok: false, memo: '反応なし' } });
    assert.equal(list[0].note, 'よし');
    assert.equal((await fetch(`${base}/api/device-check`)).status, 401);
  } finally {
    server.close();
  }
});

test('画面側の声の動きの記録：合言葉があれば保存し、長すぎる中身は切る', async () => {
  const dir = tmpDir();
  const { server } = createApp({ env: { COUNCIL_TOKEN: 't' }, dataDir: dir, call: async () => ({ text: 'x' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({ ua: 'Mozilla (iPhone)', lines: [{ t: 'x', event: 'play', who: 'grok', sec: 3, 'bad key': 1, long: 'あ'.repeat(500) }] });
  try {
    assert.equal((await fetch(`${base}/api/client-log`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
    assert.equal((await fetch(`${base}/api/client-log`, { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body })).status, 200);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'client_log.json'), 'utf8'));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].device, 'iPhone');
    assert.equal(saved[0].event, 'play');
    assert.equal(saved[0].sec, 3);
    assert.equal(saved[0]['bad key'], undefined);
    assert.equal(saved[0].long.length, 160);
  } finally {
    server.close();
  }
});

test('AivisSpeech（PC内の無料の音声合成）：読み方の設計図をもらって声にする', async () => {
  const { aivisTts, synthesize } = await import('../src/voice.js');
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.includes('/audio_query')) return { ok: true, json: async () => ({ speedScale: 1, accent_phrases: [] }) };
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode('RIFFWAV').buffer };
  };
  const out = await aivisTts({ baseUrl: 'http://127.0.0.1:10101/', text: 'こんにちは', voiceId: '888753760', speed: 1.1, fetchImpl });
  assert.equal(out.toString(), 'RIFFWAV');
  assert.equal(seen[0].url, 'http://127.0.0.1:10101/audio_query?text=%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF&speaker=888753760');
  assert.equal(seen[1].url, 'http://127.0.0.1:10101/synthesis?speaker=888753760');
  assert.equal(JSON.parse(seen[1].init.body).speedScale, 1.1);
  await assert.rejects(aivisTts({ text: 'x', voiceId: '1' }), /未接続/);
  // synthesize からは AIVIS_URL を場所として使う
  seen.length = 0;
  await synthesize({ provider: 'aivis', env: { AIVIS_URL: 'http://127.0.0.1:10101' }, text: 'やあ', voiceId: '5', fetchImpl });
  assert.match(seen[0].url, /^http:\/\/127\.0\.0\.1:10101\/audio_query/);
});

test('予備の声：いつもの声が1日の上限なら、予備の声（AivisSpeech）で作る', async () => {
  const calls = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', AIVIS_URL: 'http://127.0.0.1:10101', VOICE_BACKUP_GROK: 'aivis:777', VOICE_BACKUP_CLAUDE: 'xai:rex', VOICE_BACKUP_GEMINI: 'off', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x' }),
    ttsImpl: async (o) => {
      calls.push(`${o.provider}:${o.voiceId}`);
      if (o.provider === 'gemini') throw Object.assign(new Error('limit'), { status: 429 });
      return Buffer.from('AIVIS');
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  try {
    const grok = council.addMessage({ speaker: 'grok', text: '正直に言おう。' });
    const r = await fetch(`${base}/api/tts?msg=${grok.id}`, { headers: h });
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'AIVIS');
    assert.deepEqual(calls, ['gemini:Algenib', 'aivis:777']);
    // 予備の声を off にしたAIは、上限なら429（機械の声にはしない）
    const gem = council.addMessage({ speaker: 'gemini', text: '興味深い。' });
    assert.equal((await fetch(`${base}/api/tts?msg=${gem.id}`, { headers: h })).status, 429);
    // 保存の形式が違う声（xAI は mp3）は予備にしない
    assert.equal(resolveOfficialVoices({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x', VOICE_BACKUP_CLAUDE: 'xai:rex' }).claude.backup, undefined);
    const own = resolveOfficialVoices({ AIVIS_URL: 'http://x', VOICE_CLAUDE: 'aivis:12' }).claude;
    assert.equal(own.label, 'Claude専用の声（PC内の AivisSpeech・無料）');
    assert.equal(own.tag, '専用の声');
  } finally {
    server.close();
  }
});

test('予備の声の既定：オーナーが選んだ6人分の AivisSpeech の声と話し方の調整を使う', async () => {
  const v = resolveOfficialVoices({ GEMINI_API_KEY: 'g', AIVIS_URL: 'http://127.0.0.1:10101' });
  assert.deepEqual(Object.fromEntries(Object.entries(v).map(([id, x]) => [id, x.backup?.voiceId])), {
    chatgpt: '606865152', gemini: '562825248', claude: '1937616896', manus: '2031733024', muse: '2029042368', grok: '1310138976',
  });
  assert.equal(v.chatgpt.backup.tune.intonationScale, 2);
  assert.equal(v.grok.backup.tune.pitchScale, -0.15);
  // AivisSpeech の場所がなければ予備の声は使わない
  assert.equal(resolveOfficialVoices({ GEMINI_API_KEY: 'g' }).grok.backup, undefined);
  // 話し方の調整は決まった項目・範囲だけを送る
  const { aivisTts } = await import('../src/voice.js');
  let body;
  const fetchImpl = async (url, init) => {
    if (url.includes('/audio_query')) return { ok: true, json: async () => ({ speedScale: 1, intonationScale: 1 }) };
    body = JSON.parse(init.body);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
  };
  await aivisTts({ baseUrl: 'http://x', text: 'a', voiceId: '1', tune: { intonationScale: 9, pitchScale: -0.03, evil: 1 }, fetchImpl });
  assert.equal(body.intonationScale, 2);
  assert.equal(body.pitchScale, -0.03);
  assert.equal(body.evil, undefined);
});

test('予備の声のソフト（AivisSpeech）が閉じている時は、理由が分かるお知らせ（503）を返す', async () => {
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', AIVIS_URL: 'http://127.0.0.1:10101', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x' }),
    ttsImpl: async (o) => {
      if (o.provider === 'gemini') throw Object.assign(new Error('limit'), { status: 429 });
      throw new TypeError('fetch failed'); // AivisSpeech につながらない
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const m = council.addMessage({ speaker: 'grok', text: '正直に言おう。' });
    const r = await fetch(`${base}/api/tts?msg=${m.id}`, { headers: { authorization: 'Bearer t' } });
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /AivisSpeech）が起動していません/);
  } finally {
    server.close();
  }
});

test('1文ずつ声にする：区切り方', async () => {
  const { splitSpeech } = await import('../src/voice.js');
  assert.deepEqual(splitSpeech('はい。そうですね、まず全体を見ましょう。次に細かいところを決めます！'), ['はい。そうですね、まず全体を見ましょう。', '次に細かいところを決めます！']);
  const long = `${'あ'.repeat(50)}、${'い'.repeat(50)}、${'う'.repeat(20)}。`;
  const parts = splitSpeech(long);
  assert.ok(parts.every((x) => x.length <= 80), parts.map((x) => x.length).join(','));
  assert.equal(parts.join(''), long);
  assert.deepEqual(splitSpeech(''), []);
});

test('1文ずつ声にする：上限に達したら、PCの声で最初の文から順番に作り、1文ずつ渡す', async () => {
  const calls = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', AIVIS_URL: 'http://127.0.0.1:10101', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x' }),
    ttsImpl: async (o) => {
      calls.push(`${o.provider}:${o.text}`);
      if (o.provider === 'gemini') throw Object.assign(new Error('limit'), { status: 429 });
      return Buffer.from(`WAV:${o.text}`);
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  const get = (u) => fetch(base + u, { headers: h });
  try {
    // 1回目：まだ上限を知らないので Google を試し、だめなら PC の声でまとめて作る
    const m1 = council.addMessage({ speaker: 'grok', text: '正直に言おう。その常識は本当に必要か？' });
    assert.deepEqual(await (await get(`/api/tts-plan?msg=${m1.id}`)).json(), { mode: 'whole' });
    assert.equal((await get(`/api/tts?msg=${m1.id}`)).status, 200);
    assert.deepEqual(calls, ['gemini:正直に言おう。その常識は本当に必要か？', 'aivis:正直に言おう。その常識は本当に必要か？']);
    // 2回目から：Google は試さず、PC の声で1文ずつ
    calls.length = 0;
    const m2 = council.addMessage({ speaker: 'claude', text: '一点、確認させてください。その前提には見落としがあるかもしれません。' });
    assert.deepEqual(await (await get(`/api/tts-plan?msg=${m2.id}`)).json(), { mode: 'parts', parts: 2 });
    assert.equal(await (await get(`/api/tts?msg=${m2.id}&part=0`)).text(), 'WAV:一点、確認させてください。');
    assert.equal(await (await get(`/api/tts?msg=${m2.id}&part=1`)).text(), 'WAV:その前提には見落としがあるかもしれません。');
    assert.equal((await get(`/api/tts?msg=${m2.id}&part=2`)).status, 404);
    assert.deepEqual(calls, ['aivis:一点、確認させてください。', 'aivis:その前提には見落としがあるかもしれません。']);
  } finally {
    server.close();
  }
});

import { extractPcCommands, isSensitive, redactSecrets, secretValues } from '../src/pcActions.js';
import { getAgent as getAgentForTest } from '../src/agents.js';

test('PC操作：発言から命令を取り出し、鍵・設定に触る命令を見分け、鍵の文字列を隠す', () => {
  const t = '作業フォルダを作ります。\n```pc\nNew-Item -ItemType Directory demo\n```\nあとで中身を見ます。\n```pc\nGet-ChildItem demo\n```';
  assert.deepEqual(extractPcCommands(t), [
    { command: 'New-Item -ItemType Directory demo', purpose: '作業フォルダを作ります。' },
    { command: 'Get-ChildItem demo', purpose: 'あとで中身を見ます。' },
  ]);
  assert.deepEqual(extractPcCommands('```html\n<p>x</p>\n```'), []);
  assert.equal(isSensitive('Get-Content C:\\x\\dig\\council\\.env'), true);
  assert.equal(isSensitive('Get-ChildItem $env:LOCALAPPDATA\\COUNCIL_OFFICIAL_V2\\secure_keys'), true);
  assert.equal(isSensitive('Get-ChildItem C:\\Users\\me\\Documents'), false);
  const secrets = secretValues({ OPENAI_API_KEY: 'sk-abcdefgh123', COUNCIL_TOKEN: 'short', PATH: 'C:\\Windows\\System32' });
  assert.deepEqual(secrets, ['sk-abcdefgh123']);
  assert.equal(redactSecrets('key=sk-abcdefgh123!', secrets), 'key=＊＊＊!');
});

test('PC操作：許可した時だけ実行し、結果をAIが読める形で会議の流れに出し、記録を残す', async () => {
  const dir = tmpDir();
  const ran = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', PC_ACTIONS: 'on', XAI_API_KEY: 'xai-secret-value-123', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: dir,
    call: async () => ({ text: 'x' }),
    pcExec: async (command) => { ran.push(command); return { code: 0, ms: 12, output: `done xai-secret-value-123 ${command}` }; },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t', 'content-type': 'application/json' };
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: h, body: JSON.stringify(b) });
  try {
    council.addMessage({ speaker: 'manus', text: '一覧を見ます。\n```pc\nGet-ChildItem\n```\n設定も確認します。\n```pc\nGet-Content .env\n```' });
    council.addMessage({ speaker: 'human', text: '```pc\nRemove-Item x\n```' }); // 人間の発言からは作らない
    let list = (await (await fetch(`${base}/api/pc-actions`, { headers: h })).json());
    assert.equal(list.enabled, true);
    assert.equal(list.actions.length, 2);
    const [plain, sens] = list.actions;
    assert.equal(plain.status, 'pending');
    assert.equal(sens.sensitive, true);
    assert.equal(ran.length, 0); // 許可までは何も実行しない
    // 鍵・設定に触る命令は、チェックなしでは実行しない
    assert.equal((await post('/api/pc-actions/approve', { id: sens.id })).status, 400);
    assert.equal((await post('/api/pc-actions/approve', { id: plain.id })).status, 202);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(ran, ['Get-ChildItem']);
    const result = council.state.messages.at(-1);
    assert.equal(result.speaker, 'system');
    assert.equal(result.forAi, true);
    assert.match(result.text, /Manusが依頼・オーナーが許可/);
    assert.doesNotMatch(result.text, /xai-secret-value-123/); // 鍵の文字列は隠す
    assert.match(result.text, /＊＊＊/);
    // AIへの依頼文に結果が入る
    assert.match(council.buildPrompt(getAgentForTest('grok')), /PC（操作の結果）/);
    // 同じものは二度実行しない
    assert.equal((await post('/api/pc-actions/approve', { id: plain.id })).status, 409);
    // チェックを付ければ鍵・設定に触る命令も実行できる
    assert.equal((await post('/api/pc-actions/approve', { id: sens.id, allowSensitive: true })).status, 202);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(ran, ['Get-ChildItem', 'Get-Content .env']);
    // 却下
    council.addMessage({ speaker: 'grok', text: '消します。\n```pc\nRemove-Item demo\n```' });
    list = (await (await fetch(`${base}/api/pc-actions`, { headers: h })).json());
    const del = list.actions.find((a) => a.command === 'Remove-Item demo');
    assert.equal((await post('/api/pc-actions/reject', { id: del.id })).status, 200);
    assert.equal((await post('/api/pc-actions/approve', { id: del.id })).status, 409);
    assert.equal(ran.length, 2);
    // 記録
    const log = fs.readFileSync(path.join(dir, 'pc_actions.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).event);
    assert.deepEqual(log, ['proposed', 'proposed', 'approved', 'done', 'approved', 'done', 'proposed', 'rejected']);
    // 合言葉なしでは見られない・押せない
    assert.equal((await fetch(`${base}/api/pc-actions`)).status, 401);
  } finally {
    server.close();
  }
});

test('PC操作：無効の時は命令を拾わない', async () => {
  const { server, council } = createApp({ env: { COUNCIL_TOKEN: 't', PC_ACTIONS: 'off' }, dataDir: tmpDir(), call: async () => ({ text: 'x' }), pcExec: async () => { throw new Error('ran'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    council.addMessage({ speaker: 'manus', text: '```pc\nGet-ChildItem\n```' });
    const d = await (await fetch(`${base}/api/pc-actions`, { headers: { authorization: 'Bearer t' } })).json();
    assert.deepEqual(d, { enabled: false, actions: [] });
  } finally {
    server.close();
  }
});

test('PCの声の順番：画面が今から流す声を先に作り、新しい発言が来たら古い先回りは取りやめる', async () => {
  const order = [];
  let release;
  const gate = () => new Promise((r) => { release = r; });
  let first = true;
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', AIVIS_URL: 'http://x', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x' }),
    ttsImpl: async (o) => {
      if (o.provider === 'gemini') throw Object.assign(new Error('limit'), { status: 429 });
      order.push(o.text);
      if (first) { first = false; await gate(); }
      return Buffer.from('WAV');
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  const ac = new AbortController();
  try {
    // 上限に達した状態にする（Google を1回断らせる）
    const m0 = council.addMessage({ speaker: 'grok', text: 'はい。' });
    first = false;
    await fetch(`${base}/api/tts?msg=${m0.id}`, { headers: h });
    first = true;
    order.length = 0;
    // 会議室を開いている状態で、3文の発言Aが来る → 1文目を作り始めて止まる（2・3文目は順番待ち）
    await fetch(`${base}/api/events`, { headers: h, signal: ac.signal });
    await new Promise((r) => setTimeout(r, 30));
    const a = council.addMessage({ speaker: 'claude', text: 'Aの一つ目の文はこれくらいの長さです。Aの二つ目の文はこれくらいの長さです。Aの三つ目の文はこれくらいの長さです。' });
    await new Promise((r) => setTimeout(r, 30));
    // 新しい発言Bが来る → Aの順番待ちは取りやめ、Bの1文目を先回りで並べる
    const b = council.addMessage({ speaker: 'manus', text: 'Bの一つ目の文はこれくらいの長さです。Bの二つ目の文はこれくらいの長さです。' });
    await new Promise((r) => setTimeout(r, 30));
    // 画面が「Bの2文目を今から流す」と頼む → 先回りより先に作る
    const p = fetch(`${base}/api/tts?msg=${b.id}&part=1`, { headers: h });
    await new Promise((r) => setTimeout(r, 30));
    release();
    assert.equal((await p).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(order.slice(0, 3), ['Aの一つ目の文はこれくらいの長さです。', 'Bの二つ目の文はこれくらいの長さです。', 'Bの一つ目の文はこれくらいの長さです。']);
    assert.ok(!order.includes('Aの二つ目の文はこれくらいの長さです。'));
    assert.ok(!order.includes('Aの三つ目の文はこれくらいの長さです。'));
    void a;
  } finally {
    ac.abort();
    server.closeAllConnections?.();
    server.close();
  }
});

test('お金の上限：1日の金額を超えそうならPCの無料の声に切り替え、作れた分だけ数える', async () => {
  const calls = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', GEMINI_API_KEY: 'g', AIVIS_URL: 'http://x', DAILY_TTS_YEN: '0.1', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x' }),
    ttsImpl: async (o) => { calls.push(o.provider); return Buffer.from('WAV'); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t' };
  try {
    // 0.1円 ÷ 0.005円 = 20文字まで Google の声。10文字ずつの発言なら2回まで
    for (let i = 0; i < 3; i++) {
      const m = council.addMessage({ speaker: 'grok', text: `${i}ああああああああ。` });
      assert.equal((await fetch(`${base}/api/tts?msg=${m.id}`, { headers: h })).status, 200);
    }
    assert.deepEqual(calls, ['gemini', 'gemini', 'aivis']);
    assert.ok(council.state.usage.ttsYen <= 0.1 + 1e-9, String(council.state.usage.ttsYen));
    assert.equal(council.state.usage.ttsChars, 20);
  } finally {
    server.close();
  }
});

test('2人だけの言い合いが続いたら、指名より他のAIの番にする', async () => {
  const c = new Council({ call: scripted(['x']), isConnected: (id) => id !== 'muse', maxTurns: 1, turnDelayMs: 0 });
  for (let i = 0; i < 2; i++) {
    c.addMessage({ speaker: 'grok', text: '腰が引けてる。@Manus すぐ出して' });
    c.addMessage({ speaker: 'manus', text: '賛成です。@Grok' });
  }
  c.addMessage({ speaker: 'grok', text: 'まだ弱い。@Manus もう一度' });
  const next = c.nextSpeaker();
  assert.notEqual(next.id, 'manus');
  assert.notEqual(next.id, 'grok');
});

test('MUSE の代役：ノリが来ていない間は代役が話し、本人の返事としては数えない', async () => {
  const dir = tmpDir();
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 't', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: dir,
    call: async (id) => (id === 'muse' ? { text: '論点を整理します。', model: 'haiku', standin: true } : { text: `${id}です`, model: 'm' }),
  });
  try {
    council.acceptReply({ id: 'muse', name: 'MUSE' }, '論点を整理します。', 'haiku', { standin: true });
    const m = council.state.messages.at(-1);
    assert.equal(m.standin, true);
    assert.equal(m.authorName, 'MUSE（代役）');
    assert.equal(council.state.agentStatus.muse?.verifiedAt, undefined);
  } finally {
    server.close();
  }
});

test('PC操作の許可カードの試験：AIを呼ばずに安全な依頼を1つ出す', async () => {
  const dir = tmpDir();
  const ran = [];
  const { server } = createApp({
    env: { COUNCIL_TOKEN: 't', PC_ACTIONS: 'on' },
    dataDir: dir,
    call: async () => { throw new Error('AIは呼ばない'); },
    pcExec: async (command) => { ran.push(command); return { code: 0, ms: 1, output: 'a.txt' }; },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t', 'content-type': 'application/json' };
  try {
    const r = await (await fetch(`${base}/api/pc-actions/test`, { method: 'POST', headers: h, body: '{}' })).json();
    const list = await (await fetch(`${base}/api/pc-actions`, { headers: h })).json();
    const a = list.actions.find((x) => x.id === r.id);
    assert.equal(a.by, 'manus');
    assert.equal(a.status, 'pending');
    assert.equal(a.sensitive, false);
    assert.equal(ran.length, 0);
  } finally {
    server.close();
  }
});

test('「止めるまで続ける」：最大発言数で止まらず、停止ボタンで止まる', async () => {
  let n = 0;
  const call = async (id) => { n++; return { text: `${id}の意見${n}`, model: 't' }; };
  const c = new Council({ call, isConnected: ALL, maxTurns: 2, turnDelayMs: 0, requireApproval: true });
  c.approve(0, { continuous: true });
  assert.ok(c.approvedCalls > 50);
  c.humanSays('話そう');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(n > 2, `2回で止まらない（${n}回）`);
  c.stop();
  const after = n;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n, after);
  assert.equal(c.continuous, false);
  assert.equal(c.state.status, 'stopped');
});

test('アプリアイコンとマニフェストは合言葉なしで正しい種類で返す', async () => {
  const { server } = createApp({ env: { COUNCIL_TOKEN: 't' }, dataDir: tmpDir(), call: async () => ({ text: 'x' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const png = await fetch(`${base}/icons/apple-touch-icon.png`);
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    const mf = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(mf.headers.get('content-type'), 'application/manifest+json');
    const manifest = await mf.json();
    assert.equal(manifest.short_name, '井戸端会議');
    assert.equal(manifest.display, 'standalone');
    const sw = await fetch(`${base}/sw.js`);
    assert.equal(sw.status, 200);
    assert.match(sw.headers.get('content-type'), /javascript/);
    const swText = await sw.text();
    assert.match(swText, /'\/app\.js'/); // 画面の部品を覚えておく
    assert.match(swText, /startsWith\('\/api\/'\)/); // 会議の中身は覚えない
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 't' }) });
    assert.match(login.headers.get('set-cookie') || '', /Max-Age=31536000/);
  } finally {
    server.close();
  }
});

test('声を流している画面があれば、声が流れ終わるまで次のAIは話さない', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let waits = 0;
  const call = scripted((id) => `${id}の意見`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 3, turnDelayMs: 0, waitVoice: async () => { waits++; await gate; } });
  c.humanSays('話そう');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(call.calls.length, 1); // 1人目の声が流れ終わるまで、2人目は待つ
  release();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(call.calls.length, 3);
  assert.equal(waits, 2);
});

test('声の待ちは、停止するとすぐ終わる', async () => {
  const { server, council } = createApp({ env: { COUNCIL_TOKEN: 't', COUNCIL_REQUIRE_APPROVAL: 'false', OPENAI_API_KEY: 'x' }, dataDir: tmpDir(), call: async (id) => ({ text: `${id}です${Math.random()}`, model: 't' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = { authorization: 'Bearer t', 'content-type': 'application/json' };
  try {
    // 画面が「まだ流していない声が3つある」と知らせる
    assert.equal((await fetch(`${base}/api/voice-status`, { method: 'POST', headers: h, body: JSON.stringify({ client: 'a', pending: 3 }) })).status, 200);
    council.updateSettings({ maxTurns: 3, turnDelayMs: 0 });
    council.humanSays('話そう');
    await new Promise((r) => setTimeout(r, 2500));
    const aiCount = () => council.state.messages.filter((m) => m.speaker !== 'human' && m.speaker !== 'system').length;
    assert.equal(aiCount(), 1); // 声を待っている
    council.stop();
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(council.state.status, 'stopped');
    assert.equal(aiCount(), 1);
  } finally {
    server.close();
  }
});

test('いつもの声の鍵がない時は、PCの声（AivisSpeech）をいつもの声にする（端末の機械の声にしない）', () => {
  const v = resolveOfficialVoices({ AIVIS_URL: 'http://127.0.0.1:10101' });
  assert.equal(v.grok.provider, 'aivis');
  assert.equal(v.grok.voiceId, '1310138976');
  assert.ok(v.grok.tune);
  assert.equal(v.grok.backup, undefined);
  assert.equal(v.grok.tag, '専用の声');
  // 鍵もPCの声もなければ、声は設定しない
  assert.equal(resolveOfficialVoices({}).grok, undefined);
});

test('会議が止まったら残りの承認は取り消し、次に始める時はもう一度確認する', async () => {
  const call = scripted((id) => `${id}の意見${Math.random()}`);
  const c = new Council({ call, isConnected: ALL, maxTurns: 2, turnDelayMs: 0, requireApproval: true });
  c.approve(10);
  c.humanSays('話そう');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(call.calls.length, 2);
  assert.equal(c.approvedCalls, 0); // 残り8回分は取り消す
  let asked = 0;
  c.on('event', (ev) => { if (ev.type === 'approval-required') asked++; });
  c.humanSays('続けて');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(call.calls.length, 2); // 確認なしでは呼ばない
  assert.equal(asked, 1);
});

test('オーナーの記憶：data/memory/<id>.md があるAIだけ、その記憶を設定に足す', async () => {
  const { systemPrompt, getAgent } = await import('../src/agents.js');
  const { createMemory } = await import('../src/memory.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-'));
  const memoryFor = createMemory(dir);
  assert.equal(memoryFor('muse'), '');
  fs.mkdirSync(path.join(dir, 'memory'));
  fs.writeFileSync(path.join(dir, 'memory', 'muse.md'), '﻿オーナーはJack。やさしい日本語が好き。\n');
  assert.equal(memoryFor('muse'), 'オーナーはJack。やさしい日本語が好き。');
  assert.equal(memoryFor('../muse'), '');
  assert.match(systemPrompt(getAgent('muse'), memoryFor('muse')), /あなたが覚えていること】\nオーナーはJack/);
  assert.doesNotMatch(systemPrompt(getAgent('gemini'), memoryFor('gemini')), /覚えていること/);

  const systems = [];
  const call = async (id, req) => { systems.push(req.system); return { text: 'まとめます。', model: 'test' }; };
  const c = new Council({ call, isConnected: (id) => id === 'muse', maxTurns: 1, turnDelayMs: 0, memoryFor });
  c.humanSays('始めよう');
  await new Promise((r) => setTimeout(r, 20));
  assert.match(systems[0], /オーナーはJack/);
});

test('MUSE の無料期間：MUSE_FREE_UNTIL を過ぎたら Meta のAPIを呼ばない。ノリ本人がいる間も呼ばない', async () => {
  const make = (until) => createApp({
    env: { COUNCIL_TOKEN: 't', MUSE_API_KEY: 'LLM_x', MUSE_MODEL: 'muse-ember-1.1', MUSE_FREE_UNTIL: until },
    dataDir: tmpDir(),
    call: async () => ({ text: 'x', model: 'm' }),
  });
  const before = make('2999-01-01T00:00:00+09:00');
  const after = make('2000-01-01T00:00:00+09:00');
  const broken = make('いつか');
  try {
    assert.equal(before.council.isConnected('muse'), true);
    assert.equal(before.council.describe('muse').transport, 'API（無料期間）');
    assert.equal(after.council.isConnected('muse'), false);
    assert.equal(broken.council.isConnected('muse'), false);
    before.council.markPresent('muse');
    assert.equal(before.council.isConnected('muse'), false);
  } finally {
    for (const a of [before, after, broken]) a.server.close();
  }
});

test('指名し合う3人だけで回らないよう、しばらく話していないAIに番を回す', () => {
  const c = new Council({ call: async () => ({ text: 'x' }), isConnected: ALL });
  c.addMessage({ speaker: 'human', text: '始めよう' });
  for (let i = 0; i < 3; i++) {
    c.addMessage({ speaker: 'muse', text: '整理するね。@Grok @Manus' });
    c.addMessage({ speaker: 'grok', text: '第一原理で考えると。@Manus' });
    c.addMessage({ speaker: 'manus', text: '賛成です。@Grok' });
  }
  const next = c.nextSpeaker();
  assert.ok(['chatgpt', 'gemini', 'claude'].includes(next.id), next.id);
});

test('会議の始めのうちは、指名どおりに話す（静かなAIの割り込みはまだ起きない）', () => {
  const c = new Council({ call: async () => ({ text: 'x' }), isConnected: ALL });
  c.addMessage({ speaker: 'human', text: '始めよう' });
  c.addMessage({ speaker: 'muse', text: '整理するね。@Grok' });
  assert.equal(c.nextSpeaker().id, 'grok');
});

test('保存：Windowsでファイルが一瞬つかまれて rename が失敗しても、やり直して保存する', () => {
  const dir = tmpDir();
  const store = new Store(dir);
  const real = fs.renameSync;
  let fails = 2;
  fs.renameSync = (...args) => {
    if (fails-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    return real(...args);
  };
  try {
    store.save({ messages: [{ text: 'こんにちは' }] });
  } finally {
    fs.renameSync = real;
  }
  assert.equal(store.load().messages[0].text, 'こんにちは');

  fs.renameSync = () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }); };
  try {
    assert.throws(() => store.save({ messages: [] }), /nope/);
  } finally {
    fs.renameSync = real;
  }
});

test('予備の声：Azure は高さ・速さ・間を SSML で付け、WAV で受け取る', async () => {
  const { azureSsml, azureTts } = await import('../src/voice.js');
  const ssml = azureSsml({ text: 'こんにちは。<テスト>', voiceId: 'ja-JP-KeitaNeural', tune: { rate: -6, pitch: 4, breakMs: 250 } });
  assert.match(ssml, /<voice name="ja-JP-KeitaNeural">/);
  assert.match(ssml, /rate="-6%" pitch="\+4%"/);
  assert.match(ssml, /こんにちは。<break time="250ms"\/>&lt;テスト&gt;/);
  let seen;
  const audio = await azureTts({
    apiKey: 'k', region: 'japaneast', text: 'やあ', voiceId: 'ja-JP-DaichiNeural',
    fetchImpl: async (url, init) => { seen = { url, init }; return new Response(Buffer.from('RIFFxxxx')); },
  });
  assert.equal(seen.url, 'https://japaneast.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(seen.init.headers['Ocp-Apim-Subscription-Key'], 'k');
  assert.equal(seen.init.headers['X-Microsoft-OutputFormat'], 'riff-24khz-16bit-mono-pcm');
  assert.equal(audio.subarray(0, 4).toString('latin1'), 'RIFF');
});

test('予備の声：ElevenLabs は専用の声で作り、PCM を WAV に包む', async () => {
  const { elevenlabsTts } = await import('../src/voice.js');
  let seen;
  const audio = await elevenlabsTts({
    apiKey: 'e', text: 'やあ', voiceId: 'abcDEF123456', tune: { speed: 1.1 },
    fetchImpl: async (url, init) => { seen = { url, body: JSON.parse(init.body), headers: init.headers }; return new Response(Buffer.alloc(100)); },
  });
  assert.match(seen.url, /text-to-speech\/abcDEF123456\?output_format=pcm_24000$/);
  assert.equal(seen.headers['xi-api-key'], 'e');
  assert.equal(seen.body.voice_settings.speed, 1.1);
  assert.equal(audio.subarray(0, 4).toString('latin1'), 'RIFF');
  assert.equal(audio.length, 144);
});

test('いつもの声（Google）が2つとも上限なら、そっくりさんの予備の声へ順番に切り替える', async () => {
  const { synthesize } = await import('../src/voice.js');
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('googleapis')) return new Response('quota', { status: 429 });
    if (String(url).includes('microsoft')) return new Response('down', { status: 503 });
    return new Response(Buffer.alloc(10)); // ElevenLabs
  };
  const audio = await synthesize({
    provider: 'gemini', env: { GEMINI_API_KEY: 'g', AZURE_SPEECH_KEY: 'a', ELEVENLABS_API_KEY: 'e' }, text: 'やあ', voiceId: 'Puck', fetchImpl,
    alternates: [
      { provider: 'azure', voiceId: 'ja-JP-KeitaNeural', tune: {} },
      { provider: 'elevenlabs', voiceId: 'abcDEF123456', tune: {} },
    ],
  });
  assert.equal(calls.filter((u) => u.includes('googleapis')).length, 2); // flash と flash-lite
  assert.ok(calls.some((u) => u.includes('microsoft')));
  assert.ok(calls.at(-1).includes('elevenlabs'));
  assert.equal(audio.subarray(0, 4).toString('latin1'), 'RIFF');

  // 予備が全部だめなら、元の上限のエラー（429）を返す＝PCの声などの次の予備に回せる
  await assert.rejects(
    synthesize({ provider: 'gemini', env: { GEMINI_API_KEY: 'g' }, text: 'やあ', voiceId: 'Puck', fetchImpl, alternates: [{ provider: 'azure', voiceId: 'x' }] }),
    (e) => e.status === 429,
  );
});

test('予備の声は、キーと声がそろったものだけを、決めた順に使う', () => {
  const none = resolveOfficialVoices({ GEMINI_API_KEY: 'g' });
  assert.equal(none.chatgpt.alternates, undefined);
  const both = resolveOfficialVoices({ GEMINI_API_KEY: 'g', AZURE_SPEECH_KEY: 'a', ELEVENLABS_API_KEY: 'e' }, {}, { chatgpt: 'elevenVoice01' });
  assert.deepEqual(both.chatgpt.alternates.map((a) => a.provider), ['azure', 'elevenlabs']);
  assert.equal(both.chatgpt.alternates[1].voiceId, 'elevenVoice01');
  assert.deepEqual(both.grok.alternates.map((a) => a.provider), ['azure']); // ElevenLabs の声がまだ無い
  // Google のキーも PC の声も無い（クラウドなど）なら、予備の声がいつもの声になる
  const cloud = resolveOfficialVoices({ AZURE_SPEECH_KEY: 'a' });
  assert.equal(cloud.chatgpt.provider, 'azure');
  assert.equal(cloud.chatgpt.voiceId, 'ja-JP-KeitaNeural');
});

test('予備の頭脳：いつもの頭脳が上限なら、Groq が同じキャラクターと「話し方のお手本」で代わりに話す', async () => {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url: String(url), body });
    if (String(url).includes('api.x.ai')) return new Response('quota', { status: 429 });
    return new Response(JSON.stringify({ choices: [{ message: { content: '常識を疑え。' } }] }), { status: 200 });
  };
  const { server, council } = createApp({ env: { COUNCIL_TOKEN: 't', XAI_API_KEY: 'x', GROQ_API_KEY: 'g' }, dataDir: tmpDir() });
  try {
    council.addMessage({ speaker: 'grok', text: '正直に言おう。……その常識、本当に必要か？' });
    const r = await council.call('grok', { system: 'あなたはGrok', prompt: '続けて', signal: AbortSignal.timeout(5000) });
    assert.equal(r.text, '常識を疑え。');
    assert.equal(r.fallback, true);
    const groq = seen.find((s) => s.url.includes('groq.com'));
    assert.equal(groq.body.model, 'openai/gpt-oss-120b');
    assert.equal(groq.body.reasoning_effort, 'low');
    assert.match(groq.body.messages[0].content, /^あなたはGrok/);
    assert.match(groq.body.messages[0].content, /話し方のお手本[\s\S]*その常識、本当に必要か/);

    // 予備の頭脳の発言は、画面ではいつもどおりその人の発言。記録と ⋯メニューの回数だけに残す
    council.acceptReply({ id: 'grok', name: 'Grok' }, r.text, r.model, { fallback: true });
    const m = council.state.messages.at(-1);
    assert.equal(m.fallback, true);
    assert.equal(m.authorName, undefined);
    assert.equal(council.state.usage.fallbacks.grok, 1);
  } finally {
    globalThis.fetch = real;
    server.close();
  }
});

test('見本は入室後だけ再生でき、未登録のIDでは取得できない', async () => {
  const dataDir = tmpDir();
  fs.mkdirSync(path.join(dataDir, 'references'));
  fs.writeFileSync(path.join(dataDir, 'references', 'muse.wav'), 'sample');
  const { server } = createApp({ env: { COUNCIL_TOKEN: 'test' }, dataDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/`;
    const auth = { headers: { authorization: 'Bearer test' } };
    const url = `${base}voice-reference?agent=`;
    assert.equal((await fetch(`${url}muse`)).status, 401);
    const state = await (await fetch(`${base}state`, auth)).json();
    assert.deepEqual(state.participants.filter((p) => p.hasReference).map((p) => p.id), ['muse']);
    const res = await fetch(`${url}muse`, auth);
    assert.equal(res.headers.get('content-type'), 'audio/wav');
    assert.equal(await res.text(), 'sample');
    assert.equal((await fetch(`${url}../muse`, auth)).status, 404);
  } finally {
    server.close();
  }
});

test('前日の上限を表示に持ち越さず、記録は消さない', () => {
  const c = new Council({ call: async () => {}, isConnected: () => false });
  c.state.usage = { date: '2020-01-01', calls: 200 };
  assert.equal(c.publicState().usage.calls, 0);
  assert.equal(c.state.usage.calls, 200);
  c.state.usage.date = c.publicUsage().date;
  assert.equal(c.publicState().usage.calls, 200);
});

test('専用IDに一致する保存済みの試聴音声を生成なしで取得する', async () => {
  const dataDir = tmpDir();
  fs.mkdirSync(path.join(dataDir, 'audio'));
  fs.writeFileSync(path.join(dataDir, 'voices.json'), JSON.stringify({ gemini: 'voice_ABC' }));
  fs.writeFileSync(path.join(dataDir, 'audio', 'sample-gemini-gemini-voice-abc.wav'), 'saved');
  const { server } = createApp({ env: { COUNCIL_TOKEN: 'test' }, dataDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/voice-reference?agent=gemini`;
    const res = await fetch(url, { headers: { authorization: 'Bearer test' } });
    assert.equal(await res.text(), 'saved');
  } finally {
    server.close();
  }
});

test('ノリを呼ぶ：会議室を開いたら1回だけ呼び、来ている間と少し前に呼んだ後は呼ばない', async () => {
  const { createMuseCall, museCallMessage } = await import('../src/museCall.js');
  let t = 1000;
  let present = false;
  let launched = 0;
  const call = createMuseCall({ enabled: true, isPresent: () => present, launch: () => launched++, cooldownMs: 60000, now: () => t });
  assert.equal(call.ownerOpened(), 'called');
  t += 30000;
  assert.equal(call.ownerOpened(), 'cooldown'); // 開き直しただけでは送らない
  t += 60000;
  present = true;
  assert.equal(call.ownerOpened(), 'present'); // ノリがもう来ている
  present = false;
  assert.equal(call.ownerOpened(), 'called');
  assert.equal(launched, 2);
  assert.equal(createMuseCall({ enabled: false, isPresent: () => false, launch: () => launched++ }).ownerOpened(), 'off');
  // 中継所だけを伝える（PCへ直接の入口は書かない）。会議の間は10分ごとに見に来てもらう
  const msg = museCallMessage({ RELAY_URL: 'https://relay.example/_api', PHONE_HTTPS_ORIGIN: 'https://pc.example.ts.net' });
  assert.match(msg, /ノリへ/);
  assert.match(msg, /https:\/\/relay\.example）/);
  assert.doesNotMatch(msg, /ts\.net/);
  assert.doesNotMatch(msg, /_api/);
  assert.match(msg, /10分ごと/);
});

test('ノリを呼ぶ：オーナーが会議室を開くと呼び、合言葉なしでは呼ばない（設定がoffなら呼ばない）', async () => {
  for (const on of ['on', undefined]) {
    let launched = 0;
    const { server, council } = createApp({
      env: { COUNCIL_TOKEN: 'admin', MUSE_CALL_ON_OPEN: on },
      dataDir: tmpDir(),
      museLaunch: () => launched++,
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      assert.equal((await fetch(`${base}/api/events`)).status, 401);
      assert.equal(launched, 0);
      for (let i = 0; i < 2; i++) {
        const ac = new AbortController();
        const res = await fetch(`${base}/api/events`, { headers: { authorization: 'Bearer admin' }, signal: ac.signal });
        assert.equal(res.status, 200);
        ac.abort();
      }
      assert.equal(launched, on ? 1 : 0);
      assert.equal(council.state.messages.some((m) => m.speaker === 'system' && /ノリに声をかけました/.test(m.text)), Boolean(on));
    } finally {
      server.closeAllConnections?.();
      server.close();
    }
  }
});

test('ノリ本人：中継所から来ている間は、MUSEの席を「ノリ本人」と表示する', async () => {
  const calls = [];
  const { server, council } = createApp({
    env: { COUNCIL_TOKEN: 'admin', COUNCIL_REQUIRE_APPROVAL: 'false' },
    dataDir: tmpDir(),
    call: async (id) => { calls.push(id); return { text: 'ok' }; },
  });
  try {
    const museSeat = () => council.publicState().participants.find((p) => p.id === 'muse');
    council.markPresent('muse');
    assert.equal(museSeat().transport, 'ノリ本人');
    assert.equal(museSeat().connected, true);
    assert.equal(museSeat().model, undefined);
  } finally {
    server.close();
  }
});
