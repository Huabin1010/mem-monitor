'use strict';

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  globalShortcut,
  shell,
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { execFile, spawn } = require('child_process');
const { sample } = require('./metrics');
const { resolveLocale, translate, LOCALES } = require('./locales');
const { resolveProcessIcon } = require('./icons');
const { fetchLatestRelease, isNewerVersion } = require('./updates');
const { reclaim, capabilities } = require('./reclaim');

const ROOT = path.join(__dirname, '..');
const DEB_ROOT = '/opt/mem-monitor';
const IS_DEB_INSTALL = __dirname === path.join(DEB_ROOT, 'src');
const PKEXEC = '/usr/bin/pkexec';
const DPKG = '/usr/bin/dpkg';
const LAUNCHER = '/usr/bin/mem-monitor';
const MAX_UPDATE_BYTES = 512 * 1024 * 1024;
const GITHUB_REPO = 'Huabin1010/mem-monitor';
const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_START_DELAY_MS = 6000;
const RECLAIM_COOLDOWN_MS = 30 * 1000;
let lastReclaimAt = 0;
let reclaimInFlight = false;

// Older builds used the Chinese product name for the userData folder. Carry
// settings over to the English folder on first launch so existing users keep
// their position, size and preferences.
(function migrateUserData() {
  try {
    const legacy = path.join(app.getPath('appData'), '内存监控');
    const current = app.getPath('userData');
    const legacyConfig = path.join(legacy, 'config.json');
    const currentConfig = path.join(current, 'config.json');
    if (legacy !== current && fs.existsSync(legacyConfig) && !fs.existsSync(currentConfig)) {
      fs.mkdirSync(current, { recursive: true });
      fs.copyFileSync(legacyConfig, currentConfig);
    }
  } catch {
    // A failed migration must never block startup.
  }
})();

const ANCHOR = { right: 16, top: 12 };
// 窗体内留给阴影的非对称留白：大模糊 + 负扩散，需要更宽的扩散空间
const INSETS = {
  collapsed: { top: 12, right: 16, bottom: 40, left: 28 },
  expanded: { top: 12, right: 16, bottom: 56, left: 34 },
};
const HISTORY_LEN = 60;
// Slightly longer, symmetric curves so the window grows at a steady pace instead
// of snapping open and then coasting.
const ANIM_MS = { expand: 320, collapse: 220 };

const CARD_SIZE = {
  expanded: { w: 378, h: 800 },
};

const PILL_BASE = { w: 104, h: 38 };
const PILL_SCALE_DEFAULT = 1.2;
const PILL_SCALE_MIN = 1;
const PILL_SCALE_MAX = 1.6;

function pillScale() {
  const value = Number(config.pillScale);
  if (!Number.isFinite(value)) return PILL_SCALE_DEFAULT;
  return Math.min(PILL_SCALE_MAX, Math.max(PILL_SCALE_MIN, value));
}

function collapsedCard() {
  const scale = pillScale();
  return { w: Math.round(PILL_BASE.w * scale), h: Math.round(PILL_BASE.h * scale) };
}

function cardFor(nextMode) {
  return nextMode === 'expanded' ? CARD_SIZE.expanded : collapsedCard();
}

// Wayland 下必须走 XWayland（由 bin/mem-monitor 设置 ELECTRON_OZONE_PLATFORM_HINT），
// 否则合成器会忽略 setBounds，窗口无法固定在右上角。
if (
  process.env.XDG_SESSION_TYPE === 'wayland' &&
  process.env.ELECTRON_OZONE_PLATFORM_HINT !== 'x11' &&
  !process.argv.includes('--ozone-platform=x11')
) {
  console.warn('Tip: start via `npm start` or `bin/mem-monitor` to enable XWayland window positioning.');
}

// 这台机器的 GPU 进程会因 nvidia/mesa 驱动崩溃，2D 小组件用软件渲染更稳。
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('enable-transparent-visuals');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // 已在运行（例如开机自启和用户点击图标同时发生）：唤起现有窗口后正常退出
  app.on('ready', () => app.exit(0));
}

const DEBUG = process.env.MEM_MONITOR_DEBUG === '1';
function debugLog(...args) {
  if (DEBUG) console.log('[mem-monitor]', ...args);
}
if (DEBUG) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.MEM_MONITOR_DEBUG_PORT || '9222');
}

let win = null;
let tray = null;
let mode = 'collapsed';
let tickTimer = null;
let lastStats = null;
let quitting = false;
let drag = null;
let boundsAnim = null;
let locale = 'en-US';
let currentTheme = 'light';
let updateTimer = null;
let updateKickoff = null;
let updateRequestSeq = 0;
let updateInstallInFlight = false;
let updateState = {
  status: 'idle',
  currentVersion: app.getVersion(),
  latestVersion: null,
  releaseName: null,
  releaseUrl: null,
  debUrl: null,
  debName: null,
  debDigest: null,
  canInstall: false,
  installError: null,
  checkedAt: null,
  error: null,
  enabled: true,
};

const history = { usage: [], cache: [] };
const processIcons = new Map();

const config = {
  autoCollapse: true,
  alertEnabled: true,
  refreshSeconds: 1,
  // 悬浮球缩放比例（1 ~ 1.6），默认比原始尺寸略大
  pillScale: PILL_SCALE_DEFAULT,
  // 悬浮球卡片右上角的屏幕坐标；-1 表示使用默认右上角
  anchorRight: -1,
  anchorTop: -1,
  // 'auto' 跟随系统语言，或使用 LOCALES 中的语言代码
  language: 'auto',
  // 'auto' 跟随系统主题，或 'light' / 'dark'
  theme: 'auto',
  // 是否每天自动检查 GitHub 上的新版本
  checkUpdates: true,
};

function T(key, vars) {
  return translate(locale, key, vars);
}

function i18nPayload() {
  const systemLocale = app.getLocale();
  return {
    locale,
    systemLocale,
    preference: config.language,
    supported: Object.keys(LOCALES),
    dict: LOCALES[locale],
  };
}

function applyLanguage() {
  locale = resolveLocale(config.language, app.getLocale());
  if (win && !win.isDestroyed()) win.setTitle(T('app.name'));
  if (tray) tray.setToolTip(formatTrayTip(lastStats));
  refreshTrayMenu();
  send('i18n', i18nPayload());
  if (lastStats) tick();
}

function themePayload() {
  return {
    preference: config.theme,
    theme: currentTheme,
    systemDark: nativeTheme.shouldUseDarkColors,
  };
}

function syncThemeSource() {
  const preference = config.theme === 'light' || config.theme === 'dark' ? config.theme : 'system';
  nativeTheme.themeSource = preference;
  currentTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function applyTheme() {
  syncThemeSource();
  send('theme', themePayload());
}

function updatePayload() {
  return {
    ...updateState,
    enabled: Boolean(config.checkUpdates),
    currentVersion: app.getVersion(),
    installKind: IS_DEB_INSTALL ? 'deb' : 'user',
    repoUrl: GITHUB_REPO_URL,
  };
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch, enabled: Boolean(config.checkUpdates) };
  send('update', updatePayload());
  refreshTrayMenu();
}

function safeReleaseUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return null;
    if (!parsed.pathname.startsWith(`/${GITHUB_REPO}/releases`)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function openReleasePage(url) {
  const target = safeReleaseUrl(url) || safeReleaseUrl(updateState.releaseUrl) || `${GITHUB_REPO_URL}/releases`;
  shell.openExternal(target).catch((error) => {
    console.error('Failed to open release page:', error);
  });
  return true;
}

// Only follow links that belong to this repository's release assets. GitHub
// redirects asset downloads to *.githubusercontent.com, so both forms are
// accepted while everything else is rejected.
function safeDownloadUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname;
    if (host === 'github.com') {
      if (!parsed.pathname.startsWith(`/${GITHUB_REPO}/releases/download/`)) return null;
      return parsed.toString();
    }
    if (host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('download'));
      return;
    }
    const target = safeDownloadUrl(url);
    if (!target) {
      reject(new Error('download'));
      return;
    }
    const request = https.get(
      target,
      {
        headers: { 'User-Agent': `mem-monitor/${app.getVersion()}` },
        timeout: 30000,
      },
      (response) => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
          const next = response.headers.location;
          response.resume();
          if (!next) {
            reject(new Error('download'));
            return;
          }
          downloadFile(new URL(next, target).toString(), dest, redirects + 1).then(resolve, reject);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error('download'));
          return;
        }
        const length = Number(response.headers['content-length'] || 0);
        if (length > MAX_UPDATE_BYTES) {
          response.resume();
          reject(new Error('download'));
          return;
        }
        const out = fs.createWriteStream(dest, { mode: 0o600 });
        let received = 0;
        response.on('data', (chunk) => {
          received += chunk.length;
          if (received > MAX_UPDATE_BYTES) {
            request.destroy();
            out.destroy();
            reject(new Error('download'));
          }
        });
        response.on('error', (error) => {
          out.destroy();
          reject(error);
        });
        out.on('error', reject);
        out.on('finish', () => out.close(() => resolve(received)));
        response.pipe(out);
      }
    );
    request.on('timeout', () => request.destroy(new Error('download')));
    request.on('error', () => reject(new Error('download')));
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function runDpkgInstall(file) {
  return new Promise((resolve, reject) => {
    execFile(
      PKEXEC,
      [DPKG, '--install', file],
      { timeout: 300000, maxBuffer: 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        if (error.killed) {
          reject(new Error('timeout'));
          return;
        }
        const text = `${stderr || ''} ${error.message || ''}`;
        if (/authentication agent|not authorized|cancel|dismiss|denied/i.test(text)) {
          reject(new Error('denied'));
          return;
        }
        console.error('dpkg failed:', text);
        reject(new Error('failed'));
      }
    );
  });
}

async function installUpdate() {
  if (updateInstallInFlight) return updatePayload();
  if (!IS_DEB_INSTALL || !updateState.canInstall || updateState.status === 'installed') {
    return updatePayload();
  }

  const url = safeDownloadUrl(updateState.debUrl);
  const digest = String(updateState.debDigest || '')
    .replace(/^sha256:/i, '')
    .toLowerCase();
  if (!url || !/^[0-9a-f]{64}$/.test(digest)) return updatePayload();

  const file = path.join(os.tmpdir(), updateState.debName || 'mem-monitor-update.deb');
  updateInstallInFlight = true;
  try {
    setUpdateState({ status: 'downloading', installError: null });
    await downloadFile(url, file);
    const actual = await sha256File(file);
    if (actual !== digest) throw new Error('checksum');
    setUpdateState({ status: 'installing' });
    await runDpkgInstall(file);
    setUpdateState({ status: 'installed', installError: null });
  } catch (error) {
    const code = ['download', 'checksum', 'denied', 'timeout', 'failed'].includes(error.message)
      ? error.message
      : 'failed';
    if (code === 'failed') console.error('Update install failed:', error.message);
    setUpdateState({ status: 'available', installError: code });
  } finally {
    updateInstallInFlight = false;
    fs.promises.rm(file, { force: true }).catch(() => {});
  }
  return updatePayload();
}

function checkForUpdates({ manual = false } = {}) {
  if (!manual && !config.checkUpdates) return Promise.resolve(updatePayload());
  if (updateState.status === 'checking') return Promise.resolve(updatePayload());

  const requestId = ++updateRequestSeq;
  updateState = { ...updateState, status: 'checking', error: null, enabled: Boolean(config.checkUpdates) };
  send('update', updatePayload());
  refreshTrayMenu();

  const currentVersion = app.getVersion();
  return fetchLatestRelease({
    repo: GITHUB_REPO,
    userAgent: `mem-monitor/${currentVersion}`,
  })
    .then((release) => {
      if (requestId !== updateRequestSeq) return updatePayload();
      const available = isNewerVersion(release.version, currentVersion);
      const deb = (release.assets || []).find((asset) => /\.deb$/i.test(asset.name));
      const digest = deb && /^sha256:[0-9a-f]{64}$/i.test(deb.digest || '') ? deb.digest : null;
      setUpdateState({
        status: available ? 'available' : 'up-to-date',
        currentVersion,
        latestVersion: release.version,
        releaseName: release.name,
        releaseUrl: release.url,
        debUrl: available && deb ? deb.url : null,
        debName: available && deb ? deb.name : null,
        debDigest: available ? digest : null,
        canInstall: Boolean(available && IS_DEB_INSTALL && deb && digest),
        installError: null,
        checkedAt: Date.now(),
        error: null,
      });
      debugLog('update check:', release.version, available ? 'available' : 'up-to-date');
      return updatePayload();
    })
    .catch((error) => {
      if (requestId !== updateRequestSeq) return updatePayload();
      console.warn('Update check failed:', error.message);
      setUpdateState({
        status: 'error',
        currentVersion,
        checkedAt: Date.now(),
        error: error.message,
      });
      return updatePayload();
    });
}

function stopUpdateSchedule() {
  if (updateTimer) clearInterval(updateTimer);
  if (updateKickoff) clearTimeout(updateKickoff);
  updateTimer = null;
  updateKickoff = null;
}

function scheduleUpdateChecks({ immediate = false } = {}) {
  stopUpdateSchedule();
  if (!config.checkUpdates) return;
  if (immediate) {
    checkForUpdates();
  } else {
    updateKickoff = setTimeout(() => checkForUpdates(), UPDATE_START_DELAY_MS);
  }
  updateTimer = setInterval(() => checkForUpdates(), UPDATE_INTERVAL_MS);
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    for (const key of Object.keys(config)) {
      if (typeof raw[key] === typeof config[key]) config[key] = raw[key];
    }
  } catch {
    // 首次运行没有配置文件
  }
  if (config.theme !== 'auto' && config.theme !== 'light' && config.theme !== 'dark') {
    config.theme = 'auto';
  }
  config.pillScale = pillScale();
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`);
  } catch (error) {
    console.error('Failed to save config:', error);
  }
}

function normalizeAnchor(anchor) {
  const area = screen.getPrimaryDisplay().workArea;
  const card = collapsedCard();
  const inset = INSETS.collapsed;
  const minRight = area.x + inset.left + card.w;
  const maxRight = area.x + area.width - inset.right;
  const minTop = area.y + inset.top;
  const maxTop = area.y + area.height - inset.bottom - card.h;
  return {
    right: Math.min(maxRight, Math.max(minRight, Math.round(anchor.right))),
    top: Math.min(maxTop, Math.max(minTop, Math.round(anchor.top))),
  };
}

function getAnchor() {
  const area = screen.getPrimaryDisplay().workArea;
  const fallback = {
    right: area.x + area.width - ANCHOR.right,
    top: area.y + ANCHOR.top,
  };
  if (
    Number.isFinite(config.anchorRight) &&
    Number.isFinite(config.anchorTop) &&
    config.anchorRight > 0 &&
    config.anchorTop > 0
  ) {
    return normalizeAnchor({ right: config.anchorRight, top: config.anchorTop });
  }
  return normalizeAnchor(fallback);
}

function collapsedBounds(anchor) {
  const card = collapsedCard();
  const inset = INSETS.collapsed;
  return {
    x: anchor.right - card.w - inset.left,
    y: anchor.top - inset.top,
    width: card.w + inset.left + inset.right,
    height: card.h + inset.top + inset.bottom,
  };
}

function expandedBounds(anchor) {
  const area = screen.getPrimaryDisplay().workArea;
  const card = CARD_SIZE.expanded;
  const inset = INSETS.expanded;
  const pill = collapsedCard();

  // 优先让面板右上角与悬浮球右上角对齐；左侧放不下时改为向右展开
  let left = anchor.right - card.w;
  if (left - inset.left < area.x) left = anchor.right - pill.w;
  left = Math.min(Math.max(left, area.x + inset.left), area.x + area.width - inset.right - card.w);

  // 下方放不下时以上方展开（面板底部对齐悬浮球底部）
  let top = anchor.top;
  if (top + card.h > area.y + area.height - inset.bottom) top = anchor.top + pill.h - card.h;
  top = Math.min(Math.max(top, area.y + inset.top), area.y + area.height - inset.bottom - card.h);

  return {
    x: Math.round(left - inset.left),
    y: Math.round(top - inset.top),
    width: card.w + inset.left + inset.right,
    height: card.h + inset.top + inset.bottom,
  };
}

function boundsFor(nextMode) {
  const anchor = getAnchor();
  return nextMode === 'expanded' ? expandedBounds(anchor) : collapsedBounds(anchor);
}

// 面板可能向下展开（悬浮球在屏幕上方）或向上展开（悬浮球在下方），
// 收起按钮的箭头要朝着窗口实际缩回的那条边。
function collapseDirection() {
  const anchor = getAnchor();
  const expanded = expandedBounds(anchor);
  const collapsed = collapsedBounds(anchor);
  return { vertical: Math.abs(expanded.y - collapsed.y) <= 1 ? 'up' : 'down' };
}

function sendCollapseDir() {
  send('collapse-dir', collapseDirection());
}

function cancelBoundsAnim() {
  if (boundsAnim) {
    clearInterval(boundsAnim.timer);
    boundsAnim = null;
  }
}

function finishBoundsAnim() {
  if (!boundsAnim) return;
  const { target, done } = boundsAnim;
  cancelBoundsAnim();
  if (win && !win.isDestroyed()) win.setBounds(target, false);
  if (done) done();
}

const easeInOutSine = (t) => (1 - Math.cos(Math.PI * t)) / 2;

function animateBounds(target, duration, easing, done) {
  cancelBoundsAnim();
  if (!win || win.isDestroyed()) return;
  if (duration <= 0) {
    win.setBounds(target, false);
    if (done) done();
    return;
  }
  const start = win.getBounds();
  const startedAt = performance.now();
  boundsAnim = {
    target,
    done,
    timer: setInterval(() => {
      if (!win || win.isDestroyed()) {
        cancelBoundsAnim();
        return;
      }
      const progress = Math.min(1, (performance.now() - startedAt) / duration);
      const eased = easing(progress);
      win.setBounds(
        {
          x: Math.round(start.x + (target.x - start.x) * eased),
          y: Math.round(start.y + (target.y - start.y) * eased),
          width: Math.round(start.width + (target.width - start.width) * eased),
          height: Math.round(start.height + (target.height - start.height) * eased),
        },
        false
      );
      if (progress >= 1) finishBoundsAnim();
    }, 8),
  };
}

function persistAnchor() {
  if (!win || win.isDestroyed()) return;
  const [x, y] = win.getPosition();
  const card = cardFor(mode);
  const inset = INSETS[mode];
  const anchor = normalizeAnchor({ right: x + inset.left + card.w, top: y + inset.top });
  config.anchorRight = anchor.right;
  config.anchorTop = anchor.top;
  saveConfig();
}

function resetAnchor() {
  finishBoundsAnim();
  config.anchorRight = -1;
  config.anchorTop = -1;
  saveConfig();
  if (win && !win.isDestroyed()) win.setBounds(boundsFor(mode), false);
  sendCollapseDir();
  refreshTrayMenu();
}

function startDrag() {
  if (!win || win.isDestroyed()) return;
  finishBoundsAnim();
  const [winX, winY] = win.getPosition();
  drag = { winX, winY, active: false };
  debugLog('drag-start at', winX, winY);
}

function moveDragTo(dx, dy) {
  if (!drag || !win || win.isDestroyed()) return;
  if (!drag.active && Math.hypot(dx, dy) < 4) return;
  if (!drag.active) debugLog('drag activated');
  drag.active = true;
  const area = screen.getPrimaryDisplay().workArea;
  const [w, h] = win.getSize();
  const nextX = Math.min(Math.max(drag.winX + dx, area.x), area.x + area.width - w);
  const nextY = Math.min(Math.max(drag.winY + dy, area.y), area.y + area.height - h);
  win.setPosition(Math.round(nextX), Math.round(nextY), false);
}

function stopDrag(persist) {
  if (!drag) return false;
  const wasActive = drag.active;
  drag = null;
  debugLog('drag-end persist=', persist, 'active=', wasActive);
  if (persist && wasActive) {
    persistAnchor();
    if (mode === 'expanded') sendCollapseDir();
  }
  return wasActive;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function pinToAllWorkspaces() {
  if (!win || win.isDestroyed()) return;
  try {
    // 必须在窗口 map 之后调用，否则 Mutter 会忽略工作区设置
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // 某些窗口管理器不支持
  }
  try {
    win.setAlwaysOnTop(true, 'screen-saver');
  } catch {
    // 忽略
  }
}

function setMode(nextMode, { focus = true } = {}) {
  if (!win || win.isDestroyed()) return;
  if (nextMode !== 'collapsed' && nextMode !== 'expanded') return;
  if (drag) stopDrag(false);
  debugLog('setMode', nextMode, 'focused=', win.isFocused());
  const changed = nextMode !== mode;
  if (!changed) {
    if (nextMode === 'expanded' && focus) {
      win.show();
      win.focus();
    }
    return;
  }
  cancelBoundsAnim();
  const target = boundsFor(nextMode);
  mode = nextMode;
  refreshTrayMenu();

  if (nextMode === 'expanded') {
    sendCollapseDir();
    send('mode', 'expanded');
    send('anim', { type: 'expand' });
    if (focus) {
      win.show();
      win.focus();
    } else {
      win.showInactive();
    }
    animateBounds(target, ANIM_MS.expand, easeInOutSine, () => send('anim', { type: 'idle' }));
    tick();
  } else {
    // 收起时先保留面板内容，等窗口缩到悬浮球大小再切换布局
    send('anim', { type: 'collapse' });
    animateBounds(target, ANIM_MS.collapse, easeInOutSine, () => {
      send('mode', 'collapsed');
      send('anim', { type: 'idle' });
    });
  }
}

function toggleMode() {
  setMode(mode === 'expanded' ? 'collapsed' : 'expanded');
}

function formatTrayTip(stats) {
  if (!stats) return T('app.name');
  const percent = stats.mem.percent.toFixed(0);
  const used = (stats.mem.used / 1024 ** 3).toFixed(1);
  const total = (stats.mem.total / 1024 ** 3).toFixed(0);
  return T('tray.tip', {
    percent,
    used,
    total,
    state: T(`pressure.${stats.pressure.level}`),
  });
}

function cachedIcons() {
  const map = {};
  for (const [key, dataUrl] of processIcons) {
    if (dataUrl) map[key] = dataUrl;
  }
  return map;
}

function publishIcons(processes) {
  const fresh = {};
  let hasNew = false;
  for (const proc of processes || []) {
    if (!proc || !proc.key || processIcons.has(proc.key)) continue;
    const dataUrl = resolveProcessIcon(proc);
    processIcons.set(proc.key, dataUrl);
    if (dataUrl) {
      fresh[proc.key] = dataUrl;
      hasNew = true;
    }
  }
  if (hasNew) send('icons', fresh);
}

function tick() {
  if (!win || win.isDestroyed()) return;
  const stats = sample({ withProcesses: mode === 'expanded', locale });
  stats.mode = mode;
  stats.config = { ...config };

  const usageValue = Number(stats.mem.percent.toFixed(1));
  const cacheValue = Number(stats.mem.cachePercent.toFixed(1));
  if (history.usage.length === 0) {
    // 首次采样时铺满 60 个点，打开面板即可看到完整的趋势基线
    history.usage = Array(HISTORY_LEN).fill(usageValue);
    history.cache = Array(HISTORY_LEN).fill(cacheValue);
  } else {
    history.usage.push(usageValue);
    history.cache.push(cacheValue);
    while (history.usage.length > HISTORY_LEN) {
      history.usage.shift();
      history.cache.shift();
    }
  }
  stats.history = {
    usage: history.usage.slice(),
    cache: history.cache.slice(),
  };

  lastStats = stats;
  send('stats', stats);
  if (mode === 'expanded' && stats.processes.length) {
    setImmediate(() => publishIcons(stats.processes));
  }
  if (tray) tray.setToolTip(formatTrayTip(stats));
}

function startTicker() {
  if (tickTimer) clearInterval(tickTimer);
  const period = Math.max(1, Number(config.refreshSeconds) || 1) * 1000;
  tickTimer = setInterval(tick, period);
  tick();
}

function autostartFile() {
  return path.join(os.homedir(), '.config', 'autostart', 'mem-monitor.desktop');
}

function executableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Prefer the packaged launcher: it sets the ozone hint and decides whether the
// sandbox needs disabling. Starting the bare Electron binary works too, but it
// has to repeat those decisions here and breaks when the install layout changes.
function autostartCommand() {
  const candidates = [];
  if (IS_DEB_INSTALL) candidates.push(LAUNCHER);
  candidates.push(path.join(ROOT, 'bin', 'mem-monitor'));
  for (const candidate of candidates) {
    if (executableFile(candidate)) return `"${candidate}"`;
  }
  return `env ELECTRON_OZONE_PLATFORM_HINT=x11 "${process.execPath}" "${app.getAppPath()}" --ozone-platform=x11`;
}

// Repoint an existing entry after the app moves between a git checkout, a user
// install and the deb package; otherwise login keeps launching a stale copy.
function repairAutostartEntry() {
  const file = autostartFile();
  try {
    const wanted = autostartWanted();
    const exists = fs.existsSync(file);
    // 偏好说开启但入口丢失：重建，保证 autostart.json 与 .desktop 始终一致
    if (wanted === true && !exists) {
      setAutostart(true);
      debugLog('autostart entry restored');
      return;
    }
    if (!exists) return;
    const expected = `Exec=${autostartCommand()}`;
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.split('\n').includes(expected)) return;
    // 入口存在但指向旧位置：按偏好决定是否重写（未记录偏好时视为开启，沿用旧行为）
    if (wanted === false) return;
    setAutostart(true);
    debugLog('autostart entry repointed');
  } catch (error) {
    console.error('Failed to repair autostart entry:', error);
  }
}

function autostartEnabled() {
  return fs.existsSync(autostartFile());
}

// 单一事实源：autostart.json 记录用户意愿；~/.config/autostart/mem-monitor.desktop
// 是派生状态。启动时 repairAutostartEntry 会把两者对齐。

// 用户关闭面板不会改变“开机自启”的意愿，只有主动关掉开关或执行退出才记录，
// 记在 ~/.config/Memory Monitor/ 而不是 ~/.config/autostart，避免被手动清理自启项时误删。
function autostartStateFile() {
  return path.join(app.getPath('userData'), 'autostart.json');
}

function autostartWanted() {
  try {
    const raw = JSON.parse(fs.readFileSync(autostartStateFile(), 'utf8'));
    return typeof raw.enabled === 'boolean' ? raw.enabled : null;
  } catch {
    return null;
  }
}

function setAutostartWanted(enabled) {
  try {
    fs.mkdirSync(path.dirname(autostartStateFile()), { recursive: true });
    fs.writeFileSync(autostartStateFile(), `${JSON.stringify({ enabled }, null, 2)}\n`);
  } catch (error) {
    console.error('Failed to save autostart preference:', error);
  }
}

function setAutostart(enabled) {
  setAutostartWanted(enabled);
  const file = autostartFile();
  if (!enabled) {
    try {
      fs.unlinkSync(file);
    } catch {
      // 文件本来就不存在
    }
    refreshTrayMenu();
    return;
  }
  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${T('app.name')}`,
    `Comment=${T('autostart.comment')}`,
    `Exec=${autostartCommand()}`,
    'Terminal=false',
    'StartupNotify=false',
    'X-GNOME-Autostart-enabled=true',
    'X-GNOME-Autostart-Delay=3',
    '',
  ].join('\n');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, entry);
  } catch (error) {
    console.error('Failed to write autostart entry:', error);
  }
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const template = [
    {
      label: mode === 'expanded' ? T('tray.collapse') : T('tray.open'),
      click: () => toggleMode(),
    },
    { type: 'separator' },
  ];

  if (updateState.status === 'available' && updateState.latestVersion) {
    template.push({
      label: T('tray.update', { version: updateState.latestVersion }),
      click: () => openReleasePage(),
    });
  } else {
    template.push({
      label: updateState.status === 'checking' ? T('tray.checking') : T('tray.checkUpdates'),
      enabled: updateState.status !== 'checking',
      click: () => checkForUpdates({ manual: true }),
    });
  }

  template.push({ type: 'separator' }, { label: T('tray.quit'), click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function updateConfig(key, value) {
  if (!(key in config) || typeof config[key] !== typeof value) return config;
  if (key === 'theme' && value !== 'auto' && value !== 'light' && value !== 'dark') return config;
  config[key] = value;
  if (key === 'pillScale') config.pillScale = pillScale();
  saveConfig();
  send('config', { ...config });
  if (key === 'theme') applyTheme();
  if (key === 'checkUpdates') {
    if (config.checkUpdates) {
      scheduleUpdateChecks({ immediate: true });
    } else {
      updateRequestSeq += 1;
      stopUpdateSchedule();
      setUpdateState({
        status: 'disabled',
        latestVersion: null,
        releaseName: null,
        releaseUrl: null,
        error: null,
        checkedAt: null,
      });
    }
  }
  if (key === 'pillScale' && win && !win.isDestroyed()) {
    // 尺寸变化后立刻按新尺寸重排窗口，保持右上角锚点不动
    finishBoundsAnim();
    win.setBounds(boundsFor(mode), false);
  }
  refreshTrayMenu();
  if (key === 'language') applyLanguage();
  return config;
}

function createTray() {
  // GNOME AppIndicator 用窗口的 icon / StartupWMClass 把托盘项和桌面入口关联起来；
  // 不显式设置时 Electron 的默认类名会关联到一个不存在的 .desktop，导致托盘项空白。
  try {
    app.setDesktopName('mem-monitor.desktop');
  } catch (error) {
    console.error('Failed to set desktop file name:', error);
  }
  try {
    const image = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png'));
    tray = new Tray(image);
    tray.setToolTip(T('app.name'));
    refreshTrayMenu();
    tray.on('click', () => toggleMode());
  } catch (error) {
    console.error('Failed to create tray icon (GNOME may need the AppIndicator extension):', error);
  }
}

function createWindow() {
  win = new BrowserWindow({
    ...boundsFor('collapsed'),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    // skipTaskbar 在 Linux 上是空操作，用 toolbar 窗口类型让 Mutter 不把窗口算进 Dock / 任务栏
    type: 'toolbar',
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    acceptFirstMouse: true,
    icon: nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')),
    title: T('app.name'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('show', () => setTimeout(pinToAllWorkspaces, 60));

  const tab = process.env.MEM_MONITOR_TAB;
  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (DEBUG) params.set('debug', '1');
  params.set('theme', currentTheme);
  const search = params.toString();
  win.loadFile(
    path.join(__dirname, 'renderer', 'index.html'),
    search ? { search: `?${search}` } : undefined
  );

  if (DEBUG) {
    win.webContents.on('console-message', (event) => {
      console.log('[renderer]', event.message);
    });
    win.on('focus', () => debugLog('window focus'));
    win.on('blur', () => debugLog('window blur'));
    win.webContents.on('did-finish-load', () => debugLog('did-finish-load'));
  }

  win.once('ready-to-show', () => {
    win.showInactive();
    setTimeout(pinToAllWorkspaces, 60);
    startTicker();
  });

  win.on('blur', () => {
    if (mode !== 'expanded' || !config.autoCollapse) return;
    setTimeout(() => {
      if (mode !== 'expanded' || !win || win.isDestroyed()) return;
      if (win.isFocused() || win.webContents.isDevToolsOpened()) return;
      setMode('collapsed', { focus: false });
    }, 140);
  });

  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    setMode('collapsed', { focus: false });
  });

  win.webContents.on('did-finish-load', () => {
    send('i18n', i18nPayload());
    if (lastStats) send('stats', lastStats);
    sendCollapseDir();
    send('mode', mode);
    send('config', { ...config });
    send('theme', themePayload());
    send('update', updatePayload());
    const icons = cachedIcons();
    if (Object.keys(icons).length) send('icons', icons);
  });

  const reapplyBounds = () => {
    finishBoundsAnim();
    if (win && !win.isDestroyed()) win.setBounds(boundsFor(mode), false);
    sendCollapseDir();
  };
  screen.on('display-metrics-changed', reapplyBounds);
  screen.on('display-added', reapplyBounds);
  screen.on('display-removed', reapplyBounds);

  if (process.env.MEM_MONITOR_SNAPSHOT) runSnapshot();
}

function runSnapshot() {
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (process.env.MEM_MONITOR_MODE === 'collapsed') {
        setMode('collapsed', { focus: false });
      } else {
        setMode('expanded', { focus: false });
      }
      setTimeout(async () => {
        try {
          const click = async (selector) => {
            try {
              await win.webContents.executeJavaScript(
                `document.querySelector(${JSON.stringify(selector)})?.click();`
              );
            } catch (error) {
              console.error('snapshot click failed:', selector, error);
            }
          };
          if (process.env.MEM_MONITOR_SNAPSHOT_CLEAN === '1') {
            await click('#btnClean');
            await new Promise((resolve) => setTimeout(resolve, 400));
          }
          if (process.env.MEM_MONITOR_SNAPSHOT_RECLAIM) {
            await click(
              process.env.MEM_MONITOR_SNAPSHOT_RECLAIM === 'system' ? '#btnDeepClean' : '#btnQuickClean'
            );
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
          const image = await win.webContents.capturePage();
          fs.writeFileSync(process.env.MEM_MONITOR_SNAPSHOT, image.toPNG());
          console.log('snapshot written:', process.env.MEM_MONITOR_SNAPSHOT);
        } catch (error) {
          console.error('snapshot failed:', error);
        }
        if (process.env.MEM_MONITOR_SNAPSHOT_EXIT === '1') app.quit();
      }, Number(process.env.MEM_MONITOR_SNAPSHOT_DELAY) || 1800);
    }, 1200);
  });
}

ipcMain.on('set-mode', (_event, nextMode, focus) => {
  setMode(nextMode, { focus: focus !== false });
});

ipcMain.on('reset-position', () => resetAnchor());

ipcMain.on('refresh', () => tick());

ipcMain.on('drag-start', () => startDrag());
ipcMain.on('drag-move', (_event, dx, dy) => moveDragTo(Number(dx) || 0, Number(dy) || 0));
ipcMain.on('drag-end', (_event, dragged) => stopDrag(Boolean(dragged)));

ipcMain.handle('get-stats', () => lastStats);
ipcMain.handle('get-config', () => ({ ...config }));
ipcMain.handle('get-i18n', () => i18nPayload());
ipcMain.handle('set-config', (_event, key, value) => updateConfig(key, value));
ipcMain.handle('get-autostart', () => autostartEnabled());
ipcMain.handle('set-autostart', (_event, enabled) => {
  setAutostart(Boolean(enabled));
  return autostartEnabled();
});
ipcMain.handle('get-update', () => updatePayload());
ipcMain.handle('check-updates', () => checkForUpdates({ manual: true }));
ipcMain.handle('open-release', (_event, url) => openReleasePage(url));
ipcMain.handle('install-update', () => installUpdate());
function restartLogPath() {
  return path.join(app.getPath('userData'), 'restart.log');
}

// The relaunch must not use app.relaunch(): Electron marks the child with
// NO_NEW_PRIVS, which strips the setuid bit off chrome-sandbox. Chromium then
// aborts on startup (SIGTRAP), and the desktop reports the app as crashed.
// Spawn the launcher ourselves instead, after this process is really gone.
function restartCommand() {
  const candidates = [];
  if (IS_DEB_INSTALL) candidates.push(LAUNCHER);
  candidates.push(path.join(ROOT, 'bin', 'mem-monitor'));
  for (const candidate of candidates) {
    if (executableFile(candidate)) return { command: candidate, args: [] };
  }
  return { command: process.execPath, args: process.argv.slice(1) };
}

function scheduleRelaunch() {
  const { command, args } = restartCommand();
  const logFile = restartLogPath();
  let fd = null;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fd = fs.openSync(logFile, 'a');
    fs.writeSync(
      fd,
      `[${new Date().toISOString()}] restart ${app.getVersion()}: ${command} ${args.join(' ')}\n`
    );
  } catch (error) {
    console.error('Failed to open restart log:', error);
  }

  const script = [
    'unset ELECTRON_RUN_AS_NODE ELECTRON_NO_ATTACH_CONSOLE',
    'i=0',
    'while kill -0 "$PPID" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done',
    'exec "$@"',
  ].join('; ');

  try {
    const child = spawn('/bin/sh', ['-c', script, 'mem-monitor-relaunch', command, ...args], {
      detached: true,
      stdio: ['ignore', fd === null ? 'ignore' : fd, fd === null ? 'ignore' : fd],
    });
    child.on('error', (error) => {
      console.error('Failed to relaunch:', error);
      try {
        fs.appendFileSync(logFile, `[${new Date().toISOString()}] spawn error: ${error.message}\n`);
      } catch {
        // 日志不可写时只能放弃
      }
    });
    child.unref();
    return true;
  } catch (error) {
    console.error('Failed to relaunch:', error);
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // 已经关闭
      }
    }
  }
}

ipcMain.handle('restart-app', () => {
  setImmediate(() => {
    if (!scheduleRelaunch()) {
      dialog.showErrorBox(T('restart.failed.title'), T('restart.failed.body'));
      return;
    }
    app.exit(0);
  });
  return true;
});
ipcMain.handle('get-reclaim-status', () => capabilities());
ipcMain.handle('reclaim-cache', async (_event, mode) => {
  if (reclaimInFlight) return { ok: false, error: 'busy' };
  const remaining = RECLAIM_COOLDOWN_MS - (Date.now() - lastReclaimAt);
  if (lastReclaimAt && remaining > 0) {
    return { ok: false, error: 'cooldown', retryAfter: Math.ceil(remaining / 1000) };
  }
  reclaimInFlight = true;
  try {
    const result = await reclaim(mode);
    if (result.ok) {
      lastReclaimAt = Date.now();
      tick();
    }
    return result;
  } catch (error) {
    console.error('Cache reclaim failed:', error);
    return { ok: false, error: 'failed' };
  } finally {
    reclaimInFlight = false;
  }
});

app.on('second-instance', () => {
  // 开机时自动启动和用户点击图标几乎同时发生时，不会再冒出第二个悬浮球
  if (win && !win.isDestroyed()) {
    win.show();
    win.setAlwaysOnTop(true, 'screen-saver');
  }
  if (mode === 'expanded') setMode('collapsed');
});

app.whenReady().then(() => {
  loadConfig();
  locale = resolveLocale(config.language, app.getLocale());
  syncThemeSource();
  if (!config.checkUpdates) updateState.status = 'disabled';
  createWindow();
  createTray();
  repairAutostartEntry();
  if (DEBUG) debugLog('autostart', autostartEnabled(), autostartWanted());
  scheduleUpdateChecks();
  nativeTheme.on('updated', () => {
    if (config.theme === 'auto') applyTheme();
  });
  globalShortcut.register('CommandOrControl+Shift+M', toggleMode);
});

app.on('before-quit', () => {
  quitting = true;
  if (tickTimer) clearInterval(tickTimer);
  stopUpdateSchedule();
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // 常驻应用：窗口隐藏/销毁后也不退出，退出由托盘菜单控制
});
