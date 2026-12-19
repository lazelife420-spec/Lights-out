/* The watch face (v11.9): what the analog and hybrid clocks look like on the
   timer's glass. The dials are rendered (assets/watchface, made by
   design/watchface/dial.py): a sandwich dial with the markers cut through to a
   lit layer, or applied numerals. The hands are drawn here: each has two
   polished slopes that take the light by where the hand points, and the
   markers glow warmer in the evening.

   Appearance only. renderer.js owns the time and the second hand's motion;
   this file never reads or changes a timer. A face with its own dial or marker
   colour, or another hand style, keeps the plain drawing. */
(function (root) {
  'use strict';

  const DIALS = ['bars', 'minutes', 'arabic', 'roman'];
  const LIGHT_FROM = -36;                       // the lamp stands upper left, as in the renders
  const DARK = [78, 70, 60];
  const BRIGHT = [255, 246, 230];
  const NS = 'http://www.w3.org/2000/svg';

  // How lit the two slopes of a hand are (0..1) when it points at `deg`.
  function slopes(deg) {
    const lit = side => 0.5 + 0.5 * Math.cos((deg + side - LIGHT_FROM) * Math.PI / 180);
    return { left: lit(-90), right: lit(90) };
  }
  const shade = k => `rgb(${DARK.map((d, i) => Math.round(d + (BRIGHT[i] - d) * k)).join(', ')})`;

  // 0 by day, 1 by night, an hour or two in between at dusk and dawn.
  function evening(date) {
    const h = date.getHours() + date.getMinutes() / 60;
    if (h >= 8 && h < 18) return 0;
    if (h >= 18 && h < 20) return (h - 18) / 2;
    if (h >= 6 && h < 8) return (8 - h) / 2;
    return 1;
  }

  // The rendered dial for this clock, or null for the plain drawing.
  function dialFor({ dial, classes }) {
    if (!DIALS.includes(dial)) return null;
    if (classes.contains('has-dial-color') || classes.contains('has-marker-color')) return null;
    if (['bold', 'minimal', 'neon', 'classic'].some(s => classes.contains(`style-${s}`))) return null;
    return dial;
  }

  function svgEl(tag, attrs, parent, before = null) {
    const node = root.document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    parent.insertBefore(node, before);
    return node;
  }

  // One hand: a left and a right slope that meet on a ridge, and a lit strip.
  function hand(parent, name, { tip, half, tail, strip }) {
    const g = svgEl('g', { class: `wf-hand wf-${name}` }, parent);
    const y = 50 - tip, w = 50 - tip * 0.16, t = 50 + tail;
    const side = s => `M50 ${y} L${50 + s * 0.45} ${y} L${50 + s * half} ${w} L${50 + s * half * 0.5} ${t} L50 ${t} Z`;
    return {
      g,
      left: svgEl('path', { d: side(-1) }, g),
      right: svgEl('path', { d: side(1) }, g),
      strip: svgEl('line', { class: 'wf-strip', x1: 50, x2: 50, y1: 50 - tip * 0.88, y2: 50 - tip * 0.36, 'stroke-width': strip }, g)
    };
  }

  const overBackdrop = svg => Boolean(svg.id === 'analog-clock' && root.document?.body?.classList?.contains('has-backdrop'));

  const built = new WeakMap();   // the idle clock and Clock Studio's preview
  function build(svg) {
    const first = svg.firstChild;
    const image = cls => svgEl('image', { class: cls, x: -8, y: -8, width: 116, height: 116 }, svg, first);
    const day = image('wf-dial'), night = image('wf-dial');
    const hands = svgEl('g', { class: 'wf-hands' }, svg, svg.querySelector('.analog-hand.hour'));
    const hour = hand(hands, 'hour', { tip: 35, half: 3.2, tail: 8, strip: 1.5 });
    const minute = hand(hands, 'minute', { tip: 49.5, half: 2, tail: 9, strip: 1.1 });
    // The second hand keeps its group, colour and shape setting; it only gets longer.
    const second = svg.querySelector('.analog-hand.second');
    const long = svgEl('g', { class: 'wf-second' }, second);
    svgEl('line', { x1: 50, y1: 62, x2: 50, y2: -2 }, long);
    svgEl('circle', { class: 'second-tip', cx: 50, cy: 11, r: 1.9 }, long);
    svgEl('circle', { class: 'second-weight', cx: 50, cy: 60, r: 2.3 }, long);
    const after = svg.querySelector('.analog-digital');
    const cap = svgEl('g', { class: 'wf-cap' }, svg, after);
    svgEl('circle', { class: 'wf-cap-metal', cx: 50, cy: 50, r: 2.9 }, cap);
    svgEl('circle', { class: 'wf-cap-pin', cx: 50, cy: 50, r: 1 }, cap);
    return { day, night, hour, minute, dial: '' };
  }

  // Called each time the plain hands are set (renderer.js, and the preview in
  // renderer-clock-studio.js).
  function turn(svg, { now, dial, hourDeg, minuteDeg }) {
    if (!svg) return false;
    const chosen = dialFor({ dial, classes: svg.classList });
    svg.classList.toggle('wf-on', Boolean(chosen));
    if (!chosen) return false;
    if (!built.has(svg)) built.set(svg, build(svg));
    const parts = built.get(svg);
    // Over a background only the markers are drawn, without the black plate.
    const cut = overBackdrop(svg) ? '-clear' : '';
    if (parts.dial !== chosen + cut) {
      parts.dial = chosen + cut;
      parts.day.setAttribute('href', `assets/watchface/dial-${chosen}-day${cut}.webp`);
      parts.night.setAttribute('href', `assets/watchface/dial-${chosen}-night${cut}.webp`);
    }
    const glow = evening(now);
    parts.night.style.opacity = glow.toFixed(2);
    svg.style.setProperty('--wf-glow', glow.toFixed(2));
    for (const [h, deg] of [[parts.hour, hourDeg], [parts.minute, minuteDeg]]) {
      h.g.setAttribute('transform', `rotate(${deg} 50 50)`);
      const lit = slopes(deg);
      h.left.setAttribute('fill', shade(lit.left));
      h.right.setAttribute('fill', shade(lit.right));
    }
    return true;
  }

  const api = { DIALS, slopes, evening, dialFor, turn };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WatchFace = api;
})(globalThis);
