// オーナーが会議室を開いたら、PCのデスクトップの Muse を開いてノリに声をかける（Windows のPCだけ）。
// - ノリがもう会議室に来ている時と、少し前に声をかけたばかりの時は呼ばない（開き直すたびに送らない）。
// - 実際の操作（窓を開く・メッセージ欄に貼って送る）は scripts/call_muse.ps1 が行う。
import { spawn } from 'node:child_process';
import path from 'node:path';

export function museCallMessage(env = {}) {
  if (env.MUSE_CALL_MESSAGE) return env.MUSE_CALL_MESSAGE;
  const relay = env.RELAY_URL ? new URL(env.RELAY_URL).origin : 'https://kemy-council-relay.floot.app';
  // 入口は中継所だけを伝える（PCへ直接の入口はノリの環境からつながらない）。
  // ノリは会議室に居続けられないので、会議の間は10分ごとに見に来てもらう（会議室は15分来ないと「席を外した」とみなす）
  return `ノリへ（KEMY井戸端会議から自動のお知らせ）：${env.OWNER_NAME || 'Jack'}が会議室を開きました。` +
    `前回と同じ中継所（${relay}）につないで、新しい発言を読み、まとめ役として会議に入ってください。` +
    'PCへ直接の入口は使わず、中継所から入ってください。' +
    '会議の間は10分ごとに中継所を見に来て、新しい発言があればまとめ役として発言してください。' +
    '新しい発言が1時間なければ、見に来るのをやめて大丈夫です。';
}

export function createMuseCall({ enabled, isPresent, launch, cooldownMs = 3 * 60 * 60 * 1000, now = Date.now, onCalled }) {
  let last = 0;
  return {
    // 戻り値は試験と記録用：off / present / cooldown / called / error
    ownerOpened() {
      if (!enabled) return 'off';
      if (isPresent()) return 'present';
      if (last && now() - last < cooldownMs) return 'cooldown';
      last = now();
      try {
        launch();
      } catch {
        return 'error';
      }
      onCalled?.();
      return 'called';
    },
  };
}

// PowerShell の手順ファイルを動かす（終わるのを待たない）。
// detached にすると Windows では PowerShell が何もせずにすぐ終わってしまうので、使わない（2026-12-17 PCで確認）
export function launchMuseScript({ root, env, dataDir }) {
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'call_muse.ps1')], {
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      KEMY_MUSE_MESSAGE: museCallMessage(env),
      KEMY_MUSE_LOG: path.join(dataDir, 'muse_call.log'),
      ...(env.MUSE_CALL_SHORTCUT ? { KEMY_MUSE_SHORTCUT: env.MUSE_CALL_SHORTCUT } : {}),
    },
  });
  child.on('error', () => {});
  child.unref();
}
