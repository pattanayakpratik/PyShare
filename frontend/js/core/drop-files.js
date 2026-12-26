// Dropping files or folders anywhere on the page, shared by the app (scripts.js) and the web version (p2p.js).

/** Every file in a drop, including the ones inside dropped folders (webkitRelativePath says where they were). */
export async function extractFiles(dataTransfer) {
    if (!dataTransfer) return [];
    const items = dataTransfer.items;
    if (!items || !items.length) return Array.from(dataTransfer.files || []);

    const files = [];
    async function walk(entry, path = '') {
        if (entry.isFile) {
            return new Promise((resolve) => {
                entry.file((file) => {
                    if (path) {
                        try { Object.defineProperty(file, 'webkitRelativePath', { value: path + file.name, writable: false }); } catch (e) {}
                    }
                    files.push(file);
                    resolve();
                }, () => resolve());
            });
        }
        if (!entry.isDirectory) return;
        const reader = entry.createReader();
        for (;;) {   // a folder is handed over in batches
            const entries = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
            if (!entries.length) return;
            for (const child of entries) await walk(child, path + entry.name + '/');
        }
    }

    const walks = [];
    for (const item of Array.from(items)) {
        const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
        if (entry) {
            walks.push(walk(entry));
            continue;
        }
        const file = item.getAsFile ? item.getAsFile() : null;
        if (file) files.push(file);
    }
    await Promise.all(walks);
    return files.length ? files : Array.from(dataTransfer.files || []);
}

/**
 * Accept drops on the whole page, with a full-window note saying what will happen.
 * target() returns { zone, title, text } (zone: the drop zone to highlight), or null when a drop does nothing.
 * takeOver(e) may handle a drop itself (return true): its files are then not read.
 */
export function watchFileDrops({ target, onFiles, takeOver }) {
    let overlay = null;
    let zone = null;
    let depth = 0;
    const isFileDrag = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));

    const show = ({ zone: dropZone, title, text }) => {
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.className = 'page-drop-overlay';
            overlay.innerHTML = `<div class="page-drop-card">
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <strong></strong>
                <span></span>
            </div>`;
            document.body.appendChild(overlay);
        }
        overlay.querySelector('strong').textContent = title;
        overlay.querySelector('span').textContent = text;
        overlay.classList.add('visible');
        zone = dropZone;
        if (zone) zone.classList.add('dragover');
    };
    const hide = () => {
        depth = 0;
        if (overlay) overlay.classList.remove('visible');
        if (zone) zone.classList.remove('dragover');
    };

    window.addEventListener('dragenter', (e) => {
        const info = isFileDrag(e) ? target() : null;
        if (!info) return;
        e.preventDefault();
        depth++;
        show(info);
    }, false);
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('dragleave', (e) => {
        if (!isFileDrag(e)) return;
        depth = Math.max(0, depth - 1);
        if (depth === 0) hide();
    }, false);
    window.addEventListener('drop', async (e) => {
        e.preventDefault();   // never let the browser open the file instead of the page
        hide();
        if (!isFileDrag(e) || !target() || takeOver?.(e)) return;
        const files = await extractFiles(e.dataTransfer);
        if (files.length) onFiles(files, e);
    }, false);
}
