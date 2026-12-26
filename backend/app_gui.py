import os
import sys

# Ensure backend directory is in sys.path for direct or module execution
_backend_dir = os.path.dirname(os.path.abspath(__file__))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

import ctypes
import handoff

# Windows Single-Instance Mutex
MUTEX_NAME = "Global\\PyShare_Desktop_App_Mutex"
ERROR_ALREADY_EXISTS = 183
SW_RESTORE = 9
WINDOW_TITLE = "PyShare — High-Speed File Transfer Studio"

def focus_running_window():
    user32 = ctypes.windll.user32
    hwnd = user32.FindWindowW(None, WINDOW_TITLE)
    if hwnd:
        user32.ShowWindow(hwnd, SW_RESTORE)
        user32.SetForegroundWindow(hwnd)

def hand_over_and_exit(paths):
    """PyShare runs already: give it the files, bring it to the front and leave."""
    if paths and not handoff.send_to_running(paths):
        ctypes.windll.user32.MessageBoxW(None, "PyShare is not answering, so the files were not shared. "
                                         "Close PyShare from the icon near the clock and try again.", "PyShare", 0x30)
    focus_running_window()
    sys.exit(0)

def is_already_running():
    if sys.platform != "win32":
        return False
    kernel32 = ctypes.WinDLL("kernel32")
    mutex = kernel32.OpenMutexW(0x00100000, False, MUTEX_NAME)   # SYNCHRONIZE
    if mutex:
        kernel32.CloseHandle(mutex)
    return bool(mutex)

# Explorer starts one process per selected file. Answer those before the slow imports below.
if __name__ == "__main__" and "--uninstall" not in sys.argv:
    _paths = handoff.paths_from_args(sys.argv[1:])
    if _paths and is_already_running():
        hand_over_and_exit(_paths)

import secrets
import time
import threading
import webbrowser
import atexit
import webview
from PIL import Image, ImageDraw
try:
    import pystray
except Exception:
    pystray = None
import main
from received_popup import ReceivedPopup, describe, full_screen_app

def ensure_single_instance(paths=()):
    """Ensure only one instance of PyShare Desktop App runs at any time across platforms.
    A second one passes its paths to the first and exits."""
    if sys.platform != "win32":
        try:
            import tempfile
            lock_path = os.path.join(tempfile.gettempdir(), "pyshare_desktop.lock")
            lock_fd = open(lock_path, "w")
            try:
                import fcntl
                fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except Exception:
                pass
            return lock_fd
        except Exception as e:
            print(f"[*] Non-Windows lock warning: {e}")
            return None

    try:
        # use_last_error makes ctypes capture the error code right after the call;
        # a separate GetLastError() call can see a stale value left by the interpreter.
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        mutex = kernel32.CreateMutexW(None, False, MUTEX_NAME)
        last_error = ctypes.get_last_error()
        
        if last_error == ERROR_ALREADY_EXISTS:
            print("[*] Another instance of PyShare is already running. Focusing its window.")
            hand_over_and_exit(list(paths))

        return mutex
    except Exception as e:
        print(f"[*] Single-instance check warning: {e}")
        return None

def get_resource_path(relative_path):
    if getattr(sys, 'frozen', False):
        base_path = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
    else:
        base_path = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_path, relative_path)

def load_tray_icon_image():
    """Load app icon for system tray, with resilient fallback."""
    icon_path = get_resource_path("app_icon.png")
    if os.path.exists(icon_path):
        try:
            return Image.open(icon_path)
        except Exception:
            pass
    ico_path = get_resource_path("app_icon.ico")
    if os.path.exists(ico_path):
        try:
            return Image.open(ico_path)
        except Exception:
            pass
            
    # Fallback procedural icon
    img = Image.new('RGBA', (64, 64), color=(0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((6, 6, 58, 58), fill=(0, 240, 255), outline=(100, 200, 255), width=3)
    return img

class AppApi:
    """What the page in the app window can ask for (window.pywebview.api). Pages never pass or see a path."""

    def pick_files(self):
        return self._pick(webview.FileDialog.OPEN)

    def pick_folder(self):
        return self._pick(webview.FileDialog.FOLDER)

    def _pick(self, kind):
        chosen = webview.windows[0].create_file_dialog(kind, allow_multiple=True)
        return main.share_paths(chosen) if chosen else None


def watch_drops(window):
    """Share dropped files from where they are: only the app window learns their real paths, a browser never does."""
    def on_drop(event):
        # The page decides what a drop means (a drop on the chat is an attachment), see handleHostDrop
        if not window.evaluate_js("window.takeDropForShared ? window.takeDropForShared() : false"):
            return
        files = event.get("dataTransfer", {}).get("files", [])
        paths = [f["pywebviewFullPath"] for f in files if f.get("pywebviewFullPath")]
        if paths:
            main.share_paths(paths)
        if len(paths) < len(files) or not files:
            window.evaluate_js("window.dropPathsMissing && window.dropPathsMissing()")

    def on_loaded():
        try:
            window.dom.document.events.drop += on_drop
            window.evaluate_js("window.nativeDrops = true")
        except Exception as e:
            print(f"[*] Drops will be copied: {e}")   # the page then uploads them, as in a browser

    window.events.loaded += on_loaded


def start_native_app(paths=()):
    # 0. Single instance check
    instance_mutex = ensure_single_instance(paths)

    # 1. Start PyShare local server in background daemon thread
    server_thread = threading.Thread(target=main.start_server, daemon=True)
    server_thread.start()

    # Wait until server is bound and ready
    for _ in range(30):
        if getattr(main, 'httpd', None) is not None:
            break
        time.sleep(0.1)

    # Later "Share with PyShare" processes find this one through its port and secret
    main.APP_TOKEN = secrets.token_urlsafe(32)
    try:
        handoff.announce_instance(main.ACTUAL_PORT, main.APP_TOKEN)
    except OSError as e:
        print(f"[*] Explorer can't reach this PyShare: {e}")
    if paths:
        main.queue_shared_paths(list(paths))

    window_url = f"http://127.0.0.1:{main.ACTUAL_PORT}/"
    icon_path = get_resource_path("app_icon.ico")
    if not os.path.exists(icon_path):
        icon_path = None

    # Load persisted window geometry
    cfg = main.load_app_config()
    win_w = max(1050, int(cfg.get("window_width") or 1240))
    win_h = max(680, int(cfg.get("window_height") or 780))
    raw_x, raw_y = cfg.get("window_x"), cfg.get("window_y")
    win_x = int(raw_x) if (isinstance(raw_x, int) and -1000 < raw_x < 10000) else None
    win_y = int(raw_y) if (isinstance(raw_y, int) and -1000 < raw_y < 10000) else None

    window = webview.create_window(
        title=WINDOW_TITLE,
        url=window_url,
        width=win_w,
        height=win_h,
        x=win_x,
        y=win_y,
        min_size=(1050, 680),
        background_color="#060913",
        text_select=True,
        js_api=AppApi()
    )
    watch_drops(window)
    popup = ReceivedPopup(main.reveal_in_folder, main.open_folder)
    window.events.closed += popup.close   # PyShare ends with its last window

    force_exit = False
    tray_icon = None
    first_minimize_notified = False

    def save_geometry():
        try:
            cur_cfg = main.load_app_config()
            if window.width and window.width >= 1050:
                cur_cfg["window_width"] = window.width
            if window.height and window.height >= 680:
                cur_cfg["window_height"] = window.height
            if window.x is not None and window.y is not None and -1000 < window.x < 10000 and -1000 < window.y < 10000:
                cur_cfg["window_x"] = window.x
                cur_cfg["window_y"] = window.y
            main.save_app_config(cur_cfg)
        except Exception:
            pass

    def restore_window():
        try:
            window.show()
            window.restore()
            if sys.platform == "win32":
                user32 = ctypes.windll.user32
                hwnd = user32.FindWindowW(None, WINDOW_TITLE)
                if hwnd:
                    user32.ShowWindow(hwnd, SW_RESTORE)
                    user32.SetForegroundWindow(hwnd)
        except Exception as e:
            print(f"[*] Restore window notice: {e}")

    def on_window_closing():
        nonlocal first_minimize_notified
        cur_cfg = main.load_app_config()
        if not force_exit and cur_cfg.get("minimize_to_tray", True):
            save_geometry()
            try:
                window.hide()
                if tray_icon and not first_minimize_notified:
                    first_minimize_notified = True
                    tray_icon.notify("PyShare is running in the background. Double-click tray icon to open.", "PyShare")
            except Exception:
                pass
            return False
        save_geometry()
        return True

    window.events.closing += on_window_closing

    def cleanup_and_exit():
        try:
            if tray_icon:
                tray_icon.stop()
        except Exception:
            pass
        popup.close()
        handoff.forget_instance(main.APP_TOKEN)
        try:
            main.stop_tunnel()
            if getattr(main, 'zc', None):
                try:
                    main.zc.unregister_all_services()
                    main.zc.close()
                except Exception:
                    pass
            if getattr(main, 'httpd', None):
                main.httpd.shutdown()
                main.httpd.server_close()
        except Exception:
            pass

    def exit_application():
        nonlocal force_exit
        force_exit = True
        save_geometry()
        cleanup_and_exit()
        try:
            window.destroy()
        except Exception:
            pass
        sys.exit(0)

    def open_received_folder():
        try:
            rec_dir = getattr(main, 'UPLOAD_DIR', None)
            if rec_dir:
                os.makedirs(rec_dir, exist_ok=True)
                main.open_folder(rec_dir)
        except Exception as e:
            print(f"[*] Open folder notice: {e}")

    def open_in_browser():
        try:
            webbrowser.open(window_url)
        except Exception:
            pass

    def check_updates_action():
        restore_window()
        try:
            window.evaluate_js("if (typeof checkForUpdates === 'function') { checkForUpdates(true); }")
        except Exception:
            webbrowser.open("https://github.com/pattanayakpratik/PyShare/releases")

    # Connect desktop notification hook
    def on_desktop_notification(title, message):
        if tray_icon:
            try:
                tray_icon.notify(message, title)
            except Exception:
                pass

    def on_received(batch):
        if full_screen_app():
            name, path = describe(batch)[:2]   # Windows holds this one back until the full-screen app is done
            on_desktop_notification("PyShare — Receive complete", f"{name}\n{path}")
        else:
            popup.show(batch)

    main.DESKTOP_NOTIFY_HOOK = on_desktop_notification
    if sys.platform == "win32":
        main.DESKTOP_RECEIVED_HOOK = on_received   # elsewhere the tray notification names the file and folder

    # Initialize System Tray
    tray_icon = None
    if pystray is not None:
        try:
            tray_image = load_tray_icon_image()
            tray_menu = pystray.Menu(
                pystray.MenuItem("Show PyShare Studio", lambda: restore_window(), default=True),
                pystray.MenuItem("Open Received Files", lambda: open_received_folder()),
                pystray.MenuItem("Open in Web Browser", lambda: open_in_browser()),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Check for Updates...", lambda: check_updates_action()),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Exit PyShare", lambda: exit_application())
            )

            tray_icon = pystray.Icon("PyShare", tray_image, "PyShare — File Transfer Studio", tray_menu)

            def run_tray():
                try:
                    tray_icon.run()
                except Exception as e:
                    print(f"[*] Tray error: {e}")

            tray_thread = threading.Thread(target=run_tray, daemon=True)
            tray_thread.start()
        except Exception as e:
            print(f"[*] Tray initialization notice: {e}")
            tray_icon = None

    atexit.register(cleanup_and_exit)

    # Run native window with icon
    webview.start(icon=icon_path, debug=False)

    # If window was destroyed directly, perform clean shutdown
    cleanup_and_exit()
    sys.exit(0)

if __name__ == "__main__":
    if "--uninstall" in sys.argv:   # called by the uninstaller, which has already asked about the files
        delete_files = "--delete-files" in sys.argv
        main.cleanup_sharing_files(delete_shared=delete_files, delete_received=delete_files, delete_config=True)
        sys.exit(0)
    start_native_app(handoff.paths_from_args(sys.argv[1:]))
