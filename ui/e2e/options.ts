// The options (OptionsDialog.svelte): the menu Options names the kinds of options, each opens the float on its
// tab. Shared by the hub's tests and those of the web variant.
import { expect, type Locator, type Page } from '@playwright/test';

const ENTRIES = {
  lang: /^(Language|Sprache) \.\.\.$/,
  look: /^(Appearance|Darstellung) \.\.\.$/,
  lists: /^(Lists|Listen) \.\.\.$/,
  behaviour: /^(Behaviour|Verhalten) \.\.\.$/,
  hub: /^Hub \.\.\.$/,
  messages: /^(Messages|Meldungen) \.\.\.$/,
  defaults: /^(Defaults|Standard-Einstellungen) \.\.\.$/,
  engine_vars: /^(Engine variables|Engine-Variablen) \.\.\.$/,
  reading: /^(Reading places|Lesestellen) \.\.\.$/,
  mail_account: /^(Mail account|Mail-Konto) \.\.\.$/,
  calendar_address: /^(Calendar address|Kalender-Adresse) \.\.\.$/,
  time_types: /^(Time types|Zeit-Typen) \.\.\.$/,
} as const;

export type OptionsTab = keyof typeof ENTRIES;

/** The dialog Options, open on `tab` through the menu (in either language). */
export async function openOptions(page: Page, tab: OptionsTab): Promise<Locator> {
  await page.getByRole('menuitem', { name: /^(Options|Optionen)$/ }).click();
  await page.getByRole('menuitem', { name: ENTRIES[tab] }).click();
  const dialog = page.getByTestId('options-dialog');
  await expect(dialog.locator(`[data-options-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
  return dialog;
}

/** Close the options with the x in their head. */
export async function closeOptions(page: Page): Promise<void> {
  const dialog = page.getByTestId('options-dialog');
  await dialog.locator('[data-options-close]').click();
  await expect(dialog).toBeHidden();
}

/** The tab of each switch the tests use, by its English name. */
const TAB_OF: Record<string, OptionsTab> = {
  Deutsch: 'lang',
  English: 'lang',
  System: 'look',
  Light: 'look',
  Dark: 'look',
  'Shorten area names (without wkdbook-)': 'look',
  'Counts in the choice of the areas': 'look',
  'Separate areas in lists': 'look',
  'Area filter in the top bar': 'look',
  'Zebra stripes in lists': 'lists',
  Keys: 'behaviour',
  'Save fields with a button': 'behaviour',
  'Ask before finishing a task': 'behaviour',
  'Start the hub at login': 'behaviour',
  'Keep the hub running in the background': 'behaviour',
  'Show AI functions': 'behaviour',
  'Notice on this PC for due reminders': 'messages',
};

/** Click the switch named `name` (English) in the dialog Options, on its tab, and close the dialog. */
export async function toggleOption(page: Page, name: string): Promise<void> {
  const tab = TAB_OF[name];
  if (!tab) throw new Error(`no tab known for the option "${name}" (e2e/options.ts)`);
  await setOption(page, tab, name);
}

/** The switch named `name` (English) in the dialog Options, open on its tab. Close it with `closeOptions`. */
export async function optionSwitch(page: Page, name: string): Promise<Locator> {
  const tab = TAB_OF[name];
  if (!tab) throw new Error(`no tab known for the option "${name}" (e2e/options.ts)`);
  const dialog = await openOptions(page, tab);
  return dialog.getByRole('checkbox', { name, exact: true }).or(dialog.getByRole('radio', { name, exact: true }));
}

/** Open the dialog on `tab`, click the switch named `name` (a checkbox or a radio button), close it again. */
export async function setOption(page: Page, tab: OptionsTab, name: string | RegExp): Promise<void> {
  const dialog = await openOptions(page, tab);
  await dialog.getByRole('checkbox', { name, exact: typeof name === 'string' }).or(dialog.getByRole('radio', { name, exact: typeof name === 'string' })).click();
  await closeOptions(page);
}
