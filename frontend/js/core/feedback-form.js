// Help & Feedback form (sent to the developer via Formspree; GitHub Issues as the fallback).
import { showToast } from './toast.js';
import { registerActions } from './actions.js';

// Public Formspree endpoint for instant email notifications
const PUBLIC_FEEDBACK_ENDPOINT = 'https://formspree.io/f/xzedlljr';

let currentFeedbackCategory = 'bug';
let currentFeedbackRating = 5;
let isSubmittingFeedback = false;

// 1. Collect Anonymous Device Diagnostics
function getDeviceDiagnostics() {
    const ua = navigator.userAgent || '';
    let os = 'Unknown OS';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Macintosh|Mac OS/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Unknown Browser';
    if (/Edg/i.test(ua)) browser = 'Edge';
    else if (/Chrome/i.test(ua)) browser = 'Chrome';
    else if (/Safari/i.test(ua)) browser = 'Safari';
    else if (/Firefox/i.test(ua)) browser = 'Firefox';

    const screenRes = `${window.screen.width || 0}x${window.screen.height || 0}`;
    const viewportRes = `${window.innerWidth}x${window.innerHeight}`;
    const page = window.location.pathname.split('/').pop() || 'index.html';
    const isMobile = window.innerWidth <= 600 || /Android|iPhone|iPad|iPod/i.test(ua);

    return {
        os: os,
        browser: browser,
        screen: screenRes,
        viewport: viewportRes,
        deviceType: isMobile ? 'Mobile' : 'Desktop',
        page: page,
        protocol: window.location.protocol,
        host: window.location.host
    };
}

// 2. Ensure Modal is in the DOM
function ensureFeedbackModal() {
    let modal = document.getElementById('feedbackModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'feedbackModal';
    modal.className = 'modal-backdrop';
    modal.dataset.backdrop = 'closeFeedback';

    const diag = getDeviceDiagnostics();

    modal.innerHTML = `
    <div class="modal-box feedback-modal-box">
        <div class="modal-header">
            <span class="modal-title-text" style="display:flex; align-items:center; gap:8px;">
                <span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span> Help &amp; Feedback
            </span>
            <button class="icon-btn" data-action="closeFeedback" style="width:34px; height:34px; display:inline-flex; align-items:center; justify-content:center;" title="Close"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        </div>

        <div id="feedbackFormContainer" style="padding: 20px; overflow-y: auto; max-height: calc(85vh - 120px);">
            <!-- 1. Category Selector -->
            <label style="font-size: 11px; font-weight: 700; color: var(--text-sub); display: block; margin-bottom: 8px; letter-spacing: 0.5px;">
                WHAT WOULD YOU LIKE TO SHARE?
            </label>
            <div class="feedback-category-grid">
                <button type="button" class="category-chip active" id="catBtn-bug" data-action="feedbackCategory" data-category="bug">
                    <span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="6" width="8" height="14" rx="4"/><path d="M19 9h-2M7 9H5M19 15h-2M7 15H5M16 3l-2 3M8 3l2 3M12 6V3"/></svg></span> Problem / Bug
                </button>
                <button type="button" class="category-chip" id="catBtn-feature" data-action="feedbackCategory" data-category="feature">
                    <span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A7 7 0 1 0 7.5 11.5c.76.76 1.23 1.52 1.41 2.5"/></svg></span> Feature Idea
                </button>
                <button type="button" class="category-chip" id="catBtn-question" data-action="feedbackCategory" data-category="question">
                    <span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span> Question / Help
                </button>
                <button type="button" class="category-chip" id="catBtn-general" data-action="feedbackCategory" data-category="general">
                    <span><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span> General Feedback
                </button>
            </div>

            <!-- 2. Star Rating -->
            <label style="font-size: 11px; font-weight: 700; color: var(--text-sub); display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                RATE YOUR EXPERIENCE
            </label>
            <div class="star-rating-row" id="feedbackStarRow">
                <button type="button" class="star-btn active" data-rating="1" data-action="feedbackRating" title="1 Star"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                <button type="button" class="star-btn active" data-rating="2" data-action="feedbackRating" title="2 Stars"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                <button type="button" class="star-btn active" data-rating="3" data-action="feedbackRating" title="3 Stars"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                <button type="button" class="star-btn active" data-rating="4" data-action="feedbackRating" title="4 Stars"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                <button type="button" class="star-btn active" data-rating="5" data-action="feedbackRating" title="5 Stars"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                <span id="feedbackRatingLabel" style="font-size: 12px; color: var(--text-sub); margin-left: 6px; font-weight: 600;">5 / 5</span>
            </div>

            <!-- 3. Message Textarea -->
            <label for="feedbackMsg" style="font-size: 11px; font-weight: 700; color: var(--text-sub); display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                YOUR MESSAGE / PROBLEM DESCRIPTION <span style="color:var(--accent-red); font-weight:bold;">*</span>
            </label>
            <textarea id="feedbackMsg" class="feedback-textarea" placeholder="Describe the problem you faced or feature you would like to see..." maxlength="2000" data-input="feedbackCount"></textarea>
            <div class="feedback-char-count"><span id="feedbackCharCount">0</span> / 2000</div>

            <!-- 4. Optional Contact -->
            <label for="feedbackContact" style="font-size: 11px; font-weight: 700; color: var(--text-sub); display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                YOUR NAME OR CONTACT (OPTIONAL)
            </label>
            <input type="text" id="feedbackContact" class="search-input-box" placeholder="Name, Email, or Discord tag (for follow-up)" style="margin-bottom: 14px;">

            <!-- 5. Diagnostics Card (Collapsible) -->
            <div class="diag-card">
                <div class="diag-header" data-action="toggleDiagnostics">
                    <span style="display:flex; align-items:center; gap:6px;">
                        <input type="checkbox" id="includeDiagnostics" checked aria-label="Include device diagnostics">
                        <span>Include Device Diagnostics</span>
                    </span>
                    <span id="diagToggleArrow" style="font-size: 10px;">▼</span>
                </div>
                <div class="diag-content" id="diagDetails" style="display:flex;">
                    <span class="diag-badge">OS: ${diag.os}</span>
                    <span class="diag-badge">Browser: ${diag.browser}</span>
                    <span class="diag-badge">Screen: ${diag.screen}</span>
                    <span class="diag-badge">Mode: ${diag.deviceType}</span>
                </div>
            </div>

            <div id="feedbackError" style="display:none; color:var(--accent-red); font-size:12px; font-weight:600; margin-bottom:12px; text-align:center;"></div>
        </div>

        <!-- Success Screen State -->
        <div id="feedbackSuccessState" style="display:none; padding:36px 24px; text-align:center;">
            <div style="margin-bottom: 14px;"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#00e676" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div>
            <h3 style="font-size: 20px; font-weight: 800; margin-bottom: 8px;">Thank You!</h3>
            <p id="feedbackSuccessDesc" style="color: var(--text-sub); font-size: 13px; line-height: 1.5; margin-bottom: 24px; max-width: 380px; margin-left: auto; margin-right: auto;">
                Your report has been saved to the host PC's PyShare Feedback folder.
            </p>
            <div id="feedbackGhAction" style="display:none; margin-bottom: 20px;">
                <a id="feedbackGhLink" href="#" target="_blank" class="btn-secondary" style="display:inline-flex; align-items:center; gap:8px; padding:10px 18px; font-size:13px; text-decoration:none; border-radius:12px;">
                    <span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg></span> Open on GitHub Issues
                </a>
            </div>
            <button class="btn-primary" data-action="closeFeedback" style="padding:10px 28px; font-size:13px; border-radius:12px;">
                Done
            </button>
        </div>

        <div class="modal-footer" id="feedbackModalFooter">
            <button class="btn-secondary" data-action="closeFeedback">Cancel</button>
            <button class="btn-primary" id="btnSubmitFeedback" data-action="submitFeedback" style="display:flex; align-items:center; gap:6px; padding:10px 22px;">
                <span>Send Feedback</span> <span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg></span>
            </button>
        </div>
    </div>
    `;

    document.body.appendChild(modal);
    return modal;
}

// 3. Modal Open / Close Controls
export function openFeedbackModal(prefillCategory) {
    const modal = ensureFeedbackModal();
    
    // Reset form states
    document.getElementById('feedbackFormContainer').style.display = 'block';
    document.getElementById('feedbackModalFooter').style.display = 'flex';
    document.getElementById('feedbackSuccessState').style.display = 'none';
    document.getElementById('feedbackError').style.display = 'none';

    const msgBox = document.getElementById('feedbackMsg');
    if (msgBox) {
        msgBox.value = '';
        msgBox.style.borderColor = 'var(--border-color)';
    }
    const countEl = document.getElementById('feedbackCharCount');
    if (countEl) countEl.innerText = '0';

    if (prefillCategory) {
        selectFeedbackCategory(prefillCategory);
    } else {
        selectFeedbackCategory('bug');
    }
    setFeedbackRating(5);

    modal.classList.add('open');
    setTimeout(() => {
        if (msgBox) msgBox.focus();
    }, 150);
}

export function closeFeedbackModal() {
    const modal = document.getElementById('feedbackModal');
    if (modal) {
        modal.classList.remove('open');
    }
}

// 4. Category Selector
function selectFeedbackCategory(cat) {
    currentFeedbackCategory = cat;
    ['bug', 'feature', 'question', 'general'].forEach(c => {
        const btn = document.getElementById(`catBtn-${c}`);
        if (btn) {
            if (c === cat) btn.classList.add('active');
            else btn.classList.remove('active');
        }
    });

    const msg = document.getElementById('feedbackMsg');
    if (msg && !msg.value.trim()) {
        if (cat === 'bug') msg.placeholder = 'Describe what went wrong and how to reproduce it...';
        else if (cat === 'feature') msg.placeholder = 'What new feature or improvement would you love to see?';
        else if (cat === 'question') msg.placeholder = 'What question do you have about using PyShare?';
        else msg.placeholder = 'Share any thoughts, ideas, or feedback...';
    }
}

// 5. Rating Stars
function setFeedbackRating(rating) {
    currentFeedbackRating = rating;
    const stars = document.querySelectorAll('#feedbackStarRow .star-btn');
    stars.forEach((s) => {
        const val = parseInt(s.getAttribute('data-rating') || '0', 10);
        if (val <= rating) {
            s.classList.add('active');
        } else {
            s.classList.remove('active');
        }
    });
    const label = document.getElementById('feedbackRatingLabel');
    if (label) {
        label.innerText = `${rating} / 5`;
    }
}

// 6. Character Counter
function updateFeedbackCount() {
    const msg = document.getElementById('feedbackMsg');
    const countEl = document.getElementById('feedbackCharCount');
    if (msg && countEl) {
        countEl.innerText = msg.value.length;
    }
}

// 7. Toggle Diagnostics Preview
function toggleDiagnosticsView() {
    const details = document.getElementById('diagDetails');
    const arrow = document.getElementById('diagToggleArrow');
    if (details) {
        if (details.style.display === 'none') {
            details.style.display = 'flex';
            if (arrow) arrow.innerText = '▼';
        } else {
            details.style.display = 'none';
            if (arrow) arrow.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
        }
    }
}

// 8. Submit Feedback
async function submitFeedback() {
    if (isSubmittingFeedback) return;

    const msgEl = document.getElementById('feedbackMsg');
    const contactEl = document.getElementById('feedbackContact');
    const diagCheck = document.getElementById('includeDiagnostics');
    const errEl = document.getElementById('feedbackError');
    const submitBtn = document.getElementById('btnSubmitFeedback');

    const message = (msgEl ? msgEl.value : '').trim();

    if (!message) {
        if (errEl) {
            errEl.innerText = 'Please enter a message or problem description.';
            errEl.style.display = 'block';
        }
        if (msgEl) {
            msgEl.style.borderColor = 'var(--accent-red)';
            msgEl.focus();
        }
        return;
    }

    if (errEl) errEl.style.display = 'none';
    isSubmittingFeedback = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>Submitting...</span>';
    }

    const contact = (contactEl ? contactEl.value : '').trim();
    const includeDiag = diagCheck ? diagCheck.checked : true;
    const diagnostics = includeDiag ? getDeviceDiagnostics() : {};

    const payload = {
        category: currentFeedbackCategory,
        rating: currentFeedbackRating,
        message: message,
        contact: contact,
        device: diagnostics
    };

    let submitted = false;

    // Send directly to Public Formspree Endpoint (Delivered to developer inbox)
    if (PUBLIC_FEEDBACK_ENDPOINT) {
        try {
            const formspreePayload = {
                category: currentFeedbackCategory.toUpperCase(),
                rating: `${currentFeedbackRating} / 5 ⭐`,
                message: message,
                contact: contact || 'Anonymous',
                _subject: `[PyShare Feedback] ${currentFeedbackCategory.toUpperCase()} (${currentFeedbackRating}/5 ⭐)`,
                os: diagnostics.os || 'Unknown',
                browser: diagnostics.browser || 'Unknown',
                screen: diagnostics.screen || 'Unknown',
                mode: diagnostics.deviceType || 'Web'
            };
            if (contact && contact.includes('@')) {
                formspreePayload._replyto = contact;
                formspreePayload.email = contact;
            }
            const pubRes = await fetch(PUBLIC_FEEDBACK_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify(formspreePayload)
            });
            if (pubRes.ok) {
                submitted = true;
            }
        } catch (err) {
            submitted = false;
        }
    }

    // Prepare GitHub Issue pre-fill link as fallback if offline
    const issueTitle = encodeURIComponent(`[${currentFeedbackCategory.toUpperCase()}] ${message.slice(0, 50)}`);
    const diagStr = includeDiag ? ('\n\n### System Diagnostics\n```json\n' + JSON.stringify(diagnostics, null, 2) + '\n```') : '';
    const issueBody = encodeURIComponent(
        `### Category\n${currentFeedbackCategory.toUpperCase()}\n\n` +
        `### Rating\n${currentFeedbackRating} / 5 ⭐\n\n` +
        `### Description\n${message}\n\n` +
        (contact ? `### Contact\n${contact}\n` : '') +
        diagStr
    );
    const ghUrl = `https://github.com/pattanayakpratik/PyShare/issues/new?title=${issueTitle}&body=${issueBody}`;

    // Show Success State
    document.getElementById('feedbackFormContainer').style.display = 'none';
    document.getElementById('feedbackModalFooter').style.display = 'none';
    const successBox = document.getElementById('feedbackSuccessState');
    const successDesc = document.getElementById('feedbackSuccessDesc');
    const ghAction = document.getElementById('feedbackGhAction');
    const ghLink = document.getElementById('feedbackGhLink');

    if (submitted) {
        if (successDesc) {
            successDesc.innerText = 'Thank you! Your feedback has been sent directly to the PyShare developer.';
        }
        if (ghAction) ghAction.style.display = 'none';
        showToast('Feedback sent! Thank you', 'success');
    } else {
        if (successDesc) {
            successDesc.innerText = 'Could not reach the feedback service. Please check your internet connection or open an issue on GitHub directly:';
        }
        if (ghAction) ghAction.style.display = 'block';
        if (ghLink) ghLink.href = ghUrl;
        showToast('Please submit on GitHub Issues', 'warning');
    }

    if (successBox) successBox.style.display = 'block';

    isSubmittingFeedback = false;
    if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Send Feedback</span> <span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg></span>';
    }
}

// Global Escape Key Listener for Feedback Modal
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeFeedbackModal();
    }
});


registerActions({
    closeFeedback: () => closeFeedbackModal(),
    feedbackCategory: (el) => selectFeedbackCategory(el.dataset.category),
    feedbackRating: (el) => setFeedbackRating(Number(el.dataset.rating) || 5),
    feedbackCount: () => updateFeedbackCount(),
    // The checkbox inside the header only ticks; the rest of the header shows/hides the details
    toggleDiagnostics: (el, e) => { if (!(e.target instanceof Element && e.target.closest('input'))) toggleDiagnosticsView(); },
    submitFeedback: () => submitFeedback(),
});
