// Offline stand-ins for Google Calendar and the Meet REST API, shaped like the clients in src/cohort/calendar.js.
// A recurring event expands weekly in UTC (good enough for zones without summer time, like the tests use); an
// instance changed on its own becomes an exception that keeps its own copy, as on Google.
//
//   const g = fakeGoogle({ insideDomain: 'aisafetyindia.org' });
//   g.calendar, g.meet       the clients
//   g.failNext(method, err)  the next call of that method throws err (repeat to queue several)
//   g.calls                  every call, in order: [method, args]
//   g.mail                   what Google would email: { to, kind, eventId }

import { GoogleError } from '../src/cohort/calendar.js';

const WEEK = 7 * 24 * 3600 * 1000;
const clone = (v) => structuredClone(v);
const basic = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function fakeGoogle({ insideDomain = 'aisafetyindia.org', conferenceId = 'abc-defg-hij' } = {}) {
  const events = new Map(); // id -> event (masters and standalone)
  const exceptions = new Map(); // instance id -> event
  const fails = new Map();
  const calls = [];
  const mail = [];
  let meetSeq = 0;

  const maybeFail = (method, args) => {
    calls.push([method, clone(args ?? {})]);
    const q = fails.get(method);
    if (q?.length) throw q.shift();
  };
  const notify = (ev, kind, sendUpdates, list = ev.attendees || []) => {
    if (sendUpdates === 'none') return;
    for (const a of list) mail.push({ to: a.email, kind, eventId: ev.id });
  };
  const countOf = (ev) => Number(/COUNT=(\d+)/.exec(ev.recurrence?.[0] || '')?.[1] || 1);

  function expand(master) {
    const start = Date.parse(master.start.dateTime);
    const len = Date.parse(master.end.dateTime) - start;
    const out = [];
    for (let i = 0; i < countOf(master); i++) {
      const s = start + i * WEEK;
      const id = `${master.id}_${basic(s)}`;
      const inst = exceptions.get(id) || {
        ...clone(master), id, recurringEventId: master.id, recurrence: undefined,
        start: { dateTime: new Date(s).toISOString(), timeZone: master.start.timeZone },
        end: { dateTime: new Date(s + len).toISOString(), timeZone: master.start.timeZone },
      };
      inst.originalStartTime = { dateTime: new Date(s).toISOString(), timeZone: master.start.timeZone };
      out.push(clone(inst));
    }
    return out;
  }

  const findInstance = (id) => {
    if (exceptions.has(id)) return exceptions.get(id);
    const m = /^(.+)_(\d{8}T\d{6}Z)$/.exec(id);
    if (!m || !events.has(m[1])) return null;
    return expand(events.get(m[1])).find((i) => i.id === id) || null;
  };

  const calendar = {
    async insertEvent({ calendarId, event, sendUpdates }) {
      maybeFail('insertEvent', { calendarId, event, sendUpdates });
      if (events.has(event.id)) throw new GoogleError('duplicate', { status: 409, reason: 'duplicate' });
      const ev = clone(event);
      ev.status = 'confirmed';
      if (ev.conferenceData?.createRequest) {
        ev.conferenceData = { conferenceId, conferenceSolution: { key: { type: 'hangoutsMeet' } }, entryPoints: [{ entryPointType: 'video', uri: `https://meet.google.com/${conferenceId}` }] };
      }
      if (ev.conferenceData) ev.hangoutLink = `https://meet.google.com/${ev.conferenceData.conferenceId}`;
      events.set(ev.id, ev);
      notify(ev, 'invite', sendUpdates);
      return clone(ev);
    },
    async getEvent({ calendarId, eventId }) {
      maybeFail('getEvent', { calendarId, eventId });
      const ev = events.get(eventId) || findInstance(eventId);
      if (!ev) throw new GoogleError('not found', { status: 404, reason: 'notFound' });
      return clone(ev);
    },
    async patchEvent({ calendarId, eventId, patch, sendUpdates }) {
      maybeFail('patchEvent', { calendarId, eventId, patch, sendUpdates });
      if (events.has(eventId)) {
        const before = events.get(eventId);
        const ev = { ...clone(before), ...clone(patch) };
        events.set(eventId, ev);
        mailDiff(before, ev, sendUpdates);
        return clone(ev);
      }
      const inst = findInstance(eventId);
      if (!inst) throw new GoogleError('not found', { status: 404, reason: 'notFound' });
      const ev = { ...clone(inst), ...clone(patch) };
      exceptions.set(eventId, ev);
      mailDiff(inst, ev, sendUpdates);
      return clone(ev);
    },
    async listInstances({ calendarId, eventId, pageToken }) {
      maybeFail('listInstances', { calendarId, eventId, pageToken });
      const all = expand(events.get(eventId));
      // two pages, to prove paging works
      const half = Math.ceil(all.length / 2);
      return pageToken ? { items: all.slice(half) } : { items: all.slice(0, half), nextPageToken: all.length > half ? 'p2' : undefined };
    },
  };

  function mailDiff(before, after, sendUpdates) {
    const was = new Set((before.attendees || []).map((a) => a.email));
    const now = new Set((after.attendees || []).map((a) => a.email));
    if (after.status === 'cancelled' && before.status !== 'cancelled') return notify(after, 'cancelled', sendUpdates, before.attendees);
    notify(after, 'invite', sendUpdates, (after.attendees || []).filter((a) => !was.has(a.email)));
    notify(after, 'cancelled', sendUpdates, (before.attendees || []).filter((a) => !now.has(a.email)));
    if (patchMoved(before, after)) notify(after, 'update', sendUpdates, (after.attendees || []).filter((a) => was.has(a.email)));
  }
  const patchMoved = (a, b) => a.start?.dateTime !== b.start?.dateTime || a.recurrence?.[0] !== b.recurrence?.[0];

  const spaces = new Map(); // canonical name -> { name, config, members: Map }
  const meet = {
    async getSpace({ name }) {
      maybeFail('getSpace', { name });
      const canon = `spaces/sp-${name.replace('spaces/', '')}`;
      if (!spaces.has(canon)) spaces.set(canon, { name: canon, meetingUri: `https://meet.google.com/${name}`, config: { accessType: 'RESTRICTED' }, members: new Map() });
      const s = spaces.get(canon);
      return { name: s.name, meetingUri: s.meetingUri, config: clone(s.config) };
    },
    async patchSpace({ name, config, updateMask }) {
      maybeFail('patchSpace', { name, config, updateMask });
      const s = spaces.get(name);
      s.config = { ...s.config, ...config };
      return { name, config: clone(s.config) };
    },
    async createMember({ space, email, role }) {
      maybeFail('createMember', { space, email, role });
      if (!email.endsWith(`@${insideDomain}`)) throw new GoogleError('The caller does not have permission', { status: 403, reason: 'PERMISSION_DENIED' });
      const s = spaces.get(space);
      const name = `${space}/members/m${++meetSeq}`;
      s.members.set(name, { name, email, role });
      return { name, email, role };
    },
    async deleteMember({ name }) {
      maybeFail('deleteMember', { name });
      const space = name.split('/members/')[0];
      if (!spaces.get(space)?.members.delete(name)) throw new GoogleError('not found', { status: 404, reason: 'NOT_FOUND' });
      return {};
    },
  };

  return {
    calendar, meet, calls, mail, events, exceptions, spaces,
    failNext: (method, err) => (fails.has(method) ? fails.get(method).push(err) : fails.set(method, [err])),
    instances: (eventId) => expand(events.get(eventId)),
    // a team member edits one instance straight on the AISIN calendar (E36)
    teamEdit: (instanceId, patch) => exceptions.set(instanceId, { ...clone(findInstance(instanceId)), ...clone(patch) }),
  };
}
