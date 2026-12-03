"""Serve the Group 10 web interface on this computer (MetaMask needs http://, not file://)."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import webbrowser

root = Path(__file__).resolve().parent / "web"
if not (root / "index.html").is_file() or not (root / "js" / "config.js").is_file():
    raise SystemExit("Extract the entire ZIP, then run this from the extracted folder.")

page = "registrar.html" if "--registrar" in sys.argv else ""
handler = partial(SimpleHTTPRequestHandler, directory=str(root))
try:
    server = ThreadingHTTPServer(("127.0.0.1", 8045), handler)
except OSError:
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)

with server:
    url = f"http://127.0.0.1:{server.server_port}/{page}"
    print(f"Group 10 credential registry: {url}\nKeep this window open. Press Ctrl+C to stop.", flush=True)
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
