// What the window "Versions" shows (the panel is the kit's, the same in every app): the build of this page (`__BUILD__`,
// buildInfo.ts) put together with what the hub, or the engine inside the page of the web variant, says of itself
// (`about`). Without an answer the build is still told, and the row of the engine says that nobody answered.

import { isCommit, type Versions } from 'appkit-ui/versions';
import { isWebMode, NO_VERSION, type About } from './about';
import type { BuildInfo } from './buildInfo';
import type { Key } from './i18n';

const APP_REPO = 'https://github.com/WKDSteve/tasks-desktop';
const KIT_REPO = 'https://github.com/WKDSteve/appkit';

type T = (key: Key, params?: Record<string, string | number>) => string;

/** The operating system the browser names, where it does (Chromium); null elsewhere, never a guess from the agent string. */
export function systemOf(nav: object): string | null {
  const platform = (nav as { userAgentData?: { platform?: unknown } }).userAgentData?.platform;
  return typeof platform === 'string' && platform !== '' ? platform : null;
}

/** Why the row of the engine names no commit; null when it does, or when no engine runs (the panel says that itself). */
function silence(about: About | null, t: T): string | null {
  if (about === null) return t('versions.no_hub');
  if (about.engine) return isCommit(about.engine.git) ? null : t('versions.no_commit');
  return about.engineProblem === null ? null : t('about.engine_failed', { problem: about.engineProblem });
}

/** `about`: null when the hub did not answer. `web`: the page runs without a hub. `system`: `systemOf(navigator)`. */
export function versionsOf(about: About | null, build: BuildInfo, web: boolean, system: string | null, t: T): Versions {
  const engine = about?.engine ?? null;
  // The engine of the web variant runs in the page: what it calls its Neovim is that runtime.
  const inPage = about ? isWebMode(about) : web;
  const version = about?.version ?? '';
  return {
    app: {
      name: web ? 'tasks-web' : 'tasks-desktop',
      version: version === '' || version === NO_VERSION ? null : version,
      // The program knows its commit too; the two are one build, and the page's is written out in full.
      commit: build.commit ?? (isCommit(about?.build) ? about.build : null),
      buildNumber: build.buildNumber,
      date: build.date,
      channel: build.channel,
      tag: build.tag,
      repo: APP_REPO,
    },
    parts: [
      { name: 'appkit', version: build.kit.version, commit: build.kit.commit, repo: KIT_REPO },
      { name: 'lib.nvim', version: null, commit: about?.pinned.lib ?? build.lib.commit, repo: build.lib.repo },
      // The program carries testing.nvim for the pool of machines; the page of the web variant does not.
      ...(web ? [] : [{ name: 'testing.nvim', version: null, commit: build.testing.commit, repo: build.testing.repo }]),
    ],
    engines: [
      {
        name: 'tasks.nvim',
        repo: build.engine.repo,
        pinned: about?.pinned.engine ?? build.engine.commit,
        running: isCommit(engine?.git) ? engine.git : null,
        version: engine?.version ?? null,
        runtime: engine?.nvim ? (inPage ? t('about.runtime_web', { runtime: engine.nvim }) : `Neovim ${engine.nvim}`) : null,
        problem: silence(about, t),
      },
    ],
    env: { variant: web ? 'web' : 'desktop', os: web ? system : about?.os || system, arch: web ? null : about?.arch || null },
  };
}
