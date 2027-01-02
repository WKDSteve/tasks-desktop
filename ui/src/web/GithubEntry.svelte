<script lang="ts">
  // "GitHub" on the way in of the web variant: the picker of the kit, over api.github.com itself. Nothing is asked before
  // the click that opens it. Without a token it shows the field for one; the token stays in `vault` (github-vault.ts).
  import GithubPicker from 'appkit-ui/GithubPicker.svelte';
  import GithubToken from 'appkit-ui/GithubToken.svelte';
  import { githubClientSource, githubWebLabels, githubWebTokenLabels } from 'appkit-ui/github';
  import { tokenTemplateUrl } from 'appkit-web/github';
  import type { DirHandleLike } from 'appkit-web/folder';
  import type { Key, Lang } from '../lib/i18n';
  import { entryTexts } from './entry-texts';
  import type { GithubVault } from './github-vault';

  let { vault, lang, onfolder }: { vault: GithubVault; lang: Lang; onfolder: (folder: DirHandleLike) => void } = $props();

  const t = (key: string) => entryTexts.t(lang, key as Key);
  let open = $state(false);
  let folder: DirHandleLike | null = null;

  const labels = $derived(githubWebLabels(t));
  const tokenLabels = $derived(githubWebTokenLabels(t));
  const day = $derived(new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }));
  const templateUrl = tokenTemplateUrl({ name: 'tasks-web', description: 'tasks-web: read a vault', write: false });

  const source = githubClientSource({
    client: async (signal) => vault.client(signal),
    chosen: async (repo, signal) => {
      folder = await vault.folder(repo.fullName, repo.defaultBranch, signal, (why) => t(`web.entry.github.${why}`));
    },
  });

  function closed(): void {
    open = false;
    const chosen = folder;
    folder = null;
    if (chosen) onfolder(chosen);
  }
</script>

{#snippet signIn(retry: () => void)}
  <GithubToken
    labels={tokenLabels}
    {templateUrl}
    onsave={(token) => {
      vault.use(token);
      retry();
    }}
  />
{/snippet}

<p class="github">
  <button type="button" onclick={() => (open = true)}>{t('web.entry.github')}</button>
  <span class="muted">{t('web.entry.github.hint')}</span>
</p>
<GithubPicker {open} {labels} {source} {signIn} formatDate={(at) => day.format(at)} onclose={closed} />

<style>
  .github {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 0.75rem;
  }
  .github .muted {
    flex: 1 1 16rem;
    color: var(--muted);
  }
</style>
