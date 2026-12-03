(() => {
  const section = document.querySelector('#education-fields');
  const project = document.querySelector('select[name=project_id]');
  if (!section) return;
  function update() {
    const selected = project?.selectedOptions[0];
    const pillar = project ? selected?.dataset.pillar : section.dataset.pillar;
    // Older offline snapshots may not contain a pillar. Keep fields available
    // for a selected project rather than hiding an existing local value.
    const show = document.querySelector('#report-type')?.value !== 'financial' && (project ? Boolean(project.value) && (!pillar || pillar.toLowerCase() === 'education') : String(pillar || '').toLowerCase() === 'education');
    section.hidden = !show;
    section.querySelectorAll('input').forEach(input => { input.disabled = !show; });
  }
  project?.addEventListener('change', update);
  document.querySelector('#report-type')?.addEventListener('change', update);
  update();
})();
