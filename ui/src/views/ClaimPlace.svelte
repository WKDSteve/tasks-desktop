<script lang="ts">
  // The words of a claim in the detail: who, on which machine, where, until when (local time, the engine's UTC in the
  // hint), and what else the claim says: the machine that runs the work, the chat, the address. Each part only when the
  // claim has it, with a dot between two. The chat is no link: Claude's app documents none that opens an existing Code
  // session (only `claude://code/new`), so its command is offered to copy.
  import type { TaskEntry } from '../lib/contract';
  import { chatCommand, claimMachine, claimUntil, claimWhere } from '../lib/claims';
  import { translate, type Key, type Lang } from '../lib/i18n';

  let { claim, lang, copy }: { claim: NonNullable<TaskEntry['claim']>; lang: Lang; copy: (text: string) => Promise<boolean> } = $props();
  const t = (key: Key, values?: Record<string, string>): string => translate(lang, key, values);
  const machine = $derived(claimMachine(claim, lang));
  const where = $derived(claimWhere(claim, lang));
  const command = $derived(claim.session ? chatCommand(claim.session.id) : null);
  let said = $state('');

  async function copyCommand(text: string): Promise<void> {
    said = '';
    said = t((await copy(text)) ? 'claim.chat_copied' : 'claim.chat_copy_failed');
  }
</script>

{claim.by}{#if machine}{' · '}<span data-claim-part="machine">{machine}</span>{/if}{#if where}{' · '}<span data-claim-part="where">{where}</span>{/if} ·
<time datetime={claim.until} data-hint={t('claim.until_utc', { until: claim.until })}>{t('claim.until', { until: claimUntil(claim.until, lang) })}</time
>{#if claim.on}{' · '}<span data-claim-part="on">{t('claim.on', { host: claim.on })}</span>{/if}{#if claim.ip}{' · '}<span data-claim-part="ip">{claim.ip}</span
  >{/if}{#if claim.session}{' · '}<span data-claim-part="chat" data-hint={t('claim.chat_hint', { id: claim.session.id })}
    >{t('claim.chat', { name: claim.session.title ?? claim.session.id.slice(0, 8) })}</span
  >
  {#if command !== null}
    <button type="button" data-claim-copy data-hint={t('claim.chat_copy_hint', { command })} onclick={() => void copyCommand(command)}>{t('claim.chat_copy')}</button>
    <span role="status">{said}</span>
  {/if}
{/if}
