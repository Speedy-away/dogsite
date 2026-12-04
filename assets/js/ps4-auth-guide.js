(() => {
  'use strict';
  const search = document.getElementById('auth-code-search');
  if (!search) return;
  const rows = [...document.querySelectorAll('[data-auth-code]')];
  const filters = [...document.querySelectorAll('[data-auth-family]')];
  const status = document.getElementById('auth-code-status');
  const empty = document.getElementById('auth-code-empty');
  const form = document.getElementById('auth-code-form');
  const clear = document.getElementById('auth-code-clear');
  let family = 'all';
  const update = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const row of rows) {
      const code = row.dataset.authCode.toLowerCase();
      const compact = code.replaceAll('-', '');
      const text = row.textContent.toLowerCase();
      const matches = (family === 'all' || code.startsWith(family)) && words.every(word =>
        text.includes(word) || compact.includes(word.replaceAll('-', '')));
      row.hidden = !matches;
      if (matches) shown++;
    }
    for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.authFamily === family));
    status.textContent = 'Showing ' + shown + ' of ' + rows.length + ' codes';
    empty.hidden = shown !== 0;
  };
  form.addEventListener('submit', event => event.preventDefault());
  search.addEventListener('input', update);
  for (const button of filters) button.addEventListener('click', () => {
    family = button.dataset.authFamily;
    update();
  });
  clear.addEventListener('click', () => {
    search.value = '';
    family = 'all';
    update();
    search.focus();
  });
  const revealHash = () => {
    const target = document.getElementById(location.hash.slice(1));
    if (!target || !target.matches('[data-auth-code]')) return;
    search.value = target.dataset.authCode;
    family = 'all';
    update();
    requestAnimationFrame(() => target.scrollIntoView({ block:'center' }));
  };
  window.addEventListener('hashchange', revealHash);
  update();
  revealHash();
})();
