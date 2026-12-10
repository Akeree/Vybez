// Vybez Social circles: private friend groups that talk and make plans together.
//  - A circle has members (Vybez Social accounts), a chat, plans and occasions.
//  - A plan moves from idea to sorting it out to confirmed. It can collect availability
//    against time options, takes Going / Maybe / Can't make it answers with an optional note,
//    and announces changes to date, time, place or status.
//  - Reminders are worked out per member when asked (GET circles/reminders): open invites,
//    times to pick, changes since you last looked, plans starting soon, and for organisers,
//    people who haven't answered. The browser shows them as pop-ups.
// Nobody outside a circle can read any of it. Members see each other's short names only.
import { store } from '../store.js';
import { fail, str, int, now } from '../lib/http.js';
import { shortName } from './group.js';
import { activity, getUser } from './users.js';

export const MAX_MEMBERS = 50;
export const MAX_CIRCLES = 50;
export const MAX_PLANS = 200;
export const MAX_OPTIONS = 5;
export const MAX_OCCASIONS = 6;
export const MAX_MESSAGES = 500;

export const THEMES = ['hangout', 'dinner', 'watch', 'birthday', 'trip', 'night'];
export const CIRCLE_COLOURS = ['pink', 'amber', 'green', 'blue', 'coral', 'violet'];
export const CIRCLE_EMOJI = ['🎉', '⚽', '🍲', '🎂', '✈️', '🎶', '🌴', '🍹', '🎮', '💃', '🔥', '❤️'];
export const REACTIONS = ['🔥', '😂', '❤️', '🙌', '👀'];
export const STATUSES = ['idea', 'sorting', 'confirmed'];
export const ANSWERS = ['going', 'maybe', 'cant'];
// How a member hears about a circle: everything, only things that need them, or nothing.
export const MUTES = ['none', 'quiet', 'all'];
// A member's reminder setting for a plan: 0 is off, anything else is on. When on, the "starting
// soon" pop-up comes back at each of these points (minutes before the start). Older plans may
// still hold 60, 180 or 1440 from the earlier single-time picker; those count as on.
export const REMIND_MINS = [0, 300];
export const REMIND_STAGES = [300, 60, 30];

export const circleKey = (id) => `circle:${id}`;
export const plansKey = (cid) => `circle:${cid}:plans`;
export const reactsKey = (cid) => `circle:${cid}:reacts`;
export const chatKey = (cid, room = 'all') => `circle:${cid}:chat:${room}`;
export const userCircles = (uid) => `u:${uid}:circles`;
export const codeKey = (code) => `ccode:${String(code).toLowerCase()}`;
export const planKey = (pid) => `plan:${pid}`;

// "2026-12-05T19:30" is Lagos time, like nights. Returns a timestamp.
export const whenTs = (w) => (w ? Date.parse(`${w}:00+01:00`) : NaN);
const WHEN_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export function readWhen(v, name = 'Date and time') {
  const w = str(v, { max: 16, name });
  if (!w) return '';
  if (!WHEN_RE.test(w) || !Number.isFinite(whenTs(w))) fail(400, `${name} doesn’t look right. Pick it again.`);
  return w;
}
const fmt = (w) => (w ? new Date(whenTs(w)).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }) : 'to be decided');

export const STATUS_WORD = { idea: 'an idea', sorting: 'being sorted out', confirmed: 'confirmed' };

// ---------- circles ----------
export async function getCircle(id) { return id ? store.getJSON(circleKey(id)) : null; }
export async function saveCircle(c) { c.updatedAt = now(); await store.setJSON(circleKey(c.id), c); return c; }

// The signed-in member, or a 404 that doesn't reveal whether the circle exists.
export async function memberCircle(u, id) {
  const c = await getCircle(id);
  const me = c && c.members.find((m) => m.id === u.id);
  if (!me) fail(404, 'Circle not found. It may have been deleted, or you’re not in it.');
  return { c, me };
}

export function readCircleInput(b, existing = {}) {
  const c = { ...existing };
  if ('name' in b || !existing.name) c.name = str(b.name, { max: 40, name: 'Circle name', required: true });
  if ('emoji' in b || !existing.emoji) c.emoji = CIRCLE_EMOJI.includes(b.emoji) ? b.emoji : (existing.emoji || '🎉');
  if ('colour' in b || !existing.colour) c.colour = CIRCLE_COLOURS.includes(b.colour) ? b.colour : (existing.colour || 'pink');
  return c;
}

export const memberView = (m, meId, ownerId) => ({ id: m.id, name: m.name, owner: m.id === ownerId, me: m.id === meId, joinedAt: m.joinedAt });

export function circleView(c, me) {
  return {
    id: c.id, name: c.name, emoji: c.emoji, colour: c.colour, createdAt: c.createdAt,
    owner: c.owner === me.id, code: c.code, mute: me.mute || 'none',
    members: c.members.map((m) => memberView(m, me.id, c.owner)),
    occasions: (c.occasions || []).map((o) => ({ id: o.id, name: o.name, emoji: o.emoji, pinned: !!o.pinned })),
  };
}

export function addMember(c, u) {
  if (c.members.some((m) => m.id === u.id)) return false;
  if (c.members.length >= MAX_MEMBERS) fail(409, `This circle has ${MAX_MEMBERS} people, the most it can hold.`);
  c.members.push({ id: u.id, name: shortName(u.name), joinedAt: now(), mute: 'none' });
  return true;
}

// ---------- chat ----------
export async function readRoom(cid, room, after = 0) {
  const raw = await store.cmd('LRANGE', chatKey(cid, room), 0, 99);
  const list = raw.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean).reverse();
  return after ? list.filter((m) => m.at >= after) : list;
}
export async function postMessage(cid, room, me, text, kind = 'text', extra = {}) {
  const msg = { id: `${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, by: me.id, name: me.name, text, kind, at: now(), ...extra };
  await store.pipe([['LPUSH', chatKey(cid, room), JSON.stringify(msg)], ['LTRIM', chatKey(cid, room), 0, MAX_MESSAGES - 1]]);
  return msg;
}
export async function removeMessage(cid, room, me, isOwner, mid) {
  const raw = await store.cmd('LRANGE', chatKey(cid, room), 0, MAX_MESSAGES - 1);
  const hit = raw.find((s) => { try { return JSON.parse(s).id === mid; } catch { return false; } });
  if (!hit) fail(404, 'That message is already gone.');
  const m = JSON.parse(hit);
  if (!isOwner && m.by !== me.id) fail(403, 'You can only remove your own messages.');
  await store.cmd('LREM', chatKey(cid, room), 1, hit);
}
// Reactions live beside the chat as { messageId: { emoji: [memberId] } }, newest 300 messages.
export async function readReacts(cid) { return (await store.getJSON(reactsKey(cid))) || {}; }
export async function toggleReact(cid, mid, emoji, uid) {
  if (!REACTIONS.includes(emoji)) fail(400, 'Pick one of the reactions.');
  const all = await readReacts(cid);
  const r = all[mid] || {};
  const list = new Set(r[emoji] || []);
  if (list.has(uid)) list.delete(uid); else list.add(uid);
  r[emoji] = [...list];
  if (!r[emoji].length) delete r[emoji];
  all[mid] = r;
  if (!Object.keys(r).length) delete all[mid];
  const keys = Object.keys(all);
  if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete all[k]);
  await store.setJSON(reactsKey(cid), all);
  return r;
}
export const reactView = (r = {}, uid) => Object.fromEntries(Object.entries(r).map(([e, ids]) => [e, { n: ids.length, me: ids.includes(uid) }]));

// ---------- plans ----------
export async function getPlan(pid) {
  const p = await store.getJSON(planKey(pid));
  if (!p) fail(404, 'That plan is gone. The organiser may have removed it.');
  return p;
}
export async function circlePlans(cid) {
  const ids = await store.cmd('SMEMBERS', plansKey(cid));
  return (await store.mgetJSON(ids.map(planKey))).filter(Boolean);
}

// Who the plan is for: the whole circle (including people who join later) or a picked list.
export function invitees(p, c) {
  const ids = new Set(c.members.map((m) => m.id));
  const list = p.invite === 'all' ? [...ids] : (p.invite || []).filter((id) => ids.has(id));
  if (ids.has(p.by) && !list.includes(p.by)) list.push(p.by);
  return list;
}
export const isInvited = (p, c, uid) => invitees(p, c).includes(uid);

// The time the plan happens: its set time, or the latest option while times are open.
export function planTime(p) {
  if (p.when) return whenTs(p.when);
  const opts = (p.options || []).map((o) => whenTs(o.when)).filter(Number.isFinite);
  return opts.length ? Math.max(...opts) : NaN;
}
// A plan is over three hours after it starts. Plans with no time stay current.
export const isPast = (p, t = now()) => { const at = planTime(p); return Number.isFinite(at) && at + 3 * 3600e3 < t; };

export function readPlanInput(b, c, existing = null) {
  const p = existing ? { ...existing } : {};
  const has = (k) => !existing || k in b;
  if (has('title')) p.title = str(b.title, { max: 80, name: 'What’s the plan', required: true });
  if (has('note')) p.note = str(b.note, { max: 500, name: 'Details' });
  if (has('theme')) p.theme = THEMES.includes(b.theme) ? b.theme : 'hangout';
  if (has('status')) p.status = STATUSES.includes(b.status) ? b.status : 'idea';
  if (has('place') || has('placeTbd')) {
    p.placeTbd = !!b.placeTbd;
    p.place = p.placeTbd ? '' : str(b.place, { max: 120, name: 'Where' });
  }
  if (has('when')) p.when = readWhen(b.when);
  if (has('options')) {
    const raw = Array.isArray(b.options) ? b.options.slice(0, MAX_OPTIONS) : [];
    const seen = new Set();
    const keep = new Map((existing?.options || []).map((o) => [o.when, o.id]));
    p.options = [];
    for (const v of raw) {
      const w = readWhen(typeof v === 'object' && v ? v.when : v, 'Time option');
      if (!w || seen.has(w)) continue;
      seen.add(w);
      p.options.push({ id: keep.get(w) || Math.random().toString(36).slice(2, 8), when: w });
    }
    p.options.sort((a, b2) => a.when.localeCompare(b2.when));
  }
  if (p.when) p.options = p.options || [];
  if (!p.when && (p.options || []).length === 1) { p.when = p.options[0].when; p.options = []; }
  if (p.status === 'confirmed' && !p.when) fail(400, 'Pick a time before you confirm the plan.');
  if (has('occasion')) p.occasion = (c.occasions || []).some((o) => o.id === b.occasion) ? b.occasion : '';
  if (has('invite')) {
    if (b.invite === 'all' || !Array.isArray(b.invite)) p.invite = 'all';
    else {
      const ids = new Set(c.members.map((m) => m.id));
      p.invite = [...new Set(b.invite.map(String))].filter((id) => ids.has(id));
      if (!p.invite.length) fail(400, 'Pick at least one person to invite.');
    }
  }
  return p;
}

// What changed in a way people need to hear about: date, time, place or status.
export function changesBetween(a, b) {
  const out = [];
  if (a.when !== b.when) out.push({ field: 'when', text: b.when ? `time is now ${fmt(b.when)}` : 'time is open again' });
  const pa = a.placeTbd ? '' : a.place || ''; const pb = b.placeTbd ? '' : b.place || '';
  if (pa !== pb) out.push({ field: 'place', text: pb ? `place is now ${pb}` : 'place is to be decided' });
  if (a.status !== b.status) out.push({ field: 'status', text: `it’s now ${STATUS_WORD[b.status]}` });
  const oa = (a.options || []).map((o) => o.when).join(); const ob = (b.options || []).map((o) => o.when).join();
  if (!b.when && oa !== ob) out.push({ field: 'options', text: 'the time options changed' });
  return out;
}

export function counts(p, c) {
  const inv = invitees(p, c);
  const r = p.rsvps || {};
  const n = { going: 0, maybe: 0, cant: 0, none: 0 };
  inv.forEach((id) => { n[r[id]?.a || 'none']++; });
  return n;
}

export function planView(p, c, uid, { full = false } = {}) {
  const inv = invitees(p, c);
  const byId = Object.fromEntries(c.members.map((m) => [m.id, m]));
  const organiser = p.by === uid;
  const occasion = (c.occasions || []).find((o) => o.id === p.occasion);
  const seen = p.seen?.[uid] || 0;
  const out = {
    id: p.id, circle: { id: c.id, name: c.name, emoji: c.emoji, colour: c.colour }, title: p.title, note: p.note || '', theme: p.theme, status: p.status,
    when: p.when || '', options: (p.options || []).map((o) => ({ id: o.id, when: o.when })), place: p.place || '', placeTbd: !!p.placeTbd,
    by: { id: p.by, name: byId[p.by]?.name || p.byName, me: organiser }, organiser, canEdit: organiser || c.owner === uid,
    occasion: occasion ? { id: occasion.id, name: occasion.name, emoji: occasion.emoji } : null,
    invited: inv.includes(uid), everyone: p.invite === 'all', counts: counts(p, c), mine: p.rsvps?.[uid] || null,
    remind: p.reminders?.[uid] ?? null, muted: (p.muted || []).includes(uid), past: isPast(p),
    changed: (p.changes || []).filter((ch) => ch.at > seen && ch.by !== uid).flatMap((ch) => ch.fields),
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
  if (full) {
    // Notes are for the people invited. Who hasn't answered is for the organiser only.
    out.people = inv.map((id) => ({ id, name: byId[id]?.name || 'Someone', me: id === uid, a: p.rsvps?.[id]?.a || null, note: p.rsvps?.[id]?.note || '' }))
      .filter((x) => x.a || organiser || x.me);
    out.votes = (p.options || []).map((o) => ({ id: o.id, ids: Object.entries(p.votes || {}).filter(([id, v]) => v.includes(o.id) && inv.includes(id)).map(([id]) => ({ id, name: byId[id]?.name || 'Someone', me: id === uid })) }));
    out.myVotes = p.votes?.[uid] || null;
    out.changes = (p.changes || []).slice(-12).reverse().map((ch) => ({ at: ch.at, text: ch.text, name: byId[ch.by]?.name || 'Someone', fresh: ch.at > seen && ch.by !== uid }));
    out.circleMembers = c.members.map((m) => ({ id: m.id, name: m.name }));
    out.invite = p.invite === 'all' ? 'all' : inv;
    out.occasions = (c.occasions || []).map((o) => ({ id: o.id, name: o.name, emoji: o.emoji }));
    out.nudgedAt = organiser ? p.nudgedAt || 0 : undefined;
  }
  return out;
}

// Tell people in the circle about a plan, as each of them asked: muted circles and plans
// hear nothing; 'quiet' circles hear only what needs them (new invites and changes to plans they said yes or maybe to).
export async function tellInvitees(p, c, fromId, text, { needsAnswer = false } = {}) {
  const ids = invitees(p, c).filter((id) => id !== fromId && !(p.muted || []).includes(id));
  for (const id of ids) {
    const m = c.members.find((x) => x.id === id);
    const mute = m?.mute || 'none';
    if (mute === 'all') continue;
    if (mute === 'quiet' && !needsAnswer && !['going', 'maybe'].includes(p.rsvps?.[id]?.a)) continue;
    const u = await getUser(id);
    if (u?.prefs?.notify?.plans === false) continue;
    await activity(id, { type: 'plan', text, link: `/social/plans/${p.id}` });
  }
}

// ---------- reminders ----------
const HOUR = 3600e3;
// Everything a member should be reminded of right now, most urgent first. Each has a stable
// key so the browser can remember what was closed (a change to the plan makes a new key).
export function remindersFor(uid, circles, plans, t = now()) {
  const out = [];
  for (const p of plans) {
    const c = circles[p.circle];
    if (!c || !isInvited(p, c, uid) || isPast(p, t)) continue;
    const at = planTime(p);
    const mine = p.rsvps?.[uid];
    const base = { plan: p.id, title: p.title, theme: p.theme, circle: c.name, emoji: c.emoji, when: p.when || '', by: c.members.find((m) => m.id === p.by)?.name || p.byName };
    const v = p.updatedAt || p.createdAt;
    const organiser = p.by === uid;
    // Starting soon: answered yes or maybe, reminders on, and within 5 hours. The key carries the
    // stage (5 hours, 1 hour, 30 minutes) so a closed pop-up comes back at the next one.
    if (p.when && mine && mine.a !== 'cant' && (p.reminders?.[uid] ?? REMIND_STAGES[0]) > 0) {
      const left = at - t;
      const stage = [...REMIND_STAGES].sort((a, b) => a - b).find((m) => left <= m * 60e3);
      if (stage && left > -HOUR) out.push({ ...base, type: 'soon', key: `soon:${p.id}:${p.when}:${stage}`, mins: Math.round(left / 60e3), rank: 0 });
    }
    // Changes made by someone else since this member last looked.
    const fresh = (p.changes || []).filter((ch) => ch.at > (p.seen?.[uid] || 0) && ch.by !== uid);
    if (fresh.length) out.push({ ...base, type: 'changed', key: `changed:${p.id}:${fresh[fresh.length - 1].at}`, text: fresh.map((ch) => ch.text).join(', '), name: c.members.find((m) => m.id === fresh[fresh.length - 1].by)?.name || 'Someone', rank: 1 });
    // Asked and not answered (organisers answer by making the plan).
    if (!organiser && !mine && p.status !== 'idea') {
      const nudged = p.nudged?.[uid] || 0;
      out.push({ ...base, type: nudged ? 'nudged' : 'invite', key: `invite:${p.id}:${nudged || v}`, status: p.status, rank: nudged ? 1 : 2 });
    }
    if (!organiser && !mine && p.status === 'idea') out.push({ ...base, type: 'idea', key: `idea:${p.id}`, rank: 4 });
    // Times to pick.
    if (!p.when && (p.options || []).length > 1 && !p.votes?.[uid]) out.push({ ...base, type: 'vote', key: `vote:${p.id}:${p.options.map((o) => o.id).join('')}`, options: p.options.length, rank: 3 });
    // Organiser: people still to answer when the plan is close (within two days, or no time yet but a week old).
    if (organiser && p.status !== 'idea') {
      const waiting = invitees(p, c).filter((id) => id !== uid && !p.rsvps?.[id]).length;
      const close = p.when ? at - t < 48 * HOUR : t - p.createdAt > 3 * 24 * HOUR;
      if (waiting && close && t - (p.nudgedAt || 0) > 6 * HOUR) out.push({ ...base, type: 'waiting', key: `waiting:${p.id}:${p.nudgedAt || 0}`, waiting, rank: 2 });
    }
  }
  return out.sort((a, b) => a.rank - b.rank || (whenTs(a.when) || Infinity) - (whenTs(b.when) || Infinity)).map(({ rank, ...r }) => r);
}

// Every key a circle uses, so deleting it leaves nothing behind.
export async function circleKeys(c) {
  const ids = await store.cmd('SMEMBERS', plansKey(c.id));
  return [circleKey(c.id), plansKey(c.id), reactsKey(c.id), chatKey(c.id), codeKey(c.code), ...ids.flatMap((id) => [planKey(id), chatKey(c.id, id)])];
}
