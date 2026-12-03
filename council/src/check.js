// 公式6AIの実返信確認（完成条件1）
// 使い方: npm run check            … 接続設定のある全AIに1回ずつ短い質問を送る
//         npm run check -- grok    … 指定したAIだけ
// 1AIにつき1回だけAPIを呼びます（短い応答・少量のトークン）。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, systemPrompt } from './agents.js';
import { providerConfigs, isConfigured, callProvider } from './providers.js';
import { Store } from './store.js';
import { loadDotEnv } from './server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROMPT = '接続確認です。あなたの名前と役割を、日本語で1文だけ答えてください。';

export async function runCheck({ env = process.env, only = [], store, call = callProvider, log = console.log } = {}) {
  const configs = providerConfigs(env);
  const targets = AGENTS.filter((a) => !only.length || only.includes(a.id));
  const results = [];

  for (const agent of targets) {
    const cfg = configs[agent.provider];
    if (!isConfigured(cfg)) {
      results.push({ id: agent.id, name: agent.name, ok: false, skipped: true, error: '未接続（APIキー未設定）' });
      log(`- ${agent.name.padEnd(8)} 未接続（APIキー未設定）`);
      continue;
    }
    const t0 = Date.now();
    try {
      const signal = AbortSignal.timeout(cfg.timeoutMs || 90000);
      const { text, model } = await call(cfg, { system: systemPrompt(agent), prompt: PROMPT, maxTokens: 120, signal });
      const ms = Date.now() - t0;
      results.push({ id: agent.id, name: agent.name, ok: true, model, ms, reply: text, at: new Date().toISOString() });
      log(`✔ ${agent.name.padEnd(8)} ${model}  ${ms}ms  「${text.replace(/\s+/g, ' ').slice(0, 80)}」`);
    } catch (err) {
      const msg = err.name === 'TimeoutError' ? '応答タイムアウト' : err.message;
      results.push({ id: agent.id, name: agent.name, ok: false, model: cfg.model, error: msg, at: new Date().toISOString() });
      log(`✘ ${agent.name.padEnd(8)} ${cfg.model}  ${msg.slice(0, 200)}`);
    }
  }

  // 結果を保存（会議サーバーは起動時に読み込み、画面の「実返信確認済み」に反映する）
  store?.saveCheck({ checkedAt: new Date().toISOString(), results });

  const verified = results.filter((r) => r.ok).length;
  log(`\n公式実返信の確認：${verified} / ${AGENTS.length} AI（${((verified / AGENTS.length) * 100).toFixed(1)}%）`);
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  loadDotEnv();
  const only = process.argv.slice(2).map((s) => s.toLowerCase());
  const results = await runCheck({ only, store: new Store(path.join(ROOT, 'data')) });
  process.exitCode = results.some((r) => !r.ok && !r.skipped) ? 1 : 0;
}
