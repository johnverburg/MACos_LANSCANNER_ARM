'use strict';
// Naamresolutie: reverse DNS (PTR), mDNS/Bonjour en NetBIOS.
const dgram = require('dgram');
const dns = require('dns');
const dnsPacket = require('dns-packet');

const TIMEOUT_MS = 1800;

function reverseName(ip) {
  return ip.split('.').reverse().join('.') + '.in-addr.arpa';
}

/** Reverse DNS via de ingestelde DNS-servers. */
class ReverseDns {
  constructor() {
    this.resolver = new dns.promises.Resolver({ timeout: 2000, tries: 1 });
  }
  async lookup(ip) {
    try {
      const names = await this.resolver.reverse(ip);
      return names && names.length ? names[0].replace(/\.$/, '') : '';
    } catch (_) {
      return '';
    }
  }
  close() {
    try {
      this.resolver.cancel();
    } catch (_) {}
  }
}

/**
 * mDNS-lookup van de naam bij een IP-adres (PTR op x.x.x.x.in-addr.arpa naar 224.0.0.251:5353).
 * Omdat we vanaf een willekeurige bronpoort vragen, antwoorden apparaten rechtstreeks (unicast).
 */
class MdnsResolver {
  constructor(localAddress) {
    this.pending = new Map(); // reverse-naam -> { resolve, timer }
    this.ready = new Promise((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.sock = sock;
      sock.on('error', () => {
        this.broken = true;
        resolve();
      });
      sock.on('message', (msg) => this._onMessage(msg));
      sock.bind(0, () => {
        try {
          sock.setMulticastTTL(255);
          if (localAddress) sock.setMulticastInterface(localAddress);
        } catch (_) {}
        resolve();
      });
    });
  }

  _onMessage(msg) {
    let pkt;
    try {
      pkt = dnsPacket.decode(msg);
    } catch (_) {
      return;
    }
    for (const a of [...(pkt.answers || []), ...(pkt.additionals || [])]) {
      if (a.type !== 'PTR' || typeof a.data !== 'string') continue;
      const key = String(a.name).toLowerCase();
      const p = this.pending.get(key);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(key);
        p.resolve(a.data.replace(/\.$/, ''));
      }
    }
  }

  async lookup(ip) {
    await this.ready;
    if (this.broken || this.closed) return '';
    const key = reverseName(ip);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        resolve('');
      }, TIMEOUT_MS);
      this.pending.set(key, { resolve, timer });
      let buf;
      try {
        buf = dnsPacket.encode({
          type: 'query',
          id: Math.floor(Math.random() * 65535),
          questions: [{ type: 'PTR', name: key, class: 'IN' }],
        });
        this.sock.send(buf, 5353, '224.0.0.251', () => {});
      } catch (_) {
        clearTimeout(timer);
        this.pending.delete(key);
        resolve('');
      }
    });
  }

  close() {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve('');
    }
    this.pending.clear();
    try {
      this.sock.close();
    } catch (_) {}
  }
}

/** NetBIOS node status (UDP 137): levert de computernaam van Windows-/Samba-apparaten. */
const NBSTAT_QUERY = Buffer.concat([
  Buffer.from([0x4a, 0x42, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from([0x20]),
  Buffer.from('CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'ascii'),
  Buffer.from([0x00, 0x00, 0x21, 0x00, 0x01]),
]);

function parseNbstat(msg) {
  try {
    let off = 12;
    // naam overslaan (labels tot aan 0x00)
    while (off < msg.length && msg[off] !== 0) off += msg[off] + 1;
    off += 1 + 2 + 2 + 4 + 2; // 0x00, type, class, ttl, rdlength
    if (off >= msg.length) return '';
    const count = msg[off++];
    for (let i = 0; i < count; i++) {
      const e = off + i * 18;
      if (e + 18 > msg.length) break;
      const suffix = msg[e + 15];
      const flags = msg.readUInt16BE(e + 16);
      const isGroup = (flags & 0x8000) !== 0;
      if (suffix === 0x00 && !isGroup) {
        return msg
          .slice(e, e + 15)
          .toString('latin1')
          .replace(/[\x00\s]+$/g, '');
      }
    }
  } catch (_) {}
  return '';
}

class NetbiosResolver {
  constructor() {
    this.pending = new Map(); // ip -> { resolve, timer }
    this.ready = new Promise((resolve) => {
      const sock = dgram.createSocket('udp4');
      this.sock = sock;
      sock.on('error', () => {
        this.broken = true;
        resolve();
      });
      sock.on('message', (msg, rinfo) => {
        const p = this.pending.get(rinfo.address);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(rinfo.address);
        p.resolve(parseNbstat(msg));
      });
      sock.bind(0, () => resolve());
    });
  }

  async lookup(ip) {
    await this.ready;
    if (this.broken || this.closed) return '';
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(ip);
        resolve('');
      }, TIMEOUT_MS);
      this.pending.set(ip, { resolve, timer });
      try {
        this.sock.send(NBSTAT_QUERY, 137, ip, () => {});
      } catch (_) {
        clearTimeout(timer);
        this.pending.delete(ip);
        resolve('');
      }
    });
  }

  close() {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve('');
    }
    this.pending.clear();
    try {
      this.sock.close();
    } catch (_) {}
  }
}

module.exports = { ReverseDns, MdnsResolver, NetbiosResolver, parseNbstat, reverseName };
