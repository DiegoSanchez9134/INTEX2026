// Let the pillar cards open their details for mouse and touch visitors.
document.querySelectorAll('.pillar-image').forEach(photo => {
  const details = photo.querySelector('.pillar-details');
  if (!details) return;

  photo.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && !photo.querySelector('.inline-editable')) {
      details.open = true;
    }
  });

  photo.addEventListener('pointerleave', event => {
    if (event.pointerType === 'mouse' && !details.querySelector(':focus-visible') && !photo.querySelector('.inline-editable')) {
      details.open = false;
    }
  });

  details.addEventListener('click', event => {
    if (event.pointerType === 'mouse' && photo.matches(':hover') && !photo.querySelector('.inline-editable')) {
      event.preventDefault();
    }
    if (event.pointerType === 'touch' && event.target.closest('.pillar-overlay') && !event.target.closest('.inline-editable')) {
      details.open = false;
    }
  });
});

// Rotate the impact slides, while respecting reduced motion settings.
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

// Show only the extra inquiry fields that fit the selected type.
const inquiryForm = document.querySelector('[data-inquiry-form]');

if (inquiryForm) {
  const inquiryType = inquiryForm.elements.inquiry_type;
  const conditionalSections = inquiryForm.querySelectorAll('[data-inquiry-types]');

  function updateInquirySections() {
    conditionalSections.forEach(section => {
      const applies = section.dataset.inquiryTypes.split(' ').includes(inquiryType.value);
      section.hidden = !applies;
      section.disabled = !applies;
    });
  }

  inquiryType.addEventListener('change', updateInquirySections);
  updateInquirySections();
}

// Keep the password visibility control in sync with its checkbox.
const accountForm = document.querySelector('[data-account-form]');

if (accountForm) {
  const password = accountForm.elements.password;
  const showPassword = accountForm.querySelector('[data-show-password]');

  showPassword.addEventListener('change', () => {
    password.type = showPassword.checked ? 'text' : 'password';
  });

  if (accountForm.hasAttribute('data-login-form')) {
    accountForm.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.repeat || !event.target.matches('input')) return;
      event.preventDefault();
      accountForm.requestSubmit(accountForm.querySelector('button[type="submit"]'));
    });
  }

  if (accountForm.hasAttribute('data-account-preview')) {
    const feedback = accountForm.querySelector('[role="status"]');
    accountForm.addEventListener('submit', event => {
      event.preventDefault();
      feedback.textContent = 'This form isn’t connected yet. Your information wasn’t sent or saved.';
    });

    accountForm.querySelector('fieldset').disabled = false;
  }
}
