// Vybez Social circles: private friend groups, their chat, plans and reminders.
// Every route needs a signed-in Vybez Social account; circles are only readable by members.
import { store } from '../store.js';
import { route, fail, str, int, now, rateLimit } from '../lib/http.js';
import { randomId, randomCode } from '../auth.js';
import { needProduct, activity, slug, getUser } from '../domain/users.js';
import {
  MAX_CIRCLES, MAX_PLANS, MAX_OCCASIONS, CIRCLE_EMOJI, MUTES, REMIND_MINS, ANSWERS,
  getCircle, saveCircle, memberCircle, readCircleInput, circleView, addMember, circleKey, userCircles, codeKey, plansKey, planKey, chatKey,
  readRoom, postMessage, removeMessage, readReacts, toggleReact, reactView,
  getPlan, circlePlans, invitees, isInvited, isPast, readPlanInput, changesBetween, planView, tellInvitees, remindersFor, circleKeys, counts, whenTs,
} from '../domain/circles.js';
import { shortName } from '../domain/group.js';

const meOf = (u) => ({ id: u.id, name: shortName(u.name) });

async function newCode(name) {
  const base = slug(name).slice(0, 14).replace(/-+$/, '') || 'circle';
  for (let i = 0; i < 6; i++) {
    const code = `${base}-${randomCode(5)}`;
    if (await store.cmd('SET', codeKey(code), '1', 'NX')) return code;
  }
  fail(500, 'Couldn’t make an invite link. Try again.');
}
async function setCode(c, code) { await store.cmd('SET', codeKey(code), c.id); c.code = code; }

// A plan the signed-in member can see (invited, or the circle owner).
async function memberPlan(ctx, pid) {
  const u = await needProduct(ctx, 'social');
  const p = await getPlan(pid);
  const c = await getCircle(p.circle);
  const me = c?.members.find((m) => m.id === u.id);
  if (!c || !me || (!isInvited(p, c, u.id) && c.owner !== u.id)) fail(404, 'That plan is gone, or it isn’t one you’re invited to.');
  return { u, p, c, me };
}
const savePlan = (p) => { p.updatedAt = now(); return store.setJSON(planKey(p.id), p); };

// ---------- circles ----------
route('GET', 'circles', async (ctx) => {
  const u = await needProduct(ctx, 'social');
  const ids = await store.cmd('SMEMBERS', userCircles(u.id));
  const circles = (await store.mgetJSON(ids.map(circleKey))).filter((c) => c && c.members.some((m) => m.id === u.id));
  const out = [];
  for (const c of circles) {
    const me = c.members.find((m) => m.id === u.id);
    const plans = (await circlePlans(c.id)).filter((p) => isInvited(p, c, u.id) && !isPast(p));
    const next = plans.filter((p) => p.when).sort((a, b) => a.when.localeCompare(b.when))[0];
    const [last] = await store.cmd('LRANGE', chatKey(c.id), 0, 0);
    let msg = null; try { msg = last ? JSON.parse(last) : null; } catch { msg = null; }
    out.push({
      ...circleView(c, me), code: undefined, members: undefined, memberCount: c.members.length, faces: c.members.slice(0, 4).map((m) => m.name),
      plans: plans.length, open: plans.filter((p) => !p.rsvps?.[u.id] && p.by !== u.id && p.status !== 'idea').length,
      next: next ? { id: next.id, title: next.title, when: next.when, status: next.status } : null,
      last: msg ? { by: msg.by, name: msg.name, text: msg.text, kind: msg.kind, at: msg.at, me: msg.by === u.id } : null,
    });
  }
  return { circles: out.sort((a, b) => (b.last?.at || b.createdAt) - (a.last?.at || a.createdAt)) };
});

route('POST', 'circles', async (ctx) => {
  const u = await needProduct(ctx, 'social');
  if ((await store.cmd('SCARD', userCircles(u.id))) >= MAX_CIRCLES) fail(400, `You’re in ${MAX_CIRCLES} circles, the most you can join.`);
  await rateLimit(`circle:${u.id}`, 20, 3600);
  const c = readCircleInput(ctx.body);
  c.id = randomId(8); c.owner = u.id; c.createdAt = now(); c.members = []; c.occasions = [];
  addMember(c, u);
  await setCode(c, await newCode(c.name));
  await saveCircle(c);
  await store.cmd('SADD', userCircles(u.id), c.id);
  await postMessage(c.id, 'all', meOf(u), `${meOf(u).name} started ${c.name}.`, 'event');
  return { circle: circleView(c, c.members[0]) };
});

route('GET', 'circles/:id', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  const plans = (await circlePlans(c.id)).filter((p) => isInvited(p, c, u.id) || c.owner === u.id);
  const views = plans.map((p) => planView(p, c, u.id)).sort((a, b) => (a.past - b.past) || (whenTs(a.when || a.options[0]?.when) || Infinity) - (whenTs(b.when || b.options[0]?.when) || Infinity));
  return { circle: circleView(c, me), plans: views, now: now() };
});

route('PATCH', 'circles/:id', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  if (c.owner !== u.id) fail(403, 'Only the person who started the circle can change it.');
  const before = c.name;
  Object.assign(c, readCircleInput(ctx.body, c));
  await saveCircle(c);
  if (before !== c.name) await postMessage(c.id, 'all', meOf(u), `${meOf(u).name} renamed the circle to ${c.name}.`, 'event');
  return { circle: circleView(c, me) };
});

route('DELETE', 'circles/:id', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c } = await memberCircle(u, id);
  if (c.owner !== u.id) fail(403, 'Only the person who started the circle can delete it. You can leave it instead.');
  const cmds = [['DEL', ...(await circleKeys(c))]];
  for (const m of c.members) cmds.push(['SREM', userCircles(m.id), c.id]);
  await store.pipe(cmds);
  return { ok: true };
});

// How this member hears about the circle.
route('PATCH', 'circles/:id/prefs', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  if (!MUTES.includes(ctx.body.mute)) fail(400, 'Pick how you want to hear about this circle.');
  me.mute = ctx.body.mute;
  await saveCircle(c);
  return { mute: me.mute };
});

route('POST', 'circles/:id/leave', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c } = await memberCircle(u, id);
  await leaveCircle(c, u.id, meOf(u));
  return { ok: true };
});

// Owner leaves: the longest-standing member takes over. Last one out deletes the circle.
export async function leaveCircle(c, uid, me) {
  c.members = c.members.filter((m) => m.id !== uid);
  if (!c.members.length) {
    await store.pipe([['DEL', ...(await circleKeys(c))], ['SREM', userCircles(uid), c.id]]);
    return;
  }
  if (c.owner === uid) c.owner = [...c.members].sort((a, b) => a.joinedAt - b.joinedAt)[0].id;
  await saveCircle(c);
  await store.cmd('SREM', userCircles(uid), c.id);
  if (me) await postMessage(c.id, 'all', me, `${me.name} left the circle.`, 'event');
}

route('DELETE', 'circles/:id/members/:uid', async (ctx, { id, uid }) => {
  const u = await needProduct(ctx, 'social');
  const { c } = await memberCircle(u, id);
  if (c.owner !== u.id) fail(403, 'Only the person who started the circle can remove people.');
  if (uid === u.id) fail(400, 'That’s you. Leave the circle instead.');
  const m = c.members.find((x) => x.id === uid);
  if (!m) fail(404, 'They’re not in this circle any more.');
  c.members = c.members.filter((x) => x.id !== uid);
  await saveCircle(c);
  await store.cmd('SREM', userCircles(uid), c.id);
  await postMessage(c.id, 'all', meOf(u), `${m.name} is no longer in the circle.`, 'event');
  return { ok: true };
});

// A fresh invite link. The old one stops working at once.
route('POST', 'circles/:id/invite/reset', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c } = await memberCircle(u, id);
  if (c.owner !== u.id) fail(403, 'Only the person who started the circle can reset the link.');
  await rateLimit(`creset:${c.id}`, 10, 3600);
  const old = c.code;
  await setCode(c, await newCode(c.name));
  await store.cmd('DEL', codeKey(old));
  await saveCircle(c);
  return { code: c.code };
});

// ---------- occasions ("Brazil 2026"): a shared season that plans can belong to ----------
route('POST', 'circles/:id/occasions', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  c.occasions = c.occasions || [];
  if (c.occasions.length >= MAX_OCCASIONS) fail(400, `A circle can have ${MAX_OCCASIONS} occasions. Remove one first.`);
  const o = { id: randomId(6), name: str(ctx.body.name, { max: 40, name: 'Occasion name', required: true }), emoji: CIRCLE_EMOJI.includes(ctx.body.emoji) ? ctx.body.emoji : '⚽', pinned: !c.occasions.some((x) => x.pinned), by: u.id, at: now() };
  c.occasions.push(o);
  await saveCircle(c);
  await postMessage(c.id, 'all', meOf(u), `${meOf(u).name} started ${o.emoji} ${o.name}. Plans for it will show together.`, 'event');
  return { circle: circleView(c, me) };
});
route('PATCH', 'circles/:id/occasions/:oid', async (ctx, { id, oid }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  const o = (c.occasions || []).find((x) => x.id === oid);
  if (!o) fail(404, 'That occasion is gone.');
  if ('pinned' in ctx.body) c.occasions.forEach((x) => { x.pinned = ctx.body.pinned ? x.id === oid : (x.id === oid ? false : x.pinned); });
  if ('name' in ctx.body) o.name = str(ctx.body.name, { max: 40, name: 'Occasion name', required: true });
  await saveCircle(c);
  return { circle: circleView(c, me) };
});
route('DELETE', 'circles/:id/occasions/:oid', async (ctx, { id, oid }) => {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  const o = (c.occasions || []).find((x) => x.id === oid);
  if (!o) fail(404, 'That occasion is gone.');
  if (o.by !== u.id && c.owner !== u.id) fail(403, 'Only the person who started it, or the circle’s owner, can remove it.');
  c.occasions = c.occasions.filter((x) => x.id !== oid);
  await saveCircle(c);
  return { circle: circleView(c, me) };
});

// ---------- joining by link ----------
async function circleByCode(code) {
  const id = await store.cmd('GET', codeKey(code));
  const c = id && id !== '1' && await getCircle(id);
  if (!c || c.code !== String(code).toLowerCase()) fail(404, 'This invite link doesn’t work any more. Ask for a fresh one.');
  return c;
}
// What the join page shows before you join: the name and who's in it (first names only).
route('GET', 'circle-invites/:code', async (ctx, { code }) => {
  await rateLimit(`cjoinview:${ctx.ip}`, 60, 600);
  const c = await circleByCode(code);
  const owner = c.members.find((m) => m.id === c.owner);
  return { circle: { name: c.name, emoji: c.emoji, colour: c.colour, members: c.members.length, faces: c.members.slice(0, 5).map((m) => m.name), by: owner?.name || 'A friend' }, member: !!ctx.user && c.members.some((m) => m.id === ctx.user.id), id: ctx.user && c.members.some((m) => m.id === ctx.user.id) ? c.id : undefined };
});
route('POST', 'circle-invites/:code/join', async (ctx, { code }) => {
  const u = await needProduct(ctx, 'social');
  await rateLimit(`cjoin:${u.id}`, 20, 3600);
  const c = await circleByCode(code);
  if ((await store.cmd('SCARD', userCircles(u.id))) >= MAX_CIRCLES) fail(400, `You’re in ${MAX_CIRCLES} circles, the most you can join.`);
  if (addMember(c, u)) {
    await saveCircle(c);
    await store.cmd('SADD', userCircles(u.id), c.id);
    await postMessage(c.id, 'all', meOf(u), `${meOf(u).name} joined the circle.`, 'event');
    const owner = c.members.find((m) => m.id === c.owner);
    if (owner && owner.mute !== 'all') await activity(c.owner, { type: 'circle', text: `${meOf(u).name} joined ${c.name}`, link: `/social/circles/${c.id}` });
  }
  return { id: c.id };
});

// ---------- chat (the circle's, and each plan's own discussion) ----------
async function openRoom(ctx, id, room) {
  const u = await needProduct(ctx, 'social');
  const { c, me } = await memberCircle(u, id);
  if (room !== 'all') {
    if (!/^[\w-]{4,20}$/.test(room)) fail(404, 'Chat not found.');
    const p = await getPlan(room);
    if (p.circle !== c.id || (!isInvited(p, c, u.id) && c.owner !== u.id)) fail(404, 'Chat not found.');
  }
  return { u, c, me };
}
route('GET', 'circles/:id/chat/:room', async (ctx, { id, room }) => {
  const { u, c } = await openRoom(ctx, id, room);
  const [messages, reacts] = await Promise.all([readRoom(c.id, room, int(ctx.query.get('after'), 0, 9e15, 0)), readReacts(c.id)]);
  return { messages: messages.map((m) => ({ ...m, mine: m.by === u.id, reacts: reactView(reacts[m.id], u.id) })), me: u.id };
});
route('POST', 'circles/:id/chat/:room', async (ctx, { id, room }) => {
  const { u, c } = await openRoom(ctx, id, room);
  await rateLimit(`cchat:${c.id}:${u.id}`, 20, 60);
  const text = str(ctx.body.text, { max: 600, name: 'Message', required: true });
  const kind = ctx.body.prompt ? 'prompt' : 'text';
  const m = await postMessage(c.id, room, meOf(u), text, kind);
  return { message: { ...m, mine: true, reacts: {} } };
});
route('DELETE', 'circles/:id/chat/:room/:mid', async (ctx, { id, room, mid }) => {
  const { u, c } = await openRoom(ctx, id, room);
  await removeMessage(c.id, room, meOf(u), c.owner === u.id, mid);
  return { ok: true };
});
route('POST', 'circles/:id/chat/:room/:mid/react', async (ctx, { id, room, mid }) => {
  const { u, c } = await openRoom(ctx, id, room);
  await rateLimit(`creact:${u.id}`, 60, 60);
  return { reacts: reactView(await toggleReact(c.id, mid, ctx.body.emoji, u.id), u.id) };
});

// ---------- plans ----------
route('POST', 'circles/:id/plans', async (ctx, { id }) => {
  const u = await needProduct(ctx, 'social');
  const { c } = await memberCircle(u, id);
  await rateLimit(`plan:${u.id}`, 20, 3600);
  if ((await store.cmd('SCARD', plansKey(c.id))) >= MAX_PLANS) fail(400, `This circle has ${MAX_PLANS} plans. Remove some old ones first.`);
  const p = readPlanInput(ctx.body, c);
  Object.assign(p, { id: randomId(9), circle: c.id, by: u.id, byName: meOf(u).name, rsvps: { [u.id]: { a: 'going', note: '', at: now() } }, votes: {}, changes: [], reminders: {}, muted: [], seen: { [u.id]: now() }, createdAt: now() });
  if (p.status === 'idea') delete p.rsvps[u.id];
  await savePlan(p);
  await store.cmd('SADD', plansKey(c.id), p.id);
  await postMessage(c.id, 'all', meOf(u), p.title, 'plan', { plan: p.id });
  const verb = p.status === 'idea' ? 'floated an idea' : p.options?.length > 1 ? 'wants to find a time for' : 'invited you to';
  await tellInvitees(p, c, u.id, `${meOf(u).name} ${verb}${p.status === 'idea' ? ':' : ''} ${p.title} in ${c.name}`, { needsAnswer: true });
  return { plan: planView(p, c, u.id, { full: true }) };
});

route('GET', 'plans/:pid', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  const view = planView(p, c, u.id, { full: true });
  // Opening the plan counts as seeing its changes.
  if (ctx.query.get('peek') !== '1') { p.seen = { ...(p.seen || {}), [u.id]: now() }; await store.setJSON(planKey(p.id), p); }
  return { plan: view, now: now() };
});

route('PATCH', 'plans/:pid', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (p.by !== u.id && c.owner !== u.id) fail(403, 'Only the organiser can change the plan.');
  const next = readPlanInput(ctx.body, c, p);
  const changes = changesBetween(p, next);
  if (changes.length) {
    const text = changes.map((x) => x.text).join(', ');
    next.changes = [...(p.changes || []), { at: now(), by: u.id, fields: changes.map((x) => x.field), text }].slice(-30);
    // A new time means old availability no longer applies to options that were removed.
    if (changes.some((x) => x.field === 'options')) {
      const ids = new Set((next.options || []).map((o) => o.id));
      next.votes = Object.fromEntries(Object.entries(p.votes || {}).map(([k, v]) => [k, v.filter((o) => ids.has(o))]));
    }
    await postMessage(c.id, 'all', meOf(u), `${next.title}: ${text}.`, 'update', { plan: p.id });
    await tellInvitees(next, c, u.id, `${next.title} changed: ${text}`, { needsAnswer: changes.some((x) => x.field === 'status' && next.status === 'confirmed') });
  }
  next.seen = { ...(next.seen || {}), [u.id]: now() };
  await savePlan(next);
  return { plan: planView(next, c, u.id, { full: true }) };
});

route('DELETE', 'plans/:pid', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (p.by !== u.id && c.owner !== u.id) fail(403, 'Only the organiser can remove the plan.');
  await store.pipe([['DEL', planKey(p.id), chatKey(c.id, p.id)], ['SREM', plansKey(c.id), p.id]]);
  await postMessage(c.id, 'all', meOf(u), `${meOf(u).name} called off ${p.title}.`, 'event');
  if (!isPast(p)) await tellInvitees(p, c, u.id, `${meOf(u).name} called off ${p.title}`);
  return { ok: true, circle: c.id };
});

// Going / Maybe / Can't make it, with an optional note. No reason is ever required.
route('POST', 'plans/:pid/rsvp', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (!isInvited(p, c, u.id)) fail(403, 'This plan is for the people the organiser picked.');
  const a = ctx.body.answer;
  if (!ANSWERS.includes(a)) fail(400, 'Pick Going, Maybe or Can’t make it.');
  const note = str(ctx.body.note, { max: 140, name: 'Note' });
  const before = p.rsvps?.[u.id]?.a;
  p.rsvps = { ...(p.rsvps || {}), [u.id]: { a, note, at: now() } };
  if (p.nudged) delete p.nudged[u.id];
  await savePlan(p);
  if (before !== a && p.by !== u.id && !(p.muted || []).includes(p.by)) {
    const org = c.members.find((m) => m.id === p.by);
    const word = { going: 'is going to', maybe: 'might make', cant: 'can’t make' }[a];
    if (org && org.mute !== 'all' && (await getUser(p.by))?.prefs?.notify?.plans !== false) await activity(p.by, { type: 'plan', text: `${meOf(u).name} ${word} ${p.title}`, link: `/social/plans/${p.id}` });
  }
  return { plan: planView(p, c, u.id, { full: true }) };
});

// Availability: the options that work for this member (none is a valid answer).
route('POST', 'plans/:pid/vote', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (!isInvited(p, c, u.id)) fail(403, 'This plan is for the people the organiser picked.');
  const ids = new Set((p.options || []).map((o) => o.id));
  if (!ids.size) fail(400, 'This plan has no times to pick from.');
  const picks = (Array.isArray(ctx.body.options) ? ctx.body.options : []).map(String).filter((o) => ids.has(o));
  p.votes = { ...(p.votes || {}), [u.id]: [...new Set(picks)] };
  await savePlan(p);
  return { plan: planView(p, c, u.id, { full: true }) };
});

// The organiser settles on one of the options.
route('POST', 'plans/:pid/pick', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (p.by !== u.id && c.owner !== u.id) fail(403, 'Only the organiser can pick the time.');
  const o = (p.options || []).find((x) => x.id === ctx.body.option);
  if (!o) fail(404, 'That time isn’t an option any more.');
  const next = { ...p, when: o.when, status: ctx.body.confirm ? 'confirmed' : (p.status === 'idea' ? 'sorting' : p.status) };
  const changes = changesBetween(p, next);
  // Everyone who said this time works is marked as going, unless they already answered.
  next.rsvps = { ...(p.rsvps || {}) };
  for (const [id, v] of Object.entries(p.votes || {})) if (v.includes(o.id) && !next.rsvps[id]) next.rsvps[id] = { a: 'going', note: '', at: now(), auto: true };
  const text = changes.map((x) => x.text).join(', ');
  next.changes = [...(p.changes || []), { at: now(), by: u.id, fields: changes.map((x) => x.field), text }].slice(-30);
  next.seen = { ...(next.seen || {}), [u.id]: now() };
  await savePlan(next);
  await postMessage(c.id, 'all', meOf(u), `${next.title}: ${text}.`, 'update', { plan: p.id });
  await tellInvitees(next, c, u.id, `${next.title}: ${text}`, { needsAnswer: true });
  return { plan: planView(next, c, u.id, { full: true }) };
});

// This member's own reminder (minutes before) and mute for one plan.
route('PATCH', 'plans/:pid/me', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if ('remind' in ctx.body) {
    const mins = Number(ctx.body.remind);
    if (!REMIND_MINS.includes(mins)) fail(400, 'Pick when to be reminded.');
    p.reminders = { ...(p.reminders || {}), [u.id]: mins };
  }
  if ('muted' in ctx.body) {
    const set = new Set(p.muted || []);
    if (ctx.body.muted) set.add(u.id); else set.delete(u.id);
    p.muted = [...set];
  }
  await store.setJSON(planKey(p.id), p);
  return { plan: planView(p, c, u.id, { full: true }) };
});

// The organiser gives a gentle nudge to everyone who hasn't answered. Once every 6 hours.
route('POST', 'plans/:pid/nudge', async (ctx, { pid }) => {
  const { u, p, c } = await memberPlan(ctx, pid);
  if (p.by !== u.id) fail(403, 'Only the organiser can nudge people.');
  if (now() - (p.nudgedAt || 0) < 6 * 3600e3) fail(429, 'You nudged everyone recently. Give them a little time.');
  const waiting = invitees(p, c).filter((id) => id !== u.id && !p.rsvps?.[id]);
  if (!waiting.length) fail(400, 'Everyone has answered.');
  p.nudgedAt = now();
  p.nudged = { ...(p.nudged || {}) };
  for (const id of waiting) {
    p.nudged[id] = now();
    const m = c.members.find((x) => x.id === id);
    if (m?.mute === 'all' || (p.muted || []).includes(id)) continue;
    await activity(id, { type: 'plan', text: `${meOf(u).name} is waiting for your answer on ${p.title}`, link: `/social/plans/${p.id}` });
  }
  await savePlan(p);
  return { nudged: waiting.length, plan: planView(p, c, u.id, { full: true }) };
});

// ---------- reminders (the pop-ups) ----------
route('GET', 'circles-reminders', async (ctx) => {
  const u = await needProduct(ctx, 'social');
  const ids = await store.cmd('SMEMBERS', userCircles(u.id));
  const circles = Object.fromEntries((await store.mgetJSON(ids.map(circleKey))).filter(Boolean).map((c) => [c.id, c]));
  const plans = [];
  for (const c of Object.values(circles)) {
    const me = c.members.find((m) => m.id === u.id);
    if (!me || me.mute === 'all') continue;
    plans.push(...(await circlePlans(c.id)).filter((p) => !(p.muted || []).includes(u.id)));
  }
  const list = remindersFor(u.id, circles, plans);
  return { reminders: list.slice(0, 12), now: now(), counts: Object.fromEntries(plans.map((p) => [p.id, counts(p, circles[p.circle])])) };
});
