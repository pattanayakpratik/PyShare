// Dark / light theme. Pages also set the saved theme with a tiny inline script in <head>
// (modules run after the first paint, which would flash the wrong theme).
const KEY = 'pyshare_theme';

export function applySavedTheme() {
    let theme = null;
    try {
        theme = new URLSearchParams(location.search).get('theme');
        if (theme === 'light' || theme === 'dark') localStorage.setItem(KEY, theme);
        else theme = localStorage.getItem(KEY);
    } catch (e) {}
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
}

export function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(KEY, next); } catch (e) {}
}
