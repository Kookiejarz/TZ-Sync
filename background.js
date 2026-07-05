const ALARM_NAME = 'poll';
const DEFAULT_POLL_MINUTES = 10;
const MIN_POLL_MINUTES = 1;
const DEBUGGER_VERSION = '1.3';

const attachedTabs = new Set();


async function getState() {
  const defaults = {
    enabled: false,
    token: '',
    intervalMinutes: DEFAULT_POLL_MINUTES,
    mode: 'auto', // 'auto'(IP 自动检测) | 'manual'(用户手动指定)
    manualTz: null, // 手动模式下用户选定的 IANA 时区
    appliedTz: null,
    detected: null, // { ip, city, country, timezone }
    localTz: null,
    lastUpdated: null,
    lastError: null
  };
  const stored = await chrome.storage.local.get(defaults);
  return { ...defaults, ...stored };
}

async function setState(patch) {
  await chrome.storage.local.set(patch);
}

function normalizeInterval(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < MIN_POLL_MINUTES) return MIN_POLL_MINUTES;
  return n;
}

async function setupAlarm() {
  const state = await getState();
  const minutes = normalizeInterval(state.intervalMinutes);
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: minutes });
}


// attach / sendCommand 的超时（毫秒）。防止某个标签页回调不返回而卡住整个流程。
const OP_TIMEOUT = 1500;

// 判断一个标签页是否可附加 debugger。
function isAttachableUrl(url) {
  if (!url) return false;
  if (!(url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://'))) {
    return false;
  }
  // Chrome 禁止调试网上应用店页面。
  if (
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://chrome.google.com/webstore')
  ) {
    return false;
  }
  return true;
}

function attachTab(tabId) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(false);
      }
    }, OP_TIMEOUT);
    chrome.debugger.attach({ tabId }, DEBUGGER_VERSION, () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (chrome.runtime.lastError) {
        // 已被本扩展或 DevTools 附加、或不可附加 → 交由调用方判断。
        resolve(false);
      } else {
        attachedTabs.add(tabId);
        resolve(true);
      }
    });
  });
}

function sendCommand(tabId, method, params) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(false);
      }
    }, OP_TIMEOUT);
    chrome.debugger.sendCommand({ tabId }, method, params, () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(!chrome.runtime.lastError);
    });
  });
}

async function detachTab(tabId) {
  return new Promise((resolve) => {
    chrome.debugger.detach({ tabId }, () => {
      // 无论成功与否都清理集合。
      void chrome.runtime.lastError;
      attachedTabs.delete(tabId);
      resolve();
    });
  });
}

// 给单个标签页应用时区覆盖。
async function applyTzToTab(tabId, timezoneId) {
  // 已在集合中则可能已附加，仍尝试 attach（幂等，失败忽略）。
  await attachTab(tabId);
  const ok = await sendCommand(tabId, 'Emulation.setTimezoneOverride', { timezoneId });
  return ok;
}

// 给所有可附加标签页应用时区覆盖（并行、带超时，单页失败/超时不影响其他）。
async function applyTzToAllTabs(timezoneId) {
  const tabs = await chrome.tabs.query({});
  const targets = tabs.filter((tab) => tab.id != null && isAttachableUrl(tab.url));
  const results = await Promise.allSettled(
    targets.map((tab) => applyTzToTab(tab.id, timezoneId))
  );
  const ok = results.filter((r) => r.status === 'fulfilled' && r.value).length;
  console.log(`[tz-sync] setTimezoneOverride(${timezoneId}) 应用到 ${ok}/${targets.length} 个标签页`);
  return ok;
}

// 关闭时清理：对已附加标签页 detach，恢复系统时区。
async function detachAllTabs() {
  // 复制一份，因为 detach 会修改集合。
  const ids = Array.from(attachedTabs);
  for (const tabId of ids) {
    try {
      await detachTab(tabId);
    } catch (e) {
      // 忽略
    }
  }
  // 兜底：查询所有标签页也尝试 detach（应对 SW 回收后集合为空的情况）。
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id != null) {
      await detachTab(tab.id);
    }
  }
}


async function fetchIpInfo(token) {
  const url = `https://ipinfo.io/json?token=${encodeURIComponent(token)}`;
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`ipinfo 请求失败: HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (!data || !data.timezone) {
    throw new Error('ipinfo 返回缺少 timezone 字段');
  }
  return data;
}

// 核心：拉取 -> 对比 -> 覆盖。
async function poll() {
  const state = await getState();
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // 无论是否启用都记录本地时区。
  await setState({ localTz });

  // 手动模式：不查 IP（无需 token），直接应用用户选定的时区。
  if (state.mode === 'manual') {
    await setState({ lastError: null, lastUpdated: Date.now() });
    if (!state.enabled) return; // 关闭时不覆盖
    const tz = state.manualTz;
    if (!tz) return;
    const currentTz = state.appliedTz ?? localTz;
    if (tz !== currentTz) {
      await setState({ appliedTz: tz });
    }
    await applyTzToAllTabs(tz);
    return;
  }

  if (!state.token) {
    await setState({ lastError: '未配置 token', lastUpdated: Date.now() });
    return;
  }

  let data;
  try {
    data = await fetchIpInfo(state.token);
  } catch (e) {
    // 失败保留上次状态，仅记录错误。
    await setState({ lastError: String(e.message || e), lastUpdated: Date.now() });
    return;
  }

  const detected = {
    ip: data.ip || null,
    city: data.city || null,
    region: data.region || null,
    country: data.country || null, // ISO2
    timezone: data.timezone || null
  };
  const detectedTz = detected.timezone;

  await setState({ detected, lastError: null, lastUpdated: Date.now() });

  if (!state.enabled) {
    // 未启用，不覆盖。
    return;
  }

  const currentTz = state.appliedTz ?? localTz;

  if (detectedTz && detectedTz !== currentTz) {
    // 先记录“已应用”意图，状态立即变为已同步；再逐个标签页应用（带超时，不阻塞状态）。
    await setState({ appliedTz: detectedTz });
    await applyTzToAllTabs(detectedTz);
  } else if (detectedTz && state.appliedTz === detectedTz) {
    // 已覆盖为该时区，兜底重新应用到可能的新标签页（poll 周期性保证一致）。
    await applyTzToAllTabs(detectedTz);
  }
}


async function onEnabledChanged(enabled) {
  if (enabled) {
    // 打开：立即检测一次。
    await poll();
  } else {
    // 关闭：清 appliedTz，detach 所有标签页恢复系统时区。
    await detachAllTabs();
    await setState({ appliedTz: null });
  }
}


chrome.runtime.onInstalled.addListener(async () => {
  await setupAlarm();
  await poll();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupAlarm();
  await poll();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await poll();
  }
});

// 新建标签页：若已有 appliedTz 且启用，应用覆盖。
chrome.tabs.onCreated.addListener(async (tab) => {
  const state = await getState();
  if (state.enabled && state.appliedTz && tab.id != null && isAttachableUrl(tab.url)) {
    try {
      await applyTzToTab(tab.id, state.appliedTz);
    } catch (e) {
      // 忽略
    }
  }
});

// 标签页加载完成：重新应用（刷新/导航后需要重新覆盖）。
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const state = await getState();
  if (state.enabled && state.appliedTz && isAttachableUrl(tab.url)) {
    try {
      await applyTzToTab(tabId, state.appliedTz);
    } catch (e) {
      // 忽略
    }
  }
});

// 标签页关闭：从集合移除。
chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
});

// 调试会话被外部终止（如用户点"取消"）：从集合移除。
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) {
    attachedTabs.delete(source.tabId);
  }
});


chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'poll-now') {
      await poll();
      sendResponse({ ok: true });
    } else if (msg.type === 'set-enabled') {
      await setState({ enabled: msg.enabled });
      await onEnabledChanged(msg.enabled);
      sendResponse({ ok: true });
    } else if (msg.type === 'set-mode') {
      // 切换 auto/manual；manual 时附带选定的时区。
      const patch = { mode: msg.mode === 'manual' ? 'manual' : 'auto' };
      if (patch.mode === 'manual') patch.manualTz = msg.tz || null;
      await setState(patch);
      // 立即生效：重新走一遍 poll（内部按 mode 分支）。
      await poll();
      sendResponse({ ok: true });
    } else if (msg.type === 'set-token') {
      await setState({ token: msg.token });
      sendResponse({ ok: true });
    } else if (msg.type === 'set-interval') {
      const minutes = normalizeInterval(msg.minutes);
      await setState({ intervalMinutes: minutes });
      await setupAlarm();
      sendResponse({ ok: true, minutes });
    } else {
      sendResponse({ ok: false, error: 'unknown message' });
    }
  })();
  return true; // 异步响应
});
