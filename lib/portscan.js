'use strict';
// TCP-connect poortscan.
const { EventEmitter } = require('events');
const net = require('net');

const CONCURRENCY = 120; // ruim onder de standaard file-descriptorlimiet van macOS (256)
const TIMEOUT_MS = 700;

// Meest voorkomende TCP-poorten met servicenaam.
const SERVICES = {
  20: 'ftp-data', 21: 'ftp', 22: 'ssh', 23: 'telnet', 25: 'smtp', 53: 'dns', 67: 'dhcp', 80: 'http',
  81: 'http-alt', 88: 'kerberos', 110: 'pop3', 111: 'rpcbind', 119: 'nntp', 123: 'ntp', 135: 'msrpc',
  137: 'netbios-ns', 139: 'netbios-ssn', 143: 'imap', 161: 'snmp', 179: 'bgp', 389: 'ldap', 427: 'slp',
  443: 'https', 444: 'https-alt', 445: 'smb', 465: 'smtps', 500: 'isakmp', 502: 'modbus', 514: 'syslog',
  515: 'lpd', 541: 'fortimanager', 548: 'afp', 554: 'rtsp', 587: 'submission', 593: 'rpc-http', 623: 'ipmi',
  631: 'ipp', 636: 'ldaps', 873: 'rsync', 902: 'vmware', 993: 'imaps', 995: 'pop3s', 1080: 'socks',
  1194: 'openvpn', 1433: 'mssql', 1434: 'mssql-mon', 1521: 'oracle', 1723: 'pptp', 1812: 'radius',
  1883: 'mqtt', 1900: 'upnp', 2000: 'sccp', 2049: 'nfs', 2082: 'cpanel', 2083: 'cpanel-ssl', 2181: 'zookeeper',
  2222: 'ssh-alt', 2375: 'docker', 2376: 'docker-tls', 2379: 'etcd', 3000: 'dev-http', 3128: 'proxy',
  3260: 'iscsi', 3268: 'ldap-gc', 3269: 'ldaps-gc', 3283: 'apple-remote-desktop', 3306: 'mysql', 3389: 'rdp',
  3689: 'daap', 4443: 'https-alt', 4444: 'alt', 4567: 'alt', 5000: 'upnp/airplay', 5001: 'synology-ssl',
  5060: 'sip', 5061: 'sips', 5201: 'iperf3', 5222: 'xmpp', 5353: 'mdns', 5357: 'wsd', 5432: 'postgresql',
  5555: 'adb', 5672: 'amqp', 5683: 'coap', 5900: 'vnc', 5901: 'vnc-1', 5985: 'winrm', 5986: 'winrm-ssl',
  6379: 'redis', 6443: 'kubernetes', 7000: 'airplay', 7070: 'realserver', 7547: 'tr-069', 8000: 'http-alt',
  8008: 'http-alt', 8009: 'chromecast', 8080: 'http-proxy', 8081: 'http-alt', 8083: 'http-alt',
  8086: 'influxdb', 8088: 'http-alt', 8123: 'home-assistant', 8200: 'dlna', 8291: 'winbox', 8443: 'https-alt',
  8554: 'rtsp-alt', 8883: 'mqtt-tls', 8888: 'http-alt', 9000: 'http-alt', 9090: 'prometheus', 9100: 'jetdirect',
  9200: 'elasticsearch', 9443: 'https-alt', 9999: 'alt', 10000: 'webmin', 10443: 'sslvpn', 11211: 'memcached',
  27017: 'mongodb', 32400: 'plex', 49152: 'upnp', 62078: 'iphone-sync',
};
const COMMON_PORTS = Object.keys(SERVICES).map(Number).sort((a, b) => a - b);

function serviceName(port) {
  return SERVICES[port] || '';
}

class PortScan extends EventEmitter {
  /** @param {string[]} hosts  @param {number[]|null} ports  null = alle poorten (1–65535) */
  constructor({ hosts, ports }) {
    super();
    this.hosts = hosts;
    this.ports = ports;
    this.portCount = ports ? ports.length : 65535;
    this.total = hosts.length * this.portCount;
    this.done = 0;
    this.aborted = false;
    this.sockets = new Set();
  }

  stop() {
    this.aborted = true;
    for (const s of this.sockets) s.destroy();
  }

  _check(ip, port, attempt = 0) {
    return new Promise((resolve) => {
      const sock = new net.Socket();
      let settled = false;
      const finish = (open, err) => {
        if (settled) return;
        settled = true;
        this.sockets.delete(sock);
        sock.destroy();
        // Bij een tekort aan file descriptors even wachten en opnieuw proberen i.p.v. "dicht" melden.
        if (err && (err.code === 'EMFILE' || err.code === 'ENFILE') && attempt < 5 && !this.aborted) {
          setTimeout(() => this._check(ip, port, attempt + 1).then(resolve), 250);
        } else {
          resolve(open);
        }
      };
      this.sockets.add(sock);
      sock.setTimeout(TIMEOUT_MS);
      sock.once('connect', () => finish(true));
      sock.once('timeout', () => finish(false));
      sock.once('error', (err) => finish(false, err));
      sock.once('close', () => finish(false));
      try {
        sock.connect({ port, host: ip, family: 4 });
      } catch (err) {
        finish(false, err);
      }
    });
  }

  async run() {
    let lastEmit = 0;
    const progress = (force) => {
      const now = Date.now();
      if (force || now - lastEmit > 120) {
        lastEmit = now;
        this.emit('progress', { done: this.done, total: this.total });
      }
    };

    for (const ip of this.hosts) {
      if (this.aborted) break;
      this.emit('hostStart', { ip });
      let idx = 0;
      const nextPort = () => {
        if (idx >= this.portCount) return null;
        const p = this.ports ? this.ports[idx] : idx + 1;
        idx++;
        return p;
      };
      const worker = async () => {
        for (;;) {
          if (this.aborted) return;
          const port = nextPort();
          if (port === null) return;
          const open = await this._check(ip, port);
          this.done++;
          if (open && !this.aborted) this.emit('open', { ip, port, service: serviceName(port) });
          progress(false);
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, this.portCount) }, worker));
      if (!this.aborted) this.emit('hostDone', { ip });
    }
    progress(true);
    return { aborted: this.aborted };
  }
}

module.exports = { PortScan, COMMON_PORTS, serviceName };
