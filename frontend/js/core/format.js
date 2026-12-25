// Formatting helpers shared by every page.

/** 1536 -> "1.5 KB" */
export function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(1)) + ' ' + units[i];
}

/** 75 -> "01:15", 3725 -> "1:02:05" */
export function formatEta(seconds) {
    if (!seconds || seconds <= 0 || !isFinite(seconds)) return '00:00';
    const pad = (n) => (n < 10 ? '0' : '') + n;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const CATEGORY_EXTENSIONS = {
    image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'heif'],
    video: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'wmv', 'm4v'],
    audio: ['mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a', 'wma'],
    document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'csv'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'],
    code: ['html', 'css', 'js', 'json', 'py', 'ts', 'jsx', 'tsx', 'cpp', 'c', 'java', 'go', 'rs', 'sh', 'md'],
};

/** "JPG" / ".jpg" -> "image"; unknown -> "other" */
export function getCategory(ext) {
    const clean = String(ext || '').toLowerCase().replace(/^\./, '');
    for (const [category, list] of Object.entries(CATEGORY_EXTENSIONS)) {
        if (list.includes(clean)) return category;
    }
    return 'other';
}

/** When a file was added: "just now", "5 min ago", "3 h ago", "Yesterday", "12 Nov" */
export function formatRelativeTime(unixSeconds) {
    if (!unixSeconds) return '';
    const diff = Math.max(0, Date.now() / 1000 - unixSeconds);
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
    if (diff < 172800) return 'Yesterday';
    return new Date(unixSeconds * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
