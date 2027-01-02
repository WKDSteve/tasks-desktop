<script lang="ts">
  // A vault from a repository of GitHub: the picker of the kit over the routes of the hub. The hub asks `gh` and clones
  // with `git` on its machine; the page never sees a login. What follows a choice is the view's (`onchosen`): the first
  // start reads the page again, the dialog Vaults gets the folder (`path`) for its form.
  import GithubPicker from 'appkit-ui/GithubPicker.svelte';
  import { githubHubSource, githubPickerLabels } from 'appkit-ui/github';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';

  let { app, open, onchosen, onclose }: { app: App; open: boolean; onchosen: (path: string | null) => void; onclose: () => void } = $props();
  const t = (key: Key) => translate(app.lang, key);

  /** The hub's words for why a repository was not taken. */
  const REFUSED: Readonly<Record<string, Key>> = {
    no_vault: 'setup.page.github_no_vault',
    has_vault: 'setup.page.github_has_vault',
    not_opened: 'setup.page.github_not_opened',
  };

  const source = githubHubSource({
    post: (route, body, signal) => app.postGithub(route, body, signal),
    chosen: (answer) => onchosen(typeof answer['path'] === 'string' ? answer['path'] : null),
    signIn: true,
    refusal: (word) => t(Object.hasOwn(REFUSED, word) ? REFUSED[word]! : 'setup.page.vault_failed'),
  });
  const labels = $derived(githubPickerLabels((key) => t(key as Key)));
  const day = $derived(new Intl.DateTimeFormat(app.lang, { dateStyle: 'medium' }));
</script>

<GithubPicker {open} {labels} {source} formatDate={(at) => day.format(at)} {onclose} />
