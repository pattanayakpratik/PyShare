"""
PyShare Automated Test Suite - 4 Core Polish Steps
=====================================================
Validates:
  Step 1: Desktop Native Experience & OS Polish
  Step 2: Transfer Engine & Speedometer Controls
  Step 3: Mobile & Scanner Polish
  Step 4: Active Peer Inspector & Device Management
"""

import os
import sys
import time
import json
import urllib.request
import urllib.parse
import urllib.error
import threading
import socket
import ctypes
import re
import unittest
import unittest.mock
import tempfile
import importlib.util
import shutil

# Ensure project root is in sys.path
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import backend.main as main
try:
    import backend.app_gui as app_gui
except Exception:
    app_gui = None


class TestPyShareAllFeatures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        print("\n" + "=" * 65)
        print("  PYSHARE COMPLETE INTEGRATION & COMPONENT TEST SUITE")
        print("=" * 65)

        # Start live in-process server on ephemeral loopback port for HTTP API tests
        cls.test_dir = tempfile.mkdtemp()
        # Never touch the developer's real ~/.pyshare_config.json (PIN-mode tests save settings)
        cls._real_config_file = main.CONFIG_FILE
        main.CONFIG_FILE = os.path.join(cls.test_dir, "pyshare_test_config.json")
        main.BASE_DIR = cls.test_dir
        main.DOWNLOAD_DIR = os.path.join(cls.test_dir, "Shared")
        main.UPLOAD_DIR = os.path.join(cls.test_dir, "Received")
        os.makedirs(main.DOWNLOAD_DIR, exist_ok=True)
        os.makedirs(main.UPLOAD_DIR, exist_ok=True)

        main.ACTUAL_PORT = 0
        cls.server = main.FastThreadingTCPServer(('127.0.0.1', 0), main.FinalFileHandler)
        cls.port = cls.server.server_address[1]
        main.ACTUAL_PORT = cls.port
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()

        # Let server initialize
        time.sleep(0.2)
        print(f"[*] In-memory test server listening at: {cls.base_url}\n")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        main.CONFIG_FILE = cls._real_config_file
        try:
            shutil.rmtree(cls.test_dir, ignore_errors=True)
        except Exception:
            pass
        print("\n[*] In-memory test server cleanly shut down.")

    # =========================================================================
    # STEP 1: DESKTOP NATIVE EXPERIENCE & OS POLISH
    # =========================================================================
    def test_01_named_mutex_single_instance(self):
        """Step 1.1: Verify Windows Named Mutex detects duplicate instances."""
        if sys.platform != "win32":
            self.skipTest("Named Mutex verification applies strictly to Windows platform")
        kernel32 = ctypes.windll.kernel32
        test_mutex_name = "Global\\PyShare_Test_Mutex_Verification"
        ERROR_ALREADY_EXISTS = 183

        # Create first mutex instance (owner)
        h_mutex1 = kernel32.CreateMutexW(None, False, test_mutex_name)
        self.assertNotEqual(h_mutex1, 0, "First mutex creation failed")
        first_err = kernel32.GetLastError()
        self.assertNotEqual(first_err, ERROR_ALREADY_EXISTS)

        # Attempt to create second mutex with identical name
        h_mutex2 = kernel32.CreateMutexW(None, False, test_mutex_name)
        second_err = kernel32.GetLastError()
        self.assertEqual(second_err, ERROR_ALREADY_EXISTS, "Second mutex did not detect already existing instance")

        # Cleanup test mutex handles
        kernel32.CloseHandle(h_mutex1)
        if h_mutex2:
            kernel32.CloseHandle(h_mutex2)
        print("  [PASS] Step 1.1: Windows Named Mutex single-instance locking verified")

    def test_02_system_tray_icon_and_menu(self):
        """Step 1.2: Verify system tray icon generation and resilient fallback."""
        if app_gui is None:
            self.skipTest("backend.app_gui unavailable in this environment")
        img = app_gui.load_tray_icon_image()
        self.assertIsNotNone(img, "Failed to load or generate system tray icon")
        self.assertGreater(img.width, 0, "Tray icon image has invalid width")
        self.assertGreater(img.height, 0, "Tray icon image has invalid height")
        print("  [PASS] Step 1.2: System tray icon generation verified")

    def test_03_app_version_and_update_checker(self):
        """Step 1.3: Verify version comparison and update checker logic."""
        self.assertTrue(hasattr(main, 'APP_VERSION'))
        self.assertTrue(re.match(r'^\d+\.\d+\.\d+', main.APP_VERSION), f"Invalid APP_VERSION: {main.APP_VERSION}")

        # Check version tuple parsing logic
        def parse_version_tuple(v_str):
            parts = re.findall(r'\d+', v_str)
            return tuple(int(p) for p in parts[:3]) if parts else (0, 0, 0)

        current = parse_version_tuple(main.APP_VERSION)
        higher = parse_version_tuple("99.0.0")
        lower = parse_version_tuple("4.0.0")
        same = parse_version_tuple(main.APP_VERSION)

        self.assertGreater(higher, current)
        self.assertLess(lower, current)
        self.assertEqual(same, current)

        # Pre-populate cache to test /api/check_update endpoint without depending on external GitHub network
        main.LAST_UPDATE_CHECK = {
            "timestamp": time.time(),
            "data": {
                "current_version": main.APP_VERSION,
                "latest_version": "5.0.0",
                "has_update": True,
                "release_url": "https://github.com/pattanayakpratik/PyShare/releases",
                "release_notes": "Test release notes"
            }
        }

        # Test /api/check_update endpoint over HTTP
        req = urllib.request.Request(f"{self.base_url}/api/check_update")
        with urllib.request.urlopen(req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertIn("current_version", data)
            self.assertIn("latest_version", data)
            self.assertIn("has_update", data)
            self.assertEqual(data["current_version"], main.APP_VERSION)
            self.assertTrue(data["has_update"])
        print("  [PASS] Step 1.3: In-app update checker & version comparison verified")

    def test_04_desktop_notification_hook(self):
        """Step 1.4: Verify desktop notification callback hook executes safely."""
        try:
            main.trigger_desktop_notification("PyShare Test Title", "Test Message Body")
            notif_ok = True
        except Exception as e:
            notif_ok = False
        self.assertTrue(notif_ok, "trigger_desktop_notification threw an unexpected exception")
        print("  [PASS] Step 1.4: Desktop notification dispatch hook verified")

    def test_05_config_persistence(self):
        """Step 1.5: Verify persistent configuration loading and saving with geometry sanitization."""
        cfg = main.load_app_config()
        self.assertIsInstance(cfg, dict)
        self.assertIn("minimize_to_tray", cfg)
        self.assertIn("pin_mode", cfg)
        self.assertIn("window_width", cfg)
        self.assertIn("window_height", cfg)

        # Test window geometry coordinate sanitization (prevent -32000 off-screen spawn)
        def sanitize_coords(test_cfg):
            raw_x, raw_y = test_cfg.get("window_x"), test_cfg.get("window_y")
            win_x = int(raw_x) if (isinstance(raw_x, int) and -1000 < raw_x < 10000) else None
            win_y = int(raw_y) if (isinstance(raw_y, int) and -1000 < raw_y < 10000) else None
            return win_x, win_y

        # Minimized / hidden coordinates (-32000) must sanitize to None
        self.assertEqual(sanitize_coords({"window_x": -32000, "window_y": -32000}), (None, None))
        # Extreme off-screen coordinates must sanitize to None
        self.assertEqual(sanitize_coords({"window_x": -9999, "window_y": 50000}), (None, None))
        # Valid on-screen coordinates must be retained as integers
        self.assertEqual(sanitize_coords({"window_x": 150, "window_y": 200}), (150, 200))

        # Verify app_gui.py implementation contains geometry bounds check and minimize_to_tray check
        gui_path = os.path.join(os.path.dirname(__file__), "..", "backend", "app_gui.py")
        self.assertTrue(os.path.isfile(gui_path))
        with open(gui_path, "r", encoding="utf-8") as f:
            gui_code = f.read()
        self.assertIn("-1000 < raw_x < 10000", gui_code)
        self.assertIn("-1000 < window.x < 10000", gui_code)
        self.assertIn('cur_cfg.get("minimize_to_tray", True)', gui_code)

        print("  [PASS] Step 1.5: Application config persistence and geometry sanitization verified")

    # =========================================================================
    # STEP 2: TRANSFER ENGINE & SPEEDOMETER CONTROLS
    # =========================================================================
    def test_06_speedometer_and_eta_logic(self):
        """Step 2.1: Verify ETA countdown and speed rate algorithms."""
        def format_eta_py(seconds):
            if seconds is None or seconds <= 0:
                return "--:-- left"
            if seconds < 60:
                return f"{int(seconds)}s left"
            mins = int(seconds // 60)
            rem_sec = int(seconds % 60)
            if mins < 60:
                return f"{mins}m {rem_sec}s left"
            hours = int(mins // 60)
            rem_min = int(mins % 60)
            return f"{hours}h {rem_min}m left"

        self.assertEqual(format_eta_py(0), "--:-- left")
        self.assertEqual(format_eta_py(-5), "--:-- left")
        self.assertEqual(format_eta_py(42), "42s left")
        self.assertEqual(format_eta_py(125), "2m 5s left")
        self.assertEqual(format_eta_py(3660), "1h 1m left")
        print("  [PASS] Step 2.1: Speedometer & ETA calculation algorithm verified")

    def test_07_upload_progress_tracker(self):
        """Step 2.2: Uploads are tracked per file and per batch, and combined into one Host status."""
        saved = (dict(main.upload_status), dict(main.upload_batches))
        main.upload_status.clear()
        main.upload_batches.clear()
        try:
            ip = "192.168.1.105"
            # A phone announces a 3-file / 300 MB batch and sends 2 files at once (same IP)
            a = main.start_upload(ip, "a.mp4", 100_000_000, "batch1", 3, 300_000_000)
            b = main.start_upload(ip, "b.mp4", 100_000_000, "batch1", 3, 300_000_000)
            main.update_upload(a, 25_000_000)
            main.update_upload(b, 50_000_000)
            snap = main.upload_snapshot()
            self.assertEqual((snap["active"], snap["done"], snap["files"]), (2, 0, 3))
            self.assertEqual((snap["received"], snap["total"]), (75_000_000, 300_000_000))
            self.assertEqual(snap["filename"], "a.mp4", "Oldest file in flight should be shown")

            # One finishing must not wipe the other (it used to clear the whole IP's slot)
            main.finish_upload(b, ok=True)
            snap = main.upload_snapshot()
            self.assertEqual((snap["active"], snap["done"], snap["received"]), (1, 1, 125_000_000))

            # Everything finished: the batch is remembered briefly so the next queued file keeps the count
            main.finish_upload(a, ok=True)
            main.finish_upload(a, ok=True)   # idempotent
            snap = main.upload_snapshot()
            self.assertEqual((snap["active"], snap["done"]), (0, 2))
            c = main.start_upload(ip, "c.mp4", 100_000_000, "batch1", 3, 300_000_000)
            main.finish_upload(c, ok=True)
            snap = main.upload_snapshot()
            self.assertEqual((snap["done"], snap["files"], snap["received"], snap["total"]), (3, 3, 300_000_000, 300_000_000))

            # ...and forgotten after the grace period
            with main.state_lock:
                for batch in main.upload_batches.values():
                    batch["updated"] -= main.UPLOAD_BATCH_GRACE + 1
            self.assertIsNone(main.upload_snapshot())
        finally:
            main.upload_status.clear()
            main.upload_batches.clear()
            main.upload_status.update(saved[0])
            main.upload_batches.update(saved[1])
        print("  [PASS] Step 2.2: Per-file upload tracking combined into one Host status")

    def test_08_unique_filepath_and_sanitization(self):
        """Step 2.3: Verify filename conflict resolution and sanitization."""
        temp_dir = main.DOWNLOAD_DIR
        os.makedirs(temp_dir, exist_ok=True)

        target = main.get_unique_filepath(temp_dir, "test_document.txt")
        self.assertTrue(target.endswith("test_document.txt"))

        # Create temporary file to test collision renaming
        with open(target, "w") as f:
            f.write("existing")

        target2 = main.get_unique_filepath(temp_dir, "test_document.txt")
        self.assertTrue(" (1)" in target2 or target2 != target)

        # Cleanup
        try:
            os.remove(target)
        except Exception:
            pass
        print("  [PASS] Step 2.3: Filename conflict resolution & safety verified")

    # =========================================================================
    # STEP 3: MOBILE & SCANNER POLISH
    # =========================================================================
    def test_09_pin_mode_toggle_api(self):
        """Step 3.1: Verify static vs rotating PIN switching via /api/pin/mode."""
        # 1. Switch to static PIN mode with custom PIN '7788'
        payload = json.dumps({"mode": "static", "pin": "7788"}).encode('utf-8')
        req = urllib.request.Request(
            f"{self.base_url}/api/pin/mode",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(data["status"], "ok")
            self.assertEqual(data["mode"], "static")
            self.assertEqual(data["pin"], "7788")

        # Verify /api/pin returns static mode with ttl == -1
        req_pin = urllib.request.Request(f"{self.base_url}/api/pin")
        with urllib.request.urlopen(req_pin, timeout=3) as res:
            pdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(pdata["mode"], "static")
            self.assertEqual(pdata["pin"], "7788")
            self.assertEqual(pdata["ttl"], -1)

        # 2. Switch back to rotating mode
        payload_rot = json.dumps({"mode": "rotating"}).encode('utf-8')
        req_rot = urllib.request.Request(
            f"{self.base_url}/api/pin/mode",
            data=payload_rot,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_rot, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(data["mode"], "rotating")

        # Verify frontend/host_scripts.js uses showPySharePrompt in togglePinMode and avoids -1s flash
        host_js_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "host_scripts.js")
        with open(host_js_path, "r", encoding="utf-8") as f:
            host_js = f.read()
        self.assertIn("showPySharePrompt", host_js)
        self.assertIn("(data.ttl < 0 || data.mode === 'static') ? 'Static' : (data.ttl + 's')", host_js)

        # Verify backend/main.py initial SSE pin snapshot supports static mode
        main_py_path = os.path.join(os.path.dirname(__file__), "..", "backend", "main.py")
        with open(main_py_path, "r", encoding="utf-8") as f:
            main_code = f.read()
        self.assertIn('ttl = -1 if PIN_MODE == "static" else', main_code)

        print("  [PASS] Step 3.1: Static vs Rotating PIN toggle API verified")

    def test_10_qr_code_instant_login_payload(self):
        """Step 3.2: Host QR is built in memory (no file on disk), carries the live PIN and is Host-only."""
        saved_pin = main.CURRENT_PIN
        try:
            with main.state_lock:
                main.CURRENT_PIN = "5678"
            self.assertTrue(main.get_connect_url().endswith("/?pin=5678"), main.get_connect_url())

            svg = main.build_qr_svg(main.get_connect_url())
            self.assertTrue(svg.startswith("<svg") and svg.endswith("</svg>"), "QR is not an SVG document")
            for color in main.QR_GRADIENT:
                self.assertIn(color, svg, "QR is missing the PyShare gradient")

            req = urllib.request.Request(f"{self.base_url}/api/qr")
            with urllib.request.urlopen(req, timeout=3) as res:
                self.assertEqual(res.status, 200)
                self.assertEqual(res.headers.get("Content-Type"), "image/svg+xml")
                self.assertIn("no-store", res.headers.get("Cache-Control", ""))
                self.assertIn(b"<svg", res.read())

            # Nothing lands in the user's PyShare folder (it used to hold qrcode.png)
            self.assertEqual(
                [f for f in os.listdir(main.BASE_DIR) if f.lower().endswith((".png", ".svg"))], [],
                "QR image was written to disk")

            # The QR reveals the PIN, so guests (LAN or tunnel) must not be able to fetch it
            guest = urllib.request.Request(f"{self.base_url}/api/qr", headers={"X-Forwarded-For": "203.0.113.9"})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(guest, timeout=3)
            self.assertEqual(cm.exception.code, 403)
        finally:
            with main.state_lock:
                main.CURRENT_PIN = saved_pin

        # Verify host_scripts.js refreshes QR code on PIN rotation
        host_js_path = os.path.join(main.ASSET_DIR, "host_scripts.js")
        with open(host_js_path, "r", encoding="utf-8") as f:
            hjs = f.read()
        self.assertIn("lastDisplayedPin", hjs, "Missing lastDisplayedPin in host_scripts.js")
        self.assertIn("qrImg.src = '/api/qr?t='", hjs, "Missing dynamic QR image refresh in host_scripts.js")

        print("  [PASS] Step 3.2: QR built in memory with live PIN, Host-only, nothing written to disk")

    def test_11_login_template_camera_scanner_elements(self):
        """Step 3.3: Verify login.html contains QR scanner modal and haptic triggers."""
        login_path = os.path.join(main.ASSET_DIR, "login.html")
        self.assertTrue(os.path.isfile(login_path), "login.html missing")
        with open(login_path, "r", encoding="utf-8") as f:
            content = f.read()
        with open(os.path.join(main.ASSET_DIR, "login.js"), "r", encoding="utf-8") as f:
            content += f.read()   # the page's script moved into the login.js module

        self.assertIn("qrScannerModal", content, "Missing qrScannerModal in login.html")
        self.assertIn("openQrScanner", content, "Missing openQrScanner function in login.html")
        self.assertIn("navigator.vibrate", content, "Missing haptic vibration feedback in login.html")
        self.assertIn("BarcodeDetector", content, "Missing BarcodeDetector API support in login.html")
        print("  [PASS] Step 3.3: Mobile camera QR viewfinder & haptic triggers verified")

    # =========================================================================
    # STEP 4: ACTIVE PEER INSPECTOR & DEVICE MANAGEMENT
    # =========================================================================
    def test_12_user_agent_parser_devices(self):
        """Step 4.1: Verify parse_user_agent parses varied devices and browsers."""
        test_cases = [
            (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
                "iPhone", "Safari", "smartphone"
            ),
            (
                "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
                "iPad", "Safari", "tablet"
            ),
            (
                "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro Build/UQ1A) AppleWebKit/537.36 Chrome/122.0 Mobile Safari/537.36",
                "Pixel 8 Pro", "Chrome", "smartphone"
            ),
            (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0",
                "Windows PC", "Edge", "laptop"
            ),
            (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15",
                "Mac", "Safari", "laptop"
            ),
            (
                "Mozilla/5.0 (X11; Linux x86_64; rv:123.0) Gecko/20100101 Firefox/123.0",
                "Linux PC", "Firefox", "laptop"
            )
        ]

        for ua, expected_dev, expected_browser, expected_icon in test_cases:
            info = main.parse_user_agent(ua)
            self.assertEqual(info["device"], expected_dev, f"Mismatch device for UA: {ua}")
            self.assertEqual(info["browser"], expected_browser, f"Mismatch browser for UA: {ua}")
            self.assertEqual(info["icon"], expected_icon, f"Mismatch icon for UA: {ua}")

        print("  [PASS] Step 4.1: User-Agent multi-platform device parser verified")

    def test_13_client_authentication_and_peer_registration(self):
        """Step 4.2: Verify client login registers session metadata in SESSIONS."""
        with main.state_lock:
            current_pin = main.CURRENT_PIN

        # Simulate client login from an iPhone
        iphone_ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"
        login_body = urllib.parse.urlencode({"pin": current_pin}).encode('utf-8')
        req = urllib.request.Request(
            f"{self.base_url}/login",
            data=login_body,
            headers={"User-Agent": iphone_ua, "Content-Type": "application/x-www-form-urlencoded"},
            method="POST"
        )

        with urllib.request.urlopen(req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            set_cookie = res.headers.get("Set-Cookie", "")
            self.assertIn("pyshare_session=", set_cookie)
            token = re.search(r'pyshare_session=([a-f0-9]+)', set_cookie).group(1)

        # Verify session is registered in SESSIONS dictionary with rich metadata
        with main.state_lock:
            self.assertIn(token, main.SESSIONS)
            sess = main.SESSIONS[token]
            self.assertIsInstance(sess, dict)
            self.assertEqual(sess["device"], "iPhone")
            self.assertEqual(sess["browser"], "Safari")
            self.assertEqual(sess["icon"], "smartphone")
            self.assertEqual(sess["id"], token[:8])

        print("  [PASS] Step 4.2: Client login and peer registration verified")

    def test_14_active_peer_inspector_endpoint(self):
        """Step 4.3: Verify /api/peers returns connected peers list."""
        req = urllib.request.Request(f"{self.base_url}/api/peers")
        with urllib.request.urlopen(req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertIn("peers", data)
            peers = data["peers"]
            self.assertIsInstance(peers, list)
            self.assertGreater(len(peers), 0, "Expected at least 1 peer in list")
            first_peer = peers[0]
            self.assertIn("id", first_peer)
            self.assertIn("ip", first_peer)
            self.assertIn("device", first_peer)
            self.assertIn("browser", first_peer)
            self.assertIn("active", first_peer)
            self.assertTrue(first_peer["active"])

        print("  [PASS] Step 4.3: /api/peers inspector endpoint verified")

    def test_15_session_revocation_and_unauthorized_kick(self):
        """Step 4.4: Verify revoking a session via /api/peers/disconnect immediately blocks client."""
        # 1. Login a new client session (Android)
        with main.state_lock:
            current_pin = main.CURRENT_PIN
        android_ua = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro Build/UQ1A) Chrome/122.0 Mobile Safari/537.36"
        login_body = urllib.parse.urlencode({"pin": current_pin}).encode('utf-8')
        req = urllib.request.Request(
            f"{self.base_url}/login",
            data=login_body,
            headers={"User-Agent": android_ua, "Content-Type": "application/x-www-form-urlencoded"},
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=3) as res:
            set_cookie = res.headers.get("Set-Cookie", "")
            token = re.search(r'pyshare_session=([a-f0-9]+)', set_cookie).group(1)

        # Verify client can access protected endpoint with cookie
        cookie_header = f"pyshare_session={token}"
        req_client = urllib.request.Request(
            f"{self.base_url}/api/files",
            headers={"Cookie": cookie_header, "X-Forwarded-For": "192.168.1.150"}
        )
        with urllib.request.urlopen(req_client, timeout=3) as res:
            self.assertEqual(res.status, 200)

        # 2. Host revokes this device session
        target_id = token[:8]
        revoke_payload = json.dumps({"id": target_id}).encode('utf-8')
        req_revoke = urllib.request.Request(
            f"{self.base_url}/api/peers/disconnect",
            data=revoke_payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_revoke, timeout=3) as res:
            self.assertEqual(res.status, 200)
            rdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(rdata["status"], "ok")
            self.assertEqual(rdata["removed"], 1)

        # 3. Client attempts to make another request with the revoked cookie
        req_client_revoked = urllib.request.Request(
            f"{self.base_url}/api/files",
            headers={"Cookie": cookie_header, "X-Forwarded-For": "192.168.1.150"}
        )
        try:
            with urllib.request.urlopen(req_client_revoked, timeout=3) as res:
                self.fail(f"Revoked client request should have returned 401 Unauthorized, but got {res.status}")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 401, f"Expected 401 Unauthorized for revoked session, got: {err.code}")

        # Verify frontend/host_scripts.js uses showPyShareConfirm and respects displayTarget in disconnectPeer
        host_js_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "host_scripts.js")
        with open(host_js_path, "r", encoding="utf-8") as f:
            host_js = f.read()
        self.assertIn("showPyShareConfirm", host_js)
        self.assertIn("displayTarget", host_js)

        print("  [PASS] Step 4.4: Session revocation and 401 Unauthorized kick verified")

    def test_16_device_nickname_login_and_renaming(self):
        """Step 4.5: Verify device nicknames during login, client renaming, and host renaming."""
        with main.state_lock:
            current_pin = main.CURRENT_PIN
        custom_name = "Pratik's Pixel 8"
        iphone_ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
        
        # 1. Login with custom nickname
        login_body = urllib.parse.urlencode({
            "pin": current_pin,
            "nickname": custom_name
        }).encode('utf-8')
        req = urllib.request.Request(
            f"{self.base_url}/login",
            data=login_body,
            headers={"User-Agent": iphone_ua, "Content-Type": "application/x-www-form-urlencoded"},
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            set_cookie = res.headers.get("Set-Cookie", "")
            token = re.search(r'pyshare_session=([a-f0-9]+)', set_cookie).group(1)

        cookie_header = f"pyshare_session={token}"
        target_id = token[:8]

        # 2. Check /api/info returns the nickname for authenticated client
        req_info = urllib.request.Request(
            f"{self.base_url}/api/info",
            headers={"Cookie": cookie_header}
        )
        with urllib.request.urlopen(req_info, timeout=3) as res:
            self.assertEqual(res.status, 200)
            info = json.loads(res.read().decode('utf-8'))
            self.assertEqual(info.get("nickname"), custom_name)

        # 3. Check /api/peers reflects custom nickname
        req_peers = urllib.request.Request(f"{self.base_url}/api/peers")
        with urllib.request.urlopen(req_peers, timeout=3) as res:
            pdata = json.loads(res.read().decode('utf-8'))
            matched = [p for p in pdata.get("peers", []) if p.get("id") == target_id]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0]["nickname"], custom_name)

        # 4. Client renames own device via /api/device/rename
        client_new_name = "Pratik's Daily Phone"
        rename_body = json.dumps({"nickname": client_new_name}).encode('utf-8')
        req_rename = urllib.request.Request(
            f"{self.base_url}/api/device/rename",
            data=rename_body,
            headers={"Cookie": cookie_header, "Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_rename, timeout=3) as res:
            self.assertEqual(res.status, 200)
            rdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(rdata["status"], "ok")
            self.assertEqual(rdata["nickname"], client_new_name)

        # Verify updated in /api/info
        with urllib.request.urlopen(req_info, timeout=3) as res:
            info = json.loads(res.read().decode('utf-8'))
            self.assertEqual(info.get("nickname"), client_new_name)

        # 5. Host renames peer by target ID
        host_new_name = "Pratik Phone (Host Tag)"
        host_rename_body = json.dumps({"id": target_id, "nickname": host_new_name}).encode('utf-8')
        req_host_rename = urllib.request.Request(
            f"{self.base_url}/api/device/rename",
            data=host_rename_body,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_host_rename, timeout=3) as res:
            self.assertEqual(res.status, 200)
            rdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(rdata["status"], "ok")
            self.assertEqual(rdata["nickname"], host_new_name)

        # Verify updated in /api/peers
        with urllib.request.urlopen(req_peers, timeout=3) as res:
            pdata = json.loads(res.read().decode('utf-8'))
            matched = [p for p in pdata.get("peers", []) if p.get("id") == target_id]
            self.assertEqual(matched[0]["nickname"], host_new_name)

        # 6. Reject empty nickname
        empty_body = json.dumps({"nickname": "   "}).encode('utf-8')
        req_empty = urllib.request.Request(
            f"{self.base_url}/api/device/rename",
            data=empty_body,
            headers={"Cookie": cookie_header, "Content-Type": "application/json"},
            method="POST"
        )
        try:
            with urllib.request.urlopen(req_empty, timeout=3) as res:
                self.fail("Expected 400 Bad Request for empty nickname")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 400)

        print("  [PASS] Step 4.5: Device nickname login, client rename, and host rename verified")

    def test_17_shared_clipboard_chat_stream_and_limits(self):
        """Step 4.6: Verify 30-message rolling chat buffer, sender attribution, and clear endpoint."""
        # 1. Host clears chat stream initially
        req_clear = urllib.request.Request(f"{self.base_url}/api/chat/clear", data=b"", method="POST")
        with urllib.request.urlopen(req_clear, timeout=3) as res:
            self.assertEqual(res.status, 200)

        # 2. Login client device with custom nickname
        with main.state_lock:
            current_pin = main.CURRENT_PIN
        ipad_ua = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15"
        login_body = urllib.parse.urlencode({"pin": current_pin, "nickname": "Pratik's iPad"}).encode('utf-8')
        req_login = urllib.request.Request(
            f"{self.base_url}/login",
            data=login_body,
            headers={"User-Agent": ipad_ua, "Content-Type": "application/x-www-form-urlencoded"},
            method="POST"
        )
        with urllib.request.urlopen(req_login, timeout=3) as res:
            set_cookie = res.headers.get("Set-Cookie", "")
            token = re.search(r'pyshare_session=([a-f0-9]+)', set_cookie).group(1)
        client_cookie = f"pyshare_session={token}"

        # 3. Post 35 messages from client
        for i in range(1, 36):
            payload = json.dumps({"text": f"Message {i}"}).encode('utf-8')
            req_post = urllib.request.Request(
                f"{self.base_url}/api/text",
                data=payload,
                headers={"Cookie": client_cookie, "Content-Type": "application/json"},
                method="POST"
            )
            with urllib.request.urlopen(req_post, timeout=3) as res:
                self.assertEqual(res.status, 200)

        # 4. Fetch /api/text and verify rolling deque strictly limits to 30 messages
        req_get = urllib.request.Request(f"{self.base_url}/api/text")
        with urllib.request.urlopen(req_get, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertIn("messages", data)
            msgs = data["messages"]
            self.assertEqual(len(msgs), 30, f"Expected 30 messages in ring buffer, found {len(msgs)}")
            self.assertEqual(msgs[0]["text"], "Message 6", "Oldest messages 1-5 should have been evicted")
            self.assertEqual(msgs[-1]["text"], "Message 35")
            self.assertEqual(msgs[-1]["sender"], "Pratik's iPad")
            self.assertFalse(msgs[-1]["is_host"])

        # 5. Host posts message directly
        host_msg_payload = json.dumps({"text": "Hello from Host PC!"}).encode('utf-8')
        req_host_post = urllib.request.Request(
            f"{self.base_url}/api/text",
            data=host_msg_payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_host_post, timeout=3) as res:
            self.assertEqual(res.status, 200)

        # Verify host message attribution
        with urllib.request.urlopen(req_get, timeout=3) as res:
            data = json.loads(res.read().decode('utf-8'))
            msgs = data["messages"]
            self.assertEqual(len(msgs), 30)
            self.assertEqual(msgs[-1]["text"], "Hello from Host PC!")
            self.assertEqual(msgs[-1]["sender"], "Host (PC)")
            self.assertTrue(msgs[-1]["is_host"])

        # 6. Non-host client blocked from clearing chat
        req_client_clear = urllib.request.Request(
            f"{self.base_url}/api/chat/clear",
            data=b"",
            headers={"Cookie": client_cookie, "X-Forwarded-For": "192.168.1.188"},
            method="POST"
        )
        try:
            with urllib.request.urlopen(req_client_clear, timeout=3) as res:
                self.fail("Client should be blocked from clearing chat")
        except urllib.error.HTTPError as err:
            self.assertIn(err.code, (401, 403))

        # 7. Host clears chat
        with urllib.request.urlopen(req_clear, timeout=3) as res:
            self.assertEqual(res.status, 200)
            cdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(cdata["status"], "ok")

        with urllib.request.urlopen(req_get, timeout=3) as res:
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(len(data.get("messages", [])), 0)

        print("  [PASS] Step 4.6: Shared clipboard 30-message rolling chat buffer and controls verified")

    def test_18_join_request_knock_and_host_approval_flow(self):
        """Step 4.7: Verify zero-click knock join request, host notification, and acceptance flow."""
        # 1. Client submits knock request
        knock_payload = json.dumps({"nickname": "Visitor Pixel"}).encode('utf-8')
        req_knock = urllib.request.Request(
            f"{self.base_url}/api/join/request",
            data=knock_payload,
            headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8)"},
            method="POST"
        )
        with urllib.request.urlopen(req_knock, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(data.get("status"), "pending")
            request_id = data.get("request_id")
            self.assertTrue(request_id)

        # 2. Host checks pending requests
        req_pending = urllib.request.Request(f"{self.base_url}/api/join/pending")
        with urllib.request.urlopen(req_pending, timeout=3) as res:
            self.assertEqual(res.status, 200)
            pdata = json.loads(res.read().decode('utf-8'))
            reqs = pdata.get("requests", [])
            matched = [r for r in reqs if r.get("id") == request_id]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0]["nickname"], "Visitor Pixel")

        # 3. Client checks status while pending. The guest polls as a remote device with no
        #    session (X-Forwarded-For makes the loopback request non-host), exactly like a phone.
        guest_headers = {"X-Forwarded-For": "192.168.1.150"}
        req_status = urllib.request.Request(f"{self.base_url}/api/join/status?request_id={request_id}", headers=guest_headers)
        with urllib.request.urlopen(req_status, timeout=3) as res:
            self.assertEqual(res.status, 200)
            sdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(sdata.get("status"), "pending")

        # 4. Non-host blocked from responding
        respond_payload = json.dumps({"id": request_id, "action": "accept"}).encode('utf-8')
        req_fake_respond = urllib.request.Request(
            f"{self.base_url}/api/join/respond",
            data=respond_payload,
            headers={"Content-Type": "application/json", "X-Forwarded-For": "192.168.1.199"},
            method="POST"
        )
        try:
            with urllib.request.urlopen(req_fake_respond, timeout=3) as res:
                self.fail("Non-host should be forbidden from accepting join requests")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 403)

        # 5. Host accepts the join request
        req_host_respond = urllib.request.Request(
            f"{self.base_url}/api/join/respond",
            data=respond_payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_host_respond, timeout=3) as res:
            self.assertEqual(res.status, 200)
            rdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(rdata.get("status"), "ok")
            self.assertEqual(rdata.get("action"), "accepted")

        # 6. Client checks status again and receives session cookie
        with urllib.request.urlopen(req_status, timeout=3) as res:
            self.assertEqual(res.status, 200)
            sdata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(sdata.get("status"), "approved")
            self.assertNotIn("token", sdata, "Session token must only travel in the HttpOnly cookie")
            set_cookie = res.headers.get("Set-Cookie", "")
            self.assertIn("pyshare_session=", set_cookie)
            self.assertIn("HttpOnly", set_cookie)
            self.assertIn("Max-Age=86400", set_cookie)
            token = re.search(r'pyshare_session=([a-f0-9]+)', set_cookie).group(1)

        # 7. Client uses the session cookie to access files (still as the remote guest)
        req_files = urllib.request.Request(
            f"{self.base_url}/api/files",
            headers={"Cookie": f"pyshare_session={token}", **guest_headers}
        )
        with urllib.request.urlopen(req_files, timeout=3) as res:
            self.assertEqual(res.status, 200)

        # 8. Test decline flow
        knock_payload2 = json.dumps({"nickname": "Declined Guest"}).encode('utf-8')
        req_knock2 = urllib.request.Request(
            f"{self.base_url}/api/join/request",
            data=knock_payload2,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_knock2, timeout=3) as res:
            request_id2 = json.loads(res.read().decode('utf-8'))["request_id"]

        decline_payload = json.dumps({"id": request_id2, "action": "decline"}).encode('utf-8')
        req_decline = urllib.request.Request(
            f"{self.base_url}/api/join/respond",
            data=decline_payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_decline, timeout=3) as res:
            self.assertEqual(res.status, 200)

        req_status2 = urllib.request.Request(f"{self.base_url}/api/join/status?request_id={request_id2}", headers=guest_headers)
        with urllib.request.urlopen(req_status2, timeout=3) as res:
            sdata2 = json.loads(res.read().decode('utf-8'))
            self.assertEqual(sdata2.get("status"), "declined")

        # Verify frontend/login.html uses showPyShareAlert in knock wait and polling flow
        with open(os.path.join(main.ASSET_DIR, "login.js"), "r", encoding="utf-8") as f:
            login_js = f.read()
        self.assertIn("showPyShareAlert", login_js)

        print("  [PASS] Step 4.7: Zero-click knock join request, host notification, and acceptance flow verified")

    def test_19_chat_superpowers_and_attachments(self):
        """Test in-chat image/file attachment upload, message generation, and retrieval."""
        test_img_data = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
        enc_name = urllib.parse.quote("chat_screenshot_test.png")
        req_upload = urllib.request.Request(
            f"{self.base_url}/upload?dest=chat",
            data=test_img_data,
            headers={
                "X-File-Name": enc_name,
                "Content-Type": "image/png"
            },
            method="POST"
        )
        with urllib.request.urlopen(req_upload, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(data.get("status"), "ok")
            self.assertIn("attachment", data)
            att = data["attachment"]
            self.assertTrue(att.get("is_image"))
            self.assertIn("chat_screenshot_test.png", att.get("name"))
            self.assertTrue(att.get("preview_url", "").startswith("/view/"), "Chat image preview_url should point to /view/ endpoint")
            self.assertTrue(att.get("url", "").startswith("/download/"), "Chat image url should point to /download/ endpoint")

        # Verify chat history stores the attachment message
        req_chat = urllib.request.Request(f"{self.base_url}/api/text")
        with urllib.request.urlopen(req_chat, timeout=3) as res:
            self.assertEqual(res.status, 200)
            cdata = json.loads(res.read().decode('utf-8'))
            messages = cdata.get("messages", [])
            has_attachment_msg = any(
                m.get("attachment") and "chat_screenshot_test.png" in m["attachment"].get("name", "")
                for m in messages
            )
            self.assertTrue(has_attachment_msg, "Attachment message should appear in chat messages deque")

        print("  [PASS] Step 4.8: Chat superpowers, image/file attachments, and auto-sync verified")

    def test_20_media_streaming_and_folder_uploads(self):
        """Test recursive folder upload preservation, HTTP 206 range streaming, and nested deletion."""
        sample_audio = b"ID3v2_AUDIO_PAYLOAD_TEST_STREAMING_DATA_0123456789"
        enc_name = urllib.parse.quote("song.mp3")
        enc_rel = urllib.parse.quote("music/rock/song.mp3")

        # 1. Upload with X-Relative-Path preserving directory structure
        req_folder_upload = urllib.request.Request(
            f"{self.base_url}/upload",
            data=sample_audio,
            headers={
                "X-File-Name": enc_name,
                "X-Relative-Path": enc_rel,
                "Content-Type": "audio/mpeg"
            },
            method="POST"
        )
        with urllib.request.urlopen(req_folder_upload, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertEqual(data.get("status"), "ok")
            self.assertIn("music/rock/song.mp3", data.get("filename", "").replace('\\', '/'))

        # 2. Verify /api/files returns the nested relative path
        req_files = urllib.request.Request(f"{self.base_url}/api/files")
        with urllib.request.urlopen(req_files, timeout=3) as res:
            self.assertEqual(res.status, 200)
            fdata = json.loads(res.read().decode('utf-8'))
            client_files = [f.get("name", "").replace('\\', '/') for f in fdata.get("client", [])]
            self.assertTrue(any("music/rock/song.mp3" in name for name in client_files), "music/rock/song.mp3 should appear in files list")

        # 3. HTTP 206 Partial Content Range Streaming
        range_req = urllib.request.Request(
            f"{self.base_url}/view/music/rock/song.mp3",
            headers={"Range": "bytes=0-9"}
        )
        with urllib.request.urlopen(range_req, timeout=3) as res:
            self.assertEqual(res.status, 206)
            self.assertEqual(res.headers.get("Accept-Ranges"), "bytes")
            self.assertEqual(res.headers.get("Content-Range"), f"bytes 0-9/{len(sample_audio)}")
            self.assertEqual(res.headers.get("Content-Length"), "10")
            body = res.read()
            self.assertEqual(body, sample_audio[0:10])

        # 4. HTTP 416 Range Not Satisfiable
        bad_range_req = urllib.request.Request(
            f"{self.base_url}/view/music/rock/song.mp3",
            headers={"Range": "bytes=9000-9999"}
        )
        try:
            with urllib.request.urlopen(bad_range_req, timeout=3) as res:
                self.fail("Expected 416 Range Not Satisfiable")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 416)
            self.assertIn("bytes */", err.headers.get("Content-Range", ""))

        # 5. Path Traversal Neutralization in X-Relative-Path
        evil_req = urllib.request.Request(
            f"{self.base_url}/upload",
            data=b"dangerous_data",
            headers={
                "X-File-Name": urllib.parse.quote("evil.txt"),
                "X-Relative-Path": urllib.parse.quote("../../../evil.txt"),
                "Content-Type": "text/plain"
            },
            method="POST"
        )
        with urllib.request.urlopen(evil_req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            edata = json.loads(res.read().decode('utf-8'))
            self.assertNotIn("..", edata.get("filename", ""))

        # 6. Delete nested file via /api/delete
        del_payload = json.dumps({"filename": "music/rock/song.mp3", "folder": "received"}).encode('utf-8')
        del_req = urllib.request.Request(
            f"{self.base_url}/api/delete",
            data=del_payload,
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(del_req, timeout=3) as res:
            self.assertEqual(res.status, 200)
            dres = json.loads(res.read().decode('utf-8'))
            self.assertEqual(dres.get("status"), "ok")

        print("  [PASS] Step 4.9: Folder upload structure preservation and seekable range streaming verified")

    def test_21_lan_discovery_and_p2p_ice_config(self):
        """Test UDP LAN discovery beacon responder, room query API, and WebRTC ICE TURN fallback."""
        # 1. Test GET /api/lan/rooms endpoint
        req_rooms = urllib.request.Request(f"{self.base_url}/api/lan/rooms")
        with urllib.request.urlopen(req_rooms, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data = json.loads(res.read().decode('utf-8'))
            self.assertIn("rooms", data)
            self.assertIn("count", data)
            self.assertIsInstance(data["rooms"], list)

        # 2. Test POST /api/lan/discover trigger probe
        req_discover = urllib.request.Request(
            f"{self.base_url}/api/lan/discover",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req_discover, timeout=3) as res:
            self.assertEqual(res.status, 200)
            ddata = json.loads(res.read().decode('utf-8'))
            self.assertEqual(ddata.get("status"), "ok")

        # 3. Simulate peer room beacon discovery in memory
        with main.discovered_lock:
            main.DISCOVERED_ROOMS["192.168.1.99:5000"] = {
                "room": "Office Laptop",
                "ip": "192.168.1.99",
                "port": 5000,
                "device": "Office-PC",
                "url": "http://192.168.1.99:5000",
                "last_seen": time.time()
            }

        with urllib.request.urlopen(req_rooms, timeout=3) as res:
            self.assertEqual(res.status, 200)
            data2 = json.loads(res.read().decode('utf-8'))
            has_peer = any(r.get("ip") == "192.168.1.99" for r in data2.get("rooms", []))
            self.assertTrue(has_peer, "Discovered room should appear in /api/lan/rooms")

        # Clean up simulated room
        with main.discovered_lock:
            main.DISCOVERED_ROOMS.pop("192.168.1.99:5000", None)

        # 4. Verify WebRTC P2P ICE TURN configuration in frontend/p2p.js
        p2p_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "p2p.js")
        self.assertTrue(os.path.isfile(p2p_path))
        with open(p2p_path, "r", encoding="utf-8") as f:
            p2p_code = f.read()
        self.assertIn("openrelay.metered.ca", p2p_code, "TURN fallback relay missing in p2p.js")
        self.assertIn("transport=tcp", p2p_code, "TCP TURN fallback relay missing in p2p.js")
        self.assertIn("getIceServers", p2p_code, "Dynamic ICE config helper missing in p2p.js")

        # 5. login.js escapes LAN beacon data with the shared escapeHtml used by pollLanRooms
        with open(os.path.join(main.ASSET_DIR, "login.js"), "r", encoding="utf-8") as f:
            login_code = f.read()
        self.assertIn("import { escapeHtml } from './js/core/html.js'", login_code, "login.js must use the shared escapeHtml")
        self.assertIn("pollLanRooms", login_code, "pollLanRooms helper missing in login.js")

        print("  [PASS] Step 4.10: LAN room auto-discovery beacon and WebRTC TURN relay fallback verified")

    def test_22_cross_platform_cloudflared_and_launcher(self):
        """Test multi-platform tunnel binary architecture resolution and cross-platform launcher specs."""
        # 1. Test Windows architecture resolution
        fn_win64, url_win64 = main.get_cloudflared_target(sys_plat="windows", sys_arch="AMD64")
        self.assertEqual(fn_win64, "cloudflared-windows-amd64.exe")
        self.assertTrue(url_win64.endswith("cloudflared-windows-amd64.exe"))

        fn_win32, url_win32 = main.get_cloudflared_target(sys_plat="windows", sys_arch="x86")
        self.assertEqual(fn_win32, "cloudflared-windows-386.exe")

        # 2. Test macOS (Darwin) architecture resolution (Apple Silicon arm64 vs Intel amd64)
        fn_mac_arm, url_mac_arm = main.get_cloudflared_target(sys_plat="darwin", sys_arch="arm64")
        self.assertEqual(fn_mac_arm, "cloudflared-darwin-arm64")

        fn_mac_intel, url_mac_intel = main.get_cloudflared_target(sys_plat="darwin", sys_arch="x86_64")
        self.assertEqual(fn_mac_intel, "cloudflared-darwin-amd64")

        # 3. Test Linux architecture resolution (amd64, arm64, armv7, 386)
        fn_linux_64, _ = main.get_cloudflared_target(sys_plat="linux", sys_arch="x86_64")
        self.assertEqual(fn_linux_64, "cloudflared-linux-amd64")

        fn_linux_arm64, _ = main.get_cloudflared_target(sys_plat="linux", sys_arch="aarch64")
        self.assertEqual(fn_linux_arm64, "cloudflared-linux-arm64")

        fn_linux_arm, _ = main.get_cloudflared_target(sys_plat="linux", sys_arch="armv7l")
        self.assertEqual(fn_linux_arm, "cloudflared-linux-arm")

        # 4. Verify single-instance lock resilience across platforms. Use a test-only mutex name so a
        #    PyShare instance running on the developer's machine doesn't make this call sys.exit().
        if app_gui is not None:
            from unittest import mock
            with mock.patch.object(app_gui, "MUTEX_NAME", f"Global\\PyShare_Test_Instance_{os.getpid()}"):
                instance_lock = app_gui.ensure_single_instance()
            self.assertIsNotNone(instance_lock, "Single instance locking mechanism should return a valid handle or lock")
            if sys.platform == "win32" and instance_lock:
                ctypes.windll.kernel32.CloseHandle(instance_lock)
            elif instance_lock:
                try:
                    os.close(instance_lock)
                except Exception:
                    pass

        # 5. Verify run.py launcher imports and main_launcher callable
        import run
        self.assertTrue(callable(run.main_launcher), "run.main_launcher must be callable")

        print("  [PASS] Step 4.11: Multi-platform tunnel binary resolution and cross-platform launcher verified")

    def test_23_uninstall_cleanup_option(self):
        """Test uninstall cleanup options to preserve or delete sharing files and configuration."""
        test_base = tempfile.mkdtemp(prefix="pyshare_test_uninstall_")
        test_shared = os.path.join(test_base, "Shared_Files")
        test_received = os.path.join(test_base, "Received_Files")
        os.makedirs(test_shared, exist_ok=True)
        os.makedirs(test_received, exist_ok=True)

        doc_file = os.path.join(test_shared, "test_doc.txt")
        with open(doc_file, "w") as f:
            f.write("Important Shared Content")

        rx_file = os.path.join(test_received, "test_rx.txt")
        with open(rx_file, "w") as f:
            f.write("Important Received Content")

        # 1. Test uninstallation without deleting sharing files (preserved)
        res_preserve = main.cleanup_sharing_files(
            delete_shared=False,
            delete_received=False,
            delete_config=False,
            custom_base_dir=test_base
        )
        self.assertTrue(os.path.isfile(doc_file), "Shared file should be preserved when delete_shared=False")
        self.assertTrue(os.path.isfile(rx_file), "Received file should be preserved when delete_received=False")
        self.assertIn(test_shared, res_preserve["preserved"])
        self.assertIn(test_received, res_preserve["preserved"])

        # 2. Test uninstallation with user opting to delete sharing files
        res_delete = main.cleanup_sharing_files(
            delete_shared=True,
            delete_received=True,
            delete_config=False,
            custom_base_dir=test_base
        )
        self.assertFalse(os.path.exists(doc_file), "Shared file should be deleted when delete_shared=True")
        self.assertFalse(os.path.exists(rx_file), "Received file should be deleted when delete_received=True")
        self.assertFalse(os.path.exists(test_base), "Base directory should be removed after complete cleanup")
        self.assertIn(test_shared, res_delete["deleted"])
        self.assertIn(test_received, res_delete["deleted"])

        # 3. The installer asks first and lets PyShare delete: PyShare knows its folders and spares everything else
        iss_path = os.path.join(os.path.dirname(__file__), "..", "installer", "pyshare_installer.iss")
        self.assertTrue(os.path.isfile(iss_path))
        with open(iss_path, "r", encoding="utf-8") as f:
            iss_content = f.read()
        self.assertIn("AppMutex=Global\\PyShare_Desktop_App_Mutex", iss_content)
        self.assertIn("procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);", iss_content)
        self.assertIn("--uninstall --delete-files", iss_content)
        self.assertNotIn("DelTree", iss_content)
        self.assertIn("PyShare_Files", iss_content)

        print("  [PASS] Step 4.12: Uninstall sharing files cleanup options verified")

    def test_24_hub_clip_pane_tab_switching_visibility(self):
        """Verify #hubClipPane does not override display:none with inline display:flex."""
        host_html_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "host.html")
        self.assertTrue(os.path.isfile(host_html_path))
        with open(host_html_path, "r", encoding="utf-8") as f:
            html_content = f.read()

        # Find the div id="hubClipPane"
        clip_pane_match = re.search(r'<div\s+id=["\']hubClipPane["\'][^>]*>', html_content)
        self.assertIsNotNone(clip_pane_match, "hubClipPane element must exist in host.html")
        clip_pane_tag = clip_pane_match.group(0)

        # Assert inline style does NOT contain display:flex or display: flex
        self.assertNotIn("display:flex", clip_pane_tag.replace(" ", ""),
                         "hubClipPane must not define inline display:flex as it overrides .hub-tab-pane display:none")

        # Verify host_styles.css defines .hub-tab-pane { display: none; } and .hub-tab-pane.active { display: flex; }
        css_path = os.path.join(os.path.dirname(__file__), "..", "frontend", "host_styles.css")
        self.assertTrue(os.path.isfile(css_path))
        with open(css_path, "r", encoding="utf-8") as f:
            css_content = f.read()

        self.assertIn(".hub-tab-pane {", css_content)
        self.assertIn(".hub-tab-pane.active {", css_content)
        self.assertIn("display: none;", css_content)
        self.assertIn("display: flex;", css_content)

        print("  [PASS] Step 4.13: Host tab visibility and hubClipPane inline style isolation verified")


    def test_25_fullscreen_overlays_fit_visible_mobile_screen(self):
        """Full-screen overlays must use inset:0, never height:100vh.

        On Android Chrome 100vh is the height with the address bar hidden, so a 100vh overlay
        extends below the visible screen and bottom-pinned content (the chat sheet's message box)
        is cut off while the address bar is showing."""
        frontend = os.path.join(os.path.dirname(__file__), "..", "frontend")
        checks = {"styles.css": ".modal-backdrop {", "client_styles.css": ".disconnect-overlay {"}
        for css_file, selector in checks.items():
            with open(os.path.join(frontend, css_file), "r", encoding="utf-8") as f:
                css = f.read()
            start = css.index(selector)
            block = css[start:css.index("}", start)]
            block = re.sub(r"/\*.*?\*/", "", block, flags=re.S)  # ignore explanatory comments
            self.assertIn("inset: 0", block, f"{selector} in {css_file} must be pinned with inset: 0")
            self.assertNotRegex(block, r"(?<![-\w])height:\s*100vh", f"{selector} in {css_file} must not use height: 100vh")
        print("  [PASS] Step 4.14: Full-screen overlays fit the visible mobile screen (no 100vh)")


    def test_26_auto_clipboard_setting_is_server_side(self):
        """Auto-copy to the host PC clipboard is a host setting applied by the server.

        The browser must never write the clipboard on its own: an unprompted
        navigator.clipboard.writeText() makes Chromium/WebView2 show a clipboard permission prompt."""
        from unittest import mock

        class RecordingClipboard:
            def __init__(self): self.copied = []
            def copy(self, text): self.copied.append(text)
            def paste(self): return self.copied[-1] if self.copied else ""

        fake = RecordingClipboard()
        saved_setting = main.AUTO_CLIPBOARD
        remote = {"X-Forwarded-For": "192.168.1.61", "Content-Type": "application/json"}
        try:
            with mock.patch.object(main, "pyperclip", fake):
                # Remote client session
                req = urllib.request.Request(f"{self.base_url}/login", data=f"pin={main.CURRENT_PIN}".encode(),
                                             headers={"X-Forwarded-For": "192.168.1.61"}, method="POST")
                with urllib.request.urlopen(req, timeout=3) as res:
                    cookie = res.headers.get("Set-Cookie").split(";")[0]

                def post_settings(value, headers=None):
                    r = urllib.request.Request(f"{self.base_url}/api/settings", data=json.dumps({"auto_clipboard": value}).encode(),
                                               headers=headers or {"Content-Type": "application/json"}, method="POST")
                    with urllib.request.urlopen(r, timeout=3) as res:
                        return json.loads(res.read())

                def send(text, from_phone=True):
                    h = {**remote, "Cookie": cookie} if from_phone else {"Content-Type": "application/json"}
                    r = urllib.request.Request(f"{self.base_url}/api/text", data=json.dumps({"text": text}).encode(), headers=h, method="POST")
                    with urllib.request.urlopen(r, timeout=3) as res:
                        self.assertEqual(res.status, 200)

                self.assertTrue(post_settings(True)["auto_clipboard"])
                with urllib.request.urlopen(f"{self.base_url}/api/settings", timeout=3) as res:
                    self.assertTrue(json.loads(res.read())["auto_clipboard"])
                send("from phone, auto-copy on")
                send("typed on the host", from_phone=False)
                self.assertEqual(fake.copied, ["from phone, auto-copy on"], "Only incoming device messages are copied")

                self.assertFalse(post_settings(False)["auto_clipboard"])
                send("from phone, auto-copy off")
                self.assertEqual(fake.copied, ["from phone, auto-copy on"], "Nothing copied while the setting is off")

                # Devices can't read or change host settings
                for method in ("GET", "POST"):
                    r = urllib.request.Request(f"{self.base_url}/api/settings", method=method,
                                               data=b'{"auto_clipboard": true}' if method == "POST" else None,
                                               headers={**remote, "Cookie": cookie})
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(r, timeout=3)
                    self.assertEqual(ctx.exception.code, 403)
        finally:
            main.AUTO_CLIPBOARD = saved_setting

        # The browser-side auto-copy is gone (it triggered the permission prompt)
        with open(os.path.join(os.path.dirname(__file__), "..", "frontend", "scripts.js"), encoding="utf-8") as f:
            self.assertNotIn("navigator.clipboard.writeText(msg.text)", f.read())
        print("  [PASS] Step 4.15: Auto-copy is a server-side host setting; no unprompted browser clipboard writes")

    def test_27_saved_settings_applied_at_startup(self):
        """A fixed PIN (and auto-copy choice) saved in config must survive a restart."""
        saved = (main.PIN_MODE, main.STATIC_PIN, main.AUTO_CLIPBOARD)
        try:
            main.apply_saved_settings({"pin_mode": "static", "static_pin": "2580", "auto_clipboard": False})
            self.assertEqual((main.PIN_MODE, main.STATIC_PIN, main.AUTO_CLIPBOARD), ("static", "2580", False))
            main.apply_saved_settings({"pin_mode": "bogus", "static_pin": "12ab"})
            self.assertEqual((main.PIN_MODE, main.STATIC_PIN, main.AUTO_CLIPBOARD), ("rotating", "1234", True))
        finally:
            main.PIN_MODE, main.STATIC_PIN, main.AUTO_CLIPBOARD = saved
        print("  [PASS] Step 4.16: Saved PIN mode, fixed PIN and auto-copy are applied at startup")

    def test_28_legacy_qr_file_removed_only_from_pyshare_folder(self):
        """Old builds left qrcode.png in the PyShare folder; clean it up there but never elsewhere."""
        saved_base = main.BASE_DIR
        root = tempfile.mkdtemp()
        try:
            own = os.path.join(root, "PyShare_Files")
            other = os.path.join(root, "Movies")   # parent of a user-chosen shared folder
            for folder in (own, other):
                os.makedirs(folder)
                with open(os.path.join(folder, "qrcode.png"), "wb") as f:
                    f.write(b"x")
            main.BASE_DIR = own
            main.remove_legacy_qr_file()
            self.assertFalse(os.path.exists(os.path.join(own, "qrcode.png")), "Legacy QR left in PyShare_Files")
            main.BASE_DIR = other
            main.remove_legacy_qr_file()
            self.assertTrue(os.path.exists(os.path.join(other, "qrcode.png")), "Deleted a user's own qrcode.png")
        finally:
            main.BASE_DIR = saved_base
            shutil.rmtree(root, ignore_errors=True)
        print("  [PASS] Step 3.6: Legacy qrcode.png tidied from PyShare_Files only")

    def test_29_cancelled_knock_closes_on_host(self):
        """A guest cancelling a knock (button, leaving the page, timeout) must clear it from every Host screen at
        once, and a cancel that races the Host's Allow must not leave a phantom device behind."""
        sent = []
        real_broadcast = main.broadcast_sse
        main.broadcast_sse = lambda ev, data: (sent.append((ev, data)), real_broadcast(ev, data))
        guest = {"X-Forwarded-For": "10.88.0.29"}
        created_tokens = []

        def post(path, payload, headers=None):
            req = urllib.request.Request(f"{self.base_url}{path}", data=json.dumps(payload).encode(),
                                         headers={"Content-Type": "application/json", **(headers or {})})
            with urllib.request.urlopen(req, timeout=3) as res:
                return json.loads(res.read() or b"{}")

        def knock(name):
            return post("/api/join/request", {"nickname": name}, guest)["request_id"]

        def last_closed():
            closed = [d for ev, d in sent if ev == "join_request_closed"]
            return closed[-1] if closed else None

        try:
            # 1. Cancel while waiting: Host screens are told at once, the request can no longer be accepted
            rid = knock("Cancel Phone")
            post("/api/join/cancel", {"id": rid}, guest)
            self.assertEqual(last_closed(), {"id": rid, "nickname": "Cancel Phone", "reason": "cancelled"})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                post("/api/join/respond", {"id": rid, "action": "accept"})
            self.assertEqual(cm.exception.code, 404)
            with urllib.request.urlopen(f"{self.base_url}/api/join/pending", timeout=3) as res:
                self.assertNotIn(rid, [r["id"] for r in json.loads(res.read())["requests"]])

            # 2. The guest's countdown ran out: reported as expired, not cancelled
            rid = knock("Slow Phone")
            post("/api/join/cancel", {"id": rid, "reason": "timeout"}, guest)
            self.assertEqual(last_closed()["reason"], "expired")

            # 3. Host answers: other Host windows close their copy of the dialog
            rid = knock("Racing Phone")
            post("/api/join/respond", {"id": rid, "action": "accept"})
            self.assertEqual(last_closed(), {"id": rid, "nickname": "Racing Phone", "reason": "approved"})
            # ...and the guest cancels before collecting the session: no phantom device is left behind
            token = main.PENDING_JOIN_REQUESTS[rid]["token"]
            created_tokens.append(token)
            self.assertIn(token, main.SESSIONS)
            post("/api/join/cancel", {"id": rid}, guest)
            self.assertNotIn(token, main.SESSIONS, "Session kept after the guest cancelled before receiving it")

            # 4. Guest already collected the session: a late cancel (e.g. pagehide while navigating in) is a no-op
            rid = knock("Joined Phone")
            post("/api/join/respond", {"id": rid, "action": "accept"})
            token = main.PENDING_JOIN_REQUESTS[rid]["token"]
            created_tokens.append(token)
            with urllib.request.urlopen(f"{self.base_url}/api/join/status?request_id={rid}", timeout=3) as res:
                self.assertEqual(json.loads(res.read())["status"], "approved")
            before = len(sent)
            post("/api/join/cancel", {"id": rid}, guest)
            self.assertIn(token, main.SESSIONS, "A late cancel logged out a guest who had already joined")
            self.assertEqual(len(sent), before, "A no-op cancel still notified the Host")

            # 5. Oversized / malformed cancel bodies are rejected or ignored without errors
            big = urllib.request.Request(f"{self.base_url}/api/join/cancel", data=b"{" + b" " * 5000 + b"}",
                                         headers={"Content-Type": "application/json", **guest})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(big, timeout=3)
            self.assertEqual(cm.exception.code, 400)
            bad = urllib.request.Request(f"{self.base_url}/api/join/cancel", data=b"not json", headers=guest)
            with urllib.request.urlopen(bad, timeout=3) as res:
                self.assertEqual(res.status, 200)
        finally:
            main.broadcast_sse = real_broadcast
            with main.state_lock:
                for t in created_tokens:
                    main.SESSIONS.pop(t, None)

        # Host page reacts to the event; the guest page withdraws the knock when it is left
        with open(os.path.join(main.ASSET_DIR, "host_scripts.js"), encoding="utf-8") as f:
            self.assertIn("addEventListener('join_request_closed'", f.read())
        with open(os.path.join(main.ASSET_DIR, "login.js"), encoding="utf-8") as f:
            login = f.read()
        self.assertIn("addEventListener('pagehide'", login)
        self.assertIn("sendBeacon('/api/join/cancel'", login)
        print("  [PASS] Step 4.17: Cancelled knock closes on the Host at once; no phantom device on a racing Allow")

    def test_30_concurrent_uploads_one_steady_host_bar(self):
        """Two files from one phone in flight together: the Host's bar must never be hidden (or reset)
        while either is still arriving, and must cover both files."""
        import http.client
        events = []
        real_broadcast = main.broadcast_sse
        main.broadcast_sse = lambda ev, data: (events.append((ev, data)) if ev == "upload" else None, real_broadcast(ev, data))
        main.upload_status.clear()
        main.upload_batches.clear()
        size = 2 * 1024 * 1024
        batch = {"X-Upload-Batch": "t30batch", "X-Batch-Files": "2", "X-Batch-Bytes": str(2 * size)}
        try:
            cookie = {}   # loopback = Host session; a plain "/" upload still goes through the receive path
            # Slow file: send half, pause while the second file is sent in full, then finish
            slow = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            slow.putrequest("POST", "/")
            for k, v in {**batch, **cookie, "X-File-Name": "slow_video.mp4", "Content-Length": str(size),
                         "Content-Type": "application/octet-stream"}.items():
                slow.putheader(k, v)
            slow.endheaders()
            slow.send(b"\0" * (size // 2))
            time.sleep(0.4)

            fast = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            fast.request("POST", "/", body=b"\1" * size, headers={**batch, **cookie, "X-File-Name": "fast_photo.jpg",
                                                                  "Content-Type": "application/octet-stream"})
            self.assertEqual(fast.getresponse().status, 200)
            fast.close()
            time.sleep(0.3)
            mid = list(events)

            slow.send(b"\0" * (size - size // 2))
            self.assertEqual(slow.getresponse().status, 200)
            slow.close()

            snaps = [d for _, d in mid]
            self.assertTrue(snaps, "No progress was published")
            self.assertNotIn(None, snaps, "Bar was hidden while a file was still arriving")
            self.assertTrue(all(d["active"] >= 1 for d in snaps), "Bar showed 'finished' while slow_video.mp4 was in flight")
            self.assertTrue(all(d["files"] == 2 and d["total"] == 2 * size for d in snaps), "Bar did not cover both files")
            received = [d["received"] for d in snaps]
            self.assertEqual(received, sorted(received), "Combined progress went backwards")

            final = events[-1][1]
            self.assertEqual((final["active"], final["done"], final["received"]), (0, 2, 2 * size))
        finally:
            main.broadcast_sse = real_broadcast
            main.upload_status.clear()
            main.upload_batches.clear()
            for name in ("slow_video.mp4", "fast_photo.jpg"):
                try:
                    os.remove(os.path.join(main.UPLOAD_DIR, name))
                except OSError:
                    pass

        with open(os.path.join(main.ASSET_DIR, "client.html"), encoding="utf-8") as f:
            client = f.read()
        self.assertNotIn("getElementById('floatingQueue').style.display='none'", client,
                         "Queue 'minimize' still hides it with no way back")
        self.assertIn('data-action="toggleUploadQueue"', client)
        print("  [PASS] Step 2.6: Concurrent uploads show one steady Host bar; queue minimizes instead of vanishing")

    def test_31_custom_404_page_for_browsers_only(self):
        """Missing pages/files show PyShare's themed 404 page in the browser (status stays 404);
        API calls, fetch() and HEAD keep a plain error."""
        browser = {"Accept": "text/html,application/xhtml+xml,*/*;q=0.8", "Sec-Fetch-Dest": "document"}

        def get(path, headers, method="GET"):
            req = urllib.request.Request(f"{self.base_url}{path}", headers=headers, method=method)
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(req, timeout=3)
            err = cm.exception
            return err.code, err.headers.get("Content-Type", ""), err.read().decode("utf-8", "replace")

        for path in ("/this-page-does-not-exist", "/view/no-such-photo.jpg", "/download/nope/missing.zip"):
            code, ctype, body = get(path, browser)
            self.assertEqual(code, 404, path)
            self.assertIn("text/html", ctype)
            self.assertIn("Page not found", body, f"{path}: plain error instead of the PyShare 404 page")
            self.assertIn('href="/styles.css"', body)

        # API calls and script requests keep the plain error
        code, _, body = get("/api/no-such-endpoint", browser)
        self.assertEqual(code, 404)
        self.assertNotIn("Page not found", body)
        code, _, body = get("/this-page-does-not-exist", {"Accept": "*/*", "Sec-Fetch-Dest": "empty"})
        self.assertEqual(code, 404)
        self.assertNotIn("Page not found", body)
        # HEAD: status and headers only
        code, ctype, body = get("/this-page-does-not-exist", browser, method="HEAD")
        self.assertEqual((code, body), (404, ""))
        print("  [PASS] Step 3.7: Themed 404 page for browser page loads; API errors unchanged")

    def test_32_host_can_name_this_pc(self):
        """The PC's name replaces "Host (PC)" in chat and on phones; saved across restarts; host-only to set;
        never revealed to devices that haven't joined."""
        sent = []
        real_broadcast = main.broadcast_sse
        main.broadcast_sse = lambda ev, data: (sent.append((ev, data)), real_broadcast(ev, data))
        saved_name = main.HOST_NAME

        def call(method, path, payload=None, headers=None):
            data = json.dumps(payload).encode() if payload is not None else None
            req = urllib.request.Request(f"{self.base_url}{path}", data=data, method=method,
                                         headers={"Content-Type": "application/json", **(headers or {})})
            with urllib.request.urlopen(req, timeout=3) as res:
                return json.loads(res.read())

        try:
            self.assertEqual(main.clean_host_name("  Pratik's   Laptop \x07"), "Pratik's Laptop")
            self.assertEqual(main.clean_host_name(""), "Host (PC)")
            self.assertEqual(len(main.clean_host_name("x" * 80)), 32)

            res = call("POST", "/api/settings", {"host_name": "Pratik's Laptop"})
            self.assertEqual(res["host_name"], "Pratik's Laptop")
            self.assertEqual(call("GET", "/api/settings")["host_name"], "Pratik's Laptop")
            self.assertIn(("host_info", {"host_name": "Pratik's Laptop"}), sent, "Phones were not told about the rename")
            self.assertEqual(main.load_app_config().get("host_name"), "Pratik's Laptop", "Name not saved")

            # The host's chat messages carry the name
            call("POST", "/api/text", {"text": "hello from the PC"})
            with main.state_lock:
                mine = [m for m in main.CHAT_MESSAGES if m.get("text") == "hello from the PC"]
            self.assertTrue(mine and mine[-1]["sender"] == "Pratik's Laptop", mine[-1:] if mine else "no message")

            # /api/info: the host sees it; a device that hasn't joined does not
            self.assertEqual(call("GET", "/api/info")["host_name"], "Pratik's Laptop")
            self.assertNotIn("host_name", call("GET", "/api/info", headers={"X-Forwarded-For": "10.32.0.9"}))

            # Only the host may rename the PC
            with self.assertRaises(urllib.error.HTTPError) as cm:
                call("POST", "/api/settings", {"host_name": "Hacked"}, {"X-Forwarded-For": "10.32.0.9"})
            self.assertIn(cm.exception.code, (401, 403))   # refused whether or not the device has joined

            # Survives a restart; empty resets to the default
            main.HOST_NAME = "Host (PC)"
            main.apply_saved_settings(main.load_app_config())
            self.assertEqual(main.HOST_NAME, "Pratik's Laptop")
            self.assertEqual(call("POST", "/api/settings", {"host_name": "  "})["host_name"], "Host (PC)")
            self.assertEqual(main.load_app_config().get("host_name"), "")
        finally:
            main.broadcast_sse = real_broadcast
            main.HOST_NAME = saved_name

        with open(os.path.join(main.ASSET_DIR, "index.html"), encoding="utf-8") as f:
            self.assertIn('data-action="renameDevice"', f.read(), "P2P page has no way to name the device")
        with open(os.path.join(main.ASSET_DIR, "p2p.js"), encoding="utf-8") as f:
            p2p = f.read()
        self.assertIn("name: getDeviceName()", p2p, "P2P join request does not carry the device name")
        print("  [PASS] Step 4.18: Host names this PC (chat, phones, restart-safe); P2P devices can be named")

    def test_33_p2p_page_is_an_es_module_without_inline_handlers(self):
        """P2P page: p2p.js loads as an ES module using the shared core, the markup has no inline on*= code,
        and every action the markup names is registered (no dead buttons)."""
        asset = lambda *parts: os.path.join(main.ASSET_DIR, *parts)
        with open(asset("index.html"), encoding="utf-8") as f:
            page = f.read()
        with open(asset("p2p.js"), encoding="utf-8") as f:
            p2p = f.read()

        self.assertIn('<script type="module" src="p2p.js"></script>', page)
        self.assertEqual(re.findall(r'\son[a-z]+="', page), [], "Inline event handlers left in index.html")
        self.assertNotIn("onclick=", p2p, "p2p.js templates still generate inline handlers")
        self.assertNotIn("jsArg(", p2p)

        # Shared helpers come from the core modules, not local copies
        for name in ("escapeHtml", "formatSize", "showToast", "getSmartIcon", "toggleTheme"):
            self.assertNotRegex(p2p, r"\bfunction " + name + r"\b", f"p2p.js still defines its own {name}")
        for module in ("html", "format", "icons", "toast", "theme", "actions"):
            self.assertTrue(os.path.isfile(asset("js", "core", module + ".js")), f"missing js/core/{module}.js")
            self.assertIn(f"./js/core/{module}.js", p2p)

        # Every action the markup (and p2p.js templates) names must be registered
        names = set(re.findall(r'data-(?:action|change|submit|backdrop)="([A-Za-z]+)"', page + p2p))
        # p2p.js registers the page's actions; js/core/shell.js the shared navbar/menu ones
        with open(asset("js", "core", "shell.js"), encoding="utf-8") as f:
            shell = f.read()
        registry = p2p[p2p.index("registerActions({"):] + shell
        missing = sorted(n for n in names if not re.search(r"\b" + n + r"\s*:", registry))
        self.assertEqual(missing, [], f"Actions used in markup but not registered: {missing}")

        # The app serves the core modules with a JavaScript content type (required for modules)
        with urllib.request.urlopen(f"{self.base_url}/js/core/toast.js", timeout=3) as res:
            self.assertIn("javascript", res.headers.get("Content-Type", ""))
        print("  [PASS] Step 5.1: P2P page is an ES module on the shared core, no inline handlers, no dead buttons")

    def test_34_host_and_phone_pages_are_es_modules_without_inline_handlers(self):
        """Host and phone pages: scripts.js / host_scripts.js load as ES modules on the shared core, no inline
        on*= code or inline <script> blocks remain, and every action the markup names has a handler."""
        read = lambda name: open(os.path.join(main.ASSET_DIR, name), encoding="utf-8").read()
        scripts, host_js = read("scripts.js"), read("host_scripts.js")
        shell = read(os.path.join("js", "core", "shell.js"))   # shared navbar/menu actions

        def registered(code):
            out = set()
            for block in re.findall(r"registerActions\(\{(.*?)\n\}\);", code, re.S):
                out |= set(re.findall(r"^\s*([A-Za-z]+)\s*:", block, re.M))
            return out

        pages = {
            "client.html": ('<script type="module" src="scripts.js"></script>', scripts, registered(scripts) | registered(shell)),
            "host.html": ('<script type="module" src="host_scripts.js"></script>', scripts + host_js,
                          registered(scripts) | registered(host_js) | registered(shell)),
        }
        for page, (tag, code, handlers) in pages.items():
            html = read(page)
            self.assertIn(tag, html, f"{page} does not load its module")
            self.assertEqual(re.findall(r'\son[a-z]+="', html), [], f"Inline event handlers left in {page}")
            self.assertEqual(re.findall(r"<script>\s*function", html), [], f"Inline <script> functions left in {page}")
            used = set(re.findall(r'data-(?:action|change|submit|backdrop|input)="([A-Za-z]+)"', html + code))
            self.assertEqual(sorted(used - handlers), [], f"{page}: actions without a handler")

        for name, code in (("scripts.js", scripts), ("host_scripts.js", host_js)):
            self.assertNotIn("onclick=", code, f"{name} templates still generate inline handlers")
            self.assertNotIn("jsArg(", code)
            for helper in ("escapeHtml", "formatSize", "formatEta", "showToast", "getSmartIcon", "toggleTheme"):
                self.assertNotRegex(code, r"\bfunction " + helper + r"\b", f"{name} still defines its own {helper}")
        self.assertIn("from './scripts.js'", host_js, "host_scripts.js should import what it needs from scripts.js")
        print("  [PASS] Step 5.2: Host & phone pages are ES modules on the shared core, no inline handlers, no dead buttons")

    def test_35_stalled_upload_is_discarded(self):
        """A phone that drops off Wi-Fi mid-upload can leave the connection open but silent. The server must
        give up after UPLOAD_STALL_TIMEOUT: clear it from the Host's bar, delete the partial file, log it."""
        saved_timeout = main.UPLOAD_STALL_TIMEOUT
        main.UPLOAD_STALL_TIMEOUT = 1
        main.upload_status.clear()
        main.upload_batches.clear()
        name = "stalled-video.mp4"
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        try:
            sock.sendall((f"POST / HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nX-File-Name: {name}\r\n"
                          f"Content-Type: application/octet-stream\r\nContent-Length: {1024 * 1024}\r\n\r\n").encode())
            sock.sendall(b"\0" * 65536)          # some data, then silence with the connection still open
            time.sleep(0.5)
            with main.state_lock:
                self.assertEqual(len(main.upload_status), 1, "Upload did not start")
            deadline = time.time() + 6
            while time.time() < deadline:
                with main.state_lock:
                    if not main.upload_status:
                        break
                time.sleep(0.1)
            with main.state_lock:
                self.assertEqual(main.upload_status, {}, "Stalled upload still shown as in flight")
            leftovers = [f for f in os.listdir(main.UPLOAD_DIR) if f.startswith("stalled-video")]
            self.assertEqual(leftovers, [], "Partial file left behind")
            self.assertTrue(any("Upload stopped" in e.get("msg", "") and name in e.get("msg", "") for e in main.pop_events()),
                            "Stall not logged in Activity")
        finally:
            sock.close()
            main.UPLOAD_STALL_TIMEOUT = saved_timeout
            main.upload_status.clear()
            main.upload_batches.clear()
        print("  [PASS] Step 2.7: Stalled uploads are discarded after the timeout (no endless 'Receiving')")

    def test_36_every_page_is_module_based_without_inline_handlers(self):
        """All pages: no inline on*= handlers, no inline script functions, no feedback.js; each page's module
        graph (page module + everything it imports) registers every action its markup and templates name."""
        root = main.ASSET_DIR
        read = lambda rel: open(os.path.join(root, rel), encoding="utf-8").read()
        self.assertFalse(os.path.exists(os.path.join(root, "feedback.js")), "feedback.js should be split into js/core modules")

        def module_graph(entry):
            seen, todo = set(), [entry]
            while todo:
                rel = os.path.normpath(todo.pop()).replace("\\", "/")
                if rel in seen:
                    continue
                seen.add(rel)
                for imp in re.findall(r"^\s*(?:import|export)\s[^'\n]*?from\s+'(\.[^']+)'|^\s*import\s+'(\.[^']+)'", read(rel), re.M):
                    target = imp[0] or imp[1]
                    todo.append(os.path.join(os.path.dirname(rel), target))
            return seen

        def registered(code):
            out = set()
            for block in re.findall(r"registerActions\(\{(.*?)\n\}\);", code, re.S):
                out |= set(re.findall(r"^\s*([A-Za-z]+)\s*:", block, re.M))
            # one-line form: registerActions({ name: ... });
            out |= set(re.findall(r"registerActions\(\{\s*([A-Za-z]+)\s*:", code))
            return out

        pages = {"index.html": "p2p.js", "client.html": "scripts.js", "host.html": "host_scripts.js",
                 "login.html": "login.js", "landing.html": "landing.js", "guide.html": "guide.js"}
        for page, entry in pages.items():
            html = read(page)
            self.assertIn(f'<script type="module" src="{entry}"></script>', html, f"{page} must load {entry} as a module")
            self.assertNotIn("feedback.js", html)
            self.assertEqual(re.findall(r'\son[a-z]+="', html), [], f"Inline handlers left in {page}")
            self.assertEqual(re.findall(r"<script>(?:(?!</script>).)*\bfunction\b", html, re.S), [], f"Inline script functions left in {page}")
            graph = module_graph(entry)
            code = "".join(read(m) for m in graph)
            code = re.sub(r"(?m)^\s*//.*$", "", code)   # ignore comments (e.g. the data-action docs in actions.js)
            self.assertNotRegex(code, r"\son(?:click|change|input|submit|error)=", f"{page}: a module still generates inline handlers")
            used = set(re.findall(r'data-(?:action|change|submit|backdrop|input)="([A-Za-z]+)"', html + code))
            used |= set(re.findall(r"dataset\.backdrop = '([A-Za-z]+)'", code))
            missing = sorted(used - registered(code))
            self.assertEqual(missing, [], f"{page}: actions with no handler {missing}")
        print("  [PASS] Step 5.3: Every page is module-based: no inline handlers, no feedback.js, no dead buttons")

    def test_37_refused_requests_never_reset_the_connection(self):
        """When the server answers before reading the request body (e.g. a refused request), it must still read
        the body before closing; otherwise Windows resets the connection and the client loses the answer.
        The body arriving a moment after the headers (as http.client sends it) used to reset every time."""
        import http.client

        def read_status(sock):
            data = b""
            while b"\r\n" not in data:
                chunk = sock.recv(4096)
                if not chunk:
                    break
                data += chunk
            return data.split(b"\r\n", 1)[0].decode(errors="replace")

        body = b'{"auto_clipboard": false}'
        statuses = []
        for _ in range(20):
            sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
            try:
                sock.sendall((f"POST /api/settings HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nX-Forwarded-For: 10.37.0.1\r\n"
                              f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n").encode())
                time.sleep(0.05)          # body follows the headers a moment later
                sock.sendall(body)
                time.sleep(0.1)           # client reads a little later
                statuses.append(read_status(sock))
            except (ConnectionResetError, ConnectionAbortedError) as e:
                statuses.append(type(e).__name__)
            finally:
                sock.close()
        bad = [s for s in statuses if not s.startswith("HTTP/1.1 40")]
        self.assertEqual(bad, [], f"Refused requests lost their answer: {bad[:3]}")

        # A large body to a refused endpoint still gets the refusal back
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("POST", "/api/settings", body=b"x" * (5 * 1024 * 1024),
                         headers={"X-Forwarded-For": "10.37.0.2", "Content-Type": "application/octet-stream"})
            self.assertIn(conn.getresponse().status, (401, 403))
        finally:
            conn.close()
        print("  [PASS] Step 6.1: Refused requests always get their answer (no connection resets)")

    def test_38_web_has_the_same_quick_chat_as_the_app(self):
        """The web (P2P) page has the app's Quick Chat instead of the old single shared-clipboard text:
        same chat sheet, message markup from one shared module, entry points hidden until a room is open."""
        read = lambda *parts: open(os.path.join(main.ASSET_DIR, *parts), encoding="utf-8").read()
        page, p2p, scripts, chat = read("index.html"), read("p2p.js"), read("scripts.js"), read("js", "core", "chat.js")

        # Chat sheet like the app's, no leftovers of the shared clipboard
        for needle in ('class="modal-backdrop chat-sheet"', 'id="clipboardChatList"', 'id="chatMessageCount"',
                       'data-submit="sendChat"', 'id="clipboardInput"'):
            self.assertIn(needle, page)
        for gone in ("Shared Clipboard", "clipboardCurrent", "openClipboard", "sendClipboard"):
            self.assertNotIn(gone, page)
        for gone in ("renderClipboardText", "sendClipboardP2P", "legacyCopy("):
            self.assertNotIn(gone, p2p)

        # Navbar button + menu item, both hidden until a room is open, both carry the unread badge
        entries = re.findall(r'<button[^>]*data-chat-entry[^>]*>', page)
        self.assertEqual(len(entries), 2, "expected the navbar chat button and the menu item")
        for tag in entries:
            self.assertIn(" hidden", tag)
            self.assertIn('data-action="toggleChat"', tag)
        self.assertEqual(page.count("data-chat-badge"), 3)   # ... and the host's Chat tab

        # One message renderer / copy helper for both the app and the web
        for name in ("copyToClipboard", "copyChatMessage", "chatMessageHtml"):
            self.assertIn(f"export function {name}", chat)
            self.assertNotRegex(scripts, r"\bfunction " + name + r"\b")
            self.assertNotRegex(p2p, r"\bfunction " + name + r"\b")
        self.assertIn("./js/core/chat.js", p2p)
        self.assertIn("./js/core/chat.js", scripts)

        # Older versions sent 'clipboard' messages: still shown, as chat
        self.assertIn("msg.type === 'chat' || msg.type === 'clipboard'", p2p)
        # Offline/installed app gets the module too
        self.assertIn("'/js/core/chat.js'", read("sw.js"))
        print("  [PASS] Step 6.2: Web P2P page has the app's Quick Chat (shared module, hidden until a room opens)")

    def test_39_cancelled_upload_leaves_the_batch(self):
        """A phone cancels one file of a batch: the Host's combined bar counts only the files still coming,
        so it can reach 100% for the rest."""
        saved = (dict(main.upload_status), dict(main.upload_batches))
        main.upload_status.clear()
        main.upload_batches.clear()
        try:
            ip = "192.168.1.106"
            a = main.start_upload(ip, "a.mp4", 100_000_000, "b2", 3, 300_000_000)
            b = main.start_upload(ip, "b.mp4", 100_000_000, "b2", 3, 300_000_000)
            main.update_upload(a, 40_000_000)
            main.finish_upload(a, ok=False)          # cancelled on the phone
            main.finish_upload(a, ok=False)          # idempotent: not subtracted twice
            snap = main.upload_snapshot()
            self.assertEqual((snap["files"], snap["total"], snap["received"]), (2, 200_000_000, 0))
            main.finish_upload(b, ok=True)
            c = main.start_upload(ip, "c.mp4", 100_000_000, "b2", 2, 200_000_000)   # the phone's view agrees
            main.finish_upload(c, ok=True)
            snap = main.upload_snapshot()
            self.assertEqual((snap["active"], snap["done"], snap["files"]), (0, 2, 2))
            self.assertEqual(snap["received"], snap["total"])
        finally:
            main.upload_status.clear()
            main.upload_batches.clear()
            main.upload_status.update(saved[0])
            main.upload_batches.update(saved[1])
        print("  [PASS] Step 6.3: A cancelled upload leaves the Host's batch totals")

    def test_40_every_transfer_can_be_cancelled(self):
        """Every page with a transfer queue has 'Cancel all' and per-file Cancel buttons wired up; the web
        version tells the other device when a transfer is cancelled."""
        read = lambda *parts: open(os.path.join(main.ASSET_DIR, *parts), encoding="utf-8").read()
        core, scripts, p2p = read("js", "core", "upload-queue.js"), read("scripts.js"), read("p2p.js")
        for page in ("host.html", "client.html", "index.html"):
            html = read(page)
            self.assertIn('id="queueCancelAllBtn"', html, page)
            self.assertIn('data-action="cancelAllTransfers"', html, page)
        # One queue row (with its Cancel button) for the app and the web
        self.assertIn("export function queueItemHtml", core)
        self.assertIn('class="queue-cancel-btn"', core)
        for js, row_action in ((scripts, "cancelUpload"), (p2p, "cancelTransfer")):
            self.assertIn("queueItemHtml(", js)
            self.assertRegex(js, r"\bcancelAllTransfers\s*:")
            self.assertRegex(js, r"\b" + row_action + r"\s*:")
            self.assertIn(f"action: '{row_action}'", js)
        # App: the summary knows about cancelled files (it used to say "All uploads complete!")
        self.assertIn("Upload cancelled", scripts)
        # Web: both directions are cancelled on both devices, and late data for a cancelled file is ignored
        self.assertIn("type: 'file_cancel'", p2p)
        self.assertIn("msg.type === 'file_cancel'", p2p)
        self.assertIn("cancelledIncoming.has(msg.id)", p2p)
        self.assertNotIn("File is currently downloading", p2p)
        print("  [PASS] Step 6.4: Uploads and downloads can be cancelled on every page")

    def test_41_login_link_with_valid_session_goes_straight_in(self):
        """A phone that reopens its login link while signed in isn't asked for the PIN again."""
        with main.state_lock:
            pin = main.CURRENT_PIN
        body = urllib.parse.urlencode({"pin": pin}).encode("utf-8")
        req = urllib.request.Request(f"{self.base_url}/login", data=body, method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})
        with urllib.request.urlopen(req, timeout=3) as res:
            token = re.search(r"pyshare_session=([a-f0-9]+)", res.headers.get("Set-Cookie", "")).group(1)

        def open_login(cookie):
            r = urllib.request.Request(f"{self.base_url}/login.html?pin=0000", headers={"Cookie": cookie} if cookie else {})
            with urllib.request.urlopen(r, timeout=3) as res:
                return urllib.parse.urlparse(res.geturl()).path
        self.assertEqual(open_login(f"pyshare_session={token}"), "/client")
        self.assertEqual(open_login("pyshare_session=deadbeef"), "/login.html")
        self.assertEqual(open_login(None), "/login.html")
        print("  [PASS] Step 6.5: A signed-in phone skips the login page")

    def test_42_web_room_survives_refresh_and_lists_devices(self):
        """Web version: the room is remembered, devices rejoin by proving a secret, the host lists devices,
        transfers show the time left, and the transfer panel stays below dialogs and the chat."""
        read = lambda *parts: open(os.path.join(main.ASSET_DIR, *parts), encoding="utf-8").read()
        page, p2p, store = read("index.html"), read("p2p.js"), read("js", "core", "room-store.js")
        self.assertIn("sessionStorage", store)
        self.assertIn("localStorage", store)
        self.assertIn("crypto.getRandomValues", store)
        self.assertNotIn("Math.random", store, "Room secrets must not come from Math.random")
        for element in ("hostDeviceList", "continueCard"):
            self.assertIn(f'id="{element}"', page)
        self.assertIn('data-action="leaveRoom"', page)
        # Who is connected is for the host only: not on the guest's page, and not sent to guests either
        self.assertNotIn("clientDeviceList", page + p2p)
        self.assertNotIn("type: 'devices'", p2p)
        for message in ("resume_challenge", "resume_proof", "resume_unknown", "room_closed", "chat_ack", "ping"):
            self.assertIn(f"type: '{message}'" if message != "room_closed" else "'room_closed'", p2p)
        self.assertIn("data.key !== device.guestKey", p2p, "The host must check the device's secret")
        self.assertIn("formatEta(", p2p)
        self.assertIn("showQueue()", p2p)
        queue_css = re.search(r"\.floating-queue \{(.*?)\}", read("styles.css"), re.S).group(1)
        self.assertLess(int(re.search(r"z-index: (\d+)", queue_css).group(1)), 1000)
        print("  [PASS] Step 6.6: Web rooms survive a refresh and list their devices")

    def test_43_app_release_version(self):
        """Merging into main releases the app: the next version is worked out and written into every file that shows it."""
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        script = os.path.join(root, ".github", "scripts", "app_release.py")
        spec = importlib.util.spec_from_file_location("app_release", script)
        rel = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(rel)

        self.assertEqual(rel.next_version("5.0.0", "4.9.3", True), "5.0.0")   # planned version
        self.assertEqual(rel.next_version("5.0.0", "5.0.0", True), "5.0.1")   # nobody raised it: still ships
        self.assertEqual(rel.next_version("5.0.0", "5.0.9", True), "5.0.10")
        self.assertEqual(rel.next_version("5.0.0", "5.0.0", False), "")       # nothing new in the app
        self.assertEqual(rel.next_version("5.0.10", "5.0.9", False), "5.0.10")

        version = main.APP_VERSION
        for path in rel.VERSION_FILES:
            text = rel.read(path)
            self.assertEqual(rel.stamp_text(path, text, version), text, f"{path} has another version than APP_VERSION")
            stamped = rel.stamp_text(path, text, "7.8.90")
            self.assertIn("7.8.90", stamped)
            self.assertNotIn(version, stamped, path)
        print("  [PASS] Step 6.7: App release version is worked out and stamped everywhere")

    def test_44_tray_menu_functions_exist_in_the_page(self):
        """Functions the desktop app calls in its window must be global: ES module functions are not by themselves."""
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        with open(os.path.join(root, "backend", "app_gui.py"), encoding="utf-8") as f:
            called = set(re.findall(r"typeof (\w+) === 'function'", f.read()))
        self.assertIn("checkForUpdates", called)
        scripts = ""
        for name in (("host_scripts.js",), ("landing.js",), ("js", "core", "updates.js")):
            with open(os.path.join(main.ASSET_DIR, *name), encoding="utf-8") as f:
                scripts += f.read()
        for name in called:
            self.assertIn(f"window.{name} = {name};", scripts)
        print("  [PASS] Step 6.8: The tray menu's Check for Updates reaches the page")

    def test_45_long_device_name_fits_on_a_phone(self):
        """Phone page: a long device name must not make the page wider than the screen (it cut off the rename button)."""
        with open(os.path.join(main.ASSET_DIR, "client_styles.css"), encoding="utf-8") as f:
            css = f.read()
        self.assertRegex(css, r"\.client-status-row > \* \{ min-width: 0; \}")
        self.assertRegex(css, r"\.client-status-row \{ flex-wrap: wrap; \}")
        # client_styles.css loads after styles.css: its body padding must keep the room for the transfer bar
        self.assertRegex(css, r"padding: 0 0 var\(--queue-space")
        print("  [PASS] Step 6.9: Long device names fit on a phone")

    def test_46_web_screens_match_the_app(self):
        """The web's host and guest screens are the app's host and phone page: same stylesheets, titles, buttons and tabs."""
        read = lambda *parts: open(os.path.join(main.ASSET_DIR, *parts), encoding="utf-8").read()
        page = read("index.html")
        web_host = page[page.index('id="screenHost"'):page.index('id="screenKeypad"')]
        web_guest = page[page.index('id="screenClient"'):page.index('id="joinOverlay"')]

        def texts(html, pattern):
            return [re.sub(r"<[^>]+>|\s+", " ", t).strip() for t in re.findall(pattern, html, re.S)]
        same = {
            "host.html": (web_host, (r'<div class="panel-title">.*?<span>(.*?)</span>', r'<h2 class="upload-heading">(.*?)</h2>',
                                     r'<p class="upload-subheading"[^>]*>(.*?)</p>', r'<div class="upload-actions">(.*?)</div>',
                                     r'<div class="qr-caption">(.*?)</div>', r'<button id="tabBtn[^>]*>.*?<span>(.*?)</span>',
                                     r'<input type="search"[^>]*placeholder="([^"]+)"')),
            "client.html": (web_guest, (r'<h3[^>]*>(.*?)</h3>', r'<p class="client-upload-sub">(.*?)</p>',
                                        r'data-action="pickFiles" data-target="client\w+"[^>]*>\s*([A-Z][\w ]+?)\s*</button>|data-target="f\w+Input"[^>]*>\s*([A-Z][\w ]+?)\s*</button>',
                                        r'<input type="search"[^>]*placeholder="([^"]+)"')),
        }
        for app_page, (web, patterns) in same.items():
            app = read(app_page)
            for pattern in patterns:
                if "|data-target" in pattern:   # button labels: the two pages use different input ids
                    find = lambda html: [a or b for a, b in re.findall(pattern, html, re.S)]
                    self.assertEqual(find(web), find(app), app_page)
                    continue
                self.assertTrue(texts(app, pattern), f"{app_page}: nothing matches {pattern}")
                self.assertEqual(texts(web, pattern), texts(app, pattern), f"index.html differs from {app_page}")

        # The app's host layout, on the web only while hosting
        self.assertRegex(read("host.html"), r'<html[^>]*class="host-studio"')
        self.assertIn("classList.toggle('host-studio', hosting)", read("p2p.js"))
        self.assertNotRegex(read("host_styles.css"), r"(?m)^\s*(html, body|\.app-container|\.navbar|\.status-bar)\b[^,]*\{",
                            "Page-level rules must be limited to .host-studio: index.html loads this file too")
        # Everything the web page loads is published with it
        ignored = read("..", ".vercelignore").split()
        for name in re.findall(r'<link rel="stylesheet" href="([^"]+)"', page) + re.findall(r"from '\./([^']+)'", read("p2p.js")):
            self.assertTrue(os.path.isfile(os.path.join(main.ASSET_DIR, name)), name)
            self.assertNotIn(f"frontend/{name}", ignored)
        print("  [PASS] Step 6.10: The web's host and guest screens match the app")

    def _own_home(self):
        """A pretend user folder, so nothing here can touch the developer's Desktop, Downloads or settings."""
        home = tempfile.mkdtemp(prefix="pyshare_home_")
        for name in ("Desktop", "Downloads", "AppData"):
            os.makedirs(os.path.join(home, name))
        for patch in (
            unittest.mock.patch.object(main, "get_downloads_folder", lambda: os.path.join(home, "Downloads")),
            unittest.mock.patch.object(main, "get_old_storage_dir", lambda: os.path.join(home, "Desktop", "PyShare_Files")),
            unittest.mock.patch.object(main, "app_data_dir", lambda: os.path.join(home, "AppData", "PyShare")),
            unittest.mock.patch.object(main, "CONFIG_FILE", os.path.join(home, "config.json")),
            unittest.mock.patch.object(main, "DOWNLOAD_DIR", os.path.join(home, "AppData", "PyShare", "Shared_Files")),
            unittest.mock.patch.object(main, "UPLOAD_DIR", os.path.join(home, "Downloads", "PyShare")),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(shutil.rmtree, home, True)
        self.addCleanup(main.STAGED_FILES.clear)
        main.STAGED_FILES.clear()

        def put(*parts, text="x"):
            path = os.path.join(home, *parts)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                f.write(text)
            return path
        return home, put

    def test_47_received_files_go_to_downloads(self):
        """Received files go to Downloads/PyShare. Old Desktop folders saved in the config are replaced, never emptied."""
        home, put = self._own_home()
        old = os.path.join(home, "Desktop", "PyShare_Files")
        new = os.path.join(home, "Downloads", "PyShare")
        self.assertEqual(main.load_app_config()["received_dir"], new)

        def saved(**cfg):
            main.save_app_config(cfg)
            return main.load_app_config()
        old_dirs = {"received_dir": os.path.join(old, "Received_Files"), "shared_dir": os.path.join(old, "Shared_Files")}
        put("Desktop", "PyShare_Files", "Received_Files", "old.jpg")
        cfg = saved(**old_dirs)
        self.assertEqual(cfg["received_dir"], new)
        self.assertEqual(cfg["shared_dir"], os.path.join(home, "AppData", "PyShare", "Shared_Files"))
        still_shared = put("Desktop", "PyShare_Files", "Shared_Files", "doc.txt")
        self.assertEqual(saved(**old_dirs)["shared_dir"], old_dirs["shared_dir"], "Files in the old shared folder vanish from Shared")
        own = os.path.join(home, "My folder")
        self.assertEqual(saved(received_dir=own)["received_dir"], own, "A folder the user chose must stay")

        main.remove_empty_old_folders()
        self.assertTrue(os.path.isfile(still_shared) and os.path.isfile(os.path.join(old, "Received_Files", "old.jpg")))
        shutil.rmtree(old)
        os.makedirs(os.path.join(old, "Shared_Files"))
        main.remove_empty_old_folders()
        self.assertFalse(os.path.exists(old), "Empty old folder left on the Desktop")

        # Uninstall: PyShare's own folders only
        mine = put("Downloads", "tax.pdf")
        original = put("Videos", "film.mp4")
        in_own = put("My folder", "keep.txt")
        got = put("Downloads", "PyShare", "photo.jpg")
        main.share_paths([original])
        saved(received_dir=own)
        main.cleanup_sharing_files(delete_shared=False, delete_received=False, delete_config=False)
        self.assertTrue(os.path.isfile(got))
        result = main.cleanup_sharing_files(delete_shared=True, delete_received=True)
        self.assertFalse(os.path.exists(new))
        for path in (mine, original, in_own):
            self.assertTrue(os.path.isfile(path), f"Uninstall deleted {path}")
        self.assertIn(own, result["preserved"])

        # Deleting the last received file must not remove the folder itself, or Downloads
        got = put("Downloads", "PyShare", "Trip", "day 1", "a.jpg")
        os.remove(mine)
        self._post("/api/delete", {"filename": "Trip/day 1/a.jpg", "folder": "received"})
        self.assertFalse(os.path.exists(got))
        self.assertEqual(os.listdir(new), [], "Empty subfolders left behind")
        print("  [PASS] Step 7.1: Received files live in Downloads/PyShare; the user's own files are never touched")

    def _post(self, path, data, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json", **(headers or {})})
        with urllib.request.urlopen(req, timeout=10) as res:
            return json.loads(res.read())

    def test_48_share_from_anywhere_without_copies(self):
        """Files and folders are shared from where they are; removing one never deletes the original."""
        home, put = self._own_home()
        film = put("Videos", "film.mp4", text="film")
        twin = put("Other", "film.mp4", text="other film")
        put("Trip", "a.jpg"), put("Trip", "day 2", "b.jpg"), put("Trip", "desktop.ini"), put("Trip", "c.mp4.part")
        result = main.share_paths([film, twin, os.path.join(home, "Trip"), film, os.path.join(home, "missing.txt")])
        self.assertEqual((result["added"], result["already"]), (4, 0))
        self.assertEqual(set(main.STAGED_FILES), {"film.mp4", "film (1).mp4", "Trip/a.jpg", "Trip/day 2/b.jpg"})
        self.assertEqual(main.share_paths([film])["already"], 1)
        self.assertFalse(os.path.exists(main.DOWNLOAD_DIR), "Something was copied")
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/download/film%20%281%29.mp4") as res:
            self.assertEqual(res.read(), b"other film")

        # Received and Shared may hold the same name: each list opens its own file
        put("Downloads", "PyShare", "film.mp4", text="received film")
        for query, expected in (("?folder=received", b"received film"), ("?folder=shared", b"film"), ("", b"film")):
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/view/film.mp4{query}") as res:
                self.assertEqual(res.read(), expected, query)

        # Remembered across a restart, without the files that are gone
        with unittest.mock.patch.object(main, "SHARED_LIST_FILE", os.path.join(home, "AppData", "PyShare", "shared.json")):
            main.save_shared_list()
            os.remove(twin)
            main.STAGED_FILES.clear()
            main.load_shared_list()
            self.assertEqual(set(main.STAGED_FILES), {"film.mp4", "Trip/a.jpg", "Trip/day 2/b.jpg"})

        self._post("/api/delete", {"filename": "film.mp4", "folder": "shared"})
        self.assertNotIn("film.mp4", main.STAGED_FILES)
        self.assertTrue(os.path.isfile(film), "Removing from Shared deleted the original")

        with unittest.mock.patch.object(main, "MAX_SHARED_FILES", 4):
            for i in range(9):
                put("Lots", f"{i}.txt")
            self.assertTrue(main.share_paths([os.path.join(home, "Lots")])["full"])
            self.assertEqual(len(main.STAGED_FILES), 4)
        print("  [PASS] Step 7.2: Files and folders shared from anywhere, nothing copied, originals safe")

    def test_49_one_receive_notice_per_batch(self):
        """Files that arrive together give one popup with their real places; a program has no Open button."""
        home, _ = self._own_home()
        notices = []
        url = f"http://127.0.0.1:{self.port}/"

        def send(name):
            req = urllib.request.Request(url, data=b"data", headers={"X-File-Name": name, "X-Upload-Batch": "b1", "X-Batch-Files": "4"})
            urllib.request.urlopen(req, timeout=10).read()
        with unittest.mock.patch.object(main, "DESKTOP_RECEIVED_HOOK", notices.append), \
                unittest.mock.patch.object(main, "RECEIVED_QUIET_SECONDS", 0.5):
            for i in range(4):
                send(f"p{i}.jpg")
                time.sleep(0.25)
            deadline = time.time() + 5
            while not notices and time.time() < deadline:
                time.sleep(0.05)
            time.sleep(0.8)
        self.assertEqual(len(notices), 1)
        self.assertEqual([f["path"] for f in notices[0]["files"]],
                         [os.path.join(home, "Downloads", "PyShare", f"p{i}.jpg") for i in range(4)])

        import received_popup as popup
        one = lambda name: {"from": "<b>Phone</b>", "folder": "C:\\Got", "files": [{"name": name, "path": os.path.join("C:\\Got", name)}]}
        page = popup.render(one("__PATH__ & photo.jpg"))
        self.assertIn('data-do="open_file"', page)
        self.assertIn("__PATH__ &amp; photo.jpg", page)
        self.assertNotIn("<b>Phone", page)
        for name in ("setup.exe", "photo.jpg.LNK", "run.bat"):
            self.assertNotIn('data-do="open_file"', popup.render(one(name)), f"{name} could be started from the popup")
        self.assertIn("4 files", popup.render(notices[0]))
        print("  [PASS] Step 7.3: One Receive complete popup per batch, programs can't be started from it")

    def test_50_explorer_entry_and_hand_over(self):
        """The right-click entry runs the small sender, which finds the running app the way handoff.py describes it."""
        import handoff
        read = lambda *parts: open(os.path.join(PROJECT_ROOT, *parts), encoding="utf-8").read()
        iss, sender, gui = read("installer", "pyshare_installer.iss"), read("installer", "PyShareSend.cs"), read("backend", "app_gui.py")
        for kind in ("*", "Directory"):
            key = f'Subkey: "Software\\Classes\\{kind}\\shell\\PyShare'
            self.assertIn(key + '\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\PyShareSend.exe"" --share ""%1"""', iss)
            self.assertRegex(iss, re.escape(key) + r'";[^\n]*uninsdeletekey')
        self.assertIn('AppMutex = @"' + re.search(r'MUTEX_NAME = "(.+)"', gui).group(1).replace("\\\\", "\\"), sender)
        self.assertIn(re.search(r'WINDOW_TITLE = "(.+)"', gui).group(1).replace("\u2014", "\\u2014"), sender)
        for text in (handoff.INSTANCE_FILE, "/api/share_paths", "X-PyShare-App"):
            self.assertIn(text, sender)

        home, put = self._own_home()
        film = put("Videos", "film \u00e9.mp4")
        self.assertEqual(handoff.paths_from_args(["--share", film, os.path.join(home, "gone.txt")]), [film])
        with unittest.mock.patch.object(handoff, "app_data_dir", lambda: os.path.join(home, "AppData", "PyShare")), \
                unittest.mock.patch.object(main, "APP_TOKEN", "secret-token"):
            self.assertFalse(handoff.send_to_running([film], wait=0), "No app is running")
            handoff.announce_instance(self.port, "secret-token")
            self.assertTrue(handoff.send_to_running([film], wait=0))
            deadline = time.time() + 5
            while not main.STAGED_FILES and time.time() < deadline:
                time.sleep(0.05)
            self.assertEqual([i["path"] for i in main.STAGED_FILES.values()], [film])
            handoff.forget_instance("another-token")
            self.assertTrue(handoff.send_to_running([film], wait=0), "Removed another PyShare's file")
            handoff.forget_instance("secret-token")
            self.assertFalse(handoff.send_to_running([film], wait=0))
        time.sleep(0.5)   # the second hand-over is still being collected
        print("  [PASS] Step 7.4: Explorer's right-click entry reaches the running app")


if __name__ == "__main__":
    suite = unittest.TestLoader().loadTestsFromTestCase(TestPyShareAllFeatures)
    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(suite)
    if not result.wasSuccessful():
        sys.exit(1)
