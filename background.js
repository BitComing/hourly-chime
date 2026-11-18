import {
  CONFIG_KEYS,
  DEFAULTS,
  SCHEDULE_KEYS,
  formatClock,
  inQuietHours,
  normalizeMinutes,
  nextOccurrence,
} from './shared.js';
import { ICON_PATHS, ICON_SIZES, drawCountIcon } from './icon-badge.js';

const ALARM_NAME = 'hourly-chime:next';
const HISTORY_LIMIT = 80;
const MAX_LATE_MS = 3 * 60 * 1000;
const UNREAD_LIMIT = 999;
const BADGE_COLOR = '#e5483d';
const DEFAULT_BODY = '到点了，抬头看看远处，活动一下。';
/* 连续多久没有键鼠输入就按“人不在/已息屏”处理 */
const IDLE_SECONDS = 5 * 60;
const CONFIG_STORAGE_KEYS = [...CONFIG_KEYS, 'minute'];

async function readConfig() {
  const raw = (await chrome.storage.local.get(CONFIG_STORAGE_KEYS)) ?? {};
  const minutes = Array.isArray(raw.minutes)
    ? normalizeMinutes(raw.minutes)
    : raw.minute === undefined
      ? DEFAULTS.minutes
      : normalizeMinutes([raw.minute]);
  return { ...DEFAULTS, ...raw, minutes };
}

/* 浏览器拿不到显示器开关状态，chrome.idle 的 locked / idle 是最接近的信号：
   锁屏，或连续 5 分钟没有键鼠输入（通常此时显示器已经息屏）。 */
function queryIdleState(seconds) {
  return new Promise((resolve) => {
    try {
      chrome.idle.queryState(seconds, (state) => {
        const error = chrome.runtime.lastError;
        if (error) {
          console.warn('[hourly-chime] 读取系统空闲状态失败', error.message);
          resolve(null);
        } else {
          resolve(state);
        }
      });
    } catch (error) {
      console.warn('[hourly-chime] 当前浏览器无法检测息屏状态', error);
      resolve(null);
    }
  });
}

async function screenIsOff() {
  if (!chrome.idle?.queryState) return false;
  const state = await queryIdleState(IDLE_SECONDS);
  return state === 'idle' || state === 'locked';
}

let queue = Promise.resolve();

function scheduleSoon() {
  queue = queue.then(schedule).catch((error) => {
    console.error('[hourly-chime] 重新排程失败', error);
    return null;
  });
  return queue;
}

async function schedule() {
  const config = await readConfig();
  const when =
    config.enabled && config.minutes.length ? nextOccurrence(Date.now(), config) : null;

  /* 下一次时间没变时不要反复 clear/create，省掉一次无意义的 IPC 和图标刷新。 */
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (when === null) {
    if (existing) await chrome.alarms.clear(ALARM_NAME);
  } else if (!existing || existing.scheduledTime !== when) {
    if (existing) await chrome.alarms.clear(ALARM_NAME);
    await chrome.alarms.create(ALARM_NAME, { when });
  }

  await refreshAction(config, when);
  return when;
}

async function record(entry) {
  const { history = [] } = await chrome.storage.local.get({ history: [] });
  await chrome.storage.local.set({ history: [entry, ...history].slice(0, HISTORY_LIMIT) });
}

async function readUnread() {
  const { unread = 0 } = await chrome.storage.local.get({ unread: 0 });
  return Number(unread) || 0;
}

let actionPaintQueue = Promise.resolve();

function queueActionPaint(paint) {
  actionPaintQueue = actionPaintQueue.then(paint).catch((error) => {
    console.error('[hourly-chime] 更新图标失败', error);
  });
  return actionPaintQueue;
}

/* 自绘失败时退回原图标 + 浏览器原生角标，至少还能看到次数。 */
async function setNativeBadge(count) {
  const text = count <= 0 ? '' : count > 99 ? '99+' : String(count);
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  if (chrome.action.setBadgeTextColor) {
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }
  await chrome.action.setBadgeText({ text });
}

let paintedCount = null;
let paintedTitle = '';

async function paintAction(config, nextMs, count) {
  const value = Math.max(0, Number(count) || 0);

  /* 次数没变就跳过 4 个尺寸的重绘和 setIcon IPC，只更新可能变化的标题。 */
  if (value !== paintedCount) {
    try {
      if (value > 0) {
        const imageData = {};
        for (const size of ICON_SIZES) {
          imageData[size] = drawCountIcon(size, value);
        }
        await chrome.action.setIcon({ imageData });
        await chrome.action.setBadgeText({ text: '' });
      } else {
        await chrome.action.setBadgeText({ text: '' });
        await chrome.action.setIcon({ path: ICON_PATHS });
      }
      paintedCount = value;
    } catch (error) {
      console.error('[hourly-chime] 绘制次数图标失败，回退到原生角标', error);
      try {
        await chrome.action.setIcon({ path: ICON_PATHS });
        await setNativeBadge(value);
        paintedCount = value;
      } catch (fallbackError) {
        console.error('[hourly-chime] 更新图标失败', fallbackError);
      }
    }
  }

  try {
    const parts = ['整点提醒'];
    if (!config.enabled) parts.push('已暂停');
    else if (nextMs !== null) parts.push(`下次 ${formatClock(new Date(nextMs))}`);
    else parts.push('未设置提醒时间');
    parts.push(`已提醒 ${value} 次`);
    const title = parts.join(' · ');
    if (title !== paintedTitle) {
      await chrome.action.setTitle({ title });
      paintedTitle = title;
    }
  } catch (error) {
    console.error('[hourly-chime] 更新提示文字失败', error);
  }
}

/* 图标内容随排程和计数一起刷新，读操作也放在队列里，避免并发时画回旧值。 */
function refreshAction(knownConfig, knownNextMs) {
  return queueActionPaint(async () => {
    const config = knownConfig ?? (await readConfig());
    const nextMs =
      knownNextMs !== undefined
        ? knownNextMs
        : config.enabled
          ? nextOccurrence(Date.now(), config)
          : null;
    const count = await readUnread();
    await paintAction(config, nextMs, count);
  });
}

async function bumpUnread() {
  const next = Math.min((await readUnread()) + 1, UNREAD_LIMIT);
  await chrome.storage.local.set({ unread: next });
  await refreshAction();
  return next;
}

async function resetUnread() {
  await chrome.storage.local.set({ unread: 0 });
  await refreshAction();
}

function buildNotification(config, slotMs, lateMs) {
  const slot = new Date(slotMs);
  const body = (config.message || '').trim() || DEFAULT_BODY;
  const lateNote = lateMs > 60_000 ? `（延迟 ${Math.round(lateMs / 60_000)} 分钟送达）` : '';

  return {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: `整点提醒 · ${formatClock(slot)}`,
    message: `${body}${lateNote}`,
    contextMessage: 'Hourly Chime',
    priority: 2,
    requireInteraction: true,
    silent: Boolean(config.silent),
    isClickable: true,
    buttons: [{ title: '知道了' }, { title: '全部清除' }],
  };
}

/* 每个时间槽一个独立通知 id：新通知不会替换旧通知，而是逐条叠加。 */
async function showChime(config, slotMs, lateMs = 0) {
  try {
    await chrome.notifications.create(`chime-${slotMs}`, buildNotification(config, slotMs, lateMs));
  } catch (error) {
    console.error('[hourly-chime] 创建通知失败', error);
    return false;
  }
  try {
    await bumpUnread();
  } catch (error) {
    console.error('[hourly-chime] 累计已提醒次数失败', error);
  }
  return true;
}

async function clearAllNotifications() {
  const all = await chrome.notifications.getAll();
  await Promise.all(Object.keys(all ?? {}).map((id) => chrome.notifications.clear(id)));
}

async function handleAlarm(alarm) {
  if (alarm.name !== ALARM_NAME) return;

  const config = await readConfig();
  if (!config.enabled) return;

  const slot = new Date(alarm.scheduledTime);
  if (inQuietHours(slot, config)) return;

  const lateMs = Date.now() - alarm.scheduledTime;
  if (lateMs > MAX_LATE_MS) {
    await record({ at: Date.now(), slot: alarm.scheduledTime, status: 'missed' });
    return;
  }

  /* 息屏时不弹通知、不响铃、不累计次数，醒来后也不补发。 */
  if (config.skipWhenIdle && (await screenIsOff())) {
    await record({ at: Date.now(), slot: alarm.scheduledTime, status: 'skipped-idle' });
    return;
  }

  const shown = await showChime(config, alarm.scheduledTime, lateMs);
  if (shown) await record({ at: Date.now(), slot: alarm.scheduledTime, status: 'fired' });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  try {
    await handleAlarm(alarm);
  } finally {
    await scheduleSoon();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  scheduleSoon();
});

chrome.runtime.onStartup.addListener(() => {
  scheduleSoon();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.unread) refreshAction();
  if (Object.keys(changes).some((key) => SCHEDULE_KEYS.includes(key))) scheduleSoon();
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (buttonIndex === 1) await clearAllNotifications();
  else await chrome.notifications.clear(notificationId);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'test': {
        const config = await readConfig();
        sendResponse({ ok: await showChime(config, Date.now()) });
        break;
      }
      case 'clearAll': {
        await clearAllNotifications();
        sendResponse({ ok: true });
        break;
      }
      case 'clearUnread': {
        await resetUnread();
        sendResponse({ ok: true });
        break;
      }
      case 'reschedule': {
        sendResponse({ next: await scheduleSoon() });
        break;
      }
      case 'status': {
        const config = await readConfig();
        sendResponse({ next: config.enabled ? nextOccurrence(Date.now(), config) : null });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'unknown message' });
    }
  })();
  return true;
});

scheduleSoon();
