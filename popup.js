import {
  CONFIG_KEYS,
  DEFAULTS,
  describeRule,
  formatClock,
  humanizeDelay,
  nextOccurrence,
  normalizeMinutes,
  pad2,
  upcomingOccurrences,
} from './shared.js';

const byId = (id) => document.getElementById(id);
const STORAGE_KEYS = [...CONFIG_KEYS, 'minute', 'unread', 'history'];

const ui = {
  nowClock: byId('nowClock'),
  enabled: byId('enabled'),
  grid: byId('grid'),
  minuteCount: byId('minuteCount'),
  ruleText: byId('ruleText'),
  nextClock: byId('nextClock'),
  nextCountdown: byId('nextCountdown'),
  upcoming: byId('upcoming'),
  unreadCard: byId('unreadCard'),
  unreadCount: byId('unreadCount'),
  unreadUp: byId('unreadUp'),
  unreadDown: byId('unreadDown'),
  clearUnread: byId('clearUnread'),
  sound: byId('sound'),
  quietEnabled: byId('quietEnabled'),
  quietRange: byId('quietRange'),
  quietFrom: byId('quietFrom'),
  quietTo: byId('quietTo'),
  skipWhenIdle: byId('skipWhenIdle'),
  message: byId('message'),
  test: byId('test'),
  clear: byId('clear'),
  todayCount: byId('todayCount'),
};

let config = { ...DEFAULTS };
let gridCells = [];
let selectedMinutes = new Set();
let ready = false;

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function fillHourSelect(select, selected) {
  const html = [];
  for (let hour = 0; hour < 24; hour += 1) {
    html.push(`<option value="${hour}">${pad2(hour)}:00</option>`);
  }
  select.innerHTML = html.join('');
  select.value = String(selected);
}

function buildGrid() {
  const html = [];
  for (let minute = 0; minute < 60; minute += 1) {
    const label = pad2(minute);
    html.push(
      `<button type="button" class="cell" data-minute="${minute}" aria-pressed="false" title="每小时 ${label} 分">${label}</button>`,
    );
  }
  ui.grid.innerHTML = html.join('');
  gridCells = [...ui.grid.children];
}

function migrate(stored) {
  if (Array.isArray(stored.minutes)) return normalizeMinutes(stored.minutes);
  if (stored.minute !== undefined) return normalizeMinutes([stored.minute]);
  return [...DEFAULTS.minutes];
}

async function load() {
  const stored = (await chrome.storage.local.get(STORAGE_KEYS)) ?? {};
  config = { ...DEFAULTS, ...stored, minutes: migrate(stored) };
  ready = true;
  render();
  renderTodayCount();
}

let writeQueue = Promise.resolve();

function queueWrite(patch) {
  writeQueue = writeQueue.catch(() => {}).then(() => chrome.storage.local.set(patch));
  return writeQueue;
}

function update(patch) {
  if (!ready) return Promise.resolve();
  config = { ...config, ...patch };
  render();
  return queueWrite(patch);
}

function commit(patch) {
  /* 后台监听 storage.onChanged 会重新排程，省掉一次消息唤醒和重复排程。 */
  update(patch).catch((error) => console.error('[hourly-chime] 保存设置失败', error));
}

function toggleMinute(minute) {
  const current = normalizeMinutes(config.minutes);
  const next = current.includes(minute)
    ? current.filter((value) => value !== minute)
    : normalizeMinutes([...current, minute]);
  commit({ minutes: next });
}

function render() {
  ui.enabled.checked = Boolean(config.enabled);
  ui.sound.checked = !config.silent;
  ui.quietEnabled.checked = Boolean(config.quietEnabled);
  ui.quietFrom.value = String(config.quietFrom);
  ui.quietTo.value = String(config.quietTo);
  ui.quietRange.hidden = !config.quietEnabled;
  ui.skipWhenIdle.checked = Boolean(config.skipWhenIdle);
  const message = config.message ?? '';
  if (ui.message.value !== message) ui.message.value = message;
  setText(ui.ruleText, describeRule(config));

  renderSelection();
  document.body.classList.toggle('is-off', !config.enabled);
  renderCountdown();
  renderUnread();
}

/* 只改动前后状态不同的格子，常规选择 1–3 个时间点时不碰其余 57 个按钮。 */
function renderSelection() {
  const selected = new Set(normalizeMinutes(config.minutes));
  for (const minute of selectedMinutes) {
    if (!selected.has(minute)) gridCells[minute]?.setAttribute('aria-pressed', 'false');
  }
  for (const minute of selected) {
    if (!selectedMinutes.has(minute)) gridCells[minute]?.setAttribute('aria-pressed', 'true');
  }
  selectedMinutes = selected;
  setText(ui.minuteCount, `${selected.size} 个`);
}

const UNREAD_LIMIT = 999;

function setUnread(value) {
  if (!ready) return;
  const count = Math.min(UNREAD_LIMIT, Math.max(0, Math.round(Number(value) || 0)));
  if (count === (Number(config.unread) || 0)) return;
  config.unread = count;
  renderUnread();
  queueWrite({ unread: count }).catch((error) => console.error(error));
}

function adjustUnread(delta) {
  setUnread((Number(config.unread) || 0) + delta);
}

function renderUnread() {
  const count = Math.max(0, Number(config.unread) || 0);
  setText(ui.unreadCount, String(count));
  ui.unreadCard.classList.toggle('has-items', count > 0);
  ui.unreadDown.disabled = count <= 0;
  ui.unreadUp.disabled = count >= UNREAD_LIMIT;
  ui.clearUnread.disabled = count <= 0;
}

function renderCountdown() {
  setText(ui.nowClock, `现在 ${formatClock(new Date())}`);

  if (!config.enabled) {
    setText(ui.nextClock, '--:--');
    setText(ui.nextCountdown, '已暂停');
    ui.nextCountdown.classList.toggle('paused', true);
    setText(ui.upcoming, '');
    return;
  }

  const now = Date.now();
  const next = nextOccurrence(now, config);
  if (next === null) {
    setText(ui.nextClock, '--:--');
    setText(ui.nextCountdown, config.minutes.length ? '无可用时段' : '未选择时间');
    ui.nextCountdown.classList.toggle('paused', true);
    setText(ui.upcoming, '');
    return;
  }

  setText(ui.nextClock, formatClock(new Date(next)));
  setText(ui.nextCountdown, humanizeDelay(next - now));
  ui.nextCountdown.classList.toggle('paused', false);

  const later = upcomingOccurrences(next, config, 3).slice(0, 2);
  setText(
    ui.upcoming,
    later.length ? `之后 ${later.map((stamp) => formatClock(new Date(stamp))).join(' · ')}` : '',
  );
}

function renderTodayCount() {
  const today = new Date();
  const key = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
  const fired = (config.history ?? []).filter((entry) => {
    if (entry.status !== 'fired') return false;
    const stamp = new Date(entry.at);
    return `${stamp.getFullYear()}-${stamp.getMonth()}-${stamp.getDate()}` === key;
  });
  setText(ui.todayCount, fired.length ? `今天已提醒 ${fired.length} 次` : '今天还没有提醒');
}

function bindEvents() {
  ui.grid.addEventListener('click', (event) => {
    const cell = event.target.closest?.('.cell');
    if (!cell || !ui.grid.contains(cell)) return;
    toggleMinute(Number(cell.dataset.minute));
  });

  ui.enabled.addEventListener('change', () => commit({ enabled: ui.enabled.checked }));
  ui.sound.addEventListener('change', () => update({ silent: !ui.sound.checked }));
  ui.quietEnabled.addEventListener('change', () => commit({ quietEnabled: ui.quietEnabled.checked }));
  ui.quietFrom.addEventListener('change', () => commit({ quietFrom: Number(ui.quietFrom.value) }));
  ui.quietTo.addEventListener('change', () => commit({ quietTo: Number(ui.quietTo.value) }));
  ui.skipWhenIdle.addEventListener('change', () => update({ skipWhenIdle: ui.skipWhenIdle.checked }));
  ui.message.addEventListener('change', () => update({ message: ui.message.value.trim() }));

  ui.test.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'test' }).catch((error) => console.error(error));
  });

  ui.clear.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'clearAll' }).catch((error) => console.error(error));
  });

  ui.unreadUp.addEventListener('click', () => adjustUnread(1));
  ui.unreadDown.addEventListener('click', () => adjustUnread(-1));

  ui.clearUnread.addEventListener('click', () => setUnread(0));
}

fillHourSelect(ui.quietFrom, DEFAULTS.quietFrom);
fillHourSelect(ui.quietTo, DEFAULTS.quietTo);
buildGrid();
bindEvents();
load().catch((error) => {
  console.error('[hourly-chime] 读取设置失败', error);
  ready = true;
  render();
  renderTodayCount();
});

setInterval(renderCountdown, 1000);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.unread) {
    config.unread = Number(changes.unread.newValue) || 0;
    renderUnread();
  }
  if (changes.history) {
    config.history = changes.history.newValue ?? [];
    renderTodayCount();
  }
});
