"""Lanceur silencieux et rapide de File Forge (aucune fenêtre console)."""

import ctypes
import os
import shutil
import socket
import sys
import traceback
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
DEFAULT_PORT = 8765
HEALTH_REQUEST = "GET /api/media/health HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n"


def show_error(message):
    if os.name == "nt":
        try:
            ctypes.windll.user32.MessageBoxW(None, str(message), "File Forge", 0x10)
            return
        except Exception:
            pass
    sys.stderr.write(f"{message}\n")


def log_error(details):
    try:
        path = Path(os.environ.get("TEMP", str(ROOT))) / "file-forge-launcher-error.log"
        path.write_text(details, encoding="utf-8")
    except Exception:
        pass


def read_port():
    try:
        port = int(os.environ.get("PORT", DEFAULT_PORT))
        if 1 <= port <= 65535:
            os.environ["PORT"] = str(port)
            return port
    except ValueError:
        pass
    os.environ["PORT"] = str(DEFAULT_PORT)
    return DEFAULT_PORT


def is_file_forge_running(port):
    try:
        with socket.create_connection((HOST, port), timeout=0.15) as sock:
            sock.sendall(HEALTH_REQUEST.format(host=HOST, port=port).encode("ascii"))
            response = sock.recv(512)
        status_line = response.split(b"\r\n", 1)[0]
        return b" 200 " in status_line and b'"ok"' in response
    except OSError:
        return False


def open_browser(url):
    if os.environ.get("FILE_FORGE_NO_BROWSER"):
        return
    if os.name == "nt":
        try:
            os.startfile(url)
            return
        except OSError:
            pass
    try:
        webbrowser.open(url, new=2)
    except Exception:
        pass


def main():
    port = read_port()
    url = f"http://localhost:{port}/"

    # Relance alors que le serveur tourne déjà : on ouvre juste l'onglet.
    if is_file_forge_running(port):
        open_browser(url)
        return 0

    os.chdir(ROOT)
    sys.dont_write_bytecode = True
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))

    try:
        import server
    except Exception:
        details = traceback.format_exc()
        log_error(details)
        show_error("Impossible de charger le serveur File Forge.\n\n" + details.strip().splitlines()[-1])
        return 1

    try:
        if server.DOWNLOADS.exists():
            shutil.rmtree(server.DOWNLOADS, ignore_errors=True)
        server.DOWNLOADS.mkdir(parents=True, exist_ok=True)
        httpd = server.Server((HOST, port), server.Handler)
    except OSError as exc:
        if is_file_forge_running(port):
            open_browser(url)
            return 0
        details = f"{exc}\n{traceback.format_exc()}"
        log_error(details)
        show_error(f"File Forge n'a pas pu démarrer sur le port {port}.\n\n{exc}")
        return 1

    # Le port est déjà ouvert : le navigateur se lance immédiatement.
    open_browser(url)
    try:
        httpd.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
