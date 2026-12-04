(() => {
  const message = document.querySelector('#photo-message') || document.querySelector('#location-message');
  // Resize images before upload when the browser supports it; the server also
  // validates and compresses every image. PDFs are never changed.
  const form = document.querySelector('.report-form');
  const date = form.querySelector('[name=visit_date]');
  if (date && !date.value && !form.querySelector('[name=version]')) { const now = new Date(); date.value = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'); }
  let prepared = false;
  form.addEventListener('submit', async event => {
    if (event.defaultPrevented || prepared || !window.DataTransfer || !window.createImageBitmap) return;
    const inputs = [...form.querySelectorAll('input[type=file]')].filter(input => !(input.matches?.(':disabled') ?? input.disabled));
    if (!inputs.some(input => [...input.files].some(file => file.type.startsWith('image/')))) return;
    event.preventDefault();
    const button = form.querySelector('[type=submit]'); button.disabled = true; button.textContent = 'Preparing photos…';
    try {
      const replacements = [];
      for (const input of inputs) {
        const transfer = new DataTransfer();
        for (const file of input.files) {
          if (!file.type.startsWith('image/')) { transfer.items.add(file); continue; }
          const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
          const scale = Math.min(1, 1600 / image.width, 1600 / image.height);
          const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height); image.close();
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78));
          if (!blob) throw new Error('Unable to compress image');
          transfer.items.add(new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' }));
        }
        replacements.push([input,transfer.files]);
      }
      replacements.forEach(([input,files]) => { input.files = files; });
      prepared = true;
      button.disabled = false; button.textContent = 'Submit';
      form.requestSubmit();
    } catch (error) {
      message.textContent = 'A photo could not be prepared. Please choose JPEG, PNG, or WebP images and try again.';
      message.scrollIntoView(); button.disabled = false; button.textContent = 'Submit';
    }
  });
})();
