// AIごとの「オーナーについての記憶」。data/memory/<AIのid>.md に書いた内容を、そのAIの設定に足す。
// data/ は GitHub に上げない（個人の情報なので、このPCの中だけに置く）。ファイルを書き換えると次の発言から反映される。
import fs from 'node:fs';
import path from 'node:path';

export const MEMORY_MAX_CHARS = 6000;

export function createMemory(dataDir) {
  const dir = path.join(dataDir, 'memory');
  const cache = new Map();
  return function memoryFor(agentId) {
    if (!/^[a-z]+$/.test(String(agentId))) return '';
    const file = path.join(dir, `${agentId}.md`);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      cache.delete(agentId);
      return '';
    }
    const hit = cache.get(agentId);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.text;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim().slice(0, MEMORY_MAX_CHARS);
    } catch {
      text = '';
    }
    cache.set(agentId, { mtimeMs: stat.mtimeMs, text });
    return text;
  };
}
