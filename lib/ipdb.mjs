// 游戏 IP 段库：内置种子网段 + 运行时自动学习
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.ETBOOST_USERDATA || path.join(DIR, '..', 'data');
const DB = path.join(DATA, 'ipdb.json');

// 内置种子：公开发布的游戏服务器网段（社区整理，宁多勿少，宽的放前面由学习库细化）
const SEED = {
  pubg: ['52.80.0.0/16', '43.198.0.0/16', '13.124.0.0/16', '3.34.0.0/16'],
  cs2: ['155.133.0.0/16', '162.254.192.0/18', '185.25.180.0/22', '205.196.0.0/16', '146.66.0.0/16'],
  dota2: ['155.133.0.0/16', '162.254.192.0/18', '185.25.180.0/22', '205.196.0.0/16', '146.66.0.0/16'],
  apex: ['159.153.0.0/16', '194.255.192.0/18', '52.0.0.0/8'],
  valorant: ['104.160.128.0/17', '162.249.64.0/18', '185.40.64.0/22', '192.64.0.0/16'],
  lol: ['104.160.128.0/17', '162.249.64.0/18', '185.40.64.0/22'],
  naraka: ['119.3.0.0/16', '121.36.0.0/16'],
  genshin: ['47.74.0.0/16', '8.209.0.0/16'],
  starrail: ['47.74.0.0/16', '8.209.0.0/16'],
  delta: ['129.226.0.0/16', '43.156.0.0/16'],
  warthunder: ['91.228.0.0/16', '195.82.146.0/23'],
  tarkov: ['92.223.0.0/16', '144.76.0.0/16'],
  cod: ['185.34.106.0/23', '172.107.0.0/16', '159.153.0.0/16'],
  rust: ['198.22.0.0/16', '198.22.30.0/24'],
  gta5: ['199.106.0.0/16', '192.81.240.0/20', '185.56.0.0/16'],
  ff14: ['124.150.0.0/16', '202.67.0.0/16', '153.254.0.0/16'],
  wow: ['12.129.0.0/16', '37.244.0.0/16', '5.42.0.0/16'],
  diablo4: ['12.129.0.0/16', '37.244.0.0/16'],
  steam: ['23.32.0.0/11', '155.133.0.0/16', '162.254.192.0/18'],
};

function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function writeJson(f, v) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2), 'utf8'); } catch {} }

// learn[key] = { "1.2.3.0/24": hitCount }
export function loadLearn() { return readJson(DB, { version: 1, learn: {} }); }

function cidr24(ip) {
  const p = String(ip).split('.');
  if (p.length !== 4) return null;
  const n = p.map(x => parseInt(x, 10));
  if (n.some(v => !Number.isFinite(v) || v < 0 || v > 255)) return null;
  return n[0] + '.' + n[1] + '.' + n[2] + '.0/24';
}

/** 学习：把游戏实际连到的公网 IP 归一成 /24 累加计数 */
export function learn(gameId, ips) {
  if (!gameId || !Array.isArray(ips) || !ips.length) return { added: 0 };
  const db = loadLearn();
  const k = String(gameId);
  db.learn[k] = db.learn[k] || {};
  let added = 0;
  for (const ip of ips) {
    if (/^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|0\.|255\.)/.test(String(ip))) continue;
    const c = cidr24(ip);
    if (!c) continue;
    if (!db.learn[k][c]) added++;
    db.learn[k][c] = (db.learn[k][c] || 0) + 1;
  }
  // 每个游戏最多留 300 条，按命中数裁掉长尾
  const ent = Object.entries(db.learn[k]).sort((a, b) => b[1] - a[1]).slice(0, 300);
  db.learn[k] = Object.fromEntries(ent);
  writeJson(DB, db);
  return { added, total: ent.length };
}

/** 取某游戏要套现的 IP 段：种子 + 学习库（命中≥1 的全要），去重，最多 400 条 */
export function forGame(gameId) {
  const seed = SEED[String(gameId)] || [];
  const db = loadLearn();
  const learned = Object.keys((db.learn || {})[String(gameId)] || {});
  const all = [...new Set([...seed, ...learned])];
  return all.slice(0, 400);
}

/** 全部游戏的摘要（给前端展示） */
export function summary() {
  const db = loadLearn();
  const out = {};
  for (const [id, list] of Object.entries(SEED)) out[id] = { seed: list.length, learned: Object.keys((db.learn || {})[id] || {}).length };
  for (const [id, m] of Object.entries(db.learn || {})) {
    if (!out[id]) out[id] = { seed: 0, learned: 0 };
    out[id].learned = Object.keys(m).length;
  }
  return out;
}

export function clear(gameId) {
  const db = loadLearn();
  if (gameId) delete (db.learn || {})[String(gameId)];
  else db.learn = {};
  writeJson(DB, db);
  return { ok: true };
}
