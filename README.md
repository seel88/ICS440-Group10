# ICS 440 · Group 10

Academic credential registry and verification on Ethereum Sepolia. The Solidity contract and ABI are at the repository root. The verifier and registrar interfaces are in `web/`.

Run `python start_web.py` from the repository folder or open `Start-Web.cmd` on Windows. Use `web/samples/` to try the active and revoked demo credentials. The verifier requires a Sepolia connection. Registrar actions require the authorized MetaMask wallet.

### Optional verification fee

After a credential passes the full verification, the result includes **Pay with MetaMask**. Select a separate verifier account funded with Sepolia test ETH, then approve the explicit **0.00001 Sepolia ETH** transfer plus gas. The recipient is the registrar address read from the pinned registry. The check remains free, and the payment is an independent wallet transaction. It carries no credential ID, student data, or signature. The page displays a transaction link and confirmed block.

The button is available on chain ID 11155111 and starts one transfer per page load. Check the linked transaction on the explorer if its confirmation does not arrive in the page.
