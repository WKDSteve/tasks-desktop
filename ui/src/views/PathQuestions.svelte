<script lang="ts">
  // Questions for the self check of a learning path, proposed by ai-desktop (the text, the sending and the waiting:
  // PathAsk). The proposals come unticked; the ticked ones are written by the engine (`path_questions`). Loaded only when
  // the person opens it (PathsView). A proposal is foreign text, drawn as text.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Op } from '../lib/api';
  import type { PathDocument } from '../lib/contract';
  import { readProposals, type Proposal } from '../lib/pathQuestions';
  import { markHidden } from '../lib/text';
  import PathAsk from './PathAsk.svelte';
  import { questionsWord, type QuestionsWord } from './pathQuestionsWords';

  let {
    app,
    doc,
    busy,
    send,
    onclose,
  }: {
    app: App;
    doc: PathDocument;
    busy: boolean;
    /** Sends the operation; resolves to whether the engine wrote it. */
    send: (op: Op) => Promise<boolean>;
    onclose: () => void;
  } = $props();
  const w = (key: QuestionsWord, params: Record<string, string | number> = {}) => questionsWord(app.lang, key, params);

  const hub = untrack(() => app.env.hub);
  const pathId = untrack(() => doc.path.id);
  let questions = $state.raw<Proposal[]>([]);
  let ticked = $state<number[]>([]);
  // The labels of the points as they were when the text went out: a proposal names a point by its number then.
  let labels = $state.raw(new Map<number, string>());

  async function write(): Promise<void> {
    if (busy) {
      app.tell('error', 'write.busy');
      return;
    }
    const add = questions.filter((_, i) => ticked.includes(i)).map((q) => q.question);
    if (add.length === 0) return;
    // The version read last: the engine only adds below the questions there are, and leaves out one it has.
    if (await send({ op: 'path_questions', id: pathId, add, if_match: doc.path.etag })) onclose();
  }
</script>

<PathAsk
  {app}
  path={pathId}
  etag={doc.path.etag}
  name="questions"
  load={(path) => hub.questionsText(path)}
  steps={{
    ask: (path, digest) => hub.askQuestions(path, digest),
    job: (id) => hub.questionsJob(id),
    confirm: (id) => hub.confirmQuestions(id),
    drop: (id) => hub.dropQuestions(id),
  }}
  read={(draft) => {
    const found = readProposals(draft);
    return found.length > 0 ? found : null;
  }}
  intro={(text) => w('intro', { have: text.have })}
  send={(text) => w('send', { n: text.count })}
  asking={w('asking')}
  onask={() => (labels = new Map(doc.nodes.map((n) => [n.index, n.label])))}
  onanswer={(found) => {
    questions = found;
    ticked = [];
  }}
  {onclose}
>
  {#snippet choose()}
    <fieldset data-hint={w('hint.choose')}>
      <legend>{w('choose')}</legend>
      <ul>
        {#each questions as q, i (i)}
          {@const label = q.point === undefined ? undefined : labels.get(q.point)}
          <li>
            <label>
              <input type="checkbox" value={i} bind:group={ticked} />
              <span>
                <bdi>{markHidden(q.question)}</bdi>
                {#if label !== undefined}<small><bdi>{w('point', { label: markHidden(label) })}</bdi></small>{/if}
              </span>
            </label>
          </li>
        {/each}
      </ul>
    </fieldset>
  {/snippet}
  {#snippet take()}
    <button type="button" class="primary" data-questions-take disabled={ticked.length === 0} aria-disabled={busy ? 'true' : undefined} onclick={() => void write()}
      >{w('add', { n: ticked.length })}</button
    >
  {/snippet}
</PathAsk>

<style>
  small {
    color: var(--muted);
    display: block;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0;
    min-width: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  label {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    overflow-wrap: anywhere;
  }
  /* The box keeps its size beside a long question. */
  label input {
    flex: none;
    margin-block: 0.1rem;
  }
  @media (pointer: coarse) {
    label {
      min-height: 2.75rem;
    }
  }
</style>
