// English / Japanese for the whole interface.
//
// Loaded before every other script on both pages, because everything
// below it calls `t()` while it builds its DOM.
//
// Two halves:
//
//   * static markup carries `data-i18n` (and the -placeholder, -title,
//     -aria-label, -html variants), and `applyStaticI18n()` fills it in;
//   * everything built in JavaScript calls `t(key, vars)`.
//
// Changing the language re-runs the first and fires `languageChanged`,
// which each page listens for to redraw the second. Nothing reloads, so
// a live camera stream stays connected, an upload in flight keeps going
// and a half-filled booking form keeps what was typed into it.
//
// The chosen language is remembered in localStorage, so it follows the
// reader across the two pages and back after a reboot of the Pi.

const LANG_KEY = 'scipla3d.lang';
const LANGUAGES = ['en', 'ja'];

const STRINGS = {
    en: {
        // --- shared vocabulary -------------------------------------
        'common.loading': 'Loading...',
        'common.none': 'None',
        'common.noServer': 'Could not reach the server.',
        'common.saving': 'Saving...',
        'common.sent': 'Sent to the printer.',
        'common.refused': 'The printer refused that ({status}).',
        'common.on': 'On',
        'common.off': 'Off',
        'common.unknown': 'unknown',
        'common.close': 'Close',
        'common.cancel': 'Cancel',
        'common.confirm': 'Confirm',

        'lang.label': '日本語',
        'lang.title': 'Switch this page to Japanese',


        'identity.notSignedIn': 'Not signed in',
        'identity.notSignedInTitle': 'The server did not recognise this session.',
        'identity.noSignIn': 'No sign-in required',
        'identity.noSignInTitle': 'Authentication is disabled on this server (auth.mode = "none").',
        'identity.adminSuffix': ' (admin)',
        'identity.unrecognised': 'an unrecognised user',

        // --- page furniture ----------------------------------------
        'page.user.title': "Scipla Fleet | Request Printer",
        'page.user.heading': 'User Dashboard',
        'page.admin.title': "Scipla Fleet | Admin Dashboard",
        'page.admin.heading': 'Admin Dashboard',

        // --- the map -----------------------------------------------

        // --- the status the printer reports ------------------------
        // Derived here from `gcode_state` and `stage` rather than taken
        // from the server's `status` string, so both languages read the
        // same machine state. The server's text is the fallback.
        'state.RUNNING': 'Printing',
        'state.PREPARE': 'Preparing',
        'state.PAUSE': 'Paused',
        'state.FINISH': 'Finished',
        'state.FAILED': 'Failed',
        'state.STOPPED': 'Stopped',
        'state.SLICING': 'Slicing',
        'state.IDLE': 'Idle',
        'state.offline': 'Offline',
        // Not a state any printer reports: it is *offline, and its plug
        // was switched on less than a minute ago*. `statusKind` still
        // says `offline`, because the machine is unreachable and the
        // colour should not claim otherwise — only the word changes.
        'state.poweringOn': 'Powering on',
        'state.waiting': 'Waiting for data',

        'stage.1': 'Auto bed levelling',
        'stage.2': 'Heating the bed',
        'stage.3': 'Sweeping XY',
        'stage.4': 'Changing filament',
        'stage.5': 'Paused (M400)',
        'stage.6': "Paused (filament ran out)",
        'stage.7': 'Heating the nozzle',
        'stage.8': 'Calibrating extrusion',
        'stage.9': 'Scanning the bed surface',
        'stage.10': 'Inspecting the first layer',
        'stage.11': 'Identifying the build plate',
        'stage.12': 'Calibrating the lidar',
        'stage.13': 'Homing',
        'stage.14': 'Cleaning the nozzle',
        'stage.15': 'Checking the nozzle temperature',
        'stage.16': 'Paused by the user',
        'stage.17': "Paused (front cover open)",
        'stage.18': 'Calibrating the lidar',
        'stage.19': 'Calibrating extrusion flow',
        'stage.20': "Paused (nozzle temperature fault)",
        'stage.21': "Paused (bed temperature fault)",
        'stage.22': 'Unloading filament',
        'stage.23': "Paused (skipped step)",
        'stage.24': 'Loading filament',
        'stage.25': 'Calibrating motor noise',
        'stage.26': "Paused (AMS lost)",
        'stage.27': "Paused (heatbreak fan too slow)",
        'stage.28': "Paused (chamber temperature fault)",
        'stage.29': 'Cooling the chamber',
        'stage.30': 'Paused by the G-code',
        'stage.31': 'Motor noise calibration',
        'stage.32': "Paused (filament on the nozzle)",
        'stage.33': "Paused (cutter error)",
        'stage.34': "Paused (first layer error)",
        'stage.35': "Paused (nozzle clog)",

        // --- telemetry panel ---------------------------------------
        'telemetry.heading': 'Live status: ',
        'telemetry.selectPrinter': 'Pick a machine from the calendar above.',
        'telemetry.waitingFirst': 'Waiting for the first report…',
        'telemetry.offlineTitle': 'Not connected. ',
        // Said instead of the pair above when the machine's own smart
        // plug is answering and reports its switch off. Telling somebody
        // to check the printer's network settings for a printer that has
        // no mains power sends them to the wrong screen entirely.
        'telemetry.offlinePowerOff': 'The printer is powered off.',
        // And said instead of *both* for the first minute after the
        // machine's plug was switched on — by an administrator's toggle,
        // by a check-in, or by hand at the wall. A Bambu takes most of a
        // minute between mains and its first MQTT frame, so "check that
        // it is powered on" was being said about a machine the reader
        // had powered on one second earlier. It ends the moment the
        // printer reports; the minute is only the ceiling.
        'telemetry.poweringOnTitle': 'Powering on. ',
        'telemetry.poweringOnBody': 'It takes a few seconds to connect.',
        'telemetry.offlineBody': 'The control server cannot reach this printer over MQTT. '
            + 'Check that it is powered on and that LAN Only Mode is enabled on its screen '
            + '(Settings → Network).',
        'telemetry.job': 'Job',
        'telemetry.remaining': 'Remaining',
        'telemetry.layer': 'Layer',
        'telemetry.speed': 'Speed',
        'telemetry.nozzle': 'Nozzle',
        'telemetry.bed': 'Bed',
        'telemetry.chamber': 'Chamber',
        'telemetry.partFan': 'Part fan',
        'telemetry.auxFan': 'Aux fan',
        'telemetry.chamberFan': 'Chamber fan',
        'telemetry.heatbreak': 'Heatbreak',
        'telemetry.filament': 'Filament',
        'telemetry.target': 'target {celsius} °C',
        'telemetry.printError': 'Print error: ',
        'severity.fatal': 'FATAL',
        'severity.serious': 'SERIOUS',
        'severity.common': 'COMMON',
        'severity.info': 'INFO',
        'telemetry.hmsReported': 'printer reported {code}. ',
        'telemetry.hmsUnpublished': 'the printer reported {code}, which is unpublished by Bambu. '
            + 'Maybe check the printer screen.',
        'telemetry.hmsLink': 'What this means',
        'telemetry.spool': 'Spool',
        'telemetry.amsTray': 'AMS {id}',
        'telemetry.trayLoaded': 'loaded',
        'telemetry.trayEmpty': 'empty',
        'telemetry.nozzleHardware': '{diameter} mm{type} nozzle',
        'telemetry.wifi': 'Wi-Fi {signal}',
        'telemetry.firmware': 'firmware {version}',
        'telemetry.noSdCard': 'no SD card',
        'telemetry.noLiveViewTitle': 'No live view for this model. ',
        'telemetry.noLiveViewBody': 'The control server cannot read this camera. Open it in VLC: ',

        'duration.now': 'now',
        'duration.hoursMinutes': '{hours} h {minutes} m',
        'duration.minutes': '{minutes} m',

        // --- camera panel ------------------------------------------
        'camera.connecting': 'Connecting…',
        'camera.live': 'Live.',
        'camera.pausedHidden': 'Paused while this tab is in the background.',
        'camera.notAnswering': 'The camera is not answering. Is LAN Mode Liveview on?',
        'camera.alt': 'Live view of {printer}',

        // --- control panel -----------------------------------------
        'controls.heading': 'Printer controls',
        'controls.selectHint': 'Pick a machine from the calendar above. Controls work once you '
            + 'have checked in on an approved reservation that is running.',
        'controls.lockedTitle': 'You do not have this printer booked.',
        // Named, not pointed at. It used to say "the panel on the left",
        // which was true of one layout at one width: the bookings panel
        // is on the right of the dashboard now and under it on a phone.
        // The heading is `reserve.mine`, so keep the two in step.
        'controls.lockedBody': 'The controls appear while a booking of yours is running. '
            + 'Request a slot from the \u201cYour bookings\u201d panel.',
        'controls.lockedNext': "The controls appear when your booking starts ({when}).",
        // Your slot is running and nobody has checked in. Check-in is
        // what switches the mains on (§1.2), so this sentence has to
        // say the printer comes on as well as the panel: pressing it is
        // not a formality. The panel is named, not pointed at, for the
        // same reason `controls.lockedBody` names it — the heading is
        // `reserve.mine`, so keep the two in step.
        'controls.checkinTitle': 'You have not checked in yet.',
        'controls.checkinBody': 'Check in from the \u201cYour bookings\u201d panel to turn on '
            + 'the printer and show the controls.',
        'controls.waiting': 'Waiting for the printer to report…',
        'controls.offlineReason': 'This printer is not connected, so nothing can be sent to it.',
        // The same three-way split the offline notice above the controls
        // makes, for the same reason: a machine with no mains power and
        // a machine that is booting are two different situations, and
        // neither of them is "not connected" with nothing more to say.
        'controls.offlinePowerOffReason': 'The printer is powered off, so nothing can be '
            + 'sent to it.',
        'controls.poweringOnReason': 'The printer is powering on. Please wait.',
        'controls.busyReason': 'A job is on the plate. Movement, temperature and filament '
            + 'controls are locked until it finishes.',
        // Said in place of the half of the panel that moves the machine,
        // which is staff-only since September 2026.
        'controls.atMachine': 'Speed, fans, temperature, movement, filament and starting a '
            + 'print are done at the printer itself. From here you can pause, resume or stop '
            + 'a job, switch the lights, and answer what the machine asks.',

        'group.lights': 'Lights',
        'group.job': 'Print job',
        'group.printFile': 'Print a file',
        'group.sendFile': 'Send a file to the printer',
        'group.speed': 'Speed',
        'group.fans': 'Fans',
        'group.temperature': 'Temperature',
        'group.movement': 'Movement',
        'group.filament': 'Filament',
        'group.ai': 'AI detection',
        'group.maintenance': 'Maintenance',
        'group.prompt': 'The printer is asking',

        'controls.chamberLight': 'Chamber light',
        'controls.workLight': 'Work light',
        'controls.lightTitle': "{label} is {state}. Click to turn it {next}.",
        'controls.lightUnknownState': 'in an unknown state',
        'controls.turnOn': 'on',
        'controls.turnOff': 'off',

        'controls.pause': '⏸ Pause',
        'controls.resume': '▶ Resume',
        'controls.stop': '⏹ Stop print',
        'controls.stopConfirm': 'Stop the print on {printer}?\n\n'
            + 'This cannot be undone and the part will be lost.',
        'controls.refresh': '⟳ Refresh status',

        'speed.1': 'Silent',
        'speed.2': 'Standard',
        'speed.3': 'Sport',
        'speed.4': 'Ludicrous',

        'controls.fanPart': 'Part cooling',
        'controls.fanAux': 'Auxiliary',
        'controls.fanChamber': 'Chamber',

        'controls.set': 'Set',
        'controls.tempRange': '{label} temperature must be between 0 and {max} °C.',

        'controls.home': '⌂ Home all axes',

        'controls.load': 'Load',
        'controls.unload': 'Unload',
        'controls.extrude': 'Extrude 10 mm',
        'controls.retract': 'Retract 10 mm',

        'controls.spaghetti': 'Spaghetti detector',
        'controls.firstLayer': 'First layer inspection',
        'controls.buildplate': 'Build plate marker',

        'controls.clearError': 'Clear reported error',
        'controls.clearErrorConfirm': 'Clear the error the printer is reporting?\n\n'
            + 'Do this only once the cause has been dealt with.',


        // --- what the printer is asking ----------------------------
        'prompt.heading': 'The printer is asking',
        'prompt.waiting': 'Waiting for an answer at the machine.',
        'prompt.unknown': 'The printer reported {code}. There is no explanation for that code in '
            + "Bambu's published list.",
        'prompt.code': 'Code {code}',
        'prompt.level.error': 'Error',
        'prompt.level.warning': 'Attention',
        'prompt.level.info': 'Note',

        'answer.done': "Done (filament came out)",
        'answer.retry': "Retry (not out yet)",
        'answer.continue': "Continue (finished)",
        'answer.resume_print': 'Resume printing',
        'answer.stop_print': 'Stop printing',
        'answer.ok': 'OK',
        'answer.ignore': 'Ignore',
        'answer.abort': 'Abort',
        'answer.confirmStop': 'Stop the print on {printer}?\n\nThis cannot be undone and the '
            + 'part will be lost.',
        'answer.confirmAbort': 'Abort what the printer is doing on {printer}?',

        // --- filament ----------------------------------------------
        'telemetry.seeFilament': 'The buttons for this are in the Filament controls.',
        'filament.spool': 'External spool',
        'filament.amsTray': 'AMS {id}',
        'filament.loadFrom': 'Load from',
        'filament.busyStage': 'The printer is working on it: {stage}',
        'filament.answerFirst': 'Answer the question above before starting another change.',
        'filament.answerHere': 'The printer is waiting for one of the answers above. Nothing else here will run until it has one.',
        'filament.idleHint': 'Be at the machine before you press Load. If filament is already '
            + 'in the extruder the printer asks you to pull it out first, and the moment the '
            + 'path is clear it waits only a few seconds for the new filament before giving '
            + 'up. This section says when to push it in.',
        'filament.feedNow': 'Push the filament into the extruder now.',
        'filament.feedHint': 'The extruder is empty and the printer is waiting for filament. '
            + 'It waits about {seconds} seconds, then ends the change without loading anything.',
        'filament.feedElapsed': 'Waiting {elapsed} s',
        'filament.outcomeLoaded': 'Loaded. The printer is using {tray}.',
        'filament.outcomeUnloaded': 'Unloaded. Nothing is in the extruder now.',
        'filament.outcomeEmpty': "The change ended with nothing loaded. The printer did not see filament at the extruder in time. Press Load again and push the filament in as soon as this section asks for it.",
        'filament.noneLoaded': 'Nothing loaded.',

        // --- printing a file ---------------------------------------
        'files.loading': 'Loading your files…',
        'files.drop': 'Add .gcode.3mf',
        'files.quotaEach': 'up to {mb} MB each',
        'files.quotaUsed': '{used} of {quota} MB used',
        'files.quotaKept': 'kept {days} days after last print',
        'files.onlyThreeMf': 'Only sliced .3mf files can be printed.',
        'files.uploading': 'Uploading {name}…',
        'files.uploadingPercent': 'Uploading {name}… {percent}%',
        'files.uploaded': 'Uploaded.',
        'files.uploadFailed': 'Upload failed ({status}).',
        'files.none': 'No files yet. Slice a plate and add it above.',
        'files.plateCount': '{count} plates',
        'files.grams': '{grams} g',
        'files.deleteTitle': 'Delete this file',
        'files.deleteAria': 'Delete {name}',
        'files.deleteConfirm': 'Delete {name}?\n\nIt is removed from the server. '
            + 'Anything already printing is unaffected.',
        'files.deleteFailed': 'Could not delete that.',
        'files.deleted': 'Deleted.',
        'files.plate': 'Plate {index}',
        'files.previewTitle': 'Tap to see it full size',
        'files.previewAria': "Preview of plate {index}. Tap to enlarge.",
        'files.useAms': 'Feed from the AMS',
        'files.printerDecides': 'Printer decides',
        'files.amsOption': 'AMS {id}',
        'files.amsOptionKind': 'AMS {id} · {kind}',
        'files.filament': 'Filament',
        'files.printOptions': 'Print options',
        'files.bedLevelling': 'Bed levelling',
        'files.vibrationCali': 'Vibration calibration',
        'files.flowCali': 'Flow calibration',
        'files.layerInspect': 'First-layer inspection',
        'files.timelapse': 'Record a timelapse',
        'files.printOn': 'Print on {printer}',
        'files.printConfirm': 'Start {name} on {printer}?\n\n'
            + 'Check the plate is clear and the right one is fitted.',
        'files.sendTo': 'Send to {printer}',
        'files.sendConfirm': 'Send {name} to {printer}?\n\n'
            + 'It goes onto the SD card in the machine. Press Print on the printer itself '
            + 'to run it, with the plate clear and the right one fitted.',
        'files.sending': 'Sending to the printer…',

        // --- the file on its way to the card -----------------------
        // The transfer happens in a background task on the Pi and is
        // reported over the telemetry socket, so these lines can be
        // shown to somebody who did not press the button.
        'transfer.sending': 'Sending {name} to the printer… {percent}%',
        'transfer.starting': '{name} is on the card. Starting the print…',
        'transfer.started': 'Started {name}.',
        'transfer.startedToast': 'The printer is running {name}.',
        'transfer.delivered': '{name} is on the printer\u2019s card.',
        'transfer.deliveredHint': 'Nothing is running. Press Print on the machine to start it.',
        'transfer.deliveredToast': '{name} is on the card. Start it from the printer\u2019s '
            + 'own screen.',
        'transfer.failed': 'Could not send {name} to the printer.',
        'transfer.by': 'Started by {who}',


        // --- booking, shared between the panel and the dialog ------
        'booking.studentId': 'Student ID',
        'booking.studentIdPlaceholder': 'e.g. 2000A000',
        'booking.startTime': 'Start time',
        'booking.pickPrinter': 'Please choose a printer first.',
        'booking.pickTime': 'Please choose a start time.',
        'booking.badStudentId': 'Invalid student ID. Expected 4 digits, 1 letter, 3 digits '
            + '(e.g. 2000A000).',
        'booking.failed': 'Could not submit the request: {reason}',
        'booking.submitted': 'Requested {printer}. An administrator has to approve it before '
            + 'you can print.',
        'booking.bookedFor': 'Booked {printer} for {who}.',
        'booking.mailOpened': 'Booked {printer}. Now press Send in the e-mail that opened in '
            + 'Outlook.',
        'booking.linkNotFound': 'That booking is not one of yours, or it no longer exists.',
        'booking.linkGone': 'That booking no longer exists.',
        'booking.autoApproved': 'Booked {printer}. Approval is automatic, so the slot is yours.',
        'reserve.fixedFromPrint': 'Set from the print\u2019s own estimate. An administrator '
            + 'has turned off choosing your own length; the start time is still yours.',
        'reserve.fixedNoEstimate': 'This file carries no estimate, so the standard {human} '
            + 'slot is used. An administrator has turned off choosing your own length.',
        'booking.awaiting': 'awaiting approval',
        'booking.runningNow': 'running now',
        'booking.approved': 'approved',
        'booking.slot': '{from} to {to}',
        // When a booking stopped holding the machine, which is not the
        // end it was booked to (migration 0021).
        'booking.endedAt': 'Ended {time}',
        // The whole instant, one hover away from every short date on the
        // site. Always Kyoto's clock: see fullStamp() in shared.js.
        'time.stamp': '{stamp} JST',
        'time.stampRange': '{from} to {to} JST',

        // --- the week view (js/week.js) ----------------------------
        'week.range': '{from} \u2013 {to}',
        'week.day': 'Day',
        'week.week': 'Week',
        'week.pickView': 'One day or the whole week',
        'week.pickDate': 'Go to a date',
        'week.prev': 'The week before',
        'week.next': 'The week after',
        'week.today': 'This week',
        'week.prevDay': 'The day before',
        'week.nextDay': 'The day after',
        'week.thisDay': 'Today',
        'week.now': 'now',
        'week.close': 'Close',
        // The calendar’s one way into the ledger, drawn for
        // administrators only — see `ledgerLink` in week.js.
        'week.openInLedger': 'Open in the ledger',
        'week.pick': 'Click to select',
        'week.someone': 'Booked',
        // A block of several bookings, too close together to draw
        // apart at a week\u2019s scale.
        'week.stack': "{count} bookings. Click to open the day.",
        'week.noPrinters': "No printers configured. Add [[printers]] to config.toml.",
        // The colours in the machine column, which is where the workshop
        // plan’s legend went when the plan itself was removed — and,
        // under it, the marks a booking bar can carry, which are not
        // colours at all: an outline, a hatch, a count.
        'week.legend.machines': 'Machines',
        'week.legend.bookings': 'Bookings',
        'week.key.running': 'running now',
        'week.key.booked': 'booked',
        'week.key.pending': 'awaiting approval',
        'week.key.past': 'over',
        'week.key.mine': 'yours',
        'week.key.stack': 'several',
        'week.legend.printing': 'printing',
        'week.legend.paused': 'paused',
        'week.legend.finished': 'finished / stopped',
        'week.legend.error': 'error',
        'week.legend.idle': 'idle',
        'week.legend.offline': 'offline',
        'week.partial': "The week could not be read from the server, so this shows only what the page already had (now and what is ahead of it).",

        // --- the reservations panel and the booking dialog ---------
        'reserve.open': 'Reserve a printer',
        'reserve.dialogHeading': 'Reserve a printer',
        'reserve.printer': 'Printer',
        'reserve.pickPrinter': 'Choose a printer...',
        'reserve.file': 'What you are printing',
        'reserve.fileRequired': 'A booking needs the sliced .3mf it is for. Upload one, or '
            + 'pick one you have already uploaded.',
        'reserve.filesOff': 'Uploading is switched off, so a booking cannot name a file. '
            + 'It will use the standard {human} slot.',
        'reserve.noFiles': "Nothing uploaded yet. Drop a sliced .3mf above.",
        'reserve.estimate': 'The slicer expects {time}',
        'reserve.estimateShort': 'about {time}',
        'reserve.noEstimate': 'This plate carries no time estimate, so the standard slot is '
            + 'suggested instead.',
        'reserve.duration': 'Hold the printer for',
        'reserve.minutesUnit': 'minutes',
        'reserve.matchEstimate': 'Match the print ({human})',
        'reserve.summary': "{human}, {day}, {from} to {to} (your local time).",
        'reserve.summaryNow': "{human}, starting the moment you press the button and ending at {to} (your local time).",
        'reserve.pickTimeHint': '{human}. Choose a start time to see the window.',
        'reserve.startNow': 'Start now',
        // Drawn only when the booking will have to be approved. With
        // auto-approval on there is nothing to say that the tick-box and
        // the clock in the box beside it are not already saying.
        //
        // Two ways to say the one thing there is, split on whether the
        // person can do anything about it. With `allow_custom_duration`
        // off the length is the print's and there is nothing to pad, so
        // the line stops at the warning; with it on, padding the slot is
        // the answer and the line says so.
        'reserve.startNowApproval': 'Approval will take some time, which means your usable '
            + 'time will be reduced. Please account for that.',
        'reserve.startNowApprovalPad': 'Approval will take some time, which means your usable '
            + 'time will be reduced. Please account for that by giving yourself ample time '
            + 'to print.',
        'reserve.submit': 'Request this slot',
        'reserve.cancel': 'Cancel',
        'reserve.mailStepHeading': 'Your reservation is NOT made yet',
        'reserve.mailStepBody': 'One more step. Press the button below and your e-mail app opens '
            + 'with a message to {address} already written. All you have to do is press Send. '
            + 'Until you press this button, nothing is booked.',
        'reserve.mailSentHeading': "Booked",
        'reserve.mailSentBody': "The e-mail is open in Outlook in another tab. Once you have pressed Send there, you are finished.",
        'reserve.mailSentBlocked': 'Your booking is made, but the browser stopped Outlook from '
            + 'opening. Press the button below to open the e-mail, then press Send.',
        'reserve.mailOpen': 'Open the e-mail in Outlook',
        'reserve.mailDone': "Close",
        'reserve.mailStepButton': 'Book and write the e-mail',
        'reserve.mailStepBack': 'Back',
        'reserve.mailStepNote': 'If the e-mail does not open or you accidentally cancelled '
            + 'sending, please try sending it again from the \u201cMy reservations\u201d tab.',
        'reserve.mailResendHint': 'The workshop learns of this booking from your e-mail to '
            + '{address}. If you did not send it, send it now.',
        'reserve.mailResend': 'Send the e-mail again',
        'mail.howto': 'In Outlook, press the blue Send button at the top left.',
        'mail.retryLead': "Didn't send it, or closed Outlook by accident?",
        'mail.retry': 'Open the e-mail again',
        // An administrator's decision while AWS e-mail is off (`mailGate`).
        'mailGate.heading': 'Not done yet',
        'mailGate.body': "This site does not send e-mail itself, so {who} hears about this only from an e-mail you send. Press the button below and Outlook opens with a message to {address} already written. All you have to do is press Send. Until you press this button, nothing changes.",
        'mailGate.button.approved': 'Approve and write the e-mail',
        'mailGate.button.denied': 'Deny and write the e-mail',
        'mailGate.button.voided': 'Void and write the e-mail',
        'mailGate.button.extensionGranted': 'Grant and write the e-mail',
        'mailGate.button.extensionRefused': 'Refuse and write the e-mail',
        'mailGate.button.bookedFor': 'Book and write the e-mail',
        'mailGate.sentHeading': "Done",
        'mailGate.sentBody': "The e-mail to {address} is open in Outlook in another tab. Once you have pressed Send there, you are finished.",
        'mailGate.sentBlocked': 'Done, but the browser stopped Outlook from opening. Press the '
            + 'button below to open the e-mail to {address}, then press Send.',
        'mailGate.note': 'If the e-mail does not open or you accidentally cancelled sending, '
            + 'the booking\u2019s card on the Reservations tab can write it again.',
        'mailGate.again': 'E-mail {who} about this again',
        'reserve.mine': 'Your bookings',
        'reserve.mineEmpty': 'Nothing recent. Everything you have ever booked is on the '
            + 'reservations tab above.',
        'reserve.plateN': 'plate {index}',

        // --- managing a booking you already have -------------------
        // Cancel, extend and share, on the card in "Your bookings".
        'reserve.manage': 'Manage',
        'reserve.actionExtend': 'Extend',
        'reserve.actionShare': 'Share',
        'reserve.actionCancel': 'Cancel booking',
        'reserve.actionLeave': 'Leave',
        'reserve.actionClose': 'Done',
        // One short question. Cancel is only offered before check-in now,
        // so the machine on the other side of it has never been switched
        // on: there is no print to end, no plug to cut and no plate to
        // clear, and every sentence this used to assemble described a
        // situation it can no longer be in.
        'reserve.cancelConfirm': 'Are you sure you want to cancel?',
        'reserve.cancelled': 'Booking cancelled.',
        'reserve.cancelFailed': 'Could not cancel the booking: {reason}',

        'reserve.extendHeading': 'Add time to this booking',
        'reserve.extendUnit': 'more minutes',
        'reserve.extendApply': 'Add the time',
        'reserve.extendAsk': 'Ask for this',
        'reserve.extendPreview': 'Would run until {to}.',
        'reserve.extendGranted': "Extended. The machine is yours until {to}.",
        'reserve.extendRequested': 'Asked to run until {to}. An administrator has to approve it.',
        'reserve.extendFailed': 'Could not extend the booking: {reason}',
        'reserve.extendPending': 'Extension to {to} is waiting for approval.',
        'reserve.extendAutoNote': "Approval is automatic, so the extra time is yours as soon as you add it, unless somebody else has that machine booked straight after.",
        'reserve.extendQueuedNote': 'An administrator has to approve extra time. Your slot is '
            + 'unchanged until they do.',

        'reserve.shareHeading': 'Share the controls',
        'reserve.shareBlurb': 'They get the printer controls for the length of this slot.',
        'reserve.sharePlaceholder': 'someone@kuas.ac.jp',
        'reserve.shareAdd': 'Add',
        'reserve.shareFull': 'A booking can be shared with at most {count} people.',
        'reserve.shareAdded': 'Added {email} to the booking.',
        'reserve.shareFailed': 'Could not share the booking: {reason}',
        'reserve.shareRemoved': 'Removed {email} from the booking.',
        'reserve.shareRemoveFailed': 'Could not update the booking: {reason}',
        'reserve.sharedWith': 'Shared with',
        'reserve.sharedWithYou': 'shared with you',
        'reserve.sharedBy': 'Booked by {who}',
        'reserve.memberRemove': 'Remove {email} from this booking',
        'reserve.leaveConfirm': 'Leave this booking? You lose the controls on {printer}.',
        'reserve.left': 'You have left the booking.',

        // --- admin dashboard ---------------------------------------
        'admin.notAdminHeading': 'Administrator access required',
        'admin.notAdminBody': 'You are signed in as <strong id="not-admin-identity"></strong>, '
            + 'which is not an administrator account. Ask the operations manager to add you to '
            + '<code>auth.admins</code> in the server configuration.',
        'admin.notAdminBack': 'Back to the user view',

        'admin.tabQueue': 'Home',
        'admin.tabReservations': 'Reservations',
        'admin.tabFaults': 'Fault reports',
        'admin.tabSettings': 'Settings',

        // The badge on the Reservations tab button: how many bookings
        // are waiting on a yes or a no, extension requests among them.
        // The heading, the three column labels and the empty line of the
        // approval table that used to stand on the home tab went with it.
        'admin.pendingCount': '{count} waiting on a decision',


        'admin.faultsHeading': 'Every fault report',
        'admin.faultsBlurb': 'Everything anybody has reported about a machine, open or '
            + 'dealt with, with the reply next to the report it answers.',
        'admin.faultSearchPlaceholder': 'Reporter, description, reply or printer…',
        'admin.reservationsHeading': 'Every reservation',
        'admin.reservationsBlurb': 'Every booking the system holds, with everything recorded '
            + 'about it and everything that can be done to it.',
        'admin.filterUser': 'Search user',
        'admin.filterUserPlaceholder': 'Name, e-mail, ID or purpose…',
        'admin.filterPrinter': 'Printer',
        'admin.filterStatus': 'Status',
        'admin.allUnits': 'All Units',
        'admin.allStates': 'All States',
        'admin.ledgerEmpty': 'No bookings fit the selected filters.',
        'admin.recordRange': 'Showing {from}–{to} of {total} bookings.',
        'admin.faultRange': 'Showing {from}–{to} of {total} fault reports.',
        'admin.pageSize': 'Per page',
        'admin.pagePrev': '‹ Previous',
        'admin.pageNext': 'Next ›',
        'admin.pageOf': 'Page {page} of {pages}',

        // --- the student page's own tabs ----------------------------
        // The same two ledgers the administrator has, narrowed to the
        // reader. Pagination, the printer filter and the status filter
        // reuse the admin.* strings above deliberately: they are the
        // same words on the same widgets, and a second copy is a second
        // copy to keep translated.
        'mine.tabHome': 'Home',
        'mine.tabReservations': 'My reservations',
        'mine.tabFaults': 'My fault reports',
        'mine.search': 'Search',
        'mine.searchPlaceholder': 'Purpose or file name…',
        'mine.faultSearchPlaceholder': 'Description, reply or printer…',
        'mine.reservationsHeading': 'Your reservations',
        'mine.reservationsBlurb': 'Every booking you have made or been added to, newest '
            + 'first, with everything recorded about it.',
        'mine.ledgerEmpty': 'No bookings of yours fit the selected filters.',
        'mine.recordRange': 'Showing {from}–{to} of your {total} bookings.',
        'mine.faultsHeading': 'Your fault reports',
        'mine.faultsBlurb': 'Everything you have reported about a machine, waiting or dealt '
            + 'with, with the reply next to the report it answers.',
        'mine.faultsEmpty': 'No reports of yours fit the selected filters.',
        'mine.faultRange': 'Showing {from}–{to} of your {total} fault reports.',
        'mine.sharedHeading': 'Shared with you',
        'mine.sharedBlurb': 'Bookings somebody else made and added you to. You have the '
            + 'printer controls until the slot ends; the booking itself stays theirs.',

        // --- one booking, in full ----------------------------------
        'record.who': 'Booked by',
        'record.job': 'The job',
        'record.machine': 'At the machine',
        'record.actions': 'Actions',
        'record.runningNow': 'Running now',
        'record.openPrinter': 'Open this printer',
        // Moving a booking. The operator's own correction — as against
        // the owner's extension, which is a request.
        'record.timesHeading': 'Booked time',
        'record.startLabel': 'Start',
        'record.endLabel': 'End',
        'record.timesSave': 'Save',
        'record.timesSaved': 'The booking was moved.',
        'record.timesIncomplete': 'Give both a start and an end.',
        'record.timesLocked': "This booking ended at {time}, so its times are fixed. Set it back to approved to change them. That gives the machine back for the rest of the slot and checks the freed time against other bookings.",
        // Voiding names the booking rather than asking "are you sure?":
        // the ledger's cards look alike and the wrong one is a row away.
        'record.voidAsk': "Void this booking?\n\n{printer} for {who}, {when}. It stays in the ledger as voided, and the machine is free again.",
        // The only thing on this page that destroys a row. It exists for
        // the bookings this system's own testing leaves behind.
        'record.delete': 'Delete from the ledger',
        'record.deleteAsk': "Delete this booking from the ledger?\n\n{printer} for {who}, {when}. This removes the row for good; the audit log keeps a record of what was deleted. Voiding it instead keeps the booking and frees the machine.",
        'record.deleteRunning': "This booking is running right now. Deleting it takes the controls off whoever is at {printer}, but the print is not stopped and the power is not switched off. Void it instead if that is what you want.",
        'record.deleted': 'Booking deleted.',
        'record.noFile': 'No file on this booking.',
        'record.noPurpose': "No purpose recorded. This booking predates the field.",
        'record.notStarted': 'Nobody has checked in at the machine.',
        'record.notCompleted': 'No result recorded.',
        'record.reportOwed': "Closed by the system with no completion report. The booker can still file one.",
        'record.completedAt': 'Reported {when}',
        'record.extensionAsk': 'Asking to run until {to}, instead of {from}.',
        'record.addMember': 'Share with somebody',
        'record.slotLength': '{human} slot',
        'record.created': 'Requested {when}',
        'record.approvedAt': 'Approved {when}',
        'record.deniedAt': 'Denied {when}',
        'record.person': 'Person',
        'record.statusLabel': 'Status',
        'record.slotLabel': 'Slot',
        'record.estimateLabel': 'Slicer estimate',

        'status.pending': 'Pending',
        'status.approved': 'Approved',
        'status.denied': 'Denied',
        'status.voided': 'Voided',
        'status.cancelled': 'Cancelled',
        'status.released': 'Released (unused)',
        'status.completed': 'Completed',
        // The slot ran out on a machine somebody had checked into: the
        // print was stopped and the power queued off. "Released" is the
        // same clock on a machine nobody ever switched on.
        'status.outOfTime': 'Out of time',
        'action.approve': 'Approve',
        'action.deny': 'Deny',
        'action.void': 'Void',
        // The approval queue carries extension requests as well as new
        // bookings; these are the two answers to one.
        'action.grant': 'Grant the extra time',
        'action.refuse': 'Refuse the extra time',
        'admin.extensionAsk': 'Asking to run until {to}, instead of {from}',
        'admin.extensionBadge': 'extension',

        // --- the file-upload switch --------------------------------
        // --- settings: administrators ---
        // --- naming a person by address ----------------------------
        // Shown under any box that takes an e-mail address: sharing a
        // booking, the administrator list, booking a machine for
        // somebody else. "Never seen" is not a warning — the entry works
        // and attaches to them when they first sign in.
        'people.known': '{name}',
        'people.neverSeen': "Nobody by this address has signed in yet. That is fine: it will attach to them the first time they do.",

        'admins.heading': 'Administrators',
        'admins.blurb': 'Who may approve bookings, drive any printer, read the ledger and '
            + 'reach this page. Everyone else can browse the fleet and request a slot. '
            + 'Listed by the e-mail address they sign in with.',
        'admins.add': 'Add',
        'admins.addPlaceholder': 'someone@kuas.ac.jp',
        'admins.remove': 'Remove this administrator',
        'admins.removeAria': 'Remove {email} from the administrators',
        'admins.you': 'you',
        'admins.noName': 'no name given',
        // The row's whole status. A name means the directory has seen
        // them sign in; see routes/people.rs.
        'admins.seen': '{name} · last signed in {date}',
        'admins.neverSeen': 'Not seen on this site yet. They become an administrator the moment '
            + 'they sign in.',
'admins.already': '{email} is already an administrator.',
        'admins.added': 'Added {email}.',
        'admins.removed': 'Removed {email}.',
        'admins.confirmRemove': 'Remove {email} from the administrators?',
        'admins.confirmRemoveSelf': "That is you. Removing yourself takes this page away immediately, and another administrator would have to add you back. Continue?",
        'admins.saveFailed': 'Could not save the administrator list.',

        // --- settings: booking rules ---
        'rules.heading': 'Booking rules',
        'rules.blurb': 'How a request for a machine is granted, and how long a machine is '
            + 'held for.',
        'rules.autoApprove': 'Approve bookings automatically',
        'rules.autoApproveOn': 'On. A slot is granted as it is asked for, provided nothing '
            + 'approved already overlaps it. The approval queue stays available for anything '
            + 'booked before this was switched on.',
        'rules.autoApproveOff': 'Off. Every booking waits in the approval queue for an '
            + 'administrator.',
        'rules.customDuration': 'Let people choose how long they book for',
        'rules.customDurationOn': "On. The slicer’s estimate is filled in and can be changed, so someone who knows their plate will run long is not stuck with the suggestion.",
        'rules.customDurationOff': 'Off. A slot is always the print\u2019s own estimate plus '
            + 'the leeway in config.toml, and only the start time can be chosen.',
        'rules.saved': 'Booking rules saved.',
        'rules.saveFailed': 'Could not save the booking rules.',

        // --- settings: e-mail notifications ---
        'notify.heading': 'AWS e-mail notifications',
        'notify.blurb': "Whether the system e-mails people about their bookings: approvals and refusals, extension decisions, a booking shared with them, a slot given back for going unused, and faults reported on a machine. Every message is sent in Japanese and English.",
        'notify.checkbox': 'Send AWS e-mail notifications',
        'notify.on': 'On. People are told when something happens to their booking.',
        'notify.off': "Off. Nothing is sent, and nothing is queued while it is off, so turning it back on will not deliver a backlog.",
        'notify.mailtoFallback': 'While this is off, a student\u2019s booking is only made when '
            + 'they press the button that opens a pre-written e-mail to {address} in Outlook on '
            + 'the web. The site sees the press, not whether the e-mail was sent. The e-mail links '
            + 'to the booking, which opens its ledger card here.',
        'notify.sender': 'Sent from {sender}',
        'notify.notConfigured': 'Notifications are on, but the sending credential in '
            + 'config.toml is incomplete. Nothing will be delivered until it is filled in.',
        'notify.queued': '{count} waiting to be sent.',
        'notify.failed': '{count} could not be delivered. Check the server log for the reason.',
        'notify.saveFailed': 'Could not save that setting.',

        // --- settings: every uploaded file ---
        'allFiles.heading': 'Uploaded files',
        'allFiles.blurb': 'Everything on the server, whoever uploaded it. Deleting a file '
            + 'here removes it from the printers\u2019 cards as well, the next time the '
            + 'sweeper runs.',
        'allFiles.show': 'Show all uploaded files',
        'allFiles.hide': 'Hide the file list',
        'allFiles.none': 'Nobody has uploaded anything.',
        'allFiles.total': '{count} files · {mb} MB · deleted {days} days after their last print',
        'allFiles.uploaded': 'uploaded {date}',
        'allFiles.delete': 'Delete this file',
        'allFiles.deleteAria': 'Delete {name}',
        'allFiles.confirmDelete': 'Delete {name}? It belongs to {owner}, and this cannot be '
            + 'undone.',
        'allFiles.deleted': 'Deleted {name}.',
        'allFiles.deleteFailed': 'Could not delete that file.',

        'filesAdmin.heading': 'Sending files to the printers',
        'filesAdmin.body': 'With this on, a student holding a live reservation can upload a '
            + 'sliced <code>.3mf</code> and start it on their printer. Files are kept on the '
            + 'server against the uploader&rsquo;s name and deleted after the retention period '
            + 'in <code>config.toml</code>. With it off, every upload and print endpoint '
            + 'refuses, and the section disappears from the printer controls.',
        'filesAdmin.checkbox': 'Allow uploading and printing files',
        'filesAdmin.readFailed': 'Could not read the current setting.',
        'filesAdmin.off': 'Off. Uploads and prints are refused; existing files stay on the '
            + 'server until they age out.',
        'filesAdmin.on': 'On. Up to {max} MB per file, {quota} MB per person, deleted {days} '
            + 'days after their last print.',
        'filesAdmin.saveFailed': 'Could not save that.',
        'filesAdmin.turnedOn': 'File uploads are on.',
        'filesAdmin.turnedOff': 'File uploads are off.',

        // --- fleet layout editor -----------------------------------
        'editor.heading': 'Printers',
        'editor.body': 'Add, remove and edit the printers. Saving rewrites the '
            + '<code>[[printers]]</code> section of <code>config.toml</code>, points the smart '
            + 'plugs at the machines they power, and reconnects anything whose address or '
            + 'credentials changed &mdash; no restart, and no editing the file by hand.',
        'editor.add': 'Add printer',
        'editor.revert': 'Revert',
        'editor.save': 'Save',
        'editor.detailsHeading': 'Details',
        'editor.colId': 'ID',
        'editor.colLabel': 'Label',
        'editor.colModel': 'Model',
        'editor.colIp': 'IP address',
        'editor.colSerial': 'Serial',
        'editor.colAccessCode': 'Access code',
        // Which smart plug switches this machine's mains. The mapping is
        // stored on the plug (a plug names its printer) and shown here
        // because this is the direction an operator thinks in.
        'editor.colPlug': 'Plug',
        'editor.plugUnlinked': "(none)",
        'editor.plugNone': 'No plugs configured',
        'editor.plugHint': 'The plug column says which smart plug switches that machine&rsquo;s '
            + 'mains &mdash; it is where the power toggle is drawn and what the power-off '
            + 'interlock reads. A plug powers one machine: to swap two, change both rows and '
            + 'save once. Plugs themselves are added in <code>config.toml</code>.',
        'editor.codeHint': 'Serial and access code come from the printer&rsquo;s screen: '
            + 'Settings &rarr; Network &rarr; LAN Only Mode. An access code is never shown once '
            + 'saved &mdash; leave the box empty to keep it, or type a new one to replace it.',

        'editor.loadFailed': 'Could not load the printer configuration.',
        'editor.noPrinters': 'No printers configured.',
        'editor.restingOne': '1 printer configured. No unsaved changes.',
        'editor.restingMany': '{count} printers configured. No unsaved changes.',
        'editor.emptyTable': 'No printers configured. Use "Add printer" to create one.',
        'editor.dirty': 'Unsaved changes.',
        'editor.placeholderSerial': 'serial number',
        'editor.modelFromSerial': 'from serial',
        'editor.placeholderNewCode': 'new access code',
        'editor.placeholderUnchanged': '•••••••• (unchanged)',
        'editor.placeholderRequired': 'required',
        'editor.remove': 'Remove',
        'editor.removeTitle': 'Remove {id} from the fleet',
        'editor.removeConfirm': 'Remove {id} from the fleet?\n\n'
            + 'Its telemetry stops and it can no longer be reserved. '
            + 'Existing reservations stay in the ledger.',
        'editor.added': 'Added {id}. Fill in its IP, serial and access code, then Save.',
        'editor.reverted': 'Reverted to the saved configuration.',
        'editor.needId': 'Every printer needs an id.',
        'editor.needIp': '{id}: IP address is required.',
        'editor.needSerial': '{id}: serial number is required.',
        'editor.needCode': '{id}: access code is required.',
        'editor.saved': 'Saved. config.toml updated and the printers reconnected.',

        // --- what a booking is for (requirements 1.1) ---------------
        'reserve.purpose': 'What it is for',
        // Administrators only, at the top of the booking dialog. The
        // placeholder is the administrator's own address, which is the
        // explanation: leave it empty and the booking is yours.
        'reserve.onBehalf': 'Reservation under',
        'reserve.onBehalfBlurb': 'Leave empty to book under your own name, or give the address '
            + 'of the person this slot is for.',
        'reserve.onBehalfPlaceholder': 'your own address',
        'reserve.onBehalfBad': 'That is not an e-mail address. Book for the address they sign '
            + 'in with, e.g. someone@kuas.ac.jp.',
        'reserve.purposePlaceholder': 'Keystone 26KXX, Personal project, etc',
        'reserve.purposeRequired': 'Say what the printer is for.',
        'reserve.material': 'Material',
        'reserve.pickMaterial': 'Choose a material...',
        'reserve.materialRequired': 'Choose the material this will be printed in.',
        'reserve.materialFromPlate': 'The slicer says this plate uses {material}.',
        'reserve.filamentSource': 'Filament',
        'reserve.pickFilamentSource': 'Whose filament?',
        'reserve.filamentOwn': 'Own filament',
        'reserve.filamentUniversity': "University's filament",
        'reserve.filamentSourceRequired': "Say whether this print uses your own filament or the university's.",
        'reserve.forWhat': 'For {purpose}',
        'reserve.tooShortBlocked': 'The slot has to be at least as long as the print '
            + '({human}). Press "Match the print", or book a longer slot.',
        'reserve.outOfService': 'This machine is out of service, so it cannot be booked.',
        // A machine reporting a fault of its own, as opposed to one an
        // administrator has taken out of service. Ordinary users are
        // refused; an administrator is warned and allowed through, since
        // holding a machine is how it gets fixed.
        'reserve.faultBadge': 'reporting a fault',
        // The reason is a sentence of its own — Bambu's own where their
        // table has one, `faultLastJob` where it does not — so these
        // two end in a full stop rather than running into it.
        'reserve.faultBlocked': 'This machine is reporting a fault, so it cannot be booked '
            + 'until it has been dealt with.',
        'reserve.faultAdmin': 'This machine is reporting a fault. Admins can still book it.',
        'reserve.faultConfirm': '{printer} is reporting a fault:\n\n{detail}\n\n'
            + 'Book it anyway? Everybody else is refused this machine until the fault is '
            + 'dealt with.',

        // --- starting a slot at the machine (1.2) -------------------
        'checkin.action': 'I am at the printer',
        'checkin.title': 'Record that you have started using this machine',
        'checkin.done': 'Checked in. Have a good print.',
        'checkin.already': 'Already checked in at {time}.',
        'checkin.failed': 'Could not check in: {reason}',
        'checkin.startedAt': 'Started at {time}',
        // Arriving at the machine is what switches it on: a student has
        // no mains switch of their own, so the question the operator's
        // toggle asks is asked here instead, in the same words.
        'checkin.powerOnTitle': 'Switch {printer} on and start your booking?',
        'checkin.powerOnBody': 'This records that you are at {printer} and switches its mains '
            + 'power on. The machine homes itself as it powers up: the toolhead sweeps across '
            + 'the bed and the Z probe touches down.',
        'checkin.powerOnAction': 'Switch on and start',
        'checkin.donePowered': 'Checked in, and {printer} is switching on. Have a good print.',
        'checkin.powerFailed': 'You are checked in, but {printer} could not be switched on: '
            + '{reason} Use the button on the plug itself.',

        // --- closing a slot out (1.3) -------------------------------
        'complete.action': 'Register completion',
        'complete.windowClosed': 'This report was filed more than a day ago, so it can no '
            + 'longer be changed.',
        // A booking a clock closed rather than a person. The status word
        // on the card reads as finished; the record §1.3 asks for has
        // not been written, and nothing else on the site will mention
        // it, so the card does.
        'complete.owed': "This booking was closed automatically and no completion report has been filed. Please register how it went. This stays open until you do.",
        'complete.owedStopped': "Your slot ran out while this printer was still printing, so the print was stopped and the machine switched off. No completion report has been filed. Please register how it went; this stays open until you do.",
        'complete.heading': 'How did it go?',
        'complete.outcome': 'Result',
        'complete.success': 'It worked',
        'complete.failed': 'It failed',
        'complete.partial': "Partly (usable, with problems)",
        'complete.grams': 'Filament used',
        'complete.gramsUnit': 'g',
        'complete.gramsHint': 'Roughly. The plate weight the slicer predicted is a good guess.',
        'complete.notes': 'Notes',
        'complete.notesPlaceholder': 'Anything the next person at this machine should know.',
        'complete.photo': 'Photo of the result',
        'complete.photoHint': 'Optional, up to {mb} MB.',
        'complete.submit': 'Record it',
        'complete.saved': "Thanks, that is recorded.",
        'complete.saveFailed': 'Could not record that: {reason}',
        // Completion follows attendance, and it is what switches the
        // machine off — so it is refused on the same readings the
        // operator's own switch is, with one difference: a machine that
        // cannot be read is not something a student may wave through.
        'complete.needCheckin': 'Press "I am at the printer" first. Completion can only be '
            + 'registered on a booking you have started.',
        // One question, assembled from what is true right now. It never
        // says no: the report is what §1.3 asks for, and refusing it
        // because a nozzle is hot is refusing the wrong thing.
        'complete.powerOffTitle': 'Finish and switch {printer} off?',
        'complete.finishTitle': 'Finish with {printer}?',
        'complete.finishBody': 'This records how the print went and closes the booking.',
        'complete.finishStops': "{printer} is printing right now, and finishing stops that print. It cannot be resumed, and whatever is on the plate is lost.",
        'complete.finishPowerNow': 'Mains power to {printer} goes off now.',
        'complete.finishPowerLater': '{printer} will then switch itself off on its own, once '
            + 'it has cooled down.',
        'complete.finishPowerHeld': "{printer} is not answering, so it will only switch off once it does. Please always leave the printer’s own power switch ON and let this site switch it off. There is no need to use the switch on the machine itself.",
        'complete.powerOffTidy': 'Please take your print off the plate and tidy up around the '
            + 'machine before you leave.',
        'complete.powerOffAction': 'Finish and switch off',
        'complete.finishAction': 'Finish',
        'complete.savedPowered': 'Recorded, and {printer} is switching off. '
            + 'Please clear the plate and tidy up. Thank you.',
        'complete.savedPoweringOff': 'Recorded. {printer} will switch off on its own once it '
            + 'has cooled down. Please clear the plate and tidy up. Thank you.',
        'complete.stoppedPrint': 'The print on {printer} was stopped.',
        // --- the idle-release countdown ------------------------------
        'release.in': 'Given back in {time} unless the machine is used',
        'release.seconds': '{seconds} s',
        'release.reset': 'Reset',
        'release.resetTitle': "Put the countdown back to the top (the slot is in use)",
        'release.resetDone': 'Countdown reset. The booking is yours for the full window again.',
        'release.resetFailed': 'Could not reset the countdown: {reason}',
        'complete.needOutcome': 'Say how it went.',
        'complete.badGrams': 'The filament used should be a number of grams, e.g. 42.5.',
        'complete.recorded': 'Reported: {outcome}',
        'complete.usedGrams': '{grams} g used',
        'complete.viewPhoto': 'Photo',
        'complete.update': 'Update the report',
        'complete.notReported': 'Not reported yet',

        // --- fault reports (1.4) ------------------------------------
        'incident.report': 'Report a problem',
        'incident.heading': 'Report a problem with {printer}',
        'incident.blurb': 'This goes to the workshop staff. They can stop the job, take the '
            + 'machine out of service, or extend a booking that was affected. You do not '
            + 'need a booking to report a problem.',
        'incident.kind': 'What happened',
        'incident.kind.print_failure': 'The print failed',
        'incident.kind.filament_runout': 'The filament ran out',
        'incident.kind.printer_error': 'The printer reported an error',
        'incident.kind.other': 'Something else',
        'incident.note': 'Details',
        'incident.notePlaceholder': 'What you saw, and anything you have already tried.',
        'incident.submit': 'Send to the workshop',
        'incident.sent': 'Reported. The workshop can see it, and it is now under "Your fault reports" below.',
        'incident.sendFailed': 'Could not send that report: {reason}',
        'incident.needNote': 'Describe what went wrong.',
        'incident.dialogHeading': 'Report a problem',
        'incident.needPrinter': 'Say which machine this is about.',
        'incident.queueEmpty': 'Nothing reported.',
        'incident.openBadge': 'Open',
        'incident.closedBadge': 'Closed',
        'incident.reportedBy': '{who}, {when}',
        // The only thing on this tab that destroys a row. It exists for
        // the reports this system's own testing leaves behind — a fault
        // people filed is closed with a sentence, not deleted.
        'incident.delete': 'Delete from the ledger',
        'incident.deleteAsk': "Delete this fault report from the ledger?\n\n{printer}, reported by {who}, {when}. This removes the row for good; the audit log keeps a record of what was deleted. Closing it instead keeps the report and tells whoever filed it what was done.",
        'incident.deleted': 'Fault report deleted.',
        'incident.resolvePlaceholder': 'What was done about it',
        'incident.resolve': 'Close this report',
        'incident.resolved': 'Report closed.',
        'incident.resolveFailed': 'Could not close that report: {reason}',
        'incident.needResolution': 'Say what was done about it.',
        'incident.closedBy': 'Closed {when}: {resolution}',
        'incident.openCount': '{count} open',
        // The reporter's own side of a fault report. This whole group
        // exists because closing one used to be invisible to the person
        // who filed it: the administrators' words were "even when the
        // administrator presses [Issue Resolved], the user-side display
        // remains as [Issue Reported]".
        'incident.mine': 'Your fault reports',
        'incident.mineBlurb': 'What you have told the workshop about, and what they did about it.',
        'incident.mineEmpty': 'Nothing recent. Every report you have ever filed is on the '
            + 'fault reports tab above.',
        'incident.reportedOn': 'Reported {when}',
        // Deliberately promises nothing about e-mail. Notifications are a
        // switch an administrator owns (`notifications.enabled`), and this
        // page has no way to read it — `/api/admin/notifications` is
        // admin-only. A card that says "you will be e-mailed" while the
        // switch is off is a promise the system will not keep, and the
        // whole point of this section is that the answer arrives here.
        'incident.awaiting': 'Waiting for the workshop. This will say what was done as soon as '
            + 'somebody closes it.',
        'incident.resolvedHeading': 'Dealt with:',
        'incident.resolvedByWhen': 'Closed by {who}, {when}',
        'incident.resolvedWhen': 'Closed {when}',
        'incident.closedByWho': 'Closed {when} by {who}: {resolution}',

        // --- booking a grid: many machines, many days, one press ------
        'bulk.open': 'Bulk booking',
        'bulk.heading': 'Book several machines over several days',
        'bulk.printers': 'Machines',
        'bulk.selectAll': 'All / none',
        'bulk.dates': 'Days',
        'bulk.toDate': 'to',
        'bulk.weekdaysBlurb': 'Tick the weekdays to book. Leave them all clear for every day '
            + 'in the range.',
        'bulk.timeOfDay': 'Each day at',
        'bulk.forLength': 'for',
        'bulk.purposePlaceholder': 'Keystone 26KXX, open lab session, maintenance, etc',
        'bulk.onBehalf': 'Book these under',
        'bulk.onBehalfBlurb': 'Leave empty to book under your own name. They do not need to have '
            + 'signed in yet, and they are e-mailed once for the whole set.',
        'bulk.allOrNothing': 'All or nothing',
        'bulk.allOrNothingBlurb': 'Off, the slots that are free are booked and the rest are '
            + 'listed with the reason. On, nothing at all is booked unless every slot is free.',
        'bulk.summary': "{count} bookings ({printers} machines on {days} days).",
        'bulk.summaryEmpty': 'Pick at least one machine and one day.',
        'bulk.summaryTooMany': 'That is {count} bookings. The most one press can make is {max}.',
        'bulk.submit': 'Book them',
        'bulk.done': '{count} bookings made.',
        'bulk.doneFor': '{count} bookings made for {who}.',
        'bulk.createdHeading': 'Booked',
        'bulk.skippedHeading': 'Not booked',
        'bulk.skippedBlurb': 'These were left alone. Everything else went through.',
        'bulk.skippedBadge': 'Skipped',
        'bulk.failed': 'Could not make those bookings: {reason}',
        'bulk.again': 'Book another set',

        // --- machines out of service (1.4) --------------------------
        'maint.badge': 'Out of service',
        'maint.heading': 'Maintenance',
        'maint.take': 'Take out of service',
        'maint.return': 'Return to service',
        'maint.reasonPlaceholder': 'Why it is out of service',
        'maint.needReason': "Say why the machine is out of service. Everybody who tries to book it sees this.",
        'maint.taken': '{printer} is out of service.',
        'maint.returned': '{printer} is back in service.',
        'maint.failed': 'Could not change that: {reason}',
        'maint.controlsBlocked': 'This machine is out of service, so its controls are with the '
            + 'workshop staff until it is back.',
        'maint.blurb': 'A machine out of service cannot be booked, and only workshop staff can '
            + 'drive it. Bookings already on the schedule are left alone.',
        // This card's empty state. It used to borrow
        // `booking.selectToView` — "select a printer to view its
        // schedule" — from the per-printer schedule table that was
        // deleted from the reservations panel, so the one card on the
        // page that is about taking a machine out of service invited
        // the reader to look at a timetable it does not draw. Names what
        // the card actually does, and where the click that feeds it
        // goes.
        'maint.selectPrinter': 'Pick a machine in the calendar above to take it out of '
            + 'service or print its check-in label.',

        // --- smart plugs: mains power to the printers ---------------
        // The switch for a linked plug lives in that printer's control
        // panel, and which plug that is, is a column of the fleet editor
        // (`editor.colPlug` below). A plug has no page of its own.
        'plugs.mains': 'Mains power',
        'plugs.on': 'On',
        'plugs.off': 'Off',
        'plugs.onWatts': 'On · {watts} W',
        'plugs.offline': 'Offline',
        'plugs.switching': 'Switching…',
        'plugs.unknown': 'Unknown',
        'plugs.drawing': 'Drawing {watts} W.',
        'plugs.unreachable': 'The plug is not answering, so it cannot be switched from here.',
        'plugs.unreachableWhy': 'The plug is not answering: {why}',
        'plugs.toggleTitle': "Mains power is {state}. Click to turn it {next}.",
        // The refusals a press reports as a toast. These are known
        // hazards the machine itself is reporting, and there is no
        // tick-box for them: `power_off_block` in
        // back/src/routes/plugs.rs refuses them whatever a caller says.
        'plugs.blockPrinting': '{printer} is printing. Stop the print and let it cool before '
            + 'cutting mains power.',
        'plugs.blockTransferring': 'A file is being sent to {printer} right now. Cutting power '
            + 'would leave a half-written file on its card.',
        'plugs.blockHot': "{printer}'s nozzle is still at {nozzle} °C. Cutting power stops the hotend fan and cooks the filament in the heatbreak. Wait until it is under {safe} °C.",
        // --- the two questions the switch asks -----------------------
        // A tick-box, not a yes/no, wherever the answer depends on
        // something only a person in the room can see. See
        // confirmDialog() in js/shared.js.
        'plugs.onAction': 'Switch on',
        'plugs.offAction': 'Switch off',
        'plugs.onTitle': 'Switch {printer} on?',
        'plugs.onBody': '{printer} homes itself when it powers on: the toolhead sweeps across '
            + 'the bed and the probe touches down.',
        'plugs.onWarning': 'Anything left on the plate (a finished part, a scraper, a purge '
            + 'blob) will be driven into.',
        'plugs.onAck': 'I have checked that the plate is clear.',
        'plugs.offTitle': 'Switch {printer} off?',
        'plugs.offBody': 'Mains power to {printer} will be cut. Are you sure?',
        'plugs.offUncheckedTitle': 'Switch {printer} off without checking it?',
        'plugs.offUncheckedBody': '{printer} is not connected, so this site cannot tell whether '
            + 'it is printing or whether its nozzle is still hot.',
        'plugs.offUncheckedWarning': 'Cutting power to a hot hotend stops its fan, and the '
            + 'filament in the heatbreak cooks into a plug that has to be drilled out. Cutting '
            + 'it mid-print ruins the plate.',
        'plugs.offUncheckedAck': 'I have looked at {printer} myself: it is not printing and its '
            + 'nozzle is cool.',
        'plugs.switchedOn': '{name} switched on.',
        'plugs.switchedOff': '{name} switched off.',

        // --- the booking rules an administrator sets ----------------
        'rules.leeway': 'Extra time added to every print estimate',
        'rules.leewayNote': "A slot suggested from a sliced file is the slicer’s own estimate plus this. It is a flat number of minutes, the same on a twenty-minute print as on an eight-hour one, because what it pays for (walking over, clearing the last plate, a filament change) does not scale with the job.",
        'rules.leewayUnit': 'minutes',
        'rules.idleUnused': 'Give an unused booking back',
        'rules.idleUnusedNote': "For a slot nobody has checked into. The printer was never switched on, so nothing is stopped and nothing is powered down. The slot simply goes back on the schedule as released.",
        'rules.idleUnusedOff': "Off. A booking nobody turns up for runs to the end of its slot.",
        'rules.idleUnusedOn': "On. Released after {minutes} idle minutes.",
        'rules.idleAttended': 'Close an idle booking after check-in',
        'rules.idleAttendedNote': 'For a slot somebody did check into and then stopped using. '
            + 'Anything that shows somebody is there resets the timer, so what this catches is '
            + 'somebody who checked in and went home. That slot was used, so it closes as '
            + 'completed with the completion report still owed, and the machine is switched off '
            + 'once it has cooled.',
        'rules.idleAttendedOff': "Off. Once somebody has checked in, the slot is theirs until it ends, idle or not.",
        'rules.idleAttendedOn': "On. Closed after {minutes} idle minutes.",
        'rules.materials': 'Materials people can choose from',
        'rules.materialsNote': 'The booking form offers this list.',
        'rules.materialPlaceholder': 'PLA-CF',
        'rules.materialAdd': 'Add',
        'rules.materialRemove': 'Remove {material}',
    },

    ja: {
        // --- shared vocabulary -------------------------------------
        'common.loading': '読み込み中…',
        'common.none': 'なし',
        'common.noServer': 'サーバに接続できませんでした。',
        'common.saving': '保存中…',
        'common.sent': 'プリンタに送信しました。',
        'common.refused': 'プリンタが受け付けませんでした（{status}）。',
        'common.on': 'オン',
        'common.off': 'オフ',
        'common.unknown': '不明',
        'common.close': '閉じる',
        'common.cancel': 'キャンセル',
        'common.confirm': '確認',

        'lang.label': 'EN',
        'lang.title': 'このページを英語に切り替えます',


        'identity.notSignedIn': 'サインインしていません',
        'identity.notSignedInTitle': 'サーバがこのセッションを認識できませんでした。',
        'identity.noSignIn': 'サインイン不要',
        'identity.noSignInTitle': 'このサーバでは認証が無効です（auth.mode = "none"）。',
        'identity.adminSuffix': '（管理者）',
        'identity.unrecognised': '未認識の利用者',

        // --- page furniture ----------------------------------------
        'page.user.title': "Scipla Fleet | プリンタ予約",
        'page.user.heading': '利用者ダッシュボード',
        'page.admin.title': "Scipla Fleet | 管理ダッシュボード",
        'page.admin.heading': '管理ダッシュボード',

        // --- the map -----------------------------------------------

        // --- the status the printer reports ------------------------
        'state.RUNNING': '印刷中',
        'state.PREPARE': '準備中',
        'state.PAUSE': '一時停止',
        'state.FINISH': '完了',
        'state.FAILED': '失敗',
        'state.STOPPED': '中止',
        'state.SLICING': 'スライス中',
        'state.IDLE': '待機中',
        'state.offline': 'オフライン',
        'state.poweringOn': '起動中',
        'state.waiting': 'データ待ち',

        'stage.1': 'ベッド自動レベリング',
        'stage.2': 'ベッド加熱中',
        'stage.3': 'XY 掃引中',
        'stage.4': 'フィラメント交換中',
        'stage.5': '一時停止（M400）',
        'stage.6': "一時停止（フィラメント切れ）",
        'stage.7': 'ノズル加熱中',
        'stage.8': '押し出し量キャリブレーション中',
        'stage.9': 'ベッド表面スキャン中',
        'stage.10': '初層検査中',
        'stage.11': 'ビルドプレート判別中',
        'stage.12': 'LiDAR キャリブレーション中',
        'stage.13': '原点復帰中',
        'stage.14': 'ノズル清掃中',
        'stage.15': 'ノズル温度確認中',
        'stage.16': '利用者により一時停止',
        'stage.17': "一時停止（前面カバー開）",
        'stage.18': 'LiDAR キャリブレーション中',
        'stage.19': '流量キャリブレーション中',
        'stage.20': "一時停止（ノズル温度異常）",
        'stage.21': "一時停止（ベッド温度異常）",
        'stage.22': 'フィラメント排出中',
        'stage.23': "一時停止（脱調）",
        'stage.24': 'フィラメント装填中',
        'stage.25': 'モータ騒音キャリブレーション中',
        'stage.26': "一時停止（AMS 未検出）",
        'stage.27': "一時停止（ヒートブレイクファン回転不足）",
        'stage.28': "一時停止（チャンバー温度異常）",
        'stage.29': 'チャンバー冷却中',
        'stage.30': 'G-code により一時停止',
        'stage.31': 'モータ騒音キャリブレーション',
        'stage.32': "一時停止（ノズルにフィラメント付着）",
        'stage.33': "一時停止（カッター異常）",
        'stage.34': "一時停止（初層エラー）",
        'stage.35': "一時停止（ノズル詰まり）",

        // --- telemetry panel ---------------------------------------
        'telemetry.heading': '稼働状況: ',
        'telemetry.selectPrinter': '上のカレンダーからプリンタを選択してください。',
        'telemetry.waitingFirst': '最初の報告を待っています…',
        'telemetry.offlineTitle': '未接続。',
        'telemetry.offlinePowerOff': 'プリンタの電源が切れています。',
        'telemetry.poweringOnTitle': '起動中。',
        'telemetry.poweringOnBody': '接続まで数秒かかります。',
        'telemetry.offlineBody': '制御サーバから MQTT でこのプリンタに到達できません。'
            + '電源が入っているか、プリンタの画面で LAN Only モードが有効になっているか'
            + '（設定 → ネットワーク）を確認してください。',
        'telemetry.job': 'ジョブ',
        'telemetry.remaining': '残り',
        'telemetry.layer': 'レイヤ',
        'telemetry.speed': '速度',
        'telemetry.nozzle': 'ノズル',
        'telemetry.bed': 'ベッド',
        'telemetry.chamber': 'チャンバー',
        'telemetry.partFan': 'パーツファン',
        'telemetry.auxFan': '補助ファン',
        'telemetry.chamberFan': 'チャンバーファン',
        'telemetry.heatbreak': 'ヒートブレイク',
        'telemetry.filament': 'フィラメント',
        'telemetry.target': '目標 {celsius} °C',
        'telemetry.printError': '印刷エラー: ',
        'severity.fatal': '重大',
        'severity.serious': '要対応',
        'severity.common': '一般',
        'severity.info': '情報',
        'telemetry.hmsReported': 'プリンタがコード {code} を報告しました。',
        'telemetry.hmsUnpublished': 'プリンタがコード {code} を報告しましたが、'
            + 'Bambuはこのコードを公開していません。プリンタ本体の画面を確認してください。',
        'telemetry.hmsLink': '内容を確認',
        'telemetry.spool': '外部スプール',
        'telemetry.amsTray': 'AMS {id}',
        'telemetry.trayLoaded': '使用中',
        'telemetry.trayEmpty': '空',
        'telemetry.nozzleHardware': '{diameter} mm{type} ノズル',
        'telemetry.wifi': 'Wi-Fi {signal}',
        'telemetry.firmware': 'ファームウェア {version}',
        'telemetry.noSdCard': 'SD カードなし',
        'telemetry.noLiveViewTitle': 'この機種のライブ映像には非対応。',
        'telemetry.noLiveViewBody': '制御サーバはこのカメラを読み取れません。VLC で開いてください: ',

        'duration.now': 'まもなく',
        'duration.hoursMinutes': '{hours} 時間 {minutes} 分',
        'duration.minutes': '{minutes} 分',

        // --- camera panel ------------------------------------------
        'camera.connecting': '接続中…',
        'camera.live': 'ライブ映像。',
        'camera.pausedHidden': 'このタブが背面にあるため停止中。',
        'camera.notAnswering': 'カメラが応答しません。LANモードのライブビューは有効ですか？',
        'camera.alt': '{printer} のライブ映像',

        // --- control panel -----------------------------------------
        'controls.heading': 'プリンタ操作',
        'controls.selectHint': '上のカレンダーからプリンタを選択してください。承認済みの予約時間中に'
            + 'チェックインすると操作できます。',
        'controls.lockedTitle': 'このプリンタは予約されていません。',
        'controls.lockedBody': '操作パネルは、ご自身の予約時間中に表示されます。'
            + '「あなたの予約」パネルから予約を申請してください。',
        'controls.lockedNext': '操作パネルは予約の開始時に表示されます（{when}）。',
        'controls.checkinTitle': 'まだチェックインしていません。',
        'controls.checkinBody': '「あなたの予約」パネルからチェックインすると、'
            + 'プリンタの電源が入り、操作パネルが表示されます。',
        'controls.waiting': 'プリンタからの報告を待っています…',
        'controls.offlineReason': 'このプリンタは未接続のため、何も送信できません。',
        'controls.offlinePowerOffReason': 'プリンタの電源が切れているため、何も送信できません。',
        'controls.poweringOnReason': 'プリンタは起動中です。しばらくお待ちください。',
        'controls.busyReason': 'プレートにジョブがあります。移動・温度・フィラメントの操作は'
            + '完了までロックされます。',
        'controls.atMachine': '速度・ファン・温度・移動・フィラメント・印刷の開始はプリンタ本体'
            + 'で行います。ここからは一時停止・再開・停止、照明の切り替え、プリンタからの質問へ'
            + 'の応答ができます。',

        'group.lights': '照明',
        'group.job': '印刷ジョブ',
        'group.printFile': 'ファイルを印刷',
        'group.sendFile': 'ファイルをプリンタに送信',
        'group.speed': '速度',
        'group.fans': 'ファン',
        'group.temperature': '温度',
        'group.movement': '移動',
        'group.filament': 'フィラメント',
        'group.ai': 'AI 検知',
        'group.maintenance': 'メンテナンス',
        'group.prompt': 'プリンタからの確認',

        'controls.chamberLight': 'チャンバー照明',
        'controls.workLight': '作業灯',
        'controls.lightTitle': "{label}は現在{state}です。クリックで{next}にします",
        'controls.lightUnknownState': '不明な状態',
        'controls.turnOn': 'オン',
        'controls.turnOff': 'オフ',

        'controls.pause': '⏸ 一時停止',
        'controls.resume': '▶ 再開',
        'controls.stop': '⏹ 印刷を中止',
        'controls.stopConfirm': '{printer} の印刷を中止しますか？\n\n'
            + '取り消せません。造形物は失われます。',
        'controls.refresh': '⟳ 状態を更新',

        'speed.1': '静音',
        'speed.2': '標準',
        'speed.3': '高速',
        'speed.4': '最速',

        'controls.fanPart': 'パーツ冷却',
        'controls.fanAux': '補助',
        'controls.fanChamber': 'チャンバー',

        'controls.set': '設定',
        'controls.tempRange': '{label}の温度は 0〜{max} °C の範囲で指定してください。',

        'controls.home': '⌂ 全軸を原点復帰',

        'controls.load': '装填',
        'controls.unload': '排出',
        'controls.extrude': '10 mm 押し出し',
        'controls.retract': '10 mm 引き戻し',

        'controls.spaghetti': 'スパゲッティ検知',
        'controls.firstLayer': '初層検査',
        'controls.buildplate': 'ビルドプレート判別',

        'controls.clearError': '報告されたエラーを解除',
        'controls.clearErrorConfirm': 'プリンタが報告しているエラーを解除しますか？\n\n'
            + '原因に対処してから実行してください。',


        // --- what the printer is asking ----------------------------
        'prompt.heading': 'プリンタからの確認',
        'prompt.waiting': '本体で操作の完了を待っています。',
        'prompt.unknown': 'プリンタがコード {code} を報告しました。Bambu の公開一覧に'
            + 'このコードの説明はありません。',
        'prompt.code': 'コード {code}',
        'prompt.level.error': 'エラー',
        'prompt.level.warning': '要確認',
        'prompt.level.info': 'お知らせ',

        'answer.done': "完了（フィラメントが出た）",
        'answer.retry': "再試行（まだ出ていない）",
        'answer.continue': "続行（作業が終わった）",
        'answer.resume_print': '印刷を再開',
        'answer.stop_print': '印刷を中止',
        'answer.ok': 'OK',
        'answer.ignore': '無視する',
        'answer.abort': '中止',
        'answer.confirmStop': '{printer} の印刷を中止しますか？\n\n取り消せません。'
            + '造形物は失われます。',
        'answer.confirmAbort': '{printer} で実行中の動作を中止しますか？',

        // --- filament ----------------------------------------------
        'telemetry.seeFilament': 'この操作のボタンは「フィラメント」の欄にあります。',
        'filament.spool': '外部スプール',
        'filament.amsTray': 'AMS {id}',
        'filament.loadFrom': '供給元',
        'filament.busyStage': 'プリンタが処理中です: {stage}',
        'filament.answerFirst': '上の確認に回答してから、次の交換を始めてください。',
        'filament.answerHere': 'プリンタが上の回答を待っています。回答するまで、ここの操作は実行されません。',
        'filament.idleHint': 'Load を押す前にプリンタの前にいてください。フィラメントが既に押出機に'
            + '入っている場合、プリンタはまず抜くよう求めます。経路が空いた後は数秒しか待たず、'
            + 'その間に入れないと交換は中止されます。押し込むタイミングはこの欄に表示されます。',
        'filament.feedNow': '今すぐフィラメントを押出機に差し込んでください。',
        'filament.feedHint': '押出機は空で、プリンタがフィラメントを待っています。'
            + '待ち時間は約 {seconds} 秒で、過ぎると何も装填せずに交換を終了します。',
        'filament.feedElapsed': '経過 {elapsed} 秒',
        'filament.outcomeLoaded': '装填しました。使用中: {tray}。',
        'filament.outcomeUnloaded': '排出しました。押出機は空です。',
        'filament.outcomeEmpty': '何も装填されずに交換が終了しました。時間内に押出機で'
            + 'フィラメントを検出できませんでした。もう一度 Load を押し、この欄が指示したら'
            + 'すぐに差し込んでください。',
        'filament.noneLoaded': '何も装填されていません。',

        // --- printing a file ---------------------------------------
        'files.loading': 'ファイルを読み込み中…',
        'files.drop': '.gcode.3mf を追加',
        'files.quotaEach': '1 ファイル {mb} MB まで',
        'files.quotaUsed': '{quota} MB 中 {used} MB 使用',
        'files.quotaKept': '最終印刷から {days} 日間保存',
        'files.onlyThreeMf': '印刷できるのはスライス済みの .3mf のみです。',
        'files.uploading': '{name} をアップロード中…',
        'files.uploadingPercent': '{name} をアップロード中… {percent}%',
        'files.uploaded': 'アップロードしました。',
        'files.uploadFailed': 'アップロードに失敗しました（{status}）。',
        'files.none': 'ファイルがありません。スライスしたプレートを上から追加してください。',
        'files.plateCount': 'プレート {count} 枚',
        'files.grams': '{grams} g',
        'files.deleteTitle': 'このファイルを削除',
        'files.deleteAria': '{name} を削除',
        'files.deleteConfirm': '{name} を削除しますか？\n\nサーバから削除されます。'
            + '印刷中のジョブには影響しません。',
        'files.deleteFailed': '削除できませんでした。',
        'files.deleted': '削除しました。',
        'files.plate': 'プレート {index}',
        'files.previewTitle': 'タップで拡大',
        'files.previewAria': "プレート {index} のプレビュー（タップで拡大）",
        'files.useAms': 'AMS から供給',
        'files.printerDecides': 'プリンタに任せる',
        'files.amsOption': 'AMS {id}',
        'files.amsOptionKind': 'AMS {id} · {kind}',
        'files.filament': 'フィラメント',
        'files.printOptions': '印刷オプション',
        'files.bedLevelling': 'ベッドレベリング',
        'files.vibrationCali': '振動キャリブレーション',
        'files.flowCali': '流量キャリブレーション',
        'files.layerInspect': '初層検査',
        'files.timelapse': 'タイムラプスを記録',
        'files.printOn': '{printer} で印刷',
        'files.printConfirm': '{printer} で {name} を開始しますか？\n\n'
            + 'プレートが空で、正しいものが装着されているか確認してください。',
        'files.sendTo': '{printer} に送信',
        'files.sendConfirm': '{name} を {printer} に送信しますか？\n\n'
            + 'ファイルはプリンタの SD カードに保存されます。プレートが空で正しいものが装着されて'
            + 'いることを確認し、プリンタ本体の画面で印刷を開始してください。',
        'files.sending': 'プリンタに送信中…',

        // --- カードへ送信中のファイル ------------------------------
        'transfer.sending': '{name} をプリンタに送信中… {percent}%',
        'transfer.starting': '{name} をカードに保存しました。印刷を開始しています…',
        'transfer.started': '{name} を開始しました。',
        'transfer.startedToast': 'プリンタが {name} を実行しています。',
        'transfer.delivered': '{name} をプリンタのカードに保存しました。',
        'transfer.deliveredHint': 'まだ実行されていません。プリンタ本体で印刷を開始してください。',
        'transfer.deliveredToast': '{name} をカードに保存しました。プリンタ本体の画面から開始して'
            + 'ください。',
        'transfer.failed': '{name} をプリンタに送信できませんでした。',
        'transfer.by': '{who} が開始',


        // --- booking, shared between the panel and the dialog ------
        'booking.studentId': '学籍番号',
        'booking.studentIdPlaceholder': '例: 2000A000',
        'booking.startTime': '開始時刻',
        'booking.pickPrinter': 'まずプリンタを選んでください。',
        'booking.pickTime': '開始時刻を選んでください。',
        'booking.badStudentId': '学籍番号が正しくありません。数字 4 桁・英字 1 文字・数字 3 桁'
            + '（例: 2000A000）です。',
        'booking.failed': '申請できませんでした: {reason}',
        'booking.submitted': '{printer} を申請しました。印刷するには管理者の承認が必要です。',
        'booking.bookedFor': '{who} のために {printer} を予約しました。',
        'booking.mailOpened': '{printer} を予約しました。Outlook で開いたメールの送信ボタンを'
            + '押してください。',
        'booking.linkNotFound': 'この予約はあなたのものではないか、すでに存在しません。',
        'booking.linkGone': 'この予約はすでに存在しません。',
        'booking.autoApproved': '{printer} を予約しました。自動承認のため、この枠はあなたのものです。',
        'reserve.fixedFromPrint': '印刷の見積りから自動設定されます。管理者が時間の'
            + '指定を無効にしていますが、開始時刻は選べます。',
        'reserve.fixedNoEstimate': 'このファイルには見積りがないため、標準の {human} '
            + 'の枠になります。管理者が時間の指定を無効にしています。',
        'booking.awaiting': '承認待ち',
        'booking.runningNow': '使用中',
        'booking.approved': '承認済み',
        'booking.slot': '{from}〜{to}',
        'booking.endedAt': '{time} に終了',
        'time.stamp': '{stamp}（日本時間）',
        'time.stampRange': '{from}〜{to}（日本時間）',

        // --- the week view (js/week.js) ----------------------------
        'week.range': '{from}〜{to}',
        'week.day': '1日',
        'week.week': '1週間',
        'week.pickView': '1日表示か週表示か',
        'week.pickDate': '日付を指定',
        'week.prev': '前の週',
        'week.next': '次の週',
        'week.today': '今週',
        'week.prevDay': '前の日',
        'week.nextDay': '次の日',
        'week.thisDay': '今日',
        'week.now': '現在',
        'week.close': '閉じる',
        'week.openInLedger': '台帳で開く',
        'week.pick': 'クリックで選択',
        'week.someone': '予約済み',
        'week.stack': "予約{count}件。クリックでその日を開きます",
        'week.noPrinters': "プリンタが設定されていません。config.toml に [[printers]] を追加してください。",
        'week.legend.machines': '機器',
        'week.legend.bookings': '予約',
        'week.key.running': '実行中',
        'week.key.booked': '予約済み',
        'week.key.pending': '承認待ち',
        'week.key.past': '終了',
        'week.key.mine': '自分の予約',
        'week.key.stack': '複数',
        'week.legend.printing': '印刷中',
        'week.legend.paused': '一時停止',
        'week.legend.finished': '完了・中止',
        'week.legend.error': 'エラー',
        'week.legend.idle': '待機',
        'week.legend.offline': 'オフライン',
        'week.partial': 'サーバから今週の予約を読み込めなかったため、'
            + '現在以降の分だけを表示しています。',

        // --- the reservations panel and the booking dialog ---------
        'reserve.open': 'プリンタを予約',
        'reserve.dialogHeading': 'プリンタを予約',
        'reserve.printer': 'プリンタ',
        'reserve.pickPrinter': 'プリンタを選択…',
        'reserve.file': '印刷するファイル',
        'reserve.fileRequired': '予約にはスライス済みの .3mf が必要です。'
            + 'アップロードするか、アップロード済みのものを選んでください。',
        'reserve.filesOff': 'ファイル送信が無効なため、予約にファイルを指定できません。'
            + '標準の {human} の枠を使用します。',
        'reserve.noFiles': "まだアップロードがありません。スライス済みの .3mf を上にドロップしてください。",
        'reserve.estimate': 'スライサーの予測 {time}',
        'reserve.estimateShort': '約 {time}',
        'reserve.noEstimate': 'このプレートには時間の予測がないため、標準の枠を提案します。',
        'reserve.duration': 'プリンタを確保する時間',
        'reserve.minutesUnit': '分',
        'reserve.matchEstimate': '印刷時間に合わせる（{human}）',
        'reserve.summary': "{human}、{day} {from}〜{to}（お使いの端末の時刻）。",
        'reserve.summaryNow': "{human}、ボタンを押した瞬間から {to} まで（お使いの端末の時刻）。",
        'reserve.pickTimeHint': '{human}。開始時刻を選ぶと予約の範囲を表示します。',
        'reserve.startNow': '今すぐ開始',
        'reserve.startNowApproval': '承認には時間がかかるため、実際に使える時間は'
            + 'その分短くなります。あらかじめご了承ください。',
        'reserve.startNowApprovalPad': '承認には時間がかかるため、実際に使える時間は'
            + 'その分短くなります。印刷時間に余裕をもって枠を取ってください。',
        'reserve.submit': 'この枠を申請',
        'reserve.cancel': 'キャンセル',
        'reserve.mailStepHeading': '予約はまだ完了していません',
        'reserve.mailStepBody': 'あと1ステップです。下のボタンを押すと、{address} 宛の文面が'
            + '入力済みのメールが開きます。送信ボタンを押すだけです。'
            + 'このボタンを押すまで予約は作成されません。',
        'reserve.mailSentHeading': "予約しました",
        'reserve.mailSentBody': "メールは Outlook の別のタブで開いています。そこで送信を押せば完了です。",
        'reserve.mailSentBlocked': '予約は作成されましたが、ブラウザが Outlook を開くのを止めました。'
            + '下のボタンでメールを開き、送信してください。',
        'reserve.mailOpen': 'Outlook でメールを開く',
        'reserve.mailDone': "閉じる",
        'reserve.mailStepButton': '予約してメールを作成',
        'reserve.mailStepBack': '戻る',
        'reserve.mailStepNote': 'メールが開かない場合や、誤って送信をキャンセルした場合は、'
            + '「自分の予約」タブからもう一度送信してください。',
        'reserve.mailResendHint': '工作室はこの予約を {address} 宛のメールで把握します。'
            + 'まだ送信していない場合は、今送信してください。',
        'reserve.mailResend': 'メールを再送信',
        'mail.howto': 'Outlook では、左上の青い「送信」ボタンを押してください。',
        'mail.retryLead': '送信していない、または誤って閉じてしまった場合は',
        'mail.retry': 'メールをもう一度開く',
        // AWS メール通知がオフの間の管理者の操作 (`mailGate`)
        'mailGate.heading': 'まだ完了していません',
        'mailGate.body': "このサイトはメールを送信しないため、{who} さんにはあなたが送るメールでしか伝わりません。下のボタンを押すと、{address} 宛の文面が入力済みの Outlook が開きます。送信ボタンを押すだけです。このボタンを押すまで何も変更されません。",
        'mailGate.button.approved': '承認してメールを作成',
        'mailGate.button.denied': '却下してメールを作成',
        'mailGate.button.voided': '取り消してメールを作成',
        'mailGate.button.extensionGranted': '延長を許可してメールを作成',
        'mailGate.button.extensionRefused': '延長を却下してメールを作成',
        'mailGate.button.bookedFor': '予約してメールを作成',
        'mailGate.sentHeading': "完了しました",
        'mailGate.sentBody': "{address} 宛のメールは Outlook の別のタブで開いています。そこで送信を押せば完了です。",
        'mailGate.sentBlocked': '完了しましたが、ブラウザが Outlook を開くのを止めました。'
            + '下のボタンで {address} 宛のメールを開き、送信してください。',
        'mailGate.note': 'メールが開かない場合や、誤って送信をキャンセルした場合は、'
            + '予約タブの該当カードからもう一度作成できます。',
        'mailGate.again': '{who} さんにもう一度メールする',
        'reserve.mine': 'あなたの予約',
        'reserve.mineEmpty': '最近の予約はありません。これまでの予約はすべて上の'
            + '予約タブにあります。',
        'reserve.plateN': 'プレート {index}',

        // --- 予約の管理（取消・延長・共有）-------------------------
        'reserve.manage': '管理',
        'reserve.actionExtend': '延長',
        'reserve.actionShare': '共有',
        'reserve.actionCancel': '予約を取り消す',
        'reserve.actionLeave': '共有から抜ける',
        'reserve.actionClose': '閉じる',
        'reserve.cancelConfirm': '本当に取り消しますか？',
        'reserve.cancelled': '予約を取り消しました。',
        'reserve.cancelFailed': '予約を取り消せませんでした：{reason}',

        'reserve.extendHeading': 'この予約に時間を追加',
        'reserve.extendUnit': '分 追加',
        'reserve.extendApply': '時間を追加',
        'reserve.extendAsk': 'この延長を申請',
        'reserve.extendPreview': '{to} までになります。',
        'reserve.extendGranted': "延長しました。{to} まで使用できます。",
        'reserve.extendRequested': '{to} までを申請しました。管理者の承認が必要です。',
        'reserve.extendFailed': '延長できませんでした：{reason}',
        'reserve.extendPending': '{to} までの延長を承認待ちです。',
        'reserve.extendAutoNote': "承認は自動なので、追加するとすぐ反映されます。ただし、直後に他の人の予約が入っている場合は延長できません。",
        'reserve.extendQueuedNote': '延長には管理者の承認が必要です。承認されるまで'
            + '枠は変わりません。',

        'reserve.shareHeading': '操作を共有',
        'reserve.shareBlurb': 'この枠のあいだ、プリンタの操作ができるようになります。',
        'reserve.sharePlaceholder': 'someone@kuas.ac.jp',
        'reserve.shareAdd': '追加',
        'reserve.shareFull': '1 件の予約を共有できるのは最大 {count} 人までです。',
        'reserve.shareAdded': '{email} を予約に追加しました。',
        'reserve.shareFailed': '共有できませんでした：{reason}',
        'reserve.shareRemoved': '{email} を予約から外しました。',
        'reserve.shareRemoveFailed': '予約を更新できませんでした：{reason}',
        'reserve.sharedWith': '共有先',
        'reserve.sharedWithYou': 'あなたと共有中',
        'reserve.sharedBy': '予約者：{who}',
        'reserve.memberRemove': '{email} をこの予約から外す',
        'reserve.leaveConfirm': 'この共有から抜けますか？{printer} の操作ができなくなります。',
        'reserve.left': '予約の共有から抜けました。',

        // --- admin dashboard ---------------------------------------
        'admin.notAdminHeading': '管理者権限が必要です',
        'admin.notAdminBody': '<strong id="not-admin-identity"></strong> としてサインインして'
            + 'いますが、管理者アカウントではありません。運用担当者に依頼して、サーバ設定の '
            + '<code>auth.admins</code> に追加してもらってください。',
        'admin.notAdminBack': '利用者画面に戻る',

        'admin.tabQueue': 'ホーム',
        'admin.tabReservations': '予約',
        'admin.tabFaults': '不具合報告',
        'admin.tabSettings': '設定',

        'admin.pendingCount': '承認待ち {count} 件',


        'admin.faultsHeading': 'すべての不具合報告',
        'admin.faultsBlurb': '機体について報告された内容のすべてです。未対応・対応済みの'
            + '区別と、その対応内容を同じカードに表示します。',
        'admin.faultSearchPlaceholder': '報告者・内容・対応内容・プリンタで絞り込み…',
        'admin.reservationsHeading': 'すべての予約',
        'admin.reservationsBlurb': 'システムが保持するすべての予約と、'
            + 'それについて記録されている内容および実行できる操作の一覧です。',
        'admin.filterUser': '利用者を検索',
        'admin.filterUserPlaceholder': '氏名・メール・ID・目的で絞り込み…',
        'admin.filterPrinter': 'プリンタ',
        'admin.filterStatus': '状態',
        'admin.allUnits': 'すべての機体',
        'admin.allStates': 'すべての状態',
        'admin.ledgerEmpty': '条件に一致する予約はありません。',
        'admin.recordRange': '{total} 件中 {from}–{to} 件を表示しています。',
        'admin.faultRange': '不具合報告 {total} 件中 {from}–{to} 件を表示しています。',
        'admin.pageSize': '表示件数',
        'admin.pagePrev': '‹ 前へ',
        'admin.pageNext': '次へ ›',
        'admin.pageOf': '{pages} ページ中 {page} ページ目',

        // --- 利用者ページのタブ --------------------------------------
        'mine.tabHome': 'ホーム',
        'mine.tabReservations': '自分の予約',
        'mine.tabFaults': '自分の不具合報告',
        'mine.search': '検索',
        'mine.searchPlaceholder': '目的・ファイル名で絞り込み…',
        'mine.faultSearchPlaceholder': '内容・対応内容・プリンタで絞り込み…',
        'mine.reservationsHeading': '自分の予約',
        'mine.reservationsBlurb': '自分が申し込んだ予約と、共有された予約のすべてです。'
            + '新しい順に、記録されている内容とともに表示します。',
        'mine.ledgerEmpty': '条件に一致する自分の予約はありません。',
        'mine.recordRange': '自分の予約 {total} 件中 {from}–{to} 件を表示しています。',
        'mine.faultsHeading': '自分の不具合報告',
        'mine.faultsBlurb': '自分が報告した内容のすべてです。未対応・対応済みのいずれも、'
            + '対応内容を報告のとなりに表示します。',
        'mine.faultsEmpty': '条件に一致する自分の報告はありません。',
        'mine.faultRange': '自分の報告 {total} 件中 {from}–{to} 件を表示しています。',
        'mine.sharedHeading': '共有された予約',
        'mine.sharedBlurb': '他の人が申し込み、自分を追加した予約です。予約の終了までプリンタを'
            + '操作できます。予約そのものは申込者のものです。',

        // --- one booking, in full ----------------------------------
        'record.who': '予約者',
        'record.job': 'ジョブ',
        'record.machine': '機体での記録',
        'record.actions': '操作',
        'record.runningNow': '進行中',
        'record.openPrinter': 'このプリンタを開く',
        'record.timesHeading': '予約時間',
        'record.startLabel': '開始',
        'record.endLabel': '終了',
        'record.timesSave': '保存',
        'record.timesSaved': '予約時間を変更しました。',
        'record.timesIncomplete': '開始と終了の両方を入力してください。',
        'record.timesLocked': 'この予約は {time} に終了しているため、'
            + '時間は変更できません。変更するには「承認」に戻してください。'
            + '残り時間はプリンタに返され、他の予約との重複が確認されます。',
        'record.voidAsk': 'この予約を取り消しますか？\n\n{printer}／{who}、{when}。'
            + '記録には「取消」として残り、プリンタは再び予約できるようになります。',
        'record.delete': '記録から削除',
        'record.deleteAsk': 'この予約を記録から削除しますか？\n\n'
            + '{printer}／{who}、{when}。行は完全に削除されます'
            + '（削除した内容は監査ログに残ります）。'
            + '「取消」なら予約は記録に残したままプリンタを解放できます。',
        'record.deleteRunning': 'この予約は現在進行中です。削除すると {printer} を使用中の'
            + '人から操作権が失われます。印刷は停止されず、電源も切れません。'
            + 'それが目的でなければ「取消」を使ってください。',
        'record.deleted': '予約を削除しました。',
        'record.noFile': 'この予約にファイルはありません。',
        'record.noPurpose': '利用目的の記録はありません（項目の追加前の予約です）。',
        'record.notStarted': '機体での利用開始は記録されていません。',
        'record.notCompleted': '結果は記録されていません。',
        'record.reportOwed': 'システムが終了させた予約で、利用終了の報告はまだありません'
            + '（予約者は今からでも登録できます）。',
        'record.completedAt': '{when} 報告',
        'record.extensionAsk': '{from} から {to} への延長を申請しています。',
        'record.addMember': '他の人と共有する',
        'record.slotLength': '{human} の枠',
        'record.created': '{when} 申請',
        'record.approvedAt': '{when} 承認',
        'record.deniedAt': '{when} 却下',
        'record.person': '氏名',
        'record.statusLabel': '状態',
        'record.slotLabel': '枠',
        'record.estimateLabel': 'スライサー推定',

        'status.pending': '承認待ち',
        'status.approved': '承認済み',
        'status.denied': '却下',
        'status.voided': '取消',
        'status.cancelled': '本人取消',
        'status.released': '自動解放（未使用）',
        'status.completed': '利用終了',
        'status.outOfTime': '時間切れ',
        'action.approve': '承認',
        'action.deny': '却下',
        'action.void': '取消',
        'action.grant': '延長を承認',
        'action.refuse': '延長を却下',
        'admin.extensionAsk': '{from} ではなく {to} までを申請中',
        'admin.extensionBadge': '延長',

        // --- the file-upload switch --------------------------------
        // --- 設定: 管理者 ---
        'people.known': '{name}',
        'people.neverSeen': 'このアドレスの方はまだサインインしていません。問題ありません。'
            + '初回サインイン時に自動で紐付きます。',

        'admins.heading': '管理者',
        'admins.blurb': '予約の承認、全プリンタの操作、台帳の閲覧、そしてこのページを'
            + '利用できる人です。それ以外の利用者は、機器の閲覧と予約申請のみ行えます。'
            + 'サインインに使うメールアドレスで登録します。',
        'admins.add': '追加',
        'admins.addPlaceholder': 'someone@kuas.ac.jp',
        'admins.remove': 'この管理者を削除',
        'admins.removeAria': '{email} を管理者から削除',
        'admins.you': 'あなた',
        'admins.noName': '氏名なし',
        'admins.seen': '{name} · 最終サインイン {date}',
        'admins.neverSeen': 'このサイトではまだ確認されていません。サインインした時点で'
            + '管理者になります。',
'admins.already': '{email} はすでに管理者です。',
        'admins.added': '{email} を追加しました。',
        'admins.removed': '{email} を削除しました。',
        'admins.confirmRemove': '{email} を管理者から削除しますか？',
        'admins.confirmRemoveSelf': 'これはあなた自身です。削除するとこのページを'
            + 'すぐに使えなくなり、戻すには他の管理者の操作が必要です。続けますか？',
        'admins.saveFailed': '管理者一覧を保存できませんでした。',

        // --- 設定: 予約ルール ---
        'rules.heading': '予約ルール',
        'rules.blurb': '機器の利用申請をどう承認するか、そして機器をどれだけの時間'
            + '確保するかの設定です。',
        'rules.autoApprove': '予約を自動的に承認する',
        'rules.autoApproveOn': 'オン。承認済みの予約と重ならなければ、申請した時点で'
            + '枠が確定します。これをオンにする前の申請は、引き続き承認待ち一覧に'
            + '残ります。',
        'rules.autoApproveOff': 'オフ。すべての予約は承認待ち一覧に入り、管理者の'
            + '承認を待ちます。',
        'rules.customDuration': '利用者が予約時間を指定できるようにする',
        'rules.customDurationOn': 'オン。スライサーの見積りが初期値として入り、変更も'
            + 'できます。実際にはもっと時間がかかると分かっている人が、見積りに'
            + '縛られません。',
        'rules.customDurationOff': 'オフ。予約時間は常に印刷の見積り＋config.toml の'
            + '余裕時間になり、指定できるのは開始時刻だけになります。',
        'rules.saved': '予約ルールを保存しました。',
        'rules.saveFailed': '予約ルールを保存できませんでした。',

        // --- 設定: メール通知 ---
        'notify.heading': 'AWS メール通知',
        'notify.blurb': '予約に関する連絡をメールで送信するかどうかの設定です。'
            + '承認・却下、延長申請の結果、予約の共有、未使用による予約の解放、'
            + '機器の不具合報告が対象です。すべてのメールは日本語と英語の'
            + '両方で送信されます。',
        'notify.checkbox': 'AWS メール通知を送信する',
        'notify.on': 'オン。予約に変化があった際に利用者へ通知します。',
        'notify.off': 'オフ。何も送信されず、オフの間は送信待ちにも入りません。'
            + 'そのため、再びオンにしても未送信分がまとめて届くことはありません。',
        'notify.mailtoFallback': 'オフの間は、学生が {address} 宛の文面入力済みメールを'
            + 'Outlook on the web で開くボタンを押した時点で予約が作成されます。'
            + 'サイトで確認できるのはボタンを押したことだけで、実際に送信したかは分かりません。'
            + 'メール内のリンクから、この画面の該当予約を開けます。',
        'notify.sender': '送信元: {sender}',
        'notify.notConfigured': 'メール通知はオンですが、config.toml の送信用認証情報が'
            + '未設定です。設定するまでメールは配信されません。',
        'notify.queued': '送信待ち {count} 件。',
        'notify.failed': '配信できなかったメールが {count} 件あります。'
            + '理由はサーバのログを確認してください。',
        'notify.saveFailed': 'この設定を保存できませんでした。',

        // --- 設定: アップロード済みファイル ---
        'allFiles.heading': 'アップロード済みファイル',
        'allFiles.blurb': 'サーバ上のすべてのファイルです（アップロードした利用者を'
            + '問わず表示します）。ここで削除すると、次回の整理時にプリンタの'
            + 'SD カードからも削除されます。',
        'allFiles.show': 'アップロード済みファイルを表示',
        'allFiles.hide': 'ファイル一覧を隠す',
        'allFiles.none': 'アップロードされたファイルはありません。',
        'allFiles.total': '{count} 件 · {mb} MB · 最終印刷から {days} 日後に削除',
        'allFiles.uploaded': '{date} アップロード',
        'allFiles.delete': 'このファイルを削除',
        'allFiles.deleteAria': '{name} を削除',
        'allFiles.confirmDelete': '{name} を削除しますか？{owner} のファイルです。'
            + 'この操作は取り消せません。',
        'allFiles.deleted': '{name} を削除しました。',
        'allFiles.deleteFailed': 'ファイルを削除できませんでした。',

        'filesAdmin.heading': 'プリンタへのファイル送信',
        'filesAdmin.body': 'オンにすると、有効な予約を持つ学生がスライス済みの '
            + '<code>.3mf</code> をアップロードし、自分のプリンタで開始できます。ファイルは'
            + 'アップロードした人の名前とともにサーバに保管され、<code>config.toml</code> の'
            + '保存期間を過ぎると削除されます。オフにすると、アップロードと印刷の'
            + 'エンドポイントはすべて拒否し、プリンタ操作からこの項目も消えます。',
        'filesAdmin.checkbox': 'ファイルのアップロードと印刷を許可する',
        'filesAdmin.readFailed': '現在の設定を読み取れませんでした。',
        'filesAdmin.off': 'オフ。アップロードと印刷は拒否されます。既存のファイルは保存期間が'
            + '過ぎるまでサーバに残ります。',
        'filesAdmin.on': 'オン。1 ファイル {max} MB まで、1 人あたり {quota} MB まで、'
            + '最終印刷から {days} 日後に削除されます。',
        'filesAdmin.saveFailed': '保存できませんでした。',
        'filesAdmin.turnedOn': 'ファイルのアップロードをオンにしました。',
        'filesAdmin.turnedOff': 'ファイルのアップロードをオフにしました。',

        // --- fleet layout editor -----------------------------------
        'editor.heading': 'プリンタ',
        'editor.body': 'プリンタの追加・削除・編集ができます。保存すると <code>config.toml</code> の '
            + '<code>[[printers]]</code> を書き換え、スマートプラグを対応する機体に結び付け、'
            + 'アドレスや認証情報が変わった機体を再接続します &mdash; 再起動も手作業の編集も'
            + '不要です。',
        'editor.add': 'プリンタを追加',
        'editor.revert': '元に戻す',
        'editor.save': '保存',
        'editor.detailsHeading': '詳細',
        'editor.colId': 'ID',
        'editor.colLabel': '表示名',
        'editor.colModel': '機種',
        'editor.colIp': 'IP アドレス',
        'editor.colSerial': 'シリアル',
        'editor.colAccessCode': 'アクセスコード',
        'editor.colPlug': 'プラグ',
        'editor.plugUnlinked': "（なし）",
        'editor.plugNone': 'プラグ未設定',
        'editor.plugHint': 'プラグ列は、その機器の主電源を切り替えるスマートプラグを示します。'
            + '電源トグルが表示される場所であり、電源オフのインタロックが参照する設定でも'
            + 'あります。1 つのプラグが給電できる機器は 1 台です。2 台を入れ替えるときは'
            + '両方の行を変更してから 1 回保存してください。プラグ自体の追加は '
            + '<code>config.toml</code> で行います。',
        'editor.codeHint': 'シリアルとアクセスコードはプリンタの画面で確認できます: '
            + '設定 &rarr; ネットワーク &rarr; LAN Only モード。保存後のアクセスコードは'
            + '表示されません &mdash; そのままにするなら空欄、変更するなら新しい値を'
            + '入力してください。',

        'editor.loadFailed': 'プリンタ設定を読み込めませんでした。',
        'editor.noPrinters': 'プリンタが未設定です。',
        'editor.restingOne': 'プリンタ 1 台を設定済み。未保存の変更はありません。',
        'editor.restingMany': 'プリンタ {count} 台を設定済み。未保存の変更はありません。',
        'editor.emptyTable': 'プリンタが未設定です。「プリンタを追加」で作成してください。',
        'editor.dirty': '未保存の変更があります。',
        'editor.placeholderSerial': 'シリアル番号',
        'editor.modelFromSerial': 'シリアルから判定',
        'editor.placeholderNewCode': '新しいアクセスコード',
        'editor.placeholderUnchanged': '••••••••（変更なし）',
        'editor.placeholderRequired': '必須',
        'editor.remove': '削除',
        'editor.removeTitle': '{id} を構成から削除',
        'editor.removeConfirm': '{id} を構成から削除しますか？\n\n'
            + 'テレメトリが停止し、予約もできなくなります。'
            + '既存の予約は台帳に残ります。',
        'editor.added': '{id} を追加しました。IP・シリアル・アクセスコードを入力して保存して'
            + 'ください。',
        'editor.reverted': '保存済みの設定に戻しました。',
        'editor.needId': 'すべてのプリンタに id が必要です。',
        'editor.needIp': '{id}: IP アドレスは必須です。',
        'editor.needSerial': '{id}: シリアル番号は必須です。',
        'editor.needCode': '{id}: アクセスコードは必須です。',
        'editor.saved': '保存しました。config.toml を更新し、プリンタを再接続しました。',

        // --- what a booking is for (requirements 1.1) ---------------
        'reserve.purpose': '利用目的',
        'reserve.onBehalf': '予約者',
        'reserve.onBehalfBlurb': '空欄のままなら自分名義で予約します。他の人のために取る場合は'
            + 'その人のアドレスを入力してください。',
        'reserve.onBehalfPlaceholder': '自分のアドレス',
        'reserve.onBehalfBad': 'メールアドレスではありません。サインインに使うアドレスを'
            + '入力してください（例: someone@kuas.ac.jp）。',
        'reserve.purposePlaceholder': 'Keystone 26KXX、個人制作 など',
        'reserve.purposeRequired': '利用目的を入力してください。',
        'reserve.material': '材料',
        'reserve.pickMaterial': '材料を選択…',
        'reserve.materialRequired': '印刷に使う材料を選択してください。',
        'reserve.materialFromPlate': 'スライサーによると、このプレートは {material} です。',
        'reserve.filamentSource': 'フィラメント',
        'reserve.pickFilamentSource': 'どちらのフィラメント？',
        'reserve.filamentOwn': '持参フィラメント',
        'reserve.filamentUniversity': '大学のフィラメント',
        'reserve.filamentSourceRequired': 'この印刷に使うフィラメントが持参のものか、'
            + '大学のものかを選択してください。',
        'reserve.forWhat': '目的：{purpose}',
        'reserve.tooShortBlocked': '予約時間が印刷時間（{human}）より短くなっています。'
            + '「印刷時間に合わせる」を押すか、長めに予約してください。',
        'reserve.outOfService': 'このプリンタは使用停止中のため予約できません。',
        'reserve.faultBadge': '不具合を報告中',
        'reserve.faultBlocked': 'このプリンタは不具合を報告しているため、対処されるまで'
            + '予約できません。',
        'reserve.faultAdmin': 'このプリンタは不具合を報告しています。管理者は予約できます。',
        'reserve.faultConfirm': '{printer} が不具合を報告しています:\n\n{detail}\n\n'
            + 'それでも予約しますか？不具合が対処されるまで、他の利用者はこのプリンタを'
            + '予約できません。',

        // --- starting a slot at the machine (1.2) -------------------
        'checkin.action': 'プリンタの前にいます',
        'checkin.title': 'この機体の利用開始を記録します',
        'checkin.done': '利用開始を記録しました。',
        'checkin.already': '{time} に利用開始済みです。',
        'checkin.failed': '利用開始を記録できませんでした：{reason}',
        'checkin.startedAt': '利用開始 {time}',
        'checkin.powerOnTitle': '{printer} の電源を入れて利用を開始しますか？',
        'checkin.powerOnBody': '{printer} の前にいることを記録し、電源を入れます。'
            + '通電すると機体は原点復帰（ホーミング）を行い、ツールヘッドがベッド上を移動し、'
            + 'Z プローブが降下します。',
        'checkin.powerOnAction': '電源を入れて開始',
        'checkin.donePowered': '利用開始を記録し、{printer} の電源を入れています。',
        'checkin.powerFailed': '利用開始は記録しましたが、{printer} の電源を入れられませんでした：'
            + '{reason} プラグ本体のボタンを使用してください。',

        // --- closing a slot out (1.3) -------------------------------
        'complete.action': '利用終了を登録',
        'complete.windowClosed': 'この報告は登録から1日以上経過しているため、変更できません。',
        'complete.owed': 'この予約はシステムにより自動的に終了し、利用終了の報告が'
            + 'まだ登録されていません。結果を登録してください。'
            + '登録されるまで受付は閉じません。',
        'complete.owedStopped': '印刷中に予約時間が終了したため、印刷を停止し機器の電源を'
            + '切りました。利用終了の報告がまだ登録されていません。結果を登録してください。'
            + '登録されるまで受付は閉じません。',
        'complete.heading': '結果を登録',
        'complete.outcome': '結果',
        'complete.success': '成功',
        'complete.failed': '失敗',
        'complete.partial': '一部成功（問題ありだが使用可）',
        'complete.grams': '使用フィラメント量',
        'complete.gramsUnit': 'g',
        'complete.gramsHint': 'おおよそで構いません。スライサーの推定重量が目安になります。',
        'complete.notes': 'コメント',
        'complete.notesPlaceholder': '次にこの機体を使う人に伝えたいこと。',
        'complete.photo': '成果物の写真',
        'complete.photoHint': '任意。{mb} MB まで。',
        'complete.submit': '登録する',
        'complete.saved': '登録しました。',
        'complete.saveFailed': '登録できませんでした：{reason}',
        'complete.needCheckin': 'まず「プリンタの前にいます」を押してください。'
            + '利用終了は、利用開始を記録した予約にのみ登録できます。',
        'complete.powerOffTitle': '利用を終了し、{printer} の電源を切りますか？',
        'complete.finishTitle': '{printer} の利用を終了しますか？',
        'complete.finishBody': '造形の結果を記録し、予約を終了します。',
        'complete.finishStops': '{printer} は現在印刷中です。利用を終了すると印刷も停止します。'
            + '再開はできず、プレート上の造形物は失われます。',
        'complete.finishPowerNow': '{printer} への電源供給を今すぐ遮断します。',
        'complete.finishPowerLater': 'その後、{printer} は冷却が終わりしだい'
            + '自動で電源が切れます。',
        'complete.finishPowerHeld': '{printer} が応答していないため、応答が戻ってから'
            + '電源を切ります。プリンタ本体の電源スイッチは常に ON のままにし、'
            + '電源はこのサイトから切ってください。本体のスイッチで切る必要はありません。',
        'complete.powerOffTidy': '造形物をプレートから取り外し、'
            + '機器まわりを片付けてからお戻りください。',
        'complete.powerOffAction': '終了して電源を切る',
        'complete.finishAction': '利用を終了',
        'complete.savedPowered': '登録しました。{printer} の電源を切っています。'
            + 'プレートを空にし、片付けをお願いします。',
        'complete.savedPoweringOff': '登録しました。{printer} は冷却が終わりしだい'
            + '自動で電源が切れます。プレートを空にし、片付けをお願いします。',
        'complete.stoppedPrint': '{printer} の印刷を停止しました。',
        'release.in': '機器が使われない場合、あと {time} で自動解放されます',
        'release.seconds': '{seconds} 秒',
        'release.reset': 'リセット',
        'release.resetTitle': 'カウントダウンを最初に戻します（利用中の場合）',
        'release.resetDone': 'カウントダウンをリセットしました。予約はそのまま有効です。',
        'release.resetFailed': 'カウントダウンをリセットできませんでした：{reason}',
        'complete.needOutcome': '結果を選択してください。',
        'complete.badGrams': '使用量はグラム数で入力してください（例：42.5）。',
        'complete.recorded': '報告：{outcome}',
        'complete.usedGrams': '{grams} g 使用',
        'complete.viewPhoto': '写真',
        'complete.update': '報告を更新',
        'complete.notReported': '結果は未登録です',

        // --- fault reports (1.4) ------------------------------------
        'incident.report': '不具合を報告',
        'incident.heading': '{printer} の不具合を報告',
        'incident.blurb': '管理者に通知されます。管理者はジョブの停止、機体の使用停止、'
            + '影響を受けた予約の延長を行えます。報告に予約は必要ありません。',
        'incident.kind': '発生した事象',
        'incident.kind.print_failure': '印刷が失敗した',
        'incident.kind.filament_runout': 'フィラメントが切れた',
        'incident.kind.printer_error': 'プリンタがエラーを表示した',
        'incident.kind.other': 'その他',
        'incident.note': '詳細',
        'incident.notePlaceholder': '見た状況と、すでに試したことがあれば記入してください。',
        'incident.submit': '管理者へ送信',
        'incident.sent': '報告しました。管理者が確認できます。下の「あなたの不具合報告」に表示されます。',
        'incident.sendFailed': '報告を送信できませんでした：{reason}',
        'incident.needNote': '何が起きたかを記入してください。',
        'incident.dialogHeading': '不具合を報告',
        'incident.needPrinter': 'どの機体についてかを選んでください。',
        'incident.queueEmpty': '報告はありません。',
        'incident.openBadge': '未対応',
        'incident.closedBadge': '対応済み',
        'incident.reportedBy': '{who}／{when}',
        'incident.delete': '記録から削除',
        'incident.deleteAsk': 'この不具合報告を記録から削除しますか？\n\n'
            + '{printer}／{who}、{when}。行は完全に削除されます'
            + '（削除した内容は監査ログに残ります）。'
            + '「対応済みにする」なら報告は記録に残り、'
            + '報告した人に対応内容が伝わります。',
        'incident.deleted': '不具合報告を削除しました。',
        'incident.resolvePlaceholder': '対応内容',
        'incident.resolve': '対応済みにする',
        'incident.resolved': '報告を閉じました。',
        'incident.resolveFailed': '報告を閉じられませんでした：{reason}',
        'incident.needResolution': '対応内容を入力してください。',
        'incident.closedBy': '{when} 対応済み：{resolution}',
        'incident.openCount': '未対応 {count} 件',
        'incident.mine': 'あなたの不具合報告',
        'incident.mineBlurb': 'あなたが報告した内容と、その対応結果です。',
        'incident.mineEmpty': '最近の報告はありません。これまでの報告はすべて上の'
            + '不具合報告タブにあります。',
        'incident.reportedOn': '{when} に報告',
        'incident.awaiting': '管理者の対応待ちです。対応が完了すると、ここに対応内容が'
            + '表示されます。',
        'incident.resolvedHeading': '対応内容：',
        'incident.resolvedByWhen': '{who} が {when} に対応済みにしました',
        'incident.resolvedWhen': '{when} に対応済み',
        'incident.closedByWho': '{when} に {who} が対応済み：{resolution}',

        'bulk.open': '一括予約',
        'bulk.heading': '複数の機体・複数の日をまとめて予約',
        'bulk.printers': '機体',
        'bulk.selectAll': '全選択／全解除',
        'bulk.dates': '日付',
        'bulk.toDate': '〜',
        'bulk.weekdaysBlurb': '予約する曜日を選択してください。すべて未選択の場合は、期間内の'
            + 'すべての日が対象になります。',
        'bulk.timeOfDay': '毎日の開始時刻',
        'bulk.forLength': '確保時間',
        'bulk.purposePlaceholder': 'Keystone 26KXX、公開実習、メンテナンス など',
        'bulk.onBehalf': '予約者',
        'bulk.onBehalfBlurb': '空欄のままなら自分名義で予約します。相手がまだサインインして'
            + 'いなくても構いません。まとめて1通のメールで通知します。',
        'bulk.allOrNothing': 'すべて取れる場合のみ予約する',
        'bulk.allOrNothingBlurb': 'オフの場合、空いている枠だけを予約し、取れなかった枠は理由と'
            + 'ともに一覧表示します。オンの場合、1枠でも取れなければ何も予約しません。',
        'bulk.summary': "{count} 件の予約（機体 {printers} 台 × {days} 日）。",
        'bulk.summaryEmpty': '機体と日付をそれぞれ1つ以上選択してください。',
        'bulk.summaryTooMany': '{count} 件になります。一度に作成できるのは {max} 件までです。',
        'bulk.submit': '予約する',
        'bulk.done': '{count} 件の予約を作成しました。',
        'bulk.doneFor': '{who} の名義で {count} 件の予約を作成しました。',
        'bulk.createdHeading': '作成した予約',
        'bulk.skippedHeading': '作成できなかった枠',
        'bulk.skippedBlurb': '以下の枠は作成していません。それ以外はすべて作成済みです。',
        'bulk.skippedBadge': '対象外',
        'bulk.failed': '予約を作成できませんでした：{reason}',
        'bulk.again': 'もう一度一括予約',

        // --- machines out of service (1.4) --------------------------
        'maint.badge': '使用停止中',
        'maint.heading': 'メンテナンス',
        'maint.take': '使用停止にする',
        'maint.return': '使用を再開する',
        'maint.reasonPlaceholder': '使用停止の理由',
        'maint.needReason': '使用停止の理由を入力してください。予約しようとした人全員に'
            + '表示されます。',
        'maint.taken': '{printer} を使用停止にしました。',
        'maint.returned': '{printer} の使用を再開しました。',
        'maint.failed': '変更できませんでした：{reason}',
        'maint.controlsBlocked': 'このプリンタは使用停止中です。復帰するまで操作は管理者のみ'
            + '行えます。',
        'maint.blurb': '使用停止中の機体は予約できず、管理者以外は操作できません。'
            + 'すでに入っている予約はそのまま残ります。',
        'maint.selectPrinter': '上のカレンダーで機体を選ぶと、使用停止の切り替えと'
            + 'チェックイン用ラベルの印刷ができます。',

        // --- smart plugs: mains power to the printers ---------------
        'plugs.mains': '主電源',
        'plugs.on': 'オン',
        'plugs.off': 'オフ',
        'plugs.onWatts': 'オン · {watts} W',
        'plugs.offline': 'オフライン',
        'plugs.switching': '切り替え中…',
        'plugs.unknown': '不明',
        'plugs.drawing': '消費電力 {watts} W。',
        'plugs.unreachable': 'プラグが応答しないため、ここからは操作できません。',
        'plugs.unreachableWhy': 'プラグが応答しません: {why}',
        'plugs.toggleTitle': "主電源は現在{state}です。クリックで{next}にします",
        'plugs.blockPrinting': '{printer} は印刷中です。印刷を停止し、冷めてから主電源を'
            + '切ってください。',
        'plugs.blockTransferring': '{printer} にファイルを送信中です。いま電源を切ると、'
            + 'SD カードに書きかけのファイルが残ります。',
        'plugs.blockHot': '{printer} のノズルはまだ {nozzle} °C です。電源を切ると'
            + 'ホットエンドのファンが止まり、ヒートブレーク内のフィラメントが焼き付きます。'
            + '{safe} °C 未満になるまで待ってください。',
        'plugs.onAction': '電源を入れる',
        'plugs.offAction': '電源を切る',
        'plugs.onTitle': '{printer} の電源を入れますか？',
        'plugs.onBody': '{printer} は通電すると原点復帰（ホーミング）を行い、'
            + 'ヘッドがベッド上を移動し、プローブが降ります。',
        'plugs.onWarning': 'プレート上に残っているもの（造形物・スクレーパー・パージ屑など）'
            + 'にはぶつかります。',
        'plugs.onAck': 'プレートに何も残っていないことを確認しました。',
        'plugs.offTitle': '{printer} の電源を切りますか？',
        'plugs.offBody': '{printer} への電源供給を遮断します。よろしいですか？',
        'plugs.offUncheckedTitle': '確認せずに {printer} の電源を切りますか？',
        'plugs.offUncheckedBody': '{printer} が未接続のため、印刷中かどうか、ノズルがまだ'
            + '高温かどうかをこのサイトからは判断できません。',
        'plugs.offUncheckedWarning': '高温のホットエンドで電源を切るとファンが止まり、'
            + 'ヒートブレーク内のフィラメントが焼き付いて、除去には穴あけが必要になります。'
            + '印刷中に切れば造形物も失われます。',
        'plugs.offUncheckedAck': '{printer} を自分で確認しました。印刷しておらず、'
            + 'ノズルも低温です。',
        'plugs.switchedOn': '{name} をオンにしました。',
        'plugs.switchedOff': '{name} をオフにしました。',

        // --- the booking rules an administrator sets ----------------
        'rules.leeway': '印刷時間に上乗せする余裕時間',
        'rules.leewayNote': 'スライス済みファイルから提案される予約時間は、スライサーの推定'
            + '時間にこの分数を足したものです。割合ではなく固定の分数で、20 分の印刷でも '
            + '8 時間の印刷でも同じだけ加算されます。余裕時間が必要な理由（移動、前のプレート'
            + 'の片付け、フィラメント交換）は印刷時間に比例しないためです。',
        'rules.leewayUnit': '分',
        'rules.idleUnused': '未使用の予約を解放する',
        'rules.idleUnusedNote': 'チェックインのない枠が対象です。機器の電源は入っていないため、'
            + '停止も電源断も行わず、枠を「解放」として予定に戻すだけです。',
        'rules.idleUnusedOff': "無効。来場がなくても枠の終わりまで残ります。",
        'rules.idleUnusedOn': "有効。アイドル {minutes} 分で解放します。",
        'rules.idleAttended': 'チェックイン後のアイドル予約を終了する',
        'rules.idleAttendedNote': 'チェックイン後に使われなくなった枠が対象です。'
            + '利用中であることが分かる操作があればタイマーはリセットされるため、'
            + '実際に対象となるのはチェックインしたまま帰った場合です。'
            + 'その枠は使用済みとして「完了」で終了し、利用終了の報告は未登録のまま残ります。'
            + '機器は冷却後に自動で電源が切れます。',
        'rules.idleAttendedOff': "無効。いったんチェックインすれば、アイドルでも枠は終了まで本人のものです。",
        'rules.idleAttendedOn': "有効。アイドル {minutes} 分で終了します。",
        'rules.materials': '選択できる材料',
        'rules.materialsNote': '予約フォームはこの一覧を提示します。',
        'rules.materialPlaceholder': 'PLA-CF',
        'rules.materialAdd': '追加',
        'rules.materialRemove': '{material} を削除',
    },
};

// The reader's choice wins; failing that, a browser set to Japanese
// gets Japanese. Everything else gets English.
function initialLanguage() {
    let stored = null;
    try {
        stored = localStorage.getItem(LANG_KEY);
    } catch (err) {
        // Private mode with storage blocked. Not worth failing over.
    }
    if (LANGUAGES.includes(stored)) return stored;

    const preferred = (navigator.languages || [navigator.language || 'en']);
    return preferred.some((l) => String(l).toLowerCase().startsWith('ja')) ? 'ja' : 'en';
}

let language = initialLanguage();

function currentLanguage() {
    return language;
}

// Missing keys fall through to English rather than showing the key, so
// a half-finished translation degrades into a readable page.
function t(key, vars = null) {
    const table = STRINGS[language] || STRINGS.en;
    let text = table[key];
    if (text === undefined) text = STRINGS.en[key];
    if (text === undefined) {
        console.warn(`i18n: no string for "${key}"`);
        return key;
    }
    if (!vars) return text;
    return text.replace(/\{(\w+)\}/g, (match, name) =>
        (name in vars ? String(vars[name]) : match));
}

// Dates and times are formatted for the chosen language rather than for
// the browser's, so a Japanese page does not print "Aug 22" in the
// middle of a Japanese sentence. Everything else about a date — the
// reader's time zone above all — still comes from the browser.
function locale() {
    return language === 'ja' ? 'ja-JP' : 'en-GB';
}

// Is there a string for this key at all? The status and stage tables
// are keyed by numbers the printer sends, and a firmware update can send
// one nobody has written a translation for — the caller then falls back
// to whatever the server called it.
function hasString(key) {
    return key in STRINGS.en || key in (STRINGS[language] || {});
}

// Bambu's own error pages are translated, so a Japanese reader should
// land on the Japanese one.
function localiseBambuUrl(url) {
    if (!url) return url;
    return url.replace(/([?&]lang=)[a-z-]+/i, `$1${language}`);
}

// --- static markup ----------------------------------------------------
//
// `data-i18n-html` is for the handful of paragraphs that carry <code>
// and <strong>. Those strings are constants in this file, never
// anything a user typed, so the parser is not being handed input.

function applyStaticI18n(root = document) {
    for (const node of root.querySelectorAll('[data-i18n]')) {
        node.textContent = t(node.dataset.i18n);
    }
    for (const node of root.querySelectorAll('[data-i18n-html]')) {
        node.innerHTML = t(node.dataset.i18nHtml);
    }
    for (const node of root.querySelectorAll('[data-i18n-placeholder]')) {
        node.placeholder = t(node.dataset.i18nPlaceholder);
    }
    for (const node of root.querySelectorAll('[data-i18n-title]')) {
        node.title = t(node.dataset.i18nTitle);
    }
    for (const node of root.querySelectorAll('[data-i18n-aria-label]')) {
        node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
    }
    const title = document.querySelector('title[data-i18n-title-key]');
    if (title) document.title = t(title.dataset.i18nTitleKey);

    document.documentElement.lang = language;
}

// Switching redraws rather than reloads: a camera stream stays up, an
// upload in flight is not cancelled, and a half-filled booking form
// keeps what was typed into it.
function setLanguage(next) {
    if (!LANGUAGES.includes(next) || next === language) return;
    language = next;
    try {
        localStorage.setItem(LANG_KEY, next);
    } catch (err) {
        // See initialLanguage(). The choice just will not persist.
    }
    applyStaticI18n();
    renderLanguageToggle();
    document.dispatchEvent(new CustomEvent('languageChanged', { detail: next }));
}

// One button, in the header of both pages, showing the language it
// switches *to* — the usual convention, and the one that stays
// readable to somebody who cannot read the current language.
function renderLanguageToggle() {
    const slot = document.getElementById('lang-toggle');
    if (!slot) return;

    // Built without the el() helper from shared.js: this file is loaded
    // first and must not depend on the ones after it.
    const other = language === 'ja' ? 'en' : 'ja';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lang-btn';
    button.textContent = t('lang.label');
    button.title = t('lang.title');
    button.setAttribute('aria-label', t('lang.title'));
    button.addEventListener('click', () => setLanguage(other));
    slot.replaceChildren(button);
}

document.addEventListener('DOMContentLoaded', () => {
    applyStaticI18n();
    renderLanguageToggle();
});
