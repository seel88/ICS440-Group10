const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { ethers } = require('ethers');
const ganache = require('ganache');

const browser = { window: {}, ethers, G10Core: { UserError: Error } };
vm.runInNewContext(readFileSync(join(__dirname, '../web/js/fee.js'), 'utf8'), browser);
const fee = browser.window.G10Fee;

async function run() {
  const chain = ganache.provider({
    chain: { chainId: 11155111 },
    logging: { quiet: true },
    wallet: { totalAccounts: 2 }
  });
  try {
    const [sender, registrar] = await chain.request({ method: 'eth_accounts' });
    const wallet = {
      request({ method, params }) {
        switch (method) {
          case 'wallet_switchEthereumChain':
            assert.equal(params[0].chainId, '0xaa36a7');
            return Promise.resolve(null);
          case 'eth_requestAccounts':
          case 'eth_accounts':
            return Promise.resolve([sender]);
          default:
            return chain.request({ method, params });
        }
      }
    };
    const balance = address => chain.request({
      method: 'eth_getBalance', params: [address, 'latest']
    }).then(BigInt);
    const before = await balance(registrar);
    const tx = await fee.send(wallet, registrar);
    const receipt = await tx.wait();
    assert.equal(receipt.status, 1);
    const recorded = await chain.request({ method: 'eth_getTransactionByHash', params: [tx.hash] });
    assert.equal(recorded.from, sender);
    assert.equal(recorded.to, registrar);
    assert.equal(recorded.input, '0x');
    assert.equal(BigInt(recorded.value), ethers.parseEther('0.00001'));
    assert.equal((await balance(registrar)) - before, ethers.parseEther('0.00001'));
    await assert.rejects(fee.send(wallet, sender), /distinct from the registrar/);
    await assert.rejects(fee.send(null, registrar), /MetaMask/);
    let sent = false;
    const wrongChain = {
      request(payload) {
        if (payload.method === 'eth_sendTransaction') sent = true;
        return payload.method === 'eth_chainId' ? Promise.resolve('0x1') : wallet.request(payload);
      }
    };
    await assert.rejects(fee.send(wrongChain, registrar), /Ethereum Sepolia/);
    assert.equal(sent, false);
    console.log('PASS: exact transfer and balance change, empty calldata, self-payment blocked, missing wallet and wrong chain blocked.');
  } finally {
    await chain.disconnect();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
