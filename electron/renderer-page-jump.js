'use strict';
// Page jump bar (screen map 2026-12-08): a row of chips at the top of a long
// page (Schedule). Each chip scrolls its section into view; the chip for the
// section nearest the top is marked aria-current. A chip whose section is
// hidden (for example Wi-Fi timers in a build without them) hides too.
(function setupPageJump() {
  const bars = document.querySelectorAll('nav.page-jump');
  bars.forEach(bar => {
    const chips = [...bar.querySelectorAll('.page-jump-chip[data-jump]')];
    const targetOf = chip => document.querySelector(chip.dataset.jump);
    const isShown = el => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
    const mark = chip => chips.forEach(c => {
      if (c === chip) c.setAttribute('aria-current', 'true');
      else c.removeAttribute('aria-current');
    });
    const syncHidden = () => chips.forEach(chip => {
      const target = targetOf(chip);
      // Only hide for a section that exists and is explicitly hidden; while
      // the page itself is hidden every rect is empty, so check [hidden].
      chip.hidden = !target || target.hidden;
    });
    chips.forEach(chip => chip.addEventListener('click', () => {
      const target = targetOf(chip);
      if (!isShown(target)) return;
      mark(chip);
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const heading = target.querySelector('h3, h2');
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.setAttribute('data-jump-focus', '');
        heading.focus({ preventScroll: true });
      }
    }));
    syncHidden();
    // Mark the last section whose top has passed just under the bar.
    let queued = false;
    const syncCurrent = () => {
      queued = false;
      const barRect = bar.getBoundingClientRect();
      if (!barRect.height) return;
      const line = barRect.bottom + 24;
      let current = null;
      for (const chip of chips) {
        const target = targetOf(chip);
        if (!isShown(target)) continue;
        // A section scrolled to by its chip stops scroll-margin-top below the
        // bar; count that as reached, or the chip above it stays marked.
        const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
        if (target.getBoundingClientRect().top - margin <= line) current = chip;
      }
      mark(current || chips.find(c => isShown(targetOf(c))) || null);
      syncHidden();
    };
    document.addEventListener('scroll', () => {
      if (!queued) { queued = true; requestAnimationFrame(syncCurrent); }
    }, { capture: true, passive: true });
  });
})();
