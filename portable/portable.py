"""Entry point for the extracted Windows edition."""
import hashlib
import multiprocessing
import os
from pathlib import Path
import socket
import sys
import urllib.error
import urllib.request
import threading
from contextlib import asynccontextmanager

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:8765"
INSTANCE = hashlib.sha256(os.fsencode(os.path.normcase(ROOT))).hexdigest()


def launch():
    os.environ["PULSO_DATA"] = str(ROOT / "Biblioteca")
    os.environ["NUMBA_CACHE_DIR"] = str(ROOT / "Cache")
    desktop = "--escritorio" in sys.argv

    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(("127.0.0.1", 8765))
        except OSError:
            if desktop:
                sock.bind(("127.0.0.1", 0))
            else:
                try:
                    with urllib.request.urlopen(URL + "/api/portable", timeout=2) as res:
                        if res.read(100) == INSTANCE.encode("ascii"):
                            return
                except OSError:
                    pass
                sys.exit("El puerto 8765 está ocupado.")

        import uvicorn
        from fastapi.responses import PlainTextResponse
        from backend.app import app

        # Register the identity route before the catch-all static mount.
        from starlette.routing import Route

        async def identity(request):
            return PlainTextResponse(INSTANCE)

        app.router.routes.insert(0, Route("/api/portable", identity))

        @asynccontextmanager
        async def lifespan(_app):
            if desktop:
                print(f"PULSO {port}", flush=True)
            yield

        app.router.lifespan_context = lifespan
        sock.listen()
        port = sock.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False))
        if desktop:
            import _winapi
            parent = _winapi.OpenProcess(_winapi.SYNCHRONIZE, False, os.getppid())
            def wait_for_window():
                try:
                    _winapi.WaitForSingleObject(parent, _winapi.INFINITE)
                finally:
                    _winapi.CloseHandle(parent)
                    server.should_exit = True
            threading.Thread(target=wait_for_window, daemon=True).start()
        server.run(sockets=[sock])


if __name__ == "__main__":
    multiprocessing.freeze_support()
    launch()
