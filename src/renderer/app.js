'use strict';

const api = window.memAPI;

const $ = (id) => document.getElementById(id);

const PALETTE = [
  ['#4f7df9', '#7c5cf0'],
  ['#1eb980', '#5fd6a5'],
  ['#f5a524', '#ffc96b'],
  ['#9b6cf2', '#c9a9ff'],
  ['#f25f8c', '#ff9db8'],
  ['#1fb6cc', '#6ee0ef'],
  ['#e8734a', '#ffb08f'],
  ['#64748b', '#9aa8bd'],
];

const els = {
  body: document.body,
  pill: $('pill'),
  pillRing: $('pillRing'),
  pillPct: $('pillPct'),
  pillState: $('pillState'),
  headSub: $('headSub'),
  panelHead: document.querySelector('.panel .head'),
  tabs: $('tabs'),
  tabInk: $('tabInk'),
  reclaimValue: $('reclaimValue'),
  procMeta: $('procMeta'),
  procList: $('procList'),
  statTemp: $('statTemp'),
  statUsed: $('statUsed'),
  statPct: $('statPct'),
  pressureLabel: $('pressureLabel'),
  pressureFill: $('pressureFill'),
  pressureDetail: $('pressureDetail'),
  chart: $('chart'),
  chartFoot: $('chartFoot'),
  detailAvail: $('detailAvail'),
  detailSwap: $('detailSwap'),
  detailCache: $('detailCache'),
  footInfo: $('footInfo'),
  optAlert: $('optAlert'),
  optAutoCollapse: $('optAutoCollapse'),
  optAutostart: $('optAutostart'),
  optLanguage: $('optLanguage'),
  optTheme: $('optTheme'),
  optCheckUpdates: $('optCheckUpdates'),
  btnCheckUpdate: $('btnCheckUpdate'),
  updateBar: $('updateBar'),
  updateTitle: $('updateTitle'),
  updateText: $('updateText'),
  updateHint: $('updateHint'),
  btnUpdateDownload: $('btnUpdateDownload'),
  btnUpdateDismiss: $('btnUpdateDismiss'),
  pillScaleSeg: $('pillScaleSeg'),
  btnClean: $('btnClean'),
  reclaimNote: $('reclaimNote'),
  reclaimConfirm: $('reclaimConfirm'),
  btnQuickClean: $('btnQuickClean'),
  btnDeepClean: $('btnDeepClean'),
  btnCleanCancel: $('btnCleanCancel'),
};

let stats = null;
let config = {
  autoCollapse: true,
  alertEnabled: true,
  pillScale: 1.2,
  language: 'auto',
  theme: 'auto',
  checkUpdates: true,
};
let i18n = { locale: 'en-US', dict: {} };
let updateState = { status: 'idle', currentVersion: '', latestVersion: null, enabled: true };
let dismissedUpdateVersion = null;
let activeTab = 'clean';
let lastChartData = { usage: [], cache: [] };
let chartPaletteCache = null;
let reclaimStatus = null;
let reclaimBusy = false;
let reclaimNoteTimer = 0;
const iconUrls = new Map();

const DRAG_THRESHOLD = 4;
const DEBUG = new URLSearchParams(window.location.search).has('debug');
const debug = (...args) => {
  if (DEBUG) console.log('[drag]', ...args);
};
let dragState = null;
let dragFrame = 0;

function createNumberFormat(locale) {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

let nf1 = createNumberFormat(i18n.locale);

function t(key, vars) {
  let template = i18n.dict[key];
  if (template == null) return key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  );
}

function applyStaticI18n() {
  document.documentElement.lang = i18n.locale;
  document.title = t('app.name');
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    node.title = t(node.dataset.i18nTitle);
  }
  for (const node of document.querySelectorAll('[data-i18n-aria]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nAria));
  }
  els.footInfo.textContent = t('foot.info', {
    time: new Date().toLocaleTimeString(i18n.locale, { hour12: false }),
  });
  syncUpdateUI();
  if (els.reclaimNote) delete els.reclaimNote.dataset.tone;
  syncReclaimUI();
}

function applyI18n(payload) {
  if (!payload || !payload.locale) return;
  i18n = { locale: payload.locale, dict: payload.dict || {} };
  nf1 = createNumberFormat(i18n.locale);
  applyStaticI18n();
  if (stats) render(stats);
}

function applyTheme(payload) {
  const theme = payload && typeof payload === 'object' ? payload.theme : payload;
  if (theme !== 'light' && theme !== 'dark') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  chartPaletteCache = null;
  if (els.body.classList.contains('mode-expanded')) drawChart(lastChartData);
}

function chartColors() {
  if (chartPaletteCache) return chartPaletteCache;
  const styles = getComputedStyle(document.documentElement);
  const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  chartPaletteCache = {
    grid: read('--chart-grid', '#eaeef6'),
    marker: read('--chart-marker', '#ffffff'),
    alertLine: read('--chart-85', 'rgba(229, 72, 77, 0.32)'),
    alertText: read('--chart-85-text', 'rgba(229, 72, 77, 0.55)'),
    fillTop: read('--chart-fill-top', 'rgba(79, 125, 249, 0.26)'),
    fillBottom: read('--chart-fill-bottom', 'rgba(124, 92, 240, 0.02)'),
    usageStart: read('--chart-usage-1', '#4f7df9'),
    usageEnd: read('--chart-usage-2', '#7c5cf0'),
    cache: read('--chart-cache', 'rgba(52, 195, 143, 0.9)'),
  };
  return chartPaletteCache;
}

function syncUpdateUI() {
  if (!els.updateHint) return;
  const status = updateState.status;
  const version = updateState.latestVersion || '';
  const visible =
    status === 'available' ||
    status === 'downloading' ||
    status === 'installing' ||
    status === 'installed';
  const showBanner = visible && Boolean(version) && version !== dismissedUpdateVersion;

  if (els.updateBar) {
    els.updateBar.hidden = !showBanner;
    if (showBanner) {
      els.updateTitle.textContent = t('update.available', { version });
      let text = t('update.current', { version: updateState.currentVersion || '' });
      if (status === 'downloading') {
        text = t('update.downloading');
      } else if (status === 'installing') {
        text = t('update.installing');
      } else if (status === 'installed') {
        text = t('update.installed', { version });
      } else if (updateState.installError) {
        text = t('update.failed', {
          reason: t(`update.error.${updateState.installError}`),
        });
      }
      els.updateText.textContent = text;
    }
    if (els.btnUpdateDownload) {
      const busy = status === 'downloading' || status === 'installing';
      els.btnUpdateDownload.disabled = busy;
      let label = t('update.download');
      if (status === 'downloading') {
        label = t('update.downloadingBtn');
      } else if (status === 'installing') {
        label = t('update.installingBtn');
      } else if (status === 'installed') {
        label = t('update.restart');
      } else if (updateState.canInstall) {
        label = t('update.install');
      }
      els.btnUpdateDownload.textContent = label;
    }
  }

  let hintKey = 'settings.updates.hint';
  const hintVars = {};
  if (status === 'available') {
    hintKey = 'update.hint.available';
    hintVars.version = version;
  } else if (status === 'downloading' || status === 'installing') {
    hintKey = 'update.hint.installing';
  } else if (status === 'installed') {
    hintKey = 'update.hint.installed';
  } else if (status === 'checking') {
    hintKey = 'update.hint.checking';
  } else if (status === 'error') {
    hintKey = 'update.hint.error';
  } else if (!config.checkUpdates) {
    hintKey = 'update.hint.disabled';
  } else if (status === 'up-to-date') {
    hintKey = 'update.hint.upToDate';
    hintVars.version = updateState.currentVersion || '';
  }
  els.updateHint.textContent = t(hintKey, hintVars);

  if (els.btnCheckUpdate) {
    const checking = status === 'checking';
    els.btnCheckUpdate.disabled = checking;
    els.btnCheckUpdate.textContent = checking
      ? t('settings.updates.checking')
      : t('settings.updates.check');
  }
}

function applyUpdate(payload) {
  if (!payload) return;
  updateState = { ...updateState, ...payload };
  syncUpdateUI();
}

function bytesToGb(bytes) {
  return bytes / 1024 ** 3;
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '--';
  const gb = bytesToGb(bytes);
  if (gb >= 1) return `${nf1.format(gb)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function fmtDisk(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytesToGb(bytes);
  if (gb >= 1) return gb >= 10 ? `${Math.round(gb)} GB` : `${nf1.format(gb)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function applyMode(mode) {
  const expanded = mode === 'expanded';
  els.body.classList.toggle('mode-expanded', expanded);
  els.body.classList.toggle('mode-collapsed', !expanded);
  if (expanded) {
    requestAnimationFrame(() => {
      syncTabInk();
      drawChart(lastChartData);
    });
  }
}

// 面板向上展开时收起是向下的，按钮箭头跟随窗口实际缩回的方向。
function applyCollapseDir(payload) {
  const dir = payload && payload.vertical === 'down' ? 'down' : 'up';
  if (els.body.dataset.collapseDir !== dir) els.body.dataset.collapseDir = dir;
}

let justCollapsedTimer = 0;
function applyAnim(payload) {
  const type = payload && payload.type;
  if (type === 'expand') {
    els.body.classList.remove('anim-collapse');
    // Restart the entrance even when the previous run has not been cleared yet.
    els.body.classList.remove('anim-expand');
    void els.body.offsetWidth;
    els.body.classList.add('anim-expand');
  } else if (type === 'collapse') {
    els.body.classList.remove('anim-expand');
    els.body.classList.add('anim-collapse');
  }
  if (type !== 'idle') return;
  els.body.classList.remove('anim-expand', 'anim-collapse');
  if (!els.body.classList.contains('mode-collapsed')) return;
  clearTimeout(justCollapsedTimer);
  els.body.classList.remove('just-collapsed');
  void els.body.offsetWidth;
  els.body.classList.add('just-collapsed');
  justCollapsedTimer = setTimeout(() => els.body.classList.remove('just-collapsed'), 240);
}

function setTab(name) {
  activeTab = name;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('is-active', tab.dataset.tab === name);
  }
  for (const pane of document.querySelectorAll('.pane')) {
    pane.classList.toggle('is-active', pane.id === `pane-${name}`);
  }
  syncTabInk();
  if (name === 'system') requestAnimationFrame(() => drawChart(lastChartData));
  if (name === 'clean') requestAnimationFrame(updateProcListFade);
}

function syncTabInk() {
  const active = document.querySelector('.tab.is-active');
  if (!active || !active.offsetWidth) return;
  const wrap = els.tabs.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  els.tabInk.style.left = `${rect.left - wrap.left}px`;
  els.tabInk.style.width = `${rect.width}px`;
}

function updateProcListFade() {
  const list = els.procList;
  if (!list) return;
  const scrollable = list.scrollHeight > list.clientHeight + 2;
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
  list.classList.toggle('is-scrollable', scrollable);
  list.classList.toggle('is-at-end', atEnd);
}

function renderProcesses(processes) {
  if (!i18n.dict || !Object.keys(i18n.dict).length) return;
  if (!Array.isArray(processes) || processes.length === 0) {
    els.procList.innerHTML = `<li class="proc-empty">${escapeHtml(t('proc.loading'))}</li>`;
    updateProcListFade();
    return;
  }
  els.procList.innerHTML = processes
    .map((proc) => {
      const [c1, c2] = PALETTE[(proc.color || 0) % PALETTE.length];
      const name = escapeHtml(proc.name || t('proc.unknown'));
      const initial = escapeHtml((proc.name || '?').trim().charAt(0).toUpperCase() || '?');
      const count =
        proc.count > 1 ? t('proc.unitMany', { count: proc.count }) : t('proc.unitOne');
      const bar = Math.max(2, Math.min(100, proc.bar || 0));
      const iconUrl = iconUrls.get(proc.key);
      const avatar = iconUrl
        ? `<div class="avatar has-icon"><img src="${escapeHtml(iconUrl)}" alt="" draggable="false"></div>`
        : `<div class="avatar" style="--c1:${c1};--c2:${c2}">${initial}</div>`;
      return `<li class="proc">
        ${avatar}
        <div class="proc-body">
          <div class="proc-top">
            <span class="proc-name" title="${name}">${name}</span>
            <span class="proc-sub">${count}</span>
          </div>
          <div class="proc-bar"><i style="width:${bar}%;--c1:${c1};--c2:${c2}"></i></div>
        </div>
        <span class="proc-size">${fmtBytes(proc.rss)}</span>
      </li>`;
    })
    .join('');
  updateProcListFade();
}

function render(next) {
  if (els.body.classList.contains('anim-collapse')) return;
  stats = next;
  if (!i18n.dict || !Object.keys(i18n.dict).length) return;
  const mem = next.mem;
  const percent = Math.round(mem.percent);

  els.body.dataset.pressure = next.pressure.level;
  els.body.classList.toggle('alert-on', Boolean(config.alertEnabled) && percent >= 85);

  const ringPercent = Math.max(2, Math.min(100, mem.percent));
  els.pillRing.style.setProperty('--pct', ringPercent.toFixed(0));
  els.pillPct.textContent = `${percent}%`;
  const stateLabel = t(`pressure.${next.pressure.level}`);
  els.pillState.textContent = t(`pressure.pill.${next.pressure.level}`);

  els.headSub.textContent = t('head.subtitle', {
    size: Math.round(bytesToGb(mem.total)),
    state: stateLabel,
  });
  els.reclaimValue.textContent = fmtBytes(mem.reclaimable);
  els.procMeta.textContent = t('proc.count', { count: next.processCount || 0 });
  renderProcesses(next.processes);

  els.statTemp.innerHTML = `${next.tempC == null ? '--' : next.tempC}<em>°C</em>`;
  els.statUsed.innerHTML = `${nf1.format(bytesToGb(mem.used))}<em>GB</em>`;
  els.statPct.innerHTML = `${percent}<em>%</em>`;

  els.pressureLabel.textContent = stateLabel;
  const score = Math.max(mem.percent, Math.min(100, next.psi.some10 * 2));
  els.pressureFill.style.width = `${Math.max(3, Math.min(100, score))}%`;
  const psiParts = [
    t('pressure.detail', {
      some10: next.psi.some10.toFixed(2),
      some60: next.psi.some60.toFixed(2),
    }),
  ];
  if (next.psi.full10 > 0.01) {
    psiParts.push(t('pressure.full', { full10: next.psi.full10.toFixed(2) }));
  }
  els.pressureDetail.textContent = psiParts.join('');

  els.detailAvail.textContent = fmtDisk(mem.available);
  els.detailSwap.textContent = mem.swapTotal
    ? `${fmtDisk(mem.swapUsed)} / ${fmtDisk(mem.swapTotal)}`
    : t('common.disabled');
  els.detailCache.textContent = fmtDisk(mem.cached);
  els.chartFoot.textContent = t('chart.foot', {
    usage: mem.percent.toFixed(0),
    cache: mem.cachePercent.toFixed(0),
  });
  els.footInfo.textContent = t('foot.info', {
    time: new Date().toLocaleTimeString(i18n.locale, { hour12: false }),
  });

  lastChartData = next.history || lastChartData;
  drawChart(lastChartData);
}

function traceSmooth(ctx, points) {
  if (points.length === 0) return;
  ctx.moveTo(points[0].x, points[0].y);
  if (points.length === 1) return;
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

function drawChart(data) {
  if (!els.body.classList.contains('mode-expanded')) return;
  const canvas = els.chart;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const padTop = 7;
  const padBottom = 5;
  const plotH = h - padTop - padBottom;
  const yFor = (value) => padTop + plotH * (1 - Math.max(0, Math.min(100, value)) / 100);
  const points = 60;
  const xFor = (index) => (index / (points - 1)) * w;
  const colors = chartColors();

  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  for (const value of [25, 50, 75]) {
    const y = yFor(value);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  ctx.strokeStyle = colors.alertLine;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, yFor(85));
  ctx.lineTo(w, yFor(85));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = colors.alertText;
  ctx.font = '600 8px "Noto Sans CJK SC", Ubuntu, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('85%', w - 1, yFor(85) - 3);

  const mapPoints = (values) => {
    if (!Array.isArray(values) || values.length === 0) return [];
    const offset = Math.max(0, points - values.length);
    return values.map((value, index) => ({
      x: xFor(offset + index),
      y: yFor(value),
    }));
  };

  const usage = mapPoints(data.usage);
  const cache = mapPoints(data.cache);

  if (cache.length > 1) {
    ctx.beginPath();
    traceSmooth(ctx, cache);
    ctx.strokeStyle = colors.cache;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  if (usage.length > 1) {
    const fill = ctx.createLinearGradient(0, padTop, 0, h);
    fill.addColorStop(0, colors.fillTop);
    fill.addColorStop(1, colors.fillBottom);
    ctx.beginPath();
    traceSmooth(ctx, usage);
    ctx.lineTo(usage[usage.length - 1].x, h);
    ctx.lineTo(usage[0].x, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    const stroke = ctx.createLinearGradient(0, 0, w, 0);
    stroke.addColorStop(0, colors.usageStart);
    stroke.addColorStop(1, colors.usageEnd);
    ctx.beginPath();
    traceSmooth(ctx, usage);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  const lastUsage = usage[usage.length - 1];
  if (lastUsage) {
    ctx.beginPath();
    ctx.arc(lastUsage.x, lastUsage.y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = colors.marker;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.usageStart;
    ctx.stroke();
  }

  const lastCache = cache[cache.length - 1];
  if (lastCache) {
    ctx.beginPath();
    ctx.arc(lastCache.x, lastCache.y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = colors.cache;
    ctx.fill();
  }
}

function applyPillScale(scale) {
  const value = Number(scale);
  const safe = Number.isFinite(value) ? Math.min(1.6, Math.max(1, value)) : 1.2;
  document.documentElement.style.setProperty('--ps', String(safe));
  for (const button of els.pillScaleSeg.querySelectorAll('button')) {
    button.classList.toggle('active', Math.abs(Number(button.dataset.scale) - safe) < 0.001);
  }
}

function syncSwitches() {
  els.optAlert.checked = Boolean(config.alertEnabled);
  els.optAutoCollapse.checked = Boolean(config.autoCollapse);
  if (els.optLanguage) els.optLanguage.value = config.language || 'auto';
  if (els.optTheme) els.optTheme.value = config.theme || 'auto';
  if (els.optCheckUpdates) els.optCheckUpdates.checked = Boolean(config.checkUpdates);
  applyPillScale(config.pillScale);
  if (stats) {
    const percent = Math.round(stats.mem.percent);
    els.body.classList.toggle('alert-on', Boolean(config.alertEnabled) && percent >= 85);
  }
  syncUpdateUI();
}

function beginDrag(event, clickable) {
  if (event.button !== 0 || dragState) return;
  debug('begin', clickable ? 'pill' : 'head', event.screenX, event.screenY);
  dragState = {
    pointerId: event.pointerId,
    startX: event.screenX,
    startY: event.screenY,
    moved: 0,
    dx: 0,
    dy: 0,
    clickable,
    target: event.currentTarget,
  };
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // 兼容不支持指针捕获的环境
  }
  els.body.classList.add('dragging');
  api.dragStart();
  event.preventDefault();
}

function moveDrag(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;
  const dx = event.screenX - dragState.startX;
  const dy = event.screenY - dragState.startY;
  dragState.moved = Math.max(dragState.moved, Math.hypot(dx, dy));
  dragState.dx = dx;
  dragState.dy = dy;
  if (!dragFrame) {
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (dragState) {
        debug('move', dragState.dx, dragState.dy);
        api.dragMove(dragState.dx, dragState.dy);
      }
    });
  }
}

function endDrag(event, cancelled = false) {
  if (!dragState) return;
  if (event && event.pointerId !== dragState.pointerId) return;
  const state = dragState;
  debug('end', 'moved=', Math.round(state.moved), 'dx=', Math.round(state.dx), 'dy=', Math.round(state.dy), 'cancelled=', cancelled);
  dragState = null;
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  els.body.classList.remove('dragging');
  try {
    state.target.releasePointerCapture(state.pointerId);
  } catch {
    // 已经释放
  }
  api.dragMove(state.dx, state.dy);
  const dragged = !cancelled && state.moved >= DRAG_THRESHOLD;
  api.dragEnd(dragged);
  if (!cancelled && state.clickable && !dragged) api.setMode('expanded');
}

function bindDrag() {
  for (const target of [els.pill, els.panelHead]) {
    if (!target) continue;
    const clickable = target === els.pill;
    target.addEventListener('pointerdown', (event) => {
      if (!clickable && event.target.closest('button')) return;
      beginDrag(event, clickable);
    });
    target.addEventListener('lostpointercapture', () => {
      if (dragState) endDrag(null, true);
    });
  }
  // 指针捕获之外再兜一层，窗口移动过程中即使事件目标变化也能持续跟随
  window.addEventListener('pointermove', moveDrag);
  window.addEventListener('pointerup', (event) => endDrag(event, false));
  window.addEventListener('pointercancel', (event) => endDrag(event, true));
  window.addEventListener('blur', () => {
    if (dragState) endDrag(null, true);
  });
}

function syncReclaimUI() {
  if (!els.btnClean) return;
  const available = reclaimStatus
    ? reclaimStatus.session.available || reclaimStatus.system.available
    : true;
  els.btnClean.disabled = reclaimBusy || !available;
  if (!reclaimBusy) {
    els.btnClean.title = available ? t('reclaim.actionTitle') : t('reclaim.error.unsupported');
  }
}

function setReclaimNote(text, tone) {
  if (!els.reclaimNote) return;
  els.reclaimNote.textContent = text;
  if (tone) {
    els.reclaimNote.dataset.tone = tone;
  } else {
    delete els.reclaimNote.dataset.tone;
  }
}

function flashReclaimNote(text, tone) {
  if (!els.reclaimNote) return;
  clearTimeout(reclaimNoteTimer);
  setReclaimNote(text, tone);
  reclaimNoteTimer = setTimeout(() => {
    reclaimNoteTimer = 0;
    setReclaimNote(t('reclaim.note'));
  }, 15000);
}

async function openReclaimConfirm() {
  if (!els.reclaimConfirm) return;
  try {
    if (api.getReclaimStatus) reclaimStatus = await api.getReclaimStatus();
  } catch (error) {
    console.error('Reclaim status failed:', error);
  }
  const quickOk = !reclaimStatus || reclaimStatus.session.available;
  const deepOk = Boolean(reclaimStatus && reclaimStatus.system.available);
  const agentOk = Boolean(reclaimStatus && reclaimStatus.system.available && reclaimStatus.system.agent);
  if (els.btnQuickClean) els.btnQuickClean.disabled = !quickOk;
  if (els.btnDeepClean) {
    els.btnDeepClean.disabled = !deepOk || !agentOk;
    if (deepOk && !agentOk) {
      els.btnDeepClean.title = t('reclaim.error.noagent');
    } else {
      els.btnDeepClean.removeAttribute('title');
    }
  }
  els.reclaimConfirm.hidden = false;
}

function closeReclaimConfirm() {
  if (els.reclaimConfirm) els.reclaimConfirm.hidden = true;
}

async function runReclaim(mode) {
  if (reclaimBusy) return;
  reclaimBusy = true;
  closeReclaimConfirm();
  setReclaimNote(t(mode === 'system' ? 'reclaim.busy.system' : 'reclaim.busy'));
  syncReclaimUI();
  try {
    const result = (await api.reclaimCache(mode)) || { ok: false, error: 'failed' };
    if (result.ok) {
      const vars = {
        size: fmtBytes(result.released || 0),
        delta: fmtBytes(result.availableGain || 0),
      };
      const key = result.empty
        ? 'reclaim.result.empty'
        : result.partial
          ? 'reclaim.result.partial'
          : 'reclaim.result';
      flashReclaimNote(t(key, vars), 'ok');
    } else {
      flashReclaimNote(
        t(`reclaim.error.${result.error || 'failed'}`, { seconds: result.retryAfter || 30 }),
        'error'
      );
    }
  } catch (error) {
    console.error('Reclaim failed:', error);
    flashReclaimNote(t('reclaim.error.failed'), 'error');
  } finally {
    reclaimBusy = false;
    syncReclaimUI();
  }
}

function bindEvents() {
  bindDrag();
  els.pill.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      api.setMode('expanded');
    }
  });
  $('btnCollapse').addEventListener('click', () => api.setMode('collapsed', false));
  $('btnRefresh').addEventListener('click', () => api.refresh());
  $('btnResetPos').addEventListener('click', () => api.resetPosition());
  els.procList.addEventListener('scroll', updateProcListFade, { passive: true });

  if (els.btnClean) els.btnClean.addEventListener('click', () => openReclaimConfirm());
  if (els.btnCleanCancel) els.btnCleanCancel.addEventListener('click', closeReclaimConfirm);
  if (els.btnQuickClean) {
    els.btnQuickClean.addEventListener('click', () => runReclaim('session'));
  }
  if (els.btnDeepClean) {
    els.btnDeepClean.addEventListener('click', () => runReclaim('system'));
  }
  if (els.reclaimConfirm) {
    els.reclaimConfirm.addEventListener('click', (event) => {
      if (event.target === els.reclaimConfirm) closeReclaimConfirm();
    });
  }

  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (tab) setTab(tab.dataset.tab);
  });

  els.optAlert.addEventListener('change', async () => {
    config = await api.setConfig('alertEnabled', els.optAlert.checked);
    syncSwitches();
  });

  els.optAutoCollapse.addEventListener('change', async () => {
    config = await api.setConfig('autoCollapse', els.optAutoCollapse.checked);
    syncSwitches();
  });

  els.optAutostart.addEventListener('change', async () => {
    els.optAutostart.checked = await api.setAutostart(els.optAutostart.checked);
  });

  els.pillScaleSeg.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-scale]');
    if (!button) return;
    config = await api.setConfig('pillScale', Number(button.dataset.scale));
    syncSwitches();
  });

  if (els.optLanguage) {
    els.optLanguage.addEventListener('change', async () => {
      config = await api.setConfig('language', els.optLanguage.value);
      syncSwitches();
    });
  }

  if (els.optTheme) {
    els.optTheme.addEventListener('change', async () => {
      config = await api.setConfig('theme', els.optTheme.value);
      syncSwitches();
    });
  }

  if (els.optCheckUpdates) {
    els.optCheckUpdates.addEventListener('change', async () => {
      config = await api.setConfig('checkUpdates', els.optCheckUpdates.checked);
      syncSwitches();
    });
  }

  if (els.btnCheckUpdate) {
    els.btnCheckUpdate.addEventListener('click', async () => {
      els.btnCheckUpdate.disabled = true;
      els.btnCheckUpdate.textContent = t('settings.updates.checking');
      try {
        applyUpdate(await api.checkUpdates());
      } catch (error) {
        console.error('Update check failed:', error);
        applyUpdate({ status: 'error' });
      }
    });
  }

  if (els.btnUpdateDownload) {
    els.btnUpdateDownload.addEventListener('click', async () => {
      if (updateState.status === 'installed') {
        api.restartApp();
        return;
      }
      if (updateState.status === 'downloading' || updateState.status === 'installing') return;
      if (updateState.canInstall) {
        els.btnUpdateDownload.disabled = true;
        try {
          applyUpdate(await api.installUpdate());
        } catch (error) {
          console.error('Update install failed:', error);
          applyUpdate({ status: 'available', installError: 'failed' });
        }
        return;
      }
      api.openReleasePage(updateState.releaseUrl);
    });
  }

  if (els.btnUpdateDismiss) {
    els.btnUpdateDismiss.addEventListener('click', () => {
      dismissedUpdateVersion = updateState.latestVersion || null;
      syncUpdateUI();
    });
  }

  els.pill.addEventListener(
    'wheel',
    async (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.1 : -0.1;
      const next = Math.round((Number(config.pillScale) + step) * 10) / 10;
      config = await api.setConfig('pillScale', next);
      syncSwitches();
    },
    { passive: false }
  );

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (els.reclaimConfirm && !els.reclaimConfirm.hidden) {
      closeReclaimConfirm();
      return;
    }
    if (els.body.classList.contains('mode-expanded')) {
      if (dragState) endDrag(null, true);
      api.setMode('collapsed', false);
    }
  });

  window.addEventListener('resize', () => {
    syncTabInk();
    drawChart(lastChartData);
    updateProcListFade();
  });

  api.onStats((next) => render(next));
  api.onMode((mode) => applyMode(mode));
  if (api.onCollapseDir) api.onCollapseDir((payload) => applyCollapseDir(payload));
  api.onAnim((payload) => applyAnim(payload));
  api.onI18n((payload) => applyI18n(payload));
  api.onTheme((payload) => applyTheme(payload));
  api.onUpdate((payload) => applyUpdate(payload));
  api.onIcons((icons) => {
    if (!icons || typeof icons !== 'object') return;
    let changed = false;
    for (const [key, url] of Object.entries(icons)) {
      if (typeof url === 'string' && iconUrls.get(key) !== url) {
        iconUrls.set(key, url);
        changed = true;
      }
    }
    if (changed && stats) renderProcesses(stats.processes);
  });
  api.onConfig((next) => {
    config = { ...config, ...next };
    syncSwitches();
  });
}

async function init() {
  if (!api) {
    els.headSub.textContent = 'Must run inside Electron';
    return;
  }
  bindEvents();
  requestAnimationFrame(syncTabInk);

  const tabParam = new URLSearchParams(window.location.search).get('tab');
  if (tabParam === 'clean' || tabParam === 'system') setTab(tabParam);

  try {
    const [i18nData, remoteConfig, initial, autostart, updateData, reclaimData] = await Promise.all([
      api.getI18n ? api.getI18n() : null,
      api.getConfig(),
      api.getStats(),
      api.getAutostart(),
      api.getUpdate ? api.getUpdate() : null,
      api.getReclaimStatus ? api.getReclaimStatus() : null,
    ]);
    if (i18nData) applyI18n(i18nData);
    if (remoteConfig) config = { ...config, ...remoteConfig };
    els.optAutostart.checked = Boolean(autostart);
    if (updateData) applyUpdate(updateData);
    if (reclaimData) reclaimStatus = reclaimData;
    syncSwitches();
    syncReclaimUI();
    if (initial) render(initial);
  } catch (error) {
    console.error('Initialization failed:', error);
  }
}

init();
