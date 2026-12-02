(() => {
  const dialog = document.querySelector('[data-user-dialog]');
  const open = document.querySelector('[data-open-user-dialog]');
  if (!dialog || !open) return;
  const role = dialog.querySelector('#user-role');
  const fields = dialog.querySelector('[data-user-fields]');
  const guidance = dialog.querySelector('[data-role-guidance]');
  const note = dialog.querySelector('[data-role-note]');
  const describe = value => {
    if (value === 'Tech') return 'Full system access, including all Board Member permissions.';
    if (value === 'Board Member') return 'Organization management and all Field Staff permissions.';
    if (value === 'Field Staff') return 'Field workspace and internal read-only directory access.';
    return 'Public website and personal profile access.';
  };
  open.addEventListener('click', () => { dialog.showModal(); role.focus(); });
  dialog.querySelectorAll('[data-close-user-dialog]').forEach(button => button.addEventListener('click', () => dialog.close()));
  role.addEventListener('change', () => {
    fields.hidden = !role.value;
    guidance.hidden = Boolean(role.value);
    note.textContent = role.value ? describe(role.value) : '';
  });
  // No preview input is submitted while the actual account system is unavailable.
  dialog.querySelector('form').addEventListener('submit', event => event.preventDefault());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
  });
  dialog.addEventListener('close', () => open.focus());
})();
