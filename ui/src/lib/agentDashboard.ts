// The address of the dashboard of ai-desktop at a job. The one-time ticket that signs it in goes only into the fragment
// (never sent to a server, never in a log of this page), and only as hex: it is put into an address.

/** `http://127.0.0.1:<port>/#job=<id>` and, with a ticket, `&ticket=<hex>`; anything that is not hex is left out. */
export function agentDashboardUrl(port: number, job: string, ticket: string | null): string {
  const base = `http://127.0.0.1:${port}/#job=${encodeURIComponent(job)}`;
  return ticket !== null && /^[0-9a-f]{1,128}$/i.test(ticket) ? `${base}&ticket=${ticket}` : base;
}

/** A tab of the browser opened in the click itself (a tab opened after an answer is a popup the browser blocks): empty, without a way back to this page, and given its address by `go`. */
export function openBlankTab(): { go(url: string): void; close(): void } | null {
  const tab = window.open('', '_blank');
  if (!tab) return null;
  tab.opener = null;
  return { go: (url) => tab.location.replace(url), close: () => tab.close() };
}
