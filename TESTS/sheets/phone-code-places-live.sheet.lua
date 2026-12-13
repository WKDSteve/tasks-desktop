-- The hand check of the places in code of a task on the phone page (its section "Betrifft", read only): what no test
-- sees is the real phone with the real hub and vault, a link to GitHub opening the GitHub app or the browser, a real
-- finger and TalkBack. What a machine checks runs elsewhere: e2e/code-places.spec.ts and src/lib/app.test.ts in
-- tasks-mobile (the fake page in Chrome at phone size, axe, 44 px targets, the late read of another task), the cut for a
-- phone in crates/hub-testkit/tests/it/devices.rs (`a_phone_reads_the_places_in_code_of_a_released_area_without_open`) and
-- crates/tasks-hub/src/server/device_cut.rs. Only on a private machine.
--   testing sheets step phone-code-places-live
return {
  id = "tasks-desktop.phone-code-places-live",
  title = "The places in code of a task on the real phone: by repo, GitHub, outdated, no docmap",
  task = "tasks-desktop/handy-seite-betrifft-einer-task-lesend-mit-github-link-route",
  engine = "manual",
  steps = {
    {
      ask = "A task of a released area with places in code (field 'Places in code' on the PC, e.g. lua/x.lua#M.f and"
        .. " appkit:crates/a/src/b.rs): on the phone its detail shows 'Betrifft', the places by repo, the repo as a chip?",
    },
    {
      ask = "'GitHub' and 'Datei' open the repository and the file on GitHub (the GitHub app or the browser), the page"
        .. " of the phone stays where it was; a repo commit-links.json does not name shows no link?",
    },
    {
      ask = "A place whose file was moved in the repo (docmap map made again on the PC) shows 'veraltet' and the line"
        .. " below says what that means; there is no button 'In docmap' anywhere on the phone?",
    },
    {
      ask = "With TalkBack: the section, each repo group and each link are read with their name; every link can be hit"
        .. " with a finger without missing it?",
    },
    {
      ask = "A task of an area that is not released for the phone does not show, and a task without places shows no"
        .. " section 'Betrifft'?",
    },
  },
}
