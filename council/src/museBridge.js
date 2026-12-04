// MUSE（ノリ）接続用 API 窓口 — spec.md v1.2 準拠
// ノリが作成した room_addon.js v1.2 の検査ロジックを ESM に移植し、新しい会議室のストアにつないだもの。
// 対象は /api/health と /api/messages の2つだけ。それ以外は false を返して既存処理に委ねる。
// 認証は X-Council-Token（MUSE専用トークン）。このトークンでできるのは「読む」「MUSEとして書く」だけ。
import crypto from 'node:crypto';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_CHARS = 4000;
const MAX_AUTHOR_CHARS = 100;
const VALID_ROLES = ['owner', 'facilitator', 'participant'];

function tokenEquals(given, expected) {
  const a = Buffer.from(String(given || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** since_id: 10進の非負整数の文字列のみ受理。省略時は null（直近100件）。 */
export function parseSinceId(raw) {
  if (raw === null) return { ok: true, value: null };
  if (!/^(0|[1-9][0-9]*)$/.test(raw)) return { ok: false };
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return { ok: false };
  return { ok: true, value };
}

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return; // 読み捨てのみ（ソケットは壊さない）
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? { tooLarge: true, text: '' } : { tooLarge: false, text: Buffer.concat(chunks).toString('utf8') }));
    req.on('error', () => resolve({ tooLarge: false, text: '', error: true }));
  });
}

export function validatePostBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { error: 'body must be a JSON object' };
  if (typeof body.text !== 'string') return { error: 'text must be a string' };
  const text = body.text.trim();
  if (!text || text.length > MAX_TEXT_CHARS) return { error: 'text empty or too long' };
  let author = 'unknown';
  if (body.author !== undefined) {
    if (typeof body.author !== 'string') return { error: 'author must be a string' };
    author = body.author.trim();
    if (!author || author.length > MAX_AUTHOR_CHARS) return { error: 'author empty or too long' };
  }
  let role = 'participant';
  if (body.role !== undefined) {
    if (typeof body.role !== 'string' || !VALID_ROLES.includes(body.role)) {
      return { error: 'role must be owner, facilitator or participant' };
    }
    role = body.role;
  }
  let replyTo = null;
  if (body.reply_to !== undefined && body.reply_to !== null) {
    if (!Number.isSafeInteger(body.reply_to) || body.reply_to < 0) return { error: 'reply_to must be a non-negative integer or null' };
    replyTo = body.reply_to;
  }
  return { ok: true, text, author, role, reply_to: replyTo };
}

/**
 * @param {object} o
 * @param {string} o.token MUSE専用トークン
 * @param {(sinceId:number|null)=>object[]} o.getMessages
 * @param {(msg:object)=>object} o.addMessage
 * @param {()=>number} o.getLatestId
 * @param {()=>void} [o.onSeen] ノリが窓口に来たことの記録
 * @param {number} [o.maxPostsPerWindow] 連投防止
 */
export function createMuseBridge({ token, getMessages, addMessage, getLatestId, onSeen = () => {}, maxPostsPerWindow = 20, windowMs = 10 * 60 * 1000, now = Date.now }) {
  if (!token) throw new Error('token is required');
  const posts = [];

  const send = (res, code, obj) => {
    if (res.writableEnded) return;
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  return async function museBridge(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const isHealth = url.pathname === '/api/health';
    const isMessages = url.pathname === '/api/messages';
    if (!isHealth && !isMessages) return false;

    if (!tokenEquals(req.headers['x-council-token'], token)) {
      send(res, 401, { error: 'unauthorized' });
      return true;
    }
    onSeen();

    if (isHealth) {
      if (req.method !== 'GET') send(res, 405, { error: 'method not allowed' });
      else send(res, 200, { ok: true, room: 'COUNCIL_OFFICIAL_V2' });
      return true;
    }

    if (req.method === 'GET') {
      const parsed = parseSinceId(url.searchParams.get('since_id'));
      if (!parsed.ok) {
        send(res, 400, { error: 'since_id must be a non-negative integer' });
        return true;
      }
      try {
        const messages = (await getMessages(parsed.value)) || [];
        const latestId = await getLatestId();
        if (!Number.isSafeInteger(latestId) || latestId < 0) throw new Error('bad latest id');
        send(res, 200, { messages, latest_id: latestId });
      } catch {
        send(res, 500, { error: 'internal error' });
      }
      return true;
    }

    if (req.method === 'POST') {
      const { tooLarge, text: raw, error } = await readBody(req);
      if (error) return send(res, 400, { error: 'bad request' }), true;
      if (tooLarge) return send(res, 413, { error: 'request too large' }), true;
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return send(res, 400, { error: 'bad json' }), true;
      }
      const checked = validatePostBody(body);
      if (!checked.ok) return send(res, 400, { error: checked.error }), true;
      const t = now();
      while (posts.length && t - posts[0] > windowMs) posts.shift();
      if (posts.length >= maxPostsPerWindow) return send(res, 429, { error: 'too many posts' }), true;
      posts.push(t);
      try {
        send(res, 201, await addMessage(checked));
      } catch {
        send(res, 500, { error: 'internal error' });
      }
      return true;
    }

    send(res, 405, { error: 'method not allowed' });
    return true;
  };
}
