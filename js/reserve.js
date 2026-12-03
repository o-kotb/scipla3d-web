// Booking a printer.
//
// Two things live here, and they are deliberately together:
//
//   * the reservations panel, which sits under the workshop plan on
//     both the student and the admin page — everything to do with who
//     has which machine and when, in one column;
//   * the booking dialog, which is the only place a reservation is
//     made. It is a dialog rather than a permanent form because
//     booking is something you do occasionally and reading the
//     schedule is something you do every time you open the page.
//
// ## Where the time estimate comes from
//
// From the *slicer*, not from the printer. A sliced 3MF carries
// `Metadata/slice_info.config` with a `prediction` in seconds per
// plate; `threemf.rs` reads it when the file is uploaded and stores it
// on the file row, so it is known on the Pi before the printer is ever
// involved. (A printer only reports a remaining time once it is already
// running a job, which is far too late to size a booking.)
//
// So the dialog can fill the slot length in for you: the prediction
// plus the leeway in `[reservations]`, rounded up. `suggestedMinutes()`
// below mirrors `ReservationConfig::slot_minutes_for` in `config.rs`
// exactly so that the number on screen is the number the server would
// have picked. It is still only a suggestion — the field stays editable
// and whatever is typed is what gets sent.

// --- state -----------------------------------------------------------

window.reservations = [];          // everything /api/reservations returned
window.reservationSettings = null; // the [reservations] block, via the API

// The caller's own fault reports (KUAS_3D_Printer_Requirements 1.4).
//
// `null` means "not fetched yet", which is not the same as "none" — an
// empty section and a section that has not loaded say different things.
//
// This exists because closing a report used to be invisible to the
// person who filed it. The administrators' report of it was exact:
// "even when the administrator presses [Issue Resolved], the user-side
// display remains as [Issue Reported]". The server had always recorded
// the resolution; this page simply had nowhere to show a report, and the
// one reporting-shaped thing on it — the map tooltip's "N open" — is
// filled in by loadPrinters() once at page load and never again. So a
// report opened at 10:00 read as open until the tab was closed.
//
// Kept here rather than in admin.js because reserve.js is loaded by both
// pages: an administrator is also somebody who reports faults, and their
// own reports belong in their own bookings panel exactly as a student's
// do. `is_mine` is computed by the server (it matches the oid *or* the
// address, like every other owner check), so this filter is not a second
// implementation of who somebody is.
window.myReports = null;

// Remembered so that "your bookings" can mean something in the interim
// modes, where the server's idea of who you are is a shared account and
// the real identity is the student ID typed into the form. Dropped
// entirely once Entra ID makes identities real.
const STUDENT_ID_KEY = 'scipla3d.studentId';

// Used until /api/reservations/settings answers, and if it never does.
// Matches the defaults in config.rs.
const SETTINGS_FALLBACK = {
    slot_hours: 2,
    default_slot_minutes: 120,
    max_slot_hours: 24,
    min_slot_minutes: 30,
    estimate_leeway_minutes: 30,
    round_to_minutes: 15,
    require_file: false,
    files_enabled: false,
    // The server is the authority on this list; it is only here so that
    // a dialog opened before the settings arrive is not empty.
    materials: ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'Other'],
    photo_max_mb: 10,
    // Both defaults match config.rs: bookings queue for an admin, and
    // the booker may set their own slot length.
    auto_approve: false,
    allow_custom_duration: true,
    max_members: 8,
};

function bookingSettings() {
    return window.reservationSettings || SETTINGS_FALLBACK;
}

function rememberedStudentId() {
    try {
        return localStorage.getItem(STUDENT_ID_KEY) || '';
    } catch (_) {
        return '';   // private browsing, or storage switched off
    }
}

function rememberStudentId(id) {
    try {
        localStorage.setItem(STUDENT_ID_KEY, id);
    } catch (_) { /* nothing to do; the field just will not prefill */ }
}

// Who "you" are as far as the reservation ledger is concerned.
function bookingIdentity() {
    if (window.me && window.me.identity_is_authoritative) return window.me.identity;
    return rememberedStudentId();
}

function isMine(record) {
    // The server decides who is on a booking, in one place. It matches a
    // member by object id *or* by the address they were invited under —
    // an invitation has only an address until its owner next signs in —
    // and reimplementing that match here is how the two would drift.
    if (record.is_owner || record.is_member) return true;
    // `none` mode has no identity provider, so "yours" is still the
    // student ID typed into the form and remembered in this browser.
    const me = bookingIdentity();
    return me !== '' && record.user === me;
}

// --- what each booking card currently has open -----------------------
//
// Kept out here rather than in the DOM because the panel repaints every
// thirty seconds when the schedule is re-read, and a half-typed address
// or an open panel must survive that. Same reason `adminDraft` lives at
// the top of admin-settings.js.
const cardState = new Map();

function cardUi(id) {
    if (!cardState.has(id)) {
        cardState.set(id, {
            open: null,
            minutes: '',
            email: '',
            // The completion form (requirements 1.3) and the fault
            // report (1.4). Both are drafts that have to survive the
            // thirty-second repaint, and the photo is kept as the File
            // object itself because a file input cannot be re-populated
            // from script.
            outcome: '',
            grams: '',
            notes: '',
            photo: null,
        });
    }
    return cardState.get(id);
}

function toggleCard(id, panel) {
    const state = cardUi(id);
    state.open = state.open === panel ? null : panel;
    renderReservationsPanel();
}

// --- loading ---------------------------------------------------------

async function loadReservations() {
    try {
        const response = await fetch('/api/reservations');
        if (!response.ok) throw new Error(`/api/reservations returned ${response.status}`);
        window.reservations = await response.json();
    } catch (err) {
        console.error('Could not load the schedule:', err);
        window.reservations = [];
    }
    // One list, several readers: the panel here, the approval queue and
    // the ledger on the admin page.
    document.dispatchEvent(new CustomEvent('reservationsChanged'));
}

// The caller's own reports. An administrator gets the whole fleet's from
// this endpoint, so the filter is `is_mine` rather than a role test —
// what belongs in "your bookings" is yours either way.
async function loadMyReports() {
    try {
        const response = await fetch('/api/incidents');
        if (!response.ok) throw new Error(`/api/incidents returned ${response.status}`);
        const all = await response.json();
        window.myReports = all.filter((entry) => entry.is_mine);
    } catch (err) {
        console.error('Could not read your fault reports:', err);
        // Left as it was rather than emptied: a dropped poll should not
        // make a report that is on screen disappear.
        if (window.myReports === null) window.myReports = [];
    }
    renderReservationsPanel();
    // The student page's Fault reports tab is the paged history of the
    // same reports, on its own endpoint — so it is told that this poll
    // happened rather than left thirty seconds behind the section above
    // it. See js/user.js.
    document.dispatchEvent(new CustomEvent('myReportsChanged'));
}

async function loadReservationSettings() {
    try {
        const response = await fetch('/api/reservations/settings');
        if (!response.ok) throw new Error(`${response.status}`);
        window.reservationSettings = await response.json();
    } catch (err) {
        console.error('Could not read the reservation settings:', err);
    }
    return bookingSettings();
}

// --- the estimate, and the slot it suggests --------------------------

// The mirror of ReservationConfig::slot_minutes_for. Keep the two in
// step: a suggestion the server would immediately override is worse
// than no suggestion at all.
function suggestedMinutes(estimateSeconds) {
    const s = bookingSettings();
    const predicted = Math.ceil(Math.max(0, estimateSeconds) / 60);
    // Flat, not proportional. The margin pays for walking over, clearing
    // the last plate and a filament change, and none of that is longer
    // because the print is.
    const withMargin = predicted + Math.max(0, s.estimate_leeway_minutes);
    return clampMinutes(roundUpMinutes(withMargin));
}

function roundUpMinutes(minutes) {
    const step = Math.max(1, bookingSettings().round_to_minutes);
    return Math.ceil(Math.max(0, minutes) / step) * step;
}

function clampMinutes(minutes) {
    const s = bookingSettings();
    return Math.min(Math.max(minutes, Math.max(1, s.min_slot_minutes)), s.max_slot_hours * 60);
}

// --- formatting ------------------------------------------------------

function clockTime(date) {
    return date.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

// Is this instant in the year the reader is living in? Compared as a
// calendar year and not as elapsed days, because that is the question a
// date without a year leaves open.
function thisYear(date) {
    return date.getFullYear() === new Date().getFullYear();
}

// "7 Jan, 05:00", and "7 Jan 2027, 05:00" when the year is not this one.
//
// The year is left off the ordinary case deliberately — nearly every
// booking on this site is within days, and a year on every card is noise
// nobody reads. It has to be there for the rest: a cancelled slot in
// January 2027 drawn as "7 Jan" reads as a booking in the past, which is
// exactly how one was mistaken for one. The full instant, to the second
// and in JST, is on the hover — stampAttrs() in shared.js.
function dayAndTime(date) {
    return date.toLocaleString(locale(), {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        ...(thisYear(date) ? {} : { year: 'numeric' }),
    });
}

// Do these two instants fall on the same day in the reader's own zone?
//
// By calendar day, not by elapsed hours: 23:00 to 01:00 is a two-hour
// booking that still ends tomorrow, and 09:00 to 23:00 is a fourteen-hour
// one that does not.
function sameLocalDay(a, b) {
    return a.getFullYear() === b.getFullYear()
        && a.getMonth() === b.getMonth()
        && a.getDate() === b.getDate();
}

// The end of a slot, dated only when the date is news.
//
// A booking that runs past midnight used to read "28 Aug, 19:00 to
// 14:15", which looks like a slot that ends five hours before it starts.
// Long prints are the normal case on this fleet — a 16 h plate is
// unremarkable — so this is not an edge case, it is most of them.
function slotEnd(start, end) {
    return sameLocalDay(start, end) ? clockTime(end) : dayAndTime(end);
}

// "28 Aug, 14:00 to 17:15", or "28 Aug, 19:00 to 29 Aug, 14:15" when the
// slot runs past midnight. Used by the bookings cards, the schedule and
// — through slotText() — the admin ledger, so all three agree.
function slotRange(startIso, endIso) {
    const start = new Date(startIso);
    const end = new Date(endIso);
    return t('booking.slot', {
        from: dayAndTime(start),
        to: slotEnd(start, end),
    });
}

// hoursMinutes() lives in files.js, which is loaded on both pages.
function humanMinutes(minutes) {
    return hoursMinutes(minutes * 60);
}

// The i18n key for a status word.
//
// Every status but one is a single lower-case word, so `status.<status>`
// is the key — which is why two places in admin.js built it with a
// template string and got away with it until `out_of_time` arrived and
// its key, being two words, is camelCase. The badge on the ledger card
// then read `status.out_of_time`, uppercased by the badge's own CSS.
// One table, so the next multi-word status is one line here rather than
// a missing key nothing warns about (`t()` falls back to the key text).
const STATUS_KEY = { out_of_time: 'status.outOfTime' };

function statusKey(status) {
    return STATUS_KEY[status] || `status.${status}`;
}

function statusWord(record) {
    const now = Date.now();
    if (record.status === 'pending') return t('booking.awaiting');
    if (record.status === 'denied') return t('status.denied');
    if (record.status === 'voided') return t('status.voided');
    if (record.status === 'cancelled') return t('status.cancelled');
    // The system gave the slot back because the machine sat idle, or
    // because the slot ran out with nobody ever at the machine. Its own
    // word, not "cancelled" — nobody cancelled anything.
    if (record.status === 'released') return t('status.released');
    // And the other half of that rule: the slot ran out on a machine
    // somebody *had* checked into, so the print was stopped and the
    // mains queued off. Distinct from `released` because the two say
    // opposite things about whether anybody turned up.
    if (record.status === 'out_of_time') return t('status.outOfTime');
    // The booker said how it went and is finished with the machine,
    // which switched off with the report.
    if (record.status === 'completed') return t('status.completed');
    const running = new Date(record.start_time).getTime() <= now
        && new Date(record.end_time).getTime() > now;
    return running ? t('booking.runningNow') : t('booking.approved');
}

// --- the panel -------------------------------------------------------
//
// Two cards in the records column of both pages, and they were one until
// they were pulled apart: bookings, then fault reports.
//
// One card holding both put "your bookings" and "your fault reports"
// under a single heading reading *Reservations*, which the second half
// is not. They are two different reasons to have opened the page — the
// machine time you hold, and the thing you told the workshop was broken
// — and a reader scanning for one had to read past the other inside the
// same frame. Separate cards, so the heading over a section is the
// truth about it.
//
// One button on each: *Reserve a printer* on the bookings card,
// *Report a problem* on the fault-reports card. That is only possible
// because both cards are now always drawn — while the reports card
// disappeared when empty, a report button living on it would have been
// a button that appeared only to people who had already found it, so
// both sat on the bookings card. Now each button is on the card it is
// about, which is where somebody looks for it.

function renderReservationsPanel() {
    renderReportsPanel();

    const panel = document.getElementById('reservations-panel');
    if (!panel) return;

    panel.replaceChildren(...[
        el('div', { class: 'panel-header-row' },
            // "Your bookings" and not "Reservations": the card holds
            // exactly that now, and a heading naming the whole subject
            // over a section naming the half of it was one word of
            // furniture between the reader and the list.
            el('h3', { class: 'panel-heading', text: t('reserve.mine') }),
            el('div', { class: 'booking-actions' },
                el('button', {
                    type: 'button',
                    class: 'approve',
                    onclick: () => openReserveDialog(window.selectedPrinterId),
                }, t('reserve.open')),
            ),
        ),
        mineSection(),
    ].filter(Boolean));

    // The student page draws these same cards on its Reservations tab
    // (js/user.js), from a page of the ledger it holds itself. So this
    // is a repaint and not a refetch: opening a panel on a card here
    // must not cost a round trip there, and the two must not end up
    // disagreeing about a booking both are showing.
    if (typeof renderMyLedger === 'function') renderMyLedger();
    if (typeof renderSharedWithMe === 'function') renderSharedWithMe();
}

// --- your fault reports (requirements 1.4) ---------------------------
//
// The answer to "I told them about it — did anything happen?".
//
// Its own card (#reports-panel), and only your own reports.
//
// The card is **always drawn**, empty or not. It used to be absent when
// there was nothing recent, on the reasoning that a card reading "no
// reports" is a permanent reminder of a thing that is not wrong — but
// the column then changed shape depending on what had happened to you,
// and a person who had filed a report last term opened the page to a
// layout with no reports-shaped thing anywhere in it. Empty, it says
// where the rest of them are: the tab above holds every report ever
// filed, which is the one thing an empty section here can usefully say.
// The same goes for the bookings card beside it.
//
// A closed report stays visible for a day after it was closed, for the
// same reason a finished booking does: the point of showing it at all is
// that the person who reported it sees the answer, and an answer that
// vanishes the moment it is given has not been delivered.
const REPORT_CLOSED_MS = 24 * 60 * 60 * 1000;

function renderReportsPanel() {
    const panel = document.getElementById('reports-panel');
    if (!panel) return;

    const now = Date.now();
    const shown = (window.myReports || [])
        .filter((entry) => !entry.resolved_at
                        || now - new Date(entry.resolved_at).getTime() < REPORT_CLOSED_MS)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    panel.style.display = '';
    panel.replaceChildren(
        el('div', { class: 'panel-header-row' },
            el('h3', { class: 'panel-heading', text: t('incident.mine') }),
            // Reporting a fault has nothing to do with holding a
            // booking: somebody who walks past a machine with filament
            // spilling out of it presses this, having booked nothing —
            // which is what `routes/incidents.rs` has always allowed.
            // `openProblemDialog` only *pre-selects* the printer it is
            // handed; the dialog offers the whole fleet.
            el('div', { class: 'booking-actions' },
                el('button', {
                    type: 'button',
                    class: 'control-btn control-btn--secondary',
                    onclick: () => openProblemDialog(window.selectedPrinterId),
                }, t('incident.report')))),
        el('p', { class: 'control-hint control-hint--left', text: t('incident.mineBlurb') }),
        shown.length === 0
            // `null` is "not read yet" and an empty array is "you have
            // filed none"; both draw the same sentence, because a card
            // that says nothing while a fetch is in flight is a card
            // that flickers.
            ? el('p', { class: 'control-hint control-hint--left', text: t('incident.mineEmpty') })
            : el('div', { class: 'booking-list' }, ...shown.map(reportCard)),
    );
}

// One report of yours, open or closed.
//
// The closed form carries three things and each is load-bearing: the
// badge, so the state is readable without reading; who closed it, because
// "somebody dealt with it" is not an answer; and what they wrote, because
// that is the whole of what the reporter asked for. `resolved_by` itself
// is an Entra oid and is never shown — the denormalised name and address
// beside it are (migration 0019), with the same fallback order used
// everywhere else on this site.
function reportCard(entry) {
    const open = !entry.resolved_at;
    const closer = entry.resolved_by_display || entry.resolved_by_email || '';

    return el('div', { class: `booking-card${open ? ' booking-card--running' : ''}` },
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
                        text: t('incident.reportedOn', {
                            when: dayAndTime(new Date(entry.created_at)),
                        }) }),
            entry.note ? el('div', { class: 'booking-card-facts', text: entry.note }) : null,
            open
                // Says what happens next rather than nothing. Somebody
                // who has just pressed Send and sees only their own words
                // back has no way to tell the report from a draft.
                ? el('div', { class: 'booking-card-pending', text: t('incident.awaiting') })
                : el('div', { class: 'booking-card-facts' },
                    el('strong', { text: t('incident.resolvedHeading') }),
                    ' ',
                    el('span', { text: entry.resolution || '' }),
                    el('div', { class: 'control-hint control-hint--left',
                                ...stampAttrs(entry.resolved_at),
                                text: closer
                                    ? t('incident.resolvedByWhen', {
                                        who: closer,
                                        when: dayAndTime(new Date(entry.resolved_at)),
                                    })
                                    : t('incident.resolvedWhen', {
                                        when: dayAndTime(new Date(entry.resolved_at)),
                                    }) }),
                ),
        ),
    );
}

// How long a finished slot stays in "your bookings".
//
// Requirements 1.3 has the student register completion *after* printing,
// and a print usually ends after its slot does — so a card that vanished
// at the end time would take the form with it.
//
// It stays for the whole window whether or not it has been reported on,
// deliberately: the button on a reported booking says "update the
// report", and a card that disappeared the moment somebody pressed
// Record would make that a promise the page cannot keep. Somebody who
// guessed at the weight and then went and weighed it should be able to
// correct it.
//
// The same day is given to a booking that ended any other way. Denied,
// cancelled, voided and released used to leave this list the instant
// they were decided, which meant the home page — the page a student
// actually opens — was silent about the two things it most needed to
// say: your slot was refused, and your machine was taken back. The
// answer was only on the Reservations tab, and only if you went looking.
const RECENTLY_FINISHED_MS = 24 * 60 * 60 * 1000;

// How long a completion report can still be corrected once it has been
// filed: the same day, counted from the filing.
//
// Deliberately one number with `RECENTLY_FINISHED_MS` above — "it is
// still on my home page" and "I can still edit it" should be one fact,
// not two, and `lastActivity()` takes `completed_at` into account, so
// both are a day from the same instant — and mirrored by
// `COMPLETION_WINDOW` in `routes/reservations.rs`, which refuses the
// POST at the same moment. Before this there was no limit at all: a
// report could be rewritten for as long as the row survived
// `retention_days`, which is thirty, and §1.3's record is what happened
// at the machine rather than a document to be revised for a month.
const COMPLETION_WINDOW_MS = RECENTLY_FINISHED_MS;

// The two closed statuses that still owe, or still allow, a report.
// `REPORTABLE_CLOSED` in `routes/reservations.rs` is the same pair.
const REPORTABLE_CLOSED = ['completed', 'out_of_time'];

// A booking that is over and has no report on it.
//
// Three ways to get here, and all three are a clock rather than a
// person: the slot ran out on a machine that was printing
// (`out_of_time`), the slot ran out on one that was idle, or the idle
// release closed it mid-slot — the last two land on `completed` with
// `completed_at` still null. §1.3's record is owed on every one of them,
// and nothing else on the site will ever ask for it, so the card does.
function reportOwed(record) {
    return REPORTABLE_CLOSED.includes(record.status) && !record.completed_at;
}

function reportWindowOpen(record, now = Date.now()) {
    // No exemption for administrators. They can reach the endpoint for
    // anybody's booking, but the admin record card draws a completion
    // read-only and this panel is only ever on your own card — so there
    // is no page on which an exempt admin could act, and the sentence
    // the student reads promises nothing.
    //
    // No report yet, no window. A booking a sweep closed was never
    // offered the form before it closed, and a deadline that had already
    // expired on paperwork nobody had been asked for would lose the
    // record §1.3 exists to keep. The day starts on the first filing,
    // which is what it was always for: correcting a weight somebody
    // guessed at.
    const filed = record.completed_at
        ? new Date(record.completed_at).getTime() : NaN;
    if (!Number.isFinite(filed)) return true;
    return now <= filed + COMPLETION_WINDOW_MS;
}

// The two statuses that are still a claim on a machine. Everything else
// is a booking that is over, however it ended.
const OPEN_STATUSES = ['pending', 'approved'];

// When something last happened to this booking — the instant the day
// above is counted from.
//
// The latest of everything the row carries, because the different ways a
// booking ends stamp different columns and no one of them is always the
// most recent: `status_changed_at` is when it was decided (migration
// 0023, and the only timestamp a `denied` booking has), `ended_at` when
// it let go of the machine, `completed_at` when its report was written —
// which can be hours after the slot, and can be written a second time to
// correct a weight.
//
// `end_time` counts only while the booking is still open. A slot nobody
// closed is finished when it runs out; but a booking denied today for a
// slot next month has an end time weeks away, and counting from that
// would leave the refusal on the page until the slot it refused.
function lastActivity(record) {
    return [
        record.status_changed_at,
        record.ended_at,
        record.completed_at,
        record.started_at,
        OPEN_STATUSES.includes(record.status) ? record.end_time : null,
    ]
        .filter(Boolean)
        .reduce((latest, iso) => Math.max(latest, new Date(iso).getTime()), 0);
}

function recentlyFinished(record, now) {
    // A booking still owing its §1.3 report stays, however long ago it
    // closed. The report window does not expire until one is filed, so a
    // card that vanished after a day would take the only thing asking
    // for it off the page a student actually opens and leave the form
    // reachable on a tab they have no reason to open. The row itself
    // goes at `retention_days`, which is the real bound.
    if (reportOwed(record)) return true;
    return now - lastActivity(record) < RECENTLY_FINISHED_MS;
}

function mineSection() {
    const now = Date.now();
    // Every status, and no filter on any of them: what happened to a
    // booking is the thing its owner came to the page to find out, and a
    // card that is not drawn cannot say it. `bookingActions` already
    // gives a closed booking no buttons, so a denied or released card is
    // the outcome and nothing pressable — except `completed`, which
    // keeps the one button that is still its business, correcting the
    // report on it.
    const mine = window.reservations
        .filter(isMine)
        .filter((r) => (OPEN_STATUSES.includes(r.status)
                            && new Date(r.end_time).getTime() > now)
                        || recentlyFinished(r, now))
        .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

    // Empty, the card stays and says where the rest are: this section is
    // bounded to what is live and what closed in the last day, and the
    // reservations tab above holds every booking ever made. A card that
    // vanished instead left the column a different shape depending on
    // what had happened to you.
    const body = mine.length === 0
        ? [el('p', { class: 'control-hint control-hint--left', text: t('reserve.mineEmpty') })]
        : [el('div', { class: 'booking-list' }, ...mine.map(bookingCard))];

    // No sub-heading: the card's own heading says this, and there is
    // nothing else in the card to tell it apart from.
    return el('section', { class: 'reserve-section' }, ...body);
}

// One of your own bookings: which machine, when, what for — and what you
// can do about it.
//
// Three things are yours to do here and they are deliberately on the
// card rather than behind a menu: give the slot back, ask for more time,
// and hand the controls to somebody else for its duration. Each opens a
// small panel in place; only one is open at a time, and which one
// survives the thirty-second repaint (see `cardState`).
function bookingCard(record) {
    const running = new Date(record.start_time) <= new Date()
        && new Date(record.end_time) > new Date()
        && record.status === 'approved';

    const facts = [];
    // The file name is only ever sent to the booking's own people and to
    // an admin; the server blanks it out otherwise.
    if (record.filename) facts.push(record.filename);
    if (record.plate) facts.push(t('reserve.plateN', { index: record.plate }));
    if (record.estimate_seconds) {
        facts.push(t('reserve.estimateShort', { time: hoursMinutes(record.estimate_seconds) }));
    }

    // A booking you were added to says whose it is. Without that line a
    // machine simply appears in "your bookings" with no explanation of
    // why you have it.
    const shared = record.is_member && !record.is_owner;

    return el('div', {
        class: `booking-card${running ? ' booking-card--running' : ''}`
            + `${record.id === window.revealedBooking ? ' booking-card--revealed' : ''}`,
        'data-booking-id': record.id,
    },
        bookingThumb(record),
        el('div', { class: 'booking-card-body' },
            el('div', { class: 'booking-card-head' },
                el('strong', { text: printerLabel(record.printer_id) }),
                el('span', { class: `badge badge--${badgeKindFor(record)}`, text: statusWord(record) }),
                shared ? el('span', { class: 'badge badge--idle', text: t('reserve.sharedWithYou') }) : null,
            ),
            el('div', { class: 'booking-card-when',
                        ...stampAttrs(record.start_time, record.end_time),
                        text: slotRange(record.start_time, record.end_time) }),
            shared
                ? el('div', { class: 'booking-card-facts', text: t('reserve.sharedBy', { who: bookerName(record) }) })
                : null,
            facts.length ? el('div', { class: 'booking-card-facts', text: facts.join(' · ') }) : null,
            // What it is for, and what goes in it (requirements 1.1).
            // The purpose is only ever sent to the booking's own people
            // and to an admin; the material is public, because it is a
            // fact about the machine rather than about the work.
            record.purpose
                ? el('div', { class: 'booking-card-facts',
                              text: t('reserve.forWhat', { purpose: record.purpose }) })
                : null,
            lifecycleLine(record),
            // Approved when, or refused when. Worth a line of its own on
            // the card now that a closed booking stays on the home page
            // for a day: "denied" with no date on it reads as a thing
            // that has just happened, whoever decided it and whenever.
            decisionLine(record, 'booking-card-facts'),
            // An extension the owner asked for and nobody has ruled on.
            // Shown to everyone on the booking: it changes when the
            // machine has to be cleared, which is the members' business
            // as much as the owner's.
            record.requested_end_time
                ? el('div', { class: 'booking-card-pending',
                              ...stampAttrs(record.requested_end_time),
                              text: t('reserve.extendPending', {
                                  to: dayAndTime(new Date(record.requested_end_time)),
                              }) })
                : null,
            memberChips(record),
            ...bookingActions(record),
        ),
    );
}

// Where the slot has got to: checked in at the machine, and reported on
// afterwards (requirements 1.2 and 1.3).
//
// Drawn on every booking, not only your own: "booked and nobody turned
// up" and "this machine failed the last three prints" are exactly what
// the fleet's users and its operators need to be able to see at a
// glance. The free text under a report is not shown here — the server
// only sends it to the booking's own people.
function lifecycleLine(record) {
    const bits = [];
    if (materialAsked() && record.material) bits.push(record.material);
    // Whose spool, beside what is on it: an operator reading the
    // schedule to see who needs filament handed to them reads this line.
    const source = filamentSourceLabel(record.filament_source);
    if (source) bits.push(source);
    if (record.started_at) {
        bits.push(t('checkin.startedAt', { time: clockTime(new Date(record.started_at)) }));
    }
    // When it actually stopped holding the machine, which is not the end
    // it was booked to (migration 0021). Worth saying on the card as
    // well as on the calendar, because "cancelled" alone does not say
    // whether that was before it started or four hours in.
    if (record.ended_at
        && new Date(record.ended_at).getTime() > new Date(record.start_time).getTime()) {
        bits.push(t('booking.endedAt', { time: dayAndTime(new Date(record.ended_at)) }));
    }
    if (record.outcome) {
        bits.push(t('complete.recorded', { outcome: t(`complete.${record.outcome}`) }));
        if (record.material_grams) {
            bits.push(t('complete.usedGrams', { grams: record.material_grams.toFixed(0) }));
        }
    }
    if (bits.length === 0) return null;

    const line = el('div', { class: 'booking-card-facts',
                             ...stampAttrs(record.started_at), text: bits.join(' · ') });
    // The photo is a link rather than a thumbnail: the card already
    // carries the plate preview, and two pictures side by side stop
    // saying different things.
    if (record.photo_name) {
        line.append(' ', el('button', {
            type: 'button',
            class: 'link-button',
            onclick: () => showLightbox(`/api/reservations/${record.id}/photo`, record.photo_name),
        }, t('complete.viewPhoto')));
    }
    return line;
}

// When the call on this booking was made — under the booking on the
// student page, under the dropdown that made it on the admin card.
//
// `status_changed_at` (migration 0023) is stamped by every write that
// moves the status, so on these two it is the decision itself. Only
// these two: `voided`, `cancelled` and `released` already say when they
// stopped holding the machine, and a `pending` row's stamp is only when
// it was asked for, which both pages say separately.
//
// Two rows where the stamp is a creation rather than a decision, and
// both are honest enough to draw: an auto-approved booking, which really
// was approved the moment it was made, and a row from before 0023, whose
// backfill fell through to `created_at`.
//
// One function for both pages, because "approved at" appearing on one of
// them with a different rule behind it is exactly the drift that makes
// two readers of the same row disagree.
const DECISION_KEY = { approved: 'record.approvedAt', denied: 'record.deniedAt' };

function decisionLine(record, cls) {
    const key = DECISION_KEY[record.status];
    if (!key || !record.status_changed_at) return null;
    return el('div', { class: cls, ...stampAttrs(record.status_changed_at),
                       text: t(key, { when: dayAndTime(new Date(record.status_changed_at)) }) });
}

// Whoever made the booking, as a person. Same fallback order as
// everywhere else: name, then address, then — only because an old row
// may carry neither — the stored id.
function bookerName(record) {
    return record.user_display || record.user_email || record.user;
}

// The people this slot has been shared with.
//
// Drawn on every booking, not only your own: the schedule is about who
// has which machine, and somebody who was added to a slot has it too.
// Only the owner (or an admin) gets the × next to a name; a member gets
// one next to their own, because leaving a booking should not require
// finding the person who added you.
function memberChips(record) {
    const members = record.members || [];
    if (members.length === 0) return null;

    const mayRemoveAny = record.is_owner || isAdmin();
    const myEmail = (window.me && window.me.email || '').toLowerCase();

    return el('div', { class: 'booking-members' },
        el('span', { class: 'booking-members-label', text: t('reserve.sharedWith') }),
        ...members.map((m) => {
            const mine = myEmail !== '' && m.email === myEmail;
            const removable = mayRemoveAny || mine;
            // The address is the entry; a name means the directory has
            // seen them. Somebody it has not seen is still a real member
            // — they get the controls the moment they open the page — so
            // the chip says who they are, not what is missing.
            return el('span', {
                class: `member-chip${m.display_name ? '' : ' member-chip--unknown'}`,
                title: m.display_name ? `${m.display_name} (${m.email})` : m.email,
            },
                el('span', { text: m.display_name || m.email }),
                removable
                    ? el('button', {
                        type: 'button',
                        class: 'member-chip-remove',
                        'aria-label': t('reserve.memberRemove', { email: m.email }),
                        onclick: () => (mine && !mayRemoveAny
                            ? leaveBooking(record, m.email)
                            : removeMember(record, m.email)),
                    }, '×')
                    : null,
            );
        }),
    );
}

// The row of buttons, and whichever panel is open under it.
//
// Two rows, and the split is deliberate. The first is what you can do to
// the *booking* — give it back, ask for more time, share it — and it
// belongs to the person who made it. The second is what you do at the
// *machine*: start the slot (requirements 1.2), say how it went (1.3),
// say that something went wrong (1.4). Those are for everybody on the
// booking, because a slot shared with a labmate is one job with two
// people at it.
//
// **Check-in turns Cancel into Register completion, in the same place.**
// The two end the same booking and do the same two things to the machine
// (stop whatever is printing, switch the mains off once it is cool); what
// separates them is only which side of the check-in you are on. Before
// it, a cancel is the whole story — nothing happened, give the slot back.
// After it, the slot *did* happen and §1.3 wants a record of it, so
// cancelling would be a way of skipping the report while keeping every
// effect of filing one. So `cancelBooking` is offered only while
// `started_at` is null, and the completion button takes its seat in the
// booking row rather than sitting a row below it — the press that ends
// the booking stays in one place, next to Extend and Share.
function bookingActions(record) {
    if (['denied', 'voided', 'cancelled', 'released'].includes(record.status)) return [];

    const now = Date.now();
    const over = new Date(record.end_time).getTime() <= now;
    const state = cardUi(record.id);
    // Closed out by its own holder, or closed by the clock. The card
    // stays so the report can be filed or corrected, and nothing else on
    // it applies any more: there is nothing to cancel, extend or share
    // about a slot whose machine has been given back and switched off.
    //
    // `out_of_time` is here for the same reason the server keeps it in
    // `REPORTABLE_CLOSED` — that slot was used, and §1.3 wants to know
    // how it went even though a timer is what ended it.
    const done = ['completed', 'out_of_time'].includes(record.status);

    // --- managing the booking ----------------------------------------
    // Nothing here once the slot is over: the card is only still on
    // screen so its completion can be filled in.
    const attended = !!record.started_at;
    // An approved slot that has actually begun. It used to open
    // `checkin_lead_minutes` early, so that somebody who walked over at
    // 13:58 for a 14:00 booking could start it. That setting is gone:
    // check-in now switches the machine's mains power on, and a Bambu
    // homes as it powers up — a printer brought up before its slot does
    // that under whatever the *previous* booking left on the plate.
    // `check_in` in `routes/reservations.rs` refuses the same moment.
    //
    // `completed` counts as live here and nowhere else: its card is
    // still on screen so the report can be corrected, which is a press
    // of the same button.
    const live = (record.status === 'approved' || done)
        && new Date(record.start_time).getTime() <= now;
    // Completion follows attendance (§1.2 before §1.3), and the server
    // refuses it otherwise. A report on a slot nobody started is a
    // report about nothing — and it is the thing that switches the
    // machine off, so it must not be reachable for a machine this
    // system was never told anybody went to.
    //
    // Built once and placed once: in the booking row where Cancel would
    // be while that row is drawn, in the at-the-machine row otherwise (a
    // slot that has run out, or one already reported on, has no booking
    // row left).
    // And a day after the slot ends, the report is closed for editing.
    const completeButton = () => el('button', {
        type: 'button',
        class: `control-btn control-btn--secondary${state.open === 'complete' ? ' is-open' : ''}`,
        onclick: () => toggleCard(record.id, 'complete'),
    }, record.completed_at ? t('complete.update') : t('complete.action'));
    //
    // Only where that row exists: a slot that has run out and one already
    // reported on draw no booking row at all, and a button placed in a row
    // nobody builds is a button nobody can press.
    const bookingRow = !over && !done
        && (record.is_owner || isAdmin() || record.is_member);
    const completeInManage = live && attended && bookingRow;
    const reportOpen = reportWindowOpen(record);

    const manage = [];
    // AWS e-mail is off, so the workshop knows of this booking only from
    // the student's own e-mail. The site saw the button pressed, not the
    // message sent — so it can be sent again from here.
    if (bookingRow && record.is_owner && mailConfirmRequired()
        && ['pending', 'approved'].includes(record.status)) {
        manage.push(el('div', { class: 'booking-mail-row' },
            el('small', { class: 'form-hint',
                          text: t('reserve.mailResendHint', { address: workshopAddress() }) }),
            el('a', {
                href: bookingComposeUrl(record),
                target: '_blank',
                rel: 'noopener',
                class: 'control-btn control-btn--secondary mail-send-btn',
            }, t('reserve.mailResend')),
        ));
    }
    if (bookingRow && (record.is_owner || isAdmin())) {
        manage.push(el('div', { class: 'booking-actions' },
            el('button', {
                type: 'button',
                class: `control-btn control-btn--secondary${state.open === 'extend' ? ' is-open' : ''}`,
                onclick: () => toggleCard(record.id, 'extend'),
            }, t('reserve.actionExtend')),
            el('button', {
                type: 'button',
                class: `control-btn control-btn--secondary${state.open === 'share' ? ' is-open' : ''}`,
                onclick: () => toggleCard(record.id, 'share'),
            }, t('reserve.actionShare')),
            // Cancel until check-in, completion after it — one seat.
            // The two are asked separately rather than as one ternary:
            // `cancelClosedByCheckin` is the server's rule and decides
            // whether Cancel may be drawn at all, and `completeInManage
            // && reportOpen` decides whether the completion can take the
            // seat. Folded together, a case where neither holds drew
            // Cancel on a booking the server would refuse to cancel.
            completeInManage && reportOpen
                ? completeButton()
                : (cancelClosedByCheckin(record) ? null : el('button', {
                    type: 'button',
                    class: 'control-btn control-btn--danger',
                    onclick: () => cancelBooking(record),
                }, t('reserve.actionCancel'))),
        ));
        if (state.open === 'extend') manage.push(extendPanel(record));
        if (state.open === 'share') manage.push(sharePanel(record));
    } else if (bookingRow) {
        // A member's one action on the booking itself. Everything else
        // they can do is on the machine.
        manage.push(el('div', { class: 'booking-actions' },
            el('button', {
                type: 'button',
                class: 'control-btn control-btn--secondary',
                onclick: () => leaveBooking(record, (window.me && window.me.email) || ''),
            }, t('reserve.actionLeave')),
            completeInManage && reportOpen ? completeButton() : null,
        ));
    }

    // --- at the machine ----------------------------------------------
    if (!live) return manage;

    const life = [releaseCountdown(record)];
    const machineRow = [];
    if (!attended && !over && !done) {
        machineRow.push(el('button', {
            type: 'button',
            class: 'control-btn',
            title: t('checkin.title'),
            onclick: () => checkIn(record),
        }, t('checkin.action')));
    }
    // Nowhere to put the completion button above: no booking row is
    // drawn for a slot that has run out or one already reported on.
    if (attended && !completeInManage && reportOpen) machineRow.push(completeButton());
    if (machineRow.length) life.push(el('div', { class: 'booking-actions' }, ...machineRow));
    // A missing button explains itself, rather than leaving somebody
    // hunting for the one the instructions told them to press.
    if (!attended && !done) {
        life.push(el('small', { class: 'form-hint', text: t('complete.needCheckin') }));
    }
    // The one thing a swept-closed booking has to say. The status word
    // on it — "completed", or "out of time" — reads like the booking is
    // finished with, and for every other closed status it is; here the
    // record §1.3 asks for has not been written, and nothing else on the
    // site is ever going to mention it. Drawn above the panel so it is
    // the reason the button below it is there.
    if (reportOwed(record)) {
        life.push(el('small', {
            class: 'form-hint form-hint--warn',
            text: t(record.status === 'out_of_time'
                ? 'complete.owedStopped' : 'complete.owed'),
        }));
    }
    if (state.open === 'complete' && reportOpen) life.push(completePanel(record));
    // A missing button that used to be there explains itself, or the
    // student reads the card as broken rather than as closed.
    if (attended && !reportOpen) {
        life.push(el('small', { class: 'form-hint', text: t('complete.windowClosed') }));
    }

    return [...manage, ...life];
}

// --- the release countdown (the two automatic releases) ---------------

// How long this booking has before the system takes it back, and the
// button that puts that back to the top.
//
// Two rules can be counting: `auto_release_unused` before check-in and
// `auto_release_idle` after it, each with its own number. Whichever
// applies is right for a booking nobody turned up for and wrong for one
// where the person is standing at the machine slicing a plate. Until
// this existed the only sign of either was the booking disappearing,
// which is the worst moment to learn a rule.
//
// `release_at` is computed by the server (`AppState::idle_release_at`),
// not here, because two of the three instants it depends on live in that
// process: when it started, and when each machine last changed state.
// The browser only counts down to the answer, and the server sends it
// only while something really is counting — not on a machine that is
// printing, not on a booking that has not started, not when the feature
// is off.
function releaseCountdown(record) {
    if (!record.release_at) return null;
    const at = new Date(record.release_at).getTime();
    if (!Number.isFinite(at)) return null;

    const line = el('div', { class: 'booking-release' },
        el('span', {
            class: 'booking-release-text',
            // The ticker below finds it by this attribute and rewrites
            // the text every second, so a repaint of the panel is not
            // needed to keep a clock honest.
            'data-release-at': String(at),
            ...stampAttrs(record.release_at),
            text: releaseText(at),
        }),
        el('button', {
            type: 'button',
            class: 'link-button',
            title: t('release.resetTitle'),
            onclick: () => resetRelease(record),
        }, t('release.reset')),
    );
    return line;
}

function releaseText(at) {
    const left = Math.max(0, at - Date.now());
    // Under a minute it counts seconds, because "0 minutes" reads as a
    // rounding error rather than as urgency.
    const total = Math.round(left / 1000);
    const shown = total >= 60
        ? humanMinutes(Math.ceil(total / 60))
        : t('release.seconds', { seconds: total });
    return t('release.in', { time: shown });
}

// One ticker for the page rather than one per card: the panel is rebuilt
// every thirty seconds and a timer per card would leak one per rebuild.
setInterval(() => {
    document.querySelectorAll('[data-release-at]').forEach((node) => {
        node.textContent = releaseText(Number(node.dataset.releaseAt));
    });
}, 1000);

async function resetRelease(record) {
    try {
        const response = await fetch(
            `/api/reservations/${encodeURIComponent(record.id)}/idle-reset`,
            { method: 'POST' });
        if (!response.ok) {
            showToast(t('release.resetFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(t('release.resetDone'), 'ok');
        await loadReservations();
    } catch (err) {
        console.error('Network error resetting the release countdown:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- checking in at the machine (requirements 1.2) --------------------

// The "I am at the printer" button on the booking's own card, pressed at
// the machine.
// It records attendance and switches the mains on; the server confirms
// it against the signed identity.
//
// What it does now carry is **mains power**. A machine on a smart plug
// is switched on by arriving at it, because a student has no mains
// switch of their own — the toggle in the status heading is drawn for
// administrators alone and `POST /api/plugs/{id}/power` refuses everyone
// else. So the question the operator's switch asks gets asked here
// instead, in the same words and with the same tick-box: a Bambu homes
// as it powers up, the toolhead sweeps the bed, and only somebody
// standing in the room knows whether the plate is clear.
//
// The dialog is skipped when the plug already reports itself on, because
// nothing is going to home and a plate-clear warning for an act that is
// not happening is noise. The server skips the switch in that case too.
async function checkIn(record) {
    const printer = printerLabel(record.printer_id);
    const plug = typeof plugFor === 'function' ? plugFor(record.printer_id) : null;
    if (plug && plug.on !== true) {
        const ok = await confirmDialog({
            title: t('checkin.powerOnTitle', { printer }),
            body: t('checkin.powerOnBody', { printer }),
            warning: t('plugs.onWarning'),
            acknowledge: t('plugs.onAck'),
            confirmLabel: t('checkin.powerOnAction'),
            kind: 'accent',
        });
        if (!ok) return;
    }

    try {
        const response = await fetch(`/api/reservations/${record.id}/checkin`, { method: 'POST' });
        if (!response.ok) {
            showToast(t('checkin.failed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        const result = await response.json().catch(() => ({}));
        showToast(
            result.first === false && result.started_at
                ? t('checkin.already', { time: clockTime(new Date(result.started_at)) })
                : (result.powered_on === true
                    ? t('checkin.donePowered', { printer })
                    : t('checkin.done')),
            'ok',
        );
        // Attendance is recorded whatever the plug did, so a plug that
        // refused is its own message rather than a failed check-in.
        if (result.powered_on === false) {
            showToast(t('checkin.powerFailed', {
                printer,
                reason: result.power_error || t('plugs.unreachable'),
            }), 'error');
        }
        await loadReservations();
    } catch (err) {
        console.error('Network error checking in:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- saying how it went (requirements 1.3) ----------------------------

const OUTCOMES = ['success', 'failed', 'partial'];

// The slicer's predicted weight for the plate this booking is for.
//
// The reservation row carries `file_id` and `plate` but not the weight:
// that is on the file, parsed out of the 3MF at upload and served with
// the library. On this page the library is the caller's *own* files,
// which is enough, because `completePanel` is only ever drawn on your
// own card — the same reasoning that has the admin record card read the
// ledger's whole-spool listing instead. A file that has since been
// deleted, or a booking made with no file at all, simply has no
// estimate and the box carries no placeholder.
function plateEstimateGrams(record) {
    if (!record.file_id || !window.fileLibrary) return null;
    const file = (window.fileLibrary.files || []).find((f) => f.id === record.file_id);
    if (!file) return null;
    const plate = (file.plates || []).find((p) => p.index === (record.plate || 1));
    if (!plate || !plate.weight_grams) return null;
    // The input steps in tenths and the dialog quotes the same number to
    // one decimal, so the two say the same thing about one plate.
    return Math.round(plate.weight_grams * 10) / 10;
}

// A completion form opened before the library had loaded. One flag
// rather than a repaint on every `fileLibraryChanged`, which also fires
// on an upload and would throw away a half-typed report.
let completionAwaitsLibrary = false;

function completePanel(record) {
    const state = cardUi(record.id);
    // Pre-filled from what is already on the row, so "update the report"
    // is an edit rather than a re-typing.
    if (state.outcome === '') state.outcome = record.outcome || '';
    if (state.grams === '' && record.material_grams) {
        state.grams = String(record.material_grams);
    }
    if (state.notes === '' && record.completion_notes) state.notes = record.completion_notes;

    // The library is loaded by the print controls and the booking
    // dialog, neither of which a student filing a report has
    // necessarily opened.
    if (typeof loadFileLibrary === 'function'
        && window.fileLibrary && !window.fileLibrary.loaded) {
        completionAwaitsLibrary = true;
        loadFileLibrary();
    }

    // The slicer's guess, as the empty box's placeholder rather than as
    // a value: §1.3 asks what was used, and a number the page filled in
    // would be filed as an answer nobody gave. Grey, so it is a
    // reminder of what the plate was predicted to weigh and disappears
    // the moment somebody types.
    const estimate = plateEstimateGrams(record);

    const chosen = () => state.outcome;
    const outcomeRow = el('div', { class: 'outcome-picker' }, ...OUTCOMES.map((name) =>
        el('button', {
            type: 'button',
            class: `outcome-btn outcome-btn--${name}${chosen() === name ? ' outcome-btn--selected' : ''}`,
            'aria-pressed': String(chosen() === name),
            onclick: () => { state.outcome = name; renderReservationsPanel(); },
        }, t(`complete.${name}`))));

    const grams = el('input', {
        type: 'number', min: '0', step: '0.1', class: 'compact-input',
        value: state.grams,
        ...(estimate !== null ? { placeholder: String(estimate) } : {}),
        oninput: (e) => { state.grams = e.target.value; },
    });

    const notes = el('textarea', {
        class: 'compact-textarea', rows: '2',
        placeholder: t('complete.notesPlaceholder'),
        oninput: (e) => { state.notes = e.target.value; },
    });
    notes.value = state.notes;

    // The File is kept on the card's state rather than read out of the
    // input, because the panel is rebuilt every thirty seconds and a
    // file input cannot be re-populated from script.
    const photo = el('input', {
        type: 'file',
        accept: 'image/*',
        class: 'compact-file',
        onchange: (e) => {
            state.photo = e.target.files[0] || null;
            renderReservationsPanel();
        },
    });

    return el('div', { class: 'booking-panel' },
        el('h5', { class: 'booking-panel-heading', text: t('complete.heading') }),
        el('label', { class: 'form-label', text: t('complete.outcome') }),
        outcomeRow,
        el('label', { class: 'form-label', text: t('complete.grams') },
            el('span', { class: 'reserve-unit', text: ` (${t('complete.gramsUnit')})` })),
        grams,
        el('small', { class: 'form-hint', text: t('complete.gramsHint') }),
        el('label', { class: 'form-label', text: t('complete.notes') }),
        notes,
        el('label', { class: 'form-label', text: t('complete.photo') }),
        photo,
        el('small', { class: 'form-hint',
                      text: state.photo
                          ? state.photo.name
                          : t('complete.photoHint', { mb: bookingSettings().photo_max_mb }) }),
        el('div', { class: 'booking-panel-actions' },
            el('button', {
                type: 'button', class: 'approve',
                onclick: () => submitCompletion(record),
            }, t('complete.submit')),
        ),
    );
}

// Registering a completion is somebody finishing with the machine, and
// it does what cancelling does: it stops a print still running under the
// booking, and it switches the machine off.
//
// It used to *refuse* on the four readings a power-off is refused on —
// printing, a file crossing to the card, a hot nozzle, a machine that
// cannot be read. That was backwards from where the person is standing.
// They have finished; a hotend at 210 °C is the normal state two minutes
// after a print; and what was being refused was not the switch but the
// report §1.3 asks for. So there is one question now and it always has a
// yes in it: the server records the report, stops the print, and either
// cuts mains there and then or queues it for the moment the machine is
// safe (`drain_power_offs` in `main.rs`, which holds on a printer that is
// not answering rather than cutting power to it).
//
// The dialog's job is therefore to say what is about to happen, not to
// say no. Four sentences, assembled from what is actually true right
// now, and the tidy-up line under all of them — because the part that
// needs a person is the plate, not the switch.
async function completionPowerConsent(record) {
    const printer = printerLabel(record.printer_id);
    const plug = typeof plugFor === 'function' ? plugFor(record.printer_id) : null;
    // The switch is only part of this while the booking still holds the
    // machine — `holds_machine_now` in routes/reservations.rs, which is
    // what the server gates the power-off on. A report filed on an old
    // booking is a record and nothing else, so the dialog must not
    // promise a machine will go off when nothing is going to touch it.
    // The slot itself, at both ends: `holds_machine_now` in
    // routes/reservations.rs, which lost its grace when control did.
    const now = Date.now();
    const holds = new Date(record.start_time).getTime() <= now
        && new Date(record.end_time).getTime() > now;
    const live = holds && !!(plug && plug.on === true);
    // The same test cancelling uses, and the server re-runs it:
    // `cancel_stops_print` is the authority.
    const stopping = cancelWillStopPrint(record);

    // Nothing to warn about: no plug to switch and no print to end. The
    // report is just a report, and a dialog in front of it would be one
    // more press for nothing.
    if (!live && !stopping) return true;

    const lines = [t('complete.finishBody', { printer })];
    if (stopping) lines.push(t('complete.finishStops', { printer }));
    if (live) {
        const block = typeof powerOffBlock === 'function'
            ? powerOffBlock(record.printer_id) : null;
        if (!block) {
            lines.push(t('complete.finishPowerNow', { printer }));
        } else if (block.code === 'unverifiable') {
            // The one case worth its own sentence. A printer that is not
            // answering has almost always been switched off at its own
            // rocker, and the site cannot switch off what it cannot
            // read — so the power-off waits, possibly for ever. Saying
            // so is what stops the habit forming.
            lines.push(t('complete.finishPowerHeld', { printer }));
        } else {
            lines.push(t('complete.finishPowerLater', { printer }));
        }
    }

    return confirmDialog({
        title: live ? t('complete.powerOffTitle', { printer })
                    : t('complete.finishTitle', { printer }),
        // `.confirm-text` is `white-space: pre-line`, so these stack as
        // sentences rather than running together.
        body: lines.join('\n'),
        warning: t('complete.powerOffTidy'),
        confirmLabel: live ? t('complete.powerOffAction') : t('complete.finishAction'),
        kind: 'danger',
    });
}

async function submitCompletion(record) {
    const state = cardUi(record.id);
    if (!OUTCOMES.includes(state.outcome)) {
        showToast(t('complete.needOutcome'), 'error');
        return;
    }
    if (state.grams !== '' && !Number.isFinite(Number(state.grams))) {
        showToast(t('complete.badGrams'), 'error');
        return;
    }
    if (!await completionPowerConsent(record)) return;

    const form = new FormData();
    form.append('outcome', state.outcome);
    if (state.grams !== '') form.append('material_grams', state.grams);
    if (state.notes.trim() !== '') form.append('notes', state.notes.trim());
    if (state.photo) form.append('photo', state.photo, state.photo.name);

    try {
        const response = await fetch(`/api/reservations/${record.id}/complete`, {
            method: 'POST',
            body: form,   // no Content-Type: the browser sets the boundary
        });
        if (!response.ok) {
            showToast(t('complete.saveFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        const result = await response.json().catch(() => ({}));
        const printer = printerLabel(record.printer_id);
        // Three different things happened, and the toast says which:
        // the machine went off, it is going off when it can, or there
        // was no machine to switch.
        showToast(result.powered_off === true
            ? t('complete.savedPowered', { printer })
            : (result.powering_off === true
                ? t('complete.savedPoweringOff', { printer })
                : t('complete.saved')), 'ok');
        // The print, separately: somebody told their print was stopped
        // who then finds it running is worse off than one told to walk
        // over — the same reasoning cancelling uses.
        if (result.stopped === true) showToast(t('complete.stoppedPrint', { printer }), 'ok');
        state.open = null;
        state.photo = null;
        await loadReservations();
    } catch (err) {
        console.error('Network error recording a completion:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- saying something went wrong (requirements 1.4) -------------------
//
// A dialog, and not tied to a reservation at all.
//
// It used to be a panel that unfolded inside a booking card, which meant
// the only way to report a fault was to hold a live booking on the
// machine — the case the server never required (`routes/incidents.rs`:
// "a student who walks past a printer with filament spilling out of it
// should be able to say so"). A machine that fails at 09:00 then stays
// broken until whoever booked it at 14:00 arrives.
//
// So: one dialog, one way in — the button in the reservations panel
// heading — and a printer chosen from the whole fleet. A fault is a
// thing about a machine; a booking is a thing about time on it. The
// report never carries a `reservation_id` from this page, no booking
// card offers to file one, and no booking card lists them: a report
// drawn twice under two headings (once on the booking, once under "your
// fault reports") is the same sentence read twice. The column stays
// nullable server-side for the day this grows a field saying which
// bookings a fault affected — that is a choice somebody makes, not one
// the button they pressed makes for them.
//
// A dialog rather than a card panel for the same reason booking is one:
// the panel around it redraws on a poll, and a form that is rebuilt
// under a person's hands loses what they typed and the focus with it.

const INCIDENT_KINDS = ['print_failure', 'filament_runout', 'printer_error', 'other'];

let problemDialog = null;
let problemFields = null;

// `printerId` only pre-selects the machine — whoever opens this may
// pick any of them, including one they have never booked.
function openProblemDialog(printerId = null) {
    buildProblemDialog();

    fillProblemPrinterOptions(printerId || window.selectedPrinterId || '');

    problemFields.kind.value = 'print_failure';
    problemFields.note.value = '';

    problemDialog.showModal();
}

function buildProblemDialog() {
    if (problemDialog) return;

    const printer = el('select', { id: 'problem-printer' });
    const kind = el('select', { id: 'problem-kind' },
        ...INCIDENT_KINDS.map((name) => el('option', {
            value: name,
            text: t(`incident.kind.${name}`),
        })));
    const note = el('textarea', {
        id: 'problem-note',
        rows: '3',
        placeholder: t('incident.notePlaceholder'),
    });
    const form = el('form', { class: 'reserve-form', onsubmit: submitProblem },
        el('div', { class: 'reserve-head' },
            el('h3', { class: 'panel-heading', text: t('incident.dialogHeading') }),
            el('button', {
                type: 'button',
                class: 'reserve-close',
                'aria-label': t('reserve.cancel'),
                onclick: () => problemDialog.close(),
            }, '×'),
        ),
        el('div', { class: 'reserve-body' },
            el('p', { class: 'form-hint', text: t('incident.blurb') }),
            el('div', { class: 'form-group' },
                el('label', { for: 'problem-printer', text: t('reserve.printer') }),
                printer,
            ),
            el('div', { class: 'form-group' },
                el('label', { for: 'problem-kind', text: t('incident.kind') }),
                kind,
            ),
            el('div', { class: 'form-group' },
                el('label', { for: 'problem-note', text: t('incident.note') }),
                note,
            ),
        ),
        el('div', { class: 'reserve-actions' },
            el('button', {
                type: 'button',
                class: 'control-btn control-btn--secondary',
                onclick: () => problemDialog.close(),
            }, t('reserve.cancel')),
            el('button', { type: 'submit', class: 'approve' }, t('incident.submit')),
        ),
    );

    problemDialog = el('dialog', { class: 'reserve-dialog' }, form);
    document.body.appendChild(problemDialog);
    problemFields = { printer, kind, note };
}

// Every machine, including the ones nobody may book right now: a printer
// out of service or already reporting a fault is exactly the one
// somebody has something more to say about.
function fillProblemPrinterOptions(selectedId) {
    const select = problemFields.printer;
    select.replaceChildren(
        el('option', { value: '', text: t('reserve.pickPrinter') }),
        ...(window.printers || []).map((p) => el('option', { value: p.id, text: p.label })),
    );
    select.value = (window.printers || []).some((p) => p.id === selectedId) ? selectedId : '';
}

async function submitProblem(event) {
    event.preventDefault();

    const printerId = problemFields.printer.value;
    const kind = problemFields.kind.value;
    const note = problemFields.note.value.trim();

    if (!printerId) {
        showToast(t('incident.needPrinter'), 'error');
        return;
    }
    if (kind === 'other' && note === '') {
        showToast(t('incident.needNote'), 'error');
        return;
    }
    try {
        const response = await fetch('/api/incidents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                printer_id: printerId,
                kind,
                note,
            }),
        });
        if (!response.ok) {
            showToast(t('incident.sendFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(t('incident.sent'), 'ok');
        problemDialog.close();
        // Three readers of the same fact. The map shows a badge per
        // machine with open reports; "your fault reports" below is where
        // the person who just pressed this looks for it afterwards; and
        // the admin queue is the same list from the other side.
        if (typeof loadPrinters === 'function') loadPrinters();
        await loadMyReports();
        document.dispatchEvent(new CustomEvent('incidentsChanged'));
    } catch (err) {
        console.error('Network error reporting a problem:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- extending -------------------------------------------------------

// Asking for more time. Whether that is a request or a fait accompli is
// `auto_approve`, exactly as it is for a new booking — so the button and
// the note under it say which before it is pressed, rather than the
// toast afterwards being the first anyone hears of it.
function extendPanel(record) {
    const state = cardUi(record.id);
    const settings = bookingSettings();
    const step = Math.max(1, settings.round_to_minutes);
    if (state.minutes === '') state.minutes = String(step * 2);

    const preview = el('small', { class: 'form-hint' });
    const input = el('input', {
        type: 'number',
        class: 'booking-minutes',
        min: String(step),
        step: String(step),
        value: state.minutes,
        'aria-label': t('reserve.extendUnit'),
        oninput: (e) => {
            state.minutes = e.target.value;
            paintPreview();
        },
    });

    function paintPreview() {
        const minutes = Number(state.minutes);
        if (!Number.isFinite(minutes) || minutes <= 0) {
            preview.textContent = '';
            return;
        }
        const to = new Date(new Date(record.end_time).getTime() + minutes * 60000);
        preview.textContent = t('reserve.extendPreview', { to: dayAndTime(to) });
        preview.setAttribute('data-ts', to.toISOString());
        preview.removeAttribute('title');
        preview.removeAttribute('data-ts-title');
        stampTitles(preview);
    }
    paintPreview();

    // `auto_approve` also decides for an administrator, but they are
    // never queued behind themselves — the server grants theirs outright,
    // so the button says so.
    const immediate = settings.auto_approve || isAdmin() || record.status === 'pending';

    return el('div', { class: 'booking-panel' },
        el('strong', { class: 'booking-panel-heading', text: t('reserve.extendHeading') }),
        el('div', { class: 'booking-panel-row' },
            input,
            el('span', { class: 'reserve-unit', text: t('reserve.extendUnit') }),
            el('button', {
                type: 'button',
                class: 'approve',
                onclick: () => submitExtension(record, Number(state.minutes)),
            }, immediate ? t('reserve.extendApply') : t('reserve.extendAsk')),
        ),
        preview,
        el('small', {
            class: 'form-hint',
            text: immediate ? t('reserve.extendAutoNote') : t('reserve.extendQueuedNote'),
        }),
    );
}

async function submitExtension(record, minutes) {
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    try {
        const response = await fetch(`/api/reservations/${encodeURIComponent(record.id)}/extend`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ minutes: Math.round(minutes) }),
        });
        if (!response.ok) {
            showToast(t('reserve.extendFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        // The server says whether the time is already yours or waiting on
        // somebody — it knows the setting as it stands, which this page
        // may have read some minutes ago.
        const result = await response.json().catch(() => ({}));
        const until = dayAndTime(new Date(result.requested_end_time || result.end_time || record.end_time));
        showToast(result.granted
            ? t('reserve.extendGranted', { to: until })
            : t('reserve.extendRequested', { to: until }), 'ok');
        cardUi(record.id).open = null;
        cardUi(record.id).minutes = '';
        await loadReservations();
    } catch (err) {
        console.error('Network error extending a reservation:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- sharing ---------------------------------------------------------

// Handing the printer controls to somebody for the length of the slot.
//
// By e-mail address, because that is what one student knows about
// another — there is no directory here to search, and nobody knows
// anybody's Entra object id. The server records the address and stamps
// the object id behind it on that person's next sign-in; the share works
// in the meantime, which is why a "pending" chip is not a warning.
function sharePanel(record) {
    const state = cardUi(record.id);
    const settings = bookingSettings();
    const full = (record.members || []).length >= settings.max_members;

    const input = el('input', {
        type: 'email',
        class: 'booking-email',
        value: state.email,
        placeholder: t('reserve.sharePlaceholder'),
        'aria-label': t('reserve.shareHeading'),
        disabled: full ? 'disabled' : null,
        oninput: (e) => { state.email = e.target.value; },
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addMember(record); }
        },
    });

    // Who that address is, before the button is pressed. The address is
    // typed from memory and a typo used to produce a chip with the typo
    // on it and no way to tell — the share simply never reached anybody.
    const who = el('small', { class: 'form-hint', hidden: 'hidden' });
    watchPersonField(input, who);
    paintPersonHint(who, state.email);

    return el('div', { class: 'booking-panel' },
        el('strong', { class: 'booking-panel-heading', text: t('reserve.shareHeading') }),
        el('small', { class: 'form-hint', text: t('reserve.shareBlurb') }),
        el('div', { class: 'booking-panel-row' },
            input,
            el('button', {
                type: 'button',
                class: 'approve',
                disabled: full ? 'disabled' : null,
                onclick: () => addMember(record),
            }, t('reserve.shareAdd')),
        ),
        who,
        full
            ? el('small', { class: 'form-hint form-hint--warn',
                            text: t('reserve.shareFull', { count: settings.max_members }) })
            : null,
    );
}

async function addMember(record) {
    const state = cardUi(record.id);
    const email = state.email.trim();
    if (!email) return;
    try {
        const response = await fetch(`/api/reservations/${encodeURIComponent(record.id)}/members`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        if (!response.ok) {
            showToast(t('reserve.shareFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(t('reserve.shareAdded', { email }), 'ok');
        state.email = '';
        await loadReservations();
    } catch (err) {
        console.error('Network error sharing a reservation:', err);
        showToast(t('common.noServer'), 'error');
    }
}

function removeMember(record, email) {
    return dropMember(record, email, t('reserve.shareRemoved', { email }));
}

// A member taking themselves off. Worth a question — it takes the
// controls away the moment it saves, and there is no undo button on the
// card afterwards.
async function leaveBooking(record, email) {
    if (!email) return;
    const question = t('reserve.leaveConfirm', { printer: printerLabel(record.printer_id) });
    if (!await askConfirm(question, { kind: 'danger' })) return;
    return dropMember(record, email, t('reserve.left'));
}

async function dropMember(record, email, successMessage) {
    try {
        const response = await fetch(`/api/reservations/${encodeURIComponent(record.id)}/members`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        if (!response.ok) {
            showToast(t('reserve.shareRemoveFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(successMessage, 'ok');
        await loadReservations();
    } catch (err) {
        console.error('Network error updating reservation members:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// --- cancelling ------------------------------------------------------

// Has check-in already closed the door on cancelling?
//
// Cancel is the owner's word for "nothing happened here, take the slot
// back", and check-in is what makes that untrue: it switches the
// machine's mains on (§1.2), so from that moment the slot was used and
// ending it is the completion report's job — which does the same two
// things to the machine (stop what is printing, mains off once cool) and
// writes §1.3's record as well. A cancel afterwards would be the same
// ending with the paperwork skipped.
//
// `bookingActions` has drawn it this way for a while. **The rule now
// lives on the server too** — `cancel_is_closed_by_checkin` in
// `routes/reservations.rs` — because a page that stops drawing a button
// stops nothing for a caller with a token and a `curl`, or for an older
// tab that still has the button on it. This is the mirror, and the
// sentence the server refuses with says the same thing.
function cancelClosedByCheckin(record) {
    return !!record.started_at;
}

// Is ending this booking going to stop a print?
//
// Its one caller is now `completionPowerConsent()`: cancelling is
// offered only before check-in, where by construction there is no print,
// while a completion is filed on a machine somebody has been using. The
// name still matches the server's `cancel_stops_print`, which is the
// authority for both paths and is what keeps this a mirror pair.
//
// The same conditions the server applies in `stop_print_for`: an
// approved slot that still holds its machine, on a machine that is
// online and busy. Mirrored here for the same reason `mayControl()`
// mirrors `may_control` — so the question the person is asked matches
// what is about to happen, rather than warning about a print on every
// cancel or on none.
//
// "Still holds its machine" is the slot and nothing more —
// `holds_machine_now` in `routes/reservations.rs`, which lost its grace
// when the controls did. Cancel is refused past the end anyway; the
// completion form is accepted for a day afterwards, and this is what
// keeps a report filed on yesterday's booking from reaching the
// machine.
//
// It is read live at the moment of the press, not painted when the card
// was drawn: a card sits on screen for minutes and a machine can start
// or finish a job while it does.
function cancelWillStopPrint(record) {
    if (record.status !== 'approved') return false;
    const now = Date.now();
    if (new Date(record.start_time).getTime() > now) return false;
    if (new Date(record.end_time).getTime() <= now) return false;
    const frame = (window.fleetData || {})[record.printer_id];
    return !!(frame && frame.online === true && frame.busy === true);
}

// Giving the slot back. One question, and a short one.
//
// Cancel is now the *pre-check-in* half of ending a booking (see
// `bookingActions`): the moment somebody checks in, this button is
// replaced by *Register completion*. So the machine on the other side of
// this press is one nobody has switched on — nothing to stop, nothing to
// cool down, nothing to tidy — and the long warnings this dialog used to
// assemble (a print about to be ended, a plug about to go off, a plate to
// clear) described a situation it can no longer be in. What is left is
// the only thing still true: this is immediate and there is no undo.
//
// The server keeps its own stop-and-switch-off path (`stop_print_for`
// and the queued power-off in `cancel`) as a backstop for a booking
// cancelled through some other route; it is not what this dialog
// describes any more.
async function cancelBooking(record) {
    if (!await askConfirm(t('reserve.cancelConfirm'), { kind: 'danger' })) return;

    try {
        const response = await fetch(`/api/reservations/${encodeURIComponent(record.id)}`, {
            method: 'DELETE',
        });
        if (!response.ok) {
            showToast(t('reserve.cancelFailed', { reason: (await response.text()).trim() }), 'error');
            return;
        }
        showToast(t('reserve.cancelled'), 'ok');
        cardState.delete(record.id);
        await loadReservations();
    } catch (err) {
        console.error('Network error cancelling a reservation:', err);
        showToast(t('common.noServer'), 'error');
    }
}

// The picture of what this slot is for, if the file is still there. The
// reservation carries the plate number but not whether that plate had a
// preview in it, and the file may have aged out from under the booking
// (`ON DELETE SET NULL`) — so a miss is expected, and the image removes
// itself rather than leaving a broken-picture icon on the card.
function bookingThumb(record) {
    if (!record.file_id || !record.plate) return null;

    const src = `/api/files/${record.file_id}/plates/${record.plate}/thumbnail`;
    const caption = `${record.filename || ''} ${t('reserve.plateN', { index: record.plate })}`.trim();
    const button = el('button', {
        type: 'button',
        class: 'booking-card-thumb',
        title: t('files.previewTitle'),
        'aria-label': t('files.previewAria', { index: record.plate }),
        onclick: () => showLightbox(src, caption),
    }, el('img', {
        src,
        alt: '',
        loading: 'lazy',
        onerror: () => button.remove(),
    }));
    return button;
}

function badgeKindFor(record) {
    if (record.status === 'pending') return 'paused';
    if (record.status === 'denied') return 'error';
    if (['voided', 'cancelled', 'released'].includes(record.status)) return 'offline';
    // Not `finished`: the slot ended because the clock ran out, not
    // because somebody closed it out, and the card still wants its
    // completion filling in.
    if (record.status === 'out_of_time') return 'paused';
    // Finished, and finished well as far as the schedule is concerned:
    // somebody used their slot and closed it out.
    if (record.status === 'completed') return 'finished';
    const now = Date.now();
    const running = new Date(record.start_time).getTime() <= now
        && new Date(record.end_time).getTime() > now;
    return running ? 'printing' : 'finished';
}

function isAdmin() {
    return !!(window.me && window.me.is_admin);
}

// --- the booking e-mail, while AWS e-mail is off ---------------------
//
// Amazon SES is not yet approved, so `notifications.enabled` is off and
// the workshop hears about nothing. Until it is, a student's booking ends
// in Outlook on the web, composing to the workshop's mailbox
// (`notifications.workshop_address`, served as `workshop_address`) with
// the message already written, and **the booking is only made when that
// button is pressed**. The site can see the press, never the send — it
// is a nudge, not a control — so the card keeps a button to send it
// again. Administrators skip it: they *are* who the e-mail is for.
function mailConfirmRequired() {
    const s = window.reservationSettings;
    return !!(s && s.mail_confirm && s.workshop_address) && !isAdmin();
}

function workshopAddress() {
    return (window.reservationSettings && window.reservationSettings.workshop_address) || '';
}

// Always JST and always the same shape, whatever the page's language:
// the reader is the workshop's inbox, not the student's screen.
function mailStamp(iso) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
    return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

// Outlook on the web's compose page, filled in. **Not a `mailto:`**: a
// `mailto:` hands the choice of mail program to the browser, which on a
// student's laptop is a chooser of webmail sites and desktop apps (or a
// desktop app chosen for them) — and only the university's own Outlook
// sends from the KUAS address the workshop expects.
// `outlook.cloud.microsoft` is where Microsoft serves Outlook on the web
// now; `/mail/deeplink/compose` is its documented compose deeplink.
const OUTLOOK_COMPOSE = 'https://outlook.cloud.microsoft/mail/deeplink/compose';

// The address of one booking on this site. Opened by its owner it lands
// on their "My reservations" tab with the card shown; by an
// administrator, on the ledger card (`sendAdminsToTheirPage` carries the
// parameter across); by anybody else, on nothing. It is the record the
// e-mail points at, so an edited e-mail cannot change what was booked.
function bookingLink(id) {
    return `${window.location.origin}/?booking=${encodeURIComponent(id)}`;
}

// Outlook's compose page for one message. URLSearchParams writes a space
// as `+`, which some readers of the query show as a literal plus; %20 is
// read the same everywhere.
function composeUrl(to, subject, lines) {
    const query = new URLSearchParams({ to, subject, body: lines.join('\n') });
    return `${OUTLOOK_COMPOSE}?${query.toString().replace(/\+/g, '%20')}`;
}

const MAIL_STATUS = {
    approved: '承認済み / Approved',
    pending: '承認待ち / Pending',
    denied: '却下 / Not approved',
    voided: '取り消し / Voided',
};

// The block every one of these e-mails ends in: the link, which is the
// record, and the facts as they stood when it was written.
function bookingFactLines(record, status) {
    const source = record.filament_source === 'own'
        ? '持参フィラメント / Own filament'
        : record.filament_source === 'university'
            ? '大学のフィラメント / University’s filament'
            : (record.filament_source || '-');
    const file = record.filename
        ? `${record.filename}${record.plate ? ` (plate ${record.plate})` : ''}`
        : '-';
    return [
        '予約の正式な内容（このメールの記載より優先されます）:',
        'The booking as recorded (this link, not the text below, is authoritative):',
        bookingLink(record.id),
        '',
        '----------------------------------------',
        `プリンター / Printer: ${printerLabel(record.printer_id)}`,
        `日時 / When: ${mailStamp(record.start_time)} - ${mailStamp(record.end_time)} (JST)`,
        `目的 / Purpose: ${record.purpose || '-'}`,
        `フィラメント / Filament: ${source}`,
        `ファイル / File: ${file}`,
        `状態 / Status: ${MAIL_STATUS[status] || status}`,
        `予約番号 / Booking ID: ${record.id}`,
        '----------------------------------------',
    ];
}

// Bilingual, Japanese first, like every message the server sends —
// fixed text rather than `t()`, because the inbox reads both.
function bookingComposeUrl(record) {
    const who = record.user_display || (window.me && window.me.display_name) || '';
    const email = record.user_email || (window.me && window.me.email) || '';
    const subject = `3Dプリンター予約 / 3D printer booking: `
        + `${printerLabel(record.printer_id)} ${mailStamp(record.start_time)}`;
    return composeUrl(workshopAddress(), subject, [
        '機械工作室 御中',
        '',
        '3Dプリンターを予約しましたので、ご連絡いたします。',
        '',
        'To the Machine Workshop,',
        'I have booked a 3D printer. The details are below.',
        '',
        ...bookingFactLines(record, record.status === 'approved' ? 'approved' : 'pending'),
        '',
        who,
        email,
    ]);
}

// What an administrator's decision says to the person it was about, in
// the words the server's own templates use (`notify.rs`), for the days
// those cannot be sent. `kind` is one of STUDENT_NOTICE's keys.
const STUDENT_NOTICE = {
    approved: {
        subject: '予約が承認されました / Booking approved',
        status: 'approved',
        ja: ['3Dプリンターの予約が承認されました。',
             '開始時刻になったら、機体の前でサイトの予約カードの「プリンタの前にいます」を押してください。'],
        en: ['Your 3D printer booking has been approved.',
             'When your slot starts, press \u201cI am at the printer\u201d on your booking on the site, at the machine.'],
    },
    denied: {
        subject: '予約について / About your booking',
        status: 'denied',
        ja: ['3Dプリンターの予約が却下されました。',
             '別の時間帯で予約を取り直すことができます。'],
        en: ['Your 3D printer booking was not approved.',
             'You can book another slot at any time.'],
    },
    voided: {
        subject: '予約について / About your booking',
        status: 'voided',
        ja: ['3Dプリンターの予約が管理者により取り消されました。',
             '別の時間帯で予約を取り直すことができます。'],
        en: ['Your 3D printer booking has been cancelled by an administrator.',
             'You can book another slot at any time.'],
    },
    extensionGranted: {
        subject: '延長申請の結果 / Extension decision',
        status: 'approved',
        extended: true,
        ja: ['延長が許可されました。'],
        en: ['Your extension was granted.'],
    },
    extensionRefused: {
        subject: '延長申請の結果 / Extension decision',
        status: 'approved',
        ja: ['延長は許可されませんでした。',
             '時間内にプリントが終わらない場合は、機体の前で操作してください。'],
        en: ['Your extension was not granted.',
             'If the print will not finish in time, see to it at the machine.'],
    },
    bookedFor: {
        subject: '予約が登録されました / Booking made for you',
        status: 'approved',
        ja: ['管理者があなたの名前で3Dプリンターの予約を登録しました（承認済み）。',
             '開始時刻になったら、機体の前でサイトの予約カードの「プリンタの前にいます」を押してください。'],
        en: ['An administrator has booked a 3D printer in your name (approved).',
             'When the slot starts, press \u201cI am at the printer\u201d on the booking on the site, at the machine.'],
    },
};

function studentNoticeUrl(kind, record) {
    const notice = STUDENT_NOTICE[kind];
    // A granted extension is about the new end, which the facts below
    // should already show.
    const shown = notice.extended && record.requested_end_time
        ? { ...record, end_time: record.requested_end_time }
        : record;
    const who = record.user_display || record.user_email || '';
    return composeUrl(record.user_email,
        `3Dプリンター / 3D printer: ${notice.subject} `
            + `(${printerLabel(record.printer_id)} ${mailStamp(shown.start_time)})`,
        [
            `${who} 様`,
            '',
            ...notice.ja,
            '',
            `Dear ${who},`,
            ...notice.en,
            '',
            ...bookingFactLines(shown, notice.status),
            '',
            '機械工作室 / Machine Workshop',
        ]);
}

// Several bookings made in one person's name by the bulk dialog — the
// server's `reservations_booked_for`, for the days it cannot be sent.
function bulkNoticeUrl(to, body, rows) {
    const lines = rows.map((r) => `  ${printerLabel(r.printer_id)}  `
        + `${mailStamp(r.start_time)} - ${mailStamp(r.end_time)} (JST)`
        + (r.id ? `\n    ${bookingLink(r.id)}` : ''));
    return composeUrl(to,
        `3Dプリンター / 3D printer: 予約が登録されました / Bookings made for you (${rows.length})`,
        [
            `${to} 様`,
            '',
            `管理者があなたの名前で3Dプリンターの予約を${rows.length}件登録しました（いずれも承認済み）。`,
            '開始時刻になったら、機体の前でサイトの予約カードの「プリンタの前にいます」を押してください。',
            '',
            `An administrator has made ${rows.length} 3D printer booking(s) in your name (all approved).`,
            'When a slot starts, press \u201cI am at the printer\u201d on the booking on the site, at the machine.',
            '',
            '枠 / Slots（各リンクが正式な記録です / each link is the authoritative record）:',
            ...lines,
            '',
            `目的 / Purpose: ${body.purpose || '-'}`,
            '',
            '機械工作室 / Machine Workshop',
        ]);
}

// Whether AWS e-mail is off, for anybody — the role-free half of
// `mailConfirmRequired`. Read once if this page has not asked yet (the
// admin page loads the booking settings lazily).
async function awsMailOff() {
    if (!window.reservationSettings) await loadReservationSettings();
    const s = window.reservationSettings;
    return !!(s && s.mail_confirm && s.workshop_address);
}

// A new tab, opened **while the click is still being handled** — a
// window opened after the booking's round trip is a pop-up the browser
// blocks. It is pointed at Outlook once the booking exists, or closed if
// it does not. A function so `e2e.py` can replace it: a check must not
// open Outlook on the runner.
function openComposeWindow() {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    return tab;
}

// --- the booking dialog ----------------------------------------------
//
// Built once and reused. The parts that hold what the user typed —
// printer, student ID, start, duration — are created here and never
// replaced, so a repaint triggered by an upload finishing cannot reset
// a half-filled form or take the focus out of a field mid-keystroke.
// Only the file/plate region is repainted.

let dialog = null;
let fields = null;

// What the dialog is currently describing.
const draft = {
    fileId: null,
    plate: null,
    // True once the duration has been typed into. Until then it follows
    // the estimate; afterwards it is left alone, because the person has
    // said something about it and the form should not argue.
    durationTouched: false,
};

// `startAt` is an optional Date: the week view passes the time the
// reader clicked, so booking Thursday at 14:00 is one click and not a
// typed timestamp. Omitted, the dialog opens at the next quarter hour
// as it always has.
function openReserveDialog(printerId, startAt = null) {
    buildDialog();

    draft.fileId = null;
    draft.plate = null;
    draft.durationTouched = false;

    // Everything the dialog needs that it might not have yet. The
    // settings decide what "start now" says about approval, so the note
    // is repainted when they land rather than left reading whatever the
    // fallback says.
    loadReservationSettings().then(() => { paintFileRegion(); applyStartNow(); });
    if (typeof loadFileLibrary === 'function' && !window.fileLibrary.loaded) {
        loadFileLibrary();
    }

    fillPrinterOptions(printerId || window.selectedPrinterId || '');
    fillMaterialOptions();
    fillFilamentSourceOptions();
    paintPrinterNote();

    // A fresh booking starts with an empty purpose: it is the one field
    // that must not carry over from the last thing somebody printed.
    fields.purpose.value = '';

    // Cleared on every open, for the same reason the purpose is: the
    // last booking an administrator made for somebody else must not
    // quietly become the next one.
    fields.onBehalf.value = '';
    paintOnBehalf();

    const authoritative = window.me && window.me.identity_is_authoritative;
    fields.userGroup.hidden = !!authoritative;
    fields.user.required = !authoritative;
    if (!authoritative && fields.user.value === '') {
        fields.user.value = rememberedStudentId();
    }

    // Never a start in the past: the field's own `min` would refuse it
    // and a form that refuses what it opened with is worse than one
    // that opens at the next free quarter hour.
    fields.start.value = startAt && startAt.getTime() > Date.now()
        ? localInputValue(startAt)
        : defaultStartValue();
    // Off on every open. A booking that starts the moment it is made is
    // a deliberate answer, never one carried over from the last one —
    // the same reason the purpose and the filament source are cleared.
    fields.startNow.checked = false;
    enforceMinimumStart();
    applyStartNow();
    refreshDuration({ force: true });
    paintFileRegion();
    showBookingForm();

    dialog.showModal();
}

function showBookingForm() {
    fields.mailStep.hidden = true;
    fields.mailStep.replaceChildren();
    fields.form.hidden = false;
}

// "Your reservation is NOT made yet": the request is complete and
// checked, and nothing has been sent. Pressing the button is what books
// it; Outlook opens in a new tab on the server's answer, and the dialog
// stays to say where to look, because the site is left behind that tab.
function showMailStep(request) {
    const address = workshopAddress();
    let busy = false;
    const send = el('button', {
        type: 'button',
        class: 'control-btn approve mail-send-btn',
        onclick: async () => {
            if (busy) return;
            busy = true;
            send.disabled = true;
            // Now, inside the click, or the browser blocks it.
            const tab = openComposeWindow();
            try {
                const created = await postBooking(request);
                if (!created) {
                    if (tab) tab.close();
                    return;
                }
                await loadReservations();
                const record = (window.reservations || []).find((r) => r.id === created.id)
                    || {
                        id: created.id,
                        status: created.status,
                        printer_id: request.printer_id,
                        start_time: request.start_time || new Date().toISOString(),
                        end_time: new Date((request.start_time
                            ? new Date(request.start_time).getTime() : Date.now())
                            + request.duration_minutes * 60000).toISOString(),
                        purpose: request.purpose,
                        filament_source: request.filament_source,
                    };
                const url = bookingComposeUrl(record);
                if (tab) tab.location.href = url;
                showMailSent(record, url, !tab);
            } finally {
                busy = false;
                send.disabled = false;
            }
        },
    }, t('reserve.mailStepButton'));

    fields.mailStep.replaceChildren(
        mailStepHead(t('reserve.mailStepHeading')),
        el('div', { class: 'reserve-body' },
            el('p', { class: 'form-hint form-hint--warn mail-step-warn',
                      text: t('reserve.mailStepBody', { address }) }),
            send,
            outlookSendFigure(),
            el('small', { class: 'form-hint', text: t('reserve.mailStepNote') }),
        ),
        el('div', { class: 'reserve-actions' },
            el('button', {
                type: 'button',
                class: 'control-btn control-btn--secondary',
                onclick: showBookingForm,
            }, t('reserve.mailStepBack')),
        ),
    );
    fields.form.hidden = true;
    fields.mailStep.hidden = false;
    send.focus();
}

// The booking exists; the e-mail is in Outlook in another tab. This is
// what the reader finds when they come back — or, with the pop-up
// blocked, the one link that opens it (a real click, so never blocked).
function showMailSent(record, url, blocked) {
    showToast(t('booking.mailOpened', { printer: printerLabel(record.printer_id) }), 'ok');
    fields.mailStep.replaceChildren(...mailSentPane({
        heading: t('reserve.mailSentHeading'),
        text: t('reserve.mailSentBody'),
        blockedText: t('reserve.mailSentBlocked'),
        url,
        blocked,
        close: () => dialog.close(),
    }));
}

// A drawn tick, not the ✓ character: the Japanese font's glyph is a
// hairline next to the English one.
function doneCheck() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
    svg.appendChild(path);
    return el('div', { class: 'mail-done-check', 'aria-hidden': 'true' }, svg);
}

// The step after the press, for the student and the administrator alike.
//
// Outlook opened: the job here is done, so it reads as done. A check mark,
// one sentence, one large Close, and the way back in kept small at the
// foot, because a second big "open the e-mail" button made people think
// they had to send it twice. Outlook blocked: nothing opened, so the
// picture of what to press and the button that opens it are the point.
function mailSentPane({ heading, text, blockedText, url, blocked, close }) {
    const openLink = (label, className) => el('a', {
        href: url, target: '_blank', rel: 'noopener', class: className,
    }, label);
    const closeBtn = (className) => el('button', {
        type: 'button', class: className, onclick: close,
    }, t('reserve.mailDone'));

    if (blocked) {
        return [
            mailStepHead(heading, close),
            el('div', { class: 'reserve-body' },
                el('p', { class: 'form-hint form-hint--warn mail-step-warn', text: blockedText }),
                outlookSendFigure(),
                openLink(t('reserve.mailOpen'), 'control-btn approve mail-send-btn'),
            ),
            el('div', { class: 'reserve-actions' }, closeBtn('control-btn control-btn--secondary')),
        ];
    }
    return [
        mailStepHead(heading, close),
        el('div', { class: 'reserve-body mail-done' },
            doneCheck(),
            el('p', { class: 'mail-done-text', text }),
            closeBtn('control-btn approve mail-send-btn mail-done-close'),
            el('p', { class: 'mail-done-retry' },
                el('span', { text: t('mail.retryLead') }), ' ',
                openLink(t('mail.retry'), 'link-button mail-retry-link')),
        ),
    ];
}

// What to press once Outlook is open: the compose page with an arrow on
// Send, cropped from the manual's figure. Outlook in Japanese says 送信,
// so the picture follows the page's language (outlook-send-ja.png).
function outlookSendFigure() {
    const src = currentLanguage() === 'ja' ? 'img/outlook-send-ja.png' : 'img/outlook-send.png';
    return el('figure', { class: 'mail-howto' },
        el('img', { src, alt: t('mail.howto'), loading: 'lazy' }),
        el('figcaption', { text: t('mail.howto') }));
}

function mailStepHead(text, close = () => dialog.close()) {
    return el('div', { class: 'reserve-head' },
        el('h3', { class: 'panel-heading', text }),
        el('button', {
            type: 'button',
            class: 'reserve-close',
            'aria-label': t('reserve.cancel'),
            onclick: close,
        }, '×'),
    );
}

// The administrator's version of the student's e-mail step: an action
// that would have e-mailed somebody, while AWS e-mail is off, happens
// **only when this button is pressed**, and the press opens Outlook with
// that e-mail written. Its own dialog, because these come from cards and
// buttons all over the admin page, and one may be raised over the
// booking dialog (a booking made on somebody's behalf).
//
// `action()` does the thing and returns a value, or something falsy
// after saying why it failed; `url(value)` builds the compose page from
// it. Resolves true once the action is done, false if the dialog was
// closed first.
function mailGate({ to, who, button, action, url }) {
    return new Promise((resolve) => {
        let done = false;
        let busy = false;
        const gate = el('dialog', { class: 'reserve-dialog mail-gate' });
        const pane = el('div', { class: 'reserve-form reserve-mail-step' });
        gate.appendChild(pane);
        gate.addEventListener('close', () => {
            gate.remove();
            resolve(done);
        });
        const head = (text) => el('div', { class: 'reserve-head' },
            el('h3', { class: 'panel-heading', text }),
            el('button', {
                type: 'button', class: 'reserve-close', 'aria-label': t('reserve.cancel'),
                onclick: () => gate.close(),
            }, '×'));

        const send = el('button', {
            type: 'button',
            class: 'control-btn approve mail-send-btn',
            onclick: async () => {
                if (busy) return;
                busy = true;
                send.disabled = true;
                const tab = openComposeWindow();
                try {
                    const value = await action();
                    if (!value) {
                        if (tab) tab.close();
                        return;
                    }
                    done = true;
                    const link = url(value);
                    if (tab) tab.location.href = link;
                    sent(link, !tab);
                } finally {
                    busy = false;
                    send.disabled = false;
                }
            },
        }, button);

        const sent = (link, blocked) => {
            pane.replaceChildren(...mailSentPane({
                heading: t('mailGate.sentHeading'),
                text: t('mailGate.sentBody', { address: to }),
                blockedText: t('mailGate.sentBlocked', { address: to }),
                url: link,
                blocked,
                close: () => gate.close(),
            }));
        };

        pane.replaceChildren(
            head(t('mailGate.heading')),
            el('div', { class: 'reserve-body' },
                el('p', { class: 'form-hint form-hint--warn mail-step-warn',
                          text: t('mailGate.body', { who: who || to, address: to }) }),
                send,
                outlookSendFigure(),
                el('small', { class: 'form-hint', text: t('mailGate.note') }),
            ),
            el('div', { class: 'reserve-actions' },
                el('button', { type: 'button', class: 'control-btn control-btn--secondary',
                               onclick: () => gate.close() }, t('reserve.cancel'))),
        );
        document.body.appendChild(gate);
        gate.showModal();
        send.focus();
    });
}

// An administrator's decision about somebody's booking, gated as above
// when AWS e-mail is off. Straight through when it is on, when the
// booking has no address to write to, or when it is the administrator's
// own booking. `perform()` returns whether it worked.
async function decideWithMail(record, kind, perform) {
    const to = (record.user_email || '').trim();
    const self = ((window.me && window.me.email) || '').toLowerCase();
    if (!(await awsMailOff()) || !to || to.toLowerCase() === self) {
        await perform();
        return true;
    }
    return mailGate({
        to,
        who: record.user_display,
        button: t(`mailGate.button.${kind}`),
        action: async () => ((await perform()) ? record : null),
        url: () => studentNoticeUrl(kind, record),
    });
}

// The POST itself, shared by the ordinary press and the e-mail step.
// Returns the server's answer, or null after saying why it failed.
async function postBooking(request) {
    try {
        const response = await fetch('/api/reservations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
        });
        if (!response.ok) {
            showToast(t('booking.failed', { reason: (await response.text()).trim() }), 'error');
            return null;
        }
        return await response.json().catch(() => ({}));
    } catch (err) {
        console.error('Network error submitting reservation:', err);
        showToast(t('common.noServer'), 'error');
        return null;
    }
}

// The next quarter hour: the common case is "as soon as the machine is
// free", and a form that opens empty makes that three taps.
function defaultStartValue() {
    const now = new Date();
    const step = Math.max(1, bookingSettings().round_to_minutes);
    now.setSeconds(0, 0);
    now.setMinutes(Math.ceil(now.getMinutes() / step) * step);
    return localInputValue(now);
}

// `datetime-local` wants wall-clock text with no zone, which is exactly
// what toISOString() does not give.
function localInputValue(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        + `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function enforceMinimumStart() {
    if (!fields) return;
    fields.start.min = localInputValue(new Date());
}

// Is this booking to start the moment it is asked for?
function startsNow() {
    return !!(fields && fields.startNow.checked);
}

// The greyed picker follows the clock while the box is ticked.
//
// A disabled field still *shows* its value, and a box reading 13:00 at
// 14:20 beside a tick-box saying "start now" is the dialog contradicting
// itself — which is why the note used to have to end "so the time above
// is ignored". Writing the current minute into it instead makes the row
// say one thing, and the sentence explaining the disagreement goes away.
//
// Unticking leaves the clock's last reading in the box rather than
// putting back whatever was there before. What the field says is what
// will be booked, at every moment including this one: a box that reverts
// on untick would jump to a time the reader had stopped looking at, and
// "now, give or take" is a perfectly good start to then edit.
let startNowTicker = null;

function stopStartNowClock() {
    if (startNowTicker === null) return;
    clearInterval(startNowTicker);
    startNowTicker = null;
}

// Every second, because the field shows minutes and a minute that turns
// over four seconds late is a minute the reader can catch it out on.
// Only ever *writes* when the minute has actually changed, so the summary
// below is repainted on the turn rather than sixty times a minute.
function startStartNowClock() {
    if (startNowTicker !== null) return;
    startNowTicker = setInterval(() => {
        // The dialog is rebuilt from scratch on a language change, and
        // removed without a `close` event when it is — so the ticker
        // checks that what it is writing into is still on the page
        // rather than trusting it was stopped.
        if (!fields || !dialog || !dialog.isConnected || !startsNow()) {
            stopStartNowClock();
            return;
        }
        const shown = localInputValue(new Date());
        if (fields.start.value === shown) return;
        fields.start.value = shown;
        paintSummary();
    }, 1000);
}

// Switch the picker off or back on, and say what "now" means here.
//
// `disabled` rather than `readonly`, which is the opposite of the
// duration field's choice: the minutes box still *says* something while
// it cannot be typed into, so it has to stay readable and tabbable. A
// start time that is being ignored says nothing at all, and greying it
// out is the whole message.
//
// `disabled` also takes the field out of native validation, which is
// what stops `required` + a `min` that has gone stale under an open
// dialog from refusing a form that no longer asks the question.
function applyStartNow() {
    if (!fields) return;
    const now = startsNow();

    fields.start.disabled = now;
    fields.start.classList.toggle('reserve-start--off', now);

    if (now) {
        fields.start.value = localInputValue(new Date());
        startStartNowClock();
    } else {
        stopStartNowClock();
    }

    // There is one thing worth saying here, and only when the booking
    // has to be approved: the slot is measured from the press rather
    // than from the approval, so the wait comes out of the middle of it
    // rather than off the end. With auto-approval on nothing is drawn —
    // a line saying the slot starts when you press the button is the
    // tick-box and the clock ticking in the box beside it, written out.
    //
    // The warning splits again on whether the person can act on it. With
    // `allow_custom_duration` on, padding the slot is the answer and the
    // line says so; with it off the length is the print's own and there
    // is nothing to pad, so telling them to book longer would be advice
    // that cannot be taken.
    const settings = bookingSettings();
    const warn = now && !settings.auto_approve;
    fields.startNowNote.hidden = !warn;
    fields.startNowNote.classList.toggle('form-hint--warn', warn);
    if (warn) {
        fields.startNowNote.textContent = t(settings.allow_custom_duration
            ? 'reserve.startNowApprovalPad'
            : 'reserve.startNowApproval');
    }

    paintSummary();
}

function buildDialog() {
    if (dialog) return;

    const printer = el('select', {
        id: 'reserve-printer',
        onchange: () => { paintPrinterNote(); paintSummary(); },
    });

    const user = el('input', {
        type: 'text',
        id: 'reserve-user',
        pattern: '\\d{4}[A-Za-z]\\d{3}',
        placeholder: t('booking.studentIdPlaceholder'),
    });
    const userGroup = el('div', { class: 'form-group', id: 'reserve-user-group' },
        el('label', { for: 'reserve-user', text: t('booking.studentId') }), user);

    // --- who the booking is for --------------------------------------
    //
    // Administrators only, and at the top of the dialog because it
    // changes what every field below it means: this is the one control
    // that decides whose slot is being made.
    //
    // Empty is the ordinary case, which is why the *placeholder* is the
    // administrator's own address rather than a pre-filled value. A
    // filled box would have to be cleared to book for yourself, and a
    // box you must clear is a box people forget to clear — booking for
    // whoever they helped last. Empty means you.
    //
    // The address may belong to somebody who has never signed in; that
    // is normal and the hint says so rather than warning. The server
    // keys the booking by the address and re-keys it to their object id
    // the first time they arrive.
    const onBehalfList = el('datalist', { id: 'reserve-people-list' });
    const onBehalf = el('input', {
        type: 'email',
        id: 'reserve-on-behalf',
        list: 'reserve-people-list',
        autocomplete: 'off',
    });
    const onBehalfHint = el('small', { class: 'form-hint', hidden: 'hidden' });
    const onBehalfGroup = el('div', { class: 'form-group', id: 'reserve-on-behalf-group' },
        el('label', { for: 'reserve-on-behalf', text: t('reserve.onBehalf') }),
        onBehalf,
        onBehalfList,
        el('small', { class: 'form-hint', text: t('reserve.onBehalfBlurb') }),
        onBehalfHint,
    );
    watchPersonField(onBehalf, onBehalfHint);

    const fileMount = el('div', { class: 'reserve-file-mount' });

    // What the machine is for, and what goes in it (requirements 1.1).
    // Free text for the first, because the workshop's real answers are
    // "Keystone 26KXX" and "personal project" and a dropdown of course
    // codes would be wrong within a term; a list for the second, because
    // it is answered by everybody who books a machine and "PLA", "pla"
    // and "PLA+" would otherwise be three materials by the end of term.
    const purpose = el('input', {
        type: 'text',
        id: 'reserve-purpose',
        required: 'required',
        maxlength: '200',
        placeholder: t('reserve.purposePlaceholder'),
    });

    const material = el('select', { id: 'reserve-material', required: 'required' });

    // Whose spool goes on the machine. Two answers and no third one, so
    // it is a fixed pair rather than an operator list — but it is still
    // asked rather than defaulted: a pre-selected "the university's" is
    // a spool nobody accounted for, and a pre-selected "my own" is a
    // student sent to the store-room for nothing.
    const filamentSource = el('select', {
        id: 'reserve-filament-source',
        required: 'required',
    });

    const start = el('input', {
        type: 'datetime-local',
        id: 'reserve-start',
        required: 'required',
        oninput: () => paintSummary(),
    });

    // "Start now" — the slot begins at the instant the button is
    // pressed, and the picker beside it is switched off rather than
    // hidden, so the row still reads as being about the start time.
    //
    // It is a flag on the request, not a timestamp: a browser can only
    // name a start to the minute, and only *before* it sends, so
    // anything it could write in that box is already behind the
    // server's clock by the time the server reads it. `start_now = true`
    // lets the server stamp its own `now`, which nothing can make stale.
    const startNow = el('input', {
        type: 'checkbox',
        id: 'reserve-start-now',
        onchange: () => applyStartNow(),
    });
    const startNowLabel = el('label', { class: 'print-check reserve-start-now' },
        startNow,
        el('span', { text: t('reserve.startNow') }),
    );
    // What "now" costs when somebody else has to approve it: the slot is
    // measured from the press, so the wait comes out of the middle of
    // it rather than off the end.
    const startNowNote = el('small', {
        class: 'form-hint',
        id: 'reserve-start-now-note',
        hidden: 'hidden',
    });

    const minutes = el('input', {
        type: 'number',
        id: 'reserve-minutes',
        oninput: () => {
            draft.durationTouched = true;
            paintSummary();
        },
    });

    const match = el('button', {
        type: 'button',
        class: 'control-btn control-btn--secondary reserve-match',
        onclick: () => {
            draft.durationTouched = false;
            refreshDuration({ force: true });
        },
    }, t('reserve.matchEstimate'));

    // Both carry their own class as well as the shared one. The dialog
    // now has several hints in it — the purpose, the material the slicer
    // found, the machine being out of service — so "the first
    // .form-hint in the body" and "the .form-hint--warn" stopped naming
    // these two. Anything reaching for them by the shared class alone
    // silently gets a different line.
    const summary = el('small', { class: 'form-hint reserve-summary' });
    const warning = el('small', { class: 'form-hint form-hint--warn reserve-warning' });
    // Shown only while reservations.allow_custom_duration is off, to say
    // why the minutes box cannot be typed into.
    const fixedNote = el('small', { class: 'form-hint', hidden: 'hidden' });
    // Says what the slicer put in the plate, when that is one of the
    // materials on offer. A hint rather than a silent pre-selection
    // would be no use; a silent pre-selection with no hint would be a
    // choice nobody made. It is both.
    const materialHint = el('small', { class: 'form-hint', hidden: 'hidden' });
    // Shown when the selected machine is out of service (1.4), in place
    // of letting somebody fill the whole form in and be refused.
    const printerNote = el('small', {
        class: 'form-hint form-hint--warn reserve-printer-note',
        hidden: 'hidden',
    });

    const submit = el('button', { type: 'submit', class: 'approve' }, t('reserve.submit'));

    const form = el('form', { class: 'reserve-form', onsubmit: submitBooking },
        el('div', { class: 'reserve-head' },
            el('h3', { class: 'panel-heading', text: t('reserve.dialogHeading') }),
            el('button', {
                type: 'button',
                class: 'reserve-close',
                'aria-label': t('reserve.cancel'),
                onclick: () => dialog.close(),
            }, '×'),
        ),
        el('div', { class: 'reserve-body' },
            onBehalfGroup,
            el('div', { class: 'form-group' },
                el('label', { for: 'reserve-printer', text: t('reserve.printer') }),
                printer,
                printerNote,
            ),
            userGroup,
            el('div', { class: 'form-group' },
                el('label', { text: t('reserve.file') }), fileMount),
            el('div', { class: 'form-group' },
                el('label', { for: 'reserve-purpose', text: t('reserve.purpose') }),
                purpose,
            ),
            // Hidden outright while `materialAsked()` is off, in the one
            // place the question is drawn. The select itself is still
            // built — `fields.material` is read from several places —
            // it simply never reaches the document, which also takes it
            // out of the form's native validation.
            materialAsked()
                ? el('div', { class: 'form-group' },
                    el('label', { for: 'reserve-material', text: t('reserve.material') }),
                    material,
                    materialHint,
                )
                : null,
            el('div', { class: 'form-group' },
                el('label', { for: 'reserve-filament-source',
                              text: t('reserve.filamentSource') }),
                filamentSource,
            ),
            el('div', { class: 'form-group' },
                el('label', { for: 'reserve-start', text: t('booking.startTime') }),
                el('div', { class: 'reserve-start-row' }, start, startNowLabel),
                startNowNote,
            ),
            el('div', { class: 'form-group' },
                el('label', { for: 'reserve-minutes', text: t('reserve.duration') }),
                el('div', { class: 'reserve-duration' },
                    minutes,
                    el('span', { class: 'reserve-unit', text: t('reserve.minutesUnit') }),
                    match,
                ),
                fixedNote,
                summary,
                warning,
            ),
        ),
        el('div', { class: 'reserve-actions' },
            el('button', {
                type: 'button',
                class: 'control-btn control-btn--secondary',
                onclick: () => dialog.close(),
            }, t('reserve.cancel')),
            submit,
        ),
    );

    // The last step while AWS e-mail is off (`mailConfirmRequired`): the
    // form is hidden and this is shown in its place. Built empty and
    // filled by `showMailStep`, which knows the request it is finishing.
    const mailStep = el('div', { class: 'reserve-form reserve-mail-step', hidden: 'hidden' });

    dialog = el('dialog', { class: 'reserve-dialog' }, form, mailStep);
    // Nothing should be writing into a closed dialog once a second.
    dialog.addEventListener('close', stopStartNowClock);
    document.body.appendChild(dialog);

    fields = { printer, user, userGroup, onBehalf, onBehalfGroup, onBehalfList, onBehalfHint,
               fileMount, purpose, material, materialHint, filamentSource,
               printerNote, start, startNow, startNowLabel, startNowNote,
               minutes, match, fixedNote, summary, warning, submit, form, mailStep };
}

// A machine nobody but an administrator may book right now, and why.
// Two reasons, in the order the reader cares about: an administrator has
// taken it out of service, or it is reporting a fault of its own.
//
// Out of service stops everyone; a fault stops everyone *except* an
// administrator, who has to be able to hold a machine while they fix it.
// The server draws the line in the same place — `maintenance_note` for
// the first, `fault_note` for the second.
function bookingBlock(printer) {
    if (!printer) return null;
    if (printer.out_of_service) {
        return { badge: t('maint.badge'), admin: false };
    }
    const fault = printerFault(printer.id);
    if (fault) {
        return { badge: t('reserve.faultBadge'), admin: true, detail: fault };
    }
    return null;
}

function fillPrinterOptions(selectedId) {
    const select = fields.printer;
    const admin = isAdmin();
    select.replaceChildren(
        el('option', { value: '', text: t('reserve.pickPrinter') }),
        // A machine out of service stays in the list, disabled and
        // labelled. Removing it would leave somebody hunting for a
        // printer they can see across the room; this says why. A machine
        // reporting a fault is labelled the same way, and is disabled
        // for everybody but an administrator — who still sees the label,
        // because a booking made without noticing is the thing this is
        // meant to prevent.
        ...window.printers.map((p) => {
            const block = bookingBlock(p);
            return el('option', {
                value: p.id,
                text: block ? `${p.label} (${block.badge})` : p.label,
                disabled: block && !(block.admin && admin) ? 'disabled' : null,
            });
        }),
    );
    const chosen = window.printers.find((p) => p.id === selectedId);
    const block = bookingBlock(chosen);
    select.value = chosen && !(block && !(block.admin && admin)) ? selectedId : '';
}

// The materials on offer come from the server, so the dropdown and the
// check the server makes cannot disagree — the same arrangement as the
// printer-model list in the layout editor.
function fillMaterialOptions() {
    const previous = fields.material.value;
    const materials = bookingSettings().materials || [];
    fields.material.replaceChildren(
        el('option', { value: '', text: t('reserve.pickMaterial') }),
        ...materials.map((m) => el('option', { value: m, text: m })),
    );
    fields.material.value = materials.includes(previous) ? previous : '';
    paintMaterialHint();
}

// The two answers to "whose filament", rebuilt on every open so the
// words follow the language the way the material placeholder does. It
// never carries a choice over from the last booking: whose spool this
// one uses is not a setting, it is a question about this print.
function fillFilamentSourceOptions() {
    fields.filamentSource.replaceChildren(
        el('option', { value: '', text: t('reserve.pickFilamentSource') }),
        el('option', { value: 'own', text: t('reserve.filamentOwn') }),
        el('option', { value: 'university', text: t('reserve.filamentUniversity') }),
    );
    fields.filamentSource.value = '';
}

// What the slicer says is in the plate. A sliced 3MF names its filaments
// per plate, and when one of them matches a material on offer it is
// filled in — with a line saying where the answer came from, because a
// field that fills itself silently is a field nobody checks.
function paintMaterialHint() {
    if (!fields) return;
    const plate = bookingPlate();
    const materials = bookingSettings().materials || [];
    const named = ((plate && plate.filaments) || [])
        .map((f) => (typeof f === 'string' ? f : (f && f.kind) || ''))
        .find((name) => materials.some((m) => m.toLowerCase() === String(name).toLowerCase()));

    if (!named) {
        fields.materialHint.hidden = true;
        return;
    }
    const match = materials.find((m) => m.toLowerCase() === String(named).toLowerCase());
    if (fields.material.value === '') fields.material.value = match;
    fields.materialHint.hidden = false;
    fields.materialHint.textContent = t('reserve.materialFromPlate', { material: match });
}

// Show or hide "Reservation under", and fill in its suggestions.
//
// Shown to an administrator, and only when the identity provider is
// authoritative: in `none` mode there is no directory to resolve an
// address against and no signed identity to book on behalf of, and the
// student ID box above is doing that job instead.
//
// The placeholder is the administrator's own address, which is the
// field's entire explanation: leave it alone and the booking is yours.
function paintOnBehalf() {
    if (!fields) return;
    const authoritative = window.me && window.me.identity_is_authoritative;
    const show = isAdmin() && !!authoritative;

    fields.onBehalfGroup.hidden = !show;
    if (!show) {
        fields.onBehalf.value = '';
        fields.onBehalfHint.hidden = true;
        return;
    }

    const mine = (window.me && (window.me.email || window.me.display_name)) || '';
    fields.onBehalf.placeholder = mine || t('reserve.onBehalfPlaceholder');
    fields.onBehalf.setAttribute('aria-label', t('reserve.onBehalf'));

    // Names to pick from rather than addresses to remember. Loaded once
    // per page, lazily — a dialog that has never been opened by an
    // administrator has no reason to have fetched the directory.
    if (!window.peopleDirectory.loaded) {
        loadPeopleDirectory().then(paintOnBehalfOptions);
    }
    paintOnBehalfOptions();
    paintPersonHint(fields.onBehalfHint, fields.onBehalf.value);
}

function paintOnBehalfOptions() {
    if (!fields) return;
    const me = (window.me && window.me.email || '').toLowerCase();
    fields.onBehalfList.replaceChildren(
        ...(window.peopleDirectory.people || [])
            .filter((p) => p.email && p.email !== me)
            .map((p) => el('option', {
                value: p.email,
                // The datalist shows the value; the label is what the
                // browser puts beside it, which is the whole point of
                // offering suggestions instead of a bare address.
                label: p.display_name || p.email,
            })),
    );
}

// The selected machine is out of service (requirements 1.4). Said next
// to the printer field rather than in the toast that would follow the
// submit, so nobody fills a form in to be refused at the end of it.
function paintPrinterNote() {
    if (!fields) return;
    const chosen = window.printers.find((p) => p.id === fields.printer.value);
    if (chosen && chosen.out_of_service) {
        fields.printerNote.hidden = false;
        fields.printerNote.textContent = chosen.maintenance_note
            ? `${t('reserve.outOfService')} ${chosen.maintenance_note}`
            : t('reserve.outOfService');
        return;
    }

    // The machine's own fault. An administrator can still book it and is
    // told what they are taking on; anybody else is told why the option
    // is greyed out, which is the question the greying provokes.
    const fault = chosen ? printerFault(chosen.id) : null;
    if (fault) {
        fields.printerNote.hidden = false;
        fields.printerNote.textContent = isAdmin()
            ? `${t('reserve.faultAdmin')} ${fault}`
            : `${t('reserve.faultBlocked')} ${fault}`;
        return;
    }

    fields.printerNote.hidden = true;
}

// --- the file half of the dialog -------------------------------------

function paintFileRegion() {
    if (!fields) return;
    const settings = bookingSettings();

    // 導入方針 7.1's switch is off: there is no file to name, and the
    // booking falls back to the standard slot.
    if (!settings.files_enabled) {
        fields.fileMount.replaceChildren(el('p', {
            class: 'control-hint control-hint--left',
            text: t('reserve.filesOff', { human: humanMinutes(settings.default_slot_minutes) }),
        }));
        refreshDuration();
        return;
    }

    const library = window.fileLibrary || { files: [], loaded: false };
    if (!library.loaded) {
        fields.fileMount.replaceChildren(
            el('p', { class: 'control-hint control-hint--left', text: t('files.loading') }));
        return;
    }

    fields.fileMount.replaceChildren(
        reserveDropzone(),
        library.files.length
            ? el('div', { class: 'file-list' }, ...library.files.map(reserveFileRow))
            : el('p', { class: 'control-hint control-hint--left', text: t('reserve.noFiles') }),
        ...platePicker(),
        // No full-width preview under here. The slicer's picture of the
        // plate being booked is on the file row itself — where the name
        // it belongs to is — and clicking it enlarges it. Uploading a
        // file selects it, so what you see after a drop is still the
        // thing itself rather than a file name.
        ...estimateLine(),
    );
    // The plate may have changed, and with it what the slicer says is
    // loaded for it.
    paintMaterialHint();
    refreshDuration();
}

function reserveDropzone() {
    const input = el('input', {
        type: 'file',
        accept: '.3mf',
        class: 'visually-hidden',
        id: 'reserve-file-input',
        onchange: () => {
            if (input.files && input.files[0]) uploadForBooking(input.files[0]);
            input.value = '';
        },
    });

    const drop = el('label', {
        class: 'dropzone',
        for: 'reserve-file-input',
        ondragover: (e) => { e.preventDefault(); drop.classList.add('dropzone--over'); },
        ondragleave: () => drop.classList.remove('dropzone--over'),
        ondrop: (e) => {
            e.preventDefault();
            drop.classList.remove('dropzone--over');
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) uploadForBooking(file);
        },
    },
        el('span', { class: 'dropzone-icon', text: '⤒' }),
        el('span', { class: 'dropzone-text', text: t('files.drop') }),
        el('span', { class: 'dropzone-hint', text: quotaLine() }),
        input,
    );
    return drop;
}

function uploadForBooking(file) {
    uploadThreeMf(file, fields.fileMount).then((uploaded) => {
        if (uploaded && uploaded.id) chooseBookingFile(uploaded.id);
    });
}

function reserveFileRow(file) {
    const plates = file.plates || [];
    const first = plates[0];
    const chosen = file.id === draft.fileId;

    // fileRowThumb() lives in files.js, which both pages load. The
    // picture follows the plate picker while this row is the chosen
    // one, so it always shows the plate actually being booked.
    const shown = (chosen && plates.find((pl) => pl.index === draft.plate)) || first;
    const preview = fileRowThumb(file, shown);

    const facts = [`${mib(file.size_bytes)} MB`];
    if (plates.length > 1) facts.push(t('files.plateCount', { count: plates.length }));
    if (first && first.prediction_seconds) facts.push(hoursMinutes(first.prediction_seconds));

    const choose = () => chooseBookingFile(chosen ? null : file.id);

    return el('div', {
        class: `file-row${chosen ? ' file-row--selected' : ''}`,
        role: 'button',
        tabindex: '0',
        'aria-pressed': String(chosen),
        onclick: choose,
        onkeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
        },
    },
        preview,
        el('div', { class: 'file-meta' },
            el('div', { class: 'file-name', text: file.filename, title: file.filename }),
            el('div', { class: 'file-facts', text: facts.join(' · ') }),
        ),
    );
}

function chooseBookingFile(id) {
    draft.fileId = id;
    const file = bookingFile();
    const plates = (file && file.plates) || [];
    draft.plate = plates.length ? plates[0].index : null;
    // A different job means a different length, so the suggestion takes
    // the field back — unless the person has already set it themselves.
    paintFileRegion();
    revealChosenFile();
}

// The dialog's list is capped at 14rem and scrolls, and the row is now
// the only picture of what is being booked — so a file chosen below the
// fold, or one selected for you by an upload, would leave the dialog
// with nothing on screen showing the pick. `nearest` scrolls the list
// and not the page.
function revealChosenFile() {
    if (!fields) return;
    const row = fields.fileMount.querySelector('.file-row--selected');
    if (row) row.scrollIntoView({ block: 'nearest' });
}

function bookingFile() {
    if (!draft.fileId || !window.fileLibrary) return null;
    return window.fileLibrary.files.find((f) => f.id === draft.fileId) || null;
}

function bookingPlate() {
    const file = bookingFile();
    if (!file) return null;
    const plates = file.plates || [];
    return plates.find((p) => p.index === draft.plate) || plates[0] || null;
}

function platePicker() {
    const file = bookingFile();
    const plates = (file && file.plates) || [];
    if (plates.length < 2) return [];

    return [el('div', { class: 'plate-picker' }, ...plates.map((p) => {
        const chosen = p.index === draft.plate;
        return el('button', {
            type: 'button',
            class: `plate-btn${chosen ? ' plate-btn--selected' : ''}`,
            'aria-pressed': String(chosen),
            onclick: () => { draft.plate = p.index; paintFileRegion(); },
        },
            p.has_thumbnail
                ? el('img', {
                    class: 'plate-thumb',
                    src: `/api/files/${file.id}/plates/${p.index}/thumbnail`,
                    alt: '',
                    loading: 'lazy',
                })
                : el('div', { class: 'plate-thumb plate-thumb--empty' }),
            el('span', { class: 'plate-caption', text: t('files.plate', { index: p.index }) }),
        );
    }))];
}

// What the slicer said about the chosen plate. This is the number the
// whole dialog turns on, so it is stated plainly rather than tucked
// into the file row.
function estimateLine() {
    const plate = bookingPlate();
    if (!plate) return [];

    if (!plate.prediction_seconds) {
        return [el('p', {
            class: 'control-hint control-hint--warn',
            text: t('reserve.noEstimate'),
        })];
    }

    const facts = [t('reserve.estimate', { time: hoursMinutes(plate.prediction_seconds) })];
    if (plate.weight_grams) facts.push(t('files.grams', { grams: plate.weight_grams.toFixed(1) }));
    return [el('p', { class: 'plate-facts', text: facts.join(' · ') })];
}

function estimateSeconds() {
    if (!bookingSettings().files_enabled) return null;
    const plate = bookingPlate();
    return plate && plate.prediction_seconds ? plate.prediction_seconds : null;
}

// --- duration --------------------------------------------------------

function refreshDuration({ force = false } = {}) {
    if (!fields) return;
    const settings = bookingSettings();
    // With this off the slot is the print, and only the start time is
    // the booker's to choose. The server derives the length regardless
    // of what is sent, so this is honesty about that rather than the
    // control itself.
    const fixed = !settings.allow_custom_duration;

    fields.minutes.min = String(Math.max(1, settings.min_slot_minutes));
    fields.minutes.max = String(settings.max_slot_hours * 60);
    fields.minutes.step = String(Math.max(1, settings.round_to_minutes));

    const estimate = estimateSeconds();
    // A fixed slot is always the derived one, whatever was typed before
    // the setting changed under this dialog.
    if (fixed || force || !draft.durationTouched) {
        fields.minutes.value = String(estimate
            ? suggestedMinutes(estimate)
            : settings.default_slot_minutes);
    }

    // `readonly` rather than `disabled`: a disabled input is skipped by
    // the tab order and greyed past reading, and the number is the whole
    // point of the row — it says how long the machine will be held.
    fields.minutes.readOnly = fixed;
    fields.minutes.classList.toggle('reserve-minutes--fixed', fixed);

    // "Match the print" is a way back to a number you have moved away
    // from. With the length fixed there is nowhere to come back from.
    fields.match.hidden = fixed || !estimate;
    if (estimate && !fixed) {
        fields.match.textContent = t('reserve.matchEstimate', {
            human: humanMinutes(suggestedMinutes(estimate)),
        });
    }

    // Say why the field cannot be typed into, rather than leaving it
    // looking broken.
    fields.fixedNote.hidden = !fixed;
    if (fixed) {
        fields.fixedNote.textContent = estimate
            ? t('reserve.fixedFromPrint')
            : t('reserve.fixedNoEstimate', { human: humanMinutes(settings.default_slot_minutes) });
    }

    paintSummary();
}

function chosenMinutes() {
    const settings = bookingSettings();
    // The same arithmetic the server does when the length is fixed, so
    // the summary line under the field says what will actually happen
    // rather than what is in the box.
    if (!settings.allow_custom_duration) {
        const estimate = estimateSeconds();
        return estimate ? suggestedMinutes(estimate) : settings.default_slot_minutes;
    }
    const typed = Number(fields.minutes.value);
    if (!Number.isFinite(typed) || typed <= 0) return settings.default_slot_minutes;
    return clampMinutes(Math.round(typed));
}

// The one line that says what will actually be booked, in the reader's
// own clock. `datetime-local` carries no zone, so spelling the window
// out is the only way the two ends can be seen to agree.
function paintSummary() {
    if (!fields) return;

    // With "start now" ticked the window is measured from this instant,
    // not from the box — the box is switched off and whatever is left in
    // it is not what will be booked.
    const raw = fields.start.value;
    const start = startsNow() ? new Date() : (raw ? new Date(raw) : null);
    const minutes = chosenMinutes();

    if (!start || Number.isNaN(start.getTime())) {
        fields.summary.textContent = t('reserve.pickTimeHint', { human: humanMinutes(minutes) });
    } else if (startsNow()) {
        const end = new Date(start.getTime() + minutes * 60000);
        fields.summary.textContent = t('reserve.summaryNow', {
            human: humanMinutes(minutes),
            to: slotEnd(start, end),
        });
    } else {
        const end = new Date(start.getTime() + minutes * 60000);
        fields.summary.textContent = t('reserve.summary', {
            human: humanMinutes(minutes),
            day: start.toLocaleDateString(locale(), {
                weekday: 'short', month: 'short', day: 'numeric',
                ...(thisYear(start) ? {} : { year: 'numeric' }),
            }),
            from: clockTime(start),
            // Dated when the slot runs past midnight. This line is the
            // one place the whole dialog states what is being booked, so
            // it is the last place that should imply a slot ends before
            // it starts.
            to: slotEnd(start, end),
        });
    }

    // A slot shorter than the print is refused, not warned about
    // (requirements 1.1: "if the estimated print time exceeds the
    // reservation window, the reservation is rejected"). It used to be a
    // warning, on the reasoning that somebody might mean to stop a print
    // early; the requirement is the other way round, and it is the
    // better rule for a shared fleet — a slot that cannot hold its own
    // print ends with a machine still running when the next person's
    // booking starts, and the handover then takes the controls away from
    // whoever's plate is on the bed.
    //
    // The server refuses it too. This is here so the refusal arrives
    // before the form is submitted rather than after.
    const estimate = estimateSeconds();
    const short = !!estimate && minutes * 60 < estimate;
    fields.warning.textContent = short
        ? t('reserve.tooShortBlocked', { human: hoursMinutes(estimate) })
        : '';
    fields.warning.hidden = !short;
    fields.submit.disabled = short;
}

// --- submitting ------------------------------------------------------

async function submitBooking(event) {
    event.preventDefault();

    const settings = bookingSettings();
    const printerId = fields.printer.value;
    if (!printerId) {
        showToast(t('booking.pickPrinter'), 'error');
        return;
    }

    // "Start now" carries no timestamp at all: the server stamps the
    // slot when it reads the request, so no delay between this line and
    // that one can put the start in the past.
    const now = startsNow();
    const raw = fields.start.value;
    const start = new Date(raw);
    if (!now && (!raw || Number.isNaN(start.getTime()))) {
        showToast(t('booking.pickTime'), 'error');
        return;
    }

    if (settings.require_file && !draft.fileId) {
        showToast(t('reserve.fileRequired'), 'error');
        return;
    }

    const purpose = fields.purpose.value.trim();
    if (purpose === '') {
        showToast(t('reserve.purposeRequired'), 'error');
        fields.purpose.focus();
        return;
    }
    // Only asked for, and only required, while the question is drawn.
    const material = materialAsked() ? fields.material.value : '';
    if (materialAsked() && material === '') {
        showToast(t('reserve.materialRequired'), 'error');
        fields.material.focus();
        return;
    }
    const filamentSource = fields.filamentSource.value;
    if (filamentSource === '') {
        showToast(t('reserve.filamentSourceRequired'), 'error');
        fields.filamentSource.focus();
        return;
    }

    const minutes = chosenMinutes();
    const estimate = estimateSeconds();
    if (estimate && minutes * 60 < estimate) {
        showToast(t('reserve.tooShortBlocked', { human: hoursMinutes(estimate) }), 'error');
        return;
    }

    // The machine is reporting a fault. An ordinary user cannot get this
    // far — the option is disabled and the server refuses with a 409 —
    // so this is the administrator's path, and it is a warning rather
    // than a refusal: booking a broken machine in order to go and fix it
    // is exactly what an administrator needs to be able to do.
    //
    // Read live rather than from the note painted when the printer was
    // chosen: a dialog can sit open for minutes, and a machine can fault
    // while it does.
    const fault = printerFault(printerId);
    if (fault && !await askConfirm(t('reserve.faultConfirm', {
        printer: printerLabel(printerId),
        detail: fault,
    }), { kind: 'warning' })) {
        return;
    }

    const request = {
        printer_id: printerId,
        // The browser's own zone is resolved here, where it is known.
        // Sending the raw wall-clock string made the server read 14:00
        // in Kyoto as 14:00 UTC.
        //
        // Nothing is sent under "start now" but the flag — a timestamp
        // beside it would only be a second opinion about an instant the
        // server is better placed to name, and the server ignores it.
        ...(now ? { start_now: true } : { start_time: start.toISOString() }),
        duration_minutes: minutes,
        purpose,
        // Left out of the request entirely while the question is
        // hidden, rather than sent empty: the server stores no material
        // at all, so nothing invents one on the booker's behalf.
        ...(material ? { material } : {}),
        filament_source: filamentSource,
    };
    if (draft.fileId) {
        request.file_id = draft.fileId;
        if (draft.plate) request.plate = draft.plate;
    }

    // Whose booking it is. Sent only when it is somebody else's — an
    // administrator's own address here means the same as an empty box,
    // and the server treats it that way, but not sending it at all
    // keeps the audit row honest about which of the two happened.
    const bookingFor = (fields.onBehalfGroup.hidden ? '' : fields.onBehalf.value).trim();
    const myAddress = ((window.me && window.me.email) || '').toLowerCase();
    if (bookingFor && bookingFor.toLowerCase() !== myAddress) {
        if (!looksLikeEmail(bookingFor)) {
            showToast(t('reserve.onBehalfBad'), 'error');
            fields.onBehalf.focus();
            return;
        }
        request.on_behalf_of = bookingFor;
    }

    // Only sent in the interim modes; the server ignores it once the
    // identity provider is authoritative.
    if (!window.me || !window.me.identity_is_authoritative) {
        const typed = fields.user.value.trim().toUpperCase();
        if (!/^\d{4}[A-Z]\d{3}$/.test(typed)) {
            showToast(t('booking.badStudentId'), 'error');
            return;
        }
        request.user = typed;
        rememberStudentId(typed);
    }

    // AWS e-mail is off: nothing is sent yet. The dialog moves on to the
    // e-mail step, and the booking is made when its button is pressed.
    // Never for a booking made on somebody else's behalf — that is an
    // administrator's, and `mailConfirmRequired` already excludes them.
    if (mailConfirmRequired() && !request.on_behalf_of) {
        showMailStep(request);
        return;
    }
    // An administrator booking for somebody else: the server would have
    // told them, and while AWS e-mail is off the administrator does.
    if (request.on_behalf_of && await awsMailOff()) {
        const made = await mailGate({
            to: request.on_behalf_of,
            button: t('mailGate.button.bookedFor'),
            action: async () => {
                const created = await postBooking(request);
                if (!created) return null;
                await loadReservations();
                return (window.reservations || []).find((r) => r.id === created.id) || {
                    id: created.id,
                    status: created.status,
                    printer_id: request.printer_id,
                    user_email: request.on_behalf_of,
                    start_time: request.start_time || new Date().toISOString(),
                    end_time: new Date((request.start_time
                        ? new Date(request.start_time).getTime() : Date.now())
                        + request.duration_minutes * 60000).toISOString(),
                    purpose: request.purpose,
                    filament_source: request.filament_source,
                };
            },
            url: (record) => studentNoticeUrl('bookedFor',
                { ...record, user_email: record.user_email || request.on_behalf_of }),
        });
        if (made) dialog.close();
        return;
    }

    fields.submit.disabled = true;
    try {
        const created = await postBooking(request);
        if (!created) return;
        // "Requested" and "booked" are different things to be told. The
        // server says which happened rather than the browser inferring
        // it from a setting it read some minutes ago.
        showToast(
            created.booked_for
                ? t('booking.bookedFor', {
                    printer: printerLabel(printerId),
                    who: created.booked_for,
                })
                : created.status === 'approved'
                    ? t('booking.autoApproved', { printer: printerLabel(printerId) })
                    : t('booking.submitted', { printer: printerLabel(printerId) }),
            'ok',
        );
        dialog.close();
        await loadReservations();
    } finally {
        fields.submit.disabled = false;
    }
}

// --- wiring ----------------------------------------------------------

document.addEventListener('reservationsChanged', renderReservationsPanel);
document.addEventListener('printersLoaded', renderReservationsPanel);
document.addEventListener('identityLoaded', renderReservationsPanel);

// An upload finished, here or in the print controls: the dialog's file
// list is the same library and has to show it.
document.addEventListener('fileLibraryChanged', () => {
    if (dialog && dialog.open) paintFileRegion();
    // A completion form was opened while the library was still loading:
    // its plate weight can be pre-filled now.
    if (completionAwaitsLibrary) {
        completionAwaitsLibrary = false;
        renderReservationsPanel();
    }
});

// An admin changed the booking rules on the settings tab. Re-read them
// rather than trusting what this page loaded at startup, so a dialog
// opened afterwards offers what the server will actually accept.
document.addEventListener('reservationRulesChanged', () => {
    loadReservationSettings().then(() => {
        if (dialog && dialog.open) refreshDuration({ force: true });
    });
});

// Every string on the panel and in the dialog is built in JavaScript,
// so a language switch rebuilds both. The dialog is thrown away rather
// than translated in place: it is only ever open for a moment, and
// rebuilding it is the one way to be sure nothing is left in the old
// language.
document.addEventListener('languageChanged', () => {
    renderReservationsPanel();
    if (dialog) {
        const wasOpen = dialog.open;
        const printerId = fields.printer.value;
        dialog.remove();
        dialog = null;
        fields = null;
        if (wasOpen) openReserveDialog(printerId);
    }
    // The fault report dialog is built once as well, so it is rebuilt
    // the same way rather than left in the language it opened in.
    if (problemDialog) {
        const wasOpen = problemDialog.open;
        const printerId = problemFields.printer.value;
        problemDialog.remove();
        problemDialog = null;
        problemFields = null;
        if (wasOpen) openProblemDialog(printerId);
    }
});

// An approval that lands while the page is open should show up without
// a reload, and a slot that has started should stop saying it has not.
setInterval(loadReservations, 30000);

// The same for a report being closed, which is the thing that used to be
// invisible: an administrator presses [Issue Resolved] and the person who
// filed it sees it turn Closed within half a minute, on the page, without
// reloading and without waiting for the e-mail.
//
// It also refreshes the fleet, because the open-report count in the map
// tooltip comes from `/api/printers` and was otherwise read exactly once
// per page load. That is safe to repeat: the camera panel only rebuilds
// when its own signature changes, and the layout editor keeps its own
// copy of the fleet rather than reading `window.printers`.
//
// And it tells the admin page, whose queue is the same list seen from
// the other side — a report filed while an administrator has the page
// open should appear in it.
setInterval(() => {
    loadMyReports();
    if (typeof loadPrinters === 'function') loadPrinters();
    document.dispatchEvent(new CustomEvent('incidentsChanged'));
}, 30000);

// A booking cannot start in the past, and the field should say so
// rather than the server. Out here rather than in buildDialog(), which
// runs again after a language switch.
setInterval(enforceMinimumStart, 60000);

loadReservationSettings();
loadReservations();
loadMyReports();
