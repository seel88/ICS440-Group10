/* Registrar page: issue and revoke through MetaMask. Reads use the pinned registry. */
(function () {
  'use strict';
  const { $, el } = G10UI;
  const cfg = window.G10_CONFIG;
  let reg = null, signer = null, account = null, isRegistrar = false, writer = null, working = false, lastIssued = null;

  /* ---------- small helpers ---------- */
  const storeKey = () => 'g10-issued-' + (reg ? reg.address : 'none');
  function loadMine() { try { return JSON.parse(localStorage.getItem(storeKey()) || '[]'); } catch { return []; } }
  function saveMine(list) { try { localStorage.setItem(storeKey(), JSON.stringify(list)); } catch {} renderMine(); }
  function upsertMine(file) {
    const list = loadMine().filter(f => f.fields[0] !== file.fields[0] || f.hash !== file.hash);
    list.unshift(file); saveMine(list);
  }
  function renderMine() {
    const list = loadMine();
    if (!list.length) { $('mine').replaceChildren(el('tr', {}, el('td', { colspan: 3, class: 'empty' }, 'Nothing issued from this browser yet.'))); return; }
    $('mine').replaceChildren(...list.map(f => el('tr', {},
      el('td', {}, f.fields[0], el('br'), el('small', {}, f.fields[1])),
      el('td', {}, f.issuanceTx ? G10UI.txLink(f.issuanceTx) : el('span', { class: 'empty' }, 'signed, not sent')),
      el('td', {}, (() => { const b = el('button', { type: 'button', class: 'quiet' }, 'Download'); b.onclick = () => G10UI.download(f.fields[0] + '.credential.json', f); return b; })()))));
  }

  function steps(listId) {
    const list = $(listId); list.hidden = false;
    list.querySelectorAll('li').forEach(li => { li.className = ''; });
    let current = null;
    return {
      go(name) { if (current) current.className = 'done'; current = list.querySelector('[data-step="' + name + '"]'); current.className = 'doing'; },
      done() { if (current) current.className = 'done'; current = null; },
      fail() { if (current) current.className = 'failed'; current = null; }
    };
  }
  function notice(id, kind, ...content) { const n = $(id); n.className = 'notice' + (kind ? ' ' + kind : ''); n.replaceChildren(...content.filter(c => c !== '')); }

  function refreshButtons() {
    const ready = !!reg && !working;
    $('connect').disabled = !reg || working;
    $('issue-btn').disabled = !ready || !signer;
    $('revoke-btn').disabled = !ready || !signer || (isRegistrar && !$('r-confirm').checked);
    $('r-check').disabled = !ready;
    $('issue-btn').textContent = signer && !isRegistrar ? 'Dry run: try to issue' : 'Sign and issue';
    $('revoke-btn').textContent = signer && !isRegistrar ? 'Dry run: try to revoke' : 'Revoke credential';
  }
  function setWorking(on) { working = on; refreshButtons(); }

  async function until(fn, tries = 10, ms = 2000) {
    for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, ms)); }
    return null;
  }

  /* ---------- wallet ---------- */
  async function connect() {
    if (!window.ethereum) { $('wallet').textContent = 'MetaMask was not found. Open this page in a browser with the MetaMask extension.'; return; }
    setWorking(true);
    try {
      await window.ethereum.request({ method: 'eth_requestAccounts' });
      const hex = '0x' + Number(cfg.chainId).toString(16);
      try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
      catch (e) { throw new G10Core.UserError('Switch MetaMask to ' + cfg.network + ' and try again.'); }
      const provider = new ethers.BrowserProvider(window.ethereum);
      if ((await provider.getNetwork()).chainId !== BigInt(cfg.chainId)) throw new G10Core.UserError('MetaMask is not on ' + cfg.network + '.');
      signer = await provider.getSigner();
      account = ethers.getAddress(await signer.getAddress());
      isRegistrar = account === reg.registrar;
      writer = new ethers.Contract(reg.address, G10Core.ABI, signer);
      $('wallet').replaceChildren('Connected as ', G10UI.addrLink(account), ' on ' + cfg.network + '. ',
        isRegistrar ? el('strong', {}, 'This is the registrar account.')
                    : el('strong', { style: 'color:var(--fail)' }, 'This is not the registrar account. Writes are disabled; buttons run a free dry run instead.'));
    } catch (e) {
      signer = null; $('wallet').textContent = G10Core.errorText(e);
    } finally { setWorking(false); }
  }
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on('accountsChanged', () => { if (signer) connect(); });
    window.ethereum.on('chainChanged', () => { if (signer) connect(); });
  }

  /* ---------- issue ---------- */
  function readIssueForm() {
    const built = G10Core.buildIssueFields({ id: $('i-id').value, name: $('i-name').value, program: $('i-program').value, date: $('i-date').value, gpa: $('i-gpa').value });
    let holder = null;
    const h = $('i-holder').value.trim();
    try { holder = ethers.getAddress(h); if (holder === ethers.ZeroAddress) throw 0; }
    catch { built.errors.push('Holder address must be a valid, nonzero Ethereum address.'); holder = null; }
    return { ...built, holder };
  }
  function updatePreimage() {
    const { fields, errors } = readIssueForm();
    const box = $('preimage');
    if (!fields[0]) { box.textContent = 'Fill in the fields to see the exact hashed text.'; return; }
    const txt = G10Core.INST_CODE + JSON.stringify(fields);
    box.replaceChildren(txt, el('br'), 'keccak256 = ', G10Core.credentialHash(fields));
    box.title = errors.join('\n');
  }

  async function issue() {
    const { fields, errors, holder } = readIssueForm();
    if (errors.length) { notice('issue-notice', 'error', errors.join(' ')); return; }
    $('issued-box').hidden = true;
    const id = fields[0], hash = G10Core.credentialHash(fields);
    setWorking(true);
    const s = steps('issue-steps');
    try {
      if (!isRegistrar) {
        $('issue-steps').hidden = true;
        try { await writer.issueCredential.staticCall(id, hash, holder); notice('issue-notice', 'error', 'Unexpected: the dry run was accepted.'); }
        catch (e) { notice('issue-notice', '', 'Dry run from ', el('span', { class: 'mono' }, account), ': ', G10Core.errorText(e).replace(/\.?$/, '.'), ' Nothing was sent and no gas was used.'); }
        return;
      }
      s.go('check');
      const state = await reg.contract.verifyCredential(id, hash);
      if (state.exists) throw new G10Core.UserError('ID "' + id + '" is already on the registry. Each ID can be issued only once.');

      s.go('sign');
      notice('issue-notice', '', 'MetaMask will ask you to sign the 32-byte credential hash. Signing costs no gas.');
      const signature = await signer.signMessage(ethers.getBytes(hash));
      if (G10Core.recoverSigner(hash, signature).address !== reg.registrar) throw new G10Core.UserError('The signature did not recover to the registrar address.');
      const file = G10Core.makeCredentialFile({ chainId: Number(cfg.chainId), network: cfg.network, contract: reg.address, fields, hash, signature, holder });
      upsertMine(file);

      s.go('send');
      await writer.issueCredential.staticCall(id, hash, holder);
      notice('issue-notice', '', 'Approve the issue transaction in MetaMask. It needs a little Sepolia ETH for gas.');
      const tx = await writer.issueCredential(id, hash, holder);
      file.issuanceTx = tx.hash; upsertMine(file);

      s.go('wait');
      notice('issue-notice', '', 'Sent ', G10UI.txLink(tx.hash), '. Waiting for a block…');
      const receipt = await tx.wait(1);
      if (!receipt || receipt.status !== 1) throw new G10Core.UserError('The issue transaction failed on-chain.');
      const seen = await until(async () => { const v = await reg.contract.verifyCredential(id, hash); return v.exists && v.hashMatches && v.active; });
      s.done();
      lastIssued = file;
      notice('issue-notice', 'ok', 'Issued ' + id + ' in block ' + receipt.blockNumber + ', transaction ', G10UI.txLink(tx.hash), '.',
        seen ? ' The registry now reports it as active.' : ' The public node has not caught up yet; check it in the verifier in a minute.');
      $('issued-box').hidden = false;
      G10UI.renderQR($('issued-qr'), G10Core.qrPayload(fields, signature));
      $('verify-link').href = 'index.html#id=' + encodeURIComponent(id);
    } catch (e) {
      s.fail(); notice('issue-notice', 'error', G10Core.errorText(e));
    } finally { setWorking(false); }
  }

  /* ---------- revoke ---------- */
  async function showRevokeStatus() {
    const id = $('r-id').value.trim();
    const dl = $('r-record');
    if (!id) { dl.hidden = true; return null; }
    const rec = await G10Core.lookup(reg, id);
    dl.hidden = false;
    if (!rec.exists) { dl.replaceChildren(el('dt', {}, 'Status'), el('dd', {}, 'Unknown: this ID was never issued.')); return rec; }
    G10UI.renderRecord(dl, rec);
    return rec;
  }

  async function revoke() {
    const id = $('r-id').value.trim();
    if (!id) { notice('revoke-notice', 'error', 'Enter the credential ID to revoke.'); return; }
    setWorking(true);
    const s = steps('revoke-steps');
    try {
      if (!isRegistrar) {
        $('revoke-steps').hidden = true;
        await showRevokeStatus();
        try { await writer.revokeCredential.staticCall(id); notice('revoke-notice', 'error', 'Unexpected: the dry run was accepted.'); }
        catch (e) { notice('revoke-notice', '', 'Dry run from ', el('span', { class: 'mono' }, account), ': ', G10Core.errorText(e).replace(/\.?$/, '.'), ' Nothing was sent and no gas was used.'); }
        return;
      }
      s.go('check');
      const rec = await showRevokeStatus();
      if (!rec.exists) throw new G10Core.UserError('ID "' + id + '" was never issued, so it cannot be revoked.');
      if (!rec.active) throw new G10Core.UserError('ID "' + id + '" is already revoked.');
      s.go('send');
      await writer.revokeCredential.staticCall(id);
      notice('revoke-notice', '', 'Approve the revoke transaction in MetaMask.');
      const tx = await writer.revokeCredential(id);
      s.go('wait');
      notice('revoke-notice', '', 'Sent ', G10UI.txLink(tx.hash), '. Waiting for a block…');
      const receipt = await tx.wait(1);
      if (!receipt || receipt.status !== 1) throw new G10Core.UserError('The revoke transaction failed on-chain.');
      await until(async () => !(await G10Core.lookup(reg, id)).active);
      await showRevokeStatus();
      s.done();
      $('r-confirm').checked = false;
      notice('revoke-notice', 'ok', 'Revoked ' + id + ' in block ' + receipt.blockNumber + ', transaction ', G10UI.txLink(tx.hash), '.');
    } catch (e) {
      s.fail(); notice('revoke-notice', 'error', G10Core.errorText(e));
    } finally { setWorking(false); }
  }

  /* ---------- wiring ---------- */
  ['i-id', 'i-name', 'i-program', 'i-date', 'i-gpa', 'i-holder'].forEach(i => $(i).addEventListener('input', updatePreimage));
  $('connect').addEventListener('click', connect);
  $('issue-form').addEventListener('submit', ev => { ev.preventDefault(); issue(); });
  $('revoke-form').addEventListener('submit', ev => { ev.preventDefault(); revoke(); });
  $('r-confirm').addEventListener('change', refreshButtons);
  $('r-id').addEventListener('input', () => { $('r-record').hidden = true; $('r-confirm').checked = false; notice('revoke-notice', ''); refreshButtons(); });
  $('r-check').addEventListener('click', async () => {
    setWorking(true);
    try { await showRevokeStatus(); notice('revoke-notice', '', ''); } catch (e) { notice('revoke-notice', 'error', G10Core.errorText(e)); }
    finally { setWorking(false); }
  });
  $('download-btn').addEventListener('click', () => { if (lastIssued) G10UI.download(lastIssued.fields[0] + '.credential.json', lastIssued); });

  refreshButtons();
  updatePreimage();
  (async () => {
    try { reg = await G10UI.connectRegistry('registry'); } catch { return; }
    renderMine(); refreshButtons();
  })();
})();
