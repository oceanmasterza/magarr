const navToggle = document.querySelector('.nav-toggle');
if (navToggle) {
  const header = navToggle.closest('header');
  function setOpen(open) {
    navToggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('nav-open', open);
  }
  navToggle.addEventListener('click', () => {
    setOpen(navToggle.getAttribute('aria-expanded') !== 'true');
  });
  document.addEventListener('click', event => {
    if (document.body.classList.contains('nav-open') && !navToggle.contains(event.target)) setOpen(false);
  });
  header.addEventListener('focusout', event => {
    if (event.relatedTarget && !header.contains(event.relatedTarget)) setOpen(false);
  });
  header.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('nav-open')) {
      setOpen(false);
      navToggle.focus();
    }
  });
  window.matchMedia('(max-width: 900px)').addEventListener('change', () => setOpen(false));
}

// Keep the Forums and IRC fallback usable even without scripts or after expiry.
const invitation = document.querySelector('#discord [data-invite-code]');
if (invitation) {
  const link = invitation.querySelector('a');
  const expires = Date.parse(invitation.dataset.expires);
  function refreshInvite() {
    const active = Date.now() < expires;
    invitation.hidden = !active;
    if (active) link.href = 'https://discord.gg/' + invitation.dataset.inviteCode;
    else link.removeAttribute('href');
    return active;
  }
  window.addEventListener('pageshow', refreshInvite);
  document.addEventListener('visibilitychange', refreshInvite);
  link.addEventListener('click', event => { if (!refreshInvite()) event.preventDefault(); });
  function checkExpiry() {
    if (refreshInvite()) window.setTimeout(checkExpiry, Math.min(expires - Date.now() + 1, 86400000));
  }
  checkExpiry();
}

const slider = document.querySelector('[data-slider]');
if (slider?.querySelector('.slider-toggle')) {
  const slides = [...slider.querySelectorAll('.slide')];
  const dots = [...slider.querySelectorAll('.slider-dots button')];
  let index = 0;
  let timer = 0;
  const toggle = slider.querySelector('.slider-toggle');
  const status = document.createElement('span');
  status.className = 'slide-status';
  status.setAttribute('role', 'status');
  slider.append(status);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Sonarr and Radarr rotate every 5 seconds and keep going while the pointer
  // or keyboard focus is on the slider. Previous, next, and the dots stop it.
  // Reduced motion stays on the play icon until the visitor starts it.
  let paused = motion.matches;
  let visible = true;
  const intervalMs = 5000;

  function show(next) {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      const on = i === index;
      slide.classList.toggle('is-active', on);
      slide.setAttribute('aria-hidden', on ? 'false' : 'true');
    });
    dots.forEach((dot, i) => dot.setAttribute('aria-current', i === index ? 'true' : 'false'));
  }

  function announce() {
    const title = slides[index].querySelector('.slide-copy').firstElementChild.textContent;
    status.textContent = `${index + 1} of ${slides.length}: ${title}`;
  }

  function syncRotation() {
    window.clearInterval(timer);
    timer = 0;
    toggle.classList.toggle('paused', paused);
    toggle.setAttribute('aria-label', paused ? 'Play slideshow' : 'Pause slideshow');
    if (!paused && visible && !document.hidden) {
      timer = window.setInterval(() => show(index + 1), intervalMs);
    }
  }

  function choose(next) {
    paused = true;
    syncRotation();
    if (slider.querySelector('.is-active').contains(document.activeElement)) slider.focus();
    show(next);
    announce();
  }

  slider.querySelector('.prev').addEventListener('click', () => choose(index - 1));
  slider.querySelector('.next').addEventListener('click', () => choose(index + 1));
  dots.forEach((dot, i) => dot.addEventListener('click', () => choose(i)));
  toggle.addEventListener('click', () => {
    paused = !paused;
    syncRotation();
    if (!paused) {
      show(index + 1);
      announce();
    }
  });
  slider.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    choose(index + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  motion.addEventListener('change', () => {
    if (motion.matches) {
      paused = true;
      syncRotation();
    }
  });
  document.addEventListener('visibilitychange', syncRotation);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncRotation();
  }).observe(slider);
  show(0);
  syncRotation();
}

const tablist = document.querySelector('[data-tabs]');
if (tablist) {
  const tabs = [...tablist.querySelectorAll('[data-tab]')];
  const panels = [...document.querySelectorAll('[data-panel]')];
  const names = tabs.map(tab => tab.dataset.tab);

  function select(name, updateHash) {
    if (!names.includes(name)) name = 'windows';
    tabs.forEach(tab => {
      const on = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    panels.forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
    if (updateHash) history.replaceState(null, '', '#downloads-' + name);
  }

  tablist.addEventListener('click', event => {
    const tab = event.target.closest('[data-tab]');
    if (tab) select(tab.dataset.tab, true);
  });
  tablist.addEventListener('keydown', event => {
    const current = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[next].focus();
    select(tabs[next].dataset.tab, true);
  });

  function fromHash() {
    const match = location.hash.match(/^#downloads-([a-z]+)$/);
    if (!match) return;
    select(match[1], false);
    document.querySelector('#download').scrollIntoView({behavior: 'instant'});
  }
  window.addEventListener('hashchange', fromHash);
  fromHash();
}
