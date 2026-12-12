/* ==========================================================================
   PyShare - WebRTC Peer-to-Peer Transfer Engine
   Direct Device-to-Device • Zero App Install • Works across any browser
   ========================================================================== */

import { escapeHtml } from './js/core/html.js';
import { formatSize, getCategory } from './js/core/format.js';
import { getSmartIcon } from './js/core/icons.js';
import { showToast } from './js/core/toast.js';
import { applySavedTheme } from './js/core/theme.js';
import { registerActions } from './js/core/actions.js';
import { copyToClipboard, copyChatMessage, chatMessageHtml } from './js/core/chat.js';
import { queueItemHtml, setQueueItemState, setCancelAllVisible } from './js/core/upload-queue.js';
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
let lastSpeedCheck = Date.now();
let lastSpeedLoaded = 0;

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

// Start as Mobile Host
function startHostMode() {
    isHost = true;
    currentPin = Math.floor(1000 + Math.random() * 9000).toString();
    const peerId = 'pyshare-v4-' + currentPin;

    document.getElementById('screenLanding').style.display = 'none';
    document.getElementById('screenHost').style.display = 'flex';
    resetChat();
    setChatEntryVisible(true);
    document.getElementById('hostPinDisplay').innerText = currentPin;
    generateHostQR(currentPin);
    updateConnectionStatus('Ready! Waiting for device to scan...', 'blue');

    try {
        peer = new Peer(peerId, PEER_CONFIG);

        peer.on('open', (id) => {
            updateConnectionStatus('Ready! Waiting for device to scan...', 'blue');
            generateHostQR(currentPin);
            showToast(`Room PIN created: ${currentPin}`, 'key');
        });

        peer.on('connection', (conn) => {
            setupConnectionHandlers(conn);
        });

        peer.on('error', (err) => {
            if (err.type === 'unavailable-id') {
                // Pin collision, retry with new pin
                startHostMode();
            } else {
                showToast(`P2P notice: ${err.type}`, 'warning');
            }
        });
    } catch (e) {
        showToast('WebRTC initialization failed', 'error');
    }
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

    const linkEl = document.getElementById('hostShareLink');
    if (linkEl) {
        linkEl.innerText = shareUrl;
        linkEl.dataset.url = shareUrl;
    }
}

// Copy Share Link
function copyShareLink() {
    const linkEl = document.getElementById('hostShareLink');
    const url = linkEl ? linkEl.dataset.url : (window.location.origin + window.location.pathname + '?room=' + currentPin);
    if (!url) return;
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
    document.getElementById('screenKeypad').style.display = 'none';
    document.getElementById('screenClient').style.display = 'flex';
    updateClientStatus('Connecting to peer...', 'yellow');
    joinPin = pin;
    resetChat();
    setChatEntryVisible(true);
    showJoinState('connecting');

    const targetPeerId = 'pyshare-v4-' + pin;

    try {
        const thisPeer = new Peer(PEER_CONFIG);
        peer = thisPeer;

        thisPeer.on('open', () => {
            if (peer !== thisPeer) return;   // left or retried meanwhile
            const conn = thisPeer.connect(targetPeerId, {
                reliable: true
            });
            joinConn = conn;
            setupConnectionHandlers(conn);
        });

        thisPeer.on('error', (err) => {
            if (peer !== thisPeer) return;
            updateClientStatus('Connection failed. Check PIN.', 'red');
            leaveRoom();
            showJoinState('failed', joinErrorText(err));
        });

        // No answer at all (e.g. the room's device is offline): don't spin forever
        joinTimers.push(setTimeout(() => {
            if (peer !== thisPeer || joinState !== 'connecting') return;
            updateClientStatus('Connection failed. Check PIN.', 'red');
            leaveRoom();
            showJoinState('failed', `No answer from room ${pin}. Check the PIN, and that the host still has the room open.`);
        }, 15000));
    } catch (e) {
        showJoinState('failed', "This browser can't make direct connections. Try Chrome, Edge or Safari.");
    }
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
        waiting: { icon: 'wait', title: 'Waiting for the host to accept',
            text: detail || `The host sees “${deviceDisplayName()}” and needs to tap Allow.`, secondary: ['Cancel', 'joinCancel'] },
        declined: { icon: 'stop', title: 'The host declined', text: 'Ask them to try again, or join a different room.',
            primary: ['Try again', 'joinRetry'], secondary: ['Enter another PIN', 'joinNewPin'] },
        failed: { icon: 'stop', title: `Couldn't reach room ${joinPin}`, text: detail || 'Check the PIN, and that the host still has the room open.',
            primary: ['Try again', 'joinRetry'], secondary: ['Enter another PIN', 'joinNewPin'] },
        disconnected: { icon: 'unplug', title: 'The host disconnected', text: 'Files you already received are still on this page.',
            primary: ['Back to start', 'joinBackToStart'], secondary: ['Stay here', 'joinStay'] },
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
    setChatEntryVisible(false);
    document.getElementById('screenClient').style.display = 'none';
    document.getElementById('screenKeypad').style.display = 'flex';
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
    const el = document.getElementById('p2pDeviceNameText');
    if (el) el.textContent = deviceDisplayName();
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
            conn._approved = true;
            if (!activeConnections.includes(conn)) activeConnections.push(conn);
            try { conn.send({ type: 'join_accepted', name: deviceDisplayName() }); } catch (e) {}
            updateConnectionStatus(`Connected to ${conn._peerName || 'device'}!`, 'green');
            document.getElementById('hostConnectedBadge').style.display = 'flex';
            showToast('Peer connected! Ready to transfer.', 'success');
            syncSharedFilesToPeer(conn);  // Send the current shared-files catalog
            sendChatHistory(conn);        // ...and the chat so far
            renderChat();
        } else {
            try { conn.send({ type: 'join_declined' }); } catch (e) {}
            setTimeout(() => { try { conn.close(); } catch (e) {} }, 400);
            showToast(`Declined ${label}`, 'error');
        }
    });
}

function markJoinedHost(conn, hostName) {
    conn._approved = true;
    if (hostName) conn._peerName = hostName;
    if (!activeConnections.includes(conn)) activeConnections.push(conn);
    updateClientStatus(`Connected to ${hostName || 'Host'}!`, 'green');
    hideJoinOverlay();
    renderChat();
    showToast(hostName ? `Connected to ${hostName}` : 'Connected! Ready to transfer.', 'success');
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
            updateClientStatus('Waiting for Host to accept...', 'yellow');
            try { conn.send({ type: 'join_request', device: describeThisDevice(), name: getDeviceName() }); } catch (e) {}
            if (conn === joinConn) {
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
        if (isHost && !conn._approved) {
            // Until approved, the only thing a device may send is its introduction.
            if (data && data.type === 'join_request') {
                // The guest's chosen name (if any) first, then what kind of device it is
                const name = cleanDeviceName(data.name);
                const kind = cleanDeviceName(data.device);
                conn._peerName = name || kind || 'device';
                askHostToApprove(conn, name && kind ? `${name} · ${kind}` : (name || kind));
            }
            return;
        }
        if (!isHost && !conn._approved) {
            if (data && data.type === 'join_declined') {
                conn._declined = true;
                updateClientStatus('Host declined the connection', 'red');
                clearJoinTimers();
                showJoinState('declined');
                return;
            }
            // 'join_accepted', or any data from a host on an older version, means we're in.
            markJoinedHost(conn, data && data.type === 'join_accepted' ? cleanDeviceName(data.name) : '');
            if (data && data.type === 'join_accepted') return;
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
            if (activeConnections.length === 0) {
                updateConnectionStatus('Ready! Waiting for device to scan...', 'blue');
                document.getElementById('hostConnectedBadge').style.display = 'none';
            }
            if (wasApproved) showToast('Peer disconnected', 'warning');
        } else {
            if (!conn._declined && !conn._leaving) {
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
        el.innerHTML = `<span class="status-dot" style="background:${color === 'green' ? 'var(--accent-green)' : color === 'yellow' ? 'var(--accent-yellow, #eab308)' : 'var(--accent-red)'}"></span> <span>${escapeHtml(text)}</span>`;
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
                blob: blob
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

            try {
                const a = document.createElement('a');
                a.href = objectUrl;
                a.download = fileRecord.name;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            } catch (e) {}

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
        (Array.isArray(msg.messages) ? msg.messages.slice(-MAX_CHAT_MESSAGES) : []).forEach(m => addChatMessage(normalizeChat(m, conn)));
        renderChat();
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

    // Allow Host to stage files in "Shared by You" even before a peer connects
    if (activeConnections.length === 0 && !isHost) {
        showToast('No peer connected yet. Scan QR code to connect!', 'warning');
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
                file: file
            });
            renderHostSharedFilesUI();

            // Sync updated catalog to all connected peers
            if (activeConnections.length > 0) {
                activeConnections.forEach(conn => {
                    syncSharedFilesToPeer(conn);
                });
            }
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
        if (activeConnections.length === 0) {
            showToast('Files staged! They will sync as soon as a peer connects.', 'success');
        } else {
            showToast(`Shared ${files.length} file${files.length > 1 ? 's' : ''} with peer!`, 'success');
        }
    }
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
        markQueueDone(fileId);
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
            updateQueueProgress(fileId, offset, totalSize);
        }
    }

    conn.send({
        type: 'file_end',
        id: fileId
    });
    markQueueDone(fileId);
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
        ext: f.ext
    }));
    conn.send({
        type: 'files_catalog',
        files: catalog
    });
}

async function requestFileFromHost(fileId) {
    if (activeConnections.length === 0) {
        showToast('No active peer connection', 'warning');
        return;
    }

    // Check 1: Already downloaded? Save immediately from memory without network transfer
    const existing = receivedFilesList.find(f => f.id === fileId);
    if (existing && existing.url) {
        showToast(`Downloading ${existing.name}...`, 'save');
        const a = document.createElement('a');
        a.href = existing.url;
        a.download = existing.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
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
    if (!target) return;

    cancelledIncoming.delete(fileId);   // asked for again: accept it this time
    pendingFileRequests.add(fileId);
    updateCatalogButtonState(fileId, 'pending');

    // Stream large files directly to disk using File System Access API if supported
    if (window.showSaveFilePicker && target.size > 50 * 1024 * 1024) {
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
    const drawer = document.getElementById('floatingQueue');
    if (drawer) drawer.style.display = 'flex';
}

function renderQueueItem(id, filename, totalSize, direction, statusText = '') {
    lastSpeedLoaded = 0;
    lastSpeedCheck = Date.now();
    const list = document.getElementById('queueItemsList');
    if (!list) return;

    // Reuse the row if it exists (a waiting file that now starts)
    let el = document.getElementById('q_' + id);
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
    updateCancelAll();
}

function updateCancelAll() {
    setCancelAllVisible(!!document.querySelector('#queueItemsList .queue-cancel-btn'));
}

let lastQueueProgressUpdate = 0;
let queueProgressTrail = null;
function updateQueueProgress(id, current, total) {
    clearTimeout(queueProgressTrail);
    if (current < total && Date.now() - lastQueueProgressUpdate < 100) {
        // Throttled: still show this value if nothing newer comes (otherwise a paused transfer shows an old %)
        queueProgressTrail = setTimeout(() => updateQueueProgress(id, current, total), 120);
        return;
    }
    lastQueueProgressUpdate = Date.now();
    const row = document.getElementById('q_' + id);
    if (!row || row.matches('.is-done, .is-cancelled, .is-error')) return;   // finished rows keep their final text
    const bar = document.getElementById('q_bar_' + id);
    const status = document.getElementById('q_status_' + id);
    const speedEl = document.getElementById('queueSpeed');

    const pct = Math.min(100, Math.round((current / total) * 100));
    if (bar) bar.style.width = pct + '%';
    if (status) status.innerText = `${pct}% • ${formatSize(current)}`;

    // Speed calculation
    const now = Date.now();
    const timeDiff = (now - lastSpeedCheck) / 1000;
    if (timeDiff >= 0.5 && speedEl) {
        if (current < lastSpeedLoaded) {
            lastSpeedLoaded = 0;
        }
        const bytesDiff = current - lastSpeedLoaded;
        const speed = bytesDiff / timeDiff;
        speedEl.innerText = `${formatSize(Math.max(0, speed))}/s`;
        lastSpeedCheck = now;
        lastSpeedLoaded = current;
    }
}

// A row's final state ('done', 'cancelled', 'error'); it leaves the list a moment later
function finishQueueItem(id, state, text) {
    const el = document.getElementById('q_' + id);
    if (!el) return;
    setQueueItemState(el, state, text);

    // Reset speed calculation for subsequent transfers (the speed shows 0 only when nothing else is running)
    lastSpeedLoaded = 0;
    lastSpeedCheck = Date.now();
    const speedEl = document.getElementById('queueSpeed');
    if (speedEl && !document.querySelector('#queueItemsList .queue-cancel-btn')) speedEl.innerText = '0 B/s';
    updateCancelAll();

    clearTimeout(el._removeTimer);
    el._removeTimer = setTimeout(() => {
        el.remove();
        const list = document.getElementById('queueItemsList');
        if (list && list.children.length === 0) {
            const drawer = document.getElementById('floatingQueue');
            if (drawer) drawer.style.display = 'none';
        }
        updateCancelAll();
    }, state === 'done' ? 2500 : 3500);
}

function markQueueDone(id) {
    finishQueueItem(id, 'done', 'Complete');
}

// --- FILE LIST RENDERING ---
function renderHostSharedFilesUI() {
    const list = document.getElementById('hostSharedFileList');
    if (!list) return;

    if (sharedFilesList.length === 0) {
        list.innerHTML = `<li class="empty-state">No files shared yet</li>`;
        return;
    }

    list.innerHTML = sharedFilesList.map(f => `
        <li class="file-row">
            <div class="file-icon">${getSmartIcon(f.category, f.ext)}</div>
            <div class="file-details">
                <span class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                <div class="file-size">${formatSize(f.size)}</div>
            </div>
        </li>
    `).join('');
}

function renderReceivedFilesUI() {
    const listHost = document.getElementById('receivedFileList');
    const listClient = document.getElementById('receivedFileListClient');
    const targets = [listHost, listClient].filter(Boolean);

    targets.forEach(list => {
        if (receivedFilesList.length === 0) {
            list.innerHTML = `<li class="empty-state">No files received yet</li>`;
            return;
        }

        list.innerHTML = receivedFilesList.map(f => `
            <li class="file-row">
                <div class="file-icon ${/^[a-z]+$/.test(f.category || '') ? 'cat-' + f.category : ''}">${getSmartIcon(f.category, f.ext)}</div>
                <div class="file-details">
                    <a href="#" data-action="preview" data-file-id="${escapeHtml(f.id)}" class="file-name" title="${escapeHtml(f.name)}">
                        ${escapeHtml(f.name)}
                    </a>
                    <div class="file-size">${formatSize(f.size)}</div>
                </div>
                <div class="file-actions">
                    <button class="action-circle-btn" data-action="preview" data-file-id="${escapeHtml(f.id)}" title="Preview"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
                    <a href="${f.url}" download="${escapeHtml(f.name)}" class="action-circle-btn" title="Download"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></a>
                </div>
            </li>
        `).join('');
    });
}

function renderPeerCatalog(files) {
    peerCatalogFiles = files || [];
    const list = document.getElementById('peerCatalogList');
    if (!list) return;

    if (!files || files.length === 0) {
        list.innerHTML = `<li class="empty-state">Host has not added files yet</li>`;
        return;
    }

    list.innerHTML = files.map(f => {
        const isDownloaded = receivedFilesList.some(rf => rf.id === f.id);
        const isTransferring = !!activeTransfers[f.id];
        const isPending = pendingFileRequests.has(f.id);

        let view = catalogButtonView('idle');
        if (isDownloaded) {
            view = catalogButtonView('downloaded');
        } else if (isTransferring) {
            const tr = activeTransfers[f.id];
            view = catalogButtonView('downloading', tr ? (tr.receivedBytes / (tr.meta?.size || 1)) * 100 : 0);
        } else if (isPending) {
            view = catalogButtonView('pending');
        }
        const catClass = /^[a-z]+$/.test(f.category || '') ? `cat-${f.category}` : '';

        return `
            <li class="file-row">
                <div class="file-icon ${catClass}">${getSmartIcon(f.category, f.ext)}</div>
                <div class="file-details">
                    <span class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                    <div class="file-size">${formatSize(f.size)}</div>
                </div>
                <div class="file-actions">
                    <button type="button" id="btn_dl_${escapeHtml(f.id)}" class="action-circle-btn catalog-dl-btn ${view.cls}" ${view.disabled ? 'disabled' : ''} data-action="requestFile" data-file-id="${escapeHtml(f.id)}" title="${view.label}" aria-label="${view.label}">${view.html}</button>
                </div>
            </li>
        `;
    }).join('');
}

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
    return { cls: 'is-primary', html: CATALOG_ICONS.download, label: 'Download', disabled: false };
}

function updateCatalogButtonState(fileId, state, pct = 0) {
    const btn = document.getElementById('btn_dl_' + fileId);
    if (!btn) return;
    const view = catalogButtonView(state, pct);
    btn.className = `action-circle-btn catalog-dl-btn ${view.cls}`;
    btn.disabled = view.disabled;
    btn.innerHTML = view.html;
    btn.title = view.label;
    btn.setAttribute('aria-label', view.label);
    btn.removeAttribute('style');
}

// --- LIGHTBOX PREVIEW MODAL ---
function openPreviewBlobById(fileId) {
    const f = receivedFilesList.find(item => item.id === fileId);
    if (f) {
        openPreviewBlob(f.name, f.category, f.url, f.size);
    }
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
let chatMessages = [];   // { id, text, sender, fromHost, ts, own }
let chatUnread = 0;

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
        ts: Number(raw.ts) || Date.now(),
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

function isChatOpen() {
    const modal = document.getElementById('clipboardModal');
    return !!modal && modal.classList.contains('open');
}

function renderChat() {
    const count = document.getElementById('chatMessageCount');
    if (count) count.textContent = `${chatMessages.length}/${MAX_CHAT_MESSAGES}`;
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
        timeText: new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
    if (!addChatMessage(m)) return;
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

function sendChat() {
    const input = document.getElementById('clipboardInput');
    const text = input ? input.value.trim() : '';
    if (!text) return;
    const targets = activeConnections.filter(c => c._approved);
    if (!targets.length) {
        showToast('No device connected yet', 'warning');
        return;
    }
    const m = { id: newChatId(), text: text.slice(0, 5000), sender: deviceDisplayName(), fromHost: isHost, ts: Date.now(), own: true };
    addChatMessage(m);
    const out = { type: 'chat', id: m.id, text: m.text, sender: m.sender, fromHost: m.fromHost, ts: m.ts };
    targets.forEach(c => { try { c.send(out); } catch (e) {} });
    input.value = '';
    renderChat();
}

function toggleChat(open) {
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

// A new room starts with an empty chat
function resetChat() {
    chatMessages = [];
    chatUnread = 0;
    updateChatBadges();
    renderChat();
}

// The chat buttons only make sense inside a room
function setChatEntryVisible(visible) {
    document.querySelectorAll('[data-chat-entry]').forEach(el => { el.hidden = !visible; });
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

// Drag & Drop Support for Desktop Web Browsers
function setupDragAndDrop() {
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('drop', (e) => e.preventDefault(), false);

    const zones = [document.getElementById('hostDropZone'), document.getElementById('clientDropZone')];
    zones.forEach((zone) => {
        if (!zone) return;
        zone.addEventListener('dragenter', (e) => {
            e.preventDefault();
            zone.classList.add('dragover');
        }, false);
        zone.addEventListener('dragover', (e) => {
            e.preventDefault();
            zone.classList.add('dragover');
        }, false);
        zone.addEventListener('dragleave', (e) => {
            e.preventDefault();
            zone.classList.remove('dragover');
        }, false);
        zone.addEventListener('drop', (e) => {
            e.preventDefault();
            zone.classList.remove('dragover');
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                sendFiles(e.dataTransfer.files);
            }
        }, false);
    });
}

// Auto-check URL for ?room=XXXX or ?mode=host on page load & setup drag/drop
window.addEventListener('DOMContentLoaded', () => {
    setupDragAndDrop();
    renderDeviceName();
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam && roomParam.length === 4) {
        startJoinMode(roomParam);
    } else if (params.get('mode') === 'host') {
        startHostMode();
    }
});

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
    copyChatMessage: (el) => copyChatMessage(el, el.dataset.text),

    // Rooms
    startHost: () => startHostMode(),
    startJoin: () => startJoinMode(),
    copyShareLink: () => copyShareLink(),
    keypadDigit: (el) => keypadAdd(el.dataset.digit),

    // Join card (guest)
    joinCancel: () => { leaveRoom(); showKeypadAgain(); },
    joinNewPin: () => { leaveRoom(); showKeypadAgain(); },
    joinRetry: () => { leaveRoom(); connectToHost(joinPin); },
    joinBackToStart: () => {
        leaveRoom();
        hideJoinOverlay();
        document.getElementById('screenClient').style.display = 'none';
        document.getElementById('screenLanding').style.display = 'flex';
        setChatEntryVisible(false);
        keypadClear();   // "Join a Room" again must start with an empty PIN, not the old room's
        if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname);
    },
    joinStay: () => hideJoinOverlay(),
    keypadClear: () => keypadClear(),
    keypadBack: () => keypadBack(),

    // Files
    pickFiles: (el) => document.getElementById(el.dataset.target).click(),
    sendPickedFiles: (el) => sendFiles(el.files),
    preview: (el, e) => { e.preventDefault(); openPreviewBlobById(el.dataset.fileId); },
    requestFile: (el) => requestFileFromHost(el.dataset.fileId),
    cancelTransfer: (el) => cancelTransfer(el.dataset.transferId, el.dataset.direction),
    cancelAllTransfers: () => cancelAllTransfers(),
    closePreview: () => closePreview(),

});
