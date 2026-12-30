// Where a task is shown that was opened from a view, and which sections of its detail are folded: kept in this browser.

/** Docked at the right of the content, or in the float over it. */
export type TaskPlace = 'docked' | 'float';

/** The sections of the detail, in their order. */
export const DETAIL_SECTIONS = ['fields', 'questions', 'steps', 'notes', 'actions', 'attachments', 'connections'] as const;
export type DetailSectionId = (typeof DETAIL_SECTIONS)[number];

/** Docked, unless the float was chosen. */
export const parseTaskPlace = (text: string | null | undefined): TaskPlace => (text === 'float' ? 'float' : 'docked');

/** The folded sections, from what is kept (ids with a comma between them); an id nobody knows is left out. */
export function parseFolded(text: string | null | undefined): DetailSectionId[] {
  const kept = new Set((text ?? '').split(','));
  return DETAIL_SECTIONS.filter((id) => kept.has(id));
}

/** What is typed into the detail and not written yet: it goes along when the task changes its place, and is there again when it is chosen again. */
export interface DetailTexts {
  id: string;
  note: string;
  newStep: string;
  reason: string;
  /** The text of the task while it is edited, with where the draft started. */
  edit: { draft: string; start: string; etag: string | undefined } | null;
}

/** Whether anything in it would be lost: a draft of the text that is as it was is not. */
export const isTyped = (texts: DetailTexts): boolean =>
  [texts.note, texts.newStep, texts.reason].some((x) => x.trim() !== '') || (texts.edit !== null && texts.edit.draft !== texts.edit.start);
