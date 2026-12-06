'use strict';
// Hulpfuncties voor IPv4-adressen, subnetten en poortlijsten.

const MAX_TARGETS = 65536;

/** Fouten krijgen een code + parameters; de vertaling gebeurt in de interface. */
function fail(code, params) {
  const err = new Error(code);
  err.code = code;
  err.params = params || {};
  throw err;
}

function ipToInt(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip).trim());
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((n) => n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

function intToIp(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function maskFromPrefix(prefix) {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function prefixFromMask(mask) {
  const m = ipToInt(mask);
  if (m === null) return null;
  let bits = 0;
  for (let i = 31; i >= 0; i--) {
    if ((m >>> i) & 1) bits++;
    else break;
  }
  return bits;
}

function networkCidr(address, netmask) {
  const ip = ipToInt(address);
  const prefix = prefixFromMask(netmask);
  if (ip === null || prefix === null) return null;
  return intToIp((ip & maskFromPrefix(prefix)) >>> 0) + '/' + prefix;
}

/**
 * Zet invoer als "192.168.1.0/24, 10.0.0.5, 10.0.1.10-10.0.1.50, 10.0.2.10-50"
 * om naar een lijst [start, eind]-bereiken (inclusief, als integers).
 */
function parseTargets(input) {
  const tokens = String(input || '')
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) fail('subnet_empty');

  const ranges = [];
  for (const tok of tokens) {
    let m;
    if ((m = /^([\d.]+)\/(\d{1,2})$/.exec(tok))) {
      const ip = ipToInt(m[1]);
      const prefix = Number(m[2]);
      if (ip === null || prefix > 32) fail('subnet_invalid', { tok });
      const mask = maskFromPrefix(prefix);
      let start = (ip & mask) >>> 0;
      let end = (start | (~mask >>> 0)) >>> 0;
      if (prefix <= 30) {
        start += 1; // netwerkadres overslaan
        end -= 1; // broadcastadres overslaan
      }
      ranges.push([start, end]);
    } else if ((m = /^([\d.]+)-([\d.]+)$/.exec(tok))) {
      const start = ipToInt(m[1]);
      let end = ipToInt(m[2]);
      if (end === null && /^\d{1,3}$/.test(m[2]) && start !== null && Number(m[2]) <= 255) {
        end = ((start & 0xffffff00) | Number(m[2])) >>> 0; // korte vorm: 10.0.0.10-50
      }
      if (start === null || end === null || end < start) fail('range_invalid', { tok });
      ranges.push([start, end]);
    } else {
      const ip = ipToInt(tok);
      if (ip === null) fail('target_invalid', { tok });
      ranges.push([ip, ip]);
    }
  }

  // Sorteren en overlappende bereiken samenvoegen zodat elk adres één keer gescand wordt.
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const total = merged.reduce((s, r) => s + (r[1] - r[0] + 1), 0);
  if (total > MAX_TARGETS) {
    fail('too_many', { total, max: MAX_TARGETS });
  }
  return { ranges: merged, total };
}

/** "22,80,443,8000-8100" -> gesorteerde lijst unieke poorten. */
function parsePorts(input) {
  const tokens = String(input || '')
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!tokens.length) fail('ports_empty');
  const set = new Set();
  for (const tok of tokens) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(tok);
    if (!m) fail('port_invalid', { tok });
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b > 65535 || b < a) fail('port_range', { tok });
    for (let p = a; p <= b; p++) set.add(p);
  }
  return [...set].sort((x, y) => x - y);
}

/** macOS toont MAC-adressen zonder voorloopnullen (0:1c:42:0:0:8). */
function normalizeMac(mac) {
  const parts = String(mac).trim().split(/[:-]/);
  if (parts.length !== 6 || parts.some((p) => !/^[0-9a-fA-F]{1,2}$/.test(p))) return null;
  return parts.map((p) => p.padStart(2, '0').toUpperCase()).join(':');
}

module.exports = {
  MAX_TARGETS,
  ipToInt,
  intToIp,
  maskFromPrefix,
  prefixFromMask,
  networkCidr,
  parseTargets,
  parsePorts,
  normalizeMac,
};
