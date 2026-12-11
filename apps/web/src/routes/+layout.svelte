<script lang="ts">
  import "@fontsource-variable/archivo/wdth.css";
  import "@fontsource/atkinson-hyperlegible-next/400.css";
  import "@fontsource/atkinson-hyperlegible-next/500.css";
  import "@fontsource/atkinson-hyperlegible-next/600.css";
  import "@fontsource/atkinson-hyperlegible-next/700.css";
  import "$lib/styles/tokens.css";
  import "$lib/styles/global.css";
  import type { Snippet } from "svelte";

  const { children }: { children: Snippet } = $props();
</script>

{@render children()}
