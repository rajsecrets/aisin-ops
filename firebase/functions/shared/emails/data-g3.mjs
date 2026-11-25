// G3 additions to data.mjs: the builders of the facilitator emails, the R10 short notices and the decision emails.
// Same contract as data.mjs: facts in (instants, zones, names, counts, paths), finished strings out, every time
// written in the recipient's zone with the zone name (R14), and the group's zone too when it differs. A missing fact
// that a template needs throws. Pure: no I/O, no clock (data.mjs passes `now`).
//
// makeG3Builders(h) takes the helpers data.mjs makes from shared/time.js and returns { '<template>': (facts, ctx) => data }.

// The marks a correction can set (attendance.js MARK), in plain words
const MARK_WORD = {
  Attended: 'present',
  AttendedElsewhere: 'present, in another group',
  Missed: 'missed',
  NotHeldForThem: 'not held for you, so it counts against no one',
};
// The result of a check-in (checkin.js), in plain words
const RESULT_WORD = { Held: 'held', PresumedHeld: 'held', NotHeld: 'not held', Moved: 'moved' };

export function makeG3Builders(h) {
  const { at, need, count, text, urlOf, urlNeed, names, sessionLabel, lower, sessionWhen, weeklyText, dateText, minutesText, formatDateTime, formatTime, zoneAbbr, zoneOk, localDate, zonedParts, toInstant, FULL_DAY } = h;

  const groupZoneOf = (f) => (f.groupZone ? zoneOk(f.groupZone, 'groupZone') : null);
  // One session: its label, and its time in the recipient's zone ("Tue 1 Dec, 7:00 to 9:00 pm IST", plus the group's)
  const sess = (f, c, startKey = 'startAt') => {
    const start = at(f, startKey);
    const gz = groupZoneOf(f);
    const label = sessionLabel(f);
    const when = f.sessionMinutes === undefined ? formatDateTime(start, c.zone) : sessionWhen(start, start + count(f, 'sessionMinutes') * 60000, c.zone, gz);
    return { start, gz, label, when, when_short: formatDateTime(start, c.zone), zone_name: zoneAbbr(start, c.zone) };
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const opt = (f, c, key, fmt = (x) => formatDateTime(x, c.zone)) => (f[key] === undefined || f[key] === null || f[key] === '' ? '' : fmt(toInstant(f[key])));
  const asFacilitator = (f) => f.role === 'facilitator';
  const missedLine = (f) => {
    if (![f.misses, f.sessionsForThem, f.maxMissed].every(Number.isInteger)) return '';
    const left = f.maxMissed - f.misses;
    return `You have missed ${f.misses} of ${plural(f.sessionsForThem, 'session')} so far.${left > 0 ? ` You can miss ${left} more and still get the certificate.` : ''}`;
  };
  const avg = (f, key) => {
    const raw = need(f, key);
    const v = typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10) throw new TypeError(`cohort email: ${key} must be a number from 0 to 10`);
    return String(Math.round(v * 10) / 10);
  };
  const comments = (list) => (Array.isArray(list) ? list.map((x) => text(x, 400)).filter(Boolean).slice(0, 8) : []);
  const andList = (xs) => (xs.length < 2 ? String(xs[0]) : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  // "your request to change track", "your note that you were on the call for week 2" (R10 declined, E40 asked)
  const requestLine = (f) => {
    const kind = need(f, 'kind');
    const label = Number.isInteger(f.number) ? lower(sessionLabel(f)) : '';
    const line = {
      switch: 'your request to switch groups',
      permanentSwitch: 'your request to switch groups',
      oneWeekSwitch: 'your request to join another group for one week',
      trackChange: 'your request to change track',
      nextCohort: 'your request to move to the next cohort',
      claim: label ? `your note that you were on the call for ${label}` : 'your note that you were on the call',
      move: label ? `the request to move ${label}` : 'the request to move a session',
    }[kind];
    if (!line) throw new TypeError(`cohort email: unknown request kind ${String(kind)}`);
    return line;
  };
  // "until 1:00 am IST" for a short window; with the date once it reaches the next day's daytime (as cohort-weekly)
  const formCloses = (start, w, zone) => {
    const closes = start + w * 3600000;
    return w >= 12 && localDate(closes, zone) !== localDate(start, zone) ? formatDateTime(closes, zone) : formatTime(closes, zone);
  };

  return {
    'cohort-facilitator-welcome': (f, c) => ({
      action_url: urlNeed(f, c.origin, 'accountPath', 'accountUrl', 'detailsPath'),
      groups_on: f.publishAt ? dateText(toInstant(f.publishAt), c.zone) : '',
      slack_url: urlOf(f, c.origin, 'slackUrl') || '',
      zone_name: zoneAbbr(f.publishAt ? toInstant(f.publishAt) : c.now, c.zone),
    }),

    'cohort-facilitator-groups': (f, c) => {
      const list = need(f, 'groups');
      if (!Array.isArray(list) || !list.length) throw new TypeError('cohort email: no group to tell the facilitator about');
      const groups = list.map((g) => {
        const start = at(g, 'startAt');
        const end = start + count(g, 'sessionMinutes') * 60000;
        const gz = groupZoneOf(g);
        const co = names(g.coFacilitators || []);
        const who = [co ? `${co} (co-facilitator)` : '', Number.isInteger(g.members) ? plural(g.members, 'member') : ''].filter(Boolean).join(' and ');
        return { name: text(need(g, 'name'), 80), when: `${weeklyText(start, end, c.zone, gz)}, from ${dateText(start, c.zone)}`, who, url: urlNeed(g, c.origin, 'path', 'groupPath', 'url') };
      });
      return {
        groups_line: groups.length === 1 ? 'Your group is set' : `Your ${groups.length} groups are set`,
        groups,
        action_url: urlNeed(f, c.origin, 'dashboardPath', 'dashboardUrl'),
        zone_name: zoneAbbr(at(list[0], 'startAt'), c.zone),
      };
    },

    'cohort-facilitator-weekly': (f, c) => {
      const s = sess(f, c);
      count(f, 'sessionMinutes');
      const w = count(f, 'windowHours');
      const people = [];
      if (Number.isInteger(f.members)) people.push(`${plural(f.members, 'member')}${Number.isInteger(f.visitors) && f.visitors > 0 ? ` and ${plural(f.visitors, 'visitor')}` : ''} expected.`);
      const co = names(f.coFacilitators || []);
      if (co) people.push(`You lead with ${co}.`);
      return {
        session_label: s.label,
        session_label_lower: lower(s.label),
        day_phrase: f.intensive ? 'tomorrow' : `on ${FULL_DAY[zonedParts(s.start, c.zone).weekday]}`,
        when: s.when,
        when_short: s.when_short,
        group_name: text(need(f, 'groupName'), 80),
        people_line: people.join(' '),
        doc_url: urlNeed(f, c.origin, 'docPath', 'docUrl'),
        readings_url: urlOf(f, c.origin, 'readingsPath', 'readingsUrl') || '',
        join_url: urlNeed(f, c.origin, 'joinUrl', 'joinPath'),
        checkin_url: urlNeed(f, c.origin, 'checkinPath', 'checkinUrl'),
        window_hours: String(w),
        form_closes: formCloses(s.start, w, c.zone),
        substitute_url: urlOf(f, c.origin, 'substitutePath', 'substituteUrl') || '',
        zone_name: s.zone_name,
      };
    },

    'cohort-facilitator-new-member': (f, c) => {
      const from = count(f, 'fromSession');
      const s = sess({ ...f, number: from || 1 }, c, 'firstStartAt');
      return {
        member: text(need(f, 'memberName'), 60),
        group_name: text(need(f, 'groupName'), 80),
        from_line: from <= 1 ? `the first session, ${s.when}` : `${lower(s.label)}, ${s.when}`,
        action_url: urlNeed(f, c.origin, 'groupPath', 'groupUrl'),
        zone_name: s.zone_name,
      };
    },

    'cohort-checkin-ask': (f, c) => {
      const s = sess(f, c);
      return {
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        action_url: urlNeed(f, c.origin, 'checkinPath', 'checkinUrl'),
        change_until: opt(f, c, 'changeUntil'),
        zone_name: s.zone_name,
      };
    },

    'cohort-checkin-reminder': (f, c) => {
      const s = sess(f, c);
      return {
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        action_url: urlNeed(f, c.origin, 'checkinPath', 'checkinUrl'),
        closes_at: opt(f, c, 'closesAt'),
        zone_name: s.zone_name,
      };
    },

    'cohort-checkin-decided': (f, c) => {
      const s = sess(f, c);
      const word = RESULT_WORD[need(f, 'result')];
      if (!word) throw new TypeError(`cohort email: unknown check-in result ${String(f.result)}`);
      return {
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        result_word: word,
        note: text(f.note, 300),
        action_url: urlNeed(f, c.origin, 'checkinPath', 'checkinUrl', 'sessionPath'),
        zone_name: s.zone_name,
      };
    },

    'cohort-pick-new-date': (f, c) => {
      const s = sess(f, c);
      return {
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        pick_by: formatDateTime(at(f, 'newDateDueAt'), c.zone),
        action_url: urlNeed(f, c.origin, 'pickPath', 'pickUrl', 'checkinPath'),
        zone_name: s.zone_name,
      };
    },

    // E53, R12. Facts as G12 digest.js emailFacts sends them (sessionNumbers, weeksLabel, valueAvg and runAvg as text,
    // prepLine, worked, better, other, minAnswers, actionPath) or as numbers (weeks, prepMinutes, digestPath).
    // No names ever reach this email; answers below digest.minAnswers are refused, so a digest is never sent small
    'cohort-feedback-digest': (f, c) => {
      const weeks = f.weeks ?? need(f, 'sessionNumbers');
      if (!Array.isArray(weeks) || !weeks.length || !weeks.every((n) => Number.isInteger(n) && n > 0)) throw new TypeError('cohort email: weeks must list session numbers');
      const answers = count(f, 'answers');
      const min = count(f, 'minAnswers');
      if (answers < min) throw new RangeError(`cohort email: a digest needs at least ${min} answers`);
      // always from the numbers (COPY-REVIEW 1.1: "Sessions 3 and 4", never a caller's "Weeks" label)
      const label = `Session${weeks.length > 1 ? 's' : ''} ${andList([...weeks].sort((a, b) => a - b))}`;
      const prep = typeof f.prepMinutes === 'number' && f.prepMinutes > 0 ? `About ${minutesText(Math.round(f.prepMinutes))} on average` : text(f.prepLine, 120);
      return {
        group_name: text(need(f, 'groupName'), 80),
        weeks_label: label,
        weeks_label_lower: lower(label),
        answers: String(answers),
        value_avg: avg(f, 'valueAvg'),
        run_avg: avg(f, 'runAvg'),
        prep_line: prep,
        worked: comments(f.worked),
        better: comments(f.better),
        other: comments(f.other),
        action_url: urlNeed(f, c.origin, 'digestPath', 'digestUrl', 'actionPath'),
        min_answers: String(min),
      };
    },

    // R16: one request may cover several sessions, each with its own answer link
    'cohort-substitute-request': (f, c) => {
      const list = need(f, 'sessions');
      if (!Array.isArray(list) || !list.length) throw new TypeError('cohort email: no session to cover');
      const answer = urlNeed(f, c.origin, 'answerPath', 'answerUrl');
      const sessions = list.map((x) => {
        const s = sess({ sessionMinutes: f.sessionMinutes, groupZone: f.groupZone, intensive: f.intensive, ...x }, c);
        return { name: s.label, when: s.when, who: '', url: urlOf(x, c.origin, 'path', 'answerPath') || answer };
      });
      const group = text(need(f, 'groupName'), 80);
      const alone = f.alone === true;
      const first = dateText(at(list[0], 'startAt'), c.zone);
      return {
        ask_line: alone ? `Can you lead ${group} alone on ${first}?` : list.length === 1 ? `Can you lead ${group} on ${first}?` : `Can you lead ${group} for ${list.length} sessions?`,
        headline: alone ? 'Can you lead alone' : 'Can you step in',
        requester: text(need(f, 'requesterName'), 60),
        group_name: group,
        sessions_word: list.length === 1 ? 'session' : 'sessions',
        alone,
        sessions,
        answer_by: opt(f, c, 'answerBy'),
        action_url: answer,
        zone_name: zoneAbbr(at(list[0], 'startAt'), c.zone),
      };
    },

    'cohort-substitute-added': (f, c) => {
      const s = sess(f, c);
      return {
        session_label_lower: lower(s.label),
        substitute: text(need(f, 'substituteName'), 60),
        facilitator: names(f.facilitators || []),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        when_short: s.when_short,
        zone_name: s.zone_name,
      };
    },

    'cohort-claim-ask': (f, c) => {
      const s = sess(f, c);
      return {
        member: text(need(f, 'memberName'), 60),
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        action_url: urlNeed(f, c.origin, 'claimPath', 'claimUrl'),
        answer_by: formatDateTime(at(f, 'answerBy'), c.zone),
        zone_name: s.zone_name,
      };
    },

    'cohort-session-moved': (f, c) => {
      const s = sess(f, c);
      const was = f.fromStartAt === undefined || f.fromStartAt === null ? '' : sess(f, c, 'fromStartAt').when;
      return {
        session_label: s.label,
        session_label_lower: lower(s.label),
        new_date: f.newDate === true,
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        when_short: s.when_short,
        was,
        action_url: urlNeed(f, c.origin, 'groupPath', 'groupUrl'),
        switch_url: urlOf(f, c.origin, 'switchPath', 'switchUrl') || '',
        zone_name: s.zone_name,
      };
    },

    'cohort-not-held': (f, c) => {
      const s = sess(f, c);
      return { session_label: s.label, group_name: text(need(f, 'groupName'), 80), when: s.when, facilitator: names(f.facilitators || []), action_url: urlNeed(f, c.origin, 'groupPath', 'groupUrl'), zone_name: s.zone_name };
    },

    'cohort-session-cancelled': (f, c) => {
      const kind = need(f, 'kind');
      if (kind !== 'skipped' && kind !== 'dropped') throw new TypeError('cohort email: kind must be skipped or dropped');
      const s = sess(f, c);
      const newWhen = kind === 'skipped' && f.newStartAt !== undefined && f.newStartAt !== null ? sess(f, c, 'newStartAt').when : '';
      return { session_label: s.label, group_name: text(need(f, 'groupName'), 80), when: s.when, when_short: s.when_short, skipped: kind === 'skipped', new_when: newWhen, zone_name: s.zone_name };
    },

    'cohort-mark-corrected': (f, c) => {
      const s = sess(f, c);
      const word = MARK_WORD[need(f, 'to')];
      if (!word) throw new TypeError(`cohort email: a correction cannot set ${String(f.to)}`);
      return {
        session_label_lower: lower(s.label),
        when: s.when,
        mark_word: word,
        reason: text(f.reason, 200),
        count_line: missedLine(f),
        course_url: urlNeed(f, c.origin, 'coursePath', 'courseUrl'),
        zone_name: s.zone_name,
      };
    },

    'cohort-missed-correction': (f, c) => {
      const s = sess(f, c);
      return { session_label: s.label, when: s.when, course_url: urlOf(f, c.origin, 'coursePath', 'courseUrl') || '', zone_name: s.zone_name };
    },

    'cohort-request-declined': (f, c) => ({ request_line: requestLine(f), note: text(f.note, 300), requests_url: urlOf(f, c.origin, 'requestsPath', 'requestsUrl') || '' }),

    // ---------- for T26 (requests.js) ----------

    'cohort-switch-asked': (f) => {
      if (!['switch', 'permanentSwitch', 'trackChange', 'nextCohort'].includes(f.kind)) throw new TypeError('cohort email: kind must be switch, trackChange or nextCohort');
      return { request_line: requestLine(f) };
    },

    'cohort-switch-week-booked': (f, c) => {
      const s = sess(f, c);
      count(f, 'sessionMinutes');
      return {
        group_name: text(need(f, 'groupName'), 80),
        own_group: text(f.ownGroupName, 80) || 'your own group',
        session_label_lower: lower(s.label),
        when: s.when,
        when_short: s.when_short,
        join_url: urlNeed(f, c.origin, 'joinUrl', 'joinPath'),
        doc_url: urlNeed(f, c.origin, 'docPath', 'docUrl'),
        form_closes: formatDateTime(s.start + count(f, 'windowHours') * 3600000, c.zone),
        requests_url: urlOf(f, c.origin, 'requestsPath', 'requestsUrl') || '',
        zone_name: s.zone_name,
      };
    },

    'cohort-switch-week-cancelled': (f, c) => {
      const s = sess(f, c);
      return { session_label: s.label, session_label_lower: lower(s.label), own_group: text(f.ownGroupName, 80) || 'your own group', when: s.when, zone_name: s.zone_name };
    },

    // E41, E42: weekly time and the first session they have not had (5.5), in their zone and the group's
    'cohort-switch-done': (f, c) => {
      const start = at(f, 'firstStartAt');
      const end = start + count(f, 'sessionMinutes') * 60000;
      const gz = groupZoneOf(f);
      const who = names(f.facilitators || []);
      const word = 'Session';
      const lost = Array.isArray(f.notHeldForThem) ? [...new Set(f.notHeldForThem.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b) : [];
      const lostLine = lost.length
        ? `${word}${lost.length > 1 ? 's' : ''} ${andList(lost)} ${lost.length > 1 ? 'fall' : 'falls'} between the two groups for you, so ${lost.length > 1 ? 'they do' : 'it does'} not count against you.`
        : '';
      return {
        track_change: f.trackChange === true,
        group_name: text(need(f, 'groupName'), 80),
        facilitator: who,
        weekly_time: weeklyText(start, end, c.zone, gz),
        weekly_short: weeklyText(start, end, c.zone, null),
        first_session: `${Number.isInteger(f.fromSession) && f.fromSession > 0 ? `Session ${f.fromSession}, ` : ''}${sessionWhen(start, end, c.zone, gz)}`,
        not_held_line: lostLine,
        slack_url: urlOf(f, c.origin, 'slackUrl') || '',
        action_url: urlNeed(f, c.origin, 'groupPath', 'groupUrl'),
        zone_name: zoneAbbr(start, c.zone),
      };
    },

    // E39 (visiting, away: oneWeek) and E41 (joining, leaving): what changes for the facilitator's group
    'cohort-facilitator-member-change': (f, c) => {
      const dir = need(f, 'direction');
      const s = sess(f, c);
      const member = text(need(f, 'memberName'), 60);
      const group = text(need(f, 'groupName'), 80);
      const other = text(f.otherGroupName, 80);
      const label = lower(s.label);
      const from = other ? ` from ${other}` : ' from another group';
      const to = other ? ` to ${other}` : ' to another group';
      const one = {
        visiting: [`${member} visits for ${label}`, `${member} joins ${group}${from} for ${label} only, ${s.when}.`, 'They get a visitor row in the session doc. Their feedback form marks them present.'],
        away: [`${member} is away for ${label}`, `${member} joins another group${other ? `, ${other},` : ''} for ${label} only, ${s.when}, and is back after that.`, 'It does not count against them: the other group’s form marks them present.'],
        joining: [`${member} joins ${group}`, `${member} moves into ${group}${from}, starting with ${label}, ${s.when}.`, 'They get the calendar invites and a row in the session docs from then on.'],
        leaving: [`${member} leaves ${group}`, `${member} moves${to} after ${label}, ${s.when}.`, 'Their row stays in the earlier session docs.'],
      }[dir];
      if (!one) throw new TypeError('cohort email: direction must be visiting, away, joining or leaving');
      if (f.oneWeek === true && (dir === 'joining' || dir === 'leaving')) throw new TypeError('cohort email: a one-week switch is visiting or away');
      return {
        headline: one[0],
        group_name: group,
        line: one[1],
        note_line: one[2],
        action_url: urlOf(f, c.origin, 'groupPath', 'groupUrl') || '',
        zone_name: s.zone_name,
      };
    },

    'cohort-next-cohort-kept': (f, c) => ({
      next_cohort: text(need(f, 'nextCohortName'), 80),
      next_url: urlOf(f, c.origin, 'nextPath', 'nextUrl') || '',
    }),

    // E31b: excused from a move they are not free for; same-session groups of their track offered (5.5)
    'cohort-make-up-offer': (f, c) => {
      const s = sess(f, c);
      const makeups = Array.isArray(f.makeups) && f.makeups.length ? h.groupRows(f.makeups, c.zone, c.origin, 'path') : [];
      return {
        session_label: s.label,
        session_label_lower: lower(s.label),
        group_name: text(need(f, 'groupName'), 80),
        when: s.when,
        makeups,
        action_url: urlNeed(f, c.origin, 'choosePath', 'chooseUrl', 'link'),
        zone_name: s.zone_name,
      };
    },

    'cohort-substitute-lost': (f, c) => {
      const s = sess(f, c);
      return { session_label_lower: lower(s.label), group_name: text(need(f, 'groupName'), 80), when: s.when, zone_name: s.zone_name };
    },

    'cohort-visit-lapsed': (f, c) => {
      const s = sess(f, c);
      return {
        moved: f.moved === true,
        host_group: text(need(f, 'hostGroupName'), 80),
        when: s.when,
        session_label_lower: lower(s.label),
        action_url: urlNeed(f, c.origin, 'switchPath', 'switchUrl'),
        zone_name: s.zone_name,
      };
    },

    'cohort-waitlist-closed': (f, c) => ({
      next_cohort: text(f.nextCohortName, 80) || 'the next cohort',
      next_url: urlOf(f, c.origin, 'nextPath', 'nextUrl', 'nextCohortLink') || '',
    }),

    'cohort-offer-withdrawn': () => ({}),

    // G21 "Email selected" (admin-actions.js, key teamNote): the team's subject and plain text body. Blank lines split
    // paragraphs; the text is escaped by the template and never linked. En and em dashes become plain words (house rule).
    'cohort-team-note': (f) => {
      const plain = (s) => String(s ?? '').replace(/\s*[\u2014\u2013]\s*/g, (m) => (/\s/.test(m) ? ', ' : ' to '));
      const subject = text(plain(need(f, 'subject')), 120);
      if (subject.length < 3) throw new TypeError('cohort email: subject is too short');
      const body = plain(need(f, 'body')).slice(0, 4000);
      const lines = [];
      for (const para of body.split(/\n\s*\n/)) {
        const ls = para.split('\n').map((x) => text(x, 1000)).filter(Boolean);
        ls.forEach((line, i) => lines.push({ line, gap: lines.length > 0 && i === 0, top: lines.length === 0 ? '20' : i === 0 ? '16' : '4' }));
      }
      if (!lines.length) throw new TypeError('cohort email: body is missing');
      if (lines.length > 80) lines.length = 80;
      const first = lines[0].line;
      return { subject_line: subject, preview_line: first.length > 90 ? `${first.slice(0, 87).replace(/\s+\S*$/, '')}...` : first, lines };
    },

    'cohort-more-hours': (f, c) => ({ action_url: urlNeed(f, c.origin, 'hoursPath', 'hoursUrl', 'link') }),

    'cohort-decision-waitlisted': (f, c) => {
      const fac = asFacilitator(f);
      const last = !fac && f.lastOfferAt !== undefined && f.lastOfferAt !== null ? toInstant(f.lastOfferAt) : null;
      return {
        facilitator: fac,
        last_offer_by: last === null ? '' : formatDateTime(last, c.zone),
        reply_window: !fac && Number.isInteger(f.replyHours) && f.replyHours > 0 ? minutesText(f.replyHours * 60) : '',
        zone_name: zoneAbbr(last ?? c.now, c.zone),
      };
    },

    'cohort-decision-rejected': (f, c) => ({
      facilitator: asFacilitator(f),
      next_cohort: text(f.nextCohortName, 80) || 'a later cohort',
      reading_url: urlOf(f, c.origin, 'readingPath', 'readingUrl') || '',
      events_url: urlOf(f, c.origin, 'eventsPath', 'eventsUrl') || '',
    }),

    'cohort-decision-interview': (f, c) => {
      const by = f.bookBy === undefined || f.bookBy === null ? null : toInstant(f.bookBy);
      return {
        facilitator: asFacilitator(f),
        call_line: Number.isInteger(f.callMinutes) && f.callMinutes > 0 ? `a short call of ${minutesText(f.callMinutes)}` : 'a short call',
        book_by: by === null ? '' : formatDateTime(by, c.zone),
        action_url: urlNeed(f, c.origin, 'bookingUrl', 'bookingPath', 'action_url'),
        zone_name: zoneAbbr(by ?? c.now, c.zone),
      };
    },
  };
}
