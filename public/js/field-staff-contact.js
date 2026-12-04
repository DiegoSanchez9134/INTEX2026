// Open the contact details for the selected project team member.
document.querySelectorAll('[data-staff-contact]').forEach(button => {
  const dialog = document.getElementById(button.dataset.staffContact);
  button.addEventListener('click', () => dialog.showModal());
});
