// PyShare toast notifications: at most 3 on screen, the same message not repeated within 2.5 s.
import { escapeHtml } from './html.js';
import { toastIcon } from './icons.js';

const DUPLICATE_WINDOW_MS = 2500;
const VISIBLE_MS = 2800;
const MAX_VISIBLE = 3;
const recent = new Map();   // message -> last shown (ms)

export function showToast(message, icon = 'info') {
    if (!message) return;
    const now = Date.now();
    const last = recent.get(message);
    if (last && now - last < DUPLICATE_WINDOW_MS) return;
    recent.set(message, now);
    if (recent.size > 25) {
        recent.forEach((ts, msg) => { if (now - ts > 10000) recent.delete(msg); });
    }

    let container = document.getElementById('toastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }
    while (container.children.length >= MAX_VISIBLE) container.removeChild(container.firstChild);

    const toast = document.createElement('div');
    toast.className = 'toast-pill';
    toast.innerHTML = `<span style="display:inline-flex; align-items:center;">${toastIcon(icon)}</span> <span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.transition = 'all 0.3s ease';
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        setTimeout(() => toast.remove(), 300);
    }, VISIBLE_MS);
}

// Plain (non-module) scripts such as feedback.js call the global showToast
window.showToast = showToast;
