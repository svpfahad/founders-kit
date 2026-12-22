// The buttons, the clock and the keys of a prep. build-prep.py copies this file into every page.
// HQ runs exactly this script and nothing else in a page, so after a change here build all the preps again.
(() => {
  const body = document.body, T = JSON.parse(body.dataset.words), plan = Number(body.dataset.minutes);
  const rows = [...document.querySelectorAll('.row')], bar = document.querySelector('.bar');
  const back = bar.querySelector('.back'), clock = bar.querySelector('.clock'), only = bar.querySelector('.only'), next = bar.querySelector('.next');
  const fresh = () => ({ at: -1, since: 0, only: false });
  // HQ opens the page as "#hq", in a locked frame: it can only tell HQ the place in the script, and pass on Esc and Cmd+K.
  const hq = location.hash.startsWith('#hq'), tell = (what) => { if (hq) parent.postMessage(what, '*'); };
  body.classList.toggle('hq', hq);
  // The place lives in the tab's history, so a reload keeps it. sessionStorage can lose it.
  let s = { ...fresh(), ...history.state };
  if (hq && !history.state) try { s = { ...s, ...JSON.parse(decodeURIComponent(location.hash.slice(4))) }; } catch {}
  if (!(s.at >= -1 && s.at < rows.length)) s = fresh();
  const skipped = (k) => s.only && k > s.at && rows[k].matches('.isq:not(.must)');
  const from = (k, way) => { k += way; while (k >= 0 && k < rows.length && skipped(k)) k += way; return k; };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function time() {
    tell({ place: s });
    clock.hidden = !s.since;
    if (!s.since) return;
    const m = Math.floor((Date.now() - s.since) / 60000);
    clock.textContent = (plan ? T.of : T.min).replace('{m}', m).replace('{p}', plan);
    clock.classList.toggle('late', plan > 0 && m >= plan);
  }
  function show(move) {
    body.classList.toggle('on', s.at >= 0);
    rows.forEach((r, k) => {
      r.classList.toggle('done', k < s.at);
      r.classList.toggle('now', k === s.at);
      r.classList.toggle('skip', skipped(k));
      if (k === s.at) r.setAttribute('aria-current', 'step'); else r.removeAttribute('aria-current');
    });
    back.disabled = s.at < 0;
    next.textContent = s.at < 0 ? T.start : from(s.at, 1) >= rows.length ? T.over : T.next;
    only.textContent = s.only ? T.all : T.only;
    only.setAttribute('aria-pressed', s.only);
    bar.style.setProperty('--at', (s.at + 1) / rows.length);
    time();
    try { history.replaceState(s, ''); } catch {}
    if (!move) return;
    const how = calm.matches ? 'auto' : 'smooth';
    if (s.at < 0) scrollTo({ top: 0, behavior: how }); else rows[s.at].scrollIntoView({ block: 'start', behavior: how });
  }
  function go(k) {
    if (k >= rows.length) s = fresh();
    else { s.at = Math.max(-1, k); if (s.at >= 0 && !s.since) s.since = Date.now(); }
    show(true);
  }
  next.onclick = () => go(from(s.at, 1));
  back.onclick = () => go(from(s.at, -1));
  only.onclick = () => { s.only = !s.only; show(s.at >= 0); };
  clock.onclick = () => { s.since = Date.now(); show(false); };
  rows.forEach((r, k) => r.addEventListener('click', () => { if (s.at >= 0 && k !== s.at && !String(getSelection())) go(k); }));
  addEventListener('keydown', (e) => {
    // The question list may be on a shared screen: no key may bring the notes back.
    if (body.classList.contains('list')) return;
    const cmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
    if (hq && (cmdK || e.key === 'Escape')) { e.preventDefault(); return tell({ key: cmdK ? 'k' : 'Escape' }); }
    if (e.code !== 'Space' || e.target.closest('a, button')) return;
    e.preventDefault(); e.shiftKey ? back.click() : next.click();
  });
  document.querySelectorAll('[data-list]').forEach((b) => { b.onclick = () => {
    const list = b.dataset.list === 'open';
    body.classList.toggle('list', list);
    if (list) scrollTo(0, 0); else show(true);
  }; });
  document.querySelectorAll('[data-print]').forEach((b) => { b.onclick = () => print(); });
  document.querySelectorAll('.links button').forEach((b) => { b.hidden = false; });
  bar.hidden = false;
  setInterval(time, 5000);
  show(s.at >= 0);
})();
