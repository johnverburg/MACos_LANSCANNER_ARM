'use strict';
// Host discovery: ping-sweep + ARP (MAC), NDP (IPv6) en naamresolutie.
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const os = require('os');
const { intToIp, ipToInt, normalizeMac } = require('./netutil');
const { localNetworks } = require('./netinfo');
const { lookupVendor, isPrivateMac } = require('./vendor');
const { ReverseDns, MdnsResolver, NetbiosResolver } = require('./names');

const PING_CONCURRENCY = 64;
const IS_MAC = process.platform === 'darwin';

function parseArp(out) {
  const m = /\bat\s+([0-9a-fA-F]{1,2}(?::[0-9a-fA-F]{1,2}){5})\b/.exec(out || '');
  return m ? normalizeMac(m[1]) : null;
}

/** Uitvoer van `ndp -an` -> Map(MAC -> [IPv6-adressen]) */
function parseNdp(out) {
  const map = new Map();
  for (const line of String(out || '').split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 2 || !cols[0].includes(':')) continue;
    const mac = normalizeMac(cols[1]);
    if (!mac) continue; // "(incomplete)" of kopregel
    const addr = cols[0].replace(/%.*$/, '').toLowerCase();
    if (!map.has(mac)) map.set(mac, []);
    if (!map.get(mac).includes(addr)) map.get(mac).push(addr);
  }
  return map;
}

/** Globale/ULA-adressen vóór link-local. */
function sortIpv6(list) {
  return [...new Set(list)].sort((a, b) => {
    const la = a.startsWith('fe80') ? 1 : 0;
    const lb = b.startsWith('fe80') ? 1 : 0;
    return la - lb || a.localeCompare(b);
  });
}

class HostScan extends EventEmitter {
  constructor({ ranges, total, iface }) {
    super();
    this.ranges = ranges;
    this.total = total;
    this.iface = iface; // { iface, address } van de actieve verbinding
    this.aborted = false;
    this.children = new Set();
    this.done = 0;
    this.found = new Map(); // ip -> host
    this.nameTasks = [];
  }

  stop() {
    this.aborted = true;
    this._cleanup();
  }

  _cleanup() {
    for (const c of this.children) {
      try {
        c.kill('SIGKILL');
      } catch (_) {}
    }
    if (this.mdns) this.mdns.close();
    if (this.netbios) this.netbios.close();
    if (this.rdns) this.rdns.close();
  }

  _spawn(cmd, args) {
    return new Promise((resolve) => {
      let out = '';
      let child;
      try {
        child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (_) {
        return resolve({ code: -1, out });
      }
      this.children.add(child);
      child.stdout.on('data', (d) => (out += d));
      child.on('error', () => {
        this.children.delete(child);
        resolve({ code: -1, out });
      });
      child.on('close', (code) => {
        this.children.delete(child);
        resolve({ code, out });
      });
    });
  }

  async _ping(ip) {
    // macOS: -W = wachttijd in ms, -t = totale timeout in s.
    const args = IS_MAC ? ['-n', '-c', '1', '-W', '1000', '-t', '2', ip] : ['-n', '-c', '1', '-W', '1', ip];
    const { code, out } = await this._spawn(IS_MAC ? '/sbin/ping' : 'ping', args);
    const m = /time[=<]\s*([\d.]+)\s*ms/.exec(out);
    return { alive: code === 0, rtt: m ? parseFloat(m[1]) : null };
  }

  async _arp(ip) {
    const { out } = await this._spawn(IS_MAC ? '/usr/sbin/arp' : 'arp', ['-n', ip]);
    return parseArp(out);
  }

  _onLink(ipInt) {
    return this.localNets.find((n) => ((ipInt & n.mask) >>> 0) === n.net) || null;
  }

  _update(ip, patch) {
    const host = this.found.get(ip);
    if (!host) return;
    Object.assign(host, patch);
    this.emit('host', { ...host });
  }

  async _resolveNames(ip, onLink) {
    const jobs = [
      this.rdns.lookup(ip).then((dnsName) => {
        if (this.aborted || !dnsName) return;
        const host = this.found.get(ip);
        const patch = { dnsName };
        if (host && !host.hostname) patch.hostname = dnsName.split('.')[0];
        this._update(ip, patch);
      }),
      this.netbios.lookup(ip).then((name) => {
        if (this.aborted || !name) return;
        const host = this.found.get(ip);
        // mDNS-naam heeft voorrang; een naam die alleen uit DNS is afgeleid niet.
        if (host && (!host.hostname || host.hostnameSource !== 'mdns')) {
          this._update(ip, { hostname: name, hostnameSource: 'netbios' });
        }
      }),
    ];
    if (onLink) {
      jobs.push(
        this.mdns.lookup(ip).then((name) => {
          if (this.aborted || !name) return;
          this._update(ip, { hostname: name, hostnameSource: 'mdns' });
        })
      );
    }
    await Promise.all(jobs);
  }

  async _probe(ipInt) {
    const ip = intToIp(ipInt);
    const local = this.localNets.find((n) => n.ip === ipInt);
    const link = this._onLink(ipInt);
    const { alive, rtt } = await this._ping(ip);
    if (this.aborted) return;

    let mac = null;
    if (local) mac = local.mac && local.mac !== '00:00:00:00:00:00' ? local.mac : null;
    else if (link) mac = await this._arp(ip);
    if (this.aborted) return;

    // Een apparaat met een ARP-vermelding bestaat, ook als het ping negeert (firewall).
    if (alive || mac) {
      const host = {
        ip,
        ipInt,
        alive,
        rtt,
        mac: mac || '',
        vendor: lookupVendor(mac),
        privateMac: isPrivateMac(mac),
        hostname: local ? os.hostname() : '',
        hostnameSource: local ? 'mdns' : '',
        dnsName: '',
        ipv6: local ? sortIpv6(local.ipv6) : [],
        self: Boolean(local),
      };
      this.found.set(ip, host);
      this.emit('host', { ...host });
      this.nameTasks.push(this._resolveNames(ip, Boolean(link) && !local));
    }
  }

  async _collectIpv6() {
    if (!IS_MAC) return;
    const { out } = await this._spawn('/usr/sbin/ndp', ['-an']);
    const byMac = parseNdp(out);
    for (const host of this.found.values()) {
      if (host.self || !host.mac) continue;
      const list = byMac.get(host.mac);
      if (list && list.length) this._update(host.ip, { ipv6: sortIpv6(list) });
    }
  }

  async run() {
    this.localNets = localNetworks();
    this.rdns = new ReverseDns();
    this.mdns = new MdnsResolver(this.iface && this.iface.address);
    this.netbios = new NetbiosResolver();

    // IPv6-buren laten reageren zodat de NDP-tabel gevuld raakt (all-nodes multicast).
    let ping6 = null;
    if (IS_MAC && this.iface && this.iface.iface) {
      ping6 = this._spawn('/sbin/ping6', ['-c', '3', '-i', '1', '-I', this.iface.iface, 'ff02::1']);
    }

    let lastEmit = 0;
    const progress = (force) => {
      const now = Date.now();
      if (force || now - lastEmit > 120) {
        lastEmit = now;
        this.emit('progress', { done: this.done, total: this.total, found: this.found.size });
      }
    };

    // Werk de bereiken af met een vaste pool van gelijktijdige pings.
    const self = this;
    function* addresses() {
      for (const [start, end] of self.ranges) for (let n = start; n <= end; n++) yield n;
    }
    const iter = addresses();
    const worker = async () => {
      for (;;) {
        if (this.aborted) return;
        const next = iter.next();
        if (next.done) return;
        await this._probe(next.value);
        this.done++;
        progress(false);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PING_CONCURRENCY, this.total) }, worker));

    if (!this.aborted) {
      this.emit('phase', 'names');
      await Promise.all(this.nameTasks);
      if (ping6) await ping6;
      await this._collectIpv6();
    }
    progress(true);
    const aborted = this.aborted;
    this._cleanup(); // sockets en eventuele restprocessen opruimen
    return { aborted, found: this.found.size };
  }
}

module.exports = { HostScan, parseArp, parseNdp, sortIpv6 };
