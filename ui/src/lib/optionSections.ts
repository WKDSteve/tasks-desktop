// The kinds of options, in the order of the tabs of the dialog Options and of the menu Options. Kept apart from the
// dialog: the menu names them in the main chunk, the dialog loads on demand.
export const OPTION_SECTIONS = ['lang', 'look', 'lists', 'behaviour', 'hub', 'messages', 'defaults'] as const;
export type OptionSection = (typeof OPTION_SECTIONS)[number];
