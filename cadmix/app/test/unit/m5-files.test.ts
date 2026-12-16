// M5：test/fixtures/m5/ に置いた「ほかの CAD が保存し直したファイル」（.jww・.dxf）を、元の図面と比べて結果を出す。
// 使い方（cadmix/app で）：npx vitest run test/unit/m5-files.test.ts --silent=false
//   結果を Markdown のファイルにも書く時：M5_REPORT=1 を前に付ける（同じフォルダに「ファイル名.report.md」ができる）
//   元の図面を変える時：M5_ORIGINAL=元の図面のパス（.cadmix・CAD MIX が出した .jww・.dxf）
//   元の図面の決まり：何も指定しなければ、M4 の見本（cadmix-sample-M4.jww・.dxf）の元の cadmix-sample-M3.cadmix
// 結果の合格・不合格では試験は落ちない（結果は人が読む）。読めずに落ちた時だけ試験が落ちる。
import { describe, expect, test } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseDocument } from '../../src/core/doc';
import { checkRoundTrip, formatReport, ROUNDTRIP_ITEMS } from '../../src/formats/roundtrip';

const DIR = join(__dirname, '..', 'fixtures', 'm5');
const DEFAULT_ORIGINAL = join(__dirname, '..', '..', '..', 'replica', 'samples', 'cadmix-sample-M3.cadmix');
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.(jww|dxf)$/i.test(f)).sort() : [];

describe.skipIf(!files.length)('M5：fixtures/m5 のファイルを元の図面と比べる', () => {
  const origPath = process.env.M5_ORIGINAL ?? DEFAULT_ORIGINAL;
  const original = /\.cadmix$/i.test(origPath)
    ? parseDocument(readFileSync(origPath, 'utf8'))
    : { bytes: new Uint8Array(readFileSync(origPath)), name: basename(origPath) };
  for (const f of files) {
    test(f, () => {
      const r = checkRoundTrip({ original, resaved: { bytes: new Uint8Array(readFileSync(join(DIR, f))), name: f } });
      const md = formatReport(r);
      console.log(md);
      if (process.env.M5_REPORT) writeFileSync(join(DIR, `${f}.report.md`), md + '\n');
      expect(r.items.map((i) => i.item)).toEqual([...ROUNDTRIP_ITEMS]);
    });
  }
});
