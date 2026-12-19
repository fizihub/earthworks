/*
 * Earthworks public site: the page side.
 *
 * - fills every contact link from the settings on <body>, and opens the "how to reach us" sheet
 * - runs the single animation loop: scroll progress, captions, altitude readout, the drawn path
 * - tells the 3D world (scene.js) which act belongs to which part of the screen, and where the
 *   small 3D scenes of the services go (props.js, loaded only when the services come near)
 * - turns the hero globe when it is dragged, and gives the pointer a light of its own
 * - plays the examples: the map search, the before/after site, the conversations
 * - the small things: words that rise, buttons that lean towards the pointer, phones that tilt
 *
 * The glass (nav, buttons, phones, cards, sheet) is assets/glass/glass.js. It starts itself.
 * The page works without the 3D world: with reduced motion or no WebGL it shows rendered stills.
 */
import { BEATS, ALTITUDE } from './storyboard.js';
import Glass, { spring } from '../glass/glass.js';
import { playIntro, mountSign } from './brand.js';

const doc = document.documentElement;
const live = doc.classList.contains('live');
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const range = (v, a, b) => clamp((v - a) / (b - a));
const easeOut = (t) => 1 - (1 - t) ** 3;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

/** Run something the first time an element is properly on screen. */
function onEnter(el, threshold, fn) {
  const io = new IntersectionObserver(
    ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      fn();
    },
    { threshold },
  );
  io.observe(el);
}

/* ------------------------------------------------------------------ contact */

{
  const { email, subject, phone = '', owner = '' } = document.body.dataset;
  const body = 'Business name:\nWebsite or Google listing:\nBest time to call me:\n';
  const href = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  // One sheet of glass. It grows out of whichever button was pressed. The mail link still opens a
  // mail app when there is one; the sheet is for everyone else: an "Email us" action, a copy
  // button with the address in small type under it, what to send.
  const sheet = document.createElement('div');
  sheet.id = 'reach';
  sheet.hidden = true;
  sheet.setAttribute('data-glass', 'sheet');
  sheet.setAttribute('data-glass-variant', 'frost');
  sheet.setAttribute('aria-labelledby', 'reach-title');
  sheet.innerHTML = `
    <button type="button" class="reach__close" data-glass="icon" data-glass-size="sm" data-glass-close aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    <p class="reach__title" id="reach-title">Email us</p>
    <p class="reach__lede">One short note is all it takes to start.</p>
    <div class="reach__row">
      <a data-glass="button" data-glass-style="primary" data-reach-mail autofocus><span>Open my mail app</span></a>
      <button type="button" data-glass="button" data-copy><span>Copy address</span></button>
    </div>
    <span class="reach__addr"></span>
    <p class="reach__call" hidden>or call <a></a></p>
    <hr class="lg-divider reach__rule">
    <p class="reach__k">Tell us three things</p>
    <ol class="reach__list">
      <li>Your business name</li>
      <li>Your website or Google listing</li>
      <li>The best time to call you</li>
    </ol>
    <p class="reach__note">Free. No card, no contract. You hear back from a person.</p>`;
  $('.reach__addr', sheet).textContent = email;
  $('[data-reach-mail]', sheet).href = href;
  if (phone.trim()) {
    const call = $('.reach__call', sheet);
    call.hidden = false;
    call.lastChild.textContent = phone.trim();
    call.lastChild.href = `tel:${phone.replace(/[^+\d]/g, '')}`;
  }
  document.body.append(sheet);

  const copy = $('[data-copy]', sheet);
  const copyLabel = copy.firstElementChild;
  let copied = 0;
  copy.addEventListener('click', async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(email);
      ok = true;
    } catch {
      // Older browsers, or a page not served over https: select the address so Ctrl+C works.
      const sel = getSelection();
      const r = document.createRange();
      r.selectNodeContents($('.reach__addr', sheet));
      sel.removeAllRanges();
      sel.addRange(r);
      try {
        ok = document.execCommand('copy');
      } catch {}
    }
    copyLabel.textContent = ok ? 'Copied' : 'Selected: press Ctrl+C';
    clearTimeout(copied);
    copied = setTimeout(() => (copyLabel.textContent = 'Copy address'), 2600);
  });

  for (const a of $$('[data-mail]')) {
    a.href = href;
    if (a.hasAttribute('data-mail-text')) a.textContent = email;
    a.addEventListener('click', () => Glass.open(sheet, { from: a }));
  }

  // The owner's own line under "Why us", once the first name is filled in on <body data-owner>.
  const who = $('[data-owner-line]');
  const name = owner.trim().split(/\s+/)[0];
  if (who && name) {
    who.textContent = `I'm ${name}. I run Earthworks and I do the work myself.`;
    who.hidden = false;
  }
}

/* ------------------------------------------------------------------ example: a search on the map */

{
  const phone = $('[data-found]');
  const checks = $$('.checks li', phone);
  const rank = Object.fromEntries($$('[data-row]', phone).map((r) => [r.dataset.row, $('.found__rank', r)]));
  const place = (el, n) => {
    el.textContent = n;
    el.classList.remove('is-tick');
    void el.offsetWidth;
    el.classList.add('is-tick');
  };
  if (live) {
    // Arrive with the listing unfinished and the business fifth. Its pin drops onto the map, the three
    // jobs are ticked off and it climbs a place with each one; with the last, the stars fill and it is second.
    phone.dataset.state = 'before';
    rank.b.textContent = '2';
    rank.you.textContent = '5';
    onEnter(phone, 0.6, async () => {
      await wait(350);
      phone.dataset.pin = '';
      for (let i = 0; i < checks.length; i++) {
        await wait(750);
        checks[i].classList.add('is-on');
        if (i < 2) place(rank.you, 4 - i);
      }
      phone.dataset.stars = '';
      await wait(650);
      phone.dataset.state = 'after';
      place(rank.you, 2);
      place(rank.b, 3);
    });
  }
}

/* ------------------------------------------------------------------ example: before and after */

{
  // Two pages, one over the other. The glass handle is dragged across to wipe between them; the whole
  // screen of the phone takes the drag, and the arrow keys move the handle too.
  const site = $('.site');
  const grip = $('.site__grip button', site);
  let split = 0.06;
  let anim = 0;
  let drag = null;
  const put = (v) => {
    split = clamp(v, 0.06, 0.94);
    site.style.setProperty('--split', split.toFixed(4));
    grip.setAttribute('aria-valuenow', Math.round(split * 100));
    grip.setAttribute('aria-valuetext', split > 0.6 ? 'Mostly before' : split < 0.4 ? 'Mostly after' : 'Half and half');
  };
  const at = (e) => {
    const r = site.getBoundingClientRect();
    return (e.clientX - r.left) / Math.max(1, r.width);
  };
  const glide = (to, ms) => {
    const from = split;
    const t0 = performance.now();
    cancelAnimationFrame(anim);
    const step = (now) => {
      const k = clamp((now - t0) / ms);
      put(from + (to - from) * (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2));
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  site.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    cancelAnimationFrame(anim);
    drag = { id: e.pointerId, x: e.clientX, from: split, grab: e.target.closest('.site__grip') != null || e.pointerType !== 'mouse' };
    try {
      site.setPointerCapture(e.pointerId);
    } catch {}
    // A click of the mouse anywhere on the screen brings the handle there; a finger drags it from where it is.
    if (!drag.grab) put(at(e));
  });
  site.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.grab) put(drag.from + (e.clientX - drag.x) / Math.max(1, site.getBoundingClientRect().width));
    else put(at(e));
  });
  const drop = (e) => {
    if (drag && e.pointerId === drag.id) drag = null;
  };
  site.addEventListener('pointerup', drop);
  site.addEventListener('pointercancel', drop);
  grip.addEventListener('keydown', (e) => {
    const to = { ArrowLeft: split - 0.08, ArrowDown: split - 0.08, ArrowRight: split + 0.08, ArrowUp: split + 0.08, Home: 0, End: 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    cancelAnimationFrame(anim);
    put(to);
  });
  put(0.06);
  if (live) {
    // Arrive on the old page, then wipe across once, so the change is seen without a touch. The handle
    // comes to rest at the left edge, with the new page whole and a sliver of the old one to pull back.
    put(0.94);
    onEnter(site, 0.6, () => setTimeout(() => !drag && glide(0.06, 1700), 700));
  }
}

/* ------------------------------------------------------------------ never miss a customer: three examples */

{
  const fig = $('.demo--answer');
  const tabs = $$('[data-demo]');
  const tag = $('[data-demo-tag]');
  const scenes = Object.fromEntries($$('[data-scene]', fig).map((el) => [el.dataset.scene, el]));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ORDER = ['chat', 'call', 'text'];
  let run = 0;
  let current = 'chat';
  let picked = false; // once someone picks one, the examples stop moving on by themselves
  let seen = false;
  let timer = 0;

  const el = (tagName, cls, html = '') => {
    const e = document.createElement(tagName);
    e.className = cls;
    e.innerHTML = html;
    return e;
  };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

  /* 1. Website chat */
  const CHAT = [
    ['biz', "Hi! I'm the Bright Smile assistant. Ask me anything."],
    ['them', 'Hi, do you take new patients?'],
    ['biz', "Yes, we do. We're open Monday to Friday, 8 to 5. Want me to hold a time for a first visit?"],
    ['them', 'Thursday afternoon?'],
    ['biz', "Thursday at 2:30 is open. What's your name and best number?"],
    ['them', 'Dana, 555-0142'],
    ['biz', 'Thanks, Dana. The office will confirm by text.'],
  ];
  const chat = {
    tag: 'Example: a chat on a dental office website',
    reset() {
      $('[data-wid]', scenes.chat).dataset.wid = 'closed';
      $('[data-feed="chat"]').replaceChildren();
      $('[data-got="chat"]').classList.remove('is-on');
    },
    end() {
      $('[data-wid]', scenes.chat).dataset.wid = 'open';
      $('[data-feed="chat"]').replaceChildren(...CHAT.map(([k, t]) => el('div', `m m--${k}`, esc(t))));
      $('[data-got="chat"]').classList.add('is-on');
    },
    async play(step) {
      const wid = $('[data-wid]', scenes.chat);
      const feed = $('[data-feed="chat"]');
      await step(700);
      wid.dataset.wid = 'hello';
      await step(1500);
      wid.dataset.wid = 'press';
      await step(220);
      wid.dataset.wid = 'open';
      await step(350);
      for (const [i, [kind, text]] of CHAT.entries()) {
        if (kind === 'biz') {
          if (i) await step(350);
          const dots = el('div', 'm m--biz m--typing rise', '<span class="dots"><i></i><i></i><i></i></span>');
          feed.append(dots);
          await step(i ? 900 : 600);
          dots.remove();
        } else {
          await step(1000);
        }
        feed.append(el('div', `m m--${kind} rise`, esc(text)));
      }
      await step(700);
      $('[data-got="chat"]').classList.add('is-on');
    },
  };

  /* 2. Phone receptionist */
  const CALL = [
    ['ai', "Thanks for calling Riverside Plumbing. I'm the virtual receptionist. How can I help?"],
    ['caller', 'Hi, my water heater is leaking.'],
    ['ai', "Sorry to hear that. I can have a plumber there tomorrow at 9 am. Does that work?"],
    ['caller', 'Yes, 9 works.'],
    ['ai', "You're booked for 9 am tomorrow. I'll text you the details now."],
  ];
  const CALL_GOT = 'Booked: leaking water heater, tomorrow 9:00 am';
  const wave = $('[data-wave]');
  for (let i = 0; i < 30; i++) {
    const bar = document.createElement('i');
    const mid = 1 - Math.abs(i - 14.5) / 15;
    bar.style.setProperty('--a', (0.25 + 0.75 * mid * (0.55 + 0.45 * Math.abs(Math.sin(i * 2.3)))).toFixed(2));
    bar.style.animationDelay = `${-((i * 0.137) % 0.9).toFixed(2)}s`;
    bar.style.animationDuration = `${(0.55 + ((i * 0.31) % 0.5)).toFixed(2)}s`;
    wave.append(bar);
  }
  const callBox = $('[data-call]');
  const clock = $('[data-call-time]');
  const capLine = (who, text, old) => {
    const c = el('p', `line line--${who}${old ? ' is-old' : ''}`, `<b>${who === 'ai' ? 'AI receptionist' : 'Caller'}</b>`);
    if (text) c.append(text);
    return c;
  };
  const call = {
    tag: 'Example: an after-hours call to a plumber',
    reset() {
      clearInterval(timer);
      callBox.dataset.call = 'ring';
      delete callBox.dataset.press;
      delete scenes.call.dataset.ringing;
      delete wave.dataset.who;
      clock.textContent = '0:00';
      $('[data-feed="call"]').replaceChildren();
    },
    end() {
      clearInterval(timer);
      callBox.dataset.call = 'live';
      clock.textContent = '0:41';
      const caps = $('[data-feed="call"]');
      caps.replaceChildren(...CALL.slice(-3).map(([w, t], i) => capLine(w, t, i < 2)));
      caps.append(el('p', 'got', `<small>What the owner gets</small>${esc(CALL_GOT)}`));
    },
    async play(step) {
      const caps = $('[data-feed="call"]');
      await step(300);
      scenes.call.dataset.ringing = '';
      await step(2900);
      callBox.dataset.press = '';
      await step(260);
      delete scenes.call.dataset.ringing;
      callBox.dataset.call = 'live';
      const t0 = performance.now();
      clearInterval(timer);
      timer = setInterval(() => {
        const s = Math.floor((performance.now() - t0) / 1000);
        clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 250);
      await step(700);
      for (const [who, text] of CALL) {
        for (const c of caps.children) c.classList.add('is-old');
        while (caps.children.length > 2) caps.firstChild.remove();
        const line = capLine(who, '');
        caps.append(line);
        wave.dataset.who = who;
        for (const w of text.split(' ')) {
          line.append(el('span', '', `${esc(w)} `));
          await step(who === 'ai' ? 210 : 260);
        }
        delete wave.dataset.who;
        await step(650);
      }
      clearInterval(timer);
      for (const c of caps.children) c.classList.add('is-old');
      caps.append(el('p', 'got', `<small>What the owner gets</small>${esc(CALL_GOT)}`));
    },
  };

  /* 3. Missed-call text-back, on the owner's locked phone */
  const PHONE_IC = '<svg viewBox="0 0 24 24"><path d="M6.6 3.5c.6-.3 1.3-.1 1.6.5l1.6 3.2c.3.6.1 1.2-.4 1.6l-1.5 1.1c1 2.2 2.7 3.9 4.9 4.9l1.1-1.5c.4-.5 1.1-.7 1.6-.4l3.2 1.6c.6.3.8 1 .5 1.6l-.9 1.8c-.5 1-1.6 1.6-2.7 1.4C9.4 18.2 5.8 14.6 4.7 8.4c-.2-1.1.4-2.2 1.4-2.7z"/></svg>';
  const MSG_IC = '<svg viewBox="0 0 24 24"><path d="M12 4C7 4 3 7.2 3 11.2c0 2.3 1.3 4.3 3.4 5.6-.1 1.2-.7 2.3-1.6 3.2 1.9-.1 3.5-.8 4.6-1.8.8.2 1.7.3 2.6.3 5 0 9-3.2 9-7.3S17 4 12 4z"/></svg>';
  const TB_IC = '<svg viewBox="0 0 24 24"><path d="M12 3.5 4 13h6l-1 7.5 8-9.5h-6z"/></svg>';
  const NOTES = [
    [PHONE_IC, '', 'Missed call', '(555) 014-2287'],
    [TB_IC, 'note__ic--tb', 'Auto text sent', "To (555) 014-2287: Sorry we missed you, this is Mike's Plumbing. How can we help?"],
    [MSG_IC, '', '(555) 014-2287', "Kitchen sink is backed up. Can someone come by today?"],
  ];
  const note = ([ic, icls, title, body], fresh) =>
    el('div', `note${fresh ? ' rise' : ''}`, `<span class="note__ic ${icls}">${ic}</span><span class="note__hd"><b>${esc(title)}</b><small>now</small></span><p>${esc(body)}</p>`);
  const notes = $('[data-feed="text"]');
  const text = {
    tag: 'Example: a missed call at a plumbing business',
    reset() {
      notes.replaceChildren();
      delete scenes.text.dataset.buzz;
    },
    end() {
      notes.replaceChildren(...[...NOTES].reverse().map((n) => note(n)));
    },
    async play(step) {
      const gaps = [900, 2000, 2600];
      for (const [i, n] of NOTES.entries()) {
        await step(gaps[i]);
        delete scenes.text.dataset.buzz;
        void scenes.text.offsetWidth;
        scenes.text.dataset.buzz = '';
        notes.prepend(note(n, true));
      }
    },
  };

  const SCENES = { chat, call, text };

  async function play(name, { instant = calm } = {}) {
    const mine = ++run;
    clearInterval(timer);
    current = name;
    const s = SCENES[name];
    tag.textContent = s.tag;
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.demo === name));
    for (const [n, sc] of Object.entries(scenes)) sc.toggleAttribute('data-on', n === name);
    for (const sc of Object.values(SCENES)) sc.reset();
    if (instant) return s.end();
    const step = (ms) =>
      wait(ms).then(() => {
        if (mine !== run) throw 0;
      });
    try {
      await s.play(step);
      if (picked) return;
      // Left alone, the examples move on to the next one after a pause.
      await step(3600);
      if (!picked && seen) play(ORDER[(ORDER.indexOf(name) + 1) % ORDER.length]);
    } catch {}
  }

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => {
      picked = true;
      play(t.dataset.demo);
    });
    t.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const next = tabs[(i + d + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
  });
  $('[data-demo-replay]').addEventListener('click', () => play(current));

  // Start the first example when it is properly on screen; till then, show how it ends.
  chat.end();
  scenes.chat.toggleAttribute('data-on', true);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen && !fig.dataset.started) {
      fig.dataset.started = '';
      play('chat');
    }
  }, { threshold: 0.45 }).observe($('[data-scenes]'));
}

/* ------------------------------------------------------------------ how it works: the stops on the curve */

const path = $('[data-path]');
const draw = $('.path__draw');
const svg = $('.path__svg');
const steps = $$('.steps li');
const nodes = $$('.path__node');
const pathLen = draw.getTotalLength();
/** Where along the curve each stop sits, as a share of its length. Filled in by placeNodes. */
const nodeAt = [0.125, 0.375, 0.625, 0.875];

/** Put each numbered stop on the curve, straight above the left edge of its column, with a tick down to it. */
function placeNodes() {
  const w = svg.clientWidth;
  const h = svg.clientHeight;
  if (!w) return; // narrow screens use the line down the left instead
  const box = path.getBoundingClientRect();
  steps.forEach((li, i) => {
    const r = li.getBoundingClientRect();
    const x = r.left - box.left + 18;
    // The curve runs left to right, so its length at a given x is found by halving.
    let lo = 0;
    let hi = pathLen;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if ((draw.getPointAtLength(mid).x / 1200) * w < x) lo = mid;
      else hi = mid;
    }
    const y = (draw.getPointAtLength(lo).y / 120) * h;
    nodeAt[i] = lo / pathLen;
    const node = nodes[i];
    node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    node.style.setProperty('--tick', `${Math.max(0, r.top - box.top - y - 18).toFixed(1)}px`);
    node.classList.add('is-placed');
  });
}
placeNodes();
window.addEventListener('resize', placeNodes);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeNodes);

/* ------------------------------------------------------------------ live only from here */

/* The signature at the foot of the page: the 3D mark. Live, the loop turns it; still, it is drawn once. */
const sign = mountSign();
if (sign && !live) sign.still();

if (live) startLive();

/** Wrap each word of a headline twice, so it can rise from behind its own line. */
function splitWords(el) {
  let i = 0;
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            frag.append(' ');
            continue;
          }
          const w = document.createElement('span');
          w.className = 'w';
          const inner = document.createElement('span');
          inner.style.setProperty('--i', i++);
          inner.textContent = part;
          w.append(inner);
          frag.append(w);
        }
        child.replaceWith(frag);
      } else if (child.nodeName !== 'BR') walk(child);
    }
  };
  walk(el);
}

function startLive() {
  const stage = $('.stage');
  const pin = $('.stage__pin');
  const final = $('.final');
  const night = $('.window');
  const grounds = $$('.ground');
  const canvas = $('#world');
  const mobile = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
  const robot = navigator.webdriver === true;
  const desk = matchMedia('(min-width: 1081px)');

  /* words that rise, and entrances below the fold */
  $$('[data-split]').forEach(splitWords);
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -10% 0px' },
  );
  $$('[data-reveal]').forEach((el) => {
    const list = el.closest('.why__list');
    if (list) el.style.transitionDelay = `${[...list.children].indexOf(el) * 80}ms`;
    io.observe(el);
  });
  $$('[data-split]:not([data-split="scrub"])').forEach((el) => {
    if (el.closest('.hero')) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    else io.observe(el);
  });

  /* captions */
  const beat = Object.fromEntries($$('[data-beat]').map((el) => [el.dataset.beat, el]));
  const missItems = $$('.misses li');
  const hud = $('.hud');
  const skip = $('.skipdown');
  const altEl = $('#alt');
  let missOn = -2;
  let altText = '';
  let skipOn = null;
  let hudO = -1;
  let skipO = -1;

  function show(el, a, y, viaFade) {
    const on = a > 0.004;
    if (el._on !== on) {
      el._on = on;
      el.style.visibility = on ? 'visible' : 'hidden';
      el.style.pointerEvents = on && a > 0.6 ? '' : 'none';
    }
    if (!on) return;
    // A block that holds glass is faded through --fade; opacity would flatten the glass.
    if (viaFade) el.style.setProperty('--fade', a.toFixed(3));
    else el.style.opacity = a.toFixed(3);
    el.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
    el.style.pointerEvents = a > 0.6 ? '' : 'none';
  }
  function windowed(el, p, w) {
    const tin = easeOut(range(p, w[0], w[1]));
    const tout = w.length > 2 ? range(p, w[2], w[3]) : 0;
    show(el, tin * (1 - tout), (1 - tin) * 32 - tout * 32);
  }

  /* Altitude readout: the same descent the camera makes, in round numbers. */
  function altitude(p) {
    let i = 0;
    while (i < ALTITUDE.length - 2 && p > ALTITUDE[i + 1][0]) i++;
    const [p0, a0] = ALTITUDE[i];
    const [p1, a1] = ALTITUDE[i + 1];
    const km = Math.exp(Math.log(a0) + (Math.log(a1) - Math.log(a0)) * range(p, p0, p1));
    if (km >= 1000) return `${(Math.round(km / 10) * 10).toLocaleString('en-US')} km`;
    if (km >= 100) return `${Math.round(km)} km`;
    if (km >= 1) return `${km.toFixed(1)} km`;
    return `${Math.round(km * 100) * 10} m`;
  }

  function captions(p, leave) {
    const out = range(p, BEATS.heroOut[0], BEATS.heroOut[1]);
    show(beat.hero, 1 - out, -out * 48, true);
    windowed(beat.search, p, BEATS.search);
    windowed(beat.down, p, BEATS.down);
    windowed(beat.miss, p, BEATS.miss);
    windowed(beat.fix, p, BEATS.fix);

    let on = -1;
    for (let i = 0; i < 4; i++) if (p >= BEATS.missSteps[i] && p < BEATS.missSteps[i + 1]) on = i;
    if (on !== missOn) {
      missOn = on;
      missItems.forEach((li, i) => li.classList.toggle('is-on', i === on));
    }

    // The readout and the way past are glass: they fade through the kit's own number.
    const h = Math.round(range(p, 0.07, 0.11) * (1 - leave) * 50) / 50;
    if (h !== hudO) hud.style.setProperty('--lg-o', (hudO = h));
    const text = altitude(p);
    if (text !== altText) altEl.textContent = altText = text;

    // For people who want the facts now: a quiet way past the rest of the flight.
    const s = Math.round(range(p, 0.1, 0.13) * (1 - leave) * 50) / 50;
    if (s !== skipO) skip.style.setProperty('--lg-o', (skipO = s));
    if (skipOn !== s > 0.5) {
      skipOn = s > 0.5;
      skip.style.visibility = skipOn ? 'visible' : 'hidden';
    }
  }

  /* the night window and the close: their words wait until the view has settled, and leave before it moves on */
  const nightPin = $('.window__pin');
  const nightLine = $('.window__line');
  const finalCopy = $('.final__copy');
  const finalHead = $('h2', finalCopy);
  let nightIn = null;
  let finalIn = null;
  function nightWords(g) {
    const on = g > 0.32 && g < 0.76;
    if (on === nightIn) return;
    nightIn = on;
    nightPin.classList.toggle('is-in', on);
    nightLine.classList.toggle('is-in', on);
  }
  function finalWords(f) {
    const on = f > 0.52;
    if (on === finalIn) return;
    finalIn = on;
    finalCopy.classList.toggle('is-in', on);
    finalHead.classList.toggle('is-in', on);
  }

  /* how it works: a path that draws itself, with a rider that lights each stop as it reaches it */
  const rider = $('.path__rider');
  const stepsEl = $('.steps');
  let lastQ = -1;

  function drawPath(vh) {
    const r = path.getBoundingClientRect();
    if (r.bottom < -100 || r.top > vh + 100) return;
    const narrow = svg.clientWidth === 0;
    const q = narrow ? range(vh * 0.78 - r.top, 0, r.height * 0.9) : range(vh * 0.86 - r.top, 0, vh * 0.52);
    if (Math.abs(q - lastQ) < 0.0005) return;
    lastQ = q;
    if (narrow) {
      stepsEl.style.setProperty('--drawn', q.toFixed(3));
      steps.forEach((li, i) => li.classList.toggle('is-on', q >= i / 3.4 - 0.01));
      return;
    }
    draw.style.strokeDashoffset = (1 - q).toFixed(4);
    const pt = draw.getPointAtLength(q * pathLen);
    rider.style.transform = `translate3d(${((pt.x / 1200) * svg.clientWidth).toFixed(1)}px, ${((pt.y / 120) * svg.clientHeight).toFixed(1)}px, 0)`;
    steps.forEach((li, i) => {
      const lit = q >= nodeAt[i] - 0.004;
      li.classList.toggle('is-on', lit);
      nodes[i].classList.toggle('is-on', lit);
    });
  }

  /* the nav: its bead of glass sits on the section being read, and on none over the planet */
  const links = $('.nav__links');
  const linkItems = $$('a', links);
  const spyTargets = [$('#services'), $('#how'), $('#why')];
  let spy = -1;
  let spyHold = 0;
  links.addEventListener('glass:change', (e) => {
    // A click picks the link at once; the scroll that follows must not drag the bead back through the others.
    spy = e.detail.index;
    links.removeAttribute('data-idle');
    spyHold = performance.now() + 1400;
  });
  window.addEventListener('scroll', () => spyHold && (spyHold = Math.max(spyHold, performance.now() + 160)), { passive: true });
  function setSpy(i) {
    if (i === spy) return;
    spy = i;
    links.toggleAttribute('data-idle', i < 0);
    if (i >= 0) Glass.select(links, i, { silent: true });
    else for (const a of linkItems) a.removeAttribute('aria-current'), a.removeAttribute('data-active');
  }

  /* the small 3D scenes: the page keeps a box free for each, and says each frame where it is */
  const propEls = $$('.prop[data-prop]').map((el) => ({ el, id: el.dataset.prop, group: el.closest('.group'), slot: { id: el.dataset.prop, x: 0, y: 0, w: 0, h: 0, k: 0, on: false } }));
  const slots = propEls.map((q) => q.slot);

  /* phones lean a few degrees towards the pointer, and tip a little as they pass */
  const tilts = $$('.tilt').map((el) => ({ el, on: false, last: '' }));
  const tiltIO = new IntersectionObserver((entries) => {
    for (const e of entries) tilts.find((q) => q.el === e.target).on = e.isIntersecting;
  });
  if (finePointer) tilts.forEach((q) => tiltIO.observe(q.el));

  /* buttons lean towards a pointer that comes near */
  if (finePointer) {
    const mags = $$('[data-magnet]').map((el) => {
      const m = { el, x: 0, y: 0, on: false };
      const write = () => (el.style.transform = m.x || m.y ? `translate3d(${m.x.toFixed(2)}px, ${m.y.toFixed(2)}px, 0)` : '');
      m.sx = spring(0, { stiffness: 190, damping: 17, onUpdate: (v) => ((m.x = v), write()) });
      m.sy = spring(0, { stiffness: 190, damping: 17, onUpdate: (v) => ((m.y = v), write()) });
      return m;
    });
    window.addEventListener(
      'pointermove',
      (e) => {
        for (const m of mags) {
          const r = m.el.getBoundingClientRect();
          if (!r.width || r.bottom < -80 || r.top > window.innerHeight + 80) continue;
          // Measured from where the button rests, not from where the pull has taken it.
          const cx = r.left + r.width / 2 - m.x;
          const cy = r.top + r.height / 2 - m.y;
          const dx = e.clientX - cx;
          const dy = e.clientY - cy;
          const near = Math.abs(dx) < r.width / 2 + 44 && Math.abs(dy) < r.height / 2 + 36;
          if (near) {
            m.on = true;
            m.sx.to(clamp(dx * 0.16, -12, 12));
            m.sy.to(clamp(dy * 0.28, -8, 8));
          } else if (m.on) {
            m.on = false;
            m.sx.to(0);
            m.sy.to(0);
          }
        }
      },
      { passive: true },
    );
  }

  /* the loop */
  let world = null;
  let worldAt = Infinity;
  const intro = playIntro(); // the opening; null when it is not played
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let ch = canvas.clientHeight || vh;
  let p = -1;
  let f = 0;
  let last = performance.now();
  const t0 = last;
  let px = 0;
  let py = 0;
  let pxT = 0;
  let pyT = 0;
  let mx = 0.5;
  let my = 0.5;
  let mxT = 0.5;
  let myT = 0.5;
  let glint = 0;
  let slow = 0;
  let counted = 0;
  let propsAsked = false;
  let edgeAmt = -1;

  if (finePointer) {
    window.addEventListener(
      'pointermove',
      (e) => {
        mxT = e.clientX / vw;
        myT = e.clientY / vh;
        pxT = mxT * 2 - 1;
        pyT = myT * 2 - 1;
        glint = 1;
      },
      { passive: true },
    );
    doc.addEventListener('pointerleave', () => (glint = 0));
  }

  /* the hero globe turns when it is dragged, and coasts when let go */
  {
    let drag = null;
    const free = (e) => !e.target.closest('a, button, [data-glass]');
    const over = (e) => world && p < 0.03 && Math.hypot(e.clientX - world.disc.x, e.clientY - world.disc.y) < world.disc.r;
    const stop = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      world.hold(false);
      pin.classList.remove('is-grabbing');
    };
    pin.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || !over(e) || !free(e)) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, mouse: e.pointerType === 'mouse' };
      world.hold(true);
      pin.classList.add('is-grabbing');
      if (drag.mouse) pin.setPointerCapture(e.pointerId);
    });
    pin.addEventListener('pointermove', (e) => {
      if (drag && e.pointerId === drag.id) {
        // A finger turns the globe sideways only: up and down still scrolls the page.
        world.spinBy(e.clientX - drag.x, drag.mouse ? e.clientY - drag.y : 0, e.timeStamp - drag.t);
        drag.x = e.clientX;
        drag.y = e.clientY;
        drag.t = e.timeStamp;
        doc.classList.add('spun');
      } else if (finePointer) pin.classList.toggle('is-grab', !!over(e) && free(e));
    });
    pin.addEventListener('pointerup', stop);
    pin.addEventListener('pointercancel', stop);
    pin.addEventListener('lostpointercapture', stop);
  }

  function size() {
    const w = window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    // Phone browser bars change the height as you scroll. That is not a real resize.
    const real = w !== vw || Math.abs(window.innerHeight - vh) > 140 || !size.done;
    vw = w;
    vh = window.innerHeight;
    ch = h;
    if (real && world) {
      world.resize(w, h);
      size.done = true;
    }
    lastQ = -1;
  }
  window.addEventListener('resize', size);

  const MODES = ['descent', 'ground', 'night', 'ground', 'dawn'];
  const bands = [];
  const lines = [];
  const edges = [0, 0, 0, 0];
  const JOIN = [0.27, 0.62]; // how far the city has been carried off when the cloud is closed, and when it has cleared
  const smoothstep = (x) => x * x * (3 - 2 * x);
  const pinsEl = $('#pins');
  let goneAmt = -1;

  let stopped = false;
  function frame(now) {
    if (stopped) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    const sr = stage.getBoundingClientRect();
    const fr = final.getBoundingClientRect();
    const nr = night.getBoundingClientRect();
    const ga = grounds[0].getBoundingClientRect();
    const gb = grounds[1].getBoundingClientRect();
    const pT = clamp(-sr.top / Math.max(1, sr.height - vh));
    const fT = clamp((vh - fr.top) / Math.max(1, fr.height));
    const g = clamp((vh - nr.top) / (vh + nr.height));
    const k = 1 - Math.exp(-dt * 6.5);
    p = p < 0 ? pT : p + (pT - p) * k;
    f += (fT - f) * k;
    const kp = 1 - Math.exp(-dt * 3);
    px += (pxT - px) * kp;
    py += (pyT - py) * kp;
    const km = 1 - Math.exp(-dt * 9);
    mx += (mxT - mx) * km;
    my += (myT - my) * km;

    const onStage = sr.bottom > 0;
    const onNight = nr.top < vh && nr.bottom > 0;
    // Once the flight is over its readout leaves with it, before it can reach the nav.
    if (onStage) captions(p, range(vh - sr.bottom, 0, vh * 0.16));
    if (onNight || nightIn) nightWords(g);
    finalWords(f);
    drawPath(vh);

    // Which section is being read: the last one whose top has passed the upper part of the screen.
    if (now > spyHold) {
      spyHold = 0;
      let at = -1;
      const mark = vh * 0.42;
      if (fr.top < mark || (nr.top < mark && nr.bottom > mark)) at = -1;
      else for (let i = 0; i < 3; i++) if (spyTargets[i].getBoundingClientRect().top < mark) at = i;
      setSpy(at);
    }

    // The scroll edge under the nav: on wherever the page's own words pass beneath it (the plain
    // sections, and the pinned scenes as they are carried off), off over the open planet.
    const cover = (r) => range(vh - r.top, 0, 200) * range(r.bottom, 0, 90);
    const e = Math.round(Math.max(cover(ga), cover(gb)) * 40) / 40;
    if (e !== edgeAmt) doc.style.setProperty('--edge', (edgeAmt = e));

    // The screen from top to bottom, cut where one part of the page gives way to the next.
    edges[0] = ga.top;
    edges[1] = ga.bottom;
    edges[2] = gb.top;
    edges[3] = gb.bottom;
    bands.length = lines.length = 0;

    // Leaving the city is one move, not a cut: as the pinned scene is carried off, cloud closes over
    // the whole screen, and it opens again on the planet from high up, where the services are.
    const away = onStage ? clamp(1 - ga.top / vh) : 1;
    const up = away >= JOIN[0];
    const cloud = away <= 0 || away >= JOIN[1] ? 0 : up ? 1 - smoothstep(range(away, JOIN[0], JOIN[1])) : smoothstep(range(away, 0.02, JOIN[0]));
    const gone = Math.round(range(away, 0.02, JOIN[0] * 0.8) * 40) / 40;
    if (gone !== goneAmt) {
      goneAmt = gone;
      pinsEl.style.opacity = 1 - gone;
      beat.fix.style.setProperty('--away', gone);
    }

    // So there is no cut to see: the city keeps the whole screen until the cloud has closed, and the
    // planet has all of it from then on.
    if (onStage && away > 0) edges[0] = up ? -Infinity : ch + 1;

    let top = -Infinity;
    for (let i = 0; i < 5; i++) {
      const bottom = i < 4 ? edges[i] : Infinity;
      const y0 = Math.max(0, top);
      const y1 = Math.min(ch, bottom);
      if (y1 - y0 >= 1) {
        const band = { mode: MODES[i], y0, y1, which: i === 3 ? 1 : 0, k: 0 };
        if (i === 1) band.k = clamp((vh - ga.top) / (ga.height + vh));
        if (i === 3) band.k = clamp((vh - gb.top) / (gb.height + vh));
        bands.push(band);
      }
      if (i > 0 && i < 4 && bottom > -ch * 0.4 && bottom < ch * 1.4) lines.push(bottom);
      top = bottom;
    }

    // Where each small 3D scene goes, and how far through its little story it is.
    const groundOn = ga.top < ch && ga.bottom > 0;
    if (groundOn) {
      for (const q of propEls) {
        const r = q.el.getBoundingClientRect();
        const s = q.slot;
        s.on = r.bottom > 0 && r.top < ch && r.width > 0;
        if (!s.on) continue;
        s.x = r.left + r.width / 2;
        s.y = r.top + r.height / 2;
        s.w = r.width;
        s.h = r.height;
        if (desk.matches) {
          // The box stays put while its group goes by, so the group's own travel drives the story.
          const gr = q.group.getBoundingClientRect();
          s.k = range(vh * 0.84 - gr.top, 0, vh * 0.84);
        } else s.k = range(vh * 0.94 - r.top, 0, vh * 0.72);
      }
    } else for (const s of slots) s.on = false;

    if (finePointer) {
      for (const q of tilts) {
        if (!q.on) continue;
        const r = q.el.getBoundingClientRect();
        const pass = clamp((r.top + r.height / 2) / vh, -0.2, 1.2) - 0.5;
        const v = `perspective(1500px) rotateX(${(-py * 2.4 + pass * 5).toFixed(2)}deg) rotateY(${(px * 3.6).toFixed(2)}deg)`;
        if (v !== q.last) q.el.style.transform = q.last = v;
      }
    }

    if (world) {
      // At the opening, each satellite lays its ring behind it as the seam's light leaves the mark.
      const draw = intro ? range(now - Math.max(intro.t0 + 1100, worldAt), 0, 1900) : 1;
      world.update({ bands, lines, slots, cloud, cloudRush: 1 - range(away, 0, JOIN[1]) * 0.85, cloudWarm: 1 - range(away, JOIN[0] * 0.6, JOIN[0] + 0.1), p, f, g, t: (now - t0) / 1000, dt, px, py, mx, my, glint, draw: draw * draw * (3 - 2 * draw) });

      // The small scenes are a script of their own, fetched once the services are a screen or two away.
      if (!propsAsked && (p > 0.72 || ga.top < vh * 2.5)) {
        propsAsked = true;
        import('./props.js')
          .then(({ createProps }) => world.setProps(createProps(world.kit)))
          .catch((err) => console.warn('Earthworks: the small 3D scenes did not load.', err));
      }

      // If frames run slow for a while, ask the world for less: first the bloom goes, then pixels.
      if (!robot) {
        counted++;
        if (dt > 1 / 40) slow++;
        if (counted >= 120) {
          if (slow > 50) world.lowerDetail();
          counted = slow = 0;
        }
      }
    }
    if (sign) sign.frame(now, px, py, vh);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* the 3D world, after first paint */
  const boot = () =>
    import('./scene.js')
      .then(({ createWorld }) => {
        const signal = getComputedStyle(doc).getPropertyValue('--signal').trim() || '#7df0b0';
        const w = createWorld({ canvas, labels: $('#pins'), mobile, signal });
        return w.ready.then(() => {
          world = w;
          worldAt = performance.now();
          size.done = false;
          size();
          requestAnimationFrame(() => requestAnimationFrame(() => doc.classList.add('world-on')));
          setTimeout(() => w.sharpen().catch(() => {}), 900);
          if (robot) window.__world = w;
        });
      })
      .catch((err) => {
        // No 3D after all: fall back to the stills, the page still reads top to bottom.
        console.warn('Earthworks: 3D world unavailable, showing stills.', err);
        toStill();
      });
  requestAnimationFrame(() => setTimeout(boot, 60));

  function toStill() {
    stopped = true;
    doc.classList.remove('world-on');
    doc.classList.replace('live', 'still');
    for (const el of [...$$('[data-beat]'), skip, hud, ...tilts.map((q) => q.el)]) el.removeAttribute('style');
    placeNodes();
  }

  // If the browser takes the graphics context away, show the stills rather than a blank canvas.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    toStill();
  });
}
