'use strict';
document.getElementById('f').onsubmit = async (e) => {
  e.preventDefault();
  const $ = (id) => document.getElementById(id);
  const res = await fetch('/admin/code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: $('key').value, days: Number($('days').value) }),
  });
  const data = await res.json().catch(() => ({}));
  $('out').value = data.code || data.error || 'Xəta baş verdi.';
  $('out').select();
};
