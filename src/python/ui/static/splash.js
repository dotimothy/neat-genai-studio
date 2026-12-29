/* Ends the splash screen: once it has played and the page is ready, or at once
 * with any key or a tap. The template shows it, before anything else is drawn. */
(() => {
  const KEY = 'studioSplash', LONG = 2700, LEAVE = 850;
  const body = document.body, splash = document.getElementById('splash');

  const panel = document.querySelector('.settings-tab-panel[data-tab="appearance"]');
  if (panel) {
    const row = document.createElement('div'), label = document.createElement('label'), box = document.createElement('input');
    row.className = 'setting-row'; label.className = 'setting-label'; label.htmlFor = box.id = 'toggleSplash';
    box.type = 'checkbox'; box.checked = localStorage.getItem(KEY) !== 'off';
    box.addEventListener('change', () => localStorage.setItem(KEY, box.checked ? 'on' : 'off'));
    label.append(box, ' Splash screen'); row.append(label); panel.append(row);
  }
  if (!splash || !body.classList.contains('splash-on')) return;

  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    splash.classList.add('is-leaving');
    window.removeEventListener('keydown', leave, true);
    setTimeout(() => body.classList.remove('splash-on'), LEAVE);
  };
  splash.addEventListener('pointerdown', leave);
  window.addEventListener('keydown', leave, true);
  const loaded = document.readyState === 'complete' ? Promise.resolve() : new Promise((done) => window.addEventListener('load', done, { once: true }));
  Promise.all([loaded, new Promise((done) => setTimeout(done, Math.max(0, LONG - performance.now())))]).then(leave);
  setTimeout(leave, 7000);                    // a slow page is still better than a stuck splash
})();
