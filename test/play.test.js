import test from 'node:test';
import assert from 'node:assert/strict';
import { BONUS_PRIZES, REGULAR_PRIZES, calcOdds, generateGroups, maxGroups, parseBonusPrizes } from '../public/js/play.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const play = (star, periods, groups, multiplier = 1) => ({ star, periods, groups, multiplier });
const draws = Array.from({ length: 60 }, (_, i) => ({ term: 60 - i, numbers: Array.from({ length: 20 }, (_, k) => ((i * 7 + k * 4) % 80) + 1) }));

test('單組單期符合超幾何分布', () => {
  const one = calcOdds(play(1, 1, 1), REGULAR_PRIZES);
  near(one.anyWin, 0.25);
  near(one.returnRate, 0.5);
  const three = calcOdds(play(3, 1, 1), REGULAR_PRIZES);
  near(three.jackpot, (20 * 19 * 18) / (80 * 79 * 78));
  near(three.anyWin, three.jackpot + (3 * 20 * 19 * 60) / (80 * 79 * 78));
});

test('兩組一星不重複：與直接計算一致', () => {
  near(calcOdds(play(1, 1, 2), REGULAR_PRIZES).anyWin, 1 - (60 * 59) / (80 * 79));
});

test('倍數只影響金額，期數互相獨立', () => {
  const a = calcOdds(play(3, 1, 1), REGULAR_PRIZES);
  const b = calcOdds(play(3, 10, 1, 4), REGULAR_PRIZES);
  assert.equal(b.cost, 1000);
  near(b.expected, a.expected * 40, 1e-6);
  near(b.anyWin, 1 - (1 - a.anyWin) ** 10);
  near(b.breakEven, calcOdds(play(3, 10, 1, 1), REGULAR_PRIZES).breakEven);
});

test('所有設定的機率都在合理範圍', () => {
  for (const prizes of [REGULAR_PRIZES, BONUS_PRIZES]) {
    for (let star = 1; star <= 10; star++) {
      const o = calcOdds(play(star, 12, maxGroups(star)), prizes);
      for (const p of [o.anyWin, o.jackpot, o.breakEven]) assert.ok(p >= 0 && p <= 1 + 1e-9, `${star} 星 ${p}`);
      assert.ok(o.breakEven <= o.anyWin + 1e-9 && o.returnRate < 1);
    }
  }
});

test('產號：不重複、可重現、依據有效', () => {
  for (let star = 1; star <= 10; star++) {
    const groups = maxGroups(star);
    for (const basis of ['hot', 'gap', 'mine']) {
      const out = generateGroups({ star, groups }, basis, draws, [80, 79]);
      assert.equal(new Set(out.flat()).size, star * groups);
      assert.deepEqual(out, generateGroups({ star, groups }, basis, draws, [80, 79]));
    }
  }
  assert.deepEqual(generateGroups({ star: 2, groups: 1 }, 'mine', draws, [80, 79]), [[79, 80]]);
});

test('由 API 資料辨識加碼', () => {
  const json = (prizes) => ({ content: { bingoQueryResult: [{ starDetails: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].flatMap((s) => Object.keys(prizes[s]).map(Number).sort((a, b) => b - a).map((h) => ({ dividend: prizes[s][h] }))) }] } });
  assert.equal(parseBonusPrizes(json(REGULAR_PRIZES)), null);
  assert.deepEqual(parseBonusPrizes(json(BONUS_PRIZES)), BONUS_PRIZES);
  assert.equal(parseBonusPrizes({ content: { bingoQueryResult: [] } }), null);
});
