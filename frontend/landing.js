/* ==========================================================================
   PyShare - Room selector (the Host PC's home page): create a room or join another one
   ========================================================================== */
import { escapeHtml } from './js/core/html.js';
import { applySavedTheme } from './js/core/theme.js';
import { registerActions } from './js/core/actions.js';
import { showPyShareConfirm, closeNavMenu } from './js/core/shell.js';

applySavedTheme();

// Live Server IP fetch with privacy masking by default
let isLandingIpHidden = true;
let realLandingIp = "";
let realLandingPort = "";
let currentServerIp = "Detecting...";

function updateLandingDisplay() {
    const hostIpEl = document.getElementById('host-ip');
    const toggleBtn = document.getElementById('btnToggleLandingIp');
    if (!hostIpEl) return;
    if (!realLandingIp) {
        hostIpEl.innerText = "Detecting...";
        return;
    }
    if (isLandingIpHidden) {
        hostIpEl.innerText = `••••••••:${realLandingPort}`;
        if (toggleBtn) {
            toggleBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
            toggleBtn.title = "Show IP";
        }
    } else {
        hostIpEl.innerText = `${realLandingIp}:${realLandingPort}`;
        if (toggleBtn) {
            toggleBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
            toggleBtn.title = "Hide IP";
        }
    }
}

function toggleLandingIp(e) {
    if (e) e.stopPropagation();
    isLandingIpHidden = !isLandingIpHidden;
    updateLandingDisplay();
}

async function fetchServerInfo() {
    try {
        const res = await fetch('/api/info');
        if (res.ok) {
            const data = await res.json();
            if (data && data.ip && data.port) {
                realLandingIp = data.ip;
                realLandingPort = data.port;
                currentServerIp = `${data.ip}:${data.port}`;
                updateLandingDisplay();
            }
        }
    } catch(e) {}
}
fetchServerInfo();

function copyHostIp() {
    if (currentServerIp && currentServerIp !== "Detecting...") {
        const fullUrl = `http://${currentServerIp}`;
        navigator.clipboard.writeText(fullUrl).then(() => {
            const el = document.getElementById('host-ip');
            if (el) {
                const original = el.innerText;
                el.innerText = "COPIED!";
                setTimeout(() => { updateLandingDisplay(); }, 1500);
            }
        }).catch(() => {});
    }
}

function disconnectServer() {
    showPyShareConfirm({
        title: "PyShare",
        message: "Stop PyShare server? All connections will be terminated.",
        confirmText: "Stop Server",
        isDanger: true,
        onConfirm: () => {
            fetch("/shutdown").finally(() => {
                window.close();
                document.body.innerHTML = `
                    <div style="display:flex;height:100vh;align-items:center;justify-content:center;background:#060913;color:#f8fafc;font-family:sans-serif;text-align:center;">
                        <div>
                            <h1 style="font-size:24px;margin-bottom:8px;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><rect x="9" y="9" width="6" height="6"/></svg> PyShare Server Stopped</h1>
                            <p style="color:#94a3b8;font-size:14px;">The local server has terminated safely. You can close this window.</p>
                        </div>
                    </div>`;
            });
        }
    });
}

// Screen switching
function openJoinScreen() {
    document.getElementById('screenLanding').style.display = 'none';
    document.getElementById('screenKeypad').style.display = 'flex';
    clearPin();
}

function backToLanding() {
    document.getElementById('screenKeypad').style.display = 'none';
    document.getElementById('screenLanding').style.display = 'flex';
    clearPin();
}

// Keypad PIN Logic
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
    if (pinBox) pinBox.innerHTML = visual;
}

function add(digit) {
    if (pin.length < 4) {
        pin += digit;
        updateDisplay();
        if (pin.length === 4) {
            setTimeout(submitPin, 250);
        }
    }
}

function back() {
    pin = pin.slice(0, -1);
    if (pinBox) pinBox.classList.remove('error');
    updateDisplay();
}

function clearPin() {
    pin = "";
    if (pinBox) pinBox.classList.remove('error');
    updateDisplay();
}

async function submitPin() {
    if (!pin || pin.length < 4) return;

    const customHost = (document.getElementById('customHostInput')?.value || '').trim();
    if (customHost) {
        // If connecting to another host IP
        const targetUrl = customHost.startsWith('http') ? customHost : `http://${customHost}`;
        window.location.href = `${targetUrl}/login.html?pin=${encodeURIComponent(pin)}`;
        return;
    }

    if (pinBox) pinBox.style.opacity = "0.5";

    try {
        const res = await fetch('/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'pin=' + encodeURIComponent(pin)
        });

        if (pinBox) pinBox.style.opacity = "1";

        if (res.ok) {
            window.location.href = '/client';
        } else {
            if (pinBox) {
                pinBox.classList.add('error');
                if (res.status === 429) {
                    const errTxt = await res.text();
                    pinBox.innerHTML = "<span style='font-size:11px; letter-spacing:0px; color:#ef4444; font-weight:700;'>" + escapeHtml(errTxt || 'LOCKED OUT') + "</span>";
                } else {
                    pinBox.innerHTML = "<span style='font-size:15px; letter-spacing:1px; color:#ef4444; font-weight:700;'>WRONG PIN</span>";
                }
            }
            setTimeout(() => {
                clearPin();
            }, 1500);
        }
    } catch (e) {
        if (pinBox) {
            pinBox.style.opacity = "1";
            pinBox.classList.add('error');
        }
    }
}

// Keyboard Support
document.addEventListener('keydown', (e) => {
    if (document.getElementById('screenKeypad').style.display !== 'none') {
        if (e.target && e.target.tagName === 'INPUT') return;
        if (e.key >= '0' && e.key <= '9') {
            add(e.key);
        } else if (e.key === 'Backspace') {
            back();
        } else if (e.key === 'Enter') {
            submitPin();
        } else if (e.key === 'Escape') {
            backToLanding();
        } else if (e.key.toLowerCase() === 'c') {
            clearPin();
        }
    }
});

updateDisplay();

// --- PAGE ACTIONS (shared navbar items are registered by js/core/shell.js) ---
registerActions({
    shutdownServer: () => { disconnectServer(); closeNavMenu(); },
    copyHostIp: () => copyHostIp(),
    toggleLandingIp: (el, e) => toggleLandingIp(e),
    openJoinScreen: () => openJoinScreen(),
    backToLanding: () => backToLanding(),
    pinDigit: (el) => add(el.dataset.digit),
    pinClear: () => clearPin(),
    pinBack: () => back(),
    pinSubmit: () => submitPin(),
});
