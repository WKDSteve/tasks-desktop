-- The window of the shell (crates/tasks-app, docs/SHELL.md) in the language it remembers, in the real WebView2, app
-- `shell-window` of .testing.lua:
--   testing sheets step window-language --headed
-- Checked here:
-- * the window starts again in German when German is remembered: menu bar and <html lang>, and no text, label or title
--   is a key of the page's words ("nav.today")
-- * a task in a window of its own (the button in its float) starts in German too, watched from before its first
--   paint: the window that opened it holds a watcher on every document that comes into it. The same for a second start
--   of that window, with the whole page in it (the list)
-- * "Attach a file" reaches the file field of the page, on a click of the person as the browser demands
-- * "Take a screenshot" is offered in WebView2 (the interface is there and the policy of the page lets it), and a capture
--   that fails is told in the words of the page
-- The keys are not written down here: they come from the page's own words, the English ones (the list ui/e2e/
-- lang-switch.spec.ts reads), so a word that German lacks is found too.
-- Stays by hand (attach-hardware-live.sheet.lua), with the reason: the file dialog and the choice of a screen are
-- windows of Windows and of WebView2, which no step of a webview sheet reaches; an open one would hold the run up. So
-- the click on the file field is stopped here just before its dialog, and the capture is answered in its place. The
-- first window is looked at as soon as the steps reach it after its start, not from its first paint (nothing of the run
-- is in it before); that is what the second window is watched for.
-- Needs msedgedriver at the version of the installed WebView2 ($TESTING_MSEDGEDRIVER); not part of the CI (a desktop).

local BAR =
  [==[[...document.querySelectorAll('[role=menubar] button.mb-trigger')].map((b) => b.textContent.trim()).join(' ')]==]
local FLOAT = "aside[data-surface=aside]"
local IMAGE = FLOAT .. ' details[data-choice="image"] summary'
local SHOT = FLOAT .. ' button[data-choice-id="image-screenshot"]'

return {
  id = "tasks-desktop.window-language",
  title = "tasks-desktop: the window of the shell and a window of a task start in the remembered language, no key shows, and files and screenshots answer",
  task = "tasks-desktop/webview-sheet-tauri-fenster-des-hubs-startet-in-der",
  engine = "webview",
  app = "shell-window",
  sizes = { { cols = 1280, rows = 860 } },
  steps = {
    {
      wait = "location.hostname === '127.0.0.1' && sessionStorage.getItem('tasks-desktop.session') !== null"
        .. " && document.querySelector('[role=menubar]') !== null",
      timeout = 30000,
      note = "the page of the own hub, paired",
    },
    -- English first, for its words: they are the list of the keys.
    {
      expect = "(localStorage.setItem('tasks-desktop.lang', 'en'), location.hash = '#view=list', location.reload(), true)",
      note = "a start in English",
    },
    {
      wait = [==[(() => {
        const urls = performance.getEntriesByType('resource').map((e) => e.name)
          .filter((u) => /\/assets\/i18n-(hints-|views-)?en-[^/]+\.js$/.test(u));
        if (document.documentElement.lang !== 'en' || new Set(urls).size !== 3) return false;
        sessionStorage.setItem('window-language.words', JSON.stringify([...new Set(urls)]));
        return true;
      })()]==],
      timeout = 30000,
      note = "English, with its three parts of words",
    },
    {
      expect = "(localStorage.setItem('tasks-desktop.lang', 'de'), location.reload(), true)",
      note = "German remembered, and a start in it",
    },
    {
      wait = "document.documentElement.lang === 'de' && document.querySelector('button.row') !== null && "
        .. BAR
        .. ".includes('Arbeit')",
      timeout = 30000,
      note = "the window started in German",
    },
    {
      expect = [==[Promise.all(JSON.parse(sessionStorage.getItem('window-language.words')).map((u) => import(u))).then((parts) => {
        const keys = new Set(parts.flatMap((p) => Object.keys(p.default)).filter((k) => k.includes('.')));
        const look = (seen, text) => {
          const t = (text ?? '').trim();
          if (t !== '' && (keys.has(t) || /^hint\.[a-z_.]+$/.test(t))) seen.add(t);
        };
        const names = ['aria-label', 'title', 'placeholder', 'data-hint'];
        const visit = (seen, node) => {
          if (node.nodeType === 3) return look(seen, node.textContent);
          if (node.nodeType !== 1) return;
          for (const n of names) look(seen, node.getAttribute(n));
          for (const child of node.childNodes) visit(seen, child);
        };
        // Every key the document shows from now on, and those it shows already.
        window.__watch = (doc) => {
          const seen = new Set();
          new doc.defaultView.MutationObserver((records) => {
            for (const r of records) {
              if (r.type === 'characterData') look(seen, r.target.textContent);
              else if (r.type === 'attributes') look(seen, r.target.getAttribute(r.attributeName));
              else r.addedNodes.forEach((n) => visit(seen, n));
            }
          }).observe(doc, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: names });
          if (doc.documentElement) visit(seen, doc.documentElement);
          return seen;
        };
        window.__seen = window.__watch(document);
        return keys.size > 500 && keys.has('nav.today');
      })]==],
      timeout = 15000,
      note = "the keys of the page, and a watcher on this window",
    },
    { expect = "[...window.__seen].join(' ') === ''", note = "no key in the window" },
    { shot = "window-de", note = "the window in German" },

    { click = 'button.row[data-mark-id="lib.nvim/alpha"]', note = "the task alpha" },
    {
      wait = "document.querySelector('"
        .. FLOAT
        .. " button[data-attach=file]:not(:disabled)') !== null",
      timeout = 20000,
      note = "its float with the attach buttons",
    },
    {
      expect = [==[(() => {
        window.__file = [];
        document.addEventListener('click', (e) => {
          if (!(e.target instanceof HTMLInputElement) || e.target.type !== 'file') return;
          e.preventDefault();
          window.__file.push([e.target.hasAttribute('data-file-picker'), navigator.userActivation.isActive]);
        }, true);
        return document.querySelector('aside[data-surface=aside] button[data-attach=file]').textContent.trim() === 'Datei anhängen';
      })()]==],
      note = "the file dialog is stopped just before it opens",
    },
    { click = FLOAT .. " button[data-attach=file]", note = "Datei anhängen" },
    {
      wait = "JSON.stringify(window.__file) === '[[true,true]]'",
      timeout = 5000,
      note = "the file field was asked for its dialog, once, by a click of the person",
    },
    { click = IMAGE, note = "Bild" },
    {
      wait = "(() => { const b = document.querySelector('"
        .. SHOT
        .. "'); return b !== null && b.textContent.includes('Screenshot aufnehmen')"
        .. " && b.getAttribute('aria-disabled') !== 'true'; })()",
      timeout = 5000,
      note = "WebView2 can take a screenshot, the entry is offered",
    },
    {
      expect = [==[(() => {
        const devices = navigator.mediaDevices;
        if (!Function.prototype.toString.call(devices.getDisplayMedia).includes('[native code]')) return false;
        window.__asked = 0;
        devices.getDisplayMedia = () => {
          window.__asked += 1;
          return Promise.reject(new DOMException('no capture in this run', 'NotSupportedError'));
        };
        return true;
      })()]==],
      note = "the capture of WebView2 itself is there; it is answered with a failure",
    },
    { click = SHOT, note = "Screenshot aufnehmen" },
    {
      wait = "window.__asked === 1 && document.querySelector('"
        .. FLOAT
        .. "').textContent.includes('Die Aufnahme ist nicht gelungen: nichts angehängt.')",
      timeout = 5000,
      note = "the failure is told in the words of the page",
    },
    {
      expect = "[...window.__seen].join(' ') === ''",
      note = "no key in the window, its float and its message either",
    },

    -- A window of its own for the task. Whatever document comes into it is watched from the moment it is there.
    {
      expect = [==[(() => {
        const open = window.open.bind(window);
        window.open = (...args) => {
          const child = open(...args);
          window.__child = child;
          window.__starts = [];
          let last = null;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            let doc = null;
            try { doc = child.closed ? undefined : child.document; } catch { /* between two documents */ }
            if (doc === undefined) return;
            if (doc && doc !== last && doc.URL !== 'about:blank') {
              last = doc;
              const early = doc.querySelector('[role=menubar], .solo') === null;
              window.__starts.push({ doc, early, seen: window.__watch(doc) });
            }
            setTimeout(() => channel.port2.postMessage(0), 0);
          };
          channel.port2.postMessage(0);
          return child;
        };
        return true;
      })()]==],
      note = "a watcher for the window that comes",
    },
    { click = FLOAT .. " button.detach", note = "In eigenem Fenster öffnen" },
    {
      wait = "window.__starts?.length === 1 && window.__child.document.querySelector('.solo button[data-attach=file]') !== null",
      timeout = 30000,
      note = "the window of the task, with its attach buttons",
    },
    {
      expect = "window.__starts[0].early && window.__child.document.documentElement.lang === 'de'"
        .. " && window.__child.document.querySelector('.solo button[data-attach=file]').textContent.trim() === 'Datei anhängen'",
      note = "in German, and watched since before it drew anything",
    },
    {
      expect = "[...window.__starts[0].seen].join(' ') === ''",
      note = "no key in it, from the first paint on",
    },

    {
      expect = "(window.__child.location.hash = '#view=list', window.__child.location.reload(), true)",
      note = "the same window starts again, with the whole page",
    },
    {
      wait = "window.__starts.length === 2 && window.__child.document.querySelector('button.row') !== null",
      timeout = 30000,
      note = "the list in it",
    },
    {
      expect = "window.__starts[1].early && window.__child.document.documentElement.lang === 'de'"
        .. " && window.__child.document.querySelector('[role=menubar]').textContent.includes('Arbeit')",
      note = "in German, and watched since before it drew anything",
    },
    {
      expect = "[...window.__starts[1].seen].join(' ') === ''",
      note = "no key in it, from the first paint on",
    },

    -- The counter-check: a key put into each window is seen, so the empty lists above mean something.
    {
      expect = [==[(() => {
        for (const doc of [document, window.__child.document]) {
          doc.body.append(Object.assign(doc.createElement('span'), { textContent: 'nav.today' }));
        }
        return new Promise((done) => setTimeout(() =>
          done([window.__seen, window.__starts[1].seen].every((s) => [...s].join(' ') === 'nav.today')), 100));
      })()]==],
      note = "a key put into both windows is seen",
    },
    { expect = "(window.__child.close(), true)", note = "the second window closes" },
  },
}
