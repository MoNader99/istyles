"""LAN gateway on the Mac (stdlib only). Lets the home PC render worker reach the loopback AI service.

- Answers only clients in RENDER_LAN: comma list of networks (default the home LAN; add the private
  Tailscale range 100.64.0.0/10 so the PC can reach the Mac when either is away from home).
- Forwards /worker/* (and nothing else) to the AI service on 127.0.0.1:8100; the AI service checks the bearer token.
- Serves the worker's own files (/pc/worker.py, /pc/worker.ps1) and, to RENDER_PC_IP (comma list) only, /pc/worker.env.
- POST /log appends worker log lines to .local/pc-worker.log.
Run with a firewall-allowed Python:  python3 services/ai/pc_worker/lan_gateway.py
"""
import http.server
import ipaddress
import os
import re
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
# 127.0.0.0/8: the Tailscale app on macOS can hand tailnet connections over from 127.0.0.1 (seen 2026-12-23).
LANS = [ipaddress.ip_network(n.strip()) for n in os.environ.get("RENDER_LAN", "192.168.1.0/24,100.64.0.0/10,127.0.0.0/8").split(",") if n.strip()]
PC_IPS = {a.strip() for a in os.environ.get("RENDER_PC_IP", "192.168.1.5,100.66.2.26").split(",") if a.strip()}
UPSTREAM = os.environ.get("RENDER_UPSTREAM", "http://127.0.0.1:8100")
TOKEN_FILE = os.path.join(REPO, ".local", "render-worker.token")
LOG = os.path.join(REPO, ".local", "pc-worker.log")
LAB_PC = os.path.join(REPO, ".local", "lab", "pc")
FILES = {"worker.py", "worker.ps1", "setup2.ps1", "tailscale.ps1", "autostart.ps1"}
# the reviewed, pinned BiRefNet copy (MIT) for the PC: code + safetensors weights only
BIREFNET = os.path.join(REPO, "services", "ai", "weights", "birefnet")
BIREFNET_FILES = {"birefnet.py", "BiRefNet_config.py", "config.json", "model.safetensors", "REVISION"}


class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _lan(self):
        if not any(ipaddress.ip_address(self.client_address[0]) in n for n in LANS):
            self.send_error(403)
            return False
        return True

    def _send(self, code, body=b"", ctype="application/octet-stream"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _proxy(self, method):
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > 80 * 1024 * 1024:
            return self.send_error(413)
        body = self.rfile.read(n) if n else None
        hdr = {k: v for k, v in self.headers.items() if k.lower() in ("authorization", "content-type", "x-worker-info")}
        hdr["X-Forwarded-For"] = self.client_address[0]
        req = urllib.request.Request(UPSTREAM + self.path, data=body, method=method, headers=hdr)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                self._send(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as e:
            self._send(e.code, e.read(), "application/json")
        except Exception:
            self._send(502, b'{"detail":"ai service unreachable"}', "application/json")

    def _safe(self):
        if ".." in self.path or "%" in self.path or "\\" in self.path:
            self.send_error(400)
            return False
        return True

    def do_GET(self):
        if not self._lan() or not self._safe():
            return
        if self.path.startswith("/worker/"):
            return self._proxy("GET")
        name = self.path[len("/pc/"):] if self.path.startswith("/pc/") else ""
        if name in FILES:
            return self._send(200, open(os.path.join(HERE, name), "rb").read())
        if name.startswith("birefnet/") and name[9:] in BIREFNET_FILES:
            return self._send(200, open(os.path.join(BIREFNET, name[9:]), "rb").read())
        if name.startswith("lab/") and self.client_address[0] in PC_IPS:
            # lab training data (synthetic SCENARIO-* images) for the PC's own address only: lab/<run>/<sub>/<file>
            m = re.fullmatch(r"lab/([A-Za-z0-9_\-]{1,40})/([A-Za-z0-9_\-]{1,40})/([A-Za-z0-9_\-.]{1,80})", name)
            path = os.path.join(LAB_PC, *m.groups()) if m else ""
            if path and os.path.isfile(path):
                return self._send(200, open(path, "rb").read())
            return self.send_error(404)
        if name == "worker.env" and self.client_address[0] in PC_IPS and os.path.exists(TOKEN_FILE):
            tok = open(TOKEN_FILE).read().strip()
            return self._send(200, f"RENDER_WORKER_TOKEN={tok}\n".encode())
        self.send_error(404)

    def do_POST(self):
        if not self._lan() or not self._safe():
            return
        if self.path.startswith("/worker/"):
            return self._proxy("POST")
        if self.path == "/log":
            n = min(int(self.headers.get("Content-Length", 0) or 0), 20000)
            with open(LOG, "ab") as f:
                f.write(self.rfile.read(n) + b"\n")
            return self._send(204)
        self.send_error(404)

    def log_message(self, fmt, *a):
        msg = fmt % a
        if "/worker/next" not in msg:
            sys.stderr.write("%s %s\n" % (self.client_address[0], msg))


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("RENDER_GATEWAY_PORT", "80"))), H).serve_forever()
