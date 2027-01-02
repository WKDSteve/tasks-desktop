// A GitHub with one repository, `me/vault`, for the tests of the web variant: it answers the requests the client of the
// kit makes (appkit-web/github) out of a map of files, and keeps what was asked. No network.

import { createHash } from 'node:crypto';

const COMMIT = 'c'.repeat(40);
const TREE = 'd'.repeat(40);

/** `files`: path to text or bytes. `answer(url, method, body, token)` gives `{ status, json }`. */
export function fakeGithub(files, { token = 'made-up-token', repo = 'me/vault' } = {}) {
  const calls = [];
  const blobs = new Map();
  const tree = Object.entries(files).map(([path, content]) => {
    const data = Buffer.from(content);
    const sha = createHash('sha1').update(`blob ${data.byteLength}\0`).update(data).digest('hex');
    blobs.set(sha, data);
    return { type: 'blob', mode: '100644', path, sha, size: data.byteLength };
  });
  const about = { full_name: repo, name: repo.split('/')[1], owner: { login: 'me' }, private: true, default_branch: 'main', description: 'My tasks', pushed_at: '2026-12-30T10:00:00Z' };

  function answer(url, body, given) {
    const { pathname } = new URL(url);
    calls.push(pathname);
    if (given !== `Bearer ${token}`) return { status: 401, json: { message: 'Bad credentials' } };
    if (pathname === '/user') return { status: 200, json: { login: 'me' } };
    if (pathname === '/user/repos') return { status: 200, json: [about] };
    if (pathname === `/repos/${repo}`) return { status: 200, json: about };
    if (pathname === `/repos/${repo}/branches/main`) return { status: 200, json: { name: 'main', commit: { sha: COMMIT, commit: { tree: { sha: TREE } } } } };
    if (pathname.startsWith(`/repos/${repo}/git/trees/`)) return { status: 200, json: { sha: TREE, truncated: false, tree } };
    if (pathname.startsWith(`/repos/${repo}/git/blobs/`)) {
      const data = blobs.get(pathname.split('/').pop());
      if (data) return { status: 200, json: { encoding: 'base64', content: data.toString('base64') } };
    }
    if (pathname === '/graphql') {
      const asked = Object.entries(JSON.parse(body).variables).filter(([k]) => /^o\d+$/.test(k));
      const repository = Object.fromEntries(asked.map(([k, sha]) => [`b${k.slice(1)}`, { text: blobs.get(sha).toString('utf8'), isBinary: false, isTruncated: false }]));
      return { status: 200, json: { data: { repository } } };
    }
    return { status: 404, json: { message: 'Not Found' } };
  }
  return { calls, answer };
}
