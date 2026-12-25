// Update checker (app pages) and the desktop-app download (web version and phone pages).
import { pyshareNotify } from './dialogs.js';
import { closeNavMenu } from './nav.js';
import { pyshareMode } from './mode.js';
import { registerActions } from './actions.js';

const PYSHARE_RELEASES_URL = 'https://github.com/pattanayakpratik/PyShare/releases';
const PYSHARE_LATEST_RELEASE_API = 'https://api.github.com/repos/pattanayakpratik/PyShare/releases/latest';
const PYSHARE_DOWNLOAD_PREFIX = 'https://github.com/pattanayakpratik/PyShare/releases/download/';

// "Get Desktop App" on the web version: download the Windows installer straight from the latest
// release instead of sending people to GitHub. Its file name carries the version
// (PyShare-Setup-v4.9.3.exe), so look it up rather than hard-coding a link.
let desktopDownloadBusy = false;
export async function downloadDesktopApp(event) {
    if (event) event.preventDefault();
    closeNavMenu();

    const ua = navigator.userAgent || '';
    if (!/Windows/i.test(ua) || /Windows Phone/i.test(ua)) {
        pyshareNotify('PyShare Desktop is for Windows PCs. Open this page on your PC to download it.', 'info');
        return;
    }
    if (desktopDownloadBusy) return;
    desktopDownloadBusy = true;
    try {
        const res = await fetch(PYSHARE_LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
        if (!res.ok) throw new Error('release lookup failed');
        const release = await res.json();
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const setup = assets.find(a => /^PyShare-Setup.*\.exe$/i.test(a.name)) || assets.find(a => /\.exe$/i.test(a.name));
        const url = setup && String(setup.browser_download_url || '');
        if (!url.startsWith(PYSHARE_DOWNLOAD_PREFIX)) throw new Error('no installer in the latest release');

        const sizeMb = Math.max(1, Math.round((setup.size || 0) / 1048576));
        pyshareNotify(`Downloading PyShare ${release.tag_name || ''} for Windows (${sizeMb} MB)`, 'success');
        // GitHub serves release files as attachments, so this downloads without leaving the page
        const link = document.createElement('a');
        link.href = url;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        link.remove();
    } catch (e) {
        // GitHub API unreachable or rate-limited: fall back to the release page
        const win = window.open(`${PYSHARE_RELEASES_URL}/latest`, '_blank', 'noopener');
        if (!win) pyshareNotify('Could not start the download. Get it from github.com/pattanayakpratik/PyShare/releases', 'warning');
    } finally {
        desktopDownloadBusy = false;
    }
}

function escapeUpdateText(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function ensureUpdateModal(data) {
    let modal = document.getElementById('updateModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'updateModal';
        modal.className = 'modal-backdrop';
        modal.dataset.backdrop = 'closeUpdateModal';
        document.body.appendChild(modal);
    }

    const currentV = escapeUpdateText(data.current_version || '');
    const latestV = escapeUpdateText(data.latest_version || data.current_version || '');
    // Only ever link to this project's GitHub releases
    const releaseUrl = escapeUpdateText(/^https:\/\/github\.com\/pattanayakpratik\/PyShare\//.test(data.release_url || '') ? data.release_url : PYSHARE_RELEASES_URL);
    const rawNotes = data.release_notes || 'A new updated version of PyShare is available for download with new features and performance enhancements.';
    // GitHub release notes are Markdown: show them as plain readable text (no ##, ** or blank lead-in)
    const notes = escapeUpdateText(String(rawNotes)
        .replace(/\r\n/g, '\n')
        .replace(/^\s*#{1,6}\s*/gm, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/^\s*[-*]\s+/gm, '• ')
        .replace(/\n{3,}/g, '\n\n')
        .trim());

    modal.innerHTML = `
        <div class="modal-box" style="max-width: 480px; text-align: left; padding: 22px;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:16px;">
                <div style="display:flex; align-items:center; gap:10px;">
                    <div style="width:38px; height:38px; border-radius:12px; background:rgba(0,240,255,0.12); border:1px solid rgba(0,240,255,0.3); display:flex; align-items:center; justify-content:center; color:var(--accent-cyan);">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    </div>
                    <div>
                        <h3 style="margin:0; font-size:18px; font-weight:700; color:var(--text-main);">New Update Available</h3>
                        <span style="font-size:12px; color:var(--accent-cyan); font-weight:600;">v${latestV} &bull; Current: v${currentV}</span>
                    </div>
                </div>
                <button data-action="closeUpdateModal" class="icon-btn" style="border:none; background:transparent; cursor:pointer;" aria-label="Close">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>

            <div style="background:var(--input-bg); border:1px solid var(--border-color); border-radius:12px; padding:12px 14px; font-size:13px; color:var(--text-sub); max-height:180px; overflow-y:auto; line-height:1.55; white-space:pre-wrap; margin-bottom:18px;">${notes}</div>

            <div style="display:flex; gap:10px; justify-content:flex-end;">
                <button type="button" class="btn-secondary" data-action="closeUpdateModal" style="padding:10px 16px; border-radius:12px; font-size:13px;">Later</button>
                <a href="${releaseUrl}" target="_blank" rel="noopener noreferrer" class="btn-primary" style="display:inline-flex; align-items:center; gap:6px; padding:10px 18px; border-radius:12px; font-size:13px; text-decoration:none; font-weight:600;" data-action="closeUpdateModal">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    <span>Download Installer</span>
                </a>
            </div>
        </div>
    `;

    modal.classList.add('open');
}

export function closeUpdateModal() {
    const modal = document.getElementById('updateModal');
    if (modal) modal.classList.remove('open');
}

export async function checkForUpdates(manual = false) {
    try {
        const resp = await fetch('/api/check_update', { cache: 'no-store' });
        const isJson = (resp.headers.get('content-type') || '').includes('application/json');
        if (!resp.ok || !isJson) {
            if (manual) pyshareNotify('Could not reach the update server', 'warning');
            return;
        }
        const data = await resp.json();
        if (data && data.has_update) {
            const badge = document.getElementById('navUpdateBadge');
            if (badge) badge.style.display = 'inline-block';
            ensureUpdateModal(data);
        } else if (manual) {
            pyshareNotify(data.current_version ? `PyShare is up to date (v${data.current_version})` : 'PyShare is up to date', 'success');
        }
    } catch (e) {
        if (manual) pyshareNotify('Network error while checking for updates', 'warning');
    }
}


registerActions({ closeUpdateModal: () => closeUpdateModal() });

// The desktop app's tray menu ("Check for Updates...") calls this from Python (backend/app_gui.py)
window.checkForUpdates = checkForUpdates;

// Background check only in the app, and only on pages whose menu offers updates
// (not on phone guests' pages, which can't update the Host's app)
setTimeout(async () => {
    if ((await pyshareMode) === 'app' && document.getElementById('navUpdateBadge')) checkForUpdates(false);
}, 3000);
