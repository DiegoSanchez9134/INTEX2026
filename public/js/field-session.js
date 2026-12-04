(() => {
  // Remember which account can use the offline workspace on this browser.
  const key = 'srca-field-active-account';
  const signedInScope = document.querySelector('meta[name="field-offline-scope"]')?.content;
  const valid = value => /^(?:user|demo)-[1-9]\d*$/.test(value || '');
  try {
    if (valid(signedInScope)) localStorage.setItem(key, signedInScope);
    else if (location.pathname === '/login') localStorage.removeItem(key);
    const scope = valid(localStorage.getItem(key)) ? localStorage.getItem(key) : null;
    window.fieldSession = { scope, isCurrent: value => Boolean(value && localStorage.getItem(key) === value) };
    // A sign-out or account change in another tab should refresh the field view.
    window.addEventListener('storage', event => {
      if (event.key === key && event.newValue !== scope && location.pathname.startsWith('/field')) location.reload();
    });
    document.addEventListener('submit', event => {
      if (event.target.matches('form[action="/logout"]')) localStorage.removeItem(key);
    }, true);
  } catch {
    window.fieldSession = { scope: null, isCurrent: () => false };
  }
})();
