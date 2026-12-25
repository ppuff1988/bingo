// 開獎時程與快取新鮮度。瀏覽器與 server.js 共用，請保持無 DOM / Node 相依。

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TW_OFFSET = 8 * 60 * MINUTE; // 台灣固定 UTC+8，無日光節約

const FIRST_DRAW_MIN = 7 * 60 + 5; // 07:05
const LAST_DRAW_MIN = 23 * 60 + 55; // 23:55
const DRAW_INTERVAL_MIN = 5;

export const DRAWS_PER_DAY = (LAST_DRAW_MIN - FIRST_DRAW_MIN) / DRAW_INTERVAL_MIN + 1; // 203

/** 同一天資料兩次向上游查詢的最短間隔 */
export const MIN_REFETCH_MS = 30_000;

/** 台灣日期 YYYY-MM-DD */
export function twDate(now = Date.now()) {
  return new Date(now + TW_OFFSET).toISOString().slice(0, 10);
}

/** 台灣日期當天 00:00 的 epoch ms；格式或日期不合法時回傳 NaN */
export function twMidnight(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return NaN;
  const utc = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 10) !== dateStr) return NaN;
  return utc - TW_OFFSET;
}

export function shiftDate(dateStr, days) {
  return twDate(twMidnight(dateStr) + days * DAY);
}

/** 該日期到 now 為止應已開出的期數 */
export function expectedDraws(dateStr, now = Date.now()) {
  const mins = Math.floor((now - twMidnight(dateStr)) / MINUTE);
  if (mins < FIRST_DRAW_MIN) return 0;
  return Math.min(DRAWS_PER_DAY, Math.floor((mins - FIRST_DRAW_MIN) / DRAW_INTERVAL_MIN) + 1);
}

/** 下一期開獎時間（epoch ms），收盤後為隔日 07:05 */
export function nextDrawAt(now = Date.now()) {
  const today = twDate(now);
  const done = expectedDraws(today, now);
  const midnight = twMidnight(today);
  return done < DRAWS_PER_DAY
    ? midnight + (FIRST_DRAW_MIN + done * DRAW_INTERVAL_MIN) * MINUTE
    : midnight + DAY + FIRST_DRAW_MIN * MINUTE;
}

/** 當日第 index 期（0 起算）的開獎時間 HH:MM；超出範圍回傳空字串 */
export function drawTimeLabel(index) {
  if (!(index >= 0 && index < DRAWS_PER_DAY)) return '';
  const mins = FIRST_DRAW_MIN + index * DRAW_INTERVAL_MIN;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/**
 * 快取是否仍可直接使用。
 * 只有「該日結束之後」抓到的資料才算最終結果；當天抓到的可能只有半天。
 */
export function isFresh({ dateStr, fetchedAt, count }, now = Date.now()) {
  if (now - fetchedAt < MIN_REFETCH_MS) return true;
  const isFinal = fetchedAt >= twMidnight(dateStr) + DAY;
  if (isFinal) return count > 0;
  return count >= expectedDraws(dateStr, now);
}
