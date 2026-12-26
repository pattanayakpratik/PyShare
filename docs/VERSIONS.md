# PyShare: which version has what

PyShare is three different things that share one codebase. This page says which one is which,
what each one can do, and which files belong to it.

## The three versions at a glance

| | 1. Desktop app (Host) | 2. Phone page (Client) | 3. Web version (P2P) |
| :--- | :--- | :--- | :--- |
| **What it is** | `PyShare.exe` on a Windows PC: runs a local server | The page a phone opens after scanning the PC's QR | Browser-to-browser sharing, no app needed |
| **Who uses it** | The PC owner | Any phone/laptop on the same Wi-Fi as the PC | Anyone, any device, any network |
| **Where it opens** | `http://localhost:8010/host` (the app window) | `http://192.168.x.x:8010/client` | [pyshare.vercel.app](https://pyshare.vercel.app) (also `/p2p` inside the app) |
| **Needs the PC app running?** | It *is* the app | Yes | No |
| **Internet needed?** | No | No | Only for the first handshake (~50 KB) |
| **How files travel** | Through the PC's server | Through the PC's server | Directly between the two browsers (WebRTC) |
| **`data-pyshare-mode`** | `app` | `app` | `web` (on Vercel) / `app` (when opened from the app) |

> A device joins the **Desktop app** with a PIN, a QR scan or a "knock" (login page).
> A device joins the **Web version** with the 4-digit room PIN or the room's QR/link.
> The two do not mix: a phone on the Phone page cannot talk to a Web-version room, and the other way round.

## Features: who has what

✅ = has it · ➖ = not there (and why)

### Sharing files

| Feature | Desktop app | Phone page | Web version |
| :--- | :---: | :---: | :---: |
| Send files | ✅ add to "Shared" (files stay where they are on the PC, no copy; opened in a normal browser instead of the app window, it makes a copy) | ✅ send to the PC | ✅ to everyone in the room |
| Send a whole folder (button, or drop it anywhere on the page) | ✅ | ✅ | ✅ |
| Receive files | ✅ saved to `Downloads\PyShare`, popup with Open / Show in folder | ✅ download from the PC's shared list | ✅ download in the browser |
| Preview (images, video, text) | ✅ | ✅ | ✅ host: always · guest: once the file is downloaded (it's on the other device until then) |
| Search in the file lists | ✅ | ✅ | ✅ |
| ZIP all | ✅ | ✅ | ✅ made in the browser (guest: up to 1.5 GB) |
| Remove a file from "Shared" / "Received" | ✅ | ➖ | ✅ host (the copy in Downloads stays) |
| Transfer bar (progress, time left, speed; starts small, tap it to see every file) | ✅ | ✅ | ✅ |
| Cancel a transfer (✕ per file, "Cancel all") | ✅ uploads | ✅ uploads (downloads: the browser's own cancel) | ✅ sending and receiving; the other device is told. Tapping the download ring also cancels (asks first) |
| Share from File Explorer (right-click → "Share with PyShare", or Send to) | ✅ installed version | ➖ (needs an app: planned APK) | ➖ (browser) |
| Open folder in File Explorer, show one file in its folder | ✅ | ➖ (phone) | ➖ (browser) |

### Chat

| Feature | Desktop app | Phone page | Web version |
| :--- | :---: | :---: | :---: |
| Quick Chat (bubbles, names, links, Copy) | ✅ "Chat" tab | ✅ chat button + menu | ✅ host: "Chat" tab · guest: chat button + menu |
| Unread badge + toast | ✅ | ✅ | ✅ |
| Keeps the last 30 messages | ✅ on the PC server | ✅ (from the PC) | ✅ in the room (new joiners get the history) |
| Message sent while the other device is away | ➖ | ➖ | ✅ shows "Sending…", delivered when it is back |
| Attach a file / screenshot in chat | ✅ shown in the chat | ✅ shown in the chat | ✅ sent as a normal file, the chat says so |
| Clear chat | ✅ host only | ➖ | ✅ host only |
| Auto-copy incoming messages to the PC clipboard | ✅ | ➖ | ➖ |
| Send the PC clipboard to all devices | ✅ | ➖ | ➖ |

### Connecting and security

| Feature | Desktop app | Phone page | Web version |
| :--- | :---: | :---: | :---: |
| PIN | ✅ rotating (30 s) or static | enters it on the login page | ✅ 4-digit room PIN |
| QR code | ✅ PyShare-styled, made in memory (never saved to disk) | scans it | ✅ room QR |
| Knock (ask to join without a PIN) | ✅ accept / decline | ✅ knock button on login | ✅ the host always accepts or declines each device |
| Join card (connecting / waiting / declined / reconnecting / disconnected) | ➖ | ➖ | ✅ guest side |
| Connected devices list | ✅ "Devices" tab | ➖ | ✅ "Devices" tab, host only (with Remove); guests don't see each other |
| After a refresh | ✅ stays | ✅ stays signed in (24 h, until the PC app restarts) | ✅ the room reopens and devices reconnect by themselves, no PIN |
| After closing the page and coming back | ✅ | ✅ also when reopening the login link | ✅ "Continue" on the start screen (12 h), no PIN |
| Leave on purpose | ➖ | ➖ | ✅ menu: "Leave Room" / "Close Room" (after that the PIN is needed again) |
| Activity log | ✅ "Activity" tab | ➖ | ✅ "Activity" tab, host only |
| Internet sharing (Cloudflare tunnel) | ✅ | opens the tunnel link | ➖ (already online) |
| Stop the server | ✅ | ➖ | ➖ |

### Everything else

| Feature | Desktop app | Phone page | Web version |
| :--- | :---: | :---: | :---: |
| Device name | ✅ rename this PC | ✅ rename this device | ✅ rename this device |
| Light / dark theme | ✅ | ✅ | ✅ |
| Help & Feedback | ✅ | ✅ | ✅ |
| How-To Guide | ✅ | ✅ | ✅ |
| Check for Updates | ✅ | ➖ | ➖ (hidden on the web, `data-pyshare-only="app"`) |
| "Get Desktop App" (direct installer download) | ➖ (already have it) | ✅ | ✅ (`data-pyshare-only="web"`) |
| Link to the Web version | ✅ menu | ✅ menu | it *is* the web version |
| Works offline / installable | ✅ | ✅ (service worker) | ➖ |
| Custom 404 page | ✅ | ✅ | ✅ |

## Which file belongs to which version

| File(s) in `frontend/` | Version | Notes |
| :--- | :--- | :--- |
| `landing.html`, `landing.js` | Desktop app | Start screen of the app: host, or join another PC |
| `host.html`, `host_scripts.js` | Desktop app | Host dashboard |
| `host_styles.css` | Desktop app + Web version | Host dashboard look, for `host.html` and the host screen in `index.html` |
| `login.html`, `login.js` | Phone page | PIN / QR / knock before the phone page |
| `client.html` | Phone page | |
| `client_styles.css` | Phone page + Web version | Phone page look, for `client.html` and the guest screen in `index.html` |
| `scripts.js` | Phone page + Desktop app | Shared app logic; `host_scripts.js` imports from it |
| `sw.js` | Phone page + Desktop app | Offline cache |
| `index.html`, `p2p.js` | Web version | Also served by the app at `/p2p` |
| `guide.html`, `guide.js`, `404.html` | All | |
| `styles.css` | All | Base styles |
| `js/core/*.js` | All | Shared modules: toast, theme, menu, dialogs, upload queue, **chat**, … |

The backend (`backend/main.py`) only serves the Desktop app and the Phone page.
How a Web-version room is remembered: `js/core/room-store.js` (only used by `p2p.js`) keeps the PIN and a secret key per device
in the browser. Files the host shared are **not** kept: browsers drop them on a refresh, so the host adds them again.

The Web version needs no backend: PeerJS handles the handshake, then the browsers talk directly.

## Rules to keep them apart

- **Show something only in the app / only on the web:** add `data-pyshare-only="app"` or `data-pyshare-only="web"`.
  `styles.css` hides it in the other mode.
- **Deploys:**
  - Merging a pull request into `main` deploys both the Web version and the Desktop app.
  - Vercel publishes only the Web version (`.vercelignore` lists the app-only files).
  - The Desktop app is built and published on GitHub Releases by the "Windows App" job in `.github/workflows/ci.yml`.
    The version goes up by itself (5.0.0 → 5.0.1). For a bigger step, set `APP_VERSION` in `backend/main.py` to the new
    version (e.g. `5.1.0`) and add a "What's New in v5.1.0" section to `README.md`: it becomes the release notes.
  - The PyInstaller spec ships everything the app needs.
  - Adding a new shared file under `js/core/` means adding it to `sw.js` (if an app page uses it) and to the CI asset list in `.github/workflows/ci.yml`.
- **Same screens in the app and on the web:** in `index.html`, `#screenHost` has the same markup as `host.html`, and
  `#screenClient` the same as `client.html`. When you change a title, a button or a card in one, change it in the other too.
  What only the app can do (needs a server on the PC): Go online, rotating PIN, open folder, PC clipboard, shutdown.
- **One look everywhere:** chat bubbles, toasts, dialogs, the menu and the upload queue come from `js/core/`.
  Change them there, not in a page file.
