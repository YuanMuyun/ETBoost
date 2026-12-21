// Steam 集成：本地读 SteamID + Web API 拉游戏库
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Steam 安装根目录探测：注册表优先，再扫常见位置与所有盘符
function steamRoots() {
  const out = new Set();
  const reg = (k, v) => {
    try {
      const t = execFileSync('reg', ['query', k, '/v', v], { encoding: 'utf8', windowsHide: true });
      const m = t.match(new RegExp(v + '\\s+REG_SZ\\s+(.+)'));
      if (m) out.add(m[1].trim().replace(/\//g, '\\'));
    } catch {}
  };
  reg('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  reg('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath');
  reg('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath');
  const common = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  for (const c of common) out.add(c);
  for (let d = 67; d <= 90; d++) {
    const l = String.fromCharCode(d);
    for (const s of ['\\Steam', '\\steam', '\\SteamLibrary', '\\Games\\Steam']) out.add(l + ':' + s);
  }
  return [...out];
}

function vdfCandidates() {
  const list = [];
  for (const r of steamRoots()) list.push(path.join(r, 'config', 'loginusers.vdf'));
  const ad = process.env.APPDATA;
  if (ad) list.push(path.join(ad, '..', 'Local', 'Steam', 'config', 'loginusers.vdf'));
  return list;
}

export function readSteamUser() {
  for (const p of vdfCandidates()) {
    try {
      if (!fs.existsSync(p)) continue;
      const t = fs.readFileSync(p, 'utf8');
      const m = t.match(/"(7656\d{13})"\s*\{([\s\S]*?)\}/);
      if (!m) continue;
      const steamid = m[1];
      const persona = (m[2].match(/"PersonaName"\s*"([^"]*)"/) || [])[1] || '';
      const account = (m[2].match(/"AccountName"\s*"([^"]*)"/) || [])[1] || '';
      return { ok: true, steamid, persona, account, vdf: p };
    } catch {}
  }
  return { ok: false };
}

const STORE = 'https://store.steampowered.com/api/appdetails?appids=';
export async function appDetails(appid) {
  try {
    const r = await fetch(STORE + appid + '&l=schinese&filters=basic', { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'Mozilla/5.0 etboost' } });
    const j = await r.json();
    const d = j && j[appid] && j[appid].data;
    if (!d) return null;
    return { name: d.name, header: d.header_image, capsule: d.capsule_image, type: d.type, isFree: d.is_free };
  } catch { return null; }
}

export async function fetchOwned(key, steamid) {
  const u = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=' + encodeURIComponent(key) +
    '&steamid=' + encodeURIComponent(steamid) + '&include_appinfo=1&include_played_free_games=1&format=json';
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const g = j && j.response && j.response.games;
    if (!Array.isArray(g)) return { ok: false, error: (j && j.response && j.response.error) || '接口未返回游戏列表（请确认 API Key 与隐私设置）' };
    return { ok: true, count: j.response.game_count || g.length, games: g };
  } catch (e) { return { ok: false, error: e.message }; }
}

export async function fetchPlayer(key, steamid) {
  const u = 'https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=' + encodeURIComponent(key) + '&steamids=' + encodeURIComponent(steamid);
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    const p = j && j.response && j.response.players && j.response.players[0];
    return p ? { ok: true, persona: p.personaname, avatar: p.avatarfull, profile: p.profileurl } : { ok: false };
  } catch (e) { return { ok: false, error: e.message }; }
}

export function storeConfig(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

export function writeConfig(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
    return true;
  } catch { return false; }
}