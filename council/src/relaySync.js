// Floot の中継所（KEMY COUNCIL RELAY）と PC の会議室をつなぐ。
// - 会議の発言は出たらすぐ中継所へ写しを送る（push）
// - ノリ（MUSE）の返事は一定間隔で中継所から受け取り、会議に取り込む（pull）
// - PC からは外へ出ていく通信だけなので、PC の会議室をインターネットに公開しない
const MAX_TEXT = 4000;

export function startRelaySync({ council, url, token, nameOf, pullMs = 60000, fetchImpl = fetch, log = console.log, setTimer = setInterval, clearTimer = clearInterval }) {
  const base = url.replace(/\/+$/, '');
  const headers = { 'x-room-token': token, 'content-type': 'application/json' };
  council.state.relay ??= { pushedSeq: 0, cursor: 0 };
  // 会議を切り替えても同じ記録を見るよう、毎回 council.state から読む
  const rsOf = () => (council.state.relay ??= { pushedSeq: 0, cursor: 0 });
  let pushTimer = null;
  let pushing = false;
  let failures = 0;

  const roleOf = (m) => (m.speaker === 'human' ? 'owner' : m.speaker === 'muse' ? 'facilitator' : 'participant');
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  async function push() {
    if (pushing) return;
    pushing = true;
    try {
      for (;;) {
        const batch = council.state.messages
          // MUSE（ノリ）自身の発言は送らない（ノリは自分の発言を知っている）
          .filter((m) => m.seq > rsOf().pushedSeq && m.speaker !== 'system' && m.speaker !== 'muse' && m.text?.trim())
          .slice(0, 100);
        if (!batch.length) break;
        const body = {
          messages: batch.map((m) => ({
            room_id: m.seq,
            ts: m.ts,
            author: clip(m.authorName || nameOf(m.speaker), 100),
            role: roleOf(m),
            text: clip(m.text.trim(), MAX_TEXT),
          })),
        };
        const res = await fetchImpl(`${base}/room/push`, { method: 'POST', headers, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`push HTTP ${res.status}`);
        rsOf().pushedSeq = batch.at(-1).seq;
        council.persist();
      }
      failures = 0;
    } catch (err) {
      failures++;
      if (failures === 1 || failures % 10 === 0) log(`中継所への送信に失敗しました（${failures}回目）：${err.message}`);
    } finally {
      pushing = false;
    }
  }

  async function pull() {
    try {
      const res = await fetchImpl(`${base}/room/pull?after=${rsOf().cursor}`, { headers });
      if (!res.ok) throw new Error(`pull HTTP ${res.status}`);
      const data = await res.json();
      for (const m of data.messages || []) {
        council.addRemoteMessage('muse', { text: m.text, author: m.author, reply_to: m.reply_to }, 'relay');
        rsOf().cursor = Math.max(rsOf().cursor, m.id);
      }
      if (data.messages?.length) council.persist();
      const seen = data.muse_last_seen_at ? Date.parse(data.muse_last_seen_at) : 0;
      if (seen && Date.now() - seen < council.presenceTtlMs) {
        const was = council.isPresent('muse');
        council.presence.muse = Math.max(council.presence.muse || 0, seen);
        if (!was) council.emitEvent('state', { state: council.publicState() });
      }
    } catch (err) {
      log(`中継所からの受信に失敗しました：${err.message}`);
    }
  }

  const onEvent = (ev) => {
    if (ev.type !== 'message' || ev.message?.speaker === 'muse' || ev.message?.speaker === 'system') return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, 1000);
  };
  council.on('event', onEvent);
  const timer = setTimer(() => { pull(); push(); }, pullMs);
  push();
  pull();

  return {
    push,
    pull,
    stop() {
      clearTimer(timer);
      clearTimeout(pushTimer);
      council.off('event', onEvent);
    },
  };
}
