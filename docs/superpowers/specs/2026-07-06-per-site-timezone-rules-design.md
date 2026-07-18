# 按站点分别覆盖时区（Per-Site Timezone Rules）设计

日期：2026-07-06
状态：待实现

## 背景与目标

现状：扩展从后台 Service Worker 向 `ipinfo.io` 查询「本机公网 IP」的时区，并把**同一个时区**用 `Emulation.setTimezoneOverride` 应用到所有可附加标签页。

新需求：**让不同站点显示不同时区**。用户通过「按域名分流」的代理把不同站点走不同出口 IP，希望扩展针对指定域名，自动检测该站点出口 IP 对应的时区并单独覆盖。

## 关键技术前提

- 浏览器代理按**目标域名**分流。扩展从 SW 发出的 `fetch` 也遵循同一套分流规则（按目标域名路由）。
- 用户已在代理里把「检测服务」和「对应目标域名」**分到同一条线**。因此：扩展 fetch 用户为某域名选定的检测服务时，出口 IP 就是该站点的出口 IP。
- `Emulation.setTimezoneOverride` **只接受 IANA 时区名**（如 `America/Los_Angeles`），不接受 UTC 偏移量；偏移量还会丢失夏令时规则。

## 核心方案：两步检测

每条规则 = `{ domain, source }`。对匹配某规则的标签页应用时区时：

1. **取出口 IP（走对应代理线路）**：fetch 规则里选定的 `source`，从响应中提取出口 IP。
   - 三个 source 都能回显调用方 IP。
2. **解析 IANA 时区（路由无关）**：把该 IP 显式交给 `ipinfo.io/{ip}/json?token=<token>`，得到 IANA 时区。
   - 传的是明确 IP，走哪条线都不影响结果。
   - 优化：当 `source` 本身就是 `ipinfo` 时，其 `/json` 响应已含 IANA `timezone`，可省略第 2 步。
3. 对匹配该域名的标签页 `setTimezoneOverride(该 IANA 时区)`。

这样「选哪个 source」只决定走哪条代理线路、拿到哪个出口 IP；时区始终由 ipinfo 统一解析为正确的 IANA（夏令时也正确）。

## 检测源（sources）

| source key | 取 IP 请求 | 响应格式 | 是否需 key |
|---|---|---|---|
| `ipinfo` | `https://ipinfo.io/json?token=<token>` | JSON：`ip`、`timezone`(IANA) | 复用现有 token |
| `ipme` | `https://ip.me`（Accept: text/plain） | 纯文本 IP | 无 |
| `ip2location` | `https://api.ip2location.io/[?key=<key>]` | JSON：`ip`、`time_zone`(偏移) | 免费 1000/天，可选 key |

- 统一只从 source 提取 **IP**；时区一律由第 2 步的 ipinfo 解析（`ipinfo` source 除外，直接用其 IANA `timezone`）。
- `ip2location` 的可选 key 存 `storage.local`（新增 `ip2locationKey` 字段），无 key 时走免费额度。

## 数据结构（storage.local 新增）

```
siteRules: [
  {
    domain: 'openai.com',          // 用户输入的域名
    source: 'ipme',                // 'ipinfo' | 'ipme' | 'ip2location'
    detectedIp: '104.28.x.x',      // 最近一次检测到的出口 IP（缓存/展示）
    detectedTz: 'America/Los_Angeles', // 最近一次解析出的 IANA 时区
    lastError: null,
    lastUpdated: 1234567890
  },
  ...
]
ip2locationKey: ''  // 可选
```

保留现有全局字段（`enabled/token/mode/manualTz/appliedTz/detected/...`）不变。

## 匹配与优先级

- 标签页 host 与 `domain` 做**后缀边界匹配**：`host === domain || host.endsWith('.' + domain)`。
  - 例：规则 `openai.com` 命中 `openai.com`、`chat.openai.com`，但不命中 `notopenai.com`。
- 多条规则命中时取**最长 domain**（更具体者优先）。
- 优先级：命中 `siteRules` → 用该规则的 `detectedTz`；未命中 → 沿用现有全局 `auto/manual` 逻辑。
- 若命中规则但 `detectedTz` 尚未检测出来 → 该标签页暂不覆盖（保持系统时区），等检测完成后再应用。

## 后台逻辑改动（background.js）

1. **检测规则时区** `detectRuleTz(rule)`：
   - 按 `rule.source` fetch 取 IP → （非 ipinfo 时）`ipinfo/{ip}` 解析 IANA → 写回 `rule.detectedIp/detectedTz/lastUpdated/lastError`。
   - 失败仅记录 `lastError`，保留上次 `detectedTz`。
2. **poll()**：在现有全局检测之外，遍历 `siteRules` 各跑一次 `detectRuleTz`，然后重新应用所有标签页。
3. **按标签页选时区** `tzForTab(tab)`：先按 host 匹配 `siteRules` 取 `detectedTz`；否则回退全局 `destTzOf`/`appliedTz`。
4. **应用**：重构 `applyTzToAllTabs`，改为逐标签页用 `tzForTab(tab)` 计算各自时区后 `setTimezoneOverride`（原来是全局单一时区）。
5. **onCreated/onUpdated(complete)**：改为用 `tzForTab(tab)` 决定该标签页时区；若命中规则但无缓存时区，触发一次 `detectRuleTz` 再应用。
6. **关闭/detach** 逻辑不变（detach 恢复系统时区）。
7. 新增消息类型：`set-site-rules`（整表覆盖保存）、可选 `detect-rule`（对单条规则立即检测）。

## manifest.json 改动

`host_permissions` 增加：`https://ip.me/*`、`https://api.ip2location.io/*`（`https://ipinfo.io/*` 已有）。

## popup 改动（popup.html / popup.js / popup.css）

- 设置区新增「站点规则」区块：
  - 列表，每行：`域名输入框` + `检测服务下拉(ipinfo/ip.me/ip2location)` + `当前检测到的时区 + 国旗（只读展示）` + `删除`。
  - 底部「+ 添加规则」。
  - ip2location key 输入（可选，折叠或小字段）。
- 编辑后点保存 → `set-site-rules` 整表提交；后台随即检测并应用。
- I18N：新增中/英文案（规则标题、服务名、添加/删除、无规则提示等）。
- 主时钟卡片仍展示「全局」FROM→TO；站点规则作为设置项，不改主视觉。

## 错误处理

- source 请求失败 / 超时（复用 `OP_TIMEOUT` 思路）→ 记 `lastError`，保留旧 `detectedTz`，该标签页维持上次时区。
- ipinfo 解析失败 → 同上。
- ip2location 超额（`message` 提示）→ 记 `lastError`。
- 域名输入非法（空/含协议）→ popup 侧做基本清洗（去协议、去路径、小写）。

## 测试

- 单元：`tzForTab` 匹配（精确/子域/最长优先/不匹配）；各 source 的 IP 提取；ipinfo IANA 解析；offset 源不被直接使用。
- 集成/手动：配置 openai.com→ipme、另一站→ip2location，验证各标签页 `Intl.DateTimeFormat().resolvedOptions().timeZone` 与预期出口一致；未配置的站点仍走全局逻辑；关开关恢复系统时区。

## 明确不做（YAGNI）

- 不实现 `/cdn-cgi/trace` 方案（仅 Cloudflare 站点可用，且用户的代理分流方案已能覆盖）。
- 不做「非用户配置域名」的自动 per-site 检测。
- 不做每 source 的时区直读（统一走 ipinfo 解 IANA）。
- 不做正则/通配符复杂匹配，仅后缀边界匹配。
