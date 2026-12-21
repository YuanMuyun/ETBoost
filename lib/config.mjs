// sing-box 配置生成
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.ETBOOST_USERDATA || path.join(DIR, '..', 'data');

// WARP 注册信息缓存（data/warp.json 由 update-warp 流程写入）
let WARP_CACHE = null;
export function loadWarp() {
  if (WARP_CACHE) return WARP_CACHE;
  try {
    const w = JSON.parse(fs.readFileSync(path.join(DATA, 'warp.json'), 'utf8'));
    let reserved = [0, 0, 0];
    if (w.client_id) {
      try {
        const raw = Buffer.from(String(w.client_id), 'base64');
        reserved = [raw[0] || 0, raw[1] || 0, raw[2] || 0];
      } catch (e) {}
    }
    const host = String(w.endpoint || '162.159.192.1:2408').split(':')[0] || '162.159.192.1';
    WARP_CACHE = {
      private_key: w.private_key,
      address: [String(w.address || '172.16.0.2').replace(/\/32$/, '') + '/32'],
      peer_ip: host,
      peer_port: 500,
      public_key: w.peer_public_key,
      reserved,
    };
  } catch (e) { WARP_CACHE = null; }
  return WARP_CACHE;
}

export function detectIface() {
  const ifs = os.networkInterfaces();
  const cands = [];
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const isTun = /etboost|sing|wintun|^tun/i.test(name);
      cands.push({ name, isTun });
    }
  }
  const good = cands.filter(c => !c.isTun);
  return (good[0] || cands[0] || {}).name || null;
}

export function warpEndpoint(iface, w) {
  const ww = Object.assign({}, loadWarp() || {}, w || {});
  let addr = ww.address && ww.address.length ? ww.address : ['172.16.0.2/32'];
  if (typeof addr === 'string') addr = [addr];
  const ep = {
    type: 'wireguard', tag: 'warp', system: false,
    address: addr,
    private_key: ww.private_key || '2JPFMfz8caMwMViupoPNjz5cN3ALNff3CaOUQtB1tVY=',
    mtu: 1280,
    peers: [{
      address: ww.peer_ip || '162.159.192.1', port: ww.peer_port || 500,
      public_key: ww.public_key || 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
      allowed_ips: ['0.0.0.0/0'],
      persistent_keepalive_interval: 25, reserved: ww.reserved || [0, 0, 0],
    }],
  };
  if (iface) ep.bind_interface = iface;
  return ep;
}

export function buildConfig({ mode = 'tun', scope = 'game', procs = [], domains = [], cidrs = [], node = null, iface = null, warp = null, logLevel = 'info', logFile = null, socksPort = 17801 }) {
  const ep = [], ob = [];
  let tag = 'warp';
  if (node && node.type) { ob.push({ ...node, tag: 'proxy' }); tag = 'proxy'; }
  else ep.push(warpEndpoint(iface || detectIface(), warp));
  ob.push({ type: 'direct', tag: 'direct' }, { type: 'block', tag: 'block' });

  const inbounds = [];
  if (mode === 'tun') inbounds.push({ type: 'tun', tag: 'tun-in', address: ['172.19.0.1/30'], mtu: 1280, auto_route: true, strict_route: true, stack: 'system' });
  inbounds.push({ type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: socksPort });

  const rules = [{ ip_is_private: true, outbound: 'direct' }];
  const plist = [...new Set(procs.map(p => String(p).toLowerCase()).filter(Boolean))];
  const dlist = [...new Set(domains.map(d => String(d).toLowerCase()).filter(Boolean))];
  // 游戏服务器 IP 段最精确，放最前：只把对局流量送进隧道，其余直连，减少绕路与带宽占用
  const clist = [...new Set((cidrs || []).map(String).filter(x => /\d+\.\d+\.\d+\.\d+\/\d+/.test(x)))];
  if (clist.length) rules.push({ ip_cidr: clist, outbound: tag });
  if (plist.length) rules.push({ process_name: plist, outbound: tag });
  if (dlist.length) rules.push({ domain_suffix: dlist, outbound: tag });

  const final = scope === 'global' ? tag : 'direct';
  const dnsServers = scope === 'global'
    ? [{ type: 'https', tag: 'remote', server: '1.1.1.1', detour: tag }, { type: 'udp', tag: 'local', server: '223.5.5.5' }]
    : [{ type: 'udp', tag: 'local', server: '223.5.5.5' }];

  return {
    log: Object.assign({ level: logLevel, timestamp: true }, logFile ? { output: logFile } : {}),
    dns: { servers: dnsServers, rules: [], final: 'local', strategy: 'prefer_ipv4' },
    inbounds, endpoints: ep, outbounds: ob,
    route: { rules, final, auto_detect_interface: true, default_domain_resolver: { server: 'local' } },
    // 控制接口：供界面读取真实连接数与上下行流量（端口 = 混合入口 + 1000，避免与其它程序冲突）
    experimental: { clash_api: { external_controller: '127.0.0.1:' + (Number(socksPort) + 1000), default_mode: 'rule' } },
  };
}

export function writeConfig(cfg, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
  return file;
}
