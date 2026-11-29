-- The contacts in the meeting form and the meetings of a contact, against a hub with a vault and the real engine (the
-- app `contacts-hub` of .testing.lua: tools/sheet-contacts-vault.mjs), step by step:
--   testing sheets step contact-suggestions --headed
-- The unit tests (ui/src/views/MeetingForm.contacts.dom.test.ts) check the form against a double of the hub; this sheet
-- checks what the engine says: which contact a participant line is (a link wins, an address only when one contact has
-- it) and the history it derives from the meetings. Steps go by ids and data attributes; what a contact holds is read
-- through the hub (`/api/tasks/contact`) with the session of the page.

local AREA = "lib.nvim"
local RICK = AREA .. "/sheet-rick"

-- An answer of the hub to a read, with the session the page holds; `test` is an expression of `d`, the document.
local function api(path, test)
  return "(async () => { const r = await fetch('/api/tasks/"
    .. path
    .. "', { cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' +"
    .. " sessionStorage.getItem('tasks-desktop.session') } }); if (!r.ok) return false; const d = await r.json(); return "
    .. test
    .. "; })()"
end

-- The history of a contact as the hub gives it: the ids of its meetings, in order.
local function history(id, ids)
  return api(
    "contact?id=" .. id,
    "JSON.stringify((d.history ?? []).map((h) => h.id)) === '" .. ids .. "'"
  )
end

local FORM = "dialog.meeting-form[open]"
-- The fields of the first participant row: name, address, role.
local function field(n)
  return "document.querySelectorAll('" .. FORM .. " .person input')[" .. n .. "]"
end

-- A name typed into the participant field as a person picks it from the list: the value, then `change`.
local function choose(value)
  return "(() => { const e = document.querySelector('"
    .. FORM
    .. " [data-participant-name]'); if (!e) return false; e.value = '"
    .. value
    .. "'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));"
    .. " return true; })()"
end

-- Empty the three fields of the first row again.
local CLEAR = "(() => { for (const e of document.querySelectorAll('"
  .. FORM
  .. " .person input')) { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()"

return {
  id = "tasks.contact-suggestions",
  feature = "tasks.contact-suggestions",
  task = "tasks-desktop/handlauf-kontaktvorschlaege-im-meeting-formular-und-verlauf",
  title = "tasks-desktop: contact names offered in the meeting form and filled from the one contact; the meetings of a contact by link and by address, the latest first; an address two contacts hold is no contact",
  engine = "browser",
  app = "contacts-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    {
      open = "${link}&view=meetings",
      note = "the link of the hub, the meetings of the tab Office",
    },
    {
      wait = "document.querySelector('[role=menubar]') !== null",
      timeout = 20000,
      note = "paired, the page is there",
    },

    -- what the engine resolves, before the page is asked
    {
      wait = history(RICK, '["' .. AREA .. '/sheet-mail-new","' .. AREA .. '/sheet-link-old"]'),
      timeout = 20000,
      note = "Rick's history: the meeting with his address, then the older one with the link",
    },
    {
      expect = history(AREA .. "/sheet-same-a", '["' .. AREA .. '/sheet-same-link"]'),
      note = "Same A: only the meeting that links to A, not the one with the address two contacts hold",
    },
    {
      expect = history(AREA .. "/sheet-same-b", "[]"),
      note = "Same B: none",
    },

    -- the form: the names offered, one contact fills, two do not
    {
      wait = "document.querySelector('section.meetings [data-meetings-new]')?.disabled === false",
      timeout = 20000,
      note = "the view of the meetings, a new one can be made (the meetings of the vault are older than its past part)",
    },
    -- the key belongs to the view: the focus in it, as after a click into the list
    { focus = "section.meetings [data-meetings-new]" },
    { press = "n", note = "n: a new meeting" },
    {
      wait = "document.querySelector('" .. FORM .. "') !== null",
      timeout = 15000,
      note = "the form",
    },
    { click = FORM .. " fieldset.group > button", note = "Add participant" },
    {
      wait = "[...document.querySelectorAll('#meeting-contact-names option')].some((o) => o.value === 'Sheet Rick' && o.textContent === 'Sheet GmbH')",
      timeout = 15000,
      note = "Sheet Rick is offered, his organisation beside him",
    },
    {
      expect = "[...document.querySelectorAll('#meeting-contact-names option')].filter((o) => o.value === 'Sheet Twin').length === 1",
      note = "a name two contacts have is offered once",
    },
    { expect = choose("Sheet Rick"), note = "Sheet Rick chosen" },
    {
      wait = field(1)
        .. "?.value === 'sheet.rick@example.org' && "
        .. field(2)
        .. "?.value === 'Lead'",
      timeout = 5000,
      note = "his address and his role are filled",
    },
    { shot = "form-rick" },
    { expect = CLEAR, note = "the row emptied" },
    { expect = choose("Sheet Twin"), note = "Sheet Twin chosen" },
    {
      expect = field(1) .. "?.value === '' && " .. field(2) .. "?.value === ''",
      note = "nothing is filled: the name is two contacts",
    },
    { press = "Escape", note = "Escape" },
    {
      wait = "document.querySelector('"
        .. FORM
        .. "') === null || document.querySelector('"
        .. FORM
        .. " .leave-ask') !== null",
      timeout = 5000,
      note = "the form closes, or asks first",
    },
    {
      expect = "(document.querySelector('"
        .. FORM
        .. " .leave-ask button:first-of-type')?.click(), true)",
      note = "Discard, when it asks",
    },
    {
      wait = "document.querySelector('" .. FORM .. "') === null",
      timeout = 5000,
      note = "the form is closed, nothing made",
    },

    -- the page of a contact: the history, the latest first; a click opens the meeting
    {
      expect = "(location.hash = '#view=contacts', true)",
      note = "the contacts of the tab Office (the address of the view, the page stays paired)",
    },
    {
      wait = "document.querySelector('[data-contact=\"" .. RICK .. "\"]') !== null",
      timeout = 20000,
      note = "Sheet Rick in the list",
    },
    { click = '[data-contact="' .. RICK .. '"]', note = "his page" },
    {
      wait = "document.querySelectorAll('[data-contact-history] li').length === 2",
      timeout = 15000,
      note = "two meetings",
    },
    {
      expect = "document.querySelector('[data-contact-history] li button')?.textContent.trim() === 'Sheet mail new'",
      note = "the latest first: the one that names his address",
    },
    {
      expect = "document.querySelectorAll('[data-contact-history] li')[1]?.textContent.includes('Lead')",
      note = "the older one with the role of its line",
    },
    { shot = "contact-history" },
    { click = "[data-contact-history] li button", note = "the latest meeting" },
    {
      wait = "document.querySelector('dialog.meeting-page[open]')?.textContent.includes('Sheet mail new') === true",
      timeout = 15000,
      note = "its page opens",
    },
  },
  judge = {
    "the list of names under the participant field shows the organisation beside a name",
    "the meetings on the page of a contact read as a list of links with their day and role",
  },
}
