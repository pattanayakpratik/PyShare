"""Start a built PyShare.exe and check that it really works: smoke_test_app.py <PyShare.exe> <version>

A build can succeed and still be broken (a page or module missing from the EXE), so this runs before publishing.
"""
import glob
import json
import os
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE = "http://127.0.0.1:8010"


def get(path, timeout=10):
    with urllib.request.urlopen(BASE + path, timeout=timeout) as res:
        return res.status, res.read()


def main(exe, version):
    try:
        get("/", 2)
        raise SystemExit("Something already runs on port 8010: close PyShare first")
    except OSError:
        pass
    app = subprocess.Popen([os.path.abspath(exe)])
    try:
        deadline = time.time() + 90
        while True:
            try:
                get("/", 2)
                break
            except OSError:
                if app.poll() is not None:
                    raise SystemExit(f"PyShare.exe stopped with code {app.returncode}")
                if time.time() > deadline:
                    raise SystemExit("PyShare.exe did not answer within 90 seconds")
                time.sleep(1)
        running = json.loads(get("/api/check_update")[1])["current_version"]
        if running != version:
            raise SystemExit(f"The app says v{running}, expected v{version}")
        web = os.path.join(ROOT, "frontend")
        files = [os.path.relpath(f, web).replace("\\", "/") for f in
                 glob.glob(os.path.join(web, "*.js")) + glob.glob(os.path.join(web, "*.css")) + glob.glob(os.path.join(web, "js", "**", "*.js"), recursive=True)]
        for path in ["/host", "/login.html", "/guide.html", "/index.html"] + ["/" + f for f in files]:
            status, body = get(path)
            if path.count(".") and path[1:] in files:
                with open(os.path.join(web, path[1:]), "rb") as f:
                    if f.read() != body:
                        raise SystemExit(f"{path} in the app differs from the source")
            if status != 200 or not body:
                raise SystemExit(f"{path} answered {status}")
        time.sleep(3)
        if app.poll() is not None:
            raise SystemExit("PyShare.exe closed by itself")
        print(f"PyShare v{version} starts and serves {len(files)} scripts and styles")
    finally:
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(app.pid)], capture_output=True)   # only the one started here


if __name__ == "__main__":
    main(*sys.argv[1:3])
