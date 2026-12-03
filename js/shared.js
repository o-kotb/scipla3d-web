// Shared frontend behaviour: identity, live telemetry and
// the printer control panel. Loaded by both index.html and admin.html.
//
// The telemetry and control panels are built here rather than written
// into each page, because they were duplicated in the two HTML files and
// had already drifted apart. Each page now supplies two empty
// containers — #telemetry-panel and #controls-panel — and this file
// fills them.

// --- global state ----------------------------------------------------
window.fleetData = {};        // printer_id -> latest telemetry frame
// printer_id -> what is being sent to that printer's SD card, or the
// outcome of the last thing that was. Published by `back/src/transfer.rs`
// on the same socket telemetry uses, and sent again in the opening
// burst — so a page opened halfway through a transfer sees it.
window.fleetTransfers = {};
// plug id -> the mains plug's live state, published by `back/src/tapo.rs`
// on that same socket and sent in the opening burst. A plug that names a
// printer is drawn as a power toggle inside that printer's control
// panel; the switch is a physical button as well, so the page has to
// take corrections it did not cause.
window.fleetPlugs = {};
window.selectedPrinterId = null;
window.me = null;             // filled in by loadIdentity()
window.printers = [];         // filled in by loadPrinters(), from config.toml

// The server decides who we are; the browser never asserts an identity.
// Rendering waits for this so the page cannot flash admin-only controls
// at someone who is not an admin.
async function loadIdentity() {
    try {
        const response = await fetch('/api/me');
        if (!response.ok) throw new Error(`/api/me returned ${response.status}`);
        window.me = await response.json();
    } catch (err) {
        console.error('Could not determine the current user:', err);
        window.me = null;
    }
    renderIdentityBar();
    sendAdminsToTheirPage();
    document.dispatchEvent(new CustomEvent('identityLoaded', { detail: window.me }));
    return window.me;
}

// Shows who you are signed in as, in the header of whichever page.
function renderIdentityBar() {
    const slot = document.getElementById('identity-bar');
    if (!slot) return;

    // The markup carries data-i18n so the bar reads "Loading..." in the
    // right language before /api/me answers. Once it has, this owns the
    // element and a language switch must not put the placeholder back.
    delete slot.dataset.i18n;

    if (!window.me) {
        slot.textContent = t('identity.notSignedIn');
        slot.title = t('identity.notSignedInTitle');
        return;
    }

    if (!window.me.auth_required) {
        // auth.mode = "none": there is no account to name, and printing
        // a fake one would just be confusing.
        slot.textContent = t('identity.noSignIn');
        slot.title = t('identity.noSignInTitle');
        return;
    }

    // Prefer the real name (only present when the server validated the
    // Entra token), then the e-mail, and only fall back to the raw
    // identity — which under token validation is an opaque oid GUID that
    // means nothing to a person.
    const label = window.me.display_name || window.me.email || window.me.identity;
    slot.textContent = label + (window.me.is_admin ? t('identity.adminSuffix') : '');
    // Hover shows the e-mail when the label is the name, so the two are
    // both discoverable without cluttering the header.
    slot.title = window.me.email || window.me.identity;
}

// There used to be a User / Admin switch in the header. It was a testing
// affordance and it is gone: the admin page carries everything the
// student page does and more, so an administrator has no reason to look
// at the smaller one, and a person with one page has nothing to switch
// between.
//
// What replaces it is this: an admin who lands on the student page is
// sent to theirs. Without it, removing the switch would strand them —
// arriving at "/" with no way to discover that /admin.html exists.
//
// Non-admins are never redirected, and a non-admin who types
// /admin.html is not bounced either: admin.js shows them a card saying
// why, with a button back. Bouncing would be a redirect loop waiting to
// happen and would hide the explanation.
// A booking id as the server writes one. Checked before it goes into a
// `locate=`, which the server parses as a UUID and refuses whole if not.
function isBookingId(text) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text || '');
}

// The `?booking=` an e-mailed link arrived with, taken out of the address
// bar as it is read so a reload is a plain page load. Null when absent.
function takeBookingParam() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('booking')) return null;
    const id = params.get('booking');
    params.delete('booking');
    const rest = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    return id;
}

function sendAdminsToTheirPage() {
    if (!window.me || !window.me.is_admin) return;
    if (window.location.pathname.startsWith('/admin')) return;
    // The booking link in a student's e-mail (`bookingLink`) is opened by
    // an administrator too, and has to reach the ledger card it names.
    const booking = new URLSearchParams(window.location.search).get('booking');
    window.location.replace(booking
        ? `/admin.html?booking=${encodeURIComponent(booking)}`
        : '/admin.html');
}

// ---------------------------------------------------------------------
// The directory: turning an address into a person
// ---------------------------------------------------------------------
//
// Three forms here name a human by e-mail address — sharing a booking,
// the administrator list, and an admin booking a machine for somebody
// else — because an address is what one person knows about another.
// Everything the server stores about them is an Entra object id, and
// the two are paired the first time that person signs in.
//
// The server records that pairing once, for everybody, at sign-in
// (`back/src/routes/people.rs`). This asks it the one question a form
// wants: **who is this address?** A name back means they have been here;
// nothing back means they have not, which is not an error — a booking or
// a share made for them works either way and attaches to them the moment
// they arrive.
//
// One address per call and exact matches only. There is no search: this
// tells the person typing exactly what adding the address would have
// told them a moment later, and nothing else.

// Answers already had, so a repaint — or retyping an address — is free.
// Keyed by the lower-cased address; the value is the server's answer, or
// a promise while one is in flight so a fast typist makes one request
// per address rather than one per keystroke.
const peopleSeen = new Map();

function lookUpPerson(email) {
    const key = (email || '').trim().toLowerCase();
    if (!key) return Promise.resolve(null);

    // `Promise.resolve` flattens a thenable, so one branch covers both an
    // answer already held and a request still in flight.
    if (peopleSeen.has(key)) return Promise.resolve(peopleSeen.get(key));

    const pending = fetch(`/api/people?email=${encodeURIComponent(key)}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((answer) => {
            peopleSeen.set(key, answer);
            return answer;
        })
        .catch((err) => {
            // A name is a courtesy. Losing it must not stop somebody
            // sharing a booking, so the failure is forgotten rather than
            // cached and the next keystroke may well succeed.
            console.error('Could not look up an address:', err);
            peopleSeen.delete(key);
            return null;
        });

    peopleSeen.set(key, pending);
    return pending;
}

// Something that looks enough like an address to be worth asking about.
// The server validates properly; this only stops a request per character
// while somebody is still typing the local part.
function looksLikeEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((value || '').trim());
}

// Draw the answer under an address box.
//
// Every caller wants the same three states and would otherwise write
// them three times: nothing typed, a person, or an address nobody here
// has seen. The last is deliberately not a warning — it is the ordinary
// case for a first-year, and the form works.
//
// `hint.dataset.for` is the race guard: answers arrive out of order when
// somebody edits an address they have already typed, and a stale one
// must not overwrite a fresh one.
function paintPersonHint(hint, email) {
    if (!hint) return;
    const key = (email || '').trim().toLowerCase();
    hint.dataset.for = key;

    if (!key || !looksLikeEmail(key)) {
        hint.hidden = true;
        hint.textContent = '';
        return;
    }

    lookUpPerson(key).then((person) => {
        if (hint.dataset.for !== key) return;
        hint.hidden = false;
        hint.classList.toggle('form-hint--unknown', !(person && person.known));
        hint.textContent = person && person.known
            ? t('people.known', { name: person.display_name || key })
            : t('people.neverSeen');
    });
}

// Wire an address input to a hint under it, debounced.
//
// 250 ms because this fires on every keystroke of an address somebody is
// halfway through typing, and an answer about `some@` is noise.
function watchPersonField(input, hint) {
    let timer = null;
    const paint = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => paintPersonHint(hint, input.value), 250);
    };
    input.addEventListener('input', paint);
    input.addEventListener('change', paint);
    return paint;
}

// The people an admin may book for, for the suggestion list under
// "Reservation under". Admin-only on the server; a non-admin never asks.
window.peopleDirectory = { people: [], loaded: false };

async function loadPeopleDirectory() {
    if (!window.me || !window.me.is_admin) return window.peopleDirectory;
    try {
        const response = await fetch('/api/admin/people');
        if (!response.ok) throw new Error(`/api/admin/people returned ${response.status}`);
        window.peopleDirectory = { people: await response.json(), loaded: true };
        // Every one of them is an answer to a lookup, so seed the cache
        // rather than asking again the moment one is typed.
        for (const person of window.peopleDirectory.people) {
            if (person.email) {
                peopleSeen.set(person.email, {
                    email: person.email,
                    known: true,
                    display_name: person.display_name,
                    last_seen_at: person.last_seen_at,
                });
            }
        }
    } catch (err) {
        console.error('Could not load the directory:', err);
    }
    return window.peopleDirectory;
}

// ---------------------------------------------------------------------
// The page shell
// ---------------------------------------------------------------------
//
// The header and the machine's own panels are the same
// furniture on every page. They used to be copied into index.html and
// admin.html, and they drifted — which is the whole reason this exists:
//
//   * admin.html had no <meta name="viewport">, so the entire
//     `@media (max-width: 860px)` block in style.css never applied to
//     it and the admin page rendered as a zoomed-out desktop on a
//     phone;
//   * it wrapped the fleet panel in `.card` where index.html used a
//     container of its own, so the same block had 2rem of padding on
//     one page and 1.5rem on the other, and only one of them narrowed.
//
// Each page now declares empty placeholders — #page-header,
// #machine-panels — and this fills them, exactly the way
// #telemetry-panel and #controls-panel are already filled. There is one
// copy of the markup, so there is nothing left to forget.
//
// `<body data-page="user">` picks the heading. That is the only thing
// the two pages are allowed to differ by; everything else is identical
// by construction.

function renderShell() {
    renderPageHeader();
    renderSidebar();
    renderFooter();
}

// The credit line, at the bottom of both pages. It is appended to
// .container rather than declared in the markup for the same reason
// the header is: one copy, so the two pages cannot drift.
function renderFooter() {
    const container = document.querySelector('.container');
    if (!container || document.getElementById('page-footer')) return;
    container.append(el('footer', {
        id: 'page-footer', class: 'page-footer',
        text: 'Made by KUAS Open Source Circle <3',
    }));
}

// Who you are and the language switch. The identity bar is filled in
// later by loadIdentity(); this only puts the containers where they
// belong.
function renderPageHeader() {
    const slot = document.getElementById('page-header');
    if (!slot) return;
    const page = document.body.dataset.page === 'admin' ? 'admin' : 'user';

    slot.className = 'page-header';
    slot.replaceChildren(
        // data-i18n as well as the text, so a language switch redraws it.
        el('h2', { 'data-i18n': `page.${page}.heading`, text: t(`page.${page}.heading`) }),
        el('div', { class: 'page-header-right' },
            el('span', {
                id: 'identity-bar', class: 'identity-bar',
                'data-i18n': 'common.loading', text: t('common.loading'),
            }),
            el('div', { id: 'lang-toggle', class: 'lang-toggle' })),
    );
}

// Telemetry (with the camera under it) and the controls. Both are
// filled by the render functions below; the camera hides itself when
// the selected machine has no camera this server can read.
function renderSidebar() {
    const slot = document.getElementById('machine-panels');
    if (!slot) return;

    slot.className = 'machine-column';
    slot.replaceChildren(
        // The telemetry card is two parts on purpose. `renderTelemetryPanel`
        // rebuilds `#telemetry-body` on every frame — several times a
        // minute — and the mains switch is the only focusable thing in
        // that card, so it lives in a slot the rebuild never touches.
        // Removing a focused element from the document blurs it, which
        // would take the button away from a keyboard user every few
        // seconds. See `powerWidgetFor`.
        el('div', { class: 'card', id: 'telemetry-panel' },
            el('div', { class: 'panel-power-slot' }),
            el('div', { id: 'telemetry-body' }),
            // The picture is one machine's live state like everything
            // above it, so it shares the card rather than paying for a
            // second one's padding. It is still its own element, and
            // still outside `#telemetry-body`: `renderTelemetryPanel`
            // replaces that body several times a minute and rebuilding
            // the stream that often would have the server reconnect to
            // the printer each time.
            el('div', { id: 'camera-panel', style: 'display: none;' }),
        ),
        el('div', { class: 'card', id: 'controls-panel' }),
    );
}

// ---------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------
//
// Everything below builds nodes rather than HTML strings. Printer ids,
// job names and filament types all originate outside this page, and a
// job called `<img onerror=...>` must render as a job called
// `<img onerror=...>`.

function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') throw new Error('use text, not html');
        else if (key.startsWith('on') && typeof value === 'function') {
            node.addEventListener(key.slice(2), value);
        } else node.setAttribute(key, value);
    }
    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        node.append(child);
    }
    return node;
}

// --- timestamps on hover ---------------------------------------------
//
// Every date on this site is written short: "7 Jan, 05:00", "3 Sept",
// "14:15". That is the right thing on a card — a booking is nearly
// always within days, and a year and a seconds field on every line is
// noise nobody reads. It is the wrong thing exactly once, when the
// reader is asking *which* 7 January, and the answer is not on the
// page: a cancelled slot in January 2027 read as a booking in the past.
//
// So the short form stays and the whole instant is one hover away.
// `data-ts` (and optionally `data-ts-end`) on the element that carries
// the date is the whole interface; this fills in the `title` for it,
// including on everything drawn after the page loaded, which is most of
// it. An element that already has a `title` of its own is left alone —
// the week strip's bars carry their own multi-line tooltip.
//
// The zone is Kyoto's, not the reader's. Every booking, print and log
// line here is an event in one workshop, and a laptop that is still on
// the clock of somewhere else must not quietly restate them in it.
const STAMP_ZONE = 'Asia/Tokyo';

let stampFormat = null;

// "2027-01-07 05:00:00" in JST. Built from parts rather than from a
// locale that happens to print ISO order, because the string is a
// timestamp and not a translation: it reads the same to both readers,
// and only the zone label after it is a word.
function fullStamp(value) {
    const when = value instanceof Date ? value : new Date(value);
    if (!when || Number.isNaN(when.getTime())) return '';
    if (!stampFormat) {
        stampFormat = new Intl.DateTimeFormat('en-GB', {
            timeZone: STAMP_ZONE, hour12: false,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
    }
    const got = {};
    for (const part of stampFormat.formatToParts(when)) got[part.type] = part.value;
    // Midnight comes back as hour 24 in some engines under hour12: false.
    const hour = got.hour === '24' ? '00' : got.hour;
    return `${got.year}-${got.month}-${got.day} ${hour}:${got.minute}:${got.second}`;
}

// The attributes to spread into an el() call: stampAttrs(iso) for an
// instant, stampAttrs(start, end) for a slot.
function stampAttrs(iso, endIso = null) {
    if (!iso) return {};
    const attrs = { 'data-ts': iso instanceof Date ? iso.toISOString() : iso };
    if (endIso) attrs['data-ts-end'] = endIso instanceof Date ? endIso.toISOString() : endIso;
    return attrs;
}

function writeStampTitle(node) {
    // Ours to rewrite on a language change; anybody else's to leave.
    if (node.hasAttribute('title') && !node.hasAttribute('data-ts-title')) return;
    const from = fullStamp(node.getAttribute('data-ts'));
    if (!from) return;
    const to = node.hasAttribute('data-ts-end')
        ? fullStamp(node.getAttribute('data-ts-end')) : '';
    node.setAttribute('title', to
        ? t('time.stampRange', { from, to })
        : t('time.stamp', { stamp: from }));
    node.setAttribute('data-ts-title', '');
}

function stampTitles(root) {
    if (!root || (root.nodeType !== 1 && root.nodeType !== 9)) return;
    if (root.nodeType === 1 && root.hasAttribute('data-ts')) writeStampTitle(root);
    root.querySelectorAll('[data-ts]').forEach(writeStampTitle);
}

// Every panel on both pages redraws itself — telemetry several times a
// minute, the bookings on a thirty-second poll — so a one-off pass at
// load would title the first draw and nothing after it.
const stampObserver = new MutationObserver((records) => {
    for (const record of records) {
        for (const node of record.addedNodes) stampTitles(node);
    }
});

document.addEventListener('DOMContentLoaded', () => {
    stampTitles(document);
    stampObserver.observe(document.documentElement, { childList: true, subtree: true });
});

// A stamp already drawn keeps its old zone word otherwise: most of the
// page is rebuilt on a language change, but not all of it.
document.addEventListener('languageChanged', () => {
    document.querySelectorAll('[data-ts-title]').forEach((node) => {
        node.removeAttribute('title');
        writeStampTitle(node);
    });
});

// One "Label / value" pair in a metric grid.
function metric(label, value, extra = null) {
    return el('div', { class: 'metric-cell' },
        el('div', { class: 'label', text: label }),
        el('div', { class: 'metric', text: value }),
        extra ? el('div', { class: 'metric-sub', text: extra }) : null,
    );
}

// Shown where a reading is missing. A plain hyphen: the site uses no
// em dashes anywhere.
const dash = '-';

function celsius(value) {
    if (value === null || value === undefined) return dash;
    return `${value.toFixed(1)} °C`;
}

// The target goes on the cell's second line rather than inline after an
// arrow: "220.0 °C → 220" is wider than a metric column, and a bold
// nowrap value that does not fit overlaps the cell beside it.
function targetText(target) {
    // A target of zero means "not heating", which is worth
    // distinguishing from "no target set". Neither is worth a line.
    if (target === null || target === undefined || target === 0) return null;
    return t('telemetry.target', { celsius: Math.round(target) });
}

function percent(value) {
    return (value === null || value === undefined) ? dash : `${value}%`;
}

// 174 minutes is harder to read than 2 h 54 m.
function duration(minutes) {
    if (minutes === null || minutes === undefined || minutes < 0) return dash;
    if (minutes === 0) return t('duration.now');
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours > 0
        ? t('duration.hoursMinutes', { hours, minutes: rest })
        : t('duration.minutes', { minutes: rest });
}

// ---------------------------------------------------------------------
// Telemetry panel
// ---------------------------------------------------------------------

function updateInfoPanel() {
    renderTelemetryPanel();
    renderCameraPanel();
    renderControlsPanel();
}

function renderTelemetryPanel() {
    const panel = document.getElementById('telemetry-panel');
    if (!panel) return;
    // Everything below is drawn into the body; the switch's slot beside
    // it is left alone. `renderShell` makes both, but a page that
    // supplied its own container might not have.
    const body = document.getElementById('telemetry-body') || panel;
    const powerSlot = panel.querySelector('.panel-power-slot');

    const id = window.selectedPrinterId;
    const heading = el('h3', { class: 'panel-heading' },
        el('span', { text: t('telemetry.heading') }),
        el('span', { class: 'accent', text: id ? printerLabel(id) : t('common.none') }),
    );

    if (!id) {
        showPowerSwitch(powerSlot, panel, null);
        body.replaceChildren(heading,
            el('p', { class: 'control-hint', text: t('telemetry.selectPrinter') }));
        return;
    }

    const data = window.fleetData[id];
    if (!data) {
        showPowerSwitch(powerSlot, panel, null);
        body.replaceChildren(heading,
            el('p', { class: 'control-hint', text: t('telemetry.waitingFirst') }));
        return;
    }

    heading.append(' ', statusBadge(data));
    if (data.model) {
        heading.append(el('span', { class: 'panel-model', text: data.model }));
    }

    const parts = [heading];

    // Mains power, at the right-hand end of the heading row.
    // Administrator only, like everything else that moves hardware
    // (`Who::Staff` in routes/printers.rs) — a booking lets somebody end
    // a bad print, not cut power to the machine. It goes in the slot,
    // never in `parts`: see `showPowerSwitch`.
    const plug = plugFor(id);
    showPowerSwitch(powerSlot, panel, (plug && mayActuate()) ? powerWidgetFor(id) : null);

    // An offline machine explains itself rather than showing a wall of
    // dashes. This is the case printer #8 has been in: associated to the
    // Wi-Fi, holding a DHCP lease, and answering nothing.
    //
    // Except when the plug says why. "Check that it is powered on" is
    // useless advice to somebody looking at a machine we know is
    // switched off at the wall, and it sends them to the printer's
    // network settings for a problem that is not there. Only a plug that
    // is itself answering counts: a plug we cannot reach knows nothing
    // about the printer, and the general sentence is the honest one.
    if (!data.online) {
        // Three readings, and the order is the order of what the reader
        // most recently did. A machine switched on seconds ago is
        // *starting up* — the notice that used to be drawn there told
        // somebody to check that a printer was powered on immediately
        // after they had powered it on. Then a plug reporting its switch
        // off. Then, last, the machine that is simply not answering,
        // which is the only one of the three worth alarm.
        const booting = poweringOn(id);
        const poweredOff = !booting && plug && plug.online === true && plug.on === false;
        parts.push(booting
            ? el('p', { class: 'notice notice--offline' },
                el('strong', { text: t('telemetry.poweringOnTitle') }),
                t('telemetry.poweringOnBody'),
            )
            : (poweredOff
                ? el('p', { class: 'notice notice--offline' },
                    el('strong', { text: t('telemetry.offlinePowerOff') }))
                : el('p', { class: 'notice notice--offline' },
                    el('strong', { text: t('telemetry.offlineTitle') }),
                    t('telemetry.offlineBody'),
                )));
    }
    // Nothing pushes the end of the window; see `armPoweringOnTick`.
    // Cancelled outright for a machine that is reporting — it is online,
    // and there is no sentence left for a timer to correct.
    armPoweringOnTick(data.online ? null : id);

    parts.push(...alertNodes(data));

    // --- the job ---
    if (data.job_name) {
        parts.push(el('div', { class: 'job-line' },
            el('span', { class: 'label', text: t('telemetry.job') }),
            el('span', { class: 'job-name', text: data.job_name, title: data.job_name }),
        ));
    }

    parts.push(progressBar(data));

    const jobMetrics = [
        metric(t('telemetry.remaining'), duration(data.remaining_minutes)),
    ];
    if (data.total_layers) {
        jobMetrics.push(metric(t('telemetry.layer'), `${data.layer ?? 0} / ${data.total_layers}`));
    }
    if (data.speed_level) {
        jobMetrics.push(metric(t('telemetry.speed'), speedName(data.speed_level, data.speed_text),
                               percent(data.speed_percent)));
    }
    parts.push(el('div', { class: 'status-grid' }, ...jobMetrics));

    // --- temperatures ---
    const temps = [
        metric(t('telemetry.nozzle'), celsius(data.nozzle_temp), targetText(data.nozzle_target)),
        metric(t('telemetry.bed'), celsius(data.bed_temp), targetText(data.bed_target)),
    ];
    // Only where there is a sensor behind the number. A P1S reports a
    // fixed 5 °C it cannot measure, so the server withholds it.
    if (data.capabilities && data.capabilities.chamber_sensor) {
        temps.push(metric(t('telemetry.chamber'), celsius(data.chamber_temp)));
    }
    parts.push(el('div', { class: 'status-grid' }, ...temps));

    // --- fans ---
    const fans = [metric(t('telemetry.partFan'), percent(data.part_fan))];
    if (data.capabilities && data.capabilities.aux_fan) {
        fans.push(metric(t('telemetry.auxFan'), percent(data.aux_fan)));
    }
    if (data.capabilities && data.capabilities.chamber_fan) {
        fans.push(metric(t('telemetry.chamberFan'), percent(data.chamber_fan)));
    }
    fans.push(metric(t('telemetry.heatbreak'), percent(data.heatbreak_fan)));
    parts.push(el('div', { class: 'status-grid' }, ...fans));

    // --- filament ---
    if (data.trays && data.trays.length > 0) {
        parts.push(el('div', { class: 'tray-row' },
            el('span', { class: 'label', text: t('telemetry.filament') }),
            ...data.trays.map((tray) => trayChip(tray, data.active_tray)),
        ));
    }

    parts.push(cameraFallbackNotice(data));
    parts.push(hardwareLine(data));

    // Both of the above are absent on a healthy machine with a working
    // camera, which is the common case.
    body.replaceChildren(...parts.filter(Boolean));
}

// Put the switch in its slot, or empty the slot — and touch neither when
// it is already right.
//
// The `firstChild` test is the whole point. `replaceChildren` removes
// every child and re-inserts, so calling it with the node that is
// already there would detach and reattach the button on every telemetry
// frame — which blurs it if somebody has tabbed to it, and is exactly
// what this slot exists to avoid.
function showPowerSwitch(slot, panel, widget) {
    if (!slot) return;
    if (widget) {
        widget.sync();
        if (slot.firstChild !== widget.node) slot.replaceChildren(widget.node);
    } else if (slot.firstChild) {
        slot.replaceChildren();
    }
    // The heading reserves room for it rather than running underneath.
    panel.classList.toggle('has-power', !!widget);
}

// ---------------------------------------------------------------------
// Camera panel
// ---------------------------------------------------------------------
//
// The stream is the <img>. `multipart/x-mixed-replace` is a response
// that never ends, so while that element has a src the browser holds an
// HTTP request open, and the server holds the printer's camera open
// because of it. Everything here is therefore about *tearing the
// element down* at the right moments — deselecting, pausing, hiding the
// tab, leaving the page — because that is the only thing that tells the
// server to stop watching a machine nobody is looking at.
//
// It shares the telemetry card but not `#telemetry-body`, for that same
// reason: renderTelemetryPanel() replaces that body on every frame,
// which would restart the stream about once a second.
//
// There is no Pause button. Every case one would have covered is already
// handled without asking: deselecting the machine, hiding the tab and
// leaving the page all tear the stream down, so the only thing left for
// it to do was stop the picture of the machine somebody is looking at.

let cameraSignature = null;   // rebuild only when this changes
let cameraMedia = null;       // the live <img> or <video>, kept so it can be torn down
let cameraAbort = null;       // aborts the fetch feeding a <video>
let cameraRetryTimer = null;
// Set when MSE turns out not to work here, so the fallback is not
// re-tried on every reselect. Never cleared for the session: whatever
// went wrong will go wrong again.
let cameraForceFallback = false;

// Assigning this instead of '' aborts the request without the browser
// re-requesting the current page.
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

// Safari on iOS only got Media Source Extensions in 17.1, and got it
// under a different name. Everything else has had MediaSource for years.
function mediaSourceClass() {
    return window.ManagedMediaSource || window.MediaSource || null;
}

// Video is used only where the server offers it (the X1/H2 machines,
// whose H.264 it repackages rather than re-encodes) and only where the
// browser can play it. Everything else gets MJPEG, which always works.
function cameraUsesVideo(data) {
    return !cameraForceFallback
        && data && data.capabilities
        && data.capabilities.camera_format === 'fmp4'
        && mediaSourceClass() !== null;
}

function renderCameraPanel() {
    const panel = document.getElementById('camera-panel');
    if (!panel) return;

    const id = window.selectedPrinterId;
    const data = id ? window.fleetData[id] : null;
    const supported = !!(data && data.capabilities && data.capabilities.camera);
    const video = cameraUsesVideo(data);

    // Nothing below the heading depends on live telemetry, so the panel
    // is rebuilt only when the printer or the way it is played changes.
    // Rebuilding on every frame would restart the stream.
    const signature = `${id || 'none'}|${supported}|${video}|${data ? 'data' : 'nodata'}`;
    if (signature === cameraSignature) return;
    cameraSignature = signature;

    stopCameraStream();

    // A machine with no camera this server can read should not leave an
    // empty card sitting in the machine column.
    if (!supported) {
        panel.style.display = 'none';
        panel.replaceChildren();
        return;
    }
    panel.style.display = '';

    const status = el('p', { class: 'camera-status muted', text: t('camera.connecting') });

    // No heading: the card it is in already names the machine, and the
    // picture is unmistakably a picture of it.
    panel.replaceChildren(
        el('div', { class: 'camera-frame', id: 'camera-frame' }),
        status,
    );

    startCameraStream(id, status);
}

function startCameraStream(printerId, status) {
    stopCameraStream();
    const frame = document.getElementById('camera-frame');
    if (!frame) return;

    // A hidden tab is nobody watching. The stream is picked up again by
    // the visibilitychange handler below.
    if (document.hidden) {
        status.textContent = t('camera.pausedHidden');
        return;
    }

    status.textContent = t('camera.connecting');
    status.className = 'camera-status muted';

    if (cameraUsesVideo(window.fleetData[printerId])) {
        startVideoStream(printerId, status, frame);
    } else {
        startImageStream(printerId, status, frame);
    }
}

// --- MJPEG, played by an <img> ---------------------------------------
// The universal path: every printer can produce it and every browser can
// show it. For an X1 it costs the server a full re-encode, which is why
// it is the fallback and not the default there.
function startImageStream(printerId, status, frame) {
    const img = el('img', {
        class: 'camera-image',
        alt: t('camera.alt', { printer: printerLabel(printerId) }),
    });

    img.addEventListener('load', () => {
        status.textContent = t('camera.live');
        status.className = 'camera-status muted';
    });

    // The server answers 503 with a sentence explaining what is wrong —
    // a printer that is switched off, a wrong access code — but an <img>
    // cannot show a response body, so say something generic and try
    // again. A camera that comes back should not need a page reload.
    img.addEventListener('error', () => {
        if (cameraMedia !== img) return;   // already torn down
        retryCamera(printerId, status, t('camera.notAnswering'));
    });

    cameraMedia = img;
    // The query string stops a browser from reusing a connection it has
    // already given up on for what looks like the same request.
    img.src = `/api/printers/${encodeURIComponent(printerId)}/camera?t=${Date.now()}`;
    frame.replaceChildren(img);
}

// --- fragmented MP4, played by a <video> through MSE ------------------
// The cheap path for the X1/H2 machines: the server repackages the
// printer's own H.264 instead of decoding it, so this costs it 1.8% of a
// core where the MJPEG fallback costs 40%.
//
// Any failure here falls back to MJPEG rather than showing a broken
// panel — MSE has enough browser-specific corners that the picture
// mattering more than the efficiency is the right call.
function startVideoStream(printerId, status, frame) {
    const MediaSourceClass = mediaSourceClass();
    const controller = new AbortController();
    cameraAbort = controller;

    const video = el('video', {
        class: 'camera-image',
        autoplay: '',
        playsinline: '',
        muted: '',
        alt: t('camera.alt', { printer: printerLabel(printerId) }),
    });
    // The attribute alone is not enough for autoplay in every browser.
    video.muted = true;
    // ManagedMediaSource on iOS otherwise offers to hand the stream to
    // an AirPlay device, which is not what a print chamber wants.
    video.disableRemotePlayback = true;

    const media = new MediaSourceClass();
    const objectUrl = URL.createObjectURL(media);
    video.src = objectUrl;

    cameraMedia = video;
    frame.replaceChildren(video);

    const fallback = (why) => {
        if (cameraMedia !== video) return;   // already torn down
        console.warn('Falling back to MJPEG:', why);
        cameraForceFallback = true;
        cameraSignature = null;              // force a rebuild as an <img>
        stopCameraStream();
        renderCameraPanel();
    };

    video.addEventListener('error', () => fallback(video.error && video.error.message));

    media.addEventListener('sourceopen', async () => {
        URL.revokeObjectURL(objectUrl);
        if (cameraMedia !== video) return;

        try {
            const response = await fetch(
                `/api/printers/${encodeURIComponent(printerId)}/camera.mp4`,
                { signal: controller.signal },
            );
            if (!response.ok) {
                // A 503 is the stream having produced nothing in time, and
                // the server's sentence for it ends in ffmpeg's own exit
                // status — journald's business, not the reader's. Every
                // other refusal is a fact about this server worth putting
                // on the page: cameras switched off, no ffmpeg, a model
                // with no camera we can read. A printer that is off is not
                // a reason to fall back forever either way.
                const why = response.status === 503 ? '' : await response.text();
                retryCamera(printerId, status, why || t('camera.notAnswering'));
                return;
            }

            // The exact codec of this stream, read by the server out of
            // the video itself. Guessing it here would break the day a
            // printer ships a different profile.
            const codec = response.headers.get('X-Camera-Codec') || 'avc1.42E028';
            const mime = `video/mp4; codecs="${codec}"`;
            if (!MediaSourceClass.isTypeSupported(mime)) {
                fallback(`${mime} is not supported`);
                return;
            }

            const buffer = media.addSourceBuffer(mime);
            buffer.mode = 'segments';
            await pumpVideo(response.body, buffer, video, status, () => cameraMedia === video);
        } catch (err) {
            if (err.name === 'AbortError') return;   // we tore it down
            fallback(err.message);
        }
    });
}

// Feed the response into the SourceBuffer, one append at a time, and
// keep playback pinned near the live edge.
async function pumpVideo(body, buffer, video, status, alive) {
    const reader = body.getReader();
    const queue = [];
    let appending = false;

    const drain = () => {
        if (appending || queue.length === 0 || buffer.updating) return;
        appending = true;
        try {
            buffer.appendBuffer(queue.shift());
        } catch (err) {
            // QuotaExceededError means the buffer is full of video we
            // have already played; dropping it is exactly right for a
            // live view.
            appending = false;
            if (err.name === 'QuotaExceededError') {
                trim(true);
            } else {
                throw err;
            }
        }
    };

    // A live view has no use for history. Keep a few seconds behind the
    // playhead so seeking back is possible, and throw the rest away —
    // otherwise an hour-long watch fills memory with footage nobody will
    // ever look at.
    const trim = (aggressive) => {
        if (buffer.updating || buffer.buffered.length === 0) return;
        const start = buffer.buffered.start(0);
        const keepFrom = (aggressive ? video.currentTime : video.currentTime - 10);
        if (keepFrom > start + 1) {
            buffer.remove(start, keepFrom);
            return true;
        }
        return false;
    };

    buffer.addEventListener('updateend', () => {
        appending = false;
        if (!alive()) return;

        if (buffer.buffered.length > 0) {
            const end = buffer.buffered.end(buffer.buffered.length - 1);
            // Falling behind the live edge — a background tab, a stall —
            // is corrected by jumping forward rather than playing out a
            // backlog in slow motion.
            if (end - video.currentTime > 6) {
                video.currentTime = end - 0.5;
            }
            if (video.paused) video.play().catch(() => {});
            status.textContent = t('camera.live');
            status.className = 'camera-status muted';
        }

        if (!trim(false)) drain();
    });

    while (alive()) {
        const { done, value } = await reader.read();
        if (done) break;
        queue.push(value);
        drain();
    }
}

// A camera that is briefly unreachable should recover without a reload.
function retryCamera(printerId, status, message) {
    stopCameraStream();
    status.textContent = message;
    status.className = 'camera-status camera-status--error';
    cameraRetryTimer = setTimeout(() => {
        if (window.selectedPrinterId === printerId) {
            startCameraStream(printerId, status);
        }
    }, 5000);
}

// Closing the request is what makes the server let go of the printer.
function stopCameraStream() {
    clearTimeout(cameraRetryTimer);
    cameraRetryTimer = null;

    if (cameraAbort) {
        cameraAbort.abort();
        cameraAbort = null;
    }
    if (!cameraMedia) return;

    const media = cameraMedia;
    cameraMedia = null;
    if (media.tagName === 'VIDEO') {
        media.removeAttribute('src');
        media.load();     // drops the MediaSource and its buffers
    } else {
        media.src = BLANK_IMAGE;
    }
    media.remove();
}

document.addEventListener('visibilitychange', () => {
    const status = document.querySelector('.camera-status');
    if (!status || !window.selectedPrinterId) return;
    if (document.hidden) {
        stopCameraStream();
        status.textContent = t('camera.pausedHidden');
    } else {
        startCameraStream(window.selectedPrinterId, status);
    }
});

// Leaving the page tears the connection down anyway, but doing it
// explicitly means the server stops reading the printer immediately
// rather than when the socket eventually times out.
window.addEventListener('pagehide', stopCameraStream);

function statusBadge(data) {
    const kind = statusKind(data);
    return el('span', { class: `badge badge--${kind}`, text: statusText(data) });
}

// The same decision `status()` in bambu.rs makes, made again here so the
// sentence can be written in either language. Inside a job the stage is
// the more specific answer ("Paused — filament ran out"); outside one it
// latches and is not to be trusted, so the g-code state wins.
//
// The server's own English string is the fallback, for a stage or state
// this table has never seen.
function statusText(data) {
    // A machine whose plug went on a moment ago is starting up, not
    // "Offline" — the one word somebody reads as *something is wrong*
    // when what actually happened is that they switched it on. The
    // colour is unchanged (`statusKind` still says `offline`): the
    // machine is genuinely unreachable, and a legend entry for a state
    // that lasts a minute would be a legend entry nobody could use.
    if (!data.online) {
        return poweringOn(data.printer_id) ? t('state.poweringOn') : t('state.offline');
    }

    if (data.busy && data.stage > 0 && hasString(`stage.${data.stage}`)) {
        return t(`stage.${data.stage}`);
    }
    if (!data.gcode_state) return data.status || t('state.waiting');
    // The firmware has one word for a job somebody stopped and a job
    // that broke, and it is FAILED. The server works out which from the
    // cancellation code the machine sent on its way there.
    if (data.cancelled) return t('state.STOPPED');
    // A FAILED job with no live fault behind it reads as **Idle**, not
    // "Failed". By the time this line runs the fatal/serious HMS check
    // in `statusKind` has already found nothing, so what is left is a
    // machine sitting cold with a bad job in its history — which is a
    // machine that is free, and should say so. See `statusKind` for why
    // that history is worth nothing here.
    if (data.gcode_state === 'FAILED') return t('state.IDLE');
    if (hasString(`state.${data.gcode_state}`)) return t(`state.${data.gcode_state}`);
    return data.status || data.gcode_state;
}

// The printer reports a speed level, not a name, so the name is ours to
// translate. `speed_text` is the server's English one, kept as the
// fallback for a level this table does not know.
function speedName(level, fallback) {
    return hasString(`speed.${level}`) ? t(`speed.${level}`) : (fallback || dash);
}

// One vocabulary for the badge, the week strip's machine column and the
// alert styling.
function statusKind(data) {
    if (!data.online) return 'offline';
    if (data.hms && data.hms.some((h) => h.severity === 'fatal' || h.severity === 'serious')) {
        return 'error';
    }
    switch (data.gcode_state) {
        case 'RUNNING': return 'printing';
        case 'PREPARE':
        case 'SLICING': return 'preparing';
        case 'PAUSE': return 'paused';
        // A cancelled job is not a fault, and colouring it as one leaves
        // a red machine in the fleet column until somebody prints again. It is
        // the same situation as a finished one — the job is over and
        // there is probably still something on the plate — so it gets
        // the same colour, and the badge says which it was.
        //
        // Neither is a *failed* one, and for a stronger reason: the
        // fatal/serious HMS check above has already run and found
        // nothing, so a machine reaching this line is cold, quiet and
        // has nothing to report except that some job in its past did not
        // finish. It reads **idle**, because that is what it is.
        //
        // Red here was actively harmful. `FAILED` sticks until a new job
        // starts and `cancelled` is lost on every reconnect, so one bad
        // print left a permanently red machine in the column — the same
        // thing that made `0500_C011` worth filtering: a red fault on a
        // healthy machine teaches whoever is on duty to ignore red
        // faults. What the last job did is in the ledger, which is where
        // a question about the past belongs.
        case 'FAILED': return data.cancelled ? 'finished' : 'idle';
        case 'FINISH': return 'finished';
        default: return 'idle';
    }
}

// The percentage is written on the bar and nowhere else — the metric
// grid under it used to repeat the same number one line lower.
//
// It is drawn twice, dark on the track and white on the fill, the white
// copy clipped to exactly the filled width (`--progress`, read by
// `clip-path`). One centred label cannot be legible over both: white on
// the light grey track is barely there, and a threshold that flips the
// colour at 50% is wrong for the several pixels where the edge of the
// fill runs through the middle of the text. The clip cuts at the fill's
// own edge, so each half of a straddling label sits on the background it
// was coloured for. Both layers are the full width of the container,
// because `inset()`'s percentages are of the element's own box.
function progressBar(data) {
    const value = Math.max(0, Math.min(100, data.progress ?? 0));
    return el('div', { class: 'progress-container', style: `--progress: ${value}%` },
        el('div', { class: 'progress-bar', style: `width: ${value}%` }),
        el('div', { class: 'progress-text progress-text--track', text: `${value}%` }),
        el('div', { class: 'progress-text progress-text--fill', text: `${value}%`,
                    'aria-hidden': 'true' }),
    );
}

// Health-management messages and the latched print error. These are the
// things somebody on duty actually needs to see, so they go above the
// numbers rather than below them.
function alertNodes(data) {
    const nodes = [];

    // While a filament change is running, the machine reports the step
    // it is on as an HMS entry *and* asks about it as a print error.
    // Both carry the same sentence, so showing the HMS one here would
    // put "please pull the filament out" at the top of the page while
    // the buttons that answer it are in the filament section — which is
    // exactly the guessing this layout is meant to remove. It is
    // suppressed only while that section is showing the same procedure,
    // and only on a page that has one; a 07FF entry standing on an idle
    // machine is a real fault and still belongs here.
    // A filament warning stays here, at the top, where every other
    // warning about this machine appears — moving it somewhere else
    // because of what it is about would mean the reader has to know
    // what it is about before they can find it. What it gains is a
    // last line saying where the buttons are, since those are the one
    // thing that cannot come up here.
    const pointAtControls = filamentSectionIsLive(data);

    for (const entry of data.hms || []) {
        nodes.push(hmsNotice(entry, pointAtControls && isFilamentCode(entry.code)));
    }

    // A print error the machine is *asking* about belongs with the
    // buttons that answer it, in the control panel. One that it is only
    // reporting has no answer to give, so it is shown here.
    const detail = data.print_error_detail;
    if (detail && !(detail.actions || []).length) {
        nodes.push(el('p', { class: `notice notice--${noticeKind(detail.level)}` },
            el('strong', { text: `${t(`prompt.level.${detail.level}`)}: ` }),
            el('span', { text: promptSentence(detail) }),
            el('code', { class: 'notice-code', text: detail.code }),
        ));
    }

    return nodes;
}

// One HMS entry as a notice. The sentence, where the server found one —
// the code alone told nobody anything. It falls back to naming the code,
// which is still better than nothing for a firmware newer than the table.
function hmsNotice(entry, pointAtFilament = false) {
    // No sentence and no link means Bambu has never published the code:
    // say so, rather than showing the number and a link that lands on
    // their wiki's front page.
    const sentence = localisedText(entry.text)
        || (entry.url
            ? t('telemetry.hmsReported', { code: entry.code })
            : t('telemetry.hmsUnpublished', { code: entry.code }));

    return el('p', { class: `notice notice--${entry.severity}` },
        el('strong', { text: `${t(`severity.${entry.severity}`)}: ` }),
        el('span', { text: `${sentence} ` }),
        entry.url
            ? el('a', { href: entry.url, target: '_blank',
                        rel: 'noopener noreferrer', text: t('telemetry.hmsLink') })
            : null,
        pointAtFilament
            ? el('span', { class: 'notice-pointer', text: ` ${t('telemetry.seeFilament')}` })
            : null,
        el('code', { class: 'notice-code', text: entry.code }),
    );
}

// Bambu ships every sentence in both languages; pick the reader's, and
// fall back to the other rather than showing nothing.
function localisedText(text) {
    if (!text) return null;
    const lang = currentLanguage();
    return text[lang] || text.en || text.ja || null;
}

function promptSentence(detail) {
    return localisedText(detail.text) || t('prompt.unknown', { code: detail.code });
}

// The severity words the printer uses are not the ones the notice
// styling uses.
function noticeKind(level) {
    return { error: 'serious', warning: 'common', info: 'info' }[level] || 'serious';
}

// The label for an AMS slot. The server hands out the firmware's own
// global tray number (unit * 4 + slot) because that is what the load
// and mapping commands take; nobody standing at a machine thinks in
// those, so it is shown the way Bambu's own screens do — A1..A4 for the
// first unit, B1..B4 for the second.
function amsSlotLabel(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 0) return String(id);
    return `${String.fromCharCode(65 + Math.floor(n / 4))}${(n % 4) + 1}`;
}

function trayChip(tray, activeTray) {
    // Bambu reports RRGGBBAA; CSS wants a leading #, and the alpha byte
    // is safe to keep.
    const colour = tray.colour && /^[0-9A-Fa-f]{6,8}$/.test(tray.colour)
        ? `#${tray.colour}`
        : 'transparent';

    const label = tray.external
        ? t('telemetry.spool')
        : t('telemetry.amsTray', { id: amsSlotLabel(tray.id) });
    const bits = [label];
    if (tray.kind) bits.push(tray.kind);
    // An AMS reports its empty slots too, and a chip that says only
    // "AMS A1" reads like a filament nobody has identified.
    else if (!tray.external) bits.push(t('telemetry.trayEmpty'));
    if (typeof tray.remaining === 'number' && tray.remaining >= 0) {
        bits.push(`${tray.remaining}%`);
    }

    // Which slot the extruder is actually fed from. On a four-slot AMS
    // that is the whole question the row is asked, and the colours
    // alone do not answer it.
    const active = tray.external
        ? String(activeTray) === '254'
        : String(activeTray) === String(tray.id);
    if (active) bits.push(t('telemetry.trayLoaded'));

    return el('span', {
        class: active ? 'tray-chip tray-chip--active' : 'tray-chip',
        title: bits.join(' · '),
    },
        el('span', { class: 'tray-swatch', style: `background: ${colour}` }),
        el('span', { text: bits.join(' · ') }),
    );
}

function hardwareLine(data) {
    const bits = [];
    if (data.nozzle_diameter) {
        const type = (data.nozzle_type || '').replace(/_/g, ' ');
        bits.push(t('telemetry.nozzleHardware', {
            diameter: data.nozzle_diameter,
            type: type ? ` ${type}` : '',
        }));
    }
    if (data.wifi_signal) bits.push(t('telemetry.wifi', { signal: data.wifi_signal }));
    if (data.firmware) bits.push(t('telemetry.firmware', { version: data.firmware }));
    if (data.sdcard === false) bits.push(t('telemetry.noSdCard'));

    return bits.length
        ? el('p', { class: 'hardware-line', text: bits.join(' · ') })
        : null;
}

// The printer reports a camera that this server cannot show — an X1 or
// H2 on a machine with no ffmpeg installed. The address is worth
// offering in that case, because VLC opens it directly.
//
// Only in that case, though. When the camera panel is sitting right
// above, a raw RTSP URL is clutter; and when cameras are switched off
// entirely the server withholds the address, so this cannot become a
// way around that switch.
function cameraFallbackNotice(data) {
    const caps = data.capabilities || {};
    if (caps.camera || !data.rtsp_url) return null;

    return el('p', { class: 'notice notice--info' },
        el('strong', { text: t('telemetry.noLiveViewTitle') }),
        t('telemetry.noLiveViewBody'),
        el('code', { class: 'stream-url', text: data.rtsp_url }),
    );
}

// ---------------------------------------------------------------------
// Control panel
// ---------------------------------------------------------------------
//
// Telemetry arrives a couple of times a second. Rebuilding the whole
// panel that often fights whoever is using it: a fan slider is replaced
// mid-drag, a half-typed temperature is reset, and a click can land on
// an element that no longer exists.
//
// So the panel is built once per printer and then *synced*. Building
// registers a small updater for anything that changes with the
// machine's state; `syncControls` runs them. A rebuild happens only
// when the identity of the panel changes — a different printer, or a
// different set of things it can do.

// Sections keep their open/closed state across rebuilds.
const openSections = new Set(['prompt', 'lights', 'job', 'printFile']);

// What the currently built panel is for. When this signature changes,
// the panel is rebuilt; otherwise it is synced.
let controlsSignature = null;
// Closures registered during the build, run on every sync.
let controlUpdaters = [];

// Capability set plus the groups whose *presence* depends on state.
function signatureOf(id, data) {
    if (!id) return 'none';
    if (!data) return `${id}|nodata`;
    const caps = data.capabilities || {};
    const hasFault = !!data.print_error || (data.hms && data.hms.length > 0);
    // The prompt is part of the panel's identity: a different question
    // has different buttons, and the same question must not have its
    // buttons rebuilt under the finger about to press one.
    const detail = data.print_error_detail;
    const asking = detail ? `${detail.code}:${(detail.actions || []).join(',')}` : '';
    // Which slots exist changes what "load" can mean.
    const trays = (data.trays || []).map((tray) => tray.id).join(',');
    // Whether the caller may drive this machine is part of the panel's
    // identity: a slot starting or ending replaces the whole panel with
    // the other thing, and a signature that ignored it would leave
    // yesterday's buttons on screen until something else changed.
    return [id, caps.work_light, caps.aux_fan, caps.chamber_fan, caps.xcam,
            hasFault, asking, trays, mayControl(id)].join('|');
}

// May this caller drive this machine?
//
// This mirrors `may_control` in `back/src/routes/printers.rs`, which is
// the authority — every control endpoint re-checks it, and a browser
// that got this wrong would simply be refused. What it buys is that the
// panel greys out at the same moment the server would say no, instead of
// offering buttons that answer 403.
//
// The rule is a booking of yours covering this minute that somebody
// has checked into. Check-in is what switches the mains on, so before
// it these buttons would reach a machine with no power — see
// `holds_now` in `routes/printers.rs`.
//
// Reading is not gated and never should be: telemetry and the cameras
// stay open to every authenticated caller, because knowing what a
// machine in a shared workshop is doing is not a privilege. Only the
// things that *move* a printer are behind a booking.
//
// Keep the two in step. If the rule changes on the server, change it
// here — the same standing arrangement as
// `ReservationConfig::slot_minutes_for` and `suggestedMinutes()`.
// --- the filament material question ----------------------------------
//
// "What will this be printed in" — PLA, PETG, TPU — is **hidden from
// every interface** pending a decision on whether it comes back or goes
// for good. One switch, read by the booking dialog, the bulk dialog,
// the settings page and every card and popup that draws a booking, so
// there is one fact to flip rather than a dozen deletions to undo.
//
// Nothing is removed underneath it: the column, the configured list,
// the `/api/reservations/settings` payload and the server's own
// validation all stand, and a booking that already carries a material
// keeps it in the database — it is simply not drawn and not asked for.
// The server accepts a booking with **no** material while this is off
// (`routes/reservations.rs`, both the single create and the bulk one)
// and still refuses one naming a material that is not on the list, so
// turning this back on needs no server change.
const MATERIAL_ASKED = false;

// Read through a function, not the constant: a top-level `const` in a
// classic script is not on `window`, so nothing else could see it.
function materialAsked() {
    return MATERIAL_ASKED;
}

// May this caller *move* this machine?
//
// Mirrors `Who::Staff` in `back/src/routes/printers.rs`, which is the
// authority — every one of those endpoints refuses a non-admin whatever
// this says. Since September 2026 the site does not start prints or
// drive hardware for anybody but an administrator: speed, fans,
// temperature, homing, jogging, extruding, filament changes, clearing a
// latched fault and the AI detectors are done at the machine, in the
// room. A booking still carries pause, resume, stop, the lights, a
// refresh and answering the printer's own question, because ending a
// bad print from off site is the thing remote access was for.
//
// Keep the two in step, the same standing arrangement as `mayControl`
// and `may_control`.
function mayActuate() {
    return !!(window.me && window.me.is_admin);
}

function mayControl(printerId) {
    if (!window.me) return false;
    // 導入方針 4.2: admin rights are ours to grant, and they carry the
    // whole fleet.
    if (window.me.is_admin) return true;
    if (!printerId) return false;

    // A machine an administrator has taken out of service is nobody
    // else's to drive, whatever they booked (requirements 1.4). Checked
    // before the booking, because "your booking is fine, the printer is
    // not" is the true answer.
    if (printerIsOutOfService(printerId)) return false;

    const now = Date.now();
    const mine = (window.reservations || [])
        .filter((r) => r.printer_id === printerId && r.status === 'approved')
        .filter(bookedByMe);
    // `started_at` is half the rule, not a detail of it: check-in is
    // what switches the machine on, so before it there is a dark
    // printer behind these buttons and nothing for stop to stop. See
    // `holds_now` in `routes/printers.rs`.
    const covers = (r) => !!r.started_at
        && Date.parse(r.start_time) <= now && now < Date.parse(r.end_time);

    // And that is the whole rule. There used to be an overrun grace
    // under it — your print still on the plate after your slot ran out,
    // for `control_grace_minutes`, while the machine was printing and
    // nobody else's booking had started — and it is deleted along with
    // the setting, exactly as `may_control` in `routes/printers.rs` is.
    // The slot's end is enforced now: the sweep in `main.rs` closes the
    // booking there, stops the print and queues the mains off, so there
    // is no overrun for a grace to follow. What is left after a slot is
    // the completion report, which reaches no machine.
    return mine.some(covers);
}

function printerIsOutOfService(printerId) {
    const printer = (window.printers || []).find((p) => p.id === printerId);
    return !!(printer && printer.out_of_service);
}

// Is this machine reporting a fault right now, and what does it say?
//
// Mirrors `fault_note` in `routes/printers.rs`, which is what actually
// refuses the booking — the same standing arrangement as `mayControl` /
// `may_control`.
//
// It is deliberately narrower than `statusKind`, which also paints a
// machine red for a FAILED job. A failed job is the *last job's*
// outcome: it sticks until a new print starts, and `cancelled` is lost
// on every reconnect, so it says nothing about whether the machine works
// now — see `fault_note` for what that cost printer-09. A live fault is
// an HMS entry, and only fatal or serious ones block.
//
// Null on an offline machine, deliberately: a printer nobody has
// switched on is not faulted, and booking one for tomorrow morning is
// the ordinary case.
//
// The sentence is Bambu's own, in the reader's language where their
// table has it. The severity word is not repeated here — the caller
// puts this in a line that already says what it is about.
function printerFault(printerId) {
    const data = (window.fleetData || {})[printerId];
    if (!data || !data.online) return null;

    const bad = (data.hms || [])
        .find((h) => h.severity === 'fatal' || h.severity === 'serious');
    if (!bad) return null;

    const sentence = localisedText(bad.text);
    return sentence
        ? `${sentence} (${bad.code})`
        : t('telemetry.hmsReported', { code: bad.code }).trim();
}

// Is this booking one of mine — mine to hold the machine with?
//
// The server answers this, on every row it sends. `is_owner` is the
// person who made the booking; `is_member` is somebody they shared it
// with, and both carry the printer controls for the slot. It is decided
// there rather than here because a member is matched by object id *or*
// by the address they were invited under (an invitation has only an
// address until its owner next signs in), and a browser reimplementing
// that match is a browser that will get it wrong.
//
// The fallback below is for a page still holding a response from before
// the fields existed. `user` is the stored identity — the Entra `oid`
// under token validation — and `/api/me` reports the same value as
// `identity`, not as `name`: `window.me` is the raw `/api/me` body and
// has no `name` field at all, so comparing against one was `undefined`
// every time and silently locked every non-admin out of their own
// booking.
function bookedByMe(record) {
    if (record.is_owner || record.is_member) return true;
    if (record.is_owner === false || record.is_member === false) return false;
    return !!window.me && !!window.me.identity && record.user === window.me.identity;
}

// reserve.js owns the booking settings and carries the defaults that
// match config.rs; shared.js is loaded first and must not assume it is
// there. With neither, the grace period is off — the safe direction,
// since it can only ever *grant* control.
function bookingSettingsOrNull() {
    if (typeof bookingSettings === 'function') return bookingSettings();
    return window.reservationSettings || null;
}

// Why the controls are not there, said once and in full. A greyed-out
// panel with no explanation reads as broken software; this reads as a
// rule, which is what it is.
function noControlNotice(printerId) {
    // Out of service is a different sentence from "you have no booking",
    // and saying the second when the first is true sends somebody off to
    // book a machine that will refuse them again.
    if (printerIsOutOfService(printerId)) {
        const printer = (window.printers || []).find((p) => p.id === printerId);
        return el('div', { class: 'control-locked' },
            el('p', { class: 'control-locked-title', text: t('maint.badge') }),
            el('p', { class: 'control-locked-body', text: t('maint.controlsBlocked') }),
            printer && printer.maintenance_note
                ? el('p', { class: 'control-locked-body', text: printer.maintenance_note })
                : null,
        );
    }

    // A slot of yours running right now that nobody has checked into is
    // its own sentence, and the only one of these with something to do
    // about it in the next minute. Saying "you do not have this printer
    // booked" to the person holding it — or promising controls "when
    // your booking starts" about a booking that started an hour ago —
    // sends them off to book a machine they are already standing at.
    // `holds_now` in `routes/printers.rs` is the rule.
    if (bookingAwaitingCheckin(printerId)) {
        return el('div', { class: 'control-locked' },
            el('p', { class: 'control-locked-title', text: t('controls.checkinTitle') }),
            el('p', { class: 'control-locked-body', text: t('controls.checkinBody') }),
        );
    }

    const next = nextBookingOfMine(printerId);
    return el('div', { class: 'control-locked' },
        el('p', { class: 'control-locked-title', text: t('controls.lockedTitle') }),
        // slotRange() lives in reserve.js, which both pages load — but
        // the notice is worth more than the sentence naming the slot, so
        // it degrades rather than throwing.
        el('p', { class: 'control-locked-body', text: next && typeof slotRange === 'function'
            ? t('controls.lockedNext', { when: slotRange(next.start_time, next.end_time) })
            : t('controls.lockedBody') }),
    );
}

// A booking of mine on this machine that is running now and has not been
// checked into. The one case where the controls are absent and the
// remedy is a press on this page rather than a booking request.
//
// Same shape as `mayControl`'s own window, minus the `started_at` it
// requires — so whenever this is true, `mayControl` is false for a
// reason the reader can fix.
function bookingAwaitingCheckin(printerId) {
    const now = Date.now();
    return (window.reservations || []).some((r) => r.printer_id === printerId
        && r.status === 'approved'
        && bookedByMe(r)
        && !r.started_at
        && Date.parse(r.start_time) <= now && now < Date.parse(r.end_time));
}

// The soonest booking of mine on this printer that has not ended, so the
// notice can say "yours starts at ..." rather than only "not now".
//
// `approved` and nothing else, because the sentence this feeds promises
// the controls will appear when that slot starts. A `cancelled`,
// `released`, `denied` or `voided` booking never will — and one of those
// is what put a January slot on the panel in September, since a closed
// booking keeps its future start time. A `pending` one might, and might
// not: it is a request, and promising on it is worse than the general
// sentence. With no approved slot the notice falls back to
// `controls.lockedBody`, which says the controls appear when a booking of
// yours is running and names no date at all.
function nextBookingOfMine(printerId) {
    const now = Date.now();
    return (window.reservations || [])
        .filter((r) => r.printer_id === printerId && bookedByMe(r)
            && r.status === 'approved'
            && Date.parse(r.end_time) > now)
        .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))[0] || null;
}

function renderControlsPanel() {
    const panel = document.getElementById('controls-panel');
    if (!panel) return;

    const id = window.selectedPrinterId;
    const data = id ? window.fleetData[id] : null;
    const signature = signatureOf(id, data);

    if (signature === controlsSignature) {
        syncControls(data);
        return;
    }
    controlsSignature = signature;
    controlUpdaters = [];
    // The elements the feed ticker writes into are about to be thrown
    // away; the next sync starts it again if the window is still open.
    stopFeedTicker();

    const heading = el('h3', { class: 'panel-heading', text: t('controls.heading') });

    if (!id) {
        panel.replaceChildren(heading,
            el('p', { class: 'control-hint', text: t('controls.selectHint') }));
        return;
    }
    if (!data) {
        panel.replaceChildren(heading,
            el('p', { class: 'control-hint', text: t('controls.waiting') }));
        return;
    }

    // No booking, no buttons. Everything below this line moves a machine
    // in a room the reader cannot see; the telemetry and camera panels
    // above are untouched and stay open to everyone.
    if (!mayControl(id)) {
        panel.replaceChildren(heading, noControlNotice(id));
        return;
    }

    const caps = data.capabilities || {};
    const parts = [heading];

    // Why a whole group is greyed out, said once at the top rather than
    // as a tooltip on every button.
    const reason = el('p', { class: 'control-hint control-hint--warn' });
    parts.push(reason);
    onSync((d) => {
        // The busy sentence names controls this reader may not have;
        // saying "movement is locked" to somebody with no movement
        // buttons explains nothing.
        // The same three readings the offline notice above makes, in
        // the same order, so one panel never says the machine is
        // booting while the panel above it says to check its network
        // settings.
        const offlineWhy = () => {
            if (poweringOn(id)) return t('controls.poweringOnReason');
            const plug = plugFor(id);
            return (plug && plug.online === true && plug.on === false)
                ? t('controls.offlinePowerOffReason')
                : t('controls.offlineReason');
        };
        const message = !d ? '' : (!d.online
            ? offlineWhy()
            : (d.busy && mayActuate() ? t('controls.busyReason') : ''));
        reason.textContent = message;
        reason.hidden = message === '';
    });

    // --- what the printer is asking ---
    // First, because it is the one thing on this panel the machine is
    // actively waiting for. Everything below it is optional; this is
    // not — a filament change that is not answered simply never
    // finishes, which is how printer #1 sat mid-unload for days.
    //
    // A filament question is the exception, and only in *where* it is
    // drawn: it belongs with the load and unload buttons that started
    // it, not in a card of its own at the far end of the panel from
    // them. It is drawn inside the filament section instead — which
    // stays exactly where it always is. Nothing on this panel moves
    // because the machine is busy: a control that changes position
    // while it is being used is worse than one that is far away.
    const question = askedQuestion(data);
    // Whether this reader gets the half of the panel that moves the
    // machine. A filament question is drawn beside the Load and Unload
    // buttons that caused it — but with no such buttons on the page it
    // has nowhere to be, so for everybody else it takes the ordinary
    // card at the top. The question still has to be answerable:
    // `/dialog` is the machine asking, not the site commanding, and a
    // change nobody answers never finishes.
    const actuate = mayActuate();

    if (question && (!isFilamentPrompt(question) || !actuate)) {
        parts.push(group('prompt', [promptCard(id, question)]));
    }
    // A question nobody can see is a question nobody answers, so the
    // section opens itself — in place — when one is waiting.
    if (actuate && isFilamentPrompt(question)) openSections.add('filament');

    // --- lights ---
    // One button per light. It shows the state the printer reports and
    // sends the opposite, so there is nothing to reason about: what you
    // see is what the machine says, and pressing it changes that.
    const lights = [lightToggle(id, t('controls.chamberLight'), 'chamber', 'chamber_light')];
    if (caps.work_light) {
        lights.push(lightToggle(id, t('controls.workLight'), 'work', 'work_light'));
    }
    parts.push(group('lights', lights));

    // --- the running job ---
    parts.push(group('job', [
        el('div', { class: 'control-row' },
            liveButton(t('controls.pause'), () => command(id, 'pause', 'POST'), 'warning',
                (d) => !d.online || d.gcode_state !== 'RUNNING'),
            liveButton(t('controls.resume'), () => command(id, 'resume', 'POST'), 'success',
                (d) => !d.online || d.gcode_state !== 'PAUSE'),
        ),
        el('div', { class: 'control-row' },
            liveButton(t('controls.stop'), async () => {
                if (!await askConfirm(t('controls.stopConfirm', { printer: printerLabel(id) }),
                                      { kind: 'danger' })) return;
                command(id, 'stop', 'POST');
            }, 'danger', (d) => !d.online || !d.busy, true),
        ),
        el('div', { class: 'control-row' },
            liveButton(t('controls.refresh'), () => command(id, 'refresh', 'POST'), 'secondary',
                (d) => !d.online, true),
        ),
    ]));

    // --- sending a file and starting it ---
    // Built by js/files.js, which is loaded only on the pages that
    // offer it and hides the whole group when files.enabled is off.
    if (typeof printGroup === 'function') {
        // The heading says what the button under it does: an
        // administrator prints, everybody else sends the file over.
        parts.push(group(actuate ? 'printFile' : 'sendFile', [printGroup(id)]));
        onSync((d) => {
            if (typeof syncPrintGroup === 'function') syncPrintGroup(d);
        });
    }

    // --- everything below moves the machine, and is staff-only ---
    //
    // Said once, where the controls used to be, rather than leaving a
    // reader to wonder whether the page is broken.
    if (!actuate) {
        parts.push(el('p', { class: 'control-hint', text: t('controls.atMachine') }));
        panel.replaceChildren(...parts);
        syncControls(data);
        return;
    }

    // --- speed (safe mid-print, and the useful one) ---
    parts.push(group('speed', [
        el('div', { class: 'control-row' },
            ...[1, 2, 3, 4].map((level) => {
                const btn = button(t(`speed.${level}`), () => command(id, 'speed', 'PUT', { level }));
                onSync((d) => {
                    btn.disabled = !d.online;
                    // The current setting is shown as selected rather
                    // than as a separate readout.
                    setKind(btn, d.speed_level === level ? 'accent' : 'secondary');
                    btn.setAttribute('aria-pressed', String(d.speed_level === level));
                });
                return btn;
            }),
        ),
    ]));

    // --- fans (safe mid-print) ---
    const fans = [fanRow(id, t('controls.fanPart'), 'part', 'part_fan')];
    if (caps.aux_fan) fans.push(fanRow(id, t('controls.fanAux'), 'aux', 'aux_fan'));
    if (caps.chamber_fan) fans.push(fanRow(id, t('controls.fanChamber'), 'chamber', 'chamber_fan'));
    parts.push(group('fans', fans));

    // --- everything below needs an idle machine ---
    parts.push(group('temperature', [
        temperatureRow(id, t('telemetry.nozzle'), 'nozzle', 'nozzle_target', 300),
        temperatureRow(id, t('telemetry.bed'), 'bed', 'bed_target', 120),
    ]));

    parts.push(group('movement', [
        el('div', { class: 'control-row' },
            liveButton(t('controls.home'), () => command(id, 'home', 'POST'), 'secondary', locked, true),
        ),
        jogRow(id, 'X'), jogRow(id, 'Y'), jogRow(id, 'Z'),
    ]));

    parts.push(group('filament', filamentControls(id, data)));

    // --- the X1's AI detectors ---
    if (caps.xcam) {
        parts.push(group('ai', [
            xcamToggle(id, t('controls.spaghetti'), 'spaghetti_detector'),
            xcamToggle(id, t('controls.firstLayer'), 'first_layer_inspector'),
            xcamToggle(id, t('controls.buildplate'), 'buildplate_marker_detector'),
        ]));
    }

    // --- clearing a latched fault ---
    if (data.print_error || (data.hms && data.hms.length > 0)) {
        parts.push(group('maintenance', [
            el('div', { class: 'control-row' },
                liveButton(t('controls.clearError'), async () => {
                    if (!await askConfirm(t('controls.clearErrorConfirm'))) return;
                    command(id, 'clear-error', 'POST');
                }, 'secondary', locked, true),
            ),
        ]));
    }

    panel.replaceChildren(...parts);
    syncControls(data);
}

// ---------------------------------------------------------------------
// The printer's own dialog
// ---------------------------------------------------------------------
//
// A Bambu machine asks questions. "Please pull out the filament on the
// spool holder"; "look at the nozzle — if filament came out press Done,
// if not push it in a little and press Retry". Until one of the answers
// it is offering arrives, the step it is halfway through does not
// finish. On the printer's own screen these are buttons; over MQTT they
// are `ams_control` messages, and without them a remote user can start
// a filament change but never complete one.
//
// Which answers are on offer is not guessed here: `errors.rs` reads it
// out of Bambu's published table for this printer's family, and the
// server refuses any answer the current question does not list.

function promptCard(printerId, detail) {
    const buttons = (detail.actions || []).map((action) => {
        const kind = ANSWER_KIND[action] || 'secondary';
        return button(t(`answer.${action}`), () => answer(printerId, action), kind, true);
    });

    return el('div', { class: `prompt prompt--${detail.level}` },
        el('p', { class: 'prompt-text', text: promptSentence(detail) }),
        el('div', { class: 'prompt-actions' }, ...buttons),
        el('p', { class: 'prompt-meta' },
            el('span', { text: t('prompt.code', { code: detail.code }) }),
        ),
    );
}

const ANSWER_KIND = {
    done: 'accent',
    continue: 'accent',
    retry: 'warning',
    resume_print: 'success',
    stop_print: 'danger',
    abort: 'danger',
    ok: 'secondary',
    ignore: 'secondary',
};

// The two that throw away work ask first; the rest are steps in a
// procedure and a confirmation on each would make it unusable.
async function answer(printerId, action) {
    if (action === 'stop_print'
        && !await askConfirm(t('answer.confirmStop', { printer: printerLabel(printerId) }),
                             { kind: 'danger' })) return;
    if (action === 'abort'
        && !await askConfirm(t('answer.confirmAbort', { printer: printerLabel(printerId) }),
                             { kind: 'danger' })) return;

    // `command` reports success and failure itself; the printer's own
    // refusal sentence is more use than anything that could be added.
    await command(printerId, 'dialog', 'POST', { action });
}

// ---------------------------------------------------------------------
// Filament
// ---------------------------------------------------------------------
//
// Loading and unloading is a procedure with a question in the middle of
// it, not a button press. This shows where in that procedure the
// machine is, offers the right slot to load from, and refuses to start
// a second change while the first one is still waiting to be answered.

// `stg_cur` values that mean "a filament change is under way". Only
// these count: the stage field latches, so an idle machine still
// reporting 22 is not unloading anything.
const FILAMENT_STAGES = new Set([4, 6, 22, 24, 32]);

// Bambu groups its codes by subsystem in the first four hex digits, and
// 07FF is the AMS and extruder: every question asked in the middle of a
// load or an unload carries it. Those belong next to the buttons that
// started them. A bed fault or a print error offering "resume" or
// "stop" does not, and keeps its own card at the top of the panel.
// About how long the machine gives you once the extruder path reads
// clear. Measured on printer #3: it ended the change 14 seconds after
// the spool read empty on one attempt and 18 on another, with nothing
// said either time — the stage simply returned to 0 and the panel went
// quiet, which is indistinguishable from the button having done
// nothing. That silence is what this section exists to break.
const FEED_WINDOW_SECONDS = 15;

// What this page last asked a printer to do with its filament, and how
// the change it started ended. A load and an unload run through the
// same stages and both read `active_tray` 255 partway, so which one is
// happening cannot be recovered from telemetry — only remembered from
// the button that started it.
const filamentRuns = new Map();

function filamentRun(printerId) {
    if (!filamentRuns.has(printerId)) filamentRuns.set(printerId, {});
    return filamentRuns.get(printerId);
}

function startFilamentRun(printerId, operation) {
    filamentRuns.set(printerId, { operation, startedAt: Date.now(), changing: false });
}

// Follows one change through its states, so the section can say which
// one it is in. Called on every sync; keeps its own record because the
// interesting moments are transitions, not values.
function trackFilamentRun(printerId, d) {
    const run = filamentRun(printerId);
    const changing = FILAMENT_STAGES.has(d.stage);
    // 255 is the machine's "nothing in the extruder". Reaching it in the
    // middle of a load is the moment the feed window opens.
    const empty = String(d.active_tray) === '255';

    if (changing && !run.changing) {
        run.changing = true;
        run.outcome = null;
    }

    if (changing && empty) {
        if (!run.feedOpenedAt) run.feedOpenedAt = Date.now();
    } else {
        run.feedOpenedAt = null;
    }

    if (!changing && run.changing) {
        run.changing = false;
        run.feedOpenedAt = null;
        // The one field that separates a load that worked from one that
        // timed out, and the one the page never used to show.
        run.outcome = empty ? 'empty' : 'loaded';
        run.endedTray = d.active_tray;
        run.endedAt = Date.now();
    }

    return run;
}

// How long an outcome line stays up after the change ends.
const OUTCOME_VISIBLE_MS = 120000;

function trayName(id) {
    return String(id) === '254'
        ? t('filament.spool')
        : t('filament.amsTray', { id: amsSlotLabel(id) });
}

function isFilamentCode(code) {
    return String(code || '').toUpperCase().startsWith('07FF');
}

function isFilamentPrompt(detail) {
    return !!detail && isFilamentCode(detail.code);
}

// Whether the filament section has anything to offer about this
// machine right now — a question waiting to be answered, or a change
// under way. Only then is it worth sending a reader down to it, and
// only if the page has one at all.
function filamentSectionIsLive(data) {
    if (!data || !document.getElementById('controls-panel')) return false;
    // No filament section on this page for this reader, so there is
    // nowhere to point a warning at.
    if (!mayActuate()) return false;
    return isFilamentPrompt(askedQuestion(data)) || FILAMENT_STAGES.has(data.stage);
}

// The question the machine is actually waiting on, or null. A code with
// no answers to offer is a report, not a question.
function askedQuestion(data) {
    const detail = data && data.print_error_detail;
    return detail && (detail.actions || []).length ? detail : null;
}

// An AMS publishes its empty slots as well as its loaded ones. They
// belong in the status chips — "slot 3 is empty" is worth knowing — but
// not in a menu of things to feed the extruder from, which is a
// guaranteed error at the machine.
function trayHoldsFilament(tray) {
    return !!(tray.kind || tray.colour);
}

function filamentControls(printerId, data) {
    const trays = data.trays || [];
    const amsTrays = trays.filter((tray) => !tray.external && trayHoldsFilament(tray));

    // Where to load from. With no AMS there is only the external spool
    // holder, so there is nothing to choose and nothing is shown.
    let source = amsTrays.length ? Number(amsTrays[0].id) : 254;
    const rows = [];

    // The question first, when there is one, because it is the only
    // thing here the machine is actually waiting for — and it sits with
    // the buttons that caused it rather than a panel away from them.
    // The machine's own warning about the same procedure stays at the
    // top with every other warning; it carries a line pointing here.
    const question = askedQuestion(data);
    if (isFilamentPrompt(question)) rows.push(promptCard(printerId, question));

    if (amsTrays.length) {
        const select = el('select', {
            class: 'ams-select',
            onchange: () => { source = Number(select.value); },
        },
            ...amsTrays.map((tray) => el('option', {
                value: tray.id,
                text: tray.kind
                    ? t('files.amsOptionKind', { id: amsSlotLabel(tray.id), kind: tray.kind })
                    : t('filament.amsTray', { id: amsSlotLabel(tray.id) }),
            })),
            el('option', { value: '254', text: t('filament.spool') }),
        );
        rows.push(el('div', { class: 'control-row control-row--labelled' },
            el('span', { class: 'control-row-label', text: t('filament.loadFrom') }),
            select,
        ));
    }

    // A change that is waiting to be answered must not be restarted, and
    // saying so beats a button that silently does nothing useful.
    const asking = () => !!(window.fleetData[printerId]
        && window.fleetData[printerId].print_error_detail
        && (window.fleetData[printerId].print_error_detail.actions || []).length);

    const blocked = (d) => locked(d) || asking();

    // The moment the extruder path clears, the printer waits only a few
    // seconds for filament to arrive and then ends the change without
    // loading anything. Nothing on the machine announces that window,
    // and nothing announced it here either — so it is drawn as loudly
    // as one of the printer's own questions, because it is one.
    const feedText = el('p', { class: 'prompt-text' });
    const feedMeta = el('p', { class: 'prompt-meta' });
    const feedCard = el('div', {
        class: 'prompt prompt--warning filament-feed',
        role: 'status',
        hidden: 'hidden',
    }, feedText, feedMeta);
    rows.push(feedCard);

    rows.push(el('div', { class: 'control-row' },
        liveButton(t('controls.load'),
            () => {
                startFilamentRun(printerId, 'load');
                command(printerId, 'filament', 'POST', { operation: 'load', tray: source });
            },
            'secondary', blocked),
        liveButton(t('controls.unload'),
            () => {
                startFilamentRun(printerId, 'unload');
                command(printerId, 'filament', 'POST', { operation: 'unload' });
            },
            'secondary', blocked),
    ));

    rows.push(el('div', { class: 'control-row' },
        liveButton(t('controls.extrude'),
            () => command(printerId, 'extrude', 'POST', { millimetres: 10 }), 'secondary', locked),
        liveButton(t('controls.retract'),
            () => command(printerId, 'extrude', 'POST', { millimetres: -10 }), 'secondary', locked),
    ));

    // What the machine is doing right now, in the reader's language.
    // This is the line that tells somebody the unload really is running
    // and they have not simply pressed a dead button.
    const status = el('p', { class: 'control-hint control-hint--left' });

    // Seconds tick while the window is open whether or not the printer
    // says anything, and a machine mid-change can be silent for its
    // whole length. Driving this from telemetry alone would freeze the
    // count at the moment it matters most.
    const drawFeed = () => {
        const run = filamentRun(printerId);
        if (!run.feedOpenedAt) return;
        const elapsed = Math.round((Date.now() - run.feedOpenedAt) / 1000);
        feedText.textContent = t('filament.feedNow');
        feedMeta.textContent = t('filament.feedElapsed', { elapsed });
    };

    onSync((d) => {
        const run = trackFilamentRun(printerId, d);
        const changing = FILAMENT_STAGES.has(d.stage);
        // Only for a load this page started: an unload passes through
        // the same empty reading on its way to finishing, and telling
        // somebody to push filament in then would be worse than saying
        // nothing.
        const feeding = !!run.feedOpenedAt && run.operation === 'load' && !asking();

        feedCard.hidden = !feeding;
        if (feeding) {
            drawFeed();
            startFeedTicker(drawFeed);
        } else {
            stopFeedTicker();
        }

        const recentOutcome = run.outcome && run.operation
            && (Date.now() - run.endedAt) < OUTCOME_VISIBLE_MS;

        if (asking()) {
            // The card is directly above this line now, so point at it
            // rather than describing where it is.
            status.textContent = t('filament.answerHere');
        } else if (feeding) {
            status.textContent = t('filament.feedHint', { seconds: FEED_WINDOW_SECONDS });
        } else if (changing) {
            status.textContent = t('filament.busyStage', { stage: stageText(d.stage) });
        } else if (recentOutcome) {
            // What the change actually did, which used to be left to be
            // inferred from a panel that had simply gone quiet.
            if (run.outcome === 'loaded') {
                status.textContent = t('filament.outcomeLoaded', { tray: trayName(run.endedTray) });
            } else if (run.operation === 'unload') {
                status.textContent = t('filament.outcomeUnloaded');
            } else {
                status.textContent = t('filament.outcomeEmpty');
            }
        } else {
            status.textContent = t('filament.idleHint');
        }
    });
    rows.push(status);

    return rows;
}

// One ticker for the whole page: only one printer's controls are on
// screen at a time, and it must not outlive them.
let feedTicker = null;

function startFeedTicker(draw) {
    if (feedTicker) return;
    feedTicker = setInterval(draw, 1000);
}

function stopFeedTicker() {
    if (!feedTicker) return;
    clearInterval(feedTicker);
    feedTicker = null;
}

// The stage name on its own, without the "is it busy" reasoning
// statusText() applies.
function stageText(stage) {
    return hasString(`stage.${stage}`) ? t(`stage.${stage}`) : String(stage);
}

/// Movement, temperature and filament need an idle, reachable machine.
function locked(d) {
    return !d.online || d.busy;
}

function onSync(update) {
    controlUpdaters.push(update);
}

function syncControls(data) {
    if (!data) return;
    for (const update of controlUpdaters) update(data);
}

// A collapsible group. Collapsed by default except the two used
// constantly, because the full set is long.
//
// `key` is the untranslated name of the section — it identifies the
// group in `openSections`, so which sections are open survives a
// language change. The caption comes from `group.<key>`.
function group(key, children) {
    const body = el('div', { class: 'control-body' }, ...children);
    const toggle = el('button', {
        type: 'button',
        class: 'control-group-header',
    }, el('span', { text: t(`group.${key}`) }), el('span', { class: 'chevron', text: '⌄' }));

    const apply = (open) => {
        // A class, not the `hidden` attribute: `.control-body` sets
        // `display: flex`, and an author rule beats the user agent's
        // `[hidden] { display: none }`. Setting `hidden` here looked
        // right in the DOM and did nothing on screen.
        body.classList.toggle('control-body--collapsed', !open);
        toggle.setAttribute('aria-expanded', String(open));
    };

    toggle.addEventListener('click', () => {
        const open = !openSections.has(key);
        if (open) openSections.add(key); else openSections.delete(key);
        apply(open);
    });

    apply(openSections.has(key));
    return el('div', { class: 'control-group' }, toggle, body);
}

function button(label, onClick, kind = 'accent', full = false) {
    const node = el('button', {
        type: 'button',
        class: `control-btn control-btn--${kind}${full ? ' control-btn--full' : ''}`,
        onclick: onClick,
    }, label);
    node.dataset.kind = kind;
    return node;
}

function setKind(node, kind) {
    if (node.dataset.kind === kind) return;
    node.classList.remove(`control-btn--${node.dataset.kind}`);
    node.classList.add(`control-btn--${kind}`);
    node.dataset.kind = kind;
}

// A button whose disabled state follows the telemetry.
function liveButton(label, onClick, kind, isDisabled, full = false) {
    const node = button(label, onClick, kind, full);
    onSync((d) => { node.disabled = isDisabled(d); });
    return node;
}

// One light, one button.
//
// The printer reports what its lights are actually doing, so the button
// shows that and sends the opposite. No separate On and Off buttons to
// compare, and no chance of the page disagreeing with the machine.
function lightToggle(printerId, label, node, field) {
    const btn = el('button', { type: 'button', class: 'toggle-btn' },
        el('span', { class: 'toggle-dot' }),
        el('span', { class: 'toggle-label', text: label }),
        el('span', { class: 'toggle-state' }),
    );
    btn.dataset.kind = 'secondary';

    let isOn = false;
    btn.addEventListener('click', () => command(printerId, 'light', 'PUT', {
        state: isOn ? 'off' : 'on', node,
    }));

    onSync((d) => {
        const mode = d[field];
        isOn = mode === 'on';
        btn.disabled = !d.online;
        // A "flashing" work light is neither on nor off, and pretending
        // otherwise would make the button lie.
        btn.querySelector('.toggle-state').textContent = mode
            ? (mode === 'on' ? t('common.on') : (mode === 'off' ? t('common.off') : mode))
            : t('common.unknown');
        btn.classList.toggle('toggle-btn--on', isOn);
        btn.setAttribute('aria-pressed', String(isOn));
        btn.title = t('controls.lightTitle', {
            label,
            state: mode ? (mode === 'on' ? t('common.on') : (mode === 'off' ? t('common.off') : mode))
                        : t('controls.lightUnknownState'),
            next: isOn ? t('controls.turnOff') : t('controls.turnOn'),
        });
    });
    return btn;
}

// ---------------------------------------------------------------------
// Mains power
// ---------------------------------------------------------------------
//
// A Tapo plug is a different system from the printer — different
// protocol, different network conversation, its own poll loop — and none
// of that is the reader's problem. Mains power is one more thing about
// this machine, so the switch is one more control in this machine's
// panel, between the light it turns on and the job it makes possible.
// There is no plug page.
//
// It is a toggle for the reason the light buttons are: it shows the
// state the plug reports and sends the opposite, so there is nothing to
// compare and no chance of the page disagreeing with the hardware. The
// plug also has a physical button, which is why `tapo.rs` pushes its
// state onto the telemetry socket — a switch pressed at the wall
// corrects this toggle without anyone reloading.

// The nozzle temperature below which mains may be cut. Mirrors
// `SAFE_NOZZLE_C` in `back/src/routes/plugs.rs`, which is the authority
// — this exists so the toggle greys out at the same moment the server
// would refuse, instead of offering a button that answers 409.
const SAFE_NOZZLE_C = 50;

// The plug that powers a machine, or null. `validate_plugs` refuses a
// config where two plugs claim one printer, so the first match is the
// only match.
function plugFor(printerId) {
    return Object.values(window.fleetPlugs || {})
        .find((plug) => plug.printer_id === printerId) || null;
}

// Was this machine's mains switched on within the last minute?
//
// `powering_on_until` is stamped by `tapo.rs` when a plug is seen going
// from off to on — an administrator's toggle, a check-in, or somebody's
// thumb on the plug itself — and the server sends it only while it is
// still in the future, so this is one comparison and no arithmetic.
// `POWER_ON_GRACE` there is the authority; nothing here knows how long
// the window is.
//
// It says nothing about whether the printer is reachable, and every
// caller pairs it with `!online` for that reason: a machine that has
// already answered MQTT is simply online, and the window under it is of
// no interest to anybody. What it buys is the minute *before* that
// first frame, where the only other thing the page could say is "not
// connected, check that it is powered on" — about a machine the reader
// has just this second powered on.
function poweringOn(printerId) {
    const plug = plugFor(printerId);
    if (!plug || !plug.powering_on_until) return false;
    const until = Date.parse(plug.powering_on_until);
    return Number.isFinite(until) && until > Date.now();
}

// One timer, for the end of the window and nothing else.
//
// Both ways *into* "starting up" arrive as frames — the plug frame that
// opens it, the telemetry frame that ends it by the machine reporting —
// and the panel is drawn again for each. The way out of it by running
// out of time arrives as nothing at all: a printer that never comes up
// publishes no telemetry, and its plug's next poll is up to fifteen
// seconds after the minute is over. So the one thing a clock is needed
// for is the moment the page stops being allowed to say "starting up",
// and it is exactly one `setTimeout`, not a ticker.
//
// Called with a null printer to cancel: a machine that came up while the
// window was open has nothing left to redraw for.
let poweringOnTimer = null;

function armPoweringOnTick(printerId) {
    if (poweringOnTimer) {
        clearTimeout(poweringOnTimer);
        poweringOnTimer = null;
    }
    if (!printerId) return;
    const plug = plugFor(printerId);
    if (!plug || !plug.powering_on_until) return;
    const left = Date.parse(plug.powering_on_until) - Date.now();
    if (!Number.isFinite(left) || left <= 0) return;
    // A little past the instant itself, so the redraw cannot land on the
    // boundary and find the window still open by a millisecond.
    poweringOnTimer = setTimeout(() => {
        poweringOnTimer = null;
        renderTelemetryPanel();
        syncControls(window.fleetData[printerId]);
        if (typeof updateWeekStatus === 'function') updateWeekStatus();
    }, left + 250);
}

// Why mains power to this machine must not be cut right now, or null.
//
// Mirrors `power_off_block` in `back/src/routes/plugs.rs`, which is the
// authority and re-checks every request — the same standing arrangement
// as `may_control` / `mayControl()`.
//
// Fails **closed**, exactly as the server does: a printer with no
// telemetry, one that is not connected, or one that has reported no
// nozzle temperature is refused, because being unable to check the
// conditions is not the same as their being met. The reading from a
// machine that stopped answering is whatever it last said, possibly
// hours ago, and a hotend that was at 240 °C when the link dropped is
// the case this exists for.
function powerOffBlock(printerId) {
    const transfer = (window.fleetTransfers || {})[printerId];
    if (transfer && (transfer.stage === 'sending' || transfer.stage === 'starting')) {
        return { code: 'transferring' };
    }

    const d = window.fleetData[printerId];
    if (!d) return { code: 'unverifiable' };
    // Before the connectivity test: `busy` latches true on a machine
    // that lost its link mid-print, and that is the better answer.
    if (d.busy) return { code: 'printing' };
    if (d.online !== true) return { code: 'unverifiable' };
    if (typeof d.nozzle_temp !== 'number') return { code: 'unverifiable' };
    return d.nozzle_temp >= SAFE_NOZZLE_C
        ? { code: 'hot', nozzle: d.nozzle_temp }
        : null;
}

function powerBlockText(block, printerId) {
    const printer = printerLabel(printerId);
    if (block.code === 'printing') return t('plugs.blockPrinting', { printer });
    if (block.code === 'transferring') return t('plugs.blockTransferring', { printer });
    // `unverifiable` is not a toast: it opens the tick-box dialog
    // instead. This is the fallback if one ever reaches here.
    if (block.code === 'unverifiable') return t('plugs.offUncheckedBody', { printer });
    return t('plugs.blockHot', {
        printer,
        nozzle: Math.round(block.nozzle),
        safe: SAFE_NOZZLE_C,
    });
}

// The toggle itself, plus the line that says what the plug is doing — or
// why the switch will not move.
//
// It is drawn in the **telemetry** panel's heading, beside the machine's
// status badge, not down in the control groups: mains power is the first
// fact about a printer, and on a machine that is switched off it is the
// only control on the page that does anything. Everything else in that
// panel is a readout, so the button is the one thing there that acts.
//
// Which means it outlives its container. `renderTelemetryPanel` rebuilds
// the whole card on every telemetry frame — several times a minute — and
// a button replaced under the finger about to press it is exactly what
// `controlsSignature` exists to prevent in the control panel. So the
// node is built once per printer and *moved* into each freshly built
// heading; appending an existing element relocates it and keeps its
// listeners, its focus and its pending click.
let powerWidget = null;

function powerWidgetFor(printerId) {
    if (powerWidget && powerWidget.printerId === printerId) return powerWidget;
    powerWidget = buildPowerWidget(printerId);
    return powerWidget;
}

// A language change re-translates by rebuilding, and the cached node
// holds the old label.
function dropPowerWidget() {
    powerWidget = null;
}

function buildPowerWidget(printerId) {
    const btn = el('button', { type: 'button', class: 'toggle-btn toggle-btn--inline' },
        el('span', { class: 'toggle-dot' }),
        el('span', { class: 'toggle-label', text: t('plugs.mains') }),
        el('span', { class: 'toggle-state' }),
    );

    let plug = null;
    let isOn = false;
    // A command is out and has not been answered yet.
    //
    // Without this a double-click is two POSTs, and switching mains is
    // not idempotent in the way a light is: the second press is decided
    // from `isOn`, which is still the pre-command state until the
    // answer lands, so a quick second click either sends the same
    // command twice — two overlapping KLAP sessions to one plug — or,
    // once the first answer has arrived, sends the opposite and turns
    // the machine straight back on.
    let inFlight = false;
    // A question is on screen. The modal makes the page inert so the
    // button cannot be pressed again, but the click that opened it and
    // one already in the queue can both arrive first.
    let asking = false;

    btn.addEventListener('click', async () => {
        if (inFlight || asking || !plug) return;

        // Nothing below can be attempted on a plug that is not
        // answering, and the reason is worth saying rather than leaving
        // the press to fail at the server.
        if (!plug.online) {
            showToast(plug.error ? t('plugs.unreachableWhy', { why: plug.error })
                                 : t('plugs.unreachable'), 'error');
            return;
        }

        const printer = printerLabel(printerId);
        const wanted = !isOn;
        // What the caller states they have checked, sent with the
        // command. Only ever `unverifiable`: see `power_off_block`.
        let acknowledge = null;

        if (!wanted) {
            // Read at the moment of the press, not when the button was
            // drawn: a panel sits open for minutes and a print can start
            // under it.
            const block = powerOffBlock(printerId);

            // A known hazard is refused outright and says so. There is
            // no tick-box for these: the machine is telling us it is
            // printing, or that its nozzle is at 210 °C, and no
            // acknowledgement makes cutting mains a good idea.
            if (block && block.code !== 'unverifiable') {
                showToast(powerBlockText(block, printerId), 'error');
                return;
            }

            asking = true;
            try {
                const ok = block
                    // Not a hazard but the absence of information, and
                    // the operator standing in the room can supply what
                    // the site cannot read.
                    ? await confirmDialog({
                        title: t('plugs.offUncheckedTitle', { printer }),
                        body: t('plugs.offUncheckedBody', { printer }),
                        warning: t('plugs.offUncheckedWarning'),
                        acknowledge: t('plugs.offUncheckedAck', { printer }),
                        confirmLabel: t('plugs.offAction'),
                        kind: 'danger',
                    })
                    : await confirmDialog({
                        title: t('plugs.offTitle', { printer }),
                        body: t('plugs.offBody', { printer }),
                        confirmLabel: t('plugs.offAction'),
                        kind: 'danger',
                    });
                if (!ok) return;
            } finally {
                asking = false;
            }
            if (block) acknowledge = block.code;
        } else {
            // Powering a Bambu machine on makes it home: the toolhead
            // sweeps the bed and the Z probe touches down. Anything left
            // on the plate — a finished part, a purge blob, a scraper —
            // is in the way of that, and the machine has no idea it is
            // there. Nobody but a person in the room can know, which is
            // exactly what the tick-box asks.
            asking = true;
            try {
                const ok = await confirmDialog({
                    title: t('plugs.onTitle', { printer }),
                    body: t('plugs.onBody', { printer }),
                    warning: t('plugs.onWarning'),
                    acknowledge: t('plugs.onAck'),
                    confirmLabel: t('plugs.onAction'),
                    kind: 'accent',
                });
                if (!ok) return;
            } finally {
                asking = false;
            }
        }

        inFlight = true;
        sync();
        try {
            await setPlugPower(plug, wanted, acknowledge);
        } finally {
            inFlight = false;
            sync();
        }
    });

    // The button says what the plug is doing and nothing else.
    //
    // It is deliberately **not** greyed out when a power-off would be
    // refused, and there is no warning line under it. A control that
    // disables itself has to explain why, which put a standing yellow
    // notice in a status card that is otherwise all readouts — for a
    // state that changes minute to minute and that nobody is looking at
    // the switch to read. The reason belongs to the press: click it and
    // it tells you.
    const sync = () => {
        plug = plugFor(printerId);
        if (!plug) {
            btn.disabled = true;
            return;
        }

        isOn = plug.on === true;
        btn.classList.toggle('toggle-btn--on', isOn);
        btn.setAttribute('aria-pressed', String(isOn));

        // What the plug says, in the same words the lights use — or that
        // a command is still out, because a plug takes the best part of
        // a second and a button that looks unchanged reads as ignored.
        const state = inFlight ? t('plugs.switching')
            : (!plug.online
                ? t('plugs.offline')
                : (plug.on === true ? t('common.on')
                    : (plug.on === false ? t('common.off') : t('common.unknown'))));
        btn.querySelector('.toggle-state').textContent = state;

        // The only thing that disables it is a command already out.
        btn.disabled = inFlight;

        // The wattage has nowhere else to go now that the line under the
        // button is gone, and it is worth keeping: it is the one reading
        // that says whether anything is actually drawing power.
        const draw = (isOn && typeof plug.watts === 'number')
            ? ` · ${t('plugs.drawing', { watts: plug.watts.toFixed(1) })}` : '';
        btn.title = t('plugs.toggleTitle', {
            state,
            next: isOn ? t('controls.turnOff') : t('controls.turnOn'),
        }) + draw;
    };

    sync();
    return { printerId, node: btn, sync };
}

// Switch a plug. The server is the authority on whether it may move —
// it re-runs the interlock and answers 409 with the sentence to show —
// and it answers with the plug's post-command state, so the toggle
// settles on what the hardware did rather than on what was asked.
async function setPlugPower(plug, on, acknowledge = null) {
    try {
        const response = await fetch(`/api/plugs/${encodeURIComponent(plug.id)}/power`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // `acknowledge` names the one refusal the caller has stated
            // they checked in person. The server accepts it for that
            // refusal alone and still hard-refuses the rest, so this is
            // not a `force` flag by another name.
            body: JSON.stringify(acknowledge ? { on, acknowledge } : { on }),
        });
        if (!response.ok) {
            const text = (await response.text()).trim();
            showToast(text || t('common.refused', { status: response.status }), 'error');
            return false;
        }
        const updated = await response.json();
        window.fleetPlugs[updated.id] = updated;
        document.dispatchEvent(new CustomEvent('plugsChanged'));
        renderTelemetryPanel();
        showToast(on ? t('plugs.switchedOn', { name: plug.name })
                     : t('plugs.switchedOff', { name: plug.name }), 'ok');
        return true;
    } catch (err) {
        console.error('Could not switch the plug:', err);
        showToast(t('common.noServer'), 'error');
        return false;
    }
}

function xcamToggle(printerId, label, module) {
    const btn = el('button', { type: 'button', class: 'toggle-btn' },
        el('span', { class: 'toggle-dot' }),
        el('span', { class: 'toggle-label', text: label }),
        el('span', { class: 'toggle-state' }),
    );

    let enabled = false;
    btn.addEventListener('click', () => command(printerId, 'xcam', 'PUT', {
        module, enabled: !enabled,
    }));

    onSync((d) => {
        enabled = !!(d.xcam && d.xcam[module]);
        btn.disabled = !d.online;
        btn.querySelector('.toggle-state').textContent = enabled ? t('common.on') : t('common.off');
        btn.classList.toggle('toggle-btn--on', enabled);
        btn.setAttribute('aria-pressed', String(enabled));
    });
    return btn;
}

function fanRow(printerId, label, fan, field) {
    const slider = el('input', {
        type: 'range', min: '0', max: '100', step: '5', value: '0', class: 'fan-slider',
    });
    const readout = el('span', { class: 'fan-readout', text: dash });

    // While the pointer is down the slider belongs to the user, not to
    // the printer; a report landing mid-drag must not yank it.
    let dragging = false;
    slider.addEventListener('pointerdown', () => { dragging = true; });
    slider.addEventListener('input', () => { readout.textContent = `${slider.value}%`; });

    const commit = () => {
        dragging = false;
        command(printerId, 'fan', 'PUT', { fan, percent: Number(slider.value) });
    };
    // `change` covers keyboard use too, where there is no pointer.
    slider.addEventListener('change', commit);
    slider.addEventListener('pointercancel', () => { dragging = false; });

    onSync((d) => {
        slider.disabled = !d.online;
        if (dragging || document.activeElement === slider) return;
        const value = d[field];
        slider.value = String(value ?? 0);
        readout.textContent = percent(value);
    });

    return el('div', { class: 'control-row control-row--labelled' },
        el('span', { class: 'control-row-label', text: label }),
        slider,
        readout,
    );
}

function temperatureRow(printerId, label, target, field, max) {
    const input = el('input', {
        type: 'number', min: '0', max: String(max), step: '5', value: '0', class: 'temp-input',
    });

    const set = button(t('controls.set'), () => {
        const value = Number(input.value);
        if (!Number.isFinite(value) || value < 0 || value > max) {
            showToast(t('controls.tempRange', { label, max }), 'error');
            return;
        }
        command(printerId, 'temperature', 'PUT', { target, celsius: value });
    }, 'secondary');

    const off = button(t('common.off'),
        () => command(printerId, 'temperature', 'PUT', { target, celsius: 0 }), 'secondary');

    onSync((d) => {
        const disabled = locked(d);
        input.disabled = disabled;
        set.disabled = disabled;
        off.disabled = disabled;
        // Never overwrite a number somebody is in the middle of typing.
        if (document.activeElement !== input) {
            input.value = String(Math.round(d[field] ?? 0));
        }
    });

    return el('div', { class: 'control-row control-row--labelled' },
        el('span', { class: 'control-row-label', text: label }),
        input,
        el('span', { class: 'control-row-unit', text: '°C' }),
        set,
        off,
    );
}

function jogRow(printerId, axis) {
    return el('div', { class: 'control-row control-row--labelled' },
        el('span', { class: 'control-row-label', text: axis }),
        ...[-10, -1, 1, 10].map((distance) => liveButton(
            distance > 0 ? `+${distance}` : String(distance),
            () => command(printerId, 'move', 'POST', { axis: axis.toLowerCase(), distance }),
            'secondary', locked,
        )),
    );
}

// ---------------------------------------------------------------------
// Talking to the control API
// ---------------------------------------------------------------------

// Every control goes through here so that one failure path — and one
// way of reporting it — covers all of them. The server answers a refusal
// with a sentence meant for a human, so it is shown as-is.
async function command(printerId, endpoint, method, body = null) {
    const options = { method, headers: { 'Content-Type': 'application/json' } };
    if (body) options.body = JSON.stringify(body);

    try {
        const response = await fetch(`/api/printers/${encodeURIComponent(printerId)}/${endpoint}`, options);
        if (!response.ok) {
            const text = (await response.text()).trim();
            console.error(`Command '${endpoint}' failed (${response.status}): ${text}`);
            showToast(text || t('common.refused', { status: response.status }), 'error');
            return false;
        }
        showToast(t('common.sent'), 'ok');
        return true;
    } catch (err) {
        console.error(`Network error sending '${endpoint}':`, err);
        showToast(t('common.noServer'), 'error');
        return false;
    }
}

// A refusal is normal here — "that printer is not connected", "a job is
// on the plate" — and a modal alert() for each one would be punishing.
//
// Most refusals are reported by a button inside a dialog — the booking
// dialog, the fault report, a confirm — and `showModal()` puts a dialog
// in the **top layer**, above every z-index there is. A plain fixed
// element cannot be raised over it, so the notice that says why the
// press did nothing was painted behind the thing that asked for it. The
// toast is therefore a `popover` (manual, so nothing light-dismisses it
// and it never steals focus), which is the other way into the top layer.
// The top layer is ordered by when each member entered it, so the popover
// is re-shown on every toast — otherwise a dialog opened after the first
// one would cover the next.
const TOAST_FADE_MS = 300;
const toastCanFloat = typeof HTMLElement !== 'undefined'
    && typeof HTMLElement.prototype.showPopover === 'function';
let toastTimer = null;
let toastHideTimer = null;
function showToast(message, kind = 'ok') {
    let toast = document.getElementById('toast');
    if (!toast) {
        toast = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
        if (toastCanFloat) toast.setAttribute('popover', 'manual');
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.className = `toast toast--${kind}`;
    clearTimeout(toastTimer);
    clearTimeout(toastHideTimer);
    if (toastCanFloat) {
        // Re-entering the top layer is what puts it above a dialog that
        // opened since the last toast. hidePopover() on a hidden popover
        // throws, so both halves are guarded.
        try { toast.hidePopover(); } catch { /* was not showing */ }
        try { toast.showPopover(); } catch { /* not connected yet */ }
    }
    // A popover goes display:none → block; the transition needs a
    // resolved starting style, so force one rather than trusting a frame.
    void toast.offsetWidth;
    toast.classList.add('toast--visible');
    toastTimer = setTimeout(() => {
        toast.classList.remove('toast--visible');
        toastHideTimer = setTimeout(() => {
            if (toastCanFloat) {
                try { toast.hidePopover(); } catch { /* already hidden */ }
            }
        }, TOAST_FADE_MS);
    }, 4000);
}

// --- image lightbox ---------------------------------------------------
//
// Plate previews live in lists, so on the page they are thumbnails. On a
// phone held next to a machine the only question is "is this the right
// plate?", and 48 px does not answer it. Tapping one shows the picture
// at its own size.
//
// A native <dialog>, like the booking form: Escape closes it, the page
// behind it goes inert, and the backdrop costs no JavaScript. Nesting
// one inside another modal dialog is what the top layer is for, so this
// works from inside the booking dialog too.

// ---------------------------------------------------------------------
// Asking before doing something irreversible
// ---------------------------------------------------------------------
//
// `confirm()` was doing this job and cannot do all of it. It takes one
// string, styles nothing, and — the part that matters here — has no way
// to make somebody state that they have *checked* something. "Are you
// sure?" is answered yes by reflex; a tick-box that says what was
// checked is a different question, and the Confirm button stays dead
// until it is answered.
//
// Two power actions need that and they are not the same question.
// Switching a machine **on** makes it home, so the plate has to be
// clear. Switching one **off** that the site cannot read — no telemetry,
// not connected — means the operator is the only thing that knows
// whether it is printing or still hot, so they say so. An ordinary
// power-off on an idle, cool, connected machine gets a plain confirm,
// because there is nothing to have checked.
//
// A native <dialog>: Escape cancels, the page behind goes inert, the
// backdrop costs no JavaScript, and it nests inside another modal.
// Resolves true only if Confirm was pressed.
//
// `notice: true` makes it a statement rather than a question: one button,
// which closes it. That is not a confirmation dialog wearing a disguise
// — it is for the case where the answer is *no* and the reader needs to
// be told why, in the same type and the same place every other question
// on this site is asked. Registering a completion on a machine that has
// stopped answering is the one that needed it: there is nothing to
// agree to, only something to go and do.
function confirmDialog({ title, body, warning, acknowledge,
                         confirmLabel, cancelLabel, kind = 'accent',
                         notice = false }) {
    return new Promise((resolve) => {
        const confirmBtn = el('button', {
            type: 'button',
            class: `control-btn control-btn--${notice ? 'secondary' : kind}`,
        }, confirmLabel || (notice ? t('common.close') : t('common.confirm')));

        let box = null;
        if (acknowledge) {
            box = el('input', { type: 'checkbox', class: 'confirm-check' });
            // The whole point of the tick-box: until it is answered
            // there is nothing to press.
            confirmBtn.disabled = true;
            box.addEventListener('change', () => { confirmBtn.disabled = !box.checked; });
        }

        const dialog = el('dialog', { class: 'reserve-dialog confirm-dialog' },
            el('div', { class: 'confirm-body' },
                title ? el('h3', { class: 'confirm-title', text: title }) : null,
                body ? el('p', { class: 'confirm-text', text: body }) : null,
                warning ? el('p', { class: 'confirm-warning', text: warning }) : null,
                box ? el('label', { class: 'confirm-ack' }, box,
                    el('span', { text: acknowledge })) : null,
            ),
            el('div', { class: 'confirm-actions' },
                notice ? null : el('button', {
                    type: 'button',
                    class: 'control-btn control-btn--secondary',
                    onclick: () => dialog.close('cancel'),
                }, cancelLabel || t('common.cancel')),
                confirmBtn,
            ),
        );
        confirmBtn.addEventListener('click', () => dialog.close('confirm'));

        // Escape closes with an empty returnValue, which is a cancel.
        dialog.addEventListener('close', () => {
            dialog.remove();
            resolve(dialog.returnValue === 'confirm');
        });

        document.body.appendChild(dialog);
        // Synchronously, before this function returns: the caller awaits
        // the promise, and until the modal is up the button behind it is
        // still clickable.
        dialog.showModal();
        // Never the Confirm button — a dialog that opens with the
        // dangerous answer under the return key is not a question. A
        // notice has only the one button, and focusing it is right:
        // there is nothing dangerous about closing a sentence.
        (box || dialog.querySelector('.control-btn--secondary') || confirmBtn).focus();
    });
}

// The drop-in for `confirm()`, and the reason there is no `confirm()`
// left on this site.
//
// Every question the page asks now looks the same, sits in the page's
// own type and colours, and is dismissed the same way — instead of one
// browser's grey strip at the top of the window and another's sheet in
// the middle. A `confirm()` also cannot be styled, cannot carry a
// tick-box, and on a phone is drawn wherever that browser feels like.
//
// The strings were written for `confirm()` and many already split
// themselves with a blank line: "Stop the print on #1?" then what that
// means. That split is kept — first paragraph as the heading, the rest
// as the text. One without a blank line becomes the text alone and the
// dialog simply has no heading, which reads better than a heavy bold
// paragraph.
function askConfirm(question, options = {}) {
    const text = String(question || '');
    const split = text.indexOf('\n\n');
    const head = split > 0 ? text.slice(0, split) : null;
    const rest = split > 0 ? text.slice(split + 2) : text;
    return confirmDialog(Object.assign({ title: head, body: rest }, options));
}

let lightbox = null;

function showLightbox(src, caption) {
    if (!lightbox) {
        const image = el('img', { class: 'lightbox-image', alt: '' });
        const label = el('p', { class: 'lightbox-caption' });
        lightbox = el('dialog', {
            class: 'lightbox',
            // Anywhere at all, because a thumb landing outside the
            // picture is the first thing anyone tries.
            onclick: () => lightbox.close(),
        }, image, label);
        document.body.appendChild(lightbox);
        lightbox.image = image;
        lightbox.label = label;
    }
    lightbox.setAttribute('aria-label', caption || '');
    lightbox.image.src = src;
    lightbox.label.textContent = caption || '';
    lightbox.label.hidden = !caption;
    lightbox.showModal();
}

// A printer that vanished from the config cannot stay selected.
function dropSelectionIfGone(printers) {
    if (window.selectedPrinterId && !printers.some((p) => p.id === window.selectedPrinterId)) {
        window.selectedPrinterId = null;
        updateInfoPanel();
        document.dispatchEvent(new CustomEvent('printerSelected', { detail: null }));
    }
}

function selectPrinter(printerId) {
    window.selectedPrinterId = printerId;
    updateInfoPanel();

    // Broadcast so user.js and admin.js can react.
    document.dispatchEvent(new CustomEvent('printerSelected', { detail: printerId }));
}

// Human-readable name for a printer id, for tables and headings. Falls
// back to the raw id for records referring to a decommissioned printer.
function printerLabel(printerId) {
    return window.printers.find((p) => p.id === printerId)?.label || printerId;
}

// Whose filament a booking says it will use — `own` or `university`.
//
// The two values are the server's vocabulary (`FILAMENT_SOURCES` in
// `routes/reservations.rs`); the words for them are the interface's, in
// one place because the booking dialog, the booking card, the week
// strip and the admin ledger all say them. An unknown value is shown as
// itself rather than dropped: a row written by a later version of the
// server is still a fact about a spool.
function filamentSourceLabel(source) {
    if (!source) return null;
    if (source === 'own') return t('reserve.filamentOwn');
    if (source === 'university') return t('reserve.filamentUniversity');
    return source;
}

async function loadPrinters() {
    try {
        const response = await fetch('/api/printers');
        if (!response.ok) throw new Error(`/api/printers returned ${response.status}`);
        window.printers = await response.json();
    } catch (err) {
        console.error('Could not load the printer list:', err);
        window.printers = [];
    }
    // The fleet is drawn by the week strip now, which redraws on
    // `printersLoaded` below. What the plan did on its own way in is
    // still needed here: a printer that has left config.toml cannot
    // stay selected.
    dropSelectionIfGone(window.printers);
    updateInfoPanel();
    document.dispatchEvent(new CustomEvent('printersLoaded', { detail: window.printers }));
    return window.printers;
}


// --- language --------------------------------------------------------
//
// Switching redraws rather than reloads. The panels that cache what they
// last built have to be told that cache is stale, or they would keep the
// previous language until the printer's state happened to change.
//
// The camera is the exception: rebuilding its panel tears the stream
// down and makes the server reconnect to the machine, so its one line of
// words is replaced in place instead. Whatever the status line says
// while a stream is live is rewritten by the next frame, which is at
// most a second away — only a stream that is *not* running has anything
// standing there to translate.

function retranslateCameraPanel() {
    const panel = document.getElementById('camera-panel');
    if (!panel) return;

    const status = panel.querySelector('.camera-status');
    if (status && document.hidden) status.textContent = t('camera.pausedHidden');
}

// A slot of yours starting or ending changes what this panel is allowed
// to be. reserve.js re-reads the ledger every 30 seconds and fires this,
// which is also what carries the change across from an admin approving
// the booking on the other tab.
document.addEventListener('reservationsChanged', renderControlsPanel);

document.addEventListener('languageChanged', () => {
    renderIdentityBar();

    // Forces renderControlsPanel() to rebuild instead of sync. An upload
    // in flight is unaffected — the XHR is not touched — though its
    // progress bar is replaced along with the rest of the group.
    controlsSignature = null;
    // The power toggle is cached across renders, so its label would
    // otherwise stay in the language it was built in.
    dropPowerWidget();

    renderTelemetryPanel();
    retranslateCameraPanel();
    renderControlsPanel();
});


// --- live telemetry --------------------------------------------------
// The socket is read-only; commands go through the REST endpoints, where
// the permission check and the operation log live.
let telemetrySocket = null;
let telemetryRetryMs = 1000;

function connectTelemetry() {
    const scheme = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    telemetrySocket = new WebSocket(scheme + window.location.host + '/ws');

    telemetrySocket.onopen = () => {
        telemetryRetryMs = 1000;
    };

    telemetrySocket.onmessage = (event) => {
        let data;
        try {
            data = JSON.parse(event.data);
        } catch (err) {
            console.error('Malformed telemetry frame:', err);
            return;
        }
        if (!data) return;

        // A plug frame is checked before `printer_id`, because a plug
        // that powers nothing still has state worth holding — it is
        // drawn on the Settings tab instead of on a printer.
        if (data.type === 'plug') {
            window.fleetPlugs[data.id] = data;
            document.dispatchEvent(new CustomEvent('plugsChanged'));
            // The toggle sits in the telemetry panel's heading, and
            // "the printer is switched off" is drawn under it, so a plug
            // switched at the wall corrects the page here.
            if (data.printer_id && data.printer_id === window.selectedPrinterId) {
                renderTelemetryPanel();
                // The hint at the top of the controls answers the same
                // question in the same three ways, and a plug frame is
                // the only thing that moves two of them: the switch
                // going off, and the boot window opening. Without this
                // the two panels disagreed for a poll.
                syncControls(window.fleetData[data.printer_id]);
            }
            return;
        }

        if (!data.printer_id) return;

        // Two shapes share this socket. A transfer frame is not
        // telemetry and must never be written into `fleetData`, which
        // the whole panel reads as the machine's state — it carries no
        // `online`, no `gcode_state`, and storing it would blank the
        // printer's readouts for as long as the file takes to send.
        if (data.type === 'transfer') {
            window.fleetTransfers[data.printer_id] = data;
            if (typeof syncTransfer === 'function') syncTransfer(data);
            return;
        }

        const previous = window.fleetData[data.printer_id];
        window.fleetData[data.printer_id] = data;

        // The week strip's machine column colours every printer by
        // state, so a change on any of them — not only the selected one
        // — has to be drawn. The status text is the cheap proxy for
        // "worth redrawing", and `updateWeekStatus` patches the cells in
        // place rather than rebuilding the strip: a repaint would throw
        // away the reader's scroll position and close an open popup
        // several times a minute.
        if (!previous || statusKind(previous) !== statusKind(data)
            || previous.progress !== data.progress) {
            if (typeof updateWeekStatus === 'function') updateWeekStatus();
        }

        if (window.selectedPrinterId === data.printer_id) {
            updateInfoPanel();
        }
    };

    // The Pi restarts, the campus link drops, a proxy times the socket
    // out — reconnect with backoff rather than going silently stale.
    telemetrySocket.onclose = () => {
        setTimeout(connectTelemetry, telemetryRetryMs);
        telemetryRetryMs = Math.min(telemetryRetryMs * 2, 30000);
    };

    telemetrySocket.onerror = () => telemetrySocket.close();
}

// The shell first: every render below writes into a container it puts
// on the page, and the telemetry socket starts pushing frames as soon
// as it opens.
renderShell();

connectTelemetry();
