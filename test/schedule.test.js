import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAWS_PER_DAY, drawTimeLabel, expectedDraws, isFresh, nextDrawAt, shiftDate, twDate, twMidnight } from '../public/js/schedule.js';

const at = (s) => Date.parse(`${s}+08:00`);
const D = '2026-12-25';

test('台灣日期與執行環境時區無關', () => {
  assert.equal(twDate(at('2026-12-25T00:00:00')), D);
  assert.equal(twDate(at('2026-12-25T23:59:59')), D);
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
});

test('不合法日期回傳 NaN', () => {
  for (const bad of ['2026-02-30', '2026-13-01', 'x/../../leak', '', '2026-1-1']) assert.ok(Number.isNaN(twMidnight(bad)), bad);
});

test('應開期數與開獎時間', () => {
  assert.equal(DRAWS_PER_DAY, 203);
  assert.equal(expectedDraws(D, at('2026-12-25T07:04:59')), 0);
  assert.equal(expectedDraws(D, at('2026-12-25T07:05:00')), 1);
  assert.equal(expectedDraws(D, at('2026-12-25T23:59:00')), 203);
  assert.equal(drawTimeLabel(0), '07:05');
  assert.equal(drawTimeLabel(202), '23:55');
  assert.equal(drawTimeLabel(203), '');
});

test('下一期時間跨日', () => {
  assert.equal(nextDrawAt(at('2026-12-25T03:00:00')), at('2026-12-25T07:05:00'));
  assert.equal(nextDrawAt(at('2026-12-25T12:05:00')), at('2026-12-25T12:10:00'));
  assert.equal(nextDrawAt(at('2026-12-25T23:56:00')), at('2026-12-26T07:05:00'));
});

test('當天中午抓的快取，隔天不可視為完整', () => {
  const half = { dateStr: D, fetchedAt: at('2026-12-25T14:00:00'), count: 84 };
  assert.equal(isFresh(half, at('2026-12-25T14:04:00')), true);
  assert.equal(isFresh(half, at('2026-12-25T14:05:30')), false);
  assert.equal(isFresh(half, at('2026-12-26T09:00:00')), false);
});

test('最後一期在收盤後仍會補抓，結束後抓到的則永久有效', () => {
  const missingLast = { dateStr: D, fetchedAt: at('2026-12-25T23:54:00'), count: 202 };
  assert.equal(isFresh(missingLast, at('2026-12-25T23:57:00')), false);
  const final = { dateStr: D, fetchedAt: at('2026-12-26T00:01:00'), count: 203 };
  assert.equal(isFresh(final, at('2027-06-01T00:00:00')), true);
  assert.equal(isFresh({ ...final, count: 0 }, at('2026-12-26T01:00:00')), false);
});
