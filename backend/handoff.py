"""Hand files from Explorer ("Share with PyShare", "Send to", files dropped on the EXE) to PyShare.

When PyShare already runs, the new process only passes its paths on and exits, so this module imports nothing heavy.
The installed version uses installer/PyShareSend.cs for Explorer, which does the same without unpacking the EXE.
"""
import json
import os
import sys
import time
import urllib.request

INSTANCE_FILE = "instance.json"


def app_data_dir():
    """PyShare's own data (copies made for chat, the tunnel tool, the shared list). Nothing the user looks for."""
    base = os.environ.get("LOCALAPPDATA") if sys.platform == "win32" else None
    return os.path.join(base, "PyShare") if base else os.path.join(os.path.expanduser("~"), ".pyshare")


def paths_from_args(argv):
    """The existing files and folders named on the command line, with or without --share in front."""
    return [os.path.abspath(a) for a in argv if a and not a.startswith("--") and os.path.exists(a)]


def write_json(path, data):
    """Replace a small JSON file in one step, so a reader never sees half of it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temp = f"{path}.{os.getpid()}.tmp"
    with open(temp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(temp, path)


def announce_instance(port, token):
    """Leave the port and a secret for later processes of the same Windows user."""
    write_json(os.path.join(app_data_dir(), INSTANCE_FILE), {"port": port, "token": token})


def forget_instance(token):
    path = os.path.join(app_data_dir(), INSTANCE_FILE)
    try:
        with open(path, encoding="utf-8") as f:
            if json.load(f).get("token") != token:
                return   # a newer PyShare wrote it
        os.remove(path)
    except (OSError, ValueError):
        pass


def send_to_running(paths, wait=30):
    """Give the paths to the running PyShare. It may still be starting, so keep trying for `wait` seconds."""
    path = os.path.join(app_data_dir(), INSTANCE_FILE)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # never through a proxy
    deadline = time.time() + wait
    while True:
        try:
            with open(path, encoding="utf-8") as f:   # read again each time: an old file may still be there
                info = json.load(f)
            request = urllib.request.Request(
                f"http://127.0.0.1:{int(info['port'])}/api/share_paths",
                data=json.dumps({"paths": paths}).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-PyShare-App": info["token"]})
            with opener.open(request, timeout=5) as response:
                return response.status == 200
        except (OSError, ValueError, KeyError, TypeError):
            if time.time() >= deadline:
                return False
            time.sleep(0.3)
