// The kinds of options, in the order of the tabs of the options and of the menu Options. Kept apart from the float: the
// menu names them in the main chunk, the float loads on demand.
export const OPTION_SECTIONS = ['lang', 'look', 'lists', 'behaviour', 'hub', 'messages', 'defaults'] as const;
/** The tabs that only some pages have: each needs something of the hub or of the engine. */
export const MORE_SECTIONS = ['engine_vars', 'reading', 'mail_account', 'calendar_address', 'time_types'] as const;
export type MoreSection = (typeof MORE_SECTIONS)[number];
export type OptionSection = (typeof OPTION_SECTIONS)[number] | MoreSection;

/** What the page knows that says which of them it has. */
export interface OptionsOf {
  engineVars: unknown;
  reading: unknown;
  mailAccount: unknown;
  canExportTime: boolean;
  canEditTimeTypes: boolean;
}

/** The further tabs of this page: a hub that starts the engine, opens files, sends mail; an engine with types of time. */
export function moreSections(page: OptionsOf): MoreSection[] {
  const has: Record<MoreSection, boolean> = {
    engine_vars: page.engineVars !== null,
    reading: page.reading !== null,
    mail_account: page.mailAccount !== null,
    calendar_address: page.canExportTime,
    time_types: page.canEditTimeTypes,
  };
  return MORE_SECTIONS.filter((id) => has[id]);
}
