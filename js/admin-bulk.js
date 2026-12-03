// Booking a grid: several machines, several days, one press.
//
// The ordinary booking dialog books one machine at one time, which is
// right for the person it was built for — a student with a plate. It is
// the wrong shape for the other half of the workshop's actual bookings:
// a class that needs five machines on four afternoons, or a technician
// blocking the whole fleet out for a maintenance morning. Done through
// that dialog those are twenty passes over a form whose every field is
// identical except two, and twenty chances to spell the course code
// differently — so the ledger ends up with four spellings of one class
// and nobody can answer "what did 26KXX use this term".
//
// ## What this is, and is not
//
// It is a **cross product**: the printers you tick, by the days you tick,
// at one time of day, for one length. Not a list of arbitrary slots —
// that is what the ordinary dialog is for, and a grid that could express
// anything would need the same fields filled in per row again.
//
// It creates **approved** bookings, whatever `reservations.auto_approve`
// says, and the server does the same. The queue exists so that an
// administrator decides; this is one deciding, and writing twenty rows
// into a queue for the same person to approve twenty times is a workflow
// with no step in it.
//
// It carries **no file and no plate**, and `reservations.require_file` is
// deliberately not applied to it. That rule means "book the machine for
// the thing you are actually going to print", which is a rule about a
// student's own print; an administrator holding a machine for Thursday's
// class has no plate yet and should not have to invent one.
//
// ## Conflicts are shown, never silent
//
// In a grid of five machines by four days, one machine already booked on
// one afternoon is the normal case. Refusing all twenty over it would
// leave the operator to work out which one and re-enter the rest by
// hand, so the server makes the ones it can and returns every slot it
// could not with the reason — and this dialog lists them rather than
// reporting a count. "All or nothing" is there for the case where the
// grid only means anything whole (a room booked for an exam), and it
// writes nothing at all when it cannot be satisfied.

// --- state -----------------------------------------------------------

let bulkDialog = null;
let bulkFields = null;

// Which printers are ticked, by id. Kept outside the DOM so that a
// redraw after the fleet loads cannot silently drop a selection.
const bulkPrinters = new Set();

// Which weekdays are ticked, as `Date.getDay()` numbers (0 = Sunday).
// Empty means every day in the range, which is what somebody who has not
// touched them means.
const bulkWeekdays = new Set();

// --- opening ---------------------------------------------------------

function openBulkDialog() {
    // Rebuilt on every open rather than reused. The dialog's body is
    // replaced by the result of the last press, so reopening a kept one
    // would show last time's receipt; and rebuilding is a few dozen
    // elements on a press somebody makes a handful of times a term. The
    // ordinary booking dialog is built once for the opposite reason —
    // it is opened constantly and holds a half-typed form.
    if (bulkDialog) {
        bulkDialog.remove();
        bulkDialog = null;
        bulkFields = null;
    }
    buildBulkDialog();

    bulkPrinters.clear();
    bulkWeekdays.clear();

    // Everything the dialog needs that it might not have yet: the
    // material list and the slot bounds come from the same settings
    // endpoint the ordinary dialog uses.
    if (typeof loadReservationSettings === 'function') {
        loadReservationSettings().then(() => {
            fillBulkMaterials();
            fillBulkDuration();
            paintBulkSummary();
        });
    }

    const today = new Date();
    bulkFields.from.value = bulkDateValue(today);
    bulkFields.to.value = bulkDateValue(today);
    bulkFields.from.min = bulkDateValue(today);
    bulkFields.to.min = bulkDateValue(today);
    bulkFields.time.value = '09:00';
    bulkFields.purpose.value = '';
    bulkFields.onBehalf.value = '';
    bulkFields.allOrNothing.checked = false;

    renderBulkPrinters();
    renderBulkWeekdays();
    fillBulkMaterials();
    fillBulkDuration();
    fillBulkPeople();
    paintBulkSummary();

    bulkDialog.showModal();
}

// `<input type="date">` wants wall-clock text with no zone, which is
// exactly what toISOString() does not give.
function bulkDateValue(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// --- the form --------------------------------------------------------

function buildBulkDialog() {
    if (bulkDialog) return;

    const printerMount = el('div', { class: 'bulk-grid', id: 'bulk-printers' });
    const weekdayMount = el('div', { class: 'bulk-days', id: 'bulk-weekdays' });

    const from = el('input', { type: 'date', id: 'bulk-from', required: 'required',
                               onchange: paintBulkSummary });
    const to = el('input', { type: 'date', id: 'bulk-to', required: 'required',
                             onchange: paintBulkSummary });
    const time = el('input', { type: 'time', id: 'bulk-time', required: 'required',
                               onchange: paintBulkSummary });
    const minutes = el('input', { type: 'number', id: 'bulk-minutes', required: 'required',
                                  min: '1', step: '5', oninput: paintBulkSummary });

    const purpose = el('input', {
        type: 'text', id: 'bulk-purpose', required: 'required', maxlength: '200',
        placeholder: t('bulk.purposePlaceholder'),
    });
    const material = el('select', { id: 'bulk-material', required: 'required' });
    const filamentSource = el('select', { id: 'bulk-filament-source', required: 'required' });

    // The same control the ordinary dialog carries, and empty means the
    // same thing: the administrator themselves. A pre-filled box would
    // have to be cleared to book for yourself, and a box you must clear
    // is a box people forget to clear.
    const onBehalfList = el('datalist', { id: 'bulk-people-list' });
    const onBehalf = el('input', {
        type: 'email', id: 'bulk-on-behalf', list: 'bulk-people-list', autocomplete: 'off',
        placeholder: t('reserve.onBehalfPlaceholder'),
    });
    const onBehalfHint = el('small', { class: 'form-hint', hidden: 'hidden' });
    if (typeof watchPersonField === 'function') watchPersonField(onBehalf, onBehalfHint);

    const allOrNothing = el('input', { type: 'checkbox', id: 'bulk-all-or-nothing' });

    const summary = el('p', { class: 'form-hint', id: 'bulk-summary' });
    const submit = el('button', { type: 'submit', class: 'approve' }, t('bulk.submit'));

    const body = el('div', { class: 'reserve-body', id: 'bulk-body' },
        // Machines first: it is the field that decides how big everything
        // below it is, and it is the one an operator changes most.
        el('div', { class: 'form-group' },
            el('div', { class: 'panel-header-row' },
                el('label', { text: t('bulk.printers') }),
                el('button', {
                    type: 'button', class: 'link-button', id: 'bulk-printers-all',
                    onclick: toggleAllBulkPrinters,
                }, t('bulk.selectAll')),
            ),
            printerMount,
        ),
        el('div', { class: 'form-group' },
            el('label', { for: 'bulk-from', text: t('bulk.dates') }),
            el('div', { class: 'bulk-row' },
                from,
                el('span', { class: 'reserve-unit', text: t('bulk.toDate') }),
                to,
            ),
            el('small', { class: 'form-hint', text: t('bulk.weekdaysBlurb') }),
            weekdayMount,
        ),
        el('div', { class: 'form-group' },
            el('label', { for: 'bulk-time', text: t('bulk.timeOfDay') }),
            el('div', { class: 'bulk-row' },
                time,
                el('span', { class: 'reserve-unit', text: t('bulk.forLength') }),
                minutes,
                el('span', { class: 'reserve-unit', text: t('reserve.minutesUnit') }),
            ),
        ),
        el('div', { class: 'form-group' },
            el('label', { for: 'bulk-purpose', text: t('reserve.purpose') }),
            purpose,
        ),
        // Drawn only while `materialAsked()` is on, the same as the
        // ordinary dialog's. The select is still built, so nothing that
        // reads `bulkFields.material` has to know.
        materialAsked()
            ? el('div', { class: 'form-group' },
                el('label', { for: 'bulk-material', text: t('reserve.material') }),
                material,
            )
            : null,
        el('div', { class: 'form-group' },
            el('label', { for: 'bulk-filament-source', text: t('reserve.filamentSource') }),
            filamentSource,
        ),
        el('div', { class: 'form-group' },
            el('label', { for: 'bulk-on-behalf', text: t('bulk.onBehalf') }),
            onBehalf,
            onBehalfList,
            el('small', { class: 'form-hint', text: t('bulk.onBehalfBlurb') }),
            onBehalfHint,
        ),
        el('div', { class: 'form-group' },
            el('label', { class: 'print-check' },
                allOrNothing,
                el('span', { text: t('bulk.allOrNothing') }),
            ),
            el('small', { class: 'form-hint', text: t('bulk.allOrNothingBlurb') }),
        ),
        summary,
    );

    const form = el('form', { class: 'reserve-form', onsubmit: submitBulk },
        el('div', { class: 'reserve-head' },
            el('h3', { class: 'panel-heading', text: t('bulk.heading') }),
            el('button', {
                type: 'button', class: 'reserve-close', 'aria-label': t('common.close'),
                onclick: () => bulkDialog.close(),
            }, '×'),
        ),
        body,
        el('div', { class: 'reserve-actions', id: 'bulk-actions' },
            el('button', {
                type: 'button', class: 'control-btn control-btn--secondary',
                onclick: () => bulkDialog.close(),
            }, t('reserve.cancel')),
            submit,
        ),
    );

    bulkDialog = el('dialog', { class: 'reserve-dialog bulk-dialog' }, form);
    document.body.appendChild(bulkDialog);

    bulkFields = {
        form, body, summary, submit,
        printerMount, weekdayMount,
        from, to, time, minutes,
        purpose, material, filamentSource,
        onBehalf, onBehalfList, allOrNothing,
    };
}

// --- the machines ----------------------------------------------------

function renderBulkPrinters() {
    if (!bulkFields) return;
    const mount = bulkFields.printerMount;
    const fleet = window.printers || [];
    if (fleet.length === 0) {
        mount.replaceChildren(el('p', { class: 'form-hint', text: t('common.loading') }));
        return;
    }

    mount.replaceChildren(...fleet.map((printer) => {
        // Out of service is drawn here rather than left to the server's
        // refusal: an operator ticking nine boxes should see which of
        // them cannot be booked before they press the button, not
        // afterwards in a list of skipped slots.
        const blocked = !!printer.out_of_service;
        const box = el('input', {
            type: 'checkbox',
            checked: bulkPrinters.has(printer.id) ? 'checked' : null,
            disabled: blocked ? 'disabled' : null,
            onchange: (e) => {
                if (e.target.checked) bulkPrinters.add(printer.id);
                else bulkPrinters.delete(printer.id);
                paintBulkSummary();
            },
        });
        return el('label', { class: `print-check${blocked ? ' print-check--off' : ''}` },
            box,
            el('span', { text: printerLabel(printer.id) }),
            blocked ? el('span', { class: 'badge badge--idle', text: t('maint.badge') }) : null,
        );
    }));
}

function toggleAllBulkPrinters() {
    const fleet = (window.printers || []).filter((p) => !p.out_of_service);
    const allOn = fleet.length > 0 && fleet.every((p) => bulkPrinters.has(p.id));
    bulkPrinters.clear();
    if (!allOn) fleet.forEach((p) => bulkPrinters.add(p.id));
    renderBulkPrinters();
    paintBulkSummary();
}

// --- the days --------------------------------------------------------

// Sunday-first, matching `Date.getDay()` and the calendars on the wall
// here. Labelled by the browser rather than by a table of seven strings
// per language: `Intl` already knows both, and a hand-written list is a
// list to keep in step for no gain.
function renderBulkWeekdays() {
    if (!bulkFields) return;
    const fmt = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
    // Any Sunday will do; 2026-01-04 is one.
    const sunday = new Date(2026, 0, 4);

    bulkFields.weekdayMount.replaceChildren(...[0, 1, 2, 3, 4, 5, 6].map((day) => {
        const when = new Date(sunday);
        when.setDate(sunday.getDate() + day);
        return el('label', { class: 'print-check' },
            el('input', {
                type: 'checkbox',
                checked: bulkWeekdays.has(day) ? 'checked' : null,
                onchange: (e) => {
                    if (e.target.checked) bulkWeekdays.add(day);
                    else bulkWeekdays.delete(day);
                    paintBulkSummary();
                },
            }),
            el('span', { text: fmt.format(when) }),
        );
    }));
}

// Every day in the chosen range that passes the weekday filter, at the
// chosen time, as real `Date`s in the reader's own zone.
//
// An empty weekday set means every day: somebody who has not touched
// those boxes has not asked to exclude anything, and reading it as
// "no days" would produce an empty grid with nothing on screen to
// explain it.
function bulkDates() {
    const from = bulkFields.from.value;
    const to = bulkFields.to.value;
    const time = bulkFields.time.value;
    if (!from || !to || !time) return [];

    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    if ([fy, fm, fd, ty, tm, td, hh, mm].some((n) => !Number.isFinite(n))) return [];

    const out = [];
    const cursor = new Date(fy, fm - 1, fd, hh, mm, 0, 0);
    const last = new Date(ty, tm - 1, td, hh, mm, 0, 0);
    // A guard rather than a limit: the server's own cap is what refuses
    // an oversized grid with a sentence. This only stops a mistyped year
    // spinning the browser.
    let guard = 0;
    while (cursor <= last && guard < 400) {
        guard += 1;
        if (bulkWeekdays.size === 0 || bulkWeekdays.has(cursor.getDay())) {
            out.push(new Date(cursor));
        }
        cursor.setDate(cursor.getDate() + 1);
    }
    return out;
}

// --- the fields shared with the ordinary dialog ----------------------

function fillBulkMaterials() {
    if (!bulkFields) return;
    const list = (bookingSettings().materials || []);
    bulkFields.material.replaceChildren(
        el('option', { value: '', text: t('reserve.pickMaterial') }),
        ...list.map((name) => el('option', { value: name, text: name })),
    );
    bulkFields.filamentSource.replaceChildren(
        el('option', { value: '', text: t('reserve.pickFilamentSource') }),
        el('option', { value: 'own', text: t('reserve.filamentOwn') }),
        el('option', { value: 'university', text: t('reserve.filamentUniversity') }),
    );
}

// The same suggestion list the ordinary dialog offers under
// "Reservation under": everybody the directory has seen (migration
// 0015). Loaded once by shared.js and read here, so the two boxes cannot
// offer different people.
function fillBulkPeople() {
    if (!bulkFields) return;
    const directory = window.peopleDirectory || { people: [] };
    if (!directory.loaded && typeof loadPeopleDirectory === 'function') {
        loadPeopleDirectory().then(fillBulkPeople);
    }
    bulkFields.onBehalfList.replaceChildren(...(directory.people || [])
        .filter((person) => person.email)
        .map((person) => el('option', {
            value: person.email,
            label: person.display_name || person.email,
        })));
}

function fillBulkDuration() {
    if (!bulkFields) return;
    const s = bookingSettings();
    bulkFields.minutes.min = String(Math.max(1, s.min_slot_minutes));
    bulkFields.minutes.max = String(s.max_slot_hours * 60);
    bulkFields.minutes.step = String(Math.max(1, s.round_to_minutes));
    if (!bulkFields.minutes.value) {
        bulkFields.minutes.value = String(s.default_slot_minutes);
    }
}

// --- what this press will do -----------------------------------------
//
// Said before the button is pressed rather than after. A grid is the one
// booking form where the number of things about to happen is not obvious
// from looking at it, and "20 bookings" is the fact somebody needs in
// order to notice they meant 4.
function paintBulkSummary() {
    if (!bulkFields) return;
    const printers = bulkPrinters.size;
    const days = bulkDates().length;
    const total = printers * days;

    bulkFields.summary.classList.toggle('form-hint--warn', total > BULK_MAX);
    if (printers === 0 || days === 0) {
        bulkFields.summary.textContent = t('bulk.summaryEmpty');
        bulkFields.submit.disabled = true;
        return;
    }
    bulkFields.submit.disabled = total > BULK_MAX;
    bulkFields.summary.textContent = total > BULK_MAX
        ? t('bulk.summaryTooMany', { count: total, max: BULK_MAX })
        : t('bulk.summary', { count: total, printers, days });
}

// Mirrors MAX_BULK_SLOTS in routes/reservations.rs. The same standing
// arrangement as `slot_minutes_for` / `suggestedMinutes()`: change one
// and change the other, or the dialog offers a grid the server refuses.
const BULK_MAX = 200;

// --- sending it ------------------------------------------------------

async function submitBulk(event) {
    event.preventDefault();

    const printerIds = [...bulkPrinters];
    const dates = bulkDates();
    if (printerIds.length === 0 || dates.length === 0) return;

    const body = {
        printer_ids: printerIds,
        // The browser resolves "09:00 on these four days" into
        // instants, exactly as the ordinary dialog does, so the
        // operator's own time zone is settled before the server
        // sees it.
        starts: dates.map((d) => d.toISOString()),
        duration_minutes: Number(bulkFields.minutes.value),
        purpose: bulkFields.purpose.value,
        // Left out entirely while the question is hidden, so
        // the server stores none rather than one nobody chose.
        ...(materialAsked() ? { material: bulkFields.material.value } : {}),
        filament_source: bulkFields.filamentSource.value,
        on_behalf_of: bulkFields.onBehalf.value.trim() || null,
        all_or_nothing: bulkFields.allOrNothing.checked,
    };

    // Booked under somebody else while AWS e-mail is off: the server's
    // one summary e-mail to them is not sent, so the bookings are made
    // from the e-mail gate and the administrator sends it (`mailGate`).
    const self = ((window.me && window.me.email) || '').toLowerCase();
    if (body.on_behalf_of && body.on_behalf_of.toLowerCase() !== self && await awsMailOff()) {
        await mailGate({
            to: body.on_behalf_of,
            button: t('mailGate.button.bookedFor'),
            action: async () => {
                const result = await postBulk(body);
                if (!result) return null;
                showBulkResult(result);
                // Nothing booked: nothing to tell anybody.
                return (result.created || []).length ? result : null;
            },
            url: (result) => bulkNoticeUrl(body.on_behalf_of, body, result.created),
        });
        return;
    }

    const result = await postBulk(body);
    if (result) showBulkResult(result);
}

// The POST, shared by the plain press and the e-mail gate. The result,
// or null after saying why it failed.
async function postBulk(body) {
    bulkFields.submit.disabled = true;
    try {
        const response = await fetch('/api/admin/reservations/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!response.ok) {
            showToast(t('bulk.failed', { reason: (await response.text()).trim() }), 'error');
            bulkFields.submit.disabled = false;
            return null;
        }
        const result = await response.json();

        // Everything that draws a booking. The week strip and the
        // schedule are the two an operator looks at straight after.
        if (typeof loadReservations === 'function') loadReservations();
        if (typeof loadRecords === 'function') loadRecords();
        return result;
    } catch (error) {
        console.error('Could not make those bookings:', error);
        showToast(t('common.noServer'), 'error');
        bulkFields.submit.disabled = false;
        return null;
    }
}

// The dialog stays open on success and shows what happened.
//
// A toast saying "18 of 20 booked" would name a number and take the
// detail away with it; which two failed and why is the thing an operator
// has to act on, and it is gone the moment the toast fades.
function showBulkResult(result) {
    const created = result.created || [];
    const skipped = result.skipped || [];

    const parts = [
        el('p', { class: 'editor-status editor-status--ok',
                  text: result.booked_for
                      ? t('bulk.doneFor', { count: created.length, who: result.booked_for })
                      : t('bulk.done', { count: created.length }) }),
    ];

    if (created.length) {
        parts.push(el('h4', { class: 'reserve-subheading', text: t('bulk.createdHeading') }));
        parts.push(el('div', { class: 'booking-list' }, ...created.map((row) =>
            el('div', { class: 'booking-card' },
                el('div', { class: 'booking-card-body' },
                    el('div', { class: 'booking-card-head' },
                        el('strong', { text: printerLabel(row.printer_id) }),
                        el('span', { class: 'badge badge--finished', text: t('status.approved') }),
                    ),
                    el('div', { class: 'booking-card-when',
                                ...stampAttrs(row.start_time, row.end_time),
                                text: slotRange(row.start_time, row.end_time) }),
                ),
            ))));
    }

    if (skipped.length) {
        parts.push(el('h4', { class: 'reserve-subheading', text: t('bulk.skippedHeading') }));
        parts.push(el('p', { class: 'form-hint', text: t('bulk.skippedBlurb') }));
        parts.push(el('div', { class: 'booking-list' }, ...skipped.map((row) =>
            el('div', { class: 'booking-card' },
                el('div', { class: 'booking-card-body' },
                    el('div', { class: 'booking-card-head' },
                        el('strong', { text: printerLabel(row.printer_id) }),
                        el('span', { class: 'badge badge--error', text: t('bulk.skippedBadge') }),
                    ),
                    el('div', { class: 'booking-card-when',
                                ...stampAttrs(row.start_time),
                                text: dayAndTime(new Date(row.start_time)) }),
                    el('div', { class: 'booking-card-facts', text: row.reason }),
                ),
            ))));
    }

    bulkFields.body.replaceChildren(...parts);
    // The form is gone, so the buttons that acted on it go too: one way
    // out, and it is the same button whether the grid was whole or not.
    document.getElementById('bulk-actions').replaceChildren(
        el('button', {
            type: 'button', class: 'approve', onclick: () => bulkDialog.close(),
        }, t('common.close')),
        el('button', {
            type: 'button', class: 'control-btn control-btn--secondary',
            // Closed first: openBulkDialog() replaces the whole element,
            // and showModal() on a node already removed from the document
            // does nothing at all.
            onclick: () => { bulkDialog.close(); openBulkDialog(); },
        }, t('bulk.again')),
    );
}

// --- the button that opens it ----------------------------------------

// The fleet arriving after the dialog was opened — the ordinary case on
// a cold page — should fill the machine list rather than leave it saying
// "loading".
document.addEventListener('printersLoaded', () => {
    if (bulkFields) renderBulkPrinters();
});

document.getElementById('bulk-open')?.addEventListener('click', openBulkDialog);
