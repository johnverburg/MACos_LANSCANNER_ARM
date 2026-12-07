'use strict';
/* global jb, I18N */
const $ = (id) => document.getElementById(id);

/* ---------- taal ---------- */
const LANGS = ['nl', 'en', 'de'];
let lang = 'en';
let numberFormat = new Intl.NumberFormat('en-GB');
const nf = { format: (n) => numberFormat.format(n) };
const fmt = (n) => numberFormat.format(n);

/** Vertaal een sleutel; {naam}-plaatshouders worden ingevuld, functies krijgen hun argumenten door. */
function t(key, ...args) {
  const entry = I18N[lang][key] !== undefined ? I18N[lang][key] : I18N.en[key];
  if (typeof entry === 'function') return entry(...args);
  if (entry === undefined) return key;
  const params = args[0] || {};
  return entry.replace(/\{(\w+)\}/g, (_m, name) => (params[name] !== undefined ? String(params[name]) : ''));
}
const devices = (n) => t('devices', n, fmt);

function initialLanguage() {
  try {
    const saved = localStorage.getItem('jb.language');
    if (LANGS.includes(saved)) return saved;
  } catch (_) {}
  // Eerste start: volg de systeemtaal als die ondersteund wordt, anders Engels.
  const sys = (navigator.languages || [navigator.language || 'en']).map((l) => String(l).slice(0, 2).toLowerCase());
  return sys.find((l) => LANGS.includes(l)) || 'en';
}

const state = {
  hosts: new Map(), // ip -> host
  selected: new Set(),
  sortKey: 'ipInt',
  sortDir: 1,
  busy: null, // null | 'hosts' | 'ports'
  net: null,
  subnetTouched: false,
  commonPortCount: 0,
  status: { fn: () => t('ready'), error: false },
  subnetError: null, // () => string
};

const el = {
  play: $('playBtn'), stop: $('stopBtn'), subnets: $('subnets'), subnetHint: $('subnetHint'),
  customPorts: $('customPorts'), portBtn: $('portBtn'), portTargetHint: $('portTargetHint'),
  rows: $('rows'), empty: $('empty'), status: $('status'), progress: $('progress'), bar: $('progressBar'),
  filter: $('filter'), onlyUp: $('onlyUp'), count: $('count'), selAll: $('selAll'),
  netChip: $('netChip'), netLabel: $('netLabel'), lang: $('lang'),
  updChip: $('updChip'), updLabel: $('updLabel'),
};

function portMode() {
  return document.querySelector('input[name="portMode"]:checked').value;
}

/* ---------- actieve verbinding ---------- */
function renderNetChip() {
  const info = state.net;
  el.netChip.classList.toggle('ok', Boolean(info && info.ok));
  el.netChip.classList.toggle('err', Boolean(info && !info.ok));
  if (!info) el.netLabel.textContent = t('net_searching');
  else if (!info.ok) el.netLabel.textContent = t('net_none');
  else {
    const name = info.label && info.label !== info.iface ? `${info.label} (${info.iface})` : info.iface;
    el.netLabel.textContent = `${name}, ${info.address}/${info.prefix}`;
  }
}

async function detectNetwork() {
  state.net = null;
  renderNetChip();
  const info = await jb.netInfo();
  state.net = info;
  if (info && info.ok && (!state.subnetTouched || !el.subnets.value.trim())) {
    el.subnets.value = info.subnet;
    state.subnetTouched = false;
  }
  renderNetChip();
  renderEmpty();
}

/** Vaste teksten in de HTML (data-i18n-attributen) en alle dynamische teksten opnieuw opbouwen. */
function applyLanguage() {
  document.documentElement.lang = lang;
  numberFormat = new Intl.NumberFormat(I18N[lang].locale);
  document.querySelectorAll('[data-i18n]').forEach((n) => (n.textContent = t(n.dataset.i18n)));
  document.querySelectorAll('[data-i18n-title]').forEach((n) => (n.title = t(n.dataset.i18nTitle)));
  document.querySelectorAll('[data-i18n-aria]').forEach((n) => n.setAttribute('aria-label', t(n.dataset.i18nAria)));
  document.querySelectorAll('[data-i18n-placeholder]').forEach((n) => (n.placeholder = t(n.dataset.i18nPlaceholder)));
  $('commonLabel').textContent = t('mode_common', { n: state.commonPortCount });
  el.lang.value = lang;
  renderNetChip();
  renderUpdateChip();
  renderSubnetHint();
  renderStatus();
  render();
}

function setLanguage(next) {
  lang = LANGS.includes(next) ? next : 'en';
  try {
    localStorage.setItem('jb.language', lang);
  } catch (_) {}
  jb.setLanguage(lang);
  applyLanguage();
}

function renderSubnetHint() {
  el.subnetHint.textContent = state.subnetError ? state.subnetError() : t('subnet_hint');
  el.subnetHint.classList.toggle('error', Boolean(state.subnetError));
}

function errorText(res) {
  const params = { ...(res.params || {}), error: res.error || '' };
  for (const k of ['total', 'max']) if (typeof params[k] === 'number') params[k] = fmt(params[k]);
  const key = 'err_' + (res.code || 'unknown');
  return I18N.en[key] ? t(key, params) : t('err_unknown', params);
}

/* ---------- updates ---------- */
let updateVersion = null;
function renderUpdateChip() {
  el.updChip.hidden = !updateVersion;
  if (updateVersion) {
    el.updLabel.textContent = t('update_chip', { v: updateVersion });
    el.updChip.title = t('update_title');
  }
}
el.updChip.addEventListener('click', () => jb.updatePrompt());

/* ---------- weergave ---------- */
/** De status wordt als functie bewaard, zodat hij bij een taalwissel opnieuw vertaald wordt. */
function setStatus(fn, isError) {
  state.status = { fn, error: Boolean(isError) };
  renderStatus();
}

function renderStatus() {
  el.status.textContent = state.status.fn();
  el.status.classList.toggle('error', state.status.error);
}

function setProgress(fraction) {
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  el.bar.style.width = pct + '%';
  el.progress.setAttribute('aria-valuenow', String(pct));
}

function setBusy(kind) {
  state.busy = kind;
  document.body.classList.toggle('busy', Boolean(kind));
  el.play.disabled = Boolean(kind);
  el.stop.disabled = !kind;
  el.subnets.disabled = Boolean(kind);
  updatePortControls();
}

function visibleHosts() {
  const q = el.filter.value.trim().toLowerCase();
  const onlyUp = el.onlyUp.checked;
  let list = [...state.hosts.values()];
  if (onlyUp) list = list.filter((h) => h.alive);
  if (q) {
    list = list.filter((h) =>
      [h.ip, h.mac, h.hostname, vendorText(h), h.dnsName, ...(h.ipv6 || []), ...(h.openPorts || []).map((p) => p.port + ' ' + p.service)]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }
  const key = state.sortKey;
  const dir = state.sortDir;
  const val = (h) => {
    if (key === 'ipInt') return h.ipInt;
    if (key === 'ping') return h.alive ? (h.rtt == null ? 0 : h.rtt) : Number.POSITIVE_INFINITY;
    if (key === 'ports') return (h.openPorts || []).length;
    if (key === 'ipv6') return (h.ipv6 && h.ipv6[0]) || '';
    if (key === 'vendor') return vendorText(h).toLowerCase();
    return (h[key] || '').toLowerCase();
  };
  list.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    // lege waarden altijd onderaan
    if (va === '' && vb !== '') return 1;
    if (vb === '' && va !== '') return -1;
    const c = typeof va === 'number' ? va - vb : va.localeCompare(vb, lang, { numeric: true });
    return c * dir || a.ipInt - b.ipInt;
  });
  return list;
}

function vendorText(h) {
  return h.vendor || (h.privateMac ? t('vendor_private') : '');
}

function td(cls, text, title) {
  const cell = document.createElement('td');
  cell.className = cls;
  if (text) cell.textContent = text;
  if (title) cell.title = title;
  return cell;
}

function buildRow(h) {
  const tr = document.createElement('tr');
  tr.dataset.ip = h.ip;
  if (!h.alive) tr.classList.add('down');
  if (state.selected.has(h.ip)) tr.classList.add('selected');

  const sel = td('c-sel');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = state.selected.has(h.ip);
  cb.setAttribute('aria-label', t('select_row', { ip: h.ip }));
  sel.appendChild(cb);
  tr.appendChild(sel);

  const ip4 = td('c-ip4', h.ip);
  if (h.self) {
    const tag = document.createElement('span');
    tag.className = 'self';
    tag.textContent = t('self_tag');
    ip4.appendChild(tag);
  }
  tr.appendChild(ip4);

  const v6 = h.ipv6 || [];
  const ip6 = td('c-ip6', v6[0] || '', v6.join('\n'));
  if (v6.length > 1) {
    const more = document.createElement('span');
    more.className = 'more';
    more.textContent = `+${v6.length - 1}`;
    ip6.appendChild(more);
  }
  tr.appendChild(ip6);

  tr.appendChild(td('c-mac', h.mac));
  tr.appendChild(td('c-host', h.hostname, h.hostname));

  const ping = td('c-ping');
  const wrap = document.createElement('span');
  wrap.className = 'ping';
  const dot = document.createElement('span');
  dot.className = 'dot ' + (h.alive ? 'up' : 'down');
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', t(h.alive ? 'dot_up' : 'dot_down'));
  wrap.appendChild(dot);
  const label = document.createElement('span');
  label.textContent = h.alive
    ? h.rtt == null ? t('ping_up') : `${h.rtt.toLocaleString(I18N[lang].locale, { maximumFractionDigits: h.rtt < 10 ? 1 : 0 })} ms`
    : t('ping_down');
  wrap.appendChild(label);
  ping.appendChild(wrap);
  if (!h.alive) ping.title = t('ping_down_title');
  tr.appendChild(ping);

  tr.appendChild(td('c-vendor', vendorText(h), vendorText(h)));
  tr.appendChild(td('c-dns', h.dnsName, h.dnsName));

  const ports = td('c-ports');
  for (const p of h.openPorts || []) {
    const chip = document.createElement('span');
    chip.className = 'port';
    chip.textContent = String(p.port);
    if (p.service) {
      const s = document.createElement('small');
      s.textContent = p.service;
      chip.appendChild(s);
    }
    ports.appendChild(chip);
  }
  const ps = h.portState;
  let note = '';
  if (ps === 'queued') note = t('p_queued');
  else if (ps === 'scanning') note = t('p_scanning');
  else if (ps === 'done' && !(h.openPorts || []).length) note = t('p_none');
  else if (ps === 'aborted') note = t('p_aborted');
  if (note) {
    const s = document.createElement('span');
    s.className = 'pstate';
    s.textContent = note;
    ports.appendChild(s);
  }
  tr.appendChild(ports);
  return tr;
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function render() {
  const list = visibleHosts();
  const frag = document.createDocumentFragment();
  for (const h of list) frag.appendChild(buildRow(h));
  el.rows.replaceChildren(frag);

  const total = state.hosts.size;
  const up = [...state.hosts.values()].filter((h) => h.alive).length;
  el.count.textContent = total ? t('count', total, up, list.length !== total ? list.length : null, fmt, devices) : '';

  const visibleIps = list.map((h) => h.ip);
  const selVisible = visibleIps.filter((ip) => state.selected.has(ip)).length;
  el.selAll.checked = visibleIps.length > 0 && selVisible === visibleIps.length;
  el.selAll.indeterminate = selVisible > 0 && selVisible < visibleIps.length;

  document.querySelectorAll('th.sortable').forEach((th) => {
    if (th.dataset.key === state.sortKey) th.setAttribute('aria-sort', state.sortDir === 1 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  });
  renderEmpty(list.length);
  updatePortControls();
}

function renderEmpty(shown) {
  const total = state.hosts.size;
  if (shown === undefined) shown = el.rows.children.length;
  if (shown > 0) {
    el.empty.hidden = true;
    return;
  }
  el.empty.hidden = false;
  const p = document.createElement('p');
  const strong = document.createElement('strong');
  if (total > 0) {
    strong.textContent = t('empty_filter_title');
    p.append(strong, t('empty_filter_body'));
  } else if (state.busy === 'hosts') {
    strong.textContent = t('empty_scanning_title');
    p.append(strong, t('empty_scanning_body'));
  } else if (state.net && !state.net.ok) {
    strong.textContent = t('empty_nonet_title');
    p.append(strong, t('empty_nonet_body'));
  } else {
    strong.textContent = t('empty_start_title');
    p.append(strong, t('empty_start_body', { target: el.subnets.value.trim() || t('your_network') }));
  }
  el.empty.replaceChildren(p);
}

function portTargets() {
  const sel = [...state.selected].filter((ip) => state.hosts.has(ip));
  const ips = sel.length ? sel : [...state.hosts.keys()];
  ips.sort((a, b) => state.hosts.get(a).ipInt - state.hosts.get(b).ipInt);
  return { ips, selected: sel.length > 0 };
}

function updatePortControls() {
  const mode = portMode();
  el.customPorts.disabled = mode !== 'custom' || Boolean(state.busy);
  const { ips, selected } = portTargets();
  el.portBtn.disabled = Boolean(state.busy) || ips.length === 0;
  document.querySelectorAll('input[name="portMode"]').forEach((r) => (r.disabled = Boolean(state.busy)));
  el.portTargetHint.textContent = !ips.length
    ? '\u00a0'
    : selected
      ? t('n_selected', { n: fmt(ips.length) })
      : t('all_devices', ips.length, fmt);
}

/* ---------- acties ---------- */
async function startScan() {
  if (state.busy) return;
  state.subnetError = null;
  renderSubnetHint();
  const res = await jb.startScan(el.subnets.value);
  if (!res.ok) {
    state.subnetError = () => errorText(res);
    renderSubnetHint();
    el.subnets.focus();
    return;
  }
  state.hosts.clear();
  state.selected.clear();
  setBusy('hosts');
  setProgress(0);
  setStatus(() => t('st_scanning', { done: fmt(0), total: fmt(res.total), found: fmt(0) }));
  render();
}

async function startPorts() {
  if (state.busy) return;
  const { ips } = portTargets();
  const mode = portMode();
  const res = await jb.startPorts({ ips, mode, custom: el.customPorts.value });
  if (!res.ok) {
    setStatus(() => errorText(res), true);
    if (mode === 'custom') el.customPorts.focus();
    return;
  }
  for (const ip of ips) {
    const h = state.hosts.get(ip);
    if (h) {
      h.openPorts = [];
      h.portState = 'queued';
    }
  }
  setBusy('ports');
  setProgress(0);
  setStatus(() => t('st_port_start', fmt(res.portCount), devices(res.hostCount)));
  render();
}

async function stop() {
  if (!state.busy) return;
  setStatus(() => t('st_stopping'));
  await jb.stop();
}

/* ---------- gebeurtenissen uit het hoofdproces ---------- */
jb.onEvent((e) => {
  switch (e.type) {
    case 'update:available':
      updateVersion = e.version;
      renderUpdateChip();
      break;
    case 'update:progress':
      if (e.stage === 'download') {
        setProgress(e.total ? e.done / e.total : 0);
        setStatus(() => t('st_update_download', { pct: e.total ? Math.round((e.done / e.total) * 100) : 0 }));
      } else if (e.stage === 'failed') {
        setProgress(0);
        setStatus(() => t('st_update_failed'), true);
      } else {
        setStatus(() => t('st_update_' + e.stage));
      }
      break;
    case 'host': {
      const prev = state.hosts.get(e.host.ip) || {};
      state.hosts.set(e.host.ip, { ...prev, ...e.host });
      scheduleRender();
      break;
    }
    case 'scan:progress':
      setProgress(e.total ? e.done / e.total : 0);
      if (state.busy === 'hosts' && e.done < e.total) {
        setStatus(() => t('st_scanning', { done: fmt(e.done), total: fmt(e.total), found: fmt(e.found) }));
      }
      break;
    case 'scan:phase':
      setStatus(() => t('st_names'));
      break;
    case 'scan:done': {
      setBusy(null);
      setProgress(0);
      const n = state.hosts.size;
      const up = [...state.hosts.values()].filter((h) => h.alive).length;
      if (e.error) setStatus(() => t('st_scan_failed', { error: e.error }), true);
      else setStatus(() => t('st_scan_done', e.aborted, devices(n), fmt(up)));
      render();
      break;
    }
    case 'ports:hostStart': {
      const h = state.hosts.get(e.ip);
      if (h) h.portState = 'scanning';
      scheduleRender();
      break;
    }
    case 'ports:open': {
      const h = state.hosts.get(e.ip);
      if (h) {
        h.openPorts = (h.openPorts || []).filter((p) => p.port !== e.port);
        h.openPorts.push({ port: e.port, service: e.service });
        h.openPorts.sort((a, b) => a.port - b.port);
      }
      scheduleRender();
      break;
    }
    case 'ports:hostDone': {
      const h = state.hosts.get(e.ip);
      if (h) h.portState = 'done';
      scheduleRender();
      break;
    }
    case 'ports:progress':
      setProgress(e.total ? e.done / e.total : 0);
      if (state.busy === 'ports' && e.done < e.total) {
        setStatus(() => t('st_port_progress', { done: fmt(e.done), total: fmt(e.total) }));
      }
      break;
    case 'ports:done': {
      for (const h of state.hosts.values()) {
        if (h.portState === 'queued' || h.portState === 'scanning') h.portState = 'aborted';
      }
      const open = [...state.hosts.values()].reduce((s, h) => s + (h.openPorts || []).length, 0);
      setBusy(null);
      setProgress(0);
      if (e.error) setStatus(() => t('st_ports_failed', { error: e.error }), true);
      else setStatus(() => t('st_ports_done', e.aborted, open, fmt));
      render();
      break;
    }
  }
});

/* ---------- bediening ---------- */
el.play.addEventListener('click', startScan);
el.stop.addEventListener('click', stop);
el.portBtn.addEventListener('click', startPorts);
el.lang.addEventListener('change', () => setLanguage(el.lang.value));
el.netChip.addEventListener('click', () => {
  if (!state.busy) detectNetwork();
});
el.subnets.addEventListener('input', () => {
  state.subnetTouched = true;
  if (!state.hosts.size) renderEmpty();
});
el.subnets.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') startScan();
});
el.customPorts.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') startPorts();
});
el.filter.addEventListener('input', render);
el.onlyUp.addEventListener('change', render);
document.querySelectorAll('input[name="portMode"]').forEach((r) =>
  r.addEventListener('change', () => {
    updatePortControls();
    if (portMode() === 'custom') el.customPorts.focus();
  })
);
document.querySelectorAll('th.sortable').forEach((th) =>
  th.querySelector('button').addEventListener('click', () => {
    if (state.sortKey === th.dataset.key) state.sortDir *= -1;
    else {
      state.sortKey = th.dataset.key;
      state.sortDir = 1;
    }
    render();
  })
);
el.rows.addEventListener('change', (ev) => {
  if (ev.target.type !== 'checkbox') return;
  const tr = ev.target.closest('tr');
  const ip = tr.dataset.ip;
  if (ev.target.checked) state.selected.add(ip);
  else state.selected.delete(ip);
  tr.classList.toggle('selected', ev.target.checked);
  render();
});
el.selAll.addEventListener('change', () => {
  for (const h of visibleHosts()) {
    if (el.selAll.checked) state.selected.add(h.ip);
    else state.selected.delete(h.ip);
  }
  render();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && state.busy) stop();
});

(async function init() {
  const meta = await jb.meta();
  state.commonPortCount = meta.commonPortCount;
  setLanguage(initialLanguage());
  await detectNetwork();
  render();
})();
