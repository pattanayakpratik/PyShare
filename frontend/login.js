/* ==========================================================================
   PyShare - Join page: PIN keypad, QR scanner, knock to join, nearby rooms
   ========================================================================== */
import { escapeHtml } from './js/core/html.js';
import { applySavedTheme } from './js/core/theme.js';
import { registerActions } from './js/core/actions.js';
import { showPyShareAlert } from './js/core/shell.js';

applySavedTheme();

let pin = "";
const pinBox = document.getElementById("pinBox");

function updateDisplay() {
    let visual = "";
    for (let i = 0; i < 4; i++) {
        if (i < pin.length) {
            visual += "•";
        } else {
            visual += '<span style="opacity:0.25;">•</span>';
        }
    }
    pinBox.innerHTML = visual;
}

// --- CAMERA QR CODE SCANNER ---
let qrStream = null;
let qrScannerInterval = null;

async function openQrScanner() {
    if (navigator.vibrate) navigator.vibrate(20);
    const modal = document.getElementById('qrScannerModal');
    const video = document.getElementById('qrVideo');
    const errorMsg = document.getElementById('qrErrorMsg');
    if (!modal || !video) return;

    modal.style.display = 'flex';
    if (errorMsg) errorMsg.style.display = 'none';

    try {
        qrStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false
        });
        video.srcObject = qrStream;
        await video.play();

        startQrFrameDetection(video);
    } catch (err) {
        console.error("Camera access error:", err);
        if (errorMsg) errorMsg.style.display = 'flex';
    }
}

function closeQrScanner() {
    const modal = document.getElementById('qrScannerModal');
    if (modal) modal.style.display = 'none';

    if (qrScannerInterval) {
        clearInterval(qrScannerInterval);
        qrScannerInterval = null;
    }

    if (qrStream) {
        qrStream.getTracks().forEach(track => track.stop());
        qrStream = null;
    }
}

function startQrFrameDetection(video) {
    if (!('BarcodeDetector' in window)) {
        return;
    }

    const barcodeDetector = new BarcodeDetector({ formats: ['qr_code'] });

    qrScannerInterval = setInterval(async () => {
        if (video.readyState < 2) return;
        try {
            const barcodes = await barcodeDetector.detect(video);
            if (barcodes && barcodes.length > 0) {
                const rawValue = barcodes[0].rawValue;
                handleScannedQrResult(rawValue);
            }
        } catch (e) {}
    }, 180);
}

function handleScannedQrResult(val) {
    if (!val) return;
    if (navigator.vibrate) navigator.vibrate([40, 50, 40]);

    closeQrScanner();

    try {
        const url = new URL(val, window.location.origin);
        const scannedPin = url.searchParams.get('pin') || url.searchParams.get('room');
        if (scannedPin && /^\d{4}$/.test(scannedPin)) {
            pin = scannedPin;
            updateDisplay();
            setTimeout(submitPin, 200);
            return;
        }
    } catch (e) {}

    const cleanDigits = val.replace(/\D/g, '');
    if (cleanDigits.length === 4) {
        pin = cleanDigits;
        updateDisplay();
        setTimeout(submitPin, 200);
    }
}

function add(digit) {
    if (pin.length < 4) {
        if (navigator.vibrate) navigator.vibrate(15);
        pin += digit;
        updateDisplay();
        if (pin.length === 4) {
            setTimeout(submitPin, 250);
        }
    }
}

function back() {
    if (navigator.vibrate) navigator.vibrate(20);
    pin = pin.slice(0, -1);
    pinBox.classList.remove('error');
    updateDisplay();
}

function clearPin() {
    if (navigator.vibrate) navigator.vibrate(25);
    pin = "";
    pinBox.classList.remove('error');
    updateDisplay();
}

// Populate device nickname from localStorage if previously set
const nicknameInput = document.getElementById('deviceNicknameInput');
if (nicknameInput) {
    try {
        const savedNickname = localStorage.getItem('pyshare_device_name');
        if (savedNickname) nicknameInput.value = savedNickname;
    } catch(e) {}
}

// Where to go after login: only same-origin paths, so ?next=https://evil.example
// (or //evil.example) can't turn the login page into an open redirect.
function safeNextUrl() {
    const next = new URLSearchParams(window.location.search).get('next') || '';
    return /^\/(?![\/\\])/.test(next) ? next : '/client';
}

async function submitPin() {
    if (!pin || pin.length < 4) return;

    pinBox.style.opacity = "0.5";

    const nickname = nicknameInput ? nicknameInput.value.trim() : '';
    if (nickname) {
        try { localStorage.setItem('pyshare_device_name', nickname); } catch(e) {}
    }

    let postBody = 'pin=' + encodeURIComponent(pin);
    if (nickname) {
        postBody += '&nickname=' + encodeURIComponent(nickname);
    }

    try {
        const res = await fetch('/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: postBody
        });

        pinBox.style.opacity = "1";

        if (res.ok) {
            if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
            window.location.href = safeNextUrl();
        } else {
            if (navigator.vibrate) navigator.vibrate([80, 50, 80]);
            pinBox.classList.add('error');
            if (res.status === 429) {
                const errTxt = await res.text();
                pinBox.innerHTML = "<span style='font-size:11px; letter-spacing:0px; color:#ef4444; font-weight:700;'>" + escapeHtml(errTxt || 'LOCKED OUT') + "</span>";
            } else {
                pinBox.innerHTML = "<span style='font-size:15px; letter-spacing:1px; color:#ef4444; font-weight:700;'>WRONG PIN</span>";
            }
            setTimeout(() => {
                clearPin();
            }, 1500);
        }
    } catch (e) {
        if (navigator.vibrate) navigator.vibrate([80, 50, 80]);
        pinBox.style.opacity = "1";
        pinBox.classList.add('error');
    }
}

// Keyboard Support
document.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
        if (e.key === 'Enter') submitPin();
        return;
    }
    if (e.key >= '0' && e.key <= '9') {
        add(e.key);
    } else if (e.key === 'Backspace') {
        back();
    } else if (e.key === 'Enter') {
        submitPin();
    } else if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
        clearPin();
    }
});

// Show Return to Rooms if running on Host machine (localhost/127.0.0.1 or verified host)
function showHostReturnControls() {
    const bar = document.getElementById('hostReturnBar');
    const cardBtn = document.getElementById('hostReturnCardBtn');
    if (bar) bar.style.display = 'flex';
    if (cardBtn) cardBtn.style.display = 'block';
}

if (['127.0.0.1', 'localhost', '::1'].includes(window.location.hostname)) {
    showHostReturnControls();
}

fetch('/api/info')
    .then(r => r.json())
    .then(data => {
        if (data && data.is_host) {
            showHostReturnControls();
        }
    })
    .catch(() => {});

// --- KNOCK / ASK HOST TO JOIN ---
let activeJoinRequestId = null;
let joinPollTimer = null;
let knockCountdownTimer = null;
let knockSecondsRemaining = 60;

async function requestToJoin() {
    const nicknameInput = document.getElementById('deviceNicknameInput');
    const nickname = nicknameInput ? nicknameInput.value.trim() : '';
    if (nickname) {
        try { localStorage.setItem('pyshare_device_name', nickname); } catch(e) {}
    }

    const btn = document.getElementById('btnKnockHost');
    if (btn) btn.disabled = true;

    try {
        const res = await fetch('/api/join/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nickname: nickname })
        });

        if (btn) btn.disabled = false;

        if (res.ok) {
            const data = await res.json();
            if (data.status === 'pending') {
                activeJoinRequestId = data.request_id;
                knockSecondsRemaining = data.expires_in || 60;
                showKnockWaitModal(nickname || 'My Device');
                startJoinPolling();
            }
        } else if (res.status === 429) {
            const errTxt = await res.text();
            if (typeof showPyShareAlert === 'function') {
                showPyShareAlert(errTxt || 'Too many requests. Please wait.', 'Knock to Join');
            } else {
                alert(errTxt || 'Too many requests. Please wait.');
            }
        } else {
            if (typeof showPyShareAlert === 'function') {
                showPyShareAlert('Failed to send join request to Host.', 'Knock to Join');
            } else {
                alert('Failed to send join request to Host.');
            }
        }
    } catch(e) {
        if (btn) btn.disabled = false;
        if (typeof showPyShareAlert === 'function') {
            showPyShareAlert('Could not reach Host server.', 'Knock to Join');
        } else {
            alert('Could not reach Host server.');
        }
    }
}

function showKnockWaitModal(deviceName) {
    const modal = document.getElementById('knockWaitModal');
    const nameEl = document.getElementById('knockDeviceName');
    if (nameEl) nameEl.innerText = deviceName;
    if (modal) modal.style.display = 'flex';

    if (knockCountdownTimer) clearInterval(knockCountdownTimer);
    updateKnockCountdownDisplay();
    knockCountdownTimer = setInterval(() => {
        knockSecondsRemaining--;
        updateKnockCountdownDisplay();
        if (knockSecondsRemaining <= 0) {
            clearInterval(knockCountdownTimer);
            cancelJoinRequest('timeout');
            if (typeof showPyShareAlert === 'function') {
                showPyShareAlert('Host approval timed out.', 'Join Request');
            } else {
                alert('Host approval timed out.');
            }
        }
    }, 1000);
}

function updateKnockCountdownDisplay() {
    const el = document.getElementById('knockCountdownText');
    if (el) el.innerText = `Expires in ${knockSecondsRemaining}s`;
}

function startJoinPolling() {
    if (joinPollTimer) clearInterval(joinPollTimer);
    joinPollTimer = setInterval(async () => {
        if (!activeJoinRequestId) {
            clearInterval(joinPollTimer);
            return;
        }
        try {
            const res = await fetch(`/api/join/status?request_id=${encodeURIComponent(activeJoinRequestId)}`);
            if (res.ok) {
                const data = await res.json();
                if (data.status === 'approved') {
                    activeJoinRequestId = null;   // joined: navigating away must not withdraw it
                    clearInterval(joinPollTimer);
                    clearInterval(knockCountdownTimer);
                    const nameEl = document.getElementById('knockDeviceName');
                    if (nameEl) nameEl.innerText = 'Approved! Connecting...';
                    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
                    window.location.href = safeNextUrl();
                } else if (data.status === 'declined') {
                    activeJoinRequestId = null;
                    clearInterval(joinPollTimer);
                    clearInterval(knockCountdownTimer);
                    hideKnockWaitModal();
                    if (typeof showPyShareAlert === 'function') {
                        showPyShareAlert('The Host declined your join request.', 'Join Request');
                    } else {
                        alert('The Host declined your join request.');
                    }
                } else if (data.status === 'expired') {
                    activeJoinRequestId = null;
                    clearInterval(joinPollTimer);
                    clearInterval(knockCountdownTimer);
                    hideKnockWaitModal();
                    if (typeof showPyShareAlert === 'function') {
                        showPyShareAlert('Join request expired.', 'Join Request');
                    } else {
                        alert('Join request expired.');
                    }
                }
            }
        } catch(e) {}
    }, 1400);
}

function hideKnockWaitModal() {
    const modal = document.getElementById('knockWaitModal');
    if (modal) modal.style.display = 'none';
    if (knockCountdownTimer) clearInterval(knockCountdownTimer);
    if (joinPollTimer) clearInterval(joinPollTimer);
}

// Withdraw the knock so it disappears from the Host's screen at once.
// reason 'timeout' (countdown ran out) shows there as expired rather than cancelled.
async function cancelJoinRequest(reason) {
    const id = activeJoinRequestId;
    activeJoinRequestId = null;
    hideKnockWaitModal();
    if (!id) return;
    try {
        await fetch('/api/join/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id, reason: reason === 'timeout' ? 'timeout' : 'cancel' }),
            keepalive: true
        });
    } catch(e) {}
}

// Leaving while waiting (Back, closing the tab, opening another page) also withdraws the knock.
// pagehide, not visibilitychange: switching apps for a moment must keep the request alive.
window.addEventListener('pagehide', () => {
    const id = activeJoinRequestId;
    if (!id) return;
    activeJoinRequestId = null;
    hideKnockWaitModal();   // if the page is restored from the back/forward cache, start clean
    const payload = JSON.stringify({ id: id, reason: 'cancel' });
    try {
        const queued = navigator.sendBeacon &&
            navigator.sendBeacon('/api/join/cancel', new Blob([payload], { type: 'application/json' }));
        if (!queued) {
            fetch('/api/join/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true });
        }
    } catch(e) {}
});

// Auto-fill and submit PIN if passed in URL query param (?pin=1234)
const urlPin = new URLSearchParams(window.location.search).get('pin');
if (urlPin && /^\d{4}$/.test(urlPin)) {
    pin = urlPin;
    updateDisplay();
    setTimeout(submitPin, 300);
} else {
    updateDisplay();
}

// Zero-Conf Local LAN Rooms Discovery Poller
async function pollLanRooms() {
    try {
        const res = await fetch('/api/lan/rooms');
        if (!res.ok) return;
        const data = await res.json();
        const container = document.getElementById('lanRoomsContainer');
        const list = document.getElementById('lanRoomsList');
        const badge = document.getElementById('lanRoomCountBadge');
        if (!container || !list) return;

        const rooms = data.rooms || [];
        if (rooms.length === 0) {
            container.style.display = 'none';
            return;
        }

        container.style.display = 'block';
        if (badge) badge.innerText = rooms.length;

        // Rooms come from unauthenticated LAN beacons: only ever link to http(s) URLs.
        const roomHref = (u) => /^https?:\/\//i.test(String(u || '')) ? escapeHtml(u) : '#';
        list.innerHTML = rooms.map(r => `
            <a href="${roomHref(r.url)}" style="display:flex; align-items:center; justify-content:space-between; padding:8px 12px; background:var(--input-bg); border:1px solid var(--border-color); border-radius:12px; text-decoration:none; color:var(--text-main); font-size:12px; transition:border-color 0.2s;">
                <div style="display:flex; flex-direction:column; min-width:0;">
                    <span style="font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(r.room || r.device || 'PyShare Host')}</span>
                    <span style="font-size:10px; color:var(--text-sub); font-family:monospace;">${escapeHtml(r.ip)}:${escapeHtml(String(r.port))}</span>
                </div>
                <span class="btn-primary" style="font-size:11px; padding:4px 10px; border-radius:8px;">Connect</span>
            </a>
        `).join('');
    } catch (e) {}
}
setInterval(pollLanRooms, 4000);
pollLanRooms();

// --- PAGE ACTIONS (shared navbar items are registered by js/core/shell.js) ---
registerActions({
    pinDigit: (el) => add(el.dataset.digit),
    pinClear: () => clearPin(),
    pinBack: () => back(),
    pinSubmit: () => submitPin(),
    openQrScanner: () => openQrScanner(),
    closeQrScanner: () => closeQrScanner(),
    knock: () => requestToJoin(),
    cancelKnock: () => cancelJoinRequest(),
});
