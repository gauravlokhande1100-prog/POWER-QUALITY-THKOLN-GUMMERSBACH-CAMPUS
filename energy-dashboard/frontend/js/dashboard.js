// ==========================================
// Energy dashboard: selection, day navigation, line charts, KPIs,
// data loading and automatic refresh.
// The harmonics view lives in harmonics.js, all texts in i18n.js (both loaded first).
// ==========================================


// ==========================================
// State
// ==========================================

let measurementChart = null;

let availableParameters = [];      // [{name, unit}] for the selected meter
let loadedSeries = [];             // selected day: [{key, label, color, unit, data: [{timestamp, value}]}]
let availableDays = [];
let selectedDayIndex = 0;
let selectedMeasurementId = "active_power";

// Series the user switched off; kept when switching measurement
const hiddenSeries = new Set();

// Every load gets an id, so a slow older request cannot overwrite a newer one
let loadToken = 0;

// Days already downloaded, keyed by meter|parameters|day.
// The newest day is never cached, because it is still being filled.
const dayCache = new Map();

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

function createFormatters() {
    const locale = currentLocale();
    const date = { day: "2-digit", month: "2-digit", year: "numeric" };

    timeFormatter = new Intl.DateTimeFormat(locale, { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit" });
    dayFormatter = new Intl.DateTimeFormat(locale, { timeZone: TIMEZONE, weekday: "short", ...date });
    weekdayFormatter = new Intl.DateTimeFormat(locale, { timeZone: TIMEZONE, weekday: "short" });
    dateFormatter = new Intl.DateTimeFormat(locale, { timeZone: TIMEZONE, ...date });
}

createFormatters();


function formatDay(dateKey, formatter = dayFormatter) {
    return formatter.format(new Date(`${dateKey}T12:00:00`));
}


function formatNumber(value) {
    return value.toLocaleString(currentLocale());
}


function formatTimestamp(timestamp) {
    return timeFormatter.format(new Date(timestamp * 1000));
}


function formatValue(value, unit) {
    const digits = Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 3;

    return `${value.toLocaleString(currentLocale(), {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    })} ${unit || ""}`.trim();
}


// ==========================================
// Day navigation
// ==========================================

function createDayNavigation() {
    const dayButtons = document.getElementById("dayButtons");

    dayButtons.innerHTML = "";

    availableDays.forEach((day, index) => {
        const button = document.createElement("button");

        button.className = "day-button";
        button.innerHTML = `
            <span class="weekday">${formatDay(day, weekdayFormatter)}</span>
            <span class="date">${formatDay(day, dateFormatter)}</span>
        `;

        if (index === selectedDayIndex) {
            button.classList.add("active");
        }

        button.addEventListener("click", () => selectDay(index));

        dayButtons.appendChild(button);
    });

    updateDayNavigation();
}


function updateDayNavigation() {
    const hasDays = availableDays.length > 0;

    document.getElementById("selectedDayLabel").textContent =
        hasDays ? formatDay(availableDays[selectedDayIndex]) : t("day.noData");

    document.getElementById("previousDay").disabled =
        !hasDays || selectedDayIndex === 0;

    document.getElementById("nextDay").disabled =
        !hasDays || selectedDayIndex === availableDays.length - 1;
}


function selectDay(index) {
    if (index < 0 || index >= availableDays.length) {
        return;
    }

    selectedDayIndex = index;

    createDayNavigation();
    loadDay();
}


function renderDay() {
    updateChart(loadedSeries);
    updateKPIs(loadedSeries);

    const points = loadedSeries.reduce((sum, s) => sum + s.data.length, 0);
    const lines = loadedSeries.length;

    chartStatus.textContent = points > 0
        ? t(lines === 1 ? "status.loadedOne" : "status.loadedMany", { points: formatNumber(points), lines })
        : t("status.noDay");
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
function getKpiSeries(dailySeries) {
    const visible = dailySeries.filter(s => !hiddenSeries.has(s.key));

    return visible.find(s => s.key === "Total") || visible[0] || null;
}


function defaultKpis() {
    return [
        { label: t("kpi.latest"), value: "--", note: t("kpi.lastMeasurement") },
        { label: t("kpi.average"), value: "--", note: t("kpi.selectedDay") },
        { label: t("kpi.maximum"), value: "--", note: t("kpi.selectedDay") },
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


function updateKPIs(dailySeries) {
    const series = getKpiSeries(dailySeries);

    const values = series
        ? series.data.map(row => row.value).filter(Number.isFinite)
        : [];

    if (values.length === 0) {
        setKpis([]);
        return;
    }

    const unit = series.unit;
    const average = values.reduce((a, b) => a + b, 0) / values.length;

    setKpis([
        { label: t("kpi.latest"), value: formatValue(values[values.length - 1], unit), note: `${series.label} · ${t("kpi.lastMeasurement")}` },
        { label: t("kpi.average"), value: formatValue(average, unit), note: `${series.label} · ${t("kpi.selectedDay")}` },
        { label: t("kpi.maximum"), value: formatValue(Math.max(...values), unit), note: `${series.label} · ${t("kpi.selectedDay")}` },
        { label: t("kpi.count"), value: formatNumber(values.length), note: t("kpi.dataPoints") }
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


function updateChart(dailySeries) {
    const measurement = findMeasurement(selectedMeasurementId);
    const unit = dailySeries.find(s => s.unit)?.unit || "";

    // Shared time axis: union of all timestamps of the day
    const timestamps = [...new Set(
        dailySeries.flatMap(s => s.data.map(row => row.timestamp))
    )].sort((a, b) => a - b);

    const datasets = dailySeries.map(series => {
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
        t("chart.hint"),
        unit
    );

    if (measurementChart) {
        measurementChart.destroy();
    }

    measurementChart = new Chart(document.getElementById("chartCanvas"), {
        type: "line",

        data: {
            labels: timestamps.map(formatTimestamp),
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
        createDayNavigation();
        renderSeriesToggles();
        renderDay();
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


// Called when meter or measurement changes: load the day list, then one day
async function loadMeasurementData() {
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

        const previousDay = availableDays[selectedDayIndex];
        const wasOnLatestDay = selectedDayIndex === availableDays.length - 1;

        availableDays = result.days || [];

        // Follow the newest day if it was shown (e.g. after new data arrived),
        // otherwise stay on the same day; fall back to the newest day
        const sameDay = availableDays.indexOf(previousDay);
        selectedDayIndex = (!wasOnLatestDay && sameDay >= 0)
            ? sameDay
            : availableDays.length - 1;

        createDayNavigation();

        if (availableDays.length === 0) {
            loadedSeries = [];
            harmonicsData = null;
            updateChart([]);
            updateKPIs([]);
            chartStatus.textContent = t("status.noData");
            return;
        }

        await loadDay(token);

    } catch (error) {
        console.error(error);
        if (token === loadToken) {
            chartStatus.textContent = t("error.measurements");
        }
    }
}


// Load all lines of the selected measurement for the selected day (one request)
async function loadDay(token = ++loadToken) {
    const meter = meterSelect.value;
    const measurement = findMeasurement(selectedMeasurementId);
    const day = availableDays[selectedDayIndex];

    if (!meter || !measurement || !day) return;

    const harmonics = isHarmonicsMeasurement(measurement);
    const seriesList = getAvailableSeries(measurement);
    const parameters = harmonics
        ? `harmonics:${measurement.kind}`
        : seriesList.map(s => s.parameter).join(",");
    const cacheKey = `${meter}|${parameters}|${day}`;

    const url = harmonics
        ? `/api/harmonics?meter=${encodeURIComponent(meter)}` +
          `&kind=${measurement.kind}&day=${day}`
        : `/api/series?meter=${encodeURIComponent(meter)}` +
          `&parameters=${encodeURIComponent(parameters)}&day=${day}`;

    let result = dayCache.get(cacheKey);

    if (!result) {
        chartStatus.textContent = t("status.loading");

        try {
            result = await fetchJson(url);
        } catch (error) {
            console.error(error);
            if (token === loadToken) {
                chartStatus.textContent = t("error.measurements");
            }
            return;
        }

        if (selectedDayIndex < availableDays.length - 1) {
            dayCache.set(cacheKey, result);
        }
    }

    // A newer selection was made while loading
    if (token !== loadToken) return;

    if (harmonics) {
        setHarmonicsData(result);
        renderHarmonics();
        return;
    }

    loadedSeries = seriesList
        .filter(s => result.series[s.parameter])
        .map(s => ({
            ...s,
            unit: result.series[s.parameter].unit || "",
            data: result.series[s.parameter].data.map(([timestamp, value]) => ({
                timestamp,
                value: value === null ? null : Number(value)
            }))
        }));

    renderDay();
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

    if (changed && meterSelect.value) {
        dayCache.clear();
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

document.getElementById("previousDay")
    .addEventListener("click", () => selectDay(selectedDayIndex - 1));

document.getElementById("nextDay")
    .addEventListener("click", () => selectDay(selectedDayIndex + 1));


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
document.getElementById("selectedDayLabel").textContent = t("day.loading");
chartStatus.textContent = t("status.loading");
loadMeters();
checkForUpdates();
setInterval(checkForUpdates, STATUS_CHECK_MS);
