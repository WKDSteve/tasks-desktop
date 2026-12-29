<script lang="ts">
  // The badges and, below them, the rewards: two short lists about one thing on one page. The address of the rewards
  // (`#view=rewards`, the link of the overview) goes to their section. The badges above it are read meanwhile and push it
  // down, so the page follows the section until the person moves it themself.
  import type { App } from '../lib/app.svelte';
  import BadgesView from './BadgesView.svelte';
  import RewardsView from './RewardsView.svelte';

  let { app }: { app: App } = $props();

  // With the game off the badges say so for both. An engine without the rewards has the section only for its own address.
  const rewards = $derived(app.gamification && app.can('xp') && (app.view === 'rewards' || (app.can('paths_levels') && app.can('path_reward'))));

  let above = $state<HTMLElement | null>(null);
  let section = $state<HTMLElement | null>(null);

  $effect(() => {
    const [box, target] = [above, section];
    if (app.view !== 'rewards' || !box || !target) return;
    const show = () => target.scrollIntoView({ block: 'start' });
    const sizes = new ResizeObserver(show);
    const moved = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => {
      sizes.disconnect();
      for (const name of moved) window.removeEventListener(name, stop);
    };
    // the first call of the observer comes at once
    sizes.observe(box);
    for (const name of moved) window.addEventListener(name, stop, { passive: true });
    return stop;
  });
</script>

<div bind:this={above}><BadgesView {app} /></div>
{#if rewards}
  <div class="rewards-part" bind:this={section}><RewardsView {app} /></div>
{/if}

<style>
  .rewards-part {
    margin-block-start: 2rem;
  }
</style>
