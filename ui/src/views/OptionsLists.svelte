<script lang="ts">
  // The tab "Lists" of the dialog Options: how the rows of the lists look (stripes, learning tasks, the actions at the
  // end of a row, the icons of the categories). Every change counts at once and is kept in this browser.
  import { DENSITIES, type App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { ROW_ACTIONS, toggleRowAction } from '../lib/rowActions';
  import { categoryIconRows, categoryIconsOf, isOneGrapheme, ownIcon, withCategoryIcon } from '../lib/icons';
  import EmojiPicker from 'appkit-ui/EmojiPicker.svelte';
  import { emojiPickerLabels } from 'appkit-ui/emoji';
  import { tick } from 'svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  /** The categories the setting "Icons of the categories" offers: those with an icon, then the vault's. */
  const iconRows = $derived(categoryIconRows(app.categoryIconPrefs, app.ranges.categories));
  /** What stands in a field of an icon that is not one character, by category: shown with a word, not taken. */
  let wrongIcons = $state<Record<string, string>>({});
  /** The icon each field shows: the one chosen, also while the step is off. */
  const chosenIcons = $derived(categoryIconsOf(app.categoryIconPrefs, true));

  /** The category whose icon the emoji picker chooses now (and the number of its row, for the focus after it). */
  let picking = $state<{ category: string; row: number } | null>(null);
  const pickerLabels = $derived(emojiPickerLabels((key) => t(key as Key)));

  /** The picker closed: the focus goes back to the button of its row. */
  async function pickerClosed(): Promise<void> {
    const row = picking?.row;
    picking = null;
    await tick();
    if (row !== undefined) document.getElementById(`defaults-category-icon-${row}-pick`)?.focus();
  }

  /** One character or nothing is the icon of `category` at once; anything else waits in the field with a word. */
  function takeIcon(category: string, text: string): void {
    const icon = text.trim();
    const rest: Record<string, string> = Object.create(null);
    for (const [c, wrongText] of Object.entries(wrongIcons)) if (c !== category) rest[c] = wrongText;
    if (icon === '' || isOneGrapheme(icon)) {
      wrongIcons = rest;
      app.setCategoryIcons(withCategoryIcon(app.categoryIconPrefs, category, icon));
    } else {
      rest[category] = text;
      wrongIcons = rest;
    }
  }
</script>

<fieldset data-testid="options-density">
  <legend>{t('options.density')}</legend>
  {#each DENSITIES as value (value)}
    <label class="check" data-hint={t(`hint.item.density.${value}` as Key)}>
      <input type="radio" name="options-density" checked={app.density === value} onchange={() => app.setDensity(value)} />
      {t(`density.${value}` as Key)}
    </label>
  {/each}
</fieldset>

<fieldset>
  <legend>{t('options.rows')}</legend>
  <label class="check" data-hint={t('hint.item.menu.zebra')}>
    <input type="checkbox" checked={app.zebra} onchange={(e) => app.setZebra(e.currentTarget.checked)} />
    {t('menu.zebra')}
  </label>
  <label class="check" data-hint={t('hint.item.menu.hide_learning')}>
    <input type="checkbox" data-pref="hide-learning" checked={app.learningHidden} onchange={(e) => app.setLearningHidden(e.currentTarget.checked)} />
    {t('menu.hide_learning')}
  </label>
</fieldset>

<!-- The actions at the end of a row of a list: each for itself, none forced (lib/rowActions.ts). -->
<fieldset data-testid="defaults-row-actions">
  <legend>{t('menu.sec.row_actions')}</legend>
  {#each ROW_ACTIONS as action (action)}
    <label class="check" data-hint={t('hint.item.menu.rowact')}>
      <input
        type="checkbox"
        data-row-action-pref={action}
        checked={app.rowActions.shown.includes(action)}
        onchange={() => app.setRowActions(toggleRowAction(app.rowActions, action))}
      />
      {t(`menu.rowact.${action}`)}
    </label>
  {/each}
  <label class="check" data-hint={t('hint.item.menu.rowact.always')}>
    <input
      type="checkbox"
      data-row-action-pref="always"
      checked={app.rowActions.always}
      onchange={(e) => app.setRowActions({ ...app.rowActions, always: e.currentTarget.checked })}
    />
    {t('menu.rowact.always')}
  </label>
</fieldset>

<!-- The last step of the icons (lib/icons.ts): on or off, and one character per category or none. A text that is not one
     character is said at the field and not taken; the icon before stays. -->
<fieldset data-testid="defaults-category-icons">
  <legend>{t('defaults.sec.category_icons')}</legend>
  <label class="check" data-hint={t('hint.defaults.category_icons.on')}>
    <input
      type="checkbox"
      data-pref="category-icons"
      checked={app.categoryIconPrefs.on}
      onchange={(e) => app.setCategoryIcons({ ...app.categoryIconPrefs, on: e.currentTarget.checked })}
    />
    {t('defaults.category_icons.on')}
  </label>
  <p class="muted" id="defaults-category-icons-intro">{t('defaults.category_icons.intro')}</p>
  <div class="icons">
    {#each iconRows as category, i (category)}
      {@const wrongText = ownIcon(wrongIcons, category)}
      {@const wrong = wrongText !== undefined}
      <label for={`defaults-category-icon-${i}`} data-hint={t('hint.defaults.category_icon')}>{category}</label>
      <input
        id={`defaults-category-icon-${i}`}
        class="icon"
        type="text"
        data-category-icon={category}
        data-hint={t('hint.defaults.category_icon')}
        autocomplete="off"
        spellcheck="false"
        disabled={!app.categoryIconPrefs.on}
        value={wrongText ?? ownIcon(chosenIcons, category) ?? ''}
        aria-invalid={wrong ? 'true' : undefined}
        aria-describedby={wrong ? `defaults-category-icon-${i}-wrong` : 'defaults-category-icons-intro'}
        onfocus={(e) => e.currentTarget.select()}
        oninput={(e) => takeIcon(category, e.currentTarget.value)}
      />
      <!-- The choice from a list of emojis (appkit-ui EmojiPicker): it writes the field as typing does. -->
      <button
        type="button"
        class="pick"
        id={`defaults-category-icon-${i}-pick`}
        aria-label={t('defaults.category_icons.choose_for', { category })}
        data-hint={t('hint.defaults.category_icon.choose')}
        data-category-icon-pick={category}
        disabled={!app.categoryIconPrefs.on}
        onclick={() => (picking = { category, row: i })}>{t('defaults.category_icons.choose')}</button
      >
      {#if wrong}
        <span class="wrong" id={`defaults-category-icon-${i}-wrong`} role="alert">{t('defaults.category_icons.invalid')}</span>
      {:else}
        <span></span>
      {/if}
    {/each}
  </div>
  <!-- Escape in the picker closes the picker only: its key does not go on to the options around it. -->
  <div role="presentation" onkeydown={(e) => e.key === 'Escape' && picking && e.stopPropagation()}>
    <EmojiPicker
      open={picking !== null}
      lang={app.lang}
      labels={pickerLabels}
      onpick={(emoji) => {
        if (picking) takeIcon(picking.category, emoji);
      }}
      onclose={() => void pickerClosed()}
    />
  </div>
  <div class="row">
    <button
      type="button"
      onclick={() => {
        wrongIcons = {};
        app.setCategoryIcons({ on: app.categoryIconPrefs.on, changed: {} });
      }}
      disabled={Object.keys(app.categoryIconPrefs.changed).length === 0 && Object.keys(wrongIcons).length === 0}
      data-testid="defaults-category-icons-reset">{t('defaults.category_icons.reset')}</button
    >
  </div>
</fieldset>

<style>
  .icons {
    display: grid;
    grid-template-columns: minmax(6rem, max-content) 4rem max-content 1fr;
    gap: 0.35rem 0.5rem;
    align-items: center;
  }
  .icons input.icon {
    width: 100%;
    box-sizing: border-box;
    text-align: center;
    font-size: 1.1rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.2rem;
  }
  .icons input.icon[aria-invalid='true'] {
    border-color: var(--bad);
  }
  .icons input.icon:disabled {
    opacity: 0.6;
  }
  .wrong {
    color: var(--bad);
    font-size: 0.9rem;
  }
</style>
