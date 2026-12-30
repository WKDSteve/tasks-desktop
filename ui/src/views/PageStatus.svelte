<script lang="ts" module>
  /** What the page knows of its keys, for the field "Keys and help". */
  export interface PageKeys {
    /** The view whose keys hold now; null in a window of one task, where a view's keys do not reach. */
    view: View | null;
    name: string;
    /** Where the keys after the prefix go: the views and areas that are offered. */
    goes: readonly { key: string; label: string }[];
    ondocs: () => void;
  }
</script>

<script lang="ts">
  // The status bar of the page: the states that last (which vault, the connection, a vault behind its server, conflict
  // copies, old claims, a browser that cannot write), one field each, in the kit's bar. What a field means stands in the
  // popover it opens; when it appears it is told once (`say`). A banner over the view is only what the person has to act
  // on (the hub ended, folders that could not be read).
  import StatusBar from 'appkit-ui/StatusBar.svelte';
  import type { StatusField } from 'appkit-ui/shell';
  import type { App, View } from '../lib/app.svelte';
  import { ago, translate, type Key } from '../lib/i18n';
  import { shownVault } from '../lib/vaultMenu';
  import { vaultSyncLines } from '../lib/vaultSync';
  import Lazy from './Lazy.svelte';
  import VaultSyncText from './VaultSyncText.svelte';

  let { app, keys }: { app: App; keys: PageKeys } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  /** A text with a number: one has its own words. */
  const counted = (key: 'footer.sync.behind' | 'footer.copies', n: number) => t(n === 1 ? `${key}_one` : key, { n });

  /** The hub is gone (its banner stands over the view), the list from the cache, a stream the hub refused (too many windows), or how the stream is. */
  const conn = $derived.by(() => {
    if (app.hubState !== 'here') return 'offline';
    if (app.cachedAt !== null) return 'cached';
    return app.streamsFull && app.connection !== 'live' ? 'full' : app.connection;
  });
  const TONES = { live: 'ok', reconnecting: 'busy', offline: 'error', cached: 'warn', full: 'warn' } as const;
  const age = $derived(app.cachedAt === null ? '' : ago(app.lang, Date.now() - app.cachedAt));
  const sync = $derived(app.vaultSyncState.doc);
  // A hub that is gone knows nothing any more: its own notice stands over the view.
  const syncLines = $derived(app.hubState === 'here' ? vaultSyncLines(sync) : []);
  const copies = $derived(app.snapshot?.sync_conflicts ?? []);

  const fields = $derived.by((): StatusField[] => {
    const vault = shownVault(app);
    const list: StatusField[] = [];
    if (vault !== undefined)
      list.push({
        id: 'vault',
        label: t('footer.vault'),
        text: vault,
        hint: t('menu.vault_info', { areas: new Set(app.tasks.map((x) => x.area)).size, tasks: app.tasks.length }),
      });
    const said = t(`conn.${conn}` as Key);
    list.push({
      id: 'hub',
      label: t('footer.connection'),
      text: app.hubState === 'replaced' ? t('footer.replaced') : conn === 'cached' ? t('footer.cached', { age }) : said,
      tone: TONES[conn],
      hint: app.hubState === 'replaced' ? '' : t(`hint.ui.conn.${conn}` as Key),
      ...(conn === 'cached' ? { popover: stale } : {}),
      // Without the age: it changes, and would be told again. A hub that is gone is told by its banner.
      ...(conn === 'live' || conn === 'reconnecting' || app.hubState !== 'here' ? {} : { say: said }),
    });
    if (app.readOnly)
      list.push({ id: 'readonly', label: t('footer.write'), text: t('footer.readonly'), tone: 'warn', popover: readonly, say: t('web.readonly.banner') });
    if (syncLines.length > 0)
      list.push({
        id: 'sync',
        label: t('footer.sync'),
        text: sync?.state === 'known' ? counted('footer.sync.behind', sync.behind) : t('footer.sync.unknown'),
        tone: 'warn',
        popover: behind,
        say: syncLines.map((line) => t(line.key, { n: line.n ?? 0 })).join(' '),
      });
    if (copies.length > 0)
      list.push({ id: 'copies', label: t('footer.sync_service'), text: counted('footer.copies', copies.length), tone: 'warn', popover: copied, say: t('synccopies.count', { n: copies.length }) });
    if (app.cachedAt === null && app.claimsFresh.old)
      list.push({
        id: 'claims',
        label: t('footer.claims'),
        text: app.claimsFresh.age === null ? t('footer.claims.unknown') : t('footer.claims.old', { age: ago(app.lang, app.claimsFresh.age) }),
        tone: 'warn',
        // Not told: its age changes with the clock, and nothing is lost by hearing it on the field.
        popover: claims,
      });
    // The last at the near end: it comes and goes, and moves none of the others.
    const work = app.env.work;
    const first = work?.shown[0];
    if (work && first !== undefined && app.hubState === 'here')
      list.push({
        id: 'work',
        label: t('footer.work'),
        text: work.shown.map((kind) => t(`work.${kind}`)).slice(0, 2).join(', ') + (work.shown.length > 2 ? ' …' : ''),
        tone: 'busy',
        hint: t('footer.work.hint'),
        ...(work.told ? { say: t(`work.${work.told}`) } : {}),
      });
    // Last at the far end, the same place in every view.
    list.push({ id: 'help', label: t('footer.help'), text: t('footer.keys'), hint: t('footer.help.hint'), end: true, popover: help });
    return list;
  });
</script>

{#snippet stale()}<p class="status-text">{t('state.stale', { age })}</p>{/snippet}
{#snippet readonly()}<p class="status-text">{t('web.readonly.banner')}</p>{/snippet}
{#snippet behind()}<VaultSyncText {app} />{/snippet}
{#snippet copied(close: () => void)}<Lazy {app} load={() => import('./SyncCopies.svelte')} extra={{ close }} />{/snippet}
{#snippet claims()}<p class="status-text">{app.claimsFresh.text(app.lang)}</p>{/snippet}
{#snippet help(close: () => void)}<Lazy {app} load={() => import('./KeysHelp.svelte')} extra={{ keys, close }} />{/snippet}

<StatusBar {fields} />

<style>
  .status-text {
    max-width: 26rem;
    margin: 0.15rem 0;
  }
</style>
