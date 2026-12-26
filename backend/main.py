from zeroconf import ServiceInfo, Zeroconf, ServiceBrowser
from collections import deque
import os
import http.server
import socketserver
import socket
import pyqrcode
import urllib.parse
import urllib.request
import shutil
import json
import mimetypes
import sys
import threading
import tempfile
import webbrowser
import platform
import subprocess
import time
import random
import string
import zipfile
import io
import base64
import datetime
import queue
import pyperclip
import re
import secrets
import ipaddress
import hmac
import ctypes
import uuid
try:
    import ifaddr
except ImportError:
    ifaddr = None

# Protect against Windows cp1252 console UnicodeEncodeError
if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
if sys.stderr and hasattr(sys.stderr, 'reconfigure'):
    try:
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

_backend_dir = os.path.dirname(os.path.abspath(__file__))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)
from handoff import app_data_dir, write_json

# --- GLOBAL CONFIGURATION ---
START_PORT = 8010
httpd = None
BASE_DIR = ""
UPLOAD_DIR = ""    # Received from Clients (Client Uploads)
DOWNLOAD_DIR = ""  # Shared by Host (Host Shared Files)
ACTUAL_PORT = START_PORT
zc = None
APP_VERSION = "5.1.0"
DESKTOP_NOTIFY_HOOK = None
DESKTOP_RECEIVED_HOOK = None  # Desktop app: shows the "Receive complete" popup for a finished batch
APP_TOKEN = ""                # Desktop app: the secret later PyShare processes use to hand over files ("" = off)
LAST_UPDATE_CHECK = {"timestamp": 0, "data": None}

def format_file_size(size_bytes):
    try:
        size = float(size_bytes)
        if size < 1024:
            return f"{int(size)} B"
        elif size < 1024 * 1024:
            return f"{size / 1024:.1f} KB"
        elif size < 1024 * 1024 * 1024:
            return f"{size / (1024 * 1024):.1f} MB"
        else:
            return f"{size / (1024 * 1024 * 1024):.2f} GB"
    except Exception:
        return f"{size_bytes} B"

def trigger_desktop_notification(title, message):
    if DESKTOP_NOTIFY_HOOK:
        try:
            DESKTOP_NOTIFY_HOOK(title, message)
        except Exception:
            pass

def check_for_updates():
    global LAST_UPDATE_CHECK
    now = time.time()
    if LAST_UPDATE_CHECK["data"] and (now - LAST_UPDATE_CHECK["timestamp"]) < 3600:
        return LAST_UPDATE_CHECK["data"]
    try:
        url = "https://api.github.com/repos/pattanayakpratik/PyShare/releases/latest"
        req = urllib.request.Request(url, headers={
            "User-Agent": "PyShare-App",
            "Accept": "application/vnd.github.v3+json"
        })
        with urllib.request.urlopen(req, timeout=4) as response:
            if response.status == 200:
                data = json.loads(response.read().decode("utf-8"))
                tag_name = data.get("tag_name", "").lstrip("v")
                html_url = data.get("html_url", "https://github.com/pattanayakpratik/PyShare/releases")
                body = data.get("body", "")

                def parse_version_tuple(v_str):
                    parts = re.findall(r'\d+', v_str)
                    return tuple(int(p) for p in parts[:3]) if parts else (0, 0, 0)

                has_update = parse_version_tuple(tag_name) > parse_version_tuple(APP_VERSION)
                result = {
                    "current_version": APP_VERSION,
                    "latest_version": tag_name,
                    "has_update": has_update,
                    "release_url": html_url,
                    "release_notes": body[:600] if body else ""
                }
                LAST_UPDATE_CHECK = {"timestamp": now, "data": result}
                return result
    except Exception:
        pass

    return {
        "current_version": APP_VERSION,
        "latest_version": APP_VERSION,
        "has_update": False,
        "release_url": "https://github.com/pattanayakpratik/PyShare/releases",
        "release_notes": ""
    }

# --- PERSISTENT USER CONFIGURATION ---
CONFIG_FILE = os.path.join(os.path.expanduser("~"), ".pyshare_config.json")

def get_downloads_folder():
    """The user's real Downloads folder: on Windows it can be moved to another drive."""
    if platform.system() == "Windows":
        try:
            folder_id = (ctypes.c_ubyte * 16).from_buffer_copy(uuid.UUID("{374DE290-123F-4565-9164-39C4925E467B}").bytes_le)
            found = ctypes.c_wchar_p()
            if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(folder_id), 0, None, ctypes.byref(found)) == 0:
                path = found.value
                ctypes.windll.ole32.CoTaskMemFree(found)
                if path:
                    return path
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Downloads")

def get_old_storage_dir():
    """Where older versions kept everything."""
    return os.path.join(os.path.expanduser("~"), "Desktop", "PyShare_Files")

def get_default_directories():
    downloads = get_downloads_folder()
    return {
        "shared_dir": os.path.join(app_data_dir(), "Shared_Files"),
        "received_dir": os.path.join(downloads, "PyShare"),
        "client_download_dir": downloads,
        "theme": "dark",
        "window_width": 1240,
        "window_height": 780,
        "window_x": None,
        "window_y": None,
        "minimize_to_tray": True,
        "pin_mode": "rotating",
        "static_pin": "1234",
        "auto_clipboard": True,
        "host_name": ""
    }

def same_path(a, b):
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))

def path_inside(folder, path):
    """True if path is the folder itself or something in it."""
    folder, path = os.path.normcase(os.path.abspath(folder)), os.path.normcase(os.path.abspath(path))
    return path == folder or path.startswith(folder.rstrip(os.sep) + os.sep)

def move_off_desktop(cfg, defaults):
    """Older versions saved their Desktop folders in the config. Use the new places instead; folders the
    user chose stay. Old received files are left where they are, and files still in the old Shared_Files stay shared."""
    old = get_old_storage_dir()
    if same_path(cfg.get("received_dir") or defaults["received_dir"], os.path.join(old, "Received_Files")):
        cfg["received_dir"] = defaults["received_dir"]
    old_shared = os.path.join(old, "Shared_Files")
    shared = cfg.get("shared_dir") or defaults["shared_dir"]
    if same_path(shared, old_shared) or same_path(shared, defaults["shared_dir"]):
        cfg["shared_dir"] = old_shared if any(files for _, _, files in os.walk(old_shared)) else defaults["shared_dir"]
    return cfg

def load_app_config():
    defaults = get_default_directories()
    cfg = dict(defaults)
    if os.path.isfile(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
                if isinstance(saved, dict):
                    cfg.update(saved)
        except Exception:
            pass
    return move_off_desktop(cfg, defaults)

def remove_empty_old_folders():
    """Clear the old Desktop folder away once nothing of the user's is in it. rmdir refuses folders that hold anything."""
    old = get_old_storage_dir()
    old_bin = os.path.join(old, "bin")   # the tunnel tool: downloaded once, so take it along
    if os.path.isdir(old_bin) and not os.path.exists(os.path.join(app_data_dir(), "bin")):
        try:
            shutil.move(old_bin, os.path.join(app_data_dir(), "bin"))
        except OSError:
            pass
    try:
        os.remove(os.path.join(old, "qrcode.png"))   # see remove_legacy_qr_file
    except OSError:
        pass
    for path in (os.path.join(old, "Shared_Files"), os.path.join(old, "Received_Files"), old):
        if not same_path(path, DOWNLOAD_DIR) and not same_path(path, UPLOAD_DIR):
            try:
                os.rmdir(path)
            except OSError:
                pass

def save_app_config(cfg):
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception as e:
        print(f"[*] Could not save config: {e}")

def set_custom_shared_dir(path):
    global DOWNLOAD_DIR
    if path and os.path.isdir(path):
        DOWNLOAD_DIR = os.path.abspath(path)
        cfg = load_app_config()
        cfg["shared_dir"] = DOWNLOAD_DIR
        save_app_config(cfg)
        broadcast_sse("files", get_files_data())
        return True
    return False

def set_custom_received_dir(path):
    global UPLOAD_DIR
    if path and os.path.isdir(path):
        UPLOAD_DIR = os.path.abspath(path)
        cfg = load_app_config()
        cfg["received_dir"] = UPLOAD_DIR
        save_app_config(cfg)
        broadcast_sse("files", get_files_data())
        return True
    return False

def cleanup_sharing_files(delete_shared=False, delete_received=False, delete_config=True, custom_base_dir=None):
    """
    Remove PyShare's own folders and configuration upon uninstall if requested by user.
    A folder the user picked may hold other files too, so it is always kept, and so are shared originals.
    Returns summary dict of deleted and preserved paths.
    """
    deleted = []
    preserved = []

    def clear(path, delete):
        if not os.path.isdir(path):
            return
        if delete:
            shutil.rmtree(path, ignore_errors=True)
        (preserved if os.path.isdir(path) else deleted).append(path)

    if custom_base_dir:
        base_dir = custom_base_dir
        shared_dirs = [os.path.join(base_dir, "Shared_Files")]
        received_dirs = [os.path.join(base_dir, "Received_Files")]
    else:
        cfg = load_app_config()
        defaults = get_default_directories()
        base_dir = get_old_storage_dir()
        shared_dirs = [os.path.join(base_dir, "Shared_Files"), defaults["shared_dir"]]
        received_dirs = [os.path.join(base_dir, "Received_Files"), defaults["received_dir"]]
        for chosen, own in ((cfg["shared_dir"], shared_dirs), (cfg["received_dir"], received_dirs)):
            if os.path.isdir(chosen) and not any(same_path(chosen, p) for p in own):
                preserved.append(chosen)

    for path in shared_dirs:
        clear(path, delete_shared)
    for path in received_dirs:
        clear(path, delete_received)

    # What is left of the base folder: everything if the user wants it gone, else only when it is empty
    if delete_shared and delete_received:
        clear(base_dir, True)
    elif os.path.isdir(base_dir) and not os.listdir(base_dir):
        clear(base_dir, True)

    if delete_config:
        if os.path.isfile(CONFIG_FILE):
            try:
                os.remove(CONFIG_FILE)
                deleted.append(CONFIG_FILE)
            except Exception:
                pass
        if not custom_base_dir:
            for name in (SHARED_LIST_NAME, "instance.json"):
                try:
                    os.remove(os.path.join(app_data_dir(), name))
                except OSError:
                    pass
            clear(os.path.join(app_data_dir(), "bin"), True)
            try:
                os.rmdir(app_data_dir())
            except OSError:
                pass

    # Temporary Directory Cleanup
    clear(os.path.join(tempfile.gettempdir(), "PyShare_Files"), True)

    return {"deleted": deleted, "preserved": preserved}

def init_directories():
    global BASE_DIR, UPLOAD_DIR, DOWNLOAD_DIR, PIN_MODE, STATIC_PIN
    cfg = load_app_config()
    defs = get_default_directories()
    DOWNLOAD_DIR = os.path.abspath(cfg.get("shared_dir", defs["shared_dir"]))
    UPLOAD_DIR = os.path.abspath(cfg.get("received_dir", defs["received_dir"]))
    BASE_DIR = os.path.dirname(DOWNLOAD_DIR)
    PIN_MODE = cfg.get("pin_mode", defs["pin_mode"])
    STATIC_PIN = str(cfg.get("static_pin", defs["static_pin"])).strip()
    try:
        os.makedirs(UPLOAD_DIR, exist_ok=True)
        os.makedirs(DOWNLOAD_DIR, exist_ok=True)
    except Exception:
        pass

# --- SECURITY & STATE ---
PIN_MODE = "rotating"  # "rotating" or "static"
STATIC_PIN = "1234"
CURRENT_PIN = "0000"
PREVIOUS_PIN = ""  # 30-second grace window to prevent edge-case rejections
NEXT_CHANGE = 0    # Track timestamp when PIN rotates
SESSIONS = {}      # Stores authenticated client session tokens (token -> created_timestamp)
AUTO_CLIPBOARD = True  # Host setting: copy chat messages from devices to this PC's clipboard
DEFAULT_HOST_NAME = "Host (PC)"
HOST_NAME = DEFAULT_HOST_NAME  # Host setting: how this PC appears in chat and on connected phones


def clean_host_name(value):
    """A display name for this PC: no control characters, single spaces, at most 32 characters.
    Empty means the default ("Host (PC)")."""
    name = re.sub(r'[\x00-\x1f\x7f]', '', str(value or ''))
    name = re.sub(r'\s+', ' ', name).strip()[:32].strip()
    return name or DEFAULT_HOST_NAME
SHARED_TEXT = ""   # In-memory shared clipboard / quick link
TEXT_TIMESTAMP = 0 # Timestamp of last clipboard change
MAX_CHAT_HISTORY = 30
CHAT_MESSAGES = deque(maxlen=MAX_CHAT_HISTORY)
CHAT_COUNTER = 0

def make_chat_message(text, sender, sender_id, is_host=False, device_type="device", msg_type="text", attachment=None):
    global CHAT_COUNTER
    CHAT_COUNTER += 1
    now = time.time()
    time_str = datetime.datetime.fromtimestamp(now).strftime("%H:%M")
    return {
        "id": f"msg_{CHAT_COUNTER}_{int(now)}",
        "text": text,
        "sender": sender,
        "sender_id": sender_id,
        "is_host": is_host,
        "device_type": device_type,
        "msg_type": msg_type,
        "attachment": attachment,
        "timestamp": int(now),
        "time_str": time_str
    }
state_lock = threading.RLock()
events_queue = []
# Incoming uploads. Phones send up to 2 files at once, so progress is tracked per file and per batch
# and the Host gets one combined status (it used to be one slot per IP that concurrent files overwrote).
upload_status = {}    # transfer id -> {"filename", "current", "total", "batch", "started"}
upload_batches = {}   # "ip|batch id" -> {"files", "bytes"} the phone announced + {"done_files", "done_bytes"}
UPLOAD_BATCH_GRACE = 5  # seconds a batch outlives its last file, so the next queued file continues its count
# A phone that drops off Wi-Fi mid-upload can leave the connection open but silent. Without a limit the
# server would wait for the rest of the file forever and the Host would show "Receiving" forever.
UPLOAD_STALL_TIMEOUT = 60  # seconds without any data before a partial upload is discarded
_last_upload_broadcast = 0.0

# --- JOIN REQUESTS QUEUE (Host Approval / Knock-to-Enter) ---
PENDING_JOIN_REQUESTS = {}  # request_id -> dict
MAX_PENDING_REQUESTS = 10
JOIN_REQUEST_TTL = 60       # seconds

# --- RATE LIMITING & CONCURRENCY CONTROLS ---
login_attempts = {}       # client_ip -> {"count": int, "lockout_until": float}
login_lock = threading.Lock()
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_DURATION = 30     # seconds lockout after repeated failures
zip_semaphore = threading.BoundedSemaphore(1)  # Strict maximum 1 active ZIP generation at a time

# --- SERVER-SENT EVENTS (SSE) REAL-TIME PUSH ENGINE ---
sse_subscribers = {}  # queue -> {"host": bool, "token": session token or None}
sse_lock = threading.Lock()

# Events a client device may receive. Everything else (live PIN, peer list with IPs,
# join requests, tunnel URL, activity log, incoming-upload monitor) is host-only.
CLIENT_SSE_EVENTS = frozenset({"files", "clipboard", "host_info"})
SSE_CLOSE = "__close__"  # Sentinel telling a stream handler to end the connection

def add_sse_subscriber(q, is_host=False, token=None):
    with sse_lock:
        sse_subscribers[q] = {"host": bool(is_host), "token": token}

def remove_sse_subscriber(q):
    with sse_lock:
        sse_subscribers.pop(q, None)

def broadcast_sse(event_type, data):
    """Pushes a typed event packet to every SSE subscriber allowed to see it."""
    with sse_lock:
        dead = []
        for q, meta in sse_subscribers.items():
            if not meta["host"] and event_type not in CLIENT_SSE_EVENTS:
                continue
            try:
                q.put_nowait((event_type, data))
            except queue.Full:
                dead.append(q)
        for q in dead:
            sse_subscribers.pop(q, None)

def close_sse_streams(tokens):
    """End the open event streams of revoked sessions so they stop receiving updates."""
    with sse_lock:
        for q, meta in sse_subscribers.items():
            if meta["token"] and meta["token"] in tokens:
                try:
                    q.put_nowait((SSE_CLOSE, None))
                except queue.Full:
                    pass  # Stream handler also re-checks the session on every keep-alive

def is_session_valid(token):
    """True if the session token exists and is younger than 24 hours."""
    if not token:
        return False
    with state_lock:
        sess = SESSIONS.get(token)
        if sess is None:
            return False
        created_at = sess.get("created_at", 0) if isinstance(sess, dict) else sess
        return (time.time() - created_at) < 86400

# --- CLOUDFLARE TUNNEL (PUBLIC INTERNET MODE) ---
TUNNEL_PROC = None
TUNNEL_URL = None
TUNNEL_STATUS = "idle"  # idle | downloading | starting | active | error
TUNNEL_LOCK = threading.Lock()

def get_cloudflared_path():
    """Locate or determine standalone cloudflared executable path for current OS."""
    cf = shutil.which("cloudflared")
    if cf:
        return cf
    bin_name = "cloudflared.exe" if platform.system() == "Windows" else "cloudflared"
    own_bin = os.path.join(app_data_dir(), "bin", bin_name)
    for known in (own_bin, os.path.join(get_old_storage_dir(), "bin", bin_name)):
        if os.path.exists(known):
            return known
    local_bin = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bin", bin_name)
    root_bin = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin", bin_name)
    if os.path.exists(root_bin):
        return root_bin
    if os.path.exists(local_bin):
        return local_bin
    return own_bin

def get_cloudflared_target(sys_plat=None, sys_arch=None):
    """Determine the cloudflared release binary filename and URL for any OS and architecture."""
    if sys_plat is None:
        sys_plat = platform.system().lower()
    else:
        sys_plat = sys_plat.lower()
    if sys_arch is None:
        sys_arch = platform.machine().lower()
    else:
        sys_arch = sys_arch.lower()

    if sys_plat == "windows":
        arch_suffix = "amd64" if ("64" in sys_arch or "x86_64" in sys_arch) else "386"
        filename = f"cloudflared-windows-{arch_suffix}.exe"
    elif sys_plat in ("darwin", "macos", "osx"):
        arch_suffix = "arm64" if ("arm" in sys_arch or "aarch64" in sys_arch) else "amd64"
        filename = f"cloudflared-darwin-{arch_suffix}"
    else:  # Linux / Unix / BSD
        if "arm64" in sys_arch or "aarch64" in sys_arch:
            arch_suffix = "arm64"
        elif "arm" in sys_arch:
            arch_suffix = "arm"
        elif "64" in sys_arch or "x86_64" in sys_arch:
            arch_suffix = "amd64"
        else:
            arch_suffix = "386"
        filename = f"cloudflared-linux-{arch_suffix}"

    url = f"https://github.com/cloudflare/cloudflared/releases/latest/download/{filename}"
    return filename, url

def download_cloudflared(dest_path):
    """Download standalone cloudflared binary matching OS and architecture."""
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    sys_plat = platform.system().lower()
    filename, url = get_cloudflared_target()
    temp_path = dest_path + ".tmp"
    try:
        urllib.request.urlretrieve(url, temp_path)
        if os.path.exists(dest_path):
            os.remove(dest_path)
        os.replace(temp_path, dest_path)
        if sys_plat != "windows":
            try:
                os.chmod(dest_path, 0o755)
            except Exception:
                pass
    except Exception:
        if os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except Exception:
                pass
        raise

def tunnel_worker():
    global TUNNEL_PROC, TUNNEL_URL, TUNNEL_STATUS
    try:
        bin_path = get_cloudflared_path()
        if not os.path.exists(bin_path):
            with TUNNEL_LOCK:
                TUNNEL_STATUS = "downloading"
            broadcast_sse("tunnel", {"status": "downloading", "url": None})
            download_cloudflared(bin_path)

        with TUNNEL_LOCK:
            TUNNEL_STATUS = "starting"
        broadcast_sse("tunnel", {"status": "starting", "url": None})

        creationflags = subprocess.CREATE_NO_WINDOW if platform.system() == "Windows" else 0
        cmd = [bin_path, "tunnel", "--url", f"http://127.0.0.1:{ACTUAL_PORT}"]
        
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            creationflags=creationflags
        )
        
        with TUNNEL_LOCK:
            TUNNEL_PROC = proc

        found_url = None
        for line in iter(proc.stdout.readline, ''):
            if not line:
                break
            m = re.search(r'https://[a-zA-Z0-9-]+\.trycloudflare\.com', line)
            if m:
                found_url = m.group(0)
                with TUNNEL_LOCK:
                    TUNNEL_URL = found_url
                    TUNNEL_STATUS = "active"
                broadcast_sse("tunnel", {"status": "active", "url": TUNNEL_URL})
                add_event(f"Public Internet Mode Active: {TUNNEL_URL}")
                break

        if not found_url:
            with TUNNEL_LOCK:
                if TUNNEL_STATUS != "idle":
                    TUNNEL_STATUS = "error"
                    broadcast_sse("tunnel", {"status": "error", "url": None})
                    add_event("Failed to establish Internet Tunnel")
            return

        # Keep monitoring process
        proc.wait()

    except Exception as e:
        with TUNNEL_LOCK:
            if TUNNEL_STATUS != "idle":
                TUNNEL_STATUS = "error"
                broadcast_sse("tunnel", {"status": "error", "url": None})
                add_event(f"Tunnel Error: {e}")
    finally:
        with TUNNEL_LOCK:
            if TUNNEL_STATUS not in ("idle", "error"):
                TUNNEL_STATUS = "idle"
                TUNNEL_URL = None
                TUNNEL_PROC = None
                broadcast_sse("tunnel", {"status": "idle", "url": None})

def start_tunnel():
    global TUNNEL_STATUS
    with TUNNEL_LOCK:
        if TUNNEL_STATUS in ("starting", "active"):
            return
        TUNNEL_STATUS = "starting"
    t = threading.Thread(target=tunnel_worker, daemon=True)
    t.start()

def stop_tunnel():
    global TUNNEL_PROC, TUNNEL_URL, TUNNEL_STATUS
    with TUNNEL_LOCK:
        TUNNEL_STATUS = "idle"
        TUNNEL_URL = None
        if TUNNEL_PROC:
            try:
                TUNNEL_PROC.terminate()
                TUNNEL_PROC.wait(timeout=2)
            except Exception:
                try:
                    TUNNEL_PROC.kill()
                except Exception:
                    pass
            TUNNEL_PROC = None
    broadcast_sse("tunnel", {"status": "idle", "url": None})
    add_event("Reverted to Local Wi-Fi Mode")

# Ensure MIME types are registered for streaming & previews
mimetypes.init()
mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("video/webm", ".webm")
mimetypes.add_type("video/quicktime", ".mov")
mimetypes.add_type("video/x-matroska", ".mkv")
mimetypes.add_type("audio/mpeg", ".mp3")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/wav", ".wav")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("audio/flac", ".flac")
mimetypes.add_type("audio/aac", ".aac")
mimetypes.add_type("audio/opus", ".opus")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/manifest+json", ".json")

# --- PIN MANAGER WITH REAL-TIME TICKER ---
def pin_rotator():
    """Manages 4-digit PIN: rotates every 30 seconds or stays fixed in static mode."""
    global CURRENT_PIN, PREVIOUS_PIN, NEXT_CHANGE, PIN_MODE, STATIC_PIN
    while True:
        now = time.time()
        with state_lock:
            if PIN_MODE == "static":
                CURRENT_PIN = STATIC_PIN if (STATIC_PIN and len(STATIC_PIN) == 4 and STATIC_PIN.isdigit()) else "1234"
                PREVIOUS_PIN = CURRENT_PIN
                ttl = -1
            else:
                if now >= NEXT_CHANGE:
                    PREVIOUS_PIN = CURRENT_PIN
                    CURRENT_PIN = f"{random.randint(1000, 9999)}"
                    NEXT_CHANGE = now + 30
                ttl = max(0, int(NEXT_CHANGE - now))
            pin_data = {"pin": CURRENT_PIN, "ttl": ttl, "mode": PIN_MODE}
        broadcast_sse("pin", pin_data)
        time.sleep(1)

def start_pin_rotator():
    t = threading.Thread(target=pin_rotator, daemon=True)
    t.start()

# --- ZERO-CONF LOCAL LAN ROOM AUTO-DISCOVERY BEACON ---
DISCOVERY_PORT = 53535
DISCOVERED_ROOMS = {}
discovered_lock = threading.Lock()
lan_discovery_running = True
_discovery_thread_started = False

def parse_discovery_beacon(info, src_ip, now):
    """Validate a LAN discovery beacon and return a room entry, or None.

    Beacons are unauthenticated UDP broadcasts, so every field is validated and the
    room URL is always rebuilt from the IP and port: a spoofed beacon must not be able
    to plant e.g. a javascript: link in the login page's room list."""
    if not isinstance(info, dict) or info.get("app") != "PyShare":
        return None
    try:
        peer_ip = str(ipaddress.IPv4Address(str(info.get("ip") or src_ip)))
        peer_port = int(info.get("port"))
    except (ValueError, TypeError):
        return None
    if not 0 < peer_port < 65536:
        return None

    def clean(value, default):
        return re.sub(r'[\x00-\x1f\x7f]', '', str(value or default))[:64]

    return {
        "room": clean(info.get("room"), f"PyShare ({peer_ip})"),
        "ip": peer_ip,
        "port": peer_port,
        "device": clean(info.get("device"), "Unknown Device"),
        "url": f"http://{peer_ip}:{peer_port}",
        "last_seen": now
    }

def lan_discovery_worker():
    """Background UDP beacon & listener for zero-conf PyShare room discovery on local subnet."""
    global lan_discovery_running
    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(1.0)
        try:
            sock.bind(("", DISCOVERY_PORT))
        except Exception:
            try:
                sock.bind(("", 0))
            except Exception:
                return
    except Exception:
        return

    last_broadcast_time = 0

    while lan_discovery_running:
        now = time.time()
        # 1. Periodically broadcast our presence on the LAN (every 3 seconds)
        if ACTUAL_PORT > 0 and (now - last_broadcast_time >= 3.0):
            last_broadcast_time = now
            try:
                my_ip = get_ip()
                payload = json.dumps({
                    "app": "PyShare",
                    "version": "4.0",
                    "room": f"PyShare ({platform.node()})",
                    "ip": my_ip,
                    "port": ACTUAL_PORT,
                    "device": platform.node(),
                    "url": f"http://{my_ip}:{ACTUAL_PORT}"
                }).encode('utf-8')
                sock.sendto(payload, ("<broadcast>", DISCOVERY_PORT))
            except Exception:
                pass

        # 2. Listen for discovery queries or announcements from peer PyShare instances
        try:
            data, addr = sock.recvfrom(2048)
            if not data:
                continue
            if data == b"PYSHARE_DISCOVER":
                if ACTUAL_PORT > 0:
                    my_ip = get_ip()
                    resp_payload = json.dumps({
                        "app": "PyShare",
                        "version": "4.0",
                        "room": f"PyShare ({platform.node()})",
                        "ip": my_ip,
                        "port": ACTUAL_PORT,
                        "device": platform.node(),
                        "url": f"http://{my_ip}:{ACTUAL_PORT}"
                    }).encode('utf-8')
                    sock.sendto(resp_payload, addr)
            else:
                try:
                    info = json.loads(data.decode('utf-8', errors='ignore'))
                    room = parse_discovery_beacon(info, addr[0], now)
                    if room and not (room["ip"] == get_ip() and room["port"] == ACTUAL_PORT):
                        with discovered_lock:
                            DISCOVERED_ROOMS[f"{room['ip']}:{room['port']}"] = room
                except Exception:
                    pass
        except socket.timeout:
            pass
        except Exception:
            pass

        # 3. Clean up expired rooms (stale after 10s)
        with discovered_lock:
            stale_keys = [k for k, v in DISCOVERED_ROOMS.items() if now - v.get("last_seen", 0) > 10.0]
            for k in stale_keys:
                DISCOVERED_ROOMS.pop(k, None)

    try:
        sock.close()
    except Exception:
        pass

def start_lan_discovery():
    """Start LAN discovery beacon thread if not already running."""
    global _discovery_thread_started
    with discovered_lock:
        if not _discovery_thread_started:
            _discovery_thread_started = True
            t = threading.Thread(target=lan_discovery_worker, daemon=True, name="LAN-Discovery")
            t.start()

# --- STATE MANAGEMENT ---
def add_event(msg):
    with state_lock:
        t = time.strftime("%H:%M:%S")
        ev = {"time": t, "msg": msg}
        events_queue.append(ev)
        if len(events_queue) > 60:
            events_queue.pop(0)
    broadcast_sse("log", ev)

def _prune_upload_batches(now):
    """Forget batches with no file in flight for longer than the grace period. Call with state_lock held."""
    in_flight = {t["batch"] for t in upload_status.values()}
    for key in [k for k, b in upload_batches.items() if k not in in_flight and now - b["updated"] > UPLOAD_BATCH_GRACE]:
        upload_batches.pop(key, None)

def start_upload(client_ip, filename, total, batch_id="", batch_files=0, batch_bytes=0):
    """Register an incoming file and return its transfer id. batch_* is the sender's current view of its
    whole queue (it shrinks when the sender cancels a file), so the Host can show progress for all of it."""
    transfer_id = secrets.token_hex(8)
    key = f"{client_ip}|{batch_id or transfer_id}"
    now = time.time()
    with state_lock:
        _prune_upload_batches(now)
        batch = upload_batches.setdefault(key, {"files": 0, "bytes": 0, "done_files": 0, "done_bytes": 0, "updated": now})
        if batch_id:
            batch["files"], batch["bytes"] = batch_files, batch_bytes
        batch["updated"] = now
        upload_status[transfer_id] = {"filename": filename, "current": 0, "total": total, "batch": key, "started": now}
    return transfer_id

def update_upload(transfer_id, current):
    with state_lock:
        transfer = upload_status.get(transfer_id)
        if transfer:
            transfer["current"] = current
            batch = upload_batches.get(transfer["batch"])
            if batch:
                batch["updated"] = time.time()

def finish_upload(transfer_id, ok):
    """Stop tracking a file; a completed one counts towards its batch. A cancelled or failed one leaves the
    batch's totals, so the Host's bar can still reach 100% for the rest. Safe to call twice."""
    with state_lock:
        transfer = upload_status.pop(transfer_id, None) if transfer_id else None
        batch = upload_batches.get(transfer["batch"]) if transfer else None
        if batch:
            batch["updated"] = time.time()
            if ok:
                batch["done_files"] += 1
                batch["done_bytes"] += transfer["total"]
            else:
                batch["files"] = max(0, batch["files"] - 1)
                batch["bytes"] = max(0, batch["bytes"] - transfer["total"])

def upload_snapshot():
    """Everything being received right now, combined into one status for the Host's progress bar.
    None when nothing has been received recently; active == 0 means the batch just finished."""
    with state_lock:
        _prune_upload_batches(time.time())
        if not upload_batches:
            return None
        in_flight = sorted(upload_status.values(), key=lambda t: t["started"])
        files = done = received = total = 0
        for key, batch in upload_batches.items():
            mine = [t for t in in_flight if t["batch"] == key]
            # Trust the sender's totals, but never show less than what has actually arrived
            files += max(batch["files"], batch["done_files"] + len(mine))
            total += max(batch["bytes"], batch["done_bytes"] + sum(t["total"] for t in mine))
            done += batch["done_files"]
            received += batch["done_bytes"] + sum(t["current"] for t in mine)
        return {
            "active": len(in_flight),
            "filename": in_flight[0]["filename"] if in_flight else "",
            "done": done,
            "files": files,
            "received": received,
            "total": total,
        }

def publish_upload_progress(force=False):
    """Push the combined receive status to Host screens: at most ~5 times a second while bytes flow
    (every upload thread calls this), and always when a file starts or ends."""
    global _last_upload_broadcast
    now = time.time()
    with state_lock:
        if not force and now - _last_upload_broadcast < 0.2:
            return
        _last_upload_broadcast = now
    broadcast_sse("upload", upload_snapshot())

def pop_events():
    with state_lock:
        return list(events_queue)

# --- SYSTEM HELPERS ---
_cached_ip = None
_cached_ip_time = 0

def get_ip():
    """Detect the physical Wi-Fi / LAN IP, ignoring virtual / bridge adapters (WSL, Docker, VirtualBox)."""
    global _cached_ip, _cached_ip_time
    now = time.time()
    if _cached_ip and (now - _cached_ip_time < 10):
        return _cached_ip
    try:
        global ifaddr
        if ifaddr is None:
            import ifaddr
        adapters = ifaddr.get_adapters()
        virtual_keywords = ['virtual', 'vethernet', 'wsl', 'docker', 'vmware', 'vbox', 'pseudo', 'loopback', 'teredo']
        
        candidates = []
        for adapter in adapters:
            name_lower = adapter.name.lower()
            nice_lower = getattr(adapter, 'nice_name', '').lower()
            if any(vk in name_lower or vk in nice_lower for vk in virtual_keywords):
                continue
            for ip_info in adapter.ips:
                if isinstance(ip_info.ip, str):
                    ip = ip_info.ip
                    if ip.startswith('127.') or ip.startswith('169.254.'):
                        continue
                    if ip.startswith('192.168.'):
                        candidates.append((1, ip))
                    elif ip.startswith('10.'):
                        candidates.append((2, ip))
                    elif ip.startswith('172.'):
                        parts = ip.split('.')
                        if len(parts) >= 2 and parts[1].isdigit() and 16 <= int(parts[1]) <= 31:
                            candidates.append((3, ip))
        
        if candidates:
            candidates.sort(key=lambda x: x[0])
            _cached_ip = candidates[0][1]
            _cached_ip_time = now
            return _cached_ip
    except Exception:
        pass

    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
    except Exception:
        ip = '127.0.0.1'
    finally:
        s.close()
    _cached_ip = ip
    _cached_ip_time = now
    return ip

def open_folder(path):
    try:
        if platform.system() == "Windows": 
            os.startfile(path)
        elif platform.system() == "Darwin": 
            subprocess.Popen(["open", path])
        else: 
            subprocess.Popen(["xdg-open", path])
    except Exception:
        pass

def reveal_in_folder(path):
    """Open the file's folder with the file selected."""
    try:
        if platform.system() == "Windows":
            # A Windows file name can't contain quotes, so the path can't end the argument early
            subprocess.Popen(f'explorer.exe /select,"{os.path.normpath(path)}"')
        elif platform.system() == "Darwin":
            subprocess.Popen(["open", "-R", path])
        else:
            subprocess.Popen(["xdg-open", os.path.dirname(path)])
    except Exception:
        pass

def get_category(ext):
    ext = ext.lower().lstrip('.')
    if ext in ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'heif']:
        return 'image'
    if ext in ['mp4', 'mkv', 'mov', 'webm', 'avi', 'wmv', 'm4v']:
        return 'video'
    if ext in ['mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a', 'wma']:
        return 'audio'
    if ext in ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'csv']:
        return 'document'
    if ext in ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']:
        return 'archive'
    if ext in ['html', 'css', 'js', 'json', 'py', 'ts', 'jsx', 'tsx', 'cpp', 'c', 'java', 'go', 'rs', 'sh', 'md', 'xml', 'yaml', 'yml']:
        return 'code'
    return 'other'

# Pre-compressed file formats where re-compression wastes CPU with zero size gain
PRECOMPRESSED_EXTS = {
    # Images
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.avif',
    # Video
    '.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.wmv', '.m4v', '.3gp',
    # Audio
    '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.wma', '.opus',
    # Archives & Packages
    '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.apk', '.dmg', '.iso',
    # Compressed Documents
    '.pdf', '.docx', '.xlsx', '.pptx'
}

def get_unique_filepath(directory, filename):
    """Avoid silent overwrite: append (1), (2), etc. if file already exists."""
    base, ext = os.path.splitext(filename)
    candidate = os.path.join(directory, filename)
    counter = 1
    while os.path.exists(candidate):
        candidate = os.path.join(directory, f"{base} ({counter}){ext}")
        counter += 1
    return candidate

# --- HOST QR CODE: built in memory on every request, never written to disk ---
# PyShare brand gradient (sky -> blue -> violet), darkened so every stop is >= 5.9:1 against white
QR_GRADIENT = ("#0369a1", "#1d4ed8", "#6d28d9")
_qr_logo_cache = None

def get_connect_url():
    """The address the Host QR sends phones to: the public tunnel or the LAN, plus the live PIN for instant login."""
    base = TUNNEL_URL or f"http://{get_ip()}:{ACTUAL_PORT}"
    pin = CURRENT_PIN
    return f"{base}/?pin={pin}" if pin and pin != "0000" else base

def _qr_logo_data_uri():
    """The app icon shrunk to 96px for the QR centre. Built once and kept in memory ("" if unavailable)."""
    global _qr_logo_cache
    if _qr_logo_cache is None:
        _qr_logo_cache = ""
        try:
            from PIL import Image
            with Image.open(os.path.join(get_asset_dir(), "app_icon.png")) as im:
                icon = im.convert("RGBA")
                icon.thumbnail((96, 96), Image.LANCZOS)
                buf = io.BytesIO()
                icon.save(buf, "PNG", optimize=True)
            _qr_logo_cache = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        except Exception as e:
            print(f"[!] QR logo unavailable, using a plain centre: {e}")
    return _qr_logo_cache

def _rounded_rect_path(x, y, w, h, r):
    """SVG path data for a rounded rectangle, drawn clockwise."""
    return (f"M{x + r:g} {y:g}h{w - 2 * r:g}a{r:g} {r:g} 0 0 1 {r:g} {r:g}v{h - 2 * r:g}"
            f"a{r:g} {r:g} 0 0 1 {-r:g} {r:g}h{-(w - 2 * r):g}a{r:g} {r:g} 0 0 1 {-r:g} {-r:g}"
            f"v{-(h - 2 * r):g}a{r:g} {r:g} 0 0 1 {r:g} {-r:g}z")

def build_qr_svg(data):
    """Render `data` as a PyShare-styled QR code (SVG): rounded modules and finder eyes in the brand
    gradient, with the app icon in the centre. Error correction H keeps it readable with the centre covered."""
    qr = pyqrcode.create(data, error='H')
    matrix = qr.code
    n = len(matrix)
    quiet = 2          # modules of white margin inside the image; the white host card adds more
    size = n + 2 * quiet
    # From version 7 an alignment pattern sits in the middle of the code, so leave the centre alone
    logo = _qr_logo_data_uri() if qr.version <= 6 else ""
    plate = (max(5, round(n * 0.24)) | 1) if logo else 0   # odd, so it centres on the module grid
    p0 = (n - plate) // 2

    def in_eye(r, c):
        return (r < 7 or r >= n - 7) and (c < 7 or c >= n - 7) and not (r >= n - 7 and c >= n - 7)

    def under_logo(r, c):
        return plate and p0 <= r < p0 + plate and p0 <= c < p0 + plate

    # Each data module: a 0.3 square stroked 0.6 wide with round joins = a 0.9 rounded square, radius 0.3
    dots = "".join(
        f"M{c + quiet + .35:g} {r + quiet + .35:g}h.3v.3h-.3z"
        for r, row in enumerate(matrix) for c, dark in enumerate(row)
        if dark and not in_eye(r, c) and not under_logo(r, c)
    )
    # Finder eyes, one even-odd path: a frame with only slightly softened corners (scanners locate the code
    # by the frame's square outline; rounder frames made OpenCV miss most codes) around a rounded centre
    eyes = "".join(
        _rounded_rect_path(x, y, 7, 7, .5) + _rounded_rect_path(x + 1, y + 1, 5, 5, .3) + _rounded_rect_path(x + 2, y + 2, 3, 3, .8)
        for x, y in ((quiet, quiet), (quiet + n - 7, quiet), (quiet, quiet + n - 7))
    )
    logo_svg = ""
    if logo:
        lx = p0 + quiet + .5
        logo_svg = f'<image href="{logo}" x="{lx:g}" y="{lx:g}" width="{plate - 1:g}" height="{plate - 1:g}"/>'
    g0, g1, g2 = QR_GRADIENT
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
        f'<defs><linearGradient id="pg" x1="0" y1="0" x2="{size}" y2="{size}" gradientUnits="userSpaceOnUse">'
        f'<stop offset="0" stop-color="{g0}"/><stop offset=".5" stop-color="{g1}"/><stop offset="1" stop-color="{g2}"/>'
        f'</linearGradient></defs>'
        f'<rect width="{size}" height="{size}" fill="#fff"/>'
        f'<path fill="url(#pg)" stroke="url(#pg)" stroke-width=".6" stroke-linejoin="round" d="{dots}"/>'
        f'<path fill="url(#pg)" fill-rule="evenodd" d="{eyes}"/>'
        f'{logo_svg}</svg>'
    )

def remove_legacy_qr_file():
    """Older builds kept qrcode.png beside Received_Files/Shared_Files. The QR lives in memory now, so tidy it
    away, but only inside PyShare's own folder: a user-chosen shared folder's parent may hold their own files."""
    if BASE_DIR and os.path.basename(os.path.normpath(BASE_DIR)) == "PyShare_Files":
        try:
            os.remove(os.path.join(BASE_DIR, "qrcode.png"))
        except OSError:
            pass

def parse_range_header(range_header, file_size):
    """Parse HTTP Range header for 206 Partial Content video/audio streaming."""
    if not range_header or not range_header.startswith("bytes="):
        return None
    range_str = range_header[6:].strip()
    if "," in range_str:
        return None
    parts = range_str.split("-")
    if len(parts) != 2:
        return None
    start_str, end_str = parts[0].strip(), parts[1].strip()
    if not start_str and not end_str:
        return None
    try:
        if not start_str:
            length = int(end_str)
            if length > file_size:
                length = file_size
            start = file_size - length
            end = file_size - 1
        elif not end_str:
            start = int(start_str)
            end = file_size - 1
        else:
            start = int(start_str)
            end = int(end_str)
        if start < 0 or start > end or start >= file_size:
            return -1  # Unsatisfiable Range
        end = min(end, file_size - 1)
        return (start, end)
    except ValueError:
        return None

def list_dir(path):
    data = []
    try:
        if os.path.exists(path):
            safe_base = os.path.abspath(path)
            for root, dirs, files in os.walk(safe_base):
                dirs.sort(key=str.lower)
                files.sort(key=str.lower)
                for f in files:
                    if f.endswith('.part') or f.endswith('.tmp'):
                        continue
                    fp = os.path.join(root, f)
                    if os.path.isfile(fp):
                        try:
                            stat = os.stat(fp)
                            ext = os.path.splitext(f)[1]
                            rel_p = os.path.relpath(fp, safe_base).replace('\\', '/')
                            display_name = rel_p if rel_p != f else f
                            data.append({
                                "name": display_name,
                                "filename": f,
                                "rel_path": rel_p,
                                "size": stat.st_size,
                                "mtime": int(stat.st_mtime),
                                "category": get_category(ext),
                                "ext": ext.lstrip('.').lower(),
                                "path": fp
                            })
                        except Exception:
                            pass
    except Exception: 
        pass
    return data

# --- DIRECT STAGED FILES REGISTRY ---
# Zero-copy sharing: files stream directly from their original disk paths
STAGED_FILES = {}  # filename -> dict(name, path, size, mtime, category, ext)
STAGED_LOCK = threading.RLock()

SHARED_LIST_NAME = "shared.json"
SHARED_LIST_FILE = None       # Set when PyShare runs for real: remembers what is shared across restarts
MAX_SHARED_FILES = 5000       # Sharing a whole drive by mistake must not freeze every connected phone
SKIPPED_IN_FOLDERS = {"desktop.ini", "thumbs.db", ".ds_store"}

def get_unique_staged_name(filepath, name=None):
    """Return a unique display name to prevent collision between files with identical names from different folders."""
    abs_path = os.path.abspath(filepath)
    name = name or os.path.basename(abs_path)
    base, ext = os.path.splitext(name)

    def taken(candidate):
        if candidate in STAGED_FILES:
            return not same_path(STAGED_FILES[candidate]["path"], abs_path)
        own_copy = os.path.join(DOWNLOAD_DIR, candidate) if DOWNLOAD_DIR else ""
        return bool(own_copy) and os.path.isfile(own_copy) and not same_path(own_copy, abs_path)

    candidate = name
    counter = 1
    with STAGED_LOCK:
        while taken(candidate):
            candidate = f"{base} ({counter}){ext}"
            counter += 1
    return candidate

def _stage(filepath, name):
    """Put one file in the registry. Call with STAGED_LOCK held."""
    stat = os.stat(filepath)
    ext = os.path.splitext(name)[1]
    STAGED_FILES[name] = {
        "name": name,
        "path": filepath,
        "size": stat.st_size,
        "mtime": int(stat.st_mtime),
        "category": get_category(ext),
        "ext": ext.lstrip('.').lower()
    }

def save_shared_list():
    if not SHARED_LIST_FILE:
        return
    with STAGED_LOCK:
        # Copies in the shared folder are listed from the folder itself
        entries = [{"path": i["path"], "name": i["name"]} for i in STAGED_FILES.values() if not path_inside(DOWNLOAD_DIR, i["path"])]
        try:
            write_json(SHARED_LIST_FILE, entries)
        except OSError as e:
            print(f"[*] Could not save the shared list: {e}")

def load_shared_list():
    """Share again what was shared when PyShare closed. Files that are gone are left out."""
    try:
        with open(SHARED_LIST_FILE, encoding="utf-8") as f:
            entries = json.load(f)
    except (OSError, ValueError, TypeError):
        return
    with STAGED_LOCK:
        for entry in entries if isinstance(entries, list) else []:
            try:
                if os.path.isfile(entry["path"]):
                    _stage(entry["path"], get_unique_staged_name(entry["path"], entry["name"]))
            except (OSError, KeyError, TypeError):
                pass

def stage_file(filepath):
    """Register a specific file to share without duplicating it on disk."""
    if not filepath or not os.path.isfile(filepath):
        return False
    abs_path = os.path.abspath(filepath)
    try:
        with STAGED_LOCK:
            _stage(abs_path, get_unique_staged_name(abs_path))
        save_shared_list()
        broadcast_sse("files", get_files_data())
        return True
    except Exception as e:
        print(f"[*] Could not stage file {filepath}: {e}")
        return False

def share_paths(paths):
    """Share files and whole folders from where they are. A folder's files are listed as Folder/sub/name.
    Tells the Host's screen and the activity log, and returns what happened."""
    found = []   # (path, name)
    full = False
    for path in dict.fromkeys(os.path.abspath(p) for p in paths if p):
        if os.path.isfile(path):
            found.append((path, os.path.basename(path)))
        elif os.path.isdir(path):
            top = os.path.dirname(path)
            for root, dirs, files in os.walk(path):
                dirs.sort(key=str.lower)
                for f in sorted(files, key=str.lower):
                    if f.lower() in SKIPPED_IN_FOLDERS or f.endswith(('.part', '.tmp')):
                        continue
                    fp = os.path.join(root, f)
                    found.append((fp, os.path.relpath(fp, top).replace('\\', '/')))
                if len(found) > MAX_SHARED_FILES:
                    break
        if len(found) > MAX_SHARED_FILES:
            break

    names, already = [], 0
    with STAGED_LOCK:
        shared = {os.path.normcase(item["path"]) for item in STAGED_FILES.values()}
        for path, name in found:
            if os.path.normcase(path) in shared:
                already += 1
                continue
            if len(STAGED_FILES) >= MAX_SHARED_FILES:
                full = True
                break
            try:
                name = get_unique_staged_name(path, name)
                _stage(path, name)
                shared.add(os.path.normcase(path))
                names.append(name)
            except OSError:
                pass   # no permission, or gone in the meantime
    if names:
        save_shared_list()
        add_event(f"Added to Shared: {names[0]}" if len(names) == 1 else f"Added to Shared: {len(names)} files")
        broadcast_sse("files", get_files_data())
    result = {"added": len(names), "already": already, "name": names[0] if names else "", "full": full, "limit": MAX_SHARED_FILES}
    broadcast_sse("shared_paths", result)
    return result

# Explorer starts one process per selected file: collect their calls for a moment and share everything at once
_handed_over = []
_handed_over_timer = None
_handed_over_lock = threading.Lock()

def queue_shared_paths(paths, delay=0.4):
    global _handed_over_timer
    def share_all():
        with _handed_over_lock:
            batch, _handed_over[:] = list(_handed_over), []
        if batch:
            share_paths(batch)
    with _handed_over_lock:
        _handed_over.extend(paths)
        if _handed_over_timer:
            _handed_over_timer.cancel()
        _handed_over_timer = threading.Timer(delay, share_all)
        _handed_over_timer.daemon = True
        _handed_over_timer.start()

def unstage_file(filename):
    """Remove a file from the shared list (does NOT delete original file from disk)."""
    with STAGED_LOCK:
        removed = STAGED_FILES.pop(filename, None)
    if removed:
        save_shared_list()
        broadcast_sse("files", get_files_data())
        return True
    return False

def clear_staged_files():
    """Unstage all shared files."""
    with STAGED_LOCK:
        STAGED_FILES.clear()
    save_shared_list()
    broadcast_sse("files", get_files_data())

def get_staged_files():
    """Return list of valid staged file dictionaries."""
    with STAGED_LOCK:
        valid = []
        for fn, item in list(STAGED_FILES.items()):
            if os.path.isfile(item["path"]):
                valid.append(item)
            else:
                STAGED_FILES.pop(fn, None)
        return list(valid)

def get_shared_items():
    """Everything in Shared: files shared from where they are, then the ones copied into the shared folder."""
    items = get_staged_files()
    paths = {os.path.normcase(item["path"]) for item in items}
    names = {item["name"] for item in items}
    return items + [item for item in list_dir(DOWNLOAD_DIR)
                    if os.path.normcase(item["path"]) not in paths and item["name"] not in names]

def get_files_data():
    # Phones get this too, and the folders on this PC are none of their business: no "path"
    public = lambda items: [{k: v for k, v in item.items() if k != "path"} for item in items]
    shared = get_shared_items()
    for item, listed in zip(shared, host_files := public(shared)):
        listed["copy"] = path_inside(DOWNLOAD_DIR, item["path"])   # removing it deletes a file (see /api/delete)
    client_files = public(list_dir(UPLOAD_DIR))
    return {
        "host": host_files,
        "client": client_files,
        "pc": host_files,
        "mobile": client_files
    }

# --- RECEIVE COMPLETE ---
# Phones send a selection file by file. Collect them per sender and tell the desktop once, when nothing follows.
RECEIVED_QUIET_SECONDS = 1.5
_received_files = {}   # sender IP -> {"from", "files": [{"name", "path", "size"}]}
_received_lock = threading.Lock()

def note_received(client_ip, sender, name, path, size):
    with _received_lock:
        batch = _received_files.setdefault(client_ip, {"from": sender, "files": [], "last": 0})
        batch["files"].append({"name": name, "path": path, "size": size})
        batch["last"] = time.monotonic()
        first = len(batch["files"]) == 1
    if first:
        threading.Thread(target=_announce_received, args=(client_ip,), daemon=True).start()

def _announce_received(client_ip):
    while True:
        time.sleep(0.2)
        with state_lock:
            busy = any(t["batch"].startswith(f"{client_ip}|") for t in upload_status.values())
        with _received_lock:
            batch = _received_files[client_ip]
            if busy:
                batch["last"] = time.monotonic()
            if busy or time.monotonic() - batch["last"] < RECEIVED_QUIET_SECONDS:
                continue
            del _received_files[client_ip]
        break
    files = [f for f in batch["files"] if os.path.isfile(f["path"])]
    if not files:
        return
    if DESKTOP_RECEIVED_HOOK:
        try:
            DESKTOP_RECEIVED_HOOK({"from": batch["from"], "files": files, "folder": UPLOAD_DIR})
            return
        except Exception as e:
            print(f"[*] Receive popup notice: {e}")
    what = files[0]["name"] if len(files) == 1 else f"{len(files)} files"
    size = format_file_size(sum(f["size"] for f in files))
    trigger_desktop_notification("PyShare — Receive complete", f"{what} ({size})\n{os.path.dirname(files[0]['path'])}")

# --- REQUEST HANDLER ---
def get_asset_dir():
    """Returns the directory containing static web templates and assets."""
    if getattr(sys, 'frozen', False):
        base = sys._MEIPASS
        for candidate in ("frontend", "web"):
            sub = os.path.join(base, candidate)
            if os.path.isdir(sub):
                return sub
        return base
    here = os.path.dirname(os.path.abspath(__file__))
    for candidate in ("frontend", "web"):
        sibling = os.path.abspath(os.path.join(here, "..", candidate))
        if os.path.isdir(sibling):
            return sibling
        child = os.path.abspath(os.path.join(here, candidate))
        if os.path.isdir(child):
            return child
    return here

ASSET_DIR = get_asset_dir()


def parse_user_agent(ua):
    """Extract human-readable device and browser name from User-Agent string."""
    if not ua:
        return {"device": "Unknown Device", "browser": "Browser", "icon": "laptop"}

    ua_lower = ua.lower()

    # Browser detection
    if "edg/" in ua_lower or "edge/" in ua_lower:
        browser = "Edge"
    elif "opr/" in ua_lower or "opera" in ua_lower:
        browser = "Opera"
    elif "chrome/" in ua_lower or "crios/" in ua_lower:
        browser = "Chrome"
    elif "firefox/" in ua_lower or "fxios/" in ua_lower:
        browser = "Firefox"
    elif "safari/" in ua_lower:
        browser = "Safari"
    elif "curl/" in ua_lower:
        browser = "Curl"
    else:
        browser = "Browser"

    # Device detection
    if "iphone" in ua_lower:
        device = "iPhone"
        icon = "smartphone"
    elif "ipad" in ua_lower:
        device = "iPad"
        icon = "tablet"
    elif "android" in ua_lower:
        device = "Android Device"
        icon = "smartphone"
        m = re.search(r';\s*([^;]+?)\s*(?:Build/|\))', ua)
        if m:
            cand = m.group(1).strip()
            if cand and not cand.lower().startswith(("k", "wv", "u;")):
                device = cand
    elif "windows" in ua_lower:
        device = "Windows PC"
        icon = "laptop"
    elif "macintosh" in ua_lower or "mac os" in ua_lower:
        device = "Mac"
        icon = "laptop"
    elif "linux" in ua_lower:
        device = "Linux PC"
        icon = "laptop"
    elif "cros" in ua_lower:
        device = "Chromebook"
        icon = "laptop"
    else:
        device = "Device"
        icon = "smartphone"

    return {"device": device, "browser": browser, "icon": icon}


def get_connected_peers():
    """Return list of active connected peers (filtered for sessions active within 24h)."""
    now = time.time()
    peers = []
    with state_lock:
        expired = []
        for token, sess in list(SESSIONS.items()):
            if isinstance(sess, dict):
                created_at = sess.get("created_at", 0)
                if (now - created_at) >= 86400:
                    expired.append(token)
                else:
                    last_seen = sess.get("last_seen", created_at)
                    peers.append({
                        "id": sess.get("id", token[:8]),
                        "nickname": sess.get("nickname", sess.get("device", "Device")),
                        "ip": sess.get("ip", "Unknown"),
                        "device": sess.get("device", "Device"),
                        "browser": sess.get("browser", "Browser"),
                        "icon": sess.get("icon", "laptop"),
                        "created_at": created_at,
                        "last_seen": last_seen,
                        "active": (now - last_seen) < 120
                    })
            else:
                if (now - sess) >= 86400:
                    expired.append(token)
                else:
                    peers.append({
                        "id": token[:8],
                        "nickname": "Client Device",
                        "ip": "Unknown",
                        "device": "Client Device",
                        "browser": "Browser",
                        "icon": "smartphone",
                        "created_at": sess,
                        "last_seen": sess,
                        "active": (now - sess) < 120
                    })
        for t in expired:
            SESSIONS.pop(t, None)
    peers.sort(key=lambda p: p["last_seen"], reverse=True)
    return peers


class _RequestBody:
    """The request body as a handler sees it: reads stop at Content-Length and are counted, so whatever the
    handler leaves unread can be drained afterwards (see FinalFileHandler.discard_unread_body)."""

    def __init__(self, raw, length):
        self.raw = raw
        self.remaining = length

    def _take(self, read, size):
        if self.remaining <= 0:
            return b''
        if size is None or size < 0 or size > self.remaining:
            size = self.remaining
        data = read(size)
        self.remaining -= len(data)
        return data

    def read(self, size=-1):
        return self._take(self.raw.read, size)

    def read1(self, size=-1):
        return self._take(self.raw.read1, size)

    def readline(self, size=-1):
        return self._take(self.raw.readline, size)

    def __getattr__(self, name):
        return getattr(self.raw, name)


class FinalFileHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    MAX_BODY_DRAIN = 1024 * 1024   # unread body bytes we swallow to keep the connection healthy

    def parse_request(self):
        ok = super().parse_request()
        if ok:
            try:
                length = max(0, int(self.headers.get('Content-Length') or 0))
            except ValueError:
                length = 0
            self.rfile = _RequestBody(self.rfile, length)
        return ok

    def handle_one_request(self):
        try:
            super().handle_one_request()
        finally:
            self.discard_unread_body()

    def discard_unread_body(self):
        """A response can go out before the whole body was read (a refused request, an early error). Closing
        or reusing the connection with unread bytes makes Windows reset it, and the client then loses the
        response (and on keep-alive the leftovers would be read as the next request). So read the rest
        first; a body too big to swallow ends the connection instead, after the response has been sent."""
        body = self.rfile
        if not isinstance(body, _RequestBody):
            return
        self.rfile = body.raw
        if body.remaining <= 0:
            return
        if body.remaining > self.MAX_BODY_DRAIN:
            self.close_connection = True
            try:
                self.connection.shutdown(socket.SHUT_WR)   # response is out; tell the client we're done
            except OSError:
                pass
        budget = min(body.remaining, self.MAX_BODY_DRAIN * 8)
        previous_timeout = self.connection.gettimeout()
        try:
            self.connection.settimeout(3)
            read = body.raw.read1 if hasattr(body.raw, 'read1') else body.raw.read
            while budget > 0:
                chunk = read(min(budget, 65536))
                if not chunk:
                    break
                budget -= len(chunk)
        except OSError:
            self.close_connection = True
        finally:
            try:
                self.connection.settimeout(previous_timeout)
            except OSError:
                pass
        if budget > 0:
            self.close_connection = True
    disable_nagle_algorithm = True
    wbufsize = 0            # Unbuffered socket writes so downloads never stall at 99%
    rbufsize = 1048576      # 1MB socket read buffer for high-throughput uploads

    def log_message(self, format, *args):
        pass  # Suppress default console logs

    def wants_html_page(self):
        """True for a browser loading a page (typed address, link, opened file), not for API calls or scripts."""
        if urllib.parse.urlparse(self.path or '').path.startswith('/api/'):
            return False
        dest = self.headers.get('Sec-Fetch-Dest') if self.headers else None
        if dest:
            return dest == 'document'
        return 'text/html' in ((self.headers.get('Accept') if self.headers else '') or '')

    def send_error(self, code, message=None, explain=None):
        """Missing pages and files get PyShare's themed 404 page in the browser instead of Python's plain
        'Error response'. API calls, fetch() and scripts keep the plain error they expect."""
        if code == 404 and getattr(self, 'command', None) in ('GET', 'HEAD') and self.wants_html_page():
            try:
                with open(os.path.join(get_asset_dir(), "404.html"), "rb") as f:
                    content = f.read()
            except OSError:
                return super().send_error(code, message, explain)
            try:
                self.send_response(404)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.send_header("Cache-Control", "no-store")
                self.send_security_headers()
                self.end_headers()
                if self.command != 'HEAD':
                    self.wfile.write(content)
            except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
                pass
            return
        return super().send_error(code, message, explain)

    def send_security_headers(self):
        """Append defense-in-depth HTTP security headers."""
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")

    @staticmethod
    def format_content_disposition(filename, is_attachment=True):
        """Format Content-Disposition safely for latin-1 HTTP headers according to RFC 6266 / RFC 5987."""
        ascii_fallback = re.sub(r'[^\x20-\x7e]', '_', filename).replace('"', '')
        if not ascii_fallback.strip():
            ascii_fallback = "download"
        encoded_fn = urllib.parse.quote(filename, encoding='utf-8')
        disp_type = "attachment" if is_attachment else "inline"
        return f"{disp_type}; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded_fn}"

    def send_json(self, data, status=200):
        body = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_security_headers()
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, text, status=200, ctype="text/plain; charset=utf-8"):
        body = text.encode('utf-8')
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_security_headers()
        self.end_headers()
        self.wfile.write(body)

    def get_file_path(self, filename, folder=None):
        """The file on disk behind a listed name. folder="received" skips Shared, where the same name may exist."""
        if not filename:
            return None

        clean_fn = urllib.parse.unquote(filename).replace('\\', '/').lstrip('/')
        # Strictly reject any traversal sequences
        if '..' in clean_fn.split('/'):
            return None

        # 1. Check Staged Files (Direct Staging: Zero-RAM copy, stream direct from original path)
        if folder != 'received':
            with STAGED_LOCK:
                for name in (clean_fn, os.path.basename(clean_fn)):
                    if name in STAGED_FILES and os.path.isfile(STAGED_FILES[name]["path"]):
                        return STAGED_FILES[name]["path"]
        if clean_fn.endswith('.part') or clean_fn.endswith('.tmp'):
            return None   # unfinished uploads

        # 2. Check Shared Directory
        safe_download_dir = os.path.abspath(DOWNLOAD_DIR)
        dl_fp = os.path.abspath(os.path.join(safe_download_dir, clean_fn))
        if os.path.commonpath([safe_download_dir, dl_fp]) == safe_download_dir and os.path.isfile(dl_fp) and folder != 'received':
            return dl_fp

        # 3. Check Received Directory
        safe_upload_dir = os.path.abspath(UPLOAD_DIR)
        up_fp = os.path.abspath(os.path.join(safe_upload_dir, clean_fn))
        if os.path.commonpath([safe_upload_dir, up_fp]) == safe_upload_dir and os.path.isfile(up_fp): 
            return up_fp

        # 4. Fallback search by basename inside Shared and Received directories
        base_fn = os.path.basename(clean_fn)
        for base_dir in (safe_upload_dir,) if folder == 'received' else (safe_download_dir, safe_upload_dir):
            for root, _, files in os.walk(base_dir):
                if base_fn in files:
                    cand = os.path.abspath(os.path.join(root, base_fn))
                    if os.path.commonpath([base_dir, cand]) == base_dir and os.path.isfile(cand):
                        return cand

        return None

    def get_session_token(self):
        cookie_str = self.headers.get("Cookie", "")
        for item in cookie_str.split(";"):
            item = item.strip()
            if item.startswith("pyshare_session="):
                return item.split("pyshare_session=")[1].strip()
        return None

    def build_session_cookie(self, token):
        """Set-Cookie value for a new client session (adds Secure when served over the HTTPS tunnel)."""
        flags = "Path=/; Max-Age=86400; SameSite=Lax; HttpOnly"
        if self.headers.get("CF-Ray") or self.headers.get("X-Forwarded-Proto") == "https":
            flags += "; Secure"
        return f"pyshare_session={token}; {flags}"

    def get_client_ip(self):
        # Only trust reverse-proxy headers if the incoming socket connection is from local loopback
        if self.client_address[0] in ("127.0.0.1", "localhost", "::1"):
            cf_ip = self.headers.get("CF-Connecting-IP")
            if cf_ip:
                return cf_ip.strip()
            x_forwarded = self.headers.get("X-Forwarded-For")
            if x_forwarded:
                return x_forwarded.split(",")[0].strip()
        return self.client_address[0]

    def is_authenticated(self):
        """Check if client is authenticated via session token cookie or direct host access."""
        token = self.get_session_token()
        if token:
            with state_lock:
                if token in SESSIONS:
                    sess = SESSIONS[token]
                    created_at = sess.get("created_at", 0) if isinstance(sess, dict) else sess
                    if (time.time() - created_at) < 86400:
                        if isinstance(sess, dict):
                            sess["last_seen"] = time.time()
                        return True
                    else:
                        SESSIONS.pop(token, None)

        # Host machine automatic bypass applies ONLY when managing host routes, NOT client mode!
        req_path = urllib.parse.urlparse(self.path).path.rstrip('/')
        if req_path not in ('/client', '/client.html') and not req_path.startswith('/client'):
            if self.is_host_client():
                return True
        return False

    def is_host_client(self):
        # Incoming requests through Cloudflare tunnel or reverse proxy are external clients, not the host
        if self.headers.get("CF-Connecting-IP") or self.headers.get("CF-Ray") or self.headers.get("X-Forwarded-For") or self.headers.get("X-Forwarded-Proto"):
            return False

        # Verify remote address is local loopback or local host IP
        if self.client_address[0] not in ("127.0.0.1", "localhost", "::1", get_ip()):
            return False

        allowed_hosts = ("127.0.0.1", "localhost", "::1", get_ip(), socket.gethostname().lower(), f"{socket.gethostname().lower()}.local")

        # DNS-rebinding defense: a malicious site that re-resolves its domain to 127.0.0.1 still
        # sends its own name in the Host header (and can suppress Origin/Referer), so require Host
        # to name this machine before granting Host privileges.
        try:
            host_name = urllib.parse.urlsplit("//" + self.headers.get("Host", "")).hostname
        except ValueError:
            host_name = None
        if not host_name or host_name.lower() not in allowed_hosts:
            return False

        # Allow top-level browser page navigation (GET /) so the Host is never locked out of host.html
        is_top_nav = (self.command == "GET" and self.path in ("/", "/index.html") and self.headers.get("Sec-Fetch-Mode") == "navigate")
        if not is_top_nav:
            sec_fetch = self.headers.get("Sec-Fetch-Site")
            if sec_fetch == "cross-site":
                return False
            for hdr in ("Origin", "Referer"):
                val = self.headers.get(hdr)
                if val:
                    try:
                        host = urllib.parse.urlparse(val).hostname
                        if not host or host.lower() not in allowed_hosts:
                            return False
                    except Exception:
                        return False
        return True

    def do_GET(self):
        global SHARED_TEXT, TEXT_TIMESTAMP
        ASSET_DIR = get_asset_dir()

        # 1. HOST QR CODE: rendered in memory for the Host screen only. It carries the live PIN,
        #    so a guest on the Wi-Fi or behind the tunnel must not be able to fetch and decode it.
        if self.path == '/api/qr' or self.path.startswith('/api/qr?'):
            if not self.is_host_client():
                self.send_error(403, "Forbidden")
                return
            try:
                content = build_qr_svg(get_connect_url()).encode("utf-8")
            except Exception as e:
                print(f"[!] QR generation failed: {e}")
                self.send_error(503, "QR Code not ready")
                return
            try:
                self.send_response(200)
                self.send_header("Content-Type", "image/svg+xml")
                self.send_header("Content-Length", str(len(content)))
                self.send_header("Cache-Control", "no-store")
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(content)
            except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
                pass
            return

        # Check for PyShare Application Updates (Public endpoint)
        if self.path in ('/api/check_update', '/api/version'):
            self.send_json(check_for_updates())
            return

        # 2. SERVE P2P SUITE & USER GUIDE (No Auth Required)
        if self.path in ('/p2p', '/p2p/', '/p2p.html', '/index.html') or self.path.startswith(('/p2p?', '/p2p.html?', '/index.html?')):
            fp = os.path.join(ASSET_DIR, "index.html")
            if os.path.exists(fp):
                with open(fp, "rb") as f:
                    content = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(content)
                return

        if self.path in ('/guide', '/guide/', '/guide.html') or self.path.startswith('/guide?') or self.path.startswith('/guide.html?'):
            fp = os.path.join(ASSET_DIR, "guide.html")
            if os.path.exists(fp):
                with open(fp, "rb") as f:
                    content = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(content)
                return

        # 3. PUBLIC SERVER INFO (Physical LAN IP, Port, is_host)
        if self.path == '/api/info' or self.path.startswith('/api/info?'):
            ip = get_ip()
            info_data = {
                "ip": ip,
                "port": ACTUAL_PORT,
                "url": f"http://{ip}:{ACTUAL_PORT}",
                "is_host": self.is_host_client()
            }
            client_token = self.get_session_token()
            if client_token:
                with state_lock:
                    sess = SESSIONS.get(client_token)
                    if isinstance(sess, dict):
                        info_data["nickname"] = sess.get("nickname", sess.get("device", "Device"))
                        info_data["device"] = sess.get("device", "Device")
                        info_data["peer_id"] = sess.get("id", client_token[:8])
            if info_data["is_host"] or "peer_id" in info_data:
                info_data["host_name"] = HOST_NAME
            self.send_json(info_data)
            return

        # 3b. KNOCK-TO-JOIN STATUS (No Auth Required: the guest has no session until the Host approves.
        #     The unguessable 128-bit request_id returned by /api/join/request is the credential.)
        if self.path.startswith('/api/join/status'):
            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            req_id = params.get('request_id', [''])[0].strip() or params.get('id', [''])[0].strip()

            now = time.time()
            with state_lock:
                req = PENDING_JOIN_REQUESTS.get(req_id) if req_id else None
                status = req.get("status", "pending") if req else "expired"
                if status == "pending" and now > req.get("expires_at", 0):
                    req["status"] = status = "expired"
                token = req.get("token") if (req and status == "approved") else None
                if token:
                    req["delivered"] = True   # the guest now holds the session; a late cancel won't revoke it
                expires_in = max(0, int(req.get("expires_at", 0) - now)) if req else 0

            if status == "approved" and token:
                body_bytes = json.dumps({"status": "approved"}).encode('utf-8')
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body_bytes)))
                self.send_header("Set-Cookie", self.build_session_cookie(token))
                self.send_header("Cache-Control", "no-store")
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(body_bytes)
            elif status == "declined":
                self.send_json({"status": "declined", "message": "Host declined the request"})
            elif status == "pending":
                self.send_json({"status": "pending", "expires_in": expires_in})
            else:
                self.send_json({"status": "expired", "message": "Request expired or not found"})
            return

        asset_exts =('.css', '.js', '.ico', '.png', '.jpg', '.jpeg', '.svg', '.webp', '.json')
        raw_clean = urllib.parse.unquote(self.path.split('?')[0]).lstrip('/')
        # Strictly reject directory traversal sequences
        if '..' in raw_clean or '\\' in raw_clean:
            self.send_error(400, "Bad Request")
            return

        # A phone that reopens its login link while still signed in goes straight in (no PIN again)
        if raw_clean == 'login.html' and is_session_valid(self.get_session_token()):
            self.send_response(302)
            self.send_header("Location", "/client")
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return

        if not raw_clean.startswith(('view/', 'download/', 'api/')):
            if any(raw_clean.endswith(ext) for ext in asset_exts) or raw_clean in ('login.html', 'manifest.json', 'sw.js', 'index.html', 'guide.html', 'landing.html'):
                safe_asset_dir = os.path.abspath(ASSET_DIR)
                fp = os.path.abspath(os.path.join(safe_asset_dir, raw_clean))
                # Validate the target file resides strictly within ASSET_DIR
                if os.path.commonpath([safe_asset_dir, fp]) == safe_asset_dir and os.path.isfile(fp):
                    if raw_clean.endswith('.css'): 
                        ctype = 'text/css; charset=utf-8'
                    elif raw_clean.endswith('.js') or raw_clean == 'sw.js': 
                        ctype = 'application/javascript; charset=utf-8'
                    elif raw_clean.endswith('.json') or raw_clean == 'manifest.json': 
                        ctype = 'application/manifest+json; charset=utf-8'
                    elif raw_clean.endswith('.ico'): 
                        ctype = 'image/x-icon'
                    elif raw_clean.endswith('.png'): 
                        ctype = 'image/png'
                    elif raw_clean.endswith(('.jpg', '.jpeg')): 
                        ctype = 'image/jpeg'
                    elif raw_clean.endswith('.svg'): 
                        ctype = 'image/svg+xml'
                    elif raw_clean.endswith('.webp'): 
                        ctype = 'image/webp'
                    elif raw_clean.endswith('.html'): 
                        ctype = 'text/html; charset=utf-8'
                    else: 
                        ctype = 'application/octet-stream'
                    
                    with open(fp, "rb") as f:
                        content = f.read()
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(content)))
                    self.send_header("Cache-Control", "no-cache")
                    self.send_security_headers()
                    self.end_headers()
                    self.wfile.write(content)
                    return
                elif raw_clean in ('login.html', 'manifest.json', 'sw.js', 'index.html', 'guide.html', 'landing.html'):
                    self.send_error(404, "Asset not found")
                    return

        # 3. AUTHENTICATION ENFORCEMENT
        if not self.is_authenticated():
            if self.path.startswith('/api/'):
                self.send_error(401, "Unauthorized")
                return
            
            # Redirect to Login Page
            login_path = os.path.join(ASSET_DIR, "login.html")
            if os.path.exists(login_path):
                with open(login_path, "rb") as f:
                    content = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(content)
            else:
                self.send_error(404, "Login page missing")
            return

        # 4. AUTHENTICATED ROUTES
        
        # A. Serve Dashboard (Host or Client)
        parsed_dash_path = urllib.parse.urlparse(self.path).path.rstrip('/')
        if parsed_dash_path in ('', '/host', '/host.html', '/client', '/client.html', '/landing', '/landing.html'):
            if parsed_dash_path in ('/client', '/client.html'):
                page_file = "client.html"
            elif parsed_dash_path in ('/host', '/host.html'):
                page_file = "host.html" if self.is_host_client() else "client.html"
            elif parsed_dash_path in ('', '/landing', '/landing.html'):
                page_file = "landing.html" if self.is_host_client() else "client.html"
            else:
                page_file = "landing.html" if self.is_host_client() else "client.html"
            file_path = os.path.join(ASSET_DIR, page_file)

            if os.path.exists(file_path):
                with open(file_path, "rb") as f:
                    content = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(content)
            else:
                self.send_error(404, "Dashboard template not found.")
            return

        # B. API: Server-Sent Events (SSE) Stream
        if self.path == '/api/events':
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()

            is_host = self.is_host_client()
            sse_token = None if is_host else self.get_session_token()
            q = queue.Queue(maxsize=50)
            add_sse_subscriber(q, is_host=is_host, token=sse_token)

            # Send initial state snapshot immediately
            try:
                # 0. Server info snapshot
                ip = get_ip()
                srv_json = json.dumps({"ip": ip, "port": ACTUAL_PORT, "url": f"http://{ip}:{ACTUAL_PORT}", "is_host": is_host})
                self.wfile.write(f"event: server_info\ndata: {srv_json}\n\n".encode('utf-8'))

                # 1. File list snapshot
                files_json = json.dumps(get_files_data())
                self.wfile.write(f"event: files\ndata: {files_json}\n\n".encode('utf-8'))
                
                # 2. Clipboard snapshot
                with state_lock:
                    clip_json = json.dumps({
                        "text": SHARED_TEXT,
                        "timestamp": TEXT_TIMESTAMP,
                        "messages": list(CHAT_MESSAGES)
                    })
                self.wfile.write(f"event: clipboard\ndata: {clip_json}\n\n".encode('utf-8'))
                
                if is_host:
                    # 3. PIN snapshot (Host only)
                    with state_lock:
                        ttl = -1 if PIN_MODE == "static" else max(0, int(NEXT_CHANGE - time.time()))
                        pin_json = json.dumps({"pin": CURRENT_PIN, "ttl": ttl, "mode": PIN_MODE})
                    self.wfile.write(f"event: pin\ndata: {pin_json}\n\n".encode('utf-8'))

                    # 4. Tunnel snapshot (Host only)
                    with TUNNEL_LOCK:
                        tun_json = json.dumps({"status": TUNNEL_STATUS, "url": TUNNEL_URL})
                    self.wfile.write(f"event: tunnel\ndata: {tun_json}\n\n".encode('utf-8'))

                    # 5. Connected peers snapshot (Host only)
                    peers_json = json.dumps(get_connected_peers())
                    self.wfile.write(f"event: peers\ndata: {peers_json}\n\n".encode('utf-8'))
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, Exception):
                remove_sse_subscriber(q)
                return

            try:
                while True:
                    try:
                        event_type, event_data = q.get(timeout=10)
                    except queue.Empty:
                        event_type, event_data = None, None
                    # Revoked or expired client sessions lose their stream immediately
                    if event_type == SSE_CLOSE or (not is_host and not is_session_valid(sse_token)):
                        break
                    if event_type is None:
                        self.wfile.write(b": keep-alive\n\n")
                    else:
                        msg = f"event: {event_type}\ndata: {json.dumps(event_data)}\n\n".encode('utf-8')
                        self.wfile.write(msg)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, Exception):
                pass
            finally:
                self.close_connection = True
                remove_sse_subscriber(q)
            return

        # C. API: Direct Windows Clipboard Sync (Host Only)
        if self.path == '/api/sync_clipboard':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            try:
                clip_val = pyperclip.paste().strip()
                if clip_val:
                    with state_lock:
                        msg = make_chat_message(clip_val, HOST_NAME, "host", is_host=True, device_type="desktop")
                        CHAT_MESSAGES.append(msg)
                        SHARED_TEXT = clip_val
                        TEXT_TIMESTAMP = int(time.time())
                        clip_data = {
                            "text": SHARED_TEXT,
                            "timestamp": TEXT_TIMESTAMP,
                            "messages": list(CHAT_MESSAGES),
                            "new_message": msg
                        }
                    snippet = (clip_val[:35] + "...") if len(clip_val) > 35 else clip_val
                    add_event(f"Synced Host Clipboard: {snippet}")
                    broadcast_sse("clipboard", clip_data)
                    self.send_json({"status": "ok", "text": SHARED_TEXT, "timestamp": TEXT_TIMESTAMP, "messages": list(CHAT_MESSAGES)})
                else:
                    self.send_json({"status": "empty", "message": "Host clipboard is empty"})
            except Exception as e:
                self.send_error(500, str(e))
            return

        # D. API: Tunnel Status (Host Only)
        if self.path == '/api/tunnel':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            with TUNNEL_LOCK:
                self.send_json({"status": TUNNEL_STATUS, "url": TUNNEL_URL})
            return

        # D. API: PIN (Host Only)
        if self.path == '/api/pin':
            if self.is_host_client():
                ttl = -1 if PIN_MODE == "static" else max(0, int(NEXT_CHANGE - time.time()))
                ip = get_ip()
                self.send_json({
                    "pin": CURRENT_PIN,
                    "ttl": ttl,
                    "mode": PIN_MODE,
                    "ip": ip,
                    "port": ACTUAL_PORT,
                    "url": f"http://{ip}:{ACTUAL_PORT}"
                })
            else:
                self.send_error(403, "Forbidden")
            return

        # Host Settings (Host Only)
        if self.path == '/api/settings':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            self.send_json({"auto_clipboard": AUTO_CLIPBOARD, "host_name": HOST_NAME})
            return

        # Connected Peers Endpoint (Host Only)
        if self.path == '/api/peers':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            self.send_json({"peers": get_connected_peers()})
            return

        # Discovered LAN Rooms (Zero-Conf LAN Auto-Discovery)
        if self.path in ('/api/lan/rooms', '/api/rooms/discovered'):
            start_lan_discovery()
            now = time.time()
            with discovered_lock:
                active_rooms = [v for v in DISCOVERED_ROOMS.values() if now - v.get("last_seen", 0) <= 10.0]
            self.send_json({"rooms": active_rooms, "count": len(active_rooms)})
            return

        # List Pending Join Requests (/api/join/pending - Host Only)
        if self.path == '/api/join/pending':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            now = time.time()
            with state_lock:
                pending = [
                    {
                        "id": r["id"],
                        "nickname": r["nickname"],
                        "device": r["device"],
                        "browser": r["browser"],
                        "ip": r["ip"],
                        "expires_in": max(0, int(r["expires_at"] - now))
                    }
                    for r in PENDING_JOIN_REQUESTS.values()
                    if r.get("status") == "pending" and r.get("expires_at", 0) > now
                ]
            self.send_json({"requests": pending})
            return

        # E. API: Files List
        if self.path == '/api/files':
            self.send_json(get_files_data())
            return

        # F. API: Updates / Poll (Fallback)
        if self.path == '/api/updates':
            current_upload = upload_snapshot()
            with state_lock:
                data = {
                    "events": list(events_queue), 
                    "upload": current_upload,
                    "clipboard_ts": TEXT_TIMESTAMP
                }
            self.send_json(data)
            return

        # G. API: Shared Clipboard & Chat (GET)
        if self.path in ('/api/text', '/api/clipboard'):
            with state_lock:
                data = {
                    "text": SHARED_TEXT,
                    "timestamp": TEXT_TIMESTAMP,
                    "messages": list(CHAT_MESSAGES)
                }
            self.send_json(data)
            return

        # H. API: Open Folder (Host Only)
        if self.path.startswith('/api/open'):
            if not self.is_host_client():
                self.send_error(403, "Forbidden")
                return
            
            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            folder_type = params.get('folder', [''])[0]
            name = params.get('file', [''])[0]
            if name:   # show one listed file in its folder, wherever that is
                items = list_dir(UPLOAD_DIR) if folder_type == 'received' else get_shared_items()
                path = next((item["path"] for item in items if item["name"] == name), None)
                if not path:
                    self.send_error(404, "File not found")
                    return
                reveal_in_folder(path)
            else:
                target_path = DOWNLOAD_DIR if folder_type == 'shared' else UPLOAD_DIR
                os.makedirs(target_path, exist_ok=True)
                open_folder(target_path)
            self.send_text("Opened")
            return

        # I. API: Download All as ZIP (Zero-RAM Disk-Backed Stream with DoS Protection)
        if self.path.startswith('/api/zip') or self.path.startswith('/download-all'):
            acquired = zip_semaphore.acquire(blocking=False)
            if not acquired:
                self.send_error(429, "An archive is already being generated. Please wait.")
                return

            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            folder_type = params.get('folder', ['shared'])[0]
            
            temp_zip = tempfile.NamedTemporaryFile(delete=False, suffix='.zip')
            temp_zip_path = temp_zip.name
            temp_zip.close()

            try:
                files_to_pack = []  # (abs_path, arcname)
                if folder_type == 'received':
                    target_dir = UPLOAD_DIR
                    if os.path.exists(target_dir):
                        for root, _, files in os.walk(target_dir):
                            for file in files:
                                if file.endswith('.part') or file.endswith('.tmp'):
                                    continue
                                abs_p = os.path.join(root, file)
                                rel_p = os.path.relpath(abs_p, target_dir)
                                files_to_pack.append((abs_p, rel_p))
                else:
                    files_to_pack = [(item["path"], item["name"]) for item in get_shared_items()]

                if not files_to_pack:
                    self.send_error(404, "No files found to archive")
                    return

                with zipfile.ZipFile(temp_zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
                    for abs_p, arcname in files_to_pack:
                        _, ext = os.path.splitext(arcname)
                        comp_mode = zipfile.ZIP_STORED if ext.lower() in PRECOMPRESSED_EXTS else zipfile.ZIP_DEFLATED
                        zf.write(abs_p, arcname, compress_type=comp_mode)

                zip_size = os.path.getsize(temp_zip_path)
                zip_fn = f"PyShare_{folder_type.capitalize()}_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"

                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", self.format_content_disposition(zip_fn, is_attachment=True))
                self.send_header("Content-Length", str(zip_size))
                self.send_security_headers()
                self.end_headers()

                with open(temp_zip_path, 'rb', buffering=1048576) as f:
                    while True:
                        chunk = f.read(1048576)  # 256KB chunks
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as e:
                self.send_error(500, f"Error creating ZIP: {e}")
            finally:
                zip_semaphore.release()
                if os.path.exists(temp_zip_path):
                    try:
                        os.unlink(temp_zip_path)
                    except Exception:
                        pass
            return

        # J. File View & Download (With HTTP 206 Partial Content / Range Requests)
        if self.path.startswith('/view/') or self.path.startswith('/download/'):
            is_view = self.path.startswith('/view/')
            prefix = 6 if is_view else 10
            
            raw_path = self.path[prefix:].split('?')[0]
            raw_fn = urllib.parse.unquote(raw_path)
            fn = os.path.basename(raw_fn)
            
            folder = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('folder', [None])[0]
            fp = self.get_file_path(raw_path, folder) or self.get_file_path(raw_fn, folder) or self.get_file_path(fn, folder)
            if not fp or not os.path.isfile(fp):
                self.send_error(404, "File not found")
                return

            file_size = os.path.getsize(fp)
            ctype, _ = mimetypes.guess_type(fp)
            if ctype is None: 
                ctype = 'application/octet-stream'

            # Defense-in-depth: Sandbox active HTML/SVG file views to eliminate Stored XSS
            is_active_scriptable = os.path.basename(fp).lower().endswith(('.html', '.htm', '.svg', '.xml', '.xhtml'))

            range_header = self.headers.get("Range")
            byte_range = parse_range_header(range_header, file_size)

            if byte_range == -1:
                self.send_response(416, "Range Not Satisfiable")
                self.send_header("Content-Range", f"bytes */{file_size}")
                self.send_header("Content-Length", "0")  # Empty body; without this keep-alive clients hang
                self.send_security_headers()
                self.end_headers()
                return

            try:
                if byte_range is not None:
                    start, end = byte_range
                    content_len = (end - start) + 1
                    self.send_response(206, "Partial Content")
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                    self.send_header("Content-Length", str(content_len))
                    self.send_header("Accept-Ranges", "bytes")
                    if not is_view:
                        self.send_header("Content-Disposition", self.format_content_disposition(os.path.basename(fp), is_attachment=True))
                    elif is_active_scriptable:
                        self.send_header("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox")
                    self.send_security_headers()
                    self.end_headers()
                    
                    with open(fp, 'rb', buffering=1048576) as f:
                        f.seek(start)
                        remain = content_len
                        while remain > 0:
                            chunk = f.read(min(remain, 1048576))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remain -= len(chunk)
                else:
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(file_size))
                    if not is_view:
                        self.send_header("Content-Disposition", self.format_content_disposition(os.path.basename(fp), is_attachment=True))
                    elif is_active_scriptable:
                        self.send_header("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox")
                    self.send_security_headers()
                    self.end_headers()
                    with open(fp, 'rb', buffering=1048576) as f:
                        while True:
                            chunk = f.read(1048576)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, FileNotFoundError, OSError):
                pass
            return

        # K. Server Shutdown
        if self.path in ('/shutdown', '/api/stop', '/api/shutdown'):
            if not self.is_host_client():
                self.send_error(403, "Forbidden")
                return
            self.send_text("Shutting down")
            def kill():
                global zc, httpd
                stop_tunnel()
                if zc:
                    try:
                        zc.unregister_all_services()
                        zc.close()
                    except Exception: pass
                if httpd:
                    try:
                        httpd.shutdown()
                        httpd.server_close()
                    except Exception: pass
                os._exit(0)
            threading.Thread(target=kill, daemon=True).start()
            return

        # Fallback for unhandled routes: Return 404 rather than serving directory contents
        self.send_error(404, "Endpoint not found")
        return

    def do_POST(self):
        global PIN_MODE, STATIC_PIN, CURRENT_PIN, PREVIOUS_PIN, NEXT_CHANGE, AUTO_CLIPBOARD, HOST_NAME

        # Handle Server Shutdown via POST
        if self.path in ('/shutdown', '/api/stop', '/api/shutdown'):
            if not self.is_host_client():
                self.send_error(403, "Forbidden")
                return
            self.send_json({"status": "shutting_down"})
            def kill():
                global zc, httpd
                stop_tunnel()
                if zc:
                    try:
                        zc.unregister_all_services()
                        zc.close()
                    except Exception: pass
                if httpd:
                    try:
                        httpd.shutdown()
                        httpd.server_close()
                    except Exception: pass
                os._exit(0)
            threading.Thread(target=kill, daemon=True).start()
            return

        # Trigger LAN Room Discovery Probe
        if self.path in ('/api/lan/discover', '/api/rooms/discover'):
            start_lan_discovery()
            try:
                probe_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                probe_sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                probe_sock.sendto(b"PYSHARE_DISCOVER", ("<broadcast>", DISCOVERY_PORT))
                probe_sock.close()
            except Exception:
                pass
            self.send_json({"status": "ok"})
            return

        # 1. HANDLE LOGIN (Accept CURRENT_PIN or PREVIOUS_PIN for grace window with Rate Limiting)
        if self.path == '/login':
            client_ip = self.get_client_ip()
            now = time.time()
            
            with login_lock:
                if len(login_attempts) > 100:
                    stale_ips = [ip for ip, info in login_attempts.items() if info.get("lockout_until", 0) <= now]
                    for ip in stale_ips:
                        login_attempts.pop(ip, None)
                attempt_info = login_attempts.get(client_ip, {"count": 0, "lockout_until": 0})
                if attempt_info["lockout_until"] > now:
                    remaining = int(attempt_info["lockout_until"] - now)
                    self.send_text(f"Too many failed attempts. Locked out for {remaining}s", status=429)
                    return
                elif attempt_info["lockout_until"] != 0 and attempt_info["lockout_until"] <= now:
                    # Lockout expired, reset counter
                    attempt_info = {"count": 0, "lockout_until": 0}
                    login_attempts[client_ip] = attempt_info

            length = int(self.headers.get('Content-Length', 0))
            if length > 1024:
                try:
                    self.rfile.read(min(length, 65536))
                except Exception:
                    pass
                self.send_error(400, "Bad Request")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            params = urllib.parse.parse_qs(body)
            pin_input = params.get('pin', [''])[0].strip()
            raw_nickname = params.get('nickname', [''])[0].strip() or params.get('device_name', [''])[0].strip()
            custom_nickname = re.sub(r'[\x00-\x1f\x7f]', '', raw_nickname)[:32].strip() if raw_nickname else ""
            
            with state_lock:
                valid_pins = {p for p in (CURRENT_PIN, PREVIOUS_PIN) if p and p != "0000"}
            
            if pin_input in valid_pins and pin_input != "":
                with login_lock:
                    login_attempts.pop(client_ip, None)

                token = secrets.token_hex(16)
                ua = self.headers.get("User-Agent", "")
                ua_info = parse_user_agent(ua)
                nickname = custom_nickname if custom_nickname else ua_info["device"]
                now_ts = time.time()
                with state_lock:
                    SESSIONS[token] = {
                        "id": token[:8],
                        "nickname": nickname,
                        "ip": client_ip,
                        "device": ua_info["device"],
                        "browser": ua_info["browser"],
                        "icon": ua_info["icon"],
                        "created_at": now_ts,
                        "last_seen": now_ts
                    }
                    if len(SESSIONS) > 500:
                        cutoff = now_ts - 86400
                        expired = [t for t, s in SESSIONS.items() if (s.get("created_at", s) if isinstance(s, dict) else s) <= cutoff]
                        for t in expired:
                            SESSIONS.pop(t, None)
                add_event(f"Device connected: {nickname} ({ua_info['browser']})")
                trigger_desktop_notification("PyShare — Device Connected", f"{nickname} connected")
                broadcast_sse("peers", get_connected_peers())

                body_bytes = b"OK"
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body_bytes)))
                self.send_header("Set-Cookie", self.build_session_cookie(token))
                self.send_security_headers()
                self.end_headers()
                self.wfile.write(body_bytes)
            else:
                with login_lock:
                    attempt_info["count"] += 1
                    if attempt_info["count"] >= MAX_FAILED_ATTEMPTS:
                        attempt_info["lockout_until"] = now + LOCKOUT_DURATION
                        login_attempts[client_ip] = attempt_info
                        self.send_text(f"Too many failed attempts. Locked out for {LOCKOUT_DURATION}s", status=429)
                    else:
                        login_attempts[client_ip] = attempt_info
                        remaining_tries = MAX_FAILED_ATTEMPTS - attempt_info["count"]
                        self.send_text(f"Invalid PIN ({remaining_tries} tries left)", status=401)
            return

        # HANDLE JOIN REQUEST (/api/join/request - Client Knocking)
        if self.path == '/api/join/request':
            client_ip = self.get_client_ip()
            length = int(self.headers.get('Content-Length', 0))
            if length > 2048:
                self.send_error(400, "Bad Request")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            raw_nickname = ""
            try:
                data = json.loads(body) if body else {}
                raw_nickname = data.get("nickname", data.get("device_name", ""))
            except Exception:
                params = urllib.parse.parse_qs(body)
                raw_nickname = params.get('nickname', [''])[0].strip() or params.get('device_name', [''])[0].strip()

            custom_nickname = re.sub(r'[\x00-\x1f\x7f]', '', raw_nickname)[:32].strip() if raw_nickname else ""
            ua = self.headers.get("User-Agent", "")
            ua_info = parse_user_agent(ua)
            nickname = custom_nickname if custom_nickname else ua_info["device"]

            now = time.time()
            with state_lock:
                # Cleanup expired join requests
                expired_keys = [k for k, r in PENDING_JOIN_REQUESTS.items() if r.get("expires_at", 0) <= now or r.get("status") in ("expired", "cancelled")]
                for k in expired_keys:
                    PENDING_JOIN_REQUESTS.pop(k, None)

                # Rate limiting: max 3 pending per IP
                ip_pending = [r for r in PENDING_JOIN_REQUESTS.values() if r.get("ip") == client_ip and r.get("status") == "pending"]
                if len(ip_pending) >= 3:
                    self.send_text("Too many pending requests from your device. Please wait.", status=429)
                    return

                # Queue full check
                if len(PENDING_JOIN_REQUESTS) >= MAX_PENDING_REQUESTS:
                    self.send_text("Host request queue is full. Please try again shortly.", status=429)
                    return

                req_id = secrets.token_hex(16)
                PENDING_JOIN_REQUESTS[req_id] = {
                    "id": req_id,
                    "nickname": nickname,
                    "device": ua_info["device"],
                    "browser": ua_info["browser"],
                    "ip": client_ip,
                    "status": "pending",
                    "created_at": now,
                    "expires_at": now + JOIN_REQUEST_TTL,
                    "token": None
                }

            add_event(f"Join request from: {nickname} ({ua_info['browser']})")
            trigger_desktop_notification("PyShare — Device Join Request", f"{nickname} wants to join your room")
            broadcast_sse("join_request", {
                "id": req_id,
                "nickname": nickname,
                "device": ua_info["device"],
                "browser": ua_info["browser"],
                "ip": client_ip,
                "expires_in": JOIN_REQUEST_TTL
            })

            self.send_json({"status": "pending", "request_id": req_id, "expires_in": JOIN_REQUEST_TTL})
            return

        # HANDLE JOIN CANCEL (/api/join/cancel - the guest withdraws a knock: Cancel button, leaving the
        # page, or its countdown running out). The unguessable request_id is the credential.
        if self.path == '/api/join/cancel':
            length = int(self.headers.get('Content-Length', 0))
            if length > 2048:
                self.send_error(400, "Bad Request")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore') if length else ""
            try:
                data = json.loads(body) if body else {}
            except ValueError:
                data = {}
            if not isinstance(data, dict):
                data = {}
            req_id = str(data.get("id", data.get("request_id", ""))).strip()
            reason = "expired" if data.get("reason") == "timeout" else "cancelled"

            withdrawn_nickname = None
            revoked_session = False
            with state_lock:
                req = PENDING_JOIN_REQUESTS.get(req_id) if req_id else None
                if req and req.get("status") == "pending":
                    req["status"] = reason
                    withdrawn_nickname = req.get("nickname", "Device")
                elif req and req.get("status") == "approved" and not req.get("delivered"):
                    # The Host clicked Allow just as the guest gave up: the guest never received the
                    # session, so drop it rather than leave a phantom device in the Host's list
                    SESSIONS.pop(req.get("token"), None)
                    req["status"], req["token"] = reason, None
                    withdrawn_nickname = req.get("nickname", "Device")
                    revoked_session = True

            if withdrawn_nickname is not None:
                if reason == "cancelled":
                    add_event(f"Join request cancelled by guest: {withdrawn_nickname}")
                # Close the request on every open Host screen right away
                broadcast_sse("join_request_closed", {"id": req_id, "nickname": withdrawn_nickname, "reason": reason})
                if revoked_session:
                    broadcast_sse("peers", get_connected_peers())
            self.send_json({"status": "ok"})
            return

        # HANDLE JOIN RESPOND (/api/join/respond - Host Only)
        if self.path == '/api/join/respond':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            length = int(self.headers.get('Content-Length', 0))
            if length > 2048:
                self.send_error(400, "Bad Request")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body) if body else {}
                req_id = str(data.get("id", data.get("request_id", ""))).strip()
                action = str(data.get("action", "")).strip().lower()

                if not req_id or action not in ("accept", "decline"):
                    self.send_error(400, "Invalid Request")
                    return

                req_nickname = ""
                with state_lock:
                    req = PENDING_JOIN_REQUESTS.get(req_id)
                    if not req or req.get("status") != "pending":
                        self.send_error(404, "Request not found or already resolved")
                        return

                    req_nickname = req.get("nickname", "Device")
                    if action == "accept":
                        token = secrets.token_hex(16)
                        now_ts = time.time()
                        SESSIONS[token] = {
                            "id": token[:8],
                            "nickname": req["nickname"],
                            "ip": req["ip"],
                            "device": req["device"],
                            "browser": req["browser"],
                            "created_at": now_ts,
                            "last_seen": now_ts,
                            "active": True
                        }
                        req["status"] = "approved"
                        req["token"] = token
                    else:
                        req["status"] = "declined"

                # Any other open Host window (desktop app + a browser tab) closes its copy of the dialog
                broadcast_sse("join_request_closed", {
                    "id": req_id, "nickname": req_nickname,
                    "reason": "approved" if action == "accept" else "declined"
                })
                if action == "accept":
                    add_event(f"Device joined (Host approved): {req_nickname}")
                    trigger_desktop_notification("PyShare — Device Connected", f"{req_nickname} connected")
                    broadcast_sse("peers", get_connected_peers())
                    self.send_json({"status": "ok", "action": "accepted", "nickname": req_nickname})
                else:
                    add_event(f"Join request declined by Host: {req_nickname}")
                    self.send_json({"status": "ok", "action": "declined"})
                return
            except Exception as e:
                self.send_error(500, str(e))
                return

        # 2. CHECK AUTH FOR PROTECTED ACTIONS
        if not self.is_authenticated():
            self.send_error(401, "Unauthorized")
            return

        # 3. HANDLE CLOUDFLARE TUNNEL TOGGLE (/api/tunnel/toggle - Host Only)
        if self.path == '/api/tunnel/toggle':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            with TUNNEL_LOCK:
                is_active = (TUNNEL_STATUS == "active" or TUNNEL_STATUS == "starting")
            if is_active:
                stop_tunnel()
            else:
                start_tunnel()
            with TUNNEL_LOCK:
                self.send_json({"status": TUNNEL_STATUS, "url": TUNNEL_URL})
            return

        # Files handed over by another PyShare process on this PC (Explorer's "Share with PyShare").
        # It names files by path, so being the Host is not enough: only a process that can read the secret may.
        if self.path == '/api/share_paths':
            token = self.headers.get("X-PyShare-App", "")
            if not (APP_TOKEN and self.is_host_client() and hmac.compare_digest(token.encode(), APP_TOKEN.encode())):
                self.send_error(403, "Forbidden")
                return
            try:
                length = int(self.headers.get('Content-Length', 0))
                paths = json.loads(self.rfile.read(length).decode('utf-8'))["paths"] if length <= 1048576 else None
            except (ValueError, KeyError, TypeError):
                paths = None
            if not isinstance(paths, list) or not all(isinstance(p, str) for p in paths):
                self.send_error(400, "Bad Request")
                return
            queue_shared_paths(paths)
            self.send_json({"status": "ok"})
            return

        # Update Host Settings (/api/settings - Host Only)
        if self.path == '/api/settings':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            length = int(self.headers.get('Content-Length', 0))
            if length > 1024:
                self.send_error(400, "Bad Request")
                return
            try:
                data = json.loads(self.rfile.read(length).decode('utf-8', errors='ignore') or "{}")
            except Exception:
                self.send_error(400, "Invalid JSON")
                return
            if "auto_clipboard" in data:
                AUTO_CLIPBOARD = bool(data["auto_clipboard"])
                cfg = load_app_config()
                cfg["auto_clipboard"] = AUTO_CLIPBOARD
                save_app_config(cfg)
                add_event(f"Auto-copy chat to PC clipboard: {'on' if AUTO_CLIPBOARD else 'off'}")
            if "host_name" in data:
                new_name = clean_host_name(data["host_name"])
                if new_name != HOST_NAME:
                    HOST_NAME = new_name
                    cfg = load_app_config()
                    cfg["host_name"] = "" if new_name == DEFAULT_HOST_NAME else new_name
                    save_app_config(cfg)
                    add_event(f"This PC is now called: {HOST_NAME}")
                    broadcast_sse("host_info", {"host_name": HOST_NAME})
            self.send_json({"status": "ok", "auto_clipboard": AUTO_CLIPBOARD, "host_name": HOST_NAME})
            return

        # Handle PIN Mode Switch (/api/pin/mode - Host Only)
        if self.path == '/api/pin/mode':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body)
                new_mode = data.get("mode", "rotating")
                custom_pin = str(data.get("pin", "")).strip()

                with state_lock:
                    if new_mode in ("static", "rotating"):
                        PIN_MODE = new_mode
                    if custom_pin and len(custom_pin) == 4 and custom_pin.isdigit():
                        STATIC_PIN = custom_pin
                    if PIN_MODE == "static":
                        CURRENT_PIN = STATIC_PIN if (STATIC_PIN and len(STATIC_PIN) == 4) else "1234"
                        PREVIOUS_PIN = CURRENT_PIN
                    else:
                        NEXT_CHANGE = time.time() + 30

                cfg = load_app_config()
                cfg["pin_mode"] = PIN_MODE
                cfg["static_pin"] = STATIC_PIN
                save_app_config(cfg)

                add_event(f"PIN Security Mode: {PIN_MODE.capitalize()} ({CURRENT_PIN})")

                self.send_json({"status": "ok", "mode": PIN_MODE, "pin": CURRENT_PIN})
                return
            except Exception as e:
                self.send_error(500, str(e))
                return

        # 3. HANDLE SHARED CLIPBOARD & CHAT POST (/api/text)
        if self.path in ('/api/text', '/api/clipboard'):
            global SHARED_TEXT, TEXT_TIMESTAMP
            length = int(self.headers.get('Content-Length', 0))
            if length > 1024 * 64:
                try:
                    self.rfile.read(min(length, 131072))
                except Exception:
                    pass
                self.send_error(413, "Clipboard payload too large (Max 64KB)")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body)
                new_text = str(data.get("text", data.get("clipboard", data.get("message", "")))).strip()
            except Exception:
                new_text = body.strip()

            if not new_text:
                self.send_error(400, "Message cannot be empty")
                return

            # Determine sender attribution
            client_token = self.get_session_token()
            if client_token and client_token in SESSIONS:
                sess = SESSIONS[client_token]
                if isinstance(sess, dict):
                    sender_name = sess.get("nickname", sess.get("device", "Device"))
                    sender_id = sess.get("id", client_token[:8])
                    device_type = sess.get("device", "device")
                else:
                    sender_name = "Client Device"
                    sender_id = client_token[:8]
                    device_type = "device"
                is_host = False
            elif self.is_host_client():
                sender_name = HOST_NAME
                sender_id = "host"
                device_type = "desktop"
                is_host = True
            else:
                sender_name = "Client Device"
                sender_id = "client"
                device_type = "device"
                is_host = False

            with state_lock:
                msg = make_chat_message(new_text, sender_name, sender_id, is_host=is_host, device_type=device_type)
                CHAT_MESSAGES.append(msg)
                SHARED_TEXT = new_text
                TEXT_TIMESTAMP = int(time.time())
                clip_data = {
                    "text": SHARED_TEXT,
                    "timestamp": TEXT_TIMESTAMP,
                    "messages": list(CHAT_MESSAGES),
                    "new_message": msg
                }

            # Auto-copy incoming messages to the host PC's clipboard (host setting). Done server-side
            # only: a browser-side navigator.clipboard.writeText() without a click makes Chromium /
            # WebView2 show a "wants to see text and images copied to the clipboard" permission prompt.
            if AUTO_CLIPBOARD and not is_host:
                try:
                    pyperclip.copy(new_text)
                except Exception:
                    pass

            snippet = (new_text[:35] + "...") if len(new_text) > 35 else new_text
            add_event(f"Chat from {sender_name}: {snippet}")
            if not is_host:
                trigger_desktop_notification(f"PyShare — {sender_name}", snippet)
            broadcast_sse("clipboard", clip_data)
            self.send_json({
                "status": "ok",
                "timestamp": TEXT_TIMESTAMP,
                "message": msg,
                "messages": list(CHAT_MESSAGES)
            })
            return

        # HANDLE CHAT CLEAR (/api/chat/clear - Host Only)
        if self.path == '/api/chat/clear':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            with state_lock:
                CHAT_MESSAGES.clear()
                SHARED_TEXT = ""
                TEXT_TIMESTAMP = int(time.time())
                clip_data = {
                    "text": "",
                    "timestamp": TEXT_TIMESTAMP,
                    "messages": [],
                    "cleared": True
                }
            add_event("Chat history cleared by Host")
            broadcast_sse("clipboard", clip_data)
            self.send_json({"status": "ok", "messages": []})
            return

        # 4. HANDLE FILE DELETION (/api/delete - Host Only)
        if self.path == '/api/delete':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body)
                raw_req_fn = data.get('filename', '')
                clean_fn = urllib.parse.unquote(raw_req_fn).replace('\\', '/').lstrip('/')
                if '..' in clean_fn.split('/'):
                    self.send_error(400, "Invalid filename")
                    return
                fn = os.path.basename(clean_fn)
                folder = data.get('folder', 'shared')
                if folder == 'shared' and (clean_fn in STAGED_FILES or fn in STAGED_FILES):
                    target_key = clean_fn if clean_fn in STAGED_FILES else fn
                    staged_info = STAGED_FILES.get(target_key, {})
                    staged_path = staged_info.get("path", "")
                    unstage_file(target_key)
                    # Only a copy PyShare made itself is deleted; an original stays where it is.
                    # (commonpath would fail here for a file on another drive)
                    if staged_path and os.path.isfile(staged_path) and path_inside(DOWNLOAD_DIR, staged_path):
                        try:
                            os.remove(staged_path)
                        except Exception:
                            pass
                    add_event(f"Unshared: {target_key}")
                    broadcast_sse("files", get_files_data())
                    self.send_json({"status": "ok", "deleted": target_key})
                    return

                target_dir = UPLOAD_DIR if folder == 'received' else DOWNLOAD_DIR
                safe_target_dir = os.path.abspath(target_dir)
                target_fp = os.path.abspath(os.path.join(safe_target_dir, clean_fn))
                if not (os.path.commonpath([safe_target_dir, target_fp]) == safe_target_dir and os.path.isfile(target_fp)):
                    # Check by basename if direct path didn't match
                    target_fp = os.path.abspath(os.path.join(safe_target_dir, fn))

                if os.path.commonpath([safe_target_dir, target_fp]) == safe_target_dir and os.path.isfile(target_fp):
                    os.remove(target_fp)
                    parent_d = os.path.dirname(target_fp)
                    if parent_d != safe_target_dir:
                        # Folders left empty go too, but never the Received/Shared folder itself or anything above it
                        try:
                            while parent_d != safe_target_dir and path_inside(safe_target_dir, parent_d):
                                os.rmdir(parent_d)
                                parent_d = os.path.dirname(parent_d)
                        except OSError:
                            pass
                    add_event(f"Deleted: {clean_fn or fn}")
                    broadcast_sse("files", get_files_data())
                    self.send_json({"status": "ok", "deleted": clean_fn or fn})
                    return
                else:
                    self.send_error(404, "File not found")
                    return
            except Exception as e:
                self.send_error(500, str(e))
                return

        # Handle Peer Disconnect / Session Revocation (/api/peers/disconnect - Host Only)
        if self.path == '/api/peers/disconnect':
            if not self.is_host_client():
                self.send_error(403, "Host Only")
                return
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body) if body else {}
                target_id = str(data.get("id", "")).strip()
                target_ip = str(data.get("ip", "")).strip()
                removed = 0
                with state_lock:
                    to_remove = []
                    for t, s in list(SESSIONS.items()):
                        s_id = s.get("id") if isinstance(s, dict) else t[:8]
                        s_ip = s.get("ip") if isinstance(s, dict) else None
                        if target_id and s_id == target_id:
                            to_remove.append(t)
                        elif target_ip and s_ip == target_ip:
                            to_remove.append(t)
                    for t in to_remove:
                        SESSIONS.pop(t, None)
                        removed += 1
                if to_remove:
                    close_sse_streams(set(to_remove))
                if removed > 0:
                    add_event(f"Revoked device access ({target_id or target_ip})")
                    broadcast_sse("peers", get_connected_peers())
                self.send_json({"status": "ok", "removed": removed})
                return
            except Exception as e:
                self.send_error(500, str(e))
                return

        # Handle Device Renaming (/api/device/rename)
        if self.path in ('/api/device/rename', '/api/peers/rename'):
            length = int(self.headers.get('Content-Length', 0))
            if length > 512:
                self.send_error(400, "Bad Request")
                return
            body = self.rfile.read(length).decode('utf-8', errors='ignore')
            try:
                data = json.loads(body) if body else {}
                new_nickname = str(data.get("nickname", data.get("name", ""))).strip()
                new_nickname = re.sub(r'[\x00-\x1f\x7f]', '', new_nickname)[:32].strip()
                if not new_nickname:
                    self.send_error(400, "Nickname cannot be empty")
                    return

                target_id = str(data.get("id", "")).strip()
                client_token = self.get_session_token()
                updated = False
                
                with state_lock:
                    if self.is_host_client() and target_id:
                        # Host renaming any peer by ID
                        for t, s in SESSIONS.items():
                            s_id = s.get("id") if isinstance(s, dict) else t[:8]
                            if s_id == target_id:
                                if isinstance(s, dict):
                                    s["nickname"] = new_nickname
                                    updated = True
                                break
                    elif client_token and client_token in SESSIONS:
                        # Client renaming their own device
                        sess = SESSIONS[client_token]
                        if isinstance(sess, dict):
                            sess["nickname"] = new_nickname
                            updated = True

                if updated:
                    add_event(f"Device renamed: {new_nickname}")
                    broadcast_sse("peers", get_connected_peers())
                    self.send_json({"status": "ok", "nickname": new_nickname})
                else:
                    self.send_error(404, "Session not found")
                return
            except Exception as e:
                self.send_error(500, str(e))
                return

        # 5. HANDLE FILE UPLOAD (High-speed 256KB buffer + throttled progress lock)
        client_ip = self.get_client_ip()
        transfer_id = None
        try:
            is_chat_upload = ("dest=chat" in self.path) or self.path.startswith("/api/chat/upload")
            is_host_upload = (("dest=host" in self.path) and self.is_host_client()) or is_chat_upload
            target_dir = DOWNLOAD_DIR if is_host_upload else UPLOAD_DIR

            encoded_fn = self.headers.get('X-File-Name')
            if not encoded_fn:
                self.send_error(400, "Missing X-File-Name header")
                return
                
            raw_fn = os.path.basename(urllib.parse.unquote(encoded_fn)).strip()
            # Sanitize control characters and Windows forbidden characters (< > : " / \ | ? * and ASCII 0x00-0x1f)
            raw_fn = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', raw_fn).strip(' .')
            # Sanitize filename: prevent empty names or reserved Windows device names
            reserved_names = {'con', 'prn', 'aux', 'nul', 'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9', 'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'}
            base_check = raw_fn.split('.')[0].lower()
            if not raw_fn or raw_fn in ('.', '..') or base_check in reserved_names:
                raw_fn = f"upload_{int(time.time())}.bin"
            length = int(self.headers.get('Content-Length', 0))
            
            # Directory Structure Preservation (X-Relative-Path)
            encoded_rel = self.headers.get('X-Relative-Path')
            safe_sub_dir = ""
            if encoded_rel and not is_chat_upload:
                try:
                    raw_rel = urllib.parse.unquote(encoded_rel).strip().replace('\\', '/')
                    dir_parts = [p for p in raw_rel.split('/')[:-1] if p]
                    safe_parts = []
                    for part in dir_parts:
                        clean_part = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', part).strip(' .')
                        part_check = clean_part.split('.')[0].lower()
                        if not clean_part or clean_part in ('.', '..') or part_check in reserved_names:
                            continue
                        safe_parts.append(clean_part)
                    if safe_parts:
                        safe_sub_dir = os.path.join(*safe_parts)
                except Exception:
                    safe_sub_dir = ""

            upload_dest_dir = os.path.abspath(os.path.join(target_dir, safe_sub_dir)) if safe_sub_dir else os.path.abspath(target_dir)
            if os.path.commonpath([os.path.abspath(target_dir), upload_dest_dir]) != os.path.abspath(target_dir):
                upload_dest_dir = os.path.abspath(target_dir)

            os.makedirs(upload_dest_dir, exist_ok=True)

            out_path = get_unique_filepath(upload_dest_dir, raw_fn)
            actual_fn = os.path.relpath(out_path, target_dir).replace('\\', '/')
            part_path = out_path + ".part"
            
            remain = length
            total_size = length
            
            if not is_host_upload:
                add_event(f"Receiving: {actual_fn}")

                def header_int(name, cap):
                    try:
                        return min(max(int(self.headers.get(name, 0)), 0), cap)
                    except (TypeError, ValueError):
                        return 0
                # Optional batch hints from the phone's upload queue (UploadQueueManager in scripts.js)
                batch_id = re.sub(r'[^A-Za-z0-9_-]', '', self.headers.get('X-Upload-Batch', ''))[:32]
                transfer_id = start_upload(client_ip, actual_fn, total_size, batch_id,
                                           header_int('X-Batch-Files', 100000), header_int('X-Batch-Bytes', 1 << 50))
                publish_upload_progress(force=True)

            last_status_time = 0
            read_fn = self.rfile.read1 if hasattr(self.rfile, 'read1') else self.rfile.read
            previous_timeout = self.connection.gettimeout()
            self.connection.settimeout(UPLOAD_STALL_TIMEOUT)   # each read may wait at most this long for data
            try:
                with open(part_path, 'wb', buffering=1048576) as f:
                    while remain > 0:
                        chunk = read_fn(min(remain, 1048576))
                        if not chunk: 
                            break
                        f.write(chunk)
                        remain -= len(chunk)
                        
                        if transfer_id:
                            now = time.time()
                            if now - last_status_time >= 0.25:
                                last_status_time = now
                                update_upload(transfer_id, total_size - remain)
                                publish_upload_progress()
                if remain == 0:
                    # Atomic commit: Rename completed .part file to final path
                    if os.path.exists(out_path):
                        os.remove(out_path)
                    os.rename(part_path, out_path)
                    if is_host_upload:
                        stage_file(out_path)
                else:
                    if os.path.exists(part_path):
                        os.remove(part_path)
                    raise IOError("Transfer interrupted before complete upload")
            except Exception as e:
                if os.path.exists(part_path):
                    try:
                        os.remove(part_path)
                    except Exception:
                        pass
                raise e
            finally:
                self.connection.settimeout(previous_timeout)
                        
            if transfer_id:
                finish_upload(transfer_id, ok=True)
                publish_upload_progress(force=True)

            if is_chat_upload:
                client_token = self.get_session_token()
                if client_token and client_token in SESSIONS:
                    sess = SESSIONS[client_token]
                    sender_name = sess.get("nickname", sess.get("device", "Device")) if isinstance(sess, dict) else "Client Device"
                    sender_id = sess.get("id", client_token[:8]) if isinstance(sess, dict) else client_token[:8]
                    device_type = sess.get("device", "device") if isinstance(sess, dict) else "device"
                    is_sender_host = False
                elif self.is_host_client():
                    sender_name = HOST_NAME
                    sender_id = "host"
                    device_type = "desktop"
                    is_sender_host = True
                else:
                    sender_name = "Client Device"
                    sender_id = "client"
                    device_type = "device"
                    is_sender_host = False

                is_img = any(actual_fn.lower().endswith(ext) for ext in ('.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp'))
                msg_type = "image" if is_img else "file"
                attachment_info = {
                    "url": f"/download/{urllib.parse.quote(actual_fn)}",
                    "preview_url": f"/view/{urllib.parse.quote(actual_fn)}",
                    "name": actual_fn,
                    "size": total_size,
                    "is_image": is_img
                }
                chat_text = f"Shared an image: {actual_fn}" if is_img else f"Shared a file: {actual_fn}"
                with state_lock:
                    msg = make_chat_message(
                        chat_text,
                        sender_name,
                        sender_id,
                        is_host=is_sender_host,
                        device_type=device_type,
                        msg_type=msg_type,
                        attachment=attachment_info
                    )
                    CHAT_MESSAGES.append(msg)
                    SHARED_TEXT = chat_text
                    TEXT_TIMESTAMP = int(time.time())
                    clip_data = {
                        "text": SHARED_TEXT,
                        "timestamp": TEXT_TIMESTAMP,
                        "messages": list(CHAT_MESSAGES),
                        "new_message": msg
                    }
                broadcast_sse("clipboard", clip_data)
                broadcast_sse("files", get_files_data())
                if not is_sender_host:
                    trigger_desktop_notification(f"PyShare — {sender_name}", chat_text)
                
                self.send_json({"status": "ok", "filename": actual_fn, "message": msg, "attachment": attachment_info})
                return

            msg = f"Added to Shared: {actual_fn}" if is_host_upload else f"File received: {actual_fn}"
            add_event(msg)
            if not is_host_upload:
                with state_lock:
                    sess = SESSIONS.get(self.get_session_token())
                sender = sess.get("nickname") or "" if isinstance(sess, dict) else ""
                note_received(client_ip, sender, actual_fn, out_path, total_size)
            
            # Broadcast updated file lists immediately across all connected devices
            broadcast_sse("files", get_files_data())
            
            self.send_json({"status": "ok", "filename": actual_fn})
            
        except Exception as e:
            if transfer_id:
                finish_upload(transfer_id, ok=False)
                publish_upload_progress(force=True)
            if isinstance(e, TimeoutError):   # socket.timeout: the sender went silent mid-upload
                add_event(f"Upload stopped (no data for {UPLOAD_STALL_TIMEOUT}s): {actual_fn if 'actual_fn' in locals() else 'file'}")
                self.close_connection = True   # nobody is listening for a reply
                return
            self.send_error(500, str(e))

# --- SERVER CONTROLLER ---
# --- DESKTOP APPLICATION LAUNCHER ---
def launch_desktop_app(url):
    """
    PyShare Server Core Runner.
    Native Desktop GUI runs via app_gui.py without spawning any browser windows.
    """
    print(f"[*] PyShare server active at: {url}")
    print("[*] Press Ctrl+C to terminate.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


class FastThreadingTCPServer(socketserver.ThreadingTCPServer):
    # On Windows, SO_REUSEADDR lets a SECOND process bind a port that is already listening.
    # Two PyShare instances then silently share 8010 and the OS splits clients between them:
    # phones land on the server that doesn't have their session (random 401s, chat "won't send",
    # missing files). Claim the port exclusively there so the port loop moves on to 8011.
    # On Linux/macOS SO_REUSEADDR only allows quick restarts (TIME_WAIT), so keep it.
    allow_reuse_address = (os.name != 'nt')
    daemon_threads = True

    def handle_error(self, request, client_address):
        exc_type, _, _ = sys.exc_info()
        if exc_type in (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            return
        super().handle_error(request, client_address)

    def server_bind(self):
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4194304)
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4194304)
        except Exception:
            pass
        super().server_bind()

    def get_request(self):
        conn, addr = super().get_request()
        try:
            conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except Exception:
            pass
        return conn, addr

def apply_saved_settings(cfg):
    """Apply persisted host settings (PIN mode, fixed PIN, auto-copy) from the config dict."""
    global PIN_MODE, STATIC_PIN, AUTO_CLIPBOARD, HOST_NAME
    with state_lock:
        PIN_MODE = cfg.get("pin_mode") if cfg.get("pin_mode") in ("static", "rotating") else "rotating"
        saved_pin = str(cfg.get("static_pin", "1234")).strip()
        STATIC_PIN = saved_pin if (len(saved_pin) == 4 and saved_pin.isdigit()) else "1234"
        AUTO_CLIPBOARD = bool(cfg.get("auto_clipboard", True))
        HOST_NAME = clean_host_name(cfg.get("host_name", ""))

def start_server():
    global BASE_DIR, UPLOAD_DIR, DOWNLOAD_DIR, httpd, ACTUAL_PORT, zc, SHARED_LIST_FILE

    print("\n" + "="*45)
    print("[*] Starting PyShare...")

    try:
        cfg = load_app_config()
        defaults = get_default_directories()
        # Saved settings used to be ignored at startup (a fixed PIN reverted to rotating on restart)
        apply_saved_settings(cfg)
        DOWNLOAD_DIR = os.path.abspath(cfg.get("shared_dir", defaults["shared_dir"]))
        UPLOAD_DIR = os.path.abspath(cfg.get("received_dir", defaults["received_dir"]))
        try:
            os.makedirs(UPLOAD_DIR, exist_ok=True)
            os.makedirs(DOWNLOAD_DIR, exist_ok=True)
            BASE_DIR = os.path.dirname(DOWNLOAD_DIR)
        except Exception as e:
            fallback_base = os.path.join(tempfile.gettempdir(), "PyShare_Files")
            DOWNLOAD_DIR = os.path.join(fallback_base, "Shared_Files")
            UPLOAD_DIR = os.path.join(fallback_base, "Received_Files")
            os.makedirs(UPLOAD_DIR, exist_ok=True)
            os.makedirs(DOWNLOAD_DIR, exist_ok=True)
            BASE_DIR = fallback_base
            print(f"[*] Storage restricted ({e}). Using fallback storage: {BASE_DIR}")
        remove_empty_old_folders()
        SHARED_LIST_FILE = os.path.join(app_data_dir(), SHARED_LIST_NAME)
        load_shared_list()
    except Exception as e:
        print(f"[!] Storage Directory Initialization Warning: {e}")

    socketserver.TCPServer.allow_reuse_address = True
    for port in range(START_PORT, START_PORT + 10):
        try:
            server = FastThreadingTCPServer(("", port), FinalFileHandler)
            ACTUAL_PORT = port
            httpd = server
            break
        except OSError: 
            continue

    if not httpd: 
        print("[!] Could not bind to any available port.")
        return

    # Start PIN Rotation & 1-second countdown ticker
    start_pin_rotator()
    start_lan_discovery()

    ip = get_ip()
    url = f'http://{ip}:{ACTUAL_PORT}'
    remove_legacy_qr_file()

    # mDNS Service Broadcast
    try:
        zc = Zeroconf()
        desc = {'app': 'PyShare', 'device': socket.gethostname(), 'url': url}
        info = ServiceInfo(
            "_pyshare._tcp.local.",
            f"{socket.gethostname()}._pyshare._tcp.local.",
            addresses=[socket.inet_aton(ip)],
            port=ACTUAL_PORT,
            properties=desc,
            server=f"{socket.gethostname()}.local."
        )
        zc.register_service(info)
        print(f"[+] mDNS Service Active: _pyshare._tcp.local.")
    except Exception as e:
        print(f"[*] mDNS Broadcast Notice: {e}")

    print(f"[+] PyShare Server Live at: {url}")
    print(f"[+] Received files: {UPLOAD_DIR}")
    add_event("Server started. Ready for connections.")
    print("="*45 + "\n")
    
    # Run HTTP server on background daemon thread
    server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    server_thread.start()

    host_app_url = f"http://127.0.0.1:{ACTUAL_PORT}/"
    try:
        launch_desktop_app(host_app_url)
    except KeyboardInterrupt: 
        print("\n[-] Shutting down server...")
    finally:
        stop_tunnel()
        if zc:
            try:
                zc.unregister_all_services()
                zc.close()
            except Exception: pass
        if httpd:
            try:
                httpd.shutdown()
                httpd.server_close()
            except Exception: pass
        print("[-] PyShare Stopped.")

main = start_server

if __name__ == "__main__":
    if "--no-gui" in sys.argv:
        start_server()
    else:
        try:
            import app_gui
            app_gui.start_native_app()
        except Exception as e:
            print(f"[*] Native GUI notice: {e}, falling back to server mode.")
            start_server()
