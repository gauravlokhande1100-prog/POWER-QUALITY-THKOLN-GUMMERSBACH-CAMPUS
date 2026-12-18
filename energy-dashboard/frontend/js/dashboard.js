// ==========================================
// Energy dashboard: selection, day navigation, line charts, KPIs,
// data loading and automatic refresh.
// The harmonics view lives in harmonics.js (loaded first).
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
    Total: { label: "Total", color: "#142b4a" }
};

const SERIES_ORDER = ["L1", "L2", "L3", "N", "Total"];

// category -> measurements -> series key -> database parameter
const MEASUREMENTS = {
    power: {
        label: "Power",
        items: [
            {
                id: "active_power", label: "Active power",
                series: { L1: "p_l1_w", L2: "p_l2_w", L3: "p_l3_w", Total: "p_total_w" }
            },
            {
                id: "reactive_power", label: "Reactive power",
                series: { L1: "q_l1_var", L2: "q_l2_var", L3: "q_l3_var", Total: "q_total_var" }
            },
            {
                id: "apparent_power", label: "Apparent power",
                series: { L1: "s_l1_va", L2: "s_l2_va", L3: "s_l3_va", Total: "s_total_va" }
            }
        ]
    },

    current: {
        label: "Current",
        items: [
            {
                id: "current", label: "Current",
                series: { L1: "i_l1_a", L2: "i_l2_a", L3: "i_l3_a", N: "i_n_a", Total: "i_sum_a" }
            },
            {
                id: "current_max", label: "Current (max. memory)",
                series: { L1: "i_l1_a_memmax", L2: "i_l2_a_memmax", L3: "i_l3_a_memmax", N: "i_n_a_memmax" }
            },
            {
                id: "current_unbalance", label: "Current unbalance",
                series: { Total: "i_unbalance_pct" }
            }
        ]
    },

    voltage: {
        label: "Voltage",
        items: [
            {
                id: "voltage_ln", label: "Phase voltage (L-N)",
                series: { L1: "u_l1n_v", L2: "u_l2n_v", L3: "u_l3n_v" }
            },
            {
                id: "voltage_ll", label: "Line voltage (L-L)",
                series: { L1: "u_l1l2_v", L2: "u_l2l3_v", L3: "u_l3l1_v" },
                seriesLabels: { L1: "L1-L2", L2: "L2-L3", L3: "L3-L1" }
            },
            {
                id: "voltage_max", label: "Phase voltage (max. memory)",
                series: { L1: "u_l1n_v_memmax", L2: "u_l2n_v_memmax", L3: "u_l3n_v_memmax" }
            },
            {
                id: "voltage_min", label: "Phase voltage (min. memory)",
                series: { L1: "u_l1n_v_memmin", L2: "u_l2n_v_memmin", L3: "u_l3n_v_memmin" }
            },
            {
                id: "voltage_unbalance", label: "Voltage unbalance",
                series: { Total: "u_unbalance_pct" }
            }
        ]
    },

    power_quality: {
        label: "Power Quality",
        items: [
            {
                id: "thd_u", label: "Voltage THD",
                series: { L1: "thd_u_l1_pct", L2: "thd_u_l2_pct", L3: "thd_u_l3_pct" }
            },
            {
                id: "thd_i", label: "Current THD",
                series: { L1: "thd_i_l1_pct", L2: "thd_i_l2_pct", L3: "thd_i_l3_pct", N: "thd_i_n_pct" }
            },
            {
                id: "tdd_i", label: "Current TDD",
                series: { L1: "tdd_i_l1_pct", L2: "tdd_i_l2_pct", L3: "tdd_i_l3_pct", N: "tdd_i_n_pct" }
            },
            {
                id: "crest_i", label: "Current crest factor",
                series: { L1: "crest_i_l1", L2: "crest_i_l2", L3: "crest_i_l3", N: "crest_i_n" }
            }
        ]
    },

    energy: {
        label: "Energy",
        items: [
            { id: "energy_active", label: "Active energy", series: { Total: "energy_wh" } },
            { id: "energy_import", label: "Active energy import", series: { Total: "energy_import_wh" } },
            { id: "energy_export", label: "Active energy export", series: { Total: "energy_export_wh" } },
            { id: "energy_apparent", label: "Apparent energy", series: { Total: "energy_apparent_vah" } },
            { id: "energy_reactive", label: "Reactive energy", series: { Total: "energy_reactive_varh" } },
            { id: "energy_reactive_ind", label: "Reactive energy (inductive)", series: { Total: "energy_reactive_ind_varh" } },
            { id: "energy_reactive_cap", label: "Reactive energy (capacitive)", series: { Total: "energy_reactive_cap_varh" } }
        ]
    },

    network: {
        label: "Network parameters",
        items: [
            { id: "frequency", label: "Frequency", series: { Total: "f_hz" } },
            {
                id: "power_factor", label: "Power factor / cos φ",
                series: { L1: "cosphi_l1", L2: "cosphi_l2", L3: "cosphi_l3", Total: "pf_total" }
            }
        ]
    },

    // Shown as a spectrum instead of lines, see harmonics.js
    harmonics: {
        label: "Harmonics",
        items: [
            {
                id: "harmonics_u", label: "Voltage harmonics", type: "harmonics", kind: "u",
                series: { L1: true, L2: true, L3: true }
            },
            {
                id: "harmonics_i", label: "Current harmonics", type: "harmonics", kind: "i",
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

// Formatters are expensive to create, so build them once and reuse them
const timeFormatter = new Intl.DateTimeFormat("de-DE", {
    timeZone: TIMEZONE,
    hour: "2-digit",
    minute: "2-digit"
});

const dayFormatter = new Intl.DateTimeFormat("de-DE", {
    timeZone: TIMEZONE,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
});


function formatDay(dateKey) {
    return dayFormatter.format(new Date(`${dateKey}T12:00:00`));
}


function formatTimestamp(timestamp) {
    return timeFormatter.format(new Date(timestamp * 1000));
}


function formatValue(value, unit) {
    const digits = Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 3;

    return `${value.toLocaleString("de-DE", {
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
            <span class="weekday">${formatDay(day).split(",")[0]}</span>
            <span class="date">${day.split("-").reverse().join(".")}</span>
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
        hasDays ? formatDay(availableDays[selectedDayIndex]) : "No data";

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
        ? `${points.toLocaleString("de-DE")} measurements loaded ` +
          `(${lines} ${lines === 1 ? "line" : "lines"})`
        : "No measurements for this day.";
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
                button.title = "Not measured by this meter";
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


const DEFAULT_KPIS = [
    { label: "Latest value", value: "--", note: "Last measurement" },
    { label: "Average", value: "--", note: "Selected day" },
    { label: "Maximum", value: "--", note: "Selected day" },
    { label: "Measurements", value: "0", note: "Data points" }
];


// Fill the four KPI cards; missing entries fall back to the defaults
function setKpis(cards) {
    document.querySelectorAll(".kpi-card").forEach((card, i) => {
        const data = cards[i] || DEFAULT_KPIS[i];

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
        { label: "Latest value", value: formatValue(values[values.length - 1], unit), note: `${series.label} · Last measurement` },
        { label: "Average", value: formatValue(average, unit), note: `${series.label} · Selected day` },
        { label: "Maximum", value: formatValue(Math.max(...values), unit), note: `${series.label} · Selected day` },
        { label: "Measurements", value: values.length.toLocaleString("de-DE"), note: "Data points" }
    ]);
}


// ==========================================
// Chart
// ==========================================

function setChartHeading(title, subtitle, unitLabel) {
    document.getElementById("chartTitle").textContent = title;
    document.getElementById("chartSubtitle").textContent = subtitle;
    document.getElementById("unitLabel").textContent = unitLabel || "–";
}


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
        measurement ? measurement.label : "Measurement",
        "Use the buttons to show or hide lines",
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
                        text: `${measurement ? measurement.label : ""} [${unit}]`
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
                document.createElement("optgroup"), { label: group.label }))
            : measurementSelect;

        items.forEach(m => {
            const option = document.createElement("option");
            option.value = m.id;
            option.textContent = m.label;
            parent.appendChild(option);
            options.push(m.id);
        });
    });

    if (options.length === 0) {
        measurementSelect.innerHTML =
            `<option value="">No measurements for this meter</option>`;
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
        chartStatus.textContent = "Error loading meters.";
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
        chartStatus.textContent = "Error loading measurement parameters.";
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
    chartStatus.textContent = "Loading measurements...";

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
            chartStatus.textContent = "No measurements available.";
            return;
        }

        await loadDay(token);

    } catch (error) {
        console.error(error);
        if (token === loadToken) {
            chartStatus.textContent = "Error loading measurements.";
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
        chartStatus.textContent = "Loading measurements...";

        try {
            result = await fetchJson(url);
        } catch (error) {
            console.error(error);
            if (token === loadToken) {
                chartStatus.textContent = "Error loading measurements.";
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


// Ask the server whether new data was imported; reload only if it was
async function checkForUpdates() {
    let status;

    try {
        status = await fetchJson("/api/status");
    } catch (error) {
        showDataStatus("offline", "API not reachable");
        return;
    }

    const lastImport = formatClock(status.last_import);
    const lastCheck = formatClock(status.last_check);

    if (status.importing) {
        showDataStatus("importing", "Importing new data...");
    } else if (status.error) {
        showDataStatus("error", "Import failed – see server log");
    } else {
        showDataStatus(null, lastImport
            ? `Updated ${lastImport}`
            : lastCheck ? `Up to date (checked ${lastCheck})` : "API connected");
    }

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
    button.querySelector(".theme-toggle-text").textContent = next === "dark" ? "Dark mode" : "Light mode";
    button.setAttribute("aria-label", `Switch to ${next} mode`);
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
applyChartTheme();
updateThemeButton();
loadMeters();
checkForUpdates();
setInterval(checkForUpdates, STATUS_CHECK_MS);
