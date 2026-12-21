import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DEFAULT_TOKEN } from './etengine.mjs';

export const DRIVER_NAME = 'wxrjsqxyz';
const DRIVER_SYS = 'C:\\Windows\\System32\\' + DRIVER_NAME + '.sys';
const DRIVER_SRC = 'runtime/etalien/drivers/x64/' + DRIVER_NAME + '.sys';

function run(exe, args, timeout = 20000) {
  try {
    const out = execFileSync(exe, args, { encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out: String(out || '') };
  } catch (e) {
    const out = String((e && (e.stdout || e.stderr)) || (e && e.message) || '');
    return { ok: false, out };
  }
}

function isAdmin() {
  const r = run('powershell', ['-NoProfile', '-Command', '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'], 15000);
  return /true/i.test(r.out);
}

export function driverState() {
  const r = run('sc.exe', ['query', DRIVER_NAME], 10000);
  const m = r.out.match(/STATE\s*:\s*(\d+)/);
  if (!m) return { exists: false, state: 0, text: 'not installed' };
  const state = Number(m[1]);
  const text = ['', 'STOPPED', 'START_PENDING', 'STOP_PENDING', 'RUNNING'][state] || ('state ' + state);
  return { exists: true, state, text };
}

function killEngineProcs() {
  // 只清理本加速引擎脚本进程（powershell -File ...etengine.ps1）；不按 exe 名 etalien.exe 杀，
  // 否则会连带杀掉用户自装的外星仔客户端或内置客户端窗口。
  run('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*etengine.ps1*' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
  ], 20000);
}

function devProbe(root) {
  const script = path.join(root, 'runtime', 'devcheck.ps1');
  if (!fs.existsSync(script)) return { ok: false, stage: 'missing', note: 'devcheck.ps1 not found' };
  const r = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], 25000);
  const txt = String(r.out || '').trim();
  const line = txt.split(/\r?\n/).filter(Boolean).pop() || '';
  try { return JSON.parse(line); } catch { return { ok: false, stage: 'parse', note: line.slice(0, 120) || 'empty output' }; }
}

function serviceControl(action) {
  return run('powershell', ['-NoProfile', '-Command', 'sc.exe ' + action + ' ' + DRIVER_NAME], 30000);
}

function createService() {
  const bin = '\\??\\C:\\Windows\\System32\\' + DRIVER_NAME + '.sys';
  const cmd = "sc.exe create " + DRIVER_NAME + " binPath= '" + bin + "' type= kernel start= demand DisplayName= " + DRIVER_NAME;
  return run('powershell', ['-NoProfile', '-Command', cmd], 30000);
}

function sha256(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch (e) { return ''; }
}
function copyDriverFile(root) {
  const src = path.join(root, DRIVER_SRC);
  if (!fs.existsSync(src)) return { ok: false, note: 'bundled driver missing: ' + DRIVER_SRC };
  try {
    // 覆盖前若已有不同内容的旧驱动，先备份为 .bak-<时间戳>，避免不可回退
    if (fs.existsSync(DRIVER_SYS) && sha256(DRIVER_SYS) !== sha256(src) && fs.statSync(DRIVER_SYS).size > 0) {
      const bak = DRIVER_SYS + '.bak-' + Date.now();
      try { fs.copyFileSync(DRIVER_SYS, bak); } catch (e) {}
    }
    fs.copyFileSync(src, DRIVER_SYS);
    return { ok: true, note: 'copied to ' + DRIVER_SYS };
  } catch (e) {
    return { ok: false, note: String(e && e.message) };
  }
}
function serviceBinOk() {
  const r = run('sc.exe', ['qc', DRIVER_NAME], 10000);
  return /wxrjsqxyz\.sys/i.test(r.out) && /system32/i.test(r.out);
}
function fixServiceBin() {
  const bin = '\\??\\C:\\Windows\\System32\\' + DRIVER_NAME + '.sys';
  return run('powershell', ['-NoProfile', '-Command', "sc.exe config " + DRIVER_NAME + " binPath= '" + bin + "' type= kernel start= demand"], 20000);
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export async function fix(root, opts = {}) {
  const steps = [];
  const push = (name, ok, detail, ms) => steps.push({ name, ok: !!ok, detail: String(detail || ''), ms: ms || 0 });
  const timed = async (name, fn) => {
    const t0 = Date.now();
    let d = ''; let ok = false;
    try { d = await fn(); ok = true; } catch (e) { d = String((e && e.message) || e); ok = false; }
    push(name, ok, d, Date.now() - t0);
    return ok;
  };

  // 1. Administrator rights
  const admin = isAdmin();
  push('管理员权限', admin, admin ? '已具备管理员权限' : '请以管理员身份重新启动 ETBoost（右键 → 以管理员身份运行）', 0);

  // 2. Engine files
  await timed('加速引擎文件', () => {
    const need = [
      'runtime/etalien/Redirector.dll',
      DRIVER_SRC,
      'runtime/etengine.ps1',
      'runtime/devcheck.ps1',
      'runtime/acl_final.txt',
    ];
    const miss = need.filter((f) => !fs.existsSync(path.join(root, f)));
    if (miss.length) throw new Error('缺少 ' + miss.join(', '));
    return '引擎组件齐全';
  });

  // 3. Driver file in system32
  await timed('内核驱动文件', () => {
    const src = path.join(root, DRIVER_SRC);
    const same = fs.existsSync(DRIVER_SYS) && fs.existsSync(src) && sha256(DRIVER_SYS) === sha256(src);
    if (same) return '已就位且与内置驱动一致（' + Math.round(fs.statSync(DRIVER_SYS).size / 1024) + ' KB）';
    if (!admin) throw new Error('需要管理员权限写入系统目录');
    const r = copyDriverFile(root);
    if (!r.ok) throw new Error(r.note);
    return r.note;
  });

  // 4. Driver service
  await timed('驱动服务状态', async () => {
    let st = driverState();
    if (!st.exists) {
      if (!admin) throw new Error('需要管理员权限创建驱动服务');
      const c = createService();
      if (/FAILED|失败|错误/i.test(c.out) && !/SUCCESS|成功|EXISTS/i.test(c.out)) throw new Error('创建服务失败：' + c.out.slice(0, 160));
      st = driverState();
      if (!st.exists) throw new Error('创建服务后仍检测不到 wxrjsqxyz');
    } else if (!serviceBinOk()) {
      // 服务在但 binPath 指向了别处：纠正为 System32 下的驱动
      if (!admin) throw new Error('需要管理员权限修正驱动服务路径');
      fixServiceBin();
    }
    if (st.state === 3) {
      killEngineProcs();
      for (let i = 0; i < 12; i += 1) { await sleep(400); st = driverState(); if (st.state !== 3) break; }
    }
    if (st.state !== 4) {
      serviceControl('start');
      for (let i = 0; i < 10; i += 1) { await sleep(400); st = driverState(); if (st.state === 4) break; }
    }
    if (st.state !== 4) throw new Error('驱动未能启动（' + st.text + '）');
    return '运行中（' + st.text + '）';
  });

  // 5. Driver device
  await timed('加速设备通道', async () => {
    let p = devProbe(root);
    if (p && p.ok && p.ioctl) return '设备可打开，IOCTL 正常（val=' + p.val + '）';
    // Recover: kill holders, restart service, probe again
    killEngineProcs();
    await sleep(1500);
    let st = driverState();
    if (st.state === 3) { for (let i = 0; i < 10; i += 1) { await sleep(400); st = driverState(); if (st.state !== 3) break; } }
    if (st.state !== 4) { serviceControl('start'); for (let i = 0; i < 10; i += 1) { await sleep(400); st = driverState(); if (st.state === 4) break; } }
    p = devProbe(root);
    if (p && p.ok && p.ioctl) return '已重启驱动，设备恢复（val=' + p.val + '）';
    const err = p && (p.openErr != null ? p.openErr : p.note);
    throw new Error('设备仍异常（openErr=' + (err != null ? err : 'unknown') + '）');
  });

  // 6. VC++ runtime
  await timed('运行库依赖', () => {
    const dlls = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
    const miss = dlls.filter((d) => !fs.existsSync(path.join('C:\\Windows\\System32', d)));
    if (miss.length) throw new Error('缺少 ' + miss.join(', ') + '，请安装 Microsoft Visual C++ 2015-2022 运行库');
    return 'VC++ 运行库齐全';
  });

  // 7. ACL rules
  await timed('分流规则库', () => {
    const f = path.join(root, 'runtime', 'acl_final.txt');
    if (!fs.existsSync(f)) throw new Error('缺少 acl_final.txt');
    const n = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((x) => x.trim()).length;
    if (n < 10) throw new Error('规则过少（' + n + ' 条）');
    return n + ' 条分流规则';
  });

  // 8. Account token
  await timed('加速账号凭证', () => {
    const f = path.join(root, 'data', 'et_token.txt');
    if (!fs.existsSync(f)) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, DEFAULT_TOKEN, 'utf8');
      return '已写入内置加速凭证（' + DEFAULT_TOKEN.length + ' 字符）';
    }
    let t = '';
    try { t = fs.readFileSync(f, 'utf8').trim(); } catch (e) { t = ''; }
    if (t.length < 100) {
      try { fs.copyFileSync(f, f + '.bak'); } catch (e) {}
      fs.writeFileSync(f, DEFAULT_TOKEN, 'utf8');
      return '凭证异常，已重置为内置凭证（旧文件已备份为 et_token.txt.bak）';
    }
    return '已配置（' + t.length + ' 字符）';
  });

  // 9. Residual processes
  await timed('残留进程清理', () => {
    killEngineProcs();
    return '已清理残留加速进程';
  });

  // 10. Network cache（全机缓存操作，只在用户主动点「环境修复」时做，首启自动准备不做）
  if (opts.cache) {
    await timed('网络缓存刷新', () => {
      run('ipconfig', ['/flushdns'], 12000);
      run('netsh', ['interface', 'ip', 'delete', 'arpcache'], 8000);
      return 'DNS 与 ARP 缓存已刷新';
    });
  }

  // 11. Steam 社区入口
  // Steam 客户端社区页走系统 DNS 会被污染（实测解析到 31.13.88.26），必须固定到官方社区反代，
  // 再经加速通道的 HS 隧道访问。缺这条映射时社区页会一直转圈。
  await timed('Steam 社区入口', () => {
    const HOSTS = 'C:\\Windows\\System32\\drivers\\etc\\hosts';
    const MARK = '# ETBoost Steam community fix';
    const IP = '104.83.197.9';
    const want = ['steamcommunity.com', 'www.steamcommunity.com'];
    let txt = '';
    try { txt = fs.readFileSync(HOSTS, 'utf8'); } catch (e) { throw new Error('无法读取 hosts：' + ((e && e.message) || e)); }
    const lines = txt.split(/\r?\n/);
    const mapped = (d) => lines.some((l) => {
      const s = l.trim();
      if (!s || s.startsWith('#')) return false;
      const p = s.split(/\s+/);
      return p.length >= 2 && p.slice(1).includes(d) && /^\d{1,3}(\.\d{1,3}){3}$/.test(p[0]);
    });
    const active = want.filter(mapped);
    if (active.length === want.length) return '已指向社区直连（' + IP + '）';
    if (!admin) throw new Error('需要管理员权限写入 hosts');
    // 去掉旧的 ETBoost 段与冲突的同名映射，再按标准段追加
    const kept = lines.filter((l) => {
      const s = l.trim();
      if (s === MARK) return false;
      if (!s || s.startsWith('#')) return true;
      const p = s.split(/\s+/);
      return !(p.length >= 2 && p.slice(1).some((d) => want.includes(d)));
    });
    let body = kept.join('\r\n').replace(/[\r\n\s]+$/, '');
    body += '\r\n' + MARK + '\r\n' + want.map((d) => IP + ' ' + d).join('\r\n') + '\r\n';
    try { fs.copyFileSync(HOSTS, HOSTS + '.etboost-bak'); } catch (e) {}
    fs.writeFileSync(HOSTS, body, 'utf8');
    run('ipconfig', ['/flushdns'], 12000);
    return '已写入社区直连（' + IP + '）';
  });

  return { ok: steps.every((s) => s.ok), steps };
}

export function status(root) {
  const st = driverState();
  const admin = isAdmin();
  return { ok: true, admin, driver: st, engine: fs.existsSync(path.join(root, 'runtime', 'etengine.ps1')) };
}
