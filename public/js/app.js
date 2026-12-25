import { drawTimeLabel, expectedDraws, nextDrawAt, shiftDate, twDate, twMidnight } from './schedule.js';
import { loadDraws } from './data.js';
import { BONUS_PRIZES, REGULAR_PRIZES, calcOdds, generateGroups, maxGroups } from './play.js';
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
    setBonusPrizes(result.bonusPrizes ?? null);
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

// ── 玩法試算與產號 ───────────────────────────────────────────

const PLAY_KEY = 'bingo:play';
const PRESETS = [
  ['三星四倍十期', { star: 3, multiplier: 4, periods: 10, groups: 1 }],
  ['三星四倍一期十組', { star: 3, multiplier: 4, periods: 1, groups: 10 }],
  ['二星四倍十期', { star: 2, multiplier: 4, periods: 10, groups: 1 }],
  ['四星四倍十期', { star: 4, multiplier: 4, periods: 10, groups: 1 }],
  ['六星四倍十期', { star: 6, multiplier: 4, periods: 10, groups: 1 }],
];
const STAR_NAMES = '一二三四五六七八九十';
const PLAY_FIELDS = { star: 'playStar', multiplier: 'playMultiplier', periods: 'playPeriods', groups: 'playGroups' };
let bonusPrizes = null; // 目前資料日期實際採用的加碼獎金
let prizeModeTouched = false;
let generated = [];

const bonusMode = () => document.querySelector('#prizeMode input:checked').value === 'bonus';
const activePrizes = () => (bonusMode() ? bonusPrizes ?? BONUS_PRIZES : REGULAR_PRIZES);

function setBonusPrizes(prizes) {
  bonusPrizes = prizes;
  // 沒有手動選過，就跟著當日實際獎金
  if (!prizeModeTouched) document.querySelector(`#prizeMode input[value=${prizes ? 'bonus' : 'regular'}]`).checked = true;
  renderPlay();
}

/** 讀取設定；倍數空白或超出範圍時回傳 null */
function readPlay() {
  const play = Object.fromEntries(Object.entries(PLAY_FIELDS).map(([key, id]) => [key, Number($(id).value)]));
  return $('playMultiplier').validity.valid && Number.isInteger(play.multiplier) ? play : null;
}

function writePlay(play) {
  $('playStar').value = play.star;
  fillGroupOptions();
  for (const [key, id] of Object.entries(PLAY_FIELDS)) $(id).value = play[key];
}

function fillGroupOptions() {
  const max = maxGroups(Number($('playStar').value));
  const current = Number($('playGroups').value) || 1;
  $('playGroups').replaceChildren(...Array.from({ length: max }, (_, i) => el('option', { value: i + 1 }, `${i + 1} 組`)));
  $('playGroups').value = Math.min(current, max);
}

function renderPlay() {
  const prizes = activePrizes();
  if (!bonusMode()) $('prizeNote').textContent = bonusPrizes ? `注意：${state.shownDate} 有加碼，實際獎金較高。` : '目前沒有加碼，以一般獎金計算。';
  else if (bonusPrizes) $('prizeNote').textContent = `${state.shownDate} 有加碼，以當日實際獎金計算。`;
  else $('prizeNote').textContent = '目前沒有加碼。以 2026 元宵加碼的獎金試算（1–6 星），下次加碼內容以台灣彩券公告為準。';

  const play = readPlay();
  const rows = PRESETS.map(([name, preset]) => ({ name, preset, odds: calcOdds(preset, prizes) }));
  const columns = ['anyWin', 'breakEven', 'returnRate'];
  const best = columns.map((key) => Math.max(...rows.map((r) => r.odds[key])));
  $('presets').replaceChildren(...rows.map(({ name, preset, odds }) => {
    const btn = el('button', { type: 'button' }, name);
    btn.dataset.preset = name;
    btn.setAttribute('aria-pressed', String(play !== null && Object.keys(preset).every((k) => preset[k] === play[k])));
    return el('tr', {}, el('th', { scope: 'row' }, btn),
      ...columns.map((key, i) => el('td', {}, best[i] - odds[key] < 1e-9 ? el('strong', {}, pct(odds[key])) : pct(odds[key]))));
  }));

  if (!play) {
    $('playCost').textContent = '倍數請填 1–50 的整數。';
    $('playOdds').replaceChildren();
    return;
  }
  const odds = calcOdds(play, prizes);
  $('playCost').replaceChildren(`${playName(play)}，共 `, el('strong', {}, `${odds.cost.toLocaleString()} 元`));
  const top = prizes[play.star][play.star] * play.multiplier;
  const stats = [
    ['至少中一次', pct(odds.anyWin)],
    [`至少一組 ${play.star} 個全中`, odds.jackpot >= 0.001 ? pct(odds.jackpot) : `約 ${Math.round(1 / odds.jackpot).toLocaleString()} 分之 1`],
    ['拿回本金以上', pct(odds.breakEven)],
    ['平均拿回', `${Math.round(odds.expected).toLocaleString()} 元`],
    ['單組全中獎金', `${top.toLocaleString()} 元`],
  ];
  $('playOdds').replaceChildren(...stats.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
}

function playName({ star, multiplier, periods, groups }) {
  return `${STAR_NAMES[star - 1]}星 ${multiplier} 倍 ${periods} 期 ${groups} 組`;
}

function onPlayChange() {
  fillGroupOptions();
  renderPlay();
  $('playResult').hidden = true; // 設定已變更，避免顯示不相符的舊號碼
  try {
    const play = readPlay();
    if (play) localStorage.setItem(PLAY_KEY, JSON.stringify(play));
  } catch { /* 無法儲存時僅保留在本次瀏覽 */ }
}

function generatePlay() {
  const play = readPlay();
  if (!play || state.draws.length === 0) return;
  const basis = $('playBasis').value;
  generated = generateGroups(play, basis, state.draws, state.selected);
  $('playResultTitle').textContent = playName(play);
  $('playGroupsList').replaceChildren(...generated.map((numbers, i) => {
    const btn = el('button', { type: 'button', className: 'btn btn-quiet' }, '看對獎');
    btn.setAttribute('aria-label', `第 ${i + 1} 組看過去對獎結果`);
    btn.addEventListener('click', () => {
      select(numbers);
      document.querySelector('.mine').scrollIntoView();
    });
    return el('li', {}, el('span', { className: 'note' }, `第 ${i + 1} 組`),
      el('span', { className: 'group-balls' }, ...numbers.map((n) => ball(n))), btn);
  }));
  $('playBasisNote').textContent = `依 ${state.shownDate} 到第 ${state.draws[0].term} 期的資料，「${$('playBasis').selectedOptions[0].text}」排序產生。同樣的資料和設定會得到同樣的號碼。`;
  $('copyPlay').textContent = '複製號碼';
  $('playResult').hidden = false;
}

function initPlay() {
  const options = (n, label) => Array.from({ length: n }, (_, i) => el('option', { value: i + 1 }, label(i + 1)));
  $('playStar').append(...options(10, (n) => `${n} 星`));
  $('playPeriods').append(...options(12, (n) => `${n} 期`));
  let play = PRESETS[0][1];
  try {
    const saved = JSON.parse(localStorage.getItem(PLAY_KEY));
    const ok = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
    if (saved && ok(saved.star, 10) && ok(saved.multiplier, 50) && ok(saved.periods, 12) && ok(saved.groups, maxGroups(saved.star))) play = saved;
  } catch { /* 沒有可用的設定就用預設玩法 */ }
  writePlay(play);
  renderPlay();

  $('prizeMode').addEventListener('change', () => { prizeModeTouched = true; renderPlay(); });
  $('playForm').addEventListener('input', onPlayChange);
  $('playForm').addEventListener('submit', (e) => { e.preventDefault(); generatePlay(); });
  $('presets').addEventListener('click', (e) => {
    const name = e.target.closest('button')?.dataset.preset;
    if (!name) return;
    writePlay(PRESETS.find((p) => p[0] === name)[1]);
    onPlayChange();
    generatePlay();
    $('presets').querySelector(`[data-preset="${name}"]`).focus({ preventScroll: true });
  });
  $('copyPlay').addEventListener('click', async () => {
    const text = [$('playResultTitle').textContent, ...generated.map((g, i) => `${i + 1}. ${g.map(pad).join(' ')}`)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      $('copyPlay').textContent = '已複製';
    } catch {
      $('copyPlay').textContent = '無法複製，請手動選取';
    }
  });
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
initPlay();
setInterval(tickCountdown, 1000);
show(state.date);
