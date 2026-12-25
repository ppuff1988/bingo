// 資料載入：localStorage → /api/bingo（僅 server.js）→ 直連台灣彩券
import { isFresh } from './schedule.js';
import { parseBonusPrizes } from './play.js';
import { parseDraws } from './stats.js';

const PREFIX = 'bingo:v2:';
const KEEP_DAYS = 14;
const UPSTREAM = 'https://api.taiwanlottery.com/TLCAPIWeB/Lottery/BingoResult';
// 正式站是 Cloudflare Pages 純靜態部署，沒有 /api/bingo
const IS_STATIC_HOST = /(^|\.)(sportify\.tw|pages\.dev)$/.test(location.hostname);

function readCache(dateStr) {
  try {
    const entry = JSON.parse(localStorage.getItem(PREFIX + dateStr));
    return Array.isArray(entry?.draws) ? entry : null;
  } catch {
    return null;
  }
}

function writeCache(dateStr, entry) {
  try {
    // 舊版 bingo_* 可能存有不完整的「歷史」資料，一併清掉
    const keys = Object.keys(localStorage);
    keys.filter((k) => /^bingo_(draws|last_fetch)_/.test(k)).forEach((k) => localStorage.removeItem(k));
    keys.filter((k) => k.startsWith(PREFIX)).sort().reverse().slice(KEEP_DAYS)
      .forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(PREFIX + dateStr, JSON.stringify(entry));
  } catch {
    // 無痕模式或容量已滿：不快取，功能不受影響
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { json: await res.json(), fetchedAt: Number(res.headers.get('X-Fetched-At')) || Date.now() };
}

/** @returns {Promise<{draws: object[], bonusPrizes: object|null, fetchedAt: number, stale: boolean}>} */
export async function loadDraws(dateStr, { force = false } = {}) {
  const cached = readCache(dateStr);
  if (!force && cached && isFresh({ dateStr, fetchedAt: cached.fetchedAt, count: cached.draws.length })) {
    return { ...cached, stale: false };
  }
  const urls = [`${UPSTREAM}?openDate=${dateStr}&pageNum=1&pageSize=500`];
  if (!IS_STATIC_HOST) urls.unshift(`api/bingo?openDate=${dateStr}`);
  for (const url of urls) {
    try {
      const { json, fetchedAt } = await fetchJson(url);
      const entry = { draws: parseDraws(json), bonusPrizes: parseBonusPrizes(json), fetchedAt };
      if (entry.draws.length > 0) writeCache(dateStr, entry);
      return { ...entry, stale: false };
    } catch (err) {
      console.warn(`[資料] ${url} 失敗：${err.message}`);
    }
  }
  if (cached) return { ...cached, stale: true };
  throw new Error('無法取得開獎資料');
}
