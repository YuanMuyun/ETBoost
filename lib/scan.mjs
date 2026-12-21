import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { USERDATA, ROOT } from './et.mjs';
const INFO_CANDIDATES = [path.join(USERDATA, 'appinfo.json'), path.join(ROOT, 'data', 'appinfo.json')];
let _info = null;
function appInfo() {
  if (_info) return _info;
  _info = {};
  for (const f of INFO_CANDIDATES) {
    try { _info = JSON.parse(fs.readFileSync(f, 'utf8')); break; } catch {}
  }
  return _info;
}

// 已知游戏的进程/域名映射（按名称关键词匹配）
const KNOWN = [
  { re: /pubg|绝地求生/i, procs: ['TslGame.exe', 'TslGame_BE.exe', 'ExecPubg.exe', 'pubg.exe'], domains: ['pubg.com', 'steampowered.com'] },
  { re: /counter-strike|反恐精英/i, procs: ['cs2.exe'], domains: ['steampowered.com', 'valve.net'] },
  { re: /apex/i, procs: ['r5apex.exe', 'r5apex_dx12.exe'], domains: ['ea.com', 'easyanticheat.net'] },
  { re: /valorant|无畏契约/i, procs: ['VALORANT-Win64-Shipping.exe', 'RiotClientServices.exe'], domains: ['riotgames.com', 'riotcdn.net'] },
  { re: /naraka|永劫无间/i, procs: ['NarakaBladepoint.exe', 'NarakaBladepointSteam.exe'], domains: ['naraka.wanmei.com'] },
  { re: /genshin|原神/i, procs: ['GenshinImpact.exe', 'Yuanshen.exe'], domains: ['mihoyo.com', 'hoyoverse.com'] },
  { re: /star.?rail|星穹铁道/i, procs: ['StarRail.exe'], domains: ['hoyoverse.com'] },
  { re: /delta.?force|三角洲/i, procs: ['DeltaForceClient-Win64-Shipping.exe'], domains: ['playdeltaforce.com'] },
  { re: /war.?thunder|战争雷霆/i, procs: ['aces.exe'], domains: ['gaijin.net'] },
  { re: /dota/i, procs: ['dota2.exe'], domains: ['steampowered.com', 'valve.net'] },
  { re: /league of legends|英雄联盟/i, procs: ['League of Legends.exe', 'LeagueClient.exe'], domains: ['riotgames.com', 'qq.com'] },
  { re: /escape from tarkov|塔科夫/i, procs: ['EscapeFromTarkov.exe', 'BsgLauncher.exe'], domains: ['escapefromtarkov.com'] },
  { re: /call of duty|使命召唤/i, procs: ['cod.exe', 'ModernWarfare.exe', 'sp24-cod.exe'], domains: ['callofduty.com', 'activision.com'] },
  { re: /^rust$/i, procs: ['RustClient.exe'], domains: ['facepunch.com'] },
  { re: /grand theft auto|gta/i, procs: ['GTA5.exe', 'PlayGTAV.exe'], domains: ['rockstargames.com'] },
  { re: /final fantasy xiv|ffxiv/i, procs: ['ffxiv_dx11.exe', 'ffxiv.exe'], domains: ['square-enix.com'] },
  { re: /world of warcraft|魔兽世界/i, procs: ['Wow.exe', 'WowClassic.exe'], domains: ['blizzard.com'] },
  { re: /diablo/i, procs: ['Diablo IV.exe', 'Diablo IV Launcher.exe'], domains: ['blizzard.com'] },
  { re: /cyberpunk|赛博朋克/i, procs: ['Cyberpunk2077.exe'], domains: ['cdprojektred.com'] },
  { re: /elden ring|艾尔登法环/i, procs: ['eldenring.exe'], domains: ['fromsoftware.jp'] },
  { re: /destiny/i, procs: ['destiny2.exe'], domains: ['bungie.net'] },
  { re: /battlefield|战地/i, procs: ['bf2042.exe', 'Battlefield.exe'], domains: ['ea.com'] },
  { re: /the finals/i, procs: ['Discovery.exe', 'TheFinals.exe'], domains: ['embark-studios.com'] },
  { re: /marvel rivals|漫威争锋/i, procs: ['MarvelRivals.exe', 'Marvel-Win64-Shipping.exe'], domains: ['marvelrivals.com'] },
  { re: /arc raiders/i, procs: ['ArcRaiders.exe', 'PioneerGame.exe'], domains: ['embark-studios.com'] },
  { re: /wallpaper engine|壁纸引擎/i, procs: ['wallpaper64.exe', 'wallpaper32.exe', 'ui64.exe'], domains: ['steamcommunity.com', 'steampowered.com', 'steamstatic.com'] },
  { re: /^OBS Studio$/i, procs: ['obs64.exe'], domains: [] },
  { re: /^Blender$/i, procs: ['blender.exe'], domains: [] },
  { re: /^3DMark$/i, procs: ['3DMark.exe'], domains: [] },
  { re: /overwatch|守望先锋/i, procs: ['Overwatch.exe'], domains: ['blizzard.com'] },
  { re: /deadlock/i, procs: ['deadlock.exe'], domains: ['valvcorp.com', 'steampowered.com'] },
];

const SKIP_EXE = /(unins|uninstall|^setup|^install|vc_?redist|dxsetup|dxwebsetup|dotnet|crash|report|eac|easyanticheat|battleye|be_?service|unitycrashhandler|unittest|resourcecompiler|addoninstaller|Qt5|vcredist|python|^node\.exe|updater|patcher|^launcher\.exe|steamerrorreporter|touchup|UE4Prereq|dotnetfx)/i;

function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }
function exists(p) { try { return fs.existsSync(p); } catch { return false; } }

function vdfLibraries(root) {
  const out = new Set();
  const candidates = [
    path.join(root, 'steamapps', 'libraryfolders.vdf'),
    path.join(root, 'config', 'libraryfolders.vdf'),
  ];
  for (const f of candidates) {
    const t = readText(f);
    if (!t) continue;
    const re = /"path"\s+"([^"]+)"/g;
    let m;
    while ((m = re.exec(t))) out.add(m[1].replace(/\\\\/g, '\\'));
  }
  return [...out];
}

function findSteamRoots() {
  const roots = new Set();
  // 注册表优先（最快最准）
  const reg = (k, v) => {
    try {
      const t = execFileSync('reg', ['query', k, '/v', v], { encoding: 'utf8', windowsHide: true });
      const m = t.match(new RegExp(v + '\\s+REG_SZ\\s+(.+)'));
      if (m) roots.add(m[1].trim().replace(/\//g, '\\'));
    } catch {}
  };
  reg('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  reg('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath');
  reg('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath');
  const probe = [
    'C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam',
    'D:\\steam', 'D:\\Steam', 'E:\\steam', 'E:\\Steam',
    'D:\\SteamLibrary', 'E:\\SteamLibrary', 'C:\\SteamLibrary',
  ];
  for (let d = 67; d <= 90; d++) {
    const l = String.fromCharCode(d);
    probe.push(l + ':\\Steam', l + ':\\steam', l + ':\\SteamLibrary', l + ':\\Games\\Steam');
  }
  for (const p of probe) if (exists(path.join(p, 'steamapps'))) roots.add(p);
  return [...roots];
}

function biggestExes(dir, depth = 0, acc = []) {
  if (depth > 3 || acc.length > 260) return acc;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) {
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) { biggestExes(fp, depth + 1, acc); continue; }
    if (!/\.exe$/i.test(e.name)) continue;
    if (SKIP_EXE.test(e.name)) continue;
    try { acc.push({ name: e.name, size: fs.statSync(fp).size }); } catch {}
  }
  return acc;
}

function guessProcs(name, dir) {
  const k = KNOWN.find(x => x.re.test(name));
  if (k) {
    // 只要有一个进程文件真实存在就采信
    const hit = k.procs.filter(p => exists(path.join(dir, p)) || deepestHas(dir, p));
    if (hit.length) return { procs: hit, domains: k.domains };
  }
  const list = biggestExes(dir).sort((a, b) => b.size - a.size);
  const top = list.slice(0, 3).map(x => x.name);
  return { procs: top, domains: (k && k.domains) || [] };
}
function deepestHas(dir, file, depth = 0) {
  if (depth > 3) return false;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const e of ents) {
    if (!e.isDirectory()) { if (e.name.toLowerCase() === file.toLowerCase()) return true; continue; }
    if (deepestHas(path.join(dir, e.name), file, depth + 1)) return true;
  }
  return false;
}

export function scanSteam() {
  const games = [];
  const roots = findSteamRoots();
  const libs = new Set(roots);
  for (const r of roots) for (const l of vdfLibraries(r)) if (exists(path.join(l, 'steamapps'))) libs.add(l);
  for (const lib of libs) {
    const sa = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(sa).filter(f => /^appmanifest_\d+\.acf$/i.test(f)); } catch { continue; }
    for (const f of files) {
      const t = readText(path.join(sa, f));
      if (!t) continue;
      const appid = (t.match(/"appid"\s+"(\d+)"/) || [])[1];
      const name = (t.match(/"name"\s+"([^"]*)"/) || [])[1];
      const dirName = (t.match(/"installdir"\s+"([^"]*)"/) || [])[1];
      if (!appid || !name || !dirName) continue;
      const full = path.join(sa, 'common', dirName);
      if (!exists(full)) continue;
      // 跳过工具类
      // 只跳过纯运行时/依赖组件；应用类（壁纸引擎、OBS、Blender 等）保留，用户可能想加速它们
      if (/^(Proton|Steamworks|Steam Linux|SteamVR|Steam Controller|Steamworks SDK|Steam Linux Runtime|Steam Linux Runtime - |Gaming Services|Steam Link)/i.test(name)) continue;
      const g = guessProcs(name, full);
      const info = appInfo()[appid] || {};
      games.push({ id: 's' + appid, appid: +appid, name: info.name || name, nameEn: name, kind: info.type || 'game', source: 'Steam', dir: full, procs: g.procs, domains: g.domains });
    }
  }
  return games;
}

export function scanEpic() {
  const games = [];
  const PD = process.env.ProgramData || 'C:\\ProgramData';
  const files = [
    path.join(PD, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'),
    path.join(PD, 'Epic Games', 'UnrealEngineLauncher', 'LauncherInstalled.dat'),
  ];
  for (const f of files) {
    const t = readText(f);
    if (!t) continue;
    let j = null;
    try { j = JSON.parse(t); } catch { continue; }
    for (const it of (j.InstallationList || [])) {
      const dir = it.InstallLocation;
      if (!dir || !exists(dir)) continue;
      const name = (it.AppName || path.basename(dir)).replace(/_/g, ' ');
      const g = guessProcs(name, dir);
      games.push({ id: 'e' + Buffer.from(it.AppName || name).toString('hex').slice(0, 10), name, source: 'Epic', dir, procs: g.procs, domains: g.domains });
    }
    break;
  }
  return games;
}

function platformEntries() {
  const out = [];
  for (const r of findSteamRoots()) {
    const exe = path.join(r, 'steam.exe');
    if (!exists(exe)) continue;
    out.push({
      id: 'platform-steam',
      appid: 0,
      name: 'Steam 平台',
      nameEn: 'Steam',
      kind: 'platform',
      source: 'Steam',
      tag: '平台 · 商店 / 社区',
      dir: r,
      procs: ['steam.exe', 'steamwebhelper.exe'],
      domains: ['steampowered.com', 'steamcommunity.com', 'steamstatic.com', 'steamcontent.com', 'steamserver.net', 'steam-chat.com', 'steamusercontent.com', 'steamcdn-a.akamaihd.net'],
    });
    break;
  }
  return out;
}

export function scanAll() {
  const t0 = Date.now();
  const steam = scanSteam();
  const epic = scanEpic();
  const map = new Map();
  for (const g of [...steam, ...epic]) if (!map.has(g.name.toLowerCase())) map.set(g.name.toLowerCase(), g);
  const games = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  const platforms = platformEntries();
  return { games, platforms, stats: { steam: steam.length, epic: epic.length, total: games.length + platforms.length, ms: Date.now() - t0 } };
}
