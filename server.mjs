import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseUri } from './lib/subs.mjs';
import { buildConfig, detectIface } from './lib/config.mjs';
import * as et from './lib/et.mjs';
import { scanAll } from './lib/scan.mjs';
import * as setup from './lib/setup.mjs';
import { readSteamUser, fetchOwned, fetchPlayer, storeConfig, writeConfig } from './lib/steam.mjs';
import * as ipdb from './lib/ipdb.mjs';
import * as etengine from './lib/etengine.mjs';
import * as envfix from './lib/envfix.mjs';

// 崩溃留痕：GUI 里看不到控制台，异常必须先落盘才能定位。
const CRASH_LOG = path.join(process.env.ETBOOST_DATA || path.join(process.env.APPDATA || '.', 'ETBoost'), 'crash.log');
function logCrash(tag, e) {
  const s = new Date().toISOString() + ' [' + tag + '] ' + String((e && (e.stack || e.message)) || e) + '\n';
  try { fs.appendFileSync(CRASH_LOG, s, 'utf8'); } catch {}
  try { process.stderr.write(s); } catch {}
}
process.on('uncaughtException', (e) => { logCrash('uncaught', e); });
process.on('unhandledRejection', (e) => { logCrash('rejection', e); });
process.on('exit', (c) => { logCrash('exit', 'code=' + c); });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.ETBOOST_ROOT || HERE;
const APP  = path.join(ROOT, 'app');
const BIN  = path.join(ROOT, 'bin');
const UI   = fs.existsSync(path.join(APP, 'renderer')) ? path.join(APP, 'renderer') : path.join(ROOT, 'ui');
const DATA = process.env.ETBOOST_USERDATA || path.join(ROOT, 'data');
const LOG  = path.join(DATA, 'log');
const STEAM_CFG = path.join(DATA, 'steam.json');
const PORT = parseInt(process.env.ETBOOST_PORT || '17800', 10);
for (const d of [DATA, LOG]) fs.mkdirSync(d, { recursive: true });

const SB   = path.join(BIN, 'sing-box.exe');
const CONF = path.join(DATA, 'config.json');
const WARP_PROFILE = (() => {
  for (const p of [path.join(DATA, 'wgcf-profile.conf'), path.join(BIN, 'wgcf-profile.conf')]) {
    try { return fs.readFileSync(p, 'utf8'); } catch {}
  }
  return null;
})();

function parseWarp(conf) {
  const get = k => { const m = conf.match(new RegExp('^' + k + '\\s*=\\s*(.+)$', 'm')); return m ? m[1].trim() : null; };
  const ep = get('Endpoint') || '';
  const [host, port] = ep.split(':');
  const addrs = (get('Address') || '').split(',').map(s => s.trim()).filter(a => a.includes('.'));
  return { address: addrs.length ? addrs : ['172.16.0.2/32'], private_key: get('PrivateKey'), peer: host, peer_port: parseInt(port, 10) || 2408, public_key: get('PublicKey') };
}
// WARP 凭据不再内置：从 bin/wgcf-profile.conf 或 data/warp.json 读取。
// 生成方式：wgcf register --accept-tos && wgcf generate
let WARP = null;
if (WARP_PROFILE) {
  try {
    const p = parseWarp(WARP_PROFILE);
    if (p.private_key && p.public_key) WARP = p;
  } catch {}
}
if (!WARP) {
  try { const j = JSON.parse(fs.readFileSync(path.join(DATA, 'warp.json'), 'utf8')); if (j && j.private_key && j.public_key) WARP = j; } catch {}
}

let sbProc = null;
let cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: 'game', startedAt: 0, engine: 'sb' };
// Restore acceleration state left by a previous server process
try {
  const es0 = etengine.status(ROOT);
  if (es0 && es0.running) {
    let alive = false;
    try {
      const pid0 = Number(String(fs.readFileSync(path.join(ROOT, 'runtime', 'etengine.pid'), 'utf8')).trim());
      if (pid0 > 0) { process.kill(pid0, 0); alive = true; }
    } catch {}
    if (!alive) {
      // state 残留 running 但引擎进程已不在：清掉，避免界面假显示「加速中」
      try { fs.writeFileSync(path.join(ROOT, 'runtime', 'etengine.state'), 'stopped', 'utf8'); } catch {}
      try { fs.unlinkSync(path.join(ROOT, 'runtime', 'etengine.meta.json')); } catch {}
    } else {
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'runtime', 'etengine.meta.json'), 'utf8')); } catch (e) {}
      cur = { gameId: meta.gameId || null, gameName: meta.gameName || '上次会话', node: meta.node || 'warp', mode: 'tun', scope: 'game', startedAt: meta.startedAt || Date.now(), engine: meta.engine || 'et' };
    }
  }
} catch (e) {}
const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };
const gamesCfg = readJson(path.join(ROOT, 'data', 'games.json'), { games: [] });

// ── 本地游戏扫描缓存 ──
const SCAN_FILE = path.join(DATA, 'games.scan.json');
// 把目标进程的主窗口调到前台（已登录时让用户看得见窗口）
function focusProc(name) {
  try {
    const sc = path.join(ROOT, 'runtime', 'focus.ps1');
    if (!fs.existsSync(sc)) return 'nofile';
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', sc, name], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    return String(out).trim().split(/\r?\n/).pop() || '';
  } catch { return 'err'; }
}
function procRunning(name) {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq ' + name, '/NH'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    return out.toLowerCase().includes(String(name).toLowerCase());
  } catch { return false; }
}
// ── ETBoost 本地账号 ──
const ACC_FILE = path.join(DATA, 'account.json');
const SESS_FILE = path.join(DATA, 'session.json');
function hashPwd(pwd, salt) { return crypto.scryptSync(String(pwd), String(salt), 32).toString('hex'); }
function accLoad() { return readJson(ACC_FILE, null); }
function accSave(o) { try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(ACC_FILE, JSON.stringify(o, null, 2), 'utf8'); } catch {} }
function sessLoad() { return readJson(SESS_FILE, null); }
function sessSave(o) { try { fs.mkdirSync(DATA, { recursive: true }); if (!o) fs.rmSync(SESS_FILE, { force: true }); else fs.writeFileSync(SESS_FILE, JSON.stringify(o, null, 2), 'utf8'); } catch {} }
function authMe() {
  const a = accLoad(); const s = sessLoad();
  if (!a) return { ok: false, registered: false };
  if (s && s.user === a.user) return { ok: true, registered: true, user: a.user, since: s.at || 0 };
  return { ok: false, registered: true, user: a.user };
}
let SCAN = readJson(SCAN_FILE, null);
let _imgCache = null;
function localImgs() {
  if (_imgCache) return _imgCache;
  try {
    const dir = path.join(ROOT, 'app', 'renderer', 'img');
    const files = fs.readdirSync(dir).filter(f => /\.jpg$/i.test(f));
    _imgCache = {
      card: files.filter(f => /\.card\.jpg$/i.test(f)).map(f => f.replace(/\.card\.jpg$/i, '')),
      hero: files.filter(f => !/\.card\.jpg$/i.test(f)).map(f => f.replace(/\.jpg$/i, '')),
    };
    return _imgCache;
  } catch { _imgCache = { card: [], hero: [] }; return _imgCache; }
}
function gamesView(force = false) {
  // 未绑定 Steam 账号 → 不显示任何游戏，引导用户先登录 Steam
  const bound = String((storeConfig(STEAM_CFG) || {}).steamid || '');
  if (!bound) return { games: [], platforms: [], needSteam: true, stats: { needSteam: true } };
  if (!force && SCAN && Array.isArray(SCAN.games) && SCAN.games.length && Array.isArray(SCAN.platforms)) return SCAN;
  try { SCAN = scanAll(); fs.writeFileSync(SCAN_FILE, JSON.stringify(SCAN, null, 2), 'utf8'); }
  catch (e) { SCAN = { games: [], platforms: [], stats: { error: String(e && e.message) } }; }
  return SCAN;
}

// ── 累计加速时长 ──
const STATS_FILE = path.join(DATA, 'stats.json');
let stats = readJson(STATS_FILE, { totalSec: 0, today: '', todaySec: 0, lastTs: 0 });
function todayStr() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function sessionSec() { return cur.startedAt ? Math.floor((Date.now() - cur.startedAt) / 1000) : 0; }
function saveStats() { try { fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2), 'utf8'); } catch {} }
function commitStats() {
  const s = sessionSec();
  if (!s) return;
  const t = todayStr();
  stats.totalSec = (stats.totalSec || 0) + s;
  stats.todaySec = (stats.today === t ? (stats.todaySec || 0) : 0) + s;
  stats.today = t;
  stats.lastTs = Date.now();
  saveStats();
}
function statsView() {
  const t = todayStr();
  const s = sessionSec();
  return {
    totalSec: (stats.totalSec || 0) + s,
    todaySec: (stats.today === t ? (stats.todaySec || 0) : 0) + s,
    sessionSec: s,
    lastTs: stats.lastTs || 0,
  };
}

function makeConfig({ procs = [], domains = [], cidrs = [], node = 'warp', nodeDef = null, mode = 'tun', scope = 'game', logLevel = 'info' }) {
  const cfg = buildConfig({ mode, scope, procs, domains, cidrs, node: node === 'warp' ? null : nodeDef, warp: WARP, logLevel, logFile: path.join(LOG, 'sing-box.log') });
  fs.writeFileSync(CONF, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}
function checkConf() {
  try { execFileSync(SB, ['check', '-c', CONF], { encoding: 'utf8', timeout: 30000, windowsHide: true }); return { ok: true }; }
  catch (e) { return { ok: false, msg: ((e.stderr || '') + (e.stdout || '')).slice(0, 700) || e.message }; }
}
function errTail() {
  try {
    const t = fs.readFileSync(path.join(LOG, 'stderr.log'), 'utf8');
    const lines = t.split(/\r?\n/).filter(l => /FATAL|fatal|error|denied|失败/i.test(l));
    return (lines[0] || t.split(/\r?\n/)[0] || '').slice(0, 300);
  } catch { return ''; }
}
// 内嵌网页（Steam 登录等）专用代理通道：mode=proxy 无 TUN，普通权限可用
let browseProc = null, browsePort = 0;
async function ensureBrowseProxy() {
  if (browseProc && browseProc.exitCode === null && browsePort) return { ok: true, port: browsePort };
  const port = 17901;
  const file = path.join(DATA, 'browse.json');
  const cfg = buildConfig({ mode: 'proxy', scope: 'global', socksPort: port, logLevel: 'warn', logFile: path.join(LOG, 'browse.log'), warp: WARP });
  // 浏览通道必须用远端 DNS（经 WARP 的 DoH），否则国内 DNS 污染会把境外站点解析成错 IP
  if (cfg && cfg.dns) { cfg.dns.final = 'remote'; cfg.route.default_domain_resolver = { server: 'remote' }; }
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
  try { execFileSync(SB, ['check', '-c', file], { encoding: 'utf8', timeout: 20000, windowsHide: true }); }
  catch (e) { return { ok: false, error: '通道配置校验失败：' + String((e.stderr || e.message) || '').slice(0, 200) }; }
  const p = spawn(SB, ['run', '-c', file], { cwd: ROOT, windowsHide: true, stdio: 'ignore' });
  let died = null;
  p.on('exit', c => { died = c; });
  await new Promise(r => setTimeout(r, 1800));
  if (died !== null) return { ok: false, error: '通道启动失败（退出码 ' + died + '）' };
  browseProc = p; browsePort = port;
  return { ok: true, port };
}
function stopBrowseProxy() {
  if (!browseProc) return { ok: true };
  try { execFileSync('taskkill', ['/F', '/PID', String(browseProc.pid)], { stdio: 'ignore', timeout: 8000 }); } catch { try { browseProc.kill(); } catch {} }
  browseProc = null; browsePort = 0;
  return { ok: true };
}
// 线路可用性自检：引擎起来后用 curl 实测关键目标。
// 只测 TCP 延迟会挑到「握手快但隧道不通」的坏节点（实测 z1 22ms 却打不开社区页）。
function probeUrl(u, sec = 8) {
  try {
    const out = execFileSync('curl.exe', ['-s', '--ssl-no-revoke', '-m', String(sec), '-o', 'NUL', '-w', '%{http_code}', u], { encoding: 'utf8', timeout: sec * 1000 + 5000, windowsHide: true });
    const code = String(out).trim();
    return { url: u, code, ok: code !== '000' && code !== '000000' };
  } catch { return { url: u, code: '000', ok: false }; }
}
// 快速停引擎（不拉起宿主），用于自动换线时切换节点
async function stopEtQuick() {
  const rt = path.join(ROOT, 'runtime');
  try { fs.writeFileSync(path.join(rt, 'etengine.state.stop'), 'stop', 'utf8'); } catch {}
  for (let i = 0; i < 24; i += 1) {
    await new Promise((r) => setTimeout(r, 400));
    let s = '';
    try { s = fs.readFileSync(path.join(rt, 'etengine.state'), 'utf8').trim(); } catch {}
    if (/^stopped|^failed|^error/.test(s)) break;
  }
  try {
    const pid = Number(String(fs.readFileSync(path.join(rt, 'etengine.pid'), 'utf8')).trim()) || 0;
    if (pid > 0) execFileSync('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore', timeout: 8000, windowsHide: true });
  } catch {}
  try { execFileSync('sc.exe', ['stop', 'wxrjsqxyz'], { stdio: 'ignore', timeout: 12000, windowsHide: true }); } catch {}
  await new Promise((r) => setTimeout(r, 900));
  return true;
}
async function startEt({ gameId = '', scope = 'game', node = '' } = {}) {
  if (cur.engine === 'et' && cur.startedAt) return { ok: false, error: '已在加速中，请先停止' };
  if (sbProc) return { ok: false, error: '内置引擎加速中，请先停止' };
  const g = gamesView().games.find(x => x.id === gameId) || gamesCfg.games.find(x => x.id === gameId);
  // Steam 相关场景要多验一项「社区页可达」：社区反代走 HS 隧道，节点不通就是一直载入中
  const steamLike = String(gameId) === 'platform-steam' || /steam/i.test(String(gameId)) || /steam/i.test(String((g && (g.platform || g.dir)) || ''));
  // 候选线路：自动 = 按 TCP 延迟排序的前几条；手动 = 指定那条
  let cands = [];
  if (!node || node === 'auto') {
    try {
      const nodes = await etengine.listNodes(etToken(), etDvc(), { fresh: true }).catch(() => []);
      const rows = await Promise.all(nodes.map(async (n) => ({ n, ms: await tcpPing(n.Host, n.Port, 2200) })));
      cands = rows.filter(x => x.ms >= 0).sort((a, b) => a.ms - b.ms).map(x => 'et:z' + x.n.zone);
      console.log('[startEt] auto candidates -> ' + cands.join(',') + ' (' + rows.map(x => 'z' + x.n.zone + ':' + x.ms + 'ms').join(',') + ')');
    } catch (e) {}
  } else cands = [node];
  if (!cands.length) cands = ['et:z1'];
  let last = null;
  const tries = Math.min(cands.length, 3);
  for (let i = 0; i < tries; i += 1) {
    const want = cands[i];
    const r = await etengine.start(ROOT, { gameId, node: want });
    if (!r.ok || !r.running) {
      last = r.ok ? { ok: false, error: '外星仔通道未启动（引擎状态：' + (r.state || '未知') + '）' } : r;
      continue;
    }
    if (steamLike) {
      const sp = probeUrl('https://steamcommunity.com/', 8);
      if (!sp.ok) {
        console.log('[startEt] node ' + want + ' steam ' + sp.code + ' -> next');
        try { await stopEtQuick(); } catch {}
        last = { ok: false, error: '线路 ' + want + ' 打不开 Steam 社区，已自动换线' };
        continue;
      }
    }
    const nodeLabel = r.node ? (r.node.host + ':' + r.node.port) : 'auto';
    cur = { gameId, gameName: (g && g.name) || gameId || '全部流量', node: nodeLabel, mode: 'tun', scope, startedAt: Date.now(), engine: 'et' };
    return { ok: true, engine: 'et', node: r.node, nodeTag: r.nodeTag || want, acl: r.acl, pid: r.pid, probe: r.probe };
  }
  return last || { ok: false, error: '没有可用线路，请稍后重试' };
}
async function start({ gameId, customProcs = [], node = 'warp', extra = [], scope = 'game', engine = 'sb' }) {
  if (scope === 'all' || scope === 'global') scope = 'global';
  // 外星仔通道不走 WARP：node 为 warp/空时一律按自动选线处理
  if (engine === 'et') return startEt({ gameId, scope, node: (!node || node === 'warp' || node === 'auto') ? 'auto' : node });
  if (sbProc) return { ok: false, error: '已在加速中，请先停止' };
  if (cur.engine === 'et' && cur.startedAt) return { ok: false, error: '已在加速中，请先停止' };
  if (!gameId && !customProcs.length) return { ok: false, error: '请先在游戏库里选择一款游戏再加速' };
  const g = gamesView().games.find(x => x.id === gameId) || gamesCfg.games.find(x => x.id === gameId);
  const procs = [...new Set([...(g && g.procs || []), ...customProcs])];
  const domains = [...new Set([...(g && g.domains || []), ...extra])];
  let nodeDef = null;
  if (node && node !== 'warp') {
    const subs = readJson(path.join(DATA, 'subs', 'nodes_pinged.json'), []);
    const hit = subs.find(n => n.raw === node);
    nodeDef = hit ? parseUri(hit.raw) : parseUri(node);
    if (!nodeDef) return { ok: false, error: '节点解析失败' };
  }
  const cidrs = gameId ? ipdb.forGame(gameId) : [];
  makeConfig({ procs, domains, cidrs, node, nodeDef, mode: 'tun', scope: scope || 'game' });
  const chk = checkConf();
  if (!chk.ok) return { ok: false, error: '配置校验失败: ' + chk.msg };
  try { fs.writeFileSync(path.join(LOG, 'stdout.log'), ''); } catch {}
  try { fs.writeFileSync(path.join(LOG, 'stderr.log'), ''); } catch {}
  sbProc = spawn(SB, ['run', '-c', CONF], { cwd: ROOT, windowsHide: true });
  sbProc.stdout.on('data', d => { try { fs.appendFileSync(path.join(LOG, 'stdout.log'), d); } catch {} });
  sbProc.stderr.on('data', d => { try { fs.appendFileSync(path.join(LOG, 'stderr.log'), d); } catch {} });
  let died = null;
  sbProc.on('exit', c => { died = c; sbProc = null; cur.startedAt = 0; try { fs.appendFileSync(path.join(LOG, 'stdout.log'), '\n[sing-box exit ' + c + ']\n'); } catch {} });
  cur = { gameId, gameName: (g && g.name) || gameId, node, mode: 'tun', scope: scope || 'game', startedAt: Date.now(), engine: 'sb' };
  await new Promise(r => setTimeout(r, 1600));
  if (died !== null) {
    cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: cur.scope, startedAt: 0 };
    const why = errTail();
    const hint = /Access is denied|denied/i.test(why) ? '（需要管理员权限创建虚拟网卡，请以管理员身份运行）' : '';
    return { ok: false, error: '加速内核启动失败' + hint + (why ? '：' + why : '') };
  }
  cur.cidrs = cidrs.length;
  startLearn(gameId, procs);
  return { ok: true, procs, scope: cur.scope, cidrs: cidrs.length };
}
// 自动学习：加速中定期抓游戏进程的真实对端 IP，累积进 IP 段库
let learnTimer = null;
function stopLearn() { if (learnTimer) { clearInterval(learnTimer); learnTimer = null; } }
function startLearn(gameId, procs) {
  stopLearn();
  if (!gameId || !procs || !procs.length) return;
  const want = new Set(procs.map(p => String(p).toLowerCase()));
  const tick = () => {
    try {
      const tl = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 8000 });
      const pids = new Set();
      for (const line of tl.split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)","(\d+)"/);
        if (m && want.has(m[1].toLowerCase())) pids.add(m[2]);
      }
      if (!pids.size) return;
      const ns = execFileSync('netstat', ['-ano'], { encoding: 'utf8', timeout: 10000 });
      const ips = [];
      for (const line of ns.split(/\r?\n/)) {
        const m = line.trim().match(/^TCP\s+\S+\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+\S+\s+(\d+)$/);
        if (!m) continue;
        if (pids.has(m[3])) ips.push(m[1]);
      }
      if (ips.length) ipdb.learn(gameId, ips);
    } catch {}
  };
  setTimeout(tick, 6000);
  learnTimer = setInterval(tick, 45000);
}
function stop() {
  stopLearn();
  commitStats();
  if (cur.engine === 'et' && cur.startedAt) {
    let est = { ok: false, error: 'no-call' };
    try { est = etengine.stop(ROOT); } catch (e) { est = { ok: false, error: String((e && e.message) || e) }; }
    cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: cur.scope || 'game', startedAt: 0, engine: 'sb' };
    return { ok: true, engine: 'et', stop: est };
  }
  if (!sbProc) return { ok: true, msg: '未在加速' };
  try { execFileSync('taskkill', ['/F', '/PID', String(sbProc.pid)], { stdio: 'ignore', timeout: 8000 }); } catch { try { sbProc.kill(); } catch {} }
  sbProc = null; cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: cur.scope || 'game', startedAt: 0 };
  return { ok: true };
}
let _admin = null, _ver = null;
function isAdmin() { if (_admin !== null) return _admin; try { execFileSync('net', ['session'], { stdio: 'ignore', timeout: 5000 }); _admin = true; } catch { _admin = false; } return _admin; }
function sbVer() { if (_ver) return _ver; try { _ver = execFileSync(SB, ['version'], { encoding: 'utf8', timeout: 8000 }).split('\n')[0].replace('sing-box version ', '').trim(); } catch { _ver = '?'; } return _ver; }

function etToken() {
  try { const t = fs.readFileSync(path.join(ROOT, 'data', 'et_token.txt'), 'utf8').trim(); if (t.length > 40) return t; } catch {}
  return etengine.DEFAULT_TOKEN;
}
function etDvc() {
  try { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'config.json'), 'utf8')); if (j && j.device) return String(j.device); } catch {}
  return 'ee0acdae5d149c9e02b7183a892d970c';
}
function tcpPing(host, port, ms = 3500) {
  return new Promise(resolve => {
    const t0 = process.hrtime.bigint();
    const sock = new net.Socket();
    let done = false;
    const fin = ok => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(ok ? Number((process.hrtime.bigint() - t0) / 1000000n) : -1); };
    sock.setTimeout(ms);
    sock.once('connect', () => fin(true));
    sock.once('timeout', () => fin(false));
    sock.once('error', () => fin(false));
    try { sock.connect(port, host); } catch { fin(false); }
  });
}
async function httpPing(url, ms = 4500) {
  const c = new AbortController(); const h = setTimeout(() => c.abort(), ms);
  const t0 = process.hrtime.bigint();
  try { const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': 'etboost/1.0' } }); await r.text(); return Number((process.hrtime.bigint() - t0) / 1000000n); }
  catch { return -1; } finally { clearTimeout(h); }
}
async function traceIp() {
  const probes = [
    { u: 'https://myip.ipip.net/json', p: j => ({ ip: j.data && j.data.ip, loc: ((j.data && j.data.location) || []).slice(0, 2).join(' ') }) },
    { u: 'https://api.ip.sb/geoip', p: j => ({ ip: j.ip, loc: [j.country, j.city].filter(Boolean).join(' ') || j.organization }) },
  ];
  for (const pr of probes) {
    const c = new AbortController(); const h = setTimeout(() => c.abort(), 7000);
    try {
      const r = await fetch(pr.u, { signal: c.signal, headers: { 'User-Agent': 'etboost/1.0' } });
      const j = await r.json();
      const o = pr.p(j) || {};
      if (o.ip) return { ok: true, ip: o.ip, colo: o.loc || '' };
    } catch {} finally { clearTimeout(h); }
  }
  return { ok: false };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
function body(req) {
  return new Promise(res => {
    let b = '', n = 0, done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    req.on('data', c => {
      n += c.length;
      if (n > 2 * 1024 * 1024) { fin({}); try { req.destroy(); } catch {} return; }
      b += c;
    });
    req.on('end', () => { try { fin(JSON.parse(b || '{}')); } catch { fin({}); } });
    req.on('error', () => fin({}));
  });
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function loadSub(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'etboost/1.0' } });
  if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
  let text = await r.text();
  const t = text.trim();
  if (/^[A-Za-z0-9+\/=]{100,}$/.test(t)) { try { text = Buffer.from(t, 'base64').toString('utf8'); } catch {} }
  const uris = text.split(/\r?\n/).map(s => s.trim()).filter(s => /^(vmess|vless|trojan|ss|hysteria2|hy2):\/\//i.test(s));
  if (!uris.length) return { ok: false, error: '订阅里没找到节点' };
  const dir = path.join(DATA, 'subs'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'imported.txt'), uris.join('\n'), 'utf8');
  const arr = uris.map(u => { const d = parseUri(u) || {}; return { raw: u, name: d.tag || d.server || u.slice(0, 24), type: d.type, server: d.server, port: d.server_port }; });
  fs.writeFileSync(path.join(dir, 'nodes_pinged.json'), JSON.stringify(arr, null, 2), 'utf8');
  return { ok: true, count: uris.length };
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  try {
    // 开发接口仅在 ETBOOST_DEV=1 时可用，正式版一律 404
    if (p.startsWith('/api/dev/') && process.env.ETBOOST_DEV !== '1') {
      return send(res, 404, { ok: false, error: 'not found' });
    }
    if (p === '/api/state') {
      const stAt = cur.startedAt || 0;
      const up = stAt ? Math.floor((Date.now() - stAt) / 1000) : 0;
      const running = cur.engine === 'et' ? (!!cur.startedAt && etengine.status(ROOT).running) : !!sbProc;
      const node = cur.node;
      return send(res, 200, Object.assign({ ok: true, running, engine: cur.engine || 'sb', source: 'core', gameId: cur.gameId, gameName: cur.gameName || '', node, region: '', mode: cur.mode, scope: cur.scope, startedAt: stAt, uptime: up, warp: !!WARP, admin: isAdmin(), version: sbVer() }, statsView()));
    }
    if (p === '/api/et') return send(res, 200, await et.fullStatus());
    if (p === '/api/games') {
      const v = gamesView();
      return send(res, 200, { games: v.games, platforms: Array.isArray(v.platforms) ? v.platforms : [], needSteam: !!v.needSteam, stats: v.stats, imgs: localImgs() });
    }
    if (p === '/api/scan' && req.method === 'POST') return send(res, 200, gamesView(true));
    if (p === '/api/net') return send(res, 200, { ok: true, iface: detectIface(), admin: isAdmin() });
    if (p === '/api/nodes') {
      const subs = readJson(path.join(DATA, 'subs', 'nodes_pinged.json'), []);
      const list = [{ tag: 'warp', name: 'WARP 免费通道', desc: 'Cloudflare 官方 · 出口美国 LAX', type: 'warp' }];
      subs.slice(0, 60).forEach((n, i) => list.push({ tag: n.raw, name: n.name || ('节点 ' + (i + 1)), desc: (n.type || '') + ' · ' + (n.server || '') + ':' + (n.port || ''), type: n.type, delay: n.ms }));
      return send(res, 200, { warp: !!WARP, nodes: list });
    }
    // 节点测速：并行 TCP 握手，按延迟升序返回，best 为可用最优
    if (p === '/api/nodes/ping' && req.method === 'POST') {
      const pb = await body(req);
      const eng = (pb && pb.engine) || 'sb';
      if (eng === 'et') {
        // 外星仔通道的线路由它自己的服务按 zone 下发（每 zone 一条），跟内置引擎的 WARP/订阅无关
        const nodes = await etengine.listNodes(etToken(), etDvc(), { fresh: true }).catch(() => []);
        const rows = await Promise.all(nodes.map(async (n, i) => ({
          tag: 'et:z' + n.zone, name: '外星仔线路 ' + (n.zone ? ('Z' + n.zone) : (n.NodeID || (i + 1))), type: 'et', host: n.Host, port: n.Port,
          nodeId: n.NodeID, zone: n.zone, online: n.OnlineNum,
          ms: await tcpPing(n.Host, n.Port, 2200), builtin: false, udp: false,
        })));
        rows.sort((x, y) => (x.ms < 0 ? 1e9 : x.ms) - (y.ms < 0 ? 1e9 : y.ms));
        const best = rows.find(r => r.ms >= 0) || null;
        return send(res, 200, { ok: true, count: rows.length, nodes: rows, best, engine: 'et' });
      }
      const subs0 = readJson(path.join(DATA, 'subs', 'nodes_pinged.json'), []);
      const all = [{ tag: 'warp', name: 'WARP 免费通道', type: 'warp', server: '162.159.192.1', port: 500 }]
        .concat(subs0.filter(n => n && n.server && n.port));
      const rows = await Promise.all(all.map(async (n) => {
        const host = n.type === 'warp' ? '162.159.192.1' : n.server;
        const port = n.type === 'warp' ? 500 : parseInt(n.port, 10);
        // WARP 走 UDP 500，TCP 探测无意义，标记为内置通道优先
        // hysteria2/tuic 是 QUIC(UDP) 协议，TCP 握手必然超时，标记为 -2 表示「UDP 待实测」
        const builtin = n.type === 'warp';
        const udpOnly = ['hysteria2', 'hy2', 'tuic'].includes(String(n.type || '').toLowerCase());
        const v = builtin ? 0 : (udpOnly ? -2 : await tcpPing(host, port, 2200));
        return { tag: n.raw || n.tag, name: n.name || n.tag || host, type: n.type, host, port, ms: v, builtin, udp: udpOnly };
      }));
      rows.sort((x, y) => (x.ms < 0 ? 1e9 : x.ms) - (y.ms < 0 ? 1e9 : y.ms));
      const best = rows.find(r => r.ms >= 0) || null;
      return send(res, 200, { ok: true, count: rows.length, nodes: rows, best });
    }
    if (p === '/api/log') {
      const tail = parseInt(u.searchParams.get('tail') || '160', 10);
      const parts = [];
      // 当前通道日志在前：外星仔引擎日志在 resources/data/etengine.log
      try { const t = fs.readFileSync(path.join(ROOT, 'data', 'etengine.log'), 'utf8').trim(); if (t) parts.push(t.split('\n').slice(-tail).join('\n')); } catch {}
      for (const f of ['sing-box.log', 'stderr.log', 'stdout.log']) {
        try { const t = fs.readFileSync(path.join(LOG, f), 'utf8').trim(); if (t) parts.push(t); } catch {}
      }
      return send(res, 200, { text: parts.join('\n').split('\n').slice(-tail).join('\n') });
    }
    if (p === '/api/ping' && req.method === 'POST') {
      const b = await body(req);
      const host = (b && b.host) || u.searchParams.get('host') || '8.8.8.8';
      const port = parseInt((b && b.port) || u.searchParams.get('port') || '53', 10);
      const n = 3;
      const samples = [];
      for (let i = 0; i < n; i++) { const v = await tcpPing(host, port, 2500); if (v >= 0) samples.push(v); }
      if (!samples.length) return send(res, 200, { ok: false, host, port, target: host + ':' + port });
      samples.sort((a, b2) => a - b2);
      const avg = Math.round(samples.reduce((a, b2) => a + b2, 0) / samples.length);
      return send(res, 200, { ok: true, host, port, target: host + ':' + port, ms: avg, min: samples[0], max: samples[samples.length - 1], loss: Math.round((n - samples.length) / n * 100) });
    }
    if (p === '/api/diag' && req.method === 'POST') {
      const b = await body(req);
      const host = (b && b.host) || '119.29.29.29';
      const port = parseInt((b && b.port) || 53, 10);
      const n = Math.min(Math.max(parseInt((b && b.count) || 10, 10), 3), 30);
      const samples = [];
      for (let i = 0; i < n; i++) { const v = await tcpPing(host, port, 2200); if (v >= 0) samples.push(v); }
      if (!samples.length) return send(res, 200, { ok: false, host, port, count: n, loss: 100, samples: [] });
      const min = Math.min(...samples), max = Math.max(...samples);
      const avg = Math.round(samples.reduce((a, b2) => a + b2, 0) / samples.length);
      let jit = 0;
      for (let i = 1; i < samples.length; i++) jit += Math.abs(samples[i] - samples[i - 1]);
      jit = samples.length > 1 ? Math.round(jit / (samples.length - 1)) : 0;
      const loss = Math.round(((n - samples.length) / n) * 100);
      const grade = avg < 80 && loss === 0 && jit < 15 ? '优秀' : avg < 150 && loss <= 10 ? '良好' : avg < 300 ? '一般' : '较差';
      return send(res, 200, { ok: true, host, port, count: n, got: samples.length, loss, min, max, avg, jitter: jit, grade, samples });
    }
    if (p === '/api/dev/spawn' && req.method === 'POST') {
      const b = await body(req);
      const exe = (b && b.exe) || '';
      const args = (b && Array.isArray(b.args)) ? b.args.map(String) : [];
      const cwd = (b && b.cwd) || ROOT;
      const env = (b && b.env && typeof b.env === 'object') ? b.env : {};
      if (!exe) return send(res, 400, { ok: false, error: 'exe required' });
      try {
        const c2 = spawn(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true, env: Object.assign({}, process.env, env) });
        c2.unref();
        return send(res, 200, { ok: true, pid: c2.pid });
      } catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e) }); }
    }
    if (p === '/api/et/stats') {
    try {
      const logFile = path.join(ROOT, 'data', 'etengine.log');
      let alive = 0, dns = 0, other = 0, recent = [];
      if (fs.existsSync(logFile)) {
        const stt = fs.statSync(logFile);
        const size = Math.min(stt.size, 400 * 1024);
        const fd = fs.openSync(logFile, 'r');
        const buf = Buffer.alloc(size);
        fs.readSync(fd, buf, 0, size, Math.max(0, stt.size - size));
        fs.closeSync(fd);
        const lines = buf.toString('utf8').split(/\r?\n/);
        const cutoff = Date.now() - 30000;
        for (const ln of lines) {
          const m = ln.match(/^(\d{4})(\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})/);
          if (!m) continue;
          const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]).getTime();
          if (t < cutoff) continue;
          if (/\tALIVE\t/.test(ln) || /\tTCP\t/.test(ln) || /\tUDP\t/.test(ln)) alive += 1;
          else if (/\tDNS\t/.test(ln)) dns += 1;
          else other += 1;
        }
        recent = lines.filter(Boolean).slice(-3);
      }
      const s = etengine.status(ROOT);
      return send(res, 200, { ok: true, alive30s: alive, dns30s: dns, other30s: other, running: !!s.running, state: s.state || '', recent });
    } catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e), alive30s: 0 }); }
  }
  if (p === '/api/et/status') return send(res, 200, etengine.status(ROOT));
    if (p === '/api/et/stop' && req.method === 'POST') {
      if (cur.engine === 'et' && cur.startedAt) {
        cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: cur.scope || 'game', startedAt: 0, engine: 'sb' };
        send(res, 200, { ok: true, engine: 'et', stopping: true });
        etengine.stop(ROOT).then(r => console.log('[stop] engine ' + JSON.stringify(r))).catch(() => {});
        return;
      }
      return send(res, 200, etengine.stop(ROOT));
    }
    if (p === '/api/et/start' && req.method === 'POST') {
      try { const b = await body(req); return send(res, 200, await startEt({ gameId: (b && b.gameId) || '', scope: (b && b.scope) || 'game', node: (b && b.node) || '' })); }
      catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e) }); }
    }
    if (p === '/api/dev/win' && req.method === 'POST') {
      const b = await body(req);
      const act = (b && b.action) || 'find';
      const a = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'runtime', 'win.ps1'), '-Action', act];
      if (b && b.hwnd) a.push('-Hwnd', String(b.hwnd));
      if (b && b.out) a.push('-Out', String(b.out));
      if (b && b.x != null) a.push('-X', String(b.x));
      if (b && b.y != null) a.push('-Y', String(b.y));
      try { const o = execFileSync('powershell', a, { encoding: 'utf8', timeout: 40000, windowsHide: true }); return send(res, 200, { ok: true, out: String(o).trim() }); }
      catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e) }); }
    }
    if (p === '/api/ipdb') return send(res, 200, { ok: true, games: ipdb.summary() });
    if (p.startsWith('/api/ipdb/') && req.method === 'GET') {
      const id = decodeURIComponent(p.slice('/api/ipdb/'.length));
      return send(res, 200, { ok: true, id, cidrs: ipdb.forGame(id) });
    }
    if (p === '/api/ip') return send(res, 200, await traceIp());
    if (p === '/api/traffic') {
      try {
        const ctl = 'http://127.0.0.1:18801/connections';
        const rr = await fetch(ctl, { signal: AbortSignal.timeout(3500) });
        const j = await rr.json();
        const conns = Array.isArray(j.connections) ? j.connections : [];
        // 只统计真正走加速出站的连接（chains 里出现非 direct），避免把直连流量算成"加速命中"
        const proxied = conns.filter(c => Array.isArray(c.chains) ? c.chains.some(x => x && x !== 'direct') : false);
        let up = 0, down = 0;
        for (const c of proxied) { up += c.upload || 0; down += c.download || 0; }
        return send(res, 200, { ok: true, active: proxied.length, total: conns.length, upload: up, download: down, upTotal: j.uploadTotal || 0, downTotal: j.downloadTotal || 0 });
      } catch (e) {
        return send(res, 200, { ok: false, active: 0, error: String((e && e.message) || e).slice(0, 100) });
      }
    }
    if (p === '/api/dnsflush' && req.method === 'POST') {
      try { execFileSync('ipconfig', ['/flushdns'], { stdio: 'ignore', timeout: 12000, windowsHide: true }); return send(res, 200, { ok: true }); }
      catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e) }); }
    }
    if (p === '/api/mem' && req.method === 'POST') {
      try {
        const os = await import('node:os');
        const before = Math.round(os.freemem() / 1048576);
        let trimmed = 0, reclaimed = 0;
        const trimScript = path.join(ROOT, 'runtime', 'trim.ps1');
        if (fs.existsSync(trimScript)) {
          try {
            const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', trimScript], { encoding: 'utf8', timeout: 45000, windowsHide: true });
            const line = String(out).trim().split(/\r?\n/).pop() || '';
            const parts = line.split('|');
            trimmed = parseInt(parts[0], 10) || 0;
            const mbBefore = parseInt(parts[1], 10) || 0;
            const mbAfter = parseInt(parts[2], 10) || 0;
            reclaimed = Math.max(0, mbBefore - mbAfter);
          } catch {}
        }
        try { execFileSync('rundll32.exe', ['advapi32.dll,ProcessIdleTasks'], { stdio: 'ignore', timeout: 15000, windowsHide: true }); } catch {}
        await new Promise(r => setTimeout(r, 1200));
        const after = Math.round(os.freemem() / 1048576);
        const total = Math.round(os.totalmem() / 1048576);
        return send(res, 200, { ok: true, before, after, delta: after - before, trimmed, reclaimed, total, pct: Math.round((after / total) * 100) });
      } catch (e) { return send(res, 200, { ok: false, error: String((e && e.message) || e) }); }
    }
    if (p === '/api/start' && req.method === 'POST') return send(res, 200, await start(await body(req)));
    if (p === '/api/stop' && req.method === 'POST') {
      if (cur.engine === 'et') {
        // 先把状态和响应处理完，再异步停引擎：
        // etengine 停止时会卸载 Redirector 的 LSP，本机网络栈会瞬间重置，
        // 正在返回的 HTTP 连接会被直接打断，前端就会收到「发送请求时出错」。
        try { commitStats(); } catch {}
        try { stopLearn(); } catch {}
        cur = { gameId: null, gameName: '', node: 'warp', mode: 'tun', scope: cur.scope || 'game', startedAt: 0, engine: 'sb' };
        send(res, 200, { ok: true, engine: 'et', stopping: true });
        // 停引擎只交给独立进程：结束引擎进程会让它的 DllMain 卸载网络钩子，
        // 宿主里任何活着的 socket 都会跟着被回收，直接把 ETBoost 打死。
        // 所以这里只启动停止助手，响应已经先行发出，界面随后由助手重新拉起。
        etengine.stop(ROOT)
          .then((r) => { console.log('[stop] engine ' + JSON.stringify(r)); })
          .catch((e) => { console.log('[stop] engine ERR ' + String((e && e.message) || e)); });
        return;
      }
      return send(res, 200, stop());
    }
    if (p === '/api/sub' && req.method === 'POST') { const b = await body(req); return send(res, 200, await loadSub(b.url)); }
    if (p === '/api/auth') return send(res, 200, authMe());
    if (p === '/api/auth/register' && req.method === 'POST') {
      const b = await body(req);
      const u = String((b && b.user) || '').trim();
      const pw = String((b && b.password) || '');
      if (u.length < 2) return send(res, 200, { ok: false, error: '账号至少 2 个字符' });
      if (pw.length < 6) return send(res, 200, { ok: false, error: '密码至少 6 位' });
      const a = accLoad();
      if (a && String(a.user).toLowerCase() === u.toLowerCase()) return send(res, 200, { ok: false, error: '该账号已存在，请直接登录' });
      const salt = crypto.randomBytes(16).toString('hex');
      accSave({ user: u, salt, hash: hashPwd(pw, salt), at: Date.now() });
      const token = crypto.randomBytes(24).toString('hex');
      sessSave({ user: u, token, at: Date.now() });
      return send(res, 200, { ok: true, user: u, token });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await body(req);
      const u = String((b && b.user) || '').trim();
      const pw = String((b && b.password) || '');
      const a = accLoad();
      if (!a) return send(res, 200, { ok: false, error: '本机还没有账号，请先注册' });
      if (String(a.user).toLowerCase() !== u.toLowerCase()) return send(res, 200, { ok: false, error: '账号不存在' });
      const h = hashPwd(pw, a.salt);
      if (!crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(String(a.hash), 'hex'))) return send(res, 200, { ok: false, error: '密码不正确' });
      const token = crypto.randomBytes(24).toString('hex');
      sessSave({ user: a.user, token, at: Date.now() });
      return send(res, 200, { ok: true, user: a.user, token });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') { sessSave(null); return send(res, 200, { ok: true }); }
    if (p === '/api/browse/proxy' && req.method === 'POST') {
      const r = await ensureBrowseProxy();
      return send(res, 200, r);
    }
    if (p === '/api/browse/proxy/stop' && req.method === 'POST') {
      return send(res, 200, stopBrowseProxy());
    }
    if (p === '/api/onboard') {
      const st = await setup.status();
      const stm = setup.steamLogged();
      const done = fs.existsSync(path.join(DATA, 'onboarded.json'));
      const ds = envfix.driverState();
      const admin = !!st.admin;
      const drvFile = fs.existsSync('C:\\Windows\\System32\\wxrjsqxyz.sys');
      const dllOk = fs.existsSync(path.join(ROOT, 'runtime', 'etalien', 'Redirector.dll'));
      const psOk = fs.existsSync(path.join(ROOT, 'runtime', 'etengine.ps1'));
      const tokenFile = path.join(ROOT, 'data', 'et_token.txt');
      let hasToken = false;
      try { hasToken = fs.readFileSync(tokenFile, 'utf8').trim().length >= 100; } catch (e) { hasToken = false; }
      const aclFile = path.join(ROOT, 'runtime', 'acl_final.txt');
      let aclCount = 0;
      try { aclCount = fs.readFileSync(aclFile, 'utf8').split(/\r?\n/).filter((x) => x.trim()).length; } catch (e) { aclCount = 0; }
      const missing = [];
      if (!admin) missing.push('管理员权限');
      if (!drvFile) missing.push('内核驱动文件');
      // 驱动服务空闲时是 STOPPED（加速时才启动），只有服务压根没装才算缺
      if (!ds.exists) missing.push('驱动服务');
      if (!dllOk || !psOk) missing.push('加速引擎组件');
      if (!hasToken) missing.push('加速凭证');
      if (aclCount < 10) missing.push('分流规则库');
      const ready = missing.length === 0;
      let autofix = null;
      try { autofix = JSON.parse(fs.readFileSync(path.join(DATA, 'envboot.json'), 'utf8')); } catch (e) { autofix = null; }
      return send(res, 200, {
        ok: true, done, ready, missing, autofix,
        admin, driver: ds, driverFile: drvFile, engineFiles: dllOk && psOk,
        token: hasToken, acl: aclCount,
  client: !!st.client, clientPath: st.clientPath || '',
  clientExternal: !!st.clientExternal, clientExternalPath: st.clientExternalPath || '',
        engine: fs.existsSync(SB),
        auth: authMe(),
        etLogin: false, etSince: 0,
        steamLogin: !!stm.ok, steamDir: stm.dir || '',
        steamId: (storeConfig(STEAM_CFG).steamid || ''),
        steamPersona: (storeConfig(STEAM_CFG).persona || ''),
        needsSetup: !ready,
      });
    }
    if (p === '/api/onboard/et' && req.method === 'POST') {
      const r = await et.showClient();
      const f = focusProc('etalien');
      return send(res, 200, { ok: !!r.ok, error: r.error || '', pid: (r.pids && r.pids[0]) || r.pid || 0, already: !!r.already, focus: f });
    }
    if (p === '/api/onboard/steam' && req.method === 'POST') {
      const dir = setup.steamPath();
      const exe = dir ? path.join(dir, 'steam.exe') : '';
      if (!exe || !fs.existsSync(exe)) return send(res, 200, { ok: false, error: '未找到 steam.exe，请先安装 Steam 客户端' });
      const already = procRunning('steam.exe');
      try { spawn(exe, ['-login'], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); }
      catch (e) { if (!already) return send(res, 200, { ok: false, error: String(e && e.message) }); }
      await new Promise(s => setTimeout(s, 1800));
      const f = focusProc('steam');
      return send(res, 200, { ok: true, exe, already, focus: f });
    }
    if (p === '/api/onboard/fix' && req.method === 'POST') {
      // 引导页「一键修复」：真正跑环境修复（驱动文件/驱动服务/设备通道/凭证/规则），而不是只做存在性检查
      try {
        if (cur.engine === 'et' && cur.startedAt) {
          try { await etengine.stop(ROOT); } catch (e) {}
          await new Promise((s) => setTimeout(s, 3500));
          cur = Object.assign({}, cur, { engine: 'sb', startedAt: 0, node: 'warp', gameId: null, gameName: '' });
        }
        const out = await envfix.fix(ROOT, { cache: true });
        return send(res, 200, out);
      } catch (e) {
        return send(res, 200, { ok: false, steps: [], error: String((e && e.message) || e) });
      }
    }
    if (p === '/api/onboard/done' && req.method === 'POST') {
      try { fs.writeFileSync(path.join(DATA, 'onboarded.json'), JSON.stringify({ at: Date.now() }, null, 2), 'utf8'); return send(res, 200, { ok: true }); }
      catch (e) { return send(res, 200, { ok: false, error: String(e && e.message) }); }
    }
    if (p === '/api/setup') return send(res, 200, await setup.status());
    if (p === '/api/setup/apply' && req.method === 'POST') return send(res, 200, await setup.ensureAll());
    if (p === '/api/repair' && req.method === 'POST') {
      try {
        // envfix 会清理残留引擎进程，先停掉正在运行的 ET 会话，避免半路被强杀
        if (cur.engine === 'et' && cur.startedAt) {
          // 等停止助手把引擎进程结束、驱动停下，再进入 envfix，避免宿主访问违例与并发修复
          try { await etengine.stop(ROOT); } catch (e) {}
          for (let i = 0; i < 16; i += 1) {
            await new Promise((s) => setTimeout(s, 400));
            if (!etengine.status(ROOT).running) break;
          }
          cur = Object.assign({}, cur, { engine: 'sb', startedAt: 0, node: 'warp', gameId: null, gameName: '' });
        }
        const out = await envfix.fix(ROOT, { cache: true });
        return send(res, 200, out);
      } catch (e) {
        return send(res, 200, { ok: false, steps: [], error: String((e && e.message) || e) });
      }
    }
    if (p === '/api/steam') {
      const u = readSteamUser();
      const cfg = storeConfig(STEAM_CFG);
      return send(res, 200, { ok: true, user: u, hasKey: !!cfg.key, bound: !!cfg.steamid, steamid: cfg.steamid || (u && u.steamid) || '', persona: cfg.persona || '', syncedAt: cfg.syncedAt || 0, count: (cfg.games || []).length });
    }
    if (p === '/api/steam/bind' && req.method === 'POST') {
      const u = readSteamUser();
      if (!u || !u.ok) return send(res, 200, { ok: false, error: '未在本机 Steam 中找到已登录账号，请先打开 Steam 客户端登录一次' });
      const cfg = storeConfig(STEAM_CFG);
      writeConfig(STEAM_CFG, Object.assign({}, cfg, { steamid: u.steamid, persona: u.persona || '', account: u.account || '', boundAt: Date.now(), via: 'local' }));
      return send(res, 200, { ok: true, steamid: u.steamid, persona: u.persona || '', account: u.account || '' });
    }
    if (p === '/api/steam/login' && req.method === 'POST') {
      const b = await body(req);
      const cfg = storeConfig(STEAM_CFG);
      const u = readSteamUser();
      const key = String(b.key || cfg.key || '').trim();
      const steamid = String(b.steamid || cfg.steamid || (u && u.steamid) || '').trim();
      if (!steamid) return send(res, 400, { ok: false, error: '未检测到本机 Steam 账号，请先登录一次 Steam' });
      if (!key) return send(res, 400, { ok: false, error: '请填写 Steam Web API Key（steamcommunity.com/dev/apikey 免费申请）' });
      const owned = await fetchOwned(key, steamid);
      if (!owned.ok) return send(res, 200, { ok: false, error: owned.error || '拉取失败' });
      const pl = await fetchPlayer(key, steamid);
      const games = owned.games.map(g => ({ appid: g.appid, name: g.name, minutes: g.playtime_forever || 0, twoWeeks: g.playtime_2weeks || 0, last: g.rtime_last_played || 0 }));
      writeConfig(STEAM_CFG, Object.assign({}, cfg, { key, steamid, persona: (pl && pl.persona) || (u && u.persona) || cfg.persona || '', avatar: (pl && pl.avatar) || cfg.avatar || '', syncedAt: Date.now(), games }));
      return send(res, 200, { ok: true, count: games.length, persona: (pl && pl.persona) || '', avatar: (pl && pl.avatar) || '', games });
    }
    if (p === '/api/steam/openid/start') {
      const realm = 'http://127.0.0.1:' + PORT;
      const ret = realm + '/api/steam/openid/callback';
      const q = new URLSearchParams({
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'checkid_setup',
        'openid.return_to': ret,
        'openid.realm': realm,
        'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
        'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
      });
      return send(res, 200, { ok: true, url: 'https://steamcommunity.com/openid/login?' + q.toString() });
    }
    if (p === '/api/steam/openid/callback') {
      const q = new URL('http://x' + req.url).searchParams;
      const claimed = q.get('openid.claimed_id') || '';
      const m = claimed.match(/\/id\/(\d{17})/);
      const hEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const page = (title, body) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset=utf-8><title>' + title + '</title>' +
          '<div style="font-family:system-ui;background:#0b0b14;color:#e8e8f0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px">' +
          '<div style="font-size:20px;font-weight:700">' + hEsc(title) + '</div>' +
          '<div style="color:#9aa0b5;font-size:13px">' + hEsc(body) + '</div>' +
          '<div style="color:#6b7186;font-size:12px;margin-top:10px">可以关闭这个页面了</div></div>');
      };
      if (!m) return page('Steam 登录失败', '没有拿到有效的 SteamID，请重试');
      const steamid = m[1];
      const cfg = storeConfig(STEAM_CFG);
      const u = readSteamUser();
      const persona = (u && u.steamid === steamid && u.persona) || cfg.persona || '';
      writeConfig(STEAM_CFG, Object.assign({}, cfg, { steamid, persona, loginAt: Date.now() }));
      return page('Steam 登录成功', 'SteamID ' + steamid + (persona ? ' · ' + persona : '') + '，已写入本机 ETBoost');
    }
    if (p === '/api/steam/sync' && req.method === 'POST') {
      const cfg = storeConfig(STEAM_CFG);
      const u = readSteamUser();
      const key = cfg.key, steamid = cfg.steamid || (u && u.steamid);
      if (!key || !steamid) return send(res, 400, { ok: false, error: '尚未绑定 Steam API Key' });
      const owned = await fetchOwned(key, steamid);
      if (!owned.ok) return send(res, 200, { ok: false, error: owned.error });
      const games = owned.games.map(g => ({ appid: g.appid, name: g.name, minutes: g.playtime_forever || 0, twoWeeks: g.playtime_2weeks || 0, last: g.rtime_last_played || 0 }));
      const merged = Object.assign({}, cfg, { steamid, syncedAt: Date.now(), games });
      writeConfig(STEAM_CFG, merged);
      return send(res, 200, { ok: true, count: games.length, games });
    }
    if (p === '/api/steam/games') {
      const cfg = storeConfig(STEAM_CFG);
      return send(res, 200, { ok: true, games: cfg.games || [], syncedAt: cfg.syncedAt || 0, persona: cfg.persona || '' });
    }
    if (p === '/' || p === '/index.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(UI, 'index.html'))); }
    const fp = path.resolve(UI, p.replace(/^\/+/, ''));
    const uiRoot = path.resolve(UI) + path.sep;
    if (fp.startsWith(uiRoot) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
      return res.end(fs.readFileSync(fp));
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: String((e && e.message) || e) }); }
});
// 首启自动注册 WARP 备用通道凭据（失败不影响主引擎）
async function ensureWarpCreds() {
  if (WARP) return { ok: true, note: 'already' };
  const wgcf = path.join(BIN, 'wgcf.exe');
  if (!fs.existsSync(wgcf)) return { ok: false, error: 'wgcf.exe missing' };
  const toml = path.join(DATA, 'wgcf-account.toml');
  const conf = path.join(DATA, 'wgcf-profile.conf');
  try {
    if (!fs.existsSync(toml)) {
      execFileSync(wgcf, ['register', '--accept-tos', '--config', toml], { cwd: DATA, timeout: 60000, windowsHide: true, stdio: 'ignore' });
    }
    if (!fs.existsSync(conf)) {
      execFileSync(wgcf, ['generate', '--config', toml, '--profile', conf], { cwd: DATA, timeout: 60000, windowsHide: true, stdio: 'ignore' });
    }
    if (!fs.existsSync(conf)) return { ok: false, error: 'profile missing' };
    const p = parseWarp(fs.readFileSync(conf, 'utf8'));
    if (!p.private_key || !p.public_key) return { ok: false, error: 'profile invalid' };
    fs.writeFileSync(path.join(DATA, 'warp.json'), JSON.stringify(p, null, 2), 'utf8');
    WARP = p;
    return { ok: true, note: 'registered' };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

server.listen(PORT, '127.0.0.1', () => {
  console.log('ETBoost core on ' + PORT + ' root=' + ROOT + ' data=' + DATA + ' warp=' + (WARP ? 'ok' : 'MISSING') + ' admin=' + isAdmin() + ' sb=' + sbVer());
  ensureWarpCreds().then(w => { if (w.ok && w.note === 'registered') console.log('warp creds registered'); else if (!w.ok) console.log('warp creds skipped: ' + w.error); }).catch(() => {});
  // 新环境自动准备：驱动文件/服务/设备缺失时静默修复一次，保证「装完即用」
  setTimeout(() => {
    (async () => {
      try {
        if (cur.startedAt) return;
        const ds = envfix.driverState();
        const drvFile = fs.existsSync('C:\\Windows\\System32\\wxrjsqxyz.sys');
        let tokOk = false;
        try { tokOk = fs.readFileSync(path.join(ROOT, 'data', 'et_token.txt'), 'utf8').trim().length >= 100; } catch (e) { tokOk = false; }
        let aclN = 0;
        try { aclN = fs.readFileSync(path.join(ROOT, 'runtime', 'acl_final.txt'), 'utf8').split(/\r?\n/).filter(x => x.trim()).length; } catch (e) { aclN = 0; }
        // Steam 社区入口映射缺失时也自动补：社区页没有这条固定映射会一直转圈
        let hostsOk = false;
        try {
          const ht = fs.readFileSync('C:\\Windows\\System32\\drivers\\etc\\hosts', 'utf8');
          hostsOk = /^\s*104\.83\.197\.9\s+steamcommunity\.com\s*$/m.test(ht) && /^\s*104\.83\.197\.9\s+www\.steamcommunity\.com\s*$/m.test(ht);
        } catch (e) { hostsOk = false; }
        // 驱动服务空闲时 STOPPED 是正常态（加速时才启动），不算缺失；只在文件/服务/凭证/规则缺失时修复
        const need = !drvFile || !ds.exists || !tokOk || aclN < 10 || !hostsOk;
        const rec = { at: Date.now(), need, driverFile: drvFile, driver: ds, token: tokOk, acl: aclN, hosts: hostsOk };
        if (!need) { rec.ok = true; rec.skipped = true; }
        else {
          console.log('envboot: environment incomplete, running auto-fix');
          const out = await envfix.fix(ROOT);
          rec.ok = !!out.ok;
          rec.steps = out.steps;
        }
        try { fs.writeFileSync(path.join(DATA, 'envboot.json'), JSON.stringify(rec, null, 2), 'utf8'); } catch (e) {}
        console.log('envboot ' + (rec.skipped ? 'skipped(ok)' : ('done ok=' + rec.ok)));
      } catch (e) { console.log('envboot error ' + String((e && e.message) || e)); }
    })();
  }, 2500);
});
