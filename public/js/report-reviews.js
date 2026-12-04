(() => {
  const dialog = document.querySelector('[data-report-dialog]');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const content = dialog.querySelector('[data-report-content]');
  const fullLink = dialog.querySelector('[data-open-report]');
  let request;

  // Load a report into the dialog and leave the project table in place.
  document.addEventListener('click', async event => {
    const link = event.target.closest('[data-view-report]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    request?.abort();
    request = new AbortController();
    const activeRequest = request;
    fullLink.href = link.href;
    content.textContent = 'Loading report…';
    dialog.showModal();
    const url = new URL(link.href);
    url.searchParams.set('modal', '1');
    try {
      const response = await fetch(url, { signal: activeRequest.signal });
      if (!response.ok) throw new Error('Report unavailable');
      const documentFragment = new DOMParser().parseFromString(await response.text(), 'text/html');
      const body = documentFragment.querySelector('[data-report-modal-body]');
      if (!body) throw new Error('Report unavailable');
      if (!dialog.open || activeRequest !== request) return;
      content.replaceChildren(body);
    } catch (error) {
      if (error.name !== 'AbortError' && dialog.open && activeRequest === request) content.textContent = 'Unable to load this report. Try again or open the full report below.';
    }
  });
  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-close-report]')) dialog.close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
  });
  // Stop a pending request if the dialog closes before the report loads.
  dialog.addEventListener('close', () => { request?.abort(); request = null; });
})();
