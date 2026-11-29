// PyShare's own alert / confirm / prompt dialogs (never the browser's unthemed "127.0.0.1:8010 says" boxes).
import { showToast } from './toast.js';

export function showPyShareConfirm({
    title = 'PyShare',
    message = 'Are you sure?',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    isDanger = false,
    onConfirm = null,
    onCancel = null
} = {}) {
    return new Promise((resolve) => {
        let modal = document.getElementById('pyshareConfirmModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'pyshareConfirmModal';
            modal.className = 'modal-backdrop';
            modal.style.zIndex = '10005';
            modal.innerHTML = `
                <div class="modal-box" style="max-width: 440px; padding: 0; border-radius: 20px; overflow: hidden; box-shadow: 0 16px 48px rgba(0,0,0,0.6);">
                    <div class="modal-header" style="padding: 16px 20px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border-color);">
                        <div style="display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 15px; color: var(--text-main);">
                            <img src="app_icon.png" alt="PyShare" style="width: 22px; height: 22px; border-radius: 5px; object-fit: contain;">
                            <span id="pyshareConfirmTitle">PyShare</span>
                        </div>
                        <button type="button" class="action-circle-btn" id="pyshareConfirmCloseBtn" style="width: 28px; height: 28px; font-size: 12px; cursor: pointer; display:inline-flex; align-items:center; justify-content:center;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
                    </div>
                    <div style="padding: 22px 20px; color: var(--text-sub); font-size: 14px; line-height: 1.5;" id="pyshareConfirmMessage">
                    </div>
                    <div class="modal-footer" style="padding: 14px 20px; display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-color);">
                        <button type="button" class="btn-secondary" id="pyshareConfirmCancelBtn" style="padding: 8px 18px; font-size: 13px; font-weight: 600; border-radius: 10px; cursor: pointer;">Cancel</button>
                        <button type="button" class="btn-primary" id="pyshareConfirmOkBtn" style="padding: 8px 20px; font-size: 13px; font-weight: 700; border-radius: 10px; cursor: pointer;">Confirm</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const titleEl = document.getElementById('pyshareConfirmTitle');
        const msgEl = document.getElementById('pyshareConfirmMessage');
        const okBtn = document.getElementById('pyshareConfirmOkBtn');
        const cancelBtn = document.getElementById('pyshareConfirmCancelBtn');
        const closeBtn = document.getElementById('pyshareConfirmCloseBtn');

        titleEl.innerText = title || 'PyShare';
        msgEl.innerText = message || '';
        okBtn.innerText = confirmText || 'Confirm';

        if (cancelText) {
            cancelBtn.style.display = 'inline-block';
            cancelBtn.innerText = cancelText;
        } else {
            cancelBtn.style.display = 'none';
        }

        if (isDanger) {
            okBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
            okBtn.style.color = '#ffffff';
            okBtn.style.boxShadow = '0 0 16px rgba(239, 68, 68, 0.4)';
            okBtn.style.border = 'none';
        } else {
            okBtn.style.background = '';
            okBtn.style.color = '';
            okBtn.style.boxShadow = '';
            okBtn.style.border = '';
        }

        const close = (result) => {
            modal.classList.remove('open');
            modal.style.display = 'none';
            cleanup();
            if (result) {
                if (typeof onConfirm === 'function') onConfirm();
                resolve(true);
            } else {
                if (typeof onCancel === 'function') onCancel();
                resolve(false);
            }
        };

        const onOk = () => close(true);
        const onCancelClick = () => close(false);
        const onKeyDown = (e) => {
            if (modal.style.display === 'flex') {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    close(false);
                } else if (e.key === 'Enter') {
                    e.stopPropagation();
                    close(true);
                }
            }
        };
        const onBackdrop = (e) => {
            if (e.target === modal) close(false);
        };

        function cleanup() {
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancelClick);
            closeBtn.removeEventListener('click', onCancelClick);
            document.removeEventListener('keydown', onKeyDown);
            modal.removeEventListener('click', onBackdrop);
        }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancelClick);
        closeBtn.addEventListener('click', onCancelClick);
        document.addEventListener('keydown', onKeyDown);
        modal.addEventListener('click', onBackdrop);

        modal.style.display = 'flex';
        modal.classList.add('open');
        okBtn.focus();
    });
}

export function showPyShareAlert(message, title = 'PyShare') {
    return showPyShareConfirm({
        title: title,
        message: message,
        confirmText: 'OK',
        cancelText: ''
    });
}

export function showPySharePrompt({
    title = 'PyShare',
    message = 'Enter value:',
    defaultValue = '',
    placeholder = 'Type here...',
    confirmText = 'Save',
    cancelText = 'Cancel',
    maxLength = 32,
    inputMode = 'text'
} = {}) {
    return new Promise((resolve) => {
        let modal = document.getElementById('pysharePromptModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'pysharePromptModal';
            modal.className = 'modal-backdrop';
            modal.style.zIndex = '10006';
            modal.innerHTML = `
                <div class="modal-box" style="max-width: 420px; padding: 0; border-radius: 20px; overflow: hidden; box-shadow: 0 16px 48px rgba(0,0,0,0.6);">
                    <div class="modal-header" style="padding: 16px 20px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border-color);">
                        <div style="display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 15px; color: var(--text-main);">
                            <img src="app_icon.png" alt="PyShare" style="width: 22px; height: 22px; border-radius: 5px; object-fit: contain;">
                            <span id="pysharePromptTitle">PyShare</span>
                        </div>
                        <button type="button" class="action-circle-btn" id="pysharePromptCloseBtn" style="width: 28px; height: 28px; font-size: 12px; cursor: pointer; display:inline-flex; align-items:center; justify-content:center;" aria-label="Close"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
                    </div>
                    <form id="pysharePromptForm" style="margin: 0; padding: 0;">
                        <div style="padding: 20px; display:flex; flex-direction:column; gap:12px;">
                            <label id="pysharePromptMessage" style="color: var(--text-sub); font-size: 13px; line-height: 1.4;"></label>
                            <input type="text" id="pysharePromptInput" class="search-input-box" style="margin: 0; width: 100%; box-sizing: border-box; font-size: 14px;" />
                        </div>
                        <div class="modal-footer" style="padding: 14px 20px; display: flex; justify-content: flex-end; gap: 10px; border-top: 1px solid var(--border-color);">
                            <button type="button" class="btn-secondary" id="pysharePromptCancelBtn" style="padding: 8px 18px; font-size: 13px; font-weight: 600; border-radius: 10px; cursor: pointer;">Cancel</button>
                            <button type="submit" class="btn-primary" id="pysharePromptOkBtn" style="padding: 8px 20px; font-size: 13px; font-weight: 700; border-radius: 10px; cursor: pointer;">Save</button>
                        </div>
                    </form>
                </div>
            `;
            document.body.appendChild(modal);
        }

        const titleEl = document.getElementById('pysharePromptTitle');
        const msgEl = document.getElementById('pysharePromptMessage');
        const inputEl = document.getElementById('pysharePromptInput');
        const okBtn = document.getElementById('pysharePromptOkBtn');
        const cancelBtn = document.getElementById('pysharePromptCancelBtn');
        const closeBtn = document.getElementById('pysharePromptCloseBtn');
        const formEl = document.getElementById('pysharePromptForm');

        if (titleEl) titleEl.innerText = title;
        if (msgEl) msgEl.innerText = message;
        if (inputEl) {
            inputEl.value = defaultValue || '';
            inputEl.placeholder = placeholder || '';
            inputEl.maxLength = maxLength;
            inputEl.inputMode = inputMode;  // e.g. 'numeric' brings up the number pad on phones
            inputEl.setAttribute('aria-label', title);
        }
        if (okBtn) okBtn.innerText = confirmText;
        if (cancelBtn) cancelBtn.innerText = cancelText;

        let closed = false;
        function close(result) {
            if (closed) return;
            closed = true;
            modal.style.display = 'none';
            modal.classList.remove('open');
            cleanup();
            resolve(result);
        }

        const onOk = (e) => {
            if (e) e.preventDefault();
            const val = inputEl ? inputEl.value.trim() : '';
            close(val);
        };
        const onCancelClick = () => close(null);
        const onKeyDown = (e) => {
            if (e.key === 'Escape') close(null);
        };
        const onBackdrop = (e) => {
            if (e.target === modal) close(null);
        };

        function cleanup() {
            if (formEl) formEl.removeEventListener('submit', onOk);
            if (okBtn) okBtn.removeEventListener('click', onOk);
            if (cancelBtn) cancelBtn.removeEventListener('click', onCancelClick);
            if (closeBtn) closeBtn.removeEventListener('click', onCancelClick);
            document.removeEventListener('keydown', onKeyDown);
            modal.removeEventListener('click', onBackdrop);
        }

        if (formEl) formEl.addEventListener('submit', onOk);
        if (okBtn) okBtn.addEventListener('click', onOk);
        if (cancelBtn) cancelBtn.addEventListener('click', onCancelClick);
        if (closeBtn) closeBtn.addEventListener('click', onCancelClick);
        document.addEventListener('keydown', onKeyDown);
        modal.addEventListener('click', onBackdrop);

        modal.style.display = 'flex';
        modal.classList.add('open');
        setTimeout(() => {
            if (inputEl) {
                inputEl.focus();
                inputEl.select();
            }
        }, 50);
    });
}


/** A themed notice: PyShare's toast. */
export function pyshareNotify(message, kind) {
    showToast(message, kind);
}
