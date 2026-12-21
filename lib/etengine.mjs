import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const AES_KEY = Buffer.from('1b0c7fc670656e66a7637b4e209885a9', 'ascii');
const AES_IV = Buffer.from('Jy93DmHsWu2nFghX', 'ascii');

function encText(text) {
  const c = crypto.createCipheriv('aes-256-cbc', AES_KEY, AES_IV);
  return Buffer.concat([c.update(Buffer.from(text, 'utf8')), c.final()]).toString('base64');
}

function encParam(v) {
  return String(v).split('').map((ch) => {
    if (/[A-Za-z0-9\-_.!~*'()]/.test(ch)) return ch;
    if (ch === ' ') return '+';
    return [...Buffer.from(ch, 'utf8')].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
  }).join('');
}

function signedUrl(method, p, params, withPort) {
  const all = Object.assign({}, params, { ts: String(Date.now()), nonce: crypto.randomUUID().replace(/-/g, ''), ver: '2023-08-28' });
  const q = Object.keys(all).sort().map((k) => k + '=' + encParam(all[k])).join('&');
  const base = (withPort ? 'api.et-api.com:443' : 'api.et-api.com') + p + '?' + q;
  const raw = decodeURIComponent((method + base).replace(/\+/g, ' '));
  const sig = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  return p + '?' + q + '&sig=' + sig;
}

function parsePb(buf) {
  const out = []; let i = 0;
  function rdv() { let s = 0n; let m = 0n; while (i < buf.length) { const b = buf[i++]; s |= BigInt(b & 0x7f) << m; m += 7n; if (!(b & 0x80)) break; } return s; }
  while (i < buf.length) {
    const tag = Number(rdv()); const f = Math.floor(tag / 8); const wt = tag & 7;
    if (wt === 2) { const len = Number(rdv()); const v = buf.slice(i, i + len); i += len; out.push([f, v]); }
    else if (wt === 0) { out.push([f, Number(rdv())]); }
    else if (wt === 1) { out.push([f, buf.slice(i, i + 8)]); i += 8; }
    else if (wt === 5) { out.push([f, buf.slice(i, i + 4)]); i += 4; }
    else break;
  }
  return out;
}

function request(host, pathWithQuery, method, headers, body) {
  return new Promise((resolve) => {
    const r = https.request({ host, port: 443, path: pathWithQuery, method, headers, servername: 'api.et-api.com', rejectUnauthorized: false, timeout: 15000 }, (rs) => {
      const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => resolve({ status: rs.statusCode, buf: Buffer.concat(c) }));
    });
    r.on('error', (e) => resolve({ error: e.message }));
    r.on('timeout', () => { r.destroy(); resolve({ error: 'timeout' }); });
    if (body && body.length) r.write(body);
    r.end();
  });
}

function nodeHeaders(token, dvc) {
  return {
    Authorization: token,
    'x-eta': 'os=0&ver=3.18.10&dvc=' + dvc + '&ch=honor',
    Accept: 'application/x-protobuf',
    Host: 'api.et-api.com',
  };
}

function decodeNode(innerBuf) {
  const inner = parsePb(innerBuf);
  const g = (n) => { const e = inner.find((x) => x[0] === n); return e ? e[1] : null; };
  const hp = String(g(1) || '');
  const idx = hp.lastIndexOf(':');
  if (idx < 0) return null;
  const node = {
    Key: String(g(3) || ''),
    Nonce: String(g(4) || ''),
    Token: String(g(5) || ''),
    NodeID: Number(g(7) || 0) || 800,
    Host: hp.slice(0, idx),
    Port: Number(hp.slice(idx + 1)) || 7839,
    OnlineNum: Number(g(8) || 2),
    IspScore: Number(g(9) || 2),
    cDelay: 0,
  };
  if (node.Key.length !== 32 || node.Nonce.length !== 12 || !node.Token) return null;
  node.tag = node.Host + ':' + node.Port;
  return node;
}

// 该服务按 zone_id 分区下发节点：每个 zone 只回一条。只问 zone 1 永远只能看到一条线路。
async function queryZone(token, dvc, zone) {
  const q = signedUrl('GET', '/booster/v1/boost_nodes', { modes: 1, zone_id: zone, game_id: 1, region_id: 1 }, false);
  const headers = nodeHeaders(token, dvc);
  let r = await request('117.21.189.54', q, 'GET', headers);
  if (r.error || r.status !== 200) r = await request('115.150.39.190', q, 'GET', headers);
  if (r.error || r.status !== 200) return [];
  const out = [];
  for (const e of parsePb(r.buf)) {
    if (e[0] !== 1) continue;
    const node = decodeNode(e[1]);
    if (node) { node.zone = zone; out.push(node); }
  }
  return out;
}

const ZONES = [1, 2, 3, 4, 5, 6, 7, 8];
let _pool = { at: 0, token: '', nodes: [] };

/** 汇总全部 zone 的可用节点（去重），带短缓存，避免测速面板与启动各扫一遍。 */
export async function listNodes(token, dvc, opts = {}) {
  const now = Date.now();
  if (!opts.fresh && _pool.nodes.length && _pool.token === token && now - _pool.at < 15000) return _pool.nodes;
  const arrs = await Promise.all(ZONES.map((z) => queryZone(token, dvc, z)));
  const seen = new Map();
  for (const n of arrs.flat()) {
    const k = n.tag + '#' + n.NodeID;
    if (!seen.has(k)) seen.set(k, n);
  }
  const nodes = [...seen.values()];
  _pool = { at: now, token, nodes };
  return nodes;
}

/**
 * want 可指定：'et:z<zone>' / 'z<zone>'（稳定分区标识，节点池按区轮换 IP:port 与 NodeID，
 * 只有 zone 不变）、'host:port' 或 NodeID 字符串；不指定时沿用 zone 1 的默认线路。
 */
export async function fetchNode(token, dvc, want) {
  const byZone = (w) => { const m = /^(?:et:)?z(?:one)?(\d+)$/i.exec(w); return m ? Number(m[1]) : 0; };
  const pick = (arr) => {
    if (!want) return null;
    const w = String(want).trim();
    const z = byZone(w);
    if (z > 0) return arr.find((n) => n.zone === z) || null;
    const hp = (n) => n.host + ':' + n.port;
    return arr.find((n) => n.tag === w || String(n.NodeID) === w || hp(n) === w || n.host === w) || null;
  };
  let nodes = await listNodes(token, dvc);
  if (!nodes.length) nodes = await listNodes(token, dvc, { fresh: true });
  if (!nodes.length) return null;
  let hit = pick(nodes);
  if (!hit && want) { nodes = await listNodes(token, dvc, { fresh: true }); hit = pick(nodes); }
  if (hit) return hit;
  return nodes.find((n) => n.zone === 1) || nodes[0];
}

export function paths(root) {
  const rt = path.join(root, 'runtime');
  return {
    script: path.join(rt, 'etengine.ps1'),
    cfg: path.join(rt, 'etengine.cfg'),
    acl: path.join(rt, 'acl_engine.enc'),
    state: path.join(rt, 'etengine.state'),
    stopFlag: path.join(rt, 'etengine.state.stop'),
    pid: path.join(rt, 'etengine.pid'),
    aclSrc: path.join(rt, 'acl_final.txt'),
    token: path.join(root, 'data', 'et_token.txt'),
  };
}

export function status(root) {
  const p = paths(root);
  let s = 'stopped';
  try { s = fs.readFileSync(p.state, 'utf8').trim(); } catch {}
  return { ok: true, state: s, running: /^running/.test(s) };
}

// 停止加速交给独立进程做，宿主一律不碰：
// Redirector 的 StopEngine 会卸载 LSP，宿主里正连着的 socket 会随卸载被回收，
// 直接触发访问违例把整个 ETBoost 打死（实测必崩，与调试端口无关）。
// 反过来，只结束引擎进程、再把内核驱动服务停掉，宿主和网络都正常。
export async function stop(root) {
  const p = paths(root);
  let pid = 0;
  try { pid = Number(String(fs.readFileSync(p.pid, 'utf8')).trim()) || 0; } catch {}
  try { fs.writeFileSync(p.state, 'stopped', 'utf8'); } catch {}
  try { fs.unlinkSync(p.stopFlag); } catch {}
  // 清掉加速元信息：否则崩溃/强制结束后，下次启动会读到它误显示「加速中」
  try { fs.unlinkSync(path.join(path.dirname(p.script), 'etengine.meta.json')); } catch {}
  // 优先交给常驻守护处理：它和宿主没有共享句柄，宿主被钩子带走时它照样跑。
  const reqFile = path.join(path.dirname(p.script), 'stop.req');
  try { fs.writeFileSync(reqFile, String(pid || 0), 'utf8'); } catch {}
  const rt = path.dirname(p.script);
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const helper = path.join(rt, 'stop_engine.ps1');
  try {
    fs.writeFileSync(helper, '\uFEFF' + [
      "$ErrorActionPreference = 'SilentlyContinue'",
      'Start-Sleep -Milliseconds 200',
      pid > 0 ? ('& taskkill /F /PID ' + pid + ' | Out-Null') : '$null = 1',
      'Start-Sleep -Milliseconds 900',
      '& sc.exe stop wxrjsqxyz | Out-Null',
      'Start-Sleep -Milliseconds 2200',
      'Remove-Item -LiteralPath ' + q(p.pid) + ' -Force -ErrorAction SilentlyContinue',
      'Remove-Item -LiteralPath ' + q(p.stopFlag) + ' -Force -ErrorAction SilentlyContinue',
      // 引擎进程一结束，Redirector 的 DllMain 就会卸载钩子，宿主必然被访问违例带走。
      // 与其和它抢，不如让停止助手负责把宿主重新拉起来，用户只看到界面闪一下。
      '$log = Join-Path $env:APPDATA \'ETBoost\\log\\stop.log\'',
      'function W([string]$m) { try { (Get-Date -Format o) + \' \' + $m | Out-File -FilePath $log -Append -Encoding utf8 } catch {} }',
      'W (\'helper alive pid=\' + $PID)',
            '$last = 1',
      'for ($i = 0; $i -lt 3; $i++) {',
      '  $last = (Get-Process ETBoost -ErrorAction SilentlyContinue | Measure-Object).Count',
      '  W (\'wait \' + $i + \' procs=\' + $last)',
      '  if ($last -eq 0) { break }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      '$exe = ' + q(path.join(root, '..', 'ETBoost.exe')),
      'W (\'exe=\' + $exe + \' exists=\' + (Test-Path $exe))',
      'if ($last -eq 0) { try { Start-Process $exe -ErrorAction Stop; W \'relaunched\' } catch { W (\'relaunch ERR \' + $_.Exception.Message) } } else { W \'host alive, skip relaunch\' }',
    ].join('\r\n'), 'utf8');
  } catch (e) { return { ok: false, error: 'helper write failed: ' + String((e && e.message) || e) }; }
  const launcher = path.join(rt, 'stop_launch.ps1');
  try {
    fs.writeFileSync(launcher, [
      "$ErrorActionPreference = 'Continue'",
      '$psi = New-Object System.Diagnostics.ProcessStartInfo',
      "$psi.FileName = 'powershell.exe'",
      "$psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -File \"' + $args[0] + '\"'",
      '$psi.UseShellExecute = $true',
      "$psi.WindowStyle = 'Hidden'",
      '$psi.WorkingDirectory = (Split-Path -Parent $args[0])',
      '$null = [System.Diagnostics.Process]::Start($psi)',
    ].join('\r\n'), 'utf8');
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcher, helper], { timeout: 15000, windowsHide: true, encoding: 'utf8' });
  } catch (e) {
    return { ok: false, error: 'stop launch failed: ' + String((e && e.message) || e) };
  }
  return { ok: true, state: 'stopped', running: false, pid };
}

export const DEFAULT_TOKEN = 'wrohtrA91B5K1kiFX1s_pooWIQD5iUC9CqNdlv-FtZkLDQ2U7CZcJlfxD1UOrpmT-9ryKzU2ciR2rPYhhN7inCU6877Ot9CclDch2trTUk47IZyKPZ3nfbSG1PT6ejxjm6lgPQ';
const DEFAULT_DVC = 'ee0acdae5d149c9e02b7183a892d970c';

export async function start(root, opts = {}) {
  const p = paths(root);
  if (!fs.existsSync(p.script)) return { ok: false, error: 'etengine.ps1 missing' };
  // Stop any previous engine first so the driver device becomes available again
  try { fs.writeFileSync(p.stopFlag, 'stop', 'utf8'); } catch {}
  for (let i = 0; i < 12; i += 1) {
    await new Promise((r) => setTimeout(r, 300));
    let s = '';
    try { s = fs.readFileSync(p.state, 'utf8').trim(); } catch {}
    if (!/^running/.test(s)) break;
  }
  // 只按 pid 文件精确结束旧引擎；禁止按命令行全表扫描，会误伤宿主进程
  let oldPid = 0;
  try { oldPid = Number(String(fs.readFileSync(p.pid, 'utf8')).trim()) || 0; } catch {}
  if (oldPid > 0) {
    try { execFileSync('taskkill', ['/F', '/PID', String(oldPid)], { stdio: 'ignore', timeout: 8000 }); } catch {}
  }
  try { fs.unlinkSync(p.pid); } catch {}
  await new Promise((r) => setTimeout(r, 1200));
  let token = DEFAULT_TOKEN;
  try { const t = fs.readFileSync(p.token, 'utf8').trim(); if (t.length > 40) token = t; } catch {}
  let dvc = DEFAULT_DVC;
  try {
    const cfgTxt = fs.readFileSync(path.join(root, 'data', 'config.json'), 'utf8');
    const j = JSON.parse(cfgTxt);
    if (j && j.device) dvc = String(j.device);
  } catch {}
  const node = await fetchNode(token, dvc, opts.node);
  if (!node) return { ok: false, error: '拉取加速节点失败（token 可能已过期）' };
  let aclLines = [];
  try { aclLines = fs.readFileSync(p.aclSrc, 'utf8').split(/\r?\n/).filter(Boolean); } catch {}
  if (!aclLines.length) return { ok: false, error: 'ACL 规则缺失' };
  const aclObj = { ProcessType: 'GAME', Process: ['TslGame.exe', 'TslGame_BE.exe', 'steam.exe', 'steamwebhelper.exe', 'steamservice.exe', 'curl.exe'], ACL: aclLines };
  fs.writeFileSync(p.acl, encText(JSON.stringify(aclObj)), 'utf8');
  const cfg = {
    ServerTime: Math.floor(Date.now() / 1000),
    UserID: Number(opts.userId || 6918864),
    LogfilePath: path.join(root, 'data', 'etengine.log').replace(/\\/g, '\\\\'),
    UdpHost: 0,
    BoostSvrs: { HS: [node] },
    BoostDNS: ['223.5.5.5'],
    Acl: [p.acl.replace(/\\/g, '\\\\')],
  };
  fs.writeFileSync(p.cfg, encText(JSON.stringify(cfg)), 'utf8');
  try {
    fs.writeFileSync(path.join(root, 'runtime', 'etengine.meta.json'), JSON.stringify({
      node: node.Host + ':' + node.Port,
      gameId: opts.gameId || null,
      gameName: opts.gameName || '',
      startedAt: Date.now(),
      engine: 'et',
    }), 'utf8');
  } catch (e) {}
  try { fs.unlinkSync(p.stopFlag); } catch {}
  try { fs.unlinkSync(p.state); } catch {}
  // 用 ProcessStartInfo + UseShellExecute 拉起引擎：
  // 路径在 Program Files 含空格，Start-Process -ArgumentList 传数组会拆坏参数、脚本静默不执行；
  // 引擎脚本路径经 $args[0] 传入，由 powershell 自己拼引号。
  const bootScript = path.join(path.dirname(p.script), 'boot_engine.ps1');
  // 引擎必须用 WMI 创建：Redirector 装 LSP 的瞬间会打死宿主里所有活跃 socket，
  // 宿主随后的退出会把 job 内的子进程（包括引擎）一起带走，加速就白起了。
  const bootCmd = [
    "$ErrorActionPreference = 'Continue'",
    "$cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $args[0] + '\"'",
    "$si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly",
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; ProcessStartupInformation = $si }',
    "$r.ProcessId | Out-File -FilePath (Join-Path (Split-Path -Parent $args[0]) 'etengine.pid') -Encoding ascii -NoNewline",
    'Write-Output (\'launched pid=\' + $r.ProcessId)',
  ].join('\r\n');
  fs.writeFileSync(bootScript, bootCmd, 'utf8');
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', bootScript, p.script], { timeout: 25000, windowsHide: true, encoding: 'utf8' });
  } catch (e) {
    return { ok: false, error: 'launch failed: ' + String((e && e.message) || e) };
  }
  // 引擎冷启动要编译 C# Add-Type + 加载 LSP 驱动，实测 8–16 秒才写出 running；
  // 轮询窗口必须留够，否则会误判失败。
  let st = '';
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    try { st = fs.readFileSync(p.state, 'utf8').trim(); } catch {}
    if (/^running|^failed/.test(st)) break;
  }
  const running = /^running/.test(st);
  const failed = /^failed/.test(st);
  let probe = null;
  if (!failed) {
    try {
      const out = execFileSync('curl.exe', ['-s', '-m', '10', '-o', 'NUL', '-w', '%{http_code}', 'https://api.pubg.com/'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      const code = String(out).trim();
      probe = { target: 'api.pubg.com', code, ok: code !== '000' };
    } catch (e) {
      probe = { target: 'api.pubg.com', code: '000', ok: false };
    }
  }
  // 启动常驻守护：停止加速时由它收尾（杀引擎 / 停驱动 / 拉起宿主）。
  // 放在 server 进程内做会被 Redirector 的清理钩子连带带走，独立进程才可靠。
  try { startKeeper(root); } catch {}
  return {
    ok: !failed,
    state: st || 'booting',
    running,
    node: { host: node.Host, port: node.Port },
    nodeTag: node.zone ? ('et:z' + node.zone) : '',
    acl: aclLines.length,
    probe,
  };
}

/** 常驻守护：轮询 stop.req，负责把引擎和驱动收干净，必要时把宿主重新拉起。 */
function startKeeper(root) {
  const p = paths(root);
  const rt = path.dirname(p.script);
  const exe = path.resolve(root, '..', 'ETBoost.exe');
  const kp = path.join(rt, 'engine_keeper.ps1');
  const kpid = path.join(rt, 'keeper.pid');
  // 清掉上一轮遗留的停止请求与旧守护，否则新守护一启动就会误判为「要停」。
  try { fs.unlinkSync(path.join(rt, 'stop.req')); } catch {}
  try {
    const old = Number(String(fs.readFileSync(kpid, 'utf8')).trim()) || 0;
    if (old > 0) execFileSync('taskkill', ['/F', '/PID', String(old)], { timeout: 8000, windowsHide: true, stdio: 'ignore' });
  } catch {}
  const lines = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$rt = Split-Path -Parent $MyInvocation.MyCommand.Path",
    "$req = Join-Path $rt 'stop.req'",
    "$log = Join-Path $env:APPDATA 'ETBoost\\log\\stop.log'",
    "$exe = '" + exe.replace(/'/g, "''") + "'",
    "function W([string]$m) { try { ((Get-Date -Format 'HH:mm:ss.fff') + ' ' + $m) | Out-File -FilePath $log -Append -Encoding utf8 } catch {} }",
    "$PID | Out-File -FilePath (Join-Path $rt 'keeper.pid') -Encoding ascii -NoNewline",
    "W ('keeper up pid=' + $PID)",
    "$n = 0",
    "$lost = 0",
    'while ($true) {',
    '  Start-Sleep -Milliseconds 400',
    '  $n++',
    "  if (Test-Path $req) { break }",
    '  $c = (Get-Process ETBoost -ErrorAction SilentlyContinue | Measure-Object).Count',
    '  if ($c -eq 0) { $lost++; if ($lost -ge 2) { W \'host lost\'; break } } else { $lost = 0 }',
    '  if ($n -gt 21600) { W \'keeper timeout\'; exit 0 }',
    '}',
    "$ep = 0",
    "try { $ep = [int]((Get-Content $req -Raw).Trim()) } catch {}",
    "if ($ep -le 0) { try { $ep = [int]((Get-Content (Join-Path $rt 'etengine.pid') -Raw).Trim()) } catch {} }",
    'Remove-Item $req -Force -ErrorAction SilentlyContinue',
    "W ('stop req engine=' + $ep)",
    'if ($ep -gt 0) { & taskkill /F /PID $ep 2>&1 | Out-Null }',
    'Start-Sleep -Milliseconds 900',
    "& sc.exe stop wxrjsqxyz 2>&1 | Out-Null",
    "W 'driver stop sent'",
        '$last = 1',
    'for ($i = 0; $i -lt 3; $i++) {',
    '  $last = (Get-Process ETBoost -ErrorAction SilentlyContinue | Measure-Object).Count',
    "  W ('wait ' + $i + ' procs=' + $last)",
    '  if ($last -eq 0) { break }',
    '  Start-Sleep -Milliseconds 500',
    '}',
    "W ('relaunch check ' + $exe + ' exists=' + (Test-Path $exe))",
    'if ($last -eq 0) { try { Start-Process $exe -ErrorAction Stop; W \'relaunched\' } catch { W (\'relaunch ERR \' + $_.Exception.Message) } } else { W \'host alive, skip relaunch\' }',
  ];
  fs.writeFileSync(kp, lines.join('\r\n'), 'utf8');
  const kl = path.join(rt, 'keeper_launch.ps1');
  const launch = [
    "$ErrorActionPreference = 'Continue'",
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    "$psi.FileName = 'powershell.exe'",
    "$psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -File \"' + $args[0] + '\"'",
    '$psi.UseShellExecute = $true',
    "$psi.WindowStyle = 'Hidden'",
    '$psi.WorkingDirectory = (Split-Path -Parent $args[0])',
    '$p = [System.Diagnostics.Process]::Start($psi)',
    "Write-Output ('keeper pid=' + $p.Id)",
  ].join('\r\n');
  fs.writeFileSync(kl, launch, 'utf8');
  // 必须用 WMI 创建：execFileSync / spawn 出来的子进程挂在 Electron 的 job 上，
  // 宿主一崩就跟着死；WmiPrvSE 创建出来的进程才真正脱离宿主生命周期。
  const wmi = [
    "$cmd = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + kp.replace(/"/g, '`"') + "\"'",
    "$si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly",
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; ProcessStartupInformation = $si }',
    'Write-Output ("keeper=" + $r.ProcessId)',
  ].join('\r\n');
  const wf = path.join(rt, 'keeper_wmi.ps1');
  fs.writeFileSync(wf, wmi, 'utf8');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wf], { timeout: 15000, windowsHide: true, encoding: 'utf8' });
}