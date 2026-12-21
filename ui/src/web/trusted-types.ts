// The one Trusted Types policy the web variant's own code has (`require-trusted-types-for 'script'` in the CSP of the
// single file, `trusted-types svelte-trusted-html tasks-web`: web/pack.mjs). It does not turn "a string" into a sink
// value: each function accepts one thing only.
//   - the worker address: a blob URL this module made from a Blob a moment earlier;
//   - the markup of the sandbox frame the picture library (modern-screenshot) reads default styles in: one constant.
// Where the browser has no Trusted Types the strings pass as they are, and nothing is enforced either.

export const POLICY_NAME = 'tasks-web';

/** The one markup the page writes into a frame; the library would write the same text itself, as a string. */
export const SANDBOX_MARKUP = '<!DOCTYPE html><meta charset="UTF-8"><title></title><body>';

interface Rules {
  createHTML(html: string): string;
  createScriptURL(url: string): string;
}

/** The part of `window.trustedTypes` used here; the values a policy makes are opaque and go to the sinks as they are. */
export interface TrustHost {
  trustedTypes?: { createPolicy(name: string, rules: Rules): Rules };
}

export function createTrust(host: TrustHost) {
  /** Blob URLs made by `workerUrl`, so the policy can tell them from every other string. */
  const made = new Set<string>();
  const policy = host.trustedTypes?.createPolicy(POLICY_NAME, {
    createHTML(html) {
      if (html !== SANDBOX_MARKUP) throw new TypeError('trusted types: this is not the markup of the sandbox frame');
      return html;
    },
    createScriptURL(url) {
      if (!made.has(url)) throw new TypeError('trusted types: this address is not a blob the page just made');
      return url;
    },
  });
  return {
    /** A Blob as the address a worker may start from. */
    workerUrl(blob: Blob, urls: Pick<typeof URL, 'createObjectURL'>): string {
      const url = urls.createObjectURL(blob);
      made.add(url);
      return policy ? policy.createScriptURL(url) : url;
    },
    /** The markup of the sandbox frame, as `iframe.srcdoc` wants it. */
    sandboxMarkup(): string {
      return policy ? policy.createHTML(SANDBOX_MARKUP) : SANDBOX_MARKUP;
    },
  };
}

let ofPage: ReturnType<typeof createTrust> | null = null;

/** The trust of the page: a policy name can be taken once, so it is made once. */
export function pageTrust(): ReturnType<typeof createTrust> {
  ofPage ??= createTrust((globalThis as { window?: TrustHost }).window ?? (globalThis as TrustHost));
  return ofPage;
}
