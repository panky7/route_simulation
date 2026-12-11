# Design — Déviation (Château-Landon)

## 1. Design brief

| | |
|---|---|
| Subject | Temporary road closures and detours in a small French commune |
| Audience | Mairie staff at a desk (editor); residents on a phone (public page); field agents with a printout |
| Primary job | Make *what is closed* and *which way to go instead* readable at a glance: on screen, on a phone, and on a greyscale photocopy pinned to the mairie notice board |
| Language | French throughout (copy in `content-fr.md`) |
| Tone | Calm, official but not bureaucratic, practical |

## 2. Design concept: *la signalisation temporaire*

The identity comes from things people in Château-Landon already know how to read:

1. **French temporary road signage is yellow.** Roadworks and detour signs (the K series) use a yellow background with dark text. Anyone who drives in France associates that yellow with "le trajet change". In this app, **yellow means detour** and nothing else.
2. **Barriers are red and white stripes.** In this app, the striped red-and-white pattern means **closed** and nothing else.
3. **The town is built of limestone.** Château-Landon is known for its pale local stone. The neutral surfaces take that cool, pale mineral grey rather than paper white or cream, so the base map and the interface recede and let the signage colours carry the information.

The memorable element is the **map itself**: a quiet, desaturated stone-grey town where the only saturated marks are red-and-white closures and yellow detours with direction chevrons. The rest of the interface stays quiet so the map carries the information.

> **Rule 1.** Only closures and detours may be saturated. Everything else is stone, slate or river blue.
> **Rule 2.** Every map meaning is also shown as a pattern or shape, so it survives greyscale printing and colour-blindness.
> **Rule 3.** Everything on the map also exists as text in a list (accessibility and printing).

### 2.1 Defaults I rejected, and why

| Considered | Rejected because | Chosen instead |
|---|---|---|
| Generic "civic tech" blue with white cards | Interchangeable with any city portal; blue would compete with the river and with links | Stone neutrals, with blue only for water and links |
| Cream background with a serif display | Common generated look; nothing to do with roads | Cool limestone grey; type taken from road-sign vernacular |
| Dashboard of identical rounded cards | Hides the map, which is the actual product | Full-bleed map with one docked panel |
| Dark mode "control room" | Staff work in a bright office, and outputs are printed | Light only in v1 |
| All-caps labels and spaced "eyebrows" | Template chrome; French road signs use mixed case | Sentence case everywhere, including sign panels |

## 3. Design tokens

### 3.1 Colour

| Token | Hex | Name | Use |
|---|---|---|---|
| `--c-stone` | `#E8EBE8` | Calcaire | App background, basemap land |
| `--c-paper` | `#F8F9F7` | Pierre claire | Panels, sheets, inputs |
| `--c-slate` | `#1E2A36` | Ardoise | Text, icons, detour line casing, sign borders |
| `--c-slate-2` | `#4A5664` | Ardoise 70 | Secondary text |
| `--c-slate-3` | `#8A949E` | Ardoise 40 | Disabled, minor map labels |
| `--c-line` | `#D2D7D3` | Joint | Dividers, input borders |
| `--c-yellow` | `#FFC400` | Jaune déviation | Detours, "déviation" sign panels, primary button **background** only |
| `--c-red` | `#D3122B` | Rouge barrière | Closures, blocking warnings |
| `--c-river` | `#2D6A86` | Loing | Water on map, links, focus ring, local corrections |
| `--c-green` | `#2F7A4F` | Vert | "Aucune alerte", validated status |

Pairing rules (all ≥ 4.5:1 for text):
- Text on yellow is always `--c-slate` (≈ 9.1:1). **Never put yellow text on a light background.**
- Red text on `--c-paper` passes (≈ 5.1:1). Use red text only for blocking warnings.
- River blue text on `--c-paper` passes (≈ 5.6:1) and is used for links.
- `--c-slate-3` (≈ 2.9:1) is for disabled controls and map decoration only, never for text that must be read.
- Verify every pair with an automated contrast check in CI (`tasks.md` T-11).

Map-only derived colours: basemap buildings `#DADFDB`, minor roads `#FFFFFF` with `#C9CFCB` casing, major roads `#F3F5F2` with `#AEB6B0` casing, water `#BCD3DD`, woods `#DCE3D8`, built-up area tint `#E1E5E1`.

### 3.2 Typography

Two families, clearly distinct, both open-licensed and **self-hosted** (no Google Fonts CDN; see REQ-PUB-06):

| Family | Role | Why |
|---|---|---|
| **Archivo** (variable: width 62–125, weight 100–900) | Display, headings, street names, sign panels, numbers | A grotesque with a real width axis. Wide and heavy for sign-panel headings, condensed for long French street names on the map ("Rue du Faubourg de Bourgogne" without truncation) |
| **Atkinson Hyperlegible Next** | Body text, forms, lists, help | Designed for low-vision legibility. Residents of all ages read the public page on small phones |

Type scale (a classical scale, in px; rem in code):

| Token | Size / line height | Family and settings | Use |
|---|---|---|---|
| `--t-display` | 48 / 52 | Archivo, wdth 118, wght 800, tracking −0.01em | Public page event title on a sign panel (desktop) |
| `--t-h1` | 36 / 40 | Archivo, wdth 112, wght 750 | Public title (mobile), editor page titles |
| `--t-h2` | 24 / 30 | Archivo, wdth 100, wght 700 | Section titles |
| `--t-h3` | 18 / 24 | Archivo, wdth 100, wght 650 | Panel sub-sections, list headings |
| `--t-body` | 16 / 24 | Atkinson, 400 | Default text |
| `--t-body-lg` | 18 / 28 | Atkinson, 400 | Public page body on mobile |
| `--t-small` | 14 / 20 | Atkinson, 400 | Metadata, help text |
| `--t-micro` | 12 / 16 | Atkinson, 700 | Map legend, scale bar only |
| `--t-street` | 14 / 18 | Archivo, wdth 75, wght 600 | Street names in lists and on the map |
| `--t-figure` | inherit | Archivo, `font-variant-numeric: tabular-nums` | Times, distances, counts in tables |

Rules:
- Sentence case everywhere. No all-caps labels and no letter-spaced eyebrows.
- Measure: body ≤ 70 characters; panel text is naturally shorter.
- Times are written the French way: "7 h 30", "+ 4 min", "1,2 km" (comma decimal, narrow no-break space before units: U+202F).
- Do not highlight a single word in a heading. Headings are plain statements: "Rues fermées", "Déviations".

### 3.3 Spacing, radius, elevation

- **Spacing** on a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64.
- **Radius follows meaning, not one value for everything:**
  - Sign panels and sign markers: 6 px (like a real road sign's rounded corners).
  - Buttons and inputs: 8 px.
  - Bottom sheet and docked panel edge facing the map: 16 px.
  - Map, lists and tables: 0.
- **Elevation:** only things that float over the map get a shadow: `0 8px 24px rgba(30, 42, 54, 0.18)`. Panels docked to the edge use a 1 px `--c-line` border instead.

### 3.4 Iconography

- Line icons, 1.75 px stroke, 20 px grid (Lucide is a suitable open set), coloured `--c-slate`.
- Domain pictograms are drawn for this app: barrier, detour arrow, heavy vehicle, bus, fire engine, school, EHPAD, cross for health. They use simple geometric forms inspired by road signage pictograms, not copies of official sign artwork.

## 4. Map style (the core of the product)

Basemap: self-hosted vector tiles (see `technical-architecture.md` §4) with a custom MapLibre style. It is desaturated stone grey, the River Loing and canal are muted blue, and street labels use Archivo condensed.

### 4.1 Overlay layers (top to bottom)

| Layer | Look | Greyscale-safe cue |
|---|---|---|
| Sign markers | Numbered rounded squares (6 px radius), 24 px. *Route barrée*: white with 3 px red border. *Déviation*: yellow with slate border and a slate arrow. *Information préalable*: yellow with a slate "i". | Shape and pictogram |
| Selected item | 3 px `--c-river` halo, 4 px offset | Halo |
| Closures | 10 px line with **red/white 45° stripes**, rounded caps; a small barrier pictogram at each end | Stripe pattern |
| One-direction closure | Same stripes on half the road width, with a slate arrow showing the closed direction | Half-width and arrow |
| Detours | Yellow line with a 2 px slate casing and slate **chevrons every 60 px** pointing in the direction of travel. Width by diverted-traffic index: *faible* 5 px, *moyen* 8 px, *fort* 11 px | Width and chevrons |
| Heavy-vehicle warnings | Slate dashed outline around the detour segment and a triangular warning marker | Dash and triangle |
| Local corrections | River-blue dotted underline beside the street | Dots |
| Unreachable addresses | Small red hollow circles, clustered with a count | Hollow shape |
| Sensitive places | Slate pictograms on a white disc; ringed in red if flagged | Pictogram and ring |
| Gateways (*entrées*) | Slate notch marker at the study-area edge with a short name ("D43 vers Nemours") | Shape and label |
| Basemap | Stone, roads, water, buildings, labels | — |

### 4.2 Interaction states on the map

- **Hover** a street in closure mode: a 6 px river-blue outline plus a cursor tooltip with the street name and segment length.
- **Selected** closure: stripes stay, and a river halo is added. Drag handles (white circles with a slate border) appear at the ends (REQ-EVT-04).
- **Keyboard:** Tab moves focus into the map. Arrow keys pan, +/− zoom. The *Ajouter une rue* search field is the main keyboard alternative for selecting streets (REQ-NFR-02).

## 5. Layouts

### 5.1 Editor (desktop, ≥ 1280 px)

The map fills the window. One panel is docked on the left and holds the workflow. The panel steps are a real sequence, so they are numbered.

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Déviation  Château-Landon       Événements   Corrections   Réglages   Agnès ▾ │  56 px, paper, 1 px line
├──────────────────────────┬────────────────────────────────────────────────────┤
│ ← Événements             │                                             [+][−] │
│ Brocante de printemps    │                                             [⌖]    │
│ sam. 12 avril, 6 h–19 h  │                                                    │
│ Brouillon                │              M A P  (full bleed)                   │
│──────────────────────────│                                                    │
│ 1 Fermetures   2 Déviations   3 Alertes   4 Panneaux                         │
│──────────────────────────│        ░▒ stripes = fermeture                      │
│ [Rechercher une rue…  ]  │        ━━▶━━▶ yellow = déviation                   │
│                          │                                                    │
│ Rue de la Libération     │                                                    │
│  6 h–19 h · riverains    │                                    ┌─────────────┐ │
│ Place du Marché          │                                    │ Légende ▾   │ │
│  6 h–19 h · secours      │                                    └─────────────┘ │
│──────────────────────────│                                                    │
│ [ Calculer les déviations ]  (yellow primary)                                │
│ Données OSM du 1 déc.    │  © contributeurs OpenStreetMap                     │
└──────────────────────────┴────────────────────────────────────────────────────┘
   400 px panel, left-aligned text
```

- Panel width 400 px. Text is left-aligned, lists have 12 px vertical rhythm, and street names are set in `--t-street`.
- Steps 2–4 are disabled until the first calculation. A step label shows a count once results exist ("3 Alertes · 2").
- The primary action stays pinned to the bottom of the panel.
- The approval action (*Envoyer pour validation*) appears in place of the primary action once there are no blocking warnings.

### 5.2 Results — "2 Déviations"

```
│ 2 Déviations                         │
│ Voiture   Poids lourd / bus   Secours│   ← segmented control (profile)
│──────────────────────────────────────│
│ D43 Nemours → D43 Égreville          │
│  + 1,4 km   + 3 min                  │
│  par Rue X, Avenue Y                 │
│ Rue Z → Gare routière                │
│  + 0,6 km   + 1,5 min                │
│──────────────────────────────────────│
│ Rues qui reçoivent la déviation      │
│  Avenue Y ████████ fort              │
│  Rue X    ████     moyen             │
```

Selecting a row zooms the map to that detour and dims the others to 30 %.

### 5.3 Alerts — "3 Alertes"

Blocking warnings come first, with a 4 px red left rule (the rule encodes severity, so it is information, not decoration). *À vérifier* warnings follow with a yellow rule and a checkbox labelled "Vérifié" plus a comment field.

### 5.4 Approval screen (valideur)

A single page, printable, built to read in two minutes:

```
┌───────────────────────────────────────────────────────────┐
│ Brocante de printemps — validation                        │
│ samedi 12 avril 2027, 6 h – 19 h      Préparé par Agnès   │
├───────────────────────────────┬───────────────────────────┤
│                               │ 4 rues fermées            │
│        map (static)           │ 3 déviations, + 3 min max │
│                               │ 0 alerte bloquante        │
│                               │ 2 alertes vérifiées       │
│                               │ 9 panneaux                │
├───────────────────────────────┴───────────────────────────┤
│ [ Valider ]   [ Renvoyer avec un commentaire ]            │
└───────────────────────────────────────────────────────────┘
```

The figures on the right are a plain list, not big stat tiles.

### 5.5 Public event page (mobile first, 360–430 px)

The title sits on a **yellow sign panel**, a direct reference to a real "déviation" sign. This is the one bold gesture of the public page.

```
┌──────────────────────────────┐
│ Mairie de Château-Landon     │  small, slate
│ ┌──────────────────────────┐ │
│ │ Brocante de printemps    │ │  yellow panel, 6 px radius,
│ │ samedi 12 avril          │ │  3 px slate inner border,
│ │ de 6 h à 19 h            │ │  Archivo wide 36 px
│ └──────────────────────────┘ │
│ ● À venir                    │  status, text + dot
├──────────────────────────────┤
│                              │
│   map, 55 vh, interactive    │
│                              │
├──────────────────────────────┤
│ Mon adresse est-elle         │
│ concernée ?                  │
│ [ 12 rue …               ]   │
├──────────────────────────────┤
│ Rues fermées                 │
│  Rue de la Libération        │
│   de 6 h à 19 h, sauf        │
│   riverains et secours       │
├──────────────────────────────┤
│ Comment circuler             │
│  Depuis Nemours : …          │
├──────────────────────────────┤
│ Télécharger le plan (PDF)    │
│ Arrêté n° 2027-xx            │
│ (disclaimer, small)          │
└──────────────────────────────┘
```

- On desktop (≥ 960 px), the map sits on the right half and stays in view while the text column scrolls (max 640 px, left-aligned).
- No hero image, no decorative illustration. The sign panel and the map carry the page.

### 5.6 Public index `/evenements`

A plain list grouped by *En cours*, *À venir* and *Terminés récemment*. Each row has a small yellow sign-panel chip with the date, the event name in `--t-h3`, and the closed streets in one line. Rows are separated by 1 px lines, not cards.

### 5.7 PDF annexe (A4/A3 landscape)

```
┌─────────────────────────────────────────────────────────────────┐
│ Annexe à l'arrêté n° ____     Brocante de printemps            │
│ samedi 12 avril 2027, 6 h – 19 h                     v3 · 2/04 │
├───────────────────────────────────────────┬─────────────────────┤
│                                           │ Légende             │
│                                           │ ░▒ Rue fermée       │
│           map (70 % width)                │ ━▶ Déviation        │
│                                           │ ■1 Panneau          │
│                                       N ↑ │                     │
│ 0───100 m                                 │ Rues fermées …      │
│                                           │ Déviations …        │
├───────────────────────────────────────────┴─────────────────────┤
│ Données © contributeurs OpenStreetMap, BAN · Document de        │
│ préparation ; seul l'arrêté signé fait foi.                     │
└─────────────────────────────────────────────────────────────────┘
```

The print style uses pure black for slate, stripes at 2× density, and chevrons at 40 px intervals so it survives photocopying.

## 6. Components

| Component | Notes |
|---|---|
| Button, primary | Yellow background, slate text, 8 px radius, 44 px high, Archivo wdth 100 wght 650 16 px. Only **one** primary per view, and it is always the step's main action. |
| Button, secondary | Paper background, 1.5 px slate border |
| Button, quiet | Text only, river blue, underline on hover |
| Button, danger | Paper background, red border and red text (delete, cancel the event) |
| Segmented control | Profile switcher; selected segment is slate with paper text |
| Status | A dot plus text: Brouillon (slate-3), À valider (yellow dot with slate ring), Validé (green), Publié / En cours (red pulse dot only for *En cours*), Terminé (slate-3), Annulé (red, struck dot) |
| Street row | `--t-street` name, then time window and exceptions in `--t-small`. Click focuses the map |
| Warning row | 4 px left rule in severity colour, title, explanation, action ("Voir sur la carte") |
| Sign panel | Yellow surface, 3 px slate inner border inset 4 px, 6 px radius. Used for the public title, date chips and the map's *déviation* markers. **Not** a general card style |
| Bottom sheet (mobile) | 16 px top radius, drag handle, three heights (peek 96 px, half, full) |
| Toast | Slate background, paper text, bottom-left, 4 s, text matches the action ("Événement publié") |
| Empty state | One sentence and the action. "Aucune rue fermée. Cliquez sur une rue de la carte pour la fermer." |

## 7. Motion

One orchestrated moment, everything else immediate:

- **Detours drawing in.** After *Calculer les déviations*, each detour line draws from its divergence point to its end over 700 ms (ease-out), starting in sequence 80 ms apart, followed by the chevrons fading in. This shows *where the traffic now goes*, which is the point of the product.
- Responses to actions: panel step changes 160 ms crossfade; bottom sheet 220 ms; map fly-to on row click 600 ms.
- No entrance animations on page load, and no hover animation on rows.
- `prefers-reduced-motion: reduce` makes all of the above instant (lines appear fully drawn).

## 8. Accessibility (RGAA 4.1 / WCAG 2.1 AA)

- Contrast: see §3.1. Automated check in CI.
- Focus: 3 px river-blue ring with a 2 px paper offset, never removed.
- Every map meaning is shown as a pattern or shape (§4.1) **and** in a text list (§5).
- Map container has `role="application"` only while in closure mode, otherwise `role="region"` with a label. The lists are the accessible source of truth.
- Language: `lang="fr"` on the document. English OSM tag names never appear in the interface.
- Targets ≥ 44 × 44 px on touch.
- Status changes and calculation results are announced through a polite live region ("Calcul terminé : 3 déviations, 2 alertes").
- Forms: visible labels, errors written next to the field and linked with `aria-describedby`.

## 9. Responsive behaviour

| Width | Editor | Public page |
|---|---|---|
| < 960 px | Not supported for editing; shows a read-only view with a message | Single column, map 55 vh, bottom sheet for map details |
| 960–1279 px | Panel 360 px | Two columns |
| ≥ 1280 px | Panel 400 px | Two columns, text max 640 px |

## 10. Design QA checklist (before each release)

- [ ] Only closures and detours are saturated on the map.
- [ ] The PDF is readable when printed in greyscale on a standard office printer.
- [ ] No all-caps labels, no single-word highlights in headings, no stat tiles.
- [ ] Each view has exactly one yellow primary button.
- [ ] All strings come from `fr.json`; there is no English in the interface.
- [ ] Keyboard-only path: create an event, add a closure via search, calculate, read the results.
- [ ] Reduced motion respected.
- [ ] Public page checked at 360 px and in a 200 % zoom.
