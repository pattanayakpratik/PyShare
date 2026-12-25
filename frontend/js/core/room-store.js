// Remembers the web (P2P) room this device is in, so a refresh or coming back later doesn't need the PIN
// and the host's approval again. Only used by p2p.js.
//
// sessionStorage holds this tab's room: a refresh goes straight back in.
// localStorage holds the last room: a newly opened tab offers it as one tap ("Continue").
const KEY = 'pyshare_room';
const MAX_AGE = 12 * 60 * 60 * 1000;

function read(store) {
    try {
        const room = JSON.parse(store().getItem(KEY));
        if (room && /^\d{4}$/.test(room.pin) && (room.role === 'host' || room.role === 'guest') && Date.now() - room.ts < MAX_AGE) return room;
    } catch (e) {}
    return null;
}

// Storage can throw (blocked by the browser, or full): the room then simply isn't remembered
const tab = () => window.sessionStorage;
const device = () => window.localStorage;

/** The room this tab was in before a refresh, or null. */
export const loadTabRoom = () => read(tab);

/** The last room used on this device (any tab), or null. */
export const loadLastRoom = () => read(device);

/** Save the room. The chat and the activity stay in this tab only; they aren't left behind after the tab is closed. */
export function saveRoom(room) {
    room.ts = Date.now();
    try { tab().setItem(KEY, JSON.stringify(room)); } catch (e) {}
    try { device().setItem(KEY, JSON.stringify({ ...room, chat: undefined, activity: undefined })); } catch (e) {}
}

/** Forget the room (left on purpose, removed by the host, closed by the host). */
export function forgetRoom(room) {
    try { tab().removeItem(KEY); } catch (e) {}
    const last = loadLastRoom();
    // Another tab may have joined a different room since; keep that one
    if (last && room && (last.pin !== room.pin || last.role !== room.role)) return;
    try { device().removeItem(KEY); } catch (e) {}
}

/** Random secret/id. crypto.getRandomValues also works on http:// pages (crypto.randomUUID doesn't). */
export function randomKey() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

let release = null;

/**
 * Claim the room for this tab, so a second tab can't push the first one out of it.
 * Resolves to false when another tab has it. Without Web Locks (http:// pages) it always succeeds.
 */
export function claimRoom(room) {
    releaseRoom();
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
        const ctl = new AbortController();
        // After a refresh the old page may still hold it for a moment
        const timer = setTimeout(() => ctl.abort(), 2000);
        navigator.locks.request(`pyshare-room-${room.role}-${room.pin}`, { signal: ctl.signal }, () => {
            clearTimeout(timer);
            resolve(true);
            return new Promise((done) => { release = done; });
        }).catch(() => resolve(false));
    });
}

export function releaseRoom() {
    if (release) release();
    release = null;
}
