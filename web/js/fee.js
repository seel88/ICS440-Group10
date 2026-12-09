/* Optional Sepolia ETH transfer for a completed credential verification. */
(function () {
  'use strict';

  const chainId = 11155111n;
  const amount = '0.00001';
  const value = ethers.parseEther(amount);

  async function send(wallet, registrar) {
    if (!wallet) throw new G10Core.UserError('Open this page in a browser with MetaMask enabled.');
    const to = ethers.getAddress(registrar);
    await wallet.request({ method: 'eth_requestAccounts' });
    await wallet.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: ethers.toQuantity(chainId) }]
    });
    const provider = new ethers.BrowserProvider(wallet);
    if ((await provider.getNetwork()).chainId !== chainId) {
      throw new G10Core.UserError('Switch the connected wallet to Ethereum Sepolia.');
    }
    const signer = await provider.getSigner();
    if (ethers.getAddress(await signer.getAddress()) === to) {
      throw new G10Core.UserError('Select a funded verifier account distinct from the registrar.');
    }
    return signer.sendTransaction({ chainId, to, value });
  }

  window.G10Fee = { amount, send };
})();
