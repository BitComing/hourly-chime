import {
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

const ui = {
  nowClock: byId('nowClock'),
  enabled: byId('enabled'),
  grid: byId('grid'),
  minuteCount: byId('minuteCount'),
  ruleText: byId('ruleText'),
  nextClock: byId('nextClock'),
  nextCountdown: byId('nextCountdown'),
  upcoming: byId('upcoming'),
  sound: byId('sound'),
  quietEnabled: byId('quietEnabled'),
  quietRange: byId('quietRange'),
  quietFrom: byId('quietFrom'),
  quietTo: byId('quietTo'),
  message: byId('message'),
  test: byId('test'),
  clear: byId('clear'),
  todayCount: byId('todayCount'),
};

let config = { ...DEFAULTS };

function fillHourSelect(select, selected) {
  select.textContent = '';
  for (let hour = 0; hour < 24; hour += 1) {
    const option = document.createElement('option');
    option.value = String(hour);
    option.textContent = `${pad2(hour)}:00`;
    select.append(option);
  }
  select.value = String(selected);
}

function buildGrid() {
  ui.grid.textContent = '';
  for (let minute = 0; minute < 60; minute += 1) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.dataset.minute = String(minute);
    cell.textContent = pad2(minute);
    cell.setAttribute('aria-pressed', 'false');
    cell.title = `每小时 ${pad2(minute)} 分`;
    cell.addEventListener('click', () => toggleMinute(minute));
    ui.grid.append(cell);
  }
}

function migrate(stored) {
  if (Array.isArray(stored.minutes)) return normalizeMinutes(stored.minutes);
  if (stored.minute !== undefined) return normalizeMinutes([stored.minute]);
  return [...DEFAULTS.minutes];
}

async function load() {
  const stored = (await chrome.storage.local.get(null)) ?? {};
  config = { ...DEFAULTS, ...stored, minutes: migrate(stored) };
  render();
}

async function update(patch) {
  config = { ...config, ...patch };
  await chrome.storage.local.set(patch);
  render();
}

function commit(patch) {
  update(patch);
  chrome.runtime.sendMessage({ type: 'reschedule' }).catch(() => {});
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
  ui.message.value = config.message ?? '';
  ui.ruleText.textContent = describeRule(config);

  const selected = new Set(config.minutes);
  for (const cell of ui.grid.querySelectorAll('.cell')) {
    cell.setAttribute('aria-pressed', String(selected.has(Number(cell.dataset.minute))));
  }
  ui.minuteCount.textContent = `${selected.size} 个`;

  document.body.classList.toggle('is-off', !config.enabled);
  renderCountdown();
  renderTodayCount();
}

function renderCountdown() {
  ui.nowClock.textContent = `现在 ${formatClock(new Date())}`;

  if (!config.enabled) {
    ui.nextClock.textContent = '--:--';
    ui.nextCountdown.textContent = '已暂停';
    ui.nextCountdown.classList.add('paused');
    ui.upcoming.textContent = '';
    return;
  }

  const now = Date.now();
  const next = nextOccurrence(now, config);
  if (next === null) {
    ui.nextClock.textContent = '--:--';
    ui.nextCountdown.textContent = config.minutes.length ? '无可用时段' : '未选择时间';
    ui.nextCountdown.classList.add('paused');
    ui.upcoming.textContent = '';
    return;
  }

  ui.nextClock.textContent = formatClock(new Date(next));
  ui.nextCountdown.textContent = humanizeDelay(next - now);
  ui.nextCountdown.classList.remove('paused');

  const later = upcomingOccurrences(next, config, 3).slice(0, 2);
  ui.upcoming.textContent = later.length
    ? `之后 ${later.map((stamp) => formatClock(new Date(stamp))).join(' · ')}`
    : '';
}

function renderTodayCount() {
  const today = new Date();
  const key = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
  const fired = (config.history ?? []).filter((entry) => {
    if (entry.status !== 'fired') return false;
    const stamp = new Date(entry.at);
    return `${stamp.getFullYear()}-${stamp.getMonth()}-${stamp.getDate()}` === key;
  });
  ui.todayCount.textContent = fired.length ? `今天已提醒 ${fired.length} 次` : '今天还没有提醒';
}

function bindEvents() {
  ui.enabled.addEventListener('change', () => commit({ enabled: ui.enabled.checked }));
  ui.sound.addEventListener('change', () => update({ silent: !ui.sound.checked }));
  ui.quietEnabled.addEventListener('change', () => commit({ quietEnabled: ui.quietEnabled.checked }));
  ui.quietFrom.addEventListener('change', () => commit({ quietFrom: Number(ui.quietFrom.value) }));
  ui.quietTo.addEventListener('change', () => commit({ quietTo: Number(ui.quietTo.value) }));
  ui.message.addEventListener('change', () => update({ message: ui.message.value.trim() }));

  ui.test.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'test' }).catch((error) => console.error(error));
  });

  ui.clear.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'clearAll' }).catch((error) => console.error(error));
  });
}

fillHourSelect(ui.quietFrom, DEFAULTS.quietFrom);
fillHourSelect(ui.quietTo, DEFAULTS.quietTo);
buildGrid();
bindEvents();
load();

setInterval(renderCountdown, 1000);
