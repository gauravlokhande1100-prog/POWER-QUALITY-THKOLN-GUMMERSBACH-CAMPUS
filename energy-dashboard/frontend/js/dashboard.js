// ==========================================
// Energy dashboard: selection, time range navigation, line charts, KPIs,
// data loading and automatic refresh.
// The harmonics view lives in harmonics.js, all texts in i18n.js (both loaded first);
// the compare screen in compare.js (loaded after this file, shares the time range).
// ==========================================


// ==========================================
// State
// ==========================================

let measurementChart = null;

let availableParameters = [];      // [{name, unit}] for the selected meter
let loadedSeries = [];             // selected range: [{key, label, color, unit, stats, data: [{timestamp, value}]}]
let loadedStep = 60;               // seconds per point of loadedSeries (60 = 1-minute values)
let availableDays = [];            // days with data, "YYYY-MM-DD", sorted
let dataBounds = { first: null, latest: null };   // first and latest timestamp with data
let selectedMeasurementId = "active_power";

// Shown screen: "measurements" (one meter), "compare" (several meters, compare.js)
// or "periods" (several periods of one meter, periods.js). The first two share
// the time range; availableDays and dataBounds belong to the shown screen.
let currentScreen = "measurements";

// Selected time range: whole days from..to (both included).
// mode: day | week (Monday to Sunday) | month | all | custom | hours
// In modes "hours" and "custom" the range is a window from start to end
// (Unix seconds, end excluded; `hours` is set only for hour windows);
// from/to are then the days it touches.
const range = { mode: "day", from: null, to: null, hours: null, start: null, end: null };

// Longest range the server accepts (MAX_RANGE_DAYS in main.py)
const MAX_RANGE_DAYS = 400;

// Series the user switched off; kept when switching measurement
const hiddenSeries = new Set();

// Every load gets an id, so a slow older request cannot overwrite a newer one
let loadToken = 0;

// Ranges already downloaded, keyed by meter|parameters|range query.
// Ranges that include the newest day are never cached: it is still being filled.
const rangeCache = new Map();

// Data version reported by the server; changes after each import with new data
let dataVersion = null;
let lastStatus = undefined;        // last /api/status answer (null = not reachable)
const STATUS_CHECK_MS = 60 * 1000;

const meterSelect = document.getElementById("meterSelect");
const categorySelect = document.getElementById("categorySelect");
const measurementSelect = document.getElementById("measurementSelect");
const chartStatus = document.getElementById("chartStatus");


// ==========================================
// Measurement definitions
// ==========================================

// Line appearance per series key
const SERIES_STYLE = {
    L1:    { label: "L1",    color: "#2878c8" },
    L2:    { label: "L2",    color: "#e8833a" },
    L3:    { label: "L3",    color: "#2a9d8f" },
    N:     { label: "N",     color: "#8e6bbf" },
    Total: { get label() { return t("series.total"); }, color: "#142b4a" }
};

const SERIES_ORDER = ["L1", "L2", "L3", "N", "Total"];

// category -> measurements -> series key -> database parameter.
// Labels are given in English and German.
const MEASUREMENTS = {
    power: {
        label: { en: "Power", de: "Leistung" },
        items: [
            {
                id: "active_power", label: { en: "Active power", de: "Wirkleistung" },
                series: { L1: "p_l1_w", L2: "p_l2_w", L3: "p_l3_w", Total: "p_total_w" }
            },
            {
                id: "reactive_power", label: { en: "Reactive power", de: "Blindleistung" },
                series: { L1: "q_l1_var", L2: "q_l2_var", L3: "q_l3_var", Total: "q_total_var" }
            },
            {
                id: "apparent_power", label: { en: "Apparent power", de: "Scheinleistung" },
                series: { L1: "s_l1_va", L2: "s_l2_va", L3: "s_l3_va", Total: "s_total_va" }
            }
        ]
    },

    current: {
        label: { en: "Current", de: "Strom" },
        items: [
            {
                id: "current", label: { en: "Current", de: "Strom" },
                series: { L1: "i_l1_a", L2: "i_l2_a", L3: "i_l3_a", N: "i_n_a", Total: "i_sum_a" }
            },
            {
                id: "current_max", label: { en: "Current (max. memory)", de: "Strom (Max.-Speicher)" },
                series: { L1: "i_l1_a_memmax", L2: "i_l2_a_memmax", L3: "i_l3_a_memmax", N: "i_n_a_memmax" }
            },
            {
                id: "current_unbalance", label: { en: "Current unbalance", de: "Stromunsymmetrie" },
                series: { Total: "i_unbalance_pct" }
            }
        ]
    },

    voltage: {
        label: { en: "Voltage", de: "Spannung" },
        items: [
            {
                id: "voltage_ln", label: { en: "Phase voltage (L-N)", de: "Strangspannung (L-N)" },
                series: { L1: "u_l1n_v", L2: "u_l2n_v", L3: "u_l3n_v" }
            },
            {
                id: "voltage_ll", label: { en: "Line voltage (L-L)", de: "Außenleiterspannung (L-L)" },
                series: { L1: "u_l1l2_v", L2: "u_l2l3_v", L3: "u_l3l1_v" },
                seriesLabels: { L1: "L1-L2", L2: "L2-L3", L3: "L3-L1" }
            },
            {
                id: "voltage_max", label: { en: "Phase voltage (max. memory)", de: "Strangspannung (Max.-Speicher)" },
                series: { L1: "u_l1n_v_memmax", L2: "u_l2n_v_memmax", L3: "u_l3n_v_memmax" }
            },
            {
                id: "voltage_min", label: { en: "Phase voltage (min. memory)", de: "Strangspannung (Min.-Speicher)" },
                series: { L1: "u_l1n_v_memmin", L2: "u_l2n_v_memmin", L3: "u_l3n_v_memmin" }
            },
            {
                id: "voltage_unbalance", label: { en: "Voltage unbalance", de: "Spannungsunsymmetrie" },
                series: { Total: "u_unbalance_pct" }
            }
        ]
    },

    power_quality: {
        label: { en: "Power Quality", de: "Netzqualität" },
        items: [
            {
                id: "thd_u", label: { en: "Voltage THD", de: "THD Spannung" },
                series: { L1: "thd_u_l1_pct", L2: "thd_u_l2_pct", L3: "thd_u_l3_pct" }
            },
            {
                id: "thd_i", label: { en: "Current THD", de: "THD Strom" },
                series: { L1: "thd_i_l1_pct", L2: "thd_i_l2_pct", L3: "thd_i_l3_pct", N: "thd_i_n_pct" }
            },
            {
                id: "tdd_i", label: { en: "Current TDD", de: "TDD Strom" },
                series: { L1: "tdd_i_l1_pct", L2: "tdd_i_l2_pct", L3: "tdd_i_l3_pct", N: "tdd_i_n_pct" }
            },
            {
                id: "crest_i", label: { en: "Current crest factor", de: "Crestfaktor Strom" },
                series: { L1: "crest_i_l1", L2: "crest_i_l2", L3: "crest_i_l3", N: "crest_i_n" }
            }
        ]
    },

    energy: {
        label: { en: "Energy", de: "Energie" },
        items: [
            { id: "energy_active", label: { en: "Active energy", de: "Wirkenergie" }, series: { Total: "energy_wh" } },
            { id: "energy_import", label: { en: "Active energy import", de: "Wirkenergie Bezug" }, series: { Total: "energy_import_wh" } },
            { id: "energy_export", label: { en: "Active energy export", de: "Wirkenergie Lieferung" }, series: { Total: "energy_export_wh" } },
            { id: "energy_apparent", label: { en: "Apparent energy", de: "Scheinenergie" }, series: { Total: "energy_apparent_vah" } },
            { id: "energy_reactive", label: { en: "Reactive energy", de: "Blindenergie" }, series: { Total: "energy_reactive_varh" } },
            { id: "energy_reactive_ind", label: { en: "Reactive energy (inductive)", de: "Blindenergie (induktiv)" }, series: { Total: "energy_reactive_ind_varh" } },
            { id: "energy_reactive_cap", label: { en: "Reactive energy (capacitive)", de: "Blindenergie (kapazitiv)" }, series: { Total: "energy_reactive_cap_varh" } }
        ]
    },

    network: {
        label: { en: "Network parameters", de: "Netzparameter" },
        items: [
            { id: "frequency", label: { en: "Frequency", de: "Frequenz" }, series: { Total: "f_hz" } },
            {
                id: "power_factor", label: { en: "Power factor / cos φ", de: "Leistungsfaktor / cos φ" },
                series: { L1: "cosphi_l1", L2: "cosphi_l2", L3: "cosphi_l3", Total: "pf_total" }
            }
        ]
    },

    // Shown as a spectrum instead of lines, see harmonics.js
    harmonics: {
        label: { en: "Harmonics", de: "Oberschwingungen" },
        items: [
            {
                id: "harmonics_u", label: { en: "Voltage harmonics", de: "Spannungsoberschwingungen" }, type: "harmonics", kind: "u",
                series: { L1: true, L2: true, L3: true }
            },
            {
                id: "harmonics_i", label: { en: "Current harmonics", de: "Stromoberschwingungen" }, type: "harmonics", kind: "i",
                series: { L1: true, L2: true, L3: true, N: true }
            }
        ]
    }
};


function findMeasurement(id) {
    for (const category of Object.values(MEASUREMENTS)) {
        const item = category.items.find(m => m.id === id);
        if (item) return item;
    }
    return null;
}


// Series of a measurement that exist for the selected meter
function getAvailableSeries(measurement) {
    if (isHarmonicsMeasurement(measurement)) {
        return harmonicsAvailable[measurement.kind]
            ? SERIES_ORDER
                .filter(key => measurement.series[key])
                .map(key => ({ key, label: SERIES_STYLE[key].label, color: SERIES_STYLE[key].color }))
            : [];
    }

    const names = new Set(availableParameters.map(p => p.name));

    return SERIES_ORDER
        .filter(key => measurement.series[key] && names.has(measurement.series[key]))
        .map(key => ({
            key,
            parameter: measurement.series[key],
            label: (measurement.seriesLabels && measurement.seriesLabels[key])
                || SERIES_STYLE[key].label,
            color: SERIES_STYLE[key].color
        }));
}


// ==========================================
// Formatting helpers
// ==========================================

// Days and times are shown in the time zone of the campus
const TIMEZONE = "Europe/Berlin";

// Formatters are expensive to create, so build them once per language
let timeFormatter, dayFormatter, weekdayFormatter, dateFormatter;
let monthFormatter, shortDateFormatter, dateTimeFormatter;

function createFormatters() {
    const locale = currentLocale();
    const date = { day: "2-digit", month: "2-digit", year: "numeric" };
    const time = { hour: "2-digit", minute: "2-digit" };
    const zone = { timeZone: TIMEZONE };

    timeFormatter = new Intl.DateTimeFormat(locale, { ...zone, ...time });
    dayFormatter = new Intl.DateTimeFormat(locale, { ...zone, weekday: "short", ...date });
    weekdayFormatter = new Intl.DateTimeFormat(locale, { ...zone, weekday: "short" });
    dateFormatter = new Intl.DateTimeFormat(locale, { ...zone, ...date });
    monthFormatter = new Intl.DateTimeFormat(locale, { ...zone, month: "long", year: "numeric" });
    shortDateFormatter = new Intl.DateTimeFormat(locale, { ...zone, weekday: "short", day: "2-digit", month: "2-digit" });
    dateTimeFormatter = new Intl.DateTimeFormat(locale, { ...zone, day: "2-digit", month: "2-digit", ...time });
}

createFormatters();


function formatDay(dateKey, formatter = dayFormatter) {
    return formatter.format(new Date(`${dateKey}T12:00:00`));
}


function formatNumber(value) {
    return value.toLocaleString(currentLocale());
}


// Axis and tooltip label of a point: the time for one day, date and time for
// longer ranges, only the date for daily averages
function formatTimeLabel(timestamp, step = 60) {
    const date = new Date(timestamp * 1000);

    if (step >= 86400) return shortDateFormatter.format(date);

    return isSingleDay() ? timeFormatter.format(date) : dateTimeFormatter.format(date);
}


// "1-minute values", "15-minute averages", ... rawStep is the stored resolution
function resolutionText(step, rawStep = 60) {
    if (step <= rawStep) return t("res.values", { n: rawStep / 60 });
    if (step < 3600) return t("res.minuteAverages", { n: step / 60 });
    if (step < 86400) return t("res.hourAverages", { n: step / 3600 });
    return t("res.dayAverages");
}


function formatValue(value, unit) {
    const digits = Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 3;

    return `${value.toLocaleString(currentLocale(), {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    })} ${unit || ""}`.trim();
}


// ==========================================
// Time range navigation
// ==========================================
// Days are handled as "YYYY-MM-DD" keys; the calculations use UTC dates, so
// they are not affected by daylight saving time.

function keyToDate(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day));
}


function dateToKey(date) {
    return date.toISOString().slice(0, 10);
}


function addDays(key, days) {
    const date = keyToDate(key);
    date.setUTCDate(date.getUTCDate() + days);
    return dateToKey(date);
}


function isSingleDay() {
    return range.from === range.to;
}


// Local (Berlin) day of a timestamp as "YYYY-MM-DD"
const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit"
});

function timestampToKey(timestamp) {
    return dayKeyFormatter.format(new Date(timestamp * 1000));
}


// Stored resolution of the selected measurement: 1-minute or 10-minute values
function rawStep() {
    if (currentScreen === "compare") return 60;
    return isHarmonicsMeasurement(findMeasurement(selectedMeasurementId)) ? 600 : 60;
}


// End of a window that includes the newest value
function latestWindowEnd() {
    return dataBounds.latest === null ? null : dataBounds.latest + rawStep();
}


// Is the range an exact time window (hour window or custom) instead of whole days?
function isWindow() {
    return range.start !== null;
}


// Window from `start` to `end` (Unix seconds, end excluded)
function applyWindow(mode, start, end, hours = null) {
    range.mode = mode;
    range.hours = hours;
    range.start = start;
    range.end = end;
    range.from = timestampToKey(start);
    range.to = timestampToKey(end - 1);
}


// Window of `hours` hours that ends at `end`
function applyHoursWindow(hours, end) {
    applyWindow("hours", end - hours * 3600, end, hours);
}


function setWindowRange(mode, start, end, hours = null) {
    applyWindow(mode, start, end, hours);
    renderRangeNavigation();
    loadRange();
}


function setHoursRange(hours, end) {
    setWindowRange("hours", end - hours * 3600, end, hours);
}


// Berlin wall-clock time <-> Unix seconds, for the date+time fields
// ("YYYY-MM-DDTHH:MM"), whatever time zone the browser is in
const inputTimeFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function timestampToInput(timestamp) {
    const parts = Object.fromEntries(
        inputTimeFormatter.formatToParts(new Date(timestamp * 1000)).map(p => [p.type, p.value])
    );
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function inputToTimestamp(value) {
    const [date, time] = value.split("T");
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    const wall = Date.UTC(year, month - 1, day, hour, minute) / 1000;

    // Offset of Berlin to UTC at a timestamp, in seconds
    const offset = ts => {
        const [d, t] = timestampToInput(ts).split("T");
        const [y, mo, da] = d.split("-").map(Number);
        const [h, mi] = t.split(":").map(Number);
        return Date.UTC(y, mo - 1, da, h, mi) / 1000 - ts;
    };

    // Twice, so a guess on the other side of a daylight saving switch is corrected
    let timestamp = wall - offset(wall);
    timestamp = wall - offset(timestamp);
    return timestamp;
}


// Start of a day (Berlin midnight), Unix seconds
function dayStart(key) {
    return inputToTimestamp(`${key}T00:00`);
}


// Query of the selected range for /api/series and /api/harmonics
function rangeQuery() {
    return isWindow()
        ? `start=${range.start}&end=${range.end}`
        : `from=${range.from}&to=${range.to}`;
}


function latestDay() {
    return availableDays[availableDays.length - 1];
}


// Days with data inside the selected range
function daysInRange() {
    return availableDays.filter(day => day >= range.from && day <= range.to);
}


// The day, week or month that contains `anchor`, or all days
function rangeAround(mode, anchor) {
    if (mode === "week") {
        const from = addDays(anchor, -((keyToDate(anchor).getUTCDay() + 6) % 7));
        return { from, to: addDays(from, 6) };
    }

    if (mode === "month") {
        const date = keyToDate(anchor);
        const year = date.getUTCFullYear();
        const month = date.getUTCMonth();

        return {
            from: dateToKey(new Date(Date.UTC(year, month, 1))),
            to: dateToKey(new Date(Date.UTC(year, month + 1, 0)))
        };
    }

    if (mode === "all") {
        return { from: availableDays[0], to: latestDay() };
    }

    return { from: anchor, to: anchor };
}


function setRange(mode, from, to) {
    range.mode = mode;
    range.from = from;
    range.to = to;
    range.hours = range.start = range.end = null;

    renderRangeNavigation();
    loadRange();
}


function formatRange() {
    if (!range.from) return t("day.noData");

    if (isWindow()) {
        const start = new Date(range.start * 1000);
        const end = new Date(range.end * 1000);

        return isSingleDay()
            ? `${formatDay(range.from)}, ${timeFormatter.format(start)} – ${timeFormatter.format(end)}`
            : `${dateTimeFormatter.format(start)} – ${dateTimeFormatter.format(end)}`;
    }

    if (isSingleDay()) return formatDay(range.from);

    if (range.mode === "month") {
        return formatDay(range.from, monthFormatter);
    }

    return `${formatDay(range.from, dateFormatter)} – ${formatDay(range.to, dateFormatter)}`;
}


function renderRangeNavigation() {
    const dayButtons = document.getElementById("dayButtons");
    const hasDays = availableDays.length > 0;

    dayButtons.innerHTML = "";

    availableDays.forEach(day => {
        const button = document.createElement("button");

        button.className = "day-button";
        button.innerHTML = `
            <span class="weekday">${formatDay(day, weekdayFormatter)}</span>
            <span class="date">${formatDay(day, dateFormatter)}</span>
        `;

        if (range.from && day >= range.from && day <= range.to) {
            button.classList.add("active");
        }

        button.addEventListener("click", () => selectDay(day));

        dayButtons.appendChild(button);
    });

    document.querySelectorAll("#rangeModeGroup button").forEach(button => {
        const active = button.dataset.mode === range.mode;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });

    document.querySelectorAll("#rangeHoursGroup button").forEach(button => {
        const active = range.mode === "hours" && Number(button.dataset.hours) === range.hours;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });

    // Custom range: two date+time fields, limited to the days with data
    const custom = range.mode === "custom";
    document.getElementById("customRange").hidden = !custom;

    ["rangeFrom", "rangeTo"].forEach(id => {
        const input = document.getElementById(id);
        input.min = hasDays ? `${availableDays[0]}T00:00` : "";
        input.max = hasDays ? timestampToInput(dayStart(addDays(latestDay(), 1))) : "";
    });

    if (custom && isWindow()) {
        document.getElementById("rangeFrom").value = timestampToInput(range.start);
        document.getElementById("rangeTo").value = timestampToInput(range.end);
    }

    document.getElementById("selectedRangeLabel").textContent =
        hasDays ? formatRange() : t("day.noData");

    // Arrows jump to the next period that has data, skipping empty ones;
    // hour windows and custom windows move by their own length
    const previous = document.getElementById("previousRange");
    const next = document.getElementById("nextRange");

    if (isWindow()) {
        previous.disabled = !hasDays || dataBounds.first === null || range.start <= dataBounds.first;
        next.disabled = !hasDays || dataBounds.latest === null || range.end > dataBounds.latest;
        return;
    }

    previous.disabled = !hasDays || !range.from || range.mode === "all" || availableDays[0] >= range.from;
    next.disabled = !hasDays || !range.to || range.mode === "all" || latestDay() <= range.to;
}


// Previous (-1) or next (+1) period of the same length
function stepRange(direction) {
    if (isWindow()) {
        const length = range.end - range.start;
        const end = Math.min(range.end + direction * length, Math.max(range.end, latestWindowEnd()));
        setWindowRange(range.mode, end - length, end, range.hours);
        return;
    }

    const target = direction < 0
        ? [...availableDays].reverse().find(day => day < range.from)
        : availableDays.find(day => day > range.to);

    if (!target) return;

    const next = rangeAround(range.mode, target);
    setRange(range.mode, next.from, next.to);
}


// Day / Week / Month / All / Custom; keeps the newest shown day in view
function selectRangeMode(mode) {
    if (availableDays.length === 0) {
        range.mode = mode;
        renderRangeNavigation();
        return;
    }

    // Custom starts from the shown range: an exact window stays as it is,
    // whole days become midnight to midnight (at most up to the newest value)
    if (mode === "custom") {
        if (isWindow()) {
            setWindowRange("custom", range.start, range.end);
        } else {
            const from = range.from || latestDay();
            const to = range.to || latestDay();
            const start = dayStart(from);
            let end = Math.min(dayStart(addDays(to, 1)), latestWindowEnd());
            if (end <= start) end = dayStart(addDays(from, 1));
            setWindowRange("custom", start, end);
        }
        return;
    }

    const shown = daysInRange();
    const next = rangeAround(mode, shown.length > 0 ? shown[shown.length - 1] : latestDay());

    setRange(mode, next.from, next.to);
}


// Last 1 / 3 / 6 / 12 hours: always ends at the newest value
function selectHours(hours) {
    if (latestWindowEnd() === null) return;

    setHoursRange(hours, latestWindowEnd());
}


// A click on a day shows its week or month in those modes, otherwise the day
function selectDay(day) {
    const mode = range.mode === "week" || range.mode === "month" ? range.mode : "day";
    const next = rangeAround(mode, day);

    setRange(mode, next.from, next.to);
}


function applyCustomRange() {
    const fromValue = document.getElementById("rangeFrom").value;
    const toValue = document.getElementById("rangeTo").value;

    if (!fromValue || !toValue) return;

    let start = inputToTimestamp(fromValue);
    let end = inputToTimestamp(toValue);

    if (start > end) [start, end] = [end, start];
    if (end - start < 60) end = start + 60;    // at least one minute

    if (end - start > MAX_RANGE_DAYS * 86400) {
        start = end - MAX_RANGE_DAYS * 86400;
    }

    setWindowRange("custom", start, end);
}


// Pick the range after the day list was (re)loaded
function updateRangeForDays(previousLatest, previousLatestTimestamp) {
    const latest = latestDay();

    if (!latest) return;

    // Hour window: follow the newest value if it was shown
    if (range.mode === "hours") {
        const end = latestWindowEnd();
        const showedLatest = previousLatestTimestamp !== null && range.end > previousLatestTimestamp;

        if (showedLatest || range.end > end) {
            applyHoursWindow(range.hours, end);
        }
        return;
    }

    // Custom window: stretch the end to the newest value if it was shown
    if (range.mode === "custom" && isWindow()) {
        const end = latestWindowEnd();
        const showedLatest = previousLatestTimestamp !== null && range.end > previousLatestTimestamp;

        if (showedLatest && end > range.end) {
            applyWindow("custom", range.start, end);
        }
        return;
    }

    // Was the newest day shown? Then follow it when new days arrive
    const showedLatest = previousLatest && range.from <= previousLatest && range.to >= previousLatest;
    const mode = range.mode;
    let next = null;

    if (!range.from || mode === "all") {
        next = rangeAround(mode === "custom" ? "day" : mode, latest);
    } else if (showedLatest || daysInRange().length === 0) {
        next = rangeAround(mode, latest);
    }

    if (next) {
        range.mode = mode === "custom" && !range.from ? "day" : mode;
        range.from = next.from;
        range.to = next.to;
    }
}


function renderRange() {
    updateChart(loadedSeries);
    updateKPIs(loadedSeries);

    const points = loadedSeries.reduce((sum, s) => sum + s.data.length, 0);
    const lines = loadedSeries.length;

    chartStatus.textContent = points > 0
        ? t(lines === 1 ? "status.loadedOne" : "status.loadedMany", {
            points: formatNumber(points),
            lines,
            resolution: resolutionText(loadedStep)
        })
        : t("status.noRange");
}


// ==========================================
// Series toggles
// ==========================================

function renderSeriesToggles() {
    const container = document.getElementById("seriesToggles");
    const measurement = findMeasurement(selectedMeasurementId);

    container.innerHTML = "";

    if (!measurement) return;

    const availableKeys = new Set(getAvailableSeries(measurement).map(s => s.key));

    SERIES_ORDER
        .filter(key => measurement.series[key])
        .forEach(key => {
            const button = document.createElement("button");
            const available = availableKeys.has(key);
            const label = (measurement.seriesLabels && measurement.seriesLabels[key])
                || SERIES_STYLE[key].label;

            button.type = "button";
            button.className = "series-toggle";
            button.style.setProperty("--series-color", SERIES_STYLE[key].color);
            button.innerHTML = `<span class="swatch"></span>${label}`;

            if (!available) {
                button.disabled = true;
                button.title = t("series.notMeasured");
            } else if (hiddenSeries.has(key)) {
                button.classList.add("off");
            }

            button.setAttribute("aria-pressed", String(available && !hiddenSeries.has(key)));

            button.addEventListener("click", () => toggleSeries(key));

            container.appendChild(button);
        });
}


function toggleSeries(key) {
    if (hiddenSeries.has(key)) {
        hiddenSeries.delete(key);
    } else {
        hiddenSeries.add(key);
    }

    renderSeriesToggles();

    if (isHarmonicsMeasurement(findMeasurement(selectedMeasurementId))) {
        renderHarmonics();
        return;
    }

    if (measurementChart) {
        measurementChart.data.datasets.forEach((dataset, index) => {
            measurementChart.setDatasetVisibility(index, !hiddenSeries.has(dataset.seriesKey));
        });
        measurementChart.update();
    }

    updateKPIs(loadedSeries);
}


// ==========================================
// KPIs
// ==========================================

// KPIs follow "Total" if it is shown, otherwise the first visible line
function getKpiSeries(rangeSeries) {
    const visible = rangeSeries.filter(s => !hiddenSeries.has(s.key));

    return visible.find(s => s.key === "Total") || visible[0] || null;
}


// "Selected day" or "Selected period"
function periodNote() {
    return t(isSingleDay() && !isWindow() ? "kpi.selectedDay" : "kpi.selectedRange");
}


function defaultKpis() {
    return [
        { label: t("kpi.latest"), value: "--", note: t("kpi.lastMeasurement") },
        { label: t("kpi.average"), value: "--", note: periodNote() },
        { label: t("kpi.maximum"), value: "--", note: periodNote() },
        { label: t("kpi.count"), value: "0", note: t("kpi.dataPoints") }
    ];
}


// Fill the four KPI cards; missing entries fall back to the defaults
function setKpis(cards) {
    const defaults = defaultKpis();

    document.querySelectorAll(".kpi-card").forEach((card, i) => {
        const data = cards[i] || defaults[i];

        card.querySelector(".kpi-label").textContent = data.label;
        card.querySelector(".kpi-value").textContent = data.value;
        card.querySelector(".kpi-series").textContent = data.note;
    });
}


// The server computes the KPIs from the 1-minute values, also when the chart
// shows averages of a long range
function updateKPIs(rangeSeries) {
    const series = getKpiSeries(rangeSeries);
    const stats = series && series.stats;

    if (!stats || !stats.count) {
        setKpis([]);
        return;
    }

    const unit = series.unit;

    setKpis([
        { label: t("kpi.latest"), value: formatValue(stats.latest, unit), note: `${series.label} · ${t("kpi.lastMeasurement")}` },
        { label: t("kpi.average"), value: formatValue(stats.avg, unit), note: `${series.label} · ${periodNote()}` },
        { label: t("kpi.maximum"), value: formatValue(stats.max, unit), note: `${series.label} · ${periodNote()}` },
        { label: t("kpi.count"), value: formatNumber(stats.count), note: t("kpi.dataPoints") }
    ]);
}


// ==========================================
// Chart
// ==========================================

function setChartHeading(title, subtitle, unitLabel) {
    document.getElementById("chartTitle").textContent = title;
    document.getElementById("chartSubtitle").textContent = subtitle;
    document.getElementById("unitLabel").textContent = unitLabel || "–";
    resetZoomButton.hidden = true;
}


// ==========================================
// Zoom (chartjs-plugin-zoom)
// ==========================================
// Same behaviour in every chart: drag across a range or Ctrl + mouse wheel to
// zoom, Shift + drag to move, pinch on touch screens; double-click or the
// "Reset zoom" button returns to the full view. Only the x axis is zoomed.

if (window.ChartZoom) Chart.register(window.ChartZoom);

const resetZoomButton = document.getElementById("resetZoom");

// Releasing the mouse after a drag-zoom also fires a click; charts that react
// to clicks (harmonics spectrum) ignore clicks right after a zoom
let lastZoomAt = 0;

function zoomedJustNow() {
    return Date.now() - lastZoomAt < 400;
}


function updateZoomButton() {
    resetZoomButton.hidden = !(measurementChart && measurementChart.isZoomedOrPanned
        && measurementChart.isZoomedOrPanned());
}


function resetZoom() {
    if (measurementChart && measurementChart.resetZoom) measurementChart.resetZoom();
    lastZoomAt = 0;     // a reset is not a drag: the next click counts
    updateZoomButton();
}


function zoomOptions() {
    const blue = cssVariable("--blue");

    return {
        limits: { x: { min: "original", max: "original" } },
        zoom: {
            mode: "x",
            wheel: { enabled: true, modifierKey: "ctrl" },
            pinch: { enabled: true },
            drag: {
                enabled: true,
                threshold: 8,
                backgroundColor: "rgba(40, 120, 200, 0.15)",
                borderColor: blue,
                borderWidth: 1
            },
            onZoomComplete: () => {
                lastZoomAt = Date.now();
                updateZoomButton();
            }
        },
        pan: {
            enabled: true,
            mode: "x",
            modifierKey: "shift",
            onPanComplete: updateZoomButton
        }
    };
}


resetZoomButton.addEventListener("click", resetZoom);
document.getElementById("chartCanvas").addEventListener("dblclick", resetZoom);


function updateChart(rangeSeries) {
    const measurement = findMeasurement(selectedMeasurementId);
    const unit = rangeSeries.find(s => s.unit)?.unit || "";

    // Shared time axis: union of all timestamps of the range
    const timestamps = [...new Set(
        rangeSeries.flatMap(s => s.data.map(row => row.timestamp))
    )].sort((a, b) => a - b);

    const datasets = rangeSeries.map(series => {
        const byTime = new Map(series.data.map(row => [row.timestamp, row.value]));
        const isTotal = series.key === "Total";

        return {
            seriesKey: series.key,
            label: series.label,
            data: timestamps.map(ts => {
                const value = byTime.get(ts);
                return Number.isFinite(value) ? value : null;
            }),
            borderColor: SERIES_STYLE[series.key].color,
            backgroundColor: SERIES_STYLE[series.key].color,
            borderWidth: isTotal ? 2.5 : 1.5,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: false,
            tension: 0.2,
            spanGaps: true,
            hidden: hiddenSeries.has(series.key)
        };
    });

    setChartHeading(
        measurement ? localized(measurement.label) : t("chart.measurement"),
        loadedStep > 60
            ? `${t("chart.hint")} · ${t("chart.averaged", { resolution: resolutionText(loadedStep) })}`
            : t("chart.hint"),
        unit
    );

    if (measurementChart) {
        measurementChart.destroy();
    }

    measurementChart = new Chart(document.getElementById("chartCanvas"), {
        type: "line",

        data: {
            labels: timestamps.map(ts => formatTimeLabel(ts, loadedStep)),
            datasets
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,

            interaction: {
                intersect: false,
                mode: "index"
            },

            plugins: {
                // The toggle buttons above the chart replace the legend
                legend: { display: false },
                zoom: zoomOptions(),

                tooltip: {
                    callbacks: {
                        label: context => context.parsed.y === null
                            ? `${context.dataset.label}: –`
                            : `${context.dataset.label}: ${formatValue(context.parsed.y, unit)}`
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
                        text: `${measurement ? localized(measurement.label) : ""} [${unit}]`
                    },
                    beginAtZero: false
                }
            }
        }
    });
}


// ==========================================
// Selection controls
// ==========================================

// Category list: "All categories" plus one entry per MEASUREMENTS group
function renderCategoryOptions() {
    const selected = categorySelect.value || "power";

    categorySelect.innerHTML = "";
    categorySelect.appendChild(new Option(t("selection.allCategories"), "all"));

    Object.entries(MEASUREMENTS).forEach(([key, group]) => {
        categorySelect.appendChild(new Option(localized(group.label), key));
    });

    categorySelect.value = selected;
}


function updateMeasurementOptions() {
    // On the other screens: switching back reloads the lists and the data
    if (currentScreen !== "measurements") return;

    const category = categorySelect.value;
    const categories = category === "all"
        ? Object.keys(MEASUREMENTS)
        : [category];

    measurementSelect.innerHTML = "";

    const options = [];

    categories.forEach(categoryKey => {
        const group = MEASUREMENTS[categoryKey];
        if (!group) return;

        const items = group.items.filter(m => getAvailableSeries(m).length > 0);
        if (items.length === 0) return;

        const parent = category === "all"
            ? measurementSelect.appendChild(Object.assign(
                document.createElement("optgroup"), { label: localized(group.label) }))
            : measurementSelect;

        items.forEach(m => {
            const option = document.createElement("option");
            option.value = m.id;
            option.textContent = localized(m.label);
            parent.appendChild(option);
            options.push(m.id);
        });
    });

    if (options.length === 0) {
        measurementSelect.innerHTML =
            `<option value="">${t("selection.noMeasurements")}</option>`;
        showHarmonicsControls(null);
        loadedSeries = [];
        availableDays = [];
        renderRangeNavigation();
        renderSeriesToggles();
        renderRange();
        return;
    }

    if (!options.includes(selectedMeasurementId)) {
        selectedMeasurementId = options[0];
        resetHarmonicsView();
    }

    measurementSelect.value = selectedMeasurementId;

    loadMeasurementData();
}


// ==========================================
// API
// ==========================================

async function fetchJson(url) {
    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(`Request failed (${response.status}): ${url}`);
    }

    return response.json();
}


async function loadMeters() {
    try {
        const result = await fetchJson("/api/meters");

        meterSelect.innerHTML = "";

        result.meters.forEach(meter => {
            const option = document.createElement("option");
            option.value = meter;
            option.textContent = meter;
            meterSelect.appendChild(option);
        });

        if (result.meters.length > 0) {
            await loadParameters(meterSelect.value);
        }

    } catch (error) {
        console.error(error);
        chartStatus.textContent = t("error.meters");
    }
}


async function loadParameters(meter) {
    try {
        const result = await fetchJson(
            `/api/parameters?meter=${encodeURIComponent(meter)}`
        );

        availableParameters = result.parameters || [];
        harmonicsAvailable = result.harmonics || {};

        updateMeasurementOptions();

    } catch (error) {
        console.error(error);
        chartStatus.textContent = t("error.parameters");
    }
}


// Called when meter or measurement changes: load the day list, then the range
async function loadMeasurementData() {
    if (currentScreen !== "measurements") return;     // the other screens load their own data

    const meter = meterSelect.value;
    const measurement = findMeasurement(selectedMeasurementId);

    if (!meter || !measurement) return;

    const token = ++loadToken;
    const parameters = getAvailableSeries(measurement).map(s => s.parameter);

    renderSeriesToggles();
    showHarmonicsControls(measurement);
    chartStatus.textContent = t("status.loading");

    const daysUrl = isHarmonicsMeasurement(measurement)
        ? `/api/harmonics/days?meter=${encodeURIComponent(meter)}&kind=${measurement.kind}`
        : `/api/days?meter=${encodeURIComponent(meter)}` +
          `&parameters=${encodeURIComponent(parameters.join(","))}`;

    try {
        const result = await fetchJson(daysUrl);

        if (token !== loadToken) return;

        const previousLatest = latestDay();
        const previousLatestTimestamp = dataBounds.latest;

        availableDays = result.days || [];
        dataBounds = { first: result.first ?? null, latest: result.latest ?? null };

        // Follow the newest day if it was shown (e.g. after new data arrived),
        // otherwise keep the range; jump to the newest data if it is empty
        updateRangeForDays(previousLatest, previousLatestTimestamp);
        renderRangeNavigation();

        if (availableDays.length === 0) {
            loadedSeries = [];
            harmonicsData = null;
            updateChart([]);
            updateKPIs([]);
            chartStatus.textContent = t("status.noData");
            return;
        }

        await loadRange(token);

    } catch (error) {
        console.error(error);
        if (token === loadToken) {
            chartStatus.textContent = t("error.measurements");
        }
    }
}


// Load all lines of the selected measurement for the selected range (one request)
async function loadRange(token = ++loadToken) {
    if (currentScreen === "compare") return loadComparison(token);
    if (currentScreen === "periods") return;

    const meter = meterSelect.value;
    const measurement = findMeasurement(selectedMeasurementId);
    const { from, to } = range;
    const query = rangeQuery();

    if (!meter || !measurement || !from || !to) return;

    const harmonics = isHarmonicsMeasurement(measurement);
    const seriesList = getAvailableSeries(measurement);
    const parameters = harmonics
        ? `harmonics:${measurement.kind}`
        : seriesList.map(s => s.parameter).join(",");
    const cacheKey = `${meter}|${parameters}|${query}`;

    const url = harmonics
        ? `/api/harmonics?meter=${encodeURIComponent(meter)}` +
          `&kind=${measurement.kind}&${query}`
        : `/api/series?meter=${encodeURIComponent(meter)}` +
          `&parameters=${encodeURIComponent(parameters)}&${query}`;

    let result = rangeCache.get(cacheKey);

    if (!result) {
        chartStatus.textContent = t(isSingleDay() ? "status.loading" : "status.loadingRange");

        try {
            result = await fetchJson(url);
        } catch (error) {
            console.error(error);
            if (token === loadToken) {
                chartStatus.textContent = t("error.measurements");
            }
            return;
        }

        if (to < latestDay()) {
            rangeCache.set(cacheKey, result);
        }
    }

    // A newer selection was made while loading
    if (token !== loadToken) return;

    if (harmonics) {
        setHarmonicsData(result);
        renderHarmonics();
        return;
    }

    loadedStep = result.step || 60;
    loadedSeries = seriesList
        .filter(s => result.series[s.parameter])
        .map(s => ({
            ...s,
            unit: result.series[s.parameter].unit || "",
            stats: result.series[s.parameter].stats,
            data: result.series[s.parameter].data.map(([timestamp, value]) => ({
                timestamp,
                value: value === null ? null : Number(value)
            }))
        }));

    renderRange();
}


// ==========================================
// Automatic refresh
// ==========================================

function formatClock(isoTime) {
    return isoTime ? timeFormatter.format(new Date(isoTime)) : null;
}


function showDataStatus(state, text) {
    const status = document.getElementById("dataStatus");

    status.classList.remove("importing", "error", "offline");
    if (state) status.classList.add(state);

    document.getElementById("dataStatusText").textContent = text;
}


// Show the last status answer in the header
function renderDataStatus() {
    const status = lastStatus;

    if (status === undefined) {
        showDataStatus(null, t("data.connecting"));
        return;
    }

    if (status === null) {
        showDataStatus("offline", t("data.offline"));
        return;
    }

    const lastImport = formatClock(status.last_import);
    const lastCheck = formatClock(status.last_check);

    if (status.importing) {
        showDataStatus("importing", t("data.importing"));
    } else if (status.error) {
        showDataStatus("error", t("data.error"));
    } else {
        showDataStatus(null, lastImport
            ? t("data.updated", { time: lastImport })
            : lastCheck ? t("data.upToDate", { time: lastCheck }) : t("data.connected"));
    }
}


// Ask the server whether new data was imported; reload only if it was
async function checkForUpdates() {
    let status;

    try {
        status = await fetchJson("/api/status");
    } catch (error) {
        lastStatus = null;
        renderDataStatus();
        return;
    }

    lastStatus = status;
    renderDataStatus();

    const changed = dataVersion !== null && status.version !== dataVersion;
    dataVersion = status.version;

    if (!changed) return;

    rangeCache.clear();

    if (currentScreen === "compare") {
        await refreshComparison();
    } else if (currentScreen === "periods") {
        await refreshPeriods();
    } else if (currentScreen === "forecast") {
        await refreshForecast();
    } else if (meterSelect.value) {
        await loadParameters(meterSelect.value);
    }
}


// ==========================================
// Light / dark theme
// ==========================================
// The theme is set on <html data-theme="..."> (already in index.html before
// the page is drawn). Page colours come from style.css; chart colours are read
// from its CSS variables here, because Chart.js draws on a canvas.

const themeMedia = window.matchMedia("(prefers-color-scheme: dark)");


function currentTheme() {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}


function cssVariable(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}


function applyChartTheme() {
    Chart.defaults.color = cssVariable("--chart-text");
    Chart.defaults.borderColor = cssVariable("--chart-grid");
    SERIES_STYLE.Total.color = cssVariable("--total-line");
}


function updateThemeButton() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    const button = document.getElementById("themeToggle");

    button.querySelector(".theme-toggle-icon").textContent = next === "dark" ? "\u263E" : "\u2600";
    button.querySelector(".theme-toggle-text").textContent = t(next === "dark" ? "theme.dark" : "theme.light");
    button.setAttribute("aria-label", t(next === "dark" ? "theme.toDark" : "theme.toLight"));
}


// Redraw the current chart and line buttons in the new colours
function redrawForTheme() {
    if (currentScreen === "compare") {
        renderComparison();
        return;
    }

    if (currentScreen === "periods") {
        renderPeriods();
        return;
    }

    renderSeriesToggles();

    if (isHarmonicsMeasurement(findMeasurement(selectedMeasurementId))) {
        renderHarmonics();
    } else if (measurementChart) {
        updateChart(loadedSeries);
    }
}


function setTheme(theme, remember) {
    document.documentElement.dataset.theme = theme;

    if (remember) {
        try { localStorage.setItem("theme", theme); } catch (error) { /* private mode */ }
    }

    applyChartTheme();
    updateThemeButton();
    redrawForTheme();
}


document.getElementById("themeToggle").addEventListener("click", () => {
    setTheme(currentTheme() === "dark" ? "light" : "dark", true);
});

// Follow the operating system's setting until a theme was picked here
themeMedia.addEventListener("change", event => {
    let saved = null;
    try { saved = localStorage.getItem("theme"); } catch (error) { /* private mode */ }

    if (!saved) setTheme(event.matches ? "dark" : "light", false);
});


// ==========================================
// Language
// ==========================================
// Texts are in i18n.js. Switching rebuilds all texts and reloads the shown
// measurement (days already downloaded come from the cache).

function setLanguage(language) {
    if (language === currentLanguage()) return;

    saveLanguage(language);
    createFormatters();
    Chart.defaults.locale = currentLocale();

    applyStaticTexts();
    updateThemeButton();
    renderDataStatus();
    renderCategoryOptions();

    if (currentScreen === "compare") {
        renderCompareControls();
        renderComparison();
    }

    if (currentScreen === "periods") {
        renderPeriodControls();
        renderPeriods();
    }

    if (currentScreen === "forecast") {
        renderForecastTargetGroup();
        renderForecastChart();
    }

    if (availableParameters.length > 0) {
        updateMeasurementOptions();
    } else {
        setKpis([]);
    }
}


document.querySelectorAll("#languageToggle button").forEach(button => {
    button.addEventListener("click", () => setLanguage(button.dataset.language));
});


// ==========================================
// Events
// ==========================================

meterSelect.addEventListener("change", function () {
    loadParameters(this.value);
});

categorySelect.addEventListener("change", updateMeasurementOptions);

measurementSelect.addEventListener("change", event => {
    selectedMeasurementId = event.target.value;
    resetHarmonicsView();
    loadMeasurementData();
});

document.getElementById("previousRange")
    .addEventListener("click", () => stepRange(-1));

document.getElementById("nextRange")
    .addEventListener("click", () => stepRange(1));

document.querySelectorAll("#rangeModeGroup button").forEach(button => {
    button.addEventListener("click", () => selectRangeMode(button.dataset.mode));
});

document.querySelectorAll("#rangeHoursGroup button").forEach(button => {
    button.addEventListener("click", () => selectHours(Number(button.dataset.hours)));
});

document.getElementById("rangeFrom").addEventListener("change", applyCustomRange);
document.getElementById("rangeTo").addEventListener("change", applyCustomRange);


// Check right away when the tab becomes visible again
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkForUpdates();
});


// Initialize dashboard
Chart.defaults.locale = currentLocale();
applyChartTheme();
updateThemeButton();
renderCategoryOptions();
renderDataStatus();
setKpis([]);
meterSelect.options[0].textContent = t("selection.loadingMeters");
measurementSelect.options[0].textContent = t("selection.selectMeasurement");
renderRangeNavigation();
document.getElementById("selectedRangeLabel").textContent = t("day.loading");
chartStatus.textContent = t("status.loading");
loadMeters();
checkForUpdates();
setInterval(checkForUpdates, STATUS_CHECK_MS);
