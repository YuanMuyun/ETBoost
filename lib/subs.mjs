/* 节点 URI 解析：vmess / vless / trojan / ss / hysteria2 -> sing-box outbound */
function b64d(s) {
  try { return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { return ''; }
}
function qs(u) {
  const out = {};
  u.searchParams.forEach((v, k) => (out[k.toLowerCase()] = v));
  return out;
}
function tlsOf(o, servername) {
  const t = { enabled: true, server_name: o.sni || o.peer || o.host || servername || '' , insecure: /^(1|true)$/i.test(o.allowinsecure || o.insecure || o.skip_cert_verify || '') };
  if (!t.server_name) delete t.server_name;
  const fp = (o.fp || o.fingerprint || '').toLowerCase();
  if (fp) t.utls = { enabled: true, fingerprint: fp };
  const alpn = o.alpn;
  if (alpn) t.alpn = alpn.split(',');
  return t;
}
function transportOf(o, host) {
  const type = (o.type || o.net || 'tcp').toLowerCase();
  if (type === 'ws') {
    const t = { type: 'ws', path: o.path || '/', early_data_header_name: 'Sec-WebSocket-Protocol' };
    const h = o.host || host;
    if (h) t.headers = { Host: h };
    return t;
  }
  if (type === 'grpc') return { type: 'grpc', service_name: o.servicename || o.path || '' };
  if (type === 'http' || type === 'h2') return { type: 'http', host: (o.host || host || '').split(',') };
  if (type === 'httpupgrade') return { type: 'httpupgrade', host: o.host || host || '', path: o.path || '/' };
  return undefined;
}

export function parseUri(uri, tagFallback) {
  if (!uri || typeof uri !== 'string') return null;
  uri = uri.trim();
  const m = uri.match(/^([a-z0-9]+):\/\/(.+)$/i);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const rest = m[2];
  try {
    if (scheme === 'vmess') {
      let raw = rest;
      const hash = raw.indexOf('#');
      let name = '';
      if (hash >= 0) { name = decodeURIComponent(raw.slice(hash + 1)); raw = raw.slice(0, hash); }
      let j;
      try { j = JSON.parse(b64d(raw)); } catch { j = null; }
      if (!j) return null;
      const ob = {
        type: 'vmess', tag: name || tagFallback || ('vmess-' + j.add),
        server: j.add, server_port: parseInt(j.port, 10) || 443,
        uuid: j.id, security: j.scy || 'auto', alter_id: parseInt(j.aid, 10) || 0,
      };
      const net = (j.net || 'tcp').toLowerCase();
      if (net !== 'tcp' || j.tls === 'tls') ob.tls = tlsOf({ sni: j.sni, host: j.host, alpn: j.alpn, fp: j.fp, allowinsecure: j.allowInsecure }, j.host || j.add);
      if (j.tls !== 'tls') delete ob.tls;
      const tr = transportOf({ type: net, path: j.path, host: j.host, servicename: j.path, fingerprint: j.fp }, j.host);
      if (tr) ob.transport = tr;
      return ob;
    }
    if (scheme === 'vless' || scheme === 'trojan') {
      const u = new URL('https://' + rest);
      const o = qs(u);
      const pw = decodeURIComponent(u.username || '');
      const name = u.hash ? decodeURIComponent(u.hash.slice(1)) : '';
      const host = u.hostname;
      const port = parseInt(u.port, 10) || (scheme === 'trojan' ? 443 : 443);
      const secure = (o.security || '').toLowerCase();
      const ob = scheme === 'vless'
        ? { type: 'vless', tag: name || tagFallback, server: host, server_port: port, uuid: pw }
        : { type: 'trojan', tag: name || tagFallback, server: host, server_port: port, password: pw };
      if (scheme === 'vless' && o.flow) ob.flow = o.flow;
      if (secure && secure !== 'none') {
        ob.tls = tlsOf(o, host);
      }
      const tr = transportOf(o, o.host);
      if (tr && tr.type !== 'tcp') ob.transport = tr;
      if (scheme === 'trojan' && !ob.tls) ob.tls = tlsOf(o, host);
      return ob;
    }
    if (scheme === 'ss') {
      let body = rest;
      let name = '';
      if (body.includes('#')) { const i = body.indexOf('#'); name = decodeURIComponent(body.slice(i + 1)); body = body.slice(0, i); }
      body = body.split('?')[0];
      let method, password, host, port;
      if (body.includes('@')) {
        const at = body.lastIndexOf('@');
        let cred = body.slice(0, at);
        const hp = body.slice(at + 1).split(':');
        if (!cred.includes(':')) cred = b64d(cred);
        const ci = cred.indexOf(':');
        method = cred.slice(0, ci); password = cred.slice(ci + 1);
        host = hp[0]; port = parseInt(hp[1], 10) || 8388;
      } else {
        const dec = b64d(body);
        const at = dec.lastIndexOf('@');
        if (at < 0) return null;
        const cred = dec.slice(0, at); const hp = dec.slice(at + 1).split(':');
        const ci = cred.indexOf(':');
        method = cred.slice(0, ci); password = cred.slice(ci + 1);
        host = hp[0]; port = parseInt(hp[1], 10) || 8388;
      }
      if (!method || !host) return null;
      const ob = { type: 'shadowsocks', tag: name || tagFallback || ('ss-' + host), server: host, server_port: port, method, password };
      return ob;
    }
    if (scheme === 'hysteria2' || scheme === 'hy2') {
      const u = new URL('https://' + rest);
      const o = qs(u);
      const name = u.hash ? decodeURIComponent(u.hash.slice(1)) : '';
      const ob = {
        type: 'hysteria2', tag: name || tagFallback || ('hy2-' + u.hostname),
        server: u.hostname, server_port: parseInt(u.port, 10) || 443,
        password: decodeURIComponent(u.username || '') || o.auth || '',
        tls: tlsOf({ sni: o.sni, insecure: o.insecure, alpn: o.alpn, fp: o.fp }, u.hostname),
      };
      if (o.obfs === 'salamander' && o.obfs_password) ob.obfs = { type: 'salamander', password: o.obfs_password };
      return ob;
    }
  } catch { return null; }
  return null;
}

export function loadNodes(file) {
  try { const fs = require('node:fs'); return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean); } catch { return []; }
}
