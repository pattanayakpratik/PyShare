// Event delegation: markup names what should happen with data attributes, instead of inline on*="..." code.
// Values travel as plain attributes, so nothing from a file name or another device is ever run as JavaScript.
//
//   data-action="name"   click            -> handler(element, event)
//   data-change="name"   change (inputs)  -> handler(element, event)
//   data-input="name"    input (as you type, e.g. a search box) -> handler(element, event)
//   data-submit="name"   form submit      -> handler(element, event); the page doesn't reload
//   data-backdrop="name" click on the element itself (not its children), e.g. close a modal
//   data-keep-focus      tapping it doesn't take focus away (keeps the phone keyboard open)
//
// Handlers read any extra values from the element's own data-* attributes (element.dataset).

const handlers = Object.create(null);

export function registerActions(map) {
    Object.assign(handlers, map);
}

function run(name, element, event) {
    const handler = handlers[name];
    if (typeof handler === 'function') handler(element, event);
    else console.warn(`[PyShare] No handler registered for "${name}"`);
}

document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.dataset.backdrop) run(target.dataset.backdrop, target, event);
    const element = target.closest('[data-action]');
    if (element && !element.disabled) run(element.dataset.action, element, event);
});

document.addEventListener('change', (event) => {
    const element = event.target instanceof Element ? event.target.closest('[data-change]') : null;
    if (element) run(element.dataset.change, element, event);
});

document.addEventListener('input', (event) => {
    const element = event.target instanceof Element ? event.target.closest('[data-input]') : null;
    if (element) run(element.dataset.input, element, event);
});

document.addEventListener('submit', (event) => {
    const element = event.target instanceof Element ? event.target.closest('[data-submit]') : null;
    if (!element) return;
    event.preventDefault();
    run(element.dataset.submit, element, event);
});

// Clickable non-buttons (cards, drop zones) marked role="button": Enter / Space activate them like a button
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const element = event.target instanceof Element ? event.target : null;
    if (!element || !element.matches('[data-action][role="button"]')) return;
    event.preventDefault();
    run(element.dataset.action, element, event);
});

for (const type of ['pointerdown', 'mousedown']) {
    document.addEventListener(type, (event) => {
        if (event.target instanceof Element && event.target.closest('[data-keep-focus]')) event.preventDefault();
    });
}
