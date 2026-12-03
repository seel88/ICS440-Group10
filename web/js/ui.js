/* Shared page helpers for the verifier and registrar pages. */
(function () {
  'use strict';
  const cfg = window.G10_CONFIG;
  const $ = id => document.getElementById(id);

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  }

  /* Guilloche rosette: the registry's seal. Drawn once, coloured by CSS. */
  function sealSVG() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-100 -100 200 200');
    svg.setAttribute('aria-hidden', 'true');
    const path = (d, w, o) => { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', w); p.setAttribute('opacity', o); svg.append(p); };
    const rose = (R, r, d, turns, scale) => {
      let s = '';
      for (let i = 0; i <= 1440; i++) {
        const t = i / 1440 * Math.PI * 2 * turns;
        const x = ((R - r) * Math.cos(t) + d * Math.cos((R - r) / r * t)) * scale;
        const y = ((R - r) * Math.sin(t) - d * Math.sin((R - r) / r * t)) * scale;
        s += (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
      }
      return s;
    };
    path(rose(96, 32, 30, 1, 0.98), 1.3, 1);
    path(rose(80, 30, 22, 3, 0.95), 1, 0.8);
    path(rose(50, 20, 14, 2, 1.15), 1, 0.7);
    const circ = (r, w) => { const c = document.createElementNS(ns, 'circle'); c.setAttribute('r', r); c.setAttribute('fill', 'none'); c.setAttribute('stroke', 'currentColor'); c.setAttribute('stroke-width', w); svg.append(c); };
    circ(99, 2); circ(36, 1.6);
    const disc = document.createElementNS(ns, 'circle'); disc.setAttribute('r', 34); disc.setAttribute('fill', '#fff'); svg.append(disc);
    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('text-anchor', 'middle'); txt.setAttribute('dy', '.35em'); txt.setAttribute('fill', 'currentColor');
    txt.setAttribute('font-family', 'Spectral, Georgia, serif'); txt.setAttribute('font-size', '18'); txt.setAttribute('class', 'seal-mark'); txt.setAttribute('font-weight', '600');
    txt.textContent = 'G10';
    svg.append(txt);
    return svg;
  }

  const short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
  const txLink = h => el('a', { href: cfg.explorer + '/tx/' + h, target: '_blank', rel: 'noopener', class: 'mono' }, short(h));
  const addrLink = a => el('a', { href: cfg.explorer + '/address/' + a, target: '_blank', rel: 'noopener', class: 'mono', title: a }, a);
  const fmtTime = s => s ? new Date(s * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) + ' (' + new Date(s * 1000).toISOString().replace('.000Z', 'Z') + ')' : '—';

  async function connectRegistry(stripId) {
    const strip = $(stripId);
    strip.className = 'registry';
    strip.replaceChildren(el('span', { class: 'dot' }), 'Connecting to ' + cfg.network + '…');
    try {
      let reg;
      const failures = [];
      const sources = cfg.rpcUrls.map(url => ({ url, wallet: null }));
      if (window.ethereum) sources.push({ url: null, wallet: window.ethereum });
      for (const { url, wallet } of sources) {
        let provider;
        try {
          provider = await G10Core.getReadProvider({ ...cfg, rpcUrls: url ? [url] : [] }, { wallet });
          reg = await G10Core.loadRegistry(provider, cfg);
          break;
        } catch (err) {
          failures.push((url || 'Wallet') + ' — ' + G10Core.errorText(err));
          if (provider) provider.destroy();
        }
      }
      if (!reg) throw new Error(failures.join(' | ') || 'No read provider configured.');
      strip.className = 'registry ok';
      strip.replaceChildren(el('span', { class: 'dot' }),
        el('strong', {}, reg.institutionName), ' registry ', addrLink(reg.address), ' on ' + cfg.network + '. ',
        el('span', {}, 'Pinned to deployment ', txLink(reg.deploymentTx), ', registrar ', el('span', { class: 'mono', title: reg.registrar }, short(reg.registrar)), '.'),
        reg.staleDeploymentTx ? el('span', { class: 'stale', title: reg.deploymentTx },
          'The handoff\'s deployment hash ', el('span', { class: 'mono' }, short(reg.staleDeploymentTx)),
          ' could not be confirmed. The verified creation transaction is ', el('span', { class: 'mono' }, reg.deploymentTx), '.') : null);
      if (reg.staleDeploymentTx) console.warn('[G10] Configured deploymentTx ' + reg.staleDeploymentTx + ' not found; real deployment tx is ' + reg.deploymentTx);
      return reg;
    } catch (e) {
      strip.className = 'registry bad';
      strip.replaceChildren(el('span', { class: 'dot' }), el('strong', {}, 'Registry unavailable. '), G10Core.errorText(e));
      throw e;
    }
  }

  function renderQR(container, text) {
    const qr = qrcode(0, 'M');
    qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount(), q = 4, px = 6;
    const c = document.createElement('canvas');
    c.width = c.height = (n + 2 * q) * px;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#1b2838';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect((k + q) * px, (r + q) * px, px, px);
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'QR code for this credential');
    container.replaceChildren(c);
    return c;
  }

  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2) + '\n'], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function renderHistory(list, events) {
    if (!events.length) { list.replaceChildren(el('li', { class: 'empty' }, 'No issue or revoke events found.')); return; }
    list.replaceChildren(...events.map(e => el('li', { class: e.type === 'Revoked' ? 'revoked' : '' },
      el('div', { class: 'what' }, e.type === 'Issued' ? 'Issued' : 'Revoked', ' by the registrar'),
      el('div', { class: 'when' }, fmtTime(e.timestamp), ', block ' + e.blockNumber + ', tx ', txLink(e.txHash)),
      e.hash ? el('div', { class: 'when' }, 'Hash ', el('span', { class: 'mono' }, e.hash)) : null)));
  }

  function renderRecord(dl, rec) {
    const rows = [
      ['Status', el('span', { class: 'pill ' + (rec.active ? 'active' : 'revoked') }, rec.active ? 'Active' : 'Revoked')],
      ['Issued', fmtTime(rec.issuedAt)],
      ['Revoked', rec.revokedAt ? fmtTime(rec.revokedAt) : 'Not revoked'],
      ['Holder', addrLink(rec.holder)],
      ['Issuer', addrLink(rec.issuer)],
      ['On-chain hash', el('span', { class: 'mono' }, rec.hash)]
    ];
    dl.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
  }

  window.G10UI = { $, el, sealSVG, short, txLink, addrLink, fmtTime, connectRegistry, renderQR, download, renderHistory, renderRecord };
})();
