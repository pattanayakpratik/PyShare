"""The "Receive complete" popup: what arrived, where it is, and buttons to open it or show it in its folder.

Windows notifications sent through the tray icon have no buttons, so this is a small window of its own.
"""
import ctypes
import html
import os
import re
import threading

import webview

WIDTH, HEIGHT, MARGIN = 400, 158, 14
SECONDS_ON_SCREEN = 15

# A click must never start a program that someone just sent. These only get "Show in folder".
CAN_RUN = {
    '.exe', '.msi', '.msix', '.appx', '.appinstaller', '.com', '.scr', '.pif', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe',
    '.js', '.jse', '.wsf', '.wsh', '.hta', '.jar', '.py', '.pyw', '.pyz', '.lnk', '.url', '.reg', '.cpl', '.msc', '.dll',
    '.chm', '.iso', '.img', '.vhd', '.vhdx', '.application', '.scf', '.library-ms', '.search-ms', '.settingcontent-ms',
    '.gadget', '.inf', '.sct', '.msp', '.mst', '.diagcab', '.xll', '.website',
}

PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
:root { --bg:#fff; --text:#0f172a; --sub:#5b6678; --line:#d7deea; --soft:#eef2f9; --accent:#2563eb; --on-accent:#fff; --ok:#15803d; }
@media (prefers-color-scheme: dark) { :root { --bg:#111827; --text:#f1f5f9; --sub:#a3b0c4; --line:#334155; --soft:#1f2a3d; --accent:#3b82f6; --on-accent:#06101f; --ok:#4ade80; } }
* { box-sizing:border-box; margin:0; }
html, body { height:100%; overflow:hidden; }
body { font:13px/1.4 "Segoe UI",system-ui,sans-serif; background:var(--bg); color:var(--text); border:1px solid var(--line);
       padding:13px 15px 14px; display:flex; flex-direction:column; user-select:none; cursor:default; }
header { display:flex; align-items:center; gap:7px; color:var(--ok); font-weight:600; }
header small { color:var(--sub); font-weight:400; font-size:12px; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.x { border:0; background:none; color:var(--sub); font-size:17px; line-height:1; width:26px; height:26px; margin:-5px -7px -5px 0; border-radius:6px; }
.x:hover { background:var(--soft); color:var(--text); }
h1 { font-size:14.5px; font-weight:600; margin-top:7px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
p { color:var(--sub); font-size:12px; line-height:1.35; margin-top:1px; overflow:hidden; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
footer { display:flex; gap:8px; margin-top:auto; }
footer button { flex:1; font:600 13px "Segoe UI",system-ui,sans-serif; height:34px; border-radius:8px; border:1px solid var(--line); background:var(--soft); color:var(--text); }
footer button:first-child { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
footer button:hover { filter:brightness(1.08); }
button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
</style></head><body>
<header><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
<span>Receive complete</span><small>__FROM__</small><button class="x" data-do="close" title="Close" aria-label="Close">&times;</button></header>
<h1 title="__NAME__">__NAME__</h1>
<p title="__PATH__">__PATH__</p>
<footer>__BUTTONS__</footer>
<script>
document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-do]');
    if (button) window.pywebview.api[button.dataset.do]();
});
document.addEventListener('mouseenter', () => window.pywebview?.api?.hold?.(true));
document.addEventListener('mouseleave', () => window.pywebview?.api?.hold?.(false));
</script></body></html>"""


def describe(batch):
    """What the popup says about a finished batch: (name, path shown, file to select, may it be opened)."""
    files = batch["files"]
    first = files[0]["path"]
    if len(files) == 1:
        return os.path.basename(first), first, first, os.path.splitext(first)[1].lower() not in CAN_RUN
    folders = {os.path.dirname(f["path"]) for f in files}
    return f"{len(files)} files", folders.pop() if len(folders) == 1 else batch["folder"], first, False


def render(batch):
    name, path, _, can_open = describe(batch)
    sender = f"from {batch['from']}" if batch.get("from") else ""
    buttons = '<button data-do="open_file">Open</button>' if can_open else ""
    buttons += '<button data-do="show_in_folder">Show in folder</button>'
    values = {"FROM": html.escape(sender), "BUTTONS": buttons, "NAME": html.escape(name), "PATH": html.escape(path)}
    return re.sub("__(FROM|BUTTONS|NAME|PATH)__", lambda m: values[m[1]], PAGE)   # one pass: a file may be called __PATH__


def bottom_right():
    """Where the popup goes, in the unscaled pixels create_window expects: above the taskbar, on the main screen."""
    area = (ctypes.c_long * 4)()
    ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(area), 0)   # SPI_GETWORKAREA
    scale = ctypes.windll.user32.GetDpiForSystem() / 96
    return int(area[2] / scale) - WIDTH - MARGIN, int(area[3] / scale) - HEIGHT - MARGIN


def like_a_notification(window):
    """Above the window the user works in, without a taskbar button and without taking the keyboard. (pywebview's
    on_top is lost when a window shows without focus, and hiding it to change its style leaves the page blank.)"""
    user32 = ctypes.windll.user32
    hwnd = window.native.Handle.ToInt32()
    user32.SetWindowLongW(hwnd, -20, user32.GetWindowLongW(hwnd, -20) & ~0x40000 | 0x80)   # not APPWINDOW but TOOLWINDOW
    user32.SetWindowPos(hwnd, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10 | 0x20)
    # HWND_TOPMOST; NOSIZE, NOMOVE, NOACTIVATE, FRAMECHANGED


def full_screen_app():
    """A film, game or presentation fills the screen: not the moment for a window on top."""
    state = ctypes.c_int()
    ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(state))
    return state.value in (2, 3, 4)   # QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE


class PopupApi:
    """The popup's buttons. The page passes nothing: the path stays on this side."""

    def __init__(self, popup, batch):
        self._popup, self._path = popup, describe(batch)[2]

    def open_file(self):
        self._popup.close()
        self._popup._open(self._path)

    def show_in_folder(self):
        self._popup.close()
        self._popup._reveal(self._path)

    def hold(self, on):
        self._popup._restart_timer(None if on else SECONDS_ON_SCREEN / 2)

    def close(self):
        self._popup.close()


class ReceivedPopup:
    def __init__(self, reveal, open_file):
        self._reveal, self._open = reveal, open_file
        self._window = None
        self._timer = None
        self._lock = threading.RLock()

    def show(self, batch):
        """A newer batch replaces the popup of the one before it."""
        with self._lock:
            self.close()
            x, y = bottom_right()
            self._window = webview.create_window(
                "PyShare: receive complete", html=render(batch), js_api=PopupApi(self, batch), width=WIDTH, height=HEIGHT,
                x=x, y=y, min_size=(WIDTH, HEIGHT), resizable=False, frameless=True, easy_drag=False, focus=False)
            self._window.events.shown += like_a_notification
            self._restart_timer(SECONDS_ON_SCREEN)

    def close(self):
        with self._lock:
            self._restart_timer(None)
            window, self._window = self._window, None
        if window:
            try:
                window.destroy()
            except Exception:
                pass

    def _restart_timer(self, seconds):
        with self._lock:
            if self._timer:
                self._timer.cancel()
                self._timer = None
            if seconds:
                self._timer = threading.Timer(seconds, self.close)
                self._timer.daemon = True
                self._timer.start()
