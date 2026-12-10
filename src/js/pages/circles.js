// Vybez Social circles: the list (/social/circles), one circle (/social/circles/:id),
// one plan (/social/plans/:id) and the join page (/c/:code).
import { $, $$, I, esc, initials, plural, seg, store, toast, fmtWhen, lagos, ago, copy } from '../core/util.js';
import { api, onSubmit, showError, clearError, toSignin } from '../core/api.js';
import { S, mePromise, requireUser, productOf } from '../core/session.js';
import { emptyState } from '../core/ui.js';
import { themeOf, reminderCopy, answerButtons, actionButtons, act, fetchReminders } from '../core/reminders.js';

const pages = {};

const STATUS = { idea: ['', 'Idea'], sorting: ['info', 'Sorting it out'], confirmed: ['success', 'Confirmed'] };
const statusChip = (s) => `<span class="chip dot ${STATUS[s]?.[0] || ''}">${STATUS[s]?.[1] || 'Idea'}</span>`;
const avatar = (c, size = '') => `<span class="circle-av ${size}" data-colour="${esc(c.colour)}" aria-hidden="true">${esc(c.emoji)}</span>`;
const glyph = (theme, size = '') => `<span class="plan-glyph ${size}" data-theme="${esc(theme)}" aria-hidden="true">${I(themeOf(theme).icon, size === 'sm' ? 18 : 22)}</span>`;
const timeOf = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
const dayOf = (ts) => {
  const f = (d) => d.toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos' });
  const d = f(new Date(ts));
  if (d === f(new Date())) return 'Today';
  if (d === f(new Date(Date.now() - 864e5))) return 'Yesterday';
  return new Date(ts).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
};
const whenLine = (p) => (p.when ? fmtWhen(p.when) : p.options?.length > 1 ? `${p.options.length} times to pick from` : 'Time to be decided');
const placeLine = (p) => (p.place && !p.placeTbd ? p.place : 'Place to be decided');
const tally = (n) => [n.going && `${n.going} going`, n.maybe && `${n.maybe} maybe`, n.cant && `${n.cant} can’t`].filter(Boolean).join(' · ') || 'No answers yet';
const needsMe = (p) => p.invited && !p.mine && !p.organiser && p.status !== 'idea' && !p.past;
const closeOn = (dlg) => $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
const countdown = (ms) => {
  if (ms <= 0) return 'Now';
  const m = Math.round(ms / 60000); const h = Math.floor(m / 60); const d = Math.floor(h / 24);
  if (d >= 1) return `${d}d ${h % 24}h`;
  if (h >= 1) return `${h}h ${m % 60}m`;
  return `${m}m`;
};

function radio(group, value) {
  $$('[role="radio"]', group).forEach((b) => b.setAttribute('aria-checked', String(b.dataset[Object.keys(b.dataset)[0]] === value)));
}
function radioValue(group) { const b = $('[role="radio"][aria-checked="true"]', group); return b ? b.dataset[Object.keys(b.dataset)[0]] : ''; }
function bindRadios(group, onChange) {
  group.addEventListener('click', (e) => { const b = e.target.closest('[role="radio"]'); if (!b) return; radio(group, b.dataset[Object.keys(b.dataset)[0]]); onChange?.(); });
  group.addEventListener('keydown', (e) => {
    const all = $$('[role="radio"]', group); const i = all.indexOf(document.activeElement);
    const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1 }[e.key];
    if (i < 0 || j === undefined) return;
    e.preventDefault(); const n = all[(j + all.length) % all.length]; n.focus(); n.click();
  });
}

export const planCard = (p, { circle = false } = {}) => `<a class="card plan-card${p.past ? ' past' : ''}" href="/social/plans/${esc(p.id)}">
  ${glyph(p.theme)}
  <span class="stack grow gap-2" style="min-width:0">
    <span class="row gap-8 wrap-row">${statusChip(p.status)}${p.occasion ? `<span class="chip">${esc(p.occasion.emoji)} ${esc(p.occasion.name)}</span>` : ''}${needsMe(p) ? '<span class="chip accent">Needs your answer</span>' : ''}${p.changed?.length ? '<span class="chip warning">Changed</span>' : ''}</span>
    <span class="h4 ellipsis">${esc(p.title)}</span>
    <span class="caption t3 ellipsis">${circle ? `${esc(p.circle.emoji)} ${esc(p.circle.name)} · ` : ''}${esc(whenLine(p))} · ${esc(placeLine(p))}</span>
  </span>
  <span class="stack gap-2 plan-card-end"><span class="small">${esc(tally(p.counts))}</span>${p.mine ? `<span class="caption t3">You: ${{ going: 'going', maybe: 'maybe', cant: 'can’t make it' }[p.mine.a]}</span>` : ''}</span>
</a>`;

// ---------- the circle form (new, or rename and restyle) ----------
function circleForm(onSaved) {
  const dlg = $('[data-circle-dialog]'); const form = $('[data-circle-form]', dlg);
  const emoji = $('[data-emoji-pick]', dlg); const colour = $('[data-colour-pick]', dlg);
  let editing = null;
  const paint = () => {
    const av = $('[data-cf-av]', dlg); av.textContent = radioValue(emoji) || '🎉'; av.dataset.colour = radioValue(colour) || 'pink';
    $('[data-cf-name]', dlg).textContent = form.name.value.trim() || 'Your circle';
  };
  bindRadios(emoji, paint); bindRadios(colour, paint);
  form.name.addEventListener('input', paint);
  closeOn(dlg);
  onSubmit(form, async (d) => {
    if (!d.name) throw new Error('Give the circle a name.');
    const body = { name: d.name, emoji: radioValue(emoji), colour: radioValue(colour) };
    const r = editing ? await api('PATCH', `circles/${editing.id}`, body) : await api('POST', 'circles', body);
    dlg.close(); onSaved(r.circle, !editing);
  });
  return (c = null) => {
    editing = c; clearError(form);
    form.name.value = c?.name || '';
    radio(emoji, c?.emoji || '🎉'); radio(colour, c?.colour || 'pink'); paint();
    $('[data-circle-form-title]', dlg).textContent = c ? 'Rename or restyle' : 'New circle';
    $('[data-circle-submit]', dlg).textContent = c ? 'Save' : 'Create circle';
    dlg.showModal(); form.name.focus();
  };
}

// ---------- the plan form ----------
function planForm(onSaved) {
  const dlg = $('[data-plan-dialog]'); const form = $('[data-plan-form]', dlg);
  const theme = $('[data-theme-pick]', dlg); bindRadios(theme);
  const list = $('[data-option-list]', dlg);
  let circle = null; let editing = null; let meId = null;
  const optRow = (v = '') => `<div class="row gap-8 option-row"><input class="input grow" type="datetime-local" value="${esc(v)}" aria-label="Time option" data-option><button class="icon-btn ghost" type="button" aria-label="Remove this time" data-remove-option>${I('x', 16)}</button></div>`;
  const sync = () => {
    const mode = form.timeMode.value;
    $('[data-time-one]', dlg).hidden = mode !== 'one';
    $('[data-time-options]', dlg).hidden = mode !== 'options';
    $('[data-add-option]', dlg).hidden = $$('[data-option]', list).length >= 5;
    form.place.disabled = form.placeTbd.checked;
    const some = form.inviteMode.value === 'some';
    $('[data-invite-pick]', dlg).hidden = !some;
    $('[data-invite-hint]', dlg).textContent = some ? 'Only the people you tick see this plan.' : 'People who join the circle later are invited too.';
    const st = form.status.value;
    $('[data-status-hint]', dlg).textContent = st === 'idea' ? 'Friends can say if they’re up for it. Nothing is fixed.' : st === 'confirmed' ? 'Needs a time. Everyone invited gets a reminder before it starts.' : 'People can answer Going, Maybe or Can’t make it.';
  };
  form.addEventListener('change', sync);
  $('[data-add-option]', dlg).addEventListener('click', () => { list.insertAdjacentHTML('beforeend', optRow()); sync(); $$('[data-option]', list).pop().focus(); });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-remove-option]'); if (b) { b.parentElement.remove(); sync(); } });
  closeOn(dlg);
  onSubmit(form, async (d) => {
    const body = { title: d.title, theme: radioValue(theme), status: d.status, note: d.note, place: d.place || '', placeTbd: !!d.placeTbd || !d.place, occasion: d.occasion || '' };
    if (!body.title) throw new Error('Say what the plan is.');
    if (d.timeMode === 'options') {
      body.options = $$('[data-option]', list).map((i) => i.value).filter(Boolean);
      if (body.options.length < 2) throw new Error('Add at least two times, or switch to “I know when”.');
      body.when = '';
      if (body.status === 'confirmed') throw new Error('Pick one time before you confirm. You can confirm once people answer.');
    } else { body.when = d.when || ''; body.options = []; }
    body.invite = d.inviteMode === 'some' ? $$('[data-invite-pick] input:checked', dlg).map((i) => i.value) : 'all';
    const r = editing ? await api('PATCH', `plans/${editing.id}`, body) : await api('POST', `circles/${circle.id}/plans`, body);
    dlg.close(); onSaved(r.plan, !editing);
  });
  return ({ c, plan = null, me }) => {
    circle = c; editing = plan; meId = me; clearError(form); form.reset();
    form.title.value = plan?.title || ''; form.note.value = plan?.note || '';
    radio(theme, plan?.theme || (c.occasions?.find((o) => o.pinned) ? 'watch' : 'hangout'));
    form.status.value = plan?.status || 'sorting';
    const opts = plan && !plan.when && plan.options.length > 1 ? plan.options : null;
    form.timeMode.value = opts ? 'options' : 'one';
    form.when.value = plan?.when || '';
    list.innerHTML = (opts || [{ when: '' }, { when: '' }]).map((o) => optRow(o.when)).join('');
    form.place.value = plan?.place || ''; form.placeTbd.checked = !!plan?.placeTbd;
    const occ = $('[data-occasion-field]', dlg); const sel = form.occasion;
    occ.hidden = !c.occasions?.length;
    sel.innerHTML = '<option value="">Nothing in particular</option>' + (c.occasions || []).map((o) => `<option value="${esc(o.id)}">${esc(o.emoji)} ${esc(o.name)}</option>`).join('');
    sel.value = plan ? plan.occasion?.id || '' : (c.occasions || []).find((o) => o.pinned)?.id || '';
    const members = c.members || plan?.circleMembers || [];
    const picked = plan && plan.invite !== 'all' ? new Set(plan.invite) : null;
    form.inviteMode.value = picked ? 'some' : 'all';
    $('[data-invite-pick]', dlg).innerHTML = members.filter((m) => m.id !== meId).map((m) => `<label class="row gap-8 check-row"><input type="checkbox" value="${esc(m.id)}"${!picked || picked.has(m.id) ? ' checked' : ''}><span class="avatar xs">${esc(initials(m.name))}</span><span class="small">${esc(m.name)}</span></label>`).join('') || '<p class="caption t3">Nobody else is in the circle yet. Share the invite link first.</p>';
    $('[data-plan-form-title]', dlg).textContent = plan ? 'Edit plan' : 'New plan';
    $('[data-plan-submit]', dlg).textContent = plan ? 'Save changes' : 'Share plan';
    sync(); dlg.showModal(); form.title.focus();
  };
}

// ---------- chat (a circle's, or one plan's) ----------
function chat({ cid, room, meId, isOwner, plansById = () => ({}), empty }) {
  const log = $('[data-log]'); const composer = $('[data-composer]'); const input = $('textarea', composer);
  let messages = []; let picker = null; let ticks = 0;
  const REACTIONS = ['🔥', '😂', '❤️', '🙌', '👀'];
  const scroll = (force) => { const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120; if (force || near) log.scrollTop = log.scrollHeight; };
  const reacts = (m) => {
    const list = Object.entries(m.reacts || {}).map(([e, r]) => `<button class="react-chip${r.me ? ' on' : ''}" type="button" data-react="${e}" data-mid="${esc(m.id)}" aria-pressed="${r.me}" aria-label="${e} ${r.n}">${e} <span>${r.n}</span></button>`).join('');
    const pick = picker === m.id ? `<span class="react-pick" role="group" aria-label="React">${REACTIONS.map((e) => `<button type="button" data-react="${e}" data-mid="${esc(m.id)}" aria-label="React ${e}">${e}</button>`).join('')}</span>` : '';
    return `<span class="react-row">${list}<button class="icon-btn ghost sm react-add" type="button" data-pick="${esc(m.id)}" aria-label="Add a reaction" aria-expanded="${picker === m.id}">${I('smile-plus', 16)}</button>${pick}</span>`;
  };
  const bubble = (m, prev) => {
    const day = !prev || dayOf(prev.at) !== dayOf(m.at) ? `<li class="chat-day"><span>${esc(dayOf(m.at))}</span></li>` : '';
    if (m.kind === 'event') return `${day}<li class="chat-event caption t3">${esc(m.text)} · ${timeOf(m.at)}</li>`;
    if (m.kind === 'update') return `${day}<li class="chat-update"><span class="tile">${I('bell-ring', 16)}</span><span class="stack grow gap-2"><span class="small">${esc(m.text)}</span><span class="caption t3">${esc(m.name)} · ${timeOf(m.at)}</span></span>${m.plan ? `<a class="btn btn-outline btn-sm" href="/social/plans/${esc(m.plan)}">See plan</a>` : ''}</li>`;
    if (m.kind === 'plan') {
      const p = plansById()[m.plan];
      if (!p) return `${day}<li class="chat-event caption t3">${esc(m.name)} shared a plan: ${esc(m.text)} · ${timeOf(m.at)}</li>`;
      return `${day}<li class="chat-plan"><span class="caption t3">${m.by === meId ? 'You' : esc(m.name)} shared a plan · ${timeOf(m.at)}</span>${planCard(p)}${needsMe(p) ? answerButtons(p.id) : ''}</li>`;
    }
    const mine = m.by === meId;
    const grouped = prev && ['text', 'prompt'].includes(prev.kind) && prev.by === m.by && m.at - prev.at < 5 * 60000 && dayOf(prev.at) === dayOf(m.at);
    return `${day}<li class="msg${mine ? ' mine' : ''}${grouped ? ' grouped' : ''}${m.kind === 'prompt' ? ' prompt' : ''}" data-mid="${esc(m.id)}">
      ${mine ? '' : `<span class="avatar xs" aria-hidden="true">${grouped ? '' : esc(initials(m.name))}</span>`}
      <div class="msg-body">
        ${grouped ? '' : `<span class="msg-meta caption"><span class="label">${mine ? 'You' : esc(m.name)}</span><span class="t3">${timeOf(m.at)}</span></span>`}
        <span class="msg-text">${m.kind === 'prompt' ? `${I('message-circle-question', 16)} ` : ''}${esc(m.text)}</span>
        ${reacts(m)}
      </div>
      ${mine || isOwner ? `<button class="icon-btn ghost msg-remove" type="button" data-remove-msg="${esc(m.id)}" aria-label="Remove message">${I('trash-2', 14)}</button>` : ''}
    </li>`;
  };
  const render = (force) => {
    log.innerHTML = messages.length ? messages.map((m, i) => bubble(m, messages[i - 1])).join('') : `<li class="chat-empty"><span class="tile">${I('messages-square')}</span><span class="label">${esc(empty[0])}</span><span class="small t2">${esc(empty[1])}</span></li>`;
    scroll(force);
  };
  const base = `circles/${cid}/chat/${encodeURIComponent(room)}`;
  const load = async () => { messages = (await api('GET', base)).messages; render(true); store.set(`vybez-cseen-${cid}`, String(Date.now())); };
  const poll = async () => {
    if (document.hidden || log.offsetParent === null) return;
    ticks++;
    if (ticks % 5 === 0) { try { const r = await api('GET', base); const known = JSON.stringify(messages); messages = r.messages; if (JSON.stringify(messages) !== known) render(); } catch { /* next tick */ } return; }
    const after = messages[messages.length - 1]?.at || 0;
    try {
      const r = await api('GET', `${base}?after=${after}`);
      const known = new Set(messages.map((m) => m.id));
      const fresh = r.messages.filter((m) => !known.has(m.id));
      if (fresh.length) { messages.push(...fresh); render(); document.dispatchEvent(new CustomEvent('vybez:chat', { detail: fresh })); }
    } catch { /* next tick */ }
  };
  const send = async (text, prompt = false) => {
    const r = await api('POST', base, { text, prompt });
    if (!messages.some((m) => m.id === r.message.id)) messages.push(r.message);
    render(true);
  };
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(140, input.scrollHeight)}px`; };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); composer.requestSubmit(); } });
  composer.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim(); if (!text) return;
    const btn = $('button[type="submit"]', composer); btn.disabled = true;
    try { await send(text); input.value = ''; grow(); } catch (err) { toast(err.message); } finally { btn.disabled = false; input.focus(); }
  });
  log.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) { picker = picker === pick.dataset.pick ? null : pick.dataset.pick; render(); $(`[data-mid="${CSS.escape(pick.dataset.pick)}"] .react-pick button`)?.focus(); return; }
    const re = e.target.closest('[data-react]');
    if (re) {
      picker = null;
      try { const r = await api('POST', `${base}/${re.dataset.mid}/react`, { emoji: re.dataset.react }); const m = messages.find((x) => x.id === re.dataset.mid); if (m) m.reacts = r.reacts; render(); } catch (err) { toast(err.message); }
      return;
    }
    const rm = e.target.closest('[data-remove-msg]');
    if (rm) {
      if (!window.confirm('Remove this message for everyone?')) return;
      try { await api('DELETE', `${base}/${rm.dataset.removeMsg}`); messages = messages.filter((m) => m.id !== rm.dataset.removeMsg); render(); } catch (err) { toast(err.message); }
      return;
    }
    const ans = e.target.closest('[data-pop-answer]');
    if (ans) { ans.disabled = true; try { await act(ans); document.dispatchEvent(new CustomEvent('vybez:plans-changed')); } catch (err) { toast(err.message); ans.disabled = false; } }
  });
  setInterval(poll, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  return { load, render, send };
}

// ---------- /social/circles ----------
pages.circles = async () => {
  await requireUser();
  const open = circleForm((c) => { location.href = `/social/circles/${c.id}?new=1`; });
  $$('[data-new-circle]').forEach((b) => b.addEventListener('click', () => open()));
  const renderNeeds = (list) => {
    $('[data-needs]').hidden = !list.length;
    $('[data-needs-count]').textContent = list.length ? plural(list.length, 'thing') : '';
    $('[data-needs-list]').innerHTML = list.map((r) => {
      const c = reminderCopy(r);
      return `<li class="card need-row"><span class="pop-icon ${c.tone}">${I(c.icon, 18)}</span><span class="stack grow gap-2" style="min-width:0"><span class="caption t3 ellipsis">${esc(c.over)}</span><span class="label">${esc(c.title)}</span><span class="small t2">${esc(c.body)}</span>${c.answer ? answerButtons(r.plan) : ''}</span><span class="row gap-8 wrap-row need-actions">${actionButtons(r, c)}</span></li>`;
    }).join('');
  };
  const load = async () => {
    const [{ circles }, reminders] = await Promise.all([api('GET', 'circles'), fetchReminders().catch(() => [])]);
    renderNeeds(reminders.slice(0, 6));
    const box = $('[data-circles]');
    if (!circles.length) {
      box.innerHTML = `<div class="card circle-empty">${emptyState('users', 'Start your first circle', 'Make a private space for your people: the uni group, the Sunday lunch crew, the friends watching Brazil together. Share one link; everyone taps to join.', '<button class="btn btn-primary btn-sm" type="button" data-new-circle>Start a circle</button>')}</div>`;
      $('[data-new-circle]', box).addEventListener('click', () => open());
      return;
    }
    box.innerHTML = circles.map((c) => {
      const seen = Number(store.get(`vybez-cseen-${c.id}`) || 0);
      const fresh = c.last && !c.last.me && c.last.at > seen;
      const last = c.last ? (c.last.kind === 'plan' ? `${c.last.name} shared a plan: ${c.last.text}` : c.last.kind === 'event' || c.last.kind === 'update' ? c.last.text : `${c.last.me ? 'You' : c.last.name}: ${c.last.text}`) : '';
      return `<a class="card circle-card" href="/social/circles/${esc(c.id)}">
        <span class="row gap-16" style="min-width:0">${avatar(c, 'lg')}<span class="stack gap-2 grow" style="min-width:0"><span class="h4 ellipsis">${esc(c.name)}</span><span class="caption t3">${plural(c.memberCount, 'person', 'people')}${c.mute === 'all' ? ' · Muted' : ''}</span></span>${fresh ? '<span class="unread-dot"><span class="sr-only">New messages</span></span>' : ''}</span>
        ${c.next ? `<span class="circle-next">${I('calendar', 16)}<span class="ellipsis"><strong>${esc(c.next.title)}</strong> · ${esc(fmtWhen(c.next.when))}</span></span>` : `<span class="circle-next t3">${I('calendar-plus', 16)}<span>No plans yet</span></span>`}
        <span class="row between gap-8"><span class="caption t2 ellipsis grow">${esc(last)}</span>${c.open ? `<span class="chip accent">${c.open} to answer</span>` : c.last ? `<span class="caption t3">${ago(c.last.at)}</span>` : ''}</span>
      </a>`;
    }).join('');
  };
  $('[data-needs-list]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pop-answer], [data-pop-nudge]'); if (!b) return;
    b.disabled = true; try { await act(b); await load(); } catch (err) { toast(err.message); b.disabled = false; }
  });
  document.addEventListener('vybez:plans-changed', () => load().catch(() => {}));
  await load();
};

// ---------- /social/circles/:id ----------
pages.circle = async () => {
  const u = await requireUser();
  const id = seg(2);
  let data;
  try { data = await api('GET', `circles/${id}`); } catch (err) {
    $('[data-loading]').hidden = true; $('[data-missing]').hidden = false;
    if (err.status !== 404) toast(err.message);
    return;
  }
  $('[data-loading]').hidden = true; $('[data-content]').hidden = false;
  let c = data.circle; let plans = data.plans; let tab = 'chat'; let filter = 'upcoming';
  const byId = () => Object.fromEntries(plans.map((p) => [p.id, p]));
  const link = () => `${location.origin}/c/${c.code}`;

  const renderHead = () => {
    document.title = `${c.name} · Vybez`;
    $('[data-crumb]').textContent = c.name;
    const av = $('[data-av]'); av.textContent = c.emoji; av.dataset.colour = c.colour;
    $('[data-name]').textContent = c.name;
    const others = c.members.filter((m) => !m.me).map((m) => m.name);
    $('[data-sub]').textContent = others.length ? `You${others.length ? `, ${others.slice(0, 3).join(', ')}` : ''}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` : 'Just you so far. Invite your friends.';
    $('[data-people-count]').textContent = String(c.members.length);
    const upcoming = plans.filter((p) => !p.past);
    $('[data-plan-count]').textContent = upcoming.length ? String(upcoming.length) : '';
    const pin = c.occasions.find((o) => o.pinned);
    const band = $('[data-occasion]');
    band.hidden = !pin;
    if (pin) {
      const n = plans.filter((p) => p.occasion?.id === pin.id && !p.past);
      const nxt = n.filter((p) => p.when).sort((a, b) => a.when.localeCompare(b.when))[0];
      band.innerHTML = `<span class="occasion-emoji" aria-hidden="true">${esc(pin.emoji)}</span><span class="stack grow gap-2" style="min-width:0"><span class="overline muted">${I('pin', 12)} Pinned occasion</span><span class="h4 ellipsis">${esc(pin.name)}</span><span class="caption t2 ellipsis">${n.length ? `${plural(n.length, 'plan')} coming up${nxt ? ` · next: ${esc(nxt.title)}, ${esc(fmtWhen(nxt.when))}` : ''}` : 'No plans for it yet. Start the first one.'}</span></span>${I('chevron-right')}`;
    }
  };
  const setTab = (t, focus = false) => {
    tab = t;
    $$('[data-tab]').forEach((b) => { const on = b.dataset.tab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== t; });
    if (t === 'chat') talk.render(true);
    history.replaceState(null, '', `${location.pathname}${t === 'chat' ? '' : `#${t}`}`);
  };
  $$('[data-tab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      const tabs = $$('[data-tab]'); const i = tabs.indexOf(b);
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j !== undefined) { e.preventDefault(); setTab(tabs[(j + tabs.length) % tabs.length].dataset.tab, true); }
    });
  });
  $('[data-occasion]').addEventListener('click', (e) => { e.preventDefault(); const pin = c.occasions.find((o) => o.pinned); filter = pin ? `occ:${pin.id}` : 'upcoming'; renderPlans(); setTab('plans'); });

  // Plans
  const renderPlans = () => {
    const pills = $('[data-plan-filter]');
    $$('[data-occ-pill]', pills).forEach((x) => x.remove());
    c.occasions.forEach((o) => pills.insertAdjacentHTML('beforeend', `<button class="pill" type="button" aria-pressed="false" data-k="occ:${esc(o.id)}" data-occ-pill>${esc(o.emoji)} ${esc(o.name)}</button>`));
    $$('[data-k]', pills).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.k === filter)));
    const list = plans.filter((p) => (filter === 'past' ? p.past : filter === 'idea' ? p.status === 'idea' && !p.past : filter.startsWith('occ:') ? p.occasion?.id === filter.slice(4) : !p.past && p.status !== 'idea'));
    const words = { upcoming: ['Nothing planned yet', 'Suggest something: a match to watch, a birthday dinner, a beach day. Add times if you’re not sure when.'], idea: ['No ideas floating', 'Ideas are plans without the pressure. Friends say if they’re up for it before anything is fixed.'], past: ['No past plans', 'Plans move here a few hours after they start.'] };
    const [t, s] = words[filter] || ['No plans for this occasion yet', 'Start one and pick this occasion in the form.'];
    $('[data-plans]').innerHTML = list.length ? list.map((p) => planCard(p)).join('') : `<div class="card">${emptyState('calendar-plus', t, s, filter === 'past' ? '' : '<button class="btn btn-primary btn-sm" type="button" data-new-plan>New plan</button>')}</div>`;
    $$('[data-plans] [data-new-plan]').forEach((b) => b.addEventListener('click', newPlan));
    $('[data-occasions]').innerHTML = c.occasions.map((o) => `<li class="row gap-8 occasion-row"><span class="occasion-emoji sm" aria-hidden="true">${esc(o.emoji)}</span><span class="label grow ellipsis">${esc(o.name)}</span>${o.pinned ? '<span class="chip accent">Pinned</span>' : `<button class="btn btn-outline btn-sm" type="button" data-pin="${esc(o.id)}">${I('pin', 14)}Pin</button>`}<button class="icon-btn ghost" type="button" aria-label="Remove ${esc(o.name)}" data-unocc="${esc(o.id)}">${I('trash-2', 16)}</button></li>`).join('') || '<li class="caption t3">None yet.</li>';
  };
  $('[data-plan-filter]').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { filter = b.dataset.k; renderPlans(); } });
  $('[data-occasions]').addEventListener('click', async (e) => {
    const pin = e.target.closest('[data-pin]'); const rm = e.target.closest('[data-unocc]');
    try {
      if (pin) c = (await api('PATCH', `circles/${c.id}/occasions/${pin.dataset.pin}`, { pinned: true })).circle;
      if (rm) { if (!window.confirm('Remove this occasion? Its plans stay.')) return; c = (await api('DELETE', `circles/${c.id}/occasions/${rm.dataset.unocc}`)).circle; filter = 'upcoming'; }
      renderHead(); renderPlans();
    } catch (err) { toast(err.message); }
  });
  onSubmit($('[data-occasion-form]'), async (d, form) => {
    c = (await api('POST', `circles/${c.id}/occasions`, { name: d.name, emoji: c.occasions.length ? '🎉' : '⚽' })).circle;
    form.reset(); renderHead(); renderPlans(); talk.load().catch(() => {});
  });
  const reload = async () => { const r = await api('GET', `circles/${c.id}`); c = r.circle; plans = r.plans; renderHead(); renderPlans(); renderPeople(); };
  document.addEventListener('vybez:plans-changed', () => reload().then(() => talk.render()).catch(() => {}));
  document.addEventListener('vybez:chat', (e) => { if (e.detail.some((m) => ['plan', 'update', 'event'].includes(m.kind))) reload().then(() => talk.render()).catch(() => {}); });

  const openPlan = planForm((p) => { location.href = `/social/plans/${p.id}?new=1`; });
  function newPlan() { openPlan({ c, me: u.id }); }
  $$('[data-new-plan]').forEach((b) => b.addEventListener('click', newPlan));

  // People and settings
  const renderPeople = () => {
    $('[data-link]').textContent = link().replace(/^https?:\/\//, '');
    $('[data-wa]').href = `https://wa.me/?text=${encodeURIComponent(`Join ${c.name} on Vybez so we can plan things together: ${link()}`)}`;
    $('[data-reset-link]').hidden = !c.owner; $('[data-delete]').hidden = !c.owner; $('[data-edit-circle]').hidden = !c.owner;
    $('[data-danger-text]').textContent = c.owner ? 'You started this circle. If you leave, the person who has been in it longest takes over. Deleting removes the chat and every plan for everyone.' : 'Leaving takes you out of the chat and its plans. You can come back with the link.';
    $('[data-members]').innerHTML = c.members.map((m) => `<li class="member-row"><span class="avatar">${esc(initials(m.name))}</span><span class="stack grow gap-2"><span class="label">${esc(m.name)}${m.me ? ' <span class="t3">(you)</span>' : ''}</span><span class="caption t3">Joined ${ago(m.joinedAt)}</span></span>${m.owner ? '<span class="chip accent">Started it</span>' : ''}${c.owner && !m.me ? `<button class="btn btn-outline btn-sm" type="button" data-remove-member="${esc(m.id)}" data-name="${esc(m.name)}">Remove</button>` : ''}</li>`).join('');
    $$('[data-mute] input').forEach((i) => { i.checked = i.value === c.mute; });
  };
  $('[data-copy-link]').addEventListener('click', () => copy(link(), 'Invite link copied.'));
  $('[data-invite]').addEventListener('click', () => {
    if (navigator.share) navigator.share({ title: c.name, text: `Join ${c.name} on Vybez`, url: link() }).catch(() => {});
    else { copy(link(), 'Invite link copied. Send it to your friends.'); setTab('people'); }
  });
  $('[data-reset-link]').addEventListener('click', async () => {
    if (!window.confirm('Make a new link? The old one stops working straight away. People already in the circle stay.')) return;
    try { c.code = (await api('POST', `circles/${c.id}/invite/reset`)).code; renderPeople(); toast('New link ready. The old one no longer works.'); } catch (err) { toast(err.message); }
  });
  $('[data-members]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove-member]'); if (!b) return;
    if (!window.confirm(`Remove ${b.dataset.name} from the circle? They lose the chat and its plans.`)) return;
    try { await api('DELETE', `circles/${c.id}/members/${b.dataset.removeMember}`); await reload(); toast(`${b.dataset.name} is out of the circle.`); } catch (err) { toast(err.message); }
  });
  $('[data-mute]').addEventListener('change', async (e) => {
    try { c.mute = (await api('PATCH', `circles/${c.id}/prefs`, { mute: e.target.value })).mute; toast({ none: 'You’ll hear about everything.', quiet: 'You’ll only hear about what needs you.', all: 'Muted. You’re still in the circle.' }[c.mute]); } catch (err) { toast(err.message); }
  });
  $('[data-leave]').addEventListener('click', async () => {
    if (!window.confirm(`Leave ${c.name}?`)) return;
    try { await api('POST', `circles/${c.id}/leave`); store.set('vybez-flash', `You left ${c.name}.`); location.href = '/social/circles'; } catch (err) { toast(err.message); }
  });
  $('[data-delete]').addEventListener('click', async () => {
    if (!window.confirm(`Delete ${c.name} for everyone? The chat and every plan go too. This can’t be undone.`)) return;
    try { await api('DELETE', `circles/${c.id}`); store.set('vybez-flash', `${c.name} is deleted.`); location.href = '/social/circles'; } catch (err) { toast(err.message); }
  });
  const editCircle = circleForm((nc) => { c = { ...c, ...nc }; renderHead(); renderPeople(); toast('Saved.'); });
  $('[data-edit-circle]').addEventListener('click', () => editCircle(c));

  // Chat and prompts
  const talk = chat({ cid: c.id, room: 'all', meId: u.id, isOwner: c.owner, plansById: byId, empty: ['Say hello to the circle', 'Throw out an idea, or tap New plan when you know what you want to do.'] });
  const prompts = $('[data-prompts]');
  if (store.get('vybez-hide-prompts') === '1') prompts.hidden = true;
  prompts.addEventListener('click', async (e) => {
    if (e.target.closest('[data-hide-prompts]')) { prompts.hidden = true; store.set('vybez-hide-prompts', '1'); return; }
    const b = e.target.closest('[data-prompt]'); if (!b) return;
    b.disabled = true; try { await talk.send(b.textContent.trim(), true); } catch (err) { toast(err.message); } finally { b.disabled = false; }
  });

  renderHead(); renderPlans(); renderPeople();
  await talk.load();
  const want = location.hash.slice(1);
  if (['plans', 'people'].includes(want)) setTab(want);
  if (new URLSearchParams(location.search).get('new')) { toast('Your circle is ready. Share the invite link so friends can join.'); setTab('people'); history.replaceState(null, '', `${location.pathname}#people`); }
};

// ---------- /social/plans/:id ----------
pages.outing = async () => {
  const u = await requireUser();
  const id = seg(2);
  let p; let circle;
  const fetchPlan = async () => { const r = await api('GET', `plans/${id}`); p = r.plan; };
  try { await fetchPlan(); } catch (err) {
    $('[data-loading]').hidden = true; $('[data-missing]').hidden = false;
    if (err.status !== 404) $('[data-missing-text]').textContent = err.message;
    return;
  }
  $('[data-loading]').hidden = true; $('[data-content]').hidden = false;
  const firstChanged = [...p.changed];
  let picks = new Set(p.myVotes || []);

  const ics = () => {
    const start = lagos(p.when); const end = new Date(start.getTime() + 3 * 3600e3);
    const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const e = (s) => String(s).replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
    const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vybez//Circles//EN', 'BEGIN:VEVENT', `UID:${p.id}@vybez`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(start)}`, `DTEND:${f(end)}`, `SUMMARY:${e(p.title)}`, `LOCATION:${e(p.placeTbd ? 'To be decided' : p.place)}`, `DESCRIPTION:${e(`${p.note ? `${p.note}\n\n` : ''}${location.origin}/social/plans/${p.id}`)}`, 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${e(p.title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
  };

  const render = () => {
    document.title = `${p.title} · Vybez`;
    circle = p.circle;
    $('[data-crumb-circle]').textContent = `${circle.emoji} ${circle.name}`; $('[data-crumb-circle]').href = `/social/circles/${circle.id}#plans`;
    $('[data-crumb]').textContent = p.title;
    const g = $('[data-glyph]'); g.dataset.theme = p.theme; g.innerHTML = I(themeOf(p.theme).icon, 28);
    $('[data-hero]').dataset.theme = p.theme;
    $('[data-chips]').innerHTML = `${statusChip(p.status)}<span class="chip">${esc(themeOf(p.theme).label)}</span>${p.occasion ? `<span class="chip">${esc(p.occasion.emoji)} ${esc(p.occasion.name)}</span>` : ''}${p.past ? '<span class="chip">Past</span>' : ''}`;
    $('[data-title]').textContent = p.title;
    $('[data-by]').textContent = `${p.organiser ? 'You’re organising' : `${p.by.name} is organising`} · ${p.everyone ? `everyone in ${circle.name}` : 'a few people from the circle'}`;
    // What changed since you last looked.
    const ch = $('[data-changed]');
    const fresh = p.changes.filter((x) => x.fresh);
    ch.hidden = !fresh.length;
    if (fresh.length) $('[data-changed-text]').innerHTML = `<strong>Changed since you last looked.</strong> ${esc(fresh[0].name)}: ${esc(fresh.map((x) => x.text).join(', '))}.`;
    $('[data-changed-when]').hidden = !firstChanged.some((f) => f === 'when' || f === 'options');
    $('[data-changed-place]').hidden = !firstChanged.includes('place');
    // Answer
    const ans = $('[data-answer]');
    ans.hidden = !p.invited || p.past;
    $$('[data-answer-btn]').forEach((b) => b.setAttribute('aria-checked', String(p.mine?.a === b.dataset.answerBtn)));
    $('[data-answer-state]').textContent = p.mine ? `Answered ${ago(p.mine.at)}` : p.status === 'idea' ? 'Just an idea for now' : 'You haven’t answered';
    $('#ans-t').textContent = p.status === 'idea' ? 'Up for it?' : 'Are you in?';
    $('[data-note-row]').hidden = !p.mine;
    $('[data-note-hint]').hidden = !p.mine;
    if (document.activeElement !== $('[data-note]')) $('[data-note]').value = p.mine?.note || '';
    // Times
    const poll = $('[data-poll]');
    poll.hidden = !(p.options.length > 1);
    if (!poll.hidden) {
      const settled = !!p.when;
      $('[data-poll-hint]').textContent = settled ? `${p.organiser ? 'You' : p.by.name} picked ${fmtWhen(p.when)}.` : p.organiser ? 'Tick the times you could make. When enough people answer, pick one.' : 'Tick every time you could make. You can change it later.';
      const top = Math.max(1, ...p.votes.map((v) => v.ids.length));
      $('[data-options]').innerHTML = p.options.map((o) => {
        const v = p.votes.find((x) => x.id === o.id)?.ids || [];
        const chosen = p.when === o.when;
        return `<li class="option${chosen ? ' chosen' : ''}"><label class="row gap-8 grow check-row"><input type="checkbox" value="${esc(o.id)}"${picks.has(o.id) ? ' checked' : ''}${settled ? ' disabled' : ''}><span class="stack gap-2 grow"><span class="label">${esc(fmtWhen(o.when))}</span><span class="caption t3">${v.length ? esc(v.map((x) => (x.me ? 'You' : x.name)).join(', ')) : 'Nobody yet'}</span></span></label><span class="option-meter" aria-hidden="true"><span style="width:${Math.round((v.length / top) * 100)}%"></span></span><span class="mono small">${v.length}</span>${p.canEdit && !settled ? `<button class="btn btn-outline btn-sm" type="button" data-pick="${esc(o.id)}">Pick</button>` : chosen ? '<span class="chip success">Picked</span>' : ''}</li>`;
      }).join('');
      $('[data-save-votes]').parentElement.hidden = settled || !p.invited;
    }
    // Details
    $('[data-when]').textContent = p.when ? fmtWhen(p.when, { year: 'numeric' }) : p.options.length > 1 ? 'Finding a time' : 'Time to be decided';
    $('[data-when-note]').textContent = p.when ? 'Lagos time (WAT)' : p.options.length > 1 ? `${p.options.length} options. Answer “When works?” above.` : p.organiser ? 'Edit the plan to add a time.' : 'The organiser will add it.';
    $('[data-place]').textContent = placeLine(p);
    $('[data-place-note]').textContent = p.place && !p.placeTbd ? '' : p.organiser ? 'Edit the plan once you know.' : 'The organiser will share it.';
    const nb = $('[data-note-box]'); nb.hidden = !p.note; nb.textContent = p.note;
    // Countdown
    const cd = $('[data-countdown]');
    const start = p.when ? lagos(p.when).getTime() : NaN;
    cd.hidden = !(p.status === 'confirmed' && start > Date.now());
    if (!cd.hidden) $('[data-countdown-num]').textContent = countdown(start - Date.now());
    // People
    const n = p.counts;
    const total = n.going + n.maybe + n.cant + n.none;
    $('[data-invited]').textContent = `${total} invited`;
    $('[data-tally]').innerHTML = `<span class="tally-bar" aria-hidden="true">${['going', 'maybe', 'cant', 'none'].map((k) => (n[k] ? `<span class="t-${k}" style="flex:${n[k]}"></span>` : '')).join('')}</span><span class="row gap-16 wrap-row small"><span><span class="dot-key t-going"></span>Going ${n.going}</span><span><span class="dot-key t-maybe"></span>Maybe ${n.maybe}</span><span><span class="dot-key t-cant"></span>Can’t ${n.cant}</span><span><span class="dot-key t-none"></span>No answer ${n.none}</span></span>`;
    const group = (k, label) => {
      const ppl = p.people.filter((x) => (x.a || 'none') === k);
      if (!ppl.length) return '';
      return `<div class="stack gap-8"><p class="overline muted">${label} · ${ppl.length}</p><ul class="stack gap-8">${ppl.map((x) => `<li class="row gap-8"><span class="avatar xs">${esc(initials(x.name))}</span><span class="stack gap-2" style="min-width:0"><span class="small">${x.me ? 'You' : esc(x.name)}</span>${x.note ? `<span class="caption t3">“${esc(x.note)}”</span>` : ''}</span></li>`).join('')}</ul></div>`;
    };
    $('[data-people]').innerHTML = group('going', 'Going') + group('maybe', 'Maybe') + group('cant', 'Can’t make it') + (p.organiser ? group('none', 'No answer yet') : (n.none ? `<p class="caption t3">${plural(n.none, 'person hasn’t', 'people haven’t')} answered yet.</p>` : ''));
    const nudge = $('[data-nudge]');
    nudge.hidden = !(p.organiser && n.none > 0 && !p.past);
    nudge.disabled = Date.now() - (p.nudgedAt || 0) < 6 * 3600e3;
    if (nudge.disabled) nudge.title = 'You can nudge again 6 hours after the last time.';
    // Reminders
    $('[data-remind]').value = p.remind === 0 ? '0' : '300';
    $('[data-remind]').disabled = !p.when || !p.invited;
    $('[data-remind-hint]').textContent = p.when ? 'We’ll pop up a reminder on Vybez 5 hours, 1 hour and 30 minutes before it starts.' : 'Reminders start once the plan has a time.';
    const icsLink = $('[data-ics]'); icsLink.hidden = !p.when; if (p.when) { icsLink.href = ics(); icsLink.download = `${p.title.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'plan'}.ics`; }
    $('[data-mute-plan]').setAttribute('aria-checked', String(p.muted));
    // Updates log
    $('[data-updates]').hidden = !p.changes.length;
    $('[data-update-list]').innerHTML = p.changes.map((x) => `<li class="row gap-8 update-row${x.fresh ? ' fresh' : ''}"><span class="tile sm">${I('bell-ring', 14)}</span><span class="stack gap-2"><span class="small">${esc(x.name)}: ${esc(x.text)}</span><span class="caption t3">${ago(x.at)}</span></span></li>`).join('');
    // Organiser
    $('[data-org-actions]').hidden = !p.canEdit;
    $('[data-confirm]').hidden = !(p.when && p.status !== 'confirmed');
  };
  render();
  setInterval(() => { const cd = $('[data-countdown]'); if (!cd.hidden && p.when) $('[data-countdown-num]').textContent = countdown(lagos(p.when).getTime() - Date.now()); }, 30000);

  const save = async (fn, msg) => { try { await fn(); render(); if (msg) toast(msg); } catch (err) { toast(err.message); } };
  $$('[data-answer-btn]').forEach((b) => b.addEventListener('click', () => save(async () => {
    p = (await api('POST', `plans/${id}/rsvp`, { answer: b.dataset.answerBtn, note: $('[data-note]').value.trim() })).plan;
  }, { going: 'You’re going.', maybe: 'Marked as maybe.', cant: 'Got it. No reason needed.' }[b.dataset.answerBtn])));
  $('[data-save-note]').addEventListener('click', () => save(async () => { p = (await api('POST', `plans/${id}/rsvp`, { answer: p.mine.a, note: $('[data-note]').value.trim() })).plan; }, 'Note saved.'));
  $('[data-options]').addEventListener('change', (e) => { const i = e.target.closest('input[type="checkbox"]'); if (!i) return; if (i.checked) picks.add(i.value); else picks.delete(i.value); });
  $('[data-options]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    const confirmNow = window.confirm('Pick this time? Everyone invited gets told. Press OK to also mark the plan as confirmed, or Cancel to pick it and keep sorting it out.');
    save(async () => { p = (await api('POST', `plans/${id}/pick`, { option: b.dataset.pick, confirm: confirmNow })).plan; }, 'Time picked. Everyone invited has been told.');
  });
  $('[data-save-votes]').addEventListener('click', () => save(async () => { p = (await api('POST', `plans/${id}/vote`, { options: [...picks] })).plan; }, 'Your times are saved.'));
  $('[data-none-work]').addEventListener('click', () => save(async () => { picks = new Set(); p = (await api('POST', `plans/${id}/vote`, { options: [] })).plan; }, 'Saved. Thanks for letting them know.'));
  $('[data-remind]').addEventListener('change', (e) => save(async () => { p = (await api('PATCH', `plans/${id}/me`, { remind: Number(e.target.value) })).plan; }, Number(e.target.value) ? 'Reminder set.' : 'Reminder off.'));
  $('[data-mute-plan]').addEventListener('click', (e) => { e.stopPropagation(); save(async () => { p = (await api('PATCH', `plans/${id}/me`, { muted: !p.muted })).plan; }, p.muted ? 'Unmuted.' : 'Muted. You’re still invited.'); });
  $('[data-nudge]').addEventListener('click', () => save(async () => { const r = await api('POST', `plans/${id}/nudge`); p = r.plan; toast(`Nudged ${plural(r.nudged, 'person', 'people')}.`); }));
  $('[data-confirm]').addEventListener('click', () => save(async () => { p = (await api('PATCH', `plans/${id}`, { status: 'confirmed' })).plan; }, 'Confirmed. Everyone invited has been told.'));
  $('[data-delete]').addEventListener('click', async () => {
    if (!window.confirm(`Call off ${p.title}? Everyone invited is told and the plan is removed.`)) return;
    try { await api('DELETE', `plans/${id}`); store.set('vybez-flash', `${p.title} is called off.`); location.href = `/social/circles/${p.circle.id}#plans`; } catch (err) { toast(err.message); }
  });
  const edit = planForm((np) => { p = np; render(); toast('Saved. Anyone affected has been told.'); });
  $('[data-edit]').addEventListener('click', () => edit({ c: { id: p.circle.id, members: p.circleMembers, occasions: p.occasions }, plan: p, me: u.id }));

  const talk = chat({ cid: p.circle.id, room: p.id, meId: u.id, isOwner: false, empty: ['Nothing said yet', 'Ask who’s driving, who’s bringing what, or share the dress code. Only people invited see this.'] });
  await talk.load();
  if (new URLSearchParams(location.search).get('new')) { toast('Plan shared with the circle.'); history.replaceState(null, '', location.pathname); }
  if (location.hash === '#poll') $('[data-poll]')?.scrollIntoView({ block: 'start' });
  setInterval(async () => { if (document.hidden) return; try { const r = await api('GET', `plans/${id}?peek=1`); const was = JSON.stringify(p); p = r.plan; if (JSON.stringify(p) !== was) render(); } catch { /* next time */ } }, 30000);
};

// ---------- /c/:code ----------
pages.join = async () => {
  const code = seg(1);
  let d;
  try { d = await api('GET', `circle-invites/${encodeURIComponent(code)}`); } catch {
    $('[data-loading]').hidden = true; $('[data-missing]').hidden = false; return;
  }
  await mePromise;
  $('[data-loading]').hidden = true; $('[data-content]').hidden = false;
  const c = d.circle;
  document.title = `Join ${c.name} · Vybez`;
  const av = $('[data-av]'); av.textContent = c.emoji; av.dataset.colour = c.colour;
  $('[data-name]').textContent = c.name;
  $('[data-by]').textContent = `${c.by} invited you to their circle on Vybez Social.`;
  $('[data-faces]').innerHTML = c.faces.slice(0, 4).map((n) => `<span class="avatar xs">${esc(initials(n))}</span>`).join('');
  $('[data-count]').textContent = `${c.faces.slice(0, 3).join(', ')}${c.members > 3 ? ` and ${c.members - 3} more` : ''}`;
  const next = `/c/${code}`;
  if (d.member) { $('[data-member]').hidden = false; $('[data-open]').href = `/social/circles/${d.id}`; return; }
  if (!S.me) {
    $('[data-signed-out-actions]').hidden = false;
    $('[data-signup]').href = `/signup?product=social&next=${encodeURIComponent(next)}`;
    $('[data-signin]').href = `/signin?next=${encodeURIComponent(next)}`;
    return;
  }
  if (productOf(S.me) !== 'social') { $('[data-dj]').hidden = false; return; }
  $('[data-signed-in-actions]').hidden = false;
  $('[data-join]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await api('POST', `circle-invites/${encodeURIComponent(code)}/join`); store.set('vybez-flash', `You’re in ${c.name}.`); location.href = `/social/circles/${r.id}`; } catch (err) {
      if (err.status === 401) return toSignin();
      showError($('[data-content]'), err); e.currentTarget.disabled = false;
    }
  });
};

export default pages;
