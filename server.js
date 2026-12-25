/**
 * 靜態檔案（public/）與開獎資料快取代理。
 *   GET /api/bingo?openDate=YYYY-MM-DD
 * 快取新鮮度規則見 public/js/schedule.js 的 isFresh()。
 */
import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isFresh, twDate, twMidnight } from './public/js/schedule.js';

const API_URL = 'https://api.taiwanlottery.com/TLCAPIWeB/Lottery/BingoResult';
const API_TIMEOUT_MS = 10_000;
const PUBLIC_DIR = path.join(import.meta.dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/** 只保留前端會用到的欄位（單日約 370 KB → 60 KB），結構與上游一致。獎金表整天相同，只留第一筆 */
function slim(json) {
  const list = json?.content?.bingoQueryResult;
  if (json?.rtCode !== 0 || !Array.isArray(list)) throw new Error('上游回應格式異常');
  return {
    rtCode: 0,
    content: {
      totalSize: list.length,
      bingoQueryResult: list.map(({ drawTerm, bigShowOrder, bullEyeTop, starDetails }, i) => ({
        drawTerm, bigShowOrder, bullEyeTop, ...(i === 0 && { starDetails }),
      })),
    },
  };
}

async function fetchUpstream(dateStr, fetchImpl) {
  const url = `${API_URL}?openDate=${dateStr}&pageNum=1&pageSize=500`;
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; BingoAnalyzer/2.0)' },
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`上游 HTTP ${res.status}`);
  return slim(await res.json());
}

export function createServer({
  cacheDir = path.join(import.meta.dirname, 'cache'),
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  const inFlight = new Map();
  const cachePath = (dateStr) => path.join(cacheDir, `v2_${dateStr}.json`);

  async function readCache(dateStr) {
    try {
      return JSON.parse(await readFile(cachePath(dateStr), 'utf8'));
    } catch {
      return null; // 不存在或損毀都視為沒有快取
    }
  }

  async function writeCache(dateStr, entry) {
    try {
      await mkdir(cacheDir, { recursive: true });
      const tmp = `${cachePath(dateStr)}.tmp`;
      await writeFile(tmp, JSON.stringify(entry));
      await rename(tmp, cachePath(dateStr));
    } catch (err) {
      console.error(`[快取] ${dateStr} 寫入失敗：${err.message}`);
    }
  }

  async function load(dateStr) {
    const cached = await readCache(dateStr);
    const count = cached?.body.content.bingoQueryResult.length;
    if (cached && isFresh({ dateStr, fetchedAt: cached.fetchedAt, count }, now())) {
      return { ...cached, source: 'HIT' };
    }
    try {
      const fetchedAt = now();
      const entry = { fetchedAt, body: await fetchUpstream(dateStr, fetchImpl) };
      await writeCache(dateStr, entry);
      return { ...entry, source: 'MISS' };
    } catch (err) {
      console.error(`[上游] ${dateStr} ${err.message}`);
      if (cached) return { ...cached, source: 'STALE' };
      throw err;
    }
  }

  /** 同一日期的並行請求共用一次上游查詢 */
  function loadShared(dateStr) {
    if (!inFlight.has(dateStr)) {
      inFlight.set(dateStr, load(dateStr).finally(() => inFlight.delete(dateStr)));
    }
    return inFlight.get(dateStr);
  }

  function sendJson(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  }

  async function handleApi(url, res) {
    const today = twDate(now());
    const dateStr = url.searchParams.get('openDate') ?? today;
    if (Number.isNaN(twMidnight(dateStr)) || dateStr > today) {
      sendJson(res, 400, { rtCode: 'BAD_DATE', message: 'openDate 必須是今天或更早的 YYYY-MM-DD 日期' });
      return;
    }
    try {
      const { body, fetchedAt, source } = await loadShared(dateStr);
      sendJson(res, 200, body, { 'X-Cache': source, 'X-Fetched-At': String(fetchedAt) });
    } catch {
      sendJson(res, 502, { rtCode: 'UPSTREAM_ERROR', message: '暫時無法取得台灣彩券資料' });
    }
  }

  async function handleStatic(url, res) {
    const pathname = decodeURIComponent(url.pathname);
    const filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
    const type = MIME[path.extname(filePath)];
    if (!type || !filePath.startsWith(PUBLIC_DIR + path.sep)) throw new Error('not found');
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': type === 'image/png' ? 'public, max-age=86400' : 'no-cache' });
    res.end(data);
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const url = URL.parse(req.url, 'http://localhost');
    if (url?.pathname === '/api/bingo') {
      await handleApi(url, res);
      return;
    }
    try {
      if (!url) throw new Error('bad url');
      await handleStatic(url, res);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('找不到頁面');
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8081);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => console.log(`拼狗拼狗已啟動：http://localhost:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections();
    });
  }
}
