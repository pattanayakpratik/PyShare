// Everything every PyShare page shares: toasts, dialogs, navbar menu, help & feedback, update check /
// desktop download, app-or-web switch, host name, upload-queue toggle. A page module imports this once
// (and any of the functions it re-exports); the shared navbar/menu buttons are registered here.
import { registerActions } from './actions.js';
import { toggleTheme } from './theme.js';
import { toggleNavMenu, closeNavMenu } from './nav.js';
import { openFeedbackModal } from './feedback-form.js';
import { checkForUpdates, downloadDesktopApp } from './updates.js';
import { promptRenameHost } from './host-name.js';
import { toggleUploadQueue } from './upload-queue.js';

export { showToast } from './toast.js';
export { showPyShareConfirm, showPyShareAlert, showPySharePrompt, pyshareNotify } from './dialogs.js';
export { toggleNavMenu, closeNavMenu } from './nav.js';
export { openFeedbackModal, closeFeedbackModal } from './feedback-form.js';
export { checkForUpdates, closeUpdateModal, downloadDesktopApp } from './updates.js';
export { pyshareMode } from './mode.js';
export { setHostNameDisplays, promptRenameHost } from './host-name.js';
export { toggleUploadQueue } from './upload-queue.js';

registerActions({
    toggleTheme: () => toggleTheme(),
    toggleMenu: (el, e) => toggleNavMenu(e),
    reload: () => location.reload(),
    openFeedback: () => { openFeedbackModal(); closeNavMenu(); },
    checkUpdates: () => { checkForUpdates(true); closeNavMenu(); },
    downloadDesktopApp: (el, e) => downloadDesktopApp(e),
    renameHost: () => promptRenameHost(),
    toggleUploadQueue: (el, e) => toggleUploadQueue(e),
});
