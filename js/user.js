// Student view: watch the fleet, book a machine, drive the one you
// currently hold — and read back everything you have ever booked or
// reported.
//
// The dashboard itself is almost entirely elsewhere, and that is the
// point. The telemetry, camera and control panels come from shared.js;
// the file library and the print form from files.js; the reservations
// panel and the booking dialog from reserve.js. Every one of those is
// shared with the admin page, so the two views cannot drift apart.
//
// What is here is this page's own bootstrap and its three tabs.
//
// ## Why tabs, and why these three
//
// The home tab answers "what is happening now": the week and the fleet
// in it, the machine in front of you and the booking you hold. It is
// bounded to that on purpose — `GET /api/reservations` reaches back two
// days and is polled every thirty seconds by every open page.
//
// Which left a person with no way to answer "what did I book last term"
// or "did anybody ever answer that report", because the two endpoints
// that can answer those are the administrator's ledgers. So the same
// split the admin page makes is made here, narrowed to the caller:
// `GET /api/reservations/mine` and `GET /api/incidents/mine`, both
// paged, filtered and counted in PostgreSQL. Neither is a widening of
// anything: the server ANDs the caller onto its own filter, and no
// parameter can take that off.
//
// There is deliberately no Settings tab. Everything on the admin one
// rewrites `config.toml`.

// --- which tab is showing --------------------------------------------

let userTab = 'home';

function switchUserTab(target) {
    userTab = target;
    // The bar popup hangs off <body>, so a tab change would otherwise
    // leave it floating over a page it no longer describes.
    if (typeof closeBarPopup === 'function') closeBarPopup();

    const views = {
        home:         document.getElementById('view-home'),
        reservations: document.getElementById('view-my-reservations'),
        faults:       document.getElementById('view-my-faults'),
    };
    const buttons = {
        home:         document.getElementById('user-tab-btn-home'),
        reservations: document.getElementById('user-tab-btn-reservations'),
        faults:       document.getElementById('user-tab-btn-faults'),
    };

    // The week strip sits above the tabs in the markup, so it is not one
    // of the views; it belongs with the home tab all the same.
    const week = document.getElementById('week-panel');
    if (week) week.style.display = target === 'home' ? 'block' : 'none';
    // Shown again, it is scrolled back to today: hiding it threw the
    // reader's position away, and Monday is not where the week starts
    // being interesting.
    if (week && target === 'home' && typeof weekReposition === 'function') weekReposition();

    for (const [name, view] of Object.entries(views)) {
        if (!view) continue;
        // The home view needs 'grid' for its two-column layout; the
        // other two are plain full-width blocks.
        view.style.display = name === target ? (name === 'home' ? 'grid' : 'block') : 'none';
        if (buttons[name]) {
            buttons[name].style.background = name === target ? 'var(--accent)' : '#64748b';
        }
    }

    if (target === 'reservations') {
        loadMyRecords();
        renderSharedWithMe();
    }
    if (target === 'faults') loadMyFaultPage();
}

// --- helpers shared by the two ledgers --------------------------------
//
// Deliberately a second copy of admin.js's pair rather than a shared
// one: admin.js is not loaded on this page, and moving them into
// shared.js to save eight lines would put ledger paging in the file
// every page loads first.

const PAGE_SIZES = [25, 50, 100];

function lastOffset(total, limit) {
    if (total <= 0 || limit <= 0) return 0;
    return Math.max(0, Math.ceil(total / limit) - 1) * limit;
}

// One pager, drawn from whichever page object it is given. The two
// ledgers differ in their ids and in the sentence above them, and in
// nothing else — so this takes both rather than being written twice.
function renderLedgerPager(page, ids, rangeKey, reload) {
    const count = document.getElementById(ids.count);
    if (count) {
        count.textContent = page === null || page.total === 0
            ? ''
            : t(rangeKey, {
                from: page.offset + 1,
                to: page.offset + page.items.length,
                total: page.total,
            });
    }

    const pager = document.getElementById(ids.pager);
    if (!pager) return;

    if (page === null || page.total <= page.limit) {
        // One page holds everything that matches: a pager here would be
        // two dead buttons and a "page 1 of 1".
        pager.replaceChildren();
        return;
    }

    const limit = page.limit;
    const at = Math.floor(page.offset / limit) + 1;
    const pages = Math.max(1, Math.ceil(page.total / limit));

    pager.replaceChildren(
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: page.offset <= 0,
            text: t('admin.pagePrev'),
            onclick: () => reload(Math.max(0, page.offset - limit)),
        }),
        el('span', { class: 'pager-position', text: t('admin.pageOf', { page: at, pages }) }),
        el('button', {
            type: 'button', class: 'pager-button',
            disabled: page.offset + limit >= page.total,
            text: t('admin.pageNext'),
            onclick: () => reload(page.offset + limit),
        }),
    );
}

// The three filters, read off the elements themselves so that a language
// switch — which redraws every label — cannot lose them.
function ledgerQuery(ids, offset) {
    const size = Number(document.getElementById(ids.size)?.value) || PAGE_SIZES[0];
    const params = new URLSearchParams({ limit: String(size), offset: String(offset) });

    const search = document.getElementById(ids.q)?.value.trim() || '';
    const printer = document.getElementById(ids.printer)?.value || 'ALL';
    const status = document.getElementById(ids.status)?.value || 'ALL';
    if (search !== '') params.set('q', search);
    if (printer !== 'ALL') params.set('printer', printer);
    if (status !== 'ALL') params.set('status', status);
    return params;
}

// --- your bookings, a page at a time ----------------------------------

const MINE_IDS = {
    q: 'mine-filter-q', printer: 'mine-filter-printer', status: 'mine-filter-status',
    size: 'mine-page-size', count: 'mine-count', pager: 'mine-pager',
};

// The page in hand, exactly as the server described it. Null before the
// first fetch, and after one that failed.
let minePage = null;
let mineOffset = 0;
let mineSearchTimer = null;
// The booking an e-mailed link named (`?booking=`): sent once as
// `locate` so the server answers with the page it is on, then scrolled
// to once. `window.revealedBooking` is `bookingCard`'s mark, cleared
// after the flash.
let mineLocate = null;
let mineReveal = null;

async function loadMyRecords() {
    const list = document.getElementById('mine-records');
    if (!list) return;

    try {
        const query = ledgerQuery(MINE_IDS, mineOffset);
        if (mineLocate) {
            query.set('locate', mineLocate);
            mineLocate = null;
        }
        const response = await fetch(`/api/reservations/mine?${query}`);
        if (!response.ok) throw new Error(`${response.status}`);
        minePage = await response.json();
    } catch (error) {
        console.error('Could not read your bookings:', error);
        minePage = null;
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('common.noServer'),
        }));
        renderLedgerPager(null, MINE_IDS, 'mine.recordRange', () => {});
        return;
    }

    // The page can land past the end — a filter narrowed underneath the
    // pager, or a booking was cancelled out of the last row. Snap back
    // to the final page once rather than showing an empty tab with a
    // total on it saying there are dozens.
    const last = lastOffset(minePage.total, minePage.limit);
    if (minePage.items.length === 0 && minePage.total > 0 && mineOffset > last) {
        mineOffset = last;
        return loadMyRecords();
    }

    mineOffset = minePage.offset;
    renderMyLedger();
    revealLinkedBooking();
}

// Scroll to the booking the link named, or say it is not here — a link
// to somebody else's booking is ranked among the reader's own and so is
// simply not found.
function revealLinkedBooking() {
    if (mineReveal === null) return;
    const id = mineReveal;
    mineReveal = null;
    const card = document.querySelector(`#mine-records [data-booking-id="${id}"]`);
    if (!card) {
        window.revealedBooking = null;
        showToast(t('booking.linkNotFound'), 'error');
        return;
    }
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => {
        window.revealedBooking = null;
        for (const marked of document.querySelectorAll('.booking-card--revealed')) {
            marked.classList.remove('booking-card--revealed');
        }
    }, 1800);
}

// `/?booking=<id>`, from the e-mail a booking sends to the workshop
// (`bookingLink` in js/reserve.js). An administrator never gets here —
// `sendAdminsToTheirPage` takes the parameter to the ledger instead.
document.addEventListener('identityLoaded', () => {
    if (window.me && window.me.is_admin) return;
    const id = takeBookingParam();
    if (id === null) return;
    if (!isBookingId(id)) {
        showToast(t('booking.linkNotFound'), 'error');
        return;
    }
    // A leftover filter that excludes it would read as a broken link.
    for (const [elementId, value] of [
        ['mine-filter-q', ''], ['mine-filter-printer', 'ALL'], ['mine-filter-status', 'ALL'],
    ]) {
        const field = document.getElementById(elementId);
        if (field) field.value = value;
    }
    mineOffset = 0;
    mineLocate = id;
    mineReveal = id;
    window.revealedBooking = id;
    switchUserTab('reservations');
});

// Drawn from the page already in hand. Kept apart from the fetch for the
// reason the admin ledger keeps them apart: opening a panel on a card, a
// language switch and the printer list arriving are all re-renders, and
// none of them is a reason to ask the server anything.
//
// The cards are `bookingCard` from js/reserve.js — the same card the
// home tab draws, with the same buttons on it, which is what makes a
// booking found in the history something you can still cancel, extend
// or share rather than a row to read.
function renderMyLedger() {
    const list = document.getElementById('mine-records');
    if (!list || minePage === null) return;

    if (minePage.items.length === 0) {
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('mine.ledgerEmpty'),
        }));
    } else {
        list.replaceChildren(...minePage.items.map(bookingCard));
    }
    renderLedgerPager(minePage, MINE_IDS, 'mine.recordRange', (to) => {
        mineOffset = to;
        loadMyRecords();
    });
}

// Changing a filter or the page size restarts at the first page: staying
// on page three of a search that now matches two bookings shows an empty
// tab and looks like the filter broke.
function refilterMyRecords() {
    mineOffset = 0;
    loadMyRecords();
}

// --- shared with you, while it is live --------------------------------
//
// A booking somebody else made and added you to. It carries the printer
// controls for the length of the slot and nothing else — no cancel, no
// extend, no re-share — so it is not "your booking" in the sense the
// ledger below means, and burying it there among a term of your own
// would be the wrong answer to "why do I have this machine".
//
// So it is its own card, and it is present only while there is
// something in it: a section reading "nothing is shared with you" is a
// permanent reminder of a thing that is not wrong. **Active** here means
// the slot has not ended and has not been closed — a share that ran out
// yesterday grants nothing, and the ledger below still has it.
//
// It reads `window.reservations`, the live list js/reserve.js already
// polls, rather than the paged ledger: this is a question about now, and
// now is exactly what that list is bounded to.
function sharedWithMe() {
    const now = Date.now();
    return (window.reservations || [])
        .filter((r) => r.is_member && !r.is_owner)
        .filter((r) => !['denied', 'voided', 'cancelled', 'released', 'completed',
                         'out_of_time'].includes(r.status))
        .filter((r) => new Date(r.end_time).getTime() > now)
        .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
}

function renderSharedWithMe() {
    const panel = document.getElementById('shared-with-me');
    if (!panel) return;

    const shared = sharedWithMe();
    if (shared.length === 0) {
        panel.style.display = 'none';
        panel.replaceChildren();
        return;
    }

    panel.style.display = '';
    panel.replaceChildren(
        el('h3', { class: 'panel-heading', text: t('mine.sharedHeading') }),
        el('p', { class: 'control-hint control-hint--left', text: t('mine.sharedBlurb') }),
        el('div', { class: 'booking-list' }, ...shared.map(bookingCard)),
    );
}

// --- your fault reports, a page at a time ------------------------------

const MINE_FAULT_IDS = {
    q: 'mine-fault-q', printer: 'mine-fault-printer', status: 'mine-fault-status',
    size: 'mine-fault-page-size', count: 'mine-fault-count', pager: 'mine-fault-pager',
};

let myFaultPage = null;
let myFaultOffset = 0;
let myFaultSearchTimer = null;

async function loadMyFaultPage() {
    const list = document.getElementById('mine-fault-records');
    if (!list) return;

    try {
        const response = await fetch(`/api/incidents/mine?${ledgerQuery(MINE_FAULT_IDS, myFaultOffset)}`);
        if (!response.ok) throw new Error(`${response.status}`);
        myFaultPage = await response.json();
    } catch (error) {
        console.error('Could not read your fault reports:', error);
        myFaultPage = null;
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('common.noServer'),
        }));
        renderLedgerPager(null, MINE_FAULT_IDS, 'mine.faultRange', () => {});
        return;
    }

    const last = lastOffset(myFaultPage.total, myFaultPage.limit);
    if (myFaultPage.items.length === 0 && myFaultPage.total > 0 && myFaultOffset > last) {
        myFaultOffset = last;
        return loadMyFaultPage();
    }

    myFaultOffset = myFaultPage.offset;
    renderMyFaults();
}

// `reportCard` is js/reserve.js's, the same one "your fault reports"
// under the bookings panel draws — so the answer an administrator wrote
// reads the same in both places.
function renderMyFaults() {
    const list = document.getElementById('mine-fault-records');
    if (!list || myFaultPage === null) return;

    if (myFaultPage.items.length === 0) {
        list.replaceChildren(el('p', {
            class: 'control-hint control-hint--left', text: t('mine.faultsEmpty'),
        }));
    } else {
        list.replaceChildren(...myFaultPage.items.map(reportCard));
    }
    renderLedgerPager(myFaultPage, MINE_FAULT_IDS, 'mine.faultRange', (to) => {
        myFaultOffset = to;
        loadMyFaultPage();
    });
}

function refilterMyFaults() {
    myFaultOffset = 0;
    loadMyFaultPage();
}

// --- wiring ------------------------------------------------------------
//
// Listeners rather than onclick="" attributes, for the reason admin.js
// gives: the handlers live next to what they call, and a Content
// Security Policy forbidding inline script does not silently kill every
// button on the page.

for (const button of document.querySelectorAll('[data-usertab]')) {
    button.addEventListener('click', () => switchUserTab(button.dataset.usertab));
}

// Both searches are a query against the whole ledger, so they wait for
// the typing to stop rather than sending one per keystroke.
document.getElementById('mine-filter-q')?.addEventListener('input', () => {
    clearTimeout(mineSearchTimer);
    mineSearchTimer = setTimeout(refilterMyRecords, 250);
});
for (const id of [MINE_IDS.printer, MINE_IDS.status, MINE_IDS.size]) {
    document.getElementById(id)?.addEventListener('change', refilterMyRecords);
}

document.getElementById('mine-fault-q')?.addEventListener('input', () => {
    clearTimeout(myFaultSearchTimer);
    myFaultSearchTimer = setTimeout(refilterMyFaults, 250);
});
for (const id of [MINE_FAULT_IDS.printer, MINE_FAULT_IDS.status, MINE_FAULT_IDS.size]) {
    document.getElementById(id)?.addEventListener('change', refilterMyFaults);
}

// Both filters follow config.toml, like the map does — and like the
// admin page's two, they are refilled together rather than by two
// loops that can drift apart. The reservation list can arrive before
// /api/printers has, so the cards are redrawn too: until it does,
// printerLabel() can only give back the raw id.
function fillLedgerPrinterFilters() {
    for (const id of [MINE_IDS.printer, MINE_FAULT_IDS.printer]) {
        const select = document.getElementById(id);
        if (!select) continue;

        const previous = select.value;
        select.replaceChildren(new Option(t('admin.allUnits'), 'ALL'));
        for (const printer of window.printers) {
            select.appendChild(new Option(printer.label, printer.id));
        }
        // Keep the current filter if that printer still exists.
        select.value = window.printers.some((p) => p.id === previous) ? previous : 'ALL';
    }
}

document.addEventListener('printersLoaded', () => {
    fillLedgerPrinterFilters();
    renderMyLedger();
    renderMyFaults();
    renderSharedWithMe();
});

// The live list was re-read: a booking may have been approved, ended or
// shared since. The shared card is drawn straight from it, so it is a
// repaint; the ledger is its own endpoint and has to be asked again —
// but only while its tab is the one on screen.
document.addEventListener('reservationsChanged', () => {
    renderSharedWithMe();
    if (userTab === 'reservations') loadMyRecords();
});

// The same for a report being closed, which is the thing this tab exists
// to show: js/reserve.js polls /api/incidents every thirty seconds and
// says so here.
document.addEventListener('myReportsChanged', () => {
    if (userTab === 'faults') loadMyFaultPage();
});

// Everything both tabs draw is built in JavaScript, so a language switch
// rebuilds it. The filter values are read off the elements themselves,
// so nothing selected is lost.
document.addEventListener('languageChanged', () => {
    fillLedgerPrinterFilters();
    renderMyLedger();
    renderMyFaults();
    renderSharedWithMe();
});

loadIdentity();
loadPrinters();
