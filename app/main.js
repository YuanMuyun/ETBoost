// ETBoost 桌面主进程
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

// 调试/自动化开关（生产默认关闭）：resources/data/debug.json 存在且含 cdp/a11y 时启用
let DBG = {};
try { DBG = JSON.parse(fs.readFileSync(path.join(process.resourcesPath, 'data', 'debug.json'), 'utf8')) || {}; } catch {}
if (DBG.cdp) app.commandLine.appendSwitch('remote-debugging-port', String(DBG.cdp));
if (DBG.a11y !== false && DBG.cdp) app.commandLine.appendSwitch('force-renderer-accessibility');

// Redirector 在 StartEngine/StopEngine 时会重置本机网络栈、并主动清理 NetworkService 进程；
// 把网络服务内嵌进主进程，既不会被它误杀，也不受网络栈瞬间重置影响。
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess');

const PORT = 17800;
const isPacked = app.isPackaged || fs.existsSync(path.join(process.resourcesPath, 'server.mjs'));
const RES = isPacked ? process.resourcesPath : path.resolve(__dirname, '..');
const SERVER = path.join(RES, 'server.mjs');
const ICON = isPacked ? path.join(RES, 'icon.png') : path.join(__dirname, 'renderer', 'icon.png');

let win = null, tray = null, srv = null, quitting = false, floatWin = null;
const APP_DIR = path.join(__dirname);

function openFloat() {
  if (floatWin && !floatWin.isDestroyed()) return floatWin;
  const wa = screen.getPrimaryDisplay().workAreaSize;
  floatWin = new BrowserWindow({
    width: 176, height: 62, x: wa.width - 200, y: wa.height - 110,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, focusable: true,
    webPreferences: { preload: path.join(APP_DIR, 'preload-float.js'), contextIsolation: true, nodeIntegration: false },
  });
  floatWin.setAlwaysOnTop(true, 'screen-saver');
  floatWin.setVisibleOnAllWorkspaces(true);
  floatWin.loadFile(path.join(APP_DIR, 'renderer', 'float.html'));
  floatWin.on('closed', () => { floatWin = null; });
  return floatWin;
}
function closeFloat() {
  if (floatWin && !floatWin.isDestroyed()) floatWin.close();
  floatWin = null;
}
const userData = app.getPath('userData');
fs.mkdirSync(userData, { recursive: true });
const CFG = path.join(userData, 'prefs.json');
const defaults = { closeToTray: true, autoStart: false, autoLaunchGame: true, scope: 'game', node: 'warp', killConflicts: true };
function prefs() { try { return Object.assign({}, defaults, JSON.parse(fs.readFileSync(CFG, 'utf8'))); } catch { return { ...defaults }; } }
function savePrefs(p) { fs.writeFileSync(CFG, JSON.stringify({ ...prefs(), ...p }, null, 2), 'utf8'); }

function waitPort(port, ms = 15000) {
  const t0 = Date.now();
  return new Promise(resolve => {
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/state', timeout: 1500 }, r => { r.resume(); resolve(true); });
      req.on('error', () => { if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 300); });
      req.on('timeout', () => { req.destroy(); if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 300); });
    };
    tick();
  });
}
function startServer() {
  if (srv) return;
  const env = Object.assign({}, process.env, {
    ELECTRON_RUN_AS_NODE: '1',
    ETBOOST_ROOT: RES,
    ETBOOST_PORT: String(PORT),
    ETBOOST_USERDATA: userData,
  });
  srv = spawn(process.execPath, [SERVER], { cwd: RES, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // GUI 进程没有控制台，stdout 会丢；落 boot.log 才能事后定位服务端崩溃
  srv.stdout.on('data', d => { try { blog('srv ' + String(d).trim()); } catch {} });
  srv.stderr.on('data', d => { try { blog('srvERR ' + String(d).trim()); } catch {} });
  srv.on('exit', () => { srv = null; if (!quitting) setTimeout(() => { if (!quitting) startServer(); }, 1500); });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 780, minWidth: 1000, minHeight: 680,
    frame: false, backgroundColor: '#08080e', show: false, title: 'ETBoost 加速器',
    icon: fs.existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });
  win.on('close', e => { if (!quitting && prefs().closeToTray) { e.preventDefault(); win.hide(); } });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('maximize', () => win.webContents.send('win:state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('win:state', { maximized: false }));
}
function buildTray() {
  let img;
  try { img = nativeImage.createFromPath(ICON).resize({ width: 20, height: 20 }); } catch { img = nativeImage.createEmpty(); }
  tray = new Tray(img);
  tray.setToolTip('ETBoost 加速器');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开主界面', click: () => { if (win) { win.show(); win.focus(); } } },
    { type: 'separator' },
    { label: '停止加速', click: () => { if (win) win.webContents.send('cmd:stop'); } },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { if (!win) return; if (win.isVisible() && !win.isMinimized()) win.hide(); else { win.show(); win.focus(); } });
}

ipcMain.handle('win:minimize', () => win && win.minimize());
ipcMain.handle('win:maximize', () => { if (!win) return; win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.handle('win:close', () => { if (prefs().closeToTray) { win && win.hide(); } else { quitting = true; app.quit(); } });
ipcMain.handle('app:prefs', () => prefs());
ipcMain.handle('app:savePrefs', (_e, p) => { savePrefs(p); return prefs(); });
ipcMain.handle('app:autoStart', (_e, on) => {
  app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: ['--hidden'] });
  savePrefs({ autoStart: !!on });
  // 提升权限进程里 getLoginItemSettings().openAtLogin 读不到刚写/删的 HKCU 项，
  // 会恒返回 false，导致界面开关永远不亮、再点一次又被当成「开启」。按意图值回传。
  return !!on;
});
ipcMain.handle('app:openExternal', (_e, u) => shell.openExternal(u));
// 内嵌登录窗：Steam OpenID 等第三方授权在本窗口完成，成功后自动关闭并通知界面
let authWin = null;
function openAuthWindow(url) {
  if (authWin && !authWin.isDestroyed()) { authWin.loadURL(url); authWin.focus(); return authWin; }
  authWin = new BrowserWindow({
    width: 640, height: 780, parent: win || undefined, title: '登录', autoHideMenuBar: true,
    backgroundColor: '#0b0b14',
    webPreferences: { partition: 'persist:auth', contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  authWin.loadURL(url);
  const hit = u => /\/api\/steam\/openid\/callback/.test(String(u || ''));
  const done = () => {
    setTimeout(() => {
      try { if (win && !win.isDestroyed()) win.webContents.send('auth:done', 'steam'); } catch {}
      try { if (authWin && !authWin.isDestroyed()) authWin.close(); } catch {}
    }, 1400);
  };
  authWin.webContents.on('did-navigate', (_e, u) => { if (hit(u)) done(); });
  authWin.webContents.on('did-navigate-in-page', (_e, u) => { if (hit(u)) done(); });
  authWin.on('closed', () => { authWin = null; });
  return authWin;
}
// 内嵌登录窗：先确保内置代理通道就绪，再给该窗口的 session 设置代理（Steam 官网在国内需代理才能访问）
async function ensureAuthProxy(url) {
  const ses = require('electron').session.fromPartition('persist:auth');
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + '/api/browse/proxy', { method: 'POST' }).then(x => x.json());
    if (r && r.ok && r.port) {
      await ses.setProxy({ proxyRules: 'http=127.0.0.1:' + r.port + ';https=127.0.0.1:' + r.port });
      return { ok: true, port: r.port };
    }
    await ses.setProxy({ mode: 'direct' });
    return { ok: false, error: (r && r.error) || '代理通道未就绪' };
  } catch (e) {
    try { await ses.setProxy({ mode: 'direct' }); } catch {}
    return { ok: false, error: String(e && e.message || e) };
  }
}
ipcMain.handle('app:authWindow', async (_e, u) => {
  // 优先在软件内完成登录；若内嵌窗口连续加载失败，自动改用系统默认浏览器兜底
  try {
    const px = await ensureAuthProxy(u);
    const w = openAuthWindow(u);
    let fails = 0, switched = false;
    const onFail = (_ev, code) => {
      if (code === -3) return;           // ERR_ABORTED：多为页面重定向，忽略
      if (switched || ++fails < 2) return;
      switched = true;
      try { w.webContents.removeListener('did-fail-load', onFail); } catch {}
      try { shell.openExternal(u); } catch {}
      try { if (!w.isDestroyed()) w.close(); } catch {}
    };
    try { w.webContents.removeAllListeners('did-fail-load'); w.webContents.on('did-fail-load', onFail); } catch {}
    return { ok: true, proxy: !!(px && px.ok), proxyError: px && px.ok ? '' : (px && px.error) || '' };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('app:toggleFloat', () => {
  if (floatWin && !floatWin.isDestroyed()) { closeFloat(); return { on: false }; }
  openFloat();
  return { on: true };
});
ipcMain.handle('app:floatState', () => ({ on: !!(floatWin && !floatWin.isDestroyed()) }));
ipcMain.on('float:close', () => closeFloat());
ipcMain.handle('app:launchGame', async (_e, g) => {
  try {
    if (!g) return { ok: false, error: 'no game' };
    if (g.appid) {
      await shell.openExternal('steam://rungameid/' + g.appid);
      return { ok: true, via: 'steam' };
    }
    const exe = g.exe || (g.dir && g.procs && g.procs[0] ? path.join(g.dir, g.procs[0]) : '');
    if (exe && fs.existsSync(exe)) {
      const p = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore', windowsHide: false });
      p.unref();
      return { ok: true, via: 'exe', exe };
    }
    return { ok: false, error: '未找到游戏启动文件' };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('app:openDir', () => shell.openPath(path.dirname(process.execPath)));
ipcMain.handle('app:version', () => ({ app: app.getVersion(), electron: process.versions.electron, node: process.versions.node, packed: isPacked, res: RES }));
ipcMain.handle('app:quit', () => { quitting = true; app.quit(); });
ipcMain.handle('app:admin', () => { try { execFileSync('net', ['session'], { stdio: 'ignore', timeout: 4000, windowsHide: true }); return true; } catch { return false; } });
// 一键修复里的「提权」：以管理员身份重启本程序（UAC 弹窗由系统接管）
ipcMain.handle('app:relaunchAdmin', async () => {
  if (amAdmin()) return { ok: true, already: true };
  try {
    const pass = process.argv.slice(2).filter(a => a !== '--elevated');
    // 用 VBS + ShellExecute("runas") 提权：不依赖 PowerShell 执行策略，参数无需转义，任何电脑都一样
    const os = require('node:os');
    const vbs = path.join(os.tmpdir(), 'etboost-elevate.vbs');
    const esc = s => String(s).replace(/"/g, '""');
    const argStr = ['--elevated'].concat(pass).map(a => (/\s/.test(a) ? '"' + esc(a) + '"' : esc(a))).join(' ');
    fs.writeFileSync(vbs, 'Set sh = CreateObject("Shell.Application")\r\nsh.ShellExecute "' + esc(process.execPath) + '", "' + argStr + '", "", "runas", 1\r\n', 'utf8');
    blog('relaunchAdmin vbs=' + vbs + ' arg=' + argStr);
    spawn('wscript.exe', [vbs], { windowsHide: true, stdio: 'ignore', detached: true }).unref();
    // 主动释放单实例锁，避免提权后的新实例被旧实例挡住直接退出
    try { app.releaseSingleInstanceLock(); } catch {}
    setTimeout(() => { try { quitting = true; app.quit(); } catch {} }, 800);
    return { ok: true, relaunching: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

function amAdmin() { if (process.platform !== 'win32') return true; try { execFileSync('net', ['session'], { stdio: 'ignore', timeout: 4000, windowsHide: true }); return true; } catch { return false; } }
// 启动日志落在用户数据目录，便于售后排查（不写死任何本机路径）
const BOOT_LOG = (() => { try { const d = path.join(app.getPath('userData'), 'log'); fs.mkdirSync(d, { recursive: true }); return path.join(d, 'boot.log'); } catch { return path.join(require('node:os').tmpdir(), 'etboost-boot.log'); } })();
function blog(m) { try { fs.appendFileSync(BOOT_LOG, new Date().toISOString() + ' ' + m + '\n'); } catch {} }
blog('boot argv=' + JSON.stringify(process.argv) + ' admin=' + amAdmin() + ' noele=' + process.env.ETBOOST_NOELEVATE);
// TUN 虚拟网卡需要管理员：非管理员时自我提升
if (process.platform === 'win32' && !process.argv.includes('--elevated') && !process.argv.includes('--no-elevate') && process.env.ETBOOST_NOELEVATE !== '1' && !amAdmin()) {
  blog('elevating');
  const pass = process.argv.slice(2).filter(a => a !== '--elevated');
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  const ps = 'Start-Process -FilePath ' + q(process.execPath) + ' -ArgumentList @(' + ['--elevated'].concat(pass).map(q).join(',') + ') -Verb RunAs';
  try { spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, stdio: 'ignore', detached: true }).unref(); } catch {}
  app.quit();
} else {
  blog('entered else');
  const lock = app.requestSingleInstanceLock();
  blog('lock=' + lock);
  if (!lock) app.quit();
  else {
    app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
    app.whenReady().then(async () => {
      blog('ready');
      app.setAppUserModelId('com.etboost.desktop');
      // 启用 Chromium 无障碍树，使 Windows UIA 能读到界面控件（自动化/读屏兼容）
      try { app.setAccessibilitySupportEnabled(true); } catch {}
      startServer();
      blog('server started');
      await waitPort(PORT);
      blog('port ok');
      createWindow();
      blog('window created');
      buildTray();
      if (prefs().autoStart) app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: ['--hidden'] });
      startUiBridge();
      blog('ui bridge ok');
    });
  }
  app.on('window-all-closed', () => { if (!prefs().closeToTray) app.quit(); });
  app.on('before-quit', () => {
    quitting = true;
    try {
      if (srv && srv.pid) {
        // 杀掉 server 及其子进程（sing-box 等），避免退出后残留
        if (process.platform === 'win32') spawn('taskkill', ['/PID', String(srv.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else srv.kill('SIGTERM');
      }
    } catch {}
  });
  app.on('activate', () => { if (win) win.show(); });
}

// 调试/自动化桥：resources/data/debug.json 含 {"ui": 端口} 时启用，仅监听本机回环
function startUiBridge() {
  if (!DBG || !DBG.ui) return;
  const s = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== '/eval') { res.writeHead(404); return res.end('no'); }
    const code = u.searchParams.get('code') || '';
    try {
      const r = await win.webContents.executeJavaScript('(async()=>{' + code + '})()', true);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, v: r === undefined ? null : r }));
    } catch (e) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, e: String(e && e.message || e) }));
    }
  });
  s.listen(DBG.ui, '127.0.0.1', () => console.log('[ui-bridge] ' + DBG.ui));
}
