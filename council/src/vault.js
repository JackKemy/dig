// APIキーの暗号化保存（Windows DPAPI CurrentUser）。
// 既存の COUNCIL_OFFICIAL_V2 の vault.js から移植。保存場所も同じなので、
// 以前に保存したキーはそのまま使える。キーはこのPCのこのユーザーでしか復号できない。
//
// 使い方（PC）: npm run key -- set openai   … キーを入力（画面に表示されない）
//               npm run key -- list         … 保存済みかどうかだけ表示
//               npm run key -- forget openai
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VAULT_DIR =
  process.env.COUNCIL_VAULT_DIR ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'COUNCIL_OFFICIAL_V2', 'secure_keys');

// 会議の接続名 → 保存ファイル名（旧システムと同じ名前を使う）
export const VAULT_NAMES = Object.freeze({
  openai: 'chatgpt',
  gemini: 'gemini',
  anthropic: 'claude',
  manus: 'manus',
  muse: 'muse',
  xai: 'grok',
  groq: 'groq',
  azure: 'azure-speech',
  elevenlabs: 'elevenlabs',
});

function fileFor(provider, dir = VAULT_DIR) {
  const name = VAULT_NAMES[provider];
  if (!name) throw new Error(`不明な接続名: ${provider}（${Object.keys(VAULT_NAMES).join(', ')}）`);
  return path.join(dir, `${name}.dpapi`);
}

function psArgs(action) {
  const prolog = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $x=[Console]::In.ReadToEnd(); ";
  const scope = '[System.Security.Cryptography.DataProtectionScope]::CurrentUser';
  const script =
    action === 'encrypt'
      ? `${prolog}$b=[System.Text.Encoding]::UTF8.GetBytes($x); $c=[System.Security.Cryptography.ProtectedData]::Protect($b,$null,${scope}); [Console]::Out.Write([Convert]::ToBase64String($c))`
      : `${prolog}$b=[Convert]::FromBase64String($x.Trim()); $c=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,${scope}); [Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($c))`;
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script];
}

function dpapi(action, input) {
  if (process.platform !== 'win32') throw new Error('暗号化保存はWindowsでのみ使えます');
  const r = cp.spawnSync('powershell.exe', psArgs(action), {
    encoding: 'utf8', input, maxBuffer: 16384, timeout: 90000, windowsHide: true,
  });
  if (r.error || r.status !== 0) throw new Error(`DPAPIの${action === 'encrypt' ? '暗号化' : '復号'}に失敗しました`);
  return r.stdout;
}

export function storeKey(provider, secret, { dir = VAULT_DIR, protect = (s) => dpapi('encrypt', s) } = {}) {
  if (typeof secret !== 'string' || secret.length < 12 || secret.length > 600 || /[\r\n\0\s]/.test(secret)) {
    throw new Error('キーの形式が正しくありません（12〜600文字、空白や改行なし）');
  }
  const wrapped = protect(secret);
  if (!/^[A-Za-z0-9+/=]{30,}$/.test(wrapped)) throw new Error('暗号化結果が不正です');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const final = fileFor(provider, dir);
  const tmp = `${final}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, wrapped, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, final);
}

export function hasKey(provider, { dir = VAULT_DIR } = {}) {
  return fs.existsSync(fileFor(provider, dir));
}

export function loadKey(provider, { dir = VAULT_DIR, unprotect = (s) => dpapi('decrypt', s) } = {}) {
  const file = fileFor(provider, dir);
  if (!fs.existsSync(file)) return null;
  return unprotect(fs.readFileSync(file, 'utf8')).trim() || null;
}

export function forgetKey(provider, { dir = VAULT_DIR } = {}) {
  const file = fileFor(provider, dir);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file, { force: true });
  return true;
}

/** .env に無いキーを暗号化保存から補う。キーの値は表示しない。 */
export function applyVaultKeys(env, envNames, { dir = VAULT_DIR, unprotect, log = () => {} } = {}) {
  for (const [provider, envName] of Object.entries(envNames)) {
    if (env[envName]) continue;
    // PCが混んでいると復号が時間切れになることがあるので、3回まで試す
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const key = loadKey(provider, { dir, unprotect });
        if (key) {
          env[envName] = key;
          log(`  ${provider}: 暗号化保存のキーを使用`);
        }
        break;
      } catch (err) {
        if (attempt === 3) log(`  ${provider}: 暗号化保存のキーを読めませんでした（${err.message}）`);
      }
    }
  }
}

// ---- コマンドライン ----
function readHidden(prompt) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    stdout.write(prompt);
    let value = '';
    const isTTY = stdin.isTTY;
    if (isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', onData);
          if (isTTY) stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u0008' || ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, provider] = process.argv.slice(2);
  try {
    if (cmd === 'set' && provider) {
      const secret = (await readHidden(`${provider} のAPIキーを貼り付けてEnter（画面には表示されません）: `)).trim();
      storeKey(provider, secret);
      console.log(`${provider} のキーを暗号化して保存しました。`);
    } else if (cmd === 'forget' && provider) {
      console.log(forgetKey(provider) ? `${provider} のキーを削除しました。` : `${provider} のキーは保存されていません。`);
    } else if (cmd === 'list') {
      for (const p of Object.keys(VAULT_NAMES)) console.log(`${p.padEnd(10)} ${hasKey(p) ? '保存済み' : '-'}`);
    } else {
      console.log('使い方: npm run key -- set <接続名> | forget <接続名> | list');
      console.log(`接続名: ${Object.keys(VAULT_NAMES).join(', ')}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
