# Interface content (French) — Déviation

All user-facing text lives here and in `src/lib/i18n/fr.json`. Keys below match the JSON keys. **No interface string is written directly in a component.**

## 1. Voice

- **Clair et pratique.** Short sentences, everyday verbs. "Fermer la rue", not "Procéder à la fermeture de la voie".
- **Vouvoiement** everywhere.
- **Sentence case** ("Calculer les déviations", not "Calculer Les Déviations").
- **The interface speaks, not a person.** Errors say what happened and what to do. They do not apologise ("Désolé…") and are never vague ("Une erreur est survenue").
- **One action, one name.** The button "Publier" produces the toast "Événement publié" and the status "Publié".
- **No technical vocabulary.** Never show "OSM way", "edge", "node", "tag", "graph", "API". Say "rue", "tronçon", "carrefour", "données".
- **French typography.** Narrow no-break space (U+202F) before `: ; ! ?` and before units; comma decimal ("1,2 km"); times "7 h 30"; French quotation marks « … » with no-break spaces.

## 2. Vocabulary (use these words, always)

| Concept | Word in the interface | Avoid |
|---|---|---|
| Event | événement | manifestation (OK in arrêté text), event |
| Closed section | rue fermée / fermeture | coupure, blocage, segment |
| Part of a street between two junctions | tronçon | segment, arc |
| Detour | déviation | itinéraire bis (only in public "Comment circuler") |
| Entry point of the study area | entrée de commune | gateway, porte |
| Residents of a closed street | riverains | habitants concernés |
| Emergency services | secours | services d'urgence |
| Heavy vehicle | poids lourd (PL in tight spaces) | camion |
| Warning that must be fixed | alerte bloquante | erreur critique |
| Warning to check | à vérifier | avertissement |
| Local data fix | correction locale | override, surcharge |
| Approval | validation / valider | approbation |

## 3. Navigation and global

| Key | Text |
|---|---|
| `app.name` | Déviation |
| `app.commune` | Château-Landon |
| `nav.events` | Événements |
| `nav.corrections` | Corrections |
| `nav.settings` | Réglages |
| `nav.account` | Mon compte |
| `nav.signout` | Se déconnecter |
| `map.attribution` | © les contributeurs d'OpenStreetMap |
| `data.date` | Données cartographiques du {date} |
| `data.stale` | Les données cartographiques datent de plus de 60 jours. Elles seront mises à jour à la prochaine actualisation automatique. |

## 4. Sign-in

| Key | Text |
|---|---|
| `auth.title` | Connexion |
| `auth.email.label` | Adresse e-mail |
| `auth.submit` | Recevoir un lien de connexion |
| `auth.sent` | Un lien de connexion a été envoyé à {email}. Il est valable 15 minutes. |
| `auth.expired` | Ce lien a expiré. Demandez-en un nouveau. |
| `auth.unknown` | Cette adresse n'a pas de compte. Contactez l'administrateur de l'application. |
| `auth.ratelimit` | Trop de demandes pour cette adresse. Réessayez dans 15 minutes. |

## 5. Events list (editor)

| Key | Text |
|---|---|
| `events.title` | Événements |
| `events.new` | Nouvel événement |
| `events.duplicate` | Dupliquer |
| `events.templates` | Modèles |
| `events.empty` | Aucun événement pour le moment. Créez le premier, ou dupliquez un modèle. |
| `events.filter.upcoming` | À venir |
| `events.filter.past` | Passés |

### Event types

marché · brocante · fête · course ou défilé · cérémonie · travaux · autre

*(Display as a select list; the middle dots here are only for this document.)*

### Statuses

| Key | Text |
|---|---|
| `status.brouillon` | Brouillon |
| `status.a_valider` | À valider |
| `status.valide` | Validé |
| `status.publie` | Publié |
| `status.en_cours` | En cours |
| `status.termine` | Terminé |
| `status.annule` | Annulé |

## 6. Event editor

| Key | Text |
|---|---|
| `event.name.label` | Nom de l'événement |
| `event.name.hint` | Par exemple : Brocante de printemps |
| `event.type.label` | Type |
| `event.organiser.label` | Organisateur |
| `event.start.label` | Début |
| `event.end.label` | Fin |
| `event.description.label` | Description (visible sur la page publique) |
| `event.saved` | Enregistré |
| `event.back` | Événements |

### Steps

| Key | Text |
|---|---|
| `step.closures` | Fermetures |
| `step.detours` | Déviations |
| `step.alerts` | Alertes |
| `step.signs` | Panneaux |

### Closures

| Key | Text |
|---|---|
| `closure.search.placeholder` | Rechercher une rue… |
| `closure.empty` | Aucune rue fermée. Cliquez sur une rue de la carte pour la fermer, ou recherchez-la ci-dessus. |
| `closure.hint.extend` | Maj + clic pour prolonger la fermeture jusqu'à une autre rue. |
| `closure.window.label` | Horaires de fermeture |
| `closure.window.same` | Mêmes horaires que l'événement |
| `closure.direction.label` | Sens fermé |
| `closure.direction.both` | Les deux sens |
| `closure.direction.one` | Un seul sens : vers {direction} |
| `closure.exceptions.label` | Peuvent passer |
| `closure.exceptions.riverains` | Riverains |
| `closure.exceptions.secours` | Secours |
| `closure.exceptions.bus` | Bus et transport scolaire |
| `closure.exceptions.livraisons` | Livraisons |
| `closure.remove` | Rouvrir cette rue |
| `closure.removed` | Rue rouverte. |
| `closure.undo` | Annuler |
| `closure.rd` | Route départementale : coordination avec le Département à prévoir. |
| `closure.overlap` | Un autre événement ferme des rues proches au même moment : {name}, {dates}. |

### Calculation

| Key | Text |
|---|---|
| `calc.run` | Calculer les déviations |
| `calc.running` | Calcul en cours… |
| `calc.done.live` | Calcul terminé : {detours} déviations, {alerts} alertes. |
| `calc.outdated` | Les fermetures ont changé. Les résultats seront mis à jour automatiquement. |
| `calc.failed` | Le calcul n'a pas pu aboutir. Rechargez la page ; vos fermetures sont enregistrées. |

### Detours

| Key | Text |
|---|---|
| `profile.car` | Voiture |
| `profile.hgv` | Poids lourd / bus |
| `profile.emergency` | Secours |
| `detour.row` | {from} → {to} |
| `detour.delta` | + {km} km, + {min} min |
| `detour.via` | par {streets} |
| `detour.none` | Aucun trajet n'est dévié pour ce type de véhicule. |
| `detour.load.title` | Rues qui reçoivent la déviation |
| `detour.load.low` | faible |
| `detour.load.medium` | moyen |
| `detour.load.high` | fort |
| `detour.load.help` | Indique combien de trajets déviés empruntent cette rue. Ce n'est pas un comptage de véhicules. |
| `detour.force` | Imposer un itinéraire |
| `detour.force.hint` | Cliquez sur la rue par laquelle la déviation doit passer. |

### Alerts

| Key | Text |
|---|---|
| `alert.blocking` | Alertes bloquantes |
| `alert.check` | À vérifier |
| `alert.none` | Aucune alerte. |
| `alert.noRoute` | Plus aucun itinéraire entre {from} et {to}. Rouvrez une rue ou ajoutez une exception. |
| `alert.unreachable` | {count} adresses ne sont plus accessibles en voiture : {street}. |
| `alert.place` | {place} n'est plus accessible. |
| `alert.placeSlow` | Accès à {place} rallongé de {min} min. |
| `alert.hgv.narrow` | {street} : largeur limitée à {width} m. Les poids lourds et bus ne peuvent pas emprunter cette déviation. |
| `alert.hgv.weight` | {street} : limité à {weight} t. |
| `alert.hgv.height` | {street} : hauteur limitée à {height} m. |
| `alert.hgv.forbidden` | {street} : interdit aux poids lourds. |
| `alert.hgv.unknown` | {street} : largeur inconnue. À vérifier sur place avant de faire passer poids lourds et bus. |
| `alert.emergency.time` | Accès des secours rallongé de {min} min pour {count} adresses ({streets}). |
| `alert.emergency.none` | Les secours ne peuvent plus atteindre {count} adresses. Ajoutez l'exception « Secours » sur une fermeture. |
| `alert.checked` | Vérifié |
| `alert.comment` | Commentaire (facultatif) |
| `alert.show` | Voir sur la carte |
| `alert.cannotSend` | Corrigez les alertes bloquantes avant d'envoyer pour validation. |

### Signs

| Key | Text |
|---|---|
| `sign.type.barree` | Route barrée |
| `sign.type.deviation` | Déviation |
| `sign.type.rappel` | Rappel déviation |
| `sign.type.info` | Information préalable |
| `sign.add` | Ajouter un panneau |
| `sign.move.hint` | Faites glisser le panneau sur la carte pour le déplacer. |
| `sign.delete` | Supprimer le panneau |
| `sign.export.pdf` | Liste des panneaux (PDF) |
| `sign.export.csv` | Liste des panneaux (CSV) |
| `sign.facing` | Face à la circulation venant de {direction} |

## 7. Workflow

| Key | Text |
|---|---|
| `wf.send` | Envoyer pour validation |
| `wf.sent` | Envoyé pour validation. Les élus concernés ont reçu un e-mail. |
| `wf.approve` | Valider |
| `wf.approved` | Événement validé |
| `wf.return` | Renvoyer avec un commentaire |
| `wf.return.label` | Ce qui doit être modifié |
| `wf.returned` | Événement renvoyé à {name}. |
| `wf.publish` | Publier |
| `wf.published` | Événement publié |
| `wf.publish.confirm` | L'arrêté est-il signé ? La page publique sera visible par tous. |
| `wf.cancel` | Annuler l'événement |
| `wf.cancelled` | Événement annulé |
| `wf.editAfterApproval` | Cet événement a été validé. Le modifier le repasse en brouillon et demandera une nouvelle validation. |
| `wf.notes` | Retour d'expérience |
| `wf.notes.hint` | Ce qui a bien ou mal fonctionné. Ces notes seront reprises si l'événement est dupliqué. |

### Approval email

**Subject:** `À valider : {event}, {date}`

**Body:**
> Bonjour,
>
> {author} a préparé le plan de circulation de l'événement « {event} » ({dates}).
>
> {closures} rues fermées, {detours} déviations, {alerts} alertes vérifiées.
>
> Consulter et valider : {link}
>
> Déviation, Mairie de Château-Landon

## 8. Exports

| Key | Text |
|---|---|
| `export.title` | Exporter |
| `export.pdf.a4` | Plan pour l'arrêté (PDF, A4) |
| `export.pdf.a3` | Plan pour l'arrêté (PDF, A3) |
| `export.png` | Image de la carte (PNG) |
| `export.geojson` | Données (GeoJSON) |
| `export.qr` | QR code de la page publique |
| `export.pdf.heading` | Annexe à l'arrêté n° {number} |
| `export.legend` | Légende |
| `export.legend.closure` | Rue fermée |
| `export.legend.oneway` | Rue fermée dans un sens |
| `export.legend.detour` | Déviation |
| `export.legend.sign` | Panneau |
| `export.version` | Version {v}, exportée le {date} |

## 9. Public pages

| Key | Text |
|---|---|
| `pub.org` | Mairie de Château-Landon |
| `pub.index.title` | Circulation pendant les événements |
| `pub.index.current` | En ce moment |
| `pub.index.upcoming` | À venir |
| `pub.index.past` | Terminés récemment |
| `pub.index.empty` | Aucune fermeture de rue prévue pour le moment. |
| `pub.status.upcoming` | À venir |
| `pub.status.current` | En cours |
| `pub.status.finished` | Terminé |
| `pub.status.cancelled` | Annulé : les rues restent ouvertes. |
| `pub.closed.title` | Rues fermées |
| `pub.closed.row` | {street}, {window}{exceptions} |
| `pub.closed.except` | , sauf {list} |
| `pub.howto.title` | Comment circuler |
| `pub.howto.row` | Depuis {from} vers {to} : suivez la déviation par {streets}. |
| `pub.address.title` | Mon adresse est-elle concernée ? |
| `pub.address.placeholder` | Numéro et rue |
| `pub.address.closed` | Votre rue est fermée {window}. En tant que riverain, vous pouvez passer : présentez-vous au point de contrôle. |
| `pub.address.closedNoException` | Votre rue est fermée {window}. Garez-vous avant la fermeture ou prévoyez de partir avant {start}. |
| `pub.address.near` | Votre rue n'est pas fermée, mais une déviation y passe : la circulation sera plus importante. |
| `pub.address.ok` | Votre adresse n'est pas concernée. |
| `pub.address.notFound` | Adresse introuvable à Château-Landon. Vérifiez le numéro et le nom de la rue. |
| `pub.pdf` | Télécharger le plan (PDF) |
| `pub.ics` | Ajouter à mon agenda |
| `pub.arrete` | Arrêté n° {number} du {date} |
| `pub.contact` | Une question ? Mairie de Château-Landon, {phone} |

### Disclaimer (PDF and public page)

> Document d'information préparé par la mairie. Seul l'arrêté municipal signé fait foi. Respectez la signalisation mise en place sur le terrain.

## 10. Corrections and settings

| Key | Text |
|---|---|
| `cor.title` | Corrections locales |
| `cor.intro` | Les données cartographiques viennent d'OpenStreetMap. Si une rue est mal décrite, corrigez-la ici : la correction s'applique immédiatement aux calculs. |
| `cor.add` | Corriger une rue |
| `cor.field.oneway` | Sens de circulation |
| `cor.field.hgv` | Interdit aux poids lourds |
| `cor.field.width` | Largeur maximale (m) |
| `cor.field.weight` | Poids maximal (t) |
| `cor.field.height` | Hauteur maximale (m) |
| `cor.field.deadend` | Impasse |
| `cor.field.reason` | Pourquoi cette correction ? |
| `cor.osmValue` | Dans OpenStreetMap : {value} |
| `cor.matchesOsm` | OpenStreetMap est maintenant à jour pour cette rue. Vous pouvez supprimer la correction. |
| `cor.orphan` | Cette rue n'existe plus dans les données. Vérifiez la correction. |
| `set.station` | Centre de secours de référence |
| `set.threshold` | Alerte si l'accès des secours est rallongé de plus de {min} min |
| `set.places` | Lieux sensibles |
| `set.entries` | Entrées de commune |

## 11. Date and number formats

| Case | Format | Example |
|---|---|---|
| Single day | `{weekday} {d} {month} {yyyy}, {h1} – {h2}` | samedi 12 avril 2027, 6 h – 19 h |
| Multiple days | `du {weekday} {d} au {weekday} {d} {month} {yyyy}` | du vendredi 13 au dimanche 15 juin 2027 |
| Time | `{h} h` or `{h} h {mm}` | 7 h, 7 h 30 |
| Short date (lists) | `{wd}. {d} {mon}` | sam. 12 avr. |
| Distance | < 1 km in m, otherwise km with one decimal | 650 m, 1,4 km |
| Added time | `+ {n} min`, rounded to 0,5 | + 3 min, + 1,5 min |

Use `Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' })`, then apply the "7 h 30" hour style with a small formatter, since `Intl` outputs "07:30".
