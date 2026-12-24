// Writing what the engine changed back into the folder the person chose. How it is done (compare first, write, read back,
// take back after a failure) is the kit's (appkit-web/write-back); this names what is the vault's own: the places the page
// writes (`VAULT_WRITES`), and what it refuses of the series of the figures and of a text it could not read again.

import { refusalOfPath as kitRefusalOfPath, writeBack as kitWriteBack, type ProposedChange, type WriteBackInput, type WriteBackResult } from 'appkit-web/write-back';
import { DEFAULT_LIMITS, isAssetPath, isSeriesPath, VAULT_WRITES } from './vault-files.ts';

/** Why a vault-relative path is not one the page writes, or null. */
export function refusalOfPath(path: string): string | null {
  return kitRefusalOfPath(VAULT_WRITES, path);
}

/**
 * Why the change to the series of the figures is not written, or null: a month that would grow over what the page reads
 * (the next read would leave it out), or one that would go (the engine only ever adds to a series).
 */
function refusalOfSeries({ added, modified, removed, files, baseline }: ProposedChange): string | null {
  const gone = removed.find(isSeriesPath);
  if (gone !== undefined) return `${gone} is a month of the history, this page never removes one`;
  const months = [...added, ...modified].filter(isSeriesPath);
  if (months.length === 0) return null;
  const sizes = new Map<string, number>();
  for (const [path, entry] of baseline) if (isSeriesPath(path)) sizes.set(path, entry.size);
  for (const path of months) {
    const size = (files.get(path) as Uint8Array).byteLength;
    if (size > DEFAULT_LIMITS.maxSeriesFileBytes) return `${path} would be larger than this page reads (${DEFAULT_LIMITS.maxSeriesFileBytes} bytes)`;
    sizes.set(path, size);
  }
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  return total > DEFAULT_LIMITS.maxSeriesBytes ? `the history would be larger than this page reads (${DEFAULT_LIMITS.maxSeriesBytes} bytes)` : null;
}

/** A text over the cap would be left out by the next read, and then the page writes nothing any more. */
function refusalOfSize({ added, modified, files }: ProposedChange): string | null {
  const large = [...added, ...modified].find((path) => !isAssetPath(path) && (files.get(path) as Uint8Array).byteLength > DEFAULT_LIMITS.maxFileBytes);
  return large === undefined ? null : `${large} would be larger than this page reads (${DEFAULT_LIMITS.maxFileBytes} bytes)`;
}

/** Write what the engine changed into the folder. Never throws: every way it can end is a `WriteBackResult`. */
export function writeBack(input: Omit<WriteBackInput, 'select' | 'maxFileBytes' | 'refuse'>): Promise<WriteBackResult> {
  return kitWriteBack({
    ...input,
    select: VAULT_WRITES,
    // An attachment may be as large as the page takes one (WEB_UPLOAD_MAX_BYTES): the next read holds it as a stub. The
    // cap of the texts is asked in `refuse`.
    maxFileBytes: Infinity,
    refuse: (change) => refusalOfSeries(change) ?? refusalOfSize(change),
  });
}
