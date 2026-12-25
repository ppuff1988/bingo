// 純統計函式。draws 一律為新到舊：[{ term, numbers: number[20], superNumber }]

export const TOTAL_NUMBERS = 80;
export const NUMBERS_PER_DRAW = 20;
export const EXPECTED_PROB = NUMBERS_PER_DRAW / TOTAL_NUMBERS;

const ALL_NUMBERS = Array.from({ length: TOTAL_NUMBERS }, (_, i) => i + 1);
const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= TOTAL_NUMBERS;

/** 將台灣彩券 API 回應轉成 draws；格式不符時丟出錯誤 */
export function parseDraws(json) {
  const list = json?.content?.bingoQueryResult;
  if (json?.rtCode !== 0 || !Array.isArray(list)) throw new Error('開獎資料格式異常');
  const draws = [];
  for (const item of list) {
    const term = Number(item.drawTerm);
    const numbers = [...new Set((item.bigShowOrder ?? []).map(Number))].filter(inRange);
    if (!Number.isInteger(term) || numbers.length !== NUMBERS_PER_DRAW) continue;
    const superNumber = Number(item.bullEyeTop);
    draws.push({
      term,
      numbers: numbers.sort((a, b) => a - b),
      superNumber: numbers.includes(superNumber) ? superNumber : null,
    });
  }
  return draws.sort((a, b) => b.term - a.term);
}

/** 各號碼出現次數，freq[0] 不使用 */
export function calcFrequency(draws) {
  const freq = new Array(TOTAL_NUMBERS + 1).fill(0);
  for (const draw of draws) for (const n of draw.numbers) freq[n]++;
  return freq;
}

export function rankByFrequency(draws, direction = 'desc') {
  const freq = calcFrequency(draws);
  const sign = direction === 'desc' ? -1 : 1;
  return ALL_NUMBERS
    .map((number) => ({ number, count: freq[number] }))
    .sort((a, b) => sign * (a.count - b.count) || a.number - b.number);
}

/** 各號碼已連續幾期未開出，久到近。從未開出者為資料總期數 */
export function calcGaps(draws) {
  return ALL_NUMBERS
    .map((number) => {
      const idx = draws.findIndex((d) => d.numbers.includes(number));
      return { number, gap: idx === -1 ? draws.length : idx };
    })
    .sort((a, b) => b.gap - a.gap || a.number - b.number);
}

/** 與 selected 全部同期開出時，其他號碼的出現次數 */
export function calcCompanions(selected, draws) {
  const together = draws.filter((d) => selected.every((n) => d.numbers.includes(n)));
  const items = rankByFrequency(together).filter((x) => !selected.includes(x.number));
  return { items, matched: together.length, scanned: draws.length };
}

/** 最近 10 期的次數是否高於往前位移 2 期的同寬視窗 */
function hasMomentum(draws, number) {
  if (draws.length < 20) return false;
  const count = (from) => draws.slice(from, from + 10).filter((d) => d.numbers.includes(number)).length;
  return count(0) > count(2);
}

function pick(pool, exclude, count) {
  return pool.map((x) => x.number).filter((n) => !exclude.includes(n)).slice(0, count);
}

/** 20 個參考號碼：熱號 10、久未開出 5、長期偏多 5，互不重複 */
export function suggestNumbers(draws) {
  const hot = pick(rankByFrequency(draws.slice(0, 25)), [], 10);
  const overdue = pick(calcGaps(draws), hot, 5);
  const stable = pick(rankByFrequency(draws.slice(0, 50)), [...hot, ...overdue], 5);
  return { hot, overdue, stable };
}

/** 5 組各 3 個號碼的參考組合 */
export function suggestGroups(draws) {
  const top25 = rankByFrequency(draws.slice(0, 25));
  const hot10 = top25.slice(0, 10);
  const rising = hot10.filter((x) => hasMomentum(draws, x.number));
  const momentum = [...rising, ...top25.filter((x) => !rising.includes(x))];
  const gaps = calcGaps(draws);
  const stable = rankByFrequency(draws.slice(0, 50));

  const g1 = pick(momentum, [], 3);
  const g2 = pick(gaps, [], 3);
  const g3 = pick(stable, [], 3);
  const used = [...g1, ...g2, ...g3];
  const g4 = [];
  for (const pool of [top25, gaps, stable]) g4.push(...pick(pool, [...used, ...g4], 1));
  const g5 = pick(rankByFrequency(draws.slice(0, 10)), [...used, ...g4], 3);

  return [
    { name: '熱號動量', desc: '近 25 期常開，且最近仍在增加', numbers: g1 },
    { name: '久未開出', desc: '目前間隔最長的三個號碼', numbers: g2 },
    { name: '長期偏多', desc: '近 50 期次數最多', numbers: g3 },
    { name: '冷熱混搭', desc: '以上三類各取一個', numbers: g4 },
    { name: '近期黑馬', desc: '近 10 期突出，未列入前四組', numbers: g5 },
  ].map((g) => ({ ...g, numbers: g.numbers.sort((a, b) => a - b) }));
}

/** 期數區間對獎，命中多者在前，同分則新的在前 */
export function checkNumbers(selected, draws, from = -Infinity, to = Infinity) {
  return draws
    .filter((d) => d.term >= from && d.term <= to)
    .map((d) => ({ term: d.term, hits: selected.filter((n) => d.numbers.includes(n)) }))
    .sort((a, b) => b.hits.length - a.hits.length || b.term - a.term);
}

/** 解析使用者輸入，回傳去重後的號碼與無效項目 */
export function parseNumberInput(text) {
  const tokens = text.normalize('NFKC').split(/[\s,、;]+/).filter(Boolean);
  const numbers = new Set();
  const invalid = [];
  for (const t of tokens) {
    if (/^\d{1,2}$/.test(t) && inRange(Number(t))) numbers.add(Number(t));
    else invalid.push(t);
  }
  return { numbers: [...numbers], invalid };
}
