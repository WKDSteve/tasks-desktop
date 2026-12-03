<script lang="ts">
  // What a write did, in one line, and the way back when there is one. The toast and its regions are the kit's; the
  // page puts it at the bottom right and keeps its timer: after `app.toastHide` seconds it goes away by itself (0: it
  // stays until closed). While the pointer is on it or the focus is in it, it waits (WCAG 2.2.1): the time starts again
  // once both have left.
  import KitToast from 'appkit-ui/Toast.svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);
  const message = $derived(
    app.toast ? { kind: app.toast.kind, text: app.toast.text, undo: !!app.toast.undo } : null,
  );

  let hovered = $state(false);
  let focused = $state(false);

  $effect(() => {
    const shown = app.toast;
    const seconds = app.toastHide;
    if (!shown || seconds <= 0 || hovered || focused) return;
    const timer = setTimeout(() => {
      // Only the toast this timer was for: a newer one has a time of its own.
      if (app.toast === shown) app.dismissToast();
    }, seconds * 1000);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    // A new message is not held by a pointer that rested on the last one and left with it.
    if (!app.toast) {
      hovered = false;
      focused = false;
    }
  });
</script>

<div
  class="toast-place"
  role="presentation"
  onpointerenter={() => (hovered = true)}
  onpointerleave={() => (hovered = false)}
  onfocusin={() => (focused = true)}
  onfocusout={(e) => (focused = e.currentTarget.contains(e.relatedTarget as Node | null))}
>
  <KitToast
    toast={message}
    busy={app.answering}
    onundo={() => app.undo()}
    ondismiss={() => app.dismissToast()}
    labels={{ undo: t('write.undo'), dismiss: t('write.dismiss') }}
  />
</div>

<style>
  /* The kit puts its toasts at the bottom left; this page wants them at the bottom right. The wrapper itself takes no
     room: the toasts are fixed to the window. */
  .toast-place {
    display: contents;
  }
  .toast-place :global(.toasts.toasts) {
    left: auto;
    right: 1rem;
  }
</style>
