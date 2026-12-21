/* ETBoost 渲染层 v2 */
const API = 'http://127.0.0.1:17800';
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const S = {
  games: [], sel: '', nodes: [], node: 'warp', scope: 'game', engine: 'et', autoGame: true,
  page: 'boost', st: { running: false, startedAt: 0, uptime: 0 },
  ets: {}, prefs: {}, timer: null, tick: null
};

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast on' + (err ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast'), 2800);
}
async function api(path, opt = {}, ms = 20000) {
  const c = new AbortController(); const h = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(API + path, Object.assign({ signal: c.signal }, opt));
    const txt = await r.text();
    try { return JSON.parse(txt); } catch { return { raw: txt }; }
  } finally { clearTimeout(h); }
}
const post = (p, b, ms) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }, ms);
const pad = n => String(n).padStart(2, '0');
/* HTML 转义：游戏名/昵称等来自外部数据，拼进 innerHTML 前必须转义 */
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC_MAP[c]); }
function hms(sec) { sec = Math.max(0, Math.floor(sec)); return pad(Math.floor(sec / 3600)) + ':' + pad(Math.floor(sec % 3600 / 60)) + ':' + pad(sec % 60); }
function gameOf(id) { return S.games.find(g => g.id === id) || S.games[0] || {}; }
function grad(id) {
  let h = 0; for (let i = 0; i < String(id).length; i++) h = (h * 31 + String(id).charCodeAt(i)) % 360;
  return 'linear-gradient(135deg,hsl(' + h + ',52%,26%),hsl(' + ((h + 42) % 360) + ',58%,11%))';
}
const NOIMG = new Set();
const CDN = 'https://cdn.cloudflare.steamstatic.com/steam/apps/';
function steamAppId(id) { const m = /^s(\d+)$/.exec(String(id || '')); return m ? m[1] : null; }
function hasLocalImg(id, kind) {
  const m = S._imgs;
  if (!m) return false;
  const list = kind === 'hero' ? m.hero : m.card;
  return Array.isArray(list) && list.indexOf(id) >= 0;
}
function wmOf(g) {
  if (g.id === 'steam') return 'S'; if (g.id === 'epic') return 'E'; if (g.id === 'custom') return '+';
  const s = String(g.name || '').replace(/[^\u4e00-\u9fa5A-Za-z]/g, '');
  return (s.charAt(0) || '?').toUpperCase();
}
function imgOf(id, kind) {
  if (id === 'platform-steam') return 'url(img/platform-steam' + (kind === 'card' ? '.card' : '') + '.svg)';
  const sid = steamAppId(id);
  if (kind === 'card') {
    const loc = hasLocalImg(id, 'card');
    return (loc ? 'url(img/' + id + '.card.jpg),' : '') + (!loc && sid ? 'url(' + CDN + sid + '/header.jpg),' : '') + grad(id);
  }
  const loc = hasLocalImg(id, 'hero');
  return (loc ? 'url(img/' + id + '.jpg),' : '') + (!loc && sid ? 'url(' + CDN + sid + '/library_hero.jpg),' : '') + grad(id);
}

/* ── 窗口控制 ── */
$('#btnMin').onclick = () => window.et && et.minimize();
$('#btnClose').onclick = () => window.et && et.close();

/* ── 页面切换 ── */
function goPage(p) {
  S.page = p;
  $$('#nav .nv').forEach(b => b.classList.toggle('on', b.dataset.page === p));
  $$('.page').forEach(s => s.classList.toggle('on', s.id === 'p-' + p));
  $('#side').style.display = (p === 'boost' || p === 'lib') ? 'flex' : 'none';
  if (p === 'set') { S.logOff = false; refreshLog(); autoPing(); }
  if (p === 'lib') refreshSteamHint();
}
$$('#nav .nv').forEach(b => (b.onclick = () => goPage(b.dataset.page)));

/* ── 渲染 ── */
function renderStrip() {
  const q = ($('#q').value || '').trim().toLowerCase();
  if (!S.games.length) { $('#strip').innerHTML = ''; $('#stripCount').textContent = S.needSteam ? '未登录' : '暂无'; return; }
  const list = S.games.filter(g => !q || g.name.toLowerCase().includes(q) || g.id.includes(q)).slice(0, 24);
  $('#strip').innerHTML = list.map(g =>
    '<div class="gcard' + (g.id === S.sel ? ' on' : '') + '" data-id="' + g.id + '" style="background-image:' + imgOf(g.id, 'card') + '">' +
    (S.st.running && S.st.gameId === g.id ? '<i class="play"></i>' : '') +
    (NOIMG.has(g.id) ? '<i class="wm">' + wmOf(g) + '</i>' : '') +
    '<span>' + esc(g.name) + '</span></div>').join('');
  $$('#strip .gcard').forEach(el => (el.onclick = () => selectGame(el.dataset.id)));
  $('#stripCount').textContent = S.games.length + ' 款';
}
function renderLib() {
  const q = ($('#q').value || '').trim().toLowerCase();
  const list = S.games.filter(g => !q || g.name.toLowerCase().includes(q) || g.id.includes(q) || (g.tag || '').includes(q));
  if (!S.games.length) {
    $('#libCount').textContent = S.needSteam ? '未登录 Steam' : '暂无游戏';
    $('#libGrid').innerHTML = '<div class="libempty"><b>还没有游戏</b><span>' +
      (S.needSteam ? '登录 Steam 账号后，这里会自动显示你 Steam 库里的游戏' : '没有在本机找到可加速的游戏，确认已安装游戏后点右上角「重新扫描」') +
      '</span></div>';
    refreshSteamHint();
    return;
  }
  $('#libCount').textContent = list.length + ' 款游戏支持加速';
  $('#libGrid').innerHTML = list.map(g =>
    '<div class="gi' + (g.id === S.sel ? ' on' : '') + '" data-id="' + g.id + '">' +
    '<div class="im" style="background-image:' + imgOf(g.id, 'card') + '"></div>' +
    '<div class="tt">' + esc(g.name) + '</div>' +
    '<div class="gg"><span>' + esc(g.tag || g.source || '游戏') + '</span><span>' + (g.procs || []).length + ' 进程</span></div></div>').join('');
$$('#libGrid .gi').forEach(el => (el.onclick = () => { selectGame(el.dataset.id); goPage('boost'); }));
  refreshSteamHint();
}
/* 搜索框：实时过滤游戏库与横排卡片 */
if ($('#q')) {
  $('#q').oninput = () => { renderStrip(); renderLib(); };
  $('#q').onkeydown = e => {
    if (e.key !== 'Enter') return;
    const q = ($('#q').value || '').trim().toLowerCase();
    const hit = S.games.find(g => g.name.toLowerCase().includes(q) || g.id.includes(q));
    if (hit) { selectGame(hit.id); goPage('boost'); }
  };
}
/* 重新拉取游戏库（绑定 Steam 后必须调用，否则界面仍停在「未登录」空态） */
async function refreshGames() {
  try {
    const g = await api('/api/games', {}, 15000);
    S.games = [...((g && g.games) || []), ...((g && g.platforms) || [])];
    S.needSteam = !!(g && g.needSteam);
    S._imgs = (g && g.imgs) || null;
    if (!Array.isArray(S.games)) S.games = [];
    const realGames = S.games.filter(x => !/^platform-/.test(String(x.id || '')));
    const firstPick = realGames[0] || S.games[0];
    if (!S.sel || !gameOf(S.sel).id) S.sel = firstPick ? firstPick.id : '';
    selectGame(S.sel);
    renderStrip(); renderLib();
  } catch {}
}
/* Steam 未绑定提示（登录后自动消失） */
let _stmBusy = false;
async function refreshSteamHint() {
  const box = $('#libSteam'); if (!box) return;
  if (_stmBusy) return; _stmBusy = true;
  try {
    const s = await api('/api/steam', {}, 8000).catch(() => null);
    if (!s || !s.ok || s.bound) { box.style.display = 'none'; return; }
    const u = s.user || null;
    box.style.display = 'flex';
    const local = u && u.steamid;
    $('#libSteamT').textContent = local ? ('检测到本机 Steam：' + (u.persona || u.account || u.steamid)) : '未检测到 Steam 账号';
    $('#libSteamS').textContent = local
      ? '绑定后可自动同步你拥有的游戏，不绑定也能手动添加游戏加速'
      : '请先打开 Steam 客户端登录你的账号，登录后回到这里点右侧按钮重新检测';
    const btn = $('#libSteamBtn');
    btn.textContent = local ? '绑定本机账号' : '我已登录，重新检测';
    btn.onclick = async () => {
      const r = await post('/api/steam/bind', {}, 15000).catch(() => null);
      if (r && r.ok) { toast('已绑定 Steam：' + (r.persona || r.steamid)); await refreshSteamHint(); }
      else toast((r && r.error) || '还没检测到 Steam 登录，请先在 Steam 客户端登录', true);
    };
  } finally { _stmBusy = false; }
}
function selectGame(id) {
  const g = gameOf(id);
  if (!g || !g.id) {
    S.sel = '';
    $('#heroName').textContent = S.needSteam ? '未登录 Steam' : '暂无游戏';
    $('#heroSub').textContent = S.needSteam
      ? '登录 Steam 账号后，这里会自动导入你库里的游戏'
      : '点「游戏库」右上角的「重新扫描」查找本机游戏';
    $('#heroBg').style.backgroundImage = '';
    const cb0 = $('#ctaBadges'); if (cb0) cb0.innerHTML = '';
    return;
  }
  S.sel = g.id;
  localStorage.setItem('et.sel', g.id);
  $('#heroName').textContent = g.name;
  $('#heroSub').innerHTML = esc(g.tag || g.source || '游戏') + ' · ' + esc((g.procs || [])[0] || '—') + ' · <em>UDP 加速通道</em>';
  $('#heroBg').style.backgroundImage = imgOf(g.id, 'hero');
  const cb = $('#ctaBadges');
  if (cb) cb.innerHTML = '<i>' + esc(g.tag || g.source || '游戏') + '</i><i>' + ((g.procs || []).length || 1) + ' 个进程</i><i>低延迟</i>';
  renderStrip(); renderLib();
}

/* ── 状态渲染 ── */
function trackTime() {
  const now = Date.now();
  if (S.st.running) {
    const add = Math.max(0, Math.min(8, (now - (S._tk || now)) / 1000));
    S._live = (S._live || 0) + add;
    S._tk = now;
  } else if (S._live) {
    const t = parseInt(localStorage.getItem('et.totalSec') || '0', 10) + S._live;
    localStorage.setItem('et.totalSec', String(Math.round(t)));
    localStorage.setItem('et.lastTs', String(now));
    S._live = 0; S._tk = 0;
  }
}
function fmtDur(sec) {
  sec = Math.max(0, Math.floor(sec));
  if (sec < 60) return sec + ' 秒';
  if (sec < 3600) return Math.floor(sec / 60) + ' 分钟';
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
  return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
}
function showMetrics() {
  const sst = S.st || {};
  const tot = Math.max(parseInt(sst.totalSec || '0', 10), parseInt(localStorage.getItem('et.totalSec') || '0', 10)) + (S._live || 0);
  const tdy = (sst.todaySec || 0) + (S._live || 0);
  const el = $('#tcTotal');
  if (el) {
    if (tot < 3600) el.innerHTML = Math.floor(tot / 60) + '<small>分钟</small>';
    else { const h = tot / 3600; el.innerHTML = (h >= 100 ? Math.round(h) : h >= 10 ? h.toFixed(1) : h.toFixed(1)) + '<small>小时</small>'; }
  }
  const t2 = $('#tcToday');
  if (t2) t2.textContent = '今日 ' + fmtDur(tdy);
  const bar = $('#tcBar');
  if (bar) bar.style.width = Math.min(100, Math.max(4, (tdy / 7200) * 100)) + '%';
  const last = sst.lastTs || parseInt(localStorage.getItem('et.lastTs') || '0', 10);
  if (!last) { $('#mLast').textContent = '—'; return; }
  const d = Math.floor((Date.now() - last) / 60000);
  $('#mLast').textContent = d < 1 ? '刚刚' : d < 60 ? d + ' 分钟前' : d < 1440 ? Math.floor(d / 60) + ' 小时前' : Math.floor(d / 1440) + ' 天前';
}
function applyState(st) {
  const was = !!S.st.running;
  const run = !!st.running;
  Object.assign(S.st, st);
  // /api/state 运行中的 engine 才是真实通道；本地记录与服务端不一致时以服务端为准
  if (run && st.engine && st.engine !== S.engine) { S.engine = st.engine; try { localStorage.setItem('et.engine', S.engine); } catch (e) {} if (typeof renderEngine === 'function') renderEngine(); }
  const mr = $('#mRegion');
  if (mr) { const n = String(st.node || ''); const mz = /^et:z(\d+)/.exec(n); mr.textContent = run ? (mz ? ('外星仔线路 Z' + mz[1]) : (n === 'warp' ? 'WARP 自动' : '智能选择')) : '智能选择'; }
  $('#pillTxt').textContent = run ? '加速中' : '未加速';
  $('#pill').classList.toggle('run', run);
  $('#tagBoost').classList.toggle('on', run);
  $('#tagBoost').innerHTML = '<i></i>' + (run ? '加速中' : '待加速');
  $('#tagScope').textContent = (st.scope === 'global' || st.mode === 'global') ? '全局模式' : '仅游戏流量';
  $('#tagGpu').textContent = run ? '低延迟通道' : '';
  $('#tagGpu').style.display = run ? '' : 'none';
  $('#ctaTxt').textContent = run ? '停 止 加 速' : '立 即 加 速';
  $('#cta').classList.toggle('stop', run);
  $('#runPane').classList.toggle('on', run);
  $('#navStat').textContent = run ? '加速中' : '内核待命';
  trackTime();
  showMetrics();
  if (run && !was) { applyEt(); toast('加速已开启'); }
  if (!run && was) { toast('加速已停止'); applyEt(); }
  tickTimer();
  if (run && !S.timer) S.timer = setInterval(tickTimer, 1000);
  if (!run && S.timer) { clearInterval(S.timer); S.timer = null; }
}
function tickTimer() {
  const run = !!S.st.running;
  const up = run ? (S.st.startedAt ? Math.floor((Date.now() - S.st.startedAt) / 1000) : 0) : 0;
  $('#rpUptime').textContent = hms(up);
}
async function applyEt() {
  const run = !!S.st.running;
  if (!run) {
    $('#lvEngine').innerHTML = '<b class="no">待机</b>';
    $('#lvClient').innerHTML = '<b class="no">未启动</b>';
    $('#lvSplit').innerHTML = '<b class="no">待接管</b>';
    $('#lvUse').textContent = '00:00:00';
    $('#rpNode').textContent = '—';
    $('#rpRegion').textContent = '—';
    $('#rpMode').textContent = '—';
    $('#rpFlow').textContent = '0';
    return;
  }
  const etOn = (S.st.engine || 'sb') === 'et';
  let q = {}, tr = {};
  if (etOn) { try { q = await api('/api/et/stats', {}, 6000); } catch {} }
  else { try { tr = await api('/api/traffic', {}, 5000); } catch {} }
  const up = S.st.startedAt ? Math.floor((Date.now() - S.st.startedAt) / 1000) : (S.st.uptime || 0);
  $('#lvEngine').innerHTML = '<b class="ok">加速中</b>';
  $('#lvClient').innerHTML = '<b class="ok">' + (etOn ? '外星仔通道' : '内置内核') + '</b>';
  $('#lvSplit').innerHTML = '<b class="ok">分流已接管</b>';
  const hits = etOn ? ((q.alive30s || 0) + (q.dns30s || 0)) : ((tr && tr.ok) ? (tr.active || 0) : 0);
  $('#lvUse').textContent = hms(up);
  const _n = String(S.st.node || '');
  $('#rpNode').textContent = (!_n || _n === 'warp') ? '智能选择' : _n.split(':')[0];
  $('#rpRegion').textContent = S.st.region || '自动就近';
  $('#rpMode').textContent = S.st.scope === 'global' ? '全局模式' : '仅游戏流量';
  $('#rpFlow').textContent = hits;
  $('#rpUptime').textContent = hms(up);
}
async function poll() {
  try { applyState(await api('/api/state', {}, 6000)); } catch {}
  applyEt();
  if (S.page === 'set' && typeof refreshLog === 'function') refreshLog();
}

/* ── 启停 ── */
function ovShow() { $('#ov').classList.add('on'); ovStep(0); }
function ovHide() { $('#ov').classList.remove('on'); }
function ovStep(n) {
  ['#ov1', '#ov2', '#ov3'].forEach((s, i) => $(s).classList.toggle('on', i <= n));
  $('#ovTxt').textContent = ['正在唤醒加速引擎…', '正在申请最优线路…', '正在建立加密隧道…'][n] || '正在建立加速通道…';
}
async function doStart() {
  const g = gameOf(S.sel);
  ovShow();
  try {
    ovStep(1);
    // 记上一次成功连通的线路：TCP 延迟最低的节点未必隧道通（实测有 22ms 却打不开社区页的）
    const good = S.engine === 'et' && !S.node ? (localStorage.getItem('et.node.good') || '') : '';
    const nodeArg = S.engine === 'et' ? (S.node ? S.node : (good || 'auto')) : 'warp';
    const r = await post('/api/start', { gameId: g.id, node: nodeArg, scope: S.scope, engine: S.engine }, 90000);
    if (!r || r.ok === false) throw new Error((r && (r.error || r.msg)) || '启动失败');
    if (r.engine === 'et' && r.nodeTag) { S.node = r.nodeTag; localStorage.setItem('et.node.good', r.nodeTag); }
    ovStep(2);
    for (let i = 0; i < 40; i++) {
      const st = await api('/api/state', {}, 5000).catch(() => ({}));
      if (st && st.running) break;
      await new Promise(r2 => setTimeout(r2, 600));
    }
    ovStep(3);
    ovHide();
    await poll();
    if (r.probe && r.probe.ok === false) {
      localStorage.removeItem('et.node.good');
      toast('通道已建立，但线路自检未通过（' + (r.probe.code || '000') + '），建议重新加速换一条线路', true);
    }
    if (S.autoGame) {
      const gg = { appid: g.appid, dir: g.dir, procs: g.procs };
      if (window.et) {
        const lr = await et.launchGame(gg);
        toast(lr && lr.ok ? '加速已启动，正在拉起「' + (g.name || '游戏') + '」' : '加速已启动（游戏需手动打开）', !(lr && lr.ok));
      }
    }
  } catch (e) {
    ovHide(); toast(String((e && e.message) || e), true); poll();
  }
}
async function doStop() {
  try {
    await post('/api/stop', {}, 25000);
    await poll();
  } catch (e) { toast('停止失败：' + ((e && e.message) || e), true); }
}
$('#cta').onclick = () => (S.st.running ? doStop() : doStart());
if (window.et) et.onStop(() => doStop());

/* ── 测速 / 出口 IP ── */
async function checkPing() {
  const host = S.st.running ? 'www.google.com' : 'www.baidu.com';
  try {
    const r = await post('/api/diag', { host, port: 443, count: 4 }, 15000);
    if (r && r.ok) {
      const ms = r.avg;
      $('#kPing').innerHTML = '<i style="display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;background:' + (ms < 120 ? '#34D399' : ms < 300 ? '#FBBF24' : '#F87171') + '"></i>' + ms + ' ms';
      $('#kPingNote').textContent = '最低 ' + r.min + ' / 最高 ' + r.max + ' ms · 丢包 ' + r.loss + '%';
    } else { $('#kPing').textContent = '超时'; $('#kPingNote').textContent = '4 次探测均失败'; }
  } catch { $('#kPing').textContent = '—'; }
}
async function checkIp() {
  try {
    const r = await api('/api/ip', {}, 15000);
    if (r && r.ok) { $('#kIp').textContent = r.ip; $('#kIpNote').textContent = r.colo || '当前出口'; }
    else $('#kIp').textContent = '获取失败';
  } catch { $('#kIp').textContent = '—'; }
}

/* ── 日志 ── */
let logT = null;
async function refreshLog() {
  if (S.page !== 'set' || S.logOff) return;
  if (refreshLog._b) return;
  refreshLog._b = true;
  try {
    const r = await api('/api/log?tail=200', {}, 8000);
    const txt = (r && r.text) || '（暂无日志）';
    const box = $('#logBox');
    box.innerHTML = txt.split('\n').map(l => {
      let c = '';
      if (/error|fail|fatal|拒绝|失败|cannot|denied/i.test(l)) c = 'r';
      else if (/warn|超时|timeout/i.test(l)) c = 'y';
      else if (/listen|start|success|已|ok/i.test(l)) c = 'g';
      return '<div class="' + c + '">' + l.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
  } catch {} finally { refreshLog._b = false; }
}
$('#btnClear').onclick = () => { S.logOff = true; $('#logBox').innerHTML = ''; toast('已清空日志显示（重新进入设置页或再次测速可恢复）'); };
$('#btnQuitApp').onclick = async () => {
  try { if (S.st.running) await post('/api/stop', {}, 8000); } catch {}
  if (window.et) et.quit();
};

/* ── 用户协议 / 隐私政策（上市合规） ── */
const TERMS_HTML = [
  '<div class="doc">',
  '<b>1. 服务说明</b>',
  '<p>ETBoost 是一款本机网络加速工具，通过在本机建立加密隧道并选择就近节点，改善部分游戏的连接质量。加速效果受游戏服务器、本地网络与运营商策略影响，不对具体延迟数值或胜负结果作任何承诺。</p>',
  '<b>2. 使用条件</b>',
  '<p>使用本软件需具备本机管理员权限。你应确保所加速的游戏与服务条款允许使用第三方网络工具；因违反第三方服务条款产生的后果由使用者自行承担。</p>',
  '<b>3. 免责</b>',
  '<p>本软件按「现状」提供。在法律允许的最大范围内，不对因使用或无法使用本软件造成的间接损失承担责任。加速期间请勿进行对网络稳定性有严格要求的操作。</p>',
  '<b>4. 变更</b>',
  '<p>我们可能随版本更新调整本协议，更新后继续使用即视为接受修订内容。</p>',
  '</div>'
].join('');
const PRIVACY_HTML = [
  '<div class="doc">',
  '<b>我们收集什么</b>',
  '<p>不收集。ETBoost 的全部配置、日志与账号绑定信息仅保存在你的本机用户目录（%APPDATA%\\ETBoost），不会上传到任何服务器。</p>',
  '<b>本机读取的内容</b>',
  '<p>为完成加速，软件会读取：Steam 安装路径与本地登录记录（用于导入游戏库）、系统进程列表与网络连接（用于识别游戏流量并生成分流规则）、本机内存与网络状态（用于诊断工具）。这些数据不离开本机。</p>',
  '<b>网络请求</b>',
  '<p>软件会连接加速节点与节点测速接口，以及在导入游戏时请求 Steam 公开接口。除此之外不发起任何外发请求。</p>',
  '<b>第三方</b>',
  '<p>内置引擎基于开源项目 sing-box；游戏封面来自 Steam 官方 CDN。除此不含任何第三方统计或广告 SDK。</p>',
  '<b>删除数据</b>',
  '<p>卸载软件后手动删除 %APPDATA%\\ETBoost 目录即可彻底清除全部本机数据。</p>',
  '</div>'
].join('');
if ($('#btnTerms')) $('#btnTerms').onclick = () => openDlg('用户协议', TERMS_HTML);
if ($('#btnPrivacy')) $('#btnPrivacy').onclick = () => openDlg('隐私政策', PRIVACY_HTML);
$('#btnDiag').onclick = async () => { toast('正在测试延迟与出口…'); await Promise.all([checkPing(), checkIp()]); };

/* ── 工具 ── */
function openDlg(title, html) {
  $('#dlgTitle').textContent = title;
  $('#dlgBody').innerHTML = html;
  $('#dlg').classList.add('on');
}
$('#dlgClose').onclick = () => $('#dlg').classList.remove('on');
$('#dlgOk').onclick = () => $('#dlg').classList.remove('on');
$('#dlg').onclick = e => { if (e.target.id === 'dlg') $('#dlg').classList.remove('on'); };

async function diagNet() {
  const host = S.st.running ? 'www.google.com' : 'www.baidu.com';
  const port = 443;
  const [d0, ipInfo] = await Promise.all([
    post('/api/diag', { host, port, count: 10 }, 20000).catch(() => null),
    api('/api/ip', {}, 12000).catch(() => null),
  ]);
  let d = d0;
  let probe = host + ':' + port;
  if ((!d || !d.ok) && S.st.running) {
    d = await post('/api/diag', { host: 'www.baidu.com', port: 443, count: 10 }, 20000).catch(() => null);
    probe = 'www.baidu.com:443（隧道无响应，已回退直连探测）';
  }
  if (!d || !d.ok) {
    $('#kPing').textContent = '超时';
    $('#kPingNote').textContent = '10 次探测全部失败';
    openDlg('网络诊断', '<div class="dr bad"><span class="ic">!</span><div class="tx"><span class="nm">目标完全不可达</span><span class="dt">' + host + ':' + port + ' · 10 次探测全部超时。请检查本机网络连接，或切换加速节点后重试。</span></div></div>');
    return;
  }
  const min = d.min, max = d.max, avg = d.avg, jit = d.jitter, lossPct = d.loss;
  let baseline = null;
  if (S.st.running) {
    baseline = await post('/api/diag', { host: 'www.baidu.com', port: 443, count: 6 }, 15000).catch(() => null);
  }
  const color = avg < 120 ? '#34D399' : avg < 300 ? '#FBBF24' : '#F87171';
  const grade = avg < 80 && lossPct === 0 && jit < 15 ? '优秀' : avg < 150 && lossPct <= 10 ? '良好' : avg < 300 ? '一般' : '较差';
  $('#kPing').innerHTML = '<i style="display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;background:' + color + '"></i>' + avg + ' ms';
  $('#kPingNote').textContent = '最低 ' + min + ' · 最高 ' + max + ' · 抖动 ' + jit + ' · 丢包 ' + lossPct + '%';
  const rows = [
    ['探测目标', probe],
    ['平均延迟', avg + ' ms'],
    ['最低 / 最高', min + ' / ' + max + ' ms'],
    ['抖动', jit + ' ms'],
    ['丢包率', lossPct + '%（' + (d.count - d.got) + '/' + d.count + ' 次失败）'],
    ['链路质量', grade],
    ['出口 IP', ipInfo && ipInfo.ok ? ipInfo.ip : '获取失败'],
    ['当前状态', S.st.running ? '加速中 · ' + (S.st.engine === 'et' ? '外星仔通道' : '内置引擎') : '未加速 · 直连'],
    ['探测样本', esc((d.samples || []).slice(0, 10).join(' / ') + ' ms')],
  ];
  if (baseline && baseline.ok) rows.push(['直连对照（百度）', baseline.avg + ' ms · 丢包 ' + baseline.loss + '%']);
  openDlg('网络诊断', rows.map(r => '<div class="kv"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join(''));
  await checkIp();
}

$$('.tile').forEach(t => (t.onclick = async () => {
  const a = t.dataset.act;
  const fin = () => t.classList.remove('busy');
  if (a === 'diag') { t.classList.add('busy'); toast('正在诊断网络…'); await diagNet(); fin(); return; }
  if (a === 'fix') {
    t.classList.add('busy'); toast('正在检测并修复运行环境…');
    let r = null;
    try { r = await post('/api/repair', {}, 90000); } catch (e) { toast('修复请求失败：' + e.message, true); fin(); return; }
    fin();
    const steps = (r && r.steps) || [];
    if (!steps.length) { toast('修复失败：无返回', true); return; }
    const okN = steps.filter(s => s.ok).length;
    openDlg('环境自检与修复 · ' + okN + '/' + steps.length + ' 项正常', steps.map(s =>
      '<div class="dr ' + (s.ok ? 'ok' : 'bad') + '"><span class="ic">' + (s.ok ? '✓' : '!') + '</span><div class="tx"><span class="nm">' + s.name + '</span><span class="dt">' + s.detail + '</span></div><span class="du">' + (s.ms || 0) + 'ms</span></div>'
    ).join(''));
    toast(okN === steps.length ? '全部修复项正常' : (steps.length - okN) + ' 项需要处理', okN !== steps.length);
    return;
  }
  if (a === 'mem') {
    t.classList.add('busy');
    try {
      const r = await post('/api/mem', {}, 40000);
      if (r && r.ok) {
        const rows = [
          ['回收进程数', (r.trimmed || 0) + ' 个'],
          ['进程工作集释放', (r.reclaimed || 0) + ' MB'],
          ['可用内存', r.before + ' → ' + r.after + ' MB'],
          ['系统内存使用率', r.pct + '%（共 ' + r.total + ' MB）'],
        ];
        openDlg('内存释放', rows.map(x => '<div class="kv"><span>' + x[0] + '</span><b>' + x[1] + '</b></div>').join('') +
          '<div class="dr ok" style="margin-top:6px"><span class="ic">✓</span><div class="tx"><span class="dt">已把闲置进程的物理内存换出到页面文件，回到游戏后系统会按需重新加载，不影响正常使用。</span></div></div>');
        toast(r.reclaimed > 0 ? '已回收 ' + r.reclaimed + ' MB 物理内存' : '已完成内存整理');
      } else { toast('内存回收失败：' + ((r && r.error) || '未知'), true); }
    } catch (e) { toast('内存回收失败：' + e.message, true); }
    fin(); return;
  }
  if (a === 'float') {
    if (!window.et || !et.toggleFloat) { toast('当前环境不支持悬浮窗', true); return; }
    const r = await et.toggleFloat();
    const on = !!(r && r.on);
    $('#floatState').textContent = on ? '已开启 · 置顶显示' : '已关闭';
    t.classList.toggle('on', on);
    toast(on ? '悬浮窗已开启，可拖动到任意位置' : '悬浮窗已关闭');
    return;
  }
  if (a === 'log') { S.logOff = false; goPage('set'); setTimeout(() => { const lb = $('#logBox'); if (lb) lb.scrollIntoView({ behavior: 'smooth', block: 'center' }); refreshLog(); }, 120); }
  if (a === 'dir') window.et && et.openDir();
}));
$('#btnRescan').onclick = async () => {
  const b = $('#btnRescan'); b.disabled = true; b.textContent = '扫描中…';
  try {
    const r = await post('/api/scan', {}, 30000);
  S.games = [...((r && r.games) || []), ...((r && r.platforms) || [])];
    if (!gameOf(S.sel).id && S.games[0]) selectGame(S.games[0].id);
    renderStrip(); renderLib();
    toast('扫描完成，共 ' + S.games.length + ' 款本地游戏');
  } catch (e) { toast('扫描失败：' + e.message, true); }
  b.disabled = false; b.textContent = '重新扫描';
};

/* ── 设置开关 ── */
$('#swTray').onclick = async () => {
  const on = !$('#swTray').classList.contains('on');
  $('#swTray').classList.toggle('on', on);
  if (window.et) await et.savePrefs({ closeToTray: on });
  toast('关闭窗口时' + (on ? '隐藏到托盘' : '直接退出'));
};
$('#swAutoGame').onclick = async () => {
  const on = !$('#swAutoGame').classList.contains('on');
  $('#swAutoGame').classList.toggle('on', on);
  S.autoGame = on;
  if (window.et) await et.savePrefs({ autoLaunchGame: on });
  toast('加速成功后' + (on ? '自动启动游戏' : '不自动启动游戏'));
};
$('#swAuto').onclick = async () => {
  const on = !$('#swAuto').classList.contains('on');
  if (window.et) { const v = await et.autoStart(on); $('#swAuto').classList.toggle('on', !!v); toast('开机自启已' + (v ? '开启' : '关闭')); }
};

/* ── 加速通道 ── */
function renderEngine() {
  const ob = S.onboard || {};
  // 内置副本（随安装包提供）与用户自装客户端都算可用：内置走 Redirector 内核驱动分流，无需外部软件
  const etOk = !!ob.client;
  $('#swEngineSb').classList.toggle('on', S.engine !== 'et');
  $('#swEngineEt').classList.toggle('on', S.engine === 'et');
  const row = $('#rowEtEngine');
  if (row) row.style.display = etOk ? '' : 'none';
  const note = $('#etEngNote');
  if (note) note.textContent = !etOk ? '通道组件缺失，请重新安装 ETBoost'
    : (ob.clientExternal ? '外星仔通道 · 本机已安装客户端' : '外星仔通道 · 内置内核（无需额外软件）');
  $('#swEngineEt').style.opacity = etOk ? '1' : '.45';
}
$('#swEngineSb').onclick = () => {
  if (S.st && S.st.running) { toast('请先停止加速再切换通道'); return; }
  S.engine = 'sb'; localStorage.setItem('et.engine', 'sb');
  S.node = 'warp'; localStorage.setItem('et.node', 'warp'); localStorage.removeItem('et.node.manual');
  renderEngine(); autoPing(true);
  toast('已切换到内置引擎');
};
$('#swEngineEt').onclick = () => {
  if (S.st && S.st.running) { toast('请先停止加速再切换通道'); return; }
  if (!(S.onboard && S.onboard.client)) { toast('内置客户端文件缺失，请重新安装 ETBoost'); return; }
  S.engine = 'et'; localStorage.setItem('et.engine', 'et');
  S.node = ''; localStorage.removeItem('et.node'); localStorage.removeItem('et.node.manual');
  renderEngine(); autoPing(true);
  toast('已切换到外星仔通道');
};

/* ── 线路测速 ── */
function msClass(ms, builtin) {
  if (builtin) return 'good';
  if (ms === -2) return 'mid';
  if (ms < 0) return 'na';
  if (ms < 60) return 'good';
  if (ms < 150) return 'mid';
  return 'bad';
}
/* 当前通道的线路列表尚未拉取时自动测速一次（切换通道/进设置页触发） */
function autoPing(force) {
  if (!($('#pingList'))) return;
  if (force || S.pingEngine !== S.engine) setTimeout(() => { if (S.page === 'set' || force) pingNodes(); }, 60);
}
async function pingNodes() {
  const btn = $('#btnPing'), list = $('#pingList');
  if (!btn || !list) return;
  btn.disabled = true; btn.textContent = '测速中…';
  list.innerHTML = '<div class="hint">正在并行探测全部节点…</div>';
  let seq = 0;
  try {
    const eng = S.engine;
    seq = pingNodes._seq = (pingNodes._seq || 0) + 1;
    const r = await post('/api/nodes/ping', { engine: eng }, 60000);
    // 快速切换通道时丢弃过期响应
    if (seq !== pingNodes._seq || eng !== S.engine) return;
    const rows = (r && r.nodes) || [];
    S.pingEngine = eng;
    if (!rows.length) { list.innerHTML = '<div class="hint">没有可用节点</div>'; return; }
    const manual = localStorage.getItem('et.node.manual') === '1';
    let keep = false;
    if (manual) keep = rows.some(t => t.tag === S.node);
    if (manual && !keep) localStorage.removeItem('et.node.manual');
    if (!keep && r.best && r.best.tag) { S.node = r.best.tag; localStorage.setItem('et.node', r.best.tag); localStorage.removeItem('et.node.manual'); }
    S.pingKept = keep;
    list.innerHTML = rows.map(n => {
      const ms = n.builtin ? '内置' : (n.ms === -2 ? 'UDP' : (n.ms >= 0 ? n.ms + ' ms' : '超时'));
      const sel = (S.node === n.tag) ? ' sel' : '';
      const sub = n.type === 'et'
        ? ('节点 #' + (n.nodeId || '-') + (n.online ? ' · 在线 ' + n.online : ''))
        : (n.builtin ? '免费 · 始终可用' : ((n.type || '') + ' ' + (n.host || '') + ':' + (n.port || '')));
      return '<div class="ping-item' + sel + '" data-tag="' + encodeURIComponent(n.tag || '') + '"><b>' + (n.name || n.tag) + '</b><small>' + sub + '</small><span class="ping-ms ' + msClass(n.ms, n.builtin) + '">' + ms + '</span></div>';
    }).join('');
    list.querySelectorAll('.ping-item').forEach(el => {
      el.onclick = () => {
        const tag = decodeURIComponent(el.dataset.tag || '');
        if (!tag) return;
        S.node = tag; localStorage.setItem('et.node', tag); localStorage.setItem('et.node.manual', '1');
        list.querySelectorAll('.ping-item').forEach(x => x.classList.remove('sel'));
        el.classList.add('sel');
        const nm = el.querySelector('b');
        toast('已手动选择线路：' + (nm ? nm.textContent : tag));
      };
    });
    const note = $('#pingNote');
    if (note) note.textContent = '共 ' + rows.length + ' 条线路 · ' + (keep ? '已保留手动所选线路，点击可切换' : '已自动选中最优，点击可手动切换');
  } catch (e) {
    list.innerHTML = '<div class="hint">测速失败：' + (e.message || e) + '</div>';
  } finally {
    if (seq === pingNodes._seq) { btn.disabled = false; btn.textContent = '测速'; }
  }
}
if ($('#btnPing')) $('#btnPing').onclick = pingNodes;



/* ── 首次启动引导 ── */
const OB = { step: 0, st: null };
function obItem(ok, name, note) {
  return '<div class="ob-item"><i class="' + (ok === null ? 'wait' : ok ? 'ok' : 'no') + '">' + (ok === null ? '·' : ok ? '✓' : '!') + '</i><span>' + name + '</span><em>' + (note || '') + '</em></div>';
}
async function obLoad() {
  OB.st = await api('/api/onboard', {}, 20000).catch(() => null);
  return OB.st;
}
function obRender() {
  const s = OB.st || {};
  $('#obStep').textContent = (OB.step + 1) + ' / 3';
  let h = '';
  if (OB.step === 0) {
    $('#obTitle').textContent = '第 1 步 · 运行环境';
    h += '<p class="ob-lead">加速需要管理员权限、内核驱动、引擎组件与分流规则。ETBoost 每次启动都会自动检查并补齐，下面是当前实际状态；仍有缺失时点「一键修复」会立即处理。</p>';
    if (s.autofix) {
      const af = s.autofix;
      const st = (af.steps || []);
      const passed = st.filter(x => x.ok).length;
      const txt = af.skipped ? '环境原本已就绪，无需修复' : (af.ok ? '已自动准备完成 · ' + passed + '/' + st.length + ' 项通过' : '自动准备未全部成功 · ' + passed + '/' + st.length + ' 项通过，可点下方按钮重试');
      h += '<div class="dr' + (af.ok ? ' ok' : '') + '" style="margin-top:8px"><span class="ic">' + (af.ok ? '✓' : '!') + '</span><div class="tx"><span class="nm">启动自检</span><span class="dt">' + txt + '</span></div></div>';
    }
    h += obItem(!!s.admin, '管理员权限', s.admin ? '已具备' : '需要以管理员身份运行 ETBoost');
    h += obItem(!!s.driverFile, '内核驱动文件', s.driverFile ? '已就位（System32）' : '缺失，修复时自动复制');
    h += obItem(!!(s.driver && s.driver.state === 4), '驱动服务', s.driver ? (s.driver.state === 4 ? '运行中' : s.driver.text) : '未安装，修复时自动创建');
    h += obItem(!!s.engineFiles, '加速引擎组件', s.engineFiles ? '已就绪 · 外星仔内核' : '引擎文件缺失，请重新安装 ETBoost');
    h += obItem(!!s.token, '加速凭证', s.token ? '已配置' : '修复时自动写入');
    h += obItem((s.acl || 0) >= 10, '分流规则库', (s.acl || 0) + ' 条规则');
    h += '<button class="ob-btn" id="obFix">一键修复环境</button>';
    h += '<p class="ob-note">修复会自动复制驱动文件、创建并启动驱动服务、写入加速凭证与分流规则，全程无需手动操作。</p>';
    if (s.ready) h += '<div class="dr ok" style="margin-top:8px"><span class="ic">✓</span><div class="tx"><span class="nm">环境已就绪</span><span class="dt">可以直接点「下一步」继续</span></div></div>';
  } else if (OB.step === 1) {
    $('#obTitle').textContent = '第 2 步 · 加速通道';
    h += '<p class="ob-lead">ETBoost 内置外星仔加速通道（内核驱动 + 分流规则），不需要额外安装客户端，也不需要登录外部账号。</p>';
    h += obItem(!!s.token, '加速凭证', s.token ? '已写入本机' : '缺失，返回第 1 步点一键修复补齐');
    h += obItem((s.acl || 0) >= 10, '分流规则库', (s.acl || 0) + ' 条规则 · 覆盖主流游戏与平台');
    h += obItem(!!s.engineFiles, '加速内核', s.engineFiles ? '外星仔内核已就绪' : '引擎文件缺失');
    h += '<p class="ob-note">加速时自动选择延迟最低的可用线路，按游戏自动分流，不影响其他程序。</p>';
  } else {
    $('#obTitle').textContent = '第 3 步 · 绑定游戏账号';
    h += '<p class="ob-lead">绑定本机 Steam 账号后可以按账号管理游戏库；不绑定也能加速，游戏可以手动添加。</p>';
    h += obItem(!!s.steamId, 'Steam 账号', s.steamId ? ((s.steamPersona ? s.steamPersona + ' · ' : '') + s.steamId) : (s.steamLogin ? '检测到本机 Steam 登录记录，点下面的按钮绑定' : '未检测到本机 Steam 登录'));
    h += '<button class="ob-btn" id="obBind">' + (s.steamId ? '重新读取本机账号' : '绑定本机 Steam 账号') + '</button>';
    h += '<p class="ob-note">' + (s.steamId ? '游戏库会按该账号自动同步，之后在「设置」里可以随时重新绑定。' : '本机没有登录过 Steam？先在 Steam 客户端登录一次再回来点上面的按钮。') + '</p>';
  }
  $('#obBody').innerHTML = h;
  $('#obNext').textContent = OB.step === 2 ? '开始使用' : '下一步';
  const fix = $('#obFix'); if (fix) fix.onclick = async () => {
    fix.disabled = true;
    if (!(OB.st || {}).admin && window.et && et.relaunchAdmin) {
      fix.textContent = '正在申请管理员权限…';
      const e = await et.relaunchAdmin().catch(() => null);
      if (e && e.relaunching) { fix.textContent = '等待系统确认…'; toast('请在系统弹窗点「是」，软件会自动以管理员身份重启'); return; }
      if (!(e && e.already)) { fix.disabled = false; fix.textContent = '一键修复环境'; return toast((e && e.error) || '申请管理员权限失败', true); }
    }
    fix.textContent = '正在修复…';
    const r = await post('/api/repair', {}, 180000).catch(() => null);
    const steps = (r && r.steps) || [];
    const okN = steps.filter(x => x.ok).length;
    await obLoad(); obRender();
    toast(steps.length ? ('环境修复完成 ' + okN + '/' + steps.length + ' 项') : ((r && r.error) || '修复未完成，请检查管理员权限'), !(r && r.ok));
  };
  const bb = $('#obBind'); if (bb) bb.onclick = async () => {
    const label = bb.textContent;
    bb.disabled = true; bb.textContent = '正在读取…';
    const r = await post('/api/steam/bind', {}, 15000).catch(() => null);
    bb.disabled = false; bb.textContent = label;
    if (r && r.ok) { toast('已绑定 Steam：' + (r.persona || r.steamid)); await obLoad(); obRender(); await refreshGames(); }
    else toast((r && r.error) || '未找到本机 Steam 账号', true);
  };
}
async function obOpen() {
  OB.step = 0;
  await obLoad();
  obRender();
  $('#ob').classList.add('on');
  // 首次启动时后端在异步做自检/自动修复，稍后静默刷新一次，避免把"正在补齐"显示成"缺失"
  setTimeout(async () => {
    try {
      if (!$('#ob') || !$('#ob').classList.contains('on')) return;
      if (OB.step !== 0) return;
      const b = !!((OB.st || {}).token) + '|' + !!((OB.st || {}).ready);
      await obLoad();
      const a = !!((OB.st || {}).token) + '|' + !!((OB.st || {}).ready);
      if (a !== b) obRender();
    } catch {}
  }, 2600);
}
$('#obNext').onclick = async () => {
  if (OB.step === 0) {
    // 首次启动时后端的自检/自动修复是异步跑的，先取一次实时状态再判断，避免误判"未就绪"
    await obLoad();
    obRender();
    if (!(OB.st || {}).ready) {
      toast('环境还没就绪，请先点「一键修复环境」', true);
      return;
    }
  }
  if (OB.step < 2) {
    OB.step++;
    await obLoad();
    obRender();
  } else {
    await post('/api/onboard/done', {}, 8000).catch(() => null);
    $('#ob').classList.remove('on');
    toast('设置完成，开始加速吧');
    loadSteam(); refreshGames();
  }
};

/* 「稍后再说」= 跳过引导（之前没有绑定点击事件，点了没反应） */
(function bindObSkip() {
  const sk = document.querySelector('#obSkip');
  if (!sk) return;
  sk.onclick = async () => {
    sk.disabled = true;
    await post('/api/onboard/done', {}, 8000).catch(() => null);
    document.querySelector('#ob').classList.remove('on');
    sk.disabled = false;
    toast('已跳过引导，随时可在设置里重新运行');
    loadSteam(); refreshGames();
  };
})();

/* ── Steam 账号 ── */
async function loadSteam() {
  try {
    const s = await api('/api/steam', {}, 12000);
    const u = (s && s.user) || {};
    if (u.ok) {
      $('#stUser').textContent = (u.persona || u.account || 'Steam 用户') + (s.persona && s.persona !== u.persona ? ' · ' + s.persona : '');
      $('#stSub').textContent = 'SteamID ' + u.steamid + (s.hasKey ? (s.count ? ' · 已同步 ' + s.count + ' 款' : ' · Key 已保存') : ' · 未绑定 API Key');
    } else {
      $('#stUser').textContent = '未检测到 Steam';
      $('#stSub').textContent = '请先登录一次 Steam 客户端';
    }
    $('#stCount').textContent = s && s.count ? s.count + ' 款' : '—';
    if ($('#stKey')) $('#stKey').placeholder = (s && s.hasKey) ? '已绑定（留空则不修改）' : '输入 Steam Web API Key';
  } catch (e) { $('#stSub').textContent = '读取失败：' + e.message; }
}
$('#btnSteamLogin').onclick = async () => {
  try {
    const r = await api('/api/steam/openid/start', {}, 12000);
    if (!r || !r.url) throw new Error('未取到登录地址');
    if (window.et && et.authWindow) {
      const w = await et.authWindow(r.url);
      if (!w || w.ok === false) throw new Error((w && w.error) || '打开登录窗口失败');
      toast('已在软件内打开 Steam 登录页，登录完成后会自动返回');
    } else if (window.et) {
      await et.openExternal(r.url);
      toast('已在浏览器打开 Steam 登录页，登录完成后回来即可');
    }
    setTimeout(loadSteam, 12000);
  } catch (e) { toast('打开登录页失败：' + e.message, true); }
};
$('#btnSteamRefresh').onclick = async () => { await loadSteam(); toast('已刷新'); };
$('#btnSteam').onclick = async () => {
  const b = $('#btnSteam'); const key = $('#stKey').value.trim();
  b.disabled = true; b.textContent = '同步中…';
  try {
    const r = await post('/api/steam/login', { key }, 40000);
    if (!(r && r.ok)) throw new Error((r && r.error) || '同步失败');
    toast('已同步 ' + r.count + ' 款 Steam 游戏');
    $('#stKey').value = '';
    await loadSteam(); await refreshGames();
  } catch (e) { toast('同步失败：' + e.message, true); }
  b.disabled = false; b.textContent = '绑定并同步';
};

/* ── 环境初始化 ── */
async function loadSetup() {
  try {
    const s = await api('/api/setup', {}, 20000);
    const v = (ok, yes, no) => ok ? '<span style="color:#34D399">' + yes + '</span>' : '<span style="color:#FBBF24">' + no + '</span>';
    const put = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
    put('envClient', v(s.client, '就绪', '缺失'));
    put('envAdmin', s.admin ? '<span style="color:#34D399">管理员</span>' : '<span style="color:#FBBF24">普通权限</span>');
    S.needSetup = !!s.needsSetup;
  } catch (e) {}
}
$('#btnSetup').onclick = async () => {
  const b = $('#btnSetup'); b.disabled = true; b.textContent = '修复中…';
  try {
    const r = await post('/api/repair', {}, 180000);
    const steps = (r && r.steps) || [];
    const okN = steps.filter(s => s.ok).length;
    if (steps.length) {
      openDlg('环境自检与修复 · ' + okN + '/' + steps.length + ' 项正常', steps.map(s =>
        '<div class="dr ' + (s.ok ? 'ok' : 'bad') + '"><span class="ic">' + (s.ok ? '✓' : '!') + '</span><div class="tx"><span class="nm">' + s.name + '</span><span class="dt">' + s.detail + '</span></div><span class="du">' + (s.ms || 0) + 'ms</span></div>'
      ).join(''));
      toast(okN === steps.length ? '环境已就绪，可以开始加速' : (steps.length - okN) + ' 项需要处理', okN !== steps.length);
    } else { toast('修复失败：' + ((r && r.error) || '无返回'), true); }
    await loadSetup();
  } catch (e) { toast('修复失败：' + e.message, true); }
  b.disabled = false; b.textContent = '一键修复环境（驱动 · 引擎 · 账号）';
};

/* ── 启动 ── */
async function boot() {
  if (window.et) {
    try {
      const v = await et.version();
      $('#verTag').textContent = v.app && v.app !== '1.0.0' ? 'v' + v.app : 'PRO';
      $('#abVer').textContent = 'v' + v.app + ' · Electron ' + v.electron + (v.packed ? ' · 正式版' : ' · 开发版');
      S.prefs = await et.prefs();
      S.scope = S.prefs.scope || 'game';
      S.node = localStorage.getItem('et.node') || S.prefs.node || 'warp';
      S.engine = localStorage.getItem('et.engine') || 'et';
      if (S.engine === 'et' && localStorage.getItem('et.node.manual') !== '1') S.node = '';
      $('#swTray').classList.toggle('on', S.prefs.closeToTray !== false);
      $('#swAuto').classList.toggle('on', !!S.prefs.autoStart);
      S.autoGame = S.prefs.autoLaunchGame !== false;
      $('#swAutoGame').classList.toggle('on', S.autoGame);
    } catch {}
  }
  await refreshGames();
  const saved = localStorage.getItem('et.sel');
  if (saved && gameOf(saved).id) { S.sel = saved; selectGame(S.sel); renderStrip(); renderLib(); }
  await poll();
  try {
    const st = await api('/api/state', {}, 6000);
    $('#kAdmin').innerHTML = st.admin ? '<span style="color:#34D399">管理员</span>' : '<span style="color:#FBBF24">普通权限</span>';
    const etOn = st.engine === 'et' && st.running;
    if (etOn) {
      $('#abCore').textContent = '外星仔通道 · ' + (st.node || '');
      $('#kEnv').textContent = '外星仔通道 · ' + (st.node || '') + ' · TUN 分流';
    } else if (S.engine === 'et') {
      $('#abCore').textContent = '外星仔通道 · 待启动';
      $('#kEnv').textContent = '外星仔通道 · 待启动';
    } else {
      $('#abCore').textContent = 'sing-box ' + (st.version || '');
      $('#kEnv').textContent = st.running ? ('sing-box ' + (st.version || '')) : '内置内核 · 待启动';
    }
  } catch {}
  checkPing(); checkIp();
  loadSteam(); loadSetup();
  api('/api/onboard', {}, 15000).then(o => { S.onboard = o; renderEngine(); if (o && o.ok && !o.done) obOpen(); }).catch(() => {});
  renderEngine();
  if (window.et && et.onAuthDone) {
    et.onAuthDone(k => {
      if (k === 'steam') {
        toast('Steam 登录成功');
        if (OB.st && $('#ob').classList.contains('on')) { obLoad().then(obRender); }
        loadSteam(); refreshGames();
        api('/api/onboard', {}, 15000).then(o => { S.onboard = o; }).catch(() => {});
      }
    });
  }
  if (window.et && et.floatState) {
    et.floatState().then(fs => {
      const on = !!(fs && fs.on);
      const t = document.querySelector('.tile[data-act=float]');
      if (t) t.classList.toggle('on', on);
      const el = $('#floatState');
      if (el) el.textContent = on ? '已开启 · 置顶显示' : '已关闭';
    }).catch(() => {});
  }
  S.tick = setInterval(poll, 3000);
}
boot();
