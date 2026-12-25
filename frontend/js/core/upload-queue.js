// Transfer queue (the floating panel with one row per file), shared by the app and the web version.
import { escapeHtml } from './html.js';

const CANCEL_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

/**
 * Inner HTML of one queue row: name, status text, progress bar and a round Cancel button.
 * ids: { status, bar, cancel } element ids. cancel: { action, data: { key: value } } for the Cancel button.
 */
export function queueItemHtml({ name, arrow = '', status = '', ids, cancel }) {
    const data = Object.entries(cancel.data || {}).map(([k, v]) => ` data-${k}="${escapeHtml(String(v))}"`).join('');
    const label = `Cancel ${name}`;
    return `
        <div class="queue-item-main">
            <div class="queue-item-top">
                <span class="queue-item-name" title="${escapeHtml(name)}">${arrow ? `<span class="queue-item-arrow" aria-hidden="true">${arrow}</span>` : ''}${escapeHtml(name)}</span>
                <span id="${escapeHtml(ids.status)}" class="queue-item-status">${escapeHtml(status)}</span>
            </div>
            <div class="queue-item-track"><div id="${escapeHtml(ids.bar)}" class="queue-item-bar"></div></div>
        </div>
        <button type="button" id="${escapeHtml(ids.cancel)}" class="queue-cancel-btn" data-action="${cancel.action}"${data} title="Cancel" aria-label="${escapeHtml(label)}">${CANCEL_SVG}</button>`;
}

/** Final look of a row: 'done' (green), 'cancelled' or 'error' (red). The Cancel button goes away. */
export function setQueueItemState(el, state, statusText) {
    if (!el) return;
    el.classList.remove('is-done', 'is-cancelled', 'is-error');
    el.classList.add(`is-${state}`);
    const btn = el.querySelector('.queue-cancel-btn');
    if (btn) btn.remove();
    const status = el.querySelector('.queue-item-status');
    if (status && statusText) status.textContent = statusText;
}

/** Show "Cancel all" in the queue header only while something can still be cancelled. */
export function setCancelAllVisible(visible) {
    const btn = document.getElementById('queueCancelAllBtn');
    if (btn) btn.hidden = !visible;
}

// The panel never covers the page for good: the page keeps that much free space at the bottom (--queue-space,
// see styles.css), and dialogs and the chat open above it.
let queueSizeWatcher = null;
function updateQueueSpace() {
    const queue = document.getElementById('floatingQueue');
    const box = queue && queue.style.display !== 'none' ? queue.getBoundingClientRect() : null;
    const space = box && box.height ? Math.ceil(queue.offsetHeight + parseFloat(getComputedStyle(queue).bottom || 0) + 12) : 0;
    document.documentElement.style.setProperty('--queue-space', space + 'px');
}

/** Show the queue. It starts as the small bar (progress, time left, Cancel all), so it doesn't pop up over the page. */
export function showQueue() {
    const queue = document.getElementById('floatingQueue');
    if (!queue) return;
    if (!queue.style.display || queue.style.display === 'none') {
        queue.style.display = 'flex';
        toggleUploadQueue(null, false);
    }
    if (!queueSizeWatcher && window.ResizeObserver) {
        queueSizeWatcher = new ResizeObserver(updateQueueSpace);
        queueSizeWatcher.observe(queue);
    }
    updateQueueSpace();
}

export function hideQueue() {
    const queue = document.getElementById('floatingQueue');
    if (queue) queue.style.display = 'none';
    updateQueueSpace();
}

// "Minimize" folds the queue into a small bar that keeps showing status, overall progress and
// speed; tapping the bar opens it again. (It used to hide the queue with no way to bring it back.)
export function toggleUploadQueue(event, expand) {
    if (event) event.stopPropagation();
    const queue = document.getElementById('floatingQueue');
    if (!queue) return;
    const minimized = expand === undefined ? !queue.classList.contains('minimized') : !expand;
    queue.classList.toggle('minimized', minimized);
    const btn = queue.querySelector('.floating-queue-toggle');
    if (btn) {
        btn.setAttribute('aria-expanded', String(!minimized));
        btn.title = minimized ? 'Show uploads' : 'Minimize';
        btn.setAttribute('aria-label', minimized ? 'Show upload queue' : 'Minimize upload queue');
    }
}

document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    // The arrow and Cancel buttons work by themselves (data-action)
    if (e.target.closest('.floating-queue-toggle, .queue-cancel-all-btn')) return;
    if (e.target.closest('.floating-queue.minimized')) toggleUploadQueue(null, true);
});
