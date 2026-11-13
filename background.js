import {
  CONFIG_KEYS,
  DEFAULTS,
  formatClock,
  inQuietHours,
  normalizeMinutes,
  nextOccurrence,
} from './shared.js';

const ALARM_NAME = 'hourly-chime:next';
const HISTORY_LIMIT = 80;
const MAX_LATE_MS = 3 * 60 * 1000;
const DEFAULT_BODY = '到点了，抬头看看远处，活动一下。';

async function readConfig() {
  const raw = (await chrome.storage.local.get(null)) ?? {};
  const minutes = Array.isArray(raw.minutes)
    ? normalizeMinutes(raw.minutes)
    : raw.minute === undefined
      ? DEFAULTS.minutes
      : normalizeMinutes([raw.minute]);
  return { ...DEFAULTS, ...raw, minutes };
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
  await chrome.alarms.clear(ALARM_NAME);
  const config = await readConfig();
  if (!config.enabled) return null;
  if (!config.minutes.length) return null;

  const when = nextOccurrence(Date.now(), config);
  if (!when) return null;

  await chrome.alarms.create(ALARM_NAME, { when });
  return when;
}

async function record(entry) {
  const { history = [] } = await chrome.storage.local.get({ history: [] });
  await chrome.storage.local.set({ history: [entry, ...history].slice(0, HISTORY_LIMIT) });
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
    return true;
  } catch (error) {
    console.error('[hourly-chime] 创建通知失败', error);
    return false;
  }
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

  const shown = await showChime(config, alarm.scheduledTime, lateMs);
  if (shown) await record({ at: Date.now(), slot: alarm.scheduledTime, status: 'fired' });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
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
  if (Object.keys(changes).some((key) => CONFIG_KEYS.includes(key))) scheduleSoon();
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
