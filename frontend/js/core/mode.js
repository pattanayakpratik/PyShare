// --- ONE SWITCH: app or web ---
// The desktop app's pages are served by the PyShare server on the PC; the hosted web version (P2P page +
// guide) has no server behind it. Anything that differs between the two asks this, in one place.
// Markup can use data-pyshare-only="app" / "web" to show an element in one mode only (see styles.css).
export const pyshareMode = (async () => {
    let mode = 'web';
    try {
        const res = await fetch('/api/info', { cache: 'no-store' });
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) mode = 'app';
    } catch (e) {}
    document.documentElement.dataset.pyshareMode = mode;
    return mode;
})();
