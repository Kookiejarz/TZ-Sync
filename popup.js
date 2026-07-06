// popup 展示逻辑 — 出发牌方向（含中英切换、UX 提示、动画）

const els = {
  theme: document.getElementById('theme'),
  themeText: document.getElementById('themeText'),
  lang: document.getElementById('lang'),
  power: document.getElementById('power'),
  status: document.getElementById('status'),
  statusText: document.getElementById('statusText'),
  fromTz: document.getElementById('fromTz'),
  fromOff: document.getElementById('fromOff'),
  fromFlag: document.getElementById('fromFlag'),
  fromTime: document.getElementById('fromTime'),
  toLeg: document.getElementById('toLeg'),
  toBadge: document.getElementById('toBadge'),
  toTz: document.getElementById('toTz'),
  toOff: document.getElementById('toOff'),
  flag: document.getElementById('flag'),
  toTime: document.getElementById('toTime'),
  picker: document.getElementById('picker'),
  pickerSearch: document.getElementById('pickerSearch'),
  pickerClose: document.getElementById('pickerClose'),
  pickerList: document.getElementById('pickerList'),
  routePath: document.querySelector('.route-path'),
  nowTz: document.getElementById('nowTz'),
  ipLine: document.getElementById('ipLine'),
  hint: document.getElementById('hint'),
  errline: document.getElementById('errline'),
  updated: document.getElementById('updated'),
  pollNow: document.getElementById('pollNow'),
  cfgSummary: document.getElementById('cfgSummary'),
  tokenLabel: document.getElementById('tokenLabel'),
  token: document.getElementById('token'),
  saveToken: document.getElementById('saveToken'),
  intervalLabel: document.getElementById('intervalLabel'),
  interval: document.getElementById('interval'),
  unit: document.getElementById('unit'),
  saveInterval: document.getElementById('saveInterval'),
  rulesLabel: document.getElementById('rulesLabel'),
  rulesList: document.getElementById('rulesList'),
  addRule: document.getElementById('addRule'),
  ip2kLabel: document.getElementById('ip2kLabel'),
  ip2key: document.getElementById('ip2key'),
  saveIp2key: document.getElementById('saveIp2key')
};

const I18N = {
  zh: {
    langBtn: 'EN',
    status: { ok: '已同步', off: '已关闭', wait: '等待', syncing: '切换中', err: '出错' },
    check: '立即检测',
    checking: '检测中…',
    never: '尚未检测',
    updated: (t) => `更新于 ${t}`,
    tried: (t) => `尝试于 ${t}`,
    settings: '设置',
    tokenLabel: 'ipinfo 令牌',
    tokenPh: '粘贴 token',
    intervalLabel: '检测间隔',
    unit: '分钟',
    save: '保存',
    saved: '已保存',
    theme: { system: '跟随系统', light: '亮色', dark: '深色' },
    themeBtn: { system: '自动', light: '亮', dark: '深' },
    themeTitle: (name) => `主题：${name}`,
    powerTitle: '启用 / 禁用自动切换',
    hintToken: '展开下方设置，填入 ipinfo token 后即可检测',
    hintOff: '自动切换已关闭 · 点右上角电源键启用',
    hintSynced: '浏览器网页时区已随你的 IP 同步',
    hintWait: '正在检测你的公网 IP 归属地…',
    hintManual: '手动指定时区中 · 点“TO”可更换或切回自动',
    badgeManual: '手动',
    pickerAuto: '自动检测(IP)',
    pickerPh: '搜索城市 / 时区',
    pickerEmpty: '无匹配结果',
    toTitle: '点击选择时区',
    rulesLabel: '站点规则',
    addRule: '+ 添加规则',
    ruleDel: '删除',
    ruleDomainPh: '域名，如 openai.com',
    ip2kLabel: 'ip2location key',
    ip2kPh: '可选'
  },
  en: {
    langBtn: '中',
    status: { ok: 'SYNCED', off: 'OFF', wait: 'WAIT', syncing: 'SYNCING', err: 'ERROR' },
    check: 'Check now',
    checking: 'checking…',
    never: 'never synced',
    updated: (t) => `updated ${t}`,
    tried: (t) => `tried ${t}`,
    settings: 'settings',
    tokenLabel: 'ipinfo token',
    tokenPh: 'paste token',
    intervalLabel: 'check interval',
    unit: 'min',
    save: 'save',
    saved: 'saved',
    theme: { system: 'System', light: 'Light', dark: 'Dark' },
    themeBtn: { system: 'AUTO', light: 'LIGHT', dark: 'DARK' },
    themeTitle: (name) => `Theme: ${name}`,
    powerTitle: 'Enable / disable auto-switch',
    hintToken: 'Open settings below and add your ipinfo token to start',
    hintOff: 'Auto-switch is off · tap the power button to enable',
    hintSynced: 'Your browser timezone now matches your IP',
    hintWait: 'Detecting your public IP location…',
    hintManual: 'Manual timezone · tap “TO” to change or go auto',
    badgeManual: 'MANUAL',
    pickerAuto: 'Auto (IP)',
    pickerPh: 'search city / zone',
    pickerEmpty: 'no match',
    toTitle: 'Tap to choose a timezone',
    rulesLabel: 'site rules',
    addRule: '+ add rule',
    ruleDel: 'remove',
    ruleDomainPh: 'domain, e.g. openai.com',
    ip2kLabel: 'ip2location key',
    ip2kPh: 'optional'
  }
};

let lang = 'en';
let lastState = {};
let lastDetectedTz = null;
let firstRender = true;
let detectingActive = false;

function t() {
  return I18N[lang];
}

// themePref: 'system' | 'light' | 'dark'（存 storage.theme），默认跟随系统
let themePref = 'system';
const THEME_ORDER = ['system', 'light', 'dark'];
const THEME_ICON = { system: '🖥', light: '☀️', dark: '🌙' };
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

// 把偏好解析为实际主题并写到 body[data-theme]
function applyTheme() {
  const resolved = themePref === 'system' ? (systemDark.matches ? 'dark' : 'light') : themePref;
  document.body.setAttribute('data-theme', resolved);
  els.theme.querySelector('.ico').textContent = THEME_ICON[themePref];
  els.themeText.textContent = t().themeBtn[themePref];
  els.theme.title = t().themeTitle(t().theme[themePref]);
}

// 跟随系统时，系统深浅切换要实时反映
systemDark.addEventListener('change', () => {
  if (themePref === 'system') applyTheme();
});

function offsetLabel(tz) {
  if (!tz) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset'
    }).formatToParts(new Date());
    const v = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    return v.replace('GMT', 'UTC') || 'UTC';
  } catch (e) {
    return '';
  }
}

// 某时区的当前当地时间，12 小时制（如 9:13 PM）
function localTime12(tz) {
  if (!tz) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(new Date());
  } catch (e) {
    return '—';
  }
}

// 手动模式用 manualTz，否则用检测到的时区
function destTzOf(s) {
  if (!s) return null;
  return s.mode === 'manual' ? s.manualTz : (s.detected && s.detected.timezone);
}

// 刷新两地当地时钟（每分钟/渲染时调用）
function tickClocks() {
  els.fromTime.textContent = localTime12(lastState.localTz);
  els.toTime.textContent = localTime12(destTzOf(lastState));
}

// IANA 时区 -> ISO2 国家码（tz-country.js 提供）
function iso2ForTz(tz) {
  if (!tz) return null;
  const map = self.TZ_COUNTRY || {};
  return map[tz] || null;
}

function setFlag(el, iso2) {
  if (iso2) {
    el.src = `https://flagcdn.com/w40/${iso2.toLowerCase()}.png`;
    el.alt = iso2.toUpperCase();
    el.style.display = 'block';
  } else {
    el.style.display = 'none';
  }
}

function fmtUpdated(ts, hasError) {
  if (!ts) return t().never;
  const time = new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return hasError ? t().tried(time) : t().updated(time);
}

// 翻牌格渲染；值变化时逐字翻牌
function setFlaps(el, text) {
  const str = (text || '··').toUpperCase();
  const prev = el.dataset.val || '';
  const changed = prev !== '' && prev !== str;
  el.innerHTML = '';
  [...str].forEach((ch, i) => {
    const cell = document.createElement('span');
    cell.className = 'flap-cell';
    cell.textContent = ch === ' ' ? '\u00A0' : ch;
    if (changed) {
      cell.classList.add('flip');
      cell.style.animationDelay = `${i * 0.035}s`;
    }
    el.appendChild(cell);
  });
  el.dataset.val = str;
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let settleTimer = null;

// 检测进行中：飞机持续扫掠
function setDetecting(on) {
  const p = els.routePath;
  if (!p) return;
  if (on) {
    if (settleTimer) clearTimeout(settleTimer);
    p.classList.remove('settling');
    p.classList.add('detecting');
  } else {
    p.classList.remove('detecting');
  }
}

// 时区自动变化：飞机飞出右侧再从左侧减速飞回中间落位
function settlePlane() {
  const p = els.routePath;
  if (!p) return;
  p.classList.remove('detecting');
  if (reduceMotion()) return;
  p.classList.remove('settling', 'landing');
  void p.offsetWidth; // 重启动画
  p.classList.add('settling');
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => p.classList.remove('settling'), 1300);
}

// 手动检测收尾：直接从左侧减速飞回中间（承接扫掠，避免重复冲出右侧）
function landPlane() {
  const p = els.routePath;
  if (!p) return;
  p.classList.remove('detecting');
  if (reduceMotion()) return;
  p.classList.remove('settling', 'landing');
  void p.offsetWidth; // 重启动画
  p.classList.add('landing');
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => p.classList.remove('landing'), 850);
}

function computeStatus(s) {
  if (s.lastError) return { t: t().status.err, cls: 'err' };
  if (!s.enabled) return { t: t().status.off, cls: 'off' };
  const dest = destTzOf(s);
  if (!dest) return { t: t().status.wait, cls: 'wait' };
  const effective = s.appliedTz || s.localTz;
  if (dest !== effective) return { t: t().status.syncing, cls: 'wait' };
  return { t: t().status.ok, cls: 'ok' };
}

function computeHint(s) {
  if (detectingActive) return t().hintWait; // 正在检测优先提示
  if (s.lastError) return ''; // 错误在 errline 单独显示
  if (s.mode === 'manual') {
    return s.enabled ? t().hintManual : t().hintOff;
  }
  if (!s.token) return t().hintToken;
  if (!s.enabled) return t().hintOff;
  const detected = s.detected && s.detected.timezone;
  if (!detected) return t().hintWait;
  return t().hintSynced;
}

// 应用语言到静态文案
function applyStaticLang() {
  applyTheme(); // 主题按钮文案随语言变化
  els.lang.textContent = t().langBtn;
  els.power.title = t().powerTitle;
  els.cfgSummary.textContent = t().settings;
  els.tokenLabel.textContent = t().tokenLabel;
  els.token.placeholder = t().tokenPh;
  els.intervalLabel.textContent = t().intervalLabel;
  els.unit.textContent = t().unit;
  els.pickerSearch.placeholder = t().pickerPh;
  els.rulesLabel.textContent = t().rulesLabel;
  els.addRule.textContent = t().addRule;
  els.ip2kLabel.textContent = t().ip2kLabel;
  els.ip2key.placeholder = t().ip2kPh;
  if (!els.pollNow.disabled) els.pollNow.textContent = t().check;
  if (els.saveToken.textContent !== '' && els.saveToken.dataset.saved !== '1') {
    els.saveToken.textContent = t().save;
  }
  if (els.saveInterval.dataset.saved !== '1') {
    els.saveInterval.textContent = t().save;
  }
}

function render(state) {
  lastState = state;

  els.power.classList.toggle('on', !!state.enabled);

  const st = computeStatus(state);
  els.status.className = `status ${st.cls}`;
  els.statusText.textContent = st.t;

  // FROM = 系统时区
  const localTz = state.localTz || '—';
  els.fromTz.textContent = localTz;
  setFlaps(els.fromOff, offsetLabel(state.localTz));
  setFlag(els.fromFlag, iso2ForTz(state.localTz));

  // TO = 手动模式用 manualTz，否则用检测到的时区
  const isManual = state.mode === 'manual';
  const d = state.detected;
  const destTz = destTzOf(state);
  els.toTz.textContent = destTz || '—';
  setFlaps(els.toOff, offsetLabel(destTz));
  // 国旗：自动模式优先用 ipinfo 的 country，其余用时区映射
  const toIso = (!isManual && d && d.country) || iso2ForTz(destTz);
  setFlag(els.flag, toIso);

  // 手动模式徽标
  els.toBadge.textContent = isManual ? t().badgeManual : '';
  els.toBadge.classList.toggle('show', isManual);
  els.toLeg.title = t().toTitle;

  // 目的地时区变化时，让飞机落位一趟（检测中由回调统一收尾，避免打断扫掠）
  if (!firstRender && !detectingActive && destTz && destTz !== lastDetectedTz) {
    settlePlane();
  }
  lastDetectedTz = destTz;

  // NOW = 当前生效的浏览器时区
  els.nowTz.textContent = state.appliedTz || state.localTz || '—';

  // IP 行（含 AS 号：从 org "AS13335 Cloudflare, Inc." 里取前缀）
  if (d) {
    const place = [d.city, d.country].filter(Boolean).join(', ');
    const asn = (d.org || '').match(/^AS\d+/)?.[0] || null;
    els.ipLine.textContent =
      [d.ip, asn, place].filter(Boolean).join('  ·  ') || '—';
  } else {
    els.ipLine.textContent = '—';
  }

  tickClocks();

  els.updated.textContent = fmtUpdated(state.lastUpdated, !!state.lastError);
  els.errline.textContent = state.lastError ? `⚠ ${state.lastError}` : '';
  els.hint.textContent = computeHint(state);

  // token / interval 仅在未聚焦时回填
  if (state.token && document.activeElement !== els.token) {
    els.token.value = state.token;
  }
  if (document.activeElement !== els.interval) {
    els.interval.value = state.intervalMinutes || 10;
  }

  // 站点规则：编辑中（焦点在列表内）不重建，避免打断输入
  if (!els.rulesList.contains(document.activeElement)) {
    renderRules(state.siteRules);
  }
  if (document.activeElement !== els.ip2key) {
    els.ip2key.value = state.ip2locationKey || '';
  }

  applyStaticLang();
  firstRender = false;
}

async function loadAndRender() {
  const stored = await chrome.storage.local.get(null);
  if (stored.lang === 'en' || stored.lang === 'zh') lang = stored.lang;
  if (THEME_ORDER.includes(stored.theme)) themePref = stored.theme;
  applyTheme();
  // 首帧渲染后再开启过渡，避免开屏从兜底深色闪切到实际主题
  requestAnimationFrame(() => document.body.classList.add('theme-anim'));
  render(stored);
}

els.theme.addEventListener('click', () => {
  const i = THEME_ORDER.indexOf(themePref);
  themePref = THEME_ORDER[(i + 1) % THEME_ORDER.length];
  chrome.storage.local.set({ theme: themePref });
  applyTheme();
});

els.lang.addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  chrome.storage.local.set({ lang });
  render(lastState);
});

els.power.addEventListener('click', () => {
  const next = !els.power.classList.contains('on');
  chrome.runtime.sendMessage({ type: 'set-enabled', enabled: next });
});

els.pollNow.addEventListener('click', () => {
  els.pollNow.textContent = t().checking;
  els.pollNow.disabled = true;
  detectingActive = true;
  setDetecting(true);
  els.hint.textContent = t().hintWait;
  chrome.runtime.sendMessage({ type: 'poll-now' }, () => {
    els.pollNow.disabled = false;
    els.pollNow.textContent = t().check;
    detectingActive = false;
    setDetecting(false);
    landPlane();
    render(lastState);
  });
});

function flashSaved(btn) {
  btn.dataset.saved = '1';
  btn.textContent = t().saved;
  setTimeout(() => {
    btn.dataset.saved = '0';
    btn.textContent = t().save;
  }, 1200);
}

els.saveToken.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'set-token', token: els.token.value.trim() }, () => {
    flashSaved(els.saveToken);
  });
});

els.saveInterval.addEventListener('click', () => {
  const minutes = parseInt(els.interval.value, 10);
  chrome.runtime.sendMessage({ type: 'set-interval', minutes }, (resp) => {
    if (resp && resp.minutes) els.interval.value = resp.minutes;
    flashSaved(els.saveInterval);
  });
});

// ---- 站点规则编辑 ----

const SOURCE_OPTS = [
  ['ipinfo', 'ipinfo.io'],
  ['ipme', 'ip.me'],
  ['ip2location', 'ip2location.io']
];

// 从 DOM 收集规则；域名做清洗，空域名的行跳过。detectedTz 等按 domain+source 从旧状态里带过来。
function collectRules() {
  const rules = [];
  els.rulesList.querySelectorAll('.rule-row').forEach((row) => {
    const domain = row
      .querySelector('.rule-domain')
      .value.trim()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .toLowerCase();
    const source = row.querySelector('.rule-source').value;
    if (!domain) return;
    const prev = (lastState.siteRules || []).find(
      (r) => r.domain === domain && r.source === source
    ) || {};
    rules.push({
      domain,
      source,
      detectedIp: prev.detectedIp || null,
      detectedTz: prev.detectedTz || null,
      lastError: prev.lastError || null,
      lastUpdated: prev.lastUpdated || null
    });
  });
  return rules;
}

function saveRules() {
  chrome.runtime.sendMessage({ type: 'set-site-rules', rules: collectRules() });
}

function ruleRow(rule) {
  const row = document.createElement('div');
  row.className = 'rule-row';

  const dom = document.createElement('input');
  dom.className = 'rule-domain';
  dom.type = 'text';
  dom.placeholder = t().ruleDomainPh;
  dom.value = rule.domain || '';
  dom.addEventListener('change', saveRules);

  const sel = document.createElement('select');
  sel.className = 'rule-source';
  SOURCE_OPTS.forEach(([v, label]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    if ((rule.source || 'ipinfo') === v) o.selected = true;
    sel.appendChild(o);
  });
  sel.addEventListener('change', saveRules);

  const tz = document.createElement('span');
  tz.className = 'rule-tz';
  if (rule.lastError) {
    tz.classList.add('err');
    tz.textContent = '⚠';
    tz.title = rule.lastError;
  } else if (rule.detectedTz) {
    const iso = iso2ForTz(rule.detectedTz);
    if (iso) {
      const img = document.createElement('img');
      img.className = 'rule-flag';
      img.src = `https://flagcdn.com/w20/${iso.toLowerCase()}.png`;
      img.alt = '';
      tz.appendChild(img);
    }
    const city = document.createElement('span');
    city.textContent = rule.detectedTz.split('/').pop().replace(/_/g, ' ');
    tz.appendChild(city);
    tz.title = rule.detectedTz;
  } else {
    tz.textContent = '…';
  }

  const del = document.createElement('button');
  del.className = 'rule-del';
  del.textContent = '✕';
  del.title = t().ruleDel;
  del.addEventListener('click', () => {
    row.remove();
    saveRules();
  });

  row.append(dom, sel, tz, del);
  return row;
}

function renderRules(rules) {
  els.rulesList.innerHTML = '';
  (rules || []).forEach((r) => els.rulesList.appendChild(ruleRow(r)));
}

els.addRule.addEventListener('click', () => {
  const row = ruleRow({ source: 'ipinfo' });
  els.rulesList.appendChild(row);
  row.querySelector('.rule-domain').focus();
});

els.saveIp2key.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'set-ip2location-key', key: els.ip2key.value.trim() }, () => {
    flashSaved(els.saveIp2key);
  });
});

// ---- 时区选择浮层 ----

// 全部 IANA 时区（缓存）。city = 末段人类可读名，用于搜索/展示。
let TZ_LIST = null;
function getTzList() {
  if (TZ_LIST) return TZ_LIST;
  let zones = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch (e) {
    zones = [];
  }
  TZ_LIST = zones.map((tz) => ({
    tz,
    city: tz.split('/').pop().replace(/_/g, ' ')
  }));
  return TZ_LIST;
}

function pkFlag(tz) {
  const iso = iso2ForTz(tz);
  if (!iso) return '<span class="pk-flag ph"></span>';
  return `<img class="pk-flag" src="https://flagcdn.com/w20/${iso.toLowerCase()}.png" alt="" />`;
}

function renderPicker(query) {
  const q = (query || '').trim().toLowerCase();
  const list = els.pickerList;
  list.innerHTML = '';

  // 无搜索词时，顶部显示“切回自动检测”项
  if (!q) {
    const auto = document.createElement('button');
    auto.className = 'pk-row pk-auto' + (lastState.mode !== 'manual' ? ' active' : '');
    auto.innerHTML = `<span class="pk-city">↺ ${t().pickerAuto}</span><span class="pk-zone"></span><span class="pk-off">IP</span>`;
    auto.addEventListener('click', selectAuto);
    list.appendChild(auto);
  }

  const items = getTzList()
    .filter((z) => !q || z.tz.toLowerCase().includes(q) || z.city.toLowerCase().includes(q))
    .slice(0, 80);

  for (const z of items) {
    const row = document.createElement('button');
    const active = lastState.mode === 'manual' && lastState.manualTz === z.tz;
    row.className = 'pk-row' + (active ? ' active' : '');
    row.innerHTML =
      `${pkFlag(z.tz)}<span class="pk-city">${z.city}</span>` +
      `<span class="pk-zone">${z.tz}</span><span class="pk-off">${offsetLabel(z.tz)}</span>`;
    row.addEventListener('click', () => selectTz(z.tz));
    list.appendChild(row);
  }

  if (q && !items.length) {
    const empty = document.createElement('div');
    empty.className = 'pk-empty';
    empty.textContent = t().pickerEmpty;
    list.appendChild(empty);
  }
}

function openPicker() {
  els.picker.hidden = false;
  els.pickerSearch.value = '';
  renderPicker('');
  requestAnimationFrame(() => els.pickerSearch.focus());
}

function closePicker() {
  els.picker.hidden = true;
}

function selectTz(tz) {
  chrome.runtime.sendMessage({ type: 'set-mode', mode: 'manual', tz }, () => {
    closePicker();
    landPlane();
  });
}

function selectAuto() {
  chrome.runtime.sendMessage({ type: 'set-mode', mode: 'auto' }, () => {
    closePicker();
  });
}

els.toLeg.addEventListener('click', openPicker);
els.toLeg.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openPicker();
  }
});
els.pickerClose.addEventListener('click', closePicker);
els.pickerSearch.addEventListener('input', () => renderPicker(els.pickerSearch.value));
els.picker.addEventListener('click', (e) => {
  if (e.target === els.picker) closePicker(); // 点遮罩关闭
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.picker.hidden) closePicker();
});

// storage 变化时实时刷新
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') loadAndRender();
});

loadAndRender();
setInterval(tickClocks, 1000);
