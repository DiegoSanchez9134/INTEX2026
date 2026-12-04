(() => {
  const page = document.querySelector('.inquiries-page');
  if (!page) return;
  if (page.dataset.inquiriesVersion !== '5') {
    const warning = document.createElement('div'); warning.className = 'inquiry-error'; warning.setAttribute('role', 'alert');
    warning.textContent = 'This server is running an older version. Stop it with Ctrl+C and restart node index.js before managing inquiries.';
    page.querySelector('.inquiries-intro')?.after(warning);
    page.addEventListener('click', event => { if (event.target.closest('[data-add-inquiry], [data-view-inquiry], [data-edit-inquiry], [data-delete-inquiry], [data-workflow]')) { event.preventDefault(); warning.scrollIntoView({ block: 'nearest' }); } });
    page.addEventListener('submit', event => { if (event.target.matches('[data-workflow-form], [data-clear-flag-form]')) { event.preventDefault(); warning.scrollIntoView({ block: 'nearest' }); } });
    return;
  }
  page.addEventListener('change', async event => {
    const select = event.target.closest('[data-workflow]');
    if (!select) return;
    const form = select.form, previous = select.dataset.previousValue;
    const dialogError = select.closest('[data-view-dialog]')?.querySelector('[data-view-error]');
    if (dialogError) dialogError.hidden = true;
    select.disabled = true;
    let saved = false;
    try {
      // Capture the selected value explicitly: disabled controls are not submitted.
      const body = new URLSearchParams(new FormData(form));
      body.set('workflow', select.value);
      const response = await fetch(form.action, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body });
      if (new URL(response.url).pathname === '/login') { location.assign(response.url); return; }
      const result = (response.headers.get('content-type') || '').includes('application/json') ? await response.json() : null;
      if (!response.ok || !result?.ok) throw new Error(result?.error || 'Could not update this inquiry.');
      saved = true;
      select.dataset.previousValue = select.value;
      form.elements.previous_status.value = select.value.startsWith('outcome:') ? 'Converted' : select.value;
      form.elements.previous_outcome.value = select.value.startsWith('outcome:') ? select.value.slice(8) : '';
      await refresh(location.href);
      message('Inquiry status updated.');
    } catch (error) {
      const text = !saved ? error.message || 'Could not update this inquiry.' : 'The status was saved, but the list could not refresh. Reload the page.';
      if (!saved) select.value = previous;
      if (dialogError) showError(dialogError, text); else message(text);
    } finally { select.disabled = false; }
  });
  const view = page.querySelector('[data-view-dialog]');
  const edit = page.querySelector('[data-edit-dialog]');
  const remove = page.querySelector('[data-delete-dialog]');
  const feedback = page.querySelector('[data-inquiries-feedback]');
  let trigger = null, serial = 0;
  function message(text) { if (feedback) feedback.textContent = text; }
  function showError(target, text) { target.textContent = text; target.hidden = false; target.tabIndex = -1; target.focus(); }
  // Refresh the inquiry list without making the whole page reload.
  async function refresh(url, push = false) {
    const current = ++serial;
    const region = page.querySelector('[data-inquiries-region]');
    region.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(url);
      if (new URL(response.url).pathname === '/login') { location.assign(response.url); return; }
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = doc.querySelector('[data-inquiries-region]');
      if (!response.ok || !next) throw new Error('Could not refresh inquiries.');
      if (current !== serial) return;
      region.replaceWith(next);
      const addButton = page.querySelector('[data-add-inquiry]');
      if (addButton) addButton.hidden = new URL(url, location.href).searchParams.get('tab') === 'spam';
      if (push) history.pushState({}, '', url);
    } finally { if (current === serial) page.querySelector('[data-inquiries-region]')?.setAttribute('aria-busy', 'false'); }
  }
  page.addEventListener('click', async event => {
    const nav = event.target.closest('.inquiries-pagination a, .inquiries-tabs a');
    if (nav && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      try { await refresh(nav.href, true); page.querySelector(`[data-direction="${nav.dataset.direction}"]`)?.focus({ preventScroll: true }); }
      catch (error) { message(error.message); }
      return;
    }
    const close = event.target.closest('[data-close-dialog]');
    if (close) { close.closest('dialog').close(); return; }
    const action = event.target.closest('[data-view-inquiry], [data-edit-inquiry], [data-delete-inquiry], [data-add-inquiry]');
    if (!action) return;
    const id = action.dataset.inquiryId;
    const row = action.closest('[data-inquiry-row]') || (id && /^\d+$/.test(id) ? page.querySelector(`[data-inquiry-row][data-inquiry-id="${id}"]`) : null);
    const item = row ? JSON.parse(row.dataset.inquiry) : null;
    if (!item && !action.matches('[data-add-inquiry]')) { message('This inquiry is no longer available. Refresh the page.'); return; }
    trigger = action.closest('[data-view-dialog]') ? row.querySelector('[data-view-inquiry]') : action;
    if (action.matches('[data-view-inquiry]')) {
      const content = page.querySelector('[data-view-content]');
      const template = page.querySelector(`template[data-detail-id="${item.inquiry_id}"]`);
      content.replaceChildren(template.content.cloneNode(true));
      view.querySelector('[data-view-error]').hidden = true;
      view.showModal();
    } else if (action.matches('[data-delete-inquiry]')) {
      const spam = action.hasAttribute('data-spam-delete');
      remove.querySelector('[data-delete-name]').textContent = `${item.first_name || ''} ${item.last_name || ''}`.trim() || item.email;
      const form = remove.querySelector('[data-delete-form]');
      form.action = `/admin/partner-inquiries/${item.inquiry_id}/delete`;
      form.elements.deletion_reason.value = spam ? 'spam' : '';
      remove.querySelector('[data-delete-title]').textContent = spam ? 'Mark as spam and delete?' : 'Delete inquiry?';
      remove.querySelector('[data-delete-prompt]').textContent = spam ? 'Mark as spam and permanently delete the inquiry from' : 'Permanently delete the inquiry from';
      remove.querySelector('[data-delete-submit]').textContent = spam ? 'Mark as spam & delete' : 'Delete Inquiry';
      remove.querySelector('[data-delete-error]').hidden = true;
      if (view?.open) view.close();
      remove.showModal();
    } else {
      const form = edit.querySelector('[data-inquiry-form]');
      form.reset();
      form.action = item ? `/admin/partner-inquiries/${item.inquiry_id}/update` : '/admin/partner-inquiries/new';
      edit.querySelector('[data-form-title]').textContent = item ? 'Edit Inquiry' : 'Add Inquiry';
      edit.querySelector('[data-form-error]').hidden = true;
      edit.querySelectorAll('[data-extra-support]').forEach(el => el.remove());
      if (item) {
        for (const field of form.elements) {
          if (!field.name || field.name === 'csrf') continue;
          if (field.name === 'pillars') field.checked = (item.pillar_ids || []).includes(Number(field.value));
          else if (field.name === 'support_types') field.checked = (item.support || []).some(s => s.type === field.value);
          else if (field.type === 'checkbox') field.checked = Boolean(item[field.name]);
          else if (item[field.name] !== undefined && item[field.name] !== null) field.value = item[field.name];
        }
        for (const support of item.support || []) {
          if ([...form.querySelectorAll('[name="support_types"]')].some(el => el.value === support.type)) continue;
          const label = document.createElement('label'), input = document.createElement('input');
          label.dataset.extraSupport = ''; input.type = 'checkbox'; input.name = 'support_types'; input.value = support.type; input.checked = true;
          label.append(input, ` ${support.type}`); form.querySelector('[data-support-options]').append(label);
        }
      }
      edit.showModal(); form.querySelector('[name="first_name"]').focus();
    }
  });
  page.addEventListener('submit', async event => {
    const form = event.target.closest('[data-inquiry-form], [data-delete-form], [data-notes-form]');
    if (!form) return;
    event.preventDefault();
    const isEdit = form.matches('[data-inquiry-form]'), isDelete = form.matches('[data-delete-form]'), isNotes = form.matches('[data-notes-form]');
    const error = isEdit ? edit.querySelector('[data-form-error]') : isDelete ? remove.querySelector('[data-delete-error]') : form.closest('dialog') ? view.querySelector('[data-view-error]') : null;
    if (error) error.hidden = true;
    const button = form.querySelector('button[type="submit"]'); button.disabled = true;
    try {
      const response = await fetch(form.action, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(new FormData(form)) });
      if (new URL(response.url).pathname === '/login') { location.assign(response.url); return; }
      const type = response.headers.get('content-type') || '';
      const result = type.includes('application/json') ? await response.json() : null;
      if (!response.ok) throw new Error(result?.error || 'Could not complete the request. Please try again.');
      if (!result?.ok) throw new Error('The server did not confirm the change. Reload the page to check.');
      if (isNotes) {
        try { await refresh(location.href); form.querySelector('[data-notes-saved]').textContent = 'Notes saved.'; }
        catch { form.querySelector('[data-notes-saved]').textContent = 'Notes saved. Reload the page to refresh the table.'; }
        return;
      }
      const label = isEdit ? 'Inquiry saved.' : 'Inquiry deleted.';
      form.closest('dialog')?.close();
      try { await refresh(location.href); message(label); }
      catch { message('The change was saved, but the table could not refresh. Reload the page.'); }
    } catch (cause) { if (error) showError(error, cause.message || 'Could not complete the request.'); else message(cause.message || 'Could not complete the request.'); }
    finally { button.disabled = false; }
  });
  for (const dialog of [view, edit, remove].filter(Boolean)) dialog.addEventListener('close', () => { if (trigger?.isConnected) trigger.focus(); });
  window.addEventListener('popstate', () => refresh(location.href).catch(() => location.reload()));
})();
