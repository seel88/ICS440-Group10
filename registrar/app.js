const $ = id => document.getElementById(id);
const key = 'ics440-g10-sepolia';
let evidence = JSON.parse(localStorage.getItem(key) || '{}');
function save(update) {
  evidence = {...evidence, ...update};
  localStorage.setItem(key, JSON.stringify(evidence));
  $('output').textContent = JSON.stringify(evidence, null, 2);
}
$('address').value = evidence.contract || '';
$('holder').value = evidence.holder || '';
save({});
async function wallet() {
  if (!window.ethereum) throw new Error('Open this page in a browser with MetaMask enabled.');
  await ethereum.request({method:'eth_requestAccounts'});
  await ethereum.request({method:'wallet_switchEthereumChain', params:[{chainId:'0xaa36a7'}]});
  const provider = new ethers.BrowserProvider(ethereum);
  if ((await provider.getNetwork()).chainId !== 11155111n) throw new Error('Select Ethereum Sepolia.');
  return provider.getSigner();
}
function action(id, task) {
  $(id).onclick = async () => {
    const buttons = document.querySelectorAll('button');
    buttons.forEach(b => b.disabled = true);
    $('status').textContent = 'Waiting for wallet or network…';
    try { $('status').textContent = await task(); }
    catch (err) { $('status').textContent = err.shortMessage || err.message; }
    finally { buttons.forEach(b => b.disabled = false); }
  };
}
action('connect', async () => 'Connected to Sepolia as ' + await (await wallet()).getAddress());
action('deploy', async () => {
  if ($('address').value.trim()) throw new Error('A registry address is already entered. Continue to step 3.');
  const signer = await wallet();
  const factory = new ethers.ContractFactory(registryBuild.abi, registryBuild.bytecode, signer);
  const registry = await factory.deploy('KFUPM-2f001eab');
  const address = await registry.getAddress();
  $('address').value = address;
  evidence = {};
  save({network:'Sepolia', registrar:await signer.getAddress(), contract:address,
        deploymentTx:registry.deploymentTransaction().hash});
  await registry.waitForDeployment();
  return 'Registry deployed. Continue to step 3.';
});
action('issue', async () => {
  const signer = await wallet();
  const registrar = await signer.getAddress();
  const address = ethers.getAddress($('address').value.trim());
  const holder = ethers.getAddress($('holder').value.trim());
  if (holder === ethers.ZeroAddress) throw new Error('Enter a nonzero holder address.');
  const registry = new ethers.Contract(address, registryBuild.abi, signer);
  if (await registry.registrar() !== registrar || await registry.institutionName() !== 'KFUPM-2f001eab')
    throw new Error('Check the registry address and select its registrar account.');
  const [id] = sample.fields;
  const hash = ethers.id('2f001eab' + JSON.stringify(sample.fields));
  if (hash !== sample.hash) throw new Error('Sample hash mismatch.');
  const state = await registry.verifyCredential(id, hash);
  if (state.exists && (!state.active || !state.hashMatches || (await registry.getCredentialDetails(id)).record.holder !== holder))
    throw new Error('This ID already has different details or has been revoked.');
  const signature = await signer.signMessage(ethers.getBytes(hash));
  if (ethers.verifyMessage(ethers.getBytes(hash), signature) !== registrar) throw new Error('Signer mismatch.');
  if (address !== evidence.contract) evidence = {};
  save({network:'Sepolia', contract:address, registrar, holder, fields:sample.fields, hash, signature});
  if (!state.exists) {
    const tx = await registry.issueCredential(id, hash, holder);
    save({issuanceTx:tx.hash});
    await tx.wait();
  }
  const verified = await registry.verifyCredential(id,hash);
  if (!(verified.exists && verified.active && verified.hashMatches)) throw new Error('Verification failed.');
  return 'Verified active sample and registrar signature. Copy the handoff evidence.';
});
