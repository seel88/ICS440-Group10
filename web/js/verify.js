/* Public verification reads through a Sepolia RPC. MetaMask is used only for the optional fee. */
(function () {
  'use strict';
  const { $, el } = G10UI;
  let reg = null, loaded = null, busy = false, run = 0;
  let payingFee = false, feeEligible = false, feeSubmitted = false;
  const fieldIds = ['f0', 'f1', 'f2', 'f3', 'f4'];

  $('seal').append(G10UI.sealSVG());
  $('fee-amount').textContent = G10Fee.amount + ' Sepolia ETH';

  function updateFeeButton() {
    $('fee-btn').disabled = busy || payingFee || feeSubmitted || !feeEligible;
  }

  $('fee-btn').addEventListener('click', async () => {
    if (busy || payingFee || feeSubmitted || !feeEligible) return;
    const status = $('fee-status');
    payingFee = true;
    updateFeeButton();
    status.className = 'notice';
    status.textContent = 'Approve the optional transfer in MetaMask.';
    let tx;
    try {
      tx = await G10Fee.send(window.ethereum, reg.registrar);
      feeSubmitted = true;
      status.replaceChildren('Submitted on Sepolia. Awaiting confirmation. ', G10UI.txLink(tx.hash));
      const receipt = await tx.wait(1, 90000);
      if (!receipt || receipt.status !== 1) throw new Error('Transfer did not confirm.');
      status.className = 'notice ok';
      status.replaceChildren('Fee confirmed on Sepolia in block ' + receipt.blockNumber + '. ', G10UI.txLink(receipt.hash));
    } catch (e) {
      status.className = 'notice error';
      status.replaceChildren(tx ? 'Check the transfer status on Etherscan. ' : G10Core.errorText(e));
      if (tx) status.append(G10UI.txLink(tx.hash));
    } finally {
      payingFee = false;
      updateFeeButton();
    }
  });

  const HEAD = {
    VALID: ['Authentic credential', 'The data matches the registry record, the credential is active, and the registrar\'s wallet signed it.'],
    ALTERED: ['Data does not match', 'The presented data differs from what the registrar issued. Do not accept this credential.'],
    BAD_SIGNATURE: ['Signature not from the registrar', 'The data is on the registry, but the signature was not produced by the registrar\'s wallet. Do not accept this copy.'],
    REVOKED: ['Credential revoked', 'This is a genuine record, but the registrar has revoked it. It is no longer valid.'],
    UNKNOWN: ['Unknown credential', 'No credential with this ID was issued by the Group 10 registry.'],
    ACTIVE: ['Issued and active', 'This ID is on the registry and has not been revoked. Open the holder\'s credential file to check that their data is genuine.'],
    LOOKUP_REVOKED: ['Credential revoked', 'This ID is on the registry but the registrar has revoked it.']
  };

  function setVerdict(state, subject, extra) {
    const v = $('verdict');
    const key = state === 'LOOKUP_REVOKED' ? 'REVOKED' : state;
    v.dataset.state = state === 'busy' ? 'busy' : key;
    if (state === 'busy') { $('verdict-h').textContent = 'Checking ' + G10UI.$('verdict-h').dataset.what + '…'; $('verdict-text').textContent = 'Reading the registry on Sepolia.'; }
    else { $('verdict-h').textContent = HEAD[state][0]; $('verdict-text').textContent = HEAD[state][1] + (extra ? ' ' + extra : ''); }
    const mark = document.querySelector('#seal .seal-mark');
    const good = state === 'VALID' || state === 'ACTIVE', bad = HEAD[key] && !good;
    if (mark) { mark.textContent = good ? '✓' : bad && state !== 'busy' ? '✕' : 'G10'; mark.setAttribute('font-size', good || bad ? '40' : '18'); }
    $('verdict-subject').hidden = !subject;
    $('verdict-subject').textContent = subject || '';
  }

  function setBusy(on, what) {
    busy = on;
    document.querySelectorAll('button:not(#fee-btn), #file, #qr-image').forEach(b => { b.disabled = on || (!reg && b.id !== 'scan-btn'); });
    updateFeeButton();
    if (on) { $('verdict-h').dataset.what = what; setVerdict('busy'); }
  }

  function showError(e) {
    $('verdict').dataset.state = 'UNKNOWN';
    $('verdict-h').textContent = 'Check could not finish';
    $('verdict-text').textContent = G10Core.errorText(e);
    $('verdict-subject').hidden = true;
  }

  function clearResult() {
    run++;
    feeEligible = false;
    if (!payingFee && !feeSubmitted) {
      $('fee-box').hidden = true;
      $('fee-status').textContent = '';
    }
    updateFeeButton();
    $('checks').hidden = true; $('record-box').hidden = true; $('qr-box').hidden = true;
  }

  async function showRecordAndHistory(rec) {
    const mine = ++run;
    $('record-box').hidden = false;
    G10UI.renderRecord($('record'), rec);
    $('history').replaceChildren(el('li', { class: 'empty' }, 'Loading history from the registry events…'));
    try { const ev = await G10Core.history(reg, rec.id); if (mine === run) G10UI.renderHistory($('history'), ev); }
    catch (e) { if (mine === run) $('history').replaceChildren(el('li', { class: 'empty' }, 'History unavailable: ' + G10Core.errorText(e))); }
  }

  async function doLookup(id) {
    if (!reg || busy) return;
    clearResult();
    setBusy(true, 'ID');
    try {
      const rec = await G10Core.lookup(reg, id);
      if (!rec.exists) { setVerdict('UNKNOWN', 'Credential ID ' + rec.id); return; }
      setVerdict(rec.active ? 'ACTIVE' : 'LOOKUP_REVOKED', 'Credential ID ' + rec.id);
      setBusy(false);
      await showRecordAndHistory(rec);
    } catch (e) { showError(e); }
    finally { setBusy(false); }
  }

  function presentedFromForm() {
    return { fields: fieldIds.map(i => $(i).value), signature: $('sig').value.trim(), hash: loaded && !anyEdited() ? loaded.hash : null };
  }
  const anyEdited = () => fieldIds.some(i => $(i).classList.contains('edited'));

  function markEdits() {
    fieldIds.forEach((i, n) => $(i).classList.toggle('edited', !!loaded && $(i).value !== loaded.fields[n]));
  }

  async function doVerify() {
    if (!reg || busy) return;
    clearResult();
    let presented;
    try { presented = presentedFromForm(); G10Core.assertFields(presented.fields); }
    catch (e) { showError(e); return; }
    setBusy(true, 'credential');
    try {
      const r = await G10Core.verifyFull(reg, presented);
      const f = presented.fields;
      setVerdict(r.verdict, f[1] + ', ' + f[2] + ', graduated ' + f[3].replace(/-/g, '\u2011') + ', GPA ' + f[4] + ' (' + f[0] + ')',
        r.verdict === 'REVOKED' ? 'Revoked on ' + new Date(r.record.revokedAt * 1000).toISOString().slice(0, 10) + '.' : '');
      $('checks').hidden = false;
      $('checks').replaceChildren(...r.checks.map(c => el('li', { class: c.ok ? 'yes' : 'no' },
        el('span', { class: 'mark', 'aria-label': c.ok ? 'passed' : 'failed' }, c.ok ? '✓' : '✕'),
        el('span', { class: 'label' }, c.label), el('span', { class: 'detail' }, c.detail))));
      if (r.verdict === 'VALID') {
        if (G10_CONFIG.chainId === 11155111) {
          feeEligible = true;
          $('fee-box').hidden = false;
        }
        $('qr-box').hidden = false;
        G10UI.renderQR($('qr'), G10Core.qrPayload(f, presented.signature));
      }
      setBusy(false);
      if (r.record.exists) await showRecordAndHistory(r.record);
    } catch (e) { showError(e); }
    finally { setBusy(false); }
  }

  function loadPresented(text, source) {
    const n = $('load-notice');
    try {
      const p = G10Core.parseCredentialText(text);
      if (!p.fields) { $('lookup-id').value = p.id; n.className = 'notice'; n.textContent = 'The QR code holds only an ID. Checking its status.'; doLookup(p.id); return; }
      loaded = { fields: p.fields.slice(), hash: p.hash };
      fieldIds.forEach((i, k) => { $(i).value = p.fields[k]; });
      $('sig').value = p.signature || '';
      markEdits();
      n.className = 'notice ok';
      n.textContent = 'Loaded ' + p.fields[0] + ' from ' + source + '.' +
        (p.contract && reg && p.contract.toLowerCase() !== reg.address.toLowerCase() ? ' The file names a different contract; it is ignored and only the pinned registry is trusted.' : '');
      doVerify();
    } catch (e) { n.className = 'notice error'; n.textContent = G10Core.errorText(e); }
  }

  /* QR decoding: camera or image file, both through jsQR. */
  function decodeCanvas(canvas) {
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const img = g.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(img.data, img.width, img.height);
    return code ? code.data : null;
  }

  $('qr-image').addEventListener('change', async ev => {
    const file = ev.target.files[0]; ev.target.value = '';
    if (!file) return;
    const bmp = await createImageBitmap(file);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    const data = decodeCanvas(c);
    if (data) loadPresented(data, 'the QR image');
    else { $('load-notice').className = 'notice error'; $('load-notice').textContent = 'No QR code was found in that image. Try a sharper, uncropped picture.'; }
  });

  let stream = null;
  async function stopScan() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; $('scanner').hidden = true; $('scan-btn').textContent = 'Scan QR code';
  }
  $('scan-btn').addEventListener('click', async () => {
    if (stream) return stopScan();
    const n = $('load-notice');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch (e) { n.className = 'notice error'; n.textContent = 'Camera unavailable: ' + (e.message || e.name) + '. Use "QR from image" instead.'; return; }
    const v = $('scanner'); v.srcObject = stream; v.hidden = false; await v.play();
    $('scan-btn').textContent = 'Stop scanning';
    n.className = 'notice'; n.textContent = 'Hold the QR code in front of the camera.';
    const c = document.createElement('canvas');
    const tick = () => {
      if (!stream) return;
      if (v.videoWidth) {
        c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
        const data = decodeCanvas(c);
        if (data) { stopScan(); loadPresented(data, 'the camera'); return; }
      }
      requestAnimationFrame(tick);
    };
    tick();
  });

  $('file').addEventListener('change', async ev => {
    const file = ev.target.files[0]; ev.target.value = '';
    if (file) loadPresented(await file.text(), file.name);
  });
  $('sample-btn').addEventListener('click', async () => {
    const r = await fetch('samples/G10-001.credential.json', { cache: 'no-store' });
    loadPresented(await r.text(), 'the sample file');
  });
  fieldIds.forEach(i => $(i).addEventListener('input', markEdits));
  $('lookup-form').addEventListener('submit', ev => { ev.preventDefault(); doLookup($('lookup-id').value); });
  $('verify-form').addEventListener('submit', ev => { ev.preventDefault(); doVerify(); });

  (async () => {
    setBusy(true, 'registry'); $('verdict').dataset.state = 'idle';
    $('verdict-h').textContent = 'Waiting for a credential';
    $('verdict-text').textContent = 'Look up an ID, or open a credential file to run the full check.';
    try { reg = await G10UI.connectRegistry('registry'); }
    catch (e) { setBusy(false); return; }
    setBusy(false);
    fetch('samples/G10-001.credential.json', { method: 'HEAD', cache: 'no-store' }).then(r => { $('sample-btn').hidden = !r.ok; }).catch(() => {});
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('id')) { $('lookup-id').value = h.get('id'); doLookup(h.get('id')); }
  })();
})();
