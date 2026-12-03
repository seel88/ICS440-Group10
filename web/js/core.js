/*
 * ICS 440 Group 10 - shared credential logic (browser and Node).
 * Hash convention (agreed with Student 1, see WALEED.md):
 *   hash = keccak256(UTF-8( instCode + JSON.stringify([id, name, program, date, gpa]) ))
 *   signature = personal_sign over the 32 digest bytes by the registrar wallet.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(globalThis.ethers || require('ethers'));
  else root.G10Core = factory(root.ethers);
})(typeof self !== 'undefined' ? self : this, function (ethers) {
  'use strict';

  const INST_CODE = '2f001eab';
  const INSTITUTION_NAME = 'KFUPM-' + INST_CODE;
  const FIELD_NAMES = ['Credential ID', 'Student name', 'Program', 'Graduation date', 'GPA'];
  const FILE_TYPE = 'ICS440-G10-credential';

  const ABI = [
    'constructor(string name)',
    'event InstitutionRegistered(address indexed registrar, string name, string code)',
    'event CredentialIssued(string id, bytes32 credentialHash, address indexed holder, string code)',
    'event CredentialRevoked(string id, string code)',
    'function instCode() view returns (string)',
    'function institutionName() view returns (string)',
    'function registrar() view returns (address)',
    'function issueCredential(string id, bytes32 credentialHash, address holder)',
    'function revokeCredential(string id)',
    'function verifyCredential(string id, bytes32 presentedHash) view returns (bool exists, bool active, bool hashMatches)',
    'function getCredentialDetails(string id) view returns (address issuer, tuple(bytes32 credentialHash, address holder, uint256 issuedAt, uint256 revokedAt) record)'
  ];
  const iface = new ethers.Interface(ABI);

  class UserError extends Error {}

  /* ---------- fields and hashing ---------- */

  function assertFields(fields) {
    if (!Array.isArray(fields) || fields.length !== 5 || !fields.every(f => typeof f === 'string'))
      throw new UserError('A credential must have exactly five text fields: ID, name, program, graduation date and GPA.');
    if (!fields[0]) throw new UserError('The credential ID is empty.');
    return fields.slice();
  }

  function preimage(fields) { return INST_CODE + JSON.stringify(assertFields(fields)); }
  function credentialHash(fields) { return ethers.id(preimage(fields)); }

  function isRealDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }

  /** Registrar-side validation and normalisation of a new credential. */
  function buildIssueFields(input) {
    const errors = [];
    const id = String(input.id || '').trim();
    const name = String(input.name || '').trim();
    const program = String(input.program || '').trim();
    const date = String(input.date || '').trim();
    const gpaRaw = String(input.gpa || '').trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) errors.push('Credential ID: use 1-64 letters, digits, dot, dash or underscore.');
    if (!name) errors.push('Student name is required.');
    if (!program) errors.push('Program is required.');
    if (!isRealDate(date)) errors.push('Graduation date must be a real date in YYYY-MM-DD form.');
    let gpa = '';
    if (!/^\d(\.\d{1,2})?$/.test(gpaRaw) || Number(gpaRaw) > 4) errors.push('GPA must be between 0.00 and 4.00 with at most two decimals.');
    else gpa = Number(gpaRaw).toFixed(2);
    return { fields: [id, name, program, date, gpa], errors };
  }

  /* ---------- credential files and QR payloads ---------- */

  function makeCredentialFile(c) {
    return {
      type: FILE_TYPE, version: 1,
      institution: INSTITUTION_NAME, network: c.network || 'Sepolia', chainId: c.chainId,
      contract: c.contract, fields: c.fields, hash: c.hash, signature: c.signature,
      holder: c.holder, issuanceTx: c.issuanceTx || null
    };
  }

  /** Compact payload for a QR code: fields + signature only. */
  function qrPayload(fields, signature) {
    return JSON.stringify({ t: 'g10c', v: 1, f: fields, s: signature });
  }

  /** Accepts a credential file, Student 1's handoff evidence, a QR payload, or a bare ID string. */
  function parseCredentialText(text) {
    text = String(text || '').trim();
    if (!text) throw new UserError('Nothing to read.');
    let obj;
    try { obj = JSON.parse(text); }
    catch { return { id: text }; }
    if (obj && obj.t === 'g10c') return { fields: assertFields(obj.f), signature: String(obj.s || '') };
    if (obj && Array.isArray(obj.fields)) {
      return {
        fields: assertFields(obj.fields), signature: String(obj.signature || ''),
        hash: obj.hash || null, holder: obj.holder || null, contract: obj.contract || null
      };
    }
    throw new UserError('This file is not a Group 10 credential. Expected "fields" and "signature".');
  }

  /* ---------- network ---------- */

  function withTimeout(promise, ms, what) {
    let t;
    return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ' timed out')), ms); })])
      .finally(() => clearTimeout(t));
  }

  /** First public RPC that answers with the expected chain id; falls back to the wallet if allowed. */
  async function getReadProvider(cfg, opts = {}) {
    const tried = [];
    for (const url of cfg.rpcUrls || []) {
      try {
        const p = new ethers.JsonRpcProvider(url, Number(cfg.chainId), { staticNetwork: true, batchMaxCount: 1 });
        const hex = await withTimeout(p.send('eth_chainId', []), 8000, url);
        if (BigInt(hex) !== BigInt(cfg.chainId)) { tried.push(url + ' (wrong network)'); continue; }
        p._g10Url = url;
        return p;
      } catch (e) { tried.push(url); }
    }
    if (opts.wallet) {
      const p = new ethers.BrowserProvider(opts.wallet);
      const net = await p.getNetwork();
      if (net.chainId === BigInt(cfg.chainId)) { p._g10Url = 'wallet'; return p; }
    }
    throw new UserError('Could not reach ' + cfg.network + '. Check your internet connection. Tried: ' + tried.join(', '));
  }

  /**
   * Pin the trusted registry: the configured address must be the contract created by the
   * configured deployment transaction, deployed by the registrar, with Group 10's name and code.
   */
  async function loadRegistry(provider, cfg) {
    if (!cfg.contract || !ethers.isAddress(cfg.contract))
      throw new UserError('No registry address is configured. Run configure.py with Student 1\'s handoff file (see README).');
    const address = ethers.getAddress(cfg.contract);
    const contract = new ethers.Contract(address, ABI, provider);
    const checks = [];
    const code = await provider.getCode(address);
    if (!code || code === '0x') throw new UserError('No contract exists at ' + address + ' on ' + cfg.network + '.');
    const [registrar, name, code8] = await Promise.all([contract.registrar(), contract.institutionName(), contract.instCode()]);
    if (name !== INSTITUTION_NAME || code8 !== INST_CODE)
      throw new UserError('The contract at ' + address + ' is not the Group 10 registry (name ' + name + ', code ' + code8 + ').');
    checks.push('Institution name ' + name + ' and code ' + code8 + ' read from the contract');
    if (cfg.registrar && ethers.getAddress(cfg.registrar) !== ethers.getAddress(registrar))
      throw new UserError('The contract\'s registrar does not match the configured registrar address.');
    let deploymentBlock = cfg.deploymentBlock != null ? Number(cfg.deploymentBlock) : null;
    let deploymentTx = cfg.deploymentTx || null, staleDeploymentTx = null;
    let receipt;
    try {
      receipt = deploymentTx ? await provider.getTransactionReceipt(deploymentTx) : null;
    } catch (err) {
      if (!deploymentTx || deploymentBlock == null) throw err;
    }
    if (!receipt && deploymentTx && deploymentBlock != null) {
      receipt = await receiptByBlock(provider, cfg);
    }
    if (!receipt || receipt.status !== 1) {
      // The saved hash may belong to a transaction that was never mined, e.g. one MetaMask
      // replaced when "Speed up" was used. The constructor's InstitutionRegistered event
      // identifies the transaction that really created this contract.
      const found = await findCreation(provider, address, cfg);
      if (!found) {
        throw new UserError(deploymentTx
          ? 'Deployment transaction ' + deploymentTx + ' is not on ' + cfg.network + ', and the contract\'s creation event could not be found either.'
          : 'The contract\'s creation event could not be found on ' + cfg.network + '.');
      }
      if (deploymentTx) staleDeploymentTx = deploymentTx;
      receipt = found;
      deploymentTx = found.hash;
    }
    if (!receipt.contractAddress || ethers.getAddress(receipt.contractAddress) !== address)
      throw new UserError('The deployment transaction did not create the configured contract.');
    if (ethers.getAddress(receipt.from) !== ethers.getAddress(registrar))
      throw new UserError('The deployment transaction was not sent by the registrar.');
    deploymentBlock = receipt.blockNumber;
    checks.push('Pinned to deployment transaction ' + deploymentTx + ' in block ' + receipt.blockNumber + ', sent by the registrar');
    if (staleDeploymentTx) checks.push('Configured transaction ' + staleDeploymentTx + ' was never mined; the creation event points to ' + deploymentTx);
    return { contract, provider, address, registrar: ethers.getAddress(registrar), institutionName: name,
      instCode: code8, deploymentBlock, deploymentTx, staleDeploymentTx, checks };
  }

  async function receiptByBlock(provider, cfg) {
    const block = Number(cfg.deploymentBlock);
    try {
      const rows = await provider.send('eth_getBlockReceipts', [ethers.toQuantity(block)]);
      const row = rows.find(r => r.transactionHash === cfg.deploymentTx && Number(r.blockNumber) === block);
      if (row) return { ...row, status: Number(row.status), blockNumber: block };
    } catch { /* Historical receipts can be unavailable on public RPC nodes. */ }
    if (Number(cfg.chainId) !== 11155111) return null;
    try {
      const res = await fetch('https://eth-sepolia.blockscout.com/api/v2/transactions/' + cfg.deploymentTx,
        { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const tx = await res.json();
      if (tx.hash !== cfg.deploymentTx || Number(tx.block_number) !== block ||
          tx.status !== 'ok' || !tx.created_contract?.hash) return null;
      return { status: 1, blockNumber: block, from: tx.from.hash, contractAddress: tx.created_contract.hash };
    } catch { return null; }
  }

  /**
   * Find the receipt of the transaction that created `address`, using the InstitutionRegistered
   * event emitted by the constructor. Searches backwards from the issuance block (or the latest
   * block) in chunks, shrinking the chunk if the RPC limits the range.
   */
  async function findCreation(provider, address, cfg, opts = {}) {
    const topic = iface.getEvent('InstitutionRegistered').topicHash;
    let upper = null;
    if (cfg.issuanceTx) {
      try { const r = await provider.getTransactionReceipt(cfg.issuanceTx); if (r) upper = r.blockNumber; } catch {}
    }
    if (upper == null) upper = await provider.getBlockNumber();
    // Locate the first block with registry code when the RPC offers historical reads.
    // This needs one block of logs even when the issuance happened much later.
    try {
      let low = 0, high = upper;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (await provider.getCode(address, mid) === '0x') low = mid + 1;
        else high = mid;
      }
      const events = await provider.getLogs({ address, topics: [topic], fromBlock: low, toBlock: low });
      for (const event of events) {
        const receipt = await provider.getTransactionReceipt(event.transactionHash);
        if (receipt && receipt.status === 1 && receipt.contractAddress &&
            ethers.getAddress(receipt.contractAddress) === address) return receipt;
      }
    } catch {
      // Some public nodes serve logs but do not retain historical state.
    }
    const lowest = Math.max(0, upper - (opts.maxBlocks || 400000));
    let to = upper, step = opts.step || 20000;
    while (to >= lowest) {
      const from = Math.max(lowest, to - step + 1);
      let logs;
      try { logs = await provider.getLogs({ address, topics: [topic], fromBlock: from, toBlock: to }); }
      catch (e) { if (step <= 500) throw e; step = Math.floor(step / 4); continue; }
      for (const log of logs) {
        const r = await provider.getTransactionReceipt(log.transactionHash);
        if (r && r.status === 1 && r.contractAddress && ethers.getAddress(r.contractAddress) === address) return r;
      }
      to = from - 1;
    }
    return null;
  }

  /* ---------- reads ---------- */

  async function lookup(reg, id) {
    id = String(id || '').trim();
    if (!id) throw new UserError('Enter a credential ID.');
    const flags = await reg.contract.verifyCredential(id, ethers.ZeroHash);
    if (!flags.exists) return { id, exists: false };
    const [issuer, r] = await reg.contract.getCredentialDetails(id);
    return {
      id, exists: true, active: flags.active, issuer: ethers.getAddress(issuer),
      hash: r.credentialHash, holder: ethers.getAddress(r.holder),
      issuedAt: Number(r.issuedAt), revokedAt: Number(r.revokedAt)
    };
  }

  /** Issue/revoke events for one ID, read in block chunks from the deployment block. */
  async function history(reg, id, opts = {}) {
    const provider = reg.provider;
    const latest = await provider.getBlockNumber();
    const topics = [[iface.getEvent('CredentialIssued').topicHash, iface.getEvent('CredentialRevoked').topicHash]];
    const logs = [];
    let from = reg.deploymentBlock, step = opts.step || 45000;
    while (from <= latest) {
      const to = Math.min(latest, from + step - 1);
      try {
        logs.push(...await provider.getLogs({ address: reg.address, topics, fromBlock: from, toBlock: to }));
        from = to + 1;
      } catch (e) {
        if (step <= 500) throw e;
        step = Math.floor(step / 4);
      }
    }
    const out = [];
    for (const log of logs) {
      const ev = iface.parseLog(log);
      if (!ev || ev.args.id !== id) continue;
      out.push({ type: ev.name === 'CredentialIssued' ? 'Issued' : 'Revoked', txHash: log.transactionHash,
        blockNumber: log.blockNumber, logIndex: log.index, code: ev.args.code,
        hash: ev.args.credentialHash || null, holder: ev.args.holder || null });
    }
    out.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
    const times = {};
    await Promise.all([...new Set(out.map(e => e.blockNumber))].map(async n => {
      const b = await provider.getBlock(n); times[n] = b ? b.timestamp : null;
    }));
    out.forEach(e => { e.timestamp = times[e.blockNumber]; });
    return out;
  }

  /* ---------- full verification ---------- */

  function recoverSigner(hash, signature) {
    const sig = String(signature || '').trim();
    if (!sig) return { error: 'No signature was presented.' };
    if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) return { error: 'The signature is not a 65-byte hex value.' };
    try { return { address: ethers.getAddress(ethers.verifyMessage(ethers.getBytes(hash), sig)) }; }
    catch (e) { return { error: 'The signature could not be parsed (' + (e.shortMessage || e.message) + ').' }; }
  }

  /**
   * Full check of a presented credential. Returns every check so the UI can show each one.
   * verdict: VALID | UNKNOWN | ALTERED | BAD_SIGNATURE | REVOKED
   */
  async function verifyFull(reg, presented) {
    const fields = assertFields(presented.fields);
    const id = fields[0];
    const hash = credentialHash(fields);
    const checks = [];
    const add = (key, ok, label, detail) => checks.push({ key, ok, label, detail });
    add('registry', true, 'Trusted registry', reg.institutionName + ' at ' + reg.address);
    add('hash', true, 'Hash recalculated from the presented data', hash);
    if (presented.hash && presented.hash.toLowerCase() !== hash.toLowerCase())
      add('filehash', false, 'Hash written in the file', 'The file claims ' + presented.hash + ', which does not match its own fields');

    const flags = await reg.contract.verifyCredential(id, hash);
    if (!flags.exists) {
      add('exists', false, 'Credential ID on the registry', 'No credential with ID "' + id + '" was issued by this registry');
      return { verdict: 'UNKNOWN', id, hash, checks, record: { id, exists: false } };
    }
    add('exists', true, 'Credential ID on the registry', '"' + id + '" was issued by this registry');
    const record = await lookup(reg, id);
    add('match', flags.hashMatches, 'Data matches the on-chain hash',
      flags.hashMatches ? 'Recalculated hash equals the stored hash' : 'Stored hash is ' + record.hash + '. At least one field was changed');
    add('active', flags.active, 'Not revoked',
      flags.active ? 'Status is Active' : 'Revoked at ' + new Date(record.revokedAt * 1000).toISOString());
    const sig = recoverSigner(hash, presented.signature);
    let sigOk = false;
    if (sig.error) add('signature', false, 'Signed by the registrar', sig.error);
    else {
      sigOk = sig.address === reg.registrar;
      add('signature', sigOk, 'Signed by the registrar',
        sigOk ? 'Signature recovers to registrar ' + sig.address
              : 'Signature recovers to ' + sig.address + ', not the registrar ' + reg.registrar);
    }
    const fileOk = !checks.some(c => c.key === 'filehash');
    let verdict = 'VALID';
    if (!flags.hashMatches) verdict = 'ALTERED';
    else if (!sigOk || !fileOk) verdict = 'BAD_SIGNATURE';
    else if (!flags.active) verdict = 'REVOKED';
    return { verdict, id, hash, checks, record, recovered: sig.address || null };
  }

  /* ---------- writes (registrar) ---------- */

  function errorText(e) {
    if (!e) return 'Unknown error';
    if (e.code === 'ACTION_REJECTED' || e.code === 4001 || (e.info && e.info.error && e.info.error.code === 4001))
      return 'The request was rejected in MetaMask.';
    if (e.reason) return 'The contract rejected it: ' + e.reason;
    const rpcError = e.error || (e.info && e.info.error);
    if (rpcError && rpcError.message) return (e.payload?.method || 'RPC') + ': ' + rpcError.message;
    const m = e.shortMessage || e.message || String(e);
    const r = /reverted(?: with reason string)?:? ?"?([^"\n]+)"?/.exec(m);
    if (r) return 'The contract rejected it: ' + r[1].replace(/^execution reverted:? ?/, '');
    return m;
  }

  return { INST_CODE, INSTITUTION_NAME, FIELD_NAMES, FILE_TYPE, ABI, iface, UserError,
    assertFields, preimage, credentialHash, buildIssueFields, isRealDate,
    makeCredentialFile, qrPayload, parseCredentialText,
    getReadProvider, loadRegistry, findCreation, lookup, history, recoverSigner, verifyFull, errorText };
});
