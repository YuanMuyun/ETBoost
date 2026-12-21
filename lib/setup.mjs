import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { RUNTIME, clientExe, externalClient } from './et.mjs';

const pexec = promisify(execFile);
async function sh(cmd, args, ms = 15000) {
  try { const { stdout } = await pexec(cmd, args, { timeout: ms, windowsHide: true, encoding: 'utf8', maxBuffer: 8 << 20 }); return stdout || ''; }
  catch (e) { return (e && e.stdout) || ''; }
}

export async function isAdmin() {
  const out = await sh('net', ['session']);
  return !/发生系统错误|Access is denied|拒绝访问/.test(out) && out.trim().length > 0;
}

// 旧 MITM 网关方案（写 hosts / 装根证书）已废弃并移除：加速只走内核驱动 wxrjsqxyz + Redirector.dll，
// 不再改写系统 hosts，也不再往「受信任的根证书颁发机构」装任何证书。

export function steamPath() {
  const fromReg = () => {
    for (const key of ['HKCU\\Software\\Valve\\Steam']) {
      for (const val of ['SteamPath', 'SteamExe']) {
        try {
          const out = execFileSync('reg', ['query', key, '/v', val], { encoding: 'utf8', timeout: 8000, windowsHide: true });
          const m = out.match(/REG_SZ\s+(.+)$/m);
          if (m) {
            let p = m[1].trim();
            if (val === 'SteamExe') p = path.dirname(p);
            if (p) return p.replace(/\//g, '\\');
          }
        } catch {}
      }
    }
    return '';
  };
  const cands = [
    fromReg(),
    path.join(process.env.PROGRAMFILES || '', 'Steam'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Steam'),
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    'D:\\steam', 'D:\\Steam', 'E:\\steam', 'E:\\Steam',
  ];
  for (const r of cands) {
    if (!r) continue;
    try { if (fs.existsSync(path.join(r, 'steam.exe'))) return r; } catch {}
  }
  return '';
}

export function steamLogged() {
  const dir = steamPath();
  if (!dir) return { ok: false };
  const vdf = path.join(dir, 'config', 'loginusers.vdf');
  try {
    if (fs.existsSync(vdf) && fs.readFileSync(vdf, 'utf8').includes('"AccountName"')) return { ok: true, dir };
  } catch {}
  return { ok: false, dir };
}

const ENGINE_BIN = path.join(RUNTIME, '..', 'bin', 'sing-box.exe');
export async function status() {
  const admin = await isAdmin();
  const client = clientExe();
  const clientExt = externalClient();
  const engine = fs.existsSync(ENGINE_BIN);
  // 内置引擎(sing-box 备用) + 管理员权限才算就绪；外星仔通道走内核驱动，不需要 hosts / 根证书
  return { admin, client: !!client, clientPath: client, clientExternal: !!clientExt, clientExternalPath: clientExt, engine, needsSetup: !admin || !engine };
}

export async function ensureAll() {
  const admin = await isAdmin();
  const log = [];
  if (!admin) return { ok: false, error: '需要管理员权限', log };
  const eng = fs.existsSync(ENGINE_BIN);
  log.push('engine: ' + (eng ? 'ok' : 'missing'));
  const cl = clientExe();
  log.push('client: ' + (cl || 'missing'));
  // 外星仔通道由内核驱动 wxrjsqxyz + Redirector.dll 接管，不再安装根证书、不再改写 hosts（MITM 方案已废弃）
  const dll = path.join(RUNTIME, 'etalien', 'Redirector.dll');
  const ps = path.join(RUNTIME, 'etengine.ps1');
  const ok = fs.existsSync(dll) && fs.existsSync(ps);
  log.push('etalien: ' + (ok ? 'ok' : 'missing'));
  return { ok, log };
}
