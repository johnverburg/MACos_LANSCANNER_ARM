const assert = require('assert');
const u = require('./lib/netutil');
const { parseArp, parseNdp, sortIpv6 } = require('./lib/hostscan');
const { parseDefaultRoute, parseHardwarePorts } = require('./lib/netinfo');
const { parseNbstat } = require('./lib/names');
const { lookupVendor } = require('./lib/vendor');
const { PortScan, COMMON_PORTS } = require('./lib/portscan');
const net = require('net');

let t = u.parseTargets('192.168.1.0/24');
assert.deepEqual(t.ranges.map(r => r.map(u.intToIp)), [['192.168.1.1', '192.168.1.254']]); assert.equal(t.total, 254);
t = u.parseTargets('10.0.0.0/30, 10.0.0.5 10.0.1.10-10.0.1.12;10.0.2.10-12 10.0.0.2/32');
assert.equal(t.total, 2 + 1 + 3 + 3);
assert.equal(u.parseTargets('192.168.1.0/24,192.168.1.0/25').total, 254);
assert.equal(u.parseTargets('192.168.0.0/31').total, 2);
assert.equal(u.parseTargets('172.16.0.0/16').total, 65534);
assert.throws(() => u.parseTargets('10.0.0.0/8')); assert.throws(() => u.parseTargets('foo')); assert.throws(() => u.parseTargets(''));
assert.throws(() => u.parseTargets('300.1.1.1'));
assert.equal(u.networkCidr('192.168.178.23', '255.255.255.0'), '192.168.178.0/24');
assert.equal(u.networkCidr('10.20.30.40', '255.255.252.0'), '10.20.28.0/22');
assert.equal(u.networkCidr('200.20.30.40', '255.255.0.0'), '200.20.0.0/16');
assert.deepEqual(u.parsePorts('443, 22 80,8000-8002,22'), [22, 80, 443, 8000, 8001, 8002]);
assert.throws(() => u.parsePorts('0')); assert.throws(() => u.parsePorts('70000')); assert.throws(() => u.parsePorts('a'));
assert.equal(u.normalizeMac('0:1c:42:0:0:8'), '00:1C:42:00:00:08');

assert.equal(parseArp('? (192.168.1.1) at 3c:5a:b4:1:2:3 on en0 ifscope [ethernet]\n'), '3C:5A:B4:01:02:03');
assert.equal(parseArp('? (192.168.1.9) at (incomplete) on en0 ifscope [ethernet]\n'), null);
assert.equal(parseArp('192.168.1.5 (192.168.1.5) -- no entry\n'), null);
const ndp = parseNdp(`Neighbor                                Linklayer Address  Netif Expire    St Flgs Prbs
2a02:a45a:1::1                          3c:5a:b4:1:2:3       en0 23h58m S  R
fe80::1%en0                             3c:5a:b4:1:2:3       en0 23h59m58s S  R
fe80::aede:48ff:fe00:1122%en5           ac:de:48:0:11:22     en5 permanent R
fe80::9%en0                             (incomplete)         en0 expired   N
`);
assert.deepEqual(sortIpv6(ndp.get('3C:5A:B4:01:02:03')), ['2a02:a45a:1::1', 'fe80::1']);
assert.equal(ndp.size, 2);
assert.deepEqual(parseDefaultRoute(`   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.178.1\n  interface: en0\n      flags: <UP,GATEWAY,DONE,STATIC,PRCLONING,GLOBAL>\n`), { iface: 'en0', gateway: '192.168.178.1' });
assert.deepEqual(parseHardwarePorts(`\nHardware Port: Ethernet Adapter (en4)\nDevice: en4\nEthernet Address: aa:bb\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: f0:18\n`), { en4: 'Ethernet Adapter (en4)', en0: 'Wi-Fi' });

// NBSTAT-antwoord nabouwen
const name = (n, suf, fl) => Buffer.concat([Buffer.from(n.padEnd(15, ' '), 'ascii'), Buffer.from([suf, fl >> 8, fl & 255])]);
const nb = Buffer.concat([Buffer.alloc(12), Buffer.from([0x20]), Buffer.from('CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), Buffer.from([0, 0, 0x21, 0, 1, 0, 0, 0, 0, 0, 65]), Buffer.from([3]), name('WORKGROUP', 0, 0x8400), name('DESKTOP-ABC123', 0, 0x0400), name('DESKTOP-ABC123', 0x20, 0x0400), Buffer.alloc(6)]);
assert.equal(parseNbstat(nb), 'DESKTOP-ABC123');
assert.equal(parseNbstat(Buffer.alloc(5)), '');

assert.equal(lookupVendor('00:0C:29:AA:BB:CC'), 'VMware, Inc.');
assert.equal(lookupVendor('DA:A1:19:00:00:01'), ''); assert.equal(require('./lib/vendor').isPrivateMac('DA:A1:19:00:00:01'), true); assert.equal(require('./lib/vendor').isPrivateMac('00:0C:29:AA:BB:CC'), false);
try { u.parseTargets('10.0.0.0/8'); } catch (e) { assert.equal(e.code, 'too_many'); assert.equal(e.params.total, 16777214); }
try { u.parsePorts('x1'); } catch (e) { assert.equal(e.code, 'port_invalid'); assert.equal(e.params.tok, 'x1'); }
assert.equal(lookupVendor(''), '');
assert.ok(COMMON_PORTS.length > 100);

// Updater: releasekeuze, versies en app-pad
const upd = require('./lib/updater');
assert.equal(upd.cmpVersion('1.3.0', '1.2.0'), 1); assert.equal(upd.cmpVersion('1.2.0', '1.2.0'), 0); assert.equal(upd.cmpVersion('1.2.9', '1.10.0'), -1);
const rel = upd.parseRelease({ tag_name: 'v1.3.0', body: 'x', html_url: 'https://example/r', draft: false, prerelease: false, assets: [
  { name: 'Johnny-Bravo-LAN-Scanner-1.3.0-arm64.dmg.zip', browser_download_url: 'https://example/a.zip', size: 10, digest: 'sha256:ab' },
  { name: 'Johnny-Bravo-LAN-Scanner-1.3.0-arm64.dmg', browser_download_url: 'https://example/a.dmg', size: 9, digest: 'sha256:cd' },
  { name: 'SHA256SUMS.txt', browser_download_url: 'https://example/sums' }] });
assert.equal(rel.version, '1.3.0'); assert.equal(rel.asset.name, 'Johnny-Bravo-LAN-Scanner-1.3.0-arm64.dmg'); assert.equal(rel.sumsUrl, 'https://example/sums');
// de huidige release heeft tag "MacOS": de versie komt uit de bestandsnaam
assert.equal(upd.parseRelease({ tag_name: 'MacOS', assets: [{ name: 'Johnny-Bravo-LAN-Scanner-1.2.0-arm64.dmg.zip', browser_download_url: 'u' }] }).version, '1.2.0');
assert.equal(upd.parseRelease({ tag_name: 'v9', draft: true, assets: [{ name: 'Johnny-Bravo-LAN-Scanner-9.0.0-arm64.dmg', browser_download_url: 'u' }] }), null);
assert.equal(upd.parseRelease({ tag_name: 'v9', assets: [{ name: 'other.zip', browser_download_url: 'u' }] }), null);
assert.equal(upd.currentBundle('/Applications/Johnny Bravo LAN Scanner.app/Contents/MacOS/Johnny Bravo LAN Scanner'), '/Applications/Johnny Bravo LAN Scanner.app');
assert.equal(upd.currentBundle('/usr/local/bin/node'), null);

// Poortscan tegen een lokale testserver
const srv = net.createServer(s => s.end()).listen(0, '127.0.0.1', async () => {
  const port = srv.address().port;
  const open = [];
  const ps = new PortScan({ hosts: ['127.0.0.1'], ports: [port - 1, port, port + 1] });
  ps.on('open', o => open.push(o.port));
  const r = await ps.run();
  assert.deepEqual(open, [port]); assert.equal(r.aborted, false); assert.equal(ps.done, 3);
  // volledige scan + afbreken
  const all = new PortScan({ hosts: ['127.0.0.1'], ports: null });
  const found = []; all.on('open', o => found.push(o.port));
  const t0 = Date.now(); const res = await all.run();
  assert.ok(found.includes(port)); assert.equal(all.done, 65535);
  console.log('alle 65535 poorten op localhost in', Date.now() - t0, 'ms; open:', found);
  const ab = new PortScan({ hosts: ['10.255.255.1'], ports: null }); setTimeout(() => ab.stop(), 300);
  const r2 = await ab.run(); assert.equal(r2.aborted, true);
  srv.close(); console.log('alle tests geslaagd');
});
