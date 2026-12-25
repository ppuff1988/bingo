import { drawTimeLabel, expectedDraws, nextDrawAt, shiftDate, twDate, twMidnight } from './schedule.js';
import { loadDraws } from './data.js';
import {
  EXPECTED_PROB, TOTAL_NUMBERS, calcCompanions, calcFrequency, calcGaps, checkNumbers,
  parseNumberInput, rankByFrequency, suggestGroups, suggestNumbers,
} from './stats.js';

const MAX_SELECTED = 20;
const PUBLISH_DELAY_MS = 20_000; // 開獎後到 API 更新的緩衝
const RETRY_MS = 35_000;
const SELECTED_KEY = 'bingo:selected';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const pct = (x) => `${(x * 100).toFixed(1)}%`;

/** 建立元素；字串子節點一律以純文字插入 */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const state = {
  date: twDate(),
  followToday: true, // 停在「今天」時才自動更新與跨日
  shownDate: '',
  draws: [],
  period: '50',
  selected: loadSelected(),
};
let requestId = 0;
let pollTimer = 0;

function loadSelected() {
  try {
    return parseNumberInput(localStorage.getItem(SELECTED_KEY) ?? '').numbers.slice(0, MAX_SELECTED);
  } catch {
    return [];
  }
}

const scoped = () => (state.period === 'all' ? state.draws : state.draws.slice(0, Number(state.period)));

function timeOf(draw) {
  return drawTimeLabel(draw.term - state.draws.at(-1).term);
}

function ball(n, className = '') {
  return el('span', { className: `ball ${className}` }, pad(n));
}

// ── 載入與排程 ───────────────────────────────────────────────

async function show(date, { force = false } = {}) {
  const id = ++requestId; // 快速切換日期時，只採用最後一次請求
  clearTimeout(pollTimer);
  const today = twDate();
  state.date = date;
  state.followToday = date === today;
  syncDateNav(today);
  document.body.classList.add('loading');
  $('status').textContent = `正在載入 ${date}…`;

  try {
    let shownDate = date;
    let result = await loadDraws(date, { force });
    let note = '';
    if (state.followToday && result.draws.length === 0) {
      shownDate = shiftDate(date, -1);
      result = await loadDraws(shownDate);
      note = '今天還沒有開獎資料，先顯示昨天。';
    }
    if (id !== requestId) return;
    state.shownDate = shownDate;
    state.draws = result.draws;
    const updated = new Date(result.fetchedAt).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });
    $('status').textContent = result.stale
      ? `連線失敗，顯示 ${updated} 取得的 ${shownDate} 資料，可能不是最新。`
      : `${note}${shownDate}，共 ${result.draws.length} 期，${updated} 更新`;
    renderAll();
  } catch (err) {
    if (id !== requestId) return;
    state.draws = [];
    renderAll();
    $('status').textContent = `${err.message}，請檢查網路後重新整理。`;
  } finally {
    if (id === requestId) {
      document.body.classList.remove('loading');
      schedulePoll();
    }
  }
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!state.followToday) return;
  const now = Date.now();
  const next = nextDrawAt(now);
  // 應開的期數還沒到齊（含當日最後一期）時縮短間隔，否則等下一期
  const today = twDate(now);
  const have = state.shownDate === today ? state.draws.length : 0;
  const waiting = have < expectedDraws(today, now);
  pollTimer = setTimeout(() => show(twDate()), waiting ? RETRY_MS : next + PUBLISH_DELAY_MS - now);
}

function hhmm(ms) {
  return new Date(ms + 8 * 3600_000).toISOString().slice(11, 16);
}

function syncDateNav(today = twDate()) {
  $('datePicker').value = state.date;
  $('datePicker').max = today;
  $('nextDay').disabled = state.date >= today;
  $('goToday').disabled = state.date === today;
}

function tickCountdown() {
  if (!state.followToday) {
    $('countdown').textContent = '';
    return;
  }
  const next = nextDrawAt();
  const s = Math.max(0, Math.ceil((next - Date.now()) / 1000));
  const clock = s >= 3600 ? `${Math.floor(s / 3600)} 小時 ${Math.floor((s % 3600) / 60)} 分` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  $('countdown').replaceChildren(`下一期 ${hhmm(next)}，還有 `, el('strong', {}, clock));
}

// ── 畫面 ─────────────────────────────────────────────────────

function renderAll() {
  const has = state.draws.length > 0;
  $('content').hidden = !has;
  $('empty').hidden = has;
  if (!has) return;
  renderLatest();
  renderScoped();
  renderPicks();
  renderCheckRange();
  renderSelection({ typing: document.activeElement === $('numberInput') });
  tickCountdown();
}

function renderLatest() {
  const d = state.draws[0];
  const time = timeOf(d);
  $('latestTitle').replaceChildren(
    el('span', {}, state.shownDate === twDate() ? '最新一期' : `${state.shownDate} 最後一期`),
    ` 第 ${d.term} 期${time ? ` ${time}` : ''}`,
  );
  $('latestBalls').replaceChildren(...d.numbers.map((n) => {
    const isSuper = n === d.superNumber;
    const li = el('li', {}, ball(n, isSuper ? 'super' : ''));
    li.dataset.n = n;
    if (isSuper) li.append(el('span', { className: 'sr-only' }, '超級獎號'));
    return li;
  }));
}

/** 受「統計範圍」控制的區塊 */
function renderScoped() {
  const draws = scoped();
  const wanted = state.period === 'all' ? null : Number(state.period);
  const avg = draws.length * EXPECTED_PROB;
  $('scopeNote').textContent = `${wanted > draws.length ? `目前只有 ${draws.length} 期` : `共 ${draws.length} 期`}，平均每號應開 ${avg.toFixed(1)} 次`;

  const freq = calcFrequency(draws);
  const values = freq.slice(1);
  const min = Math.min(...values);
  const max = Math.max(...values);
  $('legendMin').textContent = `${min} 次`;
  $('legendMax').textContent = `${max} 次`;
  // 只更新既有按鈕，避免重繪時丟失鍵盤焦點
  for (const btn of $('board').children) {
    const n = Number(btn.dataset.n);
    const ratio = max > min ? (freq[n] - min) / (max - min) : 0;
    btn.style.setProperty('--r', `${Math.round(ratio * 100)}%`);
    btn.dataset.tone = ratio > 0.75 ? 'high' : ratio >= 0.5 ? 'mid' : 'low';
    btn.lastChild.textContent = freq[n];
    btn.setAttribute('aria-label', `${n} 號，${freq[n]} 次`);
  }
  readBoard(null);

  const hot = rankByFrequency(draws).slice(0, 10);
  const cold = rankByFrequency(draws, 'asc').slice(0, 10);
  const gaps = calcGaps(state.draws).slice(0, 10);
  const countLabel = (x) => `${x.count} 次`;
  // 冷熱共用同一刻度，長條才能互相比較
  renderBars($('hotRank'), hot, (x) => x.count / max, countLabel);
  renderBars($('coldRank'), cold, (x) => x.count / max, countLabel);
  renderBars($('gapRank'), gaps, (x) => x.gap / (gaps[0].gap || 1), (x) => `${x.gap} 期`);
  $('rankNote').textContent = `前兩欄為近 ${draws.length} 期、使用相同刻度；「最久未開出」以當日全部 ${state.draws.length} 期計算。`;

  renderMatrix(draws);
  renderCompanions();
}

function renderBars(list, items, ratio, label) {
  list.replaceChildren(...items.map((x) => {
    const bar = el('span', { className: 'bar' }, el('i'));
    bar.firstChild.style.width = pct(ratio(x));
    return el('li', {}, ball(x.number), bar, el('span', { className: 'value' }, label(x)));
  }));
}

function buildBoard() {
  for (let n = 1; n <= TOTAL_NUMBERS; n++) {
    const btn = el('button', { type: 'button' }, el('b', {}, String(n)), el('small'));
    btn.dataset.n = n;
    $('board').append(btn);
  }
}

function readBoard(n) {
  if (!n) {
    $('boardReadout').textContent = '數字下方為開出次數，橘色越濃次數越多。';
    return;
  }
  const draws = scoped();
  const count = calcFrequency(draws)[n];
  const { gap } = calcGaps(state.draws).find((g) => g.number === n);
  const last = gap === 0 ? '最新一期有開出' : gap === state.draws.length ? '當日尚未開出' : `已 ${gap} 期未開出`;
  $('boardReadout').textContent = `${n} 號：近 ${draws.length} 期開出 ${count} 次（${pct(count / draws.length)}），${last}`;
}

function renderMatrix(draws) {
  const head = el('tr', {}, el('th', { scope: 'col' }, '期數'));
  for (let n = 1; n <= TOTAL_NUMBERS; n++) {
    const th = el('th', { scope: 'col' }, String(n));
    th.dataset.n = n;
    head.append(th);
  }
  const body = el('tbody');
  for (const d of draws) {
    const hits = new Set(d.numbers);
    const row = el('tr', {}, el('th', { scope: 'row', title: `第 ${d.term} 期` }, timeOf(d) || String(d.term).slice(-4)));
    row.dataset.term = d.term;
    for (let n = 1; n <= TOTAL_NUMBERS; n++) {
      const td = el('td', hits.has(n) ? { className: 'hit', textContent: n } : {});
      td.dataset.n = n;
      row.append(td);
    }
    body.append(row);
  }
  $('matrix').replaceChildren(el('thead', {}, head), body);
  markMatrix();
  readMatrix(null);
}

function markMatrix() {
  for (const cell of $('matrix').querySelectorAll('[data-n]')) {
    cell.classList.toggle('sel', state.selected.includes(Number(cell.dataset.n)));
  }
}

function readMatrix(cell) {
  const row = cell?.closest('tr[data-term]');
  if (!row || !cell.dataset.n) {
    $('matrixReadout').textContent = '每列一期，由新到舊；每欄一個號碼。藍色為我的號碼。';
    return;
  }
  const draw = state.draws.find((d) => d.term === Number(row.dataset.term));
  $('matrixReadout').textContent = `第 ${draw.term} 期 ${timeOf(draw)}，${cell.dataset.n} 號${cell.classList.contains('hit') ? '有' : '未'}開出`;
}

function renderPicks() {
  const { hot, overdue, stable } = suggestNumbers(state.draws);
  const rows = [['近期熱號', '近 25 期次數最多', hot], ['久未開出', '目前間隔最長', overdue], ['長期偏多', '近 50 期次數較多', stable]];
  $('picks').replaceChildren(...rows.flatMap(([name, desc, nums]) => [
    el('dt', {}, name, el('small', {}, desc)),
    el('dd', {}, ...nums.toSorted((a, b) => a - b).map((n) => ball(n))),
  ]));
  $('groups').replaceChildren(...suggestGroups(state.draws).map((g) => {
    const btn = el('button', { type: 'button', className: 'btn btn-quiet' }, '選用');
    btn.setAttribute('aria-label', `選用${g.name}：${g.numbers.join('、')}`);
    btn.addEventListener('click', () => {
      select(g.numbers);
      document.querySelector('.mine').scrollIntoView(); // 直接帶到對獎結果
    });
    return el('li', {},
      el('div', {}, el('strong', {}, g.name), el('small', {}, g.desc)),
      el('div', { className: 'group-balls' }, ...g.numbers.map((n) => ball(n))),
      btn);
  }));
}

// ── 我的號碼 ─────────────────────────────────────────────────

function select(numbers) {
  state.selected = numbers.toSorted((a, b) => a - b);
  $('formError').textContent = '';
  try {
    localStorage.setItem(SELECTED_KEY, state.selected.join(' '));
  } catch { /* 無法儲存時僅保留在本次瀏覽 */ }
  renderSelection();
}

function toggle(n) {
  if (state.selected.includes(n)) select(state.selected.filter((x) => x !== n));
  else if (state.selected.length < MAX_SELECTED) select([...state.selected, n]);
  else $('formError').textContent = `最多 ${MAX_SELECTED} 個號碼，請先取消一個。`;
}

function renderSelection({ typing = false } = {}) {
  const { selected } = state;
  for (const btn of $('board').children) btn.setAttribute('aria-pressed', String(selected.includes(Number(btn.dataset.n))));
  for (const li of $('latestBalls').children) li.firstChild.classList.toggle('sel', selected.includes(Number(li.dataset.n)));
  $('clearMine').hidden = selected.length === 0;
  // 自動更新時不要蓋掉輸入到一半的內容
  if (!typing) $('numberInput').value = selected.join(' ');
  renderCompanions();
  markMatrix();
  renderCheck();
}

function renderCompanions() {
  const { selected } = state;
  const list = $('companions');
  list.replaceChildren();
  if (selected.length === 0) {
    $('companionNote').textContent = '選 1 個以上的號碼，看它們開出時還常出現哪些號碼。';
    return;
  }
  const { items, matched, scanned } = calcCompanions(selected, scoped());
  const subject = selected.length === 1 ? `${selected[0]} 號` : `這 ${selected.length} 個號碼同時`;
  if (matched === 0) {
    $('companionNote').textContent = `近 ${scanned} 期內${subject}沒有開出過。${selected.length > 1 ? '可以減少號碼或放大統計範圍。' : ''}`;
    return;
  }
  $('companionNote').textContent = `近 ${scanned} 期內${subject}開出 ${matched} 期（${pct(matched / scanned)}），其中也開出：`;
  renderBars(list, items.slice(0, 8), (x) => x.count / matched, (x) => `${x.count}/${matched} 期`);
}

// ── 對獎 ─────────────────────────────────────────────────────

function renderCheckRange() {
  const newest = state.draws[0].term;
  const oldest = state.draws.at(-1).term;
  const fill = (select, fallback) => {
    const previous = select.value;
    select.replaceChildren(...state.draws.map((d) => {
      const time = timeOf(d);
      return el('option', { value: d.term }, `${d.term}${time ? `（${time}）` : ''}`);
    }));
    select.value = previous;
    // 沒有手動改過就跟著最新／最早一期
    if (select.selectedIndex === -1 || !select.dataset.touched) select.value = fallback;
  };
  fill($('checkFrom'), oldest);
  fill($('checkTo'), newest);
}

function renderCheck() {
  const { selected } = state;
  const list = $('checkList');
  list.replaceChildren();
  if (selected.length === 0) {
    $('checkSummary').textContent = '在號碼盤點選號碼，這裡會立刻列出每一期中了幾個。';
    return;
  }
  const a = Number($('checkFrom').value);
  const b = Number($('checkTo').value);
  const results = checkNumbers(selected, state.draws, Math.min(a, b), Math.max(a, b));
  const best = results[0].hits.length;
  $('checkSummary').textContent = best === 0
    ? `${results.length} 期內都沒有中。`
    : `${results.length} 期中，最多一期中 ${best} 個，共 ${results.filter((r) => r.hits.length === best).length} 期。`;
  const byTerm = new Map(state.draws.map((d) => [d.term, d]));
  list.append(...results.filter((r) => r.hits.length > 0).map((r) => el('li', {},
    el('strong', {}, `中 ${r.hits.length}`),
    el('span', {}, timeOf(byTerm.get(r.term)), el('small', {}, ` 第 ${r.term} 期`)),
    el('span', { className: 'group-balls' }, ...r.hits.map((n) => ball(n, 'sel'))))));
}

// ── 事件 ─────────────────────────────────────────────────────

$('prevDay').addEventListener('click', () => show(shiftDate(state.date, -1)));
$('nextDay').addEventListener('click', () => show(shiftDate(state.date, 1)));
$('goToday').addEventListener('click', () => show(twDate()));
$('refresh').addEventListener('click', () => show(state.followToday ? twDate() : state.date, { force: true }));
$('datePicker').addEventListener('change', (e) => {
  const date = e.target.value;
  if (!Number.isNaN(twMidnight(date)) && date <= twDate()) show(date);
  else syncDateNav();
});
$('period').addEventListener('change', (e) => {
  state.period = e.target.value;
  renderScoped();
});

$('mineView').addEventListener('change', (e) => {
  $('checkView').hidden = e.target.value !== 'check';
  $('companionView').hidden = e.target.value !== 'companion';
});

const numberOf = (e) => Number(e.target.closest('[data-n]')?.dataset.n) || null;
$('board').addEventListener('click', (e) => { const n = numberOf(e); if (n) toggle(n); });
$('board').addEventListener('pointerover', (e) => readBoard(numberOf(e)));
$('board').addEventListener('focusin', (e) => readBoard(numberOf(e)));
$('board').addEventListener('pointerleave', () => readBoard(null));
$('matrix').addEventListener('pointerover', (e) => readMatrix(e.target.closest('td')));
$('matrix').addEventListener('pointerleave', () => readMatrix(null));

$('clearMine').addEventListener('click', () => select([]));
$('numberForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const { numbers, invalid } = parseNumberInput($('numberInput').value);
  if (invalid.length > 0) $('formError').textContent = `「${invalid.join('、')}」不是 1–80 的號碼。`;
  else if (numbers.length > MAX_SELECTED) $('formError').textContent = `最多 ${MAX_SELECTED} 個號碼，目前輸入了 ${numbers.length} 個。`;
  else select(numbers);
});
for (const id of ['checkFrom', 'checkTo']) {
  $(id).addEventListener('change', (e) => {
    e.target.dataset.touched = '1';
    renderCheck();
  });
}

// iOS Safari 不支援元素全螢幕，改以固定定位鋪滿
const matrixCard = $('matrixCard');
function setExpanded(on) {
  matrixCard.classList.toggle('expanded', on);
  document.body.classList.toggle('no-scroll', on);
  $('fullscreen').textContent = on ? '離開全螢幕' : '全螢幕';
}
$('fullscreen').addEventListener('click', async () => {
  if (matrixCard.classList.contains('expanded')) {
    if (document.fullscreenElement) await document.exitFullscreen();
    setExpanded(false);
    return;
  }
  setExpanded(true);
  try {
    await matrixCard.requestFullscreen();
    await screen.orientation.lock('landscape');
  } catch { /* 不支援全螢幕或鎖定方向時，沿用鋪滿版面 */ }
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setExpanded(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setExpanded(false); });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(pollTimer);
  else if (state.followToday) show(twDate());
});

buildBoard();
setInterval(tickCountdown, 1000);
show(state.date);
