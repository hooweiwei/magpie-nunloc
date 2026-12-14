# NunLoc 中转站 · Magpie 插件

[nun.loc.cc](https://nun.loc.cc) 中转站的 Magpie 提供商插件。provider id 是 `nunloc`。

## 能做什么

- 浏览器登录（NodeLoc / FreeDNS OAuth）：插件拉起独立的临时 Chromium，登录完成后通过 CDP 读取面板 Cookie 并自动关闭
- 网页 Cookie 登录：直接粘贴 DevTools 里的 Cookie
- API Key 登录：只用于模型调用，无法查询余额
- 登录后自动读取 / 创建账号的 API Key，并从 `/api/me` 取得该账号专属的网关地址
- 自动从网关 `/v1/models` 同步模型列表
- 在账号卡片展示余额、已用余额与请求次数

## 安装

本地目录直接导入：

```sh
magpie plugin add ./nunloc
```

或使用 GitHub 仓库地址：

```text
hooweiwei/magpie-nunloc-auth
```

## 登录方式

### 1. 浏览器登录

点击「NunLoc 浏览器登录」，在弹出的独立浏览器窗口中完成 NodeLoc 或 FreeDNS 授权。插件检测到面板会话后会自动读取 Cookie、创建/读取 API Key，并关闭窗口。

浏览器使用独立临时 `--user-data-dir`，不会读写你日常浏览器的配置。插件会自动寻找 Chrome / Edge / Chromium / Brave 等 Chromium 内核浏览器，也会探测 Playwright 缓存里的 Chrome for Testing。

### 2. 网页 Cookie 登录

在浏览器登录 `nun.loc.cc` 后，打开开发者工具：

- Network → 任意 `nun.loc.cc` 请求 → Request Headers → `Cookie`，复制整段；
- 或 Application → Cookies → `https://nun.loc.cc`。

把 Cookie 粘贴到插件的输入框即可。支持 `name=value; name2=value2`、带 `Cookie:` 前缀，或 `{"cookie":"..."}` 形式的 JSON。

### 3. API Key 登录

只填写网关 Key（`om-...`）。这种方式不能查询余额，也不能使用面板功能。若网关地址不是默认值，可以填 JSON：

```json
{ "key": "om-...", "baseUrl": "https://api.nun.loc.cc/<账号路径>/v1" }
```

`baseUrl` 可以在面板登录后的 `/api/me` 响应里的 `site.base_url` 找到。

## 说明

- 面板：`https://nun.loc.cc`（Cookie 会话）
- 网关：OpenAI 兼容接口，地址由面板下发，不同账号路径不同
- 网页会话过期后，插件会提示重新登录；有 Cookie 时会在刷新时自动续期
- 零运行时依赖，仅使用 Node/Bun 内置模块与 `fetch` / `WebSocket`

## 开发

```sh
cd nunloc
node --test test/nunloc.test.mjs
```
