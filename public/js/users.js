(() => {
  const copySelector = '[data-copy-admin-email], [data-copy-worker-invite]';
  document.querySelectorAll(copySelector).forEach(button => { button.hidden = false; });
  document.addEventListener('click', async event => {
    const button = event.target.closest(copySelector);
    if (!button) return;
    const row = button.closest('li, [data-worker-invite-copy]');
    const label = button.hasAttribute('data-copy-worker-invite') ? 'Link' : 'Email';
    const input = row.querySelector('input');
    const status = row.querySelector('[data-copy-feedback]');
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = label + ' copied.';
    } catch {
      input.select();
      status.textContent = label + ' selected. Copy it with your keyboard.';
    }
  });

  document.addEventListener('submit', async event => {
    const form = event.target.closest('[data-worker-invite]');
    if (!form) return;
    event.preventDefault();

    const button = form.querySelector('[type=submit]');
    const status = form.querySelector('[data-invite-status]');
    const result = form.querySelector('[data-worker-invite-copy]');
    const input = result.querySelector('input');
    button.disabled = true;
    status.textContent = 'Creating invite link…';

    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: new URLSearchParams(new FormData(form)),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.url !== 'string') {
        throw new Error(data.error || 'Could not create an invite link. Refresh and try again.');
      }
      input.value = data.url;
      result.querySelector('[data-copy-worker-invite]').hidden = false;
      result.querySelector('[data-copy-feedback]').textContent = '';
      result.hidden = false;
      button.textContent = 'Create a new setup link';
      status.textContent = 'Invite link ready.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  const page = document.querySelector('[data-users-version]');
  if (!page) return;
  const viewDialog = page.querySelector('[data-view-dialog]');
  const viewContent = page.querySelector('[data-view-content]');
  const createDialog = page.querySelector('[data-create-dialog]');
  const createContent = page.querySelector('[data-create-content]');
  const editDialog = page.querySelector('[data-edit-dialog]');
  const editContent = page.querySelector('[data-edit-content]');
  const deleteDialog = page.querySelector('[data-delete-dialog]');
  const feedback = page.querySelector('[data-users-feedback]');
  if (page.dataset.usersVersion !== '4') {
    const warning = document.createElement('div');
    warning.className = 'user-error'; warning.setAttribute('role', 'alert');
    warning.textContent = 'This server is running an older version. Stop it with Ctrl+C and restart node index.js before using user management.';
    page.querySelector('.users-intro')?.after(warning);
    page.addEventListener('click', event => {
      if (event.target.closest('[data-view-user], [data-edit-user], [data-delete-user], [data-add-user]')) {
        event.preventDefault(); warning.scrollIntoView({ block: 'nearest' });
      }
    });
    return;
  }
  let lastTrigger = null;
  let updateSerial = 0;
  let searchTimer;

  function say(message) { if (feedback) feedback.textContent = message; }
  function errorMessage(doc, fallback) {
    return doc?.querySelector('.user-error')?.textContent.trim() || doc?.querySelector('main .auth-card p:not(.eyebrow)')?.textContent.trim() || doc?.querySelector('main p')?.textContent.trim() || fallback;
  }
  async function fetchDocument(url, options) {
    const response = await fetch(url, options);
    if (new URL(response.url).pathname === '/login') { window.location.assign(response.url); throw new Error('Your session has expired.'); }
    if (response.headers.get('content-type')?.includes('application/json')) return { response, data: await response.json(), doc: null };
    return { response, doc: new DOMParser().parseFromString(await response.text(), 'text/html') };
  }
  // Replace just the directory when searching, paging or finishing an action.
  async function refreshDirectory(url, { push = false, stats = false } = {}) {
    const serial = ++updateSerial;
    const region = page.querySelector('[data-users-region]');
    region?.setAttribute('aria-busy', 'true');
    try {
      const { response, doc } = await fetchDocument(url);
      if (!response.ok || !doc.querySelector('[data-users-region]')) throw new Error(errorMessage(doc, 'Could not load users.'));
      if (serial !== updateSerial) return;
      page.querySelector('[data-users-region]').replaceWith(doc.querySelector('[data-users-region]'));
      if (page.querySelector('.users-tabs') && doc.querySelector('.users-tabs')) page.querySelector('.users-tabs').replaceWith(doc.querySelector('.users-tabs'));
      const tabInput = page.querySelector('[data-users-search] input[name="tab"]');
      if (tabInput) tabInput.value = doc.querySelector('[data-users-search] input[name="tab"]')?.value || 'active';
      if (stats && page.querySelector('.users-stats') && doc.querySelector('.users-stats')) page.querySelector('.users-stats').replaceWith(doc.querySelector('.users-stats'));
      if (push) history.pushState({}, '', url);
      say('');
    } finally {
      if (serial === updateSerial) page.querySelector('[data-users-region]')?.setAttribute('aria-busy', 'false');
    }
  }
  // Keep modal errors close to the form that needs attention.
  function showError(content, message) {
    let error = content.querySelector('[data-request-error]');
    if (!error) { error = document.createElement('p'); error.className = 'user-error'; error.setAttribute('role', 'alert'); error.tabIndex = -1; error.dataset.requestError = ''; content.prepend(error); }
    error.textContent = message; error.focus(); error.scrollIntoView({ block: 'nearest' });
  }
  function closeDialog(dialog) { if (dialog?.open) dialog.close(); }
  function searchDirectory() {
    const form = page.querySelector('[data-users-search]');
    const url = form.action + '?' + new URLSearchParams(new FormData(form));
    refreshDirectory(url, { push: true }).catch(error => say(error.message || 'Could not search users.'));
  }
  page.addEventListener('input', event => {
    if (!event.target.matches('[data-users-search] input[name="search"]')) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(searchDirectory, 250);
  });
  page.addEventListener('click', async event => {
    const addLink = event.target.closest('[data-add-user]');
    if (addLink && createDialog?.showModal && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault(); lastTrigger = addLink;
      createContent.textContent = 'Loading…'; createDialog.showModal();
      try {
        const { response, doc } = await fetchDocument(addLink.href);
        const form = doc?.querySelector('.user-editor');
        if (!response.ok || !form) throw new Error(errorMessage(doc, 'Could not load the add user form.'));
        createContent.replaceChildren(form);
        form.querySelector('input:not([type=hidden])')?.focus();
      } catch (error) { createContent.textContent = error.message || 'Could not load the add user form.'; }
      return;
    }
    const tabLink = event.target.closest('.users-tabs a');
    if (tabLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      clearTimeout(searchTimer);
      const url = new URL(tabLink.href);
      const search = page.querySelector('[data-users-search] input[name="search"]')?.value || '';
      if (search) url.searchParams.set('search', search); else url.searchParams.delete('search');
      try {
        await refreshDirectory(url.toString(), { push: true });
        page.querySelector('.users-tabs a[aria-current="page"]')?.focus({ preventScroll: true });
      } catch (error) { say(error.message || 'Could not load users.'); }
      return;
    }
    const pageLink = event.target.closest('.users-pagination a');
    if (pageLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
      event.preventDefault();
      try {
        const direction = pageLink.dataset.pageDirection;
        await refreshDirectory(pageLink.href, { push: true });
        const target = page.querySelector(`.users-pagination a[data-page-direction="${direction}"]`) || page.querySelector('.users-pagination');
        target?.focus({ preventScroll: true });
      }
      catch (error) { say(error.message || 'Could not load users.'); }
      return;
    }
    const requestRow = event.target.closest('.users-request-row');
    const viewLink = event.target.closest('[data-view-user]') || requestRow?.querySelector('[data-view-user]');
    if (viewLink && viewDialog?.showModal && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
      event.preventDefault(); lastTrigger = viewLink;
      viewContent.textContent = 'Loading…'; viewDialog.showModal();
      try {
        const { response, doc } = await fetchDocument(viewLink.href);
        const card = doc.querySelector('.user-detail-card');
        if (!response.ok || !card) throw new Error(errorMessage(doc, 'Could not load this user.'));
        viewContent.replaceChildren(card);
      } catch (error) { viewContent.textContent = error.message || 'Could not load this user.'; }
      return;
    }
    if (requestRow && viewLink && !event.target.closest('a') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      window.location.assign(viewLink.href);
      return;
    }
    const cancelForm = event.target.closest('[data-create-content] .user-editor a.user-button-secondary, [data-edit-content] .user-editor a.user-button-secondary');
    if (cancelForm) { event.preventDefault(); closeDialog(cancelForm.closest('dialog')); return; }
    const editLink = event.target.closest('[data-edit-user]');
    if (editLink && editDialog?.showModal && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
      event.preventDefault();
      if (viewDialog?.open) closeDialog(viewDialog); else lastTrigger = editLink;
      editContent.textContent = 'Loading…'; editDialog.showModal();
      try {
        const { response, doc } = await fetchDocument(editLink.href);
        const form = doc.querySelector('.user-editor');
        if (!response.ok || !form) throw new Error(errorMessage(doc, 'Could not load this user.'));
        editContent.replaceChildren(form);
        form.querySelector('input:not([type=hidden])')?.focus();
      } catch (error) { editContent.textContent = error.message || 'Could not load this user.'; }
      return;
    }
    const remove = event.target.closest('[data-delete-user]');
    if (remove && deleteDialog?.showModal) {
      lastTrigger = remove;
      deleteDialog.querySelector('[data-delete-name]').textContent = remove.dataset.userName;
      deleteDialog.querySelector('[data-delete-email]').textContent = remove.dataset.userEmail;
      deleteDialog.querySelector('[data-delete-form]').action = `/admin/users/${remove.dataset.deleteUser}/delete`;
      const error = deleteDialog.querySelector('[data-delete-error]'); error.hidden = true; error.textContent = '';
      deleteDialog.showModal();
      return;
    }
    const close = event.target.closest('[data-close-dialog]');
    if (close) closeDialog(close.closest('dialog'));
  });
  page.addEventListener('submit', async event => {
    if (event.target.matches('[data-users-search]')) {
      event.preventDefault(); clearTimeout(searchTimer); searchDirectory(); return;
    }
    const createForm = event.target.closest('[data-create-content] .user-editor');
    if (createForm) {
      event.preventDefault();
      const submit = createForm.querySelector('button[type=submit]');
      submit.disabled = true;
      try {
        const { response, doc, data } = await fetchDocument(createForm.action, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(new FormData(createForm)) });
        if (!response.ok) {
          const message = errorMessage(doc, 'Could not create this user.');
          if (doc?.querySelector('.user-editor')) createContent.replaceChildren(doc.querySelector('.user-editor'));
          showError(createContent, message);
          return;
        }
        if (!data?.ok || !Number.isSafeInteger(data.userId) || data.userId < 1) throw new Error('The server did not confirm the account was created. Reload the directory to check before trying again.');
        try { await refreshDirectory(location.href); } catch { say('Account created, but the directory could not be refreshed. Reload the page.'); }
        if (!createDialog.open || !createContent.contains(createForm)) { say('Account created. Open the account in Inactive to create its password setup link.'); return; }
        const notice = document.createElement('p'); notice.className = 'users-status'; notice.setAttribute('role', 'status');
        notice.textContent = 'Account created. Share the setup link privately so the user can choose a password. No email is sent automatically.'; notice.tabIndex = -1;
        const detailLink = document.createElement('a'); detailLink.href = `/admin/users/${data.userId}`;
        detailLink.textContent = 'Open account details'; detailLink.className = 'user-button user-button-secondary';
        const done = document.createElement('button'); done.type = 'button'; done.className = 'user-button user-button-secondary'; done.dataset.closeDialog = ''; done.textContent = 'Done';
        createContent.replaceChildren(notice); notice.focus();
        try {
          const details = await fetchDocument(detailLink.href);
          const inviteForm = details.doc?.querySelector('[data-worker-invite]');
          if (!details.response.ok || !inviteForm) throw new Error('The setup link is unavailable. Open account details to try again.');
          if (!createDialog.open || !notice.isConnected) { say('Account created. Open the account in Inactive to create its password setup link.'); return; }
          createContent.append(inviteForm, detailLink, done);
          inviteForm.requestSubmit();
        } catch (error) {
          if (!createDialog.open || !notice.isConnected) { say('Account created. Open the account in Inactive to create its password setup link.'); return; }
          showError(createContent, error.message || 'The setup link is unavailable. Open account details to try again.');
          createContent.append(detailLink, done);
        }
      } catch (error) { showError(createContent, error.message || 'Could not create this user.'); }
      finally { submit.disabled = false; }
      return;
    }
    const editForm = event.target.closest('[data-edit-content] .user-editor');
    const deleteForm = event.target.closest('[data-delete-form]');
    const projectForm = event.target.closest('[data-view-content] [data-project-form]');
    const viewActionForm = event.target.closest('[data-view-content] form:not([data-project-form], [data-worker-invite])');
    if (!editForm && !deleteForm && !projectForm && !viewActionForm) return;
    event.preventDefault();
    const form = editForm || deleteForm || projectForm || viewActionForm;
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    try {
      const { response, doc, data } = await fetchDocument(form.action, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(new FormData(form)) });
      if (!response.ok) {
        const message = errorMessage(doc, 'Could not complete the request.');
        if (editForm && doc?.querySelector('.user-editor')) editContent.replaceChildren(doc.querySelector('.user-editor'));
        if (deleteForm) { const error = deleteDialog.querySelector('[data-delete-error]'); error.textContent = message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); }
        else showError(projectForm || viewActionForm ? viewContent : editContent, message);
        return;
      }
      if (!data?.ok) throw new Error('The server did not confirm the change. Reload the page to check its status.');
      if (projectForm) {
        try {
          const refreshed = await fetchDocument(`/admin/users/${data.userId}`);
          const card = refreshed.doc?.querySelector('.user-detail-card');
          if (!refreshed.response.ok || !card) throw new Error();
          viewContent.replaceChildren(card);
          const notice = document.createElement('p'); notice.className = 'users-status'; notice.setAttribute('role', 'status'); notice.textContent = 'Project assignments saved.'; viewContent.prepend(notice);
        } catch { showError(viewContent, 'Assignments were saved, but the details could not be refreshed. Close and reopen this view.'); }
        return;
      }
      closeDialog(editForm ? editDialog : viewActionForm ? viewDialog : deleteDialog);
      try { await refreshDirectory(location.href, { stats: true }); say(editForm ? 'User updated.' : viewActionForm && form.action.endsWith('/approve') ? (data.message || 'Request approved. The user can sign in; email notifications are not configured yet.') : viewActionForm && form.action.endsWith('/reject') ? 'Request rejected.' : viewActionForm && form.action.endsWith('/deactivate') ? 'User deactivated.' : 'User deleted.'); }
      catch { say('The change was saved, but the directory could not be refreshed. Reload the page.'); }
    } catch (cause) {
      const message = cause.message || 'Could not complete the request. Please try again.';
      if (deleteForm) { const error = deleteDialog.querySelector('[data-delete-error]'); error.hidden = false; error.textContent = message; }
      else showError(projectForm || viewActionForm ? viewContent : editContent, message);
    }
    finally { submit.disabled = false; }
  });
  for (const dialog of [viewDialog, createDialog, editDialog, deleteDialog].filter(Boolean)) dialog.addEventListener('close', () => { if (lastTrigger?.isConnected) lastTrigger.focus(); });
  window.addEventListener('popstate', () => {
    clearTimeout(searchTimer);
    const input = page.querySelector('[data-users-search] input[name="search"]');
    if (input) input.value = new URLSearchParams(location.search).get('search') || '';
    refreshDirectory(location.href).catch(() => location.reload());
  });
})();
