// Compose the message for a future email provider. No email is sent here.
function approvalEmail({ firstName, roleName, dashboardUrl, fieldAppDownloadUrl }) {
  const fieldStaff = roleName === 'Worker';
  const destination = fieldStaff ? fieldAppDownloadUrl : dashboardUrl;
  let url;
  try { url = new URL(destination); } catch { throw new Error(fieldStaff ? 'A field app download URL is required.' : 'A dashboard URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Approval links must use HTTPS.');
  const greeting = typeof firstName === 'string' && firstName.trim() ? `Hello ${firstName.trim()},` : 'Hello,';
  const action = fieldStaff ? 'Download the field app:' : 'Open your dashboard:';
  return { subject: 'Your SRCA access request has been approved', text: `${greeting}\n\nYour access request has been approved.\n\n${action}\n${url.href}\n\nSign in using the email and password you provided when requesting access.` };
}
module.exports = { approvalEmail };
