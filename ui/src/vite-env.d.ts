// The types of the Vite client and the constants that `vite build --mode web` defines, for the sources of the page.

/// <reference types="vite/client" />

// Set by `vite build --mode web` (see vite.config.ts); the page of the web variant shows them in "About".
declare const __WEB_VERSION__: string;
declare const __WEB_BUILD__: string | null;
declare const __WEB_PAGE__: boolean;

/** What this build is made of (lib/buildInfo.ts), put in by vite.config.ts. */
declare const __BUILD__: import('./lib/buildInfo').BuildInfo;

/** The documents of the project, without their text (`vite.config.ts`). */
declare const __DOC_INDEX__: readonly { id: string; title: string }[];
