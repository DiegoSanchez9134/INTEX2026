(() => {
  const button = document.querySelector('#confirm-delete');
  const form = document.querySelector('#delete-report');
  if (!button || !form) return;
  // Confirm first, then queue a deletion locally if the worker is offline.
  button.addEventListener('click', async () => {
    if (!window.confirm(navigator.onLine ? 'Delete this report and all its attachments? This cannot be undone.' : 'Delete this report and all its attachments?')) return;
    if (!navigator.onLine) {
      try { await window.fieldQueueDelete(form.dataset.reportId); const project = form.querySelector('[name=return_project]')?.value; location.assign(project && /^[1-9]\d{0,9}$/.test(project) ? `/field/projects/${project}` : '/field/reporting'); }
      catch (error) { alert(error.message || 'The report could not be deleted.'); }
    } else form.requestSubmit();
  });
})();
