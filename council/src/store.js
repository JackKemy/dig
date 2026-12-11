// 会話履歴・成果物・進捗の保存と復元（再起動後も続きから）
import fs from 'node:fs';
import path from 'node:path';

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'session.json');
    this.artifactDir = path.join(dir, 'artifacts');
    this.archiveDir = path.join(dir, 'archive');
    for (const d of [dir, this.artifactDir, this.archiveDir]) fs.mkdirSync(d, { recursive: true });
  }

  load() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      // 壊れたファイルは退避して新規開始
      const bad = `${this.file}.broken-${Date.now()}`;
      fs.renameSync(this.file, bad);
      console.error(`保存データを読めなかったため ${bad} に退避しました: ${err.message}`);
      return null;
    }
  }

  save(state) {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    // Windows では、ウイルス対策や検索インデックスが一瞬ファイルをつかんでいると
    // rename が EPERM/EBUSY/EACCES で失敗することがある。少し待って数回やり直す。
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, this.file);
        return;
      } catch (err) {
        if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
      }
    }
  }

  archive(state) {
    if (!state?.messages?.length) return;
    const file = path.join(this.archiveDir, `${state.meetingId}.json`);
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
  }

  // 接続確認（npm run check）の最新結果
  saveCheck(result) {
    fs.writeFileSync(path.join(this.dir, 'check.json'), JSON.stringify(result, null, 2));
  }

  /** iPhone・PC の動作確認ページの結果（新しい順に20件まで） */
  loadDeviceChecks() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, 'device_checks.json'), 'utf8'));
    } catch {
      return [];
    }
  }

  /** 画面側の声の動きの記録（新しいものを300行まで） */
  addClientLog(lines) {
    const file = path.join(this.dir, 'client_log.json');
    let old = [];
    try {
      old = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
    const all = [...old, ...lines].slice(-300);
    fs.writeFileSync(file, `${JSON.stringify(all, null, 1)}\n`);
    return all.length;
  }

  addDeviceCheck(entry) {
    const list = [entry, ...this.loadDeviceChecks()].slice(0, 20);
    fs.writeFileSync(path.join(this.dir, 'device_checks.json'), `${JSON.stringify(list, null, 2)}\n`);
    return list.length;
  }

  loadCheck() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, 'check.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  // 公式の声で作った音声のキャッシュ（同じ発言は二度作らない）
  audioPath(key, ext = 'mp3') {
    if (!/^[a-z0-9-]+$/.test(key) || !/^(mp3|wav)$/.test(ext)) throw new Error('invalid audio key');
    const dir = path.join(this.dir, 'audio');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${key}.${ext}`);
  }

  saveArtifact(id, html) {
    fs.writeFileSync(this.artifactPath(id), html);
  }

  artifactPath(id) {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('invalid artifact id');
    return path.join(this.artifactDir, `${id}.html`);
  }
}
