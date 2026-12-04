// 会議エンジン：共通会話履歴・自動連続会話・MUSE司会・即時停止/再開・エラー処理・無断課金防止
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { AGENTS, HUMAN, getAgent, systemPrompt } from './agents.js';

const HISTORY_FOR_PROMPT = 30;
const MAX_CHARS_PER_MESSAGE = 2000;
const MODERATOR_EVERY = 4;

const today = () => new Date().toISOString().slice(0, 10);
const shortId = () => randomUUID().slice(0, 8);

export function extractHtml(text) {
  const m = text.match(/```html\s*\n([\s\S]*?)```/i);
  if (!m) return null;
  const html = m[1].trim();
  const display = text.replace(m[0], '').trim();
  return { html, display };
}

// 発言内容から表情を決める（キャラクターアニメーション用）
const MOODS = [
  ['concerned', /懸念|リスク|危険|問題点|注意が必要|反対|心配|見落とし|矛盾/],
  ['surprised', /まさか|驚|なんと|本当に[？?!！]|えっ/],
  ['happy', /賛成|いいですね|良いですね|素晴らしい|面白い|同意|ありがとう|最高|完成しました|作りました/],
  ['thinking', /[？?]|かもしれ|検討|仮説|考えて|どうでしょう|整理/],
];

export function detectMood(text) {
  for (const [mood, re] of MOODS) if (re.test(text)) return mood;
  return 'neutral';
}

function normalize(text) {
  return text.replace(/\s+/g, '').toLowerCase();
}

export class Council extends EventEmitter {
  /**
   * @param {object} opts
   * @param {(agentId:string, req:{system:string,prompt:string,signal:AbortSignal}) => Promise<{text:string, model?:string}>} opts.call
   * @param {(agentId:string) => boolean} opts.isConnected
   * @param {import('./store.js').Store} [opts.store]
   */
  constructor({ call, isConnected, store, dailyCallLimit = 200, maxTurns = 12, turnDelayMs = 1500, timeoutMs = 90000, timeoutFor }) {
    super();
    this.call = call;
    this.isConnected = isConnected;
    this.store = store;
    this.dailyCallLimit = dailyCallLimit;
    this.timeoutMs = timeoutMs;
    this.timeoutFor = timeoutFor || (() => timeoutMs);
    this.epoch = 0;
    this.running = false;
    this.controller = null;
    this.thinking = null;
    this.sleepers = new Set();
    this.state = store?.load() || this.freshState({ maxTurns, turnDelayMs });
    this.state.settings ??= { auto: true, maxTurns, turnDelayMs };
    this.state.agentStatus ??= {};
    this.state.usage ??= { date: today(), calls: 0 };
    this.mergeCheckResults(store?.loadCheck());
    // 再起動時は必ず停止状態から始める（勝手に課金が走らないように）
    this.state.status = this.state.messages.length ? 'stopped' : 'idle';
  }

  // npm run check の結果を参加者の確認状況に反映
  mergeCheckResults(check) {
    for (const r of check?.results || []) {
      if (r.skipped) continue;
      const prev = this.state.agentStatus[r.id] || {};
      if (r.ok) {
        this.state.agentStatus[r.id] = { ...prev, verifiedAt: prev.verifiedAt || r.at, model: r.model };
      } else if (!prev.lastErrorAt || prev.lastErrorAt < r.at) {
        this.state.agentStatus[r.id] = { ...prev, lastError: r.error, lastErrorAt: r.at };
      }
    }
  }

  freshState({ maxTurns = 12, turnDelayMs = 1500 } = {}) {
    return {
      meetingId: `${today()}-${shortId()}`,
      topic: '',
      messages: [],
      artifacts: [],
      settings: { auto: true, maxTurns, turnDelayMs },
      agentStatus: {},
      usage: { date: today(), calls: 0 },
      status: 'idle',
    };
  }

  persist() {
    this.store?.save(this.state);
  }

  emitEvent(type, payload = {}) {
    this.emit('event', { type, ...payload });
  }

  publicState() {
    const s = this.state;
    return {
      meetingId: s.meetingId,
      topic: s.topic,
      status: s.status,
      thinking: this.thinking,
      settings: s.settings,
      usage: { ...s.usage, limit: this.dailyCallLimit },
      messages: s.messages,
      artifacts: s.artifacts,
      participants: [
        { ...HUMAN, connected: true },
        ...AGENTS.map((a) => ({
          id: a.id,
          name: a.name,
          title: a.title,
          color: a.color,
          voice: a.voice,
          moderator: Boolean(a.moderator),
          connected: this.isConnected(a.id),
          ...(s.agentStatus[a.id] || {}),
        })),
      ],
    };
  }

  addMessage(msg) {
    const full = { id: shortId(), ts: new Date().toISOString(), ...msg };
    this.state.messages.push(full);
    this.persist();
    this.emitEvent('message', { message: full });
    return full;
  }

  system(text) {
    return this.addMessage({ speaker: 'system', text });
  }

  setStatus(status) {
    this.state.status = status;
    this.persist();
    this.emitEvent('status', { status, thinking: this.thinking, usage: { ...this.state.usage, limit: this.dailyCallLimit } });
  }

  updateSettings(patch) {
    const s = this.state.settings;
    if (typeof patch.auto === 'boolean') s.auto = patch.auto;
    if (Number.isFinite(patch.maxTurns)) s.maxTurns = Math.min(50, Math.max(1, Math.round(patch.maxTurns)));
    if (Number.isFinite(patch.turnDelayMs)) s.turnDelayMs = Math.min(30000, Math.max(0, Math.round(patch.turnDelayMs)));
    if (typeof patch.topic === 'string') this.state.topic = patch.topic.slice(0, 500);
    this.persist();
    this.emitEvent('state', { state: this.publicState() });
  }

  humanSays(text) {
    const clean = String(text || '').trim().slice(0, 4000);
    if (!clean) return null;
    if (!this.state.topic) this.state.topic = clean.slice(0, 200);
    const msg = this.addMessage({ speaker: 'human', text: clean });
    if (this.state.settings.auto && this.state.status !== 'stopped') this.run();
    return msg;
  }

  // ---- 停止・再開 ----

  /** 即時停止：進行中の通信を中断し、遅れて届いた返信は epoch 不一致で破棄する */
  stop() {
    this.epoch += 1;
    this.controller?.abort();
    this.controller = null;
    for (const wake of this.sleepers) wake();
    this.sleepers.clear();
    this.thinking = null;
    this.running = false;
    this.setStatus('stopped');
  }

  resume() {
    if (this.state.status === 'stopped') this.setStatus('idle');
    return this.run();
  }

  reset() {
    this.stop();
    this.store?.archive(this.state);
    const { settings, agentStatus } = this.state;
    this.state = { ...this.freshState(), settings, agentStatus };
    this.persist();
    this.emitEvent('state', { state: this.publicState() });
  }

  // ---- 発言者選択（MUSE司会） ----

  connectedAgents() {
    return AGENTS.filter((a) => this.isConnected(a.id));
  }

  nextSpeaker() {
    const connected = this.connectedAgents();
    if (!connected.length) return null;
    const msgs = this.state.messages.filter((m) => m.speaker !== 'system');
    const last = msgs[msgs.length - 1];
    const lastId = last?.speaker;
    const moderator = connected.find((a) => a.moderator);

    // 人間の発言直後は司会が受ける
    if (lastId === 'human' && moderator) return moderator;

    // @名前 で指名された参加者
    if (last) {
      const mentioned = connected.find(
        (a) => a.id !== lastId && new RegExp(`@${a.name}(?![A-Za-z])`, 'i').test(last.text),
      );
      if (mentioned) return mentioned;
    }

    // 司会が一定間隔で整理・役割分担
    if (moderator && lastId !== moderator.id) {
      let since = 0;
      for (let i = msgs.length - 1; i >= 0 && msgs[i].speaker !== moderator.id; i--) {
        if (msgs[i].speaker === 'human') break;
        since++;
      }
      if (since >= MODERATOR_EVERY) return moderator;
    }

    // 司会以外を順番に
    const pool = connected.filter((a) => !a.moderator);
    if (!pool.length) return connected.find((a) => a.id !== lastId) || connected[0];
    const lastAi = [...msgs].reverse().find((m) => pool.some((a) => a.id === m.speaker));
    const startIdx = lastAi ? pool.findIndex((a) => a.id === lastAi.speaker) + 1 : 0;
    for (let k = 0; k < pool.length; k++) {
      const cand = pool[(startIdx + k) % pool.length];
      if (cand.id !== lastId) return cand;
    }
    return pool[0];
  }

  buildPrompt(agent) {
    const lines = this.state.messages
      .filter((m) => m.speaker !== 'system')
      .slice(-HISTORY_FOR_PROMPT)
      .map((m) => {
        const name = m.speaker === 'human' ? '人間' : getAgent(m.speaker)?.name || m.speaker;
        const body = m.text.length > MAX_CHARS_PER_MESSAGE ? `${m.text.slice(0, MAX_CHARS_PER_MESSAGE)}…` : m.text;
        const art = m.artifactId ? `\n（成果物 ${m.artifactId} を提出）` : '';
        return `【${name}】${body}${art}`;
      });
    const topic = this.state.topic ? `会議のテーマ：${this.state.topic}\n\n` : '';
    return `${topic}これまでの会議の流れ：\n${lines.join('\n\n')}\n\n以上を踏まえて、${agent.name}として次の発言をしてください。`;
  }

  // ---- 自動連続会話 ----

  async run() {
    if (this.running) return;
    if (!this.connectedAgents().length) {
      this.system('公式接続済みのAIがいないため、会議を進行できません。.env にAPIキーを設定してください。');
      return;
    }
    this.running = true;
    const epoch = this.epoch;
    if (this.state.status !== 'running') this.setStatus('running');
    let failures = 0;
    let endReason = 'turns';

    try {
      for (let turn = 0; turn < this.state.settings.maxTurns; turn++) {
        if (epoch !== this.epoch) return;
        if (!this.reserveCall()) {
          this.system(`本日のAI呼び出し上限（${this.dailyCallLimit}回）に達したため停止しました。`);
          endReason = 'limit';
          break;
        }
        const agent = this.nextSpeaker();
        if (!agent) break;

        const result = await this.speak(agent, epoch);
        if (epoch !== this.epoch) return; // 停止中に届いた返信は破棄済み
        if (result === 'loop') {
          endReason = 'loop';
          break;
        }
        if (result === 'error') {
          failures++;
          if (failures >= Math.max(2, this.connectedAgents().length)) {
            this.system('応答失敗が続いたため自動会話を止めました。接続設定と利用状況を確認してください。');
            endReason = 'errors';
            break;
          }
        } else failures = 0;

        if (turn < this.state.settings.maxTurns - 1) {
          await this.sleep(this.state.settings.turnDelayMs, epoch);
        }
      }
    } finally {
      if (epoch === this.epoch) {
        this.running = false;
        this.thinking = null;
        this.setStatus(endReason === 'turns' ? 'idle' : 'stopped');
      }
    }
  }

  reserveCall() {
    const u = this.state.usage;
    if (u.date !== today()) {
      u.date = today();
      u.calls = 0;
    }
    if (u.calls >= this.dailyCallLimit) return false;
    u.calls++;
    this.persist();
    return true;
  }

  sleep(ms, epoch) {
    return new Promise((resolve) => {
      if (ms <= 0 || epoch !== this.epoch) return resolve();
      const wake = () => {
        clearTimeout(t);
        this.sleepers.delete(wake);
        resolve();
      };
      const t = setTimeout(wake, ms);
      this.sleepers.add(wake);
    });
  }

  async speak(agent, epoch) {
    this.thinking = agent.id;
    this.emitEvent('status', { status: this.state.status, thinking: agent.id });
    const req = { system: systemPrompt(agent), prompt: this.buildPrompt(agent) };

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      this.controller = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.timeoutFor(agent.id))]);
      try {
        const { text, model } = await this.call(agent.id, { ...req, signal });
        if (epoch !== this.epoch) return 'discarded';
        return this.acceptReply(agent, text, model);
      } catch (err) {
        if (epoch !== this.epoch) return 'discarded';
        const timedOut = err.name === 'TimeoutError' || (err.name === 'AbortError' && !controller.signal.aborted);
        const message = timedOut ? '応答タイムアウト' : err.message;
        if ((err.retryable || timedOut) && attempt === 0) {
          await this.sleep(err.status === 429 ? 5000 : 1500, epoch);
          if (epoch !== this.epoch) return 'discarded';
          continue;
        }
        this.state.agentStatus[agent.id] = {
          ...this.state.agentStatus[agent.id],
          lastError: message,
          lastErrorAt: new Date().toISOString(),
        };
        this.system(`${agent.name} の応答に失敗しました：${message}`);
        return 'error';
      } finally {
        if (this.controller === controller) this.controller = null;
      }
    }
    return 'error';
  }

  acceptReply(agent, text, model) {
    // 無限ループ対策：直近と同じ内容の繰り返しは採用しない
    const norm = normalize(text);
    const recent = this.state.messages.slice(-6);
    if (recent.some((m) => m.speaker !== 'system' && normalize(m.text) === norm)) {
      this.system(`${agent.name} が直前と同じ発言を繰り返したため、ループ防止で自動会話を止めました。`);
      return 'loop';
    }

    let display = text;
    let artifactId;
    const art = extractHtml(text);
    if (art) {
      artifactId = `${agent.id}-${shortId()}`;
      this.store?.saveArtifact(artifactId, art.html);
      const titleMatch = art.html.match(/<title>([^<]*)<\/title>/i);
      const artifact = {
        id: artifactId,
        title: titleMatch?.[1]?.trim() || `${agent.name}の成果物`,
        by: agent.id,
        ts: new Date().toISOString(),
      };
      this.state.artifacts.push(artifact);
      this.emitEvent('artifact', { artifact });
      display = art.display || `（成果物「${artifact.title}」を提出しました）`;
    }

    this.state.agentStatus[agent.id] = {
      ...this.state.agentStatus[agent.id],
      verifiedAt: this.state.agentStatus[agent.id]?.verifiedAt || new Date().toISOString(),
      lastReplyAt: new Date().toISOString(),
      lastError: undefined,
      model,
    };
    this.thinking = null;
    this.addMessage({ speaker: agent.id, text: display, model, artifactId, mood: detectMood(text) });
    return 'ok';
  }
}
