// ==========================================
// Compare-periods screen: one measurement (one phase or the total) at one
// meter, in several days, weeks, months or custom windows drawn on top of each
// other. The x axis is the time since the start of each period, so e.g. 08:00
// of every day lines up.
// Loaded last; uses helpers of dashboard.js and compare.js.
// ==========================================


// ==========================================
// State
// ==========================================

let periodsChart = null;
let periodDays = [];                      // days with data of the selected meter and measurement
let periodFirst = null;                   // first and newest timestamp with data
let periodLatest = null;
let periodResults = [];                   // per period: {period, key, start, end, unit, stats, data}
let periodStep = 60;
let periodAxis = { aligned: true, reference: 0, span: 0 };   // x-axis labels of custom windows

const MAX_PERIODS = 6;
const PERIODS_STORAGE_KEY = "periods";
const PERIOD_LENGTHS = ["day", "week", "month", "custom"];

const periodsState = loadPeriodsState();

const periodsStatus = document.getElementById("periodsStatus");
const periodsResetZoomButton = document.getElementById("periodsResetZoom");


// Each period: {start: "YYYY-MM-DD" (first day), slot: colour slot 1..6}, or for
// custom windows {start, end: Unix seconds (end excluded), slot}.
// The slot stays with the period, so removing one does not repaint the others.
function loadPeriodsState() {
    let saved = {};

    try { saved = JSON.parse(localStorage.getItem(PERIODS_STORAGE_KEY)) || {}; } catch (error) { /* none */ }

    const length = PERIOD_LENGTHS.includes(saved.length) ? saved.length : "day";
    const valid = length === "custom"
        ? p => p && Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start
        : p => p && /^\d{4}-\d{2}-\d{2}$/.test(p.start);

    return {
        meter: saved.meter || null,
        measurementId: saved.measurementId || "active_power",
        seriesKey: saved.seriesKey || "Total",
        length,
        periods: Array.isArray(saved.periods) ? saved.periods.filter(valid) : [],
        preset: typeof saved.preset === "string" ? saved.preset : null
    };
}


function isCustomLength() {
    return periodsState.length === "custom";
}


function savePeriodsState() {
    try { localStorage.setItem(PERIODS_STORAGE_KEY, JSON.stringify(periodsState)); } catch (error) { /* private mode */ }
}


// ==========================================
// Periods
// ==========================================

// First and last day of the period (week: Monday to Sunday, month: calendar month)
function periodBounds(startKey, length = periodsState.length) {
    return rangeAround(length, startKey);
}


function snapToPeriod(key) {
    return periodBounds(key).from;
}


// Time span of a period: start and end (Unix seconds, end excluded), its first
// and last day, and the query for /api/series
function periodRange(period, length = periodsState.length) {
    if (length === "custom") {
        return {
            start: period.start,
            end: period.end,
            from: timestampToKey(period.start),
            to: timestampToKey(period.end - 1),
            query: `start=${period.start}&end=${period.end}`
        };
    }

    const { from, to } = periodBounds(period.start, length);

    return {
        start: dayStart(from),
        end: dayStart(addDays(to, 1)),
        from,
        to,
        query: `from=${from}&to=${to}`
    };
}


// The same wall-clock time `days` days earlier or later (daylight saving safe)
function shiftTimestampDays(timestamp, days) {
    const [date, time] = timestampToInput(timestamp).split("T");
    return inputToTimestamp(`${addDays(date, days)}T${time}`);
}


function shiftWindow(window, days) {
    return { start: shiftTimestampDays(window.start, days), end: shiftTimestampDays(window.end, days) };
}


// Custom window of the last `hours` hours up to the newest value
function latestWindow(hours) {
    if (periodLatest === null) return null;
    const end = periodLatest + 60;
    return { start: end - hours * 3600, end };
}


// The window before `window`: the same hours one day earlier for windows of up
// to a day, else the window directly before it
function previousWindow(window) {
    const length = window.end - window.start;
    return length <= 86400
        ? shiftWindow(window, -1)
        : { start: window.start - length, end: window.end - length };
}


// The period before the one that starts at `startKey`
function previousPeriod(startKey) {
    return snapToPeriod(addDays(startKey, -1));
}


function freeSlot() {
    const used = new Set(periodsState.periods.map(p => p.slot));
    for (let slot = 1; slot <= MAX_PERIODS; slot++) {
        if (!used.has(slot)) return slot;
    }
    return MAX_PERIODS;
}


// Identifies the data of a period: its length and first day, or its window
function periodKey(period) {
    return isCustomLength()
        ? `custom|${period.start}|${period.end}`
        : `${periodsState.length}|${period.start}`;
}


function periodColor(period) {
    return cssVariable(`--meter-${period.slot}`);
}


// New list of periods (first one = reference); duplicates are dropped
function setPeriods(periods) {
    const seen = new Set();
    periodsState.periods = periods
        .filter(p => p && !seen.has(periodKey(p)) && seen.add(periodKey(p)))
        .slice(0, MAX_PERIODS)
        .map((p, i) => ({ ...p, slot: i + 1 }));
}


function latestPeriodDay() {
    return periodDays[periodDays.length - 1] || null;
}


// Default periods of a length: the newest three (the same as the quick selection
// "last 3 days, weeks, months" or, for windows, "same time, 3 days")
function defaultPreset() {
    return isCustomLength() ? "custom-daily-3" : `${periodsState.length}-last-3`;
}


function defaultPeriods() {
    if (isCustomLength()) {
        const base = latestWindow(3);
        return base ? [base, previousWindow(base), previousWindow(previousWindow(base))] : [];
    }

    const latest = latestPeriodDay();
    if (!latest) return [];

    const first = snapToPeriod(latest);
    const second = previousPeriod(first);
    return [{ start: first }, { start: second }, { start: previousPeriod(second) }];
}


// ==========================================
// Quick selection
// ==========================================
// Days, weeks, months: the newest period and the ones before it, or (days) the
// same weekday of the weeks before. Custom windows: the first window repeated
// on the days or weeks before, or directly one after the other.

function presetsForLength() {
    const presets = {
        day: [["last", 2], ["last", 3], ["last", 5], ["weekday", 3], ["weekday", 5]],
        week: [["last", 2], ["last", 3], ["last", 5]],
        month: [["last", 2], ["last", 3], ["last", 6]],
        custom: [["daily", 2], ["daily", 3], ["daily", 5], ["weekly", 3], ["inRow", 3]]
    }[periodsState.length];

    return presets.map(([kind, n]) => ({ id: `${periodsState.length}-${kind}-${n}`, kind, n }));
}


function presetLabel(preset) {
    const key = preset.kind === "last" ? `periods.preset.last.${periodsState.length}` : `periods.preset.${preset.kind}`;
    return t(key, { n: preset.n });
}


function presetPeriods(preset, base) {
    const periods = [base];

    for (let i = 1; i < preset.n; i++) {
        const before = periods[i - 1];

        if (preset.kind === "last") periods.push({ start: previousPeriod(before.start) });
        else if (preset.kind === "weekday") periods.push({ start: addDays(base.start, -7 * i) });
        else if (preset.kind === "daily") periods.push(shiftWindow(base, -i));
        else if (preset.kind === "weekly") periods.push(shiftWindow(base, -7 * i));
        else {
            const length = base.end - base.start;
            periods.push({ start: base.start - i * length, end: base.end - i * length });
        }
    }

    return periods;
}


function applyPreset(preset) {
    let base;

    if (isCustomLength()) {
        // Repeats the first window (the reference)
        base = periodsState.periods[0] || latestWindow(3);
    } else {
        const latest = latestPeriodDay();
        base = latest ? { start: snapToPeriod(latest) } : null;
    }

    if (!base) return;

    setPeriods(presetPeriods(preset, { start: base.start, end: base.end }));
    periodsState.preset = preset.id;
    periodsChanged();
}


// Custom: the first window becomes the last `hours` hours; the others follow
// the chosen quick selection (or keep their count, at the same time of day)
function applyWindowHours(hours) {
    const base = latestWindow(hours);
    if (!base) return;

    const preset = presetsForLength().find(p => p.id === periodsState.preset)
        || { kind: "daily", n: Math.max(1, periodsState.periods.length) };
    const id = periodsState.preset;

    setPeriods(presetPeriods(preset, base));
    periodsState.preset = id;
    periodsChanged();
}


// After the list of periods changed: save, update the controls, load the data
function periodsChanged({ keepPreset = true } = {}) {
    if (!keepPreset) periodsState.preset = null;
    savePeriodsState();
    renderPeriodControls();
    renderPeriodsTable();
    loadPeriods();
}


function setPeriodLength(length) {
    if (length === periodsState.length) return;

    const old = periodsState.length;
    const slots = periodsState.periods.map(p => p.slot);

    // Keep the periods: as windows of the same time span, or moved to the
    // start of the day, week or month they begin in
    const converted = periodsState.periods.map(p => {
        const span = periodRange(p, old);
        return length === "custom"
            ? { start: span.start, end: span.end }
            : { start: periodBounds(span.from, length).from };
    });

    periodsState.length = length;
    periodsState.preset = null;

    const seen = new Set();
    periodsState.periods = converted
        .map((p, i) => ({ ...p, slot: slots[i] }))
        .filter(p => !seen.has(periodKey(p)) && seen.add(periodKey(p)));

    if (periodsState.periods.length === 0) {
        setPeriods(defaultPeriods());
        periodsState.preset = defaultPreset();
    }

    periodsChanged();
}


function addPeriod() {
    if (periodsState.periods.length >= MAX_PERIODS) return;

    // One period before the earliest one shown
    const earliest = [...periodsState.periods].sort((a, b) => periodRange(a).start - periodRange(b).start)[0];
    let period;

    if (isCustomLength()) {
        period = earliest ? previousWindow(earliest) : latestWindow(3);
    } else {
        const latest = latestPeriodDay();
        const start = earliest ? previousPeriod(earliest.start) : (latest ? snapToPeriod(latest) : null);
        period = start ? { start } : null;
    }

    if (!period || periodsState.periods.some(p => periodKey(p) === periodKey(period))) return;

    periodsState.periods.push({ ...period, slot: freeSlot() });
    periodsChanged({ keepPreset: false });
}


function removePeriod(index) {
    if (periodsState.periods.length <= 1) return;

    periodsState.periods.splice(index, 1);
    periodsChanged({ keepPreset: false });
}


function changePeriodStart(index, key) {
    if (!key) return;

    periodsState.periods[index].start = snapToPeriod(key);
    periodsChanged({ keepPreset: false });
}


// Custom window: a new start moves the whole window (its length stays),
// a new end changes its length
function changeWindow(index, field, value) {
    const window = periodsState.periods[index];
    const timestamp = value ? inputToTimestamp(value) : null;

    if (timestamp !== null && field === "start") {
        const length = window.end - window.start;
        window.start = timestamp;
        window.end = timestamp + length;
    } else if (timestamp !== null && timestamp > window.start) {
        window.end = timestamp;
    } else {
        renderPeriodsTable();          // invalid: show the old values again
        return;
    }

    periodsChanged({ keepPreset: false });
}


// ==========================================
// Labels
// ==========================================

// ISO week number (weeks start on Monday)
function isoWeek(key) {
    const date = keyToDate(key);
    const thursday = new Date(date);
    thursday.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
    const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
    return Math.ceil(((thursday - yearStart) / 86400000 + 1) / 7);
}


// Wall-clock time of a timestamp, "HH:MM"; an end at midnight is shown as 24:00
function clockTime(timestamp, isEnd = false) {
    const clock = timestampToInput(timestamp).slice(11);
    return isEnd && clock === "00:00" ? "24:00" : clock;
}


// Length of a window: "45 min", "3 h", "1 d 6 h"
function formatDuration(seconds) {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    const parts = [];

    if (days) parts.push(t("periods.durDays", { n: days }));
    if (hours) parts.push(`${hours} h`);
    if (minutes) parts.push(`${minutes} min`);

    return parts.join(" ") || "0 min";
}


// Name of a period: "Mon, 21/12/2026", "Week 52" or "December 2026";
// custom windows: the first day, with the times and length as detail
function periodName(period) {
    if (isCustomLength()) {
        // The table shows start and end in the date fields: weekday and length only
        const { start, end } = periodRange(period);
        return {
            name: weekdayFormatter.format(new Date(start * 1000)),
            detail: formatDuration(end - start)
        };
    }

    const { from, to } = periodBounds(period.start);

    if (periodsState.length === "day") {
        return { name: formatDay(from), detail: "" };
    }

    if (periodsState.length === "week") {
        return {
            name: t("periods.week", { n: isoWeek(from) }),
            detail: `${formatDay(from, dateFormatter)} – ${formatDay(to, dateFormatter)}`
        };
    }

    return { name: formatDay(from, monthFormatter), detail: "" };
}


// Name for the legend and the tooltip (the table also shows the dates of a week);
// custom windows: the day, plus the start time if two windows share a day
function periodShortName(period) {
    if (!isCustomLength()) return periodName(period).name;

    const day = timestampToKey(period.start);
    const shared = periodsState.periods.some(p => p !== period && timestampToKey(p.start) === day);
    const name = formatDay(day, shortDateFormatter);

    return shared ? `${name} ${clockTime(period.start)}` : name;
}


function pad2(n) {
    return String(n).padStart(2, "0");
}


// Weekday names Monday = 0 ... Sunday = 6 in the selected language
function weekdayName(index) {
    return weekdayFormatter.format(new Date(Date.UTC(2024, 0, 1 + index, 12)));
}


// x-axis label of a time `offset` seconds after the start of the period
function offsetLabel(offset) {
    const days = Math.floor(offset / 86400);
    const rest = offset - days * 86400;
    const clock = `${pad2(Math.floor(rest / 3600))}:${pad2(Math.floor((rest % 3600) / 60))}`;

    if (isCustomLength()) {
        // Windows that start at the same time of day: the clock time of the first one
        if (periodAxis.aligned) {
            const timestamp = periodAxis.reference + offset;
            if (periodAxis.span <= 86400) return clockTime(timestamp);
            if (periodAxis.span <= 7 * 86400) return `${weekdayFormatter.format(new Date(timestamp * 1000))} ${clockTime(timestamp)}`;
            return `${t("periods.dayN", { n: days + 1 })}, ${clockTime(timestamp)}`;
        }

        // Else the time since the start of the window
        const elapsed = `${Math.floor(rest / 3600)}:${pad2(Math.floor((rest % 3600) / 60))}`;
        return days ? `+${t("periods.durDays", { n: days })} ${elapsed}` : `+${elapsed}`;
    }

    if (periodsState.length === "day") {
        // A 25-hour day (end of summer time) continues after 24:00
        return `${pad2(Math.floor(offset / 3600))}:${pad2(Math.floor((offset % 3600) / 60))}`;
    }

    if (periodsState.length === "week") return `${weekdayName(days % 7)} ${clock}`;

    return periodStep >= 86400
        ? t("periods.dayN", { n: days + 1 })
        : `${t("periods.dayN", { n: days + 1 })}, ${clock}`;
}


// ==========================================
// Selection controls
// ==========================================

function periodsMeasurement() {
    return findMeasurement(periodsState.measurementId);
}


function periodsParameter() {
    const measurement = periodsMeasurement();
    return (measurement && measurement.series[periodsState.seriesKey]) || null;
}


function renderPeriodControls() {
    // Meter
    const meterList = document.getElementById("periodsMeter");
    meterList.innerHTML = "";
    compareMeters.forEach(meter => meterList.appendChild(new Option(meter, meter)));

    if (!compareMeters.includes(periodsState.meter)) {
        periodsState.meter = compareMeters.includes(meterSelect.value) ? meterSelect.value : compareMeters[0] || null;
    }
    meterList.value = periodsState.meter || "";

    // Measurements of this meter (harmonics excluded)
    const measures = parameter => meterMeasures(periodsState.meter, parameter);
    const select = document.getElementById("periodsMeasurement");
    const ids = [];

    select.innerHTML = "";

    Object.values(MEASUREMENTS).forEach(group => {
        const items = group.items.filter(m =>
            !isHarmonicsMeasurement(m) && Object.values(m.series).some(measures));

        if (items.length === 0) return;

        const optgroup = document.createElement("optgroup");
        optgroup.label = localized(group.label);

        items.forEach(m => {
            optgroup.appendChild(new Option(localized(m.label), m.id));
            ids.push(m.id);
        });

        select.appendChild(optgroup);
    });

    if (!ids.includes(periodsState.measurementId)) {
        periodsState.measurementId = ids.includes("active_power") ? "active_power" : ids[0] || null;
    }
    select.value = periodsState.measurementId || "";

    // Phase
    const phase = document.getElementById("periodsPhase");
    const measurement = periodsMeasurement();
    const keys = measurement
        ? SERIES_ORDER.filter(key => measurement.series[key] && measures(measurement.series[key]))
        : [];

    phase.innerHTML = "";
    keys.forEach(key => phase.appendChild(new Option(seriesLabel(measurement, key), key)));

    if (!keys.includes(periodsState.seriesKey)) {
        periodsState.seriesKey = keys.includes("Total") ? "Total" : keys[0] || null;
    }
    phase.value = periodsState.seriesKey || "";
    phase.disabled = keys.length <= 1;

    // Length and quick selection
    document.querySelectorAll("#periodLengthGroup button").forEach(button => {
        const active = button.dataset.length === periodsState.length;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });

    const presets = document.getElementById("periodPresetGroup");
    presets.innerHTML = "";
    presetsForLength().forEach(preset => {
        const button = document.createElement("button");
        const active = preset.id === periodsState.preset;
        button.type = "button";
        button.textContent = presetLabel(preset);
        button.disabled = periodDays.length === 0;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
        button.addEventListener("click", () => applyPreset(preset));
        presets.appendChild(button);
    });

    // Custom windows: the newest window of 1 ... 24 hours
    const custom = isCustomLength();
    const windowLength = custom && periodsState.periods[0]
        ? periodsState.periods[0].end - periodsState.periods[0].start
        : null;
    const latestEnd = periodLatest === null ? null : periodLatest + 60;

    document.getElementById("periodWindowRow").hidden = !custom;
    document.querySelectorAll("#periodWindowGroup button").forEach(button => {
        const hours = Number(button.dataset.hours);
        const active = custom && windowLength === hours * 3600 && periodsState.periods[0].end === latestEnd;
        button.disabled = periodLatest === null;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });

    document.getElementById("addPeriod").disabled = periodsState.periods.length >= MAX_PERIODS;
}


// ==========================================
// Loading
// ==========================================

async function openPeriods() {
    if (compareMeters.length === 0) {
        periodsStatus.textContent = t("status.loading");

        try {
            await loadCompareMeters();
        } catch (error) {
            console.error(error);
            periodsStatus.textContent = t("error.meters");
            return;
        }

        if (currentScreen !== "periods") return;
    }

    renderPeriodControls();
    await loadPeriodDays();
}


// Days with data of the meter and measurement (for the date fields and the
// quick selection); without saved periods the last three are shown
async function loadPeriodDays() {
    const token = ++loadToken;
    const parameter = periodsParameter();

    periodsStatus.textContent = t("status.loading");

    if (!periodsState.meter || !parameter) {
        periodDays = [];
        periodResults = [];
        renderPeriods();
        return;
    }

    try {
        const result = await fetchJson(`/api/days?meter=${encodeURIComponent(periodsState.meter)}` +
            `&parameters=${encodeURIComponent(parameter)}`);

        if (token !== loadToken) return;

        periodDays = result.days || [];
        periodFirst = Number.isFinite(result.first) ? result.first : null;
        periodLatest = Number.isFinite(result.latest) ? result.latest : null;

        if (periodsState.periods.length === 0 && periodDays.length > 0) {
            setPeriods(defaultPeriods());
            periodsState.preset = defaultPreset();
            savePeriodsState();
        }

        renderPeriodControls();
        await loadPeriods(token);

    } catch (error) {
        console.error(error);
        if (token === loadToken) periodsStatus.textContent = t("error.measurements");
    }
}


// One request per period (shares the cache of dashboard.js)
async function loadPeriods(token = ++loadToken) {
    const meter = periodsState.meter;
    const parameter = periodsParameter();
    const latest = periodLatest;

    if (!meter || !parameter) return;

    const requests = periodsState.periods.map(period => {
        const span = periodRange(period);
        return { period, ...span, key: `${meter}|${parameter}|${span.query}` };
    });

    if (!requests.every(r => rangeCache.has(r.key))) {
        periodsStatus.textContent = t("status.loadingRange");
    }

    let results;

    try {
        results = await Promise.all(requests.map(async request => {
            let result = rangeCache.get(request.key);

            if (!result) {
                result = await fetchJson(`/api/series?meter=${encodeURIComponent(meter)}` +
                    `&parameters=${encodeURIComponent(parameter)}&${request.query}`);

                // A period that includes the newest value is still being filled
                if (latest !== null && request.end <= latest) rangeCache.set(request.key, result);
            }

            return result;
        }));
    } catch (error) {
        console.error(error);
        if (token === loadToken) periodsStatus.textContent = t("error.measurements");
        return;
    }

    if (token !== loadToken) return;

    periodStep = results.length ? Math.max(...results.map(r => r.step || 60)) : 60;
    periodResults = requests.map((request, i) => {
        const series = results[i].series[parameter];

        return {
            period: request.period,
            key: periodKey(request.period),
            start: request.start,
            end: request.end,
            unit: series ? series.unit || "" : "",
            stats: series ? series.stats : null,
            data: series
                ? series.data.map(([timestamp, value]) => ({
                    timestamp, value: value === null ? null : Number(value)
                }))
                : []
        };
    });

    renderPeriods();
}


// After new data was imported
async function refreshPeriods() {
    try {
        await loadCompareMeters();
    } catch (error) {
        console.error(error);
        return;
    }

    if (currentScreen !== "periods") return;

    renderPeriodControls();
    await loadPeriodDays();
}


// ==========================================
// Table and chart
// ==========================================

function renderPeriods() {
    renderPeriodsTable();
    renderPeriodsChart();

    const shown = periodResults.filter(r => r.data.length > 0);
    const points = shown.reduce((sum, r) => sum + r.data.length, 0);

    periodsStatus.textContent = points > 0
        ? t("periods.status", {
            periods: shown.length,
            points: formatNumber(points),
            resolution: resolutionText(periodStep)
        })
        : t(periodDays.length ? "status.noRange" : "status.noData");
}


// Value compared between the periods: consumption for energy, else the average
function periodValue(result, counter) {
    if (!result.stats || !result.stats.count) return null;
    return counter ? consumption(result) : result.stats.avg;
}


function formatDifference(value, reference) {
    if (value === null || reference === null || reference === 0) return "–";

    const percent = ((value - reference) / Math.abs(reference)) * 100;
    const sign = percent > 0 ? "+" : percent < 0 ? "−" : "±";

    return `${sign}${Math.abs(percent).toLocaleString(currentLocale(), {
        minimumFractionDigits: 1, maximumFractionDigits: 1
    })} %`;
}


function renderPeriodsTable() {
    const table = document.getElementById("periodsTable");
    const measurement = periodsMeasurement();
    const counter = isCounterMeasurement(measurement);
    const latest = latestPeriodDay();

    document.getElementById("periodsSummaryNote").textContent = measurement
        ? `${periodsState.meter} · ${localized(measurement.label)} · ${seriesLabel(measurement, periodsState.seriesKey)}`
        : "";

    const columns = counter
        ? ["periods.colPeriod", "compare.colConsumed", "compare.colBarConsumed", "periods.colDiff",
            "compare.colReading", "compare.colCount", ""]
        : ["periods.colPeriod", "compare.colAvg", "compare.colBarAvg", "periods.colDiff",
            "compare.colMin", "compare.colMax", "compare.colCount", ""];

    const head = table.tHead;
    const body = table.tBodies[0];

    head.innerHTML = "";
    body.innerHTML = "";

    const headRow = head.insertRow();
    columns.forEach(key => {
        const th = document.createElement("th");
        th.textContent = key ? t(key) : "";
        th.scope = "col";
        if (key.startsWith("compare.colBar")) th.className = "bar-cell";
        headRow.appendChild(th);
    });

    // Results belong to the periods shown (they may be one step behind while loading)
    const byPeriod = new Map(periodResults.map(r => [r.key, r]));
    const values = periodsState.periods.map(p =>
        byPeriod.has(periodKey(p)) ? periodValue(byPeriod.get(periodKey(p)), counter) : null);
    const largest = Math.max(0, ...values.filter(v => v !== null).map(Math.abs));
    const unit = periodResults.find(r => r.unit)?.unit || "";
    const scale = counter ? energyScale(largest, unit) : { factor: 1, unit };
    const reference = values[0];
    const custom = isCustomLength();

    // Date (+ time) field of a period
    const field = (type, value, label, onChange) => {
        const input = document.createElement("input");
        input.type = type;
        input.value = value;
        input.setAttribute("aria-label", label);

        if (type === "date") {
            input.min = periodDays[0] || "";
            input.max = latest || "";
        } else {
            input.step = 60;
            if (periodFirst !== null) input.min = timestampToInput(periodFirst);
            if (periodLatest !== null) input.max = timestampToInput(periodLatest + 60);
        }

        input.addEventListener("change", () => onChange(input.value));
        return input;
    };

    periodsState.periods.forEach((period, i) => {
        const row = body.insertRow();
        const color = periodColor(period);
        const span = periodRange(period);

        // Period: colour, date field (any day; moved to the start of the period),
        // or start and end of a custom window, and the name
        const cell = row.insertCell();
        const wrap = document.createElement("div");
        const swatch = document.createElement("span");
        const name = document.createElement("span");
        const { name: title, detail } = periodName(period);

        wrap.className = "period-cell";
        swatch.className = "meter-swatch";
        swatch.style.setProperty("--series-color", color);
        wrap.appendChild(swatch);

        if (custom) {
            const fields = document.createElement("span");
            const dash = document.createElement("span");
            fields.className = "window-fields";
            dash.textContent = "–";
            dash.setAttribute("aria-hidden", "true");
            fields.append(
                field("datetime-local", timestampToInput(period.start), t("periods.start"),
                    value => changeWindow(i, "start", value)),
                dash,
                field("datetime-local", timestampToInput(period.end), t("periods.end"),
                    value => changeWindow(i, "end", value))
            );
            wrap.appendChild(fields);
        } else {
            wrap.appendChild(field("date", period.start, t("periods.start"),
                value => changePeriodStart(i, value)));
        }

        name.className = "period-name";
        name.textContent = title;

        const notes = [detail];
        // The newest value lies inside the period: it is still being filled
        if (periodLatest !== null && span.start <= periodLatest && span.end > periodLatest + 60) {
            notes.push(t("periods.partial"));
        }
        if (notes.some(Boolean)) {
            const small = document.createElement("small");
            small.textContent = notes.filter(Boolean).join(" · ");
            name.appendChild(small);
        }

        wrap.appendChild(name);
        cell.appendChild(wrap);

        const result = byPeriod.get(periodKey(period));
        const stats = result && result.stats;

        if (!result || !stats || !stats.count) {
            const note = tableCell(row, result ? t("compare.noData") : t("status.loading"), "note-cell");
            note.colSpan = columns.length - 2;
        } else {
            tableCell(row, formatValue(values[i] / scale.factor, scale.unit));
            barCell(row, values[i], largest, color);
            tableCell(row, i === 0 ? t("periods.reference") : formatDifference(values[i], reference),
                i === 0 ? "note-cell" : "");

            if (counter) {
                tableCell(row, formatScaled(stats.latest, result.unit));
            } else {
                tableCell(row, stats.min === null || stats.min === undefined ? "–" : formatValue(stats.min, result.unit));
                tableCell(row, formatValue(stats.max, result.unit));
            }

            tableCell(row, formatNumber(stats.count));
        }

        // Remove button
        const removeCell = row.insertCell();
        const remove = document.createElement("button");
        removeCell.className = "remove-cell";
        remove.type = "button";
        remove.className = "remove-period";
        remove.textContent = "×";
        remove.title = t("periods.remove");
        remove.setAttribute("aria-label", `${t("periods.remove")}: ${title}`);
        remove.disabled = periodsState.periods.length <= 1;
        remove.addEventListener("click", () => removePeriod(i));
        removeCell.appendChild(remove);
    });
}


function updatePeriodsZoomButton() {
    periodsResetZoomButton.hidden = !(periodsChart && periodsChart.isZoomedOrPanned
        && periodsChart.isZoomedOrPanned());
}


function resetPeriodsZoom() {
    if (periodsChart && periodsChart.resetZoom) periodsChart.resetZoom();
    updatePeriodsZoomButton();
}


function renderPeriodsChart() {
    const measurement = periodsMeasurement();
    const counter = isCounterMeasurement(measurement);
    const keys = new Set(periodsState.periods.map(periodKey));
    const shown = periodResults.filter(r => r.data.length > 0 && keys.has(r.key));
    const rawUnit = shown.find(r => r.unit)?.unit || "";

    const scale = counter
        ? energyScale(Math.max(0, ...shown.map(r => Math.abs(consumption(r) || 0))), rawUnit)
        : { factor: 1, unit: rawUnit };

    // Custom windows that all start at the same time of day are labelled with
    // the clock time of the first one
    const starts = periodsState.periods.map(p => periodRange(p).start);
    periodAxis = {
        aligned: new Set(starts.map(s => clockTime(s))).size <= 1,
        reference: starts[0] || 0,
        span: Math.max(0, ...periodsState.periods.map(p => periodRange(p).end - periodRange(p).start))
    };

    // Shared x axis: seconds since the start of each period
    const offsets = [...new Set(shown.flatMap(r => r.data.map(p => p.timestamp - r.start)))]
        .sort((a, b) => a - b);

    const datasets = shown.map(result => {
        const color = periodColor(result.period);
        const base = counter ? result.stats.first : 0;
        const byOffset = new Map(result.data.map(p => [p.timestamp - result.start, p.value]));

        return {
            label: periodShortName(result.period),
            data: offsets.map(offset => {
                const value = byOffset.get(offset);
                return Number.isFinite(value) ? (value - base) / scale.factor : null;
            }),
            borderColor: color,
            backgroundColor: color,
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: false,
            tension: 0.2,
            // All periods share the same time steps, so an empty step is a real
            // gap in the data: leave it open instead of drawing across it
            spanGaps: false
        };
    });

    const name = measurement ? localized(measurement.label) : t("chart.measurement");
    const phase = measurement && periodsState.seriesKey ? seriesLabel(measurement, periodsState.seriesKey) : "";
    let subtitle = `${periodsState.meter || ""} · ${phase} · ${t(counter ? "compare.counterHint" : isCustomLength() ? "periods.chartHintCustom" : "periods.chartHint")}`;

    if (periodStep > 60) {
        subtitle += ` · ${t("chart.averaged", { resolution: resolutionText(periodStep) })}`;
    }

    document.getElementById("periodsChartTitle").textContent = name;
    document.getElementById("periodsChartSubtitle").textContent = subtitle;
    document.getElementById("periodsUnitLabel").textContent = scale.unit || "–";
    periodsResetZoomButton.hidden = true;

    const legend = document.getElementById("periodsLegend");
    legend.innerHTML = "";
    shown.forEach(result => {
        const item = document.createElement("span");
        const swatch = document.createElement("span");
        swatch.className = "swatch";
        item.style.setProperty("--series-color", periodColor(result.period));
        item.append(swatch, periodShortName(result.period));
        legend.appendChild(item);
    });

    if (periodsChart) periodsChart.destroy();

    const zoom = zoomOptions();
    zoom.zoom.onZoomComplete = updatePeriodsZoomButton;
    zoom.pan.onPanComplete = updatePeriodsZoomButton;

    periodsChart = new Chart(document.getElementById("periodsCanvas"), {
        type: "line",

        data: {
            labels: offsets.map(offsetLabel),
            datasets
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { intersect: false, mode: "index" },

            plugins: {
                legend: { display: false },
                zoom,

                tooltip: {
                    callbacks: {
                        label: context => context.parsed.y === null
                            ? `${context.dataset.label}: –`
                            : `${context.dataset.label}: ${formatValue(context.parsed.y, scale.unit)}`
                    }
                }
            },

            scales: {
                x: {
                    ticks: { maxTicksLimit: 12, maxRotation: 0 },
                    grid: { display: false }
                },
                y: {
                    title: {
                        display: true,
                        text: `${counter ? t("compare.consumption") : name} [${scale.unit}]`
                    },
                    beginAtZero: counter
                }
            }
        }
    });
}


// ==========================================
// Events
// ==========================================

document.getElementById("periodsMeter").addEventListener("change", event => {
    periodsState.meter = event.target.value;
    savePeriodsState();
    renderPeriodControls();
    loadPeriodDays();
});

document.getElementById("periodsMeasurement").addEventListener("change", event => {
    periodsState.measurementId = event.target.value;
    savePeriodsState();
    renderPeriodControls();
    loadPeriodDays();
});

document.getElementById("periodsPhase").addEventListener("change", event => {
    periodsState.seriesKey = event.target.value;
    savePeriodsState();
    loadPeriodDays();
});

document.querySelectorAll("#periodLengthGroup button").forEach(button => {
    button.addEventListener("click", () => setPeriodLength(button.dataset.length));
});

document.querySelectorAll("#periodWindowGroup button").forEach(button => {
    button.addEventListener("click", () => applyWindowHours(Number(button.dataset.hours)));
});

document.getElementById("addPeriod").addEventListener("click", addPeriod);

periodsResetZoomButton.addEventListener("click", resetPeriodsZoom);
document.getElementById("periodsCanvas").addEventListener("dblclick", resetPeriodsZoom);
