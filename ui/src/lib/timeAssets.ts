// Where a file of a calendar entry lies for the routes that read it (`asset`, `media` with the owner `time`), and what
// opens it: a picture the viewer, a recording the player, as for the files of a task. Any other file (a PDF, a
// transcript) is handed on by neither route and stays its name.

import type { TimeAsset } from './contract';
import { imageTypeOfName } from './pictures';
import { isRecording } from './recordings';

export interface TimeAssetPlace {
  /** The day of the entry (`<area>/<date>`, `<area>/STUDY/<date>`): the files lie beside its day file. */
  owner: string;
  /** The path beside that file: `assets/<aid>/<kind>/<name>`. */
  file: string;
  opens: 'image' | 'recording';
}

/** The place of a file of the entry `id` (`<day>#<n>`); null when nothing of the page opens it. */
export function timeAssetPlace(id: string, asset: TimeAsset): TimeAssetPlace | null {
  const cut = asset.link.indexOf('/assets/');
  if (cut < 0) return null;
  const file = asset.link.slice(cut + 1);
  const opens = imageTypeOfName(file) !== '' ? 'image' : isRecording(file) ? 'recording' : null;
  return opens === null ? null : { owner: id.replace(/#\d+$/, ''), file, opens };
}
