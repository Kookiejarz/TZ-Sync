const ALARM_NAME = 'poll';
const DEFAULT_POLL_MINUTES = 10;
const MIN_POLL_MINUTES = 1;
const DEBUGGER_VERSION = '1.3';

// navigator.languages 覆盖目标（Accept-Language 格式，解析后即为语言数组）。空串=不覆盖。
const OVERRIDE_ACCEPT_LANGUAGE = 'en-US,en';
// 浏览器真实 UA；覆盖语言时原样回传，避免顺带改掉 UA。
const BROWSER_UA = (typeof navigator !== 'undefined' && navigator.userAgent) || '';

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
    // 站点规则：针对指定域名用指定检测服务，单独覆盖该域名标签页的时区。
    // 每项: { domain, source('ipinfo'|'ipme'|'ip2location'), detectedIp, detectedTz, lastError, lastUpdated }
    siteRules: [],
    ip2locationKey: '', // ip2location.io 可选 key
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

// 把 navigator.languages 覆盖为英文。setUserAgentOverride 的 userAgent 为必填，
// 原样回传真实 UA 以"只改语言不改 UA"。BROWSER_UA 为空则跳过（无法安全设置）。
async function applyLangToTab(tabId) {
  if (!OVERRIDE_ACCEPT_LANGUAGE || !BROWSER_UA) return true;
  return sendCommand(tabId, 'Emulation.setUserAgentOverride', {
    userAgent: BROWSER_UA,
    acceptLanguage: OVERRIDE_ACCEPT_LANGUAGE
  });
}

// 给单个标签页应用覆盖：时区（timezoneId 为空则跳过）+ 语言（navigator.languages→英文）。
async function applyOverridesToTab(tabId, timezoneId) {
  // 已在集合中则可能已附加，仍尝试 attach（幂等，失败忽略）。
  await attachTab(tabId);
  let ok = true;
  if (timezoneId) {
    ok = await sendCommand(tabId, 'Emulation.setTimezoneOverride', { timezoneId });
  }
  await applyLangToTab(tabId);
  return ok;
}

// 给所有可附加标签页应用时区覆盖（每标签页按 tzForTab 各自决定时区）。
// 并行、带超时，单页失败/超时不影响其他。
async function applyAllTabs(state) {
  const tabs = await chrome.tabs.query({});
  const targets = tabs.filter((tab) => tab.id != null && isAttachableUrl(tab.url));
  const results = await Promise.allSettled(
    targets.map(async (tab) => {
      // tz 可能为 null（尚未检测到），语言覆盖仍需应用到所有标签页。
      const tz = tzForTab(tab.url, state);
      return applyOverridesToTab(tab.id, tz);
    })
  );
  const ok = results.filter((r) => r.status === 'fulfilled' && r.value).length;
  console.log(`[tz-sync] 覆盖应用到 ${ok}/${targets.length} 个标签页`);
  return ok;
}

// 给单个标签页决定并应用时区；若命中的规则尚未检测过则先检测一次。
async function applyTzForOneTab(tab, state) {
  const rule = matchRule(hostOf(tab.url), state.siteRules);
  if (rule && !rule.detectedTz && !rule.lastError) {
    const updated = await detectRuleTz(rule, state.token, state.ip2locationKey);
    const rules = (state.siteRules || []).map((r) => (r === rule ? updated : r));
    await setState({ siteRules: rules });
    try {
      await applyOverridesToTab(tab.id, updated.detectedTz || null);
    } catch (e) {
      // 忽略
    }
    return;
  }
  // tz 可能为 null；语言覆盖仍需应用。
  const tz = tzForTab(tab.url, state);
  try {
    await applyOverridesToTab(tab.id, tz);
  } catch (e) {
    // 忽略
  }
}

// 关闭时清理：对已附加标签页 detach，恢复系统时区。
// 并行执行：popup 关闭后 SW 可能很快被回收，顺序 await 逐个跑容易被杀在半途，
// 导致部分标签页未 detach、调试横幅残留。并行让所有 detach 尽快同时发出。
async function detachAllTabs() {
  // 已追踪的 + 查询所有标签页（应对 SW 回收后集合为空的情况），去重后并行 detach。
  const tabs = await chrome.tabs.query({});
  const ids = new Set(attachedTabs);
  for (const tab of tabs) {
    if (tab.id != null) ids.add(tab.id);
  }
  await Promise.allSettled(Array.from(ids).map((tabId) => detachTab(tabId)));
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


// ---- 站点规则：按域名用指定服务检测出口时区 ----

// 从文本中挑出第一个"公网"IP（ip.me 对浏览器 UA 返回 HTML，IP 嵌在页面里）。
const IP_RE = /((?:\d{1,3}\.){3}\d{1,3})|((?:[0-9a-f]{1,4}:){2,7}[0-9a-f:]+)/gi;
function firstPublicIp(text) {
  const matches = String(text).match(IP_RE) || [];
  for (const ip of matches) {
    if (
      ip === '0.0.0.0' ||
      ip.startsWith('127.') ||
      ip.startsWith('10.') ||
      ip.startsWith('192.168.') ||
      /^169\.254\./.test(ip) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    ) {
      continue;
    }
    return ip;
  }
  return null;
}

// 用规则选定的服务取"该站点出口 IP"（三种服务都回显调用方 IP）。
// 返回 { ip, tz }；tz 仅 ipinfo 直接给出 IANA，其余为 null 交给第二步解析。
async function fetchExitIp(source, token, ip2Key) {
  if (source === 'ip2location') {
    const url = 'https://api.ip2location.io/' + (ip2Key ? `?key=${encodeURIComponent(ip2Key)}` : '');
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`ip2location HTTP ${resp.status}`);
    const data = await resp.json();
    return { ip: data.ip || null, tz: null };
  }
  if (source === 'ipme') {
    const resp = await fetch('https://ip.me', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`ip.me HTTP ${resp.status}`);
    const txt = await resp.text();
    return { ip: firstPublicIp(txt), tz: null };
  }
  // 默认 ipinfo：/json 同时给出 ip 与 IANA timezone。
  const data = await fetchIpInfo(token);
  return { ip: data.ip || null, tz: data.timezone || null };
}

// 第二步：把明确 IP 交给 ipinfo 解析 IANA 时区（路由无关，走哪条线都不影响结果）。
async function resolveTzByIp(ip, token) {
  const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json` + (token ? `?token=${encodeURIComponent(token)}` : '');
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`ipinfo(${ip}) HTTP ${resp.status}`);
  const data = await resp.json();
  return data.timezone || null;
}

// 检测单条规则的时区；失败仅记录 lastError，保留上次 detectedTz。
async function detectRuleTz(rule, token, ip2Key) {
  try {
    const { ip, tz } = await fetchExitIp(rule.source, token, ip2Key);
    let timezone = tz;
    if (!timezone) {
      if (!ip) throw new Error('未取得出口 IP');
      timezone = await resolveTzByIp(ip, token);
    }
    if (!timezone) throw new Error('无法解析时区');
    return {
      ...rule,
      detectedIp: ip || rule.detectedIp || null,
      detectedTz: timezone,
      lastError: null,
      lastUpdated: Date.now()
    };
  } catch (e) {
    return { ...rule, lastError: String(e.message || e), lastUpdated: Date.now() };
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (e) {
    return '';
  }
}

// host 后缀边界匹配 domain；多条命中取最长 domain（更具体者优先）。
function matchRule(host, rules) {
  if (!host || !Array.isArray(rules)) return null;
  let best = null;
  for (const r of rules) {
    const d = (r.domain || '').toLowerCase();
    if (!d) continue;
    if (host === d || host.endsWith('.' + d)) {
      if (!best || d.length > (best.domain || '').length) best = r;
    }
  }
  return best;
}

// 该标签页应生效的时区：命中站点规则用规则时区，否则用全局。
// 仅在 enabled 时调用；返回 null 表示暂不覆盖。
function tzForTab(url, state) {
  const rule = matchRule(hostOf(url), state.siteRules);
  if (rule) return rule.detectedTz || null;
  if (state.mode === 'manual') return state.manualTz || null;
  return state.appliedTz || null;
}

// 核心：拉取 -> 对比 -> 覆盖。
async function poll() {
  const state = await getState();
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // 无论是否启用都记录本地时区。
  await setState({ localTz });

  if (state.mode === 'manual') {
    // 手动模式：不查 IP，全局时区 = 用户选定的时区。
    await setState({
      lastError: null,
      lastUpdated: Date.now(),
      appliedTz: state.enabled ? (state.manualTz || null) : state.appliedTz
    });
  } else if (!state.token) {
    await setState({ lastError: '未配置 token', lastUpdated: Date.now() });
  } else {
    try {
      const data = await fetchIpInfo(state.token);
      const detected = {
        ip: data.ip || null,
        city: data.city || null,
        region: data.region || null,
        country: data.country || null, // ISO2
        org: data.org || null, // "AS13335 Cloudflare, Inc." — 含 AS 号
        timezone: data.timezone || null
      };
      await setState({ detected, lastError: null, lastUpdated: Date.now() });
      if (state.enabled && detected.timezone) {
        await setState({ appliedTz: detected.timezone });
      }
    } catch (e) {
      // 失败保留上次状态，仅记录错误。
      await setState({ lastError: String(e.message || e), lastUpdated: Date.now() });
    }
  }

  const s2 = await getState();
  if (s2.enabled && Array.isArray(s2.siteRules) && s2.siteRules.length) {
    const updated = await Promise.all(
      s2.siteRules.map((r) => detectRuleTz(r, s2.token, s2.ip2locationKey))
    );
    await setState({ siteRules: updated });
  }

  const fresh = await getState();
  if (fresh.enabled) {
    await applyAllTabs(fresh);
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


// 启动时：enabled 才 poll；否则清理可能残留的调试会话（上次未干净 detach 的横幅）。
async function onServiceWorkerStart() {
  await setupAlarm();
  const state = await getState();
  if (state.enabled) {
    await poll();
  } else {
    await detachAllTabs();
  }
}

chrome.runtime.onInstalled.addListener(onServiceWorkerStart);

chrome.runtime.onStartup.addListener(onServiceWorkerStart);

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await poll();
  }
});

// 新建标签页：按 tzForTab 决定时区（命中未检测的规则则先检测）。
chrome.tabs.onCreated.addListener(async (tab) => {
  if (tab.id == null || !isAttachableUrl(tab.url)) return;
  const state = await getState();
  if (!state.enabled) return;
  await applyTzForOneTab(tab, state);
});

// 标签页加载完成：重新应用（刷新/导航后需要重新覆盖）。
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  if (!isAttachableUrl(tab.url)) return;
  const state = await getState();
  if (!state.enabled) return;
  await applyTzForOneTab(tab, state);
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
    } else if (msg.type === 'set-site-rules') {
      // 整表覆盖保存站点规则；随即检测并应用。
      const rules = Array.isArray(msg.rules) ? msg.rules : [];
      await setState({ siteRules: rules });
      await poll();
      sendResponse({ ok: true });
    } else if (msg.type === 'set-ip2location-key') {
      await setState({ ip2locationKey: msg.key || '' });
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
