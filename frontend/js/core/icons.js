// SVG icons used in toasts and file lists.

const svg = (body, { size = 15, stroke = 'var(--accent-cyan)', width = 2 } = {}) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">${body}</svg>`;

const TOAST_ICONS = {
    success: svg('<polyline points="20 6 9 17 4 12"/>', { stroke: '#10b981', width: 2.5 }),
    error: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', { stroke: '#ef4444', width: 2.5 }),
    warning: svg('<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>', { stroke: '#f59e0b', width: 2.5 }),
    copy: svg('<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    chat: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
    trash: svg('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>', { stroke: '#ef4444', width: 2.5 }),
    bell: svg('<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>'),
    edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
    lock: svg('<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    globe: svg('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
    home: svg('<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>'),
    download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
    key: svg('<path d="M21 2l-2 2m-1.5 1.5L14 9l-3-3-9 9v4h4l9-9 3.5 3.5 2-2"/>'),
    info: svg('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>', { width: 2.5 }),
};

// Older call sites pass synonyms or emoji; map them onto the icons above
const TOAST_ALIASES = {
    check: 'success', '✅': 'success', '✓': 'success', '🎉': 'success',
    danger: 'error', cross: 'error', '❌': 'error', '⛔': 'error',
    alert: 'warning', '⚠️': 'warning', '⚠': 'warning',
    clipboard: 'copy', '📋': 'copy',
    message: 'chat', '💬': 'chat',
    delete: 'trash', '🗑️': 'trash', '🗑': 'trash',
    knock: 'bell', '🔔': 'bell',
    rename: 'edit', '✏️': 'edit', '✏': 'edit',
    revoked: 'lock', '🔒': 'lock',
    internet: 'globe', '🌐': 'globe',
    local: 'home', '🏠': 'home',
    save: 'download', '💾': 'download', '📥': 'download', '🚀': 'download',
    pin: 'key', '🔑': 'key',
};

/** Icon for a toast: a name ("success", "warning", ...), an alias/emoji, or a ready-made <svg>. */
export function toastIcon(icon) {
    if (!icon) return '';
    if (typeof icon === 'string' && icon.trim().startsWith('<svg')) return icon;
    const key = String(icon).trim().toLowerCase();
    return TOAST_ICONS[key] || TOAST_ICONS[TOAST_ALIASES[key]] || TOAST_ICONS[TOAST_ALIASES[String(icon).trim()]] || TOAST_ICONS.info;
}

const FILE_ICONS = {
    image: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
    video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>',
    audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    document: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
    archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
    code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    other: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>',
};

/** Icon for a file category from getCategory() in format.js */
export function getSmartIcon(category) {
    const body = FILE_ICONS[category] || FILE_ICONS.other;
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}
