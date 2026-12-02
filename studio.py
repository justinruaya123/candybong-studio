"""Serve the Studio page and supervise its local audio process."""
import multiprocessing as mp
import socket
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


STUDIO = Path(__file__).resolve().parent / "outputs" / "Candy Bong Studio"
HOST = "127.0.0.1"
WEB_PORT = 8774 if sys.platform == "darwin" else 8765
POLL_SECONDS = 0.25
FIRST_RETRY_SECONDS = 1
MAX_RETRY_SECONDS = 15
STABLE_SECONDS = 30


class LocalServer(ThreadingHTTPServer):
    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class StudioPage(SimpleHTTPRequestHandler):
    def do_GET(self):
        if sys.platform in ("win32", "darwin") and self.path.partition("?")[0] == "/studio-config.js":
            port = 8775 if sys.platform == "darwin" else 8767
            content = f'const studioAudioApi = "http://127.0.0.1:{port}/music/";'.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)
            return
        super().do_GET()


def audio_worker():
    # Keep native audio imports and capture failures outside the web process.
    sys.path.insert(0, str(STUDIO))
    from music_server import PORT, StudioHandler

    with LocalServer((HOST, PORT), StudioHandler) as server:
        parent = mp.parent_process()

        def stop_with_parent():
            parent.join()
            server.shutdown()

        threading.Thread(target=stop_with_parent, daemon=True).start()
        server.serve_forever(poll_interval=POLL_SECONDS)


def serve():
    if sys.platform == "darwin":
        from macos.capture import build_helper
        build_helper()
    handler = partial(StudioPage, directory=str(STUDIO))
    context = mp.get_context("spawn")
    with LocalServer((HOST, WEB_PORT), handler) as server:
        server.timeout = POLL_SECONDS
        print(f"Candy Bong Studio: http://{HOST}:{WEB_PORT}/", flush=True)
        if sys.platform not in ("win32", "darwin"):
            server.serve_forever()
            return
        worker = None
        retry_at = 0
        backoff = FIRST_RETRY_SECONDS
        try:
            while True:
                now = time.monotonic()
                if worker is not None and worker.exitcode is not None:
                    if now - started >= STABLE_SECONDS:
                        backoff = FIRST_RETRY_SECONDS
                    print(f"Audio server exited ({worker.exitcode}). Restarting in {backoff}s.", flush=True)
                    worker.join()
                    worker.close()
                    worker = None
                    retry_at = now + backoff
                    backoff = min(MAX_RETRY_SECONDS, backoff * 2)
                if worker is None and now >= retry_at:
                    worker = context.Process(target=audio_worker, daemon=True)
                    worker.start()
                    started = now
                server.handle_request()
        finally:
            if worker is not None and worker.pid is not None:
                if worker.is_alive():
                    worker.terminate()
                worker.join()
                worker.close()


if __name__ == "__main__":
    try:
        serve()
    except KeyboardInterrupt:
        pass
    except OSError as error:
        sys.exit(f"Could not start Studio: {error}")
