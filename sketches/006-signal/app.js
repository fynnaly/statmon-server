'use strict';

function byId(id) {
  return document.getElementById(id);
}

function setBtnLabel(btn, text) {
  var icon = btn.querySelector('.ms');
  btn.textContent = '';
  if (icon) btn.appendChild(icon);
  btn.appendChild(document.createTextNode(text));
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function now() {
  return new Date().toTimeString().slice(0, 8);
}

var state = {
  apps: [
    {
      slug: 'absen-app', port: 3001, status: 'running', up: '6 hari',
      cpu: '6%', ram: '148 MB', note: '', icon: 'badge', version: '1.2.0',
      spark: '0,20 14,16 28,18 42,10 56,13 70,8 84,11 100,6'
    },
    {
      slug: 'kasir-api', port: 3002, status: 'running', up: '6 hari',
      cpu: '3%', ram: '96 MB', note: '', icon: 'point_of_sale', version: '0.9.1',
      spark: '0,19 20,17 40,18 60,15 80,16 100,14'
    },
    {
      slug: 'db-main', port: 5432, status: 'running', up: '6 hari',
      cpu: '11%', ram: '612 MB', note: '', icon: 'database', version: '16.2',
      spark: '0,18 16,12 32,15 48,9 64,14 80,10 100,11'
    },
    {
      slug: 'wa-bot', port: 3000, status: 'stopped', up: '-',
      cpu: '0%', ram: '0 MB', note: 'dihentikan 2 hari lalu', icon: 'chat', version: '0.4.0',
      spark: '0,24 100,24'
    },
    {
      slug: 'web-profil', port: 8081, status: 'failed', up: '-',
      cpu: '0%', ram: '0 MB', note: 'exit 1, 3 kali dalam 10 menit', icon: 'public', version: '0.3.0',
      error: "Cannot find module './routes/index'",
      spark: '0,24 100,24'
    }
  ],
  logs: [
    { t: '12:05:14', level: 'err', app: 'web-profil', msg: "Cannot find module './routes/index'" },
    { t: '12:05:14', level: 'err', app: 'web-profil', msg: 'exit 1, restart 3 dari 3' },
    { t: '12:05:02', level: 'warn', app: 'absen-app', msg: 'db pool 8/10' },
    { t: '12:05:19', level: 'err', app: 'absen-app', msg: 'koneksi DB timeout 5000ms, percobaan 1 dari 3' },
    { t: '12:05:24', level: 'info', app: 'absen-app', msg: 'DB tersambung kembali' },
    { t: '12:04:18', level: 'info', app: 'absen-app', msg: 'listening on :3001' },
    { t: '12:04:22', level: 'info', app: 'absen-app', msg: 'GET /api/kelas 200 14ms' },
    { t: '12:04:23', level: 'info', app: 'absen-app', msg: 'POST /api/absen 201 32ms' },
    { t: '12:03:58', level: 'info', app: 'kasir-api', msg: 'POST /transaksi 201 41ms' },
    { t: '12:03:41', level: 'warn', app: 'kasir-api', msg: 'retry koneksi printer 1/3' },
    { t: '12:03:12', level: 'info', app: 'kasir-api', msg: 'GET /produk 200 9ms' },
    { t: '12:02:47', level: 'info', app: 'db-main', msg: 'checkpoint selesai, wal 1,2 MB' },
    { t: '12:02:31', level: 'warn', app: 'db-main', msg: 'koneksi aktif 42 dari 100' },
    { t: '12:01:59', level: 'info', app: 'wa-bot', msg: 'sesi WhatsApp tersambung' },
    { t: '12:01:44', level: 'info', app: 'wa-bot', msg: 'pesan masuk 12, antre 0' },
    { t: '12:00:58', level: 'err', app: 'web-profil', msg: 'EADDRINUSE :8081' },
    { t: '12:00:31', level: 'info', app: 'panel', msg: 'backup manifest selesai' },
    { t: '11:59:48', level: 'info', app: 'panel', msg: 'tailscale serve 8444 aktif' }
  ],
  alerts: [
    { id: 1, sev: 'crit', title: 'web-profil gagal start', body: 'exit 1, 3 kali dalam 10 menit', app: 'web-profil', time: '2 mnt', read: false },
    { id: 2, sev: 'warn', title: 'Disk 78 persen', body: 'sisa 7,1 GB dari 32 GB', app: 'pixel-7', time: '14 mnt', read: false },
    { id: 3, sev: 'warn', title: 'db pool absen-app', body: '8 dari 10 koneksi terpakai', app: 'absen-app', time: '18 mnt', read: false },
    { id: 4, sev: 'info', title: 'Tailscale tersambung', body: 'server.pardus-tint.ts.net:8444, 3 peer', app: 'panel', time: '1 jam', read: true },
    { id: 5, sev: 'info', title: 'Deploy kasir-api sukses', body: 'v0.9.1, commit 9e8d7c6', app: 'kasir-api', time: 'kemarin', read: true }
  ],
  deploys: [
    { id: 3, app: 'web-profil', version: '0.3.0', commit: 'f3c2a1b', status: 'gagal', time: '10 mnt' },
    { id: 2, app: 'absen-app', version: '1.2.0', commit: 'a1b2c3d', status: 'sukses', time: '2 jam' },
    { id: 1, app: 'kasir-api', version: '0.9.1', commit: '9e8d7c6', status: 'sukses', time: 'kemarin' }
  ],
  metrics: {
    cpu: [22, 26, 24, 30, 28, 34, 31, 29, 36, 33, 38, 34, 31, 35, 33, 30, 28, 32, 34, 29],
    ram: [38, 40, 41, 40, 42, 43, 42, 44, 43, 45, 46, 45, 44, 46, 47, 46, 45, 44, 45, 46],
    netIn: [2, 4, 3, 6, 5, 8, 7, 9, 6, 5, 7, 10, 8, 6, 7, 9, 11, 8, 6, 7],
    netOut: [1, 2, 2, 3, 2, 4, 3, 5, 4, 3, 4, 6, 5, 3, 4, 5, 7, 5, 3, 4],
    disk: [76, 77, 77, 78, 78, 78, 78, 77, 78, 78, 78, 78, 78, 78, 78, 78, 78, 78, 78, 78]
  }
};

var selectedAppSlug = 'absen-app';
var statRange = '24h';

function getApp(slug) {
  for (var i = 0; i < state.apps.length; i++) {
    if (state.apps[i].slug === slug) return state.apps[i];
  }
  return null;
}

function dotClass(status) {
  if (status === 'running') return '';
  if (status === 'failed') return 'crit';
  return 'stop';
}

function statusTone(status) {
  if (status === 'running') return 'ok';
  if (status === 'failed') return 'crit';
  return 'stop';
}

function iconName(value) {
  var names = {
    badge: 'Badge',
    point_of_sale: 'Kasir',
    database: 'Database',
    chat: 'Chat',
    public: 'Web publik',
    inventory_2: 'Inventaris',
    school: 'Sekolah',
    analytics: 'Analitik',
    api: 'API',
    settings: 'Pengaturan'
  };
  return names[value] || value;
}

function appIconHtml(app) {
  if (!app.icon) {
    return '<span class="dot ' + dotClass(app.status) + '" aria-hidden="true"></span>';
  }
  return '<span class="app-icon ' + statusTone(app.status) + '" aria-hidden="true">' +
    '<span class="ms">' + esc(app.icon) + '</span></span>';
}

function sortedLogs() {
  return state.logs.slice().sort(function (a, b) {
    return b.t.localeCompare(a.t);
  });
}

function logLevelClass(level) {
  if (level === 'err') return 'e';
  if (level === 'warn') return 'w';
  return 'i';
}

function logLevelLabel(level) {
  if (level === 'err') return 'ERR';
  if (level === 'warn') return 'WARN';
  return 'INFO';
}

function alertDot(sev) {
  if (sev === 'crit') return 'crit';
  if (sev === 'warn') return 'warn';
  return 'info';
}

function downsample(values, count) {
  if (values.length <= count) return values.slice();
  var out = [];
  var step = values.length / count;
  for (var i = 0; i < count; i++) {
    var start = Math.floor(i * step);
    var end = Math.floor((i + 1) * step);
    var slice = values.slice(start, Math.max(end, start + 1));
    var sum = 0;
    slice.forEach(function (value) { sum += value; });
    out.push(Math.round(sum / slice.length));
  }
  return out;
}

function lastValue(values) {
  return values.length ? values[values.length - 1] : 0;
}

function averageValue(values) {
  if (!values.length) return 0;
  var sum = 0;
  values.forEach(function (value) { sum += value; });
  return Math.round(sum / values.length);
}

function linePoints(values, max) {
  var ceiling = max || Math.max.apply(null, values) || 1;
  return values.map(function (value, index) {
    var x = values.length === 1 ? 0 : (index / (values.length - 1)) * 100;
    var y = 30 - (Math.min(value, ceiling) / ceiling) * 28 - 1;
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
}

function chartSvg(series, label, max) {
  var lines = series.map(function (item) {
    return '<polyline class="chartline ' + item.tone + '" points="' +
      linePoints(item.values, item.max || max) + '"/>';
  }).join('');
  return '<svg class="chart" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="' +
    esc(label) + '">' +
    '<line class="grid" x1="0" y1="1" x2="100" y2="1"/>' +
    '<line class="grid" x1="0" y1="15" x2="100" y2="15"/>' +
    '<line class="grid" x1="0" y1="29" x2="100" y2="29"/>' +
    lines + '</svg>';
}

function statCardHtml(card) {
  return '<article class="statcard">' +
    '<div class="k">' + esc(card.k) + '</div>' +
    '<div class="v">' + esc(String(card.v)) + '<span class="u">' + esc(card.u) + '</span></div>' +
    '<div class="f">' + esc(card.f) + '</div>' +
    chartSvg([{ values: card.values, tone: card.tone }], card.k + ' grafik', card.max) +
    '</article>';
}

function legendHtml(items) {
  return items.map(function (item) {
    return '<span class="lg"><i class="' + item.tone + '" aria-hidden="true"></i>' + esc(item.label) + '</span>';
  }).join('');
}

function timeLabels(count, kind) {
  var out = [];
  var weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  var months = ['Des', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov'];
  for (var i = 0; i < count; i++) {
    if (kind === 'jam') {
      var minutes = (12 * 60 + 20 - i * 5 + 1440) % 1440;
      out.push(String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0'));
    } else if (kind === 'hari') {
      var hour = (12 - i + 48) % 24;
      out.push(String(hour).padStart(2, '0') + ':00');
    } else if (kind === 'mingguan') {
      out.push(weekdays[i % 7] + (i >= 7 ? ' 2' : ''));
    } else if (kind === 'bulan') {
      out.push((i + 1) + ' Nov');
    } else {
      out.push(months[i % months.length]);
    }
  }
  return out;
}

function axisHtml(labels) {
  var step = Math.max(1, Math.ceil(labels.length / 6));
  var picks = [];
  labels.forEach(function (label, index) {
    if (index % step === 0) picks.push(label);
  });
  if (picks[picks.length - 1] !== labels[labels.length - 1]) picks.push(labels[labels.length - 1]);
  return picks.map(function (label) {
    return '<span>' + esc(label) + '</span>';
  }).join('');
}

function bindChartTip(container) {
  if (container._tipBound) return;
  container._tipBound = true;

  function show(event) {
    var data = container._chartTip;
    var svg = container.querySelector('svg.chart');
    if (!data || !svg) return;
    var rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    var ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    var index = Math.round(ratio * (data.labels.length - 1));
    var rows = data.series.map(function (item) {
      return '<span>' + esc(item.label + ' ' + item.values[index] + item.unit) + '</span>';
    }).join('');
    data.tip.innerHTML = '<b>' + esc(data.labels[index]) + '</b>' + rows;
    data.tip.hidden = false;
    data.tip.style.left = Math.max(4, Math.min(rect.width - 148, ratio * rect.width - 64)) + 'px';
    data.tip.style.top = '8px';
  }

  function hide() {
    if (container._chartTip) container._chartTip.tip.hidden = true;
  }

  container.addEventListener('pointermove', function (event) {
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) show(event);
  });
  container.addEventListener('pointerleave', hide);
  container.addEventListener('click', show);
}

function setChartTip(container, labels, series) {
  var tip = container.querySelector('.charttip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'charttip';
    tip.hidden = true;
    container.appendChild(tip);
  }
  container._chartTip = { labels: labels, series: series, tip: tip };
  bindChartTip(container);
}

function seedFrom(slug) {
  var seed = 0;
  for (var i = 0; i < slug.length; i++) seed += slug.charCodeAt(i);
  return seed;
}

function appSeries(app, key) {
  if (!app || app.status !== 'running') return [0, 0, 0, 0, 0, 0, 0, 0];
  var seed = seedFrom(app.slug);
  var base = { cpu: parseInt(app.cpu, 10) || 4, ram: parseInt(app.ram, 10) || 80, netIn: 7, netOut: 4 }[key];
  var amp = { cpu: 8, ram: 24, netIn: 8, netOut: 5 }[key];
  var out = [];
  for (var i = 0; i < 8; i++) {
    var value = base + ((seed * (i + 3) * 7 + i * 11) % amp) - Math.floor(amp / 2);
    out.push(Math.max(0, value));
  }
  return out;
}

function statusWord(status) {
  if (status === 'running') return 'jalan';
  if (status === 'failed') return 'gagal';
  return 'berhenti';
}

function appStatusText(app) {
  if (app.status === 'running') return 'jalan, ' + app.up;
  if (app.status === 'failed') return 'gagal, ' + app.note;
  return 'berhenti, ' + app.note;
}

function appStatusClass(app) {
  if (app.status === 'failed') return 'crit';
  if (app.status === 'stopped') return 'stop';
  return '';
}

function renderRail() {
  var list = byId('appList');
  list.innerHTML = '';
  state.apps.forEach(function (app) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'applink';
    b.dataset.app = app.slug;
    b.setAttribute('aria-label', 'Buka konsol ' + app.slug + ', ' + statusWord(app.status));
    b.innerHTML =
      appIconHtml(app) +
      '<span class="nm">' + esc(app.slug) + '</span>' +
      '<span class="port">' + app.port + '</span>';
    list.appendChild(b);
  });
}

function renderApps() {
  var box = byId('apps');
  box.innerHTML = '';
  state.apps.filter(function (app) {
    return app.status !== 'failed';
  }).forEach(function (app) {
    var card = document.createElement('article');
    card.className = 'app';
    card.dataset.app = app.slug;
    card.innerHTML =
      '<div class="app-top">' +
        appIconHtml(app) +
        '<span class="nm">' + esc(app.slug) + '</span>' +
        '<span class="port">:' + app.port + '</span>' +
      '</div>' +
      '<div class="st ' + appStatusClass(app) + '">' + esc(appStatusText(app)) + '</div>' +
      '<svg class="spark ' + (app.status === 'running' ? '' : 'off') + '" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">' +
        '<polyline points="' + app.spark + '"/>' +
      '</svg>' +
      '<div class="metrics">' +
        '<span>cpu <b>' + esc(app.cpu) + '</b></span>' +
        '<span>ram <b>' + esc(app.ram) + '</b></span>' +
      '</div>' +
      '<div class="app-actions">' +
        '<button class="btn" type="button" data-open="' + app.slug + '"><span class="ms" aria-hidden="true">terminal</span>Buka konsol</button>' +
        '<a class="btn quiet" href="#app-stats" data-app="' + app.slug + '"><span class="ms" aria-hidden="true">query_stats</span>Statistik</a>' +
      '</div>';
    box.appendChild(card);
  });

  var add = document.createElement('a');
  add.className = 'app app-add';
  add.href = '#new-app';
  add.innerHTML =
    '<span class="plus ms" aria-hidden="true">add</span>' +
    '<span class="nm">Buat app</span>' +
    '<span class="hint">Daftarkan folder dan manifest baru.</span>';
  box.appendChild(add);
}

function renderAttention() {
  var box = byId('attention');
  box.innerHTML = '';
  state.apps.filter(function (app) {
    return app.status === 'failed';
  }).forEach(function (app) {
    var band = document.createElement('section');
    band.className = 'attention';
    band.setAttribute('aria-labelledby', 'att-' + app.slug);
    band.innerHTML =
      '<div>' +
        '<div class="kicker">Perlu perhatian</div>' +
        '<h2 id="att-' + app.slug + '">' + esc(app.slug) + ' gagal start</h2>' +
        '<p>' + esc(app.note) + '. Log terakhir:</p>' +
        '<code>' + esc(app.error || 'proses keluar tanpa pesan') + '</code>' +
      '</div>' +
      '<div class="actions">' +
        '<button class="btn" type="button" data-open="' + app.slug + '"><span class="ms" aria-hidden="true">terminal</span>Buka konsol</button>' +
        '<button class="btn primary" type="button" data-restart="' + app.slug + '"><span class="ms" aria-hidden="true">restart_alt</span>Mulai ulang</button>' +
      '</div>';
    box.appendChild(band);
  });
}

function updateAppSummary() {
  var total = state.apps.length;
  var run = 0;
  var stop = 0;
  var fail = 0;
  state.apps.forEach(function (app) {
    if (app.status === 'running') run++;
    else if (app.status === 'failed') fail++;
    else stop++;
  });
  byId('appSummary').textContent =
    total + ' app terdaftar, ' + run + ' jalan, ' + stop + ' berhenti, ' + fail + ' gagal';
  byId('appCount').textContent = total + ' terdaftar';
}

function renderOverviewLogs() {
  var box = byId('overviewLogs');
  if (!box) return;
  box.innerHTML = sortedLogs().slice(0, 4).map(function (row) {
    return '<div class="logrow">' +
      '<span class="lv ' + logLevelClass(row.level) + '">' + logLevelLabel(row.level) + '</span>' +
      '<span class="msg">' + esc(row.app + ': ' + row.msg) + '</span>' +
      '<span class="t">' + esc(row.t.slice(0, 5)) + '</span>' +
      '</div>';
  }).join('');
}

function renderOverviewAlerts() {
  var box = byId('overviewAlerts');
  if (!box) return;
  var unread = state.alerts.filter(function (alert) { return !alert.read; });
  var rows = (unread.length ? unread : state.alerts).slice(0, 3);
  box.innerHTML = rows.map(function (alert) {
    return '<div class="alertrow">' +
      '<span class="dot ' + alertDot(alert.sev) + '" aria-hidden="true"></span>' +
      '<div class="body"><b>' + esc(alert.title) + '</b><div>' + esc(alert.body) + '</div></div>' +
      '<span class="t">' + esc(alert.time) + '</span>' +
      '</div>';
  }).join('');
  byId('alertSummary').textContent = unread.length + ' belum dibaca';
}

function updateNavCounts() {
  var errors = state.logs.filter(function (row) { return row.level === 'err'; }).length;
  var unread = state.alerts.filter(function (alert) { return !alert.read; }).length;
  var logCount = byId('navLogCount');
  var alertCount = byId('navAlertCount');
  if (logCount) {
    logCount.textContent = errors;
    logCount.setAttribute('aria-label', errors + ' error');
  }
  if (alertCount) {
    alertCount.textContent = unread;
    alertCount.setAttribute('aria-label', unread + ' belum dibaca');
  }
}

function renderOverviewStats() {
  var box = byId('overviewStatGrid');
  if (!box) return;
  var m = state.metrics;
  var cards = [
    { k: 'CPU', v: lastValue(m.cpu), u: '%', f: 'rata-rata ' + averageValue(m.cpu) + '% dari 20 sampel', values: m.cpu.slice(-12), max: 100, tone: 'cpu' },
    { k: 'RAM', v: lastValue(m.ram), u: '%', f: 'sekitar 1,8 GB dari 4 GB', values: m.ram.slice(-12), max: 100, tone: 'ram' },
    { k: 'Jaringan masuk', v: lastValue(m.netIn), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, m.netIn.slice(-12)) + ' MB/s', values: m.netIn.slice(-12), max: 12, tone: 'rx' },
    { k: 'Jaringan keluar', v: lastValue(m.netOut), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, m.netOut.slice(-12)) + ' MB/s', values: m.netOut.slice(-12), max: 12, tone: 'tx' }
  ];
  box.innerHTML = cards.map(statCardHtml).join('');
}

function refreshOverview() {
  renderRail();
  renderApps();
  renderAttention();
  updateAppSummary();
  renderOverviewLogs();
  renderOverviewAlerts();
  renderOverviewStats();
  updateNavCounts();
}

function refreshAll() {
  refreshOverview();
  if (currentApp) renderConsole();
}

function say(msg) {
  var toast = byId('toast');
  byId('toastMsg').textContent = msg;
  toast.hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(function () {
    toast.hidden = true;
  }, 3000);
}

var validRoutes = ['login', 'overview', 'users', 'new', 'new-app', 'stats', 'app-stats', 'logs', 'alerts', 'deploy', 'states'];
var shellViews = ['overview', 'users', 'new', 'new-app', 'stats', 'app-stats', 'logs', 'alerts', 'deploy'];

function show(name, opts) {
  opts = opts || {};
  if (validRoutes.indexOf(name) === -1) name = 'overview';
  if (name === 'new-app' && !byId('appDone').hidden) resetAppForm();
  var isShell = shellViews.indexOf(name) > -1;

  byId('s-login').classList.toggle('on', name === 'login');
  byId('s-shell').classList.toggle('on', isShell);
  byId('s-states').classList.toggle('on', name === 'states');

  shellViews.forEach(function (view) {
    var el = byId('v-' + view);
    if (view === name) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
  });

  document.querySelectorAll('.navitem[data-nav]').forEach(function (item) {
    if (item.dataset.nav === name) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });

  document.querySelectorAll('.harness button[data-go]').forEach(function (btn) {
    btn.setAttribute('aria-current', btn.dataset.go === name ? 'true' : 'false');
  });

  byId('skip').hidden = !isShell;

  if (name === 'stats') renderStats();
  else if (name === 'app-stats') renderAppStats();
  else if (name === 'logs') renderLogs();
  else if (name === 'alerts') renderAlerts();
  else if (name === 'deploy') renderDeploy();

  if (!opts.silentHash && location.hash !== '#' + name) {
    try {
      history.replaceState(null, '', '#' + name);
    } catch (err) {
      location.hash = name;
    }
  }

  window.scrollTo(0, 0);
  closeRail(false);

  if (opts.focusMain && isShell) {
    byId('main').focus({ preventScroll: true });
  }
}

var rail = byId('rail');
var railScrim = byId('railScrim');
var menuBtn = byId('menuBtn');

function closeRail(restoreFocus) {
  var wasOpen = rail.classList.contains('open');
  rail.classList.remove('open');
  railScrim.classList.remove('open');
  menuBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus && wasOpen) menuBtn.focus();
}

menuBtn.addEventListener('click', function () {
  var open = !rail.classList.contains('open');
  rail.classList.toggle('open', open);
  railScrim.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) byId('railClose').focus();
});

byId('railClose').addEventListener('click', function () {
  closeRail(true);
});

railScrim.addEventListener('click', function () {
  closeRail(true);
});

document.addEventListener('click', function (e) {
  var link = e.target.closest('a[href^="#"]');
  if (!link) return;
  var target = link.getAttribute('href').slice(1);
  if (target === 'main' || validRoutes.indexOf(target) === -1) return;
  e.preventDefault();
  if (link.dataset.app && target === 'app-stats') selectedAppSlug = link.dataset.app;
  if (target === 'new-app' && !byId('appDone').hidden) resetAppForm();
  show(target, { focusMain: true });
});

document.querySelectorAll('.harness button[data-go]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var name = btn.dataset.go;
    if (name === 'new-app' && !byId('appDone').hidden) resetAppForm();
    show(name, { focusMain: true });
  });
});

window.addEventListener('hashchange', function () {
  var name = location.hash.slice(1);
  if (name === 'main') return;
  show(validRoutes.indexOf(name) > -1 ? name : 'overview', { silentHash: true });
});

byId('skip').addEventListener('click', function (e) {
  e.preventDefault();
  if (!byId('s-shell').classList.contains('on')) return;
  byId('main').focus();
  byId('main').scrollIntoView({ block: 'start' });
});

byId('loginForm').addEventListener('submit', function (e) {
  e.preventDefault();
  var banner = byId('loginErr');
  var input = byId('lp');
  var password = input.value.trim();

  if (!password) {
    byId('errTitle').textContent = 'Password wajib diisi';
    byId('errMsg').textContent = 'Isi password untuk melanjutkan.';
    banner.hidden = false;
    input.focus();
    return;
  }

  banner.hidden = true;
  var btn = byId('loginBtn');
  btn.disabled = true;
  setBtnLabel(btn, 'Memeriksa');

  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, 'Masuk');
    if (password !== 'portal') {
      byId('errTitle').textContent = 'Password salah';
      byId('errMsg').textContent = 'Sisa 3 percobaan sebelum jeda 60 detik.';
      banner.hidden = false;
      input.focus();
      return;
    }
    input.value = '';
    show('overview', { focusMain: true });
    say('Masuk sebagai ghif, admin');
  }, 450);
});

byId('logout').addEventListener('click', function () {
  closeConsole();
  closeModal();
  byId('lp').value = '';
  show('login');
  byId('lu').focus();
  say('Sesi ditutup');
});

var currentApp = null;
var lastConsoleFocus = null;

function lineHtml(inner) {
  return '<div class="l">' + inner + '</div>';
}

function initialLog(app) {
  var stamp = now();
  if (app.status === 'running') {
    var lines = [
      lineHtml('<span class="p">ghif@pixel-7</span>:<span class="d">~/apps/' + esc(app.slug) + '</span>$ npm run start'),
      lineHtml('<span class="ts">' + stamp + '</span> <span class="ok">ok</span> listening on :' + app.port)
    ];
    if (app.slug === 'absen-app') {
      lines.push(lineHtml('<span class="ts">12:05:02</span> <span class="w">warn</span> db pool 8/10'));
      lines.push(lineHtml('<span class="ts">12:05:19</span> <span class="e">error</span> koneksi DB timeout 5000ms, percobaan 1 dari 3'));
      lines.push(lineHtml('<span class="ts">12:05:24</span> <span class="ok">ok</span> DB tersambung kembali'));
    }
    return lines;
  }
  if (app.status === 'failed') {
    return [
      lineHtml('<span class="p">$</span> npm run start'),
      lineHtml('<span class="ts">12:05:14</span> <span class="e">error</span> ' + esc(app.error || 'proses keluar')),
      lineHtml('<span class="ts">12:05:14</span> <span class="d">exit 1</span>'),
      lineHtml('<span class="d">Proses berhenti. Tekan Nyalakan untuk mencoba lagi.</span>')
    ];
  }
  return [lineHtml('<span class="d">App belum dijalankan. Tekan Nyalakan untuk memulai.</span>')];
}

function renderConsole() {
  if (!currentApp) return;
  var app = currentApp;
  var running = app.status === 'running';

  byId('term').innerHTML = (app.log || []).join('');
  byId('consoleStatus').innerHTML =
    '<span class="dot ' + dotClass(app.status) + '" aria-hidden="true"></span>' + statusWord(app.status);

  byId('startBtn').hidden = running;
  byId('stopBtn').hidden = !running;
  byId('sigintBtn').hidden = !running;
  byId('cin').disabled = !running;
  byId('cin').placeholder = running
    ? 'ketik perintah, Enter untuk menjalankan'
    : 'nyalakan app untuk mengetik perintah';

  var term = byId('term');
  term.scrollTop = term.scrollHeight;
}

function openConsole(slug, trigger) {
  var app = getApp(slug);
  if (!app) return;
  closeRail(false);
  currentApp = app;
  var focusTarget = trigger || document.activeElement;
  if (focusTarget && focusTarget.closest && focusTarget.closest('#rail') && window.matchMedia('(max-width: 900px)').matches) {
    focusTarget = menuBtn;
  }
  lastConsoleFocus = focusTarget;
  if (!app.log) app.log = initialLog(app);

  byId('consoleTitle').textContent = app.slug;
  renderConsole();

  var panel = byId('console');
  panel.removeAttribute('inert');
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  byId('consoleScrim').classList.add('open');
  syncLock();
  byId('consoleClose').focus();
}

function closeConsole() {
  var panel = byId('console');
  if (!panel.classList.contains('open')) return;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  byId('consoleScrim').classList.remove('open');
  syncLock();

  var target = lastConsoleFocus;
  if (target && target.closest && target.closest('#rail') && window.matchMedia('(max-width: 900px)').matches) {
    target = menuBtn;
  }
  if ((!target || !document.contains(target)) && currentApp) {
    var replacement =
      document.querySelector('#apps .app[data-app="' + currentApp.slug + '"] [data-open]') ||
      document.querySelector('#attention [data-open="' + currentApp.slug + '"]') ||
      document.querySelector('#appList .applink[data-app="' + currentApp.slug + '"]');
    if (replacement) target = replacement;
  }
  if (target && document.contains(target) && target.getClientRects().length > 0) {
    target.focus();
  } else if (window.matchMedia('(max-width: 900px)').matches) {
    menuBtn.focus();
  } else {
    byId('main').focus({ preventScroll: true });
  }
  panel.setAttribute('inert', '');
  lastConsoleFocus = null;
}

function startApp(app) {
  if (!app || app.status === 'running') return;
  app.status = 'running';
  app.up = 'baru saja';
  app.cpu = '2%';
  app.ram = '64 MB';
  app.note = '';
  if (!app.log) app.log = [];
  app.log.push(lineHtml('<span class="p">$</span> npm run start'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="ok">ok</span> listening on :' + app.port));
  refreshAll();
  say(app.slug + ' dinyalakan');
}

function stopApp(app) {
  if (!app || app.status !== 'running') return;
  app.status = 'stopped';
  app.up = '-';
  app.cpu = '0%';
  app.ram = '0 MB';
  app.note = 'dihentikan manual';
  if (!app.log) app.log = [];
  app.log.push(lineHtml('<span class="p">^C</span>'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="w">SIGINT</span> diterima, menutup koneksi'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="d">exit 130</span>'));
  refreshAll();
  say(app.slug + ' dihentikan');
}

function restartApp(slug) {
  var app = getApp(slug);
  if (!app) return;
  if (app.status === 'running') {
    say(app.slug + ' sudah jalan');
    return;
  }
  if (!app.log) app.log = initialLog(app);
  startApp(app);
  var cardButton = document.querySelector('#apps .app[data-app="' + slug + '"] [data-open]');
  if (cardButton) cardButton.focus();
}

byId('consoleScrim').addEventListener('click', closeConsole);
byId('consoleClose').addEventListener('click', closeConsole);

document.addEventListener('click', function (e) {
  var open = e.target.closest('[data-open]');
  if (open) openConsole(open.dataset.open, open);
  var restart = e.target.closest('[data-restart]');
  if (restart) restartApp(restart.dataset.restart);
});

byId('appList').addEventListener('click', function (e) {
  var link = e.target.closest('.applink');
  if (link) openConsole(link.dataset.app, link);
});

byId('startBtn').addEventListener('click', function () {
  startApp(currentApp);
});

byId('stopBtn').addEventListener('click', function () {
  stopApp(currentApp);
});

byId('sigintBtn').addEventListener('click', function () {
  stopApp(currentApp);
});

byId('clearBtn').addEventListener('click', function () {
  if (!currentApp) return;
  currentApp.log = [lineHtml('<span class="d">layar dibersihkan ' + now() + '</span>')];
  renderConsole();
});

byId('term').addEventListener('click', function () {
  if (currentApp && currentApp.status === 'running') byId('cin').focus();
});

byId('cin').addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  var value = this.value.trim();
  if (!value || !currentApp) return;
  this.value = '';
  runCommand(currentApp, value);
});

function runCommand(app, raw) {
  app.log = app.log || [];
  app.log.push(lineHtml('<span class="p">$</span> ' + esc(raw)));

  if (raw === 'clear') {
    app.log = [lineHtml('<span class="d">layar dibersihkan ' + now() + '</span>')];
  } else if (raw === 'help') {
    app.log.push(lineHtml('<span class="d">perintah: status, ls, npm start, clear, help</span>'));
  } else if (raw === 'start' || raw === 'npm start' || raw === 'npm run start') {
    renderConsole();
    startApp(app);
    return;
  } else if (raw === 'status') {
    app.log.push(lineHtml('<span class="ok">' + esc(app.slug) + '</span> ' + statusWord(app.status) + ' di :' + app.port));
  } else if (raw === 'ls') {
    app.log.push(lineHtml('<span class="d">index.js  manifest.json  package.json  logs/  routes/</span>'));
  } else if (raw.indexOf('rm -rf') === 0) {
    app.log.push(lineHtml('<span class="e">ditolak</span> <span class="d">perintah merusak butuh konfirmasi di luar konsol</span>'));
  } else {
    app.log.push(lineHtml('<span class="e">perintah tidak dikenal</span> <span class="d">' + esc(raw.split(' ')[0]) + '</span>'));
  }

  renderConsole();
}

function syncLock() {
  var locked = byId('console').classList.contains('open') || byId('modal').classList.contains('open');
  document.body.classList.toggle('lock', locked);
}

function trapFocus(e, container) {
  var nodes = container.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  var list = Array.prototype.filter.call(nodes, function (el) {
    return el.getClientRects().length > 0 && !el.hasAttribute('hidden');
  });
  if (!list.length) return;
  var first = list[0];
  var last = list[list.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

var roleFilter = 'all';
var uq = byId('uq');

function userRows() {
  return Array.prototype.slice.call(document.querySelectorAll('#urows tr[data-role]'));
}

function applyUserFilter() {
  var shown = 0;
  var query = uq.value.toLowerCase().trim();
  userRows().forEach(function (row) {
    var roleOk = roleFilter === 'all' || row.dataset.role === roleFilter;
    var queryOk = !query || row.dataset.search.indexOf(query) > -1;
    var visible = roleOk && queryOk;
    row.hidden = !visible;
    if (visible) shown++;
  });
  byId('emptyRow').hidden = shown !== 0;
}

function updateUserSummary() {
  var rows = userRows();
  var active = rows.filter(function (row) {
    return row.dataset.active === '1';
  }).length;
  byId('userSummary').textContent =
    rows.length + ' akun, ' + active + ' aktif, ' + (rows.length - active) + ' nonaktif';
}

function actionHtml(name, init, active) {
  var icon = '<span class="ms" aria-hidden="true">power_settings_new</span>';
  if (active) {
    return '<button class="btn danger" type="button" data-off="' + esc(name) + '" data-init="' + esc(init) +
      '" aria-label="Nonaktifkan ' + esc(name) + '">' + icon + '<span>Nonaktifkan</span></button>';
  }
  return '<button class="btn" type="button" data-on="' + esc(name) + '" data-init="' + esc(init) +
    '" aria-label="Aktifkan ' + esc(name) + '">' + icon + '<span>Aktifkan</span></button>';
}

document.querySelectorAll('.chip[data-role]').forEach(function (chip) {
  chip.addEventListener('click', function () {
    document.querySelectorAll('.chip[data-role]').forEach(function (x) {
      x.setAttribute('aria-pressed', 'false');
    });
    chip.setAttribute('aria-pressed', 'true');
    roleFilter = chip.dataset.role;
    applyUserFilter();
  });
});

uq.addEventListener('input', applyUserFilter);

var pendingRow = null;
var modalMode = 'off';
var modalTrigger = null;

function openUserModal(btn) {
  var row = btn.closest('tr');
  if (!row) return;
  var activating = btn.hasAttribute('data-on');
  var name = row.dataset.person || btn.dataset.off || btn.dataset.on;
  var roleEl = row.querySelector('.role-tag');
  var emailEl = row.querySelector('.em');

  pendingRow = row;
  modalMode = activating ? 'on' : 'off';
  modalTrigger = btn;

  byId('mName').textContent = name;
  byId('mInit').textContent = row.dataset.init || btn.dataset.init || '';
  byId('mMeta').textContent =
    (roleEl ? roleEl.textContent : '') + ', ' + (emailEl ? emailEl.textContent : '');
  byId('modalTitle').textContent = activating ? 'Aktifkan pengguna?' : 'Nonaktifkan pengguna?';
  byId('modalBody').textContent = activating
    ? 'Akun bisa login lagi dengan password yang sama. Sesi lama tetap dicabut.'
    : 'Akun tidak bisa login lagi dan semua sesi aktifnya dicabut. Audit trail tetap tersimpan.';

  var ok = byId('mOk');
  setBtnLabel(ok, activating ? 'Aktifkan' : 'Nonaktifkan');
  ok.className = activating ? 'btn primary' : 'btn danger';

  var modal = byId('modal');
  modal.removeAttribute('inert');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  byId('modalScrim').classList.add('open');
  syncLock();
  byId('mCancel').focus();
}

function closeModal(nextTrigger) {
  var modal = byId('modal');
  if (!modal.classList.contains('open')) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  byId('modalScrim').classList.remove('open');
  syncLock();

  var target = nextTrigger || modalTrigger;
  if (target && document.contains(target)) target.focus();
  modal.setAttribute('inert', '');

  pendingRow = null;
  modalTrigger = null;
}

document.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-off],[data-on]');
  if (btn) openUserModal(btn);
});

byId('mCancel').addEventListener('click', function () {
  closeModal();
});

byId('modalScrim').addEventListener('click', function () {
  closeModal();
});

byId('mOk').addEventListener('click', function () {
  if (!pendingRow) return;
  var row = pendingRow;
  var activate = modalMode === 'on';
  var name = row.dataset.person;

  row.dataset.active = activate ? '1' : '0';
  row.querySelector('.state-cell').innerHTML = activate
    ? '<span class="dot" aria-hidden="true"></span>aktif'
    : '<span class="dot off" aria-hidden="true"></span>nonaktif';

  var cell = row.querySelector('td[data-label="Aksi"]');
  cell.innerHTML = actionHtml(name, row.dataset.init, activate);
  var nextTrigger = cell.querySelector('button');

  updateUserSummary();
  applyUserFilter();
  closeModal(nextTrigger);
  say(name + (activate ? ' diaktifkan' : ' dinonaktifkan, sesi dicabut'));
});

var perms = {
  admin: [
    ['Lihat overview dan statistik', 1],
    ['Lihat log', 1],
    ['Buka konsol', 1],
    ['Nyalakan dan hentikan app', 1],
    ['Deploy dan rollback', 1],
    ['Buat dan hapus app', 1],
    ['Kelola pengguna', 1],
    ['Ubah pengaturan sistem', 1]
  ],
  operator: [
    ['Lihat overview dan statistik', 1],
    ['Lihat log', 1],
    ['Buka konsol', 1],
    ['Nyalakan dan hentikan app', 1],
    ['Deploy dan rollback', 1],
    ['Buat dan hapus app', 0],
    ['Kelola pengguna', 0],
    ['Ubah pengaturan sistem', 0]
  ],
  viewer: [
    ['Lihat overview dan statistik', 1],
    ['Lihat log', 1],
    ['Buka konsol', 0],
    ['Nyalakan dan hentikan app', 0],
    ['Deploy dan rollback', 0],
    ['Buat dan hapus app', 0],
    ['Kelola pengguna', 0],
    ['Ubah pengaturan sistem', 0]
  ]
};

function renderPerms(role) {
  var box = byId('permList');
  box.innerHTML = '';
  perms[role].forEach(function (item) {
    var row = document.createElement('div');
    row.className = 'pitem' + (item[1] ? '' : ' no');
    row.innerHTML = '<span class="mark" aria-hidden="true">' + (item[1] ? '✓' : '✕') + '</span>' + item[0];
    box.appendChild(row);
  });
  byId('roleLabel').textContent = role;
}

document.querySelectorAll('input[name="role"]').forEach(function (radio) {
  radio.addEventListener('change', function () {
    document.querySelectorAll('.roleopt').forEach(function (opt) {
      opt.classList.toggle('on', opt.contains(radio));
    });
    renderPerms(radio.value);
  });
});

var forceChg = byId('forceChg');
function toggleForce() {
  var on = forceChg.getAttribute('aria-checked') === 'true';
  forceChg.setAttribute('aria-checked', on ? 'false' : 'true');
}
forceChg.addEventListener('click', toggleForce);
forceChg.addEventListener('keydown', function (e) {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    toggleForce();
  }
});

byId('genPass').addEventListener('click', function () {
  var chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  var out = 'portal-';
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  byId('nPass').value = out;
  say('Password baru dibuat');
});

['nName', 'nUser'].forEach(function (id) {
  byId(id).addEventListener('input', function () {
    byId('auditName').textContent = byId('nUser').value || 'belum diisi';
  });
});

function setUserError(field, msg) {
  var error = byId('eUser' + field);
  var input = byId('n' + field);
  if (!error) return;
  if (msg) {
    error.textContent = msg;
    error.hidden = false;
    if (input) input.setAttribute('aria-invalid', 'true');
  } else {
    error.hidden = true;
    error.textContent = '';
    if (input) input.removeAttribute('aria-invalid');
  }
}

function clearUserErrors() {
  ['Name', 'User', 'Email', 'Pass'].forEach(function (field) {
    setUserError(field, '');
  });
}

function validateUser() {
  var errors = [];
  var name = byId('nName').value.trim();
  var username = byId('nUser').value.trim().toLowerCase();
  var email = byId('nEmail').value.trim();
  var password = byId('nPass').value;

  if (!name) errors.push({ field: 'Name', focus: 'nName', msg: 'Nama lengkap wajib diisi.' });
  else if (name.length > 80) errors.push({ field: 'Name', focus: 'nName', msg: 'Nama maksimal 80 karakter.' });

  if (!username) errors.push({ field: 'User', focus: 'nUser', msg: 'Username wajib diisi.' });
  else if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    errors.push({ field: 'User', focus: 'nUser', msg: 'Username 3 sampai 32 karakter, huruf kecil, angka, titik, garis bawah, atau tanda hubung.' });
  } else {
    var taken = userRows().some(function (row) {
      return row.dataset.username === username;
    });
    if (taken) errors.push({ field: 'User', focus: 'nUser', msg: 'Username ' + username + ' sudah dipakai.' });
  }

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push({ field: 'Email', focus: 'nEmail', msg: 'Format email belum benar.' });
  }

  if (!password) errors.push({ field: 'Pass', focus: 'nPass', msg: 'Password awal wajib diisi.' });
  else if (password.length < 8) errors.push({ field: 'Pass', focus: 'nPass', msg: 'Password minimal 8 karakter.' });

  return errors;
}

function showUserAlert(errors) {
  var box = byId('userFormErr');
  box.innerHTML = '<b>' + errors.length + ' isian perlu diperbaiki.</b><ul>' +
    errors.map(function (error) {
      return '<li>' + esc(error.msg) + '</li>';
    }).join('') + '</ul>';
  box.hidden = false;
}

byId('userForm').addEventListener('submit', function (e) {
  e.preventDefault();
  clearUserErrors();
  var errors = validateUser();

  if (errors.length) {
    errors.forEach(function (error) {
      setUserError(error.field, error.msg);
    });
    showUserAlert(errors);
    var first = byId(errors[0].focus);
    if (first) first.focus();
    return;
  }

  byId('userFormErr').hidden = true;

  var name = byId('nName').value.trim();
  var username = byId('nUser').value.trim().toLowerCase();
  var email = byId('nEmail').value.trim() || username + '@portal.local';
  var role = document.querySelector('input[name="role"]:checked').value;
  var password = byId('nPass').value;
  var forced = forceChg.getAttribute('aria-checked') === 'true';
  var initials = name.split(/\s+/).map(function (word) {
    return word.charAt(0);
  }).slice(0, 2).join('').toUpperCase() || 'PN';

  var row = document.createElement('tr');
  row.dataset.role = role;
  row.dataset.search = (name + ' ' + email + ' ' + username).toLowerCase();
  row.dataset.username = username;
  row.dataset.person = name;
  row.dataset.init = initials;
  row.dataset.active = '1';
  row.innerHTML =
    '<td class="cell-user" data-label="Pengguna">' +
      '<div class="who-cell">' +
        '<div class="avatar" aria-hidden="true">' + esc(initials) + '</div>' +
        '<div><div class="nm">' + esc(name) + '</div><div class="em">' + esc(email) + '</div></div>' +
      '</div>' +
    '</td>' +
    '<td data-label="Role"><span class="role-tag ' + role + '">' + role + '</span></td>' +
    '<td data-label="Status"><span class="state-cell"><span class="dot" aria-hidden="true"></span>aktif</span></td>' +
    '<td data-label="Terakhir aktif">baru</td>' +
    '<td class="ta-r" data-label="Aksi">' + actionHtml(name, initials, true) + '</td>';

  byId('urows').insertBefore(row, byId('emptyRow'));

  byId('userForm').reset();
  document.querySelectorAll('.roleopt').forEach(function (opt) {
    opt.classList.toggle('on', opt.dataset.role === 'operator');
  });
  forceChg.setAttribute('aria-checked', 'true');
  byId('auditName').textContent = 'belum diisi';
  renderPerms('operator');
  clearUserErrors();

  roleFilter = 'all';
  uq.value = '';
  document.querySelectorAll('.chip[data-role]').forEach(function (chip) {
    chip.setAttribute('aria-pressed', chip.dataset.role === 'all' ? 'true' : 'false');
  });

  applyUserFilter();
  updateUserSummary();
  byId('udName').textContent = username;
  byId('udPass').textContent = password;
  byId('userDone').hidden = false;
  show('users', { focusMain: true });
  say('Akun ' + username + ' dibuat' + (forced ? ', password wajib diganti' : ''));
});

byId('udClose').addEventListener('click', function () {
  byId('userDone').hidden = true;
});

var lastCreated = null;

function badPath(value) {
  return /^[\/\\]/.test(value) || /\\/.test(value) || value.split('/').indexOf('..') > -1;
}

function buildManifest() {
  var env = {};
  document.querySelectorAll('#envRows .envrow').forEach(function (row) {
    var key = row.querySelector('.ek').value.trim();
    var value = row.querySelector('.ev').value;
    if (key) env[key] = value;
  });

  var deps = [];
  document.querySelectorAll('#depList input:checked').forEach(function (box) {
    deps.push(box.value);
  });

  var tags = byId('aTags').value.split(',').map(function (tag) {
    return tag.trim();
  }).filter(Boolean);

  var manifest = {
    schema: 1,
    slug: byId('aSlug').value.trim(),
    name: byId('aName').value.trim(),
    description: byId('aDesc').value.trim(),
    author: byId('aAuthor').value.trim(),
    version: byId('aVersion').value.trim(),
    runtime: {
      type: byId('aRuntime').value,
      entry: byId('aEntry').value.trim(),
      cwd: byId('aCwd').value.trim() || '.',
      env: env
    },
    port: Number(byId('aPort').value) || 0,
    preview: {
      url: byId('aPreview').value.trim(),
      healthcheck: byId('aHealth').value.trim() || '/'
    },
    logs: {
      dir: byId('aLogDir').value.trim() || 'logs',
      pattern: byId('aLogPattern').value.trim() || '*.log'
    },
    depends_on: deps,
    tags: tags
  };

  var icon = selectedIcon();
  if (icon) manifest.icon = icon;
  return manifest;
}

function selectedIcon() {
  var checked = document.querySelector('input[name="aIcon"]:checked');
  return checked ? checked.value : '';
}

function renderAppSummary() {
  var slug = byId('aSlug').value.trim();
  byId('sPath').textContent = '/root/apps/' + (slug || '<slug>') + '/';
  byId('sTmux').textContent = 'portal-' + (slug || '<slug>');
  byId('sPort').textContent = byId('aPort').value || '-';
  byId('sStatus').textContent = 'berhenti';
  var icon = selectedIcon();
  byId('sIcon').innerHTML = icon
    ? '<span class="ms" aria-hidden="true">' + esc(icon) + '</span>' + esc(iconName(icon))
    : 'tanpa ikon';
  byId('manifestPreview').textContent = JSON.stringify(buildManifest(), null, 2);
}

function makeEnvRow(key, value) {
  var row = document.createElement('div');
  row.className = 'envrow';
  row.innerHTML =
    '<input class="ek" placeholder="KEY" aria-label="Nama environment" spellcheck="false">' +
    '<input class="ev" placeholder="value" aria-label="Nilai environment">' +
    '<button class="btn" type="button" aria-label="Hapus environment">✕</button>';
  row.querySelector('.ek').value = key || '';
  row.querySelector('.ev').value = value || '';

  row.querySelector('button').addEventListener('click', function () {
    row.remove();
    renderAppSummary();
  });

  row.querySelectorAll('input').forEach(function (input) {
    input.addEventListener('input', function () {
      input.classList.remove('invalid');
      input.removeAttribute('aria-invalid');
      renderAppSummary();
    });
  });

  byId('envRows').appendChild(row);
  return row;
}

function setFieldError(field, msg) {
  var error = byId('e' + field);
  var input = byId('a' + field);
  if (!error) return;
  if (msg) {
    error.textContent = msg;
    error.hidden = false;
    if (input) {
      input.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
    }
  } else {
    error.hidden = true;
    error.textContent = '';
    if (input) {
      input.classList.remove('invalid');
      input.removeAttribute('aria-invalid');
    }
  }
}

function clearAppErrors() {
  ['Slug', 'Name', 'Version', 'Entry', 'Cwd', 'Port', 'Env', 'Preview', 'Health', 'LogDir'].forEach(function (field) {
    setFieldError(field, '');
  });
  document.querySelectorAll('#envRows .ek.invalid').forEach(function (input) {
    input.classList.remove('invalid');
    input.removeAttribute('aria-invalid');
  });
}

function validateApp() {
  var errors = [];
  var slug = byId('aSlug').value.trim();
  var name = byId('aName').value.trim();
  var version = byId('aVersion').value.trim();
  var entry = byId('aEntry').value.trim();
  var cwd = byId('aCwd').value.trim();
  var portRaw = byId('aPort').value.trim();
  var port = Number(portRaw);
  var preview = byId('aPreview').value.trim();
  var health = byId('aHealth').value.trim();
  var logDir = byId('aLogDir').value.trim();

  if (!slug) {
    errors.push({ field: 'Slug', focus: 'aSlug', msg: 'Slug wajib diisi.' });
  } else if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) {
    errors.push({ field: 'Slug', focus: 'aSlug', msg: 'Slug hanya huruf kecil, angka, dan tanda hubung, 2 sampai 32 karakter.' });
  } else if (['panel', 'api', 'ws', 'admin', 'login', 'logout'].indexOf(slug) > -1) {
    errors.push({ field: 'Slug', focus: 'aSlug', msg: 'Slug ' + slug + ' dipakai panel.' });
  } else if (state.apps.some(function (app) { return app.slug === slug; })) {
    errors.push({ field: 'Slug', focus: 'aSlug', msg: 'Slug ' + slug + ' sudah dipakai.' });
  }

  if (!name) errors.push({ field: 'Name', focus: 'aName', msg: 'Nama app wajib diisi.' });
  else if (name.length > 60) errors.push({ field: 'Name', focus: 'aName', msg: 'Nama app maksimal 60 karakter.' });

  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push({ field: 'Version', focus: 'aVersion', msg: 'Versi harus angka.angka.angka, contoh 0.1.0.' });
  }

  if (!entry) errors.push({ field: 'Entry', focus: 'aEntry', msg: 'Entry wajib diisi.' });
  else if (entry === '.' || badPath(entry)) {
    errors.push({ field: 'Entry', focus: 'aEntry', msg: 'Entry harus path relatif di dalam folder app, tanpa .. dan tanpa garis miring di depan.' });
  }

  if (cwd && cwd !== '.' && badPath(cwd)) {
    errors.push({ field: 'Cwd', focus: 'aCwd', msg: 'Working directory harus relatif, tanpa .. dan tanpa garis miring di depan.' });
  }

  if (!/^\d+$/.test(portRaw) || port < 1 || port > 65535) {
    errors.push({ field: 'Port', focus: 'aPort', msg: 'Port harus angka 1 sampai 65535.' });
  } else {
    var owner = null;
    state.apps.forEach(function (app) {
      if (app.port === port) owner = app.slug;
    });
    if (owner) errors.push({ field: 'Port', focus: 'aPort', msg: 'Port ' + port + ' sudah dipakai ' + owner + '.' });
  }

  var envKeys = {};
  var envBad = false;
  document.querySelectorAll('#envRows .envrow').forEach(function (row) {
    var keyInput = row.querySelector('.ek');
    var key = keyInput.value.trim();
    var value = row.querySelector('.ev').value;
    if (!key && !value) return;
    if (!key) {
      envBad = true;
      keyInput.classList.add('invalid');
      keyInput.setAttribute('aria-invalid', 'true');
    } else if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) {
      envBad = true;
      keyInput.classList.add('invalid');
      keyInput.setAttribute('aria-invalid', 'true');
    } else if (envKeys[key]) {
      envBad = true;
      keyInput.classList.add('invalid');
      keyInput.setAttribute('aria-invalid', 'true');
    } else {
      envKeys[key] = true;
    }
  });
  if (envBad) {
    errors.push({ field: 'Env', focus: 'addEnv', msg: 'Nama env harus huruf besar, angka, atau garis bawah, dan tidak boleh dobel.' });
  }

  if (preview && !/^https?:\/\/\S+$/.test(preview)) {
    errors.push({ field: 'Preview', focus: 'aPreview', msg: 'URL preview harus diawali http:// atau https://.' });
  }
  if (health && health.charAt(0) !== '/') {
    errors.push({ field: 'Health', focus: 'aHealth', msg: 'Healthcheck harus diawali /.' });
  }
  if (logDir && badPath(logDir)) {
    errors.push({ field: 'LogDir', focus: 'aLogDir', msg: 'Folder log harus relatif, tanpa .. dan tanpa garis miring di depan.' });
  }

  return errors;
}

function showAppAlert(errors) {
  var box = byId('appFormErr');
  box.innerHTML = '<b>' + errors.length + ' isian perlu diperbaiki.</b><ul>' +
    errors.map(function (error) {
      return '<li>' + esc(error.msg) + '</li>';
    }).join('') + '</ul>';
  box.hidden = false;
}

function registerApp(manifest) {
  state.apps.push({
    slug: manifest.slug,
    port: manifest.port,
    status: 'stopped',
    up: '-',
    cpu: '0%',
    ram: '0 MB',
    note: 'baru dibuat',
    icon: manifest.icon || '',
    version: manifest.version,
    spark: '0,24 100,24',
    log: null
  });

  var dep = document.createElement('label');
  dep.className = 'dep';
  dep.innerHTML = '<input type="checkbox" value="' + esc(manifest.slug) + '"> ' + esc(manifest.slug);
  dep.querySelector('input').addEventListener('change', renderAppSummary);
  byId('depList').appendChild(dep);

  refreshOverview();
  fillAppSelects();
}

function showAppDone(manifest) {
  byId('appFormWrap').hidden = true;
  var done = byId('appDone');
  done.hidden = false;
  byId('appCancelTop').textContent = 'Ke overview';
  byId('doneName').textContent = manifest.name;
  byId('doneSlug').textContent = manifest.slug;
  byId('doneIcon').innerHTML = appIconHtml({
    icon: manifest.icon || '',
    status: 'stopped'
  });
  byId('donePath').textContent = '/root/apps/' + manifest.slug + '/';
  byId('doneTmux').textContent = 'portal-' + manifest.slug;
  byId('donePort').textContent = manifest.port;
  byId('doneManifest').textContent = JSON.stringify(manifest, null, 2);
  done.scrollIntoView({ block: 'start' });
  done.setAttribute('tabindex', '-1');
  done.focus({ preventScroll: true });
  say('App ' + manifest.slug + ' terdaftar');
}

function resetAppForm() {
  byId('appForm').reset();
  byId('envRows').innerHTML = '';
  makeEnvRow('NODE_ENV', 'production');
  clearAppErrors();
  byId('appFormErr').hidden = true;
  byId('appFormErr').innerHTML = '';

  var next = 3003;
  while (state.apps.some(function (app) { return app.port === next; })) next++;
  byId('aPort').value = next;
  byId('aPreview').value = 'http://127.0.0.1:' + next;

  byId('appCancelTop').textContent = 'Batal';
  byId('appFormWrap').hidden = false;
  byId('appDone').hidden = true;
  renderAppSummary();
  byId('aSlug').focus();
}

function selectText(el) {
  var range = document.createRange();
  range.selectNodeContents(el);
  var selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function copyManifest(el) {
  var text = el.textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      say('Manifest disalin');
    }, function () {
      selectText(el);
      say('Teks dipilih, tekan Ctrl+C');
    });
  } else {
    selectText(el);
    say('Teks dipilih, tekan Ctrl+C');
  }
}

['aSlug', 'aName', 'aDesc', 'aAuthor', 'aVersion', 'aTags', 'aEntry', 'aCwd', 'aPort', 'aPreview', 'aHealth', 'aLogDir', 'aLogPattern'].forEach(function (id) {
  byId(id).addEventListener('input', function () {
    clearAppErrors();
    renderAppSummary();
  });
});

byId('aPort').addEventListener('input', function () {
  var port = this.value.trim();
  var preview = byId('aPreview');
  if (preview.value === '' || /^http:\/\/127\.0\.0\.1:\d+$/.test(preview.value)) {
    preview.value = port ? 'http://127.0.0.1:' + port : '';
  }
  renderAppSummary();
});

byId('aRuntime').addEventListener('change', function () {
  var map = { node: 'index.js', python: 'main.py', static: 'index.html', custom: '' };
  var entry = byId('aEntry');
  if (!entry.value.trim() || ['index.js', 'main.py', 'index.html'].indexOf(entry.value.trim()) > -1) {
    entry.value = map[this.value];
  }
  renderAppSummary();
});

document.querySelectorAll('#depList input').forEach(function (box) {
  box.addEventListener('change', renderAppSummary);
});

byId('addEnv').addEventListener('click', function () {
  var row = makeEnvRow('', '');
  row.querySelector('.ek').focus();
  renderAppSummary();
});

document.querySelectorAll('input[name="aIcon"]').forEach(function (radio) {
  radio.addEventListener('change', renderAppSummary);
});

byId('appForm').addEventListener('submit', function (e) {
  e.preventDefault();
  clearAppErrors();
  var errors = validateApp();

  if (errors.length) {
    errors.forEach(function (error) {
      setFieldError(error.field, error.msg);
    });
    showAppAlert(errors);
    var first = byId(errors[0].focus);
    if (first) first.focus();
    return;
  }

  byId('appFormErr').hidden = true;
  var btn = byId('createApp');
  btn.disabled = true;
  setBtnLabel(btn, 'Membuat');
  var manifest = buildManifest();

  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, 'Buat app');
    lastCreated = manifest;
    registerApp(manifest);
    showAppDone(manifest);
  }, 650);
});

byId('doneConsole').addEventListener('click', function () {
  if (lastCreated) openConsole(lastCreated.slug, byId('doneConsole'));
});

byId('copyManifest').addEventListener('click', function () {
  copyManifest(byId('manifestPreview'));
});

byId('copyDone').addEventListener('click', function () {
  copyManifest(byId('doneManifest'));
});

byId('newAgain').addEventListener('click', resetAppForm);

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    if (byId('modal').classList.contains('open')) {
      closeModal();
      return;
    }
    if (byId('console').classList.contains('open')) {
      closeConsole();
      return;
    }
    if (rail.classList.contains('open')) {
      closeRail(true);
      return;
    }
  }

  if (e.key === 'Tab') {
    if (byId('modal').classList.contains('open')) trapFocus(e, byId('modal'));
    else if (byId('console').classList.contains('open')) trapFocus(e, byId('console'));
  }
});

/* Logs, Alerts, Deploy */

function fillAppSelects() {
  var slugs = state.apps.map(function (app) { return app.slug; });
  var logSel = byId('logApp');
  var logValue = logSel.value || 'all';
  logSel.innerHTML = '<option value="all">Semua app</option>' +
    ['panel'].concat(slugs).map(function (slug) {
      return '<option value="' + esc(slug) + '">' + esc(slug) + '</option>';
    }).join('');
  if (logValue === 'all' || ['panel'].concat(slugs).indexOf(logValue) > -1) logSel.value = logValue;

  ['dApp', 'dPreview'].forEach(function (id) {
    var sel = byId(id);
    var value = sel.value;
    sel.innerHTML = slugs.map(function (slug) {
      return '<option value="' + esc(slug) + '">' + esc(slug) + '</option>';
    }).join('');
    if (slugs.indexOf(value) > -1) sel.value = value;
  });

  var statSel = byId('statApp');
  if (statSel) {
    statSel.innerHTML = slugs.map(function (slug) {
      return '<option value="' + esc(slug) + '">' + esc(slug) + '</option>';
    }).join('');
    if (slugs.indexOf(selectedAppSlug) === -1) selectedAppSlug = slugs[0] || '';
    if (selectedAppSlug) statSel.value = selectedAppSlug;
  }
  updatePreviewUrl();
}

function updatePreviewUrl() {
  var sel = byId('dPreview');
  var url = 'https://server.pardus-tint.ts.net:8444/p/' + (sel.value || 'app') + '/';
  byId('previewUrl').textContent = url;
}

var statRanges = {
  '1h': { count: 12, note: '12 sampel, tiap 5 menit', kind: 'jam' },
  '24h': { count: 20, note: '20 sampel ringkas 24 jam', kind: 'hari' },
  '7d': { count: 14, note: '14 sampel mingguan', kind: 'mingguan' },
  '30d': { count: 12, note: '12 sampel harian', kind: 'bulan' },
  '1y': { count: 10, note: '10 sampel bulanan', kind: 'tahun' }
};

var statSortMap = { '1h': 'jam', '24h': 'hari', '7d': 'mingguan' };

function renderStats() {
  var cfg = statRanges[statRange] || statRanges['24h'];
  var m = state.metrics;
  var cpu = downsample(m.cpu, cfg.count);
  var ram = downsample(m.ram, cfg.count);
  var netIn = downsample(m.netIn, cfg.count);
  var netOut = downsample(m.netOut, cfg.count);
  var disk = downsample(m.disk, cfg.count);
  var labels = timeLabels(cfg.count, cfg.kind);
  var cards = [
    { k: 'CPU', v: lastValue(cpu), u: '%', f: 'rata-rata ' + averageValue(cpu) + '%', values: cpu, max: 100, tone: 'cpu' },
    { k: 'RAM', v: lastValue(ram), u: '%', f: 'sekitar ' + (lastValue(ram) * 0.04).toFixed(1).replace('.', ',') + ' GB dari 4 GB', values: ram, max: 100, tone: 'ram' },
    { k: 'Jaringan masuk', v: lastValue(netIn), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, netIn) + ' MB/s', values: netIn, max: 12, tone: 'rx' },
    { k: 'Jaringan keluar', v: lastValue(netOut), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, netOut) + ' MB/s', values: netOut, max: 12, tone: 'tx' }
  ];

  byId('statCards').innerHTML = cards.map(statCardHtml).join('');
  byId('statsRangeNote').textContent = cfg.note;
  byId('netLegend').innerHTML = legendHtml([
    { label: 'Masuk ' + lastValue(netIn) + ' MB/s', tone: 'rx' },
    { label: 'Keluar ' + lastValue(netOut) + ' MB/s', tone: 'tx' }
  ]);
  byId('netChart').innerHTML = chartSvg([
    { values: netIn, tone: 'rx' },
    { values: netOut, tone: 'tx' }
  ], 'Jaringan masuk dan keluar', 12);
  byId('netAxis').innerHTML = axisHtml(labels);
  setChartTip(byId('netChart'), labels, [
    { label: 'Masuk', values: netIn, unit: ' MB/s' },
    { label: 'Keluar', values: netOut, unit: ' MB/s' }
  ]);

  var running = state.apps.filter(function (app) { return app.status === 'running'; });
  var peak = 1;
  running.forEach(function (app) {
    peak = Math.max(peak, parseInt(app.cpu, 10) || 0);
  });
  byId('topApps').innerHTML = running.slice().sort(function (a, b) {
    return (parseInt(b.cpu, 10) || 0) - (parseInt(a.cpu, 10) || 0);
  }).map(function (app) {
    var cpuNow = parseInt(app.cpu, 10) || 0;
    return '<div class="topline">' +
      '<span class="nm">' + esc(app.slug) + '</span>' +
      '<span class="val">' + cpuNow + '%</span>' +
      '<span class="bar"><i style="width:' + Math.round((cpuNow / peak) * 100) + '%"></i></span>' +
      '</div>';
  }).join('');

  byId('statsSummary').innerHTML =
    '<span>CPU rata-rata</span><code>' + averageValue(cpu) + '%</code>' +
    '<span>RAM terpakai</span><code>' + (Math.round(lastValue(ram) * 0.04 * 10) / 10).toFixed(1).replace('.', ',') + ' GB</code>' +
    '<span>Disk</span><code>' + lastValue(disk) + '% dari 32 GB</code>' +
    '<span>Jaringan masuk</span><code>' + lastValue(netIn) + ' MB/s</code>' +
    '<span>Jaringan keluar</span><code>' + lastValue(netOut) + ' MB/s</code>' +
    '<span>App jalan</span><code>' + running.length + ' dari ' + state.apps.length + '</code>' +
    '<span>Panel hidup</span><code>6 hari</code>';

  document.querySelectorAll('.toolbar .chip[data-range]').forEach(function (chip) {
    chip.setAttribute('aria-pressed', chip.dataset.range === statRange ? 'true' : 'false');
  });
  if (statSortMap[statRange]) byId('statSort').value = statSortMap[statRange];
}

function renderAppStats() {
  var app = getApp(selectedAppSlug) || state.apps[0];
  if (!app) return;
  selectedAppSlug = app.slug;
  var statSel = byId('statApp');
  if (statSel && statSel.value !== app.slug) statSel.value = app.slug;

  var live = app.status === 'running';
  var cpu = appSeries(app, 'cpu');
  var ram = appSeries(app, 'ram');
  var netIn = appSeries(app, 'netIn');
  var netOut = appSeries(app, 'netOut');
  var ramMax = Math.max(200, Math.max.apply(null, ram));
  var note = live ? 'rata-rata dari 8 sampel' : 'app tidak berjalan, sampel nol';

  byId('appStatHead').innerHTML =
    '<div class="appstat-id">' +
      appIconHtml(app) +
      '<div class="ttl"><h2>' + esc(app.slug) + '</h2><p>' + esc(app.version) + ' · port ' + app.port + ' · ' + esc(appStatusText(app)) + '</p></div>' +
      '<span class="role-tag ' + (live ? 'operator' : 'stop') + '">' + statusWord(app.status) + '</span>' +
    '</div>';

  byId('appStatCards').innerHTML = [
    { k: 'CPU', v: lastValue(cpu), u: '%', f: note, values: cpu, max: 100, tone: 'cpu' },
    { k: 'RAM', v: lastValue(ram), u: 'MB', f: note, values: ram, max: ramMax, tone: 'ram' },
    { k: 'Jaringan masuk', v: lastValue(netIn), u: 'KB/s', f: note, values: netIn, max: 12, tone: 'rx' },
    { k: 'Jaringan keluar', v: lastValue(netOut), u: 'KB/s', f: note, values: netOut, max: 12, tone: 'tx' }
  ].map(statCardHtml).join('');

  var appLabels = timeLabels(cpu.length, 'jam');
  byId('appPerfLegend').innerHTML = legendHtml([
    { label: 'CPU ' + lastValue(cpu) + '%', tone: 'cpu' },
    { label: 'RAM ' + lastValue(ram) + ' MB dari ' + ramMax + ' MB', tone: 'ram' }
  ]);
  byId('appPerfChart').innerHTML = chartSvg([
    { values: cpu, tone: 'cpu', max: 100 },
    { values: ram, tone: 'ram', max: ramMax }
  ], 'CPU dan RAM ' + app.slug, 100);
  byId('appPerfAxis').innerHTML = axisHtml(appLabels);
  setChartTip(byId('appPerfChart'), appLabels, [
    { label: 'CPU', values: cpu, unit: '%' },
    { label: 'RAM', values: ram, unit: ' MB' }
  ]);

  byId('appNetLegend').innerHTML = legendHtml([
    { label: 'Masuk ' + lastValue(netIn) + ' KB/s', tone: 'rx' },
    { label: 'Keluar ' + lastValue(netOut) + ' KB/s', tone: 'tx' }
  ]);
  byId('appNetChart').innerHTML = chartSvg([
    { values: netIn, tone: 'rx' },
    { values: netOut, tone: 'tx' }
  ], 'Jaringan ' + app.slug, 12);
  byId('appNetAxis').innerHTML = axisHtml(appLabels);
  setChartTip(byId('appNetChart'), appLabels, [
    { label: 'Masuk', values: netIn, unit: ' KB/s' },
    { label: 'Keluar', values: netOut, unit: ' KB/s' }
  ]);

  var restarts = seedFrom(app.slug) % 5;
  byId('appDetail').innerHTML =
    '<span>Status</span><span class="role-tag ' + (live ? 'operator' : 'stop') + '">' + statusWord(app.status) + '</span>' +
    '<span>Uptime</span><code>' + esc(app.up) + '</code>' +
    '<span>Port</span><code>' + app.port + '</code>' +
    '<span>Versi</span><code>' + esc(app.version) + '</code>' +
    '<span>CPU saat ini</span><code>' + esc(app.cpu) + '</code>' +
    '<span>RAM saat ini</span><code>' + esc(app.ram) + '</code>' +
    '<span>Restart</span><code>' + restarts + ' kali</code>' +
    '<span>Catatan</span><code>' + esc(app.note || '-') + '</code>';

  var times = ['12:20', '12:15', '12:10', '12:05', '12:00', '11:55'];
  byId('appSamples').innerHTML = times.map(function (time, index) {
    var pos = cpu.length - times.length + index;
    return '<tr>' +
      '<td>' + time + '</td>' +
      '<td>' + (pos >= 0 ? cpu[pos] : 0) + '%</td>' +
      '<td>' + (pos >= 0 ? ram[pos] : 0) + ' MB</td>' +
      '<td>' + (pos >= 0 ? netIn[pos] : 0) + ' KB/s</td>' +
      '<td>' + (pos >= 0 ? netOut[pos] : 0) + ' KB/s</td>' +
      '</tr>';
  }).join('');
}

document.querySelectorAll('.toolbar .chip[data-range]').forEach(function (chip) {
  chip.addEventListener('click', function () {
    statRange = chip.dataset.range;
    renderStats();
  });
});

byId('statSort').addEventListener('change', function () {
  var map = { jam: '1h', hari: '24h', mingguan: '7d' };
  statRange = map[this.value] || statRange;
  renderStats();
});

byId('statApp').addEventListener('change', function () {
  selectedAppSlug = this.value;
  renderAppStats();
});

byId('statConsole').addEventListener('click', function () {
  if (getApp(selectedAppSlug)) openConsole(selectedAppSlug, this);
});

var logFilter = { level: 'all', app: 'all', q: '', limit: 10 };

function logMatches(row) {
  if (logFilter.level !== 'all' && row.level !== logFilter.level) return false;
  if (logFilter.app !== 'all' && row.app !== logFilter.app) return false;
  if (logFilter.q) {
    var hay = (row.app + ' ' + row.msg).toLowerCase();
    if (hay.indexOf(logFilter.q.toLowerCase()) === -1) return false;
  }
  return true;
}

function syncLogChips() {
  document.querySelectorAll('.toolbar .chip[data-level]').forEach(function (chip) {
    chip.setAttribute('aria-pressed', chip.dataset.level === logFilter.level ? 'true' : 'false');
  });
}

function renderLogs() {
  var rows = sortedLogs().filter(logMatches);
  var visible = rows.slice(0, logFilter.limit);
  byId('logList').innerHTML = visible.map(function (row) {
    return '<div class="logline">' +
      '<span class="lt">' + esc(row.t) + '</span>' +
      '<span class="lv ' + logLevelClass(row.level) + '">' + logLevelLabel(row.level) + '</span>' +
      '<span class="lapp">' + esc(row.app) + '</span>' +
      '<span class="lmsg">' + esc(row.msg) + '</span>' +
      '</div>';
  }).join('');
  byId('logEmpty').hidden = rows.length !== 0;
  byId('logSummary').textContent = rows.length + ' baris';
  byId('logErrCount').textContent = rows.filter(function (row) {
    return row.level === 'err';
  }).length + ' error';
  byId('logFootNote').textContent = 'Menampilkan ' + visible.length + ' dari ' + rows.length + ' baris';
  byId('logMore').disabled = visible.length >= rows.length;
  syncLogChips();
}

function resetLogs() {
  logFilter = { level: 'all', app: 'all', q: '', limit: 10 };
  byId('logQ').value = '';
  byId('logApp').value = 'all';
  renderLogs();
}

document.querySelectorAll('.toolbar .chip[data-level]').forEach(function (chip) {
  chip.addEventListener('click', function () {
    logFilter.level = chip.dataset.level;
    logFilter.limit = 10;
    renderLogs();
  });
});

byId('logQ').addEventListener('input', function () {
  logFilter.q = this.value.trim();
  logFilter.limit = 10;
  renderLogs();
});

byId('logApp').addEventListener('change', function () {
  logFilter.app = this.value;
  logFilter.limit = 10;
  renderLogs();
});

byId('logReset').addEventListener('click', resetLogs);
byId('logEmptyReset').addEventListener('click', resetLogs);

byId('logMore').addEventListener('click', function () {
  logFilter.limit += 10;
  renderLogs();
});

var alertFilter = 'all';

function sevLabel(sev) {
  if (sev === 'crit') return 'kritis';
  if (sev === 'warn') return 'peringatan';
  return 'info';
}

function renderAlerts() {
  var rows = state.alerts.filter(function (alert) {
    return alertFilter === 'all' || alert.sev === alertFilter;
  });
  byId('alertList').innerHTML = rows.map(function (alert) {
    return '<article class="alertcard ' + alert.sev + '" data-read="' + (alert.read ? '1' : '0') + '">' +
      '<span class="dot ' + alertDot(alert.sev) + '" aria-hidden="true"></span>' +
      '<div class="body">' +
        '<b>' + esc(alert.title) + '</b>' +
        '<p>' + esc(alert.body) + '</p>' +
        '<div class="ameta"><span>' + esc(alert.app) + '</span><span>' + sevLabel(alert.sev) + '</span>' +
        (alert.read ? '<span>sudah dibaca</span>' : '') + '</div>' +
      '</div>' +
      '<div class="aact">' +
        '<span class="t">' + esc(alert.time) + '</span>' +
        '<button class="btn quiet" type="button" data-alert="' + alert.id + '">' +
        (alert.read ? 'Tandai belum dibaca' : 'Tandai dibaca') + '</button>' +
      '</div>' +
    '</article>';
  }).join('');
  byId('alertEmpty').hidden = rows.length !== 0;
  var unread = state.alerts.filter(function (alert) { return !alert.read; }).length;
  byId('alertSummaryTop').textContent = unread + ' belum dibaca';
  document.querySelectorAll('.toolbar .chip[data-sev]').forEach(function (chip) {
    chip.setAttribute('aria-pressed', chip.dataset.sev === alertFilter ? 'true' : 'false');
  });
  renderOverviewAlerts();
  updateNavCounts();
}

document.querySelectorAll('.toolbar .chip[data-sev]').forEach(function (chip) {
  chip.addEventListener('click', function () {
    alertFilter = chip.dataset.sev;
    renderAlerts();
  });
});

byId('alertList').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-alert]');
  if (!btn) return;
  var id = Number(btn.dataset.alert);
  var alert = state.alerts.filter(function (item) { return item.id === id; })[0];
  if (!alert) return;
  alert.read = !alert.read;
  renderAlerts();
  say(alert.read ? 'Alert ditandai dibaca' : 'Alert ditandai belum dibaca');
});

byId('ackAll').addEventListener('click', function () {
  state.alerts.forEach(function (alert) { alert.read = true; });
  renderAlerts();
  say('Semua alert ditandai dibaca');
});

var deploySeq = 100;
var deployBusy = false;
var deployTimers = [];

function clearDeployTimers() {
  deployTimers.forEach(function (timer) { clearTimeout(timer); });
  deployTimers = [];
}

function deployStatusTag(status) {
  return status === 'sukses' ? 'role-tag operator' : 'role-tag stop';
}

function renderDeployRows() {
  byId('deployRows').innerHTML = state.deploys.map(function (item) {
    return '<tr>' +
      '<td>' + esc(item.app) + '</td>' +
      '<td>' + esc(item.version) + '</td>' +
      '<td><code>' + esc(item.commit) + '</code></td>' +
      '<td><span class="' + deployStatusTag(item.status) + '">' + esc(item.status) + '</span></td>' +
      '<td>' + esc(item.time) + '</td>' +
      '<td class="ta-r"><button class="btn quiet" type="button" data-deploy="' + item.id + '">' +
      (item.status === 'sukses' ? 'Rollback' : 'Ulangi') + '</button></td>' +
      '</tr>';
  }).join('');
  byId('deployCount').textContent = state.deploys.length + ' rilis';
}

function renderDeploy() {
  renderDeployRows();
  updatePreviewUrl();
}

function runDeploy(slug, version, commit, mode, trigger) {
  if (deployBusy) return;
  deployBusy = true;
  clearDeployTimers();

  var steps = ['Tarik kode', 'Pasang dependensi', 'Restart tmux', 'Healthcheck /'];
  var list = byId('deploySteps');
  list.hidden = false;
  list.innerHTML = steps.map(function (label) {
    return '<li><span class="marker" aria-hidden="true"></span><span>' + label +
      '</span><span class="dstate">menunggu</span></li>';
  }).join('');

  var result = byId('deployResult');
  result.hidden = true;
  result.className = 'notice';
  result.textContent = '';

  var oldLabel = trigger.textContent.trim();
  var triggerIcon = trigger.querySelector('.ms');
  if (triggerIcon) oldLabel = oldLabel.replace(triggerIcon.textContent, '').trim();
  trigger.disabled = true;
  setBtnLabel(trigger, 'Memproses');
  byId('dNote').textContent = 'Deploy ' + slug + ' ke ' + version + '...';

  var index = 0;
  function finish() {
    var failed = slug === 'web-profil';
    var status = failed ? 'gagal' : 'sukses';
    var app = getApp(slug);

    if (app) {
      if (failed) {
        app.status = 'failed';
        app.up = '-';
        app.note = 'exit 1 setelah deploy';
        app.error = 'Healthcheck / gagal 3 kali';
        app.spark = '0,24 100,24';
      } else {
        app.status = 'running';
        app.up = '0 mnt';
        app.note = '';
        app.spark = '0,12 20,10 40,13 60,8 80,11 100,9';
      }
    }

    state.deploys.unshift({
      id: ++deploySeq,
      app: slug,
      version: version,
      commit: commit,
      status: status,
      time: 'baru saja'
    });

    result.hidden = false;
    result.className = 'notice ' + (failed ? 'crit' : 'ok');
    result.innerHTML = failed
      ? '<b>Deploy gagal.</b> Healthcheck / tidak lolos setelah restart. <code>exit 1</code>'
      : '<b>' + (mode === 'rollback' ? 'Rollback selesai.' : 'Deploy selesai.') + '</b> ' +
        esc(slug) + ' v' + esc(version) + ' jalan di port ' + (app ? app.port : '-') + '.';

    byId('dNote').textContent = 'Healthcheck / setelah restart';
    trigger.disabled = false;
    setBtnLabel(trigger, oldLabel);
    deployBusy = false;
    renderDeployRows();
    refreshOverview();
    say(failed ? 'Deploy ' + slug + ' gagal' : 'Deploy ' + slug + ' selesai');
  }

  function step() {
    var items = list.querySelectorAll('li');
    if (index > 0) {
      items[index - 1].className = 'done';
      items[index - 1].querySelector('.dstate').textContent = 'selesai';
    }
    if (index < steps.length) {
      items[index].className = 'on';
      items[index].querySelector('.dstate').textContent = 'jalan';
      index++;
      deployTimers.push(setTimeout(step, 480));
    } else {
      finish();
    }
  }

  step();
}

byId('deployForm').addEventListener('submit', function (e) {
  e.preventDefault();
  var slug = byId('dApp').value;
  if (!slug) {
    say('Pilih app dulu');
    return;
  }
  var app = getApp(slug);
  var version = app ? app.version : '0.0.0';
  var commit = byId('dCommit').value.trim() || '-';
  runDeploy(slug, version, commit, 'deploy', byId('dRun'));
});

byId('deployRows').addEventListener('click', function (e) {
  var btn = e.target.closest('[data-deploy]');
  if (!btn) return;
  var id = Number(btn.dataset.deploy);
  var item = state.deploys.filter(function (row) { return row.id === id; })[0];
  if (!item) return;
  runDeploy(item.app, item.version, item.commit, 'rollback', btn);
});

byId('dPreview').addEventListener('change', updatePreviewUrl);

function copyText(text, message) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      say(message);
    }, function () {
      say('Salin manual: ' + text);
    });
  } else {
    say('Salin manual: ' + text);
  }
}

byId('tsCopy').addEventListener('click', function () {
  copyText('https://server.pardus-tint.ts.net:8444', 'URL Tailscale disalin');
});

byId('previewCopy').addEventListener('click', function () {
  copyText(byId('previewUrl').textContent, 'URL preview disalin');
});

byId('tsTest').addEventListener('click', function () {
  var btn = this;
  var oldLabel = btn.textContent.trim();
  var iconEl = btn.querySelector('.ms');
  if (iconEl) oldLabel = oldLabel.replace(iconEl.textContent, '').trim();
  btn.disabled = true;
  setBtnLabel(btn, 'Menguji');
  byId('tsResult').textContent = 'Menghubungi tailnet...';
  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, oldLabel);
    byId('tsResult').textContent = 'Tailnet terjangkau, 12 ms. Serve 8444 aktif, 3 peer.';
    say('Tailscale terjangkau');
  }, 700);
});

renderPerms('operator');
makeEnvRow('NODE_ENV', 'production');
renderAppSummary();
updateUserSummary();
applyUserFilter();
refreshOverview();
fillAppSelects();

var bootRoute = location.hash.slice(1);
show(validRoutes.indexOf(bootRoute) > -1 ? bootRoute : 'overview', { silentHash: true });



