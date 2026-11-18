export const DEFAULTS = {
  enabled: true,
  minutes: [30],
  silent: false,
  quietEnabled: false,
  quietFrom: 23,
  quietTo: 7,
  skipWhenIdle: true,
  message: '',
  history: [],
};

export const CONFIG_KEYS = [
  'enabled',
  'minutes',
  'silent',
  'quietEnabled',
  'quietFrom',
  'quietTo',
  'skipWhenIdle',
  'message',
];

/* 只有这些字段会改变下一次提醒时间；其余设置到触发时再读即可。 */
export const SCHEDULE_KEYS = ['enabled', 'minutes', 'quietEnabled', 'quietFrom', 'quietTo'];

export function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 把任意输入整理成 0–59 的唯一、升序分钟数组 */
export function normalizeMinutes(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  for (const item of list) {
    const parsed = Number.parseInt(item, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 59) seen.add(parsed);
  }
  return [...seen].sort((a, b) => a - b);
}

export function formatClock(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function inQuietHours(date, config) {
  if (!config.quietEnabled) return false;
  const from = Number(config.quietFrom);
  const to = Number(config.quietTo);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return false;
  const hour = date.getHours();
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

function atMinute(date, hour, minute) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0);
}

/**
 * 下一次应该响铃的时间戳（毫秒）。没有选择任何分钟时返回 null。
 */
export function nextOccurrence(fromMs, config) {
  const minutes = normalizeMinutes(config.minutes);
  if (!minutes.length) return null;

  const base = new Date(fromMs);
  let best = null;

  for (const minute of minutes) {
    let cursor = atMinute(base, base.getHours(), minute);
    if (cursor.getTime() <= fromMs) cursor = atMinute(base, base.getHours() + 1, minute);

    for (let guard = 0; guard < 24 * 8 && inQuietHours(cursor, config); guard += 1) {
      cursor = atMinute(cursor, cursor.getHours() + 1, minute);
    }
    if (inQuietHours(cursor, config)) continue;

    const stamp = cursor.getTime();
    if (best === null || stamp < best) best = stamp;
  }

  return best;
}

/** 从 fromMs 开始，依次取 count 个即将触发的时间点 */
export function upcomingOccurrences(fromMs, config, count = 3) {
  const result = [];
  let cursor = fromMs;
  for (let i = 0; i < count; i += 1) {
    const next = nextOccurrence(cursor, config);
    if (next === null) break;
    result.push(next);
    cursor = next;
  }
  return result;
}

export function describeRule(config) {
  const minutes = normalizeMinutes(config.minutes);
  if (!minutes.length) return '还没有选择时间点';

  const compact = minutes.map((m) => `:${pad2(m)}`).join(' ');
  const from = Number(config.quietFrom);
  const to = Number(config.quietTo);
  const quietActive =
    config.quietEnabled && Number.isFinite(from) && Number.isFinite(to) && from !== to;

  const phrase =
    minutes.length <= 6
      ? `每小时 ${compact} 提醒`
      : `每小时共 ${minutes.length} 个时间点提醒`;

  if (!quietActive) return `${phrase}一次`;
  return `${phrase}，${pad2(from)}:00–${pad2(to)}:00 免打扰`;
}

export function humanizeDelay(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分后`;
  if (minutes > 0) return `${minutes} 分 ${pad2(seconds)} 秒后`;
  return `${seconds} 秒后`;
}
