// The mail account of the hub (`GET/POST /api/tasks/mail_account`, `POST /api/tasks/mail_password`): the SMTP server
// the reminders are sent through. The page sees the account and whether a password is set, never the password: that
// is in the keyring of the hub's system and is only ever sent to the hub, to be stored or replaced.

/** How the connection is protected: TLS from the start, or STARTTLS that must succeed. There is no plain kind. */
export type Security = 'tls' | 'starttls';

/** Everything of the account but the password. */
export interface AccountSettings {
  host: string;
  port: number;
  security: Security;
  user: string;
  from: string;
}

/** What the hub says of its account. */
export interface MailAccount {
  account: AccountSettings | null;
  passwordSet: boolean;
  /** `ok`, `no_access` (locked or refused), `not_supported` (no keyring on the hub's system). */
  keyring: 'ok' | 'no_access' | 'not_supported';
  /** The hub can send with it. */
  ready: boolean;
  maxPerHour: number;
  /** The last mail that failed (when, and the hub's one line), until one goes out again or the account changes. */
  lastFailure: MailFailure | null;
}

/** A mail of the hub that failed. */
export interface MailFailure {
  /** An instant (RFC 3339). */
  at: string;
  why: string;
}

function failureOf(doc: unknown): MailFailure | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as Record<string, unknown>;
  const { at, why } = d;
  return typeof at === 'string' && typeof why === 'string' ? { at, why: why.slice(0, 200) } : null;
}

/** The port that goes with each kind of TLS when none is given. */
export const DEFAULT_PORT: Record<Security, number> = { tls: 465, starttls: 587 };

function settingsOf(doc: unknown): AccountSettings | null | undefined {
  if (doc === null) return null;
  if (typeof doc !== 'object') return undefined;
  const d = doc as Record<string, unknown>;
  const { host, port, security, user, from } = d;
  if (typeof host !== 'string' || typeof port !== 'number' || typeof user !== 'string' || typeof from !== 'string') return undefined;
  if (security !== 'tls' && security !== 'starttls') return undefined;
  return { host, port, security, user, from };
}

/** What the hub answers, or null for anything else (a hub without the route, the web variant). */
export function parseMailAccount(doc: unknown): MailAccount | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as Record<string, unknown>;
  if (d['kind'] !== 'hub.mail_account') return null;
  const account = settingsOf(d['account'] ?? null);
  const keyring = d['keyring'];
  if (account === undefined || (keyring !== 'ok' && keyring !== 'no_access' && keyring !== 'not_supported')) return null;
  if (typeof d['password_set'] !== 'boolean' || typeof d['ready'] !== 'boolean') return null;
  return {
    account,
    passwordSet: d['password_set'],
    keyring,
    ready: d['ready'],
    maxPerHour: typeof d['max_per_hour'] === 'number' ? d['max_per_hour'] : 60,
    lastFailure: failureOf(d['last_failure']),
  };
}

/**
 * Whether `a` and `b` log in at the same server as the same user (the hub's `same_login`): only then does the hub keep
 * the password when the account is saved; otherwise it deletes it and the page asks for it again.
 */
export function sameLogin(a: AccountSettings, b: AccountSettings): boolean {
  return a.host.toLowerCase() === b.host.toLowerCase() && a.port === b.port && a.security === b.security && a.user === b.user;
}

/** The first field the page knows to be wrong (the hub checks again), or null. */
export function problemOf(s: AccountSettings): 'host' | 'port' | 'user' | 'from' | null {
  const label = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
  if (s.host === '' || s.host.length > 253 || !s.host.split('.').every((l) => label.test(l))) return 'host';
  if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) return 'port';
  // 256 bytes of UTF-8, as the hub counts
  const userBytes = new TextEncoder().encode(s.user).length;
  // eslint-disable-next-line no-control-regex
  if (s.user === '' || userBytes > 256 || /[\u0000-\u001f\u007f-\u009f]/.test(s.user)) return 'user';
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(s.from) || s.from.length > 254) return 'from';
  return null;
}
