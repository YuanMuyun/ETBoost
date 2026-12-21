import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexec = promisify(execFile);

// ── 运行时可移植路径 ──
// 开发：脚本在 <项目>/lib/  → ROOT = 项目根
// 打包：ETBOOST_ROOT = process.resourcesPath
const LIBDIR   = import.meta.dirname;
export const ROOT      = process.env.ETBOOST_ROOT || path.join(LIBDIR, '..');
export const RUNTIME   = path.join(ROOT, 'runtime');
export const USERDATA  = process.env.ETBOOST_USERDATA || path.join(ROOT, 'data');

// 自身可执行文件：打包后是 ETBoost.exe（用 ELECTRON_RUN_AS_NODE=1 变 node）
export const NODE_EXE  = process.execPath;

// 外星仔客户端：优先内置副本，其次常见安装位置（仅用于提示/唤起客户端，加速通道本身走内核驱动）
const CLIENT_CANDIDATES = [
  path.join(RUNTIME, 'etalien', 'etalien.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'ETAlien Booster', 'etalien.exe'),
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'ETAlien Booster', 'etalien.exe'),
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'ETAlien Booster', 'etalien.exe'),
];
export function clientExe() {
  for (const p of CLIENT_CANDIDATES) { try { if (p && fs.existsSync(p)) return p; } catch {} }
  return '';
}
/* 仅统计「用户自己装的」客户端（排除内置副本），用于界面上是否需要显示兼容通道选项 */
const EXTERNAL_CANDIDATES = CLIENT_CANDIDATES.slice(1);
export function externalClient() {
  for (const p of EXTERNAL_CANDIDATES) { try { if (p && fs.existsSync(p)) return p; } catch {} }
  return '';
}
export const ET_TMP = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Temp', 'etalien');

async function sh(cmd, args, ms = 6000) {
  try { const { stdout } = await pexec(cmd, args, { timeout: ms, windowsHide: true, encoding: 'utf8', maxBuffer: 8 << 20 }); return stdout || ''; }
  catch (e) { return (e && e.stdout) || ''; }
}

export async function clientPids() {
  const out = await sh('tasklist', ['/FI', 'IMAGENAME eq etalien.exe', '/FO', 'CSV', '/NH']);
  const ids = [];
  for (const line of out.split(/\r?\n/)) { const m = line.match(/^"etalien\.exe","(\d+)"/i); if (m) ids.push(parseInt(m[1], 10)); }
  return ids;
}

export async function launchClient() {
  const pids = await clientPids();
  if (pids.length) return { ok: true, already: true, pids };
  const exe = clientExe();
  if (!exe) return { ok: false, error: '未找到 etalien.exe' };
  const p = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe) });
  p.unref();
  return { ok: true, already: false, pid: p.pid };
}

// 唤起加速器窗口：已运行也再启动一次，客户端单实例会把主窗口显示出来
export async function showClient() {
  const exe = clientExe();
  if (!exe) return { ok: false, error: '未找到 etalien.exe' };
  const pids = await clientPids();
  let before = 0;
  try { before = (await clientPids()).length; } catch {}
  try {
    const p = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false, cwd: path.dirname(exe) });
    p.unref();
  } catch (e) { return { ok: false, error: '启动 etalien.exe 失败：' + String((e && e.message) || e) }; }
  await new Promise(r => setTimeout(r, 1500));
  let after = 0;
  try { after = (await clientPids()).length; } catch {}
  if (after === 0 && before === 0) return { ok: false, error: 'etalien.exe 启动后未检测到进程（可能被安全软件拦截）', exe, pids };
  return { ok: true, already: pids.length > 0, exe, pids: (await clientPids()) };
}

export async function stopClient() {
  const pids = await clientPids();
  for (const id of pids) { try { await sh('taskkill', ['/F', '/PID', String(id)], 8000); } catch {} }
  return { ok: true, killed: pids };
}

// /api/et：仅返回客户端/加速引擎的当前状态（旧 MITM 网关方案已废弃）
export async function fullStatus() {
  const cli = await clientPids();
  return { client: cli.length > 0, clientPids: cli };
}
