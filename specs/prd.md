# PRD — Déviation (Château-Landon)

| | |
|---|---|
| Status | Draft v0.1 |
| Owner | Project lead (citizen volunteer), with the Mairie de Château-Landon |
| Last updated | 2026-12-11 |
| Interface language | French |

## 1. Problem

When the commune hosts an event, such as a market, brocante, fête, procession, cycling race or roadworks, the mairie must decide which streets to close and how traffic will get around them. Today this means:

- Walking or driving the streets to check one-way streets, narrow passages and dead ends.
- Relying on the memory of a few staff members about which detours work.
- Drawing the detour map by hand for the *arrêté municipal* and for residents.
- Finding problems late: a bus that cannot turn, an EHPAD or farm that cannot be reached, a fire-engine route that is cut.

This takes staff time, the result depends on who is available, and mistakes are only found on the day.

## 2. Goal

Let a mairie staff member plan an event's closures and their detours **from a desk, in under 30 minutes**, with confidence that the detours are legal (they respect one-way streets) and practical (vehicles can physically use them). Then publish the result to the people who need it.

### Success metrics

| Metric | Target (6 months after launch) |
|---|---|
| Events planned in the app instead of by hand | ≥ 80 % of events that need a closure |
| Time to plan a typical event (2–5 closures) | ≤ 30 min, measured from "Nouvel événement" to PDF export |
| Site visits needed to check a detour | Only for streets flagged ⚠ by the app |
| Problems discovered on the day of the event (blocked access, unusable detour) | Fewer than before, tracked in the post-event review |
| Residents who view the public event page | Tracked; there is no target for v1 |

## 3. Users

| Persona | Who | Needs | Frequency |
|---|---|---|---|
| **Agnès, secrétaire de mairie** (primary) | Office staff who prepares arrêtés | Fast closure drawing, a clean PDF for the arrêté, no technical vocabulary | Monthly, more often in summer |
| **Le maire / un adjoint** (approver) | Signs the arrêté | Review a plan quickly, see the warnings, approve | Per event |
| **Services techniques** (agent) | Installs barriers and signs | Printable list of signs with locations, on paper or a phone | Per event |
| **Organisateur** (association, comité des fêtes) | Requests the closure | Simple request; sees the result | Few times a year |
| **Habitant** (resident) | Lives in or crosses the commune | "Can I get home? Which way do I go?" on a phone | Occasional |
| **Secours** (SDIS centre, gendarmerie) | Must keep access | Map of closures and emergency access | Per event, by email/PDF |

## 4. Scope

### 4.1 In scope — v1 (MVP)

1. **Road network of the commune** imported from OpenStreetMap. It includes one-way streets, access restrictions, widths, weight and height limits where tagged, plus a 2–3 km margin around the commune.
2. **Local corrections.** Mairie staff can flag a street as narrow, unsuitable for heavy vehicles, or one-way where OSM is wrong, until OSM is fixed.
3. **Events and closures.** Create an event, click the streets (or parts of streets) to close, and set date and time windows. Choose who may still pass: residents, emergency services, buses.
4. **Detour calculation** for three vehicle profiles: car, heavy vehicle/bus, and emergency services.
5. **Impact report:**
   - Through-trips that change route, and how much longer they get.
   - Roads that will receive diverted traffic, ranked *faible / moyen / fort* by how many diverted trips use them. This is a qualitative index, not a simulation.
   - Addresses that become unreachable, using BAN addresses.
   - Places that matter: school, EHPAD, doctor, pharmacy, bus stops.
   - Heavy-vehicle and bus problems on detours.
   - Emergency access time from the nearest fire station, before and after.
6. **Proposed signage plan:** "route barrée" at closure points, "déviation" at junctions where the detour starts, advance warnings at commune entries. The plan is editable and exported as a numbered list with locations.
7. **Exports:** a PDF (A4 and A3) for the annexe of the arrêté, a sign list (PDF/CSV) for the services techniques, PNG and GeoJSON.
8. **Workflow:** Brouillon → À valider → Publié → Terminé, with approval by the maire or an adjoint.
9. **Public event page** (mobile-first): map, dates, closed streets and detours. The page can be shared by link or QR code.
10. **Event templates:** reuse last year's "Fête de la Saint-Jean" as a starting point.

### 4.2 Out of scope — v1

- **Traffic simulation** (vehicle counts, queues, travel-time modelling). See ADR-001.
- Live traffic data or sensors.
- Turn-by-turn navigation for residents. Residents use their own GPS app.
- Automatic generation of the arrêté text. The app produces the **annexe** (map and lists). The arrêté text remains the mairie's.
- Publishing to Waze or Google Maps. This is listed under future options.
- Other communes. The design must not prevent it, but v1 is configured for Château-Landon only.

### 4.3 Future options (not committed)

- Export of closures in a format that navigation services accept, so GPS apps route around them.
- Resident notifications by email or SMS for affected streets.
- Pedestrian zones and parking during events.
- Shared use with neighbouring communes or the communauté de communes.

## 5. Key user journeys

### J1 — Plan an event (Agnès)
1. Opens *Nouvel événement*, or duplicates last year's event.
2. Enters the name, dates, times and organiser.
3. Clicks the streets to close on the map. Each click selects a street section between two junctions. Shift-click extends the selection.
4. For each closure, sets the time window and exceptions (riverains, secours, bus).
5. Clicks **Calculer les déviations**. Results appear in under 3 seconds.
6. Reviews the warnings, adjusts, and recalculates.
7. Reviews the proposed signs and moves or removes some.
8. Sends the plan for approval.

### J2 — Approve (maire/adjoint)
1. Receives an email with a link.
2. Sees a one-screen summary: map, closures, warnings, signs.
3. Approves, or returns the plan with a comment.

### J3 — Publish and inform
1. After approval, Agnès exports the PDF for the arrêté and the sign list.
2. Publishes the public page and copies the link or prints the QR code for the mairie notice board and social media.
3. Sends the PDF to the SDIS centre, the gendarmerie and the bus operator, if relevant.

### J4 — Resident checks the page
1. Opens the link on a phone.
2. Sees the dates and times, the closed streets and the detour.
3. Types an address to find out whether it is affected.

### J5 — After the event
1. Agnès marks the event *Terminé* and adds notes ("barrière rue X mal placée").
2. The notes are kept for the next edition (template).

## 6. Constraints and assumptions

- **Legal.** Closures inside the agglomération fall under the maire's traffic police powers (CGCT art. L2213-1 and following). Closures touching a **route départementale** may need coordination with the Département de Seine-et-Marne. The app shows a reminder when a closure touches a road tagged as RD. *To be confirmed with the mairie.*
- **Accessibility.** Public-sector websites must meet RGAA. The target is RGAA 4.1 compliance plus a published accessibility statement.
- **Data protection (RGPD).** Minimal personal data: staff accounts only. The public page has no trackers. Hosting is in France or the EU.
- **Budget.** Close to zero. Use open data and open-source tools; hosting should cost a few euros to about 15 € per month.
- **Skills.** The mairie has no IT staff, so the app must need no maintenance beyond a monthly data refresh, and that refresh is automated.
- **Data quality.** OSM is accurate enough once checked against the mairie's list of one-way streets. A one-off data check is part of the rollout (see `business-architecture.md` §6).

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| OSM data wrong (one-way, width) | Wrong detour | Initial data check; local corrections; a data-freshness banner; ⚠ when width data is missing on a heavy-vehicle detour |
| Staff do not adopt the tool | No value | Co-design with Agnès; templates; a 1-hour training; a paper fallback |
| Volunteer project lead leaves | App unmaintained | Simple stack, documented; code in a public repository; automated data refresh |
| App seen as an official guarantee | Liability | The arrêté stays the legal reference; a disclaimer on the PDF and public page |
| RD closures without Département coordination | Legal or practical issue | Automatic reminder; RD roads highlighted |

## 8. Release plan

| Milestone | Content |
|---|---|
| M0 — Data check | Import OSM and BAN; compare with the mairie's list of one-way streets; fix OSM |
| M1 — Prototype | Map, closures, car detours, and that's it. Demo to the mairie |
| M2 — MVP | All three profiles, warnings, signs, PDF, accounts, workflow |
| M3 — Public pages | Public event page, QR code, address check |
| M4 — Pilot | One real event planned with the app, then a post-event review |

Detailed tasks: `tasks.md`.
