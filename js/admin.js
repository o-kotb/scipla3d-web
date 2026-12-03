// Administrator view: moderate the approval queue, browse the ledger,
// control any printer.
//
// Nothing here is a security boundary. Every admin endpoint re-checks
// the caller server-side; this page only avoids showing controls that
// would fail. See auth.rs.
//
// Rows are built with DOM calls rather than innerHTML. The identity on a
// reservation comes from the database — a student ID today, an Entra ID
// e-mail address after the migration — and neither is something to hand
// to the HTML parser.

let activeTab = 'queue';

// The printer filter follows config.toml, like the week strip does. So do the
// names in the queue: the reservation list can arrive before
// /api/printers has, and until it does printerLabel() can only give
// back the raw id ("printer-04" where the operator expects "#4").
document.addEventListener('printersLoaded', () => {
    renderMaintenancePanel();
    // The Fault reports badge counts `open_incidents` off this list.
    renderTabBadges();
    // Only the machine labels changed, so the page in hand is redrawn
    // rather than asked for again.
    if (activeTab === 'log') renderRecords();

    // Both ledgers filter by machine, and both lists come from the same
    // fleet — one loop rather than two that can drift apart.
    for (const id of ['filter-printer', 'fault-filter-printer']) {
        const select = document.getElementById(id);
        if (!select) continue;

        const previous = select.value;
        select.replaceChildren(new Option(t('admin.allUnits'), 'ALL'));
        for (const printer of window.printers) {
            select.appendChild(new Option(printer.label, printer.id));
        }
        // Keep the operator's current filter if that printer still exists.
        select.value = window.printers.some((p) => p.id === previous) ? previous : 'ALL';
    }
    if (activeTab === 'faults') renderFaultRecords();
});

// Hide the dashboard from anyone who is not an admin. They would get 403
// from every call anyway; this explains why instead of showing an empty
// page full of errors.
document.addEventListener('identityLoaded', () => {
    const body = document.getElementById('admin-body');
    const refusal = document.getElementById('not-admin');

    if (window.me && window.me.is_admin) {
        loadFilesSetting();
        renderMaintenancePanel();
        renderTabBadges();
        // `?booking=<id>`: the link in a student's booking e-mail, carried
        // here by `sendAdminsToTheirPage`. The ledger card it names is the
        // record; whatever the e-mail's text says is not.
        const linked = takeBookingParam();
        if (linked !== null) {
            if (isBookingId(linked)) {
                recordLinkPending = true;
                revealRecord(linked);
            } else {
                showToast(t('booking.linkGone'), 'error');
            }
        }
        return;
    }

    body.style.display = 'none';
    refusal.style.display = '';
    showRefusedIdentity();
});

// The paragraph holding this is one translated string, so anything that
// rebuilds it — a language switch, and the first pass i18n.js makes over
// the static markup — drops the name and it has to be written back in.
function showRefusedIdentity() {
    // Only while the refusal is actually on screen: for an admin this
    // paragraph is hidden and naming them in it would be nonsense.
    if (document.getElementById('not-admin').style.display === 'none') return;
    const slot = document.getElementById('not-admin-identity');
    if (slot) slot.textContent = window.me
        ? (window.me.display_name || window.me.email || window.me.identity)
        : t('identity.unrecognised');
}

// Registered after i18n.js's own handler, so it runs after that first
// pass over the static markup. Only matters in the race where /api/me
// answers before the document has finished parsing.
document.addEventListener('DOMContentLoaded', showRefusedIdentity);

// --- helpers ---------------------------------------------------------
//
// `cell`, `text`, `placeholderRow`, `whoCell` and `stamped` lived here
// for the approval table and went with it. Nothing on this page builds a
// <tr> any more: the ledger, the fault ledger and every panel are cards,
// built with el() and stampAttrs() from js/shared.js.

// slotRange() lives in js/reserve.js, which admin.html loads before this
// file. It used to be reimplemented here, and both copies dropped the
// end date — so a booking running past midnight read "19:00 to 14:15" in
// the ledger as well as on the cards. One implementation now.
function slotText(record) {
    return slotRange(record.start_time, record.end_time);
}

// A booking's owner as a person, never as the raw stored id (an opaque
// Entra oid under token validation). Name over e-mail, and only the id
// as a last resort for rows made before those were recorded.
function personName(record) {
    return record.user_display || record.user_email || record.user;
}
// The two states this dropdown offers, which is not the whole of what
// the server will accept (SETTABLE_STATUSES in routes/reservations.rs
// is approved / denied / voided). Anything else a record can be in is
// shown, greyed, but not offered.
//
// Voiding is off this list deliberately. Approve and deny are the two
// halves of one decision on a booking nobody has ruled on yet, and a
// dropdown is exactly right for a choice between them. Taking a machine
// back from somebody who already has it is not the third value of that
// choice — it happens later, for its own reasons, and it undoes
// something rather than deciding it. It is a button on the card, next
// to the other things done to a booking that is already settled.
const SETTABLE_STATUSES = [['approve', 'approved'], ['deny', 'denied']];

// The dropdown that changes a record's state.
//
// Six of the eight statuses are not offered here, and all six have to
// be *shown* anyway or the select would sit on "Approve"
// and read as though the booking were approved. "pending" is the initial
// state: moving back to it would silently un-approve a live booking.
// "cancelled" is the booker's own word for handing the machine back,
// and an admin doing the same thing is "voided" — collapsing the two
// would lose who ended the slot. "released" and "out_of_time" are the
// system's — the slot ran out with nobody at the machine, and it ran out
// with somebody at it — and
// "completed" is the booker saying they are finished, and "voided" is
// the button below. So a record in any of them gets a disabled option
// carrying its current state, selected, ahead of the two real choices.
// Selecting one of those still works:
// re-approving a booking its owner called off is how a cancellation made
// by mistake is undone, and the server re-runs the overlap check on it
// like any other approval — and resets the idle countdown with it, which
// is what stopped a re-approved `released` booking being released again
// inside the minute.
function statusSelect(record) {
    const select = document.createElement('select');
    select.className = 'status-select';

    const settable = SETTABLE_STATUSES.some(([, value]) => value === record.status);
    if (!settable) {
        const current = new Option(t(statusKey(record.status)), record.status, true, true);
        current.disabled = true;
        select.appendChild(current);
    }
    for (const [key, value] of SETTABLE_STATUSES) {
        const option = new Option(t(`action.${key}`), value);
        option.selected = record.status === value;
        select.appendChild(option);
    }

    select.addEventListener('change', async () => {
        const status = select.value;
        // Closed without pressing: the dropdown goes back to what is true.
        if (!await decideWithMail(record, status, () => handleAction(record.id, status))) {
            select.value = record.status;
        }
    });
    return select;
}

// --- data ------------------------------------------------------------
//
// Two lists, on purpose.
//
// The *live* schedule lives in js/reserve.js, which fetches
// `/api/reservations`, polls it and tells everyone when it changed. The
// approval queue below is one of its readers; the selected printer's
// schedule is another, drawn by that file into the reservations panel
// in the records column — the same panel the student page carries, so
// two views cannot drift apart. That list is bounded to what is
// happening now (see LIST_WINDOW in routes/reservations.rs), which is
// the only thing any of those readers asks about.
//
// The *ledger* — the Reservations tab — is its own paged endpoint,
// `/api/admin/reservations`, because it is the one reader that wants
// history and history has no ceiling. See loadRecords below.

document.addEventListener('reservationsChanged', () => {
    // How many decisions are waiting, on the tab button that leads to
    // them. It is the live list's job: the ledger page in view is a
    // filtered slice and cannot count what is not on it.
    renderTabBadges();
    // The ledger has its own endpoint, so this re-reads the page in
    // view rather than the whole table — which is also how a status
    // just changed from a card gets back onto it.
    if (activeTab === 'log') loadRecords();
});

// --- the two tab badges ----------------------------------------------
//
// The home tab used to carry both of these as cards: an approval queue
// and a card of open fault reports. Each was a second place to read —
// and answer — a queue that already had a tab of its own, and the two
// copies drifted (the queue table offered ✓/✗ that the record card
// offered again, with different refusals drawn in different places).
//
// What is left of them is the count. A tab button saying "Reservations"
// says nothing about whether anybody is waiting on you; with the number
// on it, the home tab can be what it is — the fleet and the machine in
// front of you — and the work lives behind the tab that manages it.
//
// The reservations badge counts **decisions**, not bookings: a pending
// booking and a live booking whose owner is asking for more time are the
// same question (somebody wants time that comes off whoever is next),
// which is why the deleted queue held both. `pendingDecision` is the one
// place that says so, and the Reservations tab's own cards draw the two
// answers for each.
function pendingDecision(reservation) {
    if (reservation.status === 'pending') return true;
    // A closed booking cannot carry an extension request — the server
    // clears `requested_end_time` when it denies, voids or cancels one —
    // but a row written before it did would otherwise sit in this count
    // for ever, asking about a slot nobody holds.
    return !!reservation.requested_end_time
        && !RECORD_CLOSED.includes(reservation.status);
}

function renderTabBadges() {
    const waiting = (window.reservations || []).filter(pendingDecision).length;
    setTabBadge('tab-badge-log', waiting, t('admin.pendingCount', { count: waiting }));

    // Open reports across the whole fleet, off `/api/printers` — the
    // same count that used to be a badge beside each machine's name in
    // the week strip. Per machine it was a number nobody could act on
    // from where it was drawn; here it is the depth of the queue behind
    // the button that opens it.
    const open = (window.printers || [])
        .reduce((sum, printer) => sum + (printer.open_incidents || 0), 0);
    setTabBadge('tab-badge-faults', open, t('incident.openCount', { count: open }));
}

// Hidden at zero rather than drawn as "0": an empty queue is the normal
// state, and a badge that is always there stops being a signal.
function setTabBadge(id, count, title) {
    const badge = document.getElementById(id);
    if (!badge) return;
    badge.hidden = count === 0;
    badge.textContent = String(count);
    badge.title = title;
}

// --- tabs ------------------------------------------------------------

function switchTab(targetTab) {
    activeTab = targetTab;
    // The bar popup hangs off <body>, so a tab change would otherwise
    // leave it floating over a page it no longer describes.
    if (typeof closeBarPopup === 'function') closeBarPopup();

    const views = {
        queue:    document.getElementById('view-active-dispatch'),
        log:      document.getElementById('view-master-log'),
        faults:   document.getElementById('view-fault-log'),
        settings: document.getElementById('view-settings'),
    };
    const buttons = {
        queue:    document.getElementById('tab-btn-queue'),
        log:      document.getElementById('tab-btn-log'),
        faults:   document.getElementById('tab-btn-faults'),
        settings: document.getElementById('tab-btn-settings'),
    };

    // The week view sits above the tabs in the markup, so it is not one
    // of the views; it belongs with the dispatch tab all the same —
    // nobody reading the ledger or editing settings wants a calendar
    // over it.
    const week = document.getElementById('week-panel');
    if (week) week.style.display = targetTab === 'queue' ? 'block' : 'none';
    // Shown again, it is scrolled back to today: hiding it threw the
    // reader's position away, and Monday is not where the week starts
    // being interesting.
    if (week && targetTab === 'queue' && typeof weekReposition === 'function') weekReposition();

    for (const [name, view] of Object.entries(views)) {
        // The dispatch view needs 'grid' for its two-column layout;
        // the others are plain full-width blocks.
        view.style.display = name === targetTab ? (name === 'queue' ? 'grid' : 'block') : 'none';
        buttons[name].style.background = name === targetTab ? 'var(--accent)' : '#64748b';
    }

    if (targetTab === 'log') {
        loadRecords();
        // The one thing a record card needs that is not on the
        // reservation row: the plate's weight and filaments. One
        // whole-fleet fetch, not one per card, re-read on each visit
        // because the file library changes underneath you. Fault
        // reports are *not* fetched here — a report is not part of a
        // booking; the Fault reports tab is where they are read.
        loadLedgerFiles();
    }
    // Load the settings the first time the tab is opened rather than on
    // every page load, so the ordinary dispatch view stays quick.
    if (targetTab === 'faults') loadFaultPage();
    if (targetTab === 'settings') {
        if (fleet === null) loadFleet();
        loadSettingsPanels();
    }
}

// --- who is waiting on a decision -------------------------------------
//
// The three-column approval table that stood on the home tab is gone.
// Approving a booking and granting an extension both happen on the
// booking's own card in the Reservations tab now — the ✓/✗ pair on the
// head of a pending card, and the extension block inside an open one —
// so the decision is made next to everything recorded about what is
// being decided, rather than from a row carrying a name and a machine.
//
// `pendingDecision` above is what puts the count on that tab's button.

// dayAndTime() lives in reserve.js, which this page loads. It dates the
// time whenever the date is news, which an extension past midnight is.
function slotClock(iso) {
    return typeof dayAndTime === 'function'
        ? dayAndTime(new Date(iso))
        : new Date(iso).toLocaleString();
}

// Granting or refusing extra time. Refusals come back as a sentence —
// most often that the machine has since been booked by somebody else,
// which is exactly why the server re-checks rather than trusting the
// check made when the extension was asked for.
async function handleExtension(reservationId, approve) {
    let ok = false;
    try {
        const response = await fetch(
            `/api/reservations/${encodeURIComponent(reservationId)}/extension`,
            {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ approve }),
            },
        );
        if (!response.ok) showToast((await response.text()).trim(), 'error');
        ok = response.ok;
    } catch (error) {
        console.error('Failed to decide the extension:', error);
        showToast(t('common.noServer'), 'error');
    }
    await loadReservations();
    return ok;
}

// --- every reservation, in full --------------------------------------
//
// This was a three-column table: who, which machine, and a status
// dropdown. Everything else the system knows about a booking — what it
// is for, what it is printed in, which plate, whether anybody turned up,
// how it went, what went wrong, who else is on it — was either on
// another screen or nowhere at all, and an operator answering "what
// happened with printer-04 on Tuesday" had to open three of them.
//
// So it is one card per booking with every recorded field on it and the
// button for each thing next to the thing it acts on: the status
// dropdown by the status, the extension decision by the extension, the
// × by the member it removes, the resolve box by the report it closes.
//
// The data all arrives on the reservation row itself, except the plate's
// weight and filaments (the file library, which an admin is served in
// full), and that is one fetch rather than one per card. Fault reports
// are not on it at all: they are their own tab, because a fault belongs
// to a machine and not to whoever happened to hold the slot.

// Which cards are expanded, kept out here so the thirty-second reload of
// the ledger does not close one somebody is reading. Same reason
// `cardState` lives at the top of reserve.js.
const openRecords = new Set();
const recordMemberDrafts = new Map();

function toggleRecord(id) {
    if (openRecords.has(id)) openRecords.delete(id);
    else openRecords.add(id);
    // A render, not a reload: expanding a card must not cost a round
    // trip, and the page it is on is already in hand.
    renderRecords();
}

// --- one page of the ledger ------------------------------------------
//
// This tab used to filter, sort and draw `window.reservations`, which is
// every booking the system holds. That made opening it cost the whole
// table over the tunnel — again on every thirty-second poll — and put a
// card in the DOM for every match. How many rows that is depends on
// `reservations.retention_days` — 30 by default, and 0 keeps the ledger
// for ever — so it is not a cost this page has any control over.
//
// It now asks `GET /api/admin/reservations` for exactly the page it is
// about to draw. PostgreSQL does the filtering, the ordering, the
// counting and the slicing; the browser holds one page. The three
// filters go with the request rather than being applied to what came
// back, so a search covers the whole ledger and not merely the page in
// view — which is the half of this that makes small pages usable.
//
// `loadRecords` fetches, `renderRecords` draws what was fetched, and
// they are kept apart deliberately: opening a card, a language switch
// and a printer list arriving are all re-renders, and none of them is a
// reason to ask the server anything.

// The page in hand, exactly as the server described it. Null before the
// first fetch, and after one that failed.
let recordPage = null;
let recordOffset = 0;

// Typing in the search box would otherwise fire a query per keystroke.
let recordSearchTimer = null;

// One booking to land on instead of a page number, set by `revealRecord`
// and consumed by the next fetch. The server works out which page holds
// it (`locate` on /api/admin/reservations) because LEDGER_ORDER is two
// blocks running in opposite directions and only the database can say
// where a row falls in it.
//
// It is cleared as the request is built rather than after it lands: a
// second fetch — the thirty-second poll, a status just changed — must be
// an ordinary page read, or the ledger would jump back to the linked
// booking under a reader who had paged away from it.
let recordLocate = null;
// What the render after that fetch should scroll to. Separate from
// `recordLocate` for exactly the reason above: the id is still wanted
// one render later, the *request* parameter is not. Cleared by the
// scroll, so a later render cannot drag the view back to it.
let recordReveal = null;

// And which card wears the mark, for as long as the mark lasts. This one
// is read by `recordCard` rather than applied to a node once, because
// the page in hand is re-rendered more than once on the way in:
// `loadLedgerFiles` finishes after the ledger does and redraws every
// card, which threw the class away and left the reader looking at
// twenty-five identical cards with no idea which was theirs.
let recordRevealed = null;
let recordRevealTimer = null;
// The length of `record-reveal` in style.css. The class has to outlive
// the animation or a redraw mid-flash would cut it short; it must not
// outlive it by much, or a card stays ringed as a state rather than as
// an answer to a press.
const REVEAL_FLASH_MS = 1800;

const PAGE_SIZES = [25, 50, 100];

function recordQuery() {
    const size = Number(document.getElementById('record-page-size')?.value) || PAGE_SIZES[0];
    const params = new URLSearchParams({ limit: String(size), offset: String(recordOffset) });
    if (recordLocate !== null) {
        params.set('locate', recordLocate);
        recordLocate = null;
    }

    const search = document.getElementById('filter-user')?.value.trim() || '';
    const printer = document.getElementById('filter-printer')?.value || 'ALL';
    const status = document.getElementById('filter-status')?.value || 'ALL';
    if (search !== '') params.set('q', search);
    if (printer !== 'ALL') params.set('printer', printer);
    if (status !== 'ALL') params.set('status', status);
    return params;
}

// Changing a filter or the page size restarts at the first page: staying
// on page seven of a search that now matches four bookings shows an
// empty tab and looks like the filter broke.
function refilterRecords() {
    recordOffset = 0;
    loadRecords();
}

async function loadRecords() {
    const list = document.getElementById('reservation-records');
    if (!list) return;

    try {
        const response = await fetch(`/api/admin/reservations?${recordQuery()}`);
        if (!response.ok) throw new Error(`${response.status}`);
        recordPage = await response.json();
    } catch (error) {
        console.error('Could not read the reservation ledger:', error);
        recordPage = null;
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('common.noServer'),
        }));
        renderPager();
        return;
    }

    // The page can land past the end — a filter narrowed underneath the
    // pager, or somebody's booking was the last row. Snap back to the
    // final page once rather than showing an empty tab with a total on
    // it saying there are hundreds.
    const last = lastOffset(recordPage.total, recordPage.limit);
    if (recordPage.items.length === 0 && recordPage.total > 0 && recordOffset > last) {
        recordOffset = last;
        return loadRecords();
    }

    recordOffset = recordPage.offset;
    renderRecords();
}

function lastOffset(total, limit) {
    if (total <= 0 || limit <= 0) return 0;
    return Math.max(0, Math.ceil(total / limit) - 1) * limit;
}

function renderRecords() {
    const list = document.getElementById('reservation-records');
    if (!list || recordPage === null) return;

    if (recordPage.items.length === 0) {
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('admin.ledgerEmpty'),
        }));
    } else {
        list.replaceChildren(...recordPage.items.map(recordCard));
    }
    renderPager();
    revealRequested();
}

// --- a booking opened from the calendar -------------------------------
//
// A bar in the week strip says who has a machine and when; the ledger
// card says everything else recorded about that booking, and the two
// used to be joined only by the reader's memory of a name and a time —
// switch tab, clear the filters, type the name, find the row. So the
// popup carries one button for administrators and this is what it does:
// the tab, the page, the card open, and the card on screen.
//
// Filters are **cleared**, not honoured. The reader pointed at one
// booking; a search box left over from something else that happens to
// exclude it would answer the press with an empty ledger, which reads as
// a broken button rather than as a filter.
function revealRecord(id) {
    for (const [elementId, value] of [
        ['filter-user', ''], ['filter-printer', 'ALL'], ['filter-status', 'ALL'],
    ]) {
        const field = document.getElementById(elementId);
        if (field) field.value = value;
    }
    // The typing debounce would otherwise fire `refilterRecords` a
    // quarter of a second later and page back to the top.
    clearTimeout(recordSearchTimer);

    // Open, because the whole point of the press is the detail the bar
    // could not hold.
    openRecords.add(id);
    recordLocate = id;
    recordReveal = id;
    // Marked for the length of the flash and then not: the class is on
    // every draw of that card in the meantime, and taken off the node
    // itself at the end so a reader who has `prefers-reduced-motion` —
    // where the mark is a ring that does not fade — is not left with a
    // card ringed for ever.
    clearTimeout(recordRevealTimer);
    recordRevealed = id;
    recordRevealTimer = setTimeout(() => {
        recordRevealed = null;
        for (const marked of document.querySelectorAll('.record--revealed')) {
            marked.classList.remove('record--revealed');
        }
    }, REVEAL_FLASH_MS);
    // `switchTab` fetches the ledger itself — one request, carrying the
    // `locate` just set. Calling loadRecords() here as well would send
    // two, and the second would not carry it.
    if (activeTab === 'log') loadRecords();
    else switchTab('log');
}

// Put the card the reader asked for in front of them. The mark is
// `recordCard`'s job — see `recordRevealed` — and this is the scroll,
// which happens once: the thirty-second reload redraws this same page
// and must not keep dragging the view back to it.
// Set while the reveal under way came from a `?booking=` link rather than
// the calendar, so a booking that is gone says so.
let recordLinkPending = false;

function revealRequested() {
    if (recordReveal === null) return;

    const card = document.querySelector(`.record[data-record-id="${recordReveal}"]`);
    // Gone between the press and the answer — deleted, or no longer in
    // the ledger at all. Nothing to point at and nothing to apologise
    // for: the tab is open at the ledger either way.
    if (!card) {
        recordReveal = null;
        recordRevealed = null;
        // From an e-mailed link, though, silence reads as a broken link.
        if (recordLinkPending) showToast(t('booking.linkGone'), 'error');
        recordLinkPending = false;
        return;
    }

    recordReveal = null;
    recordLinkPending = false;
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

// Where in the ledger this page is, and the two buttons for moving
// through it. Drawn from the server's own numbers — the total is counted
// with the same filters as the page, so the two cannot disagree about
// how many bookings there are.
function renderPager() {
    const count = document.getElementById('record-count');
    if (count) {
        count.textContent = recordPage === null || recordPage.total === 0
            ? ''
            : t('admin.recordRange', {
                from: recordPage.offset + 1,
                to: recordPage.offset + recordPage.items.length,
                total: recordPage.total,
            });
    }

    const pager = document.getElementById('record-pager');
    if (!pager) return;

    if (recordPage === null || recordPage.total <= recordPage.limit) {
        // One page holds everything that matches: a pager here would be
        // two dead buttons and a "page 1 of 1".
        pager.replaceChildren();
        return;
    }

    const limit = recordPage.limit;
    const page = Math.floor(recordPage.offset / limit) + 1;
    const pages = Math.max(1, Math.ceil(recordPage.total / limit));

    const step = (to) => () => { recordOffset = to; loadRecords(); };

    pager.replaceChildren(
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: recordPage.offset <= 0,
            text: t('admin.pagePrev'),
            onclick: step(Math.max(0, recordPage.offset - limit)),
        }),
        el('span', { class: 'pager-position', text: t('admin.pageOf', { page, pages }) }),
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: recordPage.offset + limit >= recordPage.total,
            text: t('admin.pageNext'),
            onclick: step(recordPage.offset + limit),
        }),
    );
}

const RECORD_BADGE = {
    approved: 'printing',
    denied: 'error',
    voided: 'offline',
    cancelled: 'offline',
    released: 'offline',
    // The clock ended it on a machine somebody was at, so its completion
    // is still owed — the same badge a booking waiting on somebody wears.
    out_of_time: 'paused',
    pending: 'paused',
    // The purple the fleet uses for a machine that has finished its job
    // (`.badge--finished`, `statusKind`'s `finished`). A booking that ran
    // and closed is the same fact about the schedule, and `badgeKindFor`
    // on the student card has said so all along — this table did not,
    // and fell through to the grey `idle` default, so one booking wore
    // two colours depending on which page you read it on.
    completed: 'finished',
};

function recordCard(record) {
    const open = openRecords.has(record.id);
    const now = Date.now();
    const running = record.status === 'approved'
        && new Date(record.start_time).getTime() <= now
        && new Date(record.end_time).getTime() > now;

    const head = el('button', {
        type: 'button',
        class: `record-head${open ? ' record-head--open' : ''}`,
        'aria-expanded': String(open),
        onclick: () => toggleRecord(record.id),
    },
        el('span', { class: 'record-caret', text: open ? '▾' : '▸' }),
        el('span', { class: 'record-printer', text: printerLabel(record.printer_id) }),
        el('span', {
            class: `badge badge--${RECORD_BADGE[record.status] || 'idle'}`,
            text: t(statusKey(record.status)),
        }),
        running ? el('span', { class: 'badge badge--printing', text: t('record.runningNow') }) : null,
        el('span', { class: 'record-when', ...stampAttrs(record.start_time, record.end_time),
                     text: slotText(record) }),
        el('span', { class: 'record-who', text: personName(record) }),
        // The three facts that most often answer the question without
        // the card being opened at all.
        record.purpose ? el('span', { class: 'record-purpose', text: record.purpose }) : null,
        materialAsked() && record.material
            ? el('span', { class: 'record-chip', text: record.material })
            : null,
        record.filament_source
            ? el('span', { class: 'record-chip',
                           text: filamentSourceLabel(record.filament_source) })
            : null,
        record.requested_end_time
            ? el('span', { class: 'badge badge--paused', text: t('admin.extensionBadge') })
            : null,
    );

    // The two answers, on the head of the card, for the one status that
    // is a question. This is what the deleted approval queue did with a
    // row of its own: ✓ approves, ✗ denies, and the card beside them
    // carries who is asking, for what, on which machine and when — which
    // the queue's three columns could not.
    //
    // They cannot go *inside* `head`: it is a <button>, and a button in a
    // button is not a thing the parser will build. So the head and the
    // decision sit side by side in a row, and `.record-head` keeps its
    // `flex: 1` claim on the width it always had.
    const row = el('div', { class: 'record-row' }, head);
    if (record.status === 'pending') row.appendChild(decideButtons(record));

    const card = el('div', {
        class: `record${running ? ' record--running' : ''}`
            + (record.id === recordRevealed ? ' record--revealed' : ''),
        // What `revealRecord` finds the card by after the page it is on
        // has been fetched and drawn.
        'data-record-id': record.id,
    }, row);
    if (open) card.appendChild(recordBody(record));
    return card;
}

// ✓ and ✗, with the words in the tooltip and the aria-label — the glyphs
// are what fits on a card head, and neither is a word a screen reader
// should be left to guess at.
function decideButtons(record) {
    const answer = (glyph, className, label, status) => el('button', {
        type: 'button',
        class: `record-decide-btn ${className}`,
        title: label,
        'aria-label': label,
        onclick: () => decideWithMail(record, status, () => handleAction(record.id, status)),
    }, glyph);

    return el('div', { class: 'record-decide' },
        answer('✓', 'approve', t('action.approve'), 'approved'),
        answer('✗', 'deny', t('action.deny'), 'denied'),
    );
}

function recordBody(record) {
    return el('div', { class: 'record-body' },
        recordSection('record.who', whoBlock(record)),
        recordSection('record.job', jobBlock(record)),
        recordSection('record.machine', machineBlock(record)),
        recordSection('record.actions', actionsBlock(record)),
        cardDeleteRow(t('record.delete'), () => deleteRecord(record)),
    );
}

// The one press on a card that destroys a row rather than closing it.
//
// It was a full-width danger button reading "Delete from the ledger",
// which made the rarest thing on the card the loudest — and it is for
// the rows this system's own drills leave behind, not for bookings and
// reports people made. So it is a grey × in the card's bottom right
// corner, going red on hover, with the sentence in `title` and
// `aria-label` so nothing is lost to a glyph. The confirm dialog is
// unchanged: what the press is is still said in words before it acts.
//
// **It is positioned, not laid out** — absolute against the card, in
// the padding the card already has. In the flow it was a row of its
// own, which made every booking and every fault report taller by a
// glyph for the sake of a press almost nobody makes; the corner of a
// card is empty space that already exists.
function cardDeleteRow(label, onclick) {
    return el('div', { class: 'card-delete-row' },
        el('button', {
            type: 'button',
            class: 'card-delete',
            title: label,
            'aria-label': label,
            onclick,
        }, '\u00d7'));
}

function recordSection(key, ...children) {
    return el('section', { class: 'record-section' },
        el('h5', { class: 'record-section-heading', text: t(key) }),
        ...children.flat(),
    );
}

function recordFact(label, value) {
    if (value === null || value === undefined || value === '') return null;
    return el('div', { class: 'record-fact' },
        el('span', { class: 'record-fact-label', text: label }),
        typeof value === 'string' || typeof value === 'number'
            ? el('span', { text: String(value) })
            : value,
    );
}

// --- who --------------------------------------------------------------

function whoBlock(record) {
    const parts = [
        recordFact(t('record.person'), personName(record)),
        record.user_email && record.user_display
            ? recordFact('', el('a', { href: `mailto:${record.user_email}`, text: record.user_email }))
            : null,
        // `created_at`, not `start_time`. This line used to draw the
        // beginning of the slot under a label reading "Requested",
        // which on a booking made three weeks in advance was three
        // weeks wrong — and beside the decision line below it, it made
        // a booking look decided before it was asked for.
        record.created_at
            ? el('div', { class: 'record-sub', ...stampAttrs(record.created_at),
                          text: t('record.created', { when: slotClock(record.created_at) }) })
            : null,
        // The machine itself is one click away rather than a tab away:
        // an operator reading a booking usually wants the controls next.
        // It sits here, under who asked and when, because this column
        // runs out of things to say long before the other three do —
        // and in the Actions column it was a press about the printer in
        // a list of presses about the booking.
        el('div', { class: 'booking-actions' },
            el('button', {
                type: 'button',
                class: 'control-btn control-btn--secondary',
                onclick: () => {
                    selectPrinter(record.printer_id);
                    switchTab('queue');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                },
            }, t('record.openPrinter'))),
    ];

    const members = record.members || [];
    if (members.length) {
        parts.push(el('div', { class: 'booking-members' },
            el('span', { class: 'booking-members-label', text: t('reserve.sharedWith') }),
            ...members.map((m) => el('span', {
                // A name means the directory has seen them; no name
                // means it has not, which costs nothing — the share
                // works either way. See routes/people.rs.
                class: `member-chip${m.display_name ? '' : ' member-chip--unknown'}`,
                title: m.display_name ? `${m.display_name} (${m.email})` : m.email,
            },
                el('span', { text: m.display_name || m.email }),
                el('button', {
                    type: 'button',
                    class: 'member-chip-remove',
                    'aria-label': t('reserve.memberRemove', { email: m.email }),
                    onclick: () => adminDropMember(record, m.email),
                }, '×'),
            )),
        ));
    }

    // Sharing from here as well as from the card: an administrator
    // adding somebody to a booking is how "my labmate needs to stop my
    // print and I am not on campus" gets answered.
    if (!['denied', 'voided', 'cancelled', 'released', 'out_of_time'].includes(record.status)) {
        const draft = recordMemberDrafts.get(record.id) || '';
        const input = el('input', {
            type: 'email',
            class: 'admin-add-input',
            value: draft,
            placeholder: t('reserve.sharePlaceholder'),
            'aria-label': t('record.addMember'),
            oninput: (e) => recordMemberDrafts.set(record.id, e.target.value),
            onkeydown: (e) => {
                if (e.key === 'Enter') { e.preventDefault(); adminAddMember(record); }
            },
        });
        // Who that address belongs to, before the button is pressed.
        const who = el('small', { class: 'form-hint', hidden: 'hidden' });
        watchPersonField(input, who);
        paintPersonHint(who, draft);

        parts.push(el('div', { class: 'admin-add admin-add--inline' },
            input,
            el('button', {
                type: 'button', class: 'approve admin-add-glyph',
                title: t('record.addMember'),
                'aria-label': t('record.addMember'),
                onclick: () => adminAddMember(record),
            }, '+'),
        ));
        parts.push(who);
    }
    return parts;
}

async function adminAddMember(record) {
    const email = (recordMemberDrafts.get(record.id) || '').trim();
    if (email === '') return;
    try {
        const response = await fetch(`/api/reservations/${record.id}/members`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        if (!response.ok) {
            showToast(t('reserve.shareFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        recordMemberDrafts.delete(record.id);
        showToast(t('reserve.shareAdded', { email }), 'ok');
        await loadReservations();
    } catch (error) {
        console.error('Could not share the booking:', error);
        showToast(t('common.noServer'), 'error');
    }
}

async function adminDropMember(record, email) {
    try {
        const response = await fetch(`/api/reservations/${record.id}/members`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        if (!response.ok) {
            showToast(t('reserve.shareRemoveFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(t('reserve.shareRemoved', { email }), 'ok');
        await loadReservations();
    } catch (error) {
        console.error('Could not update the booking:', error);
        showToast(t('common.noServer'), 'error');
    }
}

// --- the job -----------------------------------------------------------

function jobBlock(record) {
    const parts = [
        record.purpose
            ? recordFact(t('reserve.purpose'), record.purpose)
            : el('p', { class: 'record-sub', text: t('record.noPurpose') }),
        materialAsked() ? recordFact(t('reserve.material'), record.material) : null,
        recordFact(t('reserve.filamentSource'),
                   filamentSourceLabel(record.filament_source)),
        recordFact(t('record.slotLabel'), t('record.slotLength', {
            human: humanMinutes(Math.round(
                (new Date(record.end_time) - new Date(record.start_time)) / 60000)),
        })),
        record.estimate_seconds
            ? recordFact(t('record.estimateLabel'), hoursMinutes(record.estimate_seconds))
            : null,
    ];

    if (!record.file_id) {
        parts.push(el('p', { class: 'record-sub', text: t('record.noFile') }));
        return parts;
    }

    // The picture the slicer put in the 3MF, the same one the booking
    // dialog and the print controls show. It comes out of the file, so
    // there is nothing to render and nothing to ask the printer — and it
    // is the fastest way for an operator to see what was on the plate.
    const src = `/api/files/${record.file_id}/plates/${record.plate || 1}/thumbnail`;
    const caption = `${record.filename || ''} ${t('reserve.plateN', { index: record.plate || 1 })}`.trim();
    const thumb = el('button', {
        type: 'button',
        class: 'file-thumb-zoom',
        title: t('files.previewTitle'),
        'aria-label': t('files.previewAria', { index: record.plate || 1 }),
        onclick: () => showLightbox(src, caption),
    }, el('img', {
        class: 'file-thumb', src, alt: '', loading: 'lazy',
        // The file may have aged out from under the booking
        // (ON DELETE SET NULL keeps the row, not the bytes), so a miss
        // is expected rather than broken.
        onerror: () => thumb.remove(),
    }));

    // Weight and filaments are on the file, not on the booking, and the
    // booking is usually somebody else's — so this reads the ledger's
    // own whole-spool listing (`loadLedgerFiles`), fetched once for the
    // tab, rather than the print controls' library, which is now the
    // admin's own files like everybody else's.
    const file = (ledgerFiles || [])
        .find((f) => f.id === record.file_id);
    const plate = file && (file.plates || []).find((p) => p.index === (record.plate || 1));
    const facts = [];
    if (plate && plate.weight_grams) facts.push(t('files.grams', { grams: plate.weight_grams.toFixed(1) }));
    if (plate && plate.filaments) {
        for (const f of plate.filaments) if (f.kind) facts.push(f.kind);
    }
    if (file) facts.push(`${mib(file.size_bytes)} MB`);

    parts.push(el('div', { class: 'record-file' },
        thumb,
        el('div', { class: 'file-meta' },
            el('div', { class: 'file-name', text: record.filename || t('common.unknown') }),
            el('div', { class: 'file-facts',
                        text: [t('reserve.plateN', { index: record.plate || 1 }), ...facts].join(' · ') }),
        ),
    ));
    return parts;
}

// --- what happened at the machine --------------------------------------

function machineBlock(record) {
    const parts = [
        record.started_at
            ? recordFact(t('checkin.action'),
                         t('checkin.startedAt', { time: slotClock(record.started_at) }))
            : el('p', { class: 'record-sub', text: t('record.notStarted') }),
    ];

    if (!record.completed_at) {
        // A booking a sweep closed is `completed` or `out_of_time` with
        // no report on it at all, which is a different fact from "this
        // booking is still running and nobody has filed one yet": the
        // slot is over, the record §1.3 asks for is outstanding, and the
        // person who owes it can still file it — the window does not
        // start until they do.
        const owed = ['completed', 'out_of_time'].includes(record.status);
        parts.push(el('p', {
            class: owed ? 'record-sub record-sub--warn' : 'record-sub',
            text: t(owed ? 'record.reportOwed' : 'record.notCompleted'),
        }));
        return parts;
    }

    parts.push(
        recordFact(t('complete.outcome'), t(`complete.${record.outcome}`)),
        record.material_grams
            ? recordFact(t('complete.grams'),
                         t('complete.usedGrams', { grams: record.material_grams.toFixed(0) }))
            : null,
        recordFact('', t('record.completedAt', { when: slotClock(record.completed_at) })),
        record.completion_notes
            ? recordFact(t('complete.notes'), record.completion_notes)
            : null,
    );

    if (record.photo_name) {
        const src = `/api/reservations/${record.id}/photo`;
        parts.push(el('button', {
            type: 'button',
            class: 'file-thumb-zoom',
            title: record.photo_name,
            'aria-label': t('complete.viewPhoto'),
            onclick: () => showLightbox(src, record.photo_name),
        }, el('img', { class: 'file-thumb', src, alt: '', loading: 'lazy' })));
    }
    return parts;
}

// --- everything an administrator can do to it ---------------------------

function actionsBlock(record) {
    const parts = [];

    // The extension decision, next to what is being asked for.
    if (record.requested_end_time) {
        parts.push(el('div', { class: 'record-extension' },
            el('p', { class: 'record-sub', text: t('record.extensionAsk', {
                from: slotClock(record.end_time),
                to: slotClock(record.requested_end_time),
            }) }),
            el('div', { class: 'booking-actions' },
                el('button', {
                    type: 'button', class: 'approve',
                    onclick: () => decideWithMail(record, 'extensionGranted',
                        () => handleExtension(record.id, true)),
                }, t('action.grant')),
                el('button', {
                    type: 'button', class: 'control-btn control-btn--danger',
                    onclick: () => decideWithMail(record, 'extensionRefused',
                        () => handleExtension(record.id, false)),
                }, t('action.refuse')),
            ),
        ));
    }

    // Status, and — on a booking that can still be taken back — Void at
    // the right-hand end of the same row.
    //
    // Void takes a machine back from somebody who holds it, and is a
    // button rather than a dropdown value for the reason above
    // SETTABLE_STATUSES. It had a row of its own at the foot of the
    // section, which cost the card a row for one press and left the
    // width beside the dropdown empty; it is the dangerous half of the
    // same question the dropdown asks, so it belongs beside it. Right of
    // the row puts it under the corner × — the two presses that end a
    // booking from here, in the column's right-hand edge.
    //
    // Two presses that used to be here are not: *Open this printer* is
    // in the BOOKED BY column, under who asked and when, and delete is
    // the corner × (`cardDeleteRow`) because it destroys the row rather
    // than closing it.
    const statusRow = el('div', { class: 'record-fact record-status-row' },
        el('span', { class: 'record-fact-label', text: t('record.statusLabel') }),
        statusSelect(record),
    );
    if (!RECORD_CLOSED.includes(record.status)) {
        statusRow.appendChild(el('button', {
            type: 'button',
            class: 'control-btn control-btn--danger record-action-btn',
            onclick: () => voidRecord(record),
        }, t('action.void')));
    }
    parts.push(statusRow);

    // When the call was made, under the dropdown that made it.
    // `decisionLine` is js/reserve.js's, and draws the same line on the
    // student's own booking card — see the reasoning there.
    const decided = decisionLine(record, 'record-sub');
    if (decided) parts.push(decided);

    // AWS e-mail off: the decision reached the student only through the
    // e-mail the administrator sent from the gate. The site saw the
    // press, not the send, so the same e-mail can be written again.
    const s = window.reservationSettings;
    const self = ((window.me && window.me.email) || '').toLowerCase();
    if (s && s.mail_confirm && ['approved', 'denied', 'voided'].includes(record.status)
        && record.user_email && record.user_email.toLowerCase() !== self) {
        parts.push(el('a', {
            href: studentNoticeUrl(record.status, record),
            target: '_blank',
            rel: 'noopener',
            class: 'link-button record-mail-again',
        }, t('mailGate.again', { who: record.user_display || record.user_email })));
    }

    parts.push(timesEditor(record));

    return parts;
}

// The statuses a booking cannot be voided out of, because it has already
// ended one way or another (CLOSED_STATUSES in routes/reservations.rs).
const RECORD_CLOSED = ['denied', 'voided', 'cancelled', 'released', 'completed',
                       'out_of_time'];

// Moving a booking: the operator's own correction, as against the
// owner's extension request.
//
// A class moved to the other side of the afternoon, a slot typed with
// the wrong date, a machine held from 9 when it should have been 10.
// Doing that by hand meant cancelling the booking and making another,
// which loses the check-in, the completion report, the people it was
// shared with and its place in the ledger.
//
// A booking that has already ended is not editable, and the panel says
// so rather than drawing two boxes that answer 409. `ended_at` is the
// record of when a machine stopped being held (migration 0021) and new
// times would contradict it; setting the booking back to approved
// clears it, and is the way back in.
function timesEditor(record) {
    if (record.ended_at) {
        return el('div', { class: 'record-fact record-fact--wide' },
            el('span', { class: 'record-fact-label', text: t('record.timesHeading') }),
            el('span', { ...stampAttrs(record.start_time, record.end_time),
                         text: slotText(record) }),
            el('p', { class: 'record-sub', ...stampAttrs(record.ended_at),
                      text: t('record.timesLocked', {
                          time: slotClock(record.ended_at),
                      }) }),
        );
    }

    const start = el('input', {
        type: 'datetime-local', class: 'record-time',
        'aria-label': t('record.startLabel'),
        value: localInputValue(new Date(record.start_time)),
    });
    const end = el('input', {
        type: 'datetime-local', class: 'record-time',
        'aria-label': t('record.endLabel'),
        value: localInputValue(new Date(record.end_time)),
    });
    // `record-action-btn` for the size, and because `.control-btn` is
    // `flex: 1`: left to grow inside `.record-times` it took the row's
    // spare width and wrapped its own label over two lines, which made
    // it the tallest thing in the section. It is the same size as Void
    // and it ends level with the End box, which is what `align-items:
    // flex-end` on the row is for.
    const save = el('button', {
        type: 'button',
        class: 'control-btn control-btn--secondary record-action-btn',
        onclick: () => saveTimes(record, start.value, end.value, save),
    }, t('record.timesSave'));

    // Three children, placed by `.record-times`' own grid: the two
    // label-over-box pairs in the first column and Save in the second,
    // on the End box's row. See the rule in style.css — the placement
    // is the whole reason the section is not four rows tall.
    return el('div', { class: 'record-fact record-fact--wide' },
        el('span', { class: 'record-fact-label', text: t('record.timesHeading') }),
        el('div', { class: 'record-times' },
            el('label', { class: 'record-time-label' },
                el('span', { text: t('record.startLabel') }), start),
            el('label', { class: 'record-time-label' },
                el('span', { text: t('record.endLabel') }), end),
            save,
        ),
    );
}

// One press is one request, like the mains switch: the server answers in
// a sentence — an overlap, a slot longer than the cap — and a second
// press while the first is in flight would ask about times that may
// already have changed.
async function saveTimes(record, startValue, endValue, button) {
    if (!startValue || !endValue) {
        showToast(t('record.timesIncomplete'), 'error');
        return;
    }
    button.disabled = true;
    try {
        const response = await fetch(
            `/api/admin/reservations/${encodeURIComponent(record.id)}/times`,
            {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ start_time: startValue, end_time: endValue }),
            });
        if (!response.ok) {
            showToast((await response.text()).trim(), 'error');
            return;
        }
        showToast(t('record.timesSaved'), 'ok');
    } catch (error) {
        console.error('Failed to change the times:', error);
        showToast(t('common.noServer'), 'error');
        return;
    } finally {
        button.disabled = false;
    }
    // The ledger and the live schedule are two endpoints and the booking
    // moved in both.
    await loadRecords();
    await loadReservations();
}

// --- mutation --------------------------------------------------------

async function handleAction(reservationId, newStatus) {
    let ok = false;
    try {
        const response = await fetch(`/api/reservations/${encodeURIComponent(reservationId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: newStatus }),
        });

        if (!response.ok) {
            // The server explains refusals in a sentence meant for a
            // human — an overlapping approval, most often.
            showToast((await response.text()).trim(), 'error');
        }
        ok = response.ok;
    } catch (error) {
        console.error('Failed to update the reservation:', error);
        showToast(t('common.noServer'), 'error');
    }
    // Reload either way, so a rejected dropdown snaps back to the real
    // state rather than showing a change that did not happen.
    await loadReservations();
    return ok;
}

// Taking a machine back. The question names the booking rather than
// asking "are you sure?", because the cards look alike and the wrong one
// is one row away.
async function voidRecord(record) {
    const ok = await askConfirm(t('record.voidAsk', {
        printer: printerLabel(record.printer_id),
        who: personName(record),
        when: slotText(record),
    }), { confirmLabel: t('action.void'), kind: 'danger' });
    if (!ok) return;
    await decideWithMail(record, 'voided', () => handleAction(record.id, 'voided'));
}

// Removing the row outright.
//
// Every other end to a booking leaves it in the ledger, which is what
// 5.1's record is for. This is for the rows this system's own testing
// leaves behind — a drill of the bulk grid writes twenty real bookings,
// and a ledger whose first page is all `e2e` is one nobody reads. It is
// irreversible and says so; the audit log keeps what was deleted.
async function deleteRecord(record) {
    // A booking running right now is deleted like any other — the server
    // used to refuse one, which meant the cleanup tool could not clean up
    // after the drill it exists for. What it cannot do is the
    // operational half: no print is stopped and no plug is switched, so
    // a machine somebody is really using carries on with no booking
    // behind it. That is a sentence, not a refusal.
    const now = Date.now();
    const running = record.status === 'approved'
        && new Date(record.start_time).getTime() <= now
        && new Date(record.end_time).getTime() > now;
    const options = { confirmLabel: t('record.delete'), kind: 'danger' };
    if (running) {
        options.warning = t('record.deleteRunning', {
            printer: printerLabel(record.printer_id),
        });
    }
    const ok = await askConfirm(t('record.deleteAsk', {
        printer: printerLabel(record.printer_id),
        who: personName(record),
        when: slotText(record),
    }), options);
    if (!ok) return;

    try {
        const response = await fetch(
            `/api/admin/reservations/${encodeURIComponent(record.id)}`,
            { method: 'DELETE' });
        if (!response.ok) {
            showToast((await response.text()).trim(), 'error');
            return;
        }
        showToast(t('record.deleted'), 'ok');
    } catch (error) {
        console.error('Failed to delete the reservation:', error);
        showToast(t('common.noServer'), 'error');
        return;
    }
    // The ledger is its own endpoint and the live list is another; a
    // deleted row has to leave both.
    await loadRecords();
    await loadReservations();
}

// --- the file-upload switch ------------------------------------------
//
// 導入方針 7.1's exception was granted on the condition that this can be
// turned off from here. The checkbox writes straight through to
// config.toml and takes effect at once — no restart, no file editing.

async function loadFilesSetting() {
    const box = document.getElementById('files-enabled');
    const status = document.getElementById('files-status');
    if (!box || !status) return;

    try {
        const response = await fetch('/api/admin/files');
        if (!response.ok) throw new Error(`${response.status}`);
        const settings = await response.json();
        box.checked = settings.enabled;
        describeFilesSetting(settings);
    } catch (error) {
        console.error('Could not read the file settings:', error);
        setFilesStatus(t('filesAdmin.readFailed'), 'error');
    }
}

// What the server last told us, kept so the sentence can be rewritten
// in the other language without asking again.
let filesSettings = null;

// The status line starts as a translated "Loading..." in the markup.
// Once this has written to it the element is ours, and a language
// switch must not put that placeholder back.
function setFilesStatus(message, kind) {
    const status = document.getElementById('files-status');
    if (!status) return;
    delete status.dataset.i18n;
    status.className = `editor-status editor-status--${kind}`;
    status.textContent = message;
}

function describeFilesSetting(settings) {
    filesSettings = settings;

    if (!settings.enabled) {
        setFilesStatus(t('filesAdmin.off'), 'info');
        return;
    }
    setFilesStatus(t('filesAdmin.on', {
        max: settings.max_size_mb,
        quota: settings.per_user_quota_mb,
        days: settings.retention_days,
    }), 'ok');
}

async function saveFilesSetting(enabled) {
    const box = document.getElementById('files-enabled');
    if (box) box.disabled = true;
    setFilesStatus(t('common.saving'), 'info');

    try {
        const response = await fetch('/api/admin/files', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled }),
        });
        if (!response.ok) {
            showToast((await response.text()).trim() || t('filesAdmin.saveFailed'), 'error');
            // Show what the server actually has, not what was asked for.
            await loadFilesSetting();
            return;
        }
        describeFilesSetting(await response.json());
        showToast(enabled ? t('filesAdmin.turnedOn') : t('filesAdmin.turnedOff'), 'ok');
    } catch (error) {
        console.error('Could not save the file setting:', error);
        showToast(t('common.noServer'), 'error');
        await loadFilesSetting();
    } finally {
        if (box) box.disabled = false;
    }
}

// --- wiring ----------------------------------------------------------
//

// ---------------------------------------------------------------------
// Fault reports (KUAS_3D_Printer_Requirements 1.4)
// ---------------------------------------------------------------------
//
// A student reports that a print failed, that the filament ran out or
// that the machine showed an error. It sits here until an administrator
// says what was done about it — extended the booking, replaced a spool,
// took the machine out of service. That sentence is the "approve
// exceptions" half of the requirement, and it is what somebody reads
// next term when they are deciding whether a machine has a recurring
// fault.
//
// Kept separate from the approval queue above it, deliberately: one is a
// decision about a person's booking and the other is a fact about a
// machine, and mixing them would make both harder to scan.

// Half-typed resolutions, kept across the redraws of the fault ledger so
// a poll cannot take one with it.
const resolutionDrafts = new Map();

// Every file in the spool, for the ledger alone.
//
// `/api/files` answers with the caller's own files, admin or not — the
// print controls and the booking dialog are a person picking their own
// work. This tab is the other case: it describes bookings that mostly
// belong to somebody else, so it asks with `?scope=all`, which only an
// admin is granted. One fetch for the whole page, not one per card.
let ledgerFiles = null;

async function loadLedgerFiles() {
    try {
        const response = await fetch('/api/files?scope=all');
        if (!response.ok) throw new Error(`${response.status}`);
        const body = await response.json();
        ledgerFiles = body.files || [];
    } catch (error) {
        console.error('Could not read the file list:', error);
        ledgerFiles = null;
    }
    // A card missing its weight and filaments until this lands is the
    // reason for the redraw; nothing was asked of the server for it.
    if (activeTab === 'log') renderRecords();
}

// --- the Fault reports tab -------------------------------------------
//
// The whole of fault reports for an administrator: the queue and the
// history in one place. There was a card of open reports on the home tab
// as well, drawing its own copy of the list from `/api/incidents` and
// carrying its own resolve box — two places to answer the same report,
// and two things to keep in step. It is deleted, with `loadIncidents`
// and `renderIncidentsPanel`; what survives of it is the count on this
// tab's button.
//
// Filtered, counted and paged by PostgreSQL through
// `/api/admin/incidents`, because "every fault this machine has ever
// had" has no ceiling and is the question a term-end answer about a
// printer starts from. **Open reports come back first**, newest first
// among themselves; closed ones follow, most recently closed first — so
// this tab opens on the work still to be done, and reading down it is
// reading backwards through what was dealt with. The server does that
// ordering (`admin_page` in routes/incidents.rs); nothing here sorts.
//
// The cards are `incidentCard`: an open one carries its resolve box, so
// this tab manages reports rather than only listing them.

let faultPage = null;
let faultOffset = 0;
let faultSearchTimer = null;

function faultQuery() {
    const size = Number(document.getElementById('fault-page-size')?.value) || PAGE_SIZES[0];
    const params = new URLSearchParams({ limit: String(size), offset: String(faultOffset) });

    const search = document.getElementById('fault-filter-q')?.value.trim() || '';
    const printer = document.getElementById('fault-filter-printer')?.value || 'ALL';
    const status = document.getElementById('fault-filter-status')?.value || 'ALL';
    if (search !== '') params.set('q', search);
    if (printer !== 'ALL') params.set('printer', printer);
    if (status !== 'ALL') params.set('status', status);
    return params;
}

// Changing a filter restarts at the first page, exactly as the
// reservation ledger does: page seven of a search that now matches four
// reports is an empty tab that looks like a broken filter.
function refilterFaults() {
    faultOffset = 0;
    loadFaultPage();
}

async function loadFaultPage() {
    const list = document.getElementById('fault-records');
    if (!list) return;

    try {
        const response = await fetch(`/api/admin/incidents?${faultQuery()}`);
        if (!response.ok) throw new Error(`${response.status}`);
        faultPage = await response.json();
    } catch (error) {
        console.error('Could not read the fault report ledger:', error);
        faultPage = null;
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('common.noServer'),
        }));
        renderFaultPager();
        return;
    }

    // The page can land past the end — a filter narrowed underneath the
    // pager. Snap back once rather than showing an empty tab with a
    // total on it saying there are hundreds.
    const last = lastOffset(faultPage.total, faultPage.limit);
    if (faultPage.items.length === 0 && faultPage.total > 0 && faultOffset > last) {
        faultOffset = last;
        return loadFaultPage();
    }

    faultOffset = faultPage.offset;
    renderFaultRecords();
}

function renderFaultRecords() {
    const list = document.getElementById('fault-records');
    if (!list || faultPage === null) return;

    if (faultPage.items.length === 0) {
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('incident.queueEmpty'),
        }));
    } else {
        list.replaceChildren(el('div', { class: 'booking-list' },
            ...faultPage.items.map((entry) => incidentCard(entry, { deletable: true }))));
    }
    renderFaultPager();
}

function renderFaultPager() {
    const count = document.getElementById('fault-count');
    if (count) {
        // Its own string: these are reports, not bookings, and the
        // ledger's line says "bookings" in both languages.
        count.textContent = faultPage === null || faultPage.total === 0
            ? ''
            : t('admin.faultRange', {
                from: faultPage.offset + 1,
                to: faultPage.offset + faultPage.items.length,
                total: faultPage.total,
            });
    }

    const pager = document.getElementById('fault-pager');
    if (!pager) return;

    if (faultPage === null || faultPage.total <= faultPage.limit) {
        pager.replaceChildren();
        return;
    }

    const limit = faultPage.limit;
    const page = Math.floor(faultPage.offset / limit) + 1;
    const pages = Math.max(1, Math.ceil(faultPage.total / limit));

    const step = (to) => () => { faultOffset = to; loadFaultPage(); };

    pager.replaceChildren(
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: faultPage.offset <= 0,
            text: t('admin.pagePrev'),
            onclick: step(Math.max(0, faultPage.offset - limit)),
        }),
        el('span', { class: 'pager-position', text: t('admin.pageOf', { page, pages }) }),
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: faultPage.offset + limit >= faultPage.total,
            text: t('admin.pageNext'),
            onclick: step(faultPage.offset + limit),
        }),
    );
}

// The administrator who closed a report, as a person — or empty for a
// row written before the name was stored beside the id.
function incidentCloser(entry) {
    return entry.resolved_by_display || entry.resolved_by_email || '';
}

// `deletable` is the Fault reports tab and nowhere else. The button
// destroys a row, and the two other places this card is drawn — the
// open queue on the home tab, and a reservation's own cards — are
// places somebody is reading a report, not managing the table.
function incidentCard(entry, { deletable = false } = {}) {
    const open = !entry.resolved_at;
    const who = entry.reporter_display || entry.reporter_email || entry.reported_by;

    // `--deletable` is the corner ×: it hangs over the card's bottom
    // right corner, which on an open report is where the *Resolve*
    // button ends, so the row above makes room for it in CSS.
    const card = el('div', { class: `booking-card${open ? ' booking-card--running' : ''}`
                                  + (deletable ? ' booking-card--deletable' : '') },
        el('div', { class: 'booking-card-body' },
            el('div', { class: 'booking-card-head' },
                el('strong', { text: printerLabel(entry.printer_id) }),
                el('span', {
                    class: `badge badge--${open ? 'error' : 'finished'}`,
                    text: open ? t('incident.openBadge') : t('incident.closedBadge'),
                }),
                el('span', { class: 'booking-card-facts', text: t(`incident.kind.${entry.kind}`) }),
            ),
            el('div', { class: 'booking-card-when', ...stampAttrs(entry.created_at),
                        text: t('incident.reportedBy', {
                            who,
                            when: dayAndTime(new Date(entry.created_at)),
                        }) }),
            entry.note ? el('div', { class: 'booking-card-facts', text: entry.note }) : null,
            // Who closed it, when the row carries a name for them.
            // `resolved_by` is an oid and is shown to nobody; rows closed
            // before migration 0019 have no name beside it, and say when
            // and what without saying who rather than printing a GUID.
            entry.resolved_at
                ? el('div', { class: 'booking-card-facts', ...stampAttrs(entry.resolved_at),
                              text: incidentCloser(entry)
                                  ? t('incident.closedByWho', {
                                      who: incidentCloser(entry),
                                      when: dayAndTime(new Date(entry.resolved_at)),
                                      resolution: entry.resolution || '',
                                  })
                                  : t('incident.closedBy', {
                                      when: dayAndTime(new Date(entry.resolved_at)),
                                      resolution: entry.resolution || '',
                                  }) })
                : null,
        ),
    );

    // Last in the card, under the resolve box on an open one: the
    // question the operator should read first is "what was done about
    // it", and the one that destroys the row comes after it — as the
    // corner × the record cards carry, for the same reason.
    const deleteRow = deletable
        ? cardDeleteRow(t('incident.delete'), () => deleteIncident(entry))
        : null;

    if (!open) {
        if (deleteRow) card.querySelector('.booking-card-body').appendChild(deleteRow);
        return card;
    }

    const draft = resolutionDrafts.get(entry.id) || '';
    const input = el('input', {
        type: 'text',
        class: 'admin-add-input',
        value: draft,
        placeholder: t('incident.resolvePlaceholder'),
        'aria-label': t('incident.resolvePlaceholder'),
        oninput: (e) => resolutionDrafts.set(entry.id, e.target.value),
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); resolveIncident(entry); }
        },
    });
    card.querySelector('.booking-card-body').appendChild(
        el('div', { class: 'admin-add' },
            input,
            el('button', {
                type: 'button', class: 'approve',
                text: t('incident.resolve'),
                onclick: () => resolveIncident(entry),
            }),
        ),
    );
    if (deleteRow) card.querySelector('.booking-card-body').appendChild(deleteRow);
    return card;
}

// The only thing on this tab that destroys a row, and it is the same
// tool `deleteRecord` is, for the same narrow reason: the reports this
// system's own drills leave behind. A fault somebody took the trouble to
// report is **closed**, with a sentence saying what was done — that
// sentence is §1.4's "approve exceptions" and it is what a person reads
// next term when deciding whether a machine has a recurring fault.
// Deleting throws it away and tells the reporter nothing, so the
// question says so. Irreversible; the audit log keeps the whole report.
async function deleteIncident(entry) {
    const ok = await askConfirm(t('incident.deleteAsk', {
        printer: printerLabel(entry.printer_id),
        who: entry.reporter_display || entry.reporter_email || entry.reported_by,
        when: dayAndTime(new Date(entry.created_at)),
    }), { confirmLabel: t('incident.delete'), kind: 'danger' });
    if (!ok) return;

    try {
        const response = await fetch(
            `/api/admin/incidents/${encodeURIComponent(entry.id)}`,
            { method: 'DELETE' });
        if (!response.ok) {
            showToast((await response.text()).trim(), 'error');
            return;
        }
        showToast(t('incident.deleted'), 'ok');
    } catch (error) {
        console.error('Failed to delete the fault report:', error);
        showToast(t('common.noServer'), 'error');
        return;
    }
    // The page in view has to lose the row, and the badge on this tab's
    // button counts `open_incidents` off /api/printers.
    await loadFaultPage();
    await loadPrinters();
}

async function resolveIncident(entry) {
    const resolution = (resolutionDrafts.get(entry.id) || '').trim();
    if (resolution === '') {
        showToast(t('incident.needResolution'), 'error');
        return;
    }
    try {
        const response = await fetch(`/api/incidents/${entry.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resolution }),
        });
        if (!response.ok) {
            showToast(t('incident.resolveFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        resolutionDrafts.delete(entry.id);
        showToast(t('incident.resolved'), 'ok');
        // The card the operator just answered still carries its resolve
        // box until the page in view is re-read — and a closed report
        // moves out of the open block at the top of the ledger, which is
        // the server's ordering and not something to patch in place.
        if (activeTab === 'faults') loadFaultPage();
        // The badge on this tab's button counts open reports fleet-wide.
        loadPrinters();
        // And "your fault reports" in the panel below, which is what the
        // reporter sees. An administrator closing their own report should
        // watch it turn Closed on the same press, not thirty seconds
        // later on the poll — and this is the half that was missing when
        // the administrators said the user-side display never changed.
        if (typeof loadMyReports === 'function') loadMyReports();
    } catch (error) {
        console.error('Could not close a fault report:', error);
        showToast(t('common.noServer'), 'error');
    }
}

// ---------------------------------------------------------------------
// Out of service, and the label on the front of the machine
// ---------------------------------------------------------------------
//
// Both are about the selected printer, so they share a card: an operator
// standing at a machine wants "take it out of service" and "print a new
// check-in label" in the same place, and neither belongs in the fleet
// editor, which is about what the fleet *is* rather than what state it
// is in today.

let maintenanceDraft = '';

function renderMaintenancePanel() {
    const panel = document.getElementById('maintenance-panel');
    if (!panel) return;

    const printerId = window.selectedPrinterId;
    if (!printerId) {
        panel.replaceChildren(
            el('h3', { class: 'panel-heading', text: t('maint.heading') }),
            el('p', { class: 'control-hint control-hint--left', text: t('maint.selectPrinter') }),
        );
        return;
    }

    const printer = (window.printers || []).find((p) => p.id === printerId);
    const out = !!(printer && printer.out_of_service);

    const parts = [
        el('div', { class: 'panel-header-row' },
            el('h3', { class: 'panel-heading', text: t('maint.heading') }),
            el('span', { class: `badge badge--${out ? 'error' : 'finished'}`,
                         text: out ? t('maint.badge') : printerLabel(printerId) }),
        ),
        el('p', { class: 'settings-blurb', text: t('maint.blurb') }),
    ];

    if (out) {
        if (printer.maintenance_note) {
            parts.push(el('p', { class: 'control-hint control-hint--left',
                                 text: printer.maintenance_note }));
        }
        parts.push(el('div', { class: 'booking-actions' },
            el('button', {
                type: 'button', class: 'approve',
                onclick: () => setMaintenance(printerId, false, ''),
            }, t('maint.return')),
        ));
    } else {
        const note = el('input', {
            type: 'text',
            class: 'admin-add-input',
            value: maintenanceDraft,
            placeholder: t('maint.reasonPlaceholder'),
            'aria-label': t('maint.reasonPlaceholder'),
            oninput: (e) => { maintenanceDraft = e.target.value; },
            onkeydown: (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    setMaintenance(printerId, true, maintenanceDraft);
                }
            },
        });
        parts.push(el('div', { class: 'admin-add' },
            note,
            el('button', {
                type: 'button', class: 'control-btn control-btn--danger',
                text: t('maint.take'),
                onclick: () => setMaintenance(printerId, true, maintenanceDraft),
            }),
        ));
    }

    panel.replaceChildren(...parts);
}

async function setMaintenance(printerId, outOfService, note) {
    if (outOfService && note.trim() === '') {
        showToast(t('maint.needReason'), 'error');
        return;
    }
    try {
        const response = await fetch(`/api/printers/${printerId}/maintenance`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ out_of_service: outOfService, note: note.trim() }),
        });
        if (!response.ok) {
            showToast(t('maint.failed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        maintenanceDraft = '';
        showToast(
            outOfService
                ? t('maint.taken', { printer: printerLabel(printerId) })
                : t('maint.returned', { printer: printerLabel(printerId) }),
            'ok',
        );
        // The week strip, the booking dialog and the control panel all
        // read this off the printer list.
        await loadPrinters();
        renderMaintenancePanel();
    } catch (error) {
        console.error('Could not change the maintenance state:', error);
        showToast(t('common.noServer'), 'error');
    }
}

// Listeners rather than onclick="" attributes in the HTML. Two reasons:
// the handlers then live next to the code they call, and a Content
// Security Policy that forbids inline script — which the Azure tier may
// well add — does not silently kill every button on the page.

for (const button of document.querySelectorAll('[data-tab]')) {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
}

document.getElementById('not-admin-back')
    ?.addEventListener('click', () => { window.location.href = '/'; });

// The search box is a query against the whole ledger now, so it waits
// for the typing to stop rather than sending one per keystroke.
document.getElementById('filter-user')?.addEventListener('input', () => {
    clearTimeout(recordSearchTimer);
    recordSearchTimer = setTimeout(refilterRecords, 250);
});
document.getElementById('filter-printer')?.addEventListener('change', refilterRecords);
document.getElementById('filter-status')?.addEventListener('change', refilterRecords);
document.getElementById('record-page-size')?.addEventListener('change', refilterRecords);

document.getElementById('fault-filter-q')?.addEventListener('input', () => {
    clearTimeout(faultSearchTimer);
    faultSearchTimer = setTimeout(refilterFaults, 250);
});
document.getElementById('fault-filter-printer')?.addEventListener('change', refilterFaults);
document.getElementById('fault-filter-status')?.addEventListener('change', refilterFaults);
document.getElementById('fault-page-size')?.addEventListener('change', refilterFaults);

document.getElementById('files-enabled')
    ?.addEventListener('change', (e) => saveFilesSetting(e.target.checked));

// A machine selected in the week strip is the machine the maintenance
// card is about, and it is the only thing on this page that follows the
// selection — which is why it is the first card in that column.
document.addEventListener('printerSelected', renderMaintenancePanel);

// A report filed or closed elsewhere — the student page, this page's own
// dialog, the thirty-second poll in js/reserve.js. There is no card to
// redraw for it any more; what it changes here is the count on the Fault
// reports tab button (which rides on /api/printers) and the page in view
// if that tab is the one open.
document.addEventListener('incidentsChanged', () => {
    loadPrinters();
    if (activeTab === 'faults') loadFaultPage();
});

document.getElementById('editor-add')?.addEventListener('click', addPrinter);
document.getElementById('editor-revert')?.addEventListener('click', revertFleet);
document.getElementById('editor-save')?.addEventListener('click', saveFleet);

// Everything this file draws is rebuilt on a language switch. The
// filter values are read from the elements themselves, so none of it is
// lost; the printer dropdown is refilled by admin.js's printersLoaded
// handler, which this calls in the same way.
document.addEventListener('languageChanged', () => {
    showRefusedIdentity();

    for (const id of ['filter-printer', 'fault-filter-printer']) {
        const select = document.getElementById(id);
        if (!select) continue;
        const previous = select.value;
        select.replaceChildren(new Option(t('admin.allUnits'), 'ALL'));
        for (const printer of window.printers) {
            select.appendChild(new Option(printer.label, printer.id));
        }
        select.value = previous;
    }

    renderRecords();
    renderFaultRecords();
    renderMaintenancePanel();
    // The badges are numbers, but their tooltips are sentences.
    renderTabBadges();
    if (filesSettings) describeFilesSetting(filesSettings);
    if (fleet !== null) renderEditor();
    // Administrators, booking rules and the file list are drawn from
    // state js/admin-settings.js already holds, so this is a repaint and
    // not a reload — nothing half-typed is lost to a language switch.
    if (typeof renderSettingsPanels === 'function') renderSettingsPanels();
});

// js/reserve.js starts the reservation fetch; this file only reacts to
// it, and hides the whole dashboard from anyone who is not an admin.
loadIdentity();
loadPrinters();
