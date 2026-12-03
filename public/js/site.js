const impactCarousel = document.querySelector('[data-impact-carousel]');

if (impactCarousel) {
  const slideGroup = impactCarousel.querySelector('[data-impact-slides]');
  const slides = [...slideGroup.children];
  const controls = impactCarousel.querySelector('[data-impact-controls]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let activeSlide = 0;
  let rotationTimer;

  function showSlide(index) {
    activeSlide = (index + slides.length) % slides.length;
    slides.forEach((slide, position) => {
      slide.hidden = position !== activeSlide;
    });
  }

  function restartRotation() {
    window.clearInterval(rotationTimer);
    if (reducedMotion.matches) return;

    rotationTimer = window.setInterval(() => {
      if (!document.hidden && !impactCarousel.matches(':hover, :focus-within')) {
        slideGroup.setAttribute('aria-live', 'off');
        showSlide(activeSlide + 1);
      }
    }, 10000);
  }

  function step(direction) {
    slideGroup.setAttribute('aria-live', 'polite');
    showSlide(activeSlide + direction);
    restartRotation();
  }

  controls.querySelector('[data-impact-previous]').addEventListener('click', () => step(-1));
  controls.querySelector('[data-impact-next]').addEventListener('click', () => step(1));
  reducedMotion.addEventListener('change', restartRotation);

  showSlide(0);
  controls.hidden = false;
  restartRotation();
}

const inquiryPreview = document.querySelector('[data-inquiry-form]');

if (inquiryPreview) {
  const inquiryType = inquiryPreview.elements.inquiry_type;
  const conditionalSections = inquiryPreview.querySelectorAll('[data-inquiry-types]');

  function updateInquirySections() {
    conditionalSections.forEach(section => {
      const applies = section.dataset.inquiryTypes.split(' ').includes(inquiryType.value);
      section.hidden = !applies;
      section.disabled = !applies;
    });
  }

  inquiryType.addEventListener('change', updateInquirySections);
  inquiryPreview.addEventListener('submit', async event => {
    event.preventDefault();
    const status = inquiryPreview.querySelector('#inquiry-status');
    const button = inquiryPreview.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const response = await fetch(inquiryPreview.action, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(new FormData(inquiryPreview)) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Your inquiry could not be sent.');
      inquiryPreview.reset(); updateInquirySections();
      status.textContent = 'Your inquiry has been sent. Thank you for getting in touch.';
    } catch (error) { status.textContent = error.message || 'Your inquiry could not be sent. Please try again.'; }
    finally { button.disabled = false; status.scrollIntoView({ block: 'nearest' }); }
  });
  updateInquirySections();
}

const accountForm = document.querySelector('[data-account-form]');

if (accountForm) {
  const password = accountForm.elements.password;
  const showPassword = accountForm.querySelector('[data-show-password]');

  showPassword.addEventListener('change', () => {
    password.type = showPassword.checked ? 'text' : 'password';
  });

  if (accountForm.hasAttribute('data-account-preview')) {
    const feedback = accountForm.querySelector('[role="status"]');
    accountForm.addEventListener('submit', event => {
      event.preventDefault();
      feedback.textContent = 'This form isn’t connected yet. Your information wasn’t sent or saved.';
    });

    accountForm.querySelector('fieldset').disabled = false;
  }
}
