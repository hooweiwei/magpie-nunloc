// 浏览器集成登录：拉起独立临时配置目录的 Chromium 内核浏览器，通过 CDP 读取 NunLoc 面板登录后的 Cookie。

import { spawn } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const activeBrowsers = new Set()
process.once("exit", () => {
  for (const child of activeBrowsers) {
    try {
      child.kill("SIGKILL")
    } catch {}
  }
})

export function browserArgs(profileDir, port, url) {
  return [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-background-mode",
    "--new-window",
    url,
  ]
}

export function browserProfileDir(env = process.env, platform = process.platform) {
  if (env.NUNLOC_PROFILE) return env.NUNLOC_PROFILE
  if (platform === "win32") {
    return join(env.LOCALAPPDATA || env.APPDATA || tmpdir(), "magpie", "nunloc-browser")
  }
  return join(env.XDG_CONFIG_HOME || join(env.HOME || tmpdir(), ".config"), "magpie", "nunloc-browser")
}

// Playwright keeps its own Chromium ("Google Chrome for Testing") in a cache
// directory. Many machines have one even when no regular Chrome / Edge is
// installed, so it is a useful last resort for the browser sign-in.
export function playwrightChromiumCandidates(env = process.env, platform = process.platform) {
  const roots = []
  if (env.PLAYWRIGHT_BROWSERS_PATH) roots.push(env.PLAYWRIGHT_BROWSERS_PATH)
  const home = env.HOME || ""
  if (platform === "darwin") roots.push(join(home, "Library", "Caches", "ms-playwright"))
  else if (platform === "win32") roots.push(join(env.LOCALAPPDATA || "", "ms-playwright"))
  else roots.push(join(env.XDG_CACHE_HOME || join(home, ".cache"), "ms-playwright"))

  const candidates = []
  for (const root of roots.filter(Boolean)) {
    let entries = []
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    const builds = entries
      .filter((entry) => /^chromium-\d+$/.test(entry))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
    for (const build of builds) {
      const base = join(root, build)
      if (platform === "darwin") {
        candidates.push(
          join(base, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(base, "chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(base, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
        )
      } else if (platform === "win32") {
        candidates.push(join(base, "chrome-win", "chrome.exe"))
      } else {
        candidates.push(join(base, "chrome-linux", "chrome"))
      }
    }
  }
  return candidates
}

export function findBrowser(platform = process.platform, env = process.env) {
  for (const key of ["NUNLOC_BROWSER", "JARVISAI_BROWSER", "MAGPIE_BROWSER"]) {
    const custom = env[key]
    if (custom && existsSync(custom)) return custom
  }
  const home = env.HOME || ""
  const candidates =
    platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
          "/Applications/Arc.app/Contents/MacOS/Arc",
          "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
          "/Applications/Opera.app/Contents/MacOS/Opera",
          join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
          join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
          join(home, "Applications/Chromium.app/Contents/MacOS/Chromium"),
          join(home, "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
        ]
      : platform === "win32"
        ? [
            join(env.PROGRAMFILES || "", "Google/Chrome/Application/chrome.exe"),
            join(env["PROGRAMFILES(X86)"] || "", "Google/Chrome/Application/chrome.exe"),
            join(env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
            join(env.PROGRAMFILES || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env["PROGRAMFILES(X86)"] || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env.LOCALAPPDATA || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env.PROGRAMFILES || "", "BraveSoftware/Brave-Browser/Application/brave.exe"),
            join(env.LOCALAPPDATA || "", "BraveSoftware/Brave-Browser/Application/brave.exe"),
            join(env.LOCALAPPDATA || "", "Vivaldi/Application/vivaldi.exe"),
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/microsoft-edge",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/snap/bin/chromium",
            "/usr/bin/brave-browser",
            "/usr/bin/vivaldi",
          ]
  candidates.push(...playwrightChromiumCandidates(env, platform))
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? ""
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

export async function cdpTarget(port, targetPrefixes) {
  const prefixes = Array.isArray(targetPrefixes) ? targetPrefixes : [targetPrefixes]
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(1500),
    })
    if (!res.ok) return null
    const list = await res.json()
    if (!Array.isArray(list)) return null
    return (
      list.find(
        (target) =>
          target?.type === "page" &&
          typeof target.url === "string" &&
          prefixes.some((prefix) => target.url.startsWith(prefix)) &&
          target.webSocketDebuggerUrl,
      ) ?? null
    )
  } catch {
    return null
  }
}

export function cdpCommand(
  webSocketUrl,
  method,
  params = {},
  timeout = 5000,
  WebSocketImpl = globalThis.WebSocket,
) {
  return new Promise((resolve, reject) => {
    let ws
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws?.close()
      } catch {}
      fn(value)
    }

    try {
      ws = new WebSocketImpl(webSocketUrl)
    } catch (error) {
      reject(error)
      return
    }

    const timer = setTimeout(() => finish(reject, new Error("CDP command timed out")), timeout)

    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({ id: 1, method, params }))
      } catch (error) {
        finish(reject, error)
      }
    }
    ws.onerror = () => finish(reject, new Error("CDP connection failed"))
    ws.onmessage = async (event) => {
      let raw = event?.data
      if (raw && typeof raw !== "string") {
        if (typeof raw.text === "function") raw = await raw.text()
        else raw = Buffer.from(raw).toString("utf8")
      }
      let message
      try {
        message = JSON.parse(String(raw ?? ""))
      } catch {
        return
      }
      if (message?.id !== 1) return
      if (message.error) {
        finish(reject, new Error(message.error.message || "CDP error"))
        return
      }
      finish(resolve, message.result)
    }
  })
}

export async function cdpEvaluate(
  webSocketUrl,
  expression,
  timeout = 3000,
  WebSocketImpl = globalThis.WebSocket,
) {
  const result = await cdpCommand(
    webSocketUrl,
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    timeout,
    WebSocketImpl,
  )
  if (result?.exceptionDetails) {
    const details = result.exceptionDetails
    const text =
      details.exception?.description || details.exception?.value || details.text || "CDP evaluation failed"
    throw Object.assign(new Error(String(text)), { fatal: true })
  }
  return result?.result?.value
}

export function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    child.once("exit", () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export async function openBrowserSession(
  url,
  {
    targetPrefix = ["https://nun.loc.cc/", "https://www.nun.loc.cc/"],
    profileDir: profileRoot = browserProfileDir(),
  } = {},
) {
  const browser = findBrowser()
  if (!browser) {
    throw new Error(
      "未找到 Chrome / Edge / Chromium 等基于 Chromium 的浏览器；请安装 Chrome，或设置环境变量 NUNLOC_BROWSER 指向浏览器可执行文件",
    )
  }

  const port = await freePort()
  mkdirSync(profileRoot, { recursive: true, mode: 0o700 })
  const profileDir = mkdtempSync(join(profileRoot, "login-"))
  try {
    chmodSync(profileDir, 0o700)
  } catch {}

  const child = spawn(browser, browserArgs(profileDir, port, url), {
    stdio: "ignore",
    detached: false,
  })
  activeBrowsers.add(child)

  let closed = false
  let exited = false
  let spawnError = ""
  child.once("error", (error) => {
    spawnError = String(error?.message ?? error)
    exited = true
  })
  child.once("exit", () => {
    exited = true
  })

  let closing = null
  const session = {
    profilePath: profileDir,
    close,
    async evaluate(expression) {
      const target = await cdpTarget(port, targetPrefix)
      if (!target?.webSocketDebuggerUrl) return null
      return await cdpEvaluate(target.webSocketDebuggerUrl, expression)
    },
    async cookies(urls = ["https://nun.loc.cc/", "https://api.nun.loc.cc/", "https://panel.nun.loc.cc/"]) {
      const target = await cdpTarget(port, targetPrefix)
      if (!target?.webSocketDebuggerUrl) return []
      const result = await cdpCommand(target.webSocketDebuggerUrl, "Network.getCookies", { urls })
      return Array.isArray(result?.cookies) ? result.cookies : []
    },
  }

  function close() {
    if (closing) return closing
    closed = true
    closing = (async () => {
      activeBrowsers.delete(child)
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === "win32" && child.pid) {
          try {
            spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
              stdio: "ignore",
              detached: false,
            })
          } catch {}
        }
        try {
          child.kill("SIGTERM")
        } catch {}
        await waitForExit(child, 2000)
      }
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL")
        } catch {}
        await waitForExit(child, 1000)
      }
      try {
        await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {}
    })()
    return closing
  }

  if (spawnError) throw new Error(`启动浏览器失败：${spawnError}`)
  return session
}
