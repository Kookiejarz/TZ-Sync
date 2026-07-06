# TZ-Sync

> Detect the time zone of your public IP address and automatically override the time zone displayed on web pages in the browser.
>
> 检测公网 IP 对应的时区，并自动覆盖浏览器网页中显示的时区。

[English](#english) · [中文](#中文)

<p align="center">
  <img src="docs/screenshot-main.png" width="340" alt="TZ-Sync main view" />
  <img src="docs/screenshot-rules.png" width="340" alt="TZ-Sync site rules" />
</p>

---

## English

### What it does

TZ-Sync is a Chrome (Manifest V3) extension. Every few minutes it queries an IP
geolocation service to find the time zone of your current public IP, then uses
Chrome's DevTools Protocol (`Emulation.setTimezoneOverride`) to override the time
zone that web pages see — no need to change your system clock.

Because the override is applied per browser tab, TZ-Sync can also show
**different time zones on different sites** through site rules.

### Features

- **Auto sync** — polls an IP service on an interval and overrides the page time zone with the matching IANA zone (DST handled automatically).
- **Manual override** — pick any time zone by hand from the picker.
- **Per-site rules** — route selected domains through a chosen detection source (`ipinfo.io`, `ip.me`, or `ip2location.io`) so each site can resolve to its own time zone. Useful together with domain-based proxy splitting.
- **Departure-board UI** — FROM → TO flight ticket layout with UTC offset flaps, country flags, and a plane that flies across on each check.
- **Bilingual** — 中文 / English toggle, persisted.
- **Themes** — auto / light / dark.

### Install

1. Clone or download this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the project folder.
5. Pin the TZ-Sync icon and open the popup.

### Configure

Open the popup → **settings**:

- **ipinfo token** — optional; raises the ipinfo.io rate limit.
- **check interval** — how often to re-detect (minutes).
- **site rules** — add a rule as `domain` + detection `source`. Subdomains match by suffix (`chatgpt.com` also matches `chat.chatgpt.com`).
- **ip2location key** — optional key for the ip2location.io source.

### How site rules resolve a time zone

1. The rule's **source** is fetched to obtain the exit IP for that route.
2. That IP is resolved through `ipinfo.io/{ip}` to a precise IANA time zone.
3. Tabs whose host matches the rule's domain get that time zone; everything else uses the global detected (or manual) zone.

The longest matching domain wins when multiple rules overlap.

### Permissions

- `debugger` — apply the per-tab time-zone override via CDP.
- `alarms` — schedule periodic checks.
- `storage` — persist settings and last state.
- `tabs` — apply the override to open/updated tabs.
- Host access to `ipinfo.io`, `ip.me`, and `api.ip2location.io`.

---

## 中文

### 功能简介

TZ-Sync 是一个 Chrome（Manifest V3）扩展。它每隔几分钟查询一次 IP 地理位置服务，
得到当前公网 IP 对应的时区，然后通过 Chrome DevTools Protocol
（`Emulation.setTimezoneOverride`）覆盖网页看到的时区——无需修改系统时钟。

由于覆盖是**按标签页**生效的，TZ-Sync 还能通过站点规则让**不同网站显示不同时区**。

### 特性

- **自动同步** —— 按设定间隔轮询 IP 服务，用匹配的 IANA 时区覆盖网页时区（自动处理夏令时）。
- **手动指定** —— 从选择器里手动挑选任意时区。
- **站点规则** —— 为指定域名选择检测来源（`ipinfo.io`、`ip.me` 或 `ip2location.io`），让每个网站解析到各自的时区。配合按域名分流的代理使用效果最佳。
- **出发牌界面** —— FROM → TO 登机牌布局，含 UTC 偏移翻牌、国旗，检测时飞机会飞过。
- **中英双语** —— 中文 / English 切换并持久化。
- **主题** —— 自动 / 浅色 / 深色。

### 安装

1. 克隆或下载本仓库。
2. 打开 `chrome://extensions`。
3. 打开右上角的**开发者模式**。
4. 点击**加载已解压的扩展程序**，选择本项目文件夹。
5. 固定 TZ-Sync 图标并打开弹窗。

### 配置

打开弹窗 → **settings**：

- **ipinfo token** —— 可选；提高 ipinfo.io 的调用额度。
- **check interval** —— 重新检测的间隔（分钟）。
- **site rules** —— 添加规则：`域名` + 检测`来源`。二级域名按后缀匹配（`chatgpt.com` 也匹配 `chat.chatgpt.com`）。
- **ip2location key** —— ip2location.io 来源的可选密钥。

### 站点规则如何解析时区

1. 先请求规则里的**来源**，拿到该线路的出口 IP。
2. 再用 `ipinfo.io/{ip}` 把该 IP 解析成精确的 IANA 时区。
3. 主机名匹配规则域名的标签页使用该时区；其余标签页使用全局检测（或手动）时区。

多条规则重叠时，匹配到的最长域名优先。

### 权限说明

- `debugger` —— 通过 CDP 应用按标签页的时区覆盖。
- `alarms` —— 安排周期性检测。
- `storage` —— 保存设置与最近状态。
- `tabs` —— 对打开/更新的标签页应用覆盖。
- 主机权限：`ipinfo.io`、`ip.me`、`api.ip2location.io`。
