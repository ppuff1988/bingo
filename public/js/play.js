// 基本玩法（1–10 星）的獎金、機率與產號。純函式，無 DOM 相依。
import { NUMBERS_PER_DRAW, TOTAL_NUMBERS, calcGaps, rankByFrequency } from './stats.js';

export const BET_PRICE = 25;
export const MAX_GROUPS = 10;

/** 每注 25 元的獎金：REGULAR_PRIZES[星數][中幾個] */
export const REGULAR_PRIZES = {
  1: { 1: 50 },
  2: { 2: 75, 1: 25 },
  3: { 3: 500, 2: 50 },
  4: { 4: 1000, 3: 100, 2: 25 },
  5: { 5: 7500, 4: 500, 3: 50 },
  6: { 6: 25000, 5: 1000, 4: 200, 3: 25 },
  7: { 7: 80000, 6: 3000, 5: 300, 4: 50, 3: 25 },
  8: { 8: 500000, 7: 20000, 6: 1000, 5: 200, 4: 25, 0: 25 },
  9: { 9: 1000000, 8: 100000, 7: 3000, 6: 500, 5: 100, 4: 25, 0: 25 },
  10: { 10: 5000000, 9: 250000, 8: 25000, 7: 2500, 6: 250, 5: 25, 0: 25 },
};

/** 2025 春節、2026 元宵與端午的加碼獎金（取自台灣彩券 API，三次相同） */
export const BONUS_PRIZES = {
  ...REGULAR_PRIZES,
  1: { 1: 75 },
  2: { 2: 150, 1: 25 },
  3: { 3: 1000, 2: 50 },
  4: { 4: 2000, 3: 150, 2: 25 },
  5: { 5: 10000, 4: 600, 3: 50 },
  6: { 6: 50000, 5: 1200, 4: 200, 3: 25 },
};

// API starDetails 的順序：10 星到 1 星，各星由中最多到最少
const API_ORDER = Object.keys(REGULAR_PRIZES).map(Number).sort((a, b) => b - a)
  .flatMap((star) => Object.keys(REGULAR_PRIZES[star]).map(Number).sort((a, b) => b - a).map((hits) => [star, hits]));

/** 由 API 回應取出當日實際獎金；與一般獎金相同或沒有資料時回傳 null */
export function parseBonusPrizes(json) {
  const details = json?.content?.bingoQueryResult?.find((x) => x.starDetails?.length === API_ORDER.length)?.starDetails;
  if (!details) return null;
  const prizes = {};
  let changed = false;
  for (const [i, [star, hits]] of API_ORDER.entries()) {
    const dividend = Number(details[i].dividend);
    if (!(dividend > 0)) return null;
    (prizes[star] ??= {})[hits] = dividend;
    if (dividend !== REGULAR_PRIZES[star][hits]) changed = true;
  }
  return changed ? prizes : null;
}

export function combinations(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** 各組號碼完全不重複時，最多能排幾組 */
export function maxGroups(star) {
  return Math.min(MAX_GROUPS, Math.floor(TOTAL_NUMBERS / star));
}

/**
 * 單期、groups 組互不重複號碼的總獎金分布（每組 1 倍）。
 * 達到 cap 的獎金合併為 cap，避免狀態膨脹。
 */
function drawDistribution(star, groups, prizes, cap) {
  let states = Array.from({ length: NUMBERS_PER_DRAW + 1 }, () => new Map());
  states[0].set(0, 1);
  for (let g = 0; g < groups; g++) {
    const next = Array.from({ length: NUMBERS_PER_DRAW + 1 }, () => new Map());
    for (const [used, dist] of states.entries()) {
      for (const [won, ways] of dist) {
        for (let hits = 0; hits <= star && used + hits <= NUMBERS_PER_DRAW; hits++) {
          const total = Math.min(cap, won + (prizes[star][hits] ?? 0));
          const target = next[used + hits];
          target.set(total, (target.get(total) ?? 0) + ways * combinations(star, hits));
        }
      }
    }
    states = next;
  }
  const rest = TOTAL_NUMBERS - star * groups;
  const all = combinations(TOTAL_NUMBERS, NUMBERS_PER_DRAW);
  const result = new Map();
  for (const [used, dist] of states.entries()) {
    const fill = combinations(rest, NUMBERS_PER_DRAW - used) / all;
    if (fill === 0) continue;
    for (const [won, ways] of dist) result.set(won, (result.get(won) ?? 0) + ways * fill);
  }
  return result;
}

/**
 * 整張彩券的精確機率（各組號碼互不重複）。倍數同時放大成本與獎金，不影響機率。
 * @returns {{cost, anyWin, jackpot, breakEven, expected, returnRate}}
 */
export function calcOdds({ star, multiplier, periods, groups }, prizes) {
  const unitCost = BET_PRICE * groups * periods;
  const perDraw = drawDistribution(star, groups, prizes, unitCost);

  let total = new Map([[0, 1]]);
  for (let i = 0; i < periods; i++) {
    const next = new Map();
    for (const [a, pa] of total) {
      for (const [b, pb] of perDraw) {
        const sum = Math.min(unitCost, a + b);
        next.set(sum, (next.get(sum) ?? 0) + pa * pb);
      }
    }
    total = next;
  }

  const onlyTop = { [star]: { [star]: 1 } };
  const noJackpot = drawDistribution(star, groups, onlyTop, 1).get(0) ?? 0;
  let perBet = 0;
  for (const [hits, prize] of Object.entries(prizes[star])) {
    const h = Number(hits);
    perBet += prize * combinations(star, h) * combinations(TOTAL_NUMBERS - star, NUMBERS_PER_DRAW - h);
  }
  perBet /= combinations(TOTAL_NUMBERS, NUMBERS_PER_DRAW);

  return {
    cost: unitCost * multiplier,
    anyWin: 1 - (total.get(0) ?? 0),
    jackpot: 1 - noJackpot ** periods,
    breakEven: total.get(unitCost) ?? 0,
    expected: perBet * groups * periods * multiplier,
    returnRate: perBet / BET_PRICE,
  };
}

/** 依指定順序產生互不重複的號碼組；相同資料必得相同結果 */
export function generateGroups({ star, groups }, basis, draws, selected = []) {
  const hot = rankByFrequency(draws.slice(0, 50)).map((x) => x.number);
  const order = {
    hot,
    gap: calcGaps(draws).map((x) => x.number),
    mine: [...new Set([...selected, ...hot])],
  }[basis];
  return Array.from({ length: groups }, (_, i) => order.slice(i * star, (i + 1) * star).sort((a, b) => a - b));
}
