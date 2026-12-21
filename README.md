<div align="center">

<img src="docs-crest.png" alt="Safina International crest" width="170">

# Safina Portal

<a href="https://munawarkazmi.com/projects/safina-portal-guide.html"><img src="https://raw.githubusercontent.com/munawarkazmi/munawarkazmi/main/assets/link-guide.svg" height="42" alt="Read the plain-language guide"></a>

**The complete school management system of Safina International, Multan**

Admissions, classes, homework, attendance, billing, payroll, library, facilities,
ID cards and a full audit trail, in one place, on one screen, for every role.

Live at [**portal.safinainternational.com**](https://portal.safinainternational.com)

*This is a source-available showcase of a production system. The code may be read,
not reused: see [NOTICE](NOTICE).*

</div>

---

## What it does

Safina Portal runs the day-to-day life of an Islamic institute for women and children:
a monthly-intake academic programme plus campus facilities (gym, daycare, hijama),
cash-based billing, and staff payroll. It is built to be understood at a glance by
people who are not computer experts, in a premium navy-and-gold design that matches
the institute's identity.

Seven roles, each with its own tailored home:

| Role | What they see |
| --- | --- |
| **Student** | Dashboard with Qur'an and Hadith cards, today's classes, homework with online submission, attendance donut, grades, facility booking, fees at a glance, library, digital student ID |
| **Teacher** | Class rosters with per-student breakdown, homework posting and grading, one-tap attendance, private student notes, salary slips |
| **Admin** | People management with a 3-step admission wizard (basics, biodata, photo), courses, batches, classes, timetables, facilities, library, documents on profiles |
| **Super admin** | Everything above plus billing, payroll, printable reports, dashboard content editing, and the full audit log |
| **Accounts office** | Invoices, cash payments, reversals, waivers, one-off charges, special prices, payroll runs, salary slip PDFs |
| **Librarian** | Catalogue and loans, issue and return with due dates |
| **Facility staff** | Their facility's member list with fee status and days left, plus daily appointment check-in |

## Highlights

- **Email code sign-in, no passwords.** The office registers an email; the person signs in
  with an 8-digit code and lands in the right role automatically.
- **Billing that matches real life.** Tuition and subscriptions billed in advance, sessions
  in arrears, mid-month joins charged immediately and prorated to the day, a one-time 3-day
  facility trial with a month lock after it, automatic suspension for unpaid fees with a
  grace mechanism, and per-student special prices down to zero.
- **Money is never deleted.** Payments are corrected by recorded reversals, bills by waiving,
  and the ledger keeps every entry forever.
- **Roll numbers and ID cards.** Auto-assigned roll numbers in the form SI-260001 (year plus
  first-come number), a digital student ID on every student's phone, and a credit-card-size
  printable version for the office.
- **Audit log.** Every insert, change and deletion across every table, with who did it, when,
  and before-and-after values, filterable by person, area and date.
- **Soft deletion everywhere it matters.** Events, homework and booking slots are archived and
  restorable, never destroyed; homework's grades survive their assignment.
- **Payroll.** Full-time, contract and visiting staff, a lates-to-leaves deduction formula,
  CSV attendance import, finalization locks, and branded salary slip PDFs.
- **Fast to use.** Global search on Ctrl+K (people, classes, books, events, roll numbers),
  go-to keyboard shortcuts, a printable cheat sheet, 15-second undo on deletions, and full
  bulk actions on students.

## Screenshots

| Student dashboard | Facility booking | Fees at a glance |
| --- | --- | --- |
| ![Dashboard](docs/03-dashboard.png) | ![Booking](docs/10-booking.png) | ![Fees](docs/12-fees.png) |

<details>
<summary><b>More screens</b> (sign-in, timetable, homework, attendance, facilities, tickets, library, events)</summary>

<br>

| Code sign-in | Timetable | Homework |
| --- | --- | --- |
| ![Sign in](docs/01-login.png) | ![Timetable](docs/04-timetable.png) | ![Homework](docs/05-homework.png) |

| Attendance | Facilities | Session ticket |
| --- | --- | --- |
| ![Attendance](docs/07-attendance.png) | ![Facilities](docs/09-facilities.png) | ![Ticket](docs/11-ticket.png) |

| Library | Events |
| --- | --- |
| ![Library](docs/13-library.png) | ![Events](docs/14-events.png) |

</details>

## Stack

- **Frontend:** Vite, React 18, TypeScript. No UI libraries: the design system is
  hand-written CSS (Cormorant Garamond, Mulish, Amiri for Arabic, an Islamic
  eight-point-star pattern, navy `#0f2f52` and gold `#c8a24c`).
- **Backend:** Supabase (PostgreSQL). All authorization is row-level security plus
  `security definer` functions; the service role key is never used anywhere.
- **Auth:** Supabase email OTP through SMTP on the institute's own domain.
- **Hosting:** Netlify (static deploy) behind a custom domain.
- **Scheduling:** pg_cron runs nightly billing: invoice generation on the 1st,
  trial-lock charges, subscription expiry, overdue suspensions, ticket expiry.

Everything runs on free tiers.

## Plain-language guide

For a non-specialist reader there is a four-page guide,
[docs/explainer/explainer.pdf](docs/explainer/explainer.pdf), which explains
why money is corrected by reversal rather than edited, how the billing rules
match a real institute, and why this is the one project here whose claims a
reader cannot re-derive. Its source is committed alongside it and builds with
`latexmk -pdf explainer.tex`.

## Where to look

The interesting engineering lives in `supabase/`: fifteen ordered SQL files that
grow a single-page prototype into the full system, including the row-level
security model, the prorated billing engine (`migration-8b`), the everything-audit
trigger (`migration-9`), the API permission lockdown (`migration-10`), and the
soft-delete and ledger-permanence pass (`migration-11`).

```
src/
  auth/         sign-in and session context
  components/   design system, biodata form, global search, notes, undo toasts
  lib/          supabase client, types, printing, ID cards, photos, csv
  pages/        one folder per role
supabase/       schema and numbered migrations (run in order)
```

## Security model

- Row-level security on every table; each role reads exactly what it needs and no more.
- All privileged operations go through guarded `security definer` functions; internal
  helper functions are revoked from the API entirely.
- Photos and documents live in private buckets served through short-lived signed URLs.
- Suspended accounts are blocked at both the interface and the API.
- The audit log is written by database triggers, so nothing bypasses it.

---

<div align="center">

Built for **Safina International**, Multan, Pakistan.
All rights reserved. See [NOTICE](NOTICE).

</div>
