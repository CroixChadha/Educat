"use strict";

const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  session,
  shell,
  systemPreferences,
  Tray,
} = require("electron");
const { spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const WebSocket = require("ws");

// The app was renamed to Educat. Electron names its settings folder after the app, so
// keep using the old folder if there is one, or saved themes would seem to disappear.
const legacyUserData = path.join(app.getPath("appData"), "learning-agent-harness-desktop");
if (fs.existsSync(legacyUserData)) app.setPath("userData", legacyUserData);

// ---------------------------------------------------------------------------
// 1. macOS GUI PATH Augmentation (Finder/Dock launches do not load ~/.zshrc)
// ---------------------------------------------------------------------------
if (process.platform === "darwin") {
  const home = process.env.HOME || os.homedir() || "";
  const extraPaths = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".cargo", "bin"),
  ];
  const existing = (process.env.PATH || "").split(":").filter(Boolean);
  process.env.PATH = [...new Set([...extraPaths, ...existing])].join(":");
}

// ---------------------------------------------------------------------------
// 2. Configuration & Path Resolution
// ---------------------------------------------------------------------------
const BACKEND_HOST = "127.0.0.1";
const BACKEND_PORT = Number(process.env.HARNESS_PORT) || 8420;
const BACKEND_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const BACKEND_WS_EVENTS_URL = `ws://${BACKEND_HOST}:${BACKEND_PORT}/ws/events`;

const IS_DEV =
  process.env.ELECTRON_DEV === "1" || process.env.ELECTRON_DEV === "true";
const SKIP_BACKEND =
  process.env.ELECTRON_SKIP_BACKEND === "1" ||
  process.env.ELECTRON_SKIP_BACKEND === "true";
const FRONTEND_DEV_URL =
  process.env.FRONTEND_DEV_URL || "http://127.0.0.1:5173";

// Per-launch secret. The backend only accepts requests from an opaque origin
// (the file:// page sends "Origin: null") when they carry this token, and only
// this app's session attaches it (see configureBackendRequestToken).
// Set HARNESS_API_TOKEN yourself to share it with a backend you start by hand.
const BACKEND_API_TOKEN =
  process.env.HARNESS_API_TOKEN || crypto.randomBytes(32).toString("hex");

const TRUSTED_WEB_ORIGINS = new Set(
  ["http://127.0.0.1:5173", "http://localhost:5173", FRONTEND_DEV_URL].map(
    (u) => {
      try {
        return new URL(u).origin;
      } catch (_err) {
        return null;
      }
    }
  ).filter(Boolean)
);

/** Exact origin check for the app's own pages (never a prefix match). */
function isTrustedAppUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_err) {
    return false;
  }
  if (parsed.protocol === "file:") {
    // Only the bundled frontend, not any local file.
    const distDir = path.dirname(resolveFrontendDistIndex());
    return parsed.href.startsWith(pathToFileURL(distDir).href + "/");
  }
  return TRUSTED_WEB_ORIGINS.has(parsed.origin);
}

const REMINDER_POLL_INTERVAL_MS = 60_000;
const REMINDER_DEDUP_TTL_MS = 5 * 60 * 1000;
const WS_DUPLICATE_WINDOW_MS = 5_000;

function resolveBackendDir() {
  if (app.isPackaged) {
    const packagedBackend = path.join(process.resourcesPath, "backend");
    if (fs.existsSync(packagedBackend)) {
      return packagedBackend;
    }
  }
  return path.resolve(__dirname, "..", "backend");
}

function resolveFrontendDistIndex() {
  if (app.isPackaged) {
    const packagedIndex = path.join(
      process.resourcesPath,
      "frontend",
      "dist",
      "index.html"
    );
    if (fs.existsSync(packagedIndex)) {
      return packagedIndex;
    }
  }
  return path.resolve(__dirname, "..", "frontend", "dist", "index.html");
}

// ---------------------------------------------------------------------------
// 3. Runtime State
// ---------------------------------------------------------------------------
let mainWindow = null;
let tray = null;
let backendProcess = null;
let backendStopPromise = null;
let isQuitting = false;
// { topicId } or { view } to open once the window has loaded
let pendingNavigation = null;

let eventsWs = null;
let wsReconnectTimer = null;
let wsReconnectDelayMs = 1_000;
let reminderPollTimer = null;

// Map<string, number> of reminder dedup keys -> timestamp (ms)
const notifiedReminders = new Map();

// ---------------------------------------------------------------------------
// 4. Lightweight Local HTTP Helper
// ---------------------------------------------------------------------------
function httpGetJson(urlString, timeoutMs = 2_000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (!settled) {
        settled = true;
        fn(val);
      }
    };

    const req = http.get(urlString, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        const status = res.statusCode || 0;
        if (status >= 200 && status < 300) {
          try {
            done(resolve, { status, data: body ? JSON.parse(body) : null });
          } catch (_err) {
            done(resolve, { status, data: body });
          }
        } else {
          done(reject, new Error(`HTTP ${status} from ${urlString}`));
        }
      });
    });

    req.on("timeout", () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms for ${urlString}`));
    });
    req.on("error", (err) => {
      done(reject, err);
    });
  });
}

async function isBackendHealthy(timeoutMs = 1_500) {
  try {
    const res = await httpGetJson(`${BACKEND_URL}/api/health`, timeoutMs);
    return res.status === 200;
  } catch (_err) {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// 5. Backend Discovery, Spawning & Clean Process-Group Shutdown
// ---------------------------------------------------------------------------
function isExecutableFile(candidate) {
  if (!candidate) return false;
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch (_err) {
    return false;
  }
}

function findBinaryOnPath(binaryName) {
  const lookupCmd = process.platform === "win32" ? "where" : "which";
  try {
    const result = spawnSync(lookupCmd, [binaryName], {
      encoding: "utf8",
      env: process.env,
      windowsHide: true,
    });
    if (result.status === 0 && result.stdout) {
      const firstMatch = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      if (firstMatch && isExecutableFile(firstMatch)) {
        return firstMatch;
      }
    }
  } catch (_err) {
    // Ignore lookup errors and fall through
  }
  return null;
}

function findUvBinary() {
  const home = process.env.HOME || os.homedir() || "";
  const candidates =
    process.platform === "win32"
      ? [
          process.env.UV_BIN,
          path.join(home, ".local", "bin", "uv.exe"),
          path.join(home, ".cargo", "bin", "uv.exe"),
        ]
      : [
          process.env.UV_BIN,
          path.join(home, ".local", "bin", "uv"),
          "/opt/homebrew/bin/uv",
          "/usr/local/bin/uv",
          path.join(home, ".cargo", "bin", "uv"),
        ];

  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return findBinaryOnPath("uv");
}

function findPythonFallback(backendDir) {
  const venvCandidates =
    process.platform === "win32"
      ? [path.join(backendDir, ".venv", "Scripts", "python.exe")]
      : [
          path.join(backendDir, ".venv", "bin", "python"),
          path.join(backendDir, ".venv", "bin", "python3"),
        ];

  for (const candidate of venvCandidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  return process.platform === "win32" ? "python" : "python3";
}

function buildBackendLaunchSpec(backendDir) {
  const uvBin = findUvBinary();
  const hasPyproject = fs.existsSync(path.join(backendDir, "pyproject.toml"));

  if (uvBin && hasPyproject) {
    return {
      command: uvBin,
      args: [
        "run",
        "--project",
        backendDir,
        "python",
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        BACKEND_HOST,
        "--port",
        String(BACKEND_PORT),
      ],
      label: "uv",
    };
  }

  const pythonBin = findPythonFallback(backendDir);
  return {
    command: pythonBin,
    args: [
      "-m",
      "uvicorn",
      "app.main:app",
      "--host",
      BACKEND_HOST,
      "--port",
      String(BACKEND_PORT),
    ],
    label: "python",
  };
}

async function waitForBackendReady(maxWaitMs = 15_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await isBackendHealthy(1_000)) {
      return true;
    }
    if (backendProcess && backendProcess.exitCode !== null) {
      console.error(
        `[desktop] Backend process exited early with code ${backendProcess.exitCode}`
      );
      return false;
    }
    await sleep(250);
  }
  return false;
}

async function ensureBackendRunning() {
  if (SKIP_BACKEND) {
    console.log("[desktop] ELECTRON_SKIP_BACKEND=1; skipping backend spawn.");
    return;
  }

  if (await isBackendHealthy(1_200)) {
    console.log(
      `[desktop] Existing backend detected at ${BACKEND_URL}; reusing it.`
    );
    if (!IS_DEV && !process.env.HARNESS_API_TOKEN) {
      console.warn(
        "[desktop] The reused backend does not know this launch's token, so the " +
          "file:// UI will be refused. Quit it, or start both with the same HARNESS_API_TOKEN."
      );
    }
    return;
  }

  const backendDir = resolveBackendDir();
  if (!fs.existsSync(backendDir)) {
    console.error(`[desktop] Backend directory not found: ${backendDir}`);
    return;
  }

  const spec = buildBackendLaunchSpec(backendDir);
  console.log(
    `[desktop] Starting backend (${spec.label}) in "${backendDir}" on ${BACKEND_URL}`
  );

  const spawnOptions = {
    cwd: backendDir,
    env: {
      ...process.env,
      HARNESS_PORT: String(BACKEND_PORT),
      HARNESS_API_TOKEN: BACKEND_API_TOKEN,
      PYTHONUNBUFFERED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  };

  if (process.platform === "win32") {
    spawnOptions.windowsHide = true;
  } else {
    // Own process group so SIGTERM/SIGKILL cleanly stops uv + uvicorn workers
    spawnOptions.detached = true;
  }

  try {
    backendProcess = spawn(spec.command, spec.args, spawnOptions);
  } catch (err) {
    console.error("[desktop] Failed to spawn backend:", err);
    backendProcess = null;
    return;
  }

  backendProcess.stdout?.on("data", (chunk) => {
    const text = chunk.toString("utf8").trimEnd();
    if (text) console.log(`[backend] ${text}`);
  });

  backendProcess.stderr?.on("data", (chunk) => {
    const text = chunk.toString("utf8").trimEnd();
    if (text) console.error(`[backend] ${text}`);
  });

  backendProcess.on("error", (err) => {
    console.error("[desktop] Backend process error:", err);
  });

  backendProcess.on("exit", (code, signal) => {
    console.log(
      `[desktop] Backend exited (code=${code ?? "null"}, signal=${signal ?? "null"})`
    );
    backendProcess = null;
  });

  const healthy = await waitForBackendReady(15_000);
  if (healthy) {
    console.log(`[desktop] Backend is healthy at ${BACKEND_URL}`);
  } else {
    console.warn(
      `[desktop] Backend did not report healthy within 15s at ${BACKEND_URL}`
    );
  }
}

function isProcessGroupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (_err) {
    return false;
  }
}

async function stopBackend() {
  if (backendStopPromise) {
    return backendStopPromise;
  }

  const proc = backendProcess;
  if (!proc || !proc.pid) {
    return;
  }

  const pid = proc.pid;
  backendProcess = null;

  backendStopPromise = (async () => {
    console.log(`[desktop] Stopping backend process (pid=${pid})...`);

    if (process.platform === "win32") {
      try {
        spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], {
          windowsHide: true,
          stdio: "ignore",
        });
      } catch (err) {
        console.warn("[desktop] Windows taskkill warning:", err.message);
      }
      return;
    }

    // POSIX (macOS/Linux): terminate entire process group, fallback to SIGKILL after 3s
    try {
      process.kill(-pid, "SIGTERM");
    } catch (_err) {
      try {
        proc.kill("SIGTERM");
      } catch (_innerErr) {
        // Already exited
      }
    }

    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      if (proc.exitCode !== null || !isProcessGroupAlive(pid)) {
        return;
      }
      await sleep(100);
    }

    console.warn(
      `[desktop] Backend process group ${pid} still alive after 3s; sending SIGKILL.`
    );
    try {
      process.kill(-pid, "SIGKILL");
    } catch (_err) {
      try {
        proc.kill("SIGKILL");
      } catch (_innerErr) {
        // Already exited
      }
    }
  })();

  return backendStopPromise;
}

// ---------------------------------------------------------------------------
// 6. BrowserWindow, macOS Dock & Close-to-Tray UX
// ---------------------------------------------------------------------------
function getMissingBuildHtml(indexPath) {
  const escapedPath = indexPath
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Educat</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #0f172a;
      color: #e2e8f0;
    }
    .card {
      max-width: 560px;
      padding: 28px 32px;
      border-radius: 14px;
      background: #1e293b;
      border: 1px solid #334155;
      line-height: 1.55;
    }
    code {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 6px;
      background: #0f172a;
      color: #38bdf8;
      font-size: 0.9em;
    }
    h1 { margin-top: 0; font-size: 1.35rem; color: #f8fafc; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Frontend Build Not Found</h1>
    <p>Expected production bundle at:</p>
    <p><code>${escapedPath}</code></p>
    <p>Build the frontend or launch dev mode from the project root:</p>
    <p><code>./scripts/start.sh --rebuild</code> &nbsp;or&nbsp; <code>./scripts/dev.sh</code></p>
  </div>
</body>
</html>`;
}

function createMainWindow() {
  const iconPath = path.join(__dirname, "assets", "icon.png");
  const windowOptions = {
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: "Educat",
    backgroundColor: "#0f172a",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };

  if (process.platform === "darwin") {
    windowOptions.titleBarStyle = "hiddenInset";
    windowOptions.trafficLightPosition = { x: 14, y: 14 };
  }

  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    if (pendingNavigation && mainWindow && !mainWindow.isDestroyed()) {
      const target = pendingNavigation;
      pendingNavigation = null;
      sendNavigation(target);
    }
  });

  // Open external http/https links in the user's system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url).catch((err) => {
        console.warn("[desktop] Failed to open external URL:", err.message);
      });
    }
    return { action: "deny" };
  });

  // Keep the window on the app itself: a link or redirect must never load a
  // remote page here, where it would get window.learningDesktop.
  const guardNavigation = (event, url) => {
    if (isTrustedAppUrl(url)) return;
    event.preventDefault();
    if (url.startsWith("http://") || url.startsWith("https://")) {
      shell.openExternal(url).catch((err) => {
        console.warn("[desktop] Failed to open external URL:", err.message);
      });
    }
  };
  mainWindow.webContents.on("will-navigate", guardNavigation);
  mainWindow.webContents.on("will-redirect", guardNavigation);

  // Close-to-tray persistence unless the app is explicitly quitting
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (IS_DEV) {
    mainWindow.loadURL(FRONTEND_DEV_URL).catch((err) => {
      console.error("[desktop] Failed to load dev URL:", err);
    });
  } else {
    const distIndex = resolveFrontendDistIndex();
    if (fs.existsSync(distIndex)) {
      mainWindow.loadFile(distIndex).catch((err) => {
        console.error("[desktop] Failed to load frontend dist:", err);
      });
    } else {
      mainWindow
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(
            getMissingBuildHtml(distIndex)
          )}`
        )
        .catch((err) => {
          console.error("[desktop] Failed to load fallback HTML:", err);
        });
    }
  }

  return mainWindow;
}

function sendNavigation({ topicId, view }) {
  if (view) {
    mainWindow.webContents.send("navigate-to-view", view);
  } else {
    mainWindow.webContents.send("navigate-to-topic", topicId);
  }
}

function restoreAndFocusWindow(target = null) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (target) {
      pendingNavigation = target;
    }
    createMainWindow();
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();

  if (process.platform === "darwin") {
    app.focus({ steal: true });
  }
  mainWindow.focus();

  if (target) {
    if (mainWindow.webContents.isLoading()) {
      pendingNavigation = target;
    } else {
      sendNavigation(target);
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Menu Bar / System Tray
// ---------------------------------------------------------------------------
function createTray() {
  if (tray) return;

  const isMac = process.platform === "darwin";
  // Full-color logo. Don't name the macOS file "...Template": macOS would flatten it to a silhouette.
  const iconFile = isMac
    ? path.join(__dirname, "assets", "tray-mac.png")
    : path.join(__dirname, "assets", "tray-icon.png");

  const trayIcon = fs.existsSync(iconFile)
    ? nativeImage.createFromPath(iconFile)
    : nativeImage.createEmpty();

  tray = new Tray(trayIcon);
  tray.setToolTip("Educat");

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Show Educat",
      click: () => restoreAndFocusWindow(),
    },
    {
      label: "Check Due Reminders",
      click: () => {
        checkDueReminders({ manual: true }).catch((err) => {
          console.warn("[desktop] Manual reminder check failed:", err.message);
        });
      },
    },
    {
      label: "Open Backend Health",
      click: () => {
        shell.openExternal(`${BACKEND_URL}/api/health`).catch((err) => {
          console.warn("[desktop] Failed to open health URL:", err.message);
        });
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  if (!isMac) {
    tray.on("click", () => restoreAndFocusWindow());
  }
}

// ---------------------------------------------------------------------------
// 8. Native Notifications, WebSocket /ws/events & 60s Fallback Poll
// ---------------------------------------------------------------------------
function pruneNotifiedReminders(nowMs) {
  for (const [key, seenAt] of notifiedReminders.entries()) {
    if (nowMs - seenAt > REMINDER_DEDUP_TTL_MS) {
      notifiedReminders.delete(key);
    }
  }
}

function showNativeNotification({ title, body, topicId, view }) {
  if (!Notification.isSupported()) {
    return;
  }
  const notification = new Notification({
    title: title || "Educat",
    body: body || "Time for a quick study session.",
    silent: false,
  });

  notification.on("click", () => {
    restoreAndFocusWindow(view || topicId ? { topicId, view } : null);
  });

  notification.show();
}

function showReminderNotification(reminder, { source = "ws" } = {}) {
  if (!reminder || typeof reminder !== "object") {
    return;
  }

  const nowMs = Date.now();
  pruneNotifiedReminders(nowMs);

  const reminderId = reminder.id || "unknown";
  const versionStamp =
    reminder.last_triggered_at || reminder.next_run_at || "due";
  const dedupKey = `${reminderId}:${versionStamp}`;

  const lastSeen = notifiedReminders.get(dedupKey);
  if (lastSeen !== undefined) {
    if (source === "poll") {
      return;
    }
    if (nowMs - lastSeen < WS_DUPLICATE_WINDOW_MS) {
      return;
    }
  }

  notifiedReminders.set(dedupKey, nowMs);

  showNativeNotification({
    title: reminder.title || "Study Reminder",
    body:
      reminder.message ||
      "Pick up where you left off in Educat.",
    topicId: reminder.topic_id || reminder.topicId || null,
    view: reminder.schedule_type === "review_due" ? "recall" : null,
  });
}

async function checkDueReminders({ manual = false } = {}) {
  try {
    const res = await httpGetJson(`${BACKEND_URL}/api/reminders/due`, 3_000);
    const dueList = Array.isArray(res.data) ? res.data : [];

    if (dueList.length > 0) {
      for (const reminder of dueList) {
        showReminderNotification(reminder, { source: manual ? "ws" : "poll" });
      }
    } else if (manual) {
      showNativeNotification({
        title: "Educat",
        body: "You're all caught up — no study reminders are due right now.",
      });
    }
  } catch (err) {
    if (manual) {
      showNativeNotification({
        title: "Educat",
        body: `Could not reach backend at ${BACKEND_URL}.`,
      });
    } else {
      console.debug("[desktop] Due reminder poll skipped:", err.message);
    }
  }
}

function scheduleEventsWsReconnect() {
  if (isQuitting || wsReconnectTimer) {
    return;
  }
  const delay = wsReconnectDelayMs;
  wsReconnectDelayMs = Math.min(wsReconnectDelayMs * 2, 30_000);

  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    connectEventsWebSocket();
  }, delay);
}

function connectEventsWebSocket() {
  if (isQuitting) return;

  if (eventsWs) {
    try {
      eventsWs.removeAllListeners();
      eventsWs.terminate();
    } catch (_err) {
      // Ignore cleanup errors
    }
    eventsWs = null;
  }

  try {
    eventsWs = new WebSocket(BACKEND_WS_EVENTS_URL);
  } catch (err) {
    console.warn("[desktop] Failed to create events WebSocket:", err.message);
    scheduleEventsWsReconnect();
    return;
  }

  eventsWs.on("open", () => {
    wsReconnectDelayMs = 1_000;
    console.log(`[desktop] Connected to ${BACKEND_WS_EVENTS_URL}`);
  });

  eventsWs.on("message", (raw) => {
    try {
      const payload = JSON.parse(raw.toString("utf8"));
      if (payload && payload.type === "reminder.due" && payload.reminder) {
        showReminderNotification(payload.reminder, { source: "ws" });
      }
    } catch (err) {
      console.warn("[desktop] Malformed WS event:", err.message);
    }
  });

  eventsWs.on("error", (err) => {
    console.debug("[desktop] Events WS error:", err.message);
  });

  eventsWs.on("close", () => {
    eventsWs = null;
    if (!isQuitting) {
      scheduleEventsWsReconnect();
    }
  });
}

function startReminderMonitoring() {
  connectEventsWebSocket();

  if (reminderPollTimer) {
    clearInterval(reminderPollTimer);
  }
  reminderPollTimer = setInterval(() => {
    checkDueReminders();
  }, REMINDER_POLL_INTERVAL_MS);

  // Check promptly on launch for any reminders that came due while closed
  checkDueReminders();

  // Check immediately after macOS/Windows sleep-wake (e.g., MacBook lid reopen)
  powerMonitor.on("resume", () => {
    console.log(
      "[desktop] System resumed from sleep; checking due study reminders."
    );
    checkDueReminders();
    if (!eventsWs || eventsWs.readyState !== WebSocket.OPEN) {
      wsReconnectDelayMs = 1_000;
      connectEventsWebSocket();
    }
  });
}

function stopReminderMonitoring() {
  if (reminderPollTimer) {
    clearInterval(reminderPollTimer);
    reminderPollTimer = null;
  }
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (eventsWs) {
    try {
      eventsWs.removeAllListeners();
      eventsWs.close();
    } catch (_err) {
      // Ignore close errors during shutdown
    }
    eventsWs = null;
  }
}

// ---------------------------------------------------------------------------
// 9. Permissions (Phase 2 Speaking Mode Mic Access) & IPC Handlers
// ---------------------------------------------------------------------------
function configureSessionPermissions() {
  const allowedPermissions = new Set([
    "media",
    "audioCapture",
    "microphone",
    "notifications",
  ]);

  const isTrustedOrigin = (origin) => isTrustedAppUrl(origin);

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const origin = details?.requestingUrl || webContents?.getURL() || "";
      if (allowedPermissions.has(permission) && isTrustedOrigin(origin)) {
        callback(true);
        return;
      }
      callback(false);
    }
  );

  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) => {
      // Prefer the full URL: for file:// pages the origin is just "file:///".
      const origin =
        details?.requestingUrl || webContents?.getURL() || requestingOrigin || "";
      return allowedPermissions.has(permission) && isTrustedOrigin(origin);
    }
  );
}

function configureBackendRequestToken() {
  const backendHostPort = `${BACKEND_HOST}:${BACKEND_PORT}`;
  const filter = {
    urls: [`http://${backendHostPort}/*`, `ws://${backendHostPort}/*`],
  };
  session.defaultSession.webRequest.onBeforeSendHeaders(
    filter,
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          "X-Harness-Token": BACKEND_API_TOKEN,
        },
      });
    }
  );
}

function registerIpcHandlers() {
  ipcMain.handle("show-notification", (_event, payload) => {
    if (!payload || typeof payload !== "object") {
      return;
    }
    showNativeNotification({
      title: payload.title,
      body: payload.body,
      topicId: payload.topicId || null,
    });
  });

  ipcMain.handle("open-path", async (_event, targetPath) => {
    if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
      return;
    }
    // Callers only open folders (labs, exports, data). shell.openPath on a
    // file or bundle would launch it (e.g. an .app or .command), so anything
    // that is not a plain folder is only revealed in Finder.
    let realPath;
    try {
      realPath = fs.realpathSync(path.resolve(targetPath));
    } catch (_err) {
      throw new Error(`Path does not exist: ${targetPath}`);
    }
    const isPlainFolder =
      fs.statSync(realPath).isDirectory() && path.extname(realPath) === "";
    if (!isPlainFolder) {
      shell.showItemInFolder(realPath);
      return;
    }
    const errMsg = await shell.openPath(realPath);
    if (errMsg) {
      throw new Error(errMsg);
    }
  });

  ipcMain.handle("get-app-info", () => ({
    version: app.getVersion(),
    platform: process.platform,
    backendUrl: BACKEND_URL,
  }));

  ipcMain.handle("request-mic-permission", async () => {
    if (process.platform === "darwin") {
      const currentStatus = systemPreferences.getMediaAccessStatus("microphone");
      if (currentStatus === "granted") {
        return { granted: true, status: currentStatus };
      }
      const granted = await systemPreferences.askForMediaAccess("microphone");
      const updatedStatus = systemPreferences.getMediaAccessStatus("microphone");
      return { granted, status: updatedStatus };
    }
    return { granted: true, status: "granted" };
  });
}

// ---------------------------------------------------------------------------
// 10. App Lifecycle Bootstrapping
// ---------------------------------------------------------------------------
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    restoreAndFocusWindow();
  });

  app.whenReady().then(async () => {
    if (process.platform === "darwin" && app.dock) {
      const dockIconPath = path.join(__dirname, "assets", "icon.png");
      if (fs.existsSync(dockIconPath)) {
        const dockIcon = nativeImage.createFromPath(dockIconPath);
        if (!dockIcon.isEmpty()) {
          app.dock.setIcon(dockIcon);
        }
      }
    }

    configureSessionPermissions();
    configureBackendRequestToken();
    registerIpcHandlers();

    await ensureBackendRunning();

    createTray();
    createMainWindow();
    startReminderMonitoring();
  });

  app.on("activate", () => {
    restoreAndFocusWindow();
  });

  // Keep running in the macOS Menu Bar / Windows System Tray until explicit Quit
  app.on("window-all-closed", () => {
    // Intentionally empty: reminders and tray stay active in the background
  });

  app.on("before-quit", (event) => {
    isQuitting = true;
    stopReminderMonitoring();

    if (backendProcess) {
      event.preventDefault();
      stopBackend()
        .catch((err) => {
          console.error("[desktop] Error while stopping backend:", err);
        })
        .finally(() => {
          app.quit();
        });
    }
  });
}
