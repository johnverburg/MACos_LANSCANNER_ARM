'use strict';
// Detecteert de actieve lokale netwerkverbinding.
const os = require('os');
const { execFile } = require('child_process');
const { networkCidr, ipToInt, prefixFromMask, maskFromPrefix } = require('./netutil');

function run(cmd, args, timeout = 3000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, encoding: 'utf8' }, (err, stdout) => resolve(stdout || ''));
  });
}

function parseDefaultRoute(out) {
  const iface = /interface:\s*(\S+)/.exec(out);
  const gw = /gateway:\s*(\S+)/.exec(out);
  return { iface: iface ? iface[1] : null, gateway: gw ? gw[1] : null };
}

/** Uitvoer van `networksetup -listallhardwareports` -> { en0: 'Wi-Fi', ... } */
function parseHardwarePorts(out) {
  const map = {};
  const re = /Hardware Port:\s*(.+)\r?\nDevice:\s*(\S+)/g;
  let m;
  while ((m = re.exec(out))) map[m[2]] = m[1].trim();
  return map;
}

function ipv4Of(entries) {
  return (entries || []).find((e) => (e.family === 'IPv4' || e.family === 4) && !e.internal);
}

// VPN-/tunnelinterfaces (FortiClient, WireGuard, …) zijn geen lokaal netwerk.
const TUNNEL = /^(utun|ppp|ipsec|tun|tap|gif|stf|awdl|llw|bridge|anpi|ap)\d*/;

async function getNetworkInfo() {
  const ifaces = os.networkInterfaces();
  const [routeOut, portsOut] = await Promise.all([
    run('/sbin/route', ['-n', 'get', 'default']),
    run('/usr/sbin/networksetup', ['-listallhardwareports']),
  ]);
  const route = parseDefaultRoute(routeOut);
  const portNames = parseHardwarePorts(portsOut);

  let name = null;
  if (route.iface && !TUNNEL.test(route.iface) && ipv4Of(ifaces[route.iface])) {
    name = route.iface;
  } else {
    // Standaardroute loopt via een tunnel of ontbreekt: kies de eerste fysieke interface met een IPv4-adres.
    name =
      Object.keys(ifaces)
        .filter((n) => !TUNNEL.test(n) && ipv4Of(ifaces[n]))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0] || null;
  }
  if (!name) return { ok: false, error: 'Geen actieve netwerkverbinding gevonden.' };

  const v4 = ipv4Of(ifaces[name]);
  const v6 = (ifaces[name] || [])
    .filter((e) => (e.family === 'IPv6' || e.family === 6) && !e.internal)
    .map((e) => e.address);
  return {
    ok: true,
    iface: name,
    label: portNames[name] || name,
    address: v4.address,
    netmask: v4.netmask,
    prefix: prefixFromMask(v4.netmask),
    mac: v4.mac && v4.mac !== '00:00:00:00:00:00' ? v4.mac.toUpperCase() : '',
    ipv6: v6,
    subnet: networkCidr(v4.address, v4.netmask),
    gateway: name === route.iface ? route.gateway : null,
    viaTunnel: Boolean(route.iface && TUNNEL.test(route.iface)),
    hostname: os.hostname(),
  };
}

/** Alle eigen IPv4-adressen + netmaskers: voor "zit dit adres op een direct aangesloten subnet?". */
function localNetworks() {
  const nets = [];
  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (/^(utun|ppp|ipsec|tun|gif|stf)\d*/.test(name)) continue; // point-to-point: geen ARP
    for (const e of entries) {
      if ((e.family === 'IPv4' || e.family === 4) && !e.internal) {
        const ip = ipToInt(e.address);
        const prefix = prefixFromMask(e.netmask);
        if (ip === null || prefix === null) continue;
        const mask = maskFromPrefix(prefix);
        const v6 = entries.filter((x) => (x.family === 'IPv6' || x.family === 6) && !x.internal).map((x) => x.address);
        nets.push({ name, ip, mask, net: (ip & mask) >>> 0, mac: (e.mac || '').toUpperCase(), address: e.address, ipv6: v6 });
      }
    }
  }
  return nets;
}

module.exports = { getNetworkInfo, localNetworks, parseDefaultRoute, parseHardwarePorts };
