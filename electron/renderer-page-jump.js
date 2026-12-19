'use strict';
// Schedule's tabs. The page used to be one long scroll with five jump chips;
// each chip is now a part of its own and only that part is on screen. A block
// belongs to the parts named in its data-part (space separated).
(function setupPageParts() {
  const bar = document.getElementById('sch-jump');
  const page = bar?.closest('.ns-main-panel');
  if (!bar || !page) return;
  const tabs = [...bar.querySelectorAll('.page-jump-chip[data-part-tab]')];
  const blocks = [...page.querySelectorAll('[data-part]')];
  const partsOf = block => block.dataset.part.split(' ');
  let current = '';

  function show(part) {
    if (!tabs.some(tab => tab.dataset.partTab === part)) return false;
    current = part;
    page.dataset.shows = part;
    tabs.forEach(tab => {
      if (tab.dataset.partTab === part) tab.setAttribute('aria-current', 'true');
      else tab.removeAttribute('aria-current');
    });
    // A class, not [hidden]: some blocks use [hidden] for their own reasons.
    blocks.forEach(block => block.classList.toggle('is-other-part', !partsOf(block).includes(part)));
    return true;
  }

  tabs.forEach(tab => tab.addEventListener('click', () => {
    show(tab.dataset.partTab);
    page.closest('.dashboard')?.scrollTo?.({ top: 0 });
  }));

  // For links from elsewhere and the date planner: put the part that holds
  // `target` on screen. With returnWhenClosed, the part shown before comes
  // back once that editor closes, so planning several dates stays in one place.
  window.showPagePart = (target, { returnWhenClosed = null } = {}) => {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    const block = el?.closest('[data-part]');
    if (!block) return false;
    const from = current;
    const parts = partsOf(block);
    if (parts.includes(current)) return true;
    show(parts[0]);
    if (returnWhenClosed) {
      const isClosed = () => returnWhenClosed.hidden || returnWhenClosed.style.display === 'none';
      const watch = new MutationObserver(() => {
        if (!isClosed()) return;
        watch.disconnect();
        if (current === parts[0]) show(from);
      });
      watch.observe(returnWhenClosed, { attributes: true, attributeFilter: ['hidden', 'style'] });
    }
    return true;
  };
  show(tabs[0]?.dataset.partTab || '');
})();
