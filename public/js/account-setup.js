(() => {
  const form = document.querySelector('[data-production-setup]');
  if (!form) return;
  // Read the private setup token from the URL fragment and remove it from the address bar.
  const fragment = new URLSearchParams(location.hash.slice(1));
  const token = fragment.get('token');
  if (!token) return;
  history.replaceState(null, '', location.pathname);
  const status = document.querySelector('[data-setup-status]');
  if (!/^[a-f0-9]{64}$/.test(token)) { status.textContent = 'Ask your administrator for a new setup link.'; return; }
  fetch('/accept-invitation/inspect', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    body: new URLSearchParams({ token, auth_csrf: form.elements.auth_csrf.value })
  }).then(async response => {
    if (!response.ok) throw new Error('This setup link is invalid or expired. Ask your administrator for a new link.');
    const account = await response.json();
    form.elements.token.value = token;
    document.querySelector('[data-setup-email]').textContent = account.email;
    status.textContent = 'Choose a unique password for this account.';
    form.hidden = false;
  }).catch(error => { status.textContent = error.message || 'Setup is unavailable. Try the private link again later.'; });
})();
