// ==========================================
// Forecast screen: predicted power and power-quality values for one meter,
// for the coming days (forecast/scripts/lgbm_forecast.py, served as forecast.csv by
// /api/forecast). Loaded after compare.js (reuses its screen-switching) and
// periods.js.
// ==========================================


// ==========================================
// State
// ==========================================

let forecastChart = null;
let forecastMeters = [];
let forecastPoints = [];          // this meter's points: [{ts, p_total_w, pf_total, thd_i_n_pct}]
let forecastGeneratedAt = null;

const FORECAST_TARGET_ORDER = ["p_total_w", "pf_total", "thd_i_n_pct"];

// Display label, unit and scale (applied to the raw predicted value) per target
const FORECAST_TARGETS_META = {
    p_total_w: { label: { en: "Active power", de: "Wirkleistung" }, unit: "kW", scale: 1 / 1000 },
    pf_total: { label: { en: "Power factor", de: "Leistungsfaktor" }, unit: "", scale: 1 },
    thd_i_n_pct: { label: { en: "THD current (N)", de: "THD Strom (N)" }, unit: "%", scale: 1 }
};

const FORECAST_STORAGE_KEY = "forecast";
const forecastState = loadForecastState();

const forecastStatus = document.getElementById("forecastStatus");
const forecastMeterSelect = document.getElementById("forecastMeter");
const forecastResetZoomButton = document.getElementById("forecastResetZoom");


// Selection is remembered between visits: meter and shown target
function loadForecastState() {
    let saved = {};

    try { saved = JSON.parse(localStorage.getItem(FORECAST_STORAGE_KEY)) || {}; } catch (error) { /* none */ }

    return {
        meter: saved.meter || null,
        target: FORECAST_TARGET_ORDER.includes(saved.target) ? saved.target : "p_total_w"
    };
}


function saveForecastState() {
    try { localStorage.setItem(FORECAST_STORAGE_KEY, JSON.stringify(forecastState)); } catch (error) { /* private mode */ }
}


// ==========================================
// Selection controls
// ==========================================

function renderForecastMeterOptions() {
    forecastMeterSelect.innerHTML = "";
    forecastMeters.forEach(meter => forecastMeterSelect.appendChild(new Option(meter, meter)));

    if (!forecastMeters.includes(forecastState.meter)) {
        forecastState.meter = forecastMeters[0] || null;
    }

    forecastMeterSelect.value = forecastState.meter || "";
}


function renderForecastTargetGroup() {
    document.querySelectorAll("#forecastTargetGroup button").forEach(button => {
        const target = button.dataset.target;
        button.textContent = localized(FORECAST_TARGETS_META[target].label);
        button.classList.toggle("active", target === forecastState.target);
    });
}


// ==========================================
// Loading
// ==========================================

async function loadForecastMeters() {
    const result = await fetchJson("/api/meters");
    forecastMeters = [...result.meters].sort();
}


async function loadForecast() {
    const token = ++loadToken;

    if (!forecastState.meter) {
        forecastPoints = [];
        forecastGeneratedAt = null;
        forecastStatus.textContent = t("forecast.noMeter");
        renderForecastChart();
        return;
    }

    forecastStatus.textContent = t("status.loading");

    try {
        const result = await fetchJson(`/api/forecast?meter=${encodeURIComponent(forecastState.meter)}`);

        if (token !== loadToken) return;

        forecastPoints = result.points || [];
        forecastGeneratedAt = result.generated_at || null;

        renderForecast();

    } catch (error) {
        console.error(error);
        if (token !== loadToken) return;

        forecastPoints = [];
        forecastGeneratedAt = null;
        forecastStatus.textContent = t("forecast.unavailable");
        renderForecastChart();
    }
}


// After new data was imported elsewhere; also used when the meter list changes
async function refreshForecast() {
    try {
        await loadForecastMeters();
    } catch (error) {
        console.error(error);
        return;
    }

    if (currentScreen !== "forecast") return;

    renderForecastMeterOptions();
    await loadForecast();
}


// ==========================================
// Chart
// ==========================================

function updateForecastZoomButton() {
    forecastResetZoomButton.hidden = !(forecastChart && forecastChart.isZoomedOrPanned
        && forecastChart.isZoomedOrPanned());
}


function resetForecastZoom() {
    if (forecastChart && forecastChart.resetZoom) forecastChart.resetZoom();
    updateForecastZoomButton();
}


function renderForecast() {
    renderForecastChart();

    if (forecastPoints.length === 0) {
        forecastStatus.textContent = t("forecast.unavailable");
        return;
    }

    const days = Math.round(forecastPoints.length / 24);
    const generated = forecastGeneratedAt ? dateTimeFormatter.format(new Date(forecastGeneratedAt)) : "–";

    forecastStatus.textContent = t("forecast.status", { days, generated });
}


function renderForecastChart() {
    const meta = FORECAST_TARGETS_META[forecastState.target];
    const color = cssVariable("--blue");
    const points = forecastPoints.filter(p => p[forecastState.target] !== undefined);

    const labels = points.map(p => dateTimeFormatter.format(new Date(p.ts * 1000)));
    const data = points.map(p => p[forecastState.target] * meta.scale);
    const label = localized(meta.label);

    document.getElementById("forecastChartTitle").textContent = label;
    document.getElementById("forecastChartSubtitle").textContent = t("forecast.chartHint");
    document.getElementById("forecastUnitLabel").textContent = meta.unit || "–";
    forecastResetZoomButton.hidden = true;

    if (forecastChart) forecastChart.destroy();

    const zoom = zoomOptions();
    zoom.zoom.onZoomComplete = updateForecastZoomButton;
    zoom.pan.onPanComplete = updateForecastZoomButton;

    forecastChart = new Chart(document.getElementById("forecastCanvas"), {
        type: "line",

        data: {
            labels,
            datasets: [{
                label,
                data,
                borderColor: color,
                backgroundColor: color,
                borderWidth: 2,
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                tension: 0.2,
                spanGaps: true
            }]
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
                            ? "–"
                            : formatValue(context.parsed.y, meta.unit)
                    }
                }
            },

            scales: {
                x: {
                    ticks: { maxTicksLimit: 12, maxRotation: 0 },
                    grid: { display: false }
                },
                y: {
                    title: { display: true, text: `${label} [${meta.unit}]` }
                }
            }
        }
    });
}


// ==========================================
// Screen
// ==========================================

async function openForecast() {
    renderForecastTargetGroup();

    if (forecastMeters.length === 0) {
        forecastStatus.textContent = t("status.loading");

        try {
            await loadForecastMeters();
        } catch (error) {
            console.error(error);
            forecastStatus.textContent = t("error.meters");
            return;
        }

        if (currentScreen !== "forecast") return;
    }

    renderForecastMeterOptions();
    await loadForecast();
}


// ==========================================
// Events
// ==========================================

forecastMeterSelect.addEventListener("change", event => {
    forecastState.meter = event.target.value;
    saveForecastState();
    loadForecast();
});

document.querySelectorAll("#forecastTargetGroup button").forEach(button => {
    button.addEventListener("click", () => {
        forecastState.target = button.dataset.target;
        saveForecastState();
        renderForecastTargetGroup();
        renderForecastChart();
    });
});

forecastResetZoomButton.addEventListener("click", resetForecastZoom);
document.getElementById("forecastCanvas").addEventListener("dblclick", resetForecastZoom);
