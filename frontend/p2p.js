/* ==========================================================================
   PyShare - WebRTC Peer-to-Peer Transfer Engine
   Direct Device-to-Device • Zero App Install • Works across any browser
   ========================================================================== */

import { escapeHtml } from './js/core/html.js';
import { formatSize, formatEta, formatRelativeTime, getCategory } from './js/core/format.js';
import { getSmartIcon } from './js/core/icons.js';
import { showToast } from './js/core/toast.js';
import { applySavedTheme } from './js/core/theme.js';
import { registerActions } from './js/core/actions.js';
import { watchFileDrops } from './js/core/drop-files.js';
import { makeZip } from './js/core/zip.js';
import { copyToClipboard, copyChatMessage, chatMessageHtml } from './js/core/chat.js';
import { queueItemHtml, setQueueItemState, setCancelAllVisible, showQueue, hideQueue } from './js/core/upload-queue.js';
import { loadTabRoom, loadLastRoom, saveRoom, forgetRoom, randomKey, claimRoom, releaseRoom } from './js/core/room-store.js';
import { showPyShareConfirm, showPySharePrompt, closeNavMenu } from './js/core/shell.js';

applySavedTheme();

const CHUNK_SIZE = 60 * 1024; // 60KB chunk slice for optimal WebRTC throughput
let peer = null;
let activeConnections = [];
let currentPin = "";
let isHost = false;

let sharedFilesList = [];
let receivedFilesList = [];
let activeTransfers = {}; // fileId -> state
let activeFileStreams = {}; // fileId -> FileSystemWritableFileStream
let peerCatalogFiles = [];
let pendingFileRequests = new Set(); // fileId Set to prevent duplicate requests
let cancelledIncoming = new Set(); // ids this device cancelled: their late data is ignored

// --- PEERJS WEBRTC P2P MANAGER ---
// Robust ICE configuration including STUN & free public TURN relays for symmetric NAT / CGNAT mobile data traversal
function getIceServers() {
    const defaultServers = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:global.stun.twilio.com:3478' },
        // Public OpenRelay TURN fallback for Carrier-Grade NAT (CGNAT) traversal
        {
            urls: 'turn:openrelay.metered.ca:80',
            username: 'openrelay',
            credential: 'openrelay'
        },
        {
            urls: 'turn:openrelay.metered.ca:443',
            username: 'openrelay',
            credential: 'openrelay'
        },
        {
            urls: 'turn:openrelay.metered.ca:443?transport=tcp',
            username: 'openrelay',
            credential: 'openrelay'
        }
    ];

    try {
        const custom = localStorage.getItem('pyshare_custom_ice');
        if (custom) {
            const parsed = JSON.parse(custom);
            if (Array.isArray(parsed) && parsed.length > 0) {
                return [...parsed, ...defaultServers];
            }
        }
    } catch (e) {}

    return defaultServers;
}

const PEER_CONFIG = {
    debug: 1,
    config: {
        iceServers: getIceServers()
    }
};

window.getIceServers = getIceServers;
window.setCustomIceServers = function(servers) {
    try {
        if (Array.isArray(servers)) {
            localStorage.setItem('pyshare_custom_ice', JSON.stringify(servers));
            PEER_CONFIG.config.iceServers = getIceServers();
            return true;
        }
    } catch (e) {}
    return false;
};

// --- THE ROOM THIS DEVICE IS IN ---
// Kept by js/core/room-store.js so a refresh, a lost connection or coming back later needs no PIN and no new
// approval. The host hands every device it accepts an id (rid) and two secrets. To get back in, the device
// sends the id, the host proves itself with hostKey, then the device proves itself with guestKey: a stranger
// who takes over a 4-digit PIN can play neither side.
//   host:  { role: 'host',  pin, token, devices: [{ rid, hostKey, guestKey, name, kind }], ownIds, chat, activity }
//   guest: { role: 'guest', pin, rid, hostKey, guestKey, hostName, ownIds, chat }
const PROTOCOL = 2;          // sent as v: this version can reconnect, confirms chat messages, sends pings
const MAX_DEVICES = 20;
let room = null;

function persistRoom() {
    if (!room) return;
    room.chat = chatMessages;
    // Added to, not replaced: in a reopened tab the chat is empty until the host sends it again
    room.ownIds = [...new Set([...(room.ownIds || []), ...chatMessages.filter(m => m.own).map(m => m.id)])].slice(-60);
    saveRoom(room);
}

function showScreen(id) {
    const hosting = id === 'screenHost';
    // The host screen's columns are laid out by the page's own grid, exactly as in the app (host_styles.css)
    document.documentElement.classList.toggle('host-studio', hosting);
    ['screenLanding', 'screenHost', 'screenKeypad', 'screenClient'].forEach(s => {
        document.getElementById(s).style.display = s !== id ? 'none' : hosting ? 'contents' : 'flex';
    });
    // One chat, shown where the app has it: in the Chat tab for the host, in the chat sheet for a guest
    const chatHome = hosting ? document.getElementById('hubClipPane') : document.querySelector('#clipboardModal .chat-modal-body');
    chatHome.append(document.getElementById('clipboardChatList'), document.getElementById('chatComposer'));
}

// Start as Mobile Host
function startHostMode() {
    const fresh = { role: 'host', pin: Math.floor(1000 + Math.random() * 9000).toString(), token: randomKey(), devices: [] };
    claimRoom(fresh);
    openHostRoom(fresh, false);
}

function openHostRoom(saved, resumed) {
    isHost = true;
    room = saved;
    room.devices = room.devices || [];
    currentPin = room.pin;

    showScreen('screenHost');
    switchHubTab('log');
    resetChat(resumed ? room.chat : null);
    renderHostSharedFilesUI();
    renderReceivedFilesUI();
    setRoomEntriesVisible(true);
    document.getElementById('hostPinDisplay').innerText = currentPin;
    generateHostQR(currentPin);
    openHostPeer(resumed);
    renderDevices();
    logActivity(resumed ? 'Room reopened' : `Room opened with PIN ${currentPin}`);   // also saves the room
}

// Register the room with the connection service, and stay registered: without that nobody can join or come back.
let brokerTimer = null;
let brokerRetries = 0;

function openHostPeer(resumed, idTries = 0) {
    const thisRoom = room;
    let thisPeer;
    let opened = false;
    try {
        // The same token lets this device take its own PIN back right after a refresh
        thisPeer = peer = new Peer('pyshare-v4-' + room.pin, { ...PEER_CONFIG, token: room.token });
    } catch (e) {
        showToast('WebRTC initialization failed', 'error');
        return;
    }
    const current = () => peer === thisPeer && room === thisRoom;

    thisPeer.on('open', () => {
        if (!current()) return;
        brokerRetries = 0;
        updateHostStatus();
        if (opened) return;   // only re-registered after a short drop
        opened = true;
        if (!resumed) {
            showToast(`Room PIN created: ${currentPin}`, 'key');
        } else if (room.sharedCount) {
            showToast('Your room is open again. Add your shared files once more: browsers drop them on a refresh.', 'info');
        } else {
            showToast('Your room is open again', 'success');
        }
    });

    thisPeer.on('connection', (conn) => {
        if (current()) setupConnectionHandlers(conn);
    });

    thisPeer.on('disconnected', () => { if (current()) reconnectBroker(thisPeer); });

    thisPeer.on('error', (err) => {
        if (!current()) return;
        const type = err && err.type;
        if (type === 'unavailable-id') {
            if (opened) return reconnectBroker(thisPeer);
            if (resumed && idTries < 4) {   // the service may hold the PIN for a moment after a lost connection
                setTimeout(() => { if (current()) openHostPeer(true, idTries + 1); }, 2500);
                return;
            }
            // PIN collision: use a new one
            if (resumed) showToast('Your old PIN is in use by someone else, so here is a new one', 'warning');
            forgetRoom(room);
            startHostMode();
        } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(type)) {
            reconnectBroker(thisPeer);
        } else {
            showToast(`P2P notice: ${type}`, 'warning');
        }
    });
}

function reconnectBroker(p, now = false) {
    clearTimeout(brokerTimer);
    if (peer !== p) return;
    updateHostStatus();
    brokerTimer = setTimeout(() => {
        if (peer !== p) return;
        brokerRetries++;   // counted here: PeerJS reports one drop as two events
        if (p.destroyed) openHostPeer(true);
        else if (p.disconnected) { try { p.reconnect(); } catch (e) { reconnectBroker(p); } }
    }, now ? 0 : Math.min(1000 * 2 ** brokerRetries, 15000));
}

function updateHostStatus() {
    const live = activeConnections.filter(c => c._approved);
    if (live.length) updateConnectionStatus(live.length === 1 ? `Connected to ${live[0]._peerName || 'device'}` : `${live.length} devices connected`, 'green');
    else if (peer && peer.disconnected) updateConnectionStatus('No internet connection. Reconnecting…', 'yellow');
    else updateConnectionStatus('Ready. Waiting for a device to connect', 'blue');
}

// PyShare-styled QR as inline SVG, the same look as the Host screen QR the server draws
// (backend/main.py build_qr_svg): rounded modules and finder eyes in the brand gradient, app icon in the centre.
function buildBrandQrSvg(model, logoSrc) {
    const n = model.getModuleCount();
    const quiet = 2;
    const size = n + 2 * quiet;
    const fmt = (v) => +v.toFixed(3);
    // From version 7 an alignment pattern sits in the middle of the code, so leave the centre alone
    const version = (n - 17) / 4;
    const plate = (logoSrc && version <= 6) ? (Math.max(5, Math.round(n * 0.24)) | 1) : 0;
    const p0 = (n - plate) / 2;
    const inEye = (r, c) => (r < 7 || r >= n - 7) && (c < 7 || c >= n - 7) && !(r >= n - 7 && c >= n - 7);
    const underLogo = (r, c) => plate && r >= p0 && r < p0 + plate && c >= p0 && c < p0 + plate;
    const rrect = (x, y, w, h, rad) => `M${fmt(x + rad)} ${y}h${fmt(w - 2 * rad)}a${rad} ${rad} 0 0 1 ${rad} ${rad}v${fmt(h - 2 * rad)}`
        + `a${rad} ${rad} 0 0 1 ${-rad} ${rad}h${fmt(2 * rad - w)}a${rad} ${rad} 0 0 1 ${-rad} ${-rad}`
        + `v${fmt(2 * rad - h)}a${rad} ${rad} 0 0 1 ${rad} ${-rad}z`;

    let dots = '';
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (model.isDark(r, c) && !inEye(r, c) && !underLogo(r, c)) {
                dots += `M${fmt(c + quiet + 0.35)} ${fmt(r + quiet + 0.35)}h.3v.3h-.3z`;
            }
        }
    }
    const eyes = [[quiet, quiet], [quiet + n - 7, quiet], [quiet, quiet + n - 7]]
        // Keep the frame corners nearly square (scanners find the code by them); round only the centre
        .map(([x, y]) => rrect(x, y, 7, 7, 0.5) + rrect(x + 1, y + 1, 5, 5, 0.3) + rrect(x + 2, y + 2, 3, 3, 0.8))
        .join('');
    const logo = plate
        ? `<image href="${logoSrc}" x="${fmt(p0 + quiet + 0.5)}" y="${fmt(p0 + quiet + 0.5)}" width="${plate - 1}" height="${plate - 1}"/>`
        : '';
    return `<svg class="brand-qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="170" height="170" role="img" aria-label="QR code to join this room">`
        + `<defs><linearGradient id="pyshareQrGradient" x1="0" y1="0" x2="${size}" y2="${size}" gradientUnits="userSpaceOnUse">`
        + `<stop offset="0" stop-color="#0369a1"/><stop offset=".5" stop-color="#1d4ed8"/><stop offset="1" stop-color="#6d28d9"/></linearGradient></defs>`
        + `<rect width="${size}" height="${size}" fill="#fff"/>`
        + `<path fill="url(#pyshareQrGradient)" stroke="url(#pyshareQrGradient)" stroke-width=".6" stroke-linejoin="round" d="${dots}"/>`
        + `<path fill="url(#pyshareQrGradient)" fill-rule="evenodd" d="${eyes}"/>`
        + `${logo}</svg>`;
}

// Generate QR Code on Screen
function generateHostQR(pin) {
    const qrContainer = document.getElementById('qrcodeContainer');
    if (!qrContainer) return;
    qrContainer.innerHTML = '';

    const shareUrl = window.location.origin + window.location.pathname + '?room=' + pin;
    
    // Check if QRCode library loaded
    if (window.QRCode) {
        const scratch = document.createElement('div');
        const qr = new QRCode(scratch, {
            text: shareUrl,
            width: 170,
            height: 170,
            colorDark: "#000000",
            colorLight: "#ffffff",
            correctLevel: QRCode.CorrectLevel.H
        });
        const model = qr && qr._oQRCode;
        if (model && typeof model.isDark === 'function' && typeof model.getModuleCount === 'function') {
            qrContainer.innerHTML = buildBrandQrSvg(model, 'app_icon.png');
        } else {
            qrContainer.append(...scratch.childNodes);   // plain QR if the library internals ever change
        }
    } else {
        qrContainer.innerHTML = `<a href="${shareUrl}" target="_blank" style="font-size:12px;color:var(--accent-blue);word-break:break-all;">${shareUrl}</a>`;
    }

}

// Copy Share Link
function copyShareLink() {
    const url = window.location.origin + window.location.pathname + '?room=' + currentPin;
    copyToClipboard(url).then((ok) => {
        if (ok) showToast('Share link copied to clipboard!', 'copy');
        else showToast('Could not copy. Share the room PIN instead.', 'error');
    });
}

// Start as Mobile Client (Join Mode)
function startJoinMode(roomPin = null) {
    isHost = false;
    document.getElementById('screenLanding').style.display = 'none';

    if (roomPin && roomPin.length === 4) {
        connectToHost(roomPin);
    } else {
        document.getElementById('screenKeypad').style.display = 'flex';
    }
}

// Connect to Host Peer via PIN
function connectToHost(pin) {
    showScreen('screenClient');
    updateClientStatus('Connecting to peer...', 'yellow');
    joinPin = pin;
    // This device was in this room before: the host can let it in without asking again
    const last = loadLastRoom();
    room = last && last.role === 'guest' && last.pin === pin && last.rid ? last : null;
    stopRejoin();
    resetChat();
    setRoomEntriesVisible(true);
    showJoinState('connecting');
    dialHost(15000);
}

function dialHost(timeoutMs) {
    const failed = (detail) => {
        if (rejoin) return rejoinFailed();
        updateClientStatus('Connection failed. Check PIN.', 'red');
        leaveRoom();
        showJoinState('failed', detail);
    };
    try {
        const thisPeer = new Peer(PEER_CONFIG);
        peer = thisPeer;

        thisPeer.on('open', () => {
            if (peer !== thisPeer || joinConn) return;   // left or retried meanwhile
            const conn = thisPeer.connect('pyshare-v4-' + joinPin, {
                reliable: true
            });
            joinConn = conn;
            setupConnectionHandlers(conn);
        });

        thisPeer.on('error', (err) => {
            if (peer !== thisPeer) return;
            // Once the two devices are linked directly, the connection service is no longer needed:
            // losing it must not end a working connection
            if (joinConn && joinConn.open) return;
            failed(joinErrorText(err));
        });

        // No answer at all (e.g. the room's device is offline): don't spin forever
        joinTimers.push(setTimeout(() => {
            if (peer !== thisPeer || (joinConn && joinConn.open)) return;
            failed(`No answer from room ${joinPin}. Check the PIN, and that the host still has the room open.`);
        }, timeoutMs));
    } catch (e) {
        stopRejoin();
        showJoinState('failed', "This browser can't make direct connections. Try Chrome, Edge or Safari.");
    }
}

// --- COMING BACK INTO A ROOM (guest): after a refresh, a lost connection, or a phone that slept ---
const REJOIN_FOR = 3 * 60 * 1000;
let rejoin = null;   // { tries, until, timer } while trying to get back in

function stopRejoin() {
    if (rejoin) clearTimeout(rejoin.timer);
    rejoin = null;
}

function startRejoin(showCard) {
    stopRejoin();
    rejoin = { tries: 0, until: Date.now() + REJOIN_FOR, timer: null };
    joinPin = room.pin;
    updateClientStatus(`Reconnecting to ${room.hostName || 'the host'}…`, 'yellow');
    if (showCard) showJoinState('reconnecting');
    tryRejoin();
}

function tryRejoin() {
    clearTimeout(rejoin.timer);
    rejoin.timer = null;
    leaveRoom();
    dialHost(8000);
}

function rejoinFailed() {
    leaveRoom();
    if (Date.now() > rejoin.until) {
        stopRejoin();
        updateClientStatus('Disconnected from Host', 'red');
        showJoinState('disconnected', 'The host is not answering. It may be closed or offline.');
        return;
    }
    if (joinState === 'reconnecting' && rejoin.tries >= 1) showJoinState('reconnecting', 'The host is not online right now. Trying again…');
    rejoin.timer = setTimeout(tryRejoin, Math.min(700 * 1.6 ** rejoin.tries++, 6000));
}

// Reopen a saved room: straight away after a refresh, or from the "Continue" card on the start screen
async function resumeRoom(saved) {
    if (!(await claimRoom(saved))) {
        showToast('This room is already open in another tab', 'warning');
        return;
    }
    if (saved.role === 'host') {
        openHostRoom(saved, true);
        return;
    }
    isHost = false;
    room = saved;
    showScreen('screenClient');
    resetChat(room.chat);
    setRoomEntriesVisible(true);
    startRejoin(true);
}

// The page is visible or online again: don't wait for the next retry
function wakeConnection() {
    if (!room || document.visibilityState === 'hidden') return;
    if (isHost) {
        if (peer && peer.disconnected) reconnectBroker(peer, true);
    } else if (rejoin) {
        rejoin.until = Date.now() + REJOIN_FOR;
        if (rejoin.timer) tryRejoin();
    } else if (room.rid && joinState === 'disconnected') {
        startRejoin(true);
    }
}
document.addEventListener('visibilitychange', wakeConnection);
window.addEventListener('online', wakeConnection);

// Leaving on purpose: forget the room, so it isn't reopened on the next visit
function quitRoom() {
    stopRejoin();
    leaveRoom();
    if (room) forgetRoom(room);
    room = null;
    releaseRoom();
    history.replaceState(null, '', location.pathname);   // an old ?room= link must not rejoin on a refresh
}

let leavingOnPurpose = false;
async function confirmLeaveRoom() {
    const sure = await showPyShareConfirm(isHost
        ? { title: 'Close this room?', message: 'Every device is disconnected and this PIN stops working.', confirmText: 'Close Room', cancelText: 'Stay', isDanger: true }
        : { title: 'Leave this room?', message: 'To come back you need the PIN again.', confirmText: 'Leave Room', cancelText: 'Stay', isDanger: true });
    if (!sure) return;
    leavingOnPurpose = true;
    activeConnections.forEach(c => { try { c.send({ type: isHost ? 'room_closed' : 'left' }); } catch (e) {} });
    const left = room;
    room = null;             // nothing may save it again
    if (left) forgetRoom(left);
    setTimeout(() => location.replace(location.pathname), 300);   // let the message go out first
}

// A refresh in the middle of a transfer loses it: ask first
window.addEventListener('beforeunload', (e) => {
    if (leavingOnPurpose || !document.querySelector('#queueItemsList .queue-cancel-btn')) return;
    e.preventDefault();
    e.returnValue = '';
});

// --- KEEPING THE CONNECTION HONEST ---
// A phone that sleeps or changes network leaves a connection that looks open but delivers nothing.
// Both sides ping; when nothing at all has arrived for a while the connection is closed, and the guest reconnects.
const PING_EVERY = 4000;
const DEAD_AFTER = 16000;
let lastPingTick = Date.now();
let lastRoomSave = Date.now();

setInterval(() => {
    const now = Date.now();
    const slept = now - lastPingTick > 3 * PING_EVERY;   // this page was paused: give the other side a chance to answer
    lastPingTick = now;
    activeConnections.slice().forEach(c => {
        if (!(c._v >= 2)) return;
        if (slept) c._lastRx = Math.max(c._lastRx, now - DEAD_AFTER / 2);
        if (now - c._lastRx > DEAD_AFTER) {
            try { c.close(); } catch (e) {}
            return;
        }
        try { c.send({ type: 'ping' }); } catch (e) {}
    });
    if (room && activeConnections.length && now - lastRoomSave > 60000) {
        lastRoomSave = now;
        persistRoom();   // keeps the saved room from expiring while it's in use
    }
}, PING_EVERY);

// --- DEVICES IN THE ROOM ---
const DEVICE_ICONS = {
    phone: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
    pc: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
};

const connOf = (rid) => activeConnections.find(c => c._rid === rid && c._approved);

// Host: everyone it accepted, whether or not they're online right now
function hostDevices() {
    const known = ((room && room.devices) || []).map(d => ({ rid: d.rid, name: d.name, kind: d.kind, online: !!connOf(d.rid) }));
    // Devices on an older version can't come back by themselves, so they're listed only while connected
    const older = activeConnections.filter(c => c._approved && !known.some(d => d.rid === c._rid))
        .map(c => ({ rid: c._rid, name: c._peerName, kind: c._peerKind, online: true }));
    return [...known, ...older].sort((a, b) => b.online - a.online);
}

// Only the host sees who is in the room: guests aren't told about each other
function renderDevices() {
    const list = document.getElementById('hostDeviceList');
    if (!isHost || !list) return;
    const devices = hostDevices();
    document.getElementById('hostDeviceCount').textContent = String(devices.filter(d => d.online).length);
    if (!devices.length) {
        list.innerHTML = '<div class="hub-empty">No devices yet. Phones that scan the QR code or enter the PIN show up here.</div>';
        return;
    }
    list.innerHTML = devices.map(d => {
        const name = escapeHtml(d.name || 'Device');
        const state = d.online ? 'Connected' : 'Offline';
        return `<div class="peer-card">
                <div class="peer-info">
                    <div class="peer-icon-box">
                        ${/iPhone|iPad|Android|Phone/i.test(`${d.kind || ''} ${d.name || ''}`) ? DEVICE_ICONS.phone : DEVICE_ICONS.pc}
                        <span class="peer-status-dot ${d.online ? 'active' : 'idle'}" title="${state}"></span>
                    </div>
                    <div class="peer-details">
                        <div class="peer-title"><span class="peer-nickname" title="${name}">${name}</span></div>
                        <div class="peer-meta">${d.kind && d.kind !== d.name ? `<span>${escapeHtml(d.kind)}</span>` : ''}<span>${state}</span></div>
                    </div>
                </div>
                <button type="button" class="btn-icon btn-icon-danger btn-peer-revoke" data-action="removeDevice" data-rid="${escapeHtml(d.rid)}" title="Remove this device" aria-label="Remove ${name}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/></svg>
                </button>
            </div>`;
    }).join('');
}

// Host: what happened in this room, newest first (the app's Activity tab)
const MAX_ACTIVITY_ROWS = 60;

function logActivity(msg) {
    if (!isHost || !room) return;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    room.activity = [{ time, msg }, ...(room.activity || [])].slice(0, MAX_ACTIVITY_ROWS);
    persistRoom();
    renderActivity();
}

function renderActivity() {
    const rows = (room && room.activity) || [];
    document.getElementById('hubLogPane').innerHTML = rows.map(e => `<div class="log-entry-row"><span class="log-timestamp">${escapeHtml(e.time)}</span>`
        + `<span class="log-message" title="${escapeHtml(e.msg)}">${escapeHtml(e.msg)}</span></div>`).join('') || '<div class="hub-empty">No activity yet</div>';
}

// Host: Activity / Chat / Devices
function switchHubTab(tab) {
    for (const [name, btnId, paneId] of [['log', 'tabBtnLog', 'hubLogPane'], ['clip', 'tabBtnClip', 'hubClipPane'], ['peers', 'tabBtnPeers', 'hubPeersPane']]) {
        document.getElementById(btnId).classList.toggle('active', tab === name);
        document.getElementById(paneId).classList.toggle('active', tab === name);
    }
    if (tab !== 'clip') return;
    renderChat();   // it can only scroll to the newest message while it's visible
    // Not on phones: the keyboard would jump up and cover the messages
    if (window.matchMedia('(hover: hover)').matches) document.getElementById('clipboardInput').focus({ preventScroll: true });
}

async function removeDevice(rid) {
    const device = hostDevices().find(d => d.rid === rid);
    if (!device) return;
    const sure = await showPyShareConfirm({ title: 'Remove device?', message: `${device.name} is disconnected and needs your approval to join again.`,
        confirmText: 'Remove', cancelText: 'Keep', isDanger: true });
    if (!sure || !room) return;
    room.devices = room.devices.filter(d => d.rid !== rid);
    const conn = connOf(rid);
    if (conn) {
        conn._removed = true;
        try { conn.send({ type: 'removed' }); } catch (e) {}
        setTimeout(() => { try { conn.close(); } catch (e) {} }, 400);
        conn._approved = false;
        activeConnections = activeConnections.filter(c => c !== conn);
    }
    logActivity(`Removed ${device.name}`);
    renderDevices();
    updateHostStatus();
    showToast(`Removed ${device.name}`, 'success');
}

// --- JOINING A ROOM: full-screen status card on the guest device ---
// The top status pill was easy to miss; this card says what is happening and what to do next.
let joinPin = '';
let joinConn = null;
let joinState = '';
let joinTimers = [];

const JOIN_ICONS = {
    link: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    wait: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',
    stop: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    unplug: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 5l-3 3"/><path d="M5 19l3-3"/><path d="M12 6l6 6-2.5 2.5a4.24 4.24 0 0 1-6 0 4.24 4.24 0 0 1 0-6z"/><path d="M12 18l-6-6 2.5-2.5"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
};

function joinErrorText(err) {
    const type = err && err.type;
    if (type === 'peer-unavailable') return `There's no room with PIN ${joinPin} right now. Check the PIN, and that the host still has the room open.`;
    if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') return 'Could not reach the connection service. Check your internet connection and try again.';
    if (type === 'browser-incompatible') return "This browser can't make direct connections. Try Chrome, Edge or Safari.";
    return `Couldn't connect to room ${joinPin}. Try again in a moment.`;
}

function clearJoinTimers() {
    joinTimers.forEach(clearTimeout);
    joinTimers = [];
}

function showJoinState(state, detail = '') {
    const overlay = document.getElementById('joinOverlay');
    if (!overlay) return;
    joinState = state;
    const views = {
        connecting: { icon: 'link', title: `Connecting to room ${joinPin}…`, text: 'Looking for the host device. Keep this page open.', secondary: ['Cancel', 'joinCancel'] },
        reconnecting: { icon: 'link', title: `Reconnecting to ${(room && room.hostName) || `room ${joinPin}`}…`, text: detail || 'Getting you back into the room. No PIN needed.',
            secondary: ['Cancel', 'joinBackToStart'] },
        forgotten: { icon: 'stop', title: `Room ${joinPin} doesn't know this device`, text: 'The host opened a new room or removed this device. You can ask to join again.',
            primary: ['Ask to join', 'joinAgain'], secondary: ['Back to start', 'joinBackToStart'] },
        closed: { icon: 'unplug', title: 'The host closed the room', text: 'Files you already received are still on this page.',
            primary: ['Back to start', 'joinBackToStart'], secondary: ['Stay here', 'joinStay'] },
        removed: { icon: 'stop', title: 'The host removed this device', text: 'Files you already received are still on this page.',
            primary: ['Back to start', 'joinBackToStart'], secondary: ['Stay here', 'joinStay'] },
        waiting: { icon: 'wait', title: 'Waiting for the host to accept',
            text: detail || `The host sees “${deviceDisplayName()}” and needs to tap Allow.`, secondary: ['Cancel', 'joinCancel'] },
        declined: { icon: 'stop', title: 'The host declined', text: 'Ask them to try again, or join a different room.',
            primary: ['Try again', 'joinRetry'], secondary: ['Enter another PIN', 'joinNewPin'] },
        failed: { icon: 'stop', title: `Couldn't reach room ${joinPin}`, text: detail || 'Check the PIN, and that the host still has the room open.',
            primary: ['Try again', 'joinRetry'], secondary: ['Enter another PIN', 'joinNewPin'] },
        disconnected: { icon: 'unplug', title: 'The host disconnected', text: detail || 'Files you already received are still on this page.',
            primary: room && room.rid ? ['Reconnect', 'joinRetry'] : ['Back to start', 'joinBackToStart'],
            secondary: room && room.rid ? ['Back to start', 'joinBackToStart'] : ['Stay here', 'joinStay'] },
    };
    const view = views[state];
    overlay.querySelector('.join-card').dataset.state = state;
    document.getElementById('joinIcon').innerHTML = JOIN_ICONS[view.icon];
    document.getElementById('joinTitle').textContent = view.title;
    document.getElementById('joinText').textContent = view.text;
    document.getElementById('joinPinChip').textContent = joinPin || '----';
    document.getElementById('joinNameChip').textContent = deviceDisplayName();
    const primary = document.getElementById('joinPrimaryBtn');
    const secondary = document.getElementById('joinSecondaryBtn');
    primary.hidden = !view.primary;
    if (view.primary) [primary.textContent, primary.dataset.action] = view.primary;
    [secondary.textContent, secondary.dataset.action] = view.secondary;
    const wasHidden = overlay.hidden;
    overlay.hidden = false;
    if (wasHidden || view.primary) (view.primary ? primary : secondary).focus({ preventScroll: true });
}

function hideJoinOverlay() {
    clearJoinTimers();
    joinState = '';
    const overlay = document.getElementById('joinOverlay');
    if (overlay) overlay.hidden = true;
}

// Close the connection on purpose (Cancel, Try again, ...) without the "disconnected" handling kicking in
function leaveRoom() {
    clearJoinTimers();
    if (joinConn) {
        joinConn._leaving = true;
        try { joinConn.close(); } catch (e) {}
    }
    joinConn = null;
    const oldPeer = peer;
    peer = null;
    if (oldPeer) { try { oldPeer.destroy(); } catch (e) {} }
    activeConnections = [];
}

function showKeypadAgain() {
    hideJoinOverlay();
    setRoomEntriesVisible(false);
    showScreen('screenKeypad');
    keypadClear();
    // A scanned link (?room=1234) must not auto-join again on reload
    if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname);
}

// --- ROOM ACCESS APPROVAL ---
// Room codes are only 4 digits on a public signalling broker, so anyone can guess one.
// The host therefore approves every incoming device before it may send or receive anything.
function describeThisDevice() {
    const ua = navigator.userAgent || '';
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android device'
             : /Windows/.test(ua) ? 'Windows PC' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux PC' : 'Device';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
                  : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return `${os} (${browser})`;
}

// --- THIS DEVICE'S NAME ---
// What the other side sees ("Riya's Phone wants to join"). Same storage key as the app's phone page,
// so one name follows the device. Empty means automatic ("Android device (Chrome)").
const DEVICE_NAME_KEY = 'pyshare_device_name';

function cleanDeviceName(value) {
    return String(value || '').replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32).trim();
}

function getDeviceName() {
    try { return cleanDeviceName(localStorage.getItem(DEVICE_NAME_KEY)); } catch (e) { return ''; }
}

function deviceDisplayName() {
    return getDeviceName() || describeThisDevice();
}

function renderDeviceName() {
    document.querySelectorAll('[data-device-name]').forEach(el => { el.textContent = deviceDisplayName(); });
}

async function promptDeviceName() {
    const name = await showPySharePrompt({
        title: 'Name This Device',
        message: `The other device sees this name when you connect. Leave it empty to use "${describeThisDevice()}".`,
        defaultValue: getDeviceName(),
        placeholder: "e.g. Riya's Phone",
        confirmText: 'Save Name',
        maxLength: 32
    });
    if (name === null || name === undefined) return;   // cancelled
    const clean = cleanDeviceName(name);
    try {
        if (clean) localStorage.setItem(DEVICE_NAME_KEY, clean);
        else localStorage.removeItem(DEVICE_NAME_KEY);
    } catch (e) {}
    renderDeviceName();
    activeConnections.filter(c => c._approved).forEach(c => { try { c.send({ type: 'rename', name: deviceDisplayName() }); } catch (e) {} });
    showToast(`This device is now "${deviceDisplayName()}"`, 'success');
}
window.promptDeviceName = promptDeviceName;

let hostApprovalChain = Promise.resolve();  // One approval dialog at a time

function askHostToApprove(conn, deviceLabel) {
    if (conn._approvalAsked) return;
    conn._approvalAsked = true;
    clearTimeout(conn._approvalTimer);

    hostApprovalChain = hostApprovalChain.then(async () => {
        if (!conn.open) return;  // Device left while an earlier request was on screen
        const label = String(deviceLabel || 'A device').slice(0, 60);
        const message = `${label} wants to join your room. Allow it to send and receive files?`;
        if (navigator.vibrate) navigator.vibrate([80, 50, 80]);
        const allowed = (typeof showPyShareConfirm === 'function')
            ? await showPyShareConfirm({ title: 'Device Wants to Join', message, confirmText: 'Allow', cancelText: 'Decline' })
            : window.confirm(message);
        if (!conn.open) return;

        if (allowed) {
            const device = { rid: randomKey(), hostKey: randomKey(), guestKey: randomKey(), name: conn._peerName || 'Device', kind: conn._peerKind || '' };
            if (conn._v >= 2 && room) {
                // The same device joining afresh (e.g. its browser data was cleared) replaces its old entry
                room.devices = room.devices.filter(d => connOf(d.rid) || d.name !== device.name || d.kind !== device.kind);
                room.devices = [...room.devices, device].slice(-MAX_DEVICES);
            }
            acceptDevice(conn, device);
            logActivity(`${device.name} joined`);
            showToast(`${device.name} connected. Ready to transfer.`, 'success');
        } else {
            updateHostStatus();
            try { conn.send({ type: 'join_declined' }); } catch (e) {}
            setTimeout(() => { try { conn.close(); } catch (e) {} }, 400);
            logActivity(`Declined ${label}`);
            showToast(`Declined ${label}`, 'error');
        }
    });
}

// Host: let a device in, either just approved or recognised from before
function acceptDevice(conn, device) {
    // Its previous connection (before a refresh) may still look open
    activeConnections.filter(c => c !== conn && c._rid === device.rid).forEach(c => {
        c._replaced = true;
        try { c.close(); } catch (e) {}
    });
    conn._approved = true;
    conn._rid = device.rid;
    if (device.away) {
        device.away = false;
        logActivity(`${conn._peerName} is back`);
    }
    conn._lastRx = Date.now();
    if (!activeConnections.includes(conn)) activeConnections.push(conn);
    try {
        conn.send({ type: 'join_accepted', name: deviceDisplayName(), v: PROTOCOL, now: Date.now(),
            rid: device.rid, hostKey: device.hostKey, guestKey: device.guestKey });
    } catch (e) {}
    syncSharedFilesToPeer(conn);  // Send the current shared-files catalog
    sendChatHistory(conn);        // ...and the chat so far
    updateHostStatus();
    renderChat();
    persistRoom();
    renderDevices();
}

// Host: a device that was in this room before wants back in
function handleResume(conn, data) {
    const device = room && room.devices.find(d => d.rid === conn._resumeId);
    if (data.type === 'resume_proof') {
        if (!device || data.key !== device.guestKey) { try { conn.close(); } catch (e) {} return; }
        clearTimeout(conn._approvalTimer);
        device.name = conn._peerName || device.name;
        device.kind = conn._peerKind || device.kind;
        acceptDevice(conn, device);
        return;
    }
    clearTimeout(conn._approvalTimer);
    if (device) {
        try { conn.send({ type: 'resume_challenge', key: device.hostKey }); } catch (e) {}
    } else {
        conn._resumeId = null;
        try { conn.send({ type: 'resume_unknown' }); } catch (e) {}   // it may then ask like a new device
    }
}

function sendJoinRequest(conn, resume) {
    const msg = { type: 'join_request', device: describeThisDevice(), name: getDeviceName(), v: PROTOCOL };
    if (resume) msg.resume = resume;
    try { conn.send(msg); } catch (e) {}
}

// Guest: the host's answers before we're in. Returns true when handled.
function handleJoinAnswer(conn, data) {
    const type = data && data.type;
    if (type === 'resume_challenge' && room && data.key === room.hostKey) {
        conn._hostVerified = true;
        try { conn.send({ type: 'resume_proof', key: room.guestKey }); } catch (e) {}
        return true;
    }
    if (type === 'resume_challenge' || type === 'resume_unknown') {
        if (room) forgetRoom(room);
        room = null;
        if (rejoin) {
            // Nobody typed a PIN this time, so don't walk into someone else's room by ourselves
            stopRejoin();
            leaveRoom();
            updateClientStatus('Not connected', 'red');
            showJoinState('forgotten');
        } else {
            sendJoinRequest(conn);
        }
        return true;
    }
    if (type === 'join_declined') {
        conn._declined = true;
        stopRejoin();
        updateClientStatus('Host declined the connection', 'red');
        clearJoinTimers();
        showJoinState('declined');
        return true;
    }
    if (rejoin && !conn._hostVerified) return true;   // not proven to be our host: ignore whatever it sends
    return false;
}

function handleJoinAccepted(conn, data) {
    conn._v = Number(data.v) || 1;
    conn._lastRx = Date.now();
    conn._rejoined = !!rejoin;
    clockOffset = Number(data.now) ? Date.now() - data.now : 0;
    const hostName = cleanDeviceName(data.name);
    if (typeof data.rid === 'string' && data.hostKey && data.guestKey) {
        const sameRoom = room && room.rid === data.rid;
        room = { role: 'guest', pin: joinPin, rid: data.rid, hostKey: data.hostKey, guestKey: data.guestKey, hostName, ownIds: sameRoom ? room.ownIds : [] };
        claimRoom(room);
        persistRoom();
    } else {
        room = null;
    }
    markJoinedHost(conn, hostName);
    resendPendingChat(conn);
}

function markJoinedHost(conn, hostName) {
    stopRejoin();
    conn._approved = true;
    if (hostName) conn._peerName = hostName;
    if (!activeConnections.includes(conn)) activeConnections.push(conn);
    updateClientStatus(`Connected to ${hostName || 'Host'}`, 'green');
    hideJoinOverlay();
    renderChat();
    showToast(conn._rejoined ? `Reconnected to ${hostName || 'the host'}` : hostName ? `Connected to ${hostName}` : 'Connected! Ready to transfer.', 'success');
}

// Setup DataChannel Event Handlers
function setupConnectionHandlers(conn) {
    conn._approved = false;

    conn.on('open', () => {
        if (isHost) {
            updateConnectionStatus('Device asking to join...', 'yellow');
            // Guests introduce themselves right away; if one never does (older version), ask anyway.
            conn._approvalTimer = setTimeout(() => askHostToApprove(conn, null), 2500);
        } else {
            if (!rejoin) updateClientStatus('Waiting for Host to accept...', 'yellow');
            sendJoinRequest(conn, room && room.rid);
            if (conn === joinConn && rejoin) {
                joinTimers.push(setTimeout(() => { if (conn === joinConn && rejoin && !conn._approved) rejoinFailed(); }, 8000));
            } else if (conn === joinConn) {
                showJoinState('waiting');
                joinTimers.push(setTimeout(() => {
                    if (joinState === 'waiting' && conn === joinConn) {
                        showJoinState('waiting', 'Still waiting… The host may have PyShare in the background. Ask them to check their screen and tap Allow.');
                    }
                }, 20000));
            }
        }
    });

    conn.on('data', (data) => {
        conn._lastRx = Date.now();
        if (isHost && !conn._approved) {
            // Until approved, the only thing a device may send is its introduction.
            if (data && data.type === 'join_request') {
                // The guest's chosen name (if any) first, then what kind of device it is
                const name = cleanDeviceName(data.name);
                const kind = cleanDeviceName(data.device);
                conn._peerName = name || kind || 'device';
                conn._peerKind = kind;
                conn._v = Number(data.v) || 1;
                if (typeof data.resume === 'string' && data.resume && !conn._approvalAsked) {
                    conn._resumeId = data.resume;
                    handleResume(conn, data);
                    return;
                }
                askHostToApprove(conn, name && kind ? `${name} · ${kind}` : (name || kind));
            } else if (data && data.type === 'resume_proof' && conn._resumeId) {
                handleResume(conn, data);
            }
            return;
        }
        if (!isHost && !conn._approved) {
            if (conn !== joinConn || handleJoinAnswer(conn, data)) return;
            if (data && data.type === 'join_accepted') {
                handleJoinAccepted(conn, data);
                return;
            }
            // Any data from a host on an older version means we're in.
            markJoinedHost(conn, '');
        }
        handleIncomingData(data, conn);
    });

    conn.on('close', () => {
        clearTimeout(conn._approvalTimer);
        const wasApproved = conn._approved;
        activeConnections = activeConnections.filter(c => c !== conn);
        const waiting = (conn._sendQueue || []).map(q => q.fileId);
        if (conn._sendQueue) conn._sendQueue = [];
        conn._isSending = false;
        conn._currentSendingId = null;
        waiting.forEach(id => { if (!isSendingAnywhere(id)) finishQueueItem(id, 'error', 'Disconnected'); });
        Object.keys(activeTransfers).forEach(id => { if (activeTransfers[id].conn === conn) dropIncoming(id, 'error', 'Disconnected'); });

        if (isHost) {
            updateHostStatus();
            renderDevices();
            if (!wasApproved || conn._replaced || conn._removed) return;
            const gone = () => {
                const device = room && room.devices.find(d => d.rid === conn._rid);
                if (device) device.away = true;
                logActivity(`${conn._peerName} ${conn._left ? 'left' : 'disconnected'}`);
                showToast(`${conn._peerName} disconnected`, 'warning');
            };
            // A refresh or a short drop comes back by itself: only mention it when it doesn't
            if (conn._v >= 2 && !conn._left) setTimeout(() => { if (room && !connOf(conn._rid)) gone(); }, 12000);
            else gone();
        } else {
            if (conn === joinConn && !conn._declined && !conn._leaving && room && room.rid && (wasApproved || rejoin)) {
                // Lost the host without anyone leaving: get back in by ourselves
                if (rejoin) rejoinFailed();
                else startRejoin(false);
            } else if (!conn._declined && !conn._leaving) {
                updateClientStatus('Disconnected from Host', 'red');
                if (conn === joinConn) {
                    clearJoinTimers();
                    // Joined then lost the host, or the host closed the connection before answering
                    showJoinState(wasApproved ? 'disconnected' : 'failed', wasApproved ? '' : 'The host closed the connection before accepting. Try again, or ask them for a new PIN.');
                }
            }
            [...pendingFileRequests].forEach(id => dropIncoming(id, 'error', 'Disconnected'));
        }
    });

    conn.on('error', (err) => {
        console.warn('P2P connection error:', err);
        showToast(`P2P Transfer Notice: ${err?.message || err}`, 'warning');
    });
}

function updateConnectionStatus(text, color) {
    const el = document.getElementById('hostStatusPill');
    if (el) {
        el.innerHTML = `<span class="status-dot" style="background:${color === 'green' ? 'var(--accent-green)' : color === 'yellow' ? 'var(--accent-yellow, #eab308)' : 'var(--accent-blue)'}"></span> <span>${escapeHtml(text)}</span>`;
    }
}

function updateClientStatus(text, color) {
    const el = document.getElementById('clientStatusPill');
    if (el) {
        el.innerHTML = `<span class="status-dot" style="background:${color === 'green' ? 'var(--accent-green)' : color === 'yellow' ? 'var(--accent-yellow, #eab308)' : 'var(--accent-red)'}"></span> <span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(text)}</span>`;
    }
}

// --- FILE STREAMING & RECEIVING ENGINE ---
// --- FILE STREAMING & RECEIVING ENGINE ---
const MACRO_READ_SIZE = 4 * 1024 * 1024; // Read 4MB from disk at a time (64x fewer disk I/O calls)
const DISK_FLUSH_SIZE = 4 * 1024 * 1024; // Flush to FileSystemWritableFileStream in 4MB batches

function flushStreamBuffer(transfer, stream) {
    if (!stream || !transfer.writeBuffer || transfer.writeBuffer.length === 0) return;
    const batchBlob = new Blob(transfer.writeBuffer);
    transfer.writeBuffer = [];
    transfer.writeBufferBytes = 0;
    transfer.writeQueue = (transfer.writeQueue || Promise.resolve()).then(() =>
        stream.write(batchBlob)
    ).catch(() => {
        delete activeFileStreams[transfer.meta.id];
    });
}

async function handleIncomingData(msg, conn) {
    // Fast-path: Raw ArrayBuffer chunk sent directly on RTCDataChannel
    if (msg instanceof ArrayBuffer || ArrayBuffer.isView(msg)) {
        const buffer = msg instanceof ArrayBuffer ? msg : msg.buffer.slice(msg.byteOffset, msg.byteOffset + msg.byteLength);
        const activeId = conn._activeRxId;
        if (activeId && activeTransfers[activeId]) {
            processIncomingChunk(activeId, buffer);
            return;
        }
    }

    if (!msg || !msg.type) return;

    // 0. Room messages
    if (msg.type === 'ping') return;   // only keeps conn._lastRx fresh
    if (msg.type === 'devices') return;   // v5.0.0 hosts sent guests the device list; it's for the host only now
    if (msg.type === 'rename') {
        const name = cleanDeviceName(msg.name);
        if (!name) return;
        if (!isHost) {
            conn._peerName = name;
            if (room) { room.hostName = name; persistRoom(); }
            updateClientStatus(`Connected to ${name}`, 'green');
            return;
        }
        if (name !== conn._peerName) logActivity(`${conn._peerName} is now called ${name}`);
        conn._peerName = name;
        const device = room && room.devices.find(d => d.rid === conn._rid);
        if (device) device.name = name;
        persistRoom();
        updateHostStatus();
        renderDevices();
        return;
    }
    if (msg.type === 'left' && isHost) {   // left on purpose: it has forgotten its key
        conn._left = true;
        if (room) room.devices = room.devices.filter(d => d.rid !== conn._rid);
        persistRoom();
        conn.close();
        return;
    }
    if ((msg.type === 'room_closed' || msg.type === 'removed') && !isHost) {
        quitRoom();
        updateClientStatus('Disconnected from Host', 'red');
        showJoinState(msg.type === 'removed' ? 'removed' : 'closed');
        return;
    }

    // 1. File Metadata Arrival
    if (msg.type === 'file_start') {
        if (activeTransfers[msg.id]) return;
        if (cancelledIncoming.has(msg.id)) {   // cancelled here before it started: skip it and its chunks
            conn._activeRxId = null;
            return;
        }
        conn._activeRxId = msg.id;
        activeTransfers[msg.id] = {
            conn,
            meta: msg,
            chunks: [],
            writeBuffer: [],
            writeBufferBytes: 0,
            receivedBytes: 0,
            startTime: Date.now()
        };
        pendingFileRequests.delete(msg.id);
        showFloatingQueue();
        renderQueueItem(msg.id, msg.name, msg.size, 'download');
        updateCatalogButtonState(msg.id, 'downloading', 0);

        if (msg.size > 500 * 1024 * 1024) {
            const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
            if (isMobile) {
                showToast(`Receiving large file (${formatSize(msg.size)}). Keep browser tab active.`, 'ℹ️');
            }
        }
    }

    // 2. Binary File Chunk
    else if (msg.type === 'file_chunk') {
        processIncomingChunk(msg.id, msg.chunk);
    }

    // 3. File Transfer Complete
    else if (msg.type === 'file_end') {
        const transfer = activeTransfers[msg.id];
        if (!transfer) return;
        if (conn._activeRxId === msg.id) conn._activeRxId = null;
        pendingFileRequests.delete(msg.id);

        const stream = activeFileStreams[msg.id];
        if (stream) {
            try {
                flushStreamBuffer(transfer, stream);
                if (transfer.writeQueue) await transfer.writeQueue;
                await stream.close();
            } catch (e) {}
            delete activeFileStreams[msg.id];
            delete activeTransfers[msg.id];
            markQueueDone(msg.id);
            updateCatalogButtonState(msg.id, 'downloaded');
            settleZipFile(msg.id, true);
            showToast(`Saved to disk: ${transfer.meta.name}`, 'save');
            return;
        }

        try {
            const blob = new Blob(transfer.chunks, { type: transfer.meta.mime });
            transfer.chunks = [];
            const objectUrl = URL.createObjectURL(blob);

            const fileRecord = {
                id: transfer.meta.id,
                name: transfer.meta.name,
                size: transfer.meta.size,
                category: transfer.meta.category,
                ext: transfer.meta.ext,
                url: objectUrl,
                blob: blob,
                at: Date.now()
            };

            const existingIdx = receivedFilesList.findIndex(f => f.id === fileRecord.id);
            if (existingIdx >= 0) {
                receivedFilesList[existingIdx] = fileRecord;
            } else {
                receivedFilesList.push(fileRecord);
            }

            delete activeTransfers[msg.id];
            markQueueDone(msg.id);
            renderReceivedFilesUI();
            updateCatalogButtonState(msg.id, 'downloaded');
            logActivity(`Received ${fileRecord.name} (${formatSize(fileRecord.size)}) from ${conn._peerName || 'a device'}`);
            if (settleZipFile(msg.id, true)) return;   // it goes into the ZIP, not to Downloads by itself

            saveToDevice(objectUrl, fileRecord.name);
            showToast(`Saved: ${fileRecord.name}`, 'save');
        } catch (err) {
            dropIncoming(msg.id, 'error', 'Failed');
            showToast('Memory limit reached. For large multi-GB transfers, use PyShare Desktop App.', 'warning');
        }
    }

    // 3b. The other device cancelled a transfer between us (either direction)
    else if (msg.type === 'file_cancel') {
        const id = String(msg.id || '').slice(0, 64);
        const who = conn._peerName || (isHost ? 'The other device' : 'The host');
        const incoming = activeTransfers[id];
        if ((incoming && incoming.conn === conn) || (!incoming && pendingFileRequests.has(id))) {
            const name = incoming ? incoming.meta.name : ((peerCatalogFiles.find(f => f.id === id) || {}).name || 'File');
            dropIncoming(id, 'cancelled', 'Cancelled by sender');
            showToast(`${who} cancelled ${name}`, 'warning');
        } else if (stopOutgoing(id, conn)) {
            if (!isSendingAnywhere(id)) finishQueueItem(id, 'cancelled', 'Cancelled by receiver');
            showToast(`${who} cancelled the download`, 'warning');
        }
    }

    // 4. File Catalog Sync (From Host to Client)
    else if (msg.type === 'files_catalog') {
        const newCount = (msg.files || []).length;
        const oldCount = peerCatalogFiles.length;
        (msg.files || []).forEach(f => { f.at = Number(f.at) ? f.at + clockOffset : 0; });   // on this device's clock
        if (newCount > oldCount && oldCount > 0) {
            showToast(`Host shared ${newCount - oldCount} new file${newCount - oldCount > 1 ? 's' : ''}`, 'info');
        }
        renderPeerCatalog(msg.files);
    }

    // 5. Request File Download
    else if (msg.type === 'request_file') {
        const target = sharedFilesList.find(f => f.id === msg.id);
        if (target && target.file) {
            queueFileSend(target.file, conn, target.id);
        }
    }

    // 6. Quick Chat (older versions sent a single shared-clipboard text: shown as a message)
    else if (msg.type === 'chat' || msg.type === 'clipboard') {
        receiveChatMessage(msg, conn);
    }
    else if (msg.type === 'chat_history' && !isHost) {
        receiveChatHistory(msg, conn);
    }
    else if (msg.type === 'chat_ack') {
        confirmChat(msg.ids);
    }
    else if (msg.type === 'chat_clear' && !isHost) {
        resetChat();
        persistRoom();
    }
    else if (msg.type === 'catalog_request' && isHost) {
        syncSharedFilesToPeer(conn);
    }
}

function processIncomingChunk(fileId, chunk) {
    const transfer = activeTransfers[fileId];
    if (!transfer || !chunk) return;

    const byteLen = chunk.byteLength || chunk.size || 0;
    const stream = activeFileStreams[fileId];
    if (stream) {
        transfer.writeBuffer.push(chunk);
        transfer.writeBufferBytes += byteLen;
        if (transfer.writeBufferBytes >= DISK_FLUSH_SIZE) {
            flushStreamBuffer(transfer, stream);
        }
    } else {
        transfer.chunks.push(chunk);
    }

    transfer.receivedBytes += byteLen;
    updateQueueProgress(fileId, transfer.receivedBytes, transfer.meta.size);
    const pct = Math.min(100, Math.round((transfer.receivedBytes / (transfer.meta.size || 1)) * 100));
    if (transfer._lastPct !== pct) {
        transfer._lastPct = pct;
        updateCatalogButtonState(fileId, 'downloading', pct);
    }
}
// Send Files to All Active Peers
function sendFiles(files) {
    if (!files || !files.length) return;

    // The host can add files to "Shared" before anyone connects
    if (activeConnections.length === 0 && !isHost) {
        showToast('Not connected to the host right now', 'warning');
        return;
    }

    const hasLargeFile = Array.from(files).some(f => f.size > 500 * 1024 * 1024);
    if (hasLargeFile) {
        showToast('Large file (>500MB) queued. For multi-GB files, PyShare Desktop App provides unlimited offline transfer with zero browser RAM limits.', 'info');
    }

    Array.from(files).forEach(file => {
        const ext = file.name.split('.').pop().toLowerCase();
        const category = getCategory(ext);
        const fileId = 'f_' + Math.random().toString(36).substr(2, 9);

        if (isHost) {
            sharedFilesList.push({
                id: fileId,
                name: file.name,
                size: file.size,
                category: category,
                ext: ext,
                file: file,
                at: Date.now()
            });
        } else {
            // Client drops files: directly send to connected Host
            if (activeConnections.length > 0) {
                activeConnections.forEach(conn => {
                    queueFileSend(file, conn, fileId);
                });
            }
        }
    });

    if (isHost) {
        const what = files.length > 1 ? `${files.length} files` : files[0].name;
        sharedFilesChanged();
        logActivity(`Added ${what} to Shared`);
        showToast(`Added ${what} to Shared`, 'success');
    }
}

// Host: show the list and send it to everyone in the room
function sharedFilesChanged() {
    renderHostSharedFilesUI();
    if (room) { room.sharedCount = sharedFilesList.length; persistRoom(); }
    activeConnections.forEach(conn => { try { syncSharedFilesToPeer(conn); } catch (e) {} });
}

// Host: take a file off a list. Asked first, like in the app.
async function removeFile(id, listName) {
    const shared = listName === 'shared';
    const file = (shared ? sharedFilesList : receivedFilesList).find(f => f.id === id);
    if (!file) return;
    const sure = await showPyShareConfirm({ title: shared ? 'Remove from Shared?' : 'Remove from this list?',
        message: shared ? `"${file.name}" will no longer be available to connected devices.` : `"${file.name}" is removed from this page. The copy in your Downloads folder stays.`,
        confirmText: 'Remove', isDanger: true });
    if (!sure) return;
    if (file.url) URL.revokeObjectURL(file.url);
    if (shared) {
        sharedFilesList = sharedFilesList.filter(f => f.id !== id);
        sharedFilesChanged();
        logActivity(`Removed ${file.name} from Shared`);
    } else {
        receivedFilesList = receivedFilesList.filter(f => f.id !== id);
        renderReceivedFilesUI();
    }
    showToast(`Removed ${file.name}`, 'trash');
}

// Save a file (a blob: URL) to this device's Downloads
function saveToDevice(url, name) {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
}

// --- ZIP ALL ---
// The host zips files it has. A guest first downloads the ones it doesn't have yet, one after the other.
let zipBusy = false;
let zipWait = null;   // guest: { id, done } the file the ZIP is waiting for
const MAX_GUEST_ZIP = 1.5 * 1024 * 1024 * 1024;   // downloaded files are held in the browser's memory until the ZIP is saved

/** A transfer ended. True when it was for the ZIP. */
function settleZipFile(id, ok) {
    if (!zipWait || zipWait.id !== id) return false;
    const { done } = zipWait;
    zipWait = null;
    done(ok);
    return true;
}

async function zipAll(listName) {
    if (zipBusy) {
        showToast('A ZIP is already being made', 'info');
        return;
    }
    const source = listName === 'received' ? receivedFilesList : listName === 'shared' ? sharedFilesList : peerCatalogFiles;
    if (!source.length) {
        showToast('There are no files to ZIP yet', 'warning');
        return;
    }
    zipBusy = true;
    try {
        const files = listName === 'catalog' ? await collectCatalogFiles([...source])
            : source.map(f => ({ name: (f.file && f.file.webkitRelativePath) || f.name, blob: f.file || f.blob }));
        if (!files) return;
        showToast(`Making a ZIP of ${files.length} file${files.length > 1 ? 's' : ''}…`, 'info');
        const url = URL.createObjectURL(await makeZip(files));
        saveToDevice(url, `PyShare-${listName === 'received' ? 'received' : 'shared'}.zip`);
        setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);   // a big one takes a while to save
    } catch (e) {
        showToast(e instanceof RangeError ? 'These files are too big for one ZIP. Download them one by one.' : 'Could not make the ZIP. Download the files one by one.', 'error');
    } finally {
        zipBusy = false;
    }
}

// Guest: every file the host shares, or null when one of them didn't arrive
async function collectCatalogFiles(catalog) {
    if (catalog.reduce((n, f) => n + (f.size || 0), 0) > MAX_GUEST_ZIP) throw new RangeError('Too big');
    const have = (id) => receivedFilesList.find(f => f.id === id);
    for (const f of catalog) {
        // The second round is for a file that was already being written straight to disk: that copy can't go into a ZIP
        for (let round = 0; round < 2 && !have(f.id); round++) {
            const arrived = await new Promise((done) => {
                zipWait = { id: f.id, done };
                if (!activeTransfers[f.id] && !pendingFileRequests.has(f.id)) requestFileFromHost(f.id, true);
            });
            if (!arrived) {
                showToast(`ZIP stopped: ${f.name} was not downloaded`, 'warning');
                return null;
            }
        }
    }
    return catalog.map(f => ({ name: f.name, blob: have(f.id).blob }));
}

// High-throughput WebRTC buffer drain with 4MB high-water / 1MB low-water marks
function waitForBufferDrain(dc, lowWaterMark = 1024 * 1024) {
    if (!dc || dc.bufferedAmount <= lowWaterMark) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let timer = null;
        const cleanup = () => {
            if (timer) clearTimeout(timer);
            try { dc.removeEventListener('bufferedamountlow', handler); } catch (e) {}
        };
        const handler = () => {
            if (!dc || dc.bufferedAmount <= lowWaterMark) {
                cleanup();
                resolve();
            }
        };
        try {
            dc.bufferedAmountLowThreshold = lowWaterMark;
            dc.addEventListener('bufferedamountlow', handler);
        } catch (e) {
            resolve();
            return;
        }
        timer = setTimeout(() => {
            cleanup();
            resolve();
        }, 15);
    });
}
// Sequential Outgoing Transfer Queue per Peer Connection
function queueFileSend(file, conn, fileId) {
    if (!conn) return;
    if (!conn._sendQueue) {
        conn._sendQueue = [];
    }
    // Prevent duplicate enqueue if already sending or in queue
    if (conn._currentSendingId === fileId || conn._sendQueue.some(item => item.fileId === fileId)) {
        return;
    }
    conn._sendQueue.push({ file, fileId });
    if (!document.getElementById('q_' + fileId)) {
        showFloatingQueue();
        renderQueueItem(fileId, file.name, file.size, 'upload', `Waiting • ${formatSize(file.size)}`);
    }
    processSendQueue(conn);
}

async function processSendQueue(conn) {
    if (!conn || conn._isSending || !conn._sendQueue || conn._sendQueue.length === 0) {
        return;
    }
    conn._isSending = true;
    const { file, fileId } = conn._sendQueue.shift();
    conn._currentSendingId = fileId;

    try {
        await streamFileToConnectionAsync(file, conn, fileId);
    } catch (err) {
        if (!(err instanceof TransferCancelled)) {
            console.error('P2P send error:', err);
            showToast(`Transfer interrupted: ${file.name}`, 'error');
            if (!isSendingAnywhere(fileId, conn)) finishQueueItem(fileId, 'error', 'Interrupted');
        }
    } finally {
        if (conn._cancelSendId === fileId) conn._cancelSendId = null;
        conn._currentSendingId = null;
        conn._isSending = false;
        // Process next queued file sequentially
        processSendQueue(conn);
    }
}

// Stream File using 4MB Macro-Reads and 64KB Slices
async function streamFileToConnectionAsync(file, conn, fileId) {
    const ext = file.name.split('.').pop().toLowerCase();
    const category = getCategory(ext);

    if (!conn.open) return;
    if (conn._cancelSendId === fileId) throw new TransferCancelled();

    conn.send({
        type: 'file_start',
        id: fileId,
        name: file.name,
        size: file.size,
        category: category,
        ext: ext,
        mime: file.type || 'application/octet-stream'
    });

    showFloatingQueue();
    renderQueueItem(fileId, file.name, file.size, 'upload');

    let offset = 0;
    const totalSize = file.size;

    if (totalSize === 0) {
        conn.send({ type: 'file_end', id: fileId });
        if (!isSendingAnywhere(fileId, conn)) markQueueDone(fileId);
        showToast(`Sent: ${file.name}`, 'success');
        return;
    }

    // Read 4MB blocks from disk at a time to eliminate per-chunk disk I/O overhead
    while (offset < totalSize) {
        if (!conn.open) {
            throw new Error('Connection closed during transfer');
        }
        if (conn._cancelSendId === fileId) throw new TransferCancelled();

        const macroEnd = Math.min(offset + MACRO_READ_SIZE, totalSize);
        const macroBuffer = await file.slice(offset, macroEnd).arrayBuffer();
        let subOffset = 0;

        while (subOffset < macroBuffer.byteLength) {
            if (!conn.open) {
                throw new Error('Connection closed during transfer');
            }
            if (conn._cancelSendId === fileId) throw new TransferCancelled();

            if (conn.dataChannel && conn.dataChannel.bufferedAmount > 4 * 1024 * 1024) {
                await waitForBufferDrain(conn.dataChannel, 1024 * 1024);
                if (!conn.open) throw new Error('Connection closed during transfer');
                if (conn._cancelSendId === fileId) throw new TransferCancelled();   // cancelled while waiting
            }

            const chunkEnd = Math.min(subOffset + CHUNK_SIZE, macroBuffer.byteLength);
            const chunkSlice = macroBuffer.slice(subOffset, chunkEnd);

            conn.send({
                type: 'file_chunk',
                id: fileId,
                chunk: chunkSlice
            },true);

            subOffset = chunkEnd;
            offset += chunkSlice.byteLength;
            updateQueueProgress(fileId, offset, totalSize, conn);
        }
    }

    conn.send({
        type: 'file_end',
        id: fileId
    });
    if (!isSendingAnywhere(fileId, conn)) markQueueDone(fileId);   // another device may still be getting it
    showToast(`Sent: ${file.name}`, 'success');
}

// Backward-compatible alias
function streamFileToConnection(file, conn, existingId = null) {
    const fileId = existingId || ('f_' + Math.random().toString(36).substr(2, 9));
    queueFileSend(file, conn, fileId);
}

function syncSharedFilesToPeer(conn) {
    const catalog = sharedFilesList.map(f => ({
        id: f.id,
        name: f.name,
        size: f.size,
        category: f.category,
        ext: f.ext,
        at: f.at
    }));
    conn.send({
        type: 'files_catalog',
        files: catalog
    });
}

async function requestFileFromHost(fileId, forZip = false) {
    if (activeConnections.length === 0) {
        showToast('Not connected to the host right now', 'warning');
        settleZipFile(fileId, false);
        return;
    }

    // Check 1: Already downloaded? Save immediately from memory without network transfer
    const existing = receivedFilesList.find(f => f.id === fileId);
    if (existing && existing.url) {
        showToast(`Downloading ${existing.name}...`, 'save');
        saveToDevice(existing.url, existing.name);
        return;
    }

    // Check 2: Already downloading or requested? Then the busy button offers to cancel it.
    if (activeTransfers[fileId] || pendingFileRequests.has(fileId)) {
        const name = activeTransfers[fileId] ? activeTransfers[fileId].meta.name : ((peerCatalogFiles.find(f => f.id === fileId) || {}).name || 'this file');
        const stop = await showPyShareConfirm({ title: 'Cancel download?', message: `Stop downloading “${name}”?`,
            confirmText: 'Cancel download', cancelText: 'Keep downloading', isDanger: true });
        if (stop) cancelIncoming(fileId);
        return;
    }

    const target = peerCatalogFiles.find(f => f.id === fileId);
    if (!target) {
        settleZipFile(fileId, false);
        return;
    }

    cancelledIncoming.delete(fileId);   // asked for again: accept it this time
    pendingFileRequests.add(fileId);
    updateCatalogButtonState(fileId, 'pending');

    // Stream large files directly to disk using File System Access API if supported
    if (!forZip && window.showSaveFilePicker && target.size > 50 * 1024 * 1024) {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: target.name
            });
            const writable = await handle.createWritable();
            activeFileStreams[fileId] = writable;
            showToast(`Streaming ${target.name} directly to disk...`, 'save');
        } catch (e) {
            if (e.name === 'AbortError') {
                pendingFileRequests.delete(fileId);
                updateCatalogButtonState(fileId, 'idle');
                return; // User intentionally cancelled save picker
            }
            console.warn('File System Access API fallback:', e);
        }
    } else if (target.size > 500 * 1024 * 1024) {
        showToast('Large file (>500MB). Keep browser tab active until complete.', 'ℹ️');
    }

    if (!pendingFileRequests.has(fileId)) return;   // cancelled while the save dialog was open
    const conn = activeConnections[0];
    showFloatingQueue();
    renderQueueItem(fileId, target.name, target.size, 'download', 'Requesting…');
    conn.send({
        type: 'request_file',
        id: fileId
    });

    // No answer within 10 s: give the button back. While the host is still sending this device another
    // file, this request is simply waiting its turn, so keep waiting.
    const checkAnswer = () => {
        if (!pendingFileRequests.has(fileId) || activeTransfers[fileId]) return;
        if (Object.values(activeTransfers).some(t => t.conn === conn)) {
            setTimeout(checkAnswer, 10000);
            return;
        }
        dropIncoming(fileId, 'error', 'No answer');
        showToast(`The host didn't send ${target.name}. Try again.`, 'warning');
    };
    setTimeout(checkAnswer, 10000);
}

// --- CANCELLING TRANSFERS ---
class TransferCancelled extends Error {}

// Is fileId still being sent (or waiting to be sent) to any device, other than skipConn?
function isSendingAnywhere(fileId, skipConn = null) {
    return activeConnections.some(c => c !== skipConn && c._cancelSendId !== fileId
        && (c._currentSendingId === fileId || (c._sendQueue || []).some(q => q.fileId === fileId)));
}

// Stop sending fileId: to one device (it cancelled) or to every device. True if anything was stopped.
function stopOutgoing(fileId, onlyConn = null) {
    let hit = false;
    (onlyConn ? [onlyConn] : activeConnections).forEach(c => {
        if (c._sendQueue && c._sendQueue.some(q => q.fileId === fileId)) {
            c._sendQueue = c._sendQueue.filter(q => q.fileId !== fileId);
            hit = true;
        }
        if (c._currentSendingId === fileId) {
            c._cancelSendId = fileId;   // the send loop sees this and stops
            hit = true;
        }
    });
    return hit;
}

// Forget a file being received (or requested): partial data is dropped, a file being written to disk is discarded.
function dropIncoming(id, state, text) {
    const t = activeTransfers[id];
    if (t) {
        if (t.conn && t.conn._activeRxId === id) t.conn._activeRxId = null;
        t.chunks = [];
        t.writeBuffer = [];
        delete activeTransfers[id];
    }
    const stream = activeFileStreams[id];
    if (stream) {
        delete activeFileStreams[id];
        try { Promise.resolve(stream.abort()).catch(() => {}); } catch (e) {}
    }
    pendingFileRequests.delete(id);
    updateCatalogButtonState(id, receivedFilesList.some(f => f.id === id) ? 'downloaded' : 'idle');
    finishQueueItem(id, state, text);
    settleZipFile(id, false);
}

function cancelIncoming(id, { quiet = false } = {}) {
    const t = activeTransfers[id];
    if (!t && !pendingFileRequests.has(id)) return false;
    const conn = (t && t.conn) || activeConnections[0];
    const name = t ? t.meta.name : ((peerCatalogFiles.find(f => f.id === id) || {}).name || 'file');
    cancelledIncoming.add(id);
    try { if (conn) conn.send({ type: 'file_cancel', id }); } catch (e) {}
    dropIncoming(id, 'cancelled', 'Cancelled');
    if (!quiet) showToast(`Cancelled: ${name}`, 'warning');
    return true;
}

function cancelOutgoing(id, { quiet = false } = {}) {
    if (!stopOutgoing(id)) return false;
    activeConnections.forEach(c => { try { c.send({ type: 'file_cancel', id }); } catch (e) {} });
    const nameEl = document.querySelector(`#q_${CSS.escape(id)} .queue-item-name`);
    finishQueueItem(id, 'cancelled', 'Cancelled');
    if (!quiet) showToast(`Cancelled: ${nameEl ? nameEl.title : 'file'}`, 'warning');
    return true;
}

function cancelTransfer(id, direction, opts) {
    const done = direction === 'upload' ? cancelOutgoing(id, opts) : cancelIncoming(id, opts);
    if (!done) finishQueueItem(id, 'cancelled', 'Cancelled');   // already over: just tidy the row
    return done;
}

function cancelAllTransfers() {
    // Waiting files first, so stopping a running one doesn't start the next
    const btns = [...document.querySelectorAll('#queueItemsList .queue-cancel-btn')];
    const status = (b) => (document.getElementById('q_status_' + b.dataset.transferId) || {}).textContent || '';
    btns.sort((a, b) => Number(!/^Waiting|^Requesting/.test(status(a))) - Number(!/^Waiting|^Requesting/.test(status(b))));
    const n = btns.filter(b => cancelTransfer(b.dataset.transferId, b.dataset.direction, { quiet: true })).length;
    if (n) showToast(`Cancelled ${n} transfer${n > 1 ? 's' : ''}`, 'warning');
}

// --- FLOATING QUEUE & PROGRESS UI ---
function showFloatingQueue() {
    showQueue();
}

// One per row: how far it is and how fast it goes. Finished files stay counted until the whole batch is over,
// so the overall % doesn't jump back.
const meters = new Map();   // id -> { total, current, speed, waiting, done, byConn, ... }

function renderQueueItem(id, filename, totalSize, direction, statusText = '') {
    const list = document.getElementById('queueItemsList');
    if (!list) return;

    // Reuse the row if it exists (a waiting file that now starts)
    let el = document.getElementById('q_' + id);
    const running = meters.get(id);
    if (el && running && !running.waiting && !running.done && el.querySelector('.queue-cancel-btn')) return;   // the same file starts for a second device
    if (!el) {
        el = document.createElement('div');
        el.id = 'q_' + id;
        list.appendChild(el);
    }
    clearTimeout(el._removeTimer);
    el.className = 'queue-item';
    el.innerHTML = queueItemHtml({
        name: filename,
        arrow: direction === 'upload' ? '↑' : '↓',
        status: statusText || `0% • ${formatSize(totalSize)}`,
        ids: { status: 'q_status_' + id, bar: 'q_bar_' + id, cancel: 'q_cancel_' + id },
        cancel: { action: 'cancelTransfer', data: { 'transfer-id': id, direction } },
    });
    if (running) clearTimeout(running.trail);
    meters.set(id, { total: totalSize || 0, current: 0, speed: 0, waiting: !!statusText, done: false, byConn: new Map(),
        at: Date.now(), atBytes: 0, painted: 0, trail: null });
    updateCancelAll();
    updateQueueHeader();
}

function updateCancelAll() {
    setCancelAllVisible(!!document.querySelector('#queueItemsList .queue-cancel-btn'));
}

const timeLeft = (bytes, speed) => (speed > 0 && bytes > 0 ? `${formatEta(Math.max(1, Math.round(bytes / speed)))} left` : '');

function updateQueueProgress(id, current, total, conn = null) {
    const m = meters.get(id);
    if (!m || m.done) return;
    // The host may send one file to several devices at once: the row shows all of them together
    m.byConn.set(conn, current);
    m.current = [...m.byConn.values()].reduce((a, b) => a + b, 0);
    m.total = total * m.byConn.size;

    const now = Date.now();
    if (now - m.at >= 500) {
        const speed = Math.max(0, m.current - m.atBytes) / ((now - m.at) / 1000);
        m.speed = m.speed > 0 ? 0.7 * m.speed + 0.3 * speed : speed;
        m.at = now;
        m.atBytes = m.current;
    }

    clearTimeout(m.trail);
    if (m.current < m.total && now - m.painted < 100) {
        // Throttled: still show this value if nothing newer comes (otherwise a paused transfer shows an old %)
        m.trail = setTimeout(() => paintQueueRow(id), 120);
        return;
    }
    paintQueueRow(id);
}

function paintQueueRow(id) {
    const m = meters.get(id);
    const row = document.getElementById('q_' + id);
    if (!m || !row || row.matches('.is-done, .is-cancelled, .is-error')) return;   // finished rows keep their final text
    m.painted = Date.now();
    const pct = m.total ? Math.min(100, Math.round((m.current / m.total) * 100)) : 100;
    const bar = document.getElementById('q_bar_' + id);
    const status = document.getElementById('q_status_' + id);
    if (bar) bar.style.width = pct + '%';
    const left = timeLeft(m.total - m.current, m.speed);
    if (status) status.innerText = `${pct}% • ${left || formatSize(m.current)}`;   // the speed is in the header
    updateQueueHeader();
}

// The whole batch: "45% • 00:20 left" and the combined speed. This is all the minimized bar shows.
function updateQueueHeader() {
    const statusEl = document.getElementById('queueOverallStatus');
    const speedEl = document.getElementById('queueSpeed');
    const all = [...meters.values()];
    const active = all.filter(m => !m.done);
    const bar = document.getElementById('queueOverallBar');
    if (!active.length) {
        if (bar) bar.style.width = '0%';
        if (statusEl) statusEl.innerText = 'Transfer Queue';
        if (speedEl) speedEl.innerText = '';
        return;
    }
    const sum = (list, key) => list.reduce((n, m) => n + m[key], 0);
    const total = sum(all, 'total');
    const current = sum(all, 'current');
    const speed = sum(active.filter(m => !m.waiting), 'speed');
    const pct = total ? Math.min(99, Math.round((current / total) * 100)) : 0;
    if (bar) bar.style.width = pct + '%';
    if (statusEl) statusEl.innerText = [`${pct}%`, timeLeft(total - current, speed)].filter(Boolean).join(' • ');
    if (speedEl) speedEl.innerText = speed > 0 ? `${formatSize(speed)}/s` : '';
}

// A row's final state ('done', 'cancelled', 'error'); it leaves the list a moment later
function finishQueueItem(id, state, text) {
    const el = document.getElementById('q_' + id);
    if (!el) return;
    setQueueItemState(el, state, text);

    const m = meters.get(id);
    if (m) {
        clearTimeout(m.trail);
        if (state === 'done') Object.assign(m, { done: true, waiting: false, current: m.total, speed: 0 });
        else meters.delete(id);
        if (![...meters.values()].some(x => !x.done)) meters.clear();   // batch over
    }
    updateQueueHeader();
    updateCancelAll();

    clearTimeout(el._removeTimer);
    el._removeTimer = setTimeout(() => {
        el.remove();
        const list = document.getElementById('queueItemsList');
        if (list && list.children.length === 0) hideQueue();
        updateCancelAll();
    }, state === 'done' ? 2500 : 3500);
}

function markQueueDone(id) {
    finishQueueItem(id, 'done', 'Complete');
}

// --- FILE LIST RENDERING ---
const ROW_ICONS = {
    preview: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    download: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    remove: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
};

const searchText = (id) => document.getElementById(id).value.trim().toLowerCase();
const matching = (files, query) => files.filter(f => String(f.name).toLowerCase().includes(query));

function fileRowHtml(f, nameHtml, actionsHtml) {
    const age = f.at ? formatRelativeTime(f.at / 1000) : '';
    return `
        <li class="file-row">
            <div class="file-icon ${/^[a-z]+$/.test(f.category || '') ? 'cat-' + f.category : ''}">${getSmartIcon(f.category, f.ext)}</div>
            <div class="file-details">
                ${nameHtml}
                <div class="file-size">${formatSize(f.size)}${age ? `<span class="file-meta-sep">&bull;</span>${escapeHtml(age)}` : ''}</div>
            </div>
            <div class="file-actions">${actionsHtml}</div>
        </li>`;
}

// Host: its Received and Shared lists. The files are all on this device, so each can be previewed and saved.
function renderHostList(listName, files, listId, countId, searchId, emptyText) {
    document.getElementById(countId).textContent = String(files.length);
    const query = searchText(searchId);
    document.getElementById(listId).innerHTML = matching(files, query).map(f => {
        const id = `data-file-id="${escapeHtml(f.id)}"`;
        return fileRowHtml(f,
            `<a href="#" data-action="preview" ${id} class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</a>`,
            `<button type="button" class="action-circle-btn" data-action="preview" ${id} title="Preview">${ROW_ICONS.preview}</button>
             <button type="button" class="action-circle-btn" data-action="saveFile" ${id} title="Download">${ROW_ICONS.download}</button>
             <button type="button" class="action-circle-btn btn-del" data-action="removeFile" data-list="${listName}" ${id} title="Remove">${ROW_ICONS.remove}</button>`);
    }).join('') || `<li class="empty-state">${query ? `No ${listName} files match your search` : emptyText}</li>`;
}

function renderHostSharedFilesUI() {
    renderHostList('shared', sharedFilesList, 'hostSharedFileList', 'sharedCount', 'searchShared', 'Nothing shared yet. Add files to share them.');
}

function renderReceivedFilesUI() {
    renderHostList('received', receivedFilesList, 'receivedFileList', 'receivedCount', 'searchReceived', 'No files received yet. Files sent from phones land here.');
}

// Guest: the host's files
function renderPeerCatalog(files) {
    peerCatalogFiles = files || [];
    const query = searchText('searchCatalog');
    document.getElementById('peerCatalogList').innerHTML = matching(peerCatalogFiles, query).map(f => {
        const have = receivedFilesList.some(rf => rf.id === f.id);
        const tr = activeTransfers[f.id];
        const view = have ? catalogButtonView('downloaded')
            : tr ? catalogButtonView('downloading', (tr.receivedBytes / (tr.meta.size || 1)) * 100)
            : catalogButtonView(pendingFileRequests.has(f.id) ? 'pending' : 'idle');
        const id = escapeHtml(f.id);
        return fileRowHtml(f, `<span class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>`,
            // There is nothing to preview until the file has been downloaded from the other device
            `<button type="button" id="btn_view_${id}" class="action-circle-btn" data-action="preview" data-file-id="${id}" title="Preview" aria-label="Preview" ${have ? '' : 'hidden'}>${ROW_ICONS.preview}</button>
             <button type="button" id="btn_dl_${id}" class="action-circle-btn catalog-dl-btn ${view.cls}" data-action="requestFile" data-file-id="${id}" title="${view.label}" aria-label="${view.label}">${view.html}</button>`);
    }).join('') || `<li class="empty-state">${query ? 'No files match your search' : "The host hasn't shared any files yet"}</li>`;
}

// "just now" becomes "1 min ago"
setInterval(() => {
    if (!room || document.visibilityState === 'hidden') return;
    if (isHost) { renderHostSharedFilesUI(); renderReceivedFilesUI(); }
    else renderPeerCatalog(peerCatalogFiles);
}, 60000);

// Update catalog download button state in real time
// Round download button on the host's files (guest). The old wide "Download" label squeezed file names;
// the icon keeps all four states: download, requesting, a progress ring with %, downloaded.
const CATALOG_ICONS = {
    download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    spinner: '<svg class="dl-spin" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg>',
    done: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    // Shown over the ring/spinner on hover: a busy button cancels
    cancel: '<span class="dl-cancel-x" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span>',
};

function catalogButtonView(state, pct = 0) {
    if (state === 'pending') return { cls: 'is-busy', html: CATALOG_ICONS.spinner + CATALOG_ICONS.cancel, label: 'Requesting the file… Tap to cancel', disabled: false };
    if (state === 'downloading') {
        const p = Math.max(0, Math.min(100, Math.round(pct)));
        const ring = `<svg class="dl-ring" viewBox="0 0 36 36" aria-hidden="true"><circle class="dl-ring-track" cx="18" cy="18" r="15"/>`
            + `<circle class="dl-ring-fill" cx="18" cy="18" r="15" stroke-dasharray="${(p * 0.9425).toFixed(1)} 94.25"/></svg>`;
        return { cls: 'is-busy is-progress', html: `${ring}<span class="dl-pct">${p}</span>${CATALOG_ICONS.cancel}`, label: `Downloading, ${p}%. Tap to cancel`, disabled: false };
    }
    if (state === 'downloaded') return { cls: 'is-done', html: CATALOG_ICONS.done, label: 'Downloaded. Tap to download again', disabled: false };
    return { cls: '', html: CATALOG_ICONS.download, label: 'Download', disabled: false };
}

function updateCatalogButtonState(fileId, state, pct = 0) {
    const btn = document.getElementById('btn_dl_' + fileId);
    if (!btn) return;
    const eye = document.getElementById('btn_view_' + fileId);
    if (eye) eye.hidden = !receivedFilesList.some(f => f.id === fileId);
    const view = catalogButtonView(state, pct);
    btn.className = `action-circle-btn catalog-dl-btn ${view.cls}`;
    btn.disabled = view.disabled;
    btn.innerHTML = view.html;
    btn.title = view.label;
    btn.setAttribute('aria-label', view.label);
    btn.removeAttribute('style');
}

// --- LIGHTBOX PREVIEW MODAL ---
// A file on this device: received, or shared by this host (its URL is made when it's first needed)
function localFile(fileId) {
    const f = receivedFilesList.find(item => item.id === fileId) || sharedFilesList.find(item => item.id === fileId);
    if (f && !f.url) f.url = URL.createObjectURL(f.file);
    return f;
}

function openPreviewBlobById(fileId) {
    const f = localFile(fileId);
    if (f) openPreviewBlob(f.name, f.category, f.url, f.size);
}

function openPreviewBlob(filename, category, url, size) {
    const modal = document.getElementById('previewModal');
    const title = document.getElementById('previewModalTitle');
    const body = document.getElementById('previewModalBody');
    const dlBtn = document.getElementById('previewDownloadBtn');
    if (!modal || !body) return;

    title.innerText = filename;
    dlBtn.href = url;
    dlBtn.download = filename;
    body.innerHTML = '';
    modal.classList.add('open');

    if (category === 'image') {
        body.innerHTML = `<img src="${url}" alt="${escapeHtml(filename)}" style="max-width:100%; max-height:65vh; border-radius:12px; object-fit:contain;">`;
    } else if (category === 'video') {
        body.innerHTML = `
            <video controls autoplay playsinline style="max-width:100%; max-height:60vh; border-radius:12px;">
                <source src="${url}">
                Your browser does not support HTML5 video streaming.
            </video>`;
    } else if (category === 'audio') {
        body.innerHTML = `
            <div style="display:flex; flex-direction:column; align-items:center; gap:16px; padding:20px;">
                <div><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>
                <div style="font-weight:600; font-size:15px;">${escapeHtml(filename)}</div>
                <audio controls autoplay style="width:100%; max-width:400px;">
                    <source src="${url}">
                </audio>
            </div>`;
    } else {
        body.innerHTML = `
            <div style="text-align:center; padding:30px;">
                <div style="margin-bottom:12px;"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg></div>
                <h3>${escapeHtml(filename)}</h3>
                <p style="color:var(--text-sub); margin:8px 0 20px 0;">${formatSize(size)}</p>
                <a href="${url}" download="${escapeHtml(filename)}" class="btn-primary" style="display:inline-block; padding:10px 20px;">Download File</a>
            </div>`;
    }
}

function closePreview() {
    const modal = document.getElementById('previewModal');
    const body = document.getElementById('previewModalBody');
    if (modal) modal.classList.remove('open');
    if (body) body.innerHTML = '';
}

// --- QUICK CHAT (peer to peer) ---
// The same chat as the app: bubbles, names, Copy, unread badge. Messages travel over the data channel.
// With several guests the host passes each message on, and a device that joins gets the chat so far.
const MAX_CHAT_MESSAGES = 30;
let chatMessages = [];   // { id, text, sender, fromHost, ts, own, pending }
let chatUnread = 0;
let clockOffset = 0;     // guest: this device's clock minus the host's

function newChatId() {
    return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Messages come from other devices: keep only plain, bounded values
function normalizeChat(raw, conn) {
    if (!raw || typeof raw.text !== 'string' || !raw.text.trim()) return null;
    const fromHost = raw.type === 'clipboard' ? !isHost : !!raw.fromHost;   // old clipboard text: from the other side
    return {
        id: (typeof raw.id === 'string' && raw.id.length <= 40) ? raw.id : newChatId(),
        text: raw.text.slice(0, 5000),
        sender: cleanDeviceName(raw.sender) || (conn && conn._peerName) || (fromHost ? 'Host' : 'Device'),
        fromHost,
        // The time it arrived here. The sender's clock can be minutes off, which put new messages above old ones.
        ts: Date.now(),
        own: false,
    };
}

function addChatMessage(m) {
    if (!m || chatMessages.some(x => x.id === m.id)) return false;
    chatMessages.push(m);
    chatMessages.sort((a, b) => a.ts - b.ts);   // history can arrive after newer live messages
    if (chatMessages.length > MAX_CHAT_MESSAGES) chatMessages = chatMessages.slice(-MAX_CHAT_MESSAGES);
    return true;
}

// The host's Chat tab counts as open while it's on the screen (on a phone it can be scrolled away)
let chatPaneVisible = false;
new IntersectionObserver((entries) => {
    chatPaneVisible = entries[entries.length - 1].isIntersecting;
    if (chatPaneVisible && chatUnread) {
        chatUnread = 0;
        updateChatBadges();
    }
}, { threshold: 0.3 }).observe(document.getElementById('hubClipPane'));

function isChatOpen() {
    if (isHost) return chatPaneVisible;
    const modal = document.getElementById('clipboardModal');
    return !!modal && modal.classList.contains('open');
}

function renderChat() {
    document.querySelectorAll('[data-chat-count]').forEach(el => { el.textContent = `${chatMessages.length}/${MAX_CHAT_MESSAGES}`; });
    const list = document.getElementById('clipboardChatList');
    if (!list) return;
    if (!chatMessages.length) {
        const connected = activeConnections.some(c => c._approved);
        list.innerHTML = `<div class="hub-empty">${connected ? 'No messages yet. Send text or a link to the other device.' : 'Messages show up here once a device is connected.'}</div>`;
        return;
    }
    list.innerHTML = chatMessages.map(m => chatMessageHtml({
        text: m.text,
        sender: m.own ? 'You' : m.sender,
        timeText: m.pending ? 'Sending…' : new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        role: m.own ? 'self' : (m.fromHost ? 'host' : 'peer'),
    })).join('');
    list.scrollTop = list.scrollHeight;
}

function updateChatBadges() {
    document.querySelectorAll('[data-chat-badge]').forEach(el => {
        el.textContent = chatUnread > 99 ? '99+' : String(chatUnread);
        el.style.display = chatUnread > 0 ? 'inline-flex' : 'none';
    });
}

function receiveChatMessage(raw, conn) {
    const m = normalizeChat(raw, conn);
    if (m && conn._v >= 2) { try { conn.send({ type: 'chat_ack', ids: [m.id] }); } catch (e) {} }
    if (!addChatMessage(m)) return;   // sent again because the first confirmation got lost
    persistRoom();
    if (isHost) {
        // Pass it on to the other devices in the room
        const out = { type: 'chat', id: m.id, text: m.text, sender: m.sender, fromHost: false, ts: m.ts };
        activeConnections.forEach(c => { if (c !== conn && c._approved) { try { c.send(out); } catch (e) {} } });
    }
    renderChat();
    if (!isChatOpen()) {
        chatUnread++;
        updateChatBadges();
        showToast(`${m.sender}: ${m.text.length > 60 ? m.text.slice(0, 57) + '…' : m.text}`, 'chat');
        if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
    }
}

// Host: a device that just joined gets the conversation so far
function sendChatHistory(conn) {
    if (!chatMessages.length) return;
    const messages = chatMessages.map(m => ({
        id: m.id, text: m.text, ts: m.ts,
        sender: m.own ? deviceDisplayName() : m.sender,
        fromHost: m.own ? true : m.fromHost,
    }));
    try { conn.send({ type: 'chat_history', messages }); } catch (e) {}
}

// Guest: the conversation so far, with times on this device's clock
function receiveChatHistory(msg, conn) {
    const own = new Set((room && room.ownIds) || []);
    let added = 0;
    const list = (Array.isArray(msg.messages) ? msg.messages.slice(-MAX_CHAT_MESSAGES) : []).map(raw => {
        const m = normalizeChat(raw, conn);
        if (m) {
            m.ts = Number(raw.ts) ? Math.min(Date.now(), raw.ts + clockOffset) : Date.now();
            m.own = own.has(m.id);
        }
        return m;
    }).filter(Boolean);
    list.forEach(m => { if (addChatMessage(m) && !m.own) added++; });
    if (conn._v >= 2 && list.length) { try { conn.send({ type: 'chat_ack', ids: list.map(m => m.id) }); } catch (e) {} }
    persistRoom();
    renderChat();
    if (added && conn._rejoined && !isChatOpen()) {   // said while this device was away
        chatUnread += added;
        updateChatBadges();
        showToast(`${added} new message${added > 1 ? 's' : ''}`, 'chat');
    }
}

// The other side has these messages
function confirmChat(ids) {
    if (!Array.isArray(ids)) return;
    let changed = false;
    chatMessages.forEach(m => { if (m.pending && ids.includes(m.id)) { m.pending = false; changed = true; } });
    if (changed) { persistRoom(); renderChat(); }
}

const chatPacket = (m) => ({ type: 'chat', id: m.id, text: m.text, sender: m.own ? deviceDisplayName() : m.sender, fromHost: m.own ? isHost : m.fromHost, ts: m.ts });

// Guest: back in the room, so send what couldn't be delivered
function resendPendingChat(conn) {
    chatMessages.filter(m => m.own && m.pending).forEach(m => { try { conn.send(chatPacket(m)); } catch (e) {} });
}

function sendChat() {
    const input = document.getElementById('clipboardInput');
    const text = input.value.trim();
    if (text && sendChatText(text)) input.value = '';
}

function sendChatText(text) {
    const targets = activeConnections.filter(c => c._approved);
    // Nobody connected this second, but a device that can come back: it gets the message then
    const later = !!room && (isHost ? room.devices.length > 0 : !!room.rid);
    if (!targets.length && !later) {
        showToast('No device connected yet', 'warning');
        return false;
    }
    const m = { id: newChatId(), text: text.slice(0, 5000), sender: deviceDisplayName(), fromHost: isHost, ts: Date.now(), own: true,
        pending: !targets.length || targets.every(c => c._v >= 2) };
    addChatMessage(m);
    targets.forEach(c => { try { c.send(chatPacket(m)); } catch (e) {} });
    persistRoom();
    renderChat();
    return true;
}

// Attach button, or a pasted image: the file is sent like any other, and the chat says so
function sendChatAttachment(file) {
    if (!file || !sendChatText(`Sent a file: ${file.name}`)) return;
    sendFiles([file]);
}

document.addEventListener('paste', (e) => {
    if (!e.target || e.target.id !== 'clipboardInput') return;
    const image = Array.from((e.clipboardData && e.clipboardData.files) || []).find(f => f.type.startsWith('image/'));
    if (!image) return;
    e.preventDefault();
    sendChatAttachment(image);
});

// Host: for everyone in the room, like in the app
async function clearChat() {
    if (!chatMessages.length) return;
    const sure = await showPyShareConfirm({ title: 'Clear the chat?', message: 'All messages are removed on every connected device.', confirmText: 'Clear', isDanger: true });
    if (!sure) return;
    resetChat();
    logActivity('Chat cleared');   // also saves the room
    activeConnections.forEach(c => { try { c.send({ type: 'chat_clear' }); } catch (e) {} });
}

function toggleChat(open) {
    if (isHost && room) {   // the host's chat is a tab on its page
        if (open === false) return;
        switchHubTab('clip');
        document.getElementById('hubClipPane').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    const modal = document.getElementById('clipboardModal');
    if (!modal) return;
    const show = typeof open === 'boolean' ? open : !modal.classList.contains('open');
    modal.classList.toggle('open', show);
    if (show) {
        chatUnread = 0;
        updateChatBadges();
        renderChat();
        const input = document.getElementById('clipboardInput');
        if (input) setTimeout(() => input.focus(), 100);
    }
}

// A new room starts with an empty chat; a reopened one gets its messages back
function resetChat(saved = null) {
    chatMessages = Array.isArray(saved) ? saved.slice(-MAX_CHAT_MESSAGES) : [];
    chatUnread = 0;
    updateChatBadges();
    renderChat();
}

// The chat buttons and "Leave Room" only make sense inside a room
function setRoomEntriesVisible(visible) {
    document.querySelectorAll('[data-chat-entry], [data-room-entry]').forEach(el => { el.hidden = !visible; });
    const leave = document.getElementById('leaveRoomText');
    if (leave) leave.textContent = isHost ? 'Close Room' : 'Leave Room';
    if (!visible) toggleChat(false);
}

// Keypad Input Controller for Joining
let keypadPin = "";
function keypadAdd(digit) {
    if (keypadPin.length < 4) {
        keypadPin += digit;
        updateKeypadDisplay();
        if (keypadPin.length === 4) {
            setTimeout(() => {
                connectToHost(keypadPin);
            }, 250);
        }
    }
}

function keypadBack() {
    keypadPin = keypadPin.slice(0, -1);
    updateKeypadDisplay();
}

function keypadClear() {
    keypadPin = "";
    updateKeypadDisplay();
}

function updateKeypadDisplay() {
    const el = document.getElementById('keypadPinDisplay');
    if (el) {
        el.innerText = keypadPin.padEnd(4, '•');
    }
}

// Keyboard Input Support for PC / Laptop Web Users
window.addEventListener('keydown', (e) => {
    const keypad = document.getElementById('screenKeypad');
    if (keypad && keypad.style.display !== 'none' && keypad.style.display !== '') {
        if (e.key >= '0' && e.key <= '9') {
            keypadAdd(e.key);
        } else if (e.key === 'Backspace') {
            keypadBack();
        } else if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
            keypadClear();
        }
    }
});

// Drop files or folders anywhere on the page, like in the app
watchFileDrops({
    target: () => {
        if (!room && !activeConnections.length) return null;   // not in a room
        return isHost
            ? { zone: document.getElementById('hostDropZone'), title: 'Drop to share', text: 'Connected devices will be able to download them' }
            : { zone: document.getElementById('clientDropZone'), title: 'Drop to send to the host', text: 'Files go straight to the other device' };
    },
    onFiles: (files) => sendFiles(files),
});

// Auto-check URL for ?room=XXXX or ?mode=host on page load & setup drag/drop
window.addEventListener('DOMContentLoaded', () => {
    renderDeviceName();
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    const tabRoom = loadTabRoom();     // this tab was in a room before a refresh
    const lastRoom = loadLastRoom();   // the last room on this device
    if (roomParam && roomParam.length === 4) {
        const known = [tabRoom, lastRoom].find(r => r && r.role === 'guest' && r.pin === roomParam && r.rid);
        if (known) resumeRoom(known);
        else startJoinMode(roomParam);
    } else if (tabRoom) {
        resumeRoom(tabRoom);
    } else if (params.get('mode') === 'host') {
        startHostMode();
    } else if (lastRoom) {
        showContinueCard(lastRoom);
    }
});

// Start screen: one tap back into the last room, instead of typing the PIN again
function showContinueCard(last) {
    const card = document.getElementById('continueCard');
    if (!card) return;
    document.getElementById('continueTitle').textContent = last.role === 'host' ? 'Reopen your room' : `Back to ${last.hostName || 'your room'}`;
    document.getElementById('continueText').textContent = `Room ${last.pin} • no PIN needed`;
    card.hidden = false;
}

// --- PAGE ACTIONS ---
// Everything the markup can trigger (index.html data-action / data-change / data-submit / data-backdrop)
const closeMenu = () => closeNavMenu();
registerActions({
    // Page-specific menu items (shared navbar/menu actions are registered by js/core/shell.js)
    renameDevice: () => promptDeviceName(),

    // Quick Chat
    toggleChat: () => { toggleChat(); closeMenu(); },
    closeChat: () => toggleChat(false),
    sendChat: () => sendChat(),
    sendChatAttachment: (el) => { sendChatAttachment(el.files[0]); el.value = ''; },
    clearChat: () => clearChat(),
    switchTab: (el) => switchHubTab(el.dataset.tab),
    copyChatMessage: (el) => copyChatMessage(el, el.dataset.text),

    // Rooms
    startHost: () => startHostMode(),
    startJoin: () => startJoinMode(),
    copyShareLink: () => copyShareLink(),
    keypadDigit: (el) => keypadAdd(el.dataset.digit),

    leaveRoom: () => { closeMenu(); confirmLeaveRoom(); },
    removeDevice: (el) => removeDevice(el.dataset.rid),
    continueRoom: () => { const last = loadLastRoom(); if (last) resumeRoom(last); },
    forgetLastRoom: () => { forgetRoom(null); document.getElementById('continueCard').hidden = true; },

    // Join card (guest)
    joinCancel: () => { quitRoom(); showKeypadAgain(); },
    joinNewPin: () => { quitRoom(); showKeypadAgain(); },
    joinRetry: () => { if (joinState === 'disconnected' && room && room.rid) startRejoin(true); else { leaveRoom(); connectToHost(joinPin); } },
    joinAgain: () => { leaveRoom(); connectToHost(joinPin); },
    joinBackToStart: () => {
        quitRoom();
        hideJoinOverlay();
        showScreen('screenLanding');
        setRoomEntriesVisible(false);
        keypadClear();   // "Join a Room" again must start with an empty PIN, not the old room's
        if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname);
    },
    joinStay: () => hideJoinOverlay(),
    keypadClear: () => keypadClear(),
    keypadBack: () => keypadBack(),

    // Files
    pickFiles: (el) => document.getElementById(el.dataset.target).click(),
    sendPickedFiles: (el) => { sendFiles(Array.from(el.files)); el.value = ''; },   // emptied, so the same file can be picked again
    saveFile: (el) => { const f = localFile(el.dataset.fileId); if (f) saveToDevice(f.url, f.name); },
    removeFile: (el) => removeFile(el.dataset.fileId, el.dataset.list),
    zipAll: (el) => zipAll(el.dataset.list),
    searchReceived: () => renderReceivedFilesUI(),
    searchShared: () => renderHostSharedFilesUI(),
    searchCatalog: () => renderPeerCatalog(peerCatalogFiles),
    refreshCatalog: () => {
        const host = activeConnections.find(c => c._approved);
        if (host) host.send({ type: 'catalog_request' });
        else showToast('Not connected to the host right now', 'warning');
    },
    preview: (el, e) => { e.preventDefault(); openPreviewBlobById(el.dataset.fileId); },
    requestFile: (el) => requestFileFromHost(el.dataset.fileId),
    cancelTransfer: (el) => cancelTransfer(el.dataset.transferId, el.dataset.direction),
    cancelAllTransfers: () => cancelAllTransfers(),
    closePreview: () => closePreview(),

});
