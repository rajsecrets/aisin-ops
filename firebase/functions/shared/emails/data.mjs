// The data for every cohort email, built from facts (instants, zones, names, counts, paths) so every time a person
// reads is written in THEIR zone with the zone name (R14, LOGIC 3.3 rule 1), and, when their group meets in another
// zone, in the group's zone too: "Tue 1 Dec, 1:30 to 3:30 pm GMT (7:00 to 9:00 pm IST, your group's time)".
//
// A factory, so the same file runs in the functions bundle and in tests without an import path to shared/:
//   import * as time from '<path>/shared/time.js';
//   const mail = makeCohortMail(time);
//   const { name, data } = mail.build('cohort/nudge', { zone, firstName, cohortName, trackName, confirmDeadlineAt, confirmPath, testMode });
//   -> write { to, template: { name, data } } to `mail` through the T04 runner (dedupeKey, night rule, caps, test mode).
//
// Pure: no I/O, no clock unless `now` is left out (it only names the zone for the few emails without a time), no dates or cohort names in here. Callers read the cohort record and getSetting (maxMissed,
// sessionCount, feedback.windowHours, session.reminderMinutes, waitlist.replyHours ...) and pass the values in.
// A fact that a template needs and is missing throws, so a broken automation fails loudly instead of sending blanks.

import { templateName, aliasFacts } from './templates.mjs';
import { makeG3Builders } from './data-g3.mjs';

const DEFAULT_ORIGIN = 'https://aisafetyindia.org';
const FULL_DAY = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

export function makeCohortMail(time) {
  for (const f of ['formatTime', 'formatDateTime', 'zonedParts', 'zoneAbbr', 'localDate', 'isZone', 'toInstant']) {
    if (typeof time?.[f] !== 'function') throw new TypeError(`makeCohortMail needs shared/time.js (${f} missing)`);
  }
  const { formatTime, formatDateTime, zonedParts, zoneAbbr, localDate, isZone, toInstant } = time;

  // ---------- writing times ----------

  const zoneOk = (z, what) => {
    if (!isZone(z)) throw new RangeError(`${what}: not an IANA time zone: ${String(z)}`);
    return z;
  };
  // "Tue 1 Dec"
  const dateText = (at, zone) => formatDateTime(at, zone).split(', ')[0];
  // "7:00 to 9:00 pm IST", "11:30 am to 1:30 pm IST", "11:00 pm IST to 1:00 am IST" when the zone name changes
  const timeRange = (start, end, zone) => {
    const [h1, ap1, ...z1] = formatTime(start, zone).split(' ');
    const [h2, ap2, ...z2] = formatTime(end, zone).split(' ');
    const n1 = z1.join(' ');
    const n2 = z2.join(' ');
    if (n1 !== n2) return `${h1} ${ap1} ${n1} to ${h2} ${ap2} ${n2}`;
    return ap1 === ap2 ? `${h1} to ${h2} ${ap2} ${n2}` : `${h1} ${ap1} to ${h2} ${ap2} ${n2}`;
  };
  // "Tue 1 Dec, 7:00 to 9:00 pm IST"
  const rangeText = (start, end, zone) => `${dateText(start, zone)}, ${timeRange(start, end, zone)}`;
  // The person's reading, then the group's when the two differ (on another date the group's reading carries its date)
  const sessionWhen = (start, end, zone, groupZone) => {
    const mine = rangeText(start, end, zone);
    if (!groupZone || groupZone === zone) return mine;
    const sameDay = localDate(start, zone) === localDate(start, groupZone);
    const theirs = sameDay ? timeRange(start, end, groupZone) : rangeText(start, end, groupZone);
    return sameDay && theirs === timeRange(start, end, zone) ? mine : `${mine} (${theirs}, your group's time)`;
  };
  // "Tuesdays, 7:00 to 9:00 pm IST", plus the group's time when it differs
  const weeklyText = (start, end, zone, groupZone) => {
    const day = `${FULL_DAY[zonedParts(start, zone).weekday]}s`;
    const mine = `${day}, ${timeRange(start, end, zone)}`;
    if (!groupZone || groupZone === zone) return mine;
    const theirs = `${FULL_DAY[zonedParts(start, groupZone).weekday]}s, ${timeRange(start, end, groupZone)}`;
    return theirs === mine ? mine : `${mine} (${theirs}, your group's time)`;
  };
  // "1 hour", "30 minutes", "1 hour 30 minutes"
  const minutesText = (m) => {
    const h = Math.floor(m / 60);
    const r = m % 60;
    const hs = h ? `${h} hour${h === 1 ? '' : 's'}` : '';
    const ms = r ? `${r} minute${r === 1 ? '' : 's'}` : '';
    return [hs, ms].filter(Boolean).join(' ') || '0 minutes';
  };

  // ---------- facts ----------

  const need = (f, key) => {
    const v = f[key];
    if (v === undefined || v === null || v === '') throw new TypeError(`cohort email: ${key} is missing`);
    return v;
  };
  const at = (f, key) => toInstant(need(f, key));
  const count = (f, key) => {
    const v = need(f, key);
    if (!Number.isInteger(v) || v < 0) throw new TypeError(`cohort email: ${key} must be a whole number`);
    return v;
  };
  const text = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  // A link: a path on our site ("/account/confirm?offer=x") or a full https address (a Meet or Slack link). Anything
  // else (javascript:, http:, //host) is refused, so a bad record can not put a strange link in a mail.
  const urlOf = (f, origin, ...keys) => {
    for (const k of keys) {
      const v = f[k];
      if (v === undefined || v === null || v === '') continue;
      const s = String(v);
      if (s.startsWith('/') && !s.startsWith('//')) return origin + s;
      let u;
      try { u = new URL(s); } catch { throw new TypeError(`cohort email: ${k} is not a link`); }
      if (u.protocol !== 'https:') throw new TypeError(`cohort email: ${k} must be https`);
      return u.href;
    }
    return null;
  };
  const urlNeed = (f, origin, ...keys) => {
    const u = urlOf(f, origin, ...keys);
    if (!u) throw new TypeError(`cohort email: ${keys[0]} is missing`);
    return u;
  };
  const names = (list) => {
    const xs = (Array.isArray(list) ? list : [list]).map((x) => text(x, 60)).filter(Boolean);
    if (xs.length < 2) return xs[0] || '';
    return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
  };
  const sessionLabel = (f) => {
    const n = count(f, 'number');
    return `Session ${n}`;
  };
  // COPY-REVIEW 1.1: "Session 3" is a name and keeps its capital mid sentence; other labels go lower case
  const lower = (s) => (/^Sessions? \d/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  const endOf = (f, startKey = 'startAt') => at(f, startKey) + count(f, 'sessionMinutes') * 60000;
  const groupRows = (list, zone, origin, linkKey) => {
    if (!Array.isArray(list)) throw new TypeError('cohort email: a list of groups is missing');
    return list.map((g) => {
      const start = at(g, 'startAt');
      const end = start + count(g, 'sessionMinutes') * 60000;
      const gz = g.groupZone ? zoneOk(g.groupZone, 'groupZone') : null;
      const who = names(g.facilitators || []);
      return { name: text(need(g, 'name'), 80), when: sessionWhen(start, end, zone, gz), who, url: urlNeed(g, origin, linkKey, 'url') };
    });
  };

  // ---------- one builder per template ----------

  const B = {
    'cohort-accepted': (f, c) => {
      const deadline = at(f, 'confirmDeadlineAt');
      const home = f.homeZone ? zoneOk(f.homeZone, 'homeZone') : c.zone;
      return {
        confirm_by: formatDateTime(deadline, c.zone),
        action_url: urlNeed(f, c.origin, 'confirmPath', 'confirmUrl'),
        groups_on: f.publishAt ? dateText(toInstant(f.publishAt), c.zone) : '',
        // a cohort week starts Monday 00:00 home, so its first day is named in the home zone (clash X14)
        weeks_start: f.firstWeekStart ? dateText(toInstant(f.firstWeekStart), home) : '',
        zone_name: zoneAbbr(deadline, c.zone),
      };
    },
    'cohort-confirmed': (f, c) => ({
      groups_on: f.publishAt ? dateText(toInstant(f.publishAt), c.zone) : '',
      slack_url: urlOf(f, c.origin, 'slackUrl') || '',
      hours_url: urlNeed(f, c.origin, 'hoursPath', 'hoursUrl'),
      zone_name: zoneAbbr(f.publishAt ? toInstant(f.publishAt) : c.now, c.zone),
    }),
    'cohort-nudge': (f, c) => {
      const deadline = toInstant(f.confirmDeadlineAt ?? need(f, 'deadlineAt'));
      return { confirm_by: formatDateTime(deadline, c.zone), action_url: urlNeed(f, c.origin, 'confirmPath', 'confirmUrl'), zone_name: zoneAbbr(deadline, c.zone) };
    },
    'cohort-offer': (f, c) => {
      const exp = at(f, 'expiresAt');
      return { reply_by: formatDateTime(exp, c.zone), action_url: urlNeed(f, c.origin, 'confirmPath', 'confirmUrl'), zone_name: zoneAbbr(exp, c.zone) };
    },
    // E20a "Your group". One template for its three callers (G3): G7 groups.js and T22 send facts (groupName,
    // facilitators, firstStartAt, sessionMinutes, groupZone, groupPath); T19 notplaced.js sends `groupAnnounced` rows
    // (group_name, first_session_at as ISO, from_session, late_join) without facilitators, length or link. Facilitators,
    // the length and the late join line are optional; with no length the time is the start only; with no link it is
    // the group page (GROUP_PATH in groups.js).
    'cohort-group': (f, c) => {
      const start = toInstant(f.firstStartAt ?? need(f, 'first_session_at'));
      const minutes = f.sessionMinutes ?? null;
      const end = minutes === null ? null : start + count(f, 'sessionMinutes') * 60000;
      const gz = f.groupZone ? zoneOk(f.groupZone, 'groupZone') : null;
      const at1 = (z) => `${FULL_DAY[zonedParts(start, z).weekday]}s, ${formatTime(start, z)}`;
      const weekly = end !== null ? weeklyText(start, end, c.zone, gz) : !gz || gz === c.zone || at1(gz) === at1(c.zone) ? at1(c.zone) : `${at1(c.zone)} (${at1(gz)}, your group's time)`;
      const from = f.fromSession ?? f.from_session;
      const label = Number.isInteger(from) && from > 1 ? lower(sessionLabel({ number: from, intensive: f.intensive })) : '';
      return {
        group_name: text(f.groupName ?? need(f, 'group_name'), 80),
        facilitator: names(f.facilitators || []),
        weekly_time: weekly,
        // the subject: the person's own reading only (the body adds the group's time)
        weekly_short: end !== null ? weeklyText(start, end, c.zone, null) : at1(c.zone),
        first_session: end !== null ? sessionWhen(start, end, c.zone, gz) : formatDateTime(start, c.zone),
        from_line: label,
        action_url: urlOf(f, c.origin, 'groupPath', 'groupUrl', 'link') || `${c.origin}/account/group`,
        slack_url: urlOf(f, c.origin, 'slackUrl') || '',
        zone_name: zoneAbbr(start, c.zone),
      };
    },
    'cohort-not-placed': (f, c) => {
      const groups = groupRows(need(f, 'groups'), c.zone, c.origin, 'pickPath');
      if (!groups.length) throw new TypeError('cohort email: no group to choose from');
      const by = at(f, 'pickBy');
      return {
        groups,
        pick_by: formatDateTime(by, c.zone),
        action_url: urlNeed(f, c.origin, 'choosePath', 'chooseUrl'),
        hours_url: urlNeed(f, c.origin, 'hoursPath', 'hoursUrl'),
        zone_name: zoneAbbr(by, c.zone),
      };
    },
    'cohort-weekly': (f, c) => {
      const start = at(f, 'startAt');
      const end = endOf(f);
      const gz = f.groupZone ? zoneOk(f.groupZone, 'groupZone') : null;
      const w = count(f, 'windowHours');
      const closes = start + w * 3600000;
      // "until 1:00 am IST" for a short window (the deck's wording); with the date once it reaches the next day's daytime
      const formCloses = w >= 12 && localDate(closes, c.zone) !== localDate(start, c.zone) ? formatDateTime(closes, c.zone) : formatTime(closes, c.zone);
      const label = sessionLabel(f);
      const rc = Number.isInteger(f.readingsCount) && f.readingsCount > 0 ? f.readingsCount : 0;
      const rm = Number.isInteger(f.readingsMinutes) && f.readingsMinutes > 0 ? f.readingsMinutes : 0;
      const readings = rc ? `Read the ${rc} reading${rc === 1 ? '' : 's'}${rm ? `, about ${minutesText(rm)}` : ''}` : '';
      return {
        session_label: label,
        session_label_lower: lower(label),
        day_phrase: f.intensive ? 'tomorrow' : `on ${FULL_DAY[zonedParts(start, c.zone).weekday]}`,
        when: sessionWhen(start, end, c.zone, gz),
        when_short: formatDateTime(start, c.zone),
        group_name: text(need(f, 'groupName'), 80),
        facilitator: names(need(f, 'facilitators')),
        join_url: urlNeed(f, c.origin, 'joinUrl', 'joinPath'),
        readings_url: urlNeed(f, c.origin, 'readingsPath', 'readingsUrl'),
        readings_line: readings,
        doc_url: urlNeed(f, c.origin, 'docPath', 'docUrl'),
        window_hours: String(w),
        form_closes: formCloses,
        switch_url: urlOf(f, c.origin, 'switchPath', 'switchUrl') || '',
        zone_name: zoneAbbr(start, c.zone),
      };
    },
    'cohort-session-reminder': (f, c) => {
      const start = at(f, 'startAt');
      const gz = f.groupZone ? zoneOk(f.groupZone, 'groupZone') : null;
      return {
        session_label: sessionLabel(f),
        starts_at: formatTime(start, c.zone),
        starts_in: minutesText(count(f, 'minutesBefore')),
        when: sessionWhen(start, endOf(f), c.zone, gz),
        group_name: text(need(f, 'groupName'), 80),
        join_url: urlNeed(f, c.origin, 'joinUrl', 'joinPath'),
        zone_name: zoneAbbr(start, c.zone),
      };
    },
    'cohort-feedback-reminder': (f, c) => {
      const closes = at(f, 'startAt') + count(f, 'windowHours') * 3600000;
      return {
        session_label_lower: lower(sessionLabel(f)),
        closes_at: formatDateTime(closes, c.zone),
        facilitator: names(f.facilitators || []),
        action_url: urlNeed(f, c.origin, 'formPath', 'formUrl'),
        zone_name: zoneAbbr(closes, c.zone),
      };
    },
    'cohort-missed': (f, c) => {
      // misses counts this one (judged now, provisional) plus the final ones; total = sessions held for them
      const misses = count(f, 'misses');
      const max = count(f, 'maxMissed');
      const total = count(f, 'sessionsForThem');
      const left = max - misses;
      const makeups = Array.isArray(f.makeups) && f.makeups.length ? groupRows(f.makeups, c.zone, c.origin, 'path') : [];
      const finalAt = makeups.length ? at(f, 'markFinalAt') : null;
      return {
        session_label_lower: lower(sessionLabel(f)),
        count_line: `You have missed ${misses} of ${total} session${total === 1 ? '' : 's'} so far.${left > 0 ? ` You can miss ${left} more and still get the certificate.` : ''}`,
        at_risk: left === 0,
        out_of_reach: left < 0,
        makeups,
        final_by: finalAt === null ? '' : formatDateTime(finalAt, c.zone),
        facilitator: names(f.facilitators || []),
        claim_url: urlNeed(f, c.origin, 'claimPath', 'claimUrl'),
        zone_name: zoneAbbr(finalAt ?? c.now, c.zone),
      };
    },
    'cohort-removed': (f, c) => ({
      missed: String(count(f, 'misses')),
      total: String(count(f, 'sessionsForThem')),
      next_cohort: text(f.nextCohortName, 80) || 'the next cohort',
      next_url: urlOf(f, c.origin, 'nextPath', 'nextUrl') || '',
      reapply_url: urlNeed(f, c.origin, 'reapplyPath', 'reapplyUrl'),
    }),
    'cohort-reflection': (f, c) => {
      const closes = at(f, 'closesAt');
      return { closes_at: formatDateTime(closes, c.zone), action_url: urlNeed(f, c.origin, 'reflectionPath', 'reflectionUrl'), zone_name: zoneAbbr(closes, c.zone) };
    },
    'cohort-reflection-reopen': (f, c) => {
      const until = at(f, 'reopenedUntil');
      return { open_until: formatDateTime(until, c.zone), action_url: urlNeed(f, c.origin, 'reflectionPath', 'reflectionUrl'), zone_name: zoneAbbr(until, c.zone) };
    },
    'cohort-certificate': (f, c) => ({
      certificate_url: urlNeed(f, c.origin, 'certificatePath', 'certificateUrl'),
      alumni_url: urlOf(f, c.origin, 'alumniUrl') || '',
      facilitate_url: urlOf(f, c.origin, 'facilitatePath', 'facilitateUrl') || '',
    }),
    'cohort-did-not-complete': (f, c) => {
      const total = count(f, 'sessionsForThem');
      return {
        attended: String(count(f, 'attended')),
        total: String(total),
        needed: String(Math.max(0, total - count(f, 'maxMissed'))),
        next_cohort: text(f.nextCohortName, 80) || 'the next cohort',
        next_url: urlOf(f, c.origin, 'nextPath', 'nextUrl') || '',
        // COPY-REVIEW 4: a button when there is no next cohort, as in the removed email
        reapply_url: urlOf(f, c.origin, 'reapplyPath', 'reapplyUrl') || `${c.origin}/apply`,
      };
    },
  };
  B['cohort-last-call'] = B['cohort-nudge'];
  B['cohort-offer-reminder'] = B['cohort-offer'];
  // G3 additions: facilitator emails, R10 short notices, decisions (data-g3.mjs)
  Object.assign(B, makeG3Builders({ at, need, count, text, urlOf, urlNeed, names, sessionLabel, lower, sessionWhen, rangeText, weeklyText, timeRange, dateText, minutesText, formatDateTime, formatTime, zoneAbbr, zoneOk, localDate, zonedParts, toInstant, FULL_DAY, groupRows }));

  // { name, data } for one email. facts: zone (the recipient's, required), firstName, cohortName, trackName,
  // testMode, origin (https, default the site), now (for the zone name when the email has no time of its own), and the
  // facts of that template (README in INTEGRATION-T22.md).
  function build(nameOrAlias, given = {}) {
    const name = templateName(nameOrAlias);
    // an alias may imply a fact (decision-facilitator-* is role facilitator); the caller's own facts win
    const facts = { ...aliasFacts(nameOrAlias) };
    for (const [k, v] of Object.entries(given)) if (v !== undefined) facts[k] = v;
    const zone = zoneOk(facts.zone, 'zone');
    const origin = String(facts.origin || DEFAULT_ORIGIN).replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new TypeError('cohort email: origin must be https://host');
    const now = facts.now === undefined ? Date.now() : toInstant(facts.now);
    const ctx = { zone, origin, now };
    const first = text(facts.firstName, 60);
    const data = {
      first_name: first,
      name_comma: first ? `, ${first}` : '',
      cohort: text(need(facts, 'cohortName'), 80),
      track: text(need(facts, 'trackName'), 80),
      test: facts.testMode === true,
      ...B[name](facts, ctx),
    };
    return { name, data };
  }

  return { build, sessionWhen, rangeText, weeklyText, minutesText };
}
