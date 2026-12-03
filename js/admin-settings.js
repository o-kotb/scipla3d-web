// The settings page: administrators, booking rules, and every file on
// the server.
//
// The layout editor next to these lives in js/admin-printers.js; it was
// here first, which is why this file is not called that.
//
// Everything is drawn from state held in this file rather than read back
// out of the DOM, so a language switch is a repaint (renderSettingsPanels)
// and never a reload — nothing half-typed is lost to pressing 日本語.

// What the server last told us. Null means "not fetched yet", which is
// different from "fetched and empty" and is drawn differently.
let adminList = null;
let bookingRules = null;
let allFiles = null;
let notificationSettings = null;

// The file panel is closed until somebody asks for it. Not a preference:
// every row carries the plate's own thumbnail, so drawing the list is
// nine printers' worth of PNGs over the tunnel, and the reason to open
// this tab is usually the administrator list or a booking rule. Opening
// it is what fetches the listing — `allFiles` stays null until then, and
// closing it again drops the images.
let filesShown = false;

// A pending add, kept across repaints so the language toggle does not
// eat what somebody was typing.
let adminDraft = '';

// The same, for the booking rules: the margin box while it is being
// retyped, and the material waiting to be added. Null on the margin
// means "show what the server last said"; a string means somebody is
// editing it and a repaint must not take the digits back.
let leewayDraft = null;
// One draft per automatic release, keyed by the field its box writes,
// because the two rules now have a number each and a repaint of one must
// not take the digits out of the other.
const idleDrafts = { auto_release_unused_minutes: null, auto_release_idle_minutes: null };
let materialDraft = '';

// --- loading ---------------------------------------------------------

// Called every time the tab is opened. Re-reading is cheap and the
// answer changes underneath you: an administrator confirms themselves
// by signing in somewhere else entirely.
function loadSettingsPanels() {
    renderSettingsPanels();
    loadAdmins();
    loadBookingRules();
    loadNotifications();
    if (filesShown) loadAllFiles();
}

function renderSettingsPanels() {
    renderAdminsPanel();
    renderBookingRulesPanel();
    renderNotificationsPanel();
    renderAllFilesPanel();
}

async function loadAdmins() {
    try {
        const response = await fetch('/api/admin/administrators');
        if (!response.ok) throw new Error(`${response.status}`);
        adminList = await response.json();
    } catch (error) {
        console.error('Could not read the administrator list:', error);
        adminList = null;
    }
    renderAdminsPanel();
}

async function loadBookingRules() {
    try {
        const response = await fetch('/api/admin/reservation-rules');
        if (!response.ok) throw new Error(`${response.status}`);
        bookingRules = await response.json();
    } catch (error) {
        console.error('Could not read the booking rules:', error);
        bookingRules = null;
    }
    renderBookingRulesPanel();
}

async function loadAllFiles() {
    try {
        // The same endpoint the print controls use, asked with
        // `?scope=all` — which only an admin is granted. Everywhere
        // else, this page included, the listing is the caller's own
        // files; seeing the whole spool is an act of administration and
        // this panel is where it is done.
        const response = await fetch('/api/files?scope=all');
        if (!response.ok) throw new Error(`${response.status}`);
        allFiles = await response.json();
    } catch (error) {
        console.error('Could not read the file list:', error);
        allFiles = null;
    }
    renderAllFilesPanel();
}

// --- administrators --------------------------------------------------
//
// Listed by e-mail address, because that is what a person can read, type
// and be asked for. Everything stored about them is an Entra object id —
// reservations, files and the audit log all key off it — and the two
// meet the first time the address signs in.
//
// There used to be a *pending* / *confirmed* badge on each row saying
// whether that had happened yet. It is gone, and what replaced it is the
// person's name: the directory records every sign-in
// (back/src/routes/people.rs), so a name here means they have been on
// the site and no name means they have not. Nothing waits on it either
// way — an address on this list grants admin rights the moment its owner
// signs in — so a badge was a workflow state for something that is not a
// workflow, and it read as a failure next to a colleague who uses the
// site daily. See back/src/routes/admin.rs.

function renderAdminsPanel() {
    const panel = document.getElementById('admins-panel');
    if (!panel) return;

    const parts = [
        el('h3', { class: 'panel-heading', text: t('admins.heading') }),
        el('p', { class: 'settings-blurb', text: t('admins.blurb') }),
    ];

    if (adminList === null) {
        parts.push(el('p', { class: 'editor-status editor-status--info', text: t('common.loading') }));
        panel.replaceChildren(...parts);
        return;
    }

    parts.push(el('ul', { class: 'admin-list' }, ...adminList.map(adminRow)));

    // The add field. `type=email` so a phone offers the right keyboard;
    // the server validates properly and is the one that decides.
    const input = el('input', {
        type: 'email',
        class: 'admin-add-input',
        value: adminDraft,
        placeholder: t('admins.addPlaceholder'),
        'aria-label': t('admins.addPlaceholder'),
        oninput: (e) => { adminDraft = e.target.value; },
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addAdmin(); }
        },
    });

    // Who the address belongs to, before it is added. A name here is the
    // check that used to be impossible: an address typed with a typo
    // adds an administrator who can never sign in, and nothing on the
    // page said so.
    const who = el('small', { class: 'form-hint', hidden: 'hidden' });
    watchPersonField(input, who);
    paintPersonHint(who, adminDraft);

    parts.push(el('div', { class: 'admin-add' },
        input,
        el('button', { type: 'button', class: 'approve', text: t('admins.add'), onclick: addAdmin }),
    ));
    parts.push(who);

    panel.replaceChildren(...parts);
}

function adminRow(entry) {
    // Name over address is the rule everywhere else in this interface,
    // but not here: the address *is* the entry — it is what was typed,
    // what is in config.toml, and what would be removed. The person goes
    // underneath it, and is the whole of the row's status.
    const sub = entry.display_name || entry.last_seen_at
        ? t('admins.seen', {
            name: entry.display_name || t('admins.noName'),
            date: shortDate(entry.last_seen_at),
        })
        : t('admins.neverSeen');

    return el('li', { class: 'admin-row' },
        el('div', { class: 'admin-row-main' },
            el('div', { class: 'admin-row-head' },
                el('span', { class: 'admin-email', text: entry.email }),
                entry.is_you ? el('span', { class: 'admin-badge admin-badge--you', text: t('admins.you') }) : null,
            ),
            el('div', {
                class: `admin-row-sub${entry.display_name ? '' : ' admin-row-sub--unknown'}`,
                ...stampAttrs(entry.last_seen_at),
                text: sub,
            }),
        ),
        el('button', {
            type: 'button',
            class: 'file-delete',
            title: t('admins.remove'),
            'aria-label': t('admins.removeAria', { email: entry.email }),
            onclick: () => removeAdmin(entry),
        }, '×'),
    );
}

function addAdmin() {
    const email = adminDraft.trim();
    if (!email) return;
    // Caught here as well as on the server, because a duplicate is the
    // one mistake worth answering instantly rather than round-tripping.
    if (adminList.some((a) => a.email.toLowerCase() === email.toLowerCase())) {
        showToast(t('admins.already', { email }), 'error');
        return;
    }
    saveAdmins([...adminList.map((a) => a.email), email], t('admins.added', { email }));
}

async function removeAdmin(entry) {
    // Removing yourself is allowed — handing over is a normal thing to
    // do — but it takes this page away from you the moment it saves, so
    // it is worth one question. The server refuses to empty the list
    // whatever this says.
    const question = entry.is_you ? t('admins.confirmRemoveSelf') : t('admins.confirmRemove', { email: entry.email });
    if (!await askConfirm(question, { kind: 'danger' })) return;

    saveAdmins(
        adminList.filter((a) => a.email !== entry.email).map((a) => a.email),
        t('admins.removed', { email: entry.email }),
    );
}

// The whole list is sent, never a diff — two people with this page open
// must not be able to interleave an add and a remove into a list that
// neither of them chose.
async function saveAdmins(admins, successMessage) {
    const panel = document.getElementById('admins-panel');
    for (const node of panel.querySelectorAll('button, input')) node.disabled = true;

    try {
        const response = await fetch('/api/admin/administrators', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ admins }),
        });
        if (!response.ok) {
            // The server's own sentence: it knows why, and it says so in
            // words meant for a person.
            showToast((await response.text()).trim() || t('admins.saveFailed'), 'error');
            await loadAdmins();
            return;
        }
        adminList = await response.json();
        adminDraft = '';
        renderAdminsPanel();
        showToast(successMessage, 'ok');
    } catch (error) {
        console.error('Could not save the administrator list:', error);
        showToast(t('common.noServer'), 'error');
        await loadAdmins();
    }
}

// --- booking rules ---------------------------------------------------

function renderBookingRulesPanel() {
    const panel = document.getElementById('booking-rules-panel');
    if (!panel) return;

    const parts = [
        el('h3', { class: 'panel-heading', text: t('rules.heading') }),
        el('p', { class: 'settings-blurb', text: t('rules.blurb') }),
    ];

    if (bookingRules === null) {
        parts.push(el('p', { class: 'editor-status editor-status--info', text: t('common.loading') }));
        panel.replaceChildren(...parts);
        return;
    }

    parts.push(
        ruleSwitch('auto_approve', t('rules.autoApprove'),
            bookingRules.auto_approve ? t('rules.autoApproveOn') : t('rules.autoApproveOff')),
        ruleSwitch('allow_custom_duration', t('rules.customDuration'),
            bookingRules.allow_custom_duration ? t('rules.customDurationOn') : t('rules.customDurationOff')),
        leewayRow(),
        // Two rules, two rows, no nesting. They answer two different
        // questions — nobody turned up, versus somebody turned up and
        // stopped using the machine — and the second used to be a
        // tick-box under the first forced to share its number.
        idleRuleRow('unused'),
        idleRuleRow('idle'),
    );
    // The material list is the settings half of a question that is
    // hidden everywhere else (`materialAsked()` in shared.js), and a
    // list nothing offers is a row that edits nothing. The row itself
    // and its two helpers stay for the flip back; the list in
    // `config.toml` is untouched and still goes back to the server
    // whole on every other save.
    if (materialAsked()) parts.push(materialsRow());

    panel.replaceChildren(...parts);
}

// The margin added to every print estimate.
//
// Flat minutes, not a percentage: what it pays for — walking over,
// clearing the last plate, a filament change — does not get longer
// because the print does. It saves on blur and on Enter rather than on
// every keystroke, because "3" is a state somebody passes through on
// their way to typing "30".
function leewayRow() {
    const shown = leewayDraft === null
        ? String(bookingRules.estimate_leeway_minutes)
        : leewayDraft;

    const input = el('input', {
        type: 'number',
        min: '0',
        max: '1440',
        step: '5',
        class: 'compact-input',
        value: shown,
        'aria-label': t('rules.leeway'),
        oninput: (e) => { leewayDraft = e.target.value; },
        onblur: () => commitLeeway(),
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
        },
    });

    return el('div', { class: 'settings-switch' },
        el('label', { class: 'form-label', text: t('rules.leeway') }),
        el('div', { class: 'reserve-duration' },
            input,
            el('span', { class: 'reserve-unit', text: t('rules.leewayUnit') }),
        ),
        el('p', { class: 'settings-switch-note', text: t('rules.leewayNote') }),
    );
}

function commitLeeway() {
    if (leewayDraft === null) return;
    const typed = Number(leewayDraft);
    leewayDraft = null;
    if (!Number.isFinite(typed) || typed < 0 || typed > 1440) {
        // The server would refuse it anyway; refusing here keeps the
        // number on screen equal to the number in the file.
        showToast(t('rules.saveFailed'), 'error');
        renderBookingRulesPanel();
        return;
    }
    const next = Math.round(typed);
    if (next === bookingRules.estimate_leeway_minutes) {
        renderBookingRulesPanel();
        return;
    }
    saveBookingRules('estimate_leeway_minutes', next);
}

// The two automatic releases, one row each.
//
// A tick-box with the minutes beside it, rather than a number where 0
// means off: a lone 0 in a box said "off" to nobody, and the number the
// workshop had settled on was lost the moment somebody switched the rule
// off. The box is kept — and kept saved — while the tick is out, so
// switching it back on restores the setting rather than a default.
//
// `unused` is a slot NOBODY CHECKED INTO: the machine was never switched
// on, nothing was printed, and the booking is `released`. `idle` is a
// slot somebody DID check into and then stopped using: that slot was
// used, so it closes `completed` with the §1.3 report still owed on it.
// Two rules, two switches, two numbers, chosen independently — one short
// no-show timer and a long attended one is a reasonable thing to want
// and used to be unsayable.
//
// The minutes save on blur and on Enter, like the margin above, and for
// the same reason: "3" is a state somebody passes through on the way to
// "30".
const IDLE_RULES = {
    unused: {
        on: 'auto_release_unused',
        minutes: 'auto_release_unused_minutes',
        label: 'rules.idleUnused',
        note: 'rules.idleUnusedNote',
        onText: 'rules.idleUnusedOn',
        offText: 'rules.idleUnusedOff',
    },
    idle: {
        on: 'auto_release_idle',
        minutes: 'auto_release_idle_minutes',
        label: 'rules.idleAttended',
        note: 'rules.idleAttendedNote',
        onText: 'rules.idleAttendedOn',
        offText: 'rules.idleAttendedOff',
    },
};

function idleRuleRow(which) {
    const rule = IDLE_RULES[which];
    const on = !!bookingRules[rule.on];
    const minutes = bookingRules[rule.minutes];
    const shown = idleDrafts[rule.minutes] === null
        ? String(minutes)
        : idleDrafts[rule.minutes];

    const input = el('input', {
        type: 'number',
        // 1, not 0: the tick-box is what switches this off now, and the
        // server refuses a zero for exactly that reason.
        min: '1',
        max: '1440',
        step: '5',
        class: 'compact-input',
        value: shown,
        'aria-label': t(rule.label),
        oninput: (e) => { idleDrafts[rule.minutes] = e.target.value; },
        onblur: () => commitIdleMinutes(rule.minutes),
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
        },
    });

    return el('div', { class: 'settings-switch' },
        el('div', { class: 'settings-switch-line' },
            el('label', { class: 'print-check' },
                el('input', {
                    type: 'checkbox',
                    checked: on ? 'checked' : null,
                    onchange: (e) => saveBookingRules(rule.on, e.target.checked),
                }),
                el('span', { text: t(rule.label) }),
            ),
            // Beside the tick-box, and only while it is ticked: a number
            // under an unticked rule is a setting that does nothing,
            // which is what the old lone 0 was.
            on
                ? el('div', { class: 'reserve-duration' },
                    input,
                    el('span', { class: 'reserve-unit', text: t('rules.leewayUnit') }),
                )
                : null,
        ),
        el('p', { class: 'settings-switch-note', text: on
            ? t(rule.onText, { minutes })
            : t(rule.offText) }),
        el('p', { class: 'settings-switch-note', text: t(rule.note) }),
    );
}

function commitIdleMinutes(field) {
    const draft = idleDrafts[field];
    if (draft === null) return;
    const typed = Number(draft);
    idleDrafts[field] = null;
    if (!Number.isFinite(typed) || typed < 1 || typed > 1440) {
        // The server would refuse it anyway; refusing here keeps the
        // number on screen equal to the number in the file.
        showToast(t('rules.saveFailed'), 'error');
        renderBookingRulesPanel();
        return;
    }
    const next = Math.round(typed);
    if (next === bookingRules[field]) {
        renderBookingRulesPanel();
        return;
    }
    saveBookingRules(field, next);
}

// What the booking form offers under "material".
//
// The list is the whole control: the server accepts nothing that is not
// on it. So it is edited the way the administrator list is — chips with
// a × and one add field — and it cannot be emptied, because a required
// field with no answers is a locked door rather than a smaller rule.
function materialsRow() {
    const materials = bookingRules.materials || [];

    const input = el('input', {
        type: 'text',
        class: 'admin-add-input',
        value: materialDraft,
        placeholder: t('rules.materialPlaceholder'),
        'aria-label': t('rules.materials'),
        oninput: (e) => { materialDraft = e.target.value; },
        onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addMaterial(); }
        },
    });

    return el('div', { class: 'settings-switch' },
        el('label', { class: 'form-label', text: t('rules.materials') }),
        el('div', { class: 'booking-members' }, ...materials.map((name) =>
            el('span', { class: 'member-chip' },
                el('span', { text: name }),
                el('button', {
                    type: 'button',
                    class: 'member-chip-remove',
                    'aria-label': t('rules.materialRemove', { material: name }),
                    onclick: () => saveBookingRules(
                        'materials', materials.filter((m) => m !== name)),
                }, '×'),
            ))),
        el('div', { class: 'admin-add' },
            input,
            el('button', {
                type: 'button', class: 'approve',
                text: t('rules.materialAdd'),
                onclick: addMaterial,
            }),
        ),
        el('p', { class: 'settings-switch-note', text: t('rules.materialsNote') }),
    );
}

function addMaterial() {
    const name = materialDraft.trim();
    if (name === '') return;
    const materials = bookingRules.materials || [];
    if (materials.some((m) => m.toLowerCase() === name.toLowerCase())) {
        materialDraft = '';
        renderBookingRulesPanel();
        return;
    }
    materialDraft = '';
    saveBookingRules('materials', [...materials, name]);
}

function ruleSwitch(field, label, explanation) {
    return el('div', { class: 'settings-switch' },
        el('label', { class: 'print-check' },
            el('input', {
                type: 'checkbox',
                checked: bookingRules[field] ? 'checked' : null,
                onchange: (e) => saveBookingRules(field, e.target.checked),
            }),
            el('span', { text: label }),
        ),
        el('p', { class: 'settings-switch-note', text: explanation }),
    );
}

// All four rules go in one call: the server owns them as a set, and a
// half-applied set is a state nobody asked for.
async function saveBookingRules(field, value) {
    const next = { ...bookingRules, [field]: value };
    const panel = document.getElementById('booking-rules-panel');
    for (const node of panel.querySelectorAll('input')) node.disabled = true;

    try {
        const response = await fetch('/api/admin/reservation-rules', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(next),
        });
        if (!response.ok) {
            showToast((await response.text()).trim() || t('rules.saveFailed'), 'error');
            await loadBookingRules();
            return;
        }
        bookingRules = await response.json();
        renderBookingRulesPanel();
        showToast(t('rules.saved'), 'ok');
        // The booking dialog reads these too, and somebody may have it
        // open on the other tab of this very page.
        document.dispatchEvent(new CustomEvent('reservationRulesChanged'));
    } catch (error) {
        console.error('Could not save the booking rules:', error);
        showToast(t('common.noServer'), 'error');
        await loadBookingRules();
    }
}

// --- notifications ---------------------------------------------------
//
// The switch, and the two numbers that say whether it is working. The
// credential is never shown: an operator needs to know that mail is
// going out and who from, and nothing on a web page needs an SES secret.
//
// `configured` is the honest half. The switch can be turned on with an
// empty credential in `config.toml`, and it is better to allow that and
// say so than to refuse a click for a reason invisible from the page.

async function loadNotifications() {
    try {
        const response = await fetch('/api/admin/notifications');
        if (!response.ok) throw new Error(`${response.status}`);
        notificationSettings = await response.json();
    } catch (error) {
        console.error('Could not read the notification settings:', error);
        notificationSettings = null;
    }
    // For `workshop_address`, which the off-state note names.
    if (typeof loadReservationSettings === 'function') await loadReservationSettings();
    renderNotificationsPanel();
}

function renderNotificationsPanel() {
    const panel = document.getElementById('notifications-panel');
    if (!panel) return;

    // AWS sending is dormant in this build (`notify::SES_AVAILABLE` on the
    // server): no card at all, rather than a switch that cannot be used.
    // The rest of this function is kept for the day it comes back.
    panel.hidden = !!(notificationSettings && notificationSettings.available === false);
    if (panel.hidden) return;

    const parts = [
        el('h3', { class: 'panel-heading', text: t('notify.heading') }),
        el('p', { class: 'settings-blurb', text: t('notify.blurb') }),
    ];

    if (notificationSettings === null) {
        parts.push(el('p', { class: 'editor-status editor-status--info', text: t('common.loading') }));
        panel.replaceChildren(...parts);
        return;
    }

    parts.push(
        el('div', { class: 'settings-switch' },
            el('label', { class: 'print-check' },
                el('input', {
                    type: 'checkbox',
                    checked: notificationSettings.enabled ? 'checked' : null,
                    onchange: (e) => saveNotifications(e.target.checked),
                }),
                el('span', { text: t('notify.checkbox') }),
            ),
            el('p', {
                class: 'settings-switch-note',
                text: notificationSettings.enabled ? t('notify.on') : t('notify.off'),
            }),
        ),
    );

    // Off is not silence any more: a student's booking dialog ends in a
    // mailto: to the workshop instead. Said here so the switch's cost is
    // visible. The address is the server's (`workshop_address`).
    const workshop = window.reservationSettings && window.reservationSettings.workshop_address;
    if (!notificationSettings.enabled && workshop) {
        parts.push(el('p', {
            class: 'settings-switch-note',
            text: t('notify.mailtoFallback', { address: workshop }),
        }));
    }

    // The sender, so an operator can see at a glance what a student
    // will find in their inbox.
    if (notificationSettings.from_address) {
        parts.push(el('p', {
            class: 'settings-switch-note',
            text: t('notify.sender', { sender: notificationSettings.from_address }),
        }));
    }

    // Turned on with nothing behind it: every message will queue and
    // fail, and nothing else on this page would say so.
    if (notificationSettings.enabled && !notificationSettings.configured) {
        parts.push(el('p', {
            class: 'editor-status editor-status--error',
            text: t('notify.notConfigured'),
        }));
    }

    // The outbox. `failed` is the number worth putting in front of
    // somebody — a notification nobody received is invisible everywhere
    // else in this system.
    if (notificationSettings.queued > 0) {
        parts.push(el('p', {
            class: 'editor-status editor-status--info',
            text: t('notify.queued', { count: notificationSettings.queued }),
        }));
    }
    if (notificationSettings.failed > 0) {
        parts.push(el('p', {
            class: 'editor-status editor-status--error',
            text: t('notify.failed', { count: notificationSettings.failed }),
        }));
    }

    panel.replaceChildren(...parts);
}

async function saveNotifications(enabled) {
    const panel = document.getElementById('notifications-panel');
    for (const node of panel.querySelectorAll('input')) node.disabled = true;

    try {
        const response = await fetch('/api/admin/notifications', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled }),
        });
        if (!response.ok) {
            showToast((await response.text()).trim() || t('notify.saveFailed'), 'error');
            await loadNotifications();
            return;
        }
        notificationSettings = await response.json();
        renderNotificationsPanel();
        showToast(t('rules.saved'), 'ok');
    } catch (error) {
        console.error('Could not save the notification switch:', error);
        showToast(t('common.noServer'), 'error');
        await loadNotifications();
    }
}

// --- every file on the server ----------------------------------------
//
// 導入方針 7.1 makes stored design data attributable to a named person,
// and this is where an operator acts on that: whose file it is, how much
// of the disk it is using, and the one button that removes it. The
// per-printer file list in the control panel only ever shows your own.

function renderAllFilesPanel() {
    const panel = document.getElementById('all-files-panel');
    if (!panel) return;

    const parts = [
        el('h3', { class: 'panel-heading', text: t('allFiles.heading') }),
        el('p', { class: 'settings-blurb', text: t('allFiles.blurb') }),
    ];

    if (!filesShown) {
        parts.push(el('button', {
            type: 'button',
            text: t('allFiles.show'),
            onclick: showAllFiles,
        }));
        panel.replaceChildren(...parts);
        return;
    }

    if (allFiles === null) {
        parts.push(el('p', { class: 'editor-status editor-status--info', text: t('common.loading') }));
        panel.replaceChildren(...parts);
        return;
    }

    const files = allFiles.files || [];
    if (files.length === 0) {
        parts.push(el('p', { class: 'control-hint control-hint--left', text: t('allFiles.none') }));
        parts.push(hideAllFilesButton());
        panel.replaceChildren(...parts);
        return;
    }

    // The total is the number an operator actually wants: "how much of
    // the disk is this feature using", not "how big is that one file".
    const bytes = files.reduce((sum, f) => sum + (f.size_bytes || 0), 0);
    parts.push(el('p', { class: 'editor-status editor-status--info', text: t('allFiles.total', {
        count: files.length,
        mb: mib(bytes),
        days: (allFiles.settings || {}).retention_days,
    }) }));

    parts.push(el('div', { class: 'file-list' }, ...files.map(allFilesRow)));
    parts.push(hideAllFilesButton());
    panel.replaceChildren(...parts);
}

// Asked for. Repaint first so the panel says it is loading rather than
// sitting on the button until the listing comes back.
function showAllFiles() {
    filesShown = true;
    renderAllFilesPanel();
    loadAllFiles();
}

// Closing it throws the listing away as well as the images: the answer
// is stale by the time anybody opens it again, and holding it would keep
// every thumbnail in the document.
function hideAllFilesButton() {
    return el('button', {
        type: 'button',
        text: t('allFiles.hide'),
        onclick: () => {
            filesShown = false;
            allFiles = null;
            renderAllFilesPanel();
        },
    });
}

function allFilesRow(file) {
    const plates = file.plates || [];
    const first = plates[0];

    const facts = [`${mib(file.size_bytes)} MB`];
    if (plates.length > 1) facts.push(t('files.plateCount', { count: plates.length }));
    if (first && first.prediction_seconds) facts.push(hoursMinutes(first.prediction_seconds));
    facts.push(t('allFiles.uploaded', { date: shortDate(file.uploaded_at) }));

    // Never the raw `owner`, which under token validation is an opaque
    // object id. Name, then address, then — only because a row written
    // before the Entra switch has neither — the stored value itself.
    const owner = file.owner_display || file.owner_email || file.owner;

    return el('div', { class: 'file-row file-row--static' },
        // The same thumbnail control as everywhere else: click it and
        // the plate opens full size.
        fileRowThumb(file, first),
        el('div', { class: 'file-meta' },
            el('div', { class: 'file-name', text: file.filename, title: file.filename }),
            el('div', { class: 'file-facts', ...stampAttrs(file.uploaded_at),
                        text: facts.join(' · ') }),
            el('div', { class: 'file-owner', text: owner, title: file.owner_email || file.owner }),
        ),
        el('button', {
            type: 'button',
            class: 'file-delete',
            title: t('allFiles.delete'),
            'aria-label': t('allFiles.deleteAria', { name: file.filename }),
            onclick: () => deleteAnyFile(file),
        }, '×'),
    );
}

// Somebody else's file, on a shared machine. The question names both the
// file and its owner, because "delete Spacer2.3mf?" is not the decision
// being made here.
async function deleteAnyFile(file) {
    const owner = file.owner_display || file.owner_email || file.owner;
    if (!await askConfirm(t('allFiles.confirmDelete', { name: file.filename, owner }),
                          { kind: 'danger' })) return;

    try {
        const response = await fetch(`/api/files/${file.id}`, { method: 'DELETE' });
        if (!response.ok) {
            showToast((await response.text()).trim() || t('allFiles.deleteFailed'), 'error');
            return;
        }
        showToast(t('allFiles.deleted', { name: file.filename }), 'ok');
        await loadAllFiles();
        // The print controls hold their own copy of the library, and it
        // has just lost a row.
        if (typeof loadFileLibrary === 'function') loadFileLibrary();
    } catch (error) {
        console.error('Could not delete the file:', error);
        showToast(t('common.noServer'), 'error');
    }
}

// --- shared ----------------------------------------------------------

// A date without a time. Everything on this page is "when did this
// happen, roughly" rather than "at what minute".
function shortDate(iso) {
    if (!iso) return '';
    const when = new Date(iso);
    if (Number.isNaN(when.getTime())) return '';
    return when.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}
