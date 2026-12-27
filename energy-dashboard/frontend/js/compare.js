// ==========================================
// Compare screen: one measurement (one phase or the total) at several meters,
// in the same time range. Loaded after dashboard.js and uses its time range,
// helpers, API cache and zoom settings. Also switches between the screens.
// periods.js (loaded after this file) uses the meter list and helpers here.
//
// For energy (meter readings that only count up) the chart and the table show
// the consumption in the period instead of the readings themselves.
// ==========================================


// ==========================================
// State
// ==========================================

let compareChart = null;
let compareMeters = [];                    // all meter IDs, sorted; index = colour slot
const meterParameters = new Map();         // meter -> Set of its parameter names
let compareResults = [];                   // selected meters: [{meter, measured, unit, stats, data}]
let compareStep = 60;                      // seconds per point of compareResults

// Colour slots --meter-1 ... --meter-8 in style.css
const METER_COLOR_SLOTS = 8;

const COMPARE_STORAGE_KEY = "compare";
const compareState = loadCompareState();

const compareStatus = document.getElementById("compareStatus");
const compareResetZoomButton = document.getElementById("compareResetZoom");


// Selection is remembered between visits: meters (null = all), measurement, phase
function loadCompareState() {
    let saved = {};

    try { saved = JSON.parse(localStorage.getItem(COMPARE_STORAGE_KEY)) || {}; } catch (error) { /* none */ }

    return {
        meters: Array.isArray(saved.meters) ? saved.meters : null,
        measurementId: saved.measurementId || "active_power",
        seriesKey: saved.seriesKey || "Total"
    };
}


function saveCompareState() {
    try { localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(compareState)); } catch (error) { /* private mode */ }
}


// ==========================================
// Helpers
// ==========================================

function selectedMeters() {
    return compareMeters.filter(meter => compareState.meters === null || compareState.meters.includes(meter));
}


// A meter keeps its colour, whichever other meters are shown
function meterColor(meter) {
    const index = compareMeters.indexOf(meter);

    return index >= 0 && index < METER_COLOR_SLOTS
        ? cssVariable(`--meter-${index + 1}`)
        : cssVariable("--text-faint");
}


function compareMeasurement() {
    return findMeasurement(compareState.measurementId);
}


// Database parameter of the selected measurement and phase
function compareParameter() {
    const measurement = compareMeasurement();
    return (measurement && measurement.series[compareState.seriesKey]) || null;
}


function meterMeasures(meter, parameter) {
    const names = meterParameters.get(meter);
    return Boolean(parameter && names && names.has(parameter));
}


function anyMeterMeasures(parameter) {
    return compareMeters.some(meter => meterMeasures(meter, parameter));
}


function seriesLabel(measurement, key) {
    return (measurement.seriesLabels && measurement.seriesLabels[key]) || SERIES_STYLE[key].label;
}


// Energy values are meter readings: compare the consumption in the period
function isCounterMeasurement(measurement) {
    return Boolean(measurement) && MEASUREMENTS.energy.items.includes(measurement);
}


function consumption(result) {
    const stats = result.stats;
    return stats && stats.count ? stats.latest - stats.first : null;
}


// Wh -> kWh -> MWh (also VAh, varh), so large readings stay readable
function energyScale(maxAbs, unit) {
    if (!/h$/.test(unit)) return { factor: 1, unit };
    if (maxAbs >= 1e6) return { factor: 1e6, unit: `M${unit}` };
    if (maxAbs >= 1e4) return { factor: 1e3, unit: `k${unit}` };
    return { factor: 1, unit };
}


function formatScaled(value, unit) {
    const scale = energyScale(Math.abs(value), unit);
    return formatValue(value / scale.factor, scale.unit);
}


// ==========================================
// Selection controls
// ==========================================

// Measurement list (all categories except harmonics) and phase list
function renderCompareControls() {
    const select = document.getElementById("compareMeasurement");
    const ids = [];

    select.innerHTML = "";

    Object.values(MEASUREMENTS).forEach(group => {
        const items = group.items.filter(m =>
            !isHarmonicsMeasurement(m) && Object.values(m.series).some(anyMeterMeasures));

        if (items.length === 0) return;

        const optgroup = document.createElement("optgroup");
        optgroup.label = localized(group.label);

        items.forEach(m => {
            optgroup.appendChild(new Option(localized(m.label), m.id));
            ids.push(m.id);
        });

        select.appendChild(optgroup);
    });

    if (!ids.includes(compareState.measurementId)) {
        compareState.measurementId = ids.includes("active_power") ? "active_power" : ids[0] || null;
    }

    select.value = compareState.measurementId || "";

    // Phases that at least one meter measures; "Total" first choice
    const phase = document.getElementById("comparePhase");
    const measurement = compareMeasurement();
    const keys = measurement
        ? SERIES_ORDER.filter(key => measurement.series[key] && anyMeterMeasures(measurement.series[key]))
        : [];

    phase.innerHTML = "";
    keys.forEach(key => phase.appendChild(new Option(seriesLabel(measurement, key), key)));

    if (!keys.includes(compareState.seriesKey)) {
        compareState.seriesKey = keys.includes("Total") ? "Total" : keys[0] || null;
    }

    phase.value = compareState.seriesKey || "";
    phase.disabled = keys.length <= 1;

    renderMeterToggles();
}


// One button per meter: switched on = compared. A meter without the
// selected measurement can stay on; its row says so.
function renderMeterToggles() {
    const container = document.getElementById("compareMeterToggles");
    const parameter = compareParameter();
    const selected = selectedMeters();

    container.innerHTML = "";

    compareMeters.forEach(meter => {
        const button = document.createElement("button");
        const swatch = document.createElement("span");
        const on = selected.includes(meter);

        button.type = "button";
        button.className = "series-toggle";
        button.style.setProperty("--series-color", meterColor(meter));
        swatch.className = "swatch";
        button.append(swatch, meter);

        if (!on) button.classList.add("off");
        if (!meterMeasures(meter, parameter)) button.title = t("compare.notMeasured");

        button.setAttribute("aria-pressed", String(on));
        button.addEventListener("click", () => toggleMeter(meter));

        container.appendChild(button);
    });
}


function toggleMeter(meter) {
    let selected = selectedMeters();

    selected = selected.includes(meter)
        ? selected.filter(m => m !== meter)
        : [...selected, meter];

    compareState.meters = selected.length === compareMeters.length ? null : selected;
    saveCompareState();

    renderMeterToggles();
    loadComparisonDays();
}


// ==========================================
// Loading
// ==========================================

// All meters with their parameter lists (the server caches these)
async function loadCompareMeters() {
    const result = await fetchJson("/api/meters");
    const meters = [...result.meters].sort();
    const lists = await Promise.all(meters.map(meter =>
        fetchJson(`/api/parameters?meter=${encodeURIComponent(meter)}`)));

    compareMeters = meters;
    meterParameters.clear();

    meters.forEach((meter, i) => {
        meterParameters.set(meter, new Set((lists[i].parameters || []).map(p => p.name)));
    });
}


// Days with data at any of the compared meters, then the selected range
async function loadComparisonDays() {
    const token = ++loadToken;
    const parameter = compareParameter();
    const meters = selectedMeters().filter(meter => meterMeasures(meter, parameter));

    compareStatus.textContent = t("status.loading");

    try {
        const results = await Promise.all(meters.map(meter => fetchJson(
            `/api/days?meter=${encodeURIComponent(meter)}&parameters=${encodeURIComponent(parameter)}`)));

        if (token !== loadToken) return;

        const previousLatest = latestDay();
        const previousLatestTimestamp = dataBounds.latest;
        const firsts = results.map(r => r.first).filter(v => v !== null && v !== undefined);
        const latests = results.map(r => r.latest).filter(v => v !== null && v !== undefined);

        availableDays = [...new Set(results.flatMap(r => r.days || []))].sort();
        dataBounds = {
            first: firsts.length ? Math.min(...firsts) : null,
            latest: latests.length ? Math.max(...latests) : null
        };

        updateRangeForDays(previousLatest, previousLatestTimestamp);
        renderRangeNavigation();

        if (availableDays.length === 0) {
            compareResults = selectedMeters().map(meter => ({
                meter, measured: meterMeasures(meter, parameter), unit: "", stats: null, data: []
            }));
            renderComparison();
            return;
        }

        await loadComparison(token);

    } catch (error) {
        console.error(error);
        if (token === loadToken) compareStatus.textContent = t("error.measurements");
    }
}


// One request per meter for the selected range (shares the cache of dashboard.js)
async function loadComparison(token = ++loadToken) {
    const parameter = compareParameter();
    const selected = selectedMeters();
    const measured = selected.filter(meter => meterMeasures(meter, parameter));
    const { from, to } = range;
    const query = rangeQuery();

    if (!from || !to) return;

    const cacheKey = meter => `${meter}|${parameter}|${query}`;

    if (!measured.every(meter => rangeCache.has(cacheKey(meter)))) {
        compareStatus.textContent = t(isSingleDay() ? "status.loading" : "status.loadingRange");
    }

    let results;

    try {
        results = await Promise.all(measured.map(async meter => {
            let result = rangeCache.get(cacheKey(meter));

            if (!result) {
                result = await fetchJson(`/api/series?meter=${encodeURIComponent(meter)}` +
                    `&parameters=${encodeURIComponent(parameter)}&${query}`);

                // The newest day is still being filled: never cache it
                if (to < latestDay()) rangeCache.set(cacheKey(meter), result);
            }

            return [meter, result];
        }));
    } catch (error) {
        console.error(error);
        if (token === loadToken) compareStatus.textContent = t("error.measurements");
        return;
    }

    // A newer selection was made while loading
    if (token !== loadToken) return;

    const byMeter = new Map(results);

    compareStep = results.length ? results[0][1].step || 60 : 60;
    compareResults = selected.map(meter => {
        const series = byMeter.has(meter) ? byMeter.get(meter).series[parameter] : null;

        return {
            meter,
            measured: byMeter.has(meter),
            unit: series ? series.unit || "" : "",
            stats: series ? series.stats : null,
            data: series
                ? series.data.map(([timestamp, value]) => ({
                    timestamp, value: value === null ? null : Number(value)
                }))
                : []
        };
    });

    renderComparison();
}


// After new data was imported
async function refreshComparison() {
    try {
        await loadCompareMeters();
    } catch (error) {
        console.error(error);
        return;
    }

    if (currentScreen !== "compare") return;

    renderCompareControls();
    await loadComparisonDays();
}


// ==========================================
// Table and chart
// ==========================================

function renderComparison() {
    renderMeterToggles();
    renderCompareTable();
    renderCompareChart();

    const shown = compareResults.filter(r => r.data.length > 0);
    const points = shown.reduce((sum, r) => sum + r.data.length, 0);

    if (selectedMeters().length === 0) {
        compareStatus.textContent = t("compare.selectMeters");
    } else if (points === 0) {
        compareStatus.textContent = availableDays.length ? t("status.noRange") : t("status.noData");
    } else {
        compareStatus.textContent = t("compare.status", {
            meters: shown.length,
            points: formatNumber(points),
            resolution: resolutionText(compareStep)
        });
    }
}


function tableCell(row, text, className) {
    const cell = row.insertCell();
    cell.textContent = text;
    if (className) cell.className = className;
    return cell;
}


// Bar for comparing one value per meter; full width = largest value shown
function barCell(row, value, largest, color) {
    const cell = row.insertCell();
    cell.className = "bar-cell";
    cell.setAttribute("aria-hidden", "true");

    if (value === null || !largest) return;

    const track = document.createElement("div");
    const fill = document.createElement("div");

    track.className = "bar-track";
    fill.className = "bar-fill";
    fill.style.width = `${(Math.abs(value) / largest) * 100}%`;
    fill.style.setProperty("--series-color", color);

    track.appendChild(fill);
    cell.appendChild(track);
}


function renderCompareTable() {
    const table = document.getElementById("compareTable");
    const measurement = compareMeasurement();
    const counter = isCounterMeasurement(measurement);

    // Heading line above the table
    document.getElementById("compareSummaryNote").textContent = measurement
        ? `${localized(measurement.label)} · ${seriesLabel(measurement, compareState.seriesKey)} · ${formatRange()}`
        : "";

    const columns = counter
        ? ["compare.colMeter", "compare.colConsumed", "compare.colBarConsumed", "compare.colReading", "compare.colCount"]
        : ["compare.colMeter", "compare.colAvg", "compare.colBarAvg", "compare.colMin", "compare.colMax",
            "compare.colLatest", "compare.colCount"];

    const head = table.tHead;
    const body = table.tBodies[0];

    head.innerHTML = "";
    body.innerHTML = "";

    const headRow = head.insertRow();
    columns.forEach(key => {
        const th = document.createElement("th");
        th.textContent = t(key);
        th.scope = "col";
        if (key.startsWith("compare.colBar")) th.className = "bar-cell";
        headRow.appendChild(th);
    });

    if (compareResults.length === 0) {
        const row = body.insertRow();
        const cell = tableCell(row, selectedMeters().length ? t("status.loading") : t("compare.selectMeters"), "note-cell");
        cell.colSpan = columns.length;
        return;
    }

    // One scale for all consumption values, so they are easy to compare
    const values = compareResults.map(r => counter ? consumption(r) : (r.stats && r.stats.count ? r.stats.avg : null));
    const largest = Math.max(0, ...values.filter(v => v !== null).map(Math.abs));
    const unit = compareResults.find(r => r.unit)?.unit || "";
    const scale = counter ? energyScale(largest, unit) : { factor: 1, unit };

    compareResults.forEach((result, i) => {
        const row = body.insertRow();
        const color = meterColor(result.meter);
        const meterCell = row.insertCell();
        const swatch = document.createElement("span");

        meterCell.className = "meter-cell";
        swatch.className = "meter-swatch";
        swatch.style.setProperty("--series-color", color);
        meterCell.append(swatch, result.meter);

        const stats = result.stats;

        if (!result.measured || !stats || !stats.count) {
            const note = tableCell(row, t(result.measured ? "compare.noData" : "compare.notMeasured"), "note-cell");
            note.colSpan = columns.length - 1;
            return;
        }

        if (counter) {
            tableCell(row, formatValue(values[i] / scale.factor, scale.unit));
            barCell(row, values[i], largest, color);
            tableCell(row, formatScaled(stats.latest, result.unit));
        } else {
            tableCell(row, formatValue(stats.avg, result.unit));
            barCell(row, stats.avg, largest, color);
            tableCell(row, stats.min === undefined || stats.min === null ? "–" : formatValue(stats.min, result.unit));
            tableCell(row, formatValue(stats.max, result.unit));
            tableCell(row, formatValue(stats.latest, result.unit));
        }

        tableCell(row, formatNumber(stats.count));
    });
}


function updateCompareZoomButton() {
    compareResetZoomButton.hidden = !(compareChart && compareChart.isZoomedOrPanned
        && compareChart.isZoomedOrPanned());
}


function resetCompareZoom() {
    if (compareChart && compareChart.resetZoom) compareChart.resetZoom();
    updateCompareZoomButton();
}


function renderCompareChart() {
    const measurement = compareMeasurement();
    const counter = isCounterMeasurement(measurement);
    const shown = compareResults.filter(r => r.data.length > 0);
    const rawUnit = shown.find(r => r.unit)?.unit || "";

    // Energy: consumption since the start of the period, in one scale
    const scale = counter
        ? energyScale(Math.max(0, ...shown.map(r => Math.abs(consumption(r) || 0))), rawUnit)
        : { factor: 1, unit: rawUnit };

    const timestamps = [...new Set(shown.flatMap(r => r.data.map(p => p.timestamp)))].sort((a, b) => a - b);

    const datasets = shown.map(result => {
        const color = meterColor(result.meter);
        const base = counter ? result.stats.first : 0;
        const byTime = new Map(result.data.map(p => [p.timestamp, p.value]));

        return {
            label: result.meter,
            data: timestamps.map(ts => {
                const value = byTime.get(ts);
                return Number.isFinite(value) ? (value - base) / scale.factor : null;
            }),
            borderColor: color,
            backgroundColor: color,
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: false,
            tension: 0.2,
            spanGaps: true
        };
    });

    const name = measurement ? localized(measurement.label) : t("chart.measurement");
    const phase = measurement && compareState.seriesKey ? seriesLabel(measurement, compareState.seriesKey) : "";
    let subtitle = `${phase} · ${t(counter ? "compare.counterHint" : "compare.chartHint")}`;

    if (compareStep > 60) {
        subtitle += ` · ${t("chart.averaged", { resolution: resolutionText(compareStep) })}`;
    }

    document.getElementById("compareChartTitle").textContent = name;
    document.getElementById("compareChartSubtitle").textContent = subtitle;
    document.getElementById("compareUnitLabel").textContent = scale.unit || "–";
    compareResetZoomButton.hidden = true;

    // Legend: the meters shown, in their colours
    const legend = document.getElementById("compareLegend");
    legend.innerHTML = "";
    shown.forEach(result => {
        const item = document.createElement("span");
        const swatch = document.createElement("span");
        swatch.className = "swatch";
        item.style.setProperty("--series-color", meterColor(result.meter));
        item.append(swatch, result.meter);
        legend.appendChild(item);
    });

    if (compareChart) compareChart.destroy();

    const zoom = zoomOptions();
    zoom.zoom.onZoomComplete = updateCompareZoomButton;
    zoom.pan.onPanComplete = updateCompareZoomButton;

    compareChart = new Chart(document.getElementById("compareCanvas"), {
        type: "line",

        data: {
            labels: timestamps.map(ts => formatTimeLabel(ts, compareStep)),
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
                    // Highest value first, so the ranking is easy to read
                    itemSort: (a, b) => (b.parsed.y ?? -Infinity) - (a.parsed.y ?? -Infinity),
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
// Screens
// ==========================================

async function openCompare() {
    if (compareMeters.length === 0) {
        compareStatus.textContent = t("status.loading");

        try {
            await loadCompareMeters();
        } catch (error) {
            console.error(error);
            compareStatus.textContent = t("error.meters");
            return;
        }

        if (currentScreen !== "compare") return;
    }

    renderCompareControls();
    await loadComparisonDays();
}


// Screens: "measurements", "compare" (this file), "periods" (periods.js) and "forecast" (forecast.js)
const SCREENS = ["measurements", "compare", "periods", "forecast"];

function showScreen(screen) {
    if (!SCREENS.includes(screen)) screen = "measurements";
    if (screen === currentScreen) return;

    currentScreen = screen;
    ++loadToken;                 // a load still running for the other screen is dropped

    document.querySelectorAll("#screenTabs button").forEach(button => {
        const active = button.dataset.screen === screen;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", String(active));
    });

    SCREENS.forEach(name => {
        document.getElementById(`${name}Top`).hidden = name !== screen;
        document.getElementById(`${name}ChartCard`).hidden = name !== screen;
    });

    // The compare-periods and forecast screens pick their own time range
    document.getElementById("rangeSection").hidden = screen === "periods" || screen === "forecast";

    // Keep the screen in the address, so a reload or a shared link opens it again
    history.replaceState(null, "", screen === "measurements"
        ? location.pathname + location.search
        : `#${screen}`);

    if (screen === "compare") {
        openCompare();
    } else if (screen === "periods") {
        openPeriods();
    } else if (screen === "forecast") {
        openForecast();
    } else if (meterSelect.value) {
        loadParameters(meterSelect.value);
    }
}


function screenFromAddress() {
    const name = location.hash.slice(1);
    return SCREENS.includes(name) ? name : "measurements";
}


// ==========================================
// Events and start
// ==========================================

document.querySelectorAll("#screenTabs button").forEach(button => {
    button.addEventListener("click", () => showScreen(button.dataset.screen));
});

document.getElementById("compareMeasurement").addEventListener("change", event => {
    compareState.measurementId = event.target.value;
    saveCompareState();
    renderCompareControls();
    loadComparisonDays();
});

document.getElementById("comparePhase").addEventListener("change", event => {
    compareState.seriesKey = event.target.value;
    saveCompareState();
    renderMeterToggles();
    loadComparisonDays();
});

compareResetZoomButton.addEventListener("click", resetCompareZoom);
document.getElementById("compareCanvas").addEventListener("dblclick", resetCompareZoom);

window.addEventListener("hashchange", () => showScreen(screenFromAddress()));

// Mark the measurements tab, then open the screen named in the address
// (after all scripts are loaded, as periods.js comes after this file)
document.querySelectorAll("#screenTabs button").forEach(button => {
    const active = button.dataset.screen === "measurements";
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
});

document.addEventListener("DOMContentLoaded", () => showScreen(screenFromAddress()));
