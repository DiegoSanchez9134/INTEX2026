// Report form behavior when there are no photos to prepare.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '../public/js/field-report.js'), 'utf8');
function setup(files) {
  const listeners = {};
  const button = { disabled: false, textContent: 'Submit for review' };
  const checkbox = { checked: false, addEventListener() {} };
  const consentFiles = { disabled: true, files: [] };
  const upload = { hidden: false, querySelector: () => consentFiles };
  const input = { disabled: false, files };
  const form = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    querySelectorAll: () => [input, consentFiles],
    querySelector: () => button,
    requestSubmit: () => { form.resubmissions++; }, resubmissions: 0
  };
  const message = { textContent: '', scrollIntoView() {} };
  const document = { querySelector(selector) { return ({'#child-consent':checkbox,'#consent-upload':upload,'#get-location':{addEventListener() {}},'#location-message':message,'.report-form':form})[selector]; } };
  const window = { DataTransfer: function () {}, createImageBitmap() {} };
  vm.runInNewContext(script, { document, window, navigator: {} });
  return { listeners, button, form };
}
for (const [name, files] of [['no files', []], ['a PDF without photos', [{ type: 'application/pdf' }]]]) {
  test(`submitting ${name} does not enter photo preparation`, async () => {
    const {listeners,button,form} = setup(files);
    let prevented = false;
    await listeners.submit({preventDefault() { prevented = true; }});
    assert.equal(prevented, false);
    assert.equal(button.disabled, false);
    assert.equal(form.resubmissions, 0);
  });
}
