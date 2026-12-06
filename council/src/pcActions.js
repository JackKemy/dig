// AIたちがPCを操作するための窓口。
// - できることは絞らない（PowerShell の命令を何でも実行できる）
// - ただし毎回オーナーの許可が必要。許可されるまで何も実行しない
// - 鍵・設定に触る命令は、オーナーが「鍵・設定に触ることを許可する」を付けて許可した時だけ実行する
// - 提案・許可・却下・結果はすべて data/pc_actions.log に記録する
// - 結果を会議の流れに出す時は、鍵や合言葉の文字列そのものを「＊＊＊」で隠す
//   （会議の流れは各AIの会社と中継所に送られるため）
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const MAX_COMMAND = 4000;
const MAX_OUTPUT = 4000;
const EXPIRE_MS = 15 * 60 * 1000;

/**
 * 発言の中の ```pc ブロックを取り出す。ブロックの直前の文を「何のためか」として使う
 * 例：「作業フォルダを作ります。\n```pc\nNew-Item -ItemType Directory demo\n```」
 */
export function extractPcCommands(text) {
  const out = [];
  const re = /```pc[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(String(text || ''))) && out.length < 3) {
    const command = m[1].trim();
    if (!command) continue;
    const before = text.slice(0, m.index).trim().split(/\n/).filter(Boolean).at(-1) || '';
    out.push({ command: command.slice(0, MAX_COMMAND), purpose: before.slice(0, 200) });
  }
  return out;
}

// 鍵・設定に触る命令の目印（場所・ファイル名・鍵を扱う命令）
const SENSITIVE = [
  /secure_keys/i, /COUNCIL_OFFICIAL_V2/i, /\.env\b/i, /\bvault\b/i, /dpapi/i, /ProtectedData/i,
  /api[_-]?key/i, /\btoken\b/i, /password|passwd/i, /credential/i, /\.ssh\b/i, /\.aws\b/i,
  /dig[\\/]+council[\\/]+(src|data|\.env)/i, /\.claude[\\/]+settings/i, /tailscale/i, /Set-ItemProperty|reg(\.exe)?\s+(add|delete)/i,
];
export function isSensitive(command) {
  return SENSITIVE.some((re) => re.test(command));
}

/** 鍵や合言葉の文字列そのものを隠す（8文字以上の値だけ） */
export function redactSecrets(text, secrets) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (s && s.length >= 8) out = out.split(s).join('＊＊＊');
  }
  return out;
}

/** 環境変数から、隠すべき値（鍵・合言葉）を集める */
export function secretValues(env) {
  return Object.entries(env)
    .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE/i.test(k) && typeof v === 'string' && v.length >= 8)
    .map(([, v]) => v);
}

/** Windows の PowerShell で命令を実行する（時間切れで止める・出力は長すぎたら切る） */
export function runPowerShell(command, { cwd, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`], { cwd, windowsHide: true });
    let out = '';
    const add = (d) => { if (out.length < 64 * 1024) out += d.toString('utf8'); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => { out += '\n（時間切れのため止めました）'; child.kill(); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, output: `実行できませんでした：${err.message}`, ms: Date.now() - started }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, output: out, ms: Date.now() - started }); });
  });
}

export class PcActions {
  constructor({ dataDir, exec = runPowerShell, cwd, now = Date.now, onChange = () => {} }) {
    this.logFile = path.join(dataDir, 'pc_actions.log');
    this.exec = exec;
    this.cwd = cwd;
    this.now = now;
    this.onChange = onChange;
    this.actions = [];
    fs.mkdirSync(dataDir, { recursive: true });
    if (cwd) fs.mkdirSync(cwd, { recursive: true });
  }

  log(event, action, extra = {}) {
    const line = { t: new Date(this.now()).toISOString(), event, id: action.id, by: action.by, command: action.command, ...extra };
    fs.appendFileSync(this.logFile, `${JSON.stringify(line)}\n`);
  }

  /** AIの提案を許可待ちにする */
  propose({ by, messageId, command, purpose }) {
    const action = {
      id: `pc-${randomBytes(4).toString('hex')}`,
      by, messageId, command, purpose,
      sensitive: isSensitive(command),
      status: 'pending',
      ts: new Date(this.now()).toISOString(),
    };
    this.actions.push(action);
    if (this.actions.length > 50) this.actions.splice(0, this.actions.length - 50);
    this.log('proposed', action, { purpose, sensitive: action.sensitive });
    this.onChange();
    return action;
  }

  /** 時間が経った許可待ちは取り消す */
  expire() {
    for (const a of this.actions) {
      if (a.status === 'pending' && this.now() - Date.parse(a.ts) > EXPIRE_MS) {
        a.status = 'expired';
        this.log('expired', a);
      }
    }
  }

  list() {
    this.expire();
    return this.actions.map(({ id, by, command, purpose, sensitive, status, ts, result }) => ({ id, by, command, purpose, sensitive, status, ts, result }));
  }

  get(id) {
    return this.actions.find((a) => a.id === id);
  }

  reject(id) {
    this.expire();
    const a = this.get(id);
    if (!a || a.status !== 'pending') return { error: 'この操作はもう許可待ちではありません', status: 409 };
    a.status = 'rejected';
    this.log('rejected', a);
    this.onChange();
    return { ok: true, action: a };
  }

  /** 許可して実行する。鍵・設定に触る命令は allowSensitive が必要 */
  async approve(id, { allowSensitive = false } = {}) {
    this.expire();
    const a = this.get(id);
    if (!a || a.status !== 'pending') return { error: 'この操作はもう許可待ちではありません', status: 409 };
    if (a.sensitive && !allowSensitive) return { error: '鍵・設定に触る操作です。「鍵・設定に触ることを許可する」にチェックを入れてください', status: 400 };
    a.status = 'running';
    this.log('approved', a, { allowSensitive });
    this.onChange();
    const r = await this.exec(a.command, { cwd: this.cwd });
    a.status = 'done';
    a.result = { code: r.code, ms: r.ms, output: r.output.slice(0, MAX_OUTPUT) + (r.output.length > MAX_OUTPUT ? '\n…（長いので途中まで）' : '') };
    this.log('done', a, { code: r.code, ms: r.ms, outputChars: r.output.length });
    this.onChange();
    return { ok: true, action: a };
  }
}
