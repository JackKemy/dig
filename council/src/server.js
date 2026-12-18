// KEMY AI井戸端会議 サーバー（依存パッケージなし）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AGENTS, getAgent } from './agents.js';
import { providerConfigs, isConfigured, callProvider, fallbackConfig } from './providers.js';
import { applyVaultKeys } from './vault.js';
import { synthesize, speechText, splitSpeech, parseVoiceSpec, TTS_PROVIDERS } from './voice.js';
import { loadDesignedVoices } from './voiceDesign.js';
import { PcActions, extractPcCommands, redactSecrets, secretValues } from './pcActions.js';
import { loadDotEnv, KEY_ENV } from './env.js';

export { loadDotEnv, KEY_ENV };
import { createMuseBridge } from './museBridge.js';
import { createMemory } from './memory.js';
import { startRelaySync } from './relaySync.js';
import { createMuseCall, launchMuseScript } from './museCall.js';
import { Council } from './council.js';
import { Store } from './store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim().split('='))
      .filter(([k]) => k)
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
  );
}

async function readJson(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('invalid json'), { status: 400 });
  }
}

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

// iPhone（Tailscale Serve）からの接続も含め、受け付けるホスト名を限定する（旧 phone_access.js）
export function makeHostCheck(env, getPort) {
  const configured = env.PHONE_HTTPS_ORIGIN ? new URL(env.PHONE_HTTPS_ORIGIN) : null;
  if (configured && (configured.protocol !== 'https:' || !/\.ts\.net$/i.test(configured.hostname))) {
    throw new Error('PHONE_HTTPS_ORIGIN は https://<PC名>.<tailnet名>.ts.net の形で指定してください');
  }
  const localHosts = () => new Set([`127.0.0.1:${getPort()}`, `localhost:${getPort()}`]);
  const remoteHostOk = (host) =>
    configured ? host === configured.host : /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i.test(host || '');
  return {
    hostAllowed: (req) => localHosts().has(req.headers.host) || remoteHostOk(req.headers.host),
    // ブラウザが付ける Origin は、そのページを開いたホストと一致しなければ拒否
    originAllowed: (req) => {
      const origin = req.headers.origin;
      if (!origin) return true;
      try {
        const o = new URL(origin);
        const local = localHosts();
        if (local.has(req.headers.host)) return o.protocol === 'http:' && local.has(o.host);
        return o.protocol === 'https:' && o.host === req.headers.host && remoteHostOk(o.host);
      } catch {
        return false;
      }
    },
    isRemote: (req) => !localHosts().has(req.headers.host),
  };
}

/**
 * 各AIの読み上げの声を決める。
 * 既定：全員 Google Gemini の音声合成（無料枠）。「声のデザイン」で作った専用の声（data/voices.json）があればそれを使う。
 * VOICE_<AI>=会社:声 で変更（例：VOICE_CHATGPT=openai:cedar は OpenAI 公式の声・有料、VOICE_GROK=xai:rex は xAI 公式の声）。
 * off で端末の声。その会社のキーがない時は端末の声。XAI_VOICE は以前の設定との互換用（指定した時だけ xAI の声）。
 */
export function resolveOfficialVoices(env, designed = {}, designedEleven = {}) {
  const out = {};
  for (const agent of AGENTS) {
    let spec = parseVoiceSpec(env[`VOICE_${agent.id.toUpperCase()}`]);
    if (!spec && agent.id === 'grok' && env.XAI_VOICE) spec = env.XAI_VOICE === 'off' ? { off: true } : parseVoiceSpec(`xai:${env.XAI_VOICE}`);
    if (!spec && designed[agent.id]) spec = { provider: 'gemini', voiceId: designed[agent.id] };
    if (!spec) spec = agent.voice?.official || null;
    if (!spec || spec.off) continue;
    let def = TTS_PROVIDERS[spec.provider];
    const envBackup = env[`VOICE_BACKUP_${agent.id.toUpperCase()}`];
    const backup = envBackup ? parseVoiceSpec(envBackup) : agent.voice?.backup || null;
    // 無料枠の予備の声（いつもの声のそっくりさん）。キーと声がそろっているものだけ、決めた順に使う
    const alternates = (agent.voice?.alternates || [])
      .map((a) => (a.provider === 'elevenlabs'
        ? { ...a, voiceId: env[`ELEVENLABS_VOICE_${agent.id.toUpperCase()}`] || designedEleven[agent.id] || a.voiceId }
        : a))
      .filter((a) => a.voiceId && TTS_PROVIDERS[a.provider] && env[TTS_PROVIDERS[a.provider].keyEnv]);
    let mainTune;
    let onlyBackup = false;
    if (!def || !env[def.keyEnv]) {
      // いつもの声の鍵がない時（鍵を読めなかった時など）は、予備の声（PCの声）をいつもの声にする。
      // 端末の機械の声にはしない
      const bdef = backup?.provider && TTS_PROVIDERS[backup.provider];
      if (bdef && env[bdef.keyEnv]) {
        spec = backup;
        def = bdef;
        mainTune = envBackup ? undefined : backup.tune;
      } else if (alternates.length) {
        // PCの声も無い時（クラウドなど）は、無料枠の予備の声をいつもの声にする
        spec = alternates[0];
        def = TTS_PROVIDERS[spec.provider];
        mainTune = spec.tune;
        alternates.shift();
      } else continue;
      onlyBackup = true;
    }
    const isDesigned = spec.voiceId.startsWith('voice_') || spec.provider === 'elevenlabs';
    const own = spec.provider === agent.provider; // そのAIを作った会社自身の声か
    const local = spec.provider === 'aivis';
    out[agent.id] = {
      provider: spec.provider,
      voiceId: spec.voiceId,
      ...(mainTune ? { tune: mainTune } : {}),
      direction: agent.voice?.direction,
      ...(alternates.length ? { alternates } : {}),
      tag: isDesigned || local ? '専用の声' : own ? '公式の声' : '合成音声',
      label: isDesigned
        ? `${agent.name}専用の声（${def.company}の音声合成で作成）`
        : local ? `${agent.name}専用の声（PC内の AivisSpeech・無料）`
          : own ? `${def.company}公式（${spec.voiceId}）` : `${def.company}の音声合成（${spec.voiceId}）`,
    };
    // 予備の声：いつもの声が1日の上限に達した時に使う（例 VOICE_BACKUP_GROK=aivis:888753760）
    // 設定（VOICE_BACKUP_<AI>）がなければ agents.js の予備の声を使う。off で予備なし
    // 保存の形式（wav・mp3）が同じ声だけを予備にできる
    if (!onlyBackup && backup?.provider && env[TTS_PROVIDERS[backup.provider].keyEnv] && TTS_PROVIDERS[backup.provider].ext === def.ext) {
      out[agent.id].backup = { provider: backup.provider, voiceId: backup.voiceId, tune: envBackup ? undefined : backup.tune };
    }
  }
  return out;
}

export function createApp({ env = process.env, dataDir = path.join(ROOT, 'data'), call, port = Number(env.PORT) || 8787, ttsImpl, pcExec, museLaunch } = {}) {
  const configs = providerConfigs(env);
  const hostCheck = makeHostCheck(env, () => server.address()?.port || port);
  // MUSE（ノリ）は Meta のAPIキーが無いと会議室から呼べない。ノリ本人が来ていない間は、
  // 代役（Claude Code CLI＝サブスクの範囲で追加料金なし）がまとめ役を務める。MUSE_STANDIN=off で使わない
  let councilRef = null;
  const standinCfg = configs.anthropic?.kind === 'claude-cli' && env.MUSE_STANDIN !== 'off'
    ? { ...configs.anthropic, model: env.MUSE_STANDIN_MODEL || 'haiku', standin: true }
    : null;
  // MUSE_FREE_UNTIL（日時）を書くと、その日時を過ぎたら Meta のAPIを使わず代役に戻す（無料期間だけ使う・無断課金防止）
  const museFreeUntil = env.MUSE_FREE_UNTIL ? Date.parse(env.MUSE_FREE_UNTIL) : null;
  const museApi = isConfigured(configs.muse) ? { ...configs.muse, freeUntil: museFreeUntil } : null;
  const museApiOn = (now = Date.now()) => Boolean(museApi) && (museFreeUntil === null || (Number.isFinite(museFreeUntil) && now < museFreeUntil));
  const museOff = { ...configs.muse, apiKey: '' }; // 会議室からは呼ばない（ノリ本人が来ている時など）
  const providerOf = (agentId) => {
    if (agentId === 'muse') {
      if (councilRef?.isPresent('muse')) return museOff; // ノリ本人が来ている間は、本人に任せる
      if (museApiOn()) return museApi;
      return standinCfg || museOff;
    }
    return configs[AGENTS.find((a) => a.id === agentId)?.provider];
  };
  const token = env.COUNCIL_TOKEN || randomBytes(12).toString('base64url');
  const generatedToken = !env.COUNCIL_TOKEN;

  const store = new Store(dataDir);
  const transportOf = (cfg) => (cfg?.standin ? '代役・' : '') + ({ 'codex-cli': 'Codex CLI', 'claude-cli': 'Claude Code CLI' }[cfg?.kind] || 'API') + (Number.isFinite(cfg?.freeUntil) ? '（無料期間）' : '');

  // 見本の録音（data/references/<AI>.wav など）：入室後の聴き比べ専用。新しい発言の声には使わない
  const designed = loadDesignedVoices(dataDir);
  const audioKey = (base, v) => `${base}-${v.provider}-${v.voiceId}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const references = new Map();
  for (const { id } of AGENTS) {
    const saved = designed[id] && store.audioPath(audioKey(`sample-${id}`, { provider: 'gemini', voiceId: designed[id] }), 'wav');
    const file = [path.join(dataDir, 'references', `${id}.wav`), saved, path.join(dataDir, 'audio', `voice-check-${id}.wav`)]
      .find((f) => f && fs.existsSync(f));
    if (file) references.set(id, file);
  }
  const officialVoice = resolveOfficialVoices(env, designed, loadDesignedVoices(dataDir, 'voices_elevenlabs.json'));
  const ttsLimit = Number(env.DAILY_TTS_CHAR_LIMIT) || 50000; // お金のかかる声で1日に読む文字数の上限（全AIの合計）
  // お金のかかる声の1日の上限（円）。超えた日は予備の声（PC内の無料の声）に切り替える。0 なら金額では止めない
  const yenLimit = Number(env.DAILY_TTS_YEN) || 0;
  // 1文字あたりの目安の料金（円）。日本語は1秒に約7文字、声は1秒25トークンとして計算
  //   Gemini 3.8 Flash TTS：2026年は $9/100万トークン、2027年1月から $18（1ドル155円）
  const yenPerChar = (provider, now = Date.now()) => {
    if (provider === 'gemini') return now < Date.parse('2027-01-01T00:00:00-08:00') ? 0.005 : 0.01;
    if (provider === 'openai') return 0.008;
    if (provider === 'xai') return 0.005;
    return 0; // AivisSpeech（PC内）は無料
  };
  const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  /** 今日お金のかかる声に使った文字数と金額（日付が変わったら0から） */
  const paidUsage = () => {
    const u = council.state.usage;
    if (u.ttsDay !== todayKey()) Object.assign(u, { ttsDay: todayKey(), ttsChars: 0, ttsYen: 0 });
    return u;
  };
  /** これから chars 文字をお金のかかる声で作ると、1日の上限を超えるか */
  const overBudget = (chars = 0, rate = 0) => {
    const u = paidUsage();
    return (yenLimit > 0 && u.ttsYen + chars * rate >= yenLimit + (chars ? 0.0001 : 0)) || u.ttsChars + chars > ttsLimit || (!chars && u.ttsChars >= ttsLimit);
  };
  const tts = ttsImpl || ((opts) => synthesize({ env, ...opts }));

  // 読み上げ音声を作って保存する（同じ発言を同時に頼まれても1回だけ作る）
  const making = new Map();
  const httpError = (status, message) => Object.assign(new Error(message), { httpStatus: status });
  // いつもの声が1日の上限に達した時刻（会社ごと）。1時間はいつもの声を試さず、すぐ予備の声で作る
  const limitedAt = {};
  const LIMITED_MS = 60 * 60 * 1000;
  const useBackup = (ov) => Boolean(ov?.backup) && Date.now() - (limitedAt[ov.provider] || 0) < LIMITED_MS;
  // PC内の音声合成は1つずつ順番に作る（非力なPCで同時に作ると、かえって全部遅くなる）
  // 順番待ちの列：画面が「今から流す」と頼んだ声（優先1）を、先回りで作る声（優先0）より先に作る
  const localQueue = [];
  let localBusy = false;
  let jobSeq = 0;
  const pumpLocal = async () => {
    if (localBusy || !localQueue.length) return;
    localQueue.sort((x, y) => y.priority - x.priority || x.seq - y.seq);
    const job = localQueue.shift();
    localBusy = true;
    try {
      job.resolve(await job.run());
    } catch (err) {
      job.reject(err);
    } finally {
      localBusy = false;
      pumpLocal();
    }
  };
  const serial = (run, { priority = 0, tag } = {}) => new Promise((resolve, reject) => {
    localQueue.push({ run, resolve, reject, priority, tag, seq: jobSeq++ });
    pumpLocal();
  });
  /** 先回りで並んでいる声を「今から流す」優先に上げる */
  const bumpLocal = (tag) => {
    for (const j of localQueue) if (j.tag === tag) j.priority = 1;
  };
  /** 新しい発言が来たら、古い発言の先回り（まだ作り始めていないもの）は取りやめる */
  const dropStalePrefetch = (keepMsgId) => {
    for (let i = localQueue.length - 1; i >= 0; i--) {
      const j = localQueue[i];
      if (j.priority === 0 && j.tag && !j.tag.includes(`msg-${keepMsgId}`)) {
        localQueue.splice(i, 1);
        j.reject(Object.assign(new Error('新しい発言を優先するため取りやめました'), { skipped: true }));
      }
    }
  };
  /** いま使う声。上限中（回数の上限・1日の金額の上限）は予備の声 */
  // いつもの声の鍵がない時（鍵を読めなかった時など）も、予備の声を使う
  const noKey = (ov) => !env[TTS_PROVIDERS[ov.provider]?.keyEnv];
  const currentVoice = (ov) => (ov.backup && (noKey(ov) || useBackup(ov) || (yenPerChar(ov.provider) > 0 && overBudget())) ? ov.backup : ov);
  /** 1文ずつ作るかどうか：PC内の音声合成（遅い）を使う時だけ。Google は回数で数えるので1回にまとめる */
  const speechParts = (agentId, text) => {
    const ov = officialVoice[agentId];
    if (!ov || currentVoice(ov).provider !== 'aivis') return null;
    const parts = splitSpeech(text);
    return parts.length > 1 ? parts : null; // 1文だけなら、まとめて1つと同じ
  };

  function ensureAudio(agentId, text, baseKey, { priority = 0 } = {}) {
    const ov = officialVoice[agentId];
    if (!ov || !text) return Promise.reject(httpError(404, '公式の声はありません'));
    let voice = currentVoice(ov);
    // この発言でお金の上限を超えるなら、予備の声（無料）で作る
    if (voice === ov && ov.backup && yenPerChar(ov.provider) > 0 && overBudget(text.length, yenPerChar(ov.provider))) voice = ov.backup;
    // 声の設定を変えたら作り直すよう、会社と声の名前もファイル名に入れる
    const keyOf = (v) => audioKey(baseKey, v);
    const key = keyOf(voice);
    const { ext, mime } = TTS_PROVIDERS[voice.provider];
    let file;
    try {
      file = store.audioPath(key, ext);
    } catch {
      return Promise.reject(httpError(400, 'bad request'));
    }
    if (fs.existsSync(file)) return Promise.resolve({ file, mime });
    if (making.has(file)) {
      if (priority > 0) bumpLocal(file);
      return making.get(file);
    }
    // お金のかかる声は、1日の上限（文字数・金額）を超えるなら作らない（予備の声がない時）
    const paid = yenPerChar(voice.provider) > 0;
    if (paid && overBudget(text.length, yenPerChar(voice.provider))) return Promise.reject(httpError(429, '本日の声の上限に達しました'));
    const charge = () => {
      const u = paidUsage();
      u.ttsChars += text.length;
      u.ttsYen = Math.round((u.ttsYen + text.length * yenPerChar(voice.provider)) * 1000) / 1000;
      council.persist();
    };
    const make = (v) => {
      const run = () => tts({ provider: v.provider, text, voiceId: v.voiceId, direction: ov.direction, tune: v.tune, alternates: v === ov ? ov.alternates : undefined, language: 'ja', signal: AbortSignal.timeout(v.provider === 'aivis' ? 600000 : 60000) });
      if (v.provider !== 'aivis') return run();
      const tag = v === voice ? file : store.audioPath(keyOf(v), TTS_PROVIDERS[v.provider].ext);
      return serial(run, { priority, tag });
    };
    const fromBackup = () => make(ov.backup).catch((e) => {
      if (ov.backup.provider === 'aivis' && !e.status && !e.skipped) {
        // 時間切れ（PCが混んでいて声を作るのが遅い）と、つながらない（ソフトが閉じている）を分けて知らせる
        if (e.name === 'TimeoutError') throw httpError(504, 'PCの声のソフト（AivisSpeech）の返事が遅すぎます（PCが混んでいます）');
        throw httpError(503, 'PCの声のソフト（AivisSpeech）が起動していません');
      }
      throw e;
    });
    let usedBackup = voice !== ov;
    const job = (voice === ov ? make(ov) : fromBackup())
      // いつもの声が1日の上限なら、予備の声（PC内の無料の音声合成など）で作る
      .catch((err) => {
        if (!(voice === ov && err.status === 429 && ov.backup)) throw err;
        limitedAt[ov.provider] = Date.now();
        usedBackup = true;
        // 予備の声の名前でも保存し、作っている最中に予備の声の名前で頼まれても、同じものを待たせる
        let backupFile = null;
        try {
          backupFile = store.audioPath(keyOf(ov.backup), TTS_PROVIDERS[ov.backup.provider].ext);
        } catch {}
        const viaBackup = fromBackup().then((audio) => {
          if (backupFile) fs.writeFileSync(backupFile, audio);
          return audio;
        });
        if (backupFile && !making.has(backupFile)) {
          const shared = viaBackup.then(() => ({ file: backupFile, mime: TTS_PROVIDERS[ov.backup.provider].mime }));
          shared.catch(() => {}).finally(() => making.delete(backupFile));
          making.set(backupFile, shared);
        }
        return viaBackup;
      })
      .then((audio) => {
        if (paid && !usedBackup) charge(); // 実際にお金のかかる声で作れた時だけ数える
        fs.writeFileSync(file, audio);
        return { file, mime };
      })
      .catch((err) => {
        if (err.httpStatus) throw err;
        if (err.skipped) throw httpError(409, err.message);
        // 音声合成の会社側の1日の上限（無料枠など）
        if (err.status === 429) throw httpError(429, `本日の声の回数の上限に達しました：${err.message}`);
        throw httpError(502, err.message);
      })
      .finally(() => making.delete(file));
    making.set(file, job);
    return job;
  }

  /** 発言の声を先に作っておく。1文ずつの時は、最初の文から順番に */
  let latestPrefetch = null;
  function prepareMessage(m) {
    const text = speechText(m.text);
    const parts = speechParts(m.speaker, text);
    latestPrefetch = m.id;
    dropStalePrefetch(m.id);
    if (!parts) return ensureAudio(m.speaker, text, `msg-${m.id}`).catch(() => {});
    // 次の文に進む前に、もっと新しい発言が来ていないか確かめる（来ていたら先回りはやめる）
    return parts.reduce((p, part, i) => p.then(() => {
      if (latestPrefetch !== m.id) throw Object.assign(new Error('新しい発言を優先'), { skipped: true });
      return ensureAudio(m.speaker, part, `msg-${m.id}-p${i}`);
    }), Promise.resolve()).catch(() => {});
  }
  // 声を流している画面の様子（まだ流していない声がいくつあるか）。画面ごとに、最後の知らせだけ覚える
  const voiceClients = new Map();
  const VOICE_WAIT_MAX = Number(env.VOICE_WAIT_MAX_MS) || 120000;
  const voicePending = () => {
    let n = 0;
    for (const [id, v] of voiceClients) {
      if (Date.now() - v.at > 30000) voiceClients.delete(id);
      else n += v.pending;
    }
    return n;
  };
  /** 声が流れ終わるまで待つ（最大2分。止めたらすぐ戻る） */
  const waitVoice = async (cancelled) => {
    const started = Date.now();
    voicePending();
    // 声を流している画面があれば、新しい発言の声が並ぶのを少し待ってから確かめる
    if (voiceClients.size) await new Promise((r) => setTimeout(r, 1500));
    while (voicePending() > 0 && !cancelled() && Date.now() - started < VOICE_WAIT_MAX) {
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  // 予備の頭脳（無料枠）と、その人らしく話すための「話し方のお手本」（いつもの頭脳が最近話した発言）
  const fallbackCfg = fallbackConfig(env);
  const withStyleSamples = (id, system) => {
    const samples = (councilRef?.state.messages || [])
      .filter((m) => m.speaker === id && !m.fallback && m.text && !m.artifactId)
      .slice(-3)
      .map((m) => `- ${m.text.replace(/\s+/g, ' ').slice(0, 300)}`);
    if (!samples.length) return system;
    return `${system}\n\n【話し方のお手本】あなたがこの会議で最近話した発言です。内容はくり返さず、言い回し・口ぐせ・文の長さ・テンポ・語尾をそっくり同じにして話してください。\n${samples.join('\n')}`;
  };
  const council = new Council({
    store,
    memoryFor: createMemory(dataDir),
    waitVoice: env.VOICE_WAIT === 'off' ? null : waitVoice,
    isConnected: (id) => isConfigured(providerOf(id)),
    call: call || (async (id, req) => {
      const cfg = providerOf(id);
      try {
        const r = await callProvider(cfg, req);
        return cfg?.standin ? { ...r, standin: true } : r;
      } catch (err) {
        // いつもの頭脳が上限・不調なら、無料枠の予備の頭脳が同じキャラクター・同じ話し方で代わりに話す
        if (!isConfigured(fallbackCfg) || req.signal?.aborted || !isConfigured(cfg)) throw err;
        const r = await callProvider(fallbackCfg, { ...req, system: withStyleSamples(id, req.system) });
        return { ...r, fallback: true, ...(cfg?.standin ? { standin: true } : {}) };
      }
    }),
    dailyCallLimit: Number(env.DAILY_CALL_LIMIT) || 200,
    maxTurns: Number(env.MAX_TURNS_PER_RUN) || 12,
    timeoutFor: (id) => providerOf(id)?.timeoutMs || 90000,
    // 会議の流れとして送る文字数の上限。Manus は入力が約5000トークンまでなので短めにする
    historyCharsFor: (id) => providerOf(id)?.historyChars || 24000,
    requireApproval: env.COUNCIL_REQUIRE_APPROVAL !== 'false',
    describe: (id) => {
      const cfg = providerOf(id);
      // ノリ本人が中継所から来ている間は、MUSEの席を「ノリ本人」と表示する（モデル名は出さない）
      const nori = id === 'muse' && councilRef?.isPresent('muse');
      const info = nori
        ? { model: undefined, transport: 'ノリ本人', hasReference: references.has(id) }
        : { model: cfg?.model, transport: transportOf(cfg), hasReference: references.has(id) };
      if (officialVoice[id]) return { ...info, officialVoice: officialVoice[id].label, voiceTag: officialVoice[id].tag };
      return info;
    },
  });

  councilRef = council;

  // 試作品の制作：ChatGPT（Codex CLI または OpenAI API）に依頼する
  const builder = configs.openai;
  const generate = (prompt, signal) =>
    callProvider(builder, { system: 'You are a careful front-end developer.', prompt, maxTokens: 8000, signal }).then((r) => r.text);

  // MUSE（ノリ）が外から参加するための窓口（spec.md v1.2）。専用トークンがある時だけ有効
  const ownerName = env.OWNER_NAME || 'Jack';
  const nameOf = (id) => (id === 'human' ? ownerName : AGENTS.find((a) => a.id === id)?.name || id);
  const museBridge = env.MUSE_BRIDGE_TOKEN
    ? createMuseBridge({
        token: env.MUSE_BRIDGE_TOKEN,
        getMessages: (sinceId) => council.bridgeMessages(sinceId, nameOf),
        getLatestId: () => council.latestSeq(),
        addMessage: (m) => council.toBridge(council.addRemoteMessage('muse', m), nameOf),
        onSeen: () => council.markPresent('muse'),
      })
    : null;

  // AIたちのPC操作（毎回オーナーの許可が必要）。Windows のPCでだけ有効（PC_ACTIONS=on/off で変更）
  const pcEnabled = env.PC_ACTIONS ? env.PC_ACTIONS === 'on' : process.platform === 'win32';
  const secrets = () => secretValues(env);
  const pcList = () => pc.list().map((a) => ({ ...a, command: redactSecrets(a.command, secrets()), result: a.result && { ...a.result, output: redactSecrets(a.result.output, secrets()) } }));
  const pc = new PcActions({
    dataDir,
    exec: pcExec,
    cwd: env.PC_WORKDIR || path.join(dataDir, 'pc_workspace'),
    onChange: () => council.emitEvent('pc-actions', { actions: pcList() }),
  });

  const clients = new Set();
  council.on('event', (ev) => {
    const data = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of clients) res.write(data);
    // 誰かが会議室を開いている時は、AIの発言の声を先に作っておく（話し手が替わる時の待ち時間をなくす）
    const m = ev.type === 'message' ? ev.message : null;
    // AIの発言に ```pc ブロックがあれば、PC操作の許可待ちにする
    if (m && pcEnabled && AGENTS.some((a) => a.id === m.speaker)) {
      for (const c of extractPcCommands(m.text)) pc.propose({ by: m.speaker, messageId: m.id, ...c });
    }
    if (m && clients.size && env.TTS_PREFETCH !== 'off' && officialVoice[m.speaker]) prepareMessage(m);
  });

  // オーナーが会議室を開いたら、デスクトップの Muse でノリに声をかける（.env の MUSE_CALL_ON_OPEN=on の時だけ）
  const museCall = createMuseCall({
    enabled: env.MUSE_CALL_ON_OPEN === 'on' && (Boolean(museLaunch) || process.platform === 'win32'),
    isPresent: () => council.isPresent('muse'),
    launch: museLaunch || (() => launchMuseScript({ root: ROOT, env, dataDir })),
    cooldownMs: (Number(env.MUSE_CALL_COOLDOWN_MIN) || 180) * 60 * 1000,
    onCalled: () => council.system('ノリに声をかけました（PCのデスクトップの Muse から）。'),
  });

  const authed = (req) => {
    const cookie = parseCookies(req.headers.cookie).council_token;
    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    return (cookie && safeEqual(cookie, token)) || (bearer && safeEqual(bearer, token));
  };

  const securityHeaders = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex, nofollow',
  };

  const loginFailures = new Map();
  let remoteFailures = [];

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    for (const [k, v] of Object.entries(securityHeaders)) res.setHeader(k, v);
    if (!hostCheck.hostAllowed(req)) return send(res, 421, 'host not allowed');
    if (req.method === 'POST' && !hostCheck.originAllowed(req)) return send(res, 403, { error: 'origin not allowed' });
    if (museBridge && (await museBridge(req, res))) return;

    if (req.method === 'POST' && p === '/api/login') {
      // 合言葉の総当たり対策：同じ接続元が15分に10回間違えたら、しばらく受け付けない
      // 接続元はプロキシ（Tailscale）が最後に付け足す値を使う（先頭は相手が偽れる）
      const who = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
      const now = Date.now();
      const recent = (list) => (list || []).filter((t) => now - t < 15 * 60 * 1000);
      const fails = recent(loginFailures.get(who));
      // 接続元を毎回変えて試す相手もいるので、インターネット側からの間違いは全体でも数える。
      // 上限を超えても、PC から直接（127.0.0.1）の入室は止めない（オーナーが締め出されないように）
      const viaInternet = Boolean(req.headers['x-forwarded-for']) || hostCheck.isRemote(req);
      remoteFailures = recent(remoteFailures);
      if (fails.length >= 10 || (viaInternet && remoteFailures.length >= 30)) {
        return send(res, 429, { error: '間違いが多いため、しばらく待ってからやり直してください' });
      }
      const body = await readJson(req);
      if (!body.token || !safeEqual(body.token, token)) {
        fails.push(now);
        loginFailures.set(who, fails);
        if (viaInternet) remoteFailures.push(now);
        return send(res, 401, { error: '合言葉が違います' });
      }
      loginFailures.delete(who);
      const secure = hostCheck.isRemote(req) || req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
      // ホーム画面のアプリとして毎日使えるよう、一度入ったら1年間は合言葉を聞かない
      return send(res, 200, { ok: true }, {
        'set-cookie': `council_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`,
      });
    }

    // 静的ファイル（ログイン画面を含むため認証不要）
    if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/artifacts/')) {
      const file = path.join(ROOT, 'public', p === '/' ? 'index.html' : path.normalize(p).replace(/^([/\\])+/, ''));
      if (!file.startsWith(path.join(ROOT, 'public'))) return send(res, 404, 'not found');
      fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, 'not found');
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(buf);
      });
      return;
    }

    if (!authed(req)) return send(res, 401, { error: 'unauthorized' });

    if (req.method === 'GET' && p.startsWith('/artifacts/')) {
      const id = p.slice('/artifacts/'.length);
      let file;
      try {
        file = store.artifactPath(id);
      } catch {
        return send(res, 404, 'not found');
      }
      return fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, 'not found');
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          // 成果物は会議室のCookieやAPIに触れられない隔離環境で動かす
          'content-security-policy': "sandbox allow-scripts allow-forms allow-modals; frame-ancestors 'self'",
          'cache-control': 'no-store',
        });
        res.end(buf);
      });
    }

    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ type: 'state', state: council.publicState() })}\n\n`);
      clients.add(res);
      museCall.ownerOpened();
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (req.method === 'GET' && p === '/api/state') return send(res, 200, council.publicState());
    if (req.method === 'GET' && p === '/api/device-check') return send(res, 200, store.loadDeviceChecks());
    if (req.method === 'GET' && p === '/api/pc-actions') return send(res, 200, { enabled: pcEnabled, actions: pcList() });

    if (req.method === 'GET' && p === '/api/voice-reference') {
      const file = references.get(url.searchParams.get('agent'));
      if (!file) return send(res, 404, 'not found');
      return fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, 'not found');
        res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'private, no-store' });
        res.end(buf);
      });
    }

    // 発言の声をどう流すか：まとめて1つ（whole）か、1文ずつ（parts）か
    if (req.method === 'GET' && p === '/api/tts-plan') {
      const m = council.state.messages.find((x) => x.id === url.searchParams.get('msg'));
      if (!m || !officialVoice[m.speaker]) return send(res, 404, { error: 'not found' });
      const parts = speechParts(m.speaker, speechText(m.text));
      return send(res, 200, parts ? { mode: 'parts', parts: parts.length } : { mode: 'whole' });
    }

    // 公式の声：?msg=<発言ID> または ?agent=<AI>（試聴用サンプル）
    if (req.method === 'GET' && p === '/api/tts') {
      let agentId = url.searchParams.get('agent');
      let text;
      let key;
      const msgId = url.searchParams.get('msg');
      if (msgId) {
        const m = council.state.messages.find((x) => x.id === msgId);
        if (!m) return send(res, 404, { error: 'not found' });
        agentId = m.speaker;
        text = speechText(m.text);
        key = `msg-${msgId}`;
        // 1文ずつ：?part=<番号>
        const part = url.searchParams.get('part');
        if (part !== null) {
          const parts = speechParts(agentId, text) || [text];
          const k = Number(part);
          if (!Number.isInteger(k) || k < 0 || k >= parts.length) return send(res, 404, { error: 'not found' });
          text = parts[k];
          key = `msg-${msgId}-p${k}`;
        }
      } else {
        text = speechText(AGENTS.find((a) => a.id === agentId)?.voice?.sample);
        key = `sample-${agentId}`;
      }
      let made;
      try {
        // 画面から頼まれた声は「今から流す」ので優先する
        made = await ensureAudio(agentId, text, key, { priority: 1 });
      } catch (err) {
        return send(res, err.httpStatus || 502, { error: err.message });
      }
      const { file, mime } = made;
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'private, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      switch (p) {
        case '/api/message': {
          const msg = council.humanSays(body.text);
          return msg ? send(res, 200, { ok: true, message: msg }) : send(res, 400, { error: 'empty' });
        }
        case '/api/run':
          council.resume();
          return send(res, 200, { ok: true });
        case '/api/stop':
          council.stop();
          return send(res, 200, { ok: true });
        case '/api/settings':
          council.updateSettings(body);
          return send(res, 200, { ok: true });
        case '/api/pc-actions/approve': {
          if (!pcEnabled) return send(res, 400, { error: 'PC操作は無効です' });
          const a = pc.get(String(body.id || ''));
          if (!a || a.status !== 'pending') return send(res, 409, { error: 'この操作はもう許可待ちではありません' });
          if (a.sensitive && body.allowSensitive !== true) return send(res, 400, { error: '鍵・設定に触る操作です。「鍵・設定に触ることを許可する」にチェックを入れてください' });
          // 実行には時間がかかることがあるので、受け付けたらすぐ返し、結果は会議の流れに出す
          pc.approve(a.id, { allowSensitive: body.allowSensitive === true }).then((r) => {
            if (!r.ok) return;
            const who = getAgent(a.by)?.name || a.by;
            const out = redactSecrets(r.action.result.output.trim() || '（出力なし）', secrets());
            council.addMessage({
              speaker: 'system',
              forAi: true,
              text: `PC操作の結果（${who}が依頼・オーナーが許可）\n命令：${redactSecrets(a.command, secrets())}\n終了コード ${r.action.result.code}・${(r.action.result.ms / 1000).toFixed(1)}秒\n${out}`,
            });
          });
          return send(res, 202, { ok: true });
        }
        case '/api/pc-actions/test': {
          // 許可のカードの試験。AIを呼ばずに、Manus の依頼として安全な命令（デスクトップのファイル名を見るだけ）を出す
          if (!pcEnabled) return send(res, 400, { error: 'PC操作は無効です' });
          const a = pc.propose({
            by: 'manus',
            command: "Get-ChildItem -Name ([Environment]::GetFolderPath('Desktop')) | Select-Object -First 30",
            purpose: '（試験）デスクトップにあるファイルの名前を見ます。中身は読みません。',
          });
          return send(res, 200, { ok: true, id: a.id });
        }
        case '/api/pc-actions/reject': {
          const r = pc.reject(String(body.id || ''));
          if (r.error) return send(res, r.status, { error: r.error });
          council.addMessage({ speaker: 'system', forAi: true, text: `PC操作は却下されました（${getAgent(r.action.by)?.name || r.action.by}の依頼）：${redactSecrets(r.action.command, secrets()).slice(0, 200)}` });
          return send(res, 200, { ok: true });
        }
        case '/api/voice-status': {
          // 画面から「まだ流していない声の数」を受け取る（声を待ってから次の人が話すため）
          const id = String(body.client || '').slice(0, 40);
          if (!id) return send(res, 400, { error: 'client required' });
          const pending = Math.max(0, Math.min(50, Math.round(Number(body.pending) || 0)));
          voiceClients.set(id, { pending, at: Date.now() });
          return send(res, 200, { ok: true });
        }
        case '/api/client-log': {
          // 画面側の声の動き（どこで止まったか）を記録する。中身は短く切って保存
          const ua = String(body.ua || '').slice(0, 200);
          const device = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'PC';
          const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 50).map((l) => {
            const out = { device };
            for (const [k, v] of Object.entries(l || {}).slice(0, 10)) {
              if (/^[a-zA-Z]{1,20}$/.test(k)) out[k] = typeof v === 'number' || typeof v === 'boolean' ? v : String(v ?? '').slice(0, 160);
            }
            return out;
          });
          store.addClientLog(lines);
          return send(res, 200, { ok: true });
        }
        case '/api/device-check': {
          // 動作確認ページの結果を保存する（Claude が読んで直す）
          const clip = (v, n) => String(v ?? '').slice(0, n);
          const results = {};
          for (const [k, v] of Object.entries(body.results || {}).slice(0, 20)) {
            if (/^[a-z]{1,20}$/.test(k)) results[k] = { ok: v?.ok === true, memo: clip(v?.memo, 500) };
          }
          const n = store.addDeviceCheck({
            ts: new Date().toISOString(),
            device: clip(body.device, 20),
            userAgent: clip(body.userAgent, 300),
            results,
            voicesHeard: (Array.isArray(body.voicesHeard) ? body.voicesHeard : []).map((x) => clip(x, 20)).slice(0, 10),
            micText: clip(body.micText, 200),
            note: clip(body.note, 2000),
          });
          return send(res, 200, { ok: true, saved: n });
        }
        case '/api/reset':
          council.reset();
          return send(res, 200, { ok: true });
        case '/api/confirm-remote': {
          // 会議の持ち主が「外部から参加したAIの発言は本人のもの」と確認した記録（管理用の合言葉が必要）
          const agentId = String(body.agent || '');
          const msg = [...council.state.messages].reverse().find((m) => m.speaker === agentId);
          if (!msg) return send(res, 400, { error: 'このAIの発言がまだありません' });
          return send(res, 200, { ok: true, status: council.confirmRemote(agentId, { messageText: msg.text.slice(0, 300) }) });
        }
        case '/api/approve':
          return send(res, 200, { ok: true, approved: council.approve(body.calls, { continuous: body.continuous === true }) });
        case '/api/build': {
          if (!isConfigured(builder)) return send(res, 400, { error: 'ChatGPT（Codex CLI または OpenAI API）が未接続のため制作できません' });
          if (council.building) return send(res, 409, { error: '別の試作品を制作中です' });
          // 制作は時間がかかるため、受け付けたらすぐ返し、結果は会議の流れに表示する
          council.build({ idea: body.idea, approved: body.approved === true, generate }).catch((err) => council.system(`試作品の制作を開始できませんでした：${err.message}`));
          return send(res, 202, { ok: true });
        }
        default:
      }
    }
    return send(res, 404, { error: 'not found' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'server error' });
      if (!err.status) console.error(err);
    });
  });

  // Floot の中継所（ノリとの中継）。PC から外へ出ていく通信だけで、PC の会議室は公開しない
  const startRelay = () =>
    env.RELAY_URL && env.RELAY_ROOM_TOKEN
      ? startRelaySync({
          council, url: env.RELAY_URL, token: env.RELAY_ROOM_TOKEN, nameOf,
          pullMs: Number(env.RELAY_PULL_MS) || 120000,
          idlePullMs: Number(env.RELAY_IDLE_PULL_MS) || 1800000,
        })
      : null;

  return { server, council, token, generatedToken, configs, builderReady: isConfigured(builder), startRelay };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  loadDotEnv();
  if (process.platform === 'win32') {
    console.log('暗号化保存のAPIキーを確認しています…');
    applyVaultKeys(process.env, KEY_ENV, { log: console.log });
  }
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT) || 8787;
  const { server, token, generatedToken, configs, startRelay } = createApp({ port });
  if (startRelay()) console.log(`ノリとの中継所につなぎました：${process.env.RELAY_URL}`);
  server.listen(port, host, () => {
    console.log(`KEMY AI井戸端会議: http://${host}:${port}`);
    console.log(generatedToken ? `合言葉（今回限り・.env の COUNCIL_TOKEN で固定可）: ${token}` : '合言葉: .env の COUNCIL_TOKEN');
    for (const a of AGENTS) {
      const cfg = configs[a.provider];
      const via = { 'codex-cli': 'Codex CLI', 'claude-cli': 'Claude Code CLI' }[cfg.kind] || 'API';
      const why = cfg.kind?.endsWith('-cli') && !cfg.cliPath ? `未接続（${via}が見つかりません）` : '未接続';
      console.log(`  ${a.name.padEnd(8)} ${isConfigured(cfg) ? `接続設定あり (${via} / ${cfg.model})` : why}`);
    }
    if (host !== '127.0.0.1' && host !== 'localhost') {
      console.warn('注意: HOST が 127.0.0.1 以外です。一般公開されないようネットワーク設定を確認してください。');
    }
  });
}
