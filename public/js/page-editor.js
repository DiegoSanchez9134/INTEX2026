// The editor keeps a draft separate from the public page until staff publish it.
const editor = document.querySelector('[data-page-editor]');

if (editor) {
  const { pages, photos } = JSON.parse(editor.dataset.config);
  const page = editor.querySelector('#editor-page');
  const status = editor.querySelector('#editor-status');
  const publish = editor.querySelector('#editor-publish');
  const editControls = editor.querySelector('.editor-edit-controls');
  const frame = editor.querySelector('iframe');
  const frameContainer = frame.parentElement;
  const devices = [...editor.querySelectorAll('[data-preview-size]')];
  const storageKey = 'srca-inline-page-draft-v1';
  let draft = {};
  let preview;
  let edit;
  let publishing = false;

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) draft = saved;
    if (!saved) {
      const previous = JSON.parse(localStorage.getItem('srca-page-editor-draft-v1')) || {};
      for (const [pageKey, config] of Object.entries(pages)) {
        for (const field of config.fields) {
          const previousId = field.id.startsWith('approach-')
            ? field.id.replace(/-photo$/, '-title')
            : field.id.replace(/-photo$/, '');
          const value = previous[pageKey + ':' + previousId];
          if (field.kind === 'text' && typeof value?.text === 'string' && value.text.trim()) {
            (draft[pageKey] ??= {})[field.id] = value.text;
          } else if (field.kind === 'photo' && photos.some(item => item.src === value?.src) && typeof value.alt === 'string') {
            (draft[pageKey] ??= {})[field.id] = { src: value.src, alt: value.alt };
          }
        }
      }
    }
  } catch {
    status.textContent = 'The saved draft could not be loaded.';
  }

  function refreshControls() {
    const editing = Boolean(edit);
    page.disabled = editing || publishing;
    publish.disabled = editing || publishing || !Object.values(draft).some(fields => Object.keys(fields).length);
  }

  function rememberDraft() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  }

  function applyValue(element, field, value) {
    if (field.kind === 'text') {
      element.textContent = value;
    } else {
      element.setAttribute('src', value.src);
      element.alt = value.alt;
    }
  }

  // Connect the editable fields to the loaded preview inside the frame.
  function connectPreview() {
    const doc = frame.contentDocument;
    if (!doc || doc === preview || !pages[page.value]) return;
    preview = doc;
    const pageKey = page.value;
    const fields = new Map();
    const targets = new Map();
    for (const field of pages[pageKey].fields) {
      const element = doc.querySelector(field.selector);
      if (!element) continue;
      if (Object.hasOwn(draft[pageKey] || {}, field.id)) {
        applyValue(element, field, draft[pageKey][field.id]);
      }
      const outline = element.closest('a.button') || element;
      outline.classList.add('inline-editable');
      if (element.tabIndex < 0) element.tabIndex = 0;
      fields.set(element, field);
      targets.set(outline, element);
    }

    const style = doc.createElement('style');
    style.textContent = `
      .inline-editable { cursor: pointer; }
      .inline-target, .inline-active { outline: 3px solid #15579b; outline-offset: -2px; }
      .inline-active { cursor: text; }
      #home-slogan, [contenteditable] { white-space: pre-line; }
      .inline-pencil {
        position: fixed; z-index: 20;
        font: 700 16px var(--font-sans);
      }
      .inline-pencil {
        display: grid; place-items: center; width: 36px; height: 36px; padding: 0;
        border: 2px solid white; border-radius: 50%;
        background: #15579b; color: white; cursor: pointer;
        font-size: 21px; line-height: 1;
      }
      .inline-pencil[hidden] { display: none; }
    `;
    doc.head.append(style);

    const pencil = doc.createElement('button');
    pencil.type = 'button';
    pencil.className = 'inline-pencil';
    pencil.textContent = '✎';
    pencil.hidden = true;
    doc.body.append(pencil);

    let target;
    let hidePencilTimer;

    function outlined(element) {
      return element.closest('a.button') || element;
    }

    function positionPencil() {
      if (!target || edit) return;
      const outline = outlined(target);
      const rect = outline.getBoundingClientRect();
      const width = doc.documentElement.clientWidth;
      const height = doc.documentElement.clientHeight;
      pencil.hidden = !outline.getClientRects().length || rect.bottom < 0 || rect.top > height;
      pencil.style.top = Math.min(height - 40, Math.max(4, rect.top - 30)) + 'px';
      pencil.style.left = Math.min(width - 40, Math.max(4, rect.right - 20)) + 'px';
    }

    function highlight(element) {
      if (edit || publishing || target === element) return;
      if (target) outlined(target).classList.remove('inline-target');
      target = element;
      if (!target) {
        pencil.hidden = true;
        return;
      }
      outlined(target).classList.add('inline-target');
      pencil.setAttribute('aria-label', 'Edit ' + fields.get(target).label);
      positionPencil();
    }

    function beginEdit() {
      if (!target || edit || publishing) return;
      const element = target;
      const field = fields.get(element);
      const isText = field.kind === 'text';
      const original = isText ? element.innerText : { src: element.getAttribute('src'), alt: element.alt };
      const nodes = isText ? [...element.childNodes].map(node => node.cloneNode(true)) : [];
      const toolbar = document.createElement('div');
      toolbar.className = 'inline-toolbar';
      if (!isText) toolbar.classList.add('inline-photo-toolbar');
      const title = document.createElement('strong');
      title.textContent = 'Editing ' + field.label;
      toolbar.append(title);

      const feedback = document.createElement('p');
      feedback.setAttribute('role', 'status');
      let photoSelect;
      let description;

      function positionToolbar() {
        const frameRect = frame.getBoundingClientRect();
        const anchor = outlined(element).getBoundingClientRect();
        const scale = frameRect.width / frame.offsetWidth;
        const edge = 8;
        const right = Math.min(window.innerWidth - edge, frameRect.left + anchor.right * scale);
        const bottom = frameRect.top + anchor.bottom * scale;
        toolbar.style.left = Math.max(edge, right - toolbar.offsetWidth) + 'px';
        toolbar.style.top = Math.max(edge, Math.min(bottom + edge, window.innerHeight - toolbar.offsetHeight - edge)) + 'px';
      }

      function finish(save) {
        const value = isText
          ? (field.singleLine ? element.innerText.replace(/\n/g, ' ') : element.innerText).trim()
          : { src: photoSelect.value, alt: description.value.trim() };
        if (save && isText && (!value || value.length > (field.singleLine ? 160 : 4000))) {
          feedback.textContent = 'Enter text within the length limit before saving.';
          return;
        }

        const changed = isText ? value !== original.trim() : value.src !== original.src || value.alt !== original.alt;
        if (isText) {
          element.removeAttribute('contenteditable');
          if (!save || !changed) element.replaceChildren(...nodes);
          else applyValue(element, field, value);
        } else if (!save) {
          applyValue(element, field, original);
        }
        if (save && changed) {
          draft[pageKey] = { ...draft[pageKey], [field.id]: value };
          status.textContent = rememberDraft()
            ? 'Draft saved. Publish changes when you’re ready.'
            : 'Draft is ready to publish. This browser could not save a local copy.';
        }
        observer.disconnect();
        toolbar.remove();
        outlined(element).classList.remove('inline-active');
        edit = null;
        refreshControls();
        element.focus({ preventScroll: true });
        positionPencil();
      }

      if (!isText) {
        const photoLabel = document.createElement('label');
        photoLabel.textContent = 'Photo';
        photoSelect = document.createElement('select');
        for (const item of photos) {
          const option = document.createElement('option');
          option.value = item.src;
          option.textContent = item.label;
          photoSelect.append(option);
        }
        if (!photos.some(item => item.src === original.src)) {
          const option = document.createElement('option');
          option.value = original.src;
          option.textContent = 'Current uploaded photo';
          photoSelect.append(option);
        }
        photoSelect.value = original.src;
        photoLabel.append(photoSelect);
        const descriptionLabel = document.createElement('label');
        descriptionLabel.textContent = 'Describe the photo';
        description = document.createElement('input');
        description.maxLength = 300;
        description.value = original.alt;
        descriptionLabel.append(description);
        const uploadLabel = document.createElement('label');
        uploadLabel.textContent = 'Upload a new photo (JPEG, PNG, or WebP)';
        const upload = document.createElement('input');
        upload.type = 'file';
        upload.accept = 'image/jpeg,image/png,image/webp';
        uploadLabel.append(upload);
        toolbar.append(photoLabel, uploadLabel, descriptionLabel);
        photoSelect.addEventListener('change', () => {
          description.value = photos.find(item => item.src === photoSelect.value)?.alt ?? original.alt;
          applyValue(element, field, { src: photoSelect.value, alt: description.value });
        });
        upload.addEventListener('change', async () => {
          const file = upload.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            feedback.textContent = 'Choose a JPEG, PNG, or WebP photo up to 5 MB.';
            return;
          }

          const saveButton = toolbar.querySelector('.inline-save');
          saveButton.disabled = true;
          upload.disabled = true;
          feedback.textContent = 'Uploading photo…';
          try {
            const response = await fetch('/admin/content/photos', {
              method: 'POST',
              headers: { 'X-Auth-CSRF': document.querySelector('meta[name="auth-csrf"]')?.content || '', 'Content-Type': file.type },
              body: file,
              redirect: 'error'
            });
            if (!response.ok) throw new Error('Upload failed');
            const { src } = await response.json();
            if (!toolbar.isConnected) return;
            if (![...photoSelect.options].some(option => option.value === src)) {
              const option = document.createElement('option');
              option.value = src;
              option.textContent = file.name;
              photoSelect.append(option);
            }
            photoSelect.value = src;
            description.value = '';
            applyValue(element, field, { src, alt: '' });
            feedback.textContent = 'Photo ready. Add a short description, then save your changes.';
          } catch {
            feedback.textContent = 'The photo could not be uploaded. Try a different image.';
          } finally {
            saveButton.disabled = false;
            upload.disabled = false;
          }
        });
        description.addEventListener('input', () => { element.alt = description.value; });
      }

      const actions = document.createElement('div');
      actions.className = 'inline-edit-actions';
      for (const [label, save] of [['Cancel', false], ['Save changes', true]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = save ? 'button inline-save' : 'button inline-cancel';
        button.textContent = label;
        button.addEventListener('click', () => finish(save));
        actions.append(button);
      }
      toolbar.append(actions, feedback);
      editControls.append(toolbar);
      edit = { cancel: () => finish(false), position: positionToolbar };
      const observer = new ResizeObserver(positionToolbar);
      observer.observe(toolbar);
      observer.observe(outlined(element));
      positionToolbar();
      pencil.hidden = true;
      outlined(element).classList.add('inline-active');
      refreshControls();

      if (isText) {
        element.contentEditable = 'plaintext-only';
        element.focus({ preventScroll: true });
        const caret = doc.createRange();
        caret.selectNodeContents(element);
        caret.collapse(false);
        const selection = doc.getSelection();
        selection.removeAllRanges();
        selection.addRange(caret);
      } else {
        photoSelect.focus();
      }
    }

    function nearestEditable(element) {
      return targets.get(element.closest('.inline-editable'));
    }

    pencil.addEventListener('click', beginEdit);
    doc.addEventListener('pointerover', event => {
      clearTimeout(hidePencilTimer);
      if (event.target.closest('.inline-pencil')) return;
      const item = nearestEditable(event.target);
      if (item) highlight(item);
      else hidePencilTimer = setTimeout(() => highlight(null), 250);
    });
    doc.addEventListener('focusin', event => {
      const item = nearestEditable(event.target);
      if (item) highlight(item);
    });
    doc.addEventListener('click', event => {
      const link = event.target.closest('a');
      if (link) {
        event.preventDefault();
        let destination;
        try { destination = new URL(link.href, doc.location.href); } catch { return; }
        const linkedPage = Object.entries(pages).find(([, config]) => new URL(config.url, doc.location.origin).pathname === destination.pathname);
        if (linkedPage && !edit && !publishing) {
          page.value = linkedPage[0];
          frame.src = linkedPage[1].url;
        }
        return;
      }
      if (event.target.closest('button, input, select, textarea, label')) event.preventDefault();
      if (event.pointerType === 'touch') {
        const item = nearestEditable(event.target);
        if (item) highlight(item);
      }
    });
    doc.addEventListener('keydown', event => {
      if (edit && event.key === 'Escape') edit.cancel();
      else if (!edit && event.key === 'Enter' && nearestEditable(event.target)) {
        event.preventDefault();
        highlight(nearestEditable(event.target));
        beginEdit();
      }
    });
    doc.addEventListener('submit', event => event.preventDefault());
    const positionControls = () => {
      positionPencil();
      edit?.position();
    };
    doc.addEventListener('scroll', positionControls);
    frame.contentWindow.addEventListener('resize', positionControls);

    const slides = [...doc.querySelectorAll('.impact-slide')];
    if (slides.length) {
      let active = 0;
      const controls = doc.querySelector('[data-impact-controls]');
      function showSlide(index) {
        highlight(null);
        active = (index + slides.length) % slides.length;
        slides.forEach((slide, i) => { slide.hidden = i !== active; });
      }
      controls.querySelector('[data-impact-previous]').addEventListener('click', () => { if (!edit) showSlide(active - 1); });
      controls.querySelector('[data-impact-next]').addEventListener('click', () => { if (!edit) showSlide(active + 1); });
      controls.hidden = false;
      showSlide(0);
    }
    refreshControls();
  }

  // Send the current draft to the server and report whether it was published.
  async function publishDraft() {
    publishing = true;
    refreshControls();
    try {
      const response = await fetch('/admin/content/publish', {
        method: 'POST',
        headers: { 'X-Auth-CSRF': document.querySelector('meta[name="auth-csrf"]')?.content || '', 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
        redirect: 'error'
      });
      if (!response.ok) throw new Error('Publish failed');
      draft = {};
      rememberDraft();
      status.textContent = 'Changes published to the website.';
      frame.src = pages[page.value].url;
    } catch {
      status.textContent = 'The changes could not be published. Your draft is still available.';
    } finally {
      publishing = false;
      refreshControls();
    }
  }

  function fitPreview() {
    const phone = frameContainer.dataset.size === 'phone';
    const width = phone ? 390 : 1440;
    const height = phone ? 844 : 900;
    const scale = Math.min(1, frameContainer.clientWidth / width);
    frame.style.width = width + 'px';
    frame.style.height = height + 'px';
    frame.style.transform = 'scale(' + scale + ')';
    frame.style.left = (frameContainer.clientWidth - width * scale) / 2 + 'px';
    frameContainer.style.height = height * scale + 'px';
    edit?.position();
  }

  editControls.addEventListener('keydown', event => {
    if (edit && event.key === 'Escape') edit.cancel();
  });
  window.addEventListener('scroll', () => edit?.position(), { passive: true });

  frame.addEventListener('load', connectPreview);
  page.addEventListener('change', () => { frame.src = pages[page.value].url; });
  publish.addEventListener('click', publishDraft);
  for (const button of devices) {
    button.addEventListener('click', () => {
      frameContainer.dataset.size = button.dataset.previewSize;
      fitPreview();
      for (const option of devices) option.setAttribute('aria-pressed', String(option === button));
    });
  }
  new ResizeObserver(fitPreview).observe(frameContainer);
  fitPreview();
  refreshControls();
  if (frame.contentDocument?.readyState === 'complete' && frame.contentDocument.querySelector('#home-slogan')) connectPreview();
}
