// What stands in for api.github.com in a browser test: one account with its repositories, each a list of commits, and
// every request that came. The answers have the shape of GitHub's REST and GraphQL interface as far as
// appkit-web/github reads them.

import { createHash } from 'node:crypto';
import type { Route } from '@playwright/test';

export type Files = Record<string, string>;
const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');
const blobId = (text: string): string => sha1(`blob ${Buffer.byteLength(text)}\0${text}`);

export class FakeGitHub {
  readonly asked: string[] = [];
  /** The paths whose contents were fetched. */
  readonly fetched: string[] = [];

  /** `repos`: the commits of each repository, the newest last. */
  constructor(
    private readonly token: string,
    readonly repos: Record<string, Files[]>,
  ) {}

  private json(route: Route, body: unknown, status = 200): Promise<void> {
    return route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  }

  async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    this.asked.push(`${request.method()} ${url.pathname}`);
    if (request.headers()['authorization'] !== `Bearer ${this.token}`) return this.json(route, { message: 'Bad credentials' }, 401);
    if (url.pathname === '/user') return this.json(route, { login: 'sample' });
    const repo = (name: string) => ({ full_name: name, private: true, default_branch: 'main', permissions: { push: false }, description: null, pushed_at: '2027-01-01T10:00:00Z' });
    if (url.pathname === '/user/repos') return this.json(route, Object.keys(this.repos).map(repo));
    if (url.pathname === '/graphql') return this.contents(route);
    const [, , owner, short, kind, ...rest] = url.pathname.split('/');
    const name = `${owner}/${short}`;
    const commits = this.repos[name];
    if (!commits) return this.json(route, { message: 'Not Found' }, 404);
    const commitId = (i: number): string => sha1(`${name} commit ${i}`);
    const treeId = (i: number): string => sha1(`${name} tree ${i}`);
    if (kind === undefined) return this.json(route, repo(name));
    if (kind === 'branches') {
      const i = commits.length - 1;
      return this.json(route, { commit: { sha: commitId(i), commit: { tree: { sha: treeId(i) } } } });
    }
    if (kind === 'git' && rest[0] === 'trees') {
      const files = commits.find((_, i) => treeId(i) === rest[1]) ?? {};
      const tree = Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', sha: blobId(text), size: Buffer.byteLength(text) }));
      return this.json(route, { truncated: false, tree });
    }
    if (kind === 'git' && rest[0] === 'blobs') {
      const text = this.found(rest[1]!);
      return text === null ? this.json(route, { message: 'Not Found' }, 404) : this.json(route, { encoding: 'base64', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') });
    }
    if (kind === 'compare') {
      const [from, to] = rest[0]!.split('...').map((sha) => commits[commits.findIndex((_, i) => commitId(i) === sha)]!) as [Files, Files];
      const files = [
        ...Object.entries(to).filter(([path, text]) => from[path] !== text).map(([filename, text]) => ({ filename, status: filename in from ? 'modified' : 'added', sha: blobId(text) })),
        ...Object.keys(from).filter((path) => !(path in to)).map((filename) => ({ filename, status: 'removed', sha: blobId(from[filename]!) })),
      ];
      return this.json(route, { status: 'ahead', files });
    }
    return this.json(route, { message: 'Not Found' }, 404);
  }

  /** The content with this id, noted as fetched. */
  private found(sha: string): string | null {
    for (const files of Object.values(this.repos).flat()) {
      const hit = Object.entries(files).find(([, text]) => blobId(text) === sha);
      if (!hit) continue;
      if (!this.fetched.includes(hit[0])) this.fetched.push(hit[0]);
      return hit[1];
    }
    return null;
  }

  private contents(route: Route): Promise<void> {
    const { variables } = route.request().postDataJSON() as { variables: Record<string, string> };
    const repository: Record<string, unknown> = {};
    for (const [key, sha] of Object.entries(variables)) {
      const text = /^o\d+$/.test(key) ? this.found(sha) : null;
      if (text !== null) repository[`b${key.slice(1)}`] = { text, isBinary: false, isTruncated: false };
    }
    return this.json(route, { data: { repository } });
  }
}
