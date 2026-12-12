// The places in code of a task (`code:`) as the section "Betrifft" of the detail shows them: the helpers of the kit's
// `CodePlaces` (appkit-ui), grouped by repo, in the order the task names them. The engine resolves each place
// (`tasks.code_places`) and the hub says whether it opens the docmap page here; the page computes nothing of that
// (WEB-13). The kit only refuses an address that is not GitHub's or that the URL parser would move (a dot segment, also
// written as `%2e`, or a repository `..`), as the page does for a commit (`commitUrl`).

export { byRepo, fileHref, placeLabel, repoHref, type CodePlace, type CodeRepo } from 'appkit-ui/CodePlaces.svelte';
