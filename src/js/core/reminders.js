// Reminder pop-ups for Vybez Social circles. Every Social page loads this (src/js/app.js).
// The server works out what each member should hear about (GET circles-reminders): plans
// starting soon, changes since you last looked, invites to answer, times to pick and, for
// organisers, people who haven't answered. This shows them one at a time in a pop-up with the
// action right there, and remembers on this device what was closed or put off for later.
import { I, esc, fmtWhen, store, toast } from './util.js';
import { api } from './api.js';

const DONE = 'vybez-reminders-done';
const LATER = 'vybez-reminders-later';
const read = (k) => { try { return JSON.parse(store.get(k) || '{}') || {}; } catch { return {}; } };
const write = (k, v) => store.set(k, JSON.stringify(v));

export const THEME = {
  hangout: { icon: 'sparkles', label: 'Hangout' }, dinner: { icon: 'utensils', label: 'Food' }, watch: { icon: 'tv', label: 'Watch party' },
  birthday: { icon: 'cake', label: 'Birthday' }, trip: { icon: 'plane', label: 'Trip' }, night: { icon: 'party-popper', label: 'Night out' },
};
export const themeOf = (t) => THEME[t] || THEME.hangout;

const inWords = (mins) => {
  if (mins <= 0) return 'now';
  if (mins < 60) return `in ${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 24) return `in ${h} ${h === 1 ? 'hour' : 'hours'}`;
  return h < 36 ? 'tomorrow' : `in ${Math.round(h / 24)} days`;
};

// Words and buttons for each kind of reminder. Shared with the "Needs you" list on /social/circles.
export function reminderCopy(r) {
  const when = r.when ? fmtWhen(r.when) : 'Time to be decided';
  const link = `/social/plans/${r.plan}`;
  switch (r.type) {
    case 'soon': return { icon: 'alarm-clock', tone: 'accent', over: `${r.emoji} ${r.circle}`, title: `${r.title} starts ${inWords(r.mins)}`, body: `${when}. See who’s coming and the latest details.`, actions: [{ label: 'See the plan', href: link, primary: true }] };
    case 'changed': return { icon: 'bell-ring', tone: 'warning', over: `${r.emoji} ${r.circle}`, title: `${r.title} changed`, body: `${r.name} updated it: ${r.text}.`, actions: [{ label: 'See what changed', href: link, primary: true }] };
    case 'nudged':
    case 'invite': return { icon: 'calendar-check', tone: 'accent', over: `${r.emoji} ${r.circle}`, title: r.type === 'nudged' ? `${r.by} is waiting for your answer` : `${r.by} invited you to ${r.title}`, body: r.type === 'nudged' ? `${r.title} · ${when}` : `${when}. No need to explain if you can’t.`, answer: true, actions: [{ label: 'Details', href: link }] };
    case 'vote': return { icon: 'list-checks', tone: 'info', over: `${r.emoji} ${r.circle}`, title: `When works for ${r.title}?`, body: `${r.by} suggested ${r.options} times. Tick the ones you can make.`, actions: [{ label: 'Pick times', href: `${link}#poll`, primary: true }] };
    case 'idea': return { icon: 'sparkles', tone: 'accent', over: `${r.emoji} ${r.circle}`, title: `${r.by} has an idea: ${r.title}`, body: 'Say if you’d be up for it. Nothing is fixed yet.', answer: true, actions: [{ label: 'Details', href: link }] };
    case 'waiting': return { icon: 'hourglass', tone: 'warning', over: `${r.emoji} ${r.circle}`, title: `${r.waiting} ${r.waiting === 1 ? 'person hasn’t' : 'people haven’t'} answered`, body: `${r.title} · ${when}. Send a friendly nudge?`, actions: [{ label: 'Nudge them', nudge: true, primary: true }, { label: 'See answers', href: link }] };
    default: return { icon: 'bell', tone: 'accent', over: r.circle, title: r.title, body: when, actions: [{ label: 'Open', href: link, primary: true }] };
  }
}

export const answerButtons = (plan) => `<div class="pop-answers" role="group" aria-label="Your answer">
  <button class="btn btn-primary btn-sm" type="button" data-pop-answer="going" data-plan="${esc(plan)}">Going</button>
  <button class="btn btn-outline btn-sm" type="button" data-pop-answer="maybe" data-plan="${esc(plan)}">Maybe</button>
  <button class="btn btn-outline btn-sm" type="button" data-pop-answer="cant" data-plan="${esc(plan)}">Can’t make it</button></div>`;

export const actionButtons = (r, c) => c.actions.map((a) => (a.href
  ? `<a class="btn ${a.primary ? 'btn-primary' : 'btn-outline'} btn-sm" href="${esc(a.href)}" data-pop-go>${esc(a.label)}</a>`
  : `<button class="btn ${a.primary ? 'btn-primary' : 'btn-outline'} btn-sm" type="button" data-pop-nudge="${esc(r.plan)}">${I('bell-ring', 16)}${esc(a.label)}</button>`)).join('');

// Acting on a reminder from anywhere: answer, or nudge.
export async function act(btn) {
  if (btn.dataset.popAnswer) {
    await api('POST', `plans/${btn.dataset.plan}/rsvp`, { answer: btn.dataset.popAnswer });
    toast({ going: 'You’re going. We’ll remind you before it starts.', maybe: 'Marked as maybe.', cant: 'Got it. No reason needed.' }[btn.dataset.popAnswer]);
    return true;
  }
  if (btn.dataset.popNudge) {
    const r = await api('POST', `plans/${btn.dataset.popNudge}/nudge`);
    toast(`Nudged ${r.nudged} ${r.nudged === 1 ? 'person' : 'people'}.`);
    return true;
  }
  return false;
}

export async function fetchReminders() {
  const { reminders } = await api('GET', 'circles-reminders');
  return reminders;
}

// ---------- the pop-up ----------
let queue = [];
let shown = null;
let host = null;

const visible = (list) => {
  const done = read(DONE); const later = read(LATER); const t = Date.now();
  const here = (location.pathname.match(/^\/social\/plans\/([\w-]+)/) || [])[1];
  return list.filter((r) => !done[r.key] && !(later[r.key] > t) && r.plan !== here);
};

function close(how) {
  if (!shown) return;
  const r = shown;
  if (how === 'later') { const l = read(LATER); l[r.key] = Date.now() + 3600e3; write(LATER, l); }
  else { const d = read(DONE); d[r.key] = Date.now(); const keys = Object.keys(d); if (keys.length > 200) keys.slice(0, keys.length - 200).forEach((k) => delete d[k]); write(DONE, d); }
  shown = null;
  host.classList.remove('open');
  setTimeout(() => { host.innerHTML = ''; next(); }, 180);
}

function next() {
  queue = visible(queue);
  if (shown || !queue.length) return;
  const r = queue.shift();
  shown = r;
  const c = reminderCopy(r);
  const more = queue.length;
  host.innerHTML = `<div class="pop" role="dialog" aria-modal="false" aria-labelledby="pop-t" aria-describedby="pop-b">
    <div class="pop-top"><span class="pop-icon ${c.tone}">${I(c.icon, 18)}</span><span class="overline muted ellipsis grow">${esc(c.over)}</span>${more ? `<span class="caption t3">${more} more</span>` : ''}<button class="icon-btn ghost sm" type="button" aria-label="Close reminder" data-pop-close>${I('x', 16)}</button></div>
    <p class="label" id="pop-t">${esc(c.title)}</p>
    <p class="small t2" id="pop-b">${esc(c.body)}</p>
    ${c.answer ? answerButtons(r.plan) : ''}
    <div class="row gap-8 wrap-row pop-actions">${actionButtons(r, c)}<button class="btn btn-outline btn-sm" type="button" data-pop-later>${I('clock', 16)}Later</button></div>
  </div>`;
  requestAnimationFrame(() => host.classList.add('open'));
}

export function startPopups() {
  if (host) return;
  host = document.createElement('div');
  host.className = 'pop-host';
  host.setAttribute('aria-live', 'polite');
  document.body.appendChild(host);
  host.addEventListener('click', async (e) => {
    const b = e.target.closest('button, a');
    if (!b) return;
    if (b.matches('[data-pop-close]')) return close('done');
    if (b.matches('[data-pop-later]')) return close('later');
    if (b.matches('[data-pop-go]')) { close('done'); return; }
    b.disabled = true;
    try { if (await act(b)) { close('done'); document.dispatchEvent(new CustomEvent('vybez:plans-changed')); } } catch (err) { toast(err.message); b.disabled = false; }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shown && host.contains(document.activeElement)) close('later'); });
  const load = async () => {
    if (document.hidden) return;
    try { queue = visible(await fetchReminders()); next(); } catch { /* not signed in, or offline: try later */ }
  };
  setTimeout(load, 1200);
  setInterval(load, 90000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}

// For tests and the "Needs you" list: forget what this device closed.
export const resetReminders = () => { store.del(DONE); store.del(LATER); };
