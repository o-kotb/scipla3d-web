// The week view: the whole fleet, seven days across.
//
// The reservations panel under the plan answers "when do I have this
// machine". It cannot answer "which machine is free on Thursday
// afternoon", because it is a list of one printer's slots and the
// question is about all of them at once. This is that second question
// drawn: one row per printer, time running left to right across
// Sunday to Saturday, and a booking as a bar the width of the time it
// takes.
//
// ## Where the rows come from
//
// `GET /api/reservations?from=…&to=…`. The live list is bounded to
// about 48 hours of history on purpose (see `list_window` in
// `routes/reservations.rs`), which is right for every other reader and
// wrong for a calendar: on a Friday, Sunday and Monday of the week on
// screen are already outside it. So the endpoint takes an explicit
// window, clamped server-side, and this asks for exactly the week it is
// drawing — in the reader's own zone, so a week here is the week they
// see on their own wall.
//
// ## Two views
//
// The grid fits the panel, so a day in the week is about a hundred and
// fifty pixels and an hour is six of them. That is the right scale for
// "which machine is free on Thursday" and the wrong one for anything
// with a time in it, so the strip draws either **one day** — the
// default, hours across — or **the whole week**, where short bookings
// are widened to a floor and any that then touch are drawn as one
// block carrying how many it holds. Everything in the week that would
// name a minute (the now line, the pointer blip, the booking dialog on
// a click) is a day view away instead: a click in the week opens the
// day it landed on.
//
// ## Why percentages rather than a grid of cells
//
// A booking is not a cell. It is 3 h 40 m starting at 14:05, and the
// overnight ones — a 16-hour plate is unremarkable on this fleet —
// cross midnight and belong to two days. Positioning each bar by where
// its start and end fall in the week means a bar crossing midnight is
// one bar, and a two-hour slot is visibly two hours and not "Tuesday".
//
// Day boundaries are computed as real dates rather than as sevenths,
// so a week containing a daylight-saving change still lines its columns
// up with its days. Japan has no DST; the reader's browser might.

// --- state -----------------------------------------------------------

// Which of the two spans the strip is drawing.
//
// The grid no longer scrolls sideways — it is the width of the column
// it sits in and nothing more — and seven days across that is about a
// hundred and fifty pixels a day, so an hour is six pixels and a
// two-hour booking is a smudge. Two questions, two views: the **week**
// is for finding a machine that is free on Thursday, the **day** is for
// reading one, and the day is the default because that is the question
// somebody standing in the workshop is asking.
let viewMode = 'day';

// The first instant on screen, at local midnight: the Monday in week
// mode, the day itself in day mode. Moved by the arrows and by the date
// picker; `Today` puts it back. `anchorFor` is what keeps it in step
// with the mode.
let weekAnchor = startOfDay(new Date());

// What the last fetch for that week returned. Kept separately from
// window.reservations, which is the *live* list and is a different
// question with a different window.
let weekRows = [];
let weekFetch = null;   // in flight, so a 30 s tick cannot stack fetches
let weekFailed = false;



// Statuses worth a bar of the whole slot: the two that hold a machine
// for all of it. A denied, voided, cancelled, released or completed slot
// is a machine that is *free* for the rest of its window, and drawing
// the whole of it would say the opposite of what happened.
const WEEK_STATUSES = new Set(['approved', 'pending']);

// But the part that *was* used is still what happened, and a schedule
// that hides it cannot answer "who was on #4 at three o'clock". A
// booking closed early carries `ended_at` (migration 0021) and is drawn
// to that: the time it held the machine stays, the time it gave back is
// free. `ended_at` equal to the start is a booking that ended before it
// began — voided the day before, cancelled in advance — and has nothing
// to draw.
function barEnd(record) {
    return new Date(record.ended_at || record.end_time).getTime();
}

function endedEarly(record) {
    return Boolean(record.ended_at)
        && new Date(record.ended_at).getTime() > new Date(record.start_time).getTime();
}

function worthABar(record) {
    return WEEK_STATUSES.has(record.status) || endedEarly(record);
}

// --- the week ---------------------------------------------------------

// Sunday to Saturday. The whole week is drawn rather than the working
// five, because a print started on Friday afternoon runs through
// Saturday and a booking nobody can see is worse than a column nobody
// looks at. The grid is the width of the panel and never wider: it
// used to be 105rem with the page scrolling sideways under it, which
// meant most of the week was off screen at any moment and the reader
// had to be put back where they were on every repaint. Seven columns
// that fit is less room per day; merging and the day view are what
// pay for it.
const DAYS_SHOWN = 7;

// How many days are on screen, which is the whole difference between
// the two views. Everything that draws asks the span rather than this,
// so a span built by hand — the test harness does exactly that — draws
// consistently with itself.
function daysShown() {
    return viewMode === 'week' ? DAYS_SHOWN : 1;
}

function isWeekView() {
    return viewMode === 'week';
}

function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

function startOfWeek(date) {
    const d = startOfDay(date);
    // Sunday to Saturday, which is how a Japanese calendar is read and
    // what every printed timetable on this campus starts with.
    // getDay() is already 0 for Sunday.
    d.setDate(d.getDate() - d.getDay());
    return d;
}

// The midnight a date anchors to in the mode the strip is in. The mode
// is changed first and the anchor asked for second, always — a week
// anchored to a Wednesday would draw Wednesday to Tuesday and every
// column would be a day out from its heading.
function anchorFor(date) {
    return isWeekView() ? startOfWeek(date) : startOfDay(date);
}

// One local midnight per column, plus the one after the last, so every
// column has a start and an end. setDate() rather than adding 24 h:
// across a daylight-saving change a day is 23 or 25 hours long, and the
// columns should follow the days.
function weekBoundaries(anchor, days) {
    const marks = [];
    for (let i = 0; i <= days; i += 1) {
        const d = new Date(anchor);
        d.setDate(d.getDate() + i);
        d.setHours(0, 0, 0, 0);
        marks.push(d);
    }
    return marks;
}

// The days on screen, which are also the days asked of the server:
// there is nothing outside the grid any more. `days` travels on the
// span rather than being read from `viewMode` by everything that draws,
// so one span is one shape from head to overlay to bar.
function weekSpan(anchor) {
    const days = daysShown();
    const marks = weekBoundaries(anchor, days);
    return {
        from: marks[0],
        to: marks[days],
        ms: marks[days].getTime() - marks[0].getTime(),
        marks,
        days,
    };
}

// Where an instant falls in the week, as a fraction. Outside the week
// it is clamped, which is what makes a booking that started last week
// draw as a bar running off the left edge rather than not at all.
function fraction(instant, span) {
    return Math.min(1, Math.max(0, (instant - span.from.getTime()) / span.ms));
}

// --- loading ----------------------------------------------------------

async function loadWeek() {
    if (weekFetch) return weekFetch;
    const span = weekSpan(weekAnchor);
    const query = new URLSearchParams({
        from: span.from.toISOString(),
        to: span.to.toISOString(),
    });

    weekFetch = (async () => {
        try {
            const response = await fetch(`/api/reservations?${query}`);
            if (!response.ok) throw new Error(`/api/reservations returned ${response.status}`);
            weekRows = await response.json();
            weekFailed = false;
        } catch (err) {
            console.error('Could not load the week:', err);
            // Not empty: the live list covers now and everything ahead
            // of it, which is most of what a reader wants and is already
            // in memory. Only history further back than that is lost.
            weekRows = Array.isArray(window.reservations) ? window.reservations : [];
            weekFailed = true;
        } finally {
            weekFetch = null;
        }
        renderWeekPanel();
    })();
    return weekFetch;
}

// --- the panel --------------------------------------------------------

function renderWeekPanel() {
    const panel = document.getElementById('week-panel');
    if (!panel) return;

    const span = weekSpan(weekAnchor);
    const printers = window.printers || [];
    const week = isWeekView();

    panel.replaceChildren(...[
        // One toolbar, not a heading over a nav row over a date row.
        // The card had "The week, machine by machine" across the top of
        // it, which is what the grid underneath is unmistakably a
        // picture of — three stacked rows of chrome above the only
        // thing on the card worth vertical space.
        //
        // Left: where you are and how to jump. The arrows walk; the
        // picker jumps, because a booking three months out is twelve
        // presses away otherwise, and the browser's own is a calendar
        // on a phone and a keyboard field on a laptop with no code
        // here either way. Right: which span, and moving through it.
        el('div', { class: 'week-toolbar' },
            el('div', { class: 'week-where' },
                el('input', {
                    type: 'date', class: 'week-date', value: isoDate(span.from),
                    'aria-label': t('week.pickDate'), title: t('week.pickDate'),
                    onchange: (event) => {
                        const picked = fromIsoDate(event.target.value);
                        if (picked) goToDate(picked);
                    },
                }),
                // Only the week. In the day the picker beside it is
                // already showing that date, and a line reading it back
                // is the same day written twice on one row.
                week ? el('span', { class: 'week-range', text: weekRangeText(span) }) : null),
            el('div', { class: 'week-nav' },
                viewToggle(),
                el('button', {
                    type: 'button', class: 'week-nav-button',
                    'aria-label': t(week ? 'week.prev' : 'week.prevDay'),
                    title: t(week ? 'week.prev' : 'week.prevDay'),
                    onclick: () => shiftView(-1),
                }, '‹'),
                el('button', {
                    type: 'button', class: 'week-nav-button week-nav-today',
                    onclick: () => goToDate(new Date()),
                }, t(week ? 'week.today' : 'week.thisDay')),
                el('button', {
                    type: 'button', class: 'week-nav-button',
                    'aria-label': t(week ? 'week.next' : 'week.nextDay'),
                    title: t(week ? 'week.next' : 'week.nextDay'),
                    onclick: () => shiftView(1),
                }, '›'))),
        printers.length === 0
            ? el('p', { class: 'control-hint control-hint--left', text: t('week.noPrinters') })
            : weekBody(span, printers),
        printers.length === 0 ? null : weekLegend(),
        // Only the failure. The paragraph that used to stand here in
        // each mode explained the grid it was under — a bar is a
        // booking, click a free stretch to book it, click a name for
        // that machine — which the legend above it says in swatches and
        // the grid demonstrates the moment anybody clicks anything. It
        // cost three lines at the bottom of the tallest card on the
        // page, on every load, for ever.
        weekFailed
            ? el('p', { class: 'control-hint control-hint--left', text: t('week.partial') })
            : null,
    ].filter(Boolean));
}

// Day | Week. Two buttons rather than a `<select>`: there are two of
// them, the current one is worth seeing without opening anything, and
// `aria-pressed` says which to a screen reader.
function viewToggle() {
    return el('div', { class: 'week-modes', role: 'group', 'aria-label': t('week.pickView') },
        ...[['day', 'week.day'], ['week', 'week.week']].map(([mode, key]) => el('button', {
            type: 'button',
            class: `week-mode${mode === viewMode ? ' week-mode--on' : ''}`,
            'aria-pressed': mode === viewMode ? 'true' : 'false',
            onclick: () => setViewMode(mode),
        }, t(key))));
}

// `<input type="date">` speaks one dialect and it is not the reader's:
// always `YYYY-MM-DD`, and always to be read back as a *local* date.
// `new Date("2026-09-10")` is UTC midnight, which in Japan is the 10th
// at nine in the morning and in Hawaii the 9th — hence the parts.
function isoDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function fromIsoDate(value) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!parts) return null;
    return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
}

// The week's dates, in words. The day has no line of its own — the
// date picker beside it is already showing that date.
function weekRangeText(span) {
    // The Saturday, not the Sunday after it: `to` is the exclusive end.
    const last = new Date(span.marks[span.days - 1]);
    const opts = { month: 'short', day: 'numeric' };
    return t('week.range', {
        from: span.from.toLocaleDateString(locale(), opts),
        to: last.toLocaleDateString(locale(), { ...opts, year: 'numeric' }),
    });
}

function weekBody(span, printers) {
    // Two columns that scroll as one: the printer names stay put and the
    // week scrolls under them on a narrow screen, because a bar with no
    // machine against it says nothing.
    const names = el('div', { class: 'week-names' },
        // The corner cell says what the column under it is for. It was
        // empty, and a column of machine names that is also the way a
        // machine is chosen has to say so somewhere — this is the one
        // place in the strip with nothing else in it.
        el('div', { class: 'week-names-head', text: t('week.pick') }),
        ...printers.map(weekNameCell));

    const rows = el('div', { class: 'week-rows' },
        ...printers.map((printer) => weekRow(printer, span)),
        weekOverlay(span));

    const track = el('div', { class: `week-track week-track--${viewMode}` },
        weekHead(span),
        rows,
        // The hovered instant, drawn over both the head and the rows so
        // the line meets the day it names. Empty until the pointer is
        // actually over the grid — and in the week there is no pointer
        // instant worth naming: a pixel there is a quarter of an hour,
        // a click on one means a *day*, and a blip promising 14:15
        // would be promising a precision the click does not have.
        span.days === 1
            ? el('div', { class: 'week-cursor', hidden: 'hidden' },
                el('span', { class: 'week-cursor-time' }))
            : null);

    if (span.days === 1) trackHover(rows, track, span);

    return el('div', { class: 'week-body' }, names,
        el('div', { class: 'week-scroll' }, track));
}

// --- the machine column ----------------------------------------------
//
// The names column is also the fleet's state. It used to be a plan of
// the room drawn in SVG above this strip, and the two said different
// halves of one thing: the plan knew a machine was printing and had a
// bar of how far through, the calendar knew whose booking that was.
// Reading either one meant looking at the other. The plan is gone and
// its job is done here — one colour per machine, the model under the
// name, the progress of whatever is running and out-of-service marked —
// on the row the booking is already drawn on. Open fault reports are the
// one thing that was marked here and no longer is: the count is on the
// admin page's Fault reports tab button, where it can be answered.
//
// Selecting works the same way it did on the plan: this is what a click
// on a machine means everywhere in this interface, and telemetry, the
// camera and the controls all follow `selectedPrinterId`.

function weekNameCell(printer) {
    const cell = el('div', {
        class: `week-name${printer.id === window.selectedPrinterId ? ' week-name--selected' : ''}`,
        'data-printer-id': printer.id,
        role: 'button',
        tabindex: '0',
        onclick: () => selectPrinter(printer.id),
        onkeydown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            selectPrinter(printer.id);
        },
    });
    fillNameCell(cell, printer);
    return cell;
}

// The contents of one machine cell, written into an element that
// already exists. Separate from building the cell because a telemetry
// frame arrives several times a minute and rebuilding the strip for one
// would throw away the reader's scroll position and close an open
// popup — `updateWeekStatus` patches these in place instead.
function fillNameCell(cell, printer) {
    const data = (window.fleetData || {})[printer.id];
    const kind = data ? statusKind(data) : 'unknown';
    // Only a live machine has a meaningful percentage: a stale frame
    // from a printer that has since been switched off would otherwise
    // leave a bar sitting at 63% for ever.
    const progress = data && data.online && data.progress
        ? Math.min(100, data.progress) : 0;

    cell.title = nameTooltip(printer, data);
    // Filtered: replaceChildren() takes nodes, not nulls, and appends a
    // literal "null" for each one it is given. el() forgives them; this
    // does not.
    cell.replaceChildren(...[
        // Out of service is drawn over the telemetry colour rather than
        // instead of it, exactly as the plan did: a machine being
        // repaired is still reporting, and "it is broken *and* it is
        // printing" is worth seeing.
        el('span', {
            class: `week-dot week-dot--${kind}`
                 + (printer.out_of_service ? ' week-dot--maintenance' : ''),
        }),
        el('span', { class: 'week-name-text' },
            el('span', { class: 'week-name-label', text: printerLabel(printer.id) }),
            printer.model
                ? el('span', { class: 'week-name-model', text: printer.model })
                : null),
        // Coloured by the same state the dot is, so a bar sitting at
        // 100% on a machine that has *finished* does not read as one
        // still going.
        progress
            ? el('span', { class: 'week-name-progress' },
                el('span', {
                    class: `week-name-progress-fill week-name-progress-fill--${kind}`,
                    style: `width: ${progress}%;`,
                }))
            : null,
    ].filter(Boolean));
}

// Everything the cell cannot fit, in the order the plan's tooltip said
// it — this is the same sentence, moved.
function nameTooltip(printer, data) {
    const bits = [printer.model ? `${printerLabel(printer.id)} (${printer.model})`
                                : printerLabel(printer.id)];
    if (printer.out_of_service) {
        bits.push(printer.maintenance_note
            ? `${t('maint.badge')}: ${printer.maintenance_note}`
            : t('maint.badge'));
    }
    // In the tooltip and not as a badge in the cell. The badge was a
    // number an operator could not act on from where it was drawn, and
    // it competed with the state colour and the progress sliver for a
    // cell that is a dot, a number and a model name wide. The count that
    // is acted on is on the admin page's Fault reports tab button; this
    // line is the machine-by-machine detail, kept for the hover that
    // already carries everything else the cell cannot fit.
    if (printer.open_incidents) {
        bits.push(t('incident.openCount', { count: printer.open_incidents }));
    }
    if (data) {
        bits.push(statusText(data));
        if (data.job_name) bits.push(data.job_name);
        if (data.online && data.progress) bits.push(`${data.progress}%`);
    }
    return bits.join(' · ');
}

// A telemetry frame changed something worth seeing. Called from the
// socket in shared.js, which is where the old plan was redrawn from.
function updateWeekStatus() {
    const panel = document.getElementById('week-panel');
    if (!panel) return;
    for (const printer of window.printers || []) {
        const cell = panel.querySelector(`.week-name[data-printer-id="${printer.id}"]`);
        if (cell) fillNameCell(cell, printer);
    }
}

// What the colours mean. It was under the plan; it belongs wherever the
// colours are.
//
// Two legends, because the strip draws two vocabularies at once and
// they are not the same question: the **machine** column is telemetry
// (is it printing, is it off) and the **grid** is bookings (is this
// slot mine, was it cut short, is it three slots drawn as one). One
// undifferentiated row of swatches would read as one scale, and the
// booking marks are not colours anyway — an outline, a hatch, a count.
const WEEK_LEGEND = ['printing', 'paused', 'finished', 'error', 'idle', 'offline'];

// Every way a bar can be drawn, in the order a reader meets them:
// the four states, then the two marks laid over them. `mine` and
// `stack` are given a base kind to sit on, or an outline with nothing
// inside it is a swatch of the page background.
const BOOKING_LEGEND = [
    { key: 'running', classes: 'week-bar--running' },
    { key: 'booked', classes: 'week-bar--booked' },
    { key: 'pending', classes: 'week-bar--pending' },
    { key: 'past', classes: 'week-bar--past' },
    { key: 'mine', classes: 'week-bar--booked week-bar--mine' },
    { key: 'stack', classes: 'week-bar--booked week-bar--group', count: 2 },
];

function weekLegend() {
    // A mark and the word for it are one thing, so they are one element.
    // `.week-legend` is a wrapping flex row: as loose siblings the mark
    // and its label were two flex items and wrapped apart, which on a
    // phone left a swatch at the end of one line and the word it means
    // at the start of the next.
    const item = (mark, text) => el('span', { class: 'legend-item' }, mark, ' ',
                                    el('span', { text }));
    return el('div', { class: 'week-legends' },
        el('p', { class: 'week-legend' },
            el('span', { class: 'week-legend-title', text: t('week.legend.machines') }),
            ...WEEK_LEGEND.map((state) => item(
                el('span', { class: `legend-swatch legend-swatch--${state}` }),
                t(`week.legend.${state}`)))),
        el('p', { class: 'week-legend' },
            el('span', { class: 'week-legend-title', text: t('week.legend.bookings') }),
            ...BOOKING_LEGEND.map((entry) => item(
                // The mark itself, drawn by the same classes the bar is
                // — `.week-bar--*` are all standalone selectors, so a
                // swatch wears them without inheriting the absolute
                // positioning `.week-bar` carries. Two copies of a hatch
                // would be two to keep in step.
                el('span', { class: `week-key ${entry.classes}` },
                    entry.count
                        ? el('span', { class: 'week-bar-count', text: String(entry.count) })
                        : null),
                t(`week.key.${entry.key}`)))));
}

// How coarsely the day's head is labelled. Every hour is a line on the
// grid; every third one is a heading, because a phone gives the whole
// day about three hundred pixels and twenty-four labels in that is a
// smear.
const HOUR_HEAD_STEP = 3;

function weekHead(span) {
    return el('div', { class: 'week-head' },
        ...(span.days === 1 ? hourHeadCells(span) : dayHeadCells(span)));
}

// The week's head. Each cell is a day and each day is a way in: the
// week answers *which* day, and the click that asks it is the one on
// the day's own name.
function dayHeadCells(span) {
    const today = new Date();
    return span.marks.slice(0, span.days).map((day, index) => {
        const left = fraction(day.getTime(), span) * 100;
        const right = fraction(span.marks[index + 1].getTime(), span) * 100;
        const isToday = day.toDateString() === today.toDateString();
        return el('div', {
            class: `week-day-head week-day-head--link${isToday ? ' week-day-head--today' : ''}`,
            style: `left: ${left}%; width: ${right - left}%;`,
            role: 'button',
            tabindex: '0',
            onclick: () => openDay(day),
            onkeydown: (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                openDay(day);
            },
            // The strip's headings carry no year; the hover does.
            ...stampAttrs(day),
        },
            el('span', { class: 'week-day-name', text: day.toLocaleDateString(locale(), { weekday: 'short' }) }),
            el('span', { class: 'week-day-date', text: day.toLocaleDateString(locale(), { month: 'numeric', day: 'numeric' }) }));
    });
}

// The day's head: the clock. No cell is marked as today — all of them
// are, or none is, and the date is on the line above.
function hourHeadCells(span) {
    const cells = [];
    for (let hour = 0; hour < 24; hour += HOUR_HEAD_STEP) {
        // setHours() rather than adding milliseconds, for the same
        // reason weekBoundaries uses setDate: a day with a clock change
        // in it is 23 or 25 hours long and the columns follow the clock.
        const from = new Date(span.from);
        from.setHours(hour, 0, 0, 0);
        const to = new Date(span.from);
        to.setHours(hour + HOUR_HEAD_STEP, 0, 0, 0);
        const left = fraction(from.getTime(), span) * 100;
        const right = fraction(to.getTime(), span) * 100;
        cells.push(el('div', {
            class: 'week-day-head week-hour-head',
            style: `left: ${left}%; width: ${right - left}%;`,
            ...stampAttrs(from),
        }, el('span', { class: 'week-day-name' },
            el('span', { text: String(hour).padStart(2, '0') }),
            // The minutes are always `:00` — they are there so the scale
            // reads as a clock rather than as a count of something. On a
            // phone the whole day is about 250px of grid and these eight
            // cells are ~30px each, which is narrower than "00:00" needs,
            // so the label was cut mid-character. Its own element, so the
            // stylesheet can drop it there: `00 03 06 …` still reads as a
            // clock and fits. Nothing measures this text.
            el('span', { class: 'week-hour-minutes', text: ':00' }))));
    }
    return cells;
}

// Day boundaries, the six-hourly ticks and the "now" line, in one layer
// over the rows. Drawn once rather than per row, and transparent to the
// mouse so that clicking a free stretch still books it.
function weekOverlay(span) {
    const lines = [];
    const rule = (at, hard) => lines.push(el('div', {
        class: `week-line week-line--${hard ? 'day' : 'hour'}`,
        style: `left: ${fraction(at.getTime(), span) * 100}%;`,
    }));

    if (span.days > 1) {
        span.marks.slice(1, span.days).forEach((mark) => rule(mark, true));
        span.marks.slice(0, span.days).forEach((day) => {
            [6, 12, 18].forEach((hour) => {
                const at = new Date(day);
                at.setHours(hour, 0, 0, 0);
                rule(at, false);
            });
        });
    } else {
        // Every hour, with the ones the head names drawn as the harder
        // rule — so a heading and the line under it are the same edge.
        for (let hour = 1; hour < 24; hour += 1) {
            const at = new Date(span.from);
            at.setHours(hour, 0, 0, 0);
            rule(at, hour % HOUR_HEAD_STEP === 0);
        }
    }

    // Only in the day. In the week the line lands inside a column a
    // hundred and fifty pixels wide and says no more than the shading
    // on today's heading already does, while crossing every row of the
    // grid to say it.
    const now = Date.now();
    const showNow = span.days === 1
        && now >= span.from.getTime() && now < span.to.getTime();
    return el('div', { class: 'week-overlay' }, ...lines,
        showNow
            ? el('div', {
                class: 'week-now', title: t('week.now'),
                style: `left: ${fraction(now, span) * 100}%;`,
            })
            : null);
}

// The narrowest a bar may be drawn, as a percentage of what is on
// screen. A bar is an interval and it should look like one — but a
// twenty-minute booking in a week that fits the page is two pixels of
// nothing, unreadable and unhittable, so short ones are widened to a
// floor. Roughly three hours of a week and a quarter of an hour of a
// day, which is about twenty pixels either way on a laptop.
const MIN_BAR_PCT = { week: 2, day: 0.7 };

// How close two widened bars have to be before they are drawn as one
// block. Not zero: two bookings a few minutes apart draw as one bar
// with a hairline crack in it, which reads as one booking and is worse
// than saying "2" honestly.
const MERGE_GAP_PCT = 0.4;

function minBarPct(span) {
    return span.days > 1 ? MIN_BAR_PCT.week : MIN_BAR_PCT.day;
}

// Where one booking's bar goes, floor applied. A bar that would be
// pushed off the right-hand edge by the floor is moved left instead of
// being allowed to overflow the track: the last hour of the span is
// where a booking most often ends.
function barGeometry(record, span) {
    const min = minBarPct(span);
    let left = fraction(new Date(record.start_time).getTime(), span) * 100;
    let right = fraction(barEnd(record), span) * 100;
    if (right - left < min) right = left + min;
    if (right > 100) {
        right = 100;
        left = Math.max(0, right - min);
    }
    return { left, right };
}

// One row's bars, widened and then merged where they touch. Pure over
// its arguments — no clock, no DOM — because what it decides is the
// difference between three bookings and one block saying "3", and that
// is worth a test that does not need a browser full of live rows.
//
// Overlap is possible on one machine even though two *approved*
// bookings cannot overlap: a pending request sits on top of whatever
// it is asking to share the afternoon with.
function groupBars(records, span) {
    const items = records
        .map((record) => ({ record, ...barGeometry(record, span) }))
        .sort((a, b) => a.left - b.left || a.right - b.right);

    const groups = [];
    for (const item of items) {
        const last = groups[groups.length - 1];
        if (last && item.left <= last.right + MERGE_GAP_PCT) {
            last.right = Math.max(last.right, item.right);
            last.items.push(item);
        } else {
            groups.push({ left: item.left, right: item.right, items: [item] });
        }
    }
    return groups;
}

function weekRow(printer, span) {
    const records = weekRows
        .filter((record) => record.printer_id === printer.id)
        .filter(worthABar)
        .filter((record) => barEnd(record) > span.from.getTime()
                         && new Date(record.start_time).getTime() < span.to.getTime())
        .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

    // Merging is the week's answer to not having room, and the day is
    // the room: there, every booking is its own bar however short.
    const bars = span.days > 1
        ? groupBars(records, span).map((group) => (group.items.length === 1
            ? weekBar(group.items[0].record, span, group)
            : weekGroupBar(group, printer.id, span)))
        : records.map((record) => weekBar(record, span));

    const row = el('div', {
        class: `week-row${printer.id === window.selectedPrinterId ? ' week-row--selected' : ''}`,
        onclick: (event) => bookFromClick(event, printer.id, span),
    }, ...bars);
    return row;
}

// Four things a reader tells apart at a glance, and no more: it is
// running, it is booked, it is waiting for an administrator, it is
// over. Anything finer belongs in the details.
function barKind(record) {
    const start = new Date(record.start_time).getTime();
    const end = barEnd(record);
    const now = Date.now();
    if (endedEarly(record)) return 'past';
    if (record.status === 'pending') return 'pending';
    if (start <= now && end > now) return 'running';
    if (end <= now) return 'past';
    return 'booked';
}

// A block of several takes the colour of the liveliest thing in it: a
// machine that is running right now must not read as an afternoon of
// history because two finished slots were merged in with it.
const KIND_RANK = ['running', 'pending', 'booked', 'past'];

function groupKind(group) {
    const kinds = new Set(group.items.map((item) => barKind(item.record)));
    return KIND_RANK.find((kind) => kinds.has(kind)) || 'booked';
}

// Several bookings drawn as one, carrying how many. It does not try to
// say whose they are — that is what it has no room for — so it says
// the one thing it can and opens the day where the question can be
// answered properly.
function weekGroupBar(group, printerId, span) {
    const count = group.items.length;
    const mine = typeof isMine === 'function'
        && group.items.some((item) => isMine(item.record));

    return el('div', {
        class: `week-bar week-bar--${groupKind(group)} week-bar--group`
             + `${mine ? ' week-bar--mine' : ''}`,
        style: `left: ${group.left}%; width: ${group.right - group.left}%;`,
        title: t('week.stack', { count }),
        tabindex: '0',
        role: 'button',
        onclick: (event) => {
            event.stopPropagation();
            selectPrinter(printerId);
            openDay(stackDay(group, span));
        },
        onkeydown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            selectPrinter(printerId);
            openDay(stackDay(group, span));
        },
    }, el('span', { class: 'week-bar-count', text: String(count) }));
}

// Which day a block opens. The middle of the block rather than its
// first booking's start: a stack that begins at 23:40 on Tuesday is
// mostly Wednesday, and the reader pointed at the block, not at its
// left edge.
function stackDay(group, span) {
    const middle = span.from.getTime() + ((group.left + group.right) / 200) * span.ms;
    return startOfDay(new Date(middle));
}

function weekBar(record, span, geom) {
    const { left, right } = geom || barGeometry(record, span);
    const kind = barKind(record);

    const who = barWho(record);
    // isMine() is reserve.js's, and matches the same way the server
    // does — by stored id or by address, owner or member.
    const mine = typeof isMine === 'function' && isMine(record);

    const bar = el('div', {
        // No mark for a booking that stopped early. It used to be
        // hatched with a dashed open edge, on the reasoning that "this
        // ran and finished" and "this was cut short" are different
        // things two grey bars cannot tell apart — but nearly every
        // booking ends early, because filing the completion report is
        // what closes one, so the hatch was the normal case dressed as
        // the exception. The width still says how far it got, and the
        // details still say when.
        class: `week-bar week-bar--${kind}${mine ? ' week-bar--mine' : ''}`,
        style: `left: ${left}%; width: ${right - left}%;`,
        // The same lines the popup shows. A `title` is still worth
        // setting for a mouse — it costs nothing and needs no click —
        // but it is not the only way to read this any more.
        title: barLines(record).join('\n'),
        // Reachable and openable from a keyboard: the popup is the only
        // way to read a booking on a device with no pointer to hover.
        tabindex: '0',
        role: 'button',
        onclick: (event) => {
            // Not the row's handler as well: clicking a booking asks
            // about that machine, it does not start a new booking on
            // top of the one under the pointer.
            event.stopPropagation();
            openedFrom(record, event.currentTarget);
        },
        onkeydown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            openedFrom(record, event.currentTarget);
        },
    }, el('span', { class: 'week-bar-label', text: who }));
    return bar;
}

// Selecting the printer and opening the details, in that order and
// with the bar measured **first**.
//
// `selectPrinter` fires `printerSelected`, which this panel listens for
// and redraws on — so by the time the popup is placed, the bar the
// reader clicked has been replaced and its `getBoundingClientRect()` is
// all zeros. That put the popup in the top-left corner of the window
// with the right words in it, which is exactly the kind of failure a
// text assertion sails past.
function openedFrom(record, bar) {
    const at = bar.getBoundingClientRect();
    selectPrinter(record.printer_id);
    showBarPopup(record, at);
}

// Who the booking is for, as a person rather than as a stored id — the
// display name, then the address, then the raw id, which under token
// identity is an opaque Entra `oid` and is the last resort everywhere
// else in this interface too.
function barWho(record) {
    return record.user_display || record.user_email || record.user_name || t('week.someone');
}

// Everything the strip knows about one booking, in reading order. One
// list, two readers: the `title` a mouse gets for free, and the popup a
// finger gets on a tap — so the two can never say different things.
function barLines(record) {
    // Whoever the slot was shared with is named here too. The calendar
    // answers "who has this machine", and a member has it — the same
    // reasoning that puts the booker's address on a public bar rather
    // than only on their own card.
    const withThem = (record.members || [])
        .map((m) => m.display_name || m.email)
        .filter(Boolean)
        .join(', ');

    return [
        `${printerLabel(record.printer_id)} · ${barWho(record)}`,
        withThem ? `${t('reserve.sharedWith')}: ${withThem}` : null,
        slotRange(record.start_time, record.end_time),
        // An outstanding extension is on the public calendar as well: it
        // is the difference between "free at 18:00" and "free at 18:00
        // unless somebody says otherwise", and the next person to want
        // that machine is the one who needs to know.
        record.requested_end_time
            ? t('reserve.extendPending', { to: dayAndTime(new Date(record.requested_end_time)) })
            : null,
        statusWord(record),
        // What the bar's own width already says, said in words: this
        // booking was booked until one time and stopped holding the
        // machine at another.
        endedEarly(record)
            ? t('booking.endedAt', { time: dayAndTime(new Date(record.ended_at)) })
            : null,
        (materialAsked() && record.material) || null,
        filamentSourceLabel(record.filament_source),
        record.filename || null,
    ].filter(Boolean);
}

// --- the details popup ------------------------------------------------
//
// A `title` is a mouse-only affordance: a phone or a tablet has nothing
// to hover with, so on those the strip used to be bars with no way to
// find out what they were. The popup says the same lines on a tap, and
// on a click with a mouse as well — one behaviour for everybody rather
// than a touch special case that a desktop reader never discovers.
//
// It hangs off <body> rather than off the panel for two reasons: the
// week scroller clips its own overflow, and the panel is rebuilt every
// thirty seconds when the schedule is re-read, which would close a
// popup somebody is reading.

let weekPopup = null;

function showBarPopup(record, at) {
    closeBarPopup();

    const [head, ...rest] = barLines(record);
    weekPopup = el('div', { class: 'week-popup', role: 'dialog' },
        el('button', {
            type: 'button', class: 'week-popup-close',
            'aria-label': t('week.close'), title: t('week.close'),
            onclick: closeBarPopup,
        }, '×'),
        el('strong', { class: 'week-popup-title', text: head }),
        // barLines() puts the slot second, so it is the first of the
        // rest: that is the line whose hover carries the whole instant.
        ...rest.map((line, index) => el('div', {
            class: 'week-popup-line',
            ...(index === 0 ? stampAttrs(record.start_time, record.end_time) : {}),
            text: line,
        })),
        ledgerLink(record));
    document.body.append(weekPopup);

    placePopup(at);
    // Capture, so a click inside the popup itself is not one of these.
    document.addEventListener('pointerdown', closeOnOutside, true);
    document.addEventListener('keydown', closeOnEscape, true);
    // Anything that moves the bar moves the popup away from it, and a
    // popup pointing at nothing is worse than none: the week scroller,
    // the page, and a resize all close it.
    window.addEventListener('resize', closeBarPopup);
    window.addEventListener('scroll', closeBarPopup, true);
}

// The way from a bar to everything the ledger holds about that booking,
// for the one reader who has a ledger to open.
//
// The popup says what the calendar knows: machine, person, slot, status.
// The Reservations tab's card says the rest — purpose, file and plate,
// members, check-in, the completion report, the status dropdown, the
// times correction — and getting from one to the other meant switching
// tab, clearing the filters and searching for a name. `revealRecord`
// does all of it.
//
// Two guards, and both are the point. `mayActuate()` is the admin test
// this file already uses for everything else; `typeof revealRecord` is
// because the ledger lives in admin.js and the strip is drawn on both
// pages. An administrator is redirected off `/` by
// `sendAdminsToTheirPage()` before it settles, so in practice the two
// agree — but a button that throws `revealRecord is not defined` if that
// ever changes is not worth saving two lines.
function ledgerLink(record) {
    if (!mayActuate() || typeof revealRecord !== 'function') return null;
    return el('button', {
        type: 'button', class: 'week-popup-link',
        text: t('week.openInLedger'),
        onclick: () => {
            // Closed first: the popup is fixed to the viewport and hangs
            // off <body>, and switching to the ledger hides the strip
            // underneath it — leaving a popup pointing at nothing, which
            // is the one thing every other listener in here exists to
            // prevent.
            closeBarPopup();
            revealRecord(record.id);
        },
    });
}

// Under the bar when it fits, over it when it does not, and never off
// the side of a phone. Fixed positioning, so it is placed against the
// viewport rather than against a scroller that clips it.
//
// `bar` is a rectangle rather than an element on purpose: see
// `openedFrom` — the element it came from may no longer be in the page.
function placePopup(bar) {
    const box = weekPopup.getBoundingClientRect();
    const margin = 8;

    let left = bar.left;
    left = Math.min(left, window.innerWidth - box.width - margin);
    left = Math.max(margin, left);

    const below = bar.bottom + 6;
    const top = below + box.height + margin > window.innerHeight
        ? Math.max(margin, bar.top - box.height - 6)
        : below;

    weekPopup.style.left = `${Math.round(left)}px`;
    weekPopup.style.top = `${Math.round(top)}px`;
}

function closeBarPopup() {
    if (!weekPopup) return;
    weekPopup.remove();
    weekPopup = null;
    document.removeEventListener('pointerdown', closeOnOutside, true);
    document.removeEventListener('keydown', closeOnEscape, true);
    window.removeEventListener('resize', closeBarPopup);
    window.removeEventListener('scroll', closeBarPopup, true);
}

function closeOnOutside(event) {
    if (weekPopup && !weekPopup.contains(event.target)) closeBarPopup();
}

function closeOnEscape(event) {
    if (event.key === 'Escape') closeBarPopup();
}

// --- the time under the pointer ---------------------------------------
//
// Even one day across a panel is "where in the afternoon is this
// pixel", which nobody reads off a grid. A hairline follows the pointer
// with the instant it is over written at the top of it, snapped to the
// to the minute — so what the blip says is exactly the time a click
// there will hand the dialog, and not a value a minute or two off it
// that the form then quietly changes.
//
// The day only. `instantAt` is still used by the week, to work out
// which day was clicked, but nothing there draws a time.

// The instant under a pointer, to the minute. `box` is the grid's
// rectangle; passing it in rather than measuring here is what lets the
// click handler measure *before* selecting a printer, which rebuilds
// the panel and detaches the element it would have measured.
//
// It used to snap to `reservations.round_to_minutes` — the step the
// booking form's *duration* rounds to — back when a pixel was six
// minutes of a week and anything finer was a lie. One day across the
// panel is about a minute a pixel, so the pointer can say what it is
// actually over. Nothing downstream minds: `round_to_minutes` rounds
// how *long* a slot is, here and on the server, and a start is taken
// as typed (`openReserveDialog` hands `localInputValue` the instant it
// is given). The blip and the dialog still cannot disagree, because
// this is the one place either of them asks.
function instantAt(clientX, box, span) {
    if (box.width === 0) return null;
    const at = new Date(span.from.getTime()
        + ((clientX - box.left) / box.width) * span.ms);
    at.setSeconds(0, 0);
    return at;
}

// The blip's own words: the time to the step, and the day with it —
// a booking that runs past midnight puts the pointer on a day the
// heading above it does not name.
function cursorLabel(at) {
    return `${at.toLocaleDateString(locale(), { weekday: 'short' })} `
         + `${at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
}

// Wire the hairline to one repaint's elements. Re-bound on every
// repaint because both are thrown away with it; the listeners go with
// them, so there is nothing to remove.
function trackHover(rows, track, span) {
    const cursor = track.querySelector('.week-cursor');
    if (!cursor) return;
    const time = cursor.querySelector('.week-cursor-time');

    const move = (event) => {
        const at = instantAt(event.clientX, rows.getBoundingClientRect(), span);
        if (!at) return;
        const where = fraction(at.getTime(), span);
        cursor.hidden = false;
        cursor.style.left = `${where * 100}%`;
        // Sunday evening is against the right-hand edge of a track that
        // clips its overflow, so the label goes on the other side of the
        // hairline there rather than being cut in half.
        cursor.classList.toggle('week-cursor--flip', where > 0.94);
        time.textContent = cursorLabel(at);
    };

    rows.addEventListener('pointermove', move);
    rows.addEventListener('pointerdown', move);
    // Off the grid, off the page, or a finger lifted: a hairline left
    // behind names a time nobody is pointing at.
    rows.addEventListener('pointerleave', () => { cursor.hidden = true; });
    rows.addEventListener('pointercancel', () => { cursor.hidden = true; });
}

// Clicking an empty stretch opens the booking dialog for that machine,
// starting at the time under the pointer. The dialog is still the thing
// that books — this only saves picking the printer and typing the time.
//
// The row is measured **before** `selectPrinter`, for the reason
// `openedFrom` measures the bar first: selecting fires `printerSelected`,
// this panel redraws on it, and the row the reader clicked is detached
// by the time the handler continues. A detached element measures zero
// wide, `instantAt` refused it, and the whole of this quietly became
// "clicking the calendar selects a machine" — which is what the hint
// under the strip has been promising it does not.
function bookFromClick(event, printerId, span) {
    const at = instantAt(event.clientX, event.currentTarget.getBoundingClientRect(), span);
    selectPrinter(printerId);
    if (!at) return;

    // In the week a pixel is a quarter of an hour and a click on one
    // cannot honestly mean a time. It means a day: open it, where the
    // same click on the same stretch books at the minute it names.
    if (span.days > 1) {
        openDay(at);
        return;
    }

    if (typeof openReserveDialog !== 'function') return;
    // Never into the past: a booking cannot start before now, and
    // offering one is a form that refuses itself.
    openReserveDialog(printerId, at.getTime() > Date.now() ? at : null);
}

// --- navigation -------------------------------------------------------

// One screenful either way, whichever screenful that is.
function shiftView(direction) {
    const next = new Date(weekAnchor);
    next.setDate(next.getDate() + direction * daysShown());
    goToDate(next);
}

// A panel hidden with `display: none` lays out at zero width, and every
// bar in the grid is a percentage of a width. The tab switchers call
// this when the strip comes back so the grid is measured against the
// width it actually has.
function weekReposition() {
    renderWeekPanel();
}

function goToDate(date) {
    // The popup describes a booking in the span being left.
    closeBarPopup();
    weekAnchor = anchorFor(date);
    renderWeekPanel();   // the new frame at once, its rows when they land
    loadWeek();
}

// Open one day. The mode moves first and the anchor second, because
// `anchorFor` asks the mode which midnight it wants — the other order
// anchors a day to its Monday and draws the wrong week.
function openDay(date) {
    viewMode = 'day';
    goToDate(date);
}

// What the strip is showing, as functions rather than as the `let`s
// themselves. A top-level `let` in a classic script lives in the global
// *lexical* environment, not on `window`, and a driver evaluating
// script in a sandbox whose prototype is the window sees the function
// declarations here and none of the state — so `test/e2e.py` asking
// `viewMode` got a ReferenceError while `weekSpan` answered fine.
function weekView() {
    return viewMode;
}

function currentWeekSpan() {
    return weekSpan(weekAnchor);
}

function setViewMode(mode) {
    if (mode === viewMode) return;
    const showing = weekSpan(weekAnchor);   // the span being left
    viewMode = mode;
    // Going to the week: the week the day on screen is in, so pressing
    // Day again comes back to that same day.
    //
    // Going to the day: **today**, whenever today is one of the days
    // being left. `weekAnchor` is the week's Sunday, and opening a week
    // and pressing Day landed on Sunday — six days of history nobody
    // asked for. A week that does not contain today has no such day, so
    // that one opens at its first.
    const now = new Date();
    const inside = now >= showing.from && now < showing.to;
    goToDate(mode === 'day' && inside ? now : showing.from);
}

// --- wiring -----------------------------------------------------------

// The fleet is what the rows are, so the panel cannot draw before it.
document.addEventListener('printersLoaded', () => {
    renderWeekPanel();
    loadWeek();
});
// A booking made, approved or cancelled anywhere on the page shows up
// here without a reload. reserve.js polls the live list every 30 s and
// fires this, so the week follows the same clock rather than adding one.
document.addEventListener('reservationsChanged', loadWeek);
document.addEventListener('printerSelected', renderWeekPanel);
document.addEventListener('languageChanged', renderWeekPanel);

renderWeekPanel();
