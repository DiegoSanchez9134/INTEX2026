// Save the email subject and message staff use when following up on inquiries.
const emailEditor = document.querySelector('[data-email-template-editor]');

if (emailEditor) {
  const form = emailEditor.querySelector('[data-email-template-form]');
  const status = emailEditor.querySelector('[data-email-template-status]');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async event => {
    event.preventDefault();
    status.textContent = 'Saving…';
    submit.disabled = true;
    const values = new FormData(form);

    try {
      const response = await fetch('/admin/content/publish', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Auth-CSRF': document.querySelector('meta[name="auth-csrf"]')?.content || '', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          involved: {
            'email-subject': values.get('subject'),
            'email-body': values.get('body'),
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'The email draft could not be saved.');
      status.textContent = 'Email draft saved. New Gmail and Outlook drafts will use this message.';
    } catch (error) {
      status.textContent = error.message || 'The email draft could not be saved.';
    } finally {
      submit.disabled = false;
    }
  });
}
