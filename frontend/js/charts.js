// charts.js — Chart.js wrappers for PQ Monitor (SCADA theme)

const SERIES_COLORS = {
    L1:    "#00e676",   // neon green
    L2:    "#fb923c",   // orange
    L3:    "#60a5fa",   // blue
    N:     "#c084fc",   // purple
    Total: "#2dd4bf",   // teal
};

// EN 50160 voltage harmonic limits (% of fundamental), orders 2–25
const EN50160_U = {
    2:2, 3:5, 4:1, 5:6, 6:0.5, 7:5, 8:0.5, 9:1.5,
    10:0.5, 11:3.5, 12:0.5, 13:3, 14:0.5, 15:0.5,
    16:0.5, 17:2, 18:0.5, 19:1.5, 20:0.5, 21:0.5,
    22:0.5, 23:1.5, 24:0.5, 25:1.5,
};

const GRID_COLOR   = "rgba(0,230,118,0.07)";
const TICK_COLOR   = "#526070";
const LEGEND_COLOR = "#c8d6e5";

let _chart = null;

function destroyChart() {
    if (_chart) { _chart.destroy(); _chart = null; }
}

// ── Line chart for time-series data ──────────────────────────────────────────
/**
 * Renders a time-series line chart on the given canvas.
 * datasets: Array of { key, label, color, data: [[ts_seconds, value], ...], hidden }
 * Timestamps are in Unix seconds; they are converted to milliseconds for Chart.js.
 * When only one dataset is passed the area under the line is filled.
 */
function renderLineChart(canvasId, datasets, unit = "") {
    destroyChart();
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;

    _chart = new Chart(ctx, {
        type: "line",
        data: {
            datasets: datasets.map(d => {
                const color = d.color || SERIES_COLORS[d.key] || "#666";
                return {
                    label:                d.label,
                    data:                 d.data.map(([ts, v]) => ({ x: ts * 1000, y: v })),
                    borderColor:          color,
                    backgroundColor:      color + "18",
                    fill:                 datasets.length === 1 ? "origin" : false,
                    borderWidth:          2.5,
                    pointRadius:          0,
                    pointHoverRadius:     5,
                    pointHoverBackgroundColor: color,
                    tension:              0.2,
                    hidden:               !!d.hidden,
                };
            }),
        },
        options: {
            responsive:          true,
            maintainAspectRatio: false,
            interaction:         { mode: "index", intersect: false },
            scales: {
                x: {
                    type: "time",
                    time: {
                        tooltipFormat:  "dd MMM HH:mm:ss",
                        displayFormats: { minute: "HH:mm", hour: "HH:mm" },
                    },
                    grid:   { color: GRID_COLOR },
                    ticks:  { color: TICK_COLOR, maxTicksLimit: 10, font: { size: 11 } },
                },
                y: {
                    grid:   { color: GRID_COLOR },
                    ticks:  { color: TICK_COLOR, font: { size: 11 } },
                    title:  unit ? { display: true, text: unit, color: TICK_COLOR, font: { size: 11, weight: "600" } } : undefined,
                },
            },
            plugins: {
                legend: {
                    labels: {
                        color:         LEGEND_COLOR,
                        usePointStyle: true,
                        padding:       16,
                        font:          { size: 12, weight: "600" },
                    },
                },
                tooltip: {
                    backgroundColor: "rgba(10,10,15,0.97)",
                    titleColor:      "#00e676",
                    bodyColor:       "#c8d6e5",
                    borderColor:     "rgba(0,230,118,0.20)",
                    borderWidth:     1,
                    padding:         10,
                    callbacks: {
                        label: ctx => `  ${ctx.dataset.label}: ${ctx.parsed.y !== null ? ctx.parsed.y.toFixed(3) : "–"} ${unit}`,
                    },
                },
            },
        },
    });

    return _chart;
}

// ── Bar chart for harmonics spectrum ─────────────────────────────────────────
/**
 * Renders a harmonic spectrum bar chart.
 * phases: { L1: { "1": [v0,v1,...], "5": [...], ... }, L2: {...}, ... }
 *   — keyed by harmonic order string; each array has one entry per timestamp slot
 * timestamps: [ts0, ts1, ...] (Unix seconds; timeIndex selects the active slot)
 * opts: { timeIndex, scale ("pct"|"abs"), maxOrder, unit }
 *
 * In "pct" mode each harmonic is expressed as % of the fundamental (order 1).
 * Bars that exceed the EN 50160 voltage limit for their order are coloured red.
 * An EN 50160 limit reference line is overlaid when scale="pct" and unit="V".
 */
function renderHarmonicsChart(canvasId, phases, timestamps, opts = {}) {
    destroyChart();
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;

    const { timeIndex = 0, scale = "pct", maxOrder = 25, unit = "V" } = opts;
    const orders = Array.from({ length: maxOrder - 1 }, (_, i) => i + 2);

    const datasets = Object.entries(phases).map(([phase, orderData]) => {
        const color = SERIES_COLORS[phase] || "#aaa";
        const h1    = orderData["1"] ? orderData["1"][timeIndex] : null;
        const vals  = orders.map(o => {
            const v = orderData[String(o)]?.[timeIndex] ?? null;
            if (v === null) return null;
            return scale === "pct" && h1 ? +(v / h1 * 100).toFixed(3) : +v.toFixed(4);
        });

        // Flag bars that breach the EN 50160 per-harmonic voltage limit
        const isViolation = (o, v) =>
            scale === "pct" && unit === "V" && EN50160_U[o] !== undefined && v !== null && v > EN50160_U[o];

        return {
            label:           phase,
            data:            vals,
            backgroundColor: orders.map((o, i) =>
                isViolation(o, vals[i]) ? "rgba(239,68,68,0.55)" : color + "aa"),
            borderColor:     orders.map((o, i) =>
                isViolation(o, vals[i]) ? "#ef4444" : color),
            borderWidth:     1.5,
            borderRadius:    3,
        };
    });

    if (scale === "pct" && unit === "V") {
        datasets.push({
            label:       "EN 50160 limit",
            type:        "line",
            data:        orders.map(o => EN50160_U[o] ?? null),
            borderColor: "#ef4444",
            borderDash:  [5, 4],
            borderWidth: 1.5,
            pointRadius: 0,
            fill:        false,
        });
    }

    _chart = new Chart(ctx, {
        type: "bar",
        data: {
            labels:   orders.map(o => `H${String(o).padStart(2, "0")}`),
            datasets,
        },
        options: {
            responsive:          true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    grid:  { color: GRID_COLOR },
                    ticks: { color: TICK_COLOR, font: { size: 10 } },
                },
                y: {
                    grid:  { color: GRID_COLOR },
                    ticks: { color: TICK_COLOR, font: { size: 11 } },
                    title: { display: true, text: scale === "pct" ? "% of fundamental" : unit, color: TICK_COLOR, font: { size: 11, weight: "600" } },
                },
            },
            plugins: {
                legend: {
                    labels: {
                        color:         LEGEND_COLOR,
                        usePointStyle: true,
                        padding:       14,
                        font:          { size: 12, weight: "600" },
                    },
                },
                tooltip: {
                    backgroundColor: "rgba(10,10,15,0.97)",
                    titleColor:      "#00e676",
                    bodyColor:       "#c8d6e5",
                    borderColor:     "rgba(0,230,118,0.20)",
                    borderWidth:     1,
                    padding:         10,
                },
            },
        },
    });

    return _chart;
}

// ── KPI calculations ──────────────────────────────────────────────────────────
function calcKpis(data) {
    const vals = data.map(([, v]) => v).filter(v => v !== null && v !== undefined);
    if (!vals.length) return { latest: null, avg: null, max: null, count: 0 };
    return {
        latest: vals[vals.length - 1],
        avg:    vals.reduce((a, b) => a + b, 0) / vals.length,
        max:    Math.max(...vals),
        count:  vals.length,
    };
}

function fmt(v, decimals = 2) {
    if (v === null || v === undefined) return "–";
    return v.toFixed(decimals);
}
