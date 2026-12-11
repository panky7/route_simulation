# Business Architecture — Déviation (Château-Landon)

This document describes the business side of the product: who is involved, what capabilities the mairie needs, how the event-closure process works before and after the app, and how the service is governed, funded and run.

## 1. Business context

| | |
|---|---|
| Organisation | Mairie de Château-Landon (Seine-et-Marne, 77570), commune of about 3,000 inhabitants |
| Business function | Temporary traffic management for local events and roadworks |
| Legal basis | Maire's traffic police powers (CGCT L2213-1 and following), applied through a temporary *arrêté municipal* |
| Current tooling | Paper maps, staff knowledge, word processor |
| Sponsor | Maire or the adjoint in charge of voirie / vie associative (*to be named*) |
| Product owner | Project lead (citizen volunteer) |
| Key user | Secrétariat de mairie |

## 2. Stakeholder map

| Stakeholder | Role in the process | Interest | Influence | Engagement |
|---|---|---|---|---|
| Maire / adjoint voirie | Signs arrêtés, sponsor | High | High | Approves the plan; monthly check-in during build |
| Secrétariat de mairie | Prepares closures and the arrêté | High | Medium | Co-designs; tests every milestone |
| Services techniques | Install barriers and signs | High | Low | Validates the sign list format |
| Associations / comité des fêtes | Request closures | Medium | Medium | Asked for feedback on the request flow (v2) |
| Residents | Affected by closures | Medium | Low (individually) | Public page; feedback link |
| SDIS centre de secours, gendarmerie | Need access and information | High | High | Receive PDF; consulted on the emergency-access report |
| Bus / school transport operator | Must reroute | Medium | Medium | Receive PDF when bus routes are affected |
| Département de Seine-et-Marne | Manager of routes départementales | Low–Medium | High on RD | Coordination when an RD is closed |
| OSM contributors | Maintain the base data | Low | Medium | Corrections are fed back to OSM |
| Conseil municipal | Approves the use of the tool and its costs | Low | High | Short presentation at M1/M2 |

## 3. Capability map

Capabilities describe *what* the mairie must be able to do, regardless of tool. ● = supported by the app in v1, ◐ = partly, ○ = stays manual.

```
Gestion de la circulation temporaire
├── 1. Connaissance du réseau
│   ├── 1.1 Référentiel des voies (sens, accès, gabarits)        ●
│   ├── 1.2 Corrections locales et mise à jour                    ●
│   └── 1.3 Lieux sensibles (école, EHPAD, santé, arrêts de bus)  ●
├── 2. Planification d'événement
│   ├── 2.1 Recueil de la demande (organisateur)                  ○  (v2)
│   ├── 2.2 Définition des fermetures et créneaux                 ●
│   ├── 2.3 Calcul des déviations                                 ●
│   ├── 2.4 Analyse d'impact (accès, PL/bus, secours)             ●
│   └── 2.5 Plan de signalisation                                 ●
├── 3. Décision et acte juridique
│   ├── 3.1 Validation par l'élu                                  ●
│   ├── 3.2 Rédaction et signature de l'arrêté                    ○  (annexe produced by the app: ◐)
│   └── 3.3 Coordination Département (RD)                         ◐  (reminder only)
├── 4. Information
│   ├── 4.1 Information des habitants                             ●
│   ├── 4.2 Information des secours et transporteurs              ◐  (PDF; sending is manual)
│   └── 4.3 Affichage (panneau mairie, réseaux sociaux)           ◐  (QR code, image)
├── 5. Exécution terrain
│   ├── 5.1 Pose / dépose de la signalisation                     ◐  (sign list)
│   └── 5.2 Gestion des incidents le jour J                       ○
└── 6. Amélioration continue
    ├── 6.1 Retour d'expérience                                   ●
    └── 6.2 Modèles d'événements récurrents                       ●
```

## 4. Value stream: "From event request to streets reopened"

| Stage | Trigger | Actor | Output | Value for the commune |
|---|---|---|---|---|
| 1. Demande | Association or service asks for a closure | Organiser → Secrétariat | Event created (Brouillon) | Request captured, nothing forgotten |
| 2. Planification | Event created | Secrétariat | Closures, detours, warnings, signs | A safe, legal plan in minutes |
| 3. Validation | Plan sent for approval | Maire/adjoint | Approved plan | Informed decision |
| 4. Acte | Plan approved | Secrétariat, maire | Signed arrêté with the PDF annexe | Legal basis |
| 5. Information | Arrêté signed | Secrétariat | Public page, notices, PDFs sent to partners | Residents and emergency services prepared |
| 6. Exécution | Day before or day of the event | Services techniques | Signs and barriers in place | Event runs safely |
| 7. Clôture | Event finished | Secrétariat | Notes, status Terminé, template | Next edition is faster |

## 5. Business process — before and after

### 5.1 Current process (as-is)

```
Demande ─► Secrétaire regarde un plan papier ─► Se rend sur place / demande aux services techniques
       ─► Dessine la déviation à la main ─► Rédige l'arrêté ─► Signature
       ─► Affichage papier ─► Pose des panneaux (selon mémoire de l'agent) ─► Jour J
Pain points: site visits, depends on individual knowledge, problems found on the day,
             hand-drawn map hard to read, nothing reused next year.
```

### 5.2 Target process (to-be)

```mermaid
flowchart LR
  A[Demande reçue] --> B[Créer l'événement<br/>ou dupliquer un modèle]
  B --> C[Sélectionner les rues à fermer<br/>+ créneaux + exceptions]
  C --> D[Calculer les déviations]
  D --> E{Alertes ?}
  E -- oui --> F[Ajuster fermetures<br/>ou vérifier sur place la rue signalée]
  F --> D
  E -- non / acceptées --> G[Plan de signalisation]
  G --> H[Envoyer pour validation]
  H --> I{Élu valide ?}
  I -- non, commentaire --> C
  I -- oui --> J[Exporter PDF annexe<br/>+ liste des panneaux]
  J --> K[Arrêté signé]
  K --> L[Publier la page publique<br/>+ envoi secours / transporteur]
  L --> M[Pose des panneaux]
  M --> N[Jour J]
  N --> O[Marquer Terminé<br/>+ retour d'expérience]
```

### 5.3 Event status lifecycle

| Status | Meaning | Who can move it forward | Visible publicly |
|---|---|---|---|
| `brouillon` | Being prepared | Éditeur → À valider | No |
| `a_valider` | Waiting for the elected official | Valideur → Validé, or back to Brouillon | No |
| `valide` | Approved, arrêté in preparation | Éditeur → Publié | No |
| `publie` | Arrêté signed, information published | Automatic → En cours at start time | Yes |
| `en_cours` | Closures active | Automatic → Terminé at end time | Yes (highlighted) |
| `termine` | Over, notes can be added | Éditeur → Archivé | Yes for 30 days, then hidden |
| `annule` | Cancelled | Éditeur or valideur, from any status before `termine` | Yes, shown as "Annulé" if it was published |

## 6. Operating model

### 6.1 Roles and permissions

| Role (in app) | Typical person | Can |
|---|---|---|
| `lecteur` | Services techniques, other staff | View all events and export sign lists |
| `editeur` | Secrétariat | Create and edit events, manage corrections, publish validated events |
| `valideur` | Maire, adjoints | Everything an éditeur can do, plus approve or return plans |
| `admin` | Project lead | Manage accounts, settings, data refresh |

A small team means one person may hold several roles. The app still records *who* approved each event (audit trail).

### 6.2 Data stewardship

| Data | Source | Steward | Refresh |
|---|---|---|---|
| Road network | OpenStreetMap | Project lead (OSM fixes); app refreshes automatically | Monthly, automated, with a change report |
| Local corrections | Mairie | Secrétariat | When something changes on the ground |
| Addresses | BAN (adresse.data.gouv.fr) | Automatic | Quarterly |
| Sensitive places (école, EHPAD…) | OSM + mairie list | Secrétariat | Yearly review |
| Fire station location and emergency settings | Mairie / SDIS | Admin | Yearly review |
| Events | App | Secrétariat | Per event |

**Initial data check (milestone M0)** — a one-off session of about 2 hours with a staff member who knows the streets:
1. Compare the mairie's list of one-way streets (from past arrêtés) with OSM.
2. Mark narrow streets, low bridges and weight limits.
3. Fix OSM directly (project lead) and use local corrections for anything not suitable for OSM.

### 6.3 Support

- Level 1: the secrétariat uses the in-app help and a 2-page guide (PDF).
- Level 2: the project lead, by email, best effort.
- Fallback: if the app is unavailable, the latest PDF of each published event is still available as a download, and staff can return to the paper process.

## 7. Governance

| Topic | Rule |
|---|---|
| Legal authority | The **signed arrêté** is the only legal reference. The app is a preparation and information tool. Every PDF and public page says so. |
| Approval | No event can be published without approval from a `valideur`. |
| Accessibility | RGAA 4.1 audit before public launch; accessibility statement published on the site. |
| RGPD | Register entry in the mairie's *registre des traitements* (staff accounts, audit log). No personal data from residents in v1. No cookies other than the staff session. |
| Code ownership | Code under an open licence (EUPL-1.2 suggested), repository owned by or shared with the mairie, so the commune is not dependent on one person. |
| Change control | Changes to behaviour follow the spec-first workflow (`README.md`). Release notes are sent to the secrétariat. |

## 8. Cost and funding

| Item | Estimate | Note |
|---|---|---|
| Development | Volunteer time | — |
| Hosting (small VPS in France) | ~5–15 € / month | Prices to verify with the provider chosen |
| Domain / subdomain | 0 € if a subdomain of the mairie's domain | Otherwise ~10 € / year |
| Map data, addresses, tiles | 0 € | Open data, self-hosted tiles |
| Email sending (approvals) | 0 € at this volume | Use the mairie's existing provider, or a free tier |
| Accessibility audit | 0–1,500 € | Self-audit, or an external audit if required |

The business case is staff time saved per event, fewer problems on the day, and better information for residents, at near-zero running cost.

## 9. KPIs and review

Reviewed with the sponsor every quarter in the first year:

- Number of events planned in the app / total events with closures.
- Median time from creating an event to exporting the PDF (measured in the app).
- Number of warnings raised and how many led to a plan change.
- Problems reported on the day (post-event notes).
- Public page views per event.
- Data freshness: days since the last successful OSM refresh.
