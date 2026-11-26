# AISIN Ops

**The operations app for founders who run cohorts, fellowships, courses and hackathons.**

One place for the whole programme: applications, reviews, decisions, groups, classes, live slides, docs, forms, email and calendar. Built by AI Safety India to run its own cohorts, and opened up so any small team can run programmes like a large one.

![AISIN Ops](media/poster.png)

---

## The problem

A founder running a cohort of 200 people uses a dozen tools: a form builder, a spreadsheet for scores, an email tool, a slide tool, a calendar, a chat app, a doc for notes. Nothing knows about anything else. Every week is copy and paste, and something always slips: a letter not sent, a reviewer not reminded, a class invite with the wrong time.

## What AISIN Ops does

![Many tools, one app](media/tools.png)

| Without | With AISIN Ops |
|---|---|
| A dozen tools that do not talk to each other | One app: Admin, Suite and member pages share one record of every person |
| You find out what needs you by checking everything | **Today** tells you what needs you, and nothing else |
| Scores in a spreadsheet, decisions by hand | Reviewers score in the app; decisions count against the seats per track; letters go in one click |
| Emails written and sent one by one | Automated emails from one named sender, with quiet hours and daily limits |
| Class times retyped into calendars | Calendar invites with a Meet link, in each person's own time zone |
| Slides that cannot ask the room anything | Live slides with polls and quizzes, built for 500 people answering at once |
| Changing a rule means changing code | **Settings, not code**: a setup assistant sets your brand, programmes and who signs the emails |

![The cohort lifecycle](media/diagrams/01-cohort-lifecycle.png)

## A founder's week

![A founder's week, before and after](media/diagrams/02-founder-week.png)

## See it

**Today**: what needs you, and nothing else

![Today](media/01-today.png)

| | |
|---|---|
| **Applications**: read, score and compare in one list ![Applications](media/02-applications.png) | **Decisions**: seats per track, one click letters ![Decisions](media/03-decisions.png) |
| **Calendar**: the whole day, every class, Meet built in ![Calendar](media/04-calendar.png) | **Settings**: tiles with a live preview of what people get ![Settings](media/05-settings.png) |
| **People**: every participant, faces first ![People](media/06-people.png) | **Slides**: live polls and quizzes for the room ![Slides](media/07-slides.png) |
| **Forms**: applications, RSVPs and feedback ![Forms](media/08-forms.png) | **Docs**: class notes written together ![Docs](media/09-docs.png) |

### In motion

![A tour of the sidebar](media/a-sidebar-tour.gif)

![Settings with a live preview](media/b-settings-tiles.gif)

![Click a slot to plan a class](media/c-calendar-slot.gif)

## Built for the phone, too

![Built for the phone, too](media/phone/phone-row.png)

Not a squeezed desktop. Every screen is drawn for a thumb, the way the best phone apps work: four tabs, a floating glass tab bar, sheets that rise from the bottom, swipe and long press.

| What a founder does on the go | How the phone handles it |
|---|---|
| Check what needs them between meetings | **Home** is a lock screen: the live class with a countdown and Check in, then a stack of cards to swipe away or act on |
| Run a class from the room | **Check in from the live strip**: swipe it up, tap faces as people arrive, check in. Works with no signal and sends later |
| Read applications on a train | **The ladder**: tap a line to keep it as your reason, place each person next to the people you already placed. Saved on the phone until the signal returns |
| Get a room to sign up | **Show it in the room**: one big code anyone can scan, with a live count |
| Keep a hackathon on track | **One big task**: what to do next, everything else one line |

<p>
<img src="media/phone/g1-swipe.gif" width="230" alt="Swipe the Needs you cards">
<img src="media/phone/g2-glass-bar.gif" width="230" alt="The floating glass tab bar shrinks as you scroll">
<img src="media/phone/g3-now-sheet.gif" width="230" alt="Check in from the live strip">
<img src="media/phone/g4-ladder.gif" width="230" alt="The reading ladder">
</p>

| | | |
|---|---|---|
| ![Home](media/phone/p01-home.png) | ![Cohort](media/phone/p02-cohort.png) | ![Reading](media/phone/p03-reading.png) |
| ![Hackathon](media/phone/p04-hackathon.png) | ![Calendar](media/phone/p05-calendar.png) | ![Settings](media/phone/p06-settings.png) |

### For participants

Each participant gets their own calm portal: what to do before the next class, their group, and exactly how close they are to their certificate.

| | | |
|---|---|---|
| ![Today](media/phone/p09-member-today.png) | ![Group](media/phone/p10-member-group.png) | ![Me](media/phone/p08-member-me.png) |

## Who uses it

![Roles](media/diagrams/04-roles.png)

Every person sees only their own work. Roles and powers are checked on the server, not just hidden in the page.

| Person | What they do |
|---|---|
| Owner and admins | Set up programmes, decide, see everything |
| Operators | Run one cohort with the powers they are given |
| Reviewers | Score applications |
| Facilitators | Run classes with slides and docs |
| Participants | Join classes, answer, give feedback, meet the community |
| Applicants and guests | Apply, book a time, join a live room |

## How it is built

![Architecture](media/diagrams/03-architecture.png)

| Part | What |
|---|---|
| Pages | Astro, static, fast on slow phones |
| One shared kit | Every menu, calendar, stepper and table is one part, used everywhere, so every page behaves the same |
| Data | Firebase: Auth, Firestore with rules per role and power, Realtime Database for live slides |
| Server | Cloud Functions for email, calendar, scoring and checks |
| Services | Google Calendar and Meet, your own mail sender |

### Quality

- **1,900 automated tests**, including guards that fail the build on any page that breaks the shared rules (one menu style, one focus ring, the 4 px grid, right-click on every row, no browser-native pickers).
- **An automated sweep** opens every page at desktop, tablet and phone widths and checks for dead buttons, overflow, overlap, contrast, focus and alignment.
- **Security reviewed** in five rounds; no high or medium issues open.

## Run it locally

```bash
npm install
npm run build
node tools/serve-dist.mjs   # then open http://localhost:8784/admin-v3/?mock=1&as=owner
npm test
```

`?mock=1` opens the app with sample data, so you can try every screen without an account. Your own Firebase project goes in `shared/sites.js` (see `firebase/firebase-config.example.js`).

## Status

Private preview. Cohorts and the Suite are working end to end in sample mode; the server side runs on the Firebase emulators. Hackathons are next.

---

Made by AI Safety India.
