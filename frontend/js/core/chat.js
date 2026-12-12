// Quick Chat pieces shared by the app (scripts.js) and the web version (p2p.js): one look, one behaviour.
import { escapeHtml } from './html.js';
import { showToast } from './toast.js';

// Copy text from a click/tap. navigator.clipboard only exists on secure origins (https or
// localhost); phones open PyShare at http://192.168.x.x, where it is undefined, so fall back to
// the textarea + execCommand('copy') path, which works there during a user gesture.
// Resolves to true when the text was copied.
export function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(() => true, () => legacyCopyText(text));
    }
    return Promise.resolve(legacyCopyText(text));
}

function legacyCopyText(text) {
    const active = document.activeElement;
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');          // no on-screen keyboard on phones
        ta.style.cssText = 'position:fixed; top:-1000px; left:0; opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch (e) {
        return false;
    } finally {
        if (active && active.focus) { try { active.focus({ preventScroll: true }); } catch (e) {} }
    }
}

/** Message text as HTML: escaped, with http(s) links made clickable. */
export function formatChatText(text) {
    if (!text) return '';
    return escapeHtml(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="chat-link">$1</a>');
}

export const CHAT_COPY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
export const CHAT_CHECK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

/** The Copy button beside a message: copies, then shows a check mark for a moment. */
export function copyChatMessage(btn, text) {
    if (!text) return;
    copyToClipboard(text).then((ok) => {
        if (!ok) {
            showToast('Could not copy. Long-press the message to copy it.', 'error');
            return;
        }
        showToast('Copied to clipboard!', 'copy');
        if (btn) {
            btn.innerHTML = CHAT_CHECK_SVG;
            btn.classList.add('copied');
            setTimeout(() => { btn.innerHTML = CHAT_COPY_SVG; btn.classList.remove('copied'); }, 1500);
        }
    });
}

/**
 * One chat message row. role: 'self' (this device), 'host' or 'peer'. attachmentHtml must already be safe
 * HTML. The Copy button uses data-action="copyChatMessage" (register it with copyChatMessage above).
 */
export function chatMessageHtml({ text, sender, timeText, role, attachmentHtml = '' }) {
    // Keep bubble markup free of template whitespace: .chat-text uses white-space: pre-wrap
    const bubble = `<div class="chat-bubble">${text ? `<div class="chat-text">${formatChatText(text)}</div>` : ''}${attachmentHtml}</div>`;
    const copyBtn = text
        ? `<button type="button" class="chat-copy-btn" data-action="copyChatMessage" data-text="${escapeHtml(text)}" title="Copy text" aria-label="Copy message">${CHAT_COPY_SVG}</button>`
        : '';
    return `
                    <div class="chat-msg-row ${role}">
                        <div class="chat-msg-header"><span class="chat-sender-name">${escapeHtml(sender)}</span><span class="chat-msg-time">${escapeHtml(timeText)}</span></div>
                        <div class="chat-msg-body">${bubble}${copyBtn}</div>
                    </div>`;
}
