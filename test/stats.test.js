import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../public/js/stats.js';

const range = (from) => Array.from({ length: 20 }, (_, i) => from + i);
const draw = (term, from) => ({ term, numbers: range(from), superNumber: null });
// 新到舊：1-20, 1-20, 21-40, 41-60
const draws = [draw(4, 1), draw(3, 1), draw(2, 21), draw(1, 41)];

test('parseDraws 轉換、排序並略過壞資料', () => {
  const item = (drawTerm, from, bullEyeTop) => ({ drawTerm, bullEyeTop, bigShowOrder: range(from).map((n) => String(n).padStart(2, '0')) });
  const out = s.parseDraws({ rtCode: 0, content: { bingoQueryResult: [item(1, 1, '05'), item(2, 61, '－'), { drawTerm: 3, bigShowOrder: ['01'] }] } });
  assert.deepEqual(out.map((d) => [d.term, d.superNumber]), [[2, null], [1, 5]]);
  assert.throws(() => s.parseDraws({ rtCode: 1, content: null }));
});

test('冷熱排行方向正確', () => {
  assert.deepEqual(s.rankByFrequency(draws)[0], { number: 1, count: 2 });
  assert.deepEqual(s.rankByFrequency(draws, 'asc')[0], { number: 61, count: 0 });
});

test('間隔期數', () => {
  const gaps = new Map(s.calcGaps(draws).map((g) => [g.number, g.gap]));
  assert.deepEqual([1, 21, 41, 61].map((n) => gaps.get(n)), [0, 2, 3, 4]);
});

test('連帶號碼', () => {
  const r = s.calcCompanions([1, 2], draws);
  assert.equal(r.matched, 2);
  assert.deepEqual(r.items[0], { number: 3, count: 2 });
  assert.equal(s.calcCompanions([1, 21], draws).matched, 0);
});

test('參考號碼固定 20 個不重複，組合各 3 個，且結果可重現', () => {
  for (const data of [draws, draws.slice(0, 1)]) {
    const { hot, overdue, stable } = s.suggestNumbers(data);
    assert.equal(new Set([...hot, ...overdue, ...stable]).size, 20);
    for (const g of s.suggestGroups(data)) assert.equal(new Set(g.numbers).size, 3);
    assert.deepEqual(s.suggestGroups(data), s.suggestGroups(data));
  }
});

test('對獎：區間與排序', () => {
  assert.deepEqual(s.checkNumbers([1, 21, 22], draws).map((r) => [r.term, r.hits.length]), [[2, 2], [4, 1], [3, 1], [1, 0]]);
  assert.equal(s.checkNumbers([1], draws, 2, 3).length, 2);
});

test('號碼輸入：全形、去重、無效值', () => {
  assert.deepEqual(s.parseNumberInput('５, 12、12 81 abc 0 5x'), { numbers: [5, 12], invalid: ['81', 'abc', '0', '5x'] });
});
