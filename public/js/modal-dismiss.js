(() => {
  let backdropPress = null;

  // Only close a dialog when the pointer started and ended on its backdrop.
  function isOutside(dialog, event) {
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  }

  document.addEventListener('pointerdown', event => {
    backdropPress = null;
    const dialog = event.target;
    if (event.isPrimary && event.button === 0 && dialog instanceof HTMLDialogElement &&
        dialog.open && isOutside(dialog, event)) {
      backdropPress = { dialog, pointerId: event.pointerId };
    }
  });

  document.addEventListener('pointercancel', () => { backdropPress = null; });
  document.addEventListener('click', event => {
    const press = backdropPress;
    backdropPress = null;
    if (!press || event.button !== 0 || event.target !== press.dialog || !press.dialog.open ||
        ('pointerId' in event && event.pointerId !== press.pointerId) || !isOutside(press.dialog, event)) return;
    press.dialog.close();
  });
})();
