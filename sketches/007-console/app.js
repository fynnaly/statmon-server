'use strict';

function byId(id) { return document.getElementById(id); }
function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function esc(v) {
  return String(v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function now() { return new Date().toTimeString().slice(0, 8); }
function setBtnLabel(btn, text) {
  var icon = btn.querySelector('.ms');
  btn.textContent = '';
  if (icon) btn.appendChild(icon);
  btn.appendChild(document.createTextNode(text));
}
function mq(q) { return window.matchMedia(q).matches; }

/* Theme */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('portal-theme', theme); } catch (e) {}
  qsa('[data-theme-toggle]').forEach(function (btn) {
    var icon = btn.querySelector('.ms');
    if (icon) icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
    btn.setAttribute('aria-label', theme === 'dark' ? 'Beralih ke tema terang' : 'Beralih ke tema gelap');
  });
}
qsa('[data-theme-toggle]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
});
applyTheme(document.documentElement.getAttribute('data-theme') || 'dark');

/* Data */
var state = {
  apps: [
    { slug: 'absen-app', port: 3001, status: 'running', up: '6 hari', cpu: 6, ram: 148, note: '', icon: 'badge', version: '1.2.0', spark: '0,20 14,16 28,18 42,10 56,13 70,8 84,11 100,6' },
    { slug: 'kasir-api', port: 3002, status: 'running', up: '6 hari', cpu: 3, ram: 96, note: '', icon: 'point_of_sale', version: '0.9.1', spark: '0,19 20,17 40,18 60,15 80,16 100,14' },
    { slug: 'db-main', port: 5432, status: 'running', up: '6 hari', cpu: 11, ram: 612, note: '', icon: 'database', version: '16.2', spark: '0,18 16,12 32,15 48,9 64,14 80,10 100,11' },
    { slug: 'wa-bot', port: 3000, status: 'stopped', up: '-', cpu: 0, ram: 0, note: 'dihentikan 2 hari lalu', icon: 'chat', version: '0.4.0', spark: '0,24 100,24' },
    { slug: 'web-profil', port: 8081, status: 'failed', up: '-', cpu: 0, ram: 0, note: 'exit 1, 3 kali dalam 10 menit', icon: 'public', version: '0.3.0', error: "Cannot find module './routes/index'", spark: '0,24 100,24' }
  ],
  users: [
    { name: 'Ghif', username: 'ghif', email: 'ghif@portal.local', role: 'admin', active: true, last: 'sekarang', self: true },
    { name: 'Sinta Ayu', username: 'sinta', email: 'sinta@portal.local', role: 'operator', active: true, last: '2 jam lalu' },
    { name: 'Bagas', username: 'bagas', email: 'bagas@portal.local', role: 'operator', active: true, last: '3 hari lalu' },
    { name: 'Rina', username: 'rina', email: 'rina@portal.local', role: 'viewer', active: false, last: '12 hari lalu' }
  ],
  logs: [
    { t: '12:05:24', level: 'info', app: 'absen-app', msg: 'DB tersambung kembali' },
    { t: '12:05:19', level: 'err', app: 'absen-app', msg: 'koneksi DB timeout 5000ms, percobaan 1 dari 3' },
    { t: '12:05:14', level: 'err', app: 'web-profil', msg: "Cannot find module './routes/index'" },
    { t: '12:05:14', level: 'err', app: 'web-profil', msg: 'exit 1, restart 3 dari 3' },
    { t: '12:05:02', level: 'warn', app: 'absen-app', msg: 'db pool 8/10' },
    { t: '12:04:23', level: 'info', app: 'absen-app', msg: 'POST /api/absen 201 32ms' },
    { t: '12:04:22', level: 'info', app: 'absen-app', msg: 'GET /api/kelas 200 14ms' },
    { t: '12:04:18', level: 'info', app: 'absen-app', msg: 'listening on :3001' },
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

var ICONS = [
  ['badge', 'Badge'], ['point_of_sale', 'Kasir'], ['database', 'Database'], ['chat', 'Chat'], ['public', 'Web publik'],
  ['inventory_2', 'Inventaris'], ['school', 'Sekolah'], ['analytics', 'Analitik'], ['api', 'API'], ['settings', 'Pengaturan']
];
var selectedApp = 'absen-app';
var statRange = '24h';
var appView = 'table';
var currentApp = null;
var lastFocus = null;

function getApp(slug) {
  return state.apps.filter(function (a) { return a.slug === slug; })[0] || null;
}
function statusWord(s) { return s === 'running' ? 'jalan' : s === 'failed' ? 'gagal' : 'berhenti'; }
function dotClass(s) { return s === 'running' ? '' : s === 'failed' ? 'crit' : 'stop'; }
function tone(s) { return s === 'running' ? 'ok' : s === 'failed' ? 'crit' : 'stop'; }
function appIcon(app) {
  if (!app.icon) return '<span class="dot ' + dotClass(app.status) + '" aria-hidden="true"></span>';
  return '<span class="app-icon ' + tone(app.status) + '" aria-hidden="true"><span class="ms">' + esc(app.icon) + '</span></span>';
}
function statusText(app) {
  if (app.status === 'running') return 'jalan, ' + app.up;
  return statusWord(app.status) + ', ' + app.note;
}
function iconName(v) {
  var f = ICONS.filter(function (i) { return i[0] === v; })[0];
  return f ? f[1] : v;
}
function sortedLogs() { return state.logs.slice().sort(function (a, b) { return b.t.localeCompare(a.t); }); }
function lvClass(l) { return l === 'err' ? 'e' : l === 'warn' ? 'w' : 'i'; }
function lvLabel(l) { return l === 'err' ? 'ERR' : l === 'warn' ? 'WARN' : 'INFO'; }
function sevDot(s) { return s === 'crit' ? 'crit' : s === 'warn' ? 'warn' : 'info'; }
function sevLabel(s) { return s === 'crit' ? 'kritis' : s === 'warn' ? 'peringatan' : 'info'; }

/* Toast */
function say(msg) {
  var t = byId('toast');
  byId('toastMsg').textContent = msg;
  t.hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(function () { t.hidden = true; }, 3000);
}

/* Charts */
function downsample(values, count) {
  if (values.length <= count) return values.slice();
  var out = [];
  var step = values.length / count;
  for (var i = 0; i < count; i++) {
    var s = Math.floor(i * step);
    var e = Math.max(Math.floor((i + 1) * step), s + 1);
    var sl = values.slice(s, e);
    var sum = 0;
    sl.forEach(function (v) { sum += v; });
    out.push(Math.round(sum / sl.length));
  }
  return out;
}
function last(v) { return v.length ? v[v.length - 1] : 0; }
function avg(v) {
  if (!v.length) return 0;
  var s = 0;
  v.forEach(function (x) { s += x; });
  return Math.round(s / v.length);
}
function pts(values, max) {
  var ceil = max || Math.max.apply(null, values) || 1;
  return values.map(function (v, i) {
    var x = values.length === 1 ? 0 : (i / (values.length - 1)) * 100;
    var y = 29 - (Math.min(v, ceil) / ceil) * 27;
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
}
function chartSvg(series, label, max) {
  var lines = series.map(function (s) {
    return '<polyline class="l-' + s.tone + '" points="' + pts(s.values, s.max || max) + '"/>';
  }).join('');
  return '<svg class="chart" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="' + esc(label) + '">' +
    '<line class="grid" x1="0" y1="1" x2="100" y2="1"/><line class="grid" x1="0" y1="15" x2="100" y2="15"/><line class="grid" x1="0" y1="29" x2="100" y2="29"/>' +
    lines + '</svg>';
}
function legend(items) {
  return items.map(function (i) { return '<span><i class="' + i.tone + '" aria-hidden="true"></i>' + esc(i.label) + '</span>'; }).join('');
}
function labels(count, kind) {
  var out = [];
  var wd = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  var mo = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  for (var i = 0; i < count; i++) {
    if (kind === 'jam') {
      var m = (12 * 60 + 20 - (count - 1 - i) * 5 + 1440) % 1440;
      out.push(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
    } else if (kind === 'hari') {
      out.push(String((12 - (count - 1 - i) + 48) % 24).padStart(2, '0') + ':00');
    } else if (kind === 'mingguan') {
      out.push(wd[i % 7]);
    } else if (kind === 'bulan') {
      out.push((i + 1) + ' Nov');
    } else {
      out.push(mo[i % 12]);
    }
  }
  return out;
}
function axis(lbls) {
  var step = Math.max(1, Math.ceil(lbls.length / 6));
  var picks = lbls.filter(function (l, i) { return i % step === 0; });
  if (picks[picks.length - 1] !== lbls[lbls.length - 1]) picks.push(lbls[lbls.length - 1]);
  return picks.map(function (l) { return '<span>' + esc(l) + '</span>'; }).join('');
}
function mountChart(el, svgHtml, lbls, series) {
  el.innerHTML = svgHtml;
  var tip = document.createElement('div');
  tip.className = 'charttip';
  tip.hidden = true;
  el.appendChild(tip);
  function show(ev) {
    var svg = el.querySelector('svg');
    var rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    var ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    var idx = Math.round(ratio * (lbls.length - 1));
    tip.innerHTML = '<b>' + esc(lbls[idx]) + '</b>' + series.map(function (s) {
      return '<span>' + esc(s.label + ' ' + s.values[idx] + s.unit) + '</span>';
    }).join('');
    tip.hidden = false;
    tip.style.left = Math.max(4, Math.min(rect.width - 144, ratio * rect.width - 66)) + 'px';
  }
  el.addEventListener('pointermove', function (ev) {
    if (mq('(hover: hover) and (pointer: fine)')) show(ev);
  });
  el.addEventListener('pointerleave', function () { tip.hidden = true; });
  el.addEventListener('click', show);
}
function statCard(c) {
  return '<article class="statcard"><div class="cell"><div class="k">' + esc(c.k) + '</div><div class="v">' + esc(String(c.v)) +
    '<span class="u">' + esc(c.u) + '</span></div><div class="f">' + esc(c.f) + '</div></div>' +
    chartSvg([{ values: c.values, tone: c.tone }], c.k + ' grafik', c.max) + '</article>';
}
function seed(slug) {
  var s = 0;
  for (var i = 0; i < slug.length; i++) s += slug.charCodeAt(i);
  return s;
}
function appSeries(app, key) {
  if (!app || app.status !== 'running') return [0, 0, 0, 0, 0, 0, 0, 0];
  var sd = seed(app.slug);
  var base = { cpu: app.cpu || 4, ram: app.ram || 80, netIn: 7, netOut: 4 }[key];
  var amp = { cpu: 8, ram: 24, netIn: 8, netOut: 5 }[key];
  var out = [];
  for (var i = 0; i < 8; i++) out.push(Math.max(0, base + ((sd * (i + 3) * 7 + i * 11) % amp) - Math.floor(amp / 2)));
  return out;
}

/* Rail and overview */
function renderRail() {
  var box = byId('appList');
  box.innerHTML = '';
  state.apps.forEach(function (app) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'applink';
    b.dataset.app = app.slug;
    b.setAttribute('aria-label', 'Buka konsol ' + app.slug + ', ' + statusWord(app.status));
    b.innerHTML = appIcon(app) + '<span class="nm">' + esc(app.slug) + '</span><span class="port">' + app.port + '</span>';
    box.appendChild(b);
  });
}

function renderApps() {
  var box = byId('apps');
  var normal = state.apps.filter(function (a) { return a.status !== 'failed'; });
  var failed = state.apps.filter(function (a) { return a.status === 'failed'; });
  if (appView === 'table') {
    var rows = state.apps.map(function (app) {
      return '<tr data-app="' + esc(app.slug) + '">' +
        '<td class="cell-user" data-label="Proses"><span class="statecell">' + appIcon(app) + '<span><span class="nm">' + esc(app.slug) + '</span><br><span class="sub-line">v' + esc(app.version) + '</span></span></span></td>' +
        '<td data-label="Status"><span class="role-tag ' + (app.status === 'running' ? 'ok' : 'stop') + '">' + statusWord(app.status) + '</span></td>' +
        '<td data-label="Port"><code>:' + app.port + '</code></td>' +
        '<td data-label="CPU">' + app.cpu + '%</td>' +
        '<td data-label="RAM">' + app.ram + ' MB</td>' +
        '<td data-label="Uptime">' + esc(app.status === 'running' ? app.up : (app.note || '-')) + '</td>' +
        '<td class="ta-r"><div class="cellact">' +
        '<button class="btn" type="button" data-open="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">terminal</span>Konsol</button>' +
        '<a class="btn quiet" href="#app-stats" data-app="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">query_stats</span>Statistik</a>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<div class="apps-table"><table><thead><tr><th>Proses</th><th>Status</th><th>Port</th><th>CPU</th><th>RAM</th><th>Uptime atau catatan</th><th class="ta-r">Aksi</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  } else {
    var cards = state.apps.map(function (app) {
      return '<article class="card ' + (app.status === 'failed' ? 'crit' : '') + '" data-app="' + esc(app.slug) + '">' +
        '<div class="card-top">' + appIcon(app) + '<span class="nm">' + esc(app.slug) + '</span><span class="port">:' + app.port + '</span></div>' +
        '<div class="st ' + (app.status === 'failed' ? 'crit' : '') + '">' + esc(statusText(app)) + '</div>' +
        '<svg class="spark ' + (app.status === 'running' ? '' : 'off') + '" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + app.spark + '"/></svg>' +
        '<div class="metrics"><span>cpu <b>' + app.cpu + '%</b></span><span>ram <b>' + app.ram + ' MB</b></span></div>' +
        '<div class="cellact" style="justify-content:flex-start">' +
        '<button class="btn" type="button" data-open="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">terminal</span>Konsol</button>' +
        '<a class="btn quiet" href="#app-stats" data-app="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">query_stats</span>Statistik</a></div></article>';
    }).join('');
    box.innerHTML = '<div class="cards">' + cards +
      '<a class="card card-add" href="#new-app"><span class="ms" aria-hidden="true">add</span><span class="nm">Buat app</span><span>Daftarkan folder dan manifest baru.</span></a></div>';
  }
  void normal; void failed;
}

function renderAttention() {
  var box = byId('attention');
  box.innerHTML = '';
  state.apps.filter(function (a) { return a.status === 'failed'; }).forEach(function (app) {
    var band = document.createElement('section');
    band.className = 'incident';
    band.setAttribute('aria-labelledby', 'att-' + app.slug);
    band.innerHTML = '<div><div class="kicker"><span class="ms" aria-hidden="true">error</span>Perlu tindakan</div>' +
      '<h2 id="att-' + esc(app.slug) + '">' + esc(app.slug) + ' gagal start</h2>' +
      '<p>' + esc(app.note) + '. Log terakhir:</p><code>' + esc(app.error || 'proses keluar tanpa pesan') + '</code></div>' +
      '<div class="actions"><button class="btn" type="button" data-open="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">terminal</span>Buka konsol</button>' +
      '<button class="btn primary" type="button" data-restart="' + esc(app.slug) + '"><span class="ms" aria-hidden="true">restart_alt</span>Mulai ulang</button></div>';
    box.appendChild(band);
  });
}

function renderSummary() {
  var run = 0, stop = 0, fail = 0;
  state.apps.forEach(function (a) { if (a.status === 'running') run++; else if (a.status === 'failed') fail++; else stop++; });
  byId('appSummary').textContent = state.apps.length + ' app terdaftar, ' + run + ' jalan, ' + stop + ' berhenti, ' + fail + ' gagal';
  byId('appCount').textContent = state.apps.length + ' terdaftar';
}

function renderOverviewLogs() {
  byId('overviewLogs').innerHTML = sortedLogs().slice(0, 4).map(function (r) {
    return '<div class="logrow"><span class="lv ' + lvClass(r.level) + '">' + lvLabel(r.level) + '</span><span>' + esc(r.app + ': ' + r.msg) + '</span><span class="t">' + esc(r.t.slice(0, 5)) + '</span></div>';
  }).join('');
}
function renderOverviewAlerts() {
  var unread = state.alerts.filter(function (a) { return !a.read; });
  var rows = (unread.length ? unread : state.alerts).slice(0, 3);
  byId('overviewAlerts').innerHTML = rows.map(function (a) {
    return '<div class="alertrow"><span class="dot ' + sevDot(a.sev) + '" aria-hidden="true"></span><div class="body"><b>' + esc(a.title) + '</b><div>' + esc(a.body) + '</div></div><span class="t">' + esc(a.time) + '</span></div>';
  }).join('');
  byId('alertSummary').textContent = unread.length + ' belum dibaca';
}
function renderHostChart() {
  var m = state.metrics;
  var lbls = labels(m.cpu.length, 'hari');
  byId('hostLegend').innerHTML = legend([{ label: 'CPU ' + last(m.cpu) + '%', tone: 'cpu' }, { label: 'RAM ' + last(m.ram) + '%', tone: 'ram' }]);
  mountChart(byId('hostChart'), chartSvg([{ values: m.cpu, tone: 'cpu' }, { values: m.ram, tone: 'ram' }], 'CPU dan RAM host', 100), lbls,
    [{ label: 'CPU', values: m.cpu, unit: '%' }, { label: 'RAM', values: m.ram, unit: '%' }]);
  byId('hostAxis').innerHTML = axis(lbls);
}
function updateCounts() {
  var err = state.logs.filter(function (r) { return r.level === 'err'; }).length;
  var unread = state.alerts.filter(function (a) { return !a.read; }).length;
  byId('navLogCount').textContent = err;
  byId('navLogCount').setAttribute('aria-label', err + ' error');
  byId('navAlertCount').textContent = unread;
  byId('navAlertCount').setAttribute('aria-label', unread + ' belum dibaca');
}
function refreshOverview() {
  renderRail(); renderApps(); renderAttention(); renderSummary();
  renderOverviewLogs(); renderOverviewAlerts(); updateCounts();
}
function refreshAll() {
  refreshOverview();
  if (currentApp) renderConsole();
}

byId('viewTable').addEventListener('click', function () { setAppView('table'); });
byId('viewCards').addEventListener('click', function () { setAppView('cards'); });
function setAppView(v) {
  appView = v;
  byId('viewTable').setAttribute('aria-pressed', v === 'table' ? 'true' : 'false');
  byId('viewCards').setAttribute('aria-pressed', v === 'cards' ? 'true' : 'false');
  renderApps();
}

/* Routing */
var shellViews = ['overview', 'users', 'new', 'new-app', 'stats', 'app-stats', 'logs', 'alerts', 'deploy'];
var validRoutes = shellViews.concat(['login', 'states']);
var crumbNames = { overview: 'Overview', users: 'Pengguna', 'new': 'Buat pengguna', 'new-app': 'Buat app', stats: 'Statistik', 'app-stats': 'Statistik app', logs: 'Logs', alerts: 'Alerts', deploy: 'Deploy' };

function show(name, opts) {
  opts = opts || {};
  if (validRoutes.indexOf(name) === -1) name = 'overview';
  if (name === 'new-app' && !byId('appDone').hidden) resetAppForm(true);
  var isShell = shellViews.indexOf(name) > -1;
  byId('s-login').classList.toggle('on', name === 'login');
  byId('s-shell').classList.toggle('on', isShell);
  byId('s-states').classList.toggle('on', name === 'states');
  shellViews.forEach(function (v) { byId('v-' + v).hidden = v !== name; });
  qsa('[data-nav]').forEach(function (item) {
    if (item.dataset.nav === name) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  qsa('.harness button[data-go]').forEach(function (b) { b.setAttribute('aria-current', b.dataset.go === name ? 'true' : 'false'); });
  byId('crumbNow').textContent = crumbNames[name] || 'Overview';
  byId('skip').hidden = !isShell;
  document.title = 'Portal App · ' + (crumbNames[name] || (name === 'login' ? 'Masuk' : 'State'));
  if (name === 'stats') renderStats();
  else if (name === 'app-stats') renderAppStats();
  else if (name === 'logs') renderLogs();
  else if (name === 'alerts') renderAlerts();
  else if (name === 'deploy') renderDeploy();
  else if (name === 'overview') renderHostChart();
  if (!opts.silentHash && location.hash !== '#' + name) {
    try { history.replaceState(null, '', '#' + name); } catch (e) { location.hash = name; }
  }
  window.scrollTo(0, 0);
  closeRail(false);
  if (opts.focusMain && isShell) byId('main').focus({ preventScroll: true });
}

var rail = byId('rail');
var railScrim = byId('railScrim');
var menuBtn = byId('menuBtn');
function openRail() {
  rail.classList.add('open');
  railScrim.classList.add('open');
  menuBtn.setAttribute('aria-expanded', 'true');
  byId('railClose').focus();
}
function closeRail(restore) {
  var was = rail.classList.contains('open');
  rail.classList.remove('open');
  railScrim.classList.remove('open');
  menuBtn.setAttribute('aria-expanded', 'false');
  if (restore && was) (mq('(max-width: 680px)') ? byId('bottomMenu') : menuBtn).focus();
}
menuBtn.addEventListener('click', openRail);
byId('bottomMenu').addEventListener('click', openRail);
byId('railClose').addEventListener('click', function () { closeRail(true); });
railScrim.addEventListener('click', function () { closeRail(true); });

document.addEventListener('click', function (e) {
  var link = e.target.closest('a[href^="#"]');
  if (!link) return;
  var target = link.getAttribute('href').slice(1);
  if (target === 'main' || validRoutes.indexOf(target) === -1) return;
  e.preventDefault();
  if (link.dataset.app && target === 'app-stats') selectedApp = link.dataset.app;
  show(target, { focusMain: true });
});
qsa('.harness button[data-go]').forEach(function (b) {
  b.addEventListener('click', function () { show(b.dataset.go, { focusMain: true }); });
});
window.addEventListener('hashchange', function () {
  var n = location.hash.slice(1);
  if (n === 'main') return;
  show(validRoutes.indexOf(n) > -1 ? n : 'overview', { silentHash: true });
});
byId('skip').addEventListener('click', function (e) {
  e.preventDefault();
  byId('main').focus();
  byId('main').scrollIntoView({ block: 'start' });
});

/* Login */
byId('loginForm').addEventListener('submit', function (e) {
  e.preventDefault();
  var banner = byId('loginErr');
  var input = byId('lp');
  var pw = input.value.trim();
  if (!pw) {
    byId('errTitle').textContent = 'Password wajib diisi';
    byId('errMsg').textContent = 'Isi password untuk melanjutkan.';
    banner.hidden = false;
    input.focus();
    return;
  }
  banner.hidden = true;
  var btn = byId('loginBtn');
  btn.disabled = true;
  setBtnLabel(btn, 'Memeriksa kredensial');
  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, 'Masuk');
    if (pw !== 'portal') {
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
  closeConsole(); closeModal();
  byId('lp').value = '';
  show('login');
  byId('lu').focus();
  say('Sesi ditutup');
});

/* Console */
function lineHtml(inner) { return '<div class="l">' + inner + '</div>'; }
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
  var run = app.status === 'running';
  byId('term').innerHTML = (app.log || []).join('');
  byId('consoleStatus').innerHTML = '<span class="dot ' + dotClass(app.status) + '" aria-hidden="true"></span>' + statusWord(app.status);
  byId('startBtn').hidden = run;
  byId('stopBtn').hidden = !run;
  byId('sigintBtn').hidden = !run;
  byId('cin').disabled = !run;
  byId('cin').placeholder = run ? 'ketik perintah, Enter untuk menjalankan' : 'nyalakan app untuk mengetik perintah';
  var t = byId('term');
  t.scrollTop = t.scrollHeight;
}
function syncLock() {
  document.body.classList.toggle('lock', byId('console').classList.contains('open') || byId('modal').classList.contains('open'));
}
function openConsole(slug, trigger) {
  var app = getApp(slug);
  if (!app) return;
  closeRail(false);
  currentApp = app;
  lastFocus = trigger || document.activeElement;
  if (!app.log) app.log = initialLog(app);
  byId('consoleTitle').textContent = app.slug;
  renderConsole();
  var p = byId('console');
  p.removeAttribute('inert');
  p.classList.add('open');
  p.setAttribute('aria-hidden', 'false');
  byId('consoleScrim').classList.add('open');
  syncLock();
  byId('consoleClose').focus();
}
function closeConsole() {
  var p = byId('console');
  if (!p.classList.contains('open')) return;
  p.classList.remove('open');
  p.setAttribute('aria-hidden', 'true');
  byId('consoleScrim').classList.remove('open');
  syncLock();
  var target = lastFocus;
  if (!target || !document.contains(target) || !target.getClientRects().length) {
    target = document.querySelector('[data-open="' + (currentApp ? currentApp.slug : '') + '"]') || menuBtn;
  }
  if (target && target.getClientRects().length) target.focus(); else byId('main').focus({ preventScroll: true });
  p.setAttribute('inert', '');
  lastFocus = null;
}
function startApp(app) {
  if (!app || app.status === 'running') return;
  app.status = 'running'; app.up = 'baru saja'; app.cpu = 2; app.ram = 64; app.note = '';
  app.spark = '0,14 25,12 50,15 75,11 100,13';
  app.log = app.log || [];
  app.log.push(lineHtml('<span class="p">$</span> npm run start'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="ok">ok</span> listening on :' + app.port));
  refreshAll();
  say(app.slug + ' dinyalakan');
}
function stopApp(app) {
  if (!app || app.status !== 'running') return;
  app.status = 'stopped'; app.up = '-'; app.cpu = 0; app.ram = 0; app.note = 'dihentikan manual';
  app.spark = '0,24 100,24';
  app.log = app.log || [];
  app.log.push(lineHtml('<span class="p">^C</span>'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="w">SIGINT</span> diterima, menutup koneksi'));
  app.log.push(lineHtml('<span class="ts">' + now() + '</span> <span class="d">exit 130</span>'));
  refreshAll();
  say(app.slug + ' dihentikan');
}
function restartApp(slug) {
  var app = getApp(slug);
  if (!app) return;
  if (app.status === 'running') { say(app.slug + ' sudah jalan'); return; }
  if (!app.log) app.log = initialLog(app);
  startApp(app);
  var b = document.querySelector('[data-open="' + slug + '"]');
  if (b) b.focus();
}
byId('consoleScrim').addEventListener('click', closeConsole);
byId('consoleClose').addEventListener('click', closeConsole);
document.addEventListener('click', function (e) {
  var o = e.target.closest('[data-open]');
  if (o) openConsole(o.dataset.open, o);
  var r = e.target.closest('[data-restart]');
  if (r) restartApp(r.dataset.restart);
});
byId('appList').addEventListener('click', function (e) {
  var l = e.target.closest('.applink');
  if (l) openConsole(l.dataset.app, l);
});
byId('startBtn').addEventListener('click', function () { startApp(currentApp); });
byId('stopBtn').addEventListener('click', function () { stopApp(currentApp); });
byId('sigintBtn').addEventListener('click', function () { stopApp(currentApp); });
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
  var v = this.value.trim();
  if (!v || !currentApp) return;
  this.value = '';
  runCommand(currentApp, v);
});
function runCommand(app, raw) {
  app.log = app.log || [];
  app.log.push(lineHtml('<span class="p">$</span> ' + esc(raw)));
  if (raw === 'clear') app.log = [lineHtml('<span class="d">layar dibersihkan ' + now() + '</span>')];
  else if (raw === 'help') app.log.push(lineHtml('<span class="d">perintah: status, ls, clear, help</span>'));
  else if (raw === 'status') app.log.push(lineHtml('<span class="ok">' + esc(app.slug) + '</span> ' + statusWord(app.status) + ' di :' + app.port));
  else if (raw === 'ls') app.log.push(lineHtml('<span class="d">index.js  manifest.json  package.json  logs/  routes/</span>'));
  else if (raw.indexOf('rm -rf') === 0) app.log.push(lineHtml('<span class="e">ditolak</span> <span class="d">perintah merusak butuh konfirmasi di luar konsol</span>'));
  else app.log.push(lineHtml('<span class="e">perintah tidak dikenal</span> <span class="d">' + esc(raw.split(' ')[0]) + '</span>'));
  renderConsole();
}

function trapFocus(e, box) {
  var list = qsa('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', box)
    .filter(function (el) { return el.getClientRects().length > 0 && !el.hidden; });
  if (!list.length) return;
  var first = list[0], lastEl = list[list.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
  else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
}

/* Users */
var roleFilter = 'all';
var uq = byId('uq');
var pendingUser = null;
var modalTrigger = null;
function initials(name) {
  return name.split(/\s+/).map(function (w) { return w.charAt(0); }).slice(0, 2).join('').toUpperCase() || 'PN';
}
function renderUsers() {
  var q = uq.value.toLowerCase().trim();
  var rows = state.users.filter(function (u) {
    return (roleFilter === 'all' || u.role === roleFilter) && (!q || (u.name + ' ' + u.email + ' ' + u.username).toLowerCase().indexOf(q) > -1);
  });
  byId('urows').innerHTML = rows.map(function (u) {
    var act = u.self ? '<span class="role-tag">akun kamu</span>' :
      u.active ? '<button class="btn danger" type="button" data-toggle="' + esc(u.username) + '" aria-label="Nonaktifkan ' + esc(u.name) + '"><span class="ms" aria-hidden="true">power_settings_new</span>Nonaktifkan</button>' :
        '<button class="btn" type="button" data-toggle="' + esc(u.username) + '" aria-label="Aktifkan ' + esc(u.name) + '"><span class="ms" aria-hidden="true">power_settings_new</span>Aktifkan</button>';
    return '<tr><td class="cell-user" data-label="Pengguna"><div class="who-cell"><div class="avatar" aria-hidden="true">' + esc(initials(u.name)) + '</div><div><div class="nm">' + esc(u.name) + '</div><div class="em">' + esc(u.email) + '</div></div></div></td>' +
      '<td data-label="Role"><span class="role-tag ' + (u.role === 'admin' ? 'admin' : '') + '">' + u.role + '</span></td>' +
      '<td data-label="Status"><span class="statecell"><span class="dot ' + (u.active ? '' : 'off') + '" aria-hidden="true"></span>' + (u.active ? 'aktif' : 'nonaktif') + '</span></td>' +
      '<td data-label="Terakhir aktif">' + esc(u.last) + '</td><td class="ta-r">' + act + '</td></tr>';
  }).join('');
  byId('userEmpty').hidden = rows.length !== 0;
  var active = state.users.filter(function (u) { return u.active; }).length;
  byId('userSummary').textContent = state.users.length + ' akun, ' + active + ' aktif, ' + (state.users.length - active) + ' nonaktif';
}
qsa('.chip[data-role]').forEach(function (c) {
  c.addEventListener('click', function () {
    qsa('.chip[data-role]').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
    c.setAttribute('aria-pressed', 'true');
    roleFilter = c.dataset.role;
    renderUsers();
  });
});
uq.addEventListener('input', renderUsers);
byId('urows').addEventListener('click', function (e) {
  var b = e.target.closest('[data-toggle]');
  if (!b) return;
  var u = state.users.filter(function (x) { return x.username === b.dataset.toggle; })[0];
  if (!u) return;
  pendingUser = u;
  modalTrigger = b;
  byId('mName').textContent = u.name;
  byId('mInit').textContent = initials(u.name);
  byId('mMeta').textContent = u.role + ', ' + u.email;
  byId('modalTitle').textContent = u.active ? 'Nonaktifkan pengguna?' : 'Aktifkan pengguna?';
  byId('modalBody').textContent = u.active ? 'Akun tidak bisa login lagi dan semua sesi aktifnya dicabut. Audit trail tetap tersimpan.' : 'Akun bisa login lagi dengan password yang sama. Sesi lama tetap dicabut.';
  var ok = byId('mOk');
  setBtnLabel(ok, u.active ? 'Nonaktifkan' : 'Aktifkan');
  ok.className = u.active ? 'btn danger' : 'btn primary';
  var m = byId('modal');
  m.removeAttribute('inert');
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  byId('modalScrim').classList.add('open');
  syncLock();
  byId('mCancel').focus();
});
function closeModal(focusEl) {
  var m = byId('modal');
  if (!m.classList.contains('open')) return;
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  byId('modalScrim').classList.remove('open');
  syncLock();
  var t = focusEl || modalTrigger;
  if (t && document.contains(t)) t.focus();
  m.setAttribute('inert', '');
  pendingUser = null;
  modalTrigger = null;
}
byId('mCancel').addEventListener('click', function () { closeModal(); });
byId('modalScrim').addEventListener('click', function () { closeModal(); });
byId('mOk').addEventListener('click', function () {
  if (!pendingUser) return;
  var u = pendingUser;
  u.active = !u.active;
  renderUsers();
  var next = document.querySelector('[data-toggle="' + u.username + '"]');
  closeModal(next);
  say(u.name + (u.active ? ' diaktifkan' : ' dinonaktifkan, sesi dicabut'));
});
byId('udClose').addEventListener('click', function () { byId('userDone').hidden = true; });

/* New user */
var perms = {
  admin: [['Lihat overview dan statistik', 1], ['Lihat log', 1], ['Buka konsol', 1], ['Nyalakan dan hentikan app', 1], ['Deploy dan rollback', 1], ['Buat dan hapus app', 1], ['Kelola pengguna', 1], ['Ubah pengaturan sistem', 1]],
  operator: [['Lihat overview dan statistik', 1], ['Lihat log', 1], ['Buka konsol', 1], ['Nyalakan dan hentikan app', 1], ['Deploy dan rollback', 1], ['Buat dan hapus app', 0], ['Kelola pengguna', 0], ['Ubah pengaturan sistem', 0]],
  viewer: [['Lihat overview dan statistik', 1], ['Lihat log', 1], ['Buka konsol', 0], ['Nyalakan dan hentikan app', 0], ['Deploy dan rollback', 0], ['Buat dan hapus app', 0], ['Kelola pengguna', 0], ['Ubah pengaturan sistem', 0]]
};
function renderPerms(role) {
  byId('permList').innerHTML = perms[role].map(function (p) {
    return '<div class="pitem ' + (p[1] ? '' : 'no') + '"><span class="mark" aria-hidden="true">' + (p[1] ? '✓' : '✕') + '</span><span>' + p[0] + (p[1] ? '' : ' (tidak diizinkan)') + '</span></div>';
  }).join('');
  byId('roleLabel').textContent = role;
}
qsa('input[name="role"]').forEach(function (r) {
  r.addEventListener('change', function () {
    qsa('.roleopt').forEach(function (o) { o.classList.toggle('on', o.contains(r)); });
    renderPerms(r.value);
  });
});
var forceChg = byId('forceChg');
function toggleForce() { forceChg.setAttribute('aria-checked', forceChg.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); }
forceChg.addEventListener('click', toggleForce);
forceChg.addEventListener('keydown', function (e) {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleForce(); }
});
byId('genPass').addEventListener('click', function () {
  var chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  var out = 'portal-';
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  byId('nPass').value = out;
  say('Password baru dibuat');
});
byId('nUser').addEventListener('input', function () { byId('auditName').textContent = this.value || 'belum diisi'; });

function setUErr(field, msg) {
  var el = byId('eUser' + field);
  var inp = byId('n' + field);
  if (!el) return;
  el.hidden = !msg;
  el.textContent = msg || '';
  if (inp) { if (msg) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid'); }
}
function alertBox(box, errors) {
  box.innerHTML = '<b>' + errors.length + ' isian perlu diperbaiki.</b><ul>' + errors.map(function (e) { return '<li>' + esc(e.msg) + '</li>'; }).join('') + '</ul>';
  box.hidden = false;
}
byId('userForm').addEventListener('submit', function (e) {
  e.preventDefault();
  ['Name', 'User', 'Email', 'Pass'].forEach(function (f) { setUErr(f, ''); });
  var name = byId('nName').value.trim();
  var username = byId('nUser').value.trim().toLowerCase();
  var email = byId('nEmail').value.trim();
  var pw = byId('nPass').value;
  var errs = [];
  if (!name) errs.push({ f: 'Name', id: 'nName', msg: 'Nama lengkap wajib diisi.' });
  if (!username) errs.push({ f: 'User', id: 'nUser', msg: 'Username wajib diisi.' });
  else if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) errs.push({ f: 'User', id: 'nUser', msg: 'Username 3 sampai 32 karakter: huruf kecil, angka, titik, garis bawah, tanda hubung.' });
  else if (state.users.some(function (u) { return u.username === username; })) errs.push({ f: 'User', id: 'nUser', msg: 'Username ' + username + ' sudah dipakai.' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.push({ f: 'Email', id: 'nEmail', msg: 'Format email belum benar.' });
  if (!pw) errs.push({ f: 'Pass', id: 'nPass', msg: 'Password awal wajib diisi.' });
  else if (pw.length < 8) errs.push({ f: 'Pass', id: 'nPass', msg: 'Password minimal 8 karakter.' });
  if (errs.length) {
    errs.forEach(function (x) { setUErr(x.f, x.msg); });
    alertBox(byId('userFormErr'), errs);
    byId(errs[0].id).focus();
    return;
  }
  byId('userFormErr').hidden = true;
  var role = document.querySelector('input[name="role"]:checked').value;
  var forced = forceChg.getAttribute('aria-checked') === 'true';
  state.users.push({ name: name, username: username, email: email || username + '@portal.local', role: role, active: true, last: 'baru' });
  byId('userForm').reset();
  qsa('.roleopt').forEach(function (o) { o.classList.toggle('on', o.dataset.role === 'operator'); });
  forceChg.setAttribute('aria-checked', 'true');
  byId('auditName').textContent = 'belum diisi';
  renderPerms('operator');
  roleFilter = 'all'; uq.value = '';
  qsa('.chip[data-role]').forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.role === 'all' ? 'true' : 'false'); });
  renderUsers();
  byId('udName').textContent = username;
  byId('udPass').textContent = pw;
  byId('userDone').hidden = false;
  show('users', { focusMain: true });
  say('Akun ' + username + ' dibuat' + (forced ? ', wajib ganti password' : ''));
});

/* New app */
var lastCreated = null;
function badPath(v) { return /^[\/\\]/.test(v) || /\\/.test(v) || v.split('/').indexOf('..') > -1; }
function selectedIcon() {
  var c = document.querySelector('input[name="aIcon"]:checked');
  return c ? c.value : '';
}
function buildIconGrid() {
  var html = '<label class="iconopt" title="Tanpa ikon"><input type="radio" name="aIcon" value="" checked><span class="icon-none" aria-hidden="true"></span><span class="sr-only">Tanpa ikon</span></label>';
  ICONS.forEach(function (i) {
    html += '<label class="iconopt" title="' + esc(i[1]) + '"><input type="radio" name="aIcon" value="' + i[0] + '"><span class="ms" aria-hidden="true">' + i[0] + '</span><span class="sr-only">' + esc(i[1]) + '</span></label>';
  });
  byId('iconGrid').innerHTML = html;
  qsa('input[name="aIcon"]').forEach(function (r) { r.addEventListener('change', renderAppSummary); });
}
function buildManifest() {
  var env = {};
  qsa('#envRows .envrow').forEach(function (row) {
    var k = row.querySelector('.ek').value.trim();
    if (k) env[k] = row.querySelector('.ev').value;
  });
  var m = {
    schema: 1,
    slug: byId('aSlug').value.trim(),
    name: byId('aName').value.trim(),
    description: byId('aDesc').value.trim(),
    version: byId('aVersion').value.trim(),
    runtime: { type: byId('aRuntime').value, entry: byId('aEntry').value.trim(), cwd: '.', env: env },
    port: Number(byId('aPort').value) || 0,
    preview: { url: byId('aPreview').value.trim(), healthcheck: '/' }
  };
  var ic = selectedIcon();
  if (ic) m.icon = ic;
  return m;
}
function renderAppSummary() {
  var slug = byId('aSlug').value.trim();
  byId('sPath').textContent = '/root/apps/' + (slug || '<slug>') + '/';
  byId('sTmux').textContent = 'portal-' + (slug || '<slug>');
  byId('sPort').textContent = byId('aPort').value || '-';
  byId('manifestPreview').textContent = JSON.stringify(buildManifest(), null, 2);
}
function makeEnvRow(k, v) {
  var row = document.createElement('div');
  row.className = 'envrow';
  row.innerHTML = '<input class="ek" placeholder="KEY" aria-label="Nama environment" spellcheck="false"><input class="ev" placeholder="value" aria-label="Nilai environment"><button class="btn iconbtn" type="button" aria-label="Hapus environment"><span class="ms" aria-hidden="true">close</span></button>';
  row.querySelector('.ek').value = k || '';
  row.querySelector('.ev').value = v || '';
  row.querySelector('button').addEventListener('click', function () { row.remove(); renderAppSummary(); });
  qsa('input', row).forEach(function (i) { i.addEventListener('input', function () { i.removeAttribute('aria-invalid'); renderAppSummary(); }); });
  byId('envRows').appendChild(row);
  return row;
}
function setAErr(field, msg) {
  var el = byId('e' + field);
  var inp = byId('a' + field);
  if (!el) return;
  el.hidden = !msg;
  el.textContent = msg || '';
  if (inp) { if (msg) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid'); }
}
function clearAErrs() {
  ['Slug', 'Name', 'Version', 'Entry', 'Port', 'Env', 'Preview'].forEach(function (f) { setAErr(f, ''); });
}
function validateApp() {
  var errs = [];
  var slug = byId('aSlug').value.trim();
  var name = byId('aName').value.trim();
  var version = byId('aVersion').value.trim();
  var entry = byId('aEntry').value.trim();
  var portRaw = byId('aPort').value.trim();
  var port = Number(portRaw);
  var preview = byId('aPreview').value.trim();
  if (!slug) errs.push({ f: 'Slug', id: 'aSlug', msg: 'Slug wajib diisi.' });
  else if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) errs.push({ f: 'Slug', id: 'aSlug', msg: 'Slug hanya huruf kecil, angka, tanda hubung, 2 sampai 32 karakter.' });
  else if (['panel', 'api', 'ws', 'admin', 'login', 'logout'].indexOf(slug) > -1) errs.push({ f: 'Slug', id: 'aSlug', msg: 'Slug ' + slug + ' dipakai panel.' });
  else if (getApp(slug)) errs.push({ f: 'Slug', id: 'aSlug', msg: 'Slug ' + slug + ' sudah dipakai.' });
  if (!name) errs.push({ f: 'Name', id: 'aName', msg: 'Nama app wajib diisi.' });
  if (!/^\d+\.\d+\.\d+$/.test(version)) errs.push({ f: 'Version', id: 'aVersion', msg: 'Versi harus angka.angka.angka, contoh 0.1.0.' });
  if (!entry) errs.push({ f: 'Entry', id: 'aEntry', msg: 'Entry wajib diisi.' });
  else if (entry === '.' || badPath(entry)) errs.push({ f: 'Entry', id: 'aEntry', msg: 'Entry harus path relatif di dalam folder app, tanpa .. dan tanpa garis miring di depan.' });
  if (!/^\d+$/.test(portRaw) || port < 1 || port > 65535) errs.push({ f: 'Port', id: 'aPort', msg: 'Port harus angka 1 sampai 65535.' });
  else {
    var owner = state.apps.filter(function (a) { return a.port === port; })[0];
    if (owner) errs.push({ f: 'Port', id: 'aPort', msg: 'Port ' + port + ' sudah dipakai ' + owner.slug + '.' });
  }
  var keys = {}, bad = false;
  qsa('#envRows .envrow').forEach(function (row) {
    var ki = row.querySelector('.ek');
    var k = ki.value.trim();
    var v = row.querySelector('.ev').value;
    if (!k && !v) return;
    if (!k || !/^[A-Z_][A-Z0-9_]*$/.test(k) || keys[k]) { bad = true; ki.setAttribute('aria-invalid', 'true'); }
    else keys[k] = true;
  });
  if (bad) errs.push({ f: 'Env', id: 'addEnv', msg: 'Nama env harus huruf besar, angka, atau garis bawah, dan tidak boleh dobel.' });
  if (preview && !/^https?:\/\/\S+$/.test(preview)) errs.push({ f: 'Preview', id: 'aPreview', msg: 'URL preview harus diawali http:// atau https://.' });
  return errs;
}
function fillAppSelects() {
  var slugs = state.apps.map(function (a) { return a.slug; });
  var logSel = byId('logApp');
  var cur = logSel.value || 'all';
  logSel.innerHTML = '<option value="all">Semua app</option>' + ['panel'].concat(slugs).map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
  logSel.value = cur === 'all' || ['panel'].concat(slugs).indexOf(cur) > -1 ? cur : 'all';
  ['dApp', 'dPreview', 'statApp'].forEach(function (id) {
    var sel = byId(id);
    var v = id === 'statApp' ? selectedApp : sel.value;
    sel.innerHTML = slugs.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
    if (slugs.indexOf(v) > -1) sel.value = v;
  });
  updatePreviewUrl();
}
['aSlug', 'aName', 'aDesc', 'aVersion', 'aEntry', 'aPort', 'aPreview'].forEach(function (id) {
  byId(id).addEventListener('input', function () { setAErr(id.slice(1), ''); renderAppSummary(); });
});
byId('aPort').addEventListener('input', function () {
  var p = this.value.trim();
  var pv = byId('aPreview');
  if (pv.value === '' || /^http:\/\/127\.0\.0\.1:\d+$/.test(pv.value)) pv.value = p ? 'http://127.0.0.1:' + p : '';
  renderAppSummary();
});
byId('aRuntime').addEventListener('change', function () {
  var map = { node: 'index.js', python: 'main.py', static: 'index.html', custom: '' };
  var en = byId('aEntry');
  if (!en.value.trim() || ['index.js', 'main.py', 'index.html'].indexOf(en.value.trim()) > -1) en.value = map[this.value];
  renderAppSummary();
});
byId('addEnv').addEventListener('click', function () {
  makeEnvRow('', '').querySelector('.ek').focus();
  renderAppSummary();
});
byId('appForm').addEventListener('submit', function (e) {
  e.preventDefault();
  clearAErrs();
  var errs = validateApp();
  if (errs.length) {
    errs.forEach(function (x) { setAErr(x.f, x.msg); });
    alertBox(byId('appFormErr'), errs);
    byId(errs[0].id).focus();
    return;
  }
  byId('appFormErr').hidden = true;
  var btn = byId('createApp');
  btn.disabled = true;
  setBtnLabel(btn, 'Membuat folder dan manifest');
  var m = buildManifest();
  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, 'Buat app');
    lastCreated = m;
    state.apps.push({ slug: m.slug, port: m.port, status: 'stopped', up: '-', cpu: 0, ram: 0, note: 'baru dibuat', icon: m.icon || '', version: m.version, spark: '0,24 100,24', log: null });
    refreshOverview();
    fillAppSelects();
    byId('appFormWrap').hidden = true;
    var done = byId('appDone');
    done.hidden = false;
    byId('appCancelTop').textContent = 'Ke overview';
    byId('doneName').textContent = m.name;
    byId('doneSlug').textContent = m.slug;
    byId('doneIcon').innerHTML = appIcon({ icon: m.icon || '', status: 'stopped' });
    byId('donePath').textContent = '/root/apps/' + m.slug + '/';
    byId('doneTmux').textContent = 'portal-' + m.slug;
    byId('donePort').textContent = m.port;
    byId('doneManifest').textContent = JSON.stringify(m, null, 2);
    done.setAttribute('tabindex', '-1');
    done.focus({ preventScroll: true });
    say('App ' + m.slug + ' terdaftar');
  }, 650);
});
function resetAppForm(silent) {
  byId('appForm').reset();
  byId('envRows').innerHTML = '';
  makeEnvRow('NODE_ENV', 'production');
  clearAErrs();
  byId('appFormErr').hidden = true;
  var next = 3003;
  while (state.apps.some(function (a) { return a.port === next; })) next++;
  byId('aPort').value = next;
  byId('aPreview').value = 'http://127.0.0.1:' + next;
  byId('appCancelTop').textContent = 'Batal';
  byId('appFormWrap').hidden = false;
  byId('appDone').hidden = true;
  renderAppSummary();
  if (!silent) byId('aSlug').focus();
}
function copyText(text, msg, el) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { say(msg); }, function () { fallbackCopy(text, el); });
  } else fallbackCopy(text, el);
}
function fallbackCopy(text, el) {
  if (el) {
    var r = document.createRange();
    r.selectNodeContents(el);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    say('Teks dipilih, tekan Ctrl+C');
  } else say('Salin manual: ' + text);
}
byId('copyManifest').addEventListener('click', function () { copyText(byId('manifestPreview').textContent, 'Manifest disalin', byId('manifestPreview')); });
byId('copyDone').addEventListener('click', function () { copyText(byId('doneManifest').textContent, 'Manifest disalin', byId('doneManifest')); });
byId('newAgain').addEventListener('click', function () { resetAppForm(); });
byId('doneConsole').addEventListener('click', function () { if (lastCreated) openConsole(lastCreated.slug, byId('doneConsole')); });

/* Stats */
var RANGES = {
  '1h': { count: 12, note: '12 sampel, tiap 5 menit', kind: 'jam' },
  '24h': { count: 20, note: '20 sampel ringkas 24 jam', kind: 'hari' },
  '7d': { count: 14, note: '14 sampel mingguan', kind: 'mingguan' },
  '30d': { count: 12, note: '12 sampel harian', kind: 'bulan' },
  '1y': { count: 10, note: '10 sampel bulanan', kind: 'tahun' }
};
var SORT_TO_RANGE = { jam: '1h', hari: '24h', mingguan: '7d' };
var RANGE_TO_SORT = { '1h': 'jam', '24h': 'hari', '7d': 'mingguan' };
function renderStats() {
  var cfg = RANGES[statRange] || RANGES['24h'];
  var m = state.metrics;
  var cpu = downsample(m.cpu, cfg.count), ram = downsample(m.ram, cfg.count), ni = downsample(m.netIn, cfg.count), no = downsample(m.netOut, cfg.count), disk = downsample(m.disk, cfg.count);
  var lbls = labels(cfg.count, cfg.kind);
  byId('statCards').innerHTML = [
    { k: 'CPU', v: last(cpu), u: '%', f: 'rata-rata ' + avg(cpu) + '%', values: cpu, max: 100, tone: 'cpu' },
    { k: 'RAM', v: last(ram), u: '%', f: 'sekitar ' + (last(ram) * 0.04).toFixed(1).replace('.', ',') + ' GB dari 4 GB', values: ram, max: 100, tone: 'ram' },
    { k: 'Jaringan masuk', v: last(ni), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, ni) + ' MB/s', values: ni, max: 12, tone: 'rx' },
    { k: 'Jaringan keluar', v: last(no), u: 'MB/s', f: 'puncak ' + Math.max.apply(null, no) + ' MB/s', values: no, max: 12, tone: 'tx' }
  ].map(statCard).join('');
  byId('statsRangeNote').textContent = cfg.note;
  byId('netLegend').innerHTML = legend([{ label: 'Masuk ' + last(ni) + ' MB/s', tone: 'rx' }, { label: 'Keluar ' + last(no) + ' MB/s', tone: 'tx' }]);
  mountChart(byId('netChart'), chartSvg([{ values: ni, tone: 'rx' }, { values: no, tone: 'tx' }], 'Trafik jaringan masuk dan keluar', 12), lbls,
    [{ label: 'Masuk', values: ni, unit: ' MB/s' }, { label: 'Keluar', values: no, unit: ' MB/s' }]);
  byId('netAxis').innerHTML = axis(lbls);
  var running = state.apps.filter(function (a) { return a.status === 'running'; }).sort(function (a, b) { return b.cpu - a.cpu; });
  var peak = Math.max(1, running.length ? running[0].cpu : 1);
  byId('topApps').innerHTML = running.map(function (a) {
    return '<div class="topline"><span class="nm">' + esc(a.slug) + '</span><span>' + a.cpu + '%</span><span class="bar"><i style="width:' + Math.round(a.cpu / peak * 100) + '%"></i></span></div>';
  }).join('');
  byId('statsSummary').innerHTML =
    '<span>CPU rata-rata</span><code>' + avg(cpu) + '%</code>' +
    '<span>RAM terpakai</span><code>' + (last(ram) * 0.04).toFixed(1).replace('.', ',') + ' GB</code>' +
    '<span>Disk</span><code>' + last(disk) + '% dari 32 GB</code>' +
    '<span>Jaringan masuk</span><code>' + last(ni) + ' MB/s</code>' +
    '<span>Jaringan keluar</span><code>' + last(no) + ' MB/s</code>' +
    '<span>Proses jalan</span><code>' + running.length + ' dari ' + state.apps.length + '</code>';
  qsa('.chip[data-range]').forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.range === statRange ? 'true' : 'false'); });
  if (RANGE_TO_SORT[statRange]) byId('statSort').value = RANGE_TO_SORT[statRange];
}
qsa('.chip[data-range]').forEach(function (c) { c.addEventListener('click', function () { statRange = c.dataset.range; renderStats(); }); });
byId('statSort').addEventListener('change', function () { statRange = SORT_TO_RANGE[this.value] || statRange; renderStats(); });

function renderAppStats() {
  var app = getApp(selectedApp) || state.apps[0];
  selectedApp = app.slug;
  byId('statApp').value = app.slug;
  var live = app.status === 'running';
  var cpu = appSeries(app, 'cpu'), ram = appSeries(app, 'ram'), ni = appSeries(app, 'netIn'), no = appSeries(app, 'netOut');
  var ramMax = Math.max(200, Math.max.apply(null, ram));
  var note = live ? 'rata-rata dari 8 sampel' : 'app tidak berjalan, sampel nol';
  byId('appStatHead').innerHTML = '<div class="appstat-id">' + appIcon(app) + '<div><h2>' + esc(app.slug) + '</h2><p>v' + esc(app.version) + ' · port ' + app.port + ' · ' + esc(statusText(app)) + '</p></div></div>';
  byId('appStatCards').innerHTML = [
    { k: 'CPU', v: last(cpu), u: '%', f: note, values: cpu, max: 100, tone: 'cpu' },
    { k: 'RAM', v: last(ram), u: 'MB', f: note, values: ram, max: ramMax, tone: 'ram' },
    { k: 'Jaringan masuk', v: last(ni), u: 'KB/s', f: note, values: ni, max: 12, tone: 'rx' },
    { k: 'Jaringan keluar', v: last(no), u: 'KB/s', f: note, values: no, max: 12, tone: 'tx' }
  ].map(statCard).join('');
  var lbls = labels(cpu.length, 'jam');
  byId('appPerfLegend').innerHTML = legend([{ label: 'CPU ' + last(cpu) + '%', tone: 'cpu' }, { label: 'RAM ' + last(ram) + ' MB dari ' + ramMax + ' MB', tone: 'ram' }]);
  mountChart(byId('appPerfChart'), chartSvg([{ values: cpu, tone: 'cpu', max: 100 }, { values: ram, tone: 'ram', max: ramMax }], 'CPU dan RAM ' + app.slug, 100), lbls,
    [{ label: 'CPU', values: cpu, unit: '%' }, { label: 'RAM', values: ram, unit: ' MB' }]);
  byId('appPerfAxis').innerHTML = axis(lbls);
  byId('appNetLegend').innerHTML = legend([{ label: 'Masuk ' + last(ni) + ' KB/s', tone: 'rx' }, { label: 'Keluar ' + last(no) + ' KB/s', tone: 'tx' }]);
  mountChart(byId('appNetChart'), chartSvg([{ values: ni, tone: 'rx' }, { values: no, tone: 'tx' }], 'Trafik ' + app.slug, 12), lbls,
    [{ label: 'Masuk', values: ni, unit: ' KB/s' }, { label: 'Keluar', values: no, unit: ' KB/s' }]);
  byId('appNetAxis').innerHTML = axis(lbls);
  byId('appDetail').innerHTML =
    '<span>Status</span><span class="role-tag ' + (live ? 'ok' : 'stop') + '">' + statusWord(app.status) + '</span>' +
    '<span>Uptime</span><code>' + esc(app.up) + '</code><span>Port</span><code>' + app.port + '</code><span>Versi</span><code>' + esc(app.version) + '</code>' +
    '<span>CPU saat ini</span><code>' + app.cpu + '%</code><span>RAM saat ini</span><code>' + app.ram + ' MB</code>' +
    '<span>Restart</span><code>' + (seed(app.slug) % 5) + ' kali</code><span>Catatan</span><code>' + esc(app.note || '-') + '</code>';
  var times = ['12:20', '12:15', '12:10', '12:05', '12:00', '11:55'];
  byId('appSamples').innerHTML = times.map(function (t, i) {
    var p = cpu.length - times.length + i;
    return '<tr><td data-label="Waktu">' + t + '</td><td data-label="CPU">' + (p >= 0 ? cpu[p] : 0) + '%</td><td data-label="RAM">' + (p >= 0 ? ram[p] : 0) + ' MB</td><td data-label="Masuk">' + (p >= 0 ? ni[p] : 0) + ' KB/s</td><td data-label="Keluar">' + (p >= 0 ? no[p] : 0) + ' KB/s</td></tr>';
  }).join('');
}
byId('statApp').addEventListener('change', function () { selectedApp = this.value; renderAppStats(); });
byId('statConsole').addEventListener('click', function () { openConsole(selectedApp, this); });

/* Logs */
var logFilter = { level: 'all', app: 'all', q: '', limit: 10 };
function renderLogs() {
  var rows = sortedLogs().filter(function (r) {
    if (logFilter.level !== 'all' && r.level !== logFilter.level) return false;
    if (logFilter.app !== 'all' && r.app !== logFilter.app) return false;
    if (logFilter.q && (r.app + ' ' + r.msg).toLowerCase().indexOf(logFilter.q.toLowerCase()) === -1) return false;
    return true;
  });
  var vis = rows.slice(0, logFilter.limit);
  byId('logList').innerHTML = vis.map(function (r) {
    return '<div class="logline"><span class="lt">' + esc(r.t) + '</span><span class="lv ' + lvClass(r.level) + '">' + lvLabel(r.level) + '</span><span class="lapp">' + esc(r.app) + '</span><span>' + esc(r.msg) + '</span></div>';
  }).join('');
  byId('logList').hidden = rows.length === 0;
  byId('logEmpty').hidden = rows.length !== 0;
  byId('logSummary').textContent = rows.length + ' baris';
  byId('logErrCount').textContent = rows.filter(function (r) { return r.level === 'err'; }).length + ' error, 24 jam terakhir';
  byId('logFootNote').textContent = 'Menampilkan ' + vis.length + ' dari ' + rows.length + ' baris';
  byId('logMore').disabled = vis.length >= rows.length;
  qsa('.chip[data-level]').forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.level === logFilter.level ? 'true' : 'false'); });
}
function resetLogs() {
  logFilter = { level: 'all', app: 'all', q: '', limit: 10 };
  byId('logQ').value = '';
  byId('logApp').value = 'all';
  renderLogs();
}
qsa('.chip[data-level]').forEach(function (c) { c.addEventListener('click', function () { logFilter.level = c.dataset.level; logFilter.limit = 10; renderLogs(); }); });
byId('logQ').addEventListener('input', function () { logFilter.q = this.value.trim(); logFilter.limit = 10; renderLogs(); });
byId('logApp').addEventListener('change', function () { logFilter.app = this.value; logFilter.limit = 10; renderLogs(); });
byId('logReset').addEventListener('click', resetLogs);
byId('logEmptyReset').addEventListener('click', resetLogs);
byId('logMore').addEventListener('click', function () { logFilter.limit += 10; renderLogs(); });

/* Alerts */
var alertFilter = 'all';
function renderAlerts() {
  var rows = state.alerts.filter(function (a) { return alertFilter === 'all' || a.sev === alertFilter; });
  byId('alertList').innerHTML = rows.map(function (a) {
    return '<article class="alertcard" data-read="' + (a.read ? '1' : '0') + '"><span class="dot ' + sevDot(a.sev) + '" aria-hidden="true"></span><div class="body"><b>' + esc(a.title) + '</b><p>' + esc(a.body) + '</p><div class="ameta"><span>' + esc(a.app) + '</span><span>' + sevLabel(a.sev) + '</span>' + (a.read ? '<span>sudah dibaca</span>' : '') + '</div></div>' +
      '<div class="aact"><span class="t">' + esc(a.time) + '</span><button class="btn quiet" type="button" data-alert="' + a.id + '">' + (a.read ? 'Tandai belum dibaca' : 'Tandai dibaca') + '</button></div></article>';
  }).join('');
  byId('alertEmpty').hidden = rows.length !== 0;
  byId('alertSummaryTop').textContent = state.alerts.filter(function (a) { return !a.read; }).length + ' belum dibaca';
  qsa('.chip[data-sev]').forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.sev === alertFilter ? 'true' : 'false'); });
  renderOverviewAlerts();
  updateCounts();
}
qsa('.chip[data-sev]').forEach(function (c) { c.addEventListener('click', function () { alertFilter = c.dataset.sev; renderAlerts(); }); });
byId('alertList').addEventListener('click', function (e) {
  var b = e.target.closest('[data-alert]');
  if (!b) return;
  var a = state.alerts.filter(function (x) { return x.id === Number(b.dataset.alert); })[0];
  if (!a) return;
  a.read = !a.read;
  renderAlerts();
  say(a.read ? 'Alert ditandai dibaca' : 'Alert ditandai belum dibaca');
});
byId('ackAll').addEventListener('click', function () {
  state.alerts.forEach(function (a) { a.read = true; });
  renderAlerts();
  say('Semua alert ditandai dibaca');
});

/* Deploy */
var deploySeq = 100, deployBusy = false, deployTimers = [];
function updatePreviewUrl() {
  byId('previewUrl').textContent = 'https://server.pardus-tint.ts.net:8444/p/' + (byId('dPreview').value || 'app') + '/';
}
function renderDeployRows() {
  byId('deployRows').innerHTML = state.deploys.map(function (d) {
    return '<tr><td data-label="App">' + esc(d.app) + '</td><td data-label="Versi">' + esc(d.version) + '</td><td data-label="Commit"><code>' + esc(d.commit) + '</code></td>' +
      '<td data-label="Status"><span class="role-tag ' + (d.status === 'sukses' ? 'ok' : 'stop') + '">' + esc(d.status) + '</span></td><td data-label="Waktu">' + esc(d.time) + '</td>' +
      '<td class="ta-r"><button class="btn quiet" type="button" data-deploy="' + d.id + '">' + (d.status === 'sukses' ? 'Rollback' : 'Ulangi') + '</button></td></tr>';
  }).join('');
  byId('deployCount').textContent = state.deploys.length + ' rilis';
}
function renderDeploy() { renderDeployRows(); updatePreviewUrl(); }
function runDeploy(slug, version, commit, mode, trigger) {
  if (deployBusy) return;
  deployBusy = true;
  deployTimers.forEach(clearTimeout);
  deployTimers = [];
  var steps = ['Tarik kode', 'Pasang dependensi', 'Restart tmux', 'Healthcheck /'];
  var list = byId('deploySteps');
  list.hidden = false;
  list.innerHTML = steps.map(function (s) { return '<li><span class="marker" aria-hidden="true"></span><span>' + s + '</span><span class="dstate">menunggu</span></li>'; }).join('');
  var result = byId('deployResult');
  result.hidden = true;
  result.className = 'notice';
  var oldLabel = trigger.textContent.trim();
  trigger.disabled = true;
  var icon = trigger.querySelector('.ms');
  if (icon) oldLabel = oldLabel.replace(icon.textContent, '').trim();
  setBtnLabel(trigger, 'Memproses');
  byId('dNote').textContent = 'Deploy ' + slug + ' ke v' + version + '...';
  var idx = 0;
  function finish() {
    var failed = slug === 'web-profil';
    var app = getApp(slug);
    if (app) {
      if (failed) { app.status = 'failed'; app.up = '-'; app.cpu = 0; app.ram = 0; app.note = 'exit 1 setelah deploy'; app.error = 'Healthcheck / gagal 3 kali'; app.spark = '0,24 100,24'; }
      else { app.status = 'running'; app.up = '0 mnt'; app.note = ''; app.cpu = app.cpu || 3; app.ram = app.ram || 96; app.spark = '0,12 20,10 40,13 60,8 80,11 100,9'; }
    }
    state.deploys.unshift({ id: ++deploySeq, app: slug, version: version, commit: commit, status: failed ? 'gagal' : 'sukses', time: 'baru saja' });
    result.hidden = false;
    result.className = 'notice ' + (failed ? 'crit' : 'ok');
    result.innerHTML = failed ? '<span><b>Deploy gagal.</b> Healthcheck / tidak lolos setelah restart. <code>exit 1</code></span>' :
      '<span><b>' + (mode === 'rollback' ? 'Rollback selesai.' : 'Deploy selesai.') + '</b> ' + esc(slug) + ' v' + esc(version) + ' jalan di port ' + (app ? app.port : '-') + '.</span>';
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
    if (idx > 0) { items[idx - 1].className = 'done'; items[idx - 1].querySelector('.dstate').textContent = 'selesai'; }
    if (idx < steps.length) {
      items[idx].className = 'on';
      items[idx].querySelector('.dstate').textContent = 'jalan';
      idx++;
      deployTimers.push(setTimeout(step, 480));
    } else finish();
  }
  step();
}
byId('deployForm').addEventListener('submit', function (e) {
  e.preventDefault();
  var slug = byId('dApp').value;
  var app = getApp(slug);
  if (!app) { say('Pilih app dulu'); return; }
  runDeploy(slug, app.version, byId('dCommit').value.trim() || '-', 'deploy', byId('dRun'));
});
byId('deployRows').addEventListener('click', function (e) {
  var b = e.target.closest('[data-deploy]');
  if (!b) return;
  var d = state.deploys.filter(function (x) { return x.id === Number(b.dataset.deploy); })[0];
  if (d) runDeploy(d.app, d.version, d.commit, 'rollback', b);
});
byId('dPreview').addEventListener('change', updatePreviewUrl);
byId('tsCopy').addEventListener('click', function () { copyText('https://server.pardus-tint.ts.net:8444', 'URL Tailscale disalin'); });
byId('previewCopy').addEventListener('click', function () { copyText(byId('previewUrl').textContent, 'URL preview disalin', byId('previewUrl')); });
byId('tsTest').addEventListener('click', function () {
  var btn = this;
  btn.disabled = true;
  setBtnLabel(btn, 'Menguji');
  byId('tsResult').textContent = 'Menghubungi tailnet...';
  setTimeout(function () {
    btn.disabled = false;
    setBtnLabel(btn, 'Uji koneksi');
    byId('tsResult').textContent = 'Tailnet terjangkau, 12 ms. Serve 8444 aktif, 3 peer.';
    say('Tailscale terjangkau');
  }, 700);
});

/* Keyboard */
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    if (byId('modal').classList.contains('open')) { closeModal(); return; }
    if (byId('console').classList.contains('open')) { closeConsole(); return; }
    if (rail.classList.contains('open')) { closeRail(true); return; }
  }
  if (e.key === 'Tab') {
    if (byId('modal').classList.contains('open')) trapFocus(e, byId('modal'));
    else if (byId('console').classList.contains('open')) trapFocus(e, byId('console'));
    else if (rail.classList.contains('open')) trapFocus(e, rail);
  }
});

/* Boot */
buildIconGrid();
renderPerms('operator');
makeEnvRow('NODE_ENV', 'production');
renderAppSummary();
renderUsers();
refreshOverview();
fillAppSelects();
var bootRoute = location.hash.slice(1);
show(validRoutes.indexOf(bootRoute) > -1 ? bootRoute : 'overview', { silentHash: true });
