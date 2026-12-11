# Déviation — Château-Landon

**Working name:** *Déviation*. This web app helps the Mairie de Château-Landon (77570) plan road closures for local events and see the resulting detours, without anyone having to walk every street.

> Scope decision: **no traffic simulation.** For a commune of about 3,000 inhabitants, staff need to know *where* traffic goes and *which roads cannot take it*. They do not need a model of how many cars queue at each junction. See `decisions.md` ADR-001.

## What the product does, in one paragraph

A mairie staff member creates an event, such as a brocante, the 14 juillet or a cycling race. They click the streets to close on a map and set the dates and times. The app then calculates the detours, respecting one-way streets and road restrictions. It flags addresses that can no longer be reached, streets too narrow for buses or lorries, and emergency access problems. It proposes where to place *déviation* signs. It also produces a PDF map to attach to the *arrêté municipal* and a public page for residents. The whole interface is in **French**.

## Spec files and reading order

| # | File | Answers | Main reader |
|---|------|---------|-------------|
| 1 | `prd.md` | What are we building, for whom, and why? What is in and out of scope? | Everyone |
| 2 | `business-architecture.md` | Who is involved, which processes change, how is it governed, funded and run? | Mairie, project lead |
| 3 | `requirements.md` | Testable acceptance criteria (EARS format) with IDs | Developers, testers |
| 4 | `design.md` | Visual identity, design tokens, screens, map styling, accessibility | Designers, front-end |
| 5 | `content-fr.md` | All French interface text, tone and vocabulary | Designers, front-end, mairie |
| 6 | `technical-architecture.md` | Stack, data pipeline, routing and analysis algorithms, hosting, security | Developers |
| 7 | `data-model.md` | Entities, OpenStreetMap tag mapping, JSON schemas | Developers |
| 8 | `decisions.md` | Architecture decision records (ADRs) | Developers, project lead |
| 9 | `tasks.md` | Ordered implementation plan traced to requirement IDs | Developers |

### How to use them (spec-driven workflow)

1. **Change the spec first.** Any change in behaviour starts as an edit to `prd.md` or `requirements.md`. Code follows the spec.
2. **Trace everything.** Each task in `tasks.md` cites requirement IDs (`REQ-…`). Each automated test names the requirement it checks.
3. **Record decisions.** Any choice that is hard to reverse gets an ADR in `decisions.md`.
4. **Keep French copy in one place.** Interface strings live in `content-fr.md` and the matching `fr.json`. They are never written directly into components.

## Glossary

| Term | Meaning |
|------|---------|
| **Arrêté municipal** | Official order signed by the maire. A temporary traffic arrêté is needed to close a street for an event. |
| **Déviation** | Signed detour route. |
| **Fermeture** | A closed road section (one or more OSM ways, or part of one) with a time window. |
| **Événement** | A named occasion grouping one or more *fermetures* (e.g. "Brocante de printemps"). |
| **Entrée de commune / porte** | A point where a road enters the study area. Used as the start and end points of through-trips. |
| **Riverain** | Resident of a closed street. Residents may be allowed through. |
| **Secours** | Emergency services (pompiers / SDIS, SAMU, gendarmerie). |
| **BAN** | Base Adresse Nationale, the official French address register (open data). |
| **OSM** | OpenStreetMap, the open map data the road network comes from. |
| **Correction locale** | A mairie-maintained fix applied on top of OSM data (e.g. a narrow street not tagged in OSM). |
| **RGAA** | Référentiel général d'amélioration de l'accessibilité, the French public-sector accessibility standard. |

## Language convention

- Specs are written in **English** for the development team. All **user-facing text is French** (see `content-fr.md`).
- Domain terms keep their French names in code and data (`fermeture`, `deviation`, `arrete`), so developers, mairie staff and the interface use the same words.
