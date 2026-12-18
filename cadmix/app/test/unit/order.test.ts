// 発注用の材料表：割り増し・定尺の本数・手直しの数
import { describe, expect, test } from 'vitest';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { deleteElements } from '../../src/core/edit';
import { History } from '../../src/core/history';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument } from '../../src/core/types';
import { orderCsv } from '../../src/formats/csv';
import { orderXlsx } from '../../src/formats/xlsx';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hasOpenpyxl = spawnSync('python3', ['-c', 'import openpyxl'], { encoding: 'utf8' }).status === 0;
const readBack = (bytes: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), 'cadmix-order-')), 'a.xlsx');
  writeFileSync(file, bytes);
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_xlsx.py'), file], { encoding: 'utf8' }));
};
import {
  DEFAULT_STOCK_MM, computeOrder, removeOrderOverride, rowKey, setOrderAllowance, setOrderOverride, setStockLength, stockLengthFor,
} from '../../src/core/order';

const drain = (d: CadmixDocument, size: string, len: number, y = 0, material = 'VP') =>
  routePipe(d, { systemKind: 'drain', size, material, z: 0, points: [{ x: 0, y }, { x: len, y }] }).doc;
const elbow = (d: CadmixDocument, y: number) =>
  routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x: 0, y }, { x: 1000, y }, { x: 1000, y: y + 1000 }] }).doc;
const pipeRow = (d: CadmixDocument, size: string, material = 'VP') => computeOrder(d).find((r) => r.kind === '直管' && r.size === size && r.material === material)!;

describe('定尺の本数（割り増し無し）', () => {
  test('VP の直管は定尺 4m で切り上げて本数にする', () => {
    const d = drain(createDocument('a'), '50A', 9000);
    const r = pipeRow(d, '50A');
    expect(r).toMatchObject({ drawingQty: 9, unit: 'm', allowance: 0, stockLength: 4000, pieces: 3, orderQty: 3, orderUnit: '本', finalQty: 3, missing: false });
  });

  test('ちょうど定尺の倍の長さなら余分に足さない', () => {
    const d = drain(createDocument('a'), '50A', 8000);
    expect(pipeRow(d, '50A').pieces).toBe(2);
  });

  test('継手は割り増しも丸めも無く、個数のまま', () => {
    const d = elbow(createDocument('a'), 0);
    const r = computeOrder(d).find((x) => x.unit === '個')!;
    expect(r).toMatchObject({ kind: 'エルボ 90°', drawingQty: 1, allowance: 0, stockLength: null, pieces: null, orderQty: 1, orderUnit: '個', finalQty: 1 });
  });

  test('定尺の決まりが無い材質は丸めず m のまま（小数2桁へ切り上げ）', () => {
    const d = drain(createDocument('a'), '50A', 1234, 0, 'ナゾ管');
    expect(pipeRow(d, '50A', 'ナゾ管')).toMatchObject({ stockLength: null, pieces: null, orderQty: 1.23, orderUnit: 'm' });
  });

  test('決まった定尺：VP・HIVP は 4m、SGP は 5.5m', () => {
    expect(DEFAULT_STOCK_MM.VP).toBe(4000);
    expect(DEFAULT_STOCK_MM.HIVP).toBe(4000);
    expect(DEFAULT_STOCK_MM.SGP).toBe(5500);
    const d = createDocument('a');
    expect(stockLengthFor(d, 'SGP')).toBe(5500);
    expect(stockLengthFor(d, 'constructor')).toBeNull(); // 物の名前とぶつかる文字でも、決まりが無いと答える
  });
});

describe('割り増し', () => {
  test('全体の割り増し 10%：9m → 9.9m → 4m で 3本、12m → 13.2m → 4本', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    d = drain(d, '75A', 12000, 3000);
    d = setOrderAllowance(d, null, 10);
    expect(pipeRow(d, '50A')).toMatchObject({ allowance: 10, pieces: 3 });
    expect(pipeRow(d, '75A')).toMatchObject({ allowance: 10, pieces: 4 });
  });

  test('材質ごとの割り増しは全体より先に使う', () => {
    let d = drain(createDocument('a'), '50A', 8000);
    d = drain(d, '50A', 8000, 3000, 'HIVP');
    d = setOrderAllowance(d, null, 5);
    d = setOrderAllowance(d, 'HIVP', 0);
    expect(pipeRow(d, '50A', 'VP')).toMatchObject({ allowance: 5, pieces: 3 });
    expect(pipeRow(d, '50A', 'HIVP')).toMatchObject({ allowance: 0, pieces: 2 });
    d = setOrderAllowance(d, 'HIVP', null); // 材質の設定を外すと全体に戻る
    expect(pipeRow(d, '50A', 'HIVP').allowance).toBe(5);
  });

  test('割り増しは 0〜100% の数だけ', () => {
    const d = createDocument('a');
    expect(() => setOrderAllowance(d, null, -1)).toThrow();
    expect(() => setOrderAllowance(d, null, 101)).toThrow();
    expect(() => setOrderAllowance(d, null, Number.NaN)).toThrow();
  });
});

describe('定尺の設定', () => {
  test('材質ごとに定尺を変えられる。0 なら丸めない、null で決まりの値に戻る', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    d = setStockLength(d, 'VP', 5500);
    expect(pipeRow(d, '50A')).toMatchObject({ stockLength: 5500, pieces: 2 });
    d = setStockLength(d, 'VP', 0);
    expect(pipeRow(d, '50A')).toMatchObject({ stockLength: null, pieces: null, orderQty: 9, orderUnit: 'm' });
    d = setStockLength(d, 'VP', null);
    expect(pipeRow(d, '50A').stockLength).toBe(4000);
  });

  test('定尺は 0〜100m の数だけ', () => {
    const d = createDocument('a');
    expect(() => setStockLength(d, 'VP', -1)).toThrow();
    expect(() => setStockLength(d, 'VP', 100001)).toThrow();
  });
});

describe('手直しの数とメモ', () => {
  test('手直しの数を入れると発注数はそれになり、図面からの数もそのまま残る', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    const before = pipeRow(d, '50A');
    d = setOrderOverride(d, before, { qty: 5, note: '予備を足す' });
    expect(pipeRow(d, '50A')).toMatchObject({ drawingQty: 9, orderQty: 3, override: 5, note: '予備を足す', finalQty: 5 });
  });

  test('メモだけなら数は図面からの数のまま。数を null にすると手直しを外す', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    const row = pipeRow(d, '50A');
    d = setOrderOverride(d, row, { note: '現場で切る' });
    expect(pipeRow(d, '50A')).toMatchObject({ override: null, note: '現場で切る', finalQty: 3 });
    d = setOrderOverride(d, row, { qty: 4 });
    d = setOrderOverride(d, row, { qty: null });
    expect(pipeRow(d, '50A')).toMatchObject({ override: null, note: '現場で切る', finalQty: 3 });
    d = setOrderOverride(d, row, { note: '' }); // 数もメモも無くなったら記録ごと消える
    expect(d.order?.overrides ?? []).toEqual([]);
  });

  test('図面から消えた行の手直しは残り、「図面に無い」として出る。消すこともできる', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    d = drain(d, '75A', 2000, 3000);
    d = setOrderOverride(d, pipeRow(d, '75A'), { qty: 2, note: 'あとで' });
    const ids = Object.values(d.mep).filter((e) => e.kind === 'segment' && e.size === '75A').map((e) => e.id);
    d = deleteElements(d, ids).doc;
    const gone = computeOrder(d).find((r) => r.size === '75A')!;
    expect(gone).toMatchObject({ kind: '直管', material: 'VP', drawingQty: null, orderQty: null, override: 2, note: 'あとで', finalQty: 2, missing: true });
    expect(computeOrder(d).at(-1)!.key).toBe(gone.key); // 図面に無い行は最後
    d = removeOrderOverride(d, gone.key);
    expect(computeOrder(d).some((r) => r.size === '75A')).toBe(false);
  });

  test('行の印は品名・管径・材質・単位から決まり、描き直しても変わらない', () => {
    const a = pipeRow(drain(createDocument('a'), '50A', 9000), '50A');
    const b = pipeRow(drain(createDocument('b'), '50A', 3000, 500), '50A');
    expect(a.key).toBe(b.key);
    expect(rowKey({ kind: '直管', size: '50A', material: 'VP', unit: 'm' })).toBe(a.key);
    expect(rowKey({ kind: '直管', size: '50A', material: 'VP', unit: 'm²' })).not.toBe(a.key); // ダクトの面積の行など、単位が違えば別の行
  });

  test('手直しの数はマイナス・数字以外を断る', () => {
    const d = drain(createDocument('a'), '50A', 9000);
    expect(() => setOrderOverride(d, pipeRow(d, '50A'), { qty: -1 })).toThrow();
    expect(() => setOrderOverride(d, pipeRow(d, '50A'), { qty: Number.POSITIVE_INFINITY })).toThrow();
  });

  test('元の図面には手を付けない', () => {
    const d = drain(createDocument('a'), '50A', 9000);
    const text = serializeDocument(d);
    setOrderOverride(d, pipeRow(d, '50A'), { qty: 5 });
    setOrderAllowance(d, null, 10);
    setStockLength(d, 'VP', 5500);
    expect(serializeDocument(d)).toBe(text);
  });

  test('いつもの編集の道（履歴）を通すと、元に戻す・やり直しができる', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    const h = new History(d);
    h.push('発注数を直す', setOrderOverride(d, pipeRow(d, '50A'), { qty: 7 }));
    d = h.current;
    expect(pipeRow(d, '50A').finalQty).toBe(7);
    h.undo();
    expect(pipeRow(h.current, '50A').finalQty).toBe(3);
    h.redo();
    expect(pipeRow(h.current, '50A').finalQty).toBe(7);
  });
});

describe('.cadmix への保存', () => {
  test('設定と手直しは保存して開き直しても同じ（formatVersion は 2 のまま）', () => {
    let d = drain(createDocument('a'), '50A', 9000);
    d = setOrderAllowance(d, null, 10);
    d = setOrderAllowance(d, 'VP', 5);
    d = setStockLength(d, 'VP', 5500);
    d = setOrderOverride(d, pipeRow(d, '50A'), { qty: 4, note: 'メモ "引用" , カンマ' });
    const back = parseDocument(serializeDocument(d));
    expect(back.formatVersion).toBe(2);
    expect(back.order).toEqual(d.order);
    expect(computeOrder(back)).toEqual(computeOrder(d));
  });

  test('発注の設定が無い古いファイルはそのまま開け、order の項目も足さない', () => {
    const d = drain(createDocument('a'), '50A', 9000);
    const text = serializeDocument(d);
    expect(text).not.toContain('"order"');
    const back = parseDocument(text);
    expect(back.order).toBeUndefined();
    expect(pipeRow(back, '50A').finalQty).toBe(3);
  });

  test('手で書きかえておかしくなった発注の設定は、理由つきで断る', () => {
    const d = drain(createDocument('a'), '50A', 9000);
    const bad = (order: unknown) => validateDocument({ ...d, order } as CadmixDocument);
    expect(bad({})).toEqual([]);
    expect(bad('x').length).toBeGreaterThan(0);
    expect(bad({ allowance: 'x' }).length).toBeGreaterThan(0);
    expect(bad({ allowance: 200 }).length).toBeGreaterThan(0);
    expect(bad({ allowanceByMaterial: { VP: -5 } }).length).toBeGreaterThan(0);
    expect(bad({ stockLength: { VP: 'x' } }).length).toBeGreaterThan(0);
    expect(bad({ overrides: [{ kind: '直管', size: '50A', material: 'VP', unit: 'm', qty: -1 }] }).length).toBeGreaterThan(0);
    expect(bad({ overrides: [{ kind: '直管', size: '50A', material: 'VP' }] }).length).toBeGreaterThan(0);
    const one = { kind: '直管', size: '50A', material: 'VP', unit: 'm', qty: 1 };
    expect(bad({ overrides: [one, { ...one, qty: 2 }] }).length).toBeGreaterThan(0); // 同じ行が2つ
    expect(bad({ overrides: [{ ...one, note: 1 }] }).length).toBeGreaterThan(0);
    expect(() => parseDocument(serializeDocument({ ...d, order: { allowance: -3 } } as CadmixDocument))).toThrow(/発注/);
  });
});

describe('発注用の材料表の書き出し', () => {
  const sample = () => {
    let d = drain(createDocument('発注の現場'), '50A', 9000);
    d = elbow(d, 3000);
    d = setOrderAllowance(d, null, 10);
    return setOrderOverride(d, pipeRow(d, '50A'), { qty: 5, note: 'メモ "予備", 2本' });
  };

  test('CSV：見出し・定尺の本数・手直し・メモ（カンマと引用符は囲む）', () => {
    const csv = orderCsv(computeOrder(sample()));
    expect(csv.startsWith('\uFEFF品名,管径,材質,図面の数,単位,割り増し(%),定尺(mm),定尺の本数,発注の数,発注の単位,手直しの数,発注数,メモ,図面に無い\r\n')).toBe(true);
    expect(csv).toContain('直管,50A,VP,9,m,10,4000,3,3,本,5,5,"メモ ""予備"", 2本",\r\n');
    expect(csv).toContain('エルボ 90°,75A,VP,1,個,0,,,1,個,,1,,\r\n');
  });

  test.skipIf(!hasOpenpyxl)('Excel：openpyxl で開け、シート「発注用」に同じ行が入る', () => {
    const r = readBack(orderXlsx(sample()));
    expect(r.warnings).toEqual([]);
    expect(r.sheets).toEqual(['発注用']);
    const rows = r.rows['発注用'];
    expect(rows[0]).toEqual(['物件名', '発注の現場']);
    expect(rows[2][0]).toBe('品名');
    expect(rows.find((x: unknown[]) => x[0] === '直管')).toEqual(['直管', '50A', 'VP', 9, 'm', 10, 4000, 3, 3, '本', 5, 5, 'メモ "予備", 2本']); // 行の最後の空のセルは読み戻しで消える
  });
});
