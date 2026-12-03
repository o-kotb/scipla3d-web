// Fleet editor.
//
// Adds, removes and edits printers. Saving writes the [[printers]]
// section of config.toml through /api/admin/printers, so the operator
// never has to hand-edit the file over SSH.
//
// It used to carry a drawing of the room as well, with the printers
// dragged around on it and their positions saved as x/y. Both that plan
// and the read-only copy of it the two dashboards drew are gone: the
// week strip is where a machine is picked now, and it says what the
// plan said — colour, model, progress, out of service, open reports —
// against the bookings it already draws, instead of in a second picture
// somebody had to keep in step with the actual room by hand.
//
// Everything is edited against a local copy and sent in one request, so
// a half-finished edit is never persisted. Nothing is saved until Save
// is pressed; Revert throws the working copy away.

// Working copy. `null` until the first load.
let fleet = null;
// Deep copy of what the server last confirmed, for Revert and for
// knowing whether there is anything to save.
let fleetSaved = null;
let selectedIndex = null;
// The models the server will accept, fetched once. The list lives in
// back/src/bambu.rs and is served rather than repeated here, so the
// dropdown cannot offer a name the server would reject.
let models = [];

// The smart plugs, for the Plug column. Same rule as the models: the
// list is config.toml's and is served, so this cannot offer a plug the
// server would refuse. Which machine each one powers is not read from
// here — that comes back on the printer itself, as `plug` — because the
// column is a draft until Save and this list is not.
let plugs = [];

// ---------------------------------------------------------------------
// loading and state
// ---------------------------------------------------------------------

// Fetched before the first render so the dropdown has its options.
// A failure is not fatal: the select then holds only what each printer
// already has, which still cannot be mistyped.
async function loadModels() {
    try {
        const response = await fetch('/api/admin/printer-models');
        if (!response.ok) throw new Error(`returned ${response.status}`);
        models = await response.json();
    } catch (err) {
        console.error('Could not load the model list:', err);
        models = [];
    }
}

// The plug list, fetched with the models. `/api/plugs` and not an admin
// endpoint of its own: reading which plugs exist is open to everybody
// signed in, exactly as the printer list is, and only writing is not.
async function loadPlugs() {
    try {
        const response = await fetch('/api/plugs');
        if (!response.ok) throw new Error(`returned ${response.status}`);
        plugs = await response.json();
    } catch (err) {
        console.error('Could not load the plug list:', err);
        plugs = [];
    }
}

async function loadFleet() {
    await loadModels();
    await loadPlugs();
    try {
        const response = await fetch('/api/admin/printers');
        if (!response.ok) throw new Error(`/api/admin/printers returned ${response.status}`);
        fleet = await response.json();
    } catch (err) {
        console.error('Could not load the fleet:', err);
        fleet = [];
        fleetSaved = structuredClone(fleet);
        renderEditor();
        setEditorStatus(t('editor.loadFailed'), 'error');
        return fleet;
    }
    fleetSaved = structuredClone(fleet);
    renderEditor();
}

function fleetIsDirty() {
    return JSON.stringify(fleet) !== JSON.stringify(fleetSaved);
}

// Selection is presentation only, so it must never rebuild the table:
// doing that while an input has focus destroys the element being typed
// into. Toggle the classes instead.
function setSelected(index) {
    selectedIndex = index;
    highlightSelection();
}

function highlightSelection() {
    const tbody = document.getElementById('editor-rows');
    if (!tbody) return;
    Array.from(tbody.children).forEach((row, i) => {
        row.classList.toggle('editor-row--selected', i === selectedIndex);
    });
}

// The status line starts as a translated "Loading..." in the markup.
// Once this has written to it the element is ours, and a language switch
// must not put that placeholder back over a real message.
function setEditorStatus(message, kind = 'info') {
    const el = document.getElementById('editor-status');
    if (!el) return;
    delete el.dataset.i18n;
    el.textContent = message;
    el.className = `editor-status editor-status--${kind}`;
}

// ---------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------

function renderEditor() {
    renderEditorTable();
    markDirty();
}

// Describe a fleet with nothing pending. Without this the status line
// keeps whatever it last said — which after the first load is the
// "Loading..." placeholder from the HTML, left there forever.
function restingStatus() {
    if (!fleet || fleet.length === 0) return t('editor.noPrinters');
    const n = fleet.length;
    return n === 1 ? t('editor.restingOne') : t('editor.restingMany', { count: n });
}

// "printer-03" -> "P3", matching what the server derives when no label
// is set. Kept in step with PrinterConfig::label in config.rs.
function defaultLabel(id) {
    const digits = (id.match(/\d/g) || []).join('').replace(/^0+/, '');
    return digits ? `P${digits}` : id;
}

function renderEditorTable() {
    const tbody = document.getElementById('editor-rows');
    if (!tbody) return;
    tbody.replaceChildren();

    if (fleet.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 8;
        cell.style.color = '#666';
        cell.textContent = t('editor.emptyTable');
        row.appendChild(cell);
        tbody.appendChild(row);
        return;
    }

    fleet.forEach((printer, index) => {
        const row = document.createElement('tr');
        row.addEventListener('click', () => setSelected(index));

        row.append(
            editorCell(printer, index, 'id', 'printer-01'),
            editorCell(printer, index, 'label', defaultLabel(printer.id)),
            modelCell(printer, index),
            editorCell(printer, index, 'ip', '192.168.10.50'),
            editorCell(printer, index, 'serial', t('editor.placeholderSerial')),
            accessCodeCell(printer, index),
            plugCell(printer, index),
            deleteCell(printer, index),
        );
        tbody.appendChild(row);
    });

    highlightSelection();
}

// The model is picked, never typed: it decides what the panel offers
// for that machine — a work light, a chamber reading, which camera
// protocol — so a typo used to mean a printer quietly missing half its
// controls. The options come from the server.
function modelCell(printer, index) {
    const cell = document.createElement('td');
    const select = document.createElement('select');
    select.className = 'editor-input';

    // Omitting the model is allowed; the serial prefix decides then,
    // and it cannot be mistyped at all.
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = t('editor.modelFromSerial');
    select.appendChild(blank);

    const current = (printer.model || '').trim();
    const known = models.some((m) => m.name.toLowerCase() === current.toLowerCase());

    models.forEach((model) => {
        const option = document.createElement('option');
        option.value = model.name;
        option.textContent = model.name;
        select.appendChild(option);
    });

    // A value the server no longer offers is kept visible rather than
    // silently rewritten — saving is what should change the config.
    if (current && !known) {
        const stale = document.createElement('option');
        stale.value = current;
        stale.textContent = `${current} (?)`;
        select.appendChild(stale);
    }

    select.value = current;
    select.addEventListener('change', () => {
        fleet[index].model = select.value || null;
        markDirty();
    });
    select.addEventListener('focus', () => setSelected(index));
    cell.appendChild(select);
    return cell;
}

function editorCell(printer, index, field, placeholder) {
    const cell = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'editor-input';
    input.value = printer[field] ?? '';
    input.placeholder = placeholder;
    input.addEventListener('input', () => {
        // Written straight into the working copy and nowhere else:
        // re-rendering the table from here would destroy the input
        // being typed into.
        fleet[index][field] = input.value;
        markDirty();
    });
    input.addEventListener('focus', () => setSelected(index));
    cell.appendChild(input);
    return cell;
}

// The server never sends an access code back, so this shows only
// whether one is stored and lets it be replaced.
function accessCodeCell(printer, index) {
    const cell = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'editor-input';
    input.autocomplete = 'off';

    if (printer.access_code !== undefined) {
        input.value = printer.access_code;
        input.placeholder = t('editor.placeholderNewCode');
    } else {
        input.value = '';
        input.placeholder = printer.has_access_code
            ? t('editor.placeholderUnchanged')
            : t('editor.placeholderRequired');
        if (!printer.has_access_code) input.classList.add('editor-input--needed');
    }

    input.addEventListener('input', () => {
        // Only send the field when it has actually been typed into;
        // an empty box means "leave the stored code alone".
        if (input.value === '') delete fleet[index].access_code;
        else fleet[index].access_code = input.value;
        markDirty();
    });
    cell.appendChild(input);
    return cell;
}

// Which plug switches this machine's mains.
//
// The mapping is stored the other way round — a plug names the printer
// it powers, which is what the power-off interlock reads — and drawn
// here because this is the direction an operator thinks in: *this*
// machine is on *that* plug. One column of the fleet rather than a card
// of its own, because moving a printer to another plug is one edit on
// the row that machine already has.
//
// A collision is left to the save. Swapping two machines between two
// plugs passes through a state where both rows name one plug, and a
// column that refused the keystroke would refuse the first half of every
// swap. The server refuses the *save* instead, naming both printers, and
// writes neither the fleet nor the mapping.
function plugCell(printer, index) {
    const cell = document.createElement('td');

    // No plugs configured is not an empty dropdown, it is a feature not
    // in use: the cell says so and offers nothing.
    if (plugs.length === 0) {
        cell.className = 'editor-cell--muted';
        cell.textContent = t('editor.plugNone');
        return cell;
    }

    const select = document.createElement('select');
    select.className = 'editor-input';

    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = t('editor.plugUnlinked');
    select.appendChild(blank);

    const current = (printer.plug || '').trim();

    plugs.forEach((plug) => {
        const option = document.createElement('option');
        option.value = plug.id;
        // The name a person gave the plug, and the machine it currently
        // powers when that is somebody else — so taking it is a visible
        // act rather than a silent one.
        const held = plug.printer_id && plug.printer_id !== printer.id
            ? ` (${printerLabel(plug.printer_id)})`
            : '';
        option.textContent = `${plug.name}${held}`;
        select.appendChild(option);
    });

    // A plug the server no longer offers is kept visible rather than
    // silently dropped — saving is what should change the config.
    if (current && !plugs.some((plug) => plug.id === current)) {
        const stale = document.createElement('option');
        stale.value = current;
        stale.textContent = `${current} (?)`;
        select.appendChild(stale);
    }

    select.value = current;
    select.addEventListener('change', () => {
        fleet[index].plug = select.value || null;
        markDirty();
    });
    select.addEventListener('focus', () => setSelected(index));
    cell.appendChild(select);
    return cell;
}

function deleteCell(printer, index) {
    const cell = document.createElement('td');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'editor-delete';
    button.textContent = t('editor.remove');
    button.title = t('editor.removeTitle', { id: printer.id });
    button.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!await askConfirm(t('editor.removeConfirm', { id: printer.id }),
                              { kind: 'danger' })) return;
        fleet.splice(index, 1);
        selectedIndex = null;
        renderEditor();
        markDirty();
    });
    cell.appendChild(button);
    return cell;
}

function markDirty() {
    const save = document.getElementById('editor-save');
    const revert = document.getElementById('editor-revert');
    const dirty = fleetIsDirty();
    if (save) save.disabled = !dirty;
    if (revert) revert.disabled = !dirty;
    setEditorStatus(dirty ? t('editor.dirty') : restingStatus(), dirty ? 'warn' : 'info');
}

// ---------------------------------------------------------------------
// actions
// ---------------------------------------------------------------------

function addPrinter() {
    // Pick the lowest unused printer-NN, so ids stay tidy after a
    // printer in the middle has been removed.
    const used = new Set(fleet.map((p) => p.id));
    let n = 1;
    while (used.has(`printer-${String(n).padStart(2, '0')}`)) n += 1;
    const id = `printer-${String(n).padStart(2, '0')}`;

    fleet.push({
        id,
        label: '',
        model: 'P1S',
        ip: '',
        serial: '',
        access_code: '',
        has_access_code: false,
        plug: null,
    });

    selectedIndex = fleet.length - 1;
    renderEditor();
    markDirty();
    setEditorStatus(t('editor.added', { id }), 'warn');
}

function revertFleet() {
    fleet = structuredClone(fleetSaved);
    selectedIndex = null;
    renderEditor();
    setEditorStatus(t('editor.reverted'), 'info');
}

async function saveFleet() {
    // Catch the obvious mistakes here so the round trip is not wasted.
    for (const printer of fleet) {
        if (!printer.id.trim()) return setEditorStatus(t('editor.needId'), 'error');
        if (!printer.ip.trim()) {
            return setEditorStatus(t('editor.needIp', { id: printer.id }), 'error');
        }
        if (!printer.serial.trim()) {
            return setEditorStatus(t('editor.needSerial', { id: printer.id }), 'error');
        }
        if (!printer.has_access_code && !printer.access_code) {
            return setEditorStatus(t('editor.needCode', { id: printer.id }), 'error');
        }
    }

    const payload = fleet.map((printer) => ({
        id: printer.id.trim(),
        label: printer.label?.trim() || null,
        model: printer.model?.trim() || null,
        ip: printer.ip.trim(),
        serial: printer.serial.trim(),
        // Omitted entirely when untouched, which tells the server to
        // keep the code it already has.
        access_code: printer.access_code ? printer.access_code : null,
        // Always sent, null included: the fleet is replaced whole, and a
        // mapping that could only be added to would be a plug nobody
        // could unlink from this page.
        plug: printer.plug || null,
    }));

    const save = document.getElementById('editor-save');
    if (save) save.disabled = true;
    setEditorStatus(t('common.saving'), 'info');

    try {
        const response = await fetch('/api/admin/printers', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            setEditorStatus(await response.text(), 'error');
            if (save) save.disabled = false;
            return;
        }

        await loadFleet();
        // The week strip and the filters elsewhere in the page follow
        // the same endpoint, so refresh them too.
        await loadPrinters();
        // After the reload, so the re-render does not overwrite it.
        setEditorStatus(t('editor.saved'), 'ok');
    } catch (err) {
        console.error('Could not save the fleet:', err);
        setEditorStatus(t('common.noServer'), 'error');
        if (save) save.disabled = false;
    }
}

// Losing a half-finished edit to a stray click on "User" would be
// annoying.
window.addEventListener('beforeunload', (e) => {
    if (fleet && fleetIsDirty()) e.preventDefault();
});
