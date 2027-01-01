# Academic credential registry

A web app that lets a university issue academic credentials on the Ethereum Sepolia test network, and lets anyone check that a credential is real without contacting the registrar.

Group 10 built it as the ICS 440 course project at KFUPM. All names and credentials in this repository are demo data.

## What it does

- **Issue:** the registrar signs a credential in MetaMask. Only the credential ID, a hash and the holder's wallet address go on the blockchain. The student's data stays off it.
- **Verify:** a visitor loads a credential file, a QR code or an ID. The page compares the data with the registry, checks the registrar's signature, and checks that the credential was not revoked.
- **Revoke:** the registrar can cancel a credential. It then shows as revoked to everyone.

## Built with

Solidity 0.8.24, JavaScript, ethers.js, MetaMask, and Python for the local server. The pages use plain HTML and CSS with no build step.

## Try it

You need Python 3 and an internet connection.

```sh
python start_web.py
```

On Windows you can open `Start-Web.cmd` instead. Then load a file from `web/samples/`:

| File | Expected result |
| --- | --- |
| `G10-001.credential.json` | Active credential |
| `G10-002.credential.json` | Revoked credential |

Only the registrar's own MetaMask wallet can issue and revoke.

## Where things are

| Path | What it holds |
| --- | --- |
| `CredentialRegistry.sol` | The smart contract |
| `web/` | The verifier and registrar pages |
| `web/js/core.js` | Hashing, signature checks and registry reads |
| `registrar/` | The first registrar page |
| `tests/fee.test.cjs` | Test for the optional fee |

The contract runs on Sepolia at [`0xaa717D94B9b0d30FD2b358E75c27bc802E74c7E2`](https://sepolia.etherscan.io/address/0xaa717D94B9b0d30FD2b358E75c27bc802E74c7E2).

## Optional verification fee

Checking a credential is free. After a credential passes, the page also offers **Pay with MetaMask**, which sends 0.00001 Sepolia test ETH plus gas to the registrar. The payment carries no credential ID, student data or signature.

## Run the test

You need Node.js.

```sh
npm install --no-save ethers@6 ganache@7
node tests/fee.test.cjs
```
