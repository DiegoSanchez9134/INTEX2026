(() => {
  'use strict';
  const select = document.querySelector('#report-type');
  if (!select) return;
  const general = document.querySelector('#general-report-fields');
  const financial = document.querySelector('#financial-report-fields');
  const items = document.querySelector('#expense-items');
  const value = document.querySelector('#expense-items-value');
  const total = document.querySelector('#expense-total');
  const add = document.querySelector('#add-expense');
  function updateTotal() {
    const rows = [...items.querySelectorAll('.expense-item')].map(row => ({name:row.querySelector('[data-name]').value, amount:row.querySelector('[data-amount]').value}));
    value.value = JSON.stringify(rows);
    const cents = rows.reduce((sum, row) => {
      if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(row.amount)) return sum;
      const [whole, fraction = ''] = row.amount.split('.'); return sum + Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    }, 0);
    total.textContent = (cents / 100).toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
  }
  function addRow(item = {}) {
    if (items.children.length >= 20) return;
    const row=document.createElement('div'); row.className='expense-item';
    const nameLabel=document.createElement('label'); nameLabel.textContent='Expense item';
    const name=document.createElement('input'); name.type='text'; name.maxLength=120; name.required=true; name.dataset.name=''; name.value=item.name || ''; name.autocomplete='off'; nameLabel.append(name);
    const amountLabel=document.createElement('label'); amountLabel.textContent='Amount';
    const amount=document.createElement('input'); amount.type='number'; amount.inputMode='decimal'; amount.min='0.01'; amount.max='9999999999.99'; amount.step='0.01'; amount.required=true; amount.dataset.amount=''; amount.value=item.amount ?? ''; amountLabel.append(amount);
    const remove=document.createElement('button'); remove.type='button'; remove.className='expense-remove'; remove.textContent='Remove'; remove.setAttribute('aria-label','Remove expense item');
    remove.addEventListener('click',()=>{row.remove();if(!items.children.length)addRow();updateTotal();});
    row.append(nameLabel,amountLabel,remove);items.append(row); updateTotal();
  }
  function loadRows() {
    let rows=[]; try {rows=JSON.parse(value.value || '[]');} catch {}
    items.replaceChildren(); if(Array.isArray(rows)) rows.slice(0,20).forEach(addRow); if(!items.children.length) addRow();
  }
  function updateType() {
    const isFinancial=select.value==='financial'; general.hidden=isFinancial; financial.hidden=!isFinancial;
    general.querySelectorAll('fieldset').forEach(fieldset=>{fieldset.disabled=isFinancial;});
    financial.disabled=!isFinancial; updateTotal();
  }
  add.addEventListener('click',()=>addRow()); items.addEventListener('input',updateTotal);
  select.addEventListener('change',updateType); loadRows(); updateType();
  window.fieldReportType = {loadRows, updateType};
})();
