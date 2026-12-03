from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

root = Path(__file__).resolve().parent / "registrar"
if not all((root / name).is_file() for name in
           ("index.html", "app.js", "build.js", "sample.js", "ethers.umd.min.js")):
    raise SystemExit("Extract the entire ZIP, then open Start-Registrar.cmd in the extracted folder.")

handler = partial(SimpleHTTPRequestHandler, directory=str(root))
try:
    server = ThreadingHTTPServer(("127.0.0.1", 8044), handler)
except OSError:
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)

with server:
    url = f"http://127.0.0.1:{server.server_port}/"
    print(f"Open {url} in your MetaMask browser. Keep this window open.", flush=True)
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
