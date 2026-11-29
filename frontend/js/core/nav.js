// Navbar menu: open/close, close on an outside click or Escape.

export function toggleNavMenu(e) {
    if (e) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    const menu = document.getElementById('navDropdownMenu');
    if (!menu) return;
    menu.classList.toggle('open');
}

export function closeNavMenu() {
    const menu = document.getElementById('navDropdownMenu');
    if (menu) menu.classList.remove('open');
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('navDropdownMenu');
    const btn = document.getElementById('navMenuBtn');
    if (menu && menu.classList.contains('open')) {
        if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
            menu.classList.remove('open');
        }
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeNavMenu();
    }
});
