// Sending a sliced file to a printer.
//
// This is the browser half of the exception described in
// `back/src/routes/files.rs`: upload a sliced 3MF, keep it in a small
// per-user library, and start it on the printer you have booked. It is
// built for a phone held in one hand next to a machine — big targets,
// one decision per screenful, a picture of the plate rather than a file
// name to squint at.
//
// It is a separate file from shared.js on purpose. When
// `files.enabled` is off the whole feature disappears from the page,
// and keeping it out of the panel everybody uses makes that easy to
// prove and easy to remove.

// The library, as the server last described it.
window.fileLibrary = {
    settings: null,
    files: [],
    // Which file the print form is aimed at, and how.
    selected: null,
    plate: null,
    useAms: false,
    amsMapping: [],
    loaded: false,
};

// The panel is rebuilt from scratch by shared.js whenever the printer's
// capabilities change, so the current mount point is tracked rather
// than assumed.
let printMount = null;
let printPrinterId = null;
// The one control whose state depends on live telemetry rather than on
// the library, kept so that shared.js can update it without a repaint
// that would close the options block under the user's finger.
let startButton = null;
// The last telemetry frame for the printer the form is aimed at. The
// start button is disabled by two independent facts — the machine's
// state and whether a file is already going to it — and they arrive on
// different frames, so the most recent of each is kept.
let lastFrame = null;
// The line that says what is happening to the file, repainted in place
// for the same reason `startButton` is.
let transferBox = null;
// Printers this page started a transfer on, so the outcome is announced
// to the person who pressed the button and not to everyone watching.
const startedHere = new Set();

// --- loading ---------------------------------------------------------

async function loadFileLibrary() {
    try {
        const response = await fetch('/api/files');
        if (!response.ok) throw new Error(`${response.status}`);
        const body = await response.json();
        window.fileLibrary.settings = body.settings;
        window.fileLibrary.files = body.files;
        window.fileLibrary.loaded = true;

        // A file that has gone (deleted on another device) must not stay
        // selected, or the print button would 404.
        const { selected, files } = window.fileLibrary;
        if (selected && !files.some((f) => f.id === selected)) {
            selectFile(null);
        }
    } catch (err) {
        console.error('Could not load the file library:', err);
        window.fileLibrary.loaded = true;
        window.fileLibrary.settings = window.fileLibrary.settings || { enabled: false };
    }
    paintPrintGroup();
    // The booking dialog picks a file out of the same library, so it
    // has to hear about an upload that happened in the print controls
    // and vice versa.
    document.dispatchEvent(new CustomEvent('fileLibraryChanged'));
}

// --- the group shared.js mounts --------------------------------------

// Called from renderControlsPanel(). Returns the node that holds
// everything; its contents are (re)painted whenever the library or the
// selection changes.
function printGroup(printerId) {
    printPrinterId = printerId;
    printMount = el('div', { class: 'print-group' });
    if (!window.fileLibrary.loaded) {
        loadFileLibrary();
    }
    paintPrintGroup();
    return printMount;
}

function paintPrintGroup() {
    // `printMount` always points at the newest mount, so a repaint
    // triggered by an async load that finished after a panel rebuild
    // still paints the node that is on the page.
    if (!printMount) return;

    const { settings } = window.fileLibrary;
    const group = printMount.closest('.control-group');

    // While the feature is switched off the whole section goes away
    // rather than showing a row of dead buttons.
    if (settings && settings.enabled === false) {
        if (group) group.hidden = true;
        printMount.replaceChildren();
        return;
    }
    if (group) group.hidden = false;

    if (!window.fileLibrary.loaded) {
        printMount.replaceChildren(el('p', { class: 'control-hint', text: t('files.loading') }));
        return;
    }

    printMount.replaceChildren(
        transferStatus(printPrinterId),
        uploadRow(),
        fileList(),
        ...(window.fileLibrary.selected ? [printForm(printPrinterId)] : []),
    );
}

// --- what is going to the printer right now --------------------------
//
// The file crosses the printers' Wi-Fi in a background task on the Pi
// (see `back/src/transfer.rs`), so the button comes back immediately and
// this is where the truth about the transfer lives. It is fed by frames
// on the telemetry socket, which means it is right for a page that was
// opened halfway through, and for a second person watching the same
// machine.

function transferStatus(printerId) {
    transferBox = el('div', { class: 'transfer-status' });
    paintTransfer(printerId);
    return transferBox;
}

function paintTransfer(printerId) {
    if (!transferBox) return;

    const record = (window.fleetTransfers || {})[printerId];
    if (!record) {
        transferBox.replaceChildren();
        transferBox.className = 'transfer-status';
        transferBox.hidden = true;
        return;
    }

    transferBox.hidden = false;
    const name = record.filename;
    const percent = record.total > 0
        ? Math.min(100, Math.round((record.sent / record.total) * 100))
        : 0;

    const parts = [];
    switch (record.stage) {
        case 'sending':
            transferBox.className = 'transfer-status transfer-status--busy';
            parts.push(el('span', {
                class: 'transfer-label',
                text: t('transfer.sending', { name, percent }),
            }));
            parts.push(el('div', { class: 'upload-bar' },
                el('div', { class: 'upload-bar-fill', style: `width:${percent}%` })));
            break;
        case 'starting':
            transferBox.className = 'transfer-status transfer-status--busy';
            parts.push(el('span', { class: 'transfer-label', text: t('transfer.starting', { name }) }));
            break;
        case 'started':
            transferBox.className = 'transfer-status transfer-status--ok';
            parts.push(el('span', { class: 'transfer-label', text: t('transfer.started', { name }) }));
            break;
        case 'delivered':
            // The file is on the card and nothing is running. The line
            // has to say what is left to do, because the sender is not
            // in the room and the machine is waiting to be told.
            transferBox.className = 'transfer-status transfer-status--ok';
            parts.push(el('span', { class: 'transfer-label', text: t('transfer.delivered', { name }) }));
            parts.push(el('span', { class: 'transfer-detail', text: t('transfer.deliveredHint') }));
            break;
        case 'failed':
            transferBox.className = 'transfer-status transfer-status--failed';
            parts.push(el('span', { class: 'transfer-label', text: t('transfer.failed', { name }) }));
            // The server's own sentence names the printer and the
            // failure; it is more use than anything this page could
            // guess from a stage name.
            if (record.message) {
                parts.push(el('span', { class: 'transfer-detail', text: record.message }));
            }
            break;
        default:
            transferBox.replaceChildren();
            transferBox.hidden = true;
            return;
    }

    // Whose file it is, so somebody watching a machine they share knows
    // this is not theirs going wrong.
    if (record.started_by) {
        parts.push(el('span', {
            class: 'transfer-detail',
            text: t('transfer.by', { who: record.started_by }),
        }));
    }

    transferBox.replaceChildren(...parts);
}

// Called from shared.js for every transfer frame, whichever printer it
// is about.
function syncTransfer(record) {
    if (record.printer_id === printPrinterId) paintTransfer(printPrinterId);
    updateStartButton();

    if (!startedHere.has(record.printer_id)) return;
    if (record.stage === 'started') {
        startedHere.delete(record.printer_id);
        showToast(t('transfer.startedToast', { name: record.filename }), 'ok');
        loadFileLibrary();
    } else if (record.stage === 'delivered') {
        startedHere.delete(record.printer_id);
        showToast(t('transfer.deliveredToast', { name: record.filename }), 'ok');
        loadFileLibrary();
    } else if (record.stage === 'failed') {
        startedHere.delete(record.printer_id);
        showToast(record.message || t('transfer.failed', { name: record.filename }), 'error');
    }
}

// A printer that is receiving a file cannot be given another one — the
// server refuses it with a 409, and a button that offers a refusal is
// worse than one that is greyed out.
function transferInFlight(printerId) {
    const record = (window.fleetTransfers || {})[printerId];
    return !!record && (record.stage === 'sending' || record.stage === 'starting');
}

// --- uploading -------------------------------------------------------

function uploadRow() {
    const input = el('input', {
        type: 'file',
        accept: '.3mf',
        class: 'visually-hidden',
        id: 'file-input',
        onchange: () => {
            if (input.files && input.files[0]) uploadFile(input.files[0]);
            input.value = '';
        },
    });

    const drop = el('label', {
        class: 'dropzone',
        for: 'file-input',
        ondragover: (e) => { e.preventDefault(); drop.classList.add('dropzone--over'); },
        ondragleave: () => drop.classList.remove('dropzone--over'),
        ondrop: (e) => {
            e.preventDefault();
            drop.classList.remove('dropzone--over');
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) uploadFile(file);
        },
    },
        el('span', { class: 'dropzone-icon', text: '⤒' }),
        el('span', { class: 'dropzone-text', text: t('files.drop') }),
        el('span', {
            class: 'dropzone-hint',
            text: quotaLine(),
        }),
        input,
    );

    return drop;
}

function quotaLine() {
    const s = window.fileLibrary.settings;
    if (!s) return '';
    // A fetch that failed leaves `{ enabled: false }` behind (see
    // loadFileLibrary), which is truthy and carries none of the numbers
    // below — so this line read "up to undefined MB each" on the
    // booking dialog rather than saying nothing. The limits are the
    // only thing this line is, so with none of them there is no line.
    if (typeof s.max_size_mb !== 'number') return '';
    const used = mib(s.used_bytes || 0);
    const bits = [t('files.quotaEach', { mb: s.max_size_mb })];
    if (s.per_user_quota_mb > 0) {
        bits.push(t('files.quotaUsed', { used, quota: s.per_user_quota_mb }));
    }
    if (s.retention_days > 0) bits.push(t('files.quotaKept', { days: s.retention_days }));
    return bits.join(' · ');
}

// Upload one sliced 3MF, showing a progress bar inside `mount` and
// resolving with the row the server stored (or null if it refused).
//
// XMLHttpRequest rather than fetch: a 150 MB upload over a phone's
// connection takes long enough that a progress bar is not a nicety, and
// fetch still cannot report upload progress.
//
// Two callers want this — the print controls and the booking dialog —
// and neither should own the other's copy of it.
function uploadThreeMf(file, mount) {
    if (!file.name.toLowerCase().endsWith('.3mf')) {
        showToast(t('files.onlyThreeMf'), 'error');
        return Promise.resolve(null);
    }

    const bar = el('div', { class: 'upload-bar-fill' });
    const label = el('span', { class: 'upload-label', text: t('files.uploading', { name: file.name }) });
    const progress = el('div', { class: 'upload-progress' }, label, el('div', { class: 'upload-bar' }, bar));
    mount.prepend(progress);

    const form = new FormData();
    form.append('file', file);

    return new Promise((resolve) => {
        const request = new XMLHttpRequest();
        request.open('POST', '/api/files');
        request.upload.addEventListener('progress', (e) => {
            if (!e.lengthComputable) return;
            const done = Math.round((e.loaded / e.total) * 100);
            bar.style.width = `${done}%`;
            label.textContent = t('files.uploadingPercent', { name: file.name, percent: done });
        });
        request.addEventListener('load', async () => {
            progress.remove();
            if (request.status >= 200 && request.status < 300) {
                let uploaded = null;
                try { uploaded = JSON.parse(request.responseText); } catch (_) { /* listed anyway */ }
                showToast(t('files.uploaded'), 'ok');
                await loadFileLibrary();
                resolve(uploaded);
            } else {
                showToast(request.responseText.trim()
                    || t('files.uploadFailed', { status: request.status }), 'error');
                resolve(null);
            }
        });
        request.addEventListener('error', () => {
            progress.remove();
            showToast(t('common.noServer'), 'error');
            resolve(null);
        });
        request.send(form);
    });
}

function uploadFile(file) {
    uploadThreeMf(file, printMount).then((uploaded) => {
        if (uploaded && uploaded.id) selectFile(uploaded.id);
    });
}

// --- the library -----------------------------------------------------

function fileList() {
    const { files, selected } = window.fileLibrary;

    if (files.length === 0) {
        return el('p', { class: 'control-hint', text: t('files.none') });
    }

    return el('div', { class: 'file-list' }, ...files.map((file) => {
        const plates = file.plates || [];
        const first = plates[0];
        const chosen = file.id === selected;

        // The picture follows the plate picker while this row is the
        // selected one, so the thumbnail always shows the plate that is
        // about to be printed rather than being stuck on the first.
        const shown = (chosen && plates.find((pl) => pl.index === window.fileLibrary.plate))
            || first;
        const preview = fileRowThumb(file, shown);

        const facts = [mib(file.size_bytes) + ' MB'];
        if (plates.length > 1) facts.push(t('files.plateCount', { count: plates.length }));
        if (first && first.prediction_seconds) facts.push(hoursMinutes(first.prediction_seconds));
        if (first && first.weight_grams) {
            facts.push(t('files.grams', { grams: Math.round(first.weight_grams) }));
        }
        // Whose file it is only matters in the admin's listing, where
        // other people's appear. Name it as a person, never as the raw
        // stored owner — which under token validation is an opaque oid.
        if (window.me && window.me.is_admin && file.owner !== window.me.identity) {
            facts.push(file.owner_display || file.owner_email || file.owner);
        }

        return el('div', {
            class: `file-row${chosen ? ' file-row--selected' : ''}`,
            role: 'button',
            tabindex: '0',
            'aria-pressed': String(chosen),
            onclick: () => selectFile(chosen ? null : file.id),
            onkeydown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectFile(chosen ? null : file.id);
                }
            },
        },
            preview,
            el('div', { class: 'file-meta' },
                el('div', { class: 'file-name', text: file.filename, title: file.filename }),
                el('div', { class: 'file-facts', text: facts.join(' · ') }),
            ),
            el('button', {
                type: 'button',
                class: 'file-delete',
                title: t('files.deleteTitle'),
                'aria-label': t('files.deleteAria', { name: file.filename }),
                onclick: (e) => { e.stopPropagation(); deleteFile(file); },
            }, '×'),
        );
    }));
}

function selectFile(id) {
    const library = window.fileLibrary;
    library.selected = id;
    library.amsMapping = [];
    // A machine with an AMS is normally fed from it, and a print
    // started with use_ams false goes looking for an external spool
    // that on those machines is usually empty. Default to the AMS when
    // the selected printer has one; the tick box still turns it off.
    const trays = ((window.fleetData[printPrinterId] || {}).trays) || [];
    library.useAms = trays.some((tray) => !tray.external && trayHoldsFilament(tray));

    const file = library.files.find((f) => f.id === id);
    const plates = (file && file.plates) || [];
    library.plate = plates.length ? plates[0].index : null;

    paintPrintGroup();
}

async function deleteFile(file) {
    if (!await askConfirm(t('files.deleteConfirm', { name: file.filename }),
                          { kind: 'danger' })) return;

    const response = await fetch(`/api/files/${file.id}`, { method: 'DELETE' });
    if (!response.ok) {
        showToast((await response.text()).trim() || t('files.deleteFailed'), 'error');
        return;
    }
    if (window.fileLibrary.selected === file.id) selectFile(null);
    showToast(t('files.deleted'), 'ok');
    loadFileLibrary();
}

// --- the plate's own picture -----------------------------------------
//
// Every sliced 3MF carries `Metadata/plate_N.png` — the slicer's own
// render of what will be on the bed. `threemf.rs` pulls it out of the
// zip and `/api/files/{id}/plates/{N}/thumbnail` serves it, so showing
// it costs one <img>: nothing is rendered here, nothing is decoded, and
// nothing is asked of the printer.
//
// This is the picture at the head of a row in the library, and clicking
// it opens the same lightbox the booking cards use. There used to be a
// second, full-width copy of it as well, pushed to the bottom of the
// panel underneath the plate picker, the estimate and the filament
// mapping — so the thing being described ended up furthest from the
// description, and the same image was on screen twice. The row
// thumbnail is now the preview; the big one is gone.
//
// Used by the print controls and by the booking dialog, which is why it
// lives here rather than in either of them.

function fileRowThumb(file, plate) {
    if (!plate || !plate.has_thumbnail) {
        return el('div', { class: 'file-thumb file-thumb--empty', text: '3MF' });
    }

    const src = `/api/files/${file.id}/plates/${plate.index}/thumbnail`;
    const caption = `${file.filename} · ${t('files.plate', { index: plate.index })}`;

    // A button inside a row that is itself role="button". Enlarging a
    // picture to look at it is not choosing the file, so neither the
    // click nor the Enter that produced it may reach the row.
    return el('button', {
        type: 'button',
        class: 'file-thumb-zoom',
        title: t('files.previewTitle'),
        'aria-label': t('files.previewAria', { index: plate.index }),
        onclick: (event) => { event.stopPropagation(); showLightbox(src, caption); },
        onkeydown: (event) => event.stopPropagation(),
    }, el('img', { class: 'file-thumb', src, alt: '', loading: 'lazy' }));
}

// --- starting the print ----------------------------------------------

function printForm(printerId) {
    const library = window.fileLibrary;
    const file = library.files.find((f) => f.id === library.selected);
    if (!file) return el('div');

    const plates = file.plates || [];
    const plate = plates.find((p) => p.index === library.plate) || plates[0] || null;
    const parts = [];

    // Plate picker, only when there is a choice to make.
    if (plates.length > 1) {
        parts.push(el('div', { class: 'plate-picker' }, ...plates.map((p) => {
            const chosen = p.index === library.plate;
            return el('button', {
                type: 'button',
                class: `plate-btn${chosen ? ' plate-btn--selected' : ''}`,
                'aria-pressed': String(chosen),
                onclick: () => { library.plate = p.index; library.amsMapping = []; paintPrintGroup(); },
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
        })));
    }

    if (plate) {
        // No picture here. What is about to be printed is drawn on the
        // file row above and, when there is more than one plate, on the
        // plate picker — both of them next to the name they belong to.
        const facts = [];
        if (plate.prediction_seconds) facts.push(hoursMinutes(plate.prediction_seconds));
        if (plate.weight_grams) facts.push(t('files.grams', { grams: plate.weight_grams.toFixed(1) }));
        if (facts.length) parts.push(el('p', { class: 'plate-facts', text: facts.join(' · ') }));
    }

    // Filaments, and what they will be fed from.
    const filaments = (plate && plate.filaments) || [];
    const trays = ((window.fleetData[printerId] || {}).trays) || [];
    const amsTrays = trays.filter((tray) => !tray.external && trayHoldsFilament(tray));

    if (amsTrays.length > 0) {
        parts.push(checkbox(t('files.useAms'), library.useAms, (on) => {
            library.useAms = on;
            library.amsMapping = [];
            paintPrintGroup();
        }));
    }

    if (library.useAms && filaments.length > 0) {
        parts.push(el('div', { class: 'ams-map' }, ...filaments.map((filament, position) => {
            // The mapping is indexed by the slicer's own filament slot,
            // not by where the filament sits in this list. A plate that
            // uses filaments 1 and 4 leaves 2 and 3 unmapped, and
            // mapping by position would hand filament 4's colour to
            // filament 2.
            const slot = Number.isInteger(filament.id) && filament.id > 0
                ? filament.id - 1
                : position;
            const select = el('select', {
                class: 'ams-select',
                onchange: () => { library.amsMapping[slot] = Number(select.value); },
            },
                el('option', { value: '-1', text: t('files.printerDecides') }),
                ...amsTrays.map((tray) => el('option', {
                    value: tray.id,
                    text: tray.kind
                        ? t('files.amsOptionKind', { id: amsSlotLabel(tray.id), kind: tray.kind })
                        : t('files.amsOption', { id: amsSlotLabel(tray.id) }),
                })),
            );
            select.value = String(library.amsMapping[slot] ?? -1);

            return el('div', { class: 'ams-row' },
                el('span', { class: 'ams-swatch', style: `background: ${swatch(filament.colour)}` }),
                el('span', {
                    class: 'ams-label',
                    text: `${filament.kind || t('files.filament')} ${filament.id}`,
                }),
                select,
            );
        })));
    }

    // The slicer already decided most of this; only the settings people
    // actually change from the machine are offered.
    const options = el('details', { class: 'print-options' },
        el('summary', { text: t('files.printOptions') }),
        checkbox(t('files.bedLevelling'), optionState('bed_leveling', true), (on) => setOption('bed_leveling', on)),
        checkbox(t('files.vibrationCali'), optionState('vibration_cali', true), (on) => setOption('vibration_cali', on)),
        checkbox(t('files.flowCali'), optionState('flow_cali', false), (on) => setOption('flow_cali', on)),
        checkbox(t('files.layerInspect'), optionState('layer_inspect', false), (on) => setOption('layer_inspect', on)),
        checkbox(t('files.timelapse'), optionState('timelapse', false), (on) => setOption('timelapse', on)),
    );
    parts.push(options);

    // What the button does depends on who is pressing it: an
    // administrator starts the plate, everybody else sends it to the
    // card and walks over (see `Who` in back/src/routes/printers.rs).
    // The label says which, because "Print" on a button that does not
    // print is the worst of the three options.
    const willStart = typeof mayActuate === 'function' && mayActuate();
    const start = el('button', {
        type: 'button',
        class: 'control-btn control-btn--accent control-btn--full',
        onclick: () => startPrint(printerId, file, start),
    }, willStart
        ? t('files.printOn', { printer: printerLabel(printerId) })
        : t('files.sendTo', { printer: printerLabel(printerId) }));
    startButton = start;
    lastFrame = window.fleetData[printerId];
    updateStartButton();
    parts.push(el('div', { class: 'control-row' }, start));

    return el('div', { class: 'print-form' }, ...parts);
}

// Print options live on the library object so they survive a repaint.
function optionState(name, fallback) {
    const options = window.fileLibrary.options || (window.fileLibrary.options = {});
    if (!(name in options)) options[name] = fallback;
    return options[name];
}

function setOption(name, value) {
    optionState(name, value);
    window.fileLibrary.options[name] = value;
}

async function startPrint(printerId, file, button) {
    const library = window.fileLibrary;
    const label = printerLabel(printerId);

    const willStart = typeof mayActuate === 'function' && mayActuate();
    const question = willStart
        ? t('files.printConfirm', { name: file.filename, printer: label })
        : t('files.sendConfirm', { name: file.filename, printer: label });
    if (!await askConfirm(question)) return;

    button.disabled = true;
    // The request itself is now short: the server answers as soon as it
    // has decided the print may go ahead, and the file crosses the
    // printers' Wi-Fi behind it. What the transfer is doing is reported
    // by the status line above, from the telemetry socket — so this is
    // held only for the round trip.

    try {
        const response = await fetch(`/api/printers/${encodeURIComponent(printerId)}/print`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                file_id: file.id,
                plate: library.plate,
                use_ams: library.useAms,
                // Array.from, not map: a slot nobody touched is a hole
                // in the array, map preserves holes, and JSON.stringify
                // writes a hole as null — which the server's Vec<i32>
                // refuses with a 422 rather than printing.
                ams_mapping: library.useAms
                    ? Array.from(library.amsMapping, (v) => (Number.isInteger(v) ? v : -1))
                    : [],
                bed_leveling: optionState('bed_leveling', true),
                vibration_cali: optionState('vibration_cali', true),
                flow_cali: optionState('flow_cali', false),
                layer_inspect: optionState('layer_inspect', false),
                timelapse: optionState('timelapse', false),
            }),
        });

        const text = (await response.text()).trim();
        if (response.ok) {
            // Remember that this browser started it, so the outcome —
            // which arrives minutes later on the telemetry socket — is
            // announced here and not on every page watching the machine.
            startedHere.add(printerId);
            showToast(text || t('common.sent'), 'ok');
        } else {
            showToast(text || t('common.refused', { status: response.status }), 'error');
        }
    } catch (err) {
        console.error('Print request failed:', err);
        showToast(t('common.noServer'), 'error');
    } finally {
        updateStartButton();
    }
}

// Called from shared.js on every telemetry frame. A machine that is
// offline or already printing cannot be given another job, and finding
// that out by pressing the button is a poor way to learn it.
function syncPrintGroup(data) {
    lastFrame = data;
    updateStartButton();
}

// The one place the button's state is decided, because two independent
// facts disable it and they arrive on different frames: what the
// machine is doing, and whether a file is already on its way to it.
function updateStartButton() {
    if (!startButton || !startButton.isConnected) {
        startButton = null;
        return;
    }
    const data = lastFrame;
    startButton.disabled = !data || !data.online || data.busy
        || transferInFlight(printPrinterId);
}

// --- small helpers ---------------------------------------------------

function checkbox(label, checked, onChange) {
    const input = el('input', {
        type: 'checkbox',
        onchange: () => onChange(input.checked),
    });
    input.checked = checked;
    return el('label', { class: 'print-check' }, input, el('span', { text: label }));
}

function mib(bytes) {
    return (bytes / 1048576).toFixed(1);
}

function hoursMinutes(seconds) {
    const minutes = Math.round(seconds / 60);
    const hours = Math.floor(minutes / 60);
    return hours > 0
        ? t('duration.hoursMinutes', { hours, minutes: minutes % 60 })
        : t('duration.minutes', { minutes });
}

// The slicer writes RRGGBB or RRGGBBAA; CSS wants a leading #.
function swatch(colour) {
    if (!colour) return 'transparent';
    const hex = colour.replace('#', '');
    return /^[0-9A-Fa-f]{6,8}$/.test(hex) ? `#${hex}` : 'transparent';
}
