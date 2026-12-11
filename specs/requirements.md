# Requirements — Déviation (Château-Landon)

Acceptance criteria use the **EARS** format (*Easy Approach to Requirements Syntax*):

- **Ubiquitous:** The system shall …
- **Event-driven:** WHEN <trigger>, the system shall …
- **State-driven:** WHILE <state>, the system shall …
- **Unwanted behaviour:** IF <condition>, THEN the system shall …
- **Optional feature:** WHERE <feature is enabled>, the system shall …

Priority: **M** = must (MVP), **S** = should (MVP if time allows), **C** = could (later).
Every requirement has a stable ID. Tests and tasks reference these IDs.

---

## 1. Road network data (`REQ-NET`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-NET-01 | M | The system shall build its road network from OpenStreetMap data covering the commune of Château-Landon plus a configurable margin (default 3 km). |
| REQ-NET-02 | M | The system shall include ways tagged `highway` = motorway, trunk, primary, secondary, tertiary, unclassified, residential, living_street, service (unless `access` forbids motor vehicles), and their `_link` variants. |
| REQ-NET-03 | M | The system shall model each way as directed edges, honouring `oneway=yes`, `oneway=-1`, `oneway=no`, `junction=roundabout` and `junction=circular`. |
| REQ-NET-04 | M | The system shall honour `access`, `motor_vehicle`, `vehicle`, `hgv`, `bus`, `maxwidth`, `maxweight`, `maxheight` and `maxlength` per vehicle profile (see `data-model.md` §3). |
| REQ-NET-05 | M | The system shall apply local corrections on top of OSM data, and local corrections shall take precedence. |
| REQ-NET-06 | M | WHEN the scheduled data refresh runs, the system shall rebuild the network, produce a change report (ways added, removed, or with changed `oneway`/access/limit tags inside the commune) and keep the previous network if the build fails. |
| REQ-NET-07 | M | The system shall display the date of the network data in the editor. |
| REQ-NET-08 | S | IF the network data is older than 60 days, THEN the system shall show a warning banner to editors. |
| REQ-NET-09 | M | The system shall import BAN addresses for the commune and snap each address to the nearest drivable edge within 80 m. |
| REQ-NET-10 | S | IF an address cannot be snapped within 80 m, THEN the system shall list it in the data report and exclude it from reachability checks. |
| REQ-NET-11 | M | The system shall identify *entrées de commune* (gateways) where drivable roads cross the study-area boundary, and admins shall be able to rename, add or disable them. |

## 2. Local corrections (`REQ-COR`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-COR-01 | M | Editors shall be able to select a street section and set a correction: sens unique (direction), double sens, interdit aux PL, largeur max, poids max, hauteur max, impasse, or note. |
| REQ-COR-02 | M | Each correction shall record its author, date and a free-text reason. |
| REQ-COR-03 | M | The map shall show corrected sections with a distinct marker, and the street panel shall show the OSM value next to the corrected value. |
| REQ-COR-04 | S | WHEN a data refresh finds that OSM now matches a correction, the system shall suggest removing the correction. |
| REQ-COR-05 | S | IF a data refresh removes the OSM way a correction is attached to, THEN the system shall flag the correction as orphaned in the data report. |

## 3. Events and closures (`REQ-EVT`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-EVT-01 | M | Editors shall be able to create an event with: name, type (marché, brocante, fête, course/défilé, cérémonie, travaux, autre), organiser, start and end date-time, description. |
| REQ-EVT-02 | M | WHEN an editor clicks a street on the map in closure mode, the system shall select the section between the two nearest junctions and highlight it. |
| REQ-EVT-03 | M | WHEN an editor shift-clicks a second section, the system shall extend the selection along the connecting streets. |
| REQ-EVT-04 | S | Editors shall be able to close part of a section by dragging its end handles to a point along the street. |
| REQ-EVT-05 | M | Each closure shall have a time window (defaulting to the event's) and exceptions: riverains, secours, bus/transport scolaire, livraisons. |
| REQ-EVT-06 | M | Editors shall be able to close a street in one direction only (*fermeture d'un sens*). |
| REQ-EVT-07 | M | Editors shall be able to remove a closure, and undo or redo the last 20 map edits. |
| REQ-EVT-08 | M | Editors shall be able to duplicate an existing event as a new draft with new dates. |
| REQ-EVT-09 | S | Editors shall be able to mark an event as a template ("modèle") so it appears first when duplicating. |
| REQ-EVT-10 | M | IF a closure touches a way tagged with a `ref` starting with "D" (route départementale), THEN the system shall show the reminder "Route départementale : coordination avec le Département à prévoir". |
| REQ-EVT-11 | S | IF two published events have overlapping time windows and closures within 500 m, THEN the system shall warn the editor and show both events. |
| REQ-EVT-12 | M | The system shall autosave drafts at most 2 seconds after each change. |

## 4. Detour calculation (`REQ-DEV`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-DEV-01 | M | WHEN an editor clicks "Calculer les déviations", the system shall compute, for each vehicle profile (voiture, poids lourd/bus, secours), the shortest-time route between every pair of enabled gateways and from each gateway to each sensitive place, with and without the closures. |
| REQ-DEV-02 | M | The system shall never route a vehicle against a one-way street, through a closure it is not excepted from, or along an edge forbidden for its profile. |
| REQ-DEV-03 | M | For each route whose baseline uses a closed edge, the system shall report the detour path, the added distance (m) and the added time (min, rounded to 0.5). |
| REQ-DEV-04 | M | The system shall compute a diverted-traffic index for each edge as the number of diverted routes using it, weighted by the road class of the origin gateway, and label it *faible / moyen / fort* using the thresholds in `technical-architecture.md` §5.3. |
| REQ-DEV-05 | M | The system shall display detours on the map, styled by index, and list them in the results panel. |
| REQ-DEV-06 | M | The calculation shall finish in under 3 seconds for up to 20 closures on a 2020-era office laptop, and shall run without blocking the interface. |
| REQ-DEV-07 | M | IF no route exists between two gateways after the closures, THEN the system shall report "Aucun itinéraire possible" for that pair as a blocking warning. |
| REQ-DEV-08 | S | Editors shall be able to force a detour through a chosen street (*imposer un itinéraire*) by placing a via point, and the system shall then check that route against the rules in REQ-DEV-02. |
| REQ-DEV-09 | M | The system shall recompute automatically when closures change if the previous result is visible, debounced by 600 ms. |

## 5. Impact analysis and warnings (`REQ-IMP`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-IMP-01 | M | The system shall list addresses that no car can reach from any gateway, grouped by street, with their count. |
| REQ-IMP-02 | M | The system shall treat addresses on a closed street as *riverains* and not as unreachable WHEN the closure has the riverains exception. |
| REQ-IMP-03 | M | The system shall check each sensitive place (école, EHPAD, cabinet médical, pharmacie, arrêt de bus, mairie, configured others) and flag it if unreachable or if its access time increases by more than 3 min. |
| REQ-IMP-04 | M | IF a heavy-vehicle detour uses an edge with `maxwidth` < 3.5 m, `maxweight` < 19 t, `maxheight` < 4.0 m, an `hgv=no`/`destination` tag, or a local "interdit aux PL" correction, THEN the system shall raise a heavy-vehicle warning on that edge. |
| REQ-IMP-05 | M | IF a heavy-vehicle detour uses a `residential`, `living_street` or `service` edge with no width data, THEN the system shall raise a "largeur inconnue — à vérifier sur place" warning. |
| REQ-IMP-06 | M | The system shall compute emergency access time from the configured fire station to every address, before and after closures, and flag addresses where the increase exceeds a configurable threshold (default 2 min) or that become unreachable. |
| REQ-IMP-07 | M | WHEN a closure has the "secours" exception, the emergency profile shall be allowed through it. |
| REQ-IMP-08 | M | The system shall classify each warning as *bloquant* (no route, unreachable sensitive place, emergency access impossible) or *à vérifier* (all others). |
| REQ-IMP-09 | M | Editors shall be able to acknowledge an *à vérifier* warning with a comment. Blocking warnings cannot be acknowledged; they must be fixed. |
| REQ-IMP-10 | M | IF an event has unresolved blocking warnings, THEN the system shall prevent sending it for approval and explain why. |

## 6. Signage plan (`REQ-SIG`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-SIG-01 | M | WHEN detours are calculated, the system shall propose signs: "Route barrée" at each end of each closure facing incoming traffic; "Déviation" at each junction where a detour leaves the baseline route; "Rappel déviation" at each junction along the detour where it turns; "Information préalable" at each gateway whose routes are diverted. |
| REQ-SIG-02 | M | Each sign shall have a number, type, location, facing direction, the street name and a short label. |
| REQ-SIG-03 | M | Editors shall be able to move, delete, add and relabel signs. Manual changes shall survive recalculation unless the related closure was deleted. |
| REQ-SIG-04 | M | The system shall export the sign list as a printable PDF (with a small map extract per sign) and as CSV. |
| REQ-SIG-05 | C | The system shall propose the official sign reference (e.g. temporary signage series K) for each sign type, from a table the admin maintains. |

## 7. Workflow, roles and audit (`REQ-WF`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-WF-01 | M | The system shall implement the statuses and transitions in `business-architecture.md` §5.3. |
| REQ-WF-02 | M | WHEN an event is sent for approval, the system shall email every `valideur` a link to the approval screen. |
| REQ-WF-03 | M | A valideur shall be able to approve, or return the event with a mandatory comment. |
| REQ-WF-04 | M | IF an approved event is edited, THEN the system shall return it to `brouillon` and require a new approval. |
| REQ-WF-05 | M | The system shall keep an audit log of status changes, approvals and publications (who, when, which version). |
| REQ-WF-06 | M | The system shall enforce the role permissions in `business-architecture.md` §6.1 on the server side. |
| REQ-WF-07 | M | WHEN the start time of a published event is reached, the system shall set it to `en_cours`, and WHEN the end time is reached, to `termine`. |
| REQ-WF-08 | S | Editors shall be able to add post-event notes to a `termine` event. The notes shall be copied into duplicates. |

## 8. Exports (`REQ-EXP`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-EXP-01 | M | The system shall export an *annexe à l'arrêté* PDF in A4 landscape and A3 landscape containing: title, dates and times, map with closures and detours, legend, scale bar, north arrow, list of closed streets with time windows and exceptions, list of detours, data date, OSM attribution and the disclaimer from `content-fr.md`. |
| REQ-EXP-02 | M | The PDF map shall stay readable when printed in greyscale: closures and detours shall be distinguished by pattern as well as colour. |
| REQ-EXP-03 | M | The system shall export the map as PNG (≥ 2400 px wide) and the closures, detours and signs as GeoJSON. |
| REQ-EXP-04 | M | Each export shall include the event version number and the export date. |

## 9. Public pages (`REQ-PUB`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-PUB-01 | M | WHEN an event is published, the system shall make a public page available at `/evenements/<slug>`, without login. |
| REQ-PUB-02 | M | The public page shall show: event name, dates and times, status (à venir / en cours / terminé / annulé), map of closures and detours, list of closed streets, list of detours in plain language, and a link to download the PDF. |
| REQ-PUB-03 | M | The public page shall offer an address search ("Mon adresse est-elle concernée ?") limited to the commune, answering: on a closed street, near a detour, or not affected. |
| REQ-PUB-04 | M | The system shall generate a QR code (PNG and SVG) for each public page. |
| REQ-PUB-05 | M | The public index `/evenements` shall list events that are current or upcoming, then those finished in the last 30 days. |
| REQ-PUB-06 | M | Public pages shall load no third-party scripts, fonts or tiles, and set no cookies. |
| REQ-PUB-07 | S | The public page shall offer "Ajouter à mon agenda" (.ics). |
| REQ-PUB-08 | M | The public page shall include the social sharing metadata (Open Graph title, description, image of the map). |

## 10. Accounts and security (`REQ-SEC`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-SEC-01 | M | Staff shall sign in with email and a one-time link (magic link) valid for 15 minutes. Admins create accounts; there is no self-registration. |
| REQ-SEC-02 | M | Sessions shall expire after 12 hours of inactivity. |
| REQ-SEC-03 | M | All traffic shall use HTTPS, with HSTS. |
| REQ-SEC-04 | M | The system shall be protected against CSRF on all state-changing requests and rate-limit sign-in requests (5 per email per 15 min). |
| REQ-SEC-05 | M | The system shall back up the database daily and keep 30 days of backups in a separate location. |

## 11. Non-functional (`REQ-NFR`)

| ID | Pri | Requirement |
|---|---|---|
| REQ-NFR-01 | M | The interface shall be entirely in French, with all strings in `fr.json` (see `content-fr.md`). |
| REQ-NFR-02 | M | The public pages and the editor shall meet RGAA 4.1 (WCAG 2.1 AA). All map information shall also be available as text lists. |
| REQ-NFR-03 | M | The editor shall work on current versions of Firefox, Chrome and Edge on desktop (≥ 1280 px). Public pages shall work on phones from 360 px wide. |
| REQ-NFR-04 | M | The public page shall reach Largest Contentful Paint < 2.5 s on a mid-range phone over 4G. |
| REQ-NFR-05 | M | Data and backups shall be hosted in France or the EU. |
| REQ-NFR-06 | M | The system shall show OpenStreetMap attribution ("© les contributeurs d'OpenStreetMap") on every map and export. |
| REQ-NFR-07 | S | The editor shall keep working with the network loaded if the connection drops, and sync changes when it returns. |
| REQ-NFR-08 | M | Dates and times shall be shown in French format and the Europe/Paris time zone, e.g. "samedi 13 juin 2027, 7 h – 19 h". |
