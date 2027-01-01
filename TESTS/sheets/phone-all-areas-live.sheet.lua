-- The hand check of "a paired phone sees every area" (with the lock for a vault of the work) and of the phone's tab with
-- the short report, on the person's own phone and hub, before any of it lands. What a machine checks runs elsewhere:
-- crates/hub-testkit tests/it/devices.rs (every area, hidden per phone, the report only where switched on),
-- crates/tasks-hub tests/cli.rs (the export of an invented vault of the work) and phoneview.rs, and the tests of
-- tasks-mobile. Only on a private machine, never on the workstation.
--
-- Before the steps, in a normal terminal (not in a Claude session), from this checkout; installing it replaces the
-- installed hub, and from then on the paired phones see every area of the vault it serves:
--   python tools/build-mobile.py --source <checkout of tasks-mobile with the tab, commit 45de78d>
--   .\scripts\build-install.ps1
-- Back again: .\scripts\build-install.ps1 from a checkout of main.
-- The invented vault of the work: copy e2e/fixture/vault to a folder whose name holds "tricentis" (for example
-- E:\repos\.tmp-handcheck\tricentis-probe) and add it in the menu Vaults of the page. Never use the real one.
--   testing sheets step phone-all-areas-live
return {
  id = "tasks-desktop.phone-all-areas-live",
  title = "A paired phone sees every area, a vault of the work stays cut, the tab with the short report",
  task = "tasks-desktop/hand-check-phone-sees-all-areas-work-vault-stays-cut-report",
  engine = "manual",
  steps = {
    {
      ask = "Own vault, a phone paired: the PC page says once that phones now show every area, and after 'Neu laden' the"
        .. " phone shows an area that is private or has no class?",
    },
    {
      ask = "tasks-hub devices hide-private <id> (tasks-hub devices lists the ids): after 'Neu laden' that area is gone"
        .. " from the phone; show-private brings it back?",
    },
    {
      ask = "Switch the PC to the invented vault 'tricentis-probe' with the phone still paired: the phone shows only the"
        .. " areas of the class public or internal?",
    },
    {
      ask = "tasks-hub phone work-vault on <folder> says what such a vault holds and does nothing; with"
        .. " --company-and-customer-data the phone shows every area after 'Neu laden'; 'work-vault off <folder>' cuts it"
        .. " again within a minute?",
    },
    {
      ask = "Back on the own vault, the short report switched off on the PC: the phone has no 'Bericht' in its menu?",
    },
    {
      ask = "Short report switched on on the PC, phone reloaded: 'Bericht' is in the menu, a range shows figures, decisions and"
        .. " the texts of the hours, nothing can be changed there, and no commit address is shown?",
    },
    {
      ask = "PC hub ended: 'Bericht' shows what was read last and says from when; after hide-private (hub running again)"
        .. " it is gone from the menu?",
    },
  },
}
