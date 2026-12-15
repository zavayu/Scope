"""Single-user loopback transport. Never bind this server externally."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
import json, socket, subprocess, webbrowser, sys
from engine import Engine, n

engine = Engine()


class ScopeServer(ThreadingHTTPServer):
    # Windows SO_REUSEADDR permits two listeners on the same port.
    allow_reuse_address = False

    def server_bind(self):
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, obj, status=200, mime="application/json"):
        raw = (
            obj if isinstance(obj, bytes) else json.dumps(obj, allow_nan=False).encode()
        )
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.headers.get("Host") != host:
            return self.reply({}, 403)
        url = urlparse(self.path)
        if url.path == "/favicon.ico":
            return self.reply(b"", 204)
        if url.path == "/health":
            return self.reply({"service": "scope", "version": 1})
        if url.path == "/state":
            q = parse_qs(url.query)
            offset = q.get("offset", ["0"])[0]
            data = engine.view(
                q.get("id", [""])[0],
                int(offset) if offset.isdecimal() and len(offset) < 8 else 0,
            )
            if not data["offset"] and not data["settings"]:
                data["files"] = [str(f) for f in (n.ROOT / "models").glob("*.gguf")]
            return self.reply(data)
        for name, mime in (
            ("index.html", "text/html"),
            ("ui.js", "text/javascript"),
            ("style.css", "text/css"),
        ):
            if url.path == "/" + name or (url.path == "/" and name == "index.html"):
                return self.reply((n.ROOT / name).read_bytes(), mime=mime)
        self.reply({}, 404)

    def do_POST(self):
        if (
            self.path != "/command"
            or self.headers.get("Host") != host
            or self.headers.get("Origin") != "http://" + host
            or self.headers.get("Content-Type") != "application/json"
        ):
            return self.reply({}, 403)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size < 65536:
                raise ValueError("Request must fit 64 KiB")
            data = json.loads(self.rfile.read(size))
            if data["cmd"] == "browse":
                from tkinter import Tk, filedialog

                root = Tk()
                root.withdraw()
                root.attributes("-topmost", True)
                try:
                    path = filedialog.askopenfilename(
                        parent=root, filetypes=[("GGUF model", "*.gguf")]
                    )
                finally:
                    root.destroy()
                return self.reply(dict(path=path))
            engine.command(**data)
            self.reply({})
        except Exception as exc:
            self.reply(dict(error=str(exc)), 400)


def open_window(url):
    edge = n.Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
    if edge.exists():
        subprocess.Popen([str(edge), "--app=" + url, "--window-size=1440,960"])
    else:
        webbrowser.open(url)


if __name__ == "__main__":
    port = 8766 if "--test" in sys.argv else 8765
    host = f"127.0.0.1:{port}"
    url = "http://" + host
    try:
        server = ScopeServer(("127.0.0.1", port), Handler)
    except OSError as exc:
        if "--test" in sys.argv:
            raise
        try:
            with urlopen(url + "/health", timeout=2) as response:
                if json.load(response).get("service") != "scope":
                    raise ValueError("Different service")
        except (OSError, ValueError, AttributeError):
            raise SystemExit(
                f"Cannot bind {url}. Check the port and stop any older Scope server."
            ) from exc
        print("Scope is already running at", url)
        if "--server" not in sys.argv:
            open_window(url)
        sys.exit(0)
    print("Local debugger at", url, flush=True)
    if "--server" not in sys.argv:
        open_window(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        with engine.cv:
            if engine.state in ("running", "paused"):
                engine.command("stop")
            engine.cv.wait_for(
                lambda: engine.state not in ("loading", "unloading", "stopping")
            )
            if engine.model:
                engine.model.close()
