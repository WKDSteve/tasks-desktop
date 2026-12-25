# tasks-desktop (Rust-Hub + Svelte-Oberfläche zu tasks.nvim)

Die CI (`ci.yml`) läuft gehostet auf `main` und `ci/**` (Landeweg `testing ci land`, siehe „Nie“), kein
`pull_request`-Trigger; nur Rolling-Bau und Release brauchen für ihr Windows-Leg den selbst gehosteten Runner (siehe
`docs/RELEASING.md`). Hub und Oberfläche rechnen keine Regeln der Tasks: das tut die
Engine (`tasks.nvim`), die Seite zeigt nur (Regel WEB-13). Übergabe und Regelwerk:
`tasks-desktop-stand-*_HANDOVER.md`, `rules-vault/rulesets/native`.

## Bauen und prüfen (vor "fertig")

```
cd ui && pnpm check && pnpm test && pnpm build
python tools/build-mobile.py            # Handy-Seite (tasks-mobile aus mobile.lock) nach ui/dist-mobile, unter /m/
touch crates/tasks-hub/src/ui.rs        # sonst bettet das Binary die alte Oberfläche ein
cargo build --locked
cargo fmt --check && cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked --exclude hub-testkit
cargo test --locked -p hub-testkit -- --test-threads=1   # Hubs mit Engine und Zeitgrenzen: lokal nacheinander (die CI fährt zwei zugleich, nur dort gemessen); ein Programm `tests/it`, einzeln `--test it <modul>::`
cd ui && pnpm e2e                        # echtes Binary, echte Engine, axe
cd ui && pnpm e2e:device                 # Handy-Seite am echten Android-Handy (adb); ohne Handy übersprungen
python tools/check-control-chars.py --allow tools/neovim-LICENSE.txt
python tools/gen-reference.py --engine <checkout at the pin of engine.lock> --check   # the page Look up: ui/src/reference is what the pinned engine says (`tasks --help`, COMMANDS.md, WORKFLOWS.md); without --check it rewrites; also ui/web/reference.test.mjs in web:test
python tools/check-process-starts.py    # no process is started by hand (appkit_core::child, appkit_hub::launch); tools/process-starts.allow
python tools/check-color-literals.py --root ui/src --tokens ui/src/palette.css   # no colour outside tokens and palette (CI job hygiene)
python tools/check-own-keys.py --root ui/src   # no `name in object` and no plain record filled by a computed key (`__proto__`); tools/own-keys.allow with a reason per place (CI job hygiene)
stylua --check TESTS/sheets              # the test sheets keep the form of stylua.toml (CI job hygiene)
python tools/check-bundle-size.py   # after pnpm build: the start (main chunk and the chunks it imports) stays within its budget
python tools/check-lock-age.py --min-days 7   # after cargo update: no crate younger than 7 days (CI job rust); in a fresh worktree copy target/lock-age-cache.json of the main checkout first
testing sheets run --all                # test sheets (TESTS/sheets, .testing.lua): the first start in the page against the example setup-hub, the levels form of a path against the same hub with a vault of the run (app levels-hub; the engine as the machine finds it), a folder of the run; Chrome; without the LIB_NVIM_DIR of the engine pin (testing.nvim needs a newer lib.nvim)
```

**Lokal nacheinander:** `pnpm e2e` (auch `web:e2e`), `testing sheets run` und `cargo build/test/clippy` laufen lokal
nie zu zweit, auch nicht neben denen einer anderen Sitzung. Am 2026-12-12 scheiterten so zwei Läufe an der Last statt am
Code: ein Hub-Bau der Blätter lief neben `pnpm e2e` über seine 600 s, `cargo` brach mit `os error 1455`
(Auslagerungsdatei zu klein) und `0xC0000142` ab. Bei Speichermangel mit `-j 2` bauen. Ein Fall, der nur neben einem Bau
rot wird, ist kein Grund, eine Zeitgrenze anzuheben: Er wird allein wiederholt und im Bericht genannt.

Die Integrationstests von hub-testkit sind **ein** Programm (`crates/hub-testkit/tests/it/`, Module in `main.rs`,
geteilte Helfer `use crate::common;`): eine neue Testdatei kommt dorthin und als `mod <name>;` in `main.rs`, nie direkt
nach `tests/` (jede Datei dort wäre ein eigenes Programm, das die ganze Bibliothek neu linkt). Ein Test, der einen
Zustand des ganzen Prozesses setzt (Variable, Arbeitsordner, Prioritätsklasse), bekommt ein eigenes Programm.

`.testing.lua` hat einen `ci`-Abschnitt (nur Process-Steps, keine Lua-Specs): Profile `fast` (fmt, Wächter), `quick` (+ svelte-check, vitest), `full` (+ ui build, clippy, cargo test). Ein Commit prüfen, im Worktree des Commits, mit gesetztem `CARGO_TARGET_DIR` auf das `target` des Haupt-Checkouts:
`nvim -n -i NONE --headless -u NONE -l $REPOS_DIR/testing.nvim/scripts/testing.lua ci commit <sha> --profile=quick --no-wsl` (es gibt kein `scripts/test.sh`). `--quick` geht auch (seit testing.nvim@d0ff1b0), wählt hier aber nichts aus: ohne Suite-Step läuft jeder Step des gewählten Profils (ohne `--profile` das Default-Profil `full`, also mit clippy und cargo test). Was von `--quick` bleibt: die eigene Spur in der Warteschlange, das Wort `quick` im Urteil, kein Beweis für den Push. Der billige Lauf je Commit ist darum `ci commit <sha> --quick --profile=quick --no-wsl` (oder wie oben nur `--profile=quick`). Browser-Tests, Web-Engine-Vergleich und Blätter laufen weder in `quick` noch in `full`, sondern in drei Profilen (nie Default; alles in einem lief hier über die 60 min, die `ci commit` einem Lauf gibt, und die Hub-e2e allein brauchten unter Last 49,9 davon): alle bauen den Hub mit Handy-Seite, kopieren die Programme nach `target/debug` des Baums (`stage`) und legen Engine-Klone auf `engine.lock` in `target/engine/`; `browser-1` und `browser-2` fahren dann je eine Hälfte von `pnpm e2e` (`E2E_SHARD` 1/2 und 2/2, zusammen alle Tests; `tools/check-testing-lua.lua` hält das fest), `browser-web` `web:test` mit Vergleich, `web:e2e` und die Blätter des CI-Jobs `sheets` (`python tools/browser-profile.py run-sheets`: ohne Live-, perf- und die Blätter in `CI_EXCLUDED`, `--strict`). **Prüftakt:** empfohlen (nicht Pflicht) vor dem Landen eines Stands, der `ui/`, den Hub (`crates/`) oder `TESTS/sheets` ändert: zusätzlich `ci commit HEAD --profile=browser-1 --no-wsl`, `--profile=browser-2` und `--profile=browser-web` (je ein eigener Lauf); die gehostete CI fährt dasselbe ohnehin (Jobs `browser`, `web`, `sheets`, ohne die perf-Blätter) (aus der Claude-App mit `PLAYWRIGHT_BROWSERS_PATH` auf `ui/node_modules/.cache/ms-playwright` des Haupt-Checkouts, siehe Browser-Tests). Nicht darin: die Handy-Suite am Kabel (`pnpm e2e:device`).

Die Web-Variante (eigene CI `web.yml`), bei jedem Sprung von `engine.lock` und jeder Änderung an `ui/src/web`:

```
cd ui && TASKS_WEB_COMPARE=1 node ../tools/run-with-temp.mjs -- pnpm web:test   # web engine against nvim, byte for byte
pnpm web:build && PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/ms-playwright" node ../tools/run-with-temp.mjs -- pnpm web:e2e
```

- Ohne `TASKS_WEB_COMPARE=1` werden die Vergleiche mit nvim still übersprungen: eine Funktion, die der Shim
  (aus `appkit-web/vim-shim`, eine Lücke wird dort behoben) nicht kennt, fällt dann erst in `web:e2e` oder in der CI auf (so geschehen mit
  `uv.os_get_passwd` der Claims, `4a3220d`).
- `pnpm web:test` hält auch Wächter über ganz `ui/` (z. B. `ui/web/tmp.test.mjs`: kein Test macht einen eigenen
  Temp-Ordner, nur `tempDir`/`testDir` aus `ui/web/tmp.mjs`). Nach jeder Änderung an `ui/e2e` oder an Tests daher
  wenigstens `node --test web/tmp.test.mjs` (in der CI im Job `rust`, so rot geworden mit `f30b288`).
- Ein nvim der Tests startet nur mit `nvimEnv` aus `ui/web/nvim-env.mjs` (Positivliste, `stdpath` im Testordner), der
  Hub der e2e-Tests mit `withoutMachineVars`: sonst liest die Engine `TASKS_MARKER_DOCS`, `TASKS_VAULT` usw. dieser
  Maschine mit (Vergleich rot, Pfade in Dokumenten).

- Umgebung für Browser- und Engine-Tests: `TASKS_ENGINE_DIR=E:/repos/tasks.nvim`,
  `LIB_NVIM_DIR=E:/repos/lib.nvim`, `TASKS_DESKTOP_REQUIRE_ENGINE=1` (ohne das werden
  Tests mit Engine still übersprungen).
- `pnpm build | tail -0` bricht den Build ab (SIGPIPE): `tail -1` nehmen.
- Ein Fix ohne Test, der ohne den Fix rot wird, gilt nicht als fertig. Nach der
  Sabotage neu bauen (`touch` + `cargo build`), sonst bleibt der Test grün.

## appkit (der geteilte Unterbau)

- Wächter, Pairing, Engine-Naht, Store, Watcher, Suche, Installation und die Sicherheitsmatrix liegen in
  [appkit](https://github.com/WKDSteve/appkit) (`E:/repos/appkit`), eingebunden per Tag in
  `[workspace.dependencies]` von `Cargo.toml`. Eine Änderung dort: erst in `appkit` (CI grün, neues Tag
  nach `docs/RELEASING.md` dort), dann hier das Tag heben, `cargo update -p appkit-hub` (holt alle drei),
  `python tools/check-appkit-pin.py`.
- Die Oberfläche nimmt vom selben Tag das Paket `appkit-ui` (Ordner `ui-kit` in appkit: Tokens, Basisregeln,
  MenuBar, MultiSelect, Info, Markdown-Leser, Hinweis-Popup, SSE, Pairing-Code), eingebunden in `ui/package.json`
  als `"appkit-ui": "github:WKDSteve/appkit#vX.Y.Z&path:ui-kit"` (das `pnpm add "git+https://github.com/WKDSteve/appkit.git#vX.Y.Z&path:ui-kit"` aus dem README des Kits schreibt pnpm in diese Kurzform um; die Pin-Prüfung nimmt beide); `ui/pnpm-lock.yaml` pinnt den Commit,
  `tools/check-appkit-pin.py` verlangt dasselbe Tag und denselben Commit wie `Cargo.lock`; nach jedem
  `pnpm add`/`pnpm update` läuft der `resolution:`-Schritt des ci-kit (`python <appkit>/ci-kit/check_pnpm_resolution.py
  --lock ui/pnpm-lock.yaml` lokal, in der CI `ci-kit/pnpm-resolution`): pnpm 10 kann `path:` weglassen (lokal läuft es
  weiter, ein frischer `--frozen-lockfile`-Install entpackt das ganze appkit-Repo), die Prüfung wird dann rot, die
  Zeilen aus dem Basis-Lock zurückholen; `gitHosted: true` und `integrity` verlangt sie nicht (pnpm 10.29.2 schreibt
  `{path, tarball}`). Dasselbe gilt für
  `appkit-web` (Ordner `web-kit`: pack/verify, Ordner-Handle, Cache je Ordner, watch, e2e-Hilfen der Web-Variante),
  eingebunden als `"appkit-web": "github:WKDSteve/appkit#vX.Y.Z&path:web-kit"`. Tag heben: alle
  Stellen (`Cargo.toml`, `ui/package.json` und die `uses: WKDSteve/appkit/release-kit/...@<sha>` in
  `.github/workflows/rolling.yml` und `release.yml`, voller Commit des Tags), `cargo update -p appkit-hub`,
  `cd ui && pnpm install`. Die Pin-Prüfung meldet einen Workflow auf einem anderen Commit. Nach einem Pull, der das
  Tag hebt, brechen `pnpm check/test/build` ab, bis `pnpm install` lief (`tools/check-installed-kit.mjs`): sonst
  prüfen sie still gegen das Kit von vorher.
  Das alles in einem Befehl, für alle Apps des Kits (die Liste `APPS` des Skripts): `python tools/bump-apps.py vX.Y.Z` in appkit (`--dry-run`
  zeigt es nur, `--commit` committet je App, pusht nie; der Tag muss auf origin liegen). Mit `--worktree` baut es
  auf dem lokalen `main` des Haupt-Checkouts auf und spult nur dieses vor: hängt das hinter `origin/main` zurück, liegt
  der Bump auf einem alten Stand. Vorher dort `git pull --rebase --autostash`, oder den Bump-Commit in einem eigenen
  Worktree auf `origin/main` übernehmen (`git cherry-pick`); ein späteres `pull --rebase` verwirft den doppelten Commit
  dann von selbst (gleicher Patch).
- Install-Skripte der Releases kommen aus `release-kit` von appkit (gestempelt beim Hochladen), nicht aus
  `scripts/`; dort liegen nur `uninstall.*` und `test-install.*` (die das Kit-Skript des gepinnten appkit
  gegen den Build prüfen, Ordner per `tools/release-kit-dir.py`).
- Gleichzeitig an `appkit` und hier arbeiten: `[patch."https://github.com/WKDSteve/appkit"]` mit Pfaden in
  einer **nicht eingecheckten** `.cargo/config.toml`; nie einen Pfad in `Cargo.toml` committen. Für die
  Oberfläche `pnpm add link:E:/repos/appkit/ui-kit` und vor dem Commit das Git-Tag zurück (die Pin-Prüfung
  meldet einen `link:`).
- **Nie in `node_modules` schreiben** (kein `cp`, kein Editor): die Dateien dort sind Hardlinks in den globalen
  pnpm-Store, eine Änderung steht damit in jedem Worktree jeder App mit demselben appkit-Tag (2026-12-15: ein `cp`
  zweier Kit-Dateien änderte für Minuten alle Builds). Ein lokales Kit nur über `pnpm add link:` (siehe oben), vor dem
  Commit das Git-Tag zurück. Nach einem Versehen `pnpm store status` und `pnpm install --force`.
- Falle: ein `[patch]` (auch per `cargo --config 'patch...'`) schreibt `Cargo.lock` um, die `appkit`-Pakete
  verlieren ihre Git-Quelle. Danach `git checkout -- Cargo.lock`, ohne `--locked` bauen (nur die drei
  `source`-Zeilen dürfen sich ändern), `python tools/check-appkit-pin.py`. Nie eine so umgeschriebene
  Lock-Datei committen (das Skript meldet dann "no package of ... appkit").

## Vertrag mit der Engine

- Ändert sich `tasks-export/1`: Engine zuerst (Goldens, Typen, Doku, Changelog, Spec),
  dann hier `ui/src/lib/contract.d.ts` aus dem **veröffentlichten** Commit kopieren
  (`git -C E:/repos/tasks.nvim show <sha>:schemas/tasks-export/1/tasks-export.d.ts`)
  und `engine.lock` auf diesen Commit setzen. Die CI prüft beides (`cmp`, Checkout
  des gepinnten Commits).
- `engine.lock` nie aus `rev-parse HEAD` des Engine-Checkouts bestimmen: dort liegen
  oft lokale Commits einer anderen Sitzung, die GitHub nicht kennt (die CI scheitert
  mit "not our ref"). Nur ein Commit, der auf `origin/main` liegt.

## Browser-Tests (Playwright)

- **Geräte-Suite** (`pnpm e2e:device`, `ui/e2e-device/`, nicht in der CI): fährt die Handy-Seite in Chrome auf einem
  angesteckten Android-Handy, gegen den Hub der Tests (eigener Vault, freier Port, derselbe globale Setup wie
  `pnpm e2e`). Voraussetzung: USB-Debugging an, `adb devices` zeigt das Gerät (mehrere: `ANDROID_SERIAL`). Ohne Gerät
  werden die Fälle übersprungen, mit Grund in der Ausgabe. Ohne Kabel geht es über Tailscale: einmal am Kabel
  `adb tcpip 5555` (gilt bis zum Neustart des Handys), dann `adb connect <Tailscale-IP>:5555`; `adb reverse` und der
  DevTools-Socket laufen darüber wie über USB. Hängt das Kabel zusätzlich, listet adb das Handy zweimal; die Suite
  erkennt das an derselben `ro.serialno` und nimmt den USB-Eintrag (`pickDevice` in `ui/e2e-device/android.ts`). Über
  das Netz testen: Kabel ab oder `ANDROID_SERIAL=<Tailscale-IP>:5555`. Zwei verschiedene Handys brauchen weiter `ANDROID_SERIAL`. Playwright geht über Chromes DevTools-Socket
  (`adb forward ... localabstract:chrome_devtools_remote`, wie chrome://inspect; `_android.launchBrowser` hängt auf
  Geräten ohne Root), die Seite über `adb reverse` auf den Port des Laufs. Eingaben gehen nur an den eigenen Tab, nie
  auf den Bildschirm. Dazwischen sitzt ein CDP-Filter (`ui/e2e-device/cdp-filter.ts`): Playwright sieht nur die
  Tabs, die die Suite selbst anlegt (und die Worker ihres Origins), von allen anderen Tabs löst er sich sofort wieder.
  Sonst hängt `connectOverCDP` sich an jeden lebenden Tab, und Chrome auf Android lässt das Lösen eines Service Workers
  darin (die installierte Handy-Seite des echten Hubs) unbeantwortet: der Connect wartet ewig. Gestartet wird nur, wenn
  ein Chrome-Tab, der Startbildschirm oder nichts vorne ist (eine installierte Web-App oder ein Custom Tab läuft zwar
  unter Chromes Paket, ist aber eine App der Person, und die Tabs der Suite lägen pausiert dahinter), sonst sofort "the phone is in use" und nichts passiert; dann holt
  der Start Chrome nach vorne. Ist vor einem Fall eine andere App vorne, bricht der Lauf ebenso ab. Port 17615 (der echte Hub) und dessen `adb reverse` fasst die Suite nie an; ihr eigener
  Port, die Weiterleitung und die Daten ihres Origins gehen am Ende weg. Offline heißt: `adb reverse` weg und die
  Seite per DevTools offline (eine offene Verbindung überlebt das Entfernen des reverse-Ports). Das Teilen-Ziel wird
  über die URL des `share_target` geprüft (das, was Chrome für die installierte App öffnet); der Teilen-Dialog von
  Android selbst bleibt Handarbeit. Nur auf dem privaten Rechner (`not-on-workstation`).
- Die Hub-Tests (`pnpm e2e`) nehmen je Lauf einen freien Port (`ensureE2ePort` in `ui/e2e/port.ts`, im globalen
  Setup) und einen eigenen Ergebnisordner `ui/test-results/run-<pid>`: Runner, Terminal und andere Sitzungen auf diesem
  Rechner können gleichzeitig laufen. `TASKS_E2E_PORT` erzwingt einen bestimmten Port. Ein Lauf löscht die
  `run-<pid>`-Ordner beendeter Läufe; `--last-failed` liest `test-results/.last-run-hub.json` bzw. `-web.json`.
  Die Ordner roter Tests (Trace, Fehlerbild) eines beendeten Laufs hebt er vorher in `ui/test-results/kept/` auf
  (`<Zeit>-<pid>-<Test>`, höchstens 20, die neuesten; `KEPT_MAX` in `ui/e2e/port.ts`), nicht in der CI (dort das
  Artefakt `playwright-traces`). Öffnen: `cd ui && pnpm exec playwright show-trace test-results/kept/<ordner>/trace.zip`.
- `pnpm web:e2e` läuft auch in Playwrights Firefox und WebKit (Projekte `firefox`, `webkit`). Aus der Claude-App
  startet Firefox aus `%LOCALAPPDATA%\ms-playwright` nicht ("Side-by-Side-Konfiguration ungültig", `mozglue`): die App
  leitet AppData um. Die Browser nach `ui/node_modules/.cache/ms-playwright` kopieren (oder dort installieren) und
  `PLAYWRIGHT_BROWSERS_PATH` darauf setzen; die CI nimmt den Tool-Cache des Runners.
- Auf dem Runner (`CI` gesetzt) gibt `ui/playwright.config.ts` einem Test 60 s und einem `expect` 15 s, lokal 30 s und
  5 s: dort bauen andere Programme mit, und dann ist jeder Schritt gleichmäßig langsam (Messwerte im Kommentar der
  Datei). Ein Test, der lokal mehr als 30 s braucht, hat einen Fehler. Die Browsertests laufen in der CI im eigenen Job
  `browser`, `cargo test --workspace` dort mit `RUST_TEST_THREADS=4` (die cli-Tests starten je einen Hub).
- `pnpm e2e`, `web:e2e` und `e2e:device` heben sich unter Windows selbst auf normale Priorität (`ui/e2e/priority.ts`,
  geprüft von `e2e/priority.spec.ts`), auch unter `testing ci commit`, das niedrig läuft: ein BelowNormal-Prozess bekommt
  keine CPU, solange Prozesse normaler Priorität jeden Kern füllen, und dagegen hilft keine längere Wartezeit.
- `pnpm e2e` gibt jedem Test einen zweiten Versuch (`retries: 1`), aber nur, wenn der erste rot war, während der
  Rechner Verbindungen abbrach (`MACHINE_FAULTS` in `ui/e2e/fixtures.ts`, etwa `ERR_NETWORK_CHANGED`, wenn ein
  WLAN-Adapter neben dem Kabel kommt und geht). Sonst scheitert der zweite Versuch sofort mit "not run again"; der Fehler
  steht im ersten. Was ein Test in `ROADMAP/tasks`, `Backlog/TASKS` oder `ROADMAP/views` anlegt, räumt die Fixture weg,
  schon bevor sie den Kontext schließt (hängt das Schließen, überspringt Playwright alle späteren Teardowns); ebenso
  schreibt sie dort schon die Notiz der Maschinenfehler für den zweiten Versuch (`noteFailedAttempt`). Den Kontext
  selbst früher (mit eigener Zeitgrenze) zu schließen geht nicht: erst die Basis-Fixture hält den Trace eines roten
  Tests an (`trace: 'retain-on-failure'`).
  Einen eigenen Kontext (ein zweites Gerät, ein eigenes Profil) holt ein Test über die Fixture `newContext`, nie
  `browser.newContext()`: nur deren Kontexte werden beobachtet (ein Wächter in `fixtures-retry.spec.ts` prüft das).
- Einen roten Browsertest der CI erst lesen (Artefakt `playwright-traces`), dann wiederholen: Schritte im
  Millisekundenbereich und ein Warten bis zur Zeitgrenze sind ein Wettlauf im Test, keine Last.
- Ein Route-Handler, der vor `route.continue()` wartet, fängt dessen Fehler (`.catch(() => undefined)`): eine Anfrage,
  die beim Ende des Tests noch gehalten wird, wirft sonst „Route is already handled!“ und macht den Test rot.
- Was ein Browsertest anlegt, räumt er mit `removeFile` (`ui/e2e/hub.ts`) oder `removeTree` weg, nie mit `rmSync`:
  Watcher, Engine oder Virenscanner halten eine Datei kurz, `rmSync` scheitert dann mit `EPERM` (Wächter in
  `ui/web/tmp.test.mjs`). Logs der Attrappen (`editor.log`, `docmap.log`) nur über `logLines` (`ui/e2e/lines.ts`) lesen:
  eine halb geschriebene Zeile zählt erst beim nächsten Blick.
- Die Tests teilen einen Vault: Titel und Dateinamen müssen eindeutig sein (ein
  Suchbegriff darf keinen Task eines anderen Tests treffen).
- `keyboard.press('F')` sendet kein Shift: Umschalt+f ist `press('Shift+f')`.
- Ein `<input type="date">` ordnet seine Teile nach der Systemsprache, nicht nach `locale` des Kontexts (auf diesem
  Rechner Tag.Monat.Jahr trotz `en-US`): Ziffern für ein Datum tippen, das in jeder Reihenfolge gleich ist (11.11.),
  und der erste Tab nach dem Jahr bleibt im Feld. `fill()` drückt keine Taste (zählt wie eine Wahl im Kalender).
- Eine Taste oder ein Drag, während ein Schreibvorgang unterwegs ist, wird nicht
  gesendet, sondern mit dem Fehler-Toast `write.busy` ("Still saving - try again in
  a moment.", role=alert) abgelehnt (`App.refusedWhileSaving`: Board `J`/`K`/`H`/`L`,
  Drops, Inbox-Tasten; Karten sind währenddessen nicht ziehbar). Bewusst nicht
  gepuffert: eine gemerkte Taste träfe eine Liste, die die Person noch nicht gesehen
  hat (der laufende Schreibvorgang kann die Karte verschieben oder den Task aus der
  Inbox sortieren). Puffern wäre an dieser einen Stelle einzubauen. Das Event des
  Hubs kann die Änderung zeigen, bevor die Antwort da ist: vor dem nächsten Schritt `settled(page)` abwarten (alle Karten wieder
  ziehbar, der Titel im Detail wieder bearbeitbar; gilt für Board und Inbox),
  nicht nur die sichtbare Änderung. Auf eine Schreibantwort `WRITE_BUDGET` (15 s)
  warten, nicht die 5 s eines `expect`: einen Schritt, der schreibt, in
  `write(page, () => ...)` fassen (wartet auf die Antwort und auf `settled`).
  Absichtlich langsame Schreibvorgänge (`slow`, `holdNextWrite`) brauchen
  `test.slow()`.
- Die Suche trifft Teilstrings (`Board` trifft `Board1`): Titel pro Wiederholung
  mit fester Breite (`r000`, `r001`, ...).
- `--repeat-each` nur mit dem einen Worker: mit `--workers=4` teilen sich die
  Wiederholungen den Vault, und wer nach Positionen in einer Liste fragt (Inbox),
  sieht die Tasks der anderen kommen und gehen.
- Anfragen zählen (`page.on('request')`) für alles, was ein `$effect` auslöst; die
  Unit-Tests mit `svelte/server` sehen keine Effekte. Mehr dazu in der Vorlage `web`.

## Welche Testart (alle drei laufen in `pnpm test`)

- **Rein** (`*.test.ts`): Funktionen und der Zustand der Seite. `App` auf einem Hub aus dem Speicher: `make` und
  `FakeHub` aus `ui/src/lib/appDouble.ts` (auch für die DOM-Tests, nie eine zweite Attrappe bauen).
- **Als Text gezeichnet** (`render` aus `svelte/server`): was eine Komponente anbietet. Ein `$effect` läuft dort nie.
- **Im DOM** (`*.dom.test.ts`, erste Zeile `// @vitest-environment jsdom`, `mount` + `flushSync`, danach `unmount`
  und `app.stop()`): Logik in Effekten und Zustände über die Zeit (Liste aus dem Cache, dann die frische). Vorlage:
  `ui/src/views/PlanView.dom.test.ts`. Nutzt die Datei Runen (`$state`), heißt sie `*.dom.svelte.test.ts`. Kein
  Ersatz für die Browser-Tests: jsdom kennt kein Layout, kein Scrollen und kein axe. Die `resolve.conditions` für
  den Browser-Build von Svelte setzt `vite.config.ts` nur unter vitest.
- Logik muss nicht mehr nur deshalb in eine reine Funktion gezogen werden, weil sie in einem Effekt steht; eine reine
  Funktion bleibt trotzdem die erste Wahl, wo sie die Sache einfacher macht (`dropsChoice`).

## Web-Plattform

- Ziel: Baseline `widely` (`.mwgrc`). Vor neuem HTML/CSS/JS der Seite (`ui/src`, `ui/web`) die Leitlinie fragen:
  `DISABLE_TELEMETRY=1 npx -y modern-web-guidance@latest search "<Frage>"` (dann `retrieve <id>`); das Regelwerk des Maintainers
  für das Web ist privat und hier nicht mit Namen genannt.
- **Browser Support** (entschieden 2026-11-21: die Untergrenze Chrome/Edge 86 entfällt, es gilt Baseline `widely`
  überall; `.mwgrc`, `browserslist` in `ui/package.json` als `baseline widely available`, heute Chrome/Edge 125,
  Firefox 126, Safari 17.5): Chrome und Edge voll, Firefox und Safari nur lesend (README, Tabelle "Which browser does
  what"; geprüft von `ui/e2e-web/engines.spec.ts` und `readonly.spec.ts`). "Nur lesend" hängt an der File System Access
  API (Ordner-Handle, `showDirectoryPicker`), die Firefox und Safari nicht haben, nicht an der Version. Ein Feature, das
  nicht `widely` ist, nur mit Feature-Erkennung und Rückfall, der die Matrix weiter trägt: `requestIdleCallback`
  (`ui/src/views/loader.ts`, Safari hat es nicht) und `getCoalescedEvents` (`BoardEditor.svelte`, Safari erst ab 18.2).
  Prüfen gegen `web-features` / `@mdn/browser-compat-data`, nicht aus dem Gedächtnis (ein Feature von web-features
  gilt als `widely`, auch wenn ein Teil davon später kam). Polyfills, wo noch genutzte Browser sie brauchen (lieber einer zu viel), laufen nur nach der Prüfung: dynamisch per `import()`, in einer `file://`-Seite mitgebündelt.
- Bewusst behalten (Stand 2026-11-21, alles andere der Funde ist auf `toSorted()`, `toReversed()`, `findLast()`,
  `Promise.withResolvers()` und `Intl.Segmenter` ohne Rückfall umgestellt): `[...set].sort()` in `crossAreas`
  (`app.svelte.ts`), dort ist `[...x]` die Umwandlung eines `Set` in ein Array, keine Kopie, `toSorted` gibt es auf
  `Set` nicht.
  `build.target` (`vite.config.ts`, beide Builds) steht seit 2026-12-09 auf `baseline-widely-available` (Vites Wert, der
  mit Vite der Matrix folgt, statt eines Zahlenwerts ohne Bezug zu ihr). Gemessen gegen `es2022` (Vite 8.3): die Ausgabe
  der Seite ist gleich groß (Start 882 kB, Budget 897 kB; Web-Variante 2 776 373 Byte in beiden Fällen); es ist die
  Untergrenze der Syntax, nicht der APIs; die APIs (`.at()`, `toSorted`, `lib: ES2024`) stehen oben. `tsconfig.json`
  `target` bleibt `ES2022` (nur Typprüfung, keine Ausgabe).
- `legacy-scan` ist ein Gate auf neue Funde: `cd ui && pnpm lint:legacy` (CI-Job `ui`, Profil `quick`; der Scanner ist
  eine exakte devDependency, es gilt die Lieferketten-Regel aus `ui/pnpm-workspace.yaml`). Ein Fund wird behoben oder
  kommt mit Grund nach `ui/lint/legacy-scan.baseline.json` (`kept`); beim Heben der Version werden `scanner` und `kept`
  im selben Commit erneuert. `.claude/settings.json` schaltet die
  Telemetrie ab und erlaubt nur `npx -y modern-web-guidance@latest *` (für die Suche des Skills).

## Nie

- Den Hub nicht aus einer Claude-Sitzung installieren oder starten
  (`tasks-hub install|start|autostart`): die Claude-App leitet AppData und HKCU um.
- Keine Pull Requests und kein direkter Push auf `main`: fertig, committen, auf `origin/main` rebasen und landen mit
  `nvim -n -i NONE --headless -u NONE -l $REPOS_DIR/testing.nvim/scripts/testing.lua ci land <sha>` (aus einem
  Worktree mit `--root=<worktree>`). Das schiebt den Commit auf einen Prüf-Branch `ci/<repo>-<sha>`, wartet auf die
  gehostete CI (`ci.yml` läuft auch auf `ci/**`) und spult `main` erst nach Grün vor (`CI-05`). Der pre-push-Hook
  (`testing ci hook guard`) weist einen direkten Push von `main` ab, sobald der Workflow auf `ci/**` läuft;
  `TESTING_DIRECT_PUSH=1` nur im Notfall und auf Stefans Wort. `.testing.lua` braucht dafür kein
  `ci.workflow.land = true`: `ci.yml` ist von Hand geschrieben, nicht von `testing init --workflow` erzeugt, und Hook
  wie `ci land` lesen den Trigger `ci/**` aus der Workflow-Datei selbst. Vor dem Landen `git log origin/main..HEAD`
  ansehen. Keine Co-Autorenschaft von Claude.
- Git: In einer Cloud-Sitzung (`CLAUDE_CODE_REMOTE` gesetzt) nie auf `main` pushen, nur auf den eigenen Branch `claude/…`; gelandet wird lokal per Rebase, der Geräteschlüssel signiert dabei (`GIT-09`), dann wie oben mit `ci land`.
