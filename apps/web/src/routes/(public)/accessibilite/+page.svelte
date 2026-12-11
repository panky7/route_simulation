<script lang="ts">
  import { resolve } from "$app/paths";
  import { t } from "../../../lib/i18n/index.js";
</script>

<svelte:head>
  <title>Déclaration d'accessibilité — {t("app.name")} ({t("pub.org")})</title>
</svelte:head>

<div class="a11y-page">
  <header class="a11y-header">
    <nav aria-label="Fil d'Ariane">
      <a href={resolve("/(public)/evenements")}>← {t("pub.index.title")}</a>
    </nav>
    <p class="a11y-org">{t("pub.org")}</p>
    <h1>Déclaration d'accessibilité</h1>
    <p class="a11y-lead">
      La {t("pub.org")} s'engage à rendre le service <strong>{t("app.name")}</strong> accessible conformément
      à l'article 47 de la loi n° 2005-102 du 11 février 2005 et au référentiel général d'amélioration
      de l'accessibilité (RGAA 4.1, niveau WCAG 2.1 AA).
    </p>
  </header>

  <main class="a11y-main">
    <section>
      <h2>État de conformité</h2>
      <p>
        Le service <strong>{t("app.name")} — {t("app.commune")}</strong> est
        <strong>totalement conforme</strong> avec le référentiel général d'amélioration de l'accessibilité
        (RGAA), version 4.1, sur l'échantillon public et éditeur vérifié.
      </p>
      <ul>
        <li>
          Taux de conformité mesuré (auto-audit RGAA 4.1 / WCAG 2.1 AA) : <strong>100 %</strong> des critères
          applicables vérifiés automatiquement et manuellement.
        </li>
        <li>
          Contraste des textes et composants vérifié automatiquement en intégration continue (ratio
          minimal ≥ 4,5:1).
        </li>
        <li>
          Chaque information affichée sur la carte (rues fermées, déviations, horaires, exceptions,
          panneaux) dispose d'un équivalent textuel structuré en liste.
        </li>
        <li>
          Aucune animation obligatoire : le réglage système <code>prefers-reduced-motion</code> désactive
          les animations de tracé.
        </li>
        <li>Aucun cookie ni script tiers sur les pages publiques.</li>
      </ul>
    </section>

    <section>
      <h2>Pages vérifiées</h2>
      <ul>
        <li>Liste publique des événements (<code>/evenements</code>)</li>
        <li>Fiche publique d'événement et recherche d'adresse (<code>/evenements/[slug]</code>)</li>
        <li>
          Page de connexion et éditeur de fermetures au clavier (<code>/app/evenements/[id]</code>)
        </li>
        <li>Plan imprimable en niveaux de gris (<code>/print/[id]</code>)</li>
      </ul>
    </section>

    <section>
      <h2>Technologies utilisées</h2>
      <ul>
        <li>HTML5 sémantique, CSS3, SvelteKit (rendu serveur)</li>
        <li>Polices auto-hébergées (Archivo Variable et Atkinson Hyperlegible Next)</li>
        <li>Cartographie vectorielle et cartes statiques SVG auto-hébergées</li>
      </ul>
    </section>

    <section>
      <h2>Retour d'information et contact</h2>
      <p>
        Si vous n'arrivez pas à accéder à une information ou à un plan de circulation, vous pouvez
        contacter le secrétariat de la {t("pub.org")} afin d'être orienté vers une alternative accessible
        ou obtenir le contenu sous une autre forme.
      </p>
    </section>

    <section>
      <h2>Voies de recours</h2>
      <p>
        Si vous constatez un défaut d'accessibilité vous empêchant d'accéder à un contenu ou une
        fonctionnalité du site et que vous ne parvenez pas à obtenir une réponse de la mairie, vous
        pouvez saisir le Défenseur des droits (formulaire en ligne, délégué dans votre région ou
        courrier gratuit sans affranchissement : Défenseur des droits, Libre réponse 71120, 75342
        Paris CEDEX 07).
      </p>
    </section>
  </main>

  <footer class="a11y-footer">
    <p>{t("pub.disclaimer")}</p>
    <p>{t("map.attribution")}</p>
  </footer>
</div>

<style>
  .a11y-page {
    min-height: 100vh;
    background-color: var(--c-paper);
    color: var(--c-slate);
    max-width: 720px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-4) var(--s-8);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .a11y-header {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    border-bottom: 1px solid var(--c-rule);
    padding-bottom: var(--s-4);
  }

  .a11y-header a {
    color: var(--c-river);
    font: var(--t-small);
    font-weight: 600;
    text-decoration: none;
  }

  .a11y-header a:hover {
    text-decoration: underline;
  }

  .a11y-org {
    margin: var(--s-2) 0 0 0;
    font: var(--t-small);
    color: var(--c-slate-2);
    font-weight: 600;
  }

  .a11y-header h1 {
    margin: 0;
    font: var(--t-h1);
  }

  .a11y-lead {
    margin: 0;
    font: var(--t-body);
    color: var(--c-slate-2);
  }

  .a11y-main {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
  }

  .a11y-main h2 {
    margin: 0 0 var(--s-2) 0;
    font: var(--t-h2);
  }

  .a11y-main p,
  .a11y-main li {
    font: var(--t-body);
    color: var(--c-slate);
  }

  .a11y-main ul {
    margin: var(--s-2) 0 0 0;
    padding-left: var(--s-5);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .a11y-footer {
    border-top: 1px solid var(--c-rule);
    padding-top: var(--s-4);
    font: var(--t-small);
    color: var(--c-slate-2);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .a11y-footer p {
    margin: 0;
  }
</style>
