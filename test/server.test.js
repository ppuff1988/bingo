import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from '../server.js';

const at = (s) => Date.parse(`${s}+08:00`);
const upstream = (n) => ({ rtCode: 0, content: { bingoQueryResult: Array.from({ length: n }, (_, i) => ({ drawTerm: i, bigShowOrder: [], bullEyeTop: '01', starDetails: ['big'] })) } });

async function setup(t, { count = 203, time = at('2026-12-26T10:00:00') } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bingo-'));
  const ctx = { calls: 0, count, time, fail: false, root };
  const server = createServer({
    cacheDir: path.join(root, 'cache'),
    now: () => ctx.time,
    fetchImpl: async () => {
      ctx.calls++;
      if (ctx.fail) throw new Error('down');
      return Response.json(upstream(ctx.count));
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  ctx.port = server.address().port;
  ctx.get = (p) => fetch(`http://127.0.0.1:${ctx.port}${p}`);
  // fetch 會先正規化網址，路徑攻擊需直接送原始請求
  ctx.raw = (target) => new Promise((resolve, reject) => {
    const sock = net.connect(ctx.port, '127.0.0.1', () => sock.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let buf = '';
    sock.on('data', (d) => { buf += d; }).on('end', () => resolve(Number(buf.split(' ')[1]))).on('error', reject);
  });
  t.mock.method(console, 'error', () => {});
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(root, { recursive: true }); });
  return ctx;
}

test('靜態檔只提供 public/，畸形網址不會讓程序當掉', async (t) => {
  const c = await setup(t);
  assert.equal((await c.get('/')).status, 200);
  assert.equal((await c.get('/js/stats.js')).status, 200);
  for (const p of ['/server.js', '/package.json', '/.git/config', '/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/%', '//', '/js', '/%00.png']) {
    assert.equal(await c.raw(p), 404, p);
  }
  assert.equal((await c.get('/')).status, 200);
});

test('日期驗證擋下路徑穿越、未來日期', async (t) => {
  const c = await setup(t);
  await writeFile(path.join(c.root, 'leak.json'), '{"secret":1}');
  for (const d of ['x/../../leak', '2026-02-30', '2026-12-27', '', '2026-12-25&pageSize=1'].map(encodeURIComponent)) {
    assert.equal((await c.get(`/api/bingo?openDate=${d}`)).status, 400, d);
  }
  assert.equal(c.calls, 0);
});

test('歷史日期只查一次上游，並行請求合併，且移除多餘欄位', async (t) => {
  const c = await setup(t);
  const res = await Promise.all([1, 2, 3].map(() => c.get('/api/bingo?openDate=2026-12-25')));
  assert.equal(c.calls, 1);
  assert.equal((await res[0].json()).content.bingoQueryResult[1].starDetails, undefined);
  c.time += 90 * 86400_000;
  assert.equal((await c.get('/api/bingo?openDate=2026-12-25')).headers.get('x-cache'), 'HIT');
  assert.equal(c.calls, 1);
});

test('有新一期才重抓；上游失敗時回傳舊資料', async (t) => {
  const c = await setup(t, { count: 36 }); // 10:00 應有 36 期
  await c.get('/api/bingo');
  c.time = at('2026-12-26T10:04:50');
  assert.equal((await c.get('/api/bingo')).headers.get('x-cache'), 'HIT');
  c.time = at('2026-12-26T10:05:10');
  c.fail = true;
  assert.equal((await c.get('/api/bingo')).headers.get('x-cache'), 'STALE');
  c.fail = false; c.count = 37;
  assert.equal((await c.get('/api/bingo')).headers.get('x-cache'), 'MISS');
});

test('無快取且上游失敗回 502', async (t) => {
  const c = await setup(t);
  c.fail = true;
  assert.equal((await c.get('/api/bingo')).status, 502);
});
