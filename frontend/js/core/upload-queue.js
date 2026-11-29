// Upload queue: "minimize" folds it into a small bar that keeps showing status, overall progress and
// speed; tapping the bar opens it again. (It used to hide the queue with no way to bring it back.)
export function toggleUploadQueue(event, expand) {
    if (event) event.stopPropagation();
    const queue = document.getElementById('floatingQueue');
    if (!queue) return;
    const minimized = expand === undefined ? !queue.classList.contains('minimized') : !expand;
    queue.classList.toggle('minimized', minimized);
    const btn = queue.querySelector('.floating-queue-toggle');
    if (btn) {
        btn.setAttribute('aria-expanded', String(!minimized));
        btn.title = minimized ? 'Show uploads' : 'Minimize';
        btn.setAttribute('aria-label', minimized ? 'Show upload queue' : 'Minimize upload queue');
    }
}

document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    // The arrow button toggles by itself (data-action="toggleUploadQueue")
    if (e.target.closest('.floating-queue-toggle')) return;
    if (e.target.closest('.floating-queue.minimized')) toggleUploadQueue(null, true);
});
