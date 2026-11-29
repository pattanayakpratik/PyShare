// Safe text for HTML templates.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape any value for use in HTML text or a quoted attribute. */
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/**
 * Legacy: embed a value as a JavaScript string argument inside an inline on*="..." attribute.
 * Pages moved to data-action (see actions.js) don't need this; it stays for pages not yet converted.
 */
export function jsArg(value) {
    return escapeHtml(JSON.stringify(value == null ? '' : String(value)));
}
