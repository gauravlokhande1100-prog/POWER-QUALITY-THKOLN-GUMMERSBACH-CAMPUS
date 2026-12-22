// ==========================================
// Harmonics view
// Loaded before dashboard.js; uses its shared state and helpers
// (measurementChart, hiddenSeries, SERIES_STYLE, formatValue, ...)
// and the texts from i18n.js (t, localized).
// ==========================================

// EN 50160 limits for voltage harmonics in % of the fundamental.
// The standard applies them to 95 % of the 10-minute values of a week,
// so comparing one day's values is an indication, not a compliance test.
const EN50160_LIMITS = {
    2: 2, 3: 5, 4: 1, 5: 6, 6: 0.5, 7: 5, 8: 0.5, 9: 1.5, 10: 0.5,
    11: 3.5, 12: 0.5, 13: 3, 14: 0.5, 15: 0.5, 16: 0.5, 17: 2, 18: 0.5,
    19: 1.5, 20: 0.5, 21: 0.5, 22: 0.5, 23: 1.5, 24: 0.5, 25: 1.5
};

const LIMIT_COLOR = "#dc2626";

// Data of the selected range, as returned by /api/harmonics:
// timestamps + phases (time line), summary (average / maximum over the range)
let harmonicsData = null;

// Stored resolution of the harmonics (10-minute values)
const HARMONICS_RAW_STEP = 600;

// Availability per meter, from /api/parameters: { u: true, i: true }
let harmonicsAvailable = {};

const harmonicsState = {
    view: "avg",        // avg | max | time
    scale: "pct",       // pct (% of H1) | abs (V or A)
    maxOrder: 25,       // highest voltage order shown in the spectrum
    timeIndex: null,    // selected 10-minute interval for view "time"
    order: null         // set when one order is shown over time
};


// Long ranges come as averages of longer steps; then "At time" is not offered
function harmonicsAveraged() {
    return Boolean(harmonicsData && harmonicsData.step > HARMONICS_RAW_STEP);
}


function isHarmonicsMeasurement(measurement) {
    return Boolean(measurement && measurement.type === "harmonics");
}


// ------------------------------------------
// Calculations
// ------------------------------------------

// Value of one order at interval k, in % of H1 or absolute
function harmonicValue(phaseData, order, k, scale = harmonicsState.scale) {
    const values = phaseData[order];
    const value = values ? values[k] : null;

    if (!Number.isFinite(value)) return null;
    if (scale === "abs") return value;

    const fundamental = phaseData["1"] ? phaseData["1"][k] : null;

    return Number.isFinite(fundamental) && fundamental > 0
        ? value / fundamental * 100
        : null;
}


// Average ("avg") or maximum ("max") of one order over the whole range,
// computed by the server from the 10-minute values
function summaryValue(phase, order, stat, scale = harmonicsState.scale) {
    const entry = harmonicsData.summary && harmonicsData.summary[phase]
        ? harmonicsData.summary[phase][String(order)]
        : null;

    const value = entry ? entry[scale === "pct" ? `${stat}_pct` : stat] : null;

    return Number.isFinite(value) ? value : null;
}


// Average, maximum or the value of the selected interval
function aggregateHarmonic(phase, order, scale = harmonicsState.scale) {
    if (harmonicsState.view === "time") {
        return harmonicValue(harmonicsData.phases[phase] || {}, order, harmonicsState.timeIndex, scale);
    }

    return summaryValue(phase, order, harmonicsState.view, scale);
}


// Orders shown in the spectrum (without the fundamental).
// The order range selection only applies to voltage harmonics.
function harmonicOrders(measurement) {
    const maxOrder = measurement.kind === "u" ? harmonicsState.maxOrder : Infinity;
    const orders = new Set();

    Object.values(harmonicsData.phases).forEach(phaseData => {
        Object.keys(phaseData).forEach(order => orders.add(Number(order)));
    });

    return [...orders]
        .filter(order => order > 1 && order <= maxOrder)
        .sort((a, b) => a - b);
}


// Phases of the measurement that have data and are switched on
function visibleHarmonicPhases(measurement) {
    return SERIES_ORDER.filter(key =>
        measurement.series[key] &&
        harmonicsData.phases[key] &&
        !hiddenSeries.has(key)
    );
}


function harmonicUnit() {
    return harmonicsState.scale === "pct" ? "%" : harmonicsData.unit;
}


function viewDescription() {
    if (harmonicsState.view === "max") return t("harm.viewMax");
    if (harmonicsState.view === "time") {
        const ts = harmonicsData.timestamps[harmonicsState.timeIndex];
        return ts ? t("harm.viewAt", { time: formatTimeLabel(ts) }) : t("harm.viewSelected");
    }
    return t("harm.viewAvg");
}


// ------------------------------------------
// Controls
// ------------------------------------------

function showHarmonicsControls(measurement) {
    const isHarmonics = isHarmonicsMeasurement(measurement);
    const trend = isHarmonics && harmonicsState.order !== null;

    document.getElementById("harmonicsControls").hidden = !isHarmonics;

    if (!isHarmonics) return;

    document.getElementById("harmonicsViewGroup").hidden = trend;
    document.getElementById("harmonicsRange").hidden = trend || measurement.kind !== "u";
    document.getElementById("harmonicsBack").hidden = !trend;
    document.getElementById("harmonicsTimePicker").hidden =
        trend || harmonicsState.view !== "time";

    document.querySelectorAll("#harmonicsViewGroup button").forEach(button => {
        button.classList.toggle("active", button.dataset.view === harmonicsState.view);

        if (button.dataset.view === "time") {
            button.disabled = harmonicsAveraged();
            button.title = harmonicsAveraged() ? t("harm.timeAveraged") : "";
        }
    });

    document.getElementById("harmonicsScale").value = harmonicsState.scale;
    document.getElementById("harmonicsRange").value = String(harmonicsState.maxOrder);

    const slider = document.getElementById("harmonicsTime");
    const count = harmonicsData ? harmonicsData.timestamps.length : 0;

    slider.max = String(Math.max(count - 1, 0));
    slider.value = String(harmonicsState.timeIndex ?? 0);

    document.getElementById("harmonicsTimeLabel").textContent =
        count > 0 ? formatTimeLabel(harmonicsData.timestamps[harmonicsState.timeIndex]) : "--:--";
}


// Called by dashboard.js when the range's data has arrived
function setHarmonicsData(data) {
    harmonicsData = data;

    if (harmonicsAveraged() && harmonicsState.view === "time") {
        harmonicsState.view = "avg";
    }

    const count = data.timestamps.length;

    // Keep the chosen interval if possible, otherwise jump to the latest one
    if (harmonicsState.timeIndex === null || harmonicsState.timeIndex >= count) {
        harmonicsState.timeIndex = Math.max(count - 1, 0);
    }
}


// Called by dashboard.js when another measurement is selected
function resetHarmonicsView() {
    harmonicsState.order = null;
    harmonicsState.timeIndex = null;
    harmonicsData = null;
}


// ------------------------------------------
// Rendering
// ------------------------------------------

function renderHarmonics() {
    const measurement = findMeasurement(selectedMeasurementId);

    if (!isHarmonicsMeasurement(measurement) || !harmonicsData) return;

    showHarmonicsControls(measurement);

    if (harmonicsData.timestamps.length === 0) {
        if (measurementChart) measurementChart.destroy();
        measurementChart = null;
        setKpis([]);
        chartStatus.textContent = t("harm.noData");
        return;
    }

    if (harmonicsState.order !== null) {
        renderHarmonicTrend(measurement);
    } else {
        renderHarmonicSpectrum(measurement);
    }
}


function renderHarmonicSpectrum(measurement) {
    const orders = harmonicOrders(measurement);
    const phases = visibleHarmonicPhases(measurement);
    const unit = harmonicUnit();
    const showLimits = measurement.kind === "u" && harmonicsState.scale === "pct";

    // Values in % are needed for the limit check, whatever the scale shown
    const percent = {};
    phases.forEach(phase => {
        percent[phase] = orders.map(order => aggregateHarmonic(phase, order, "pct"));
    });

    const exceeds = (phase, index) => {
        const limit = EN50160_LIMITS[orders[index]];
        const value = percent[phase][index];
        return measurement.kind === "u" && limit !== undefined &&
            value !== null && value > limit;
    };

    const datasets = phases.map(phase => {
        const color = SERIES_STYLE[phase].color;

        return {
            type: "bar",
            seriesKey: phase,
            label: SERIES_STYLE[phase].label,
            data: harmonicsState.scale === "pct"
                ? percent[phase]
                : orders.map(order => aggregateHarmonic(phase, order)),
            backgroundColor: color,
            borderColor: orders.map((_, i) => exceeds(phase, i) ? LIMIT_COLOR : color),
            borderWidth: orders.map((_, i) => exceeds(phase, i) ? 2 : 0),
            borderRadius: 2,
            categoryPercentage: 0.8,
            barPercentage: 0.9,
            order: 2
        };
    });

    if (showLimits) {
        datasets.push({
            type: "line",
            seriesKey: "limit",
            label: t("harm.limit"),
            data: orders.map(order => EN50160_LIMITS[order] ?? null),
            showLine: false,
            pointStyle: "line",
            pointRadius: Math.max(6, Math.min(18, 260 / Math.max(orders.length, 1))),
            pointHoverRadius: Math.max(6, Math.min(18, 260 / Math.max(orders.length, 1))),
            pointBorderWidth: 2.5,
            borderColor: LIMIT_COLOR,
            backgroundColor: LIMIT_COLOR,
            order: 1
        });
    }

    setChartHeading(
        t("harm.spectrumTitle", { measurement: localized(measurement.label) }),
        t("harm.clickHint") + (showLimits ? t("harm.limitHint") : ""),
        unit === "%" ? t("harm.pctOfH1") : unit
    );

    if (measurementChart) measurementChart.destroy();

    measurementChart = new Chart(document.getElementById("chartCanvas"), {
        type: "bar",

        data: {
            labels: orders.map(order => `H${order}`),
            datasets
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,

            interaction: { intersect: false, mode: "index" },

            onClick: (event, elements) => {
                if (elements.length > 0 && !zoomedJustNow()) {
                    showHarmonicTrend(orders[elements[0].index]);
                }
            },

            onHover: (event, elements) => {
                event.native.target.style.cursor = elements.length > 0 ? "pointer" : "default";
            },

            plugins: {
                legend: { display: false },
                zoom: zoomOptions(),

                tooltip: {
                    callbacks: {
                        title: items => t("harm.tooltipTitle", {
                            order: orders[items[0].dataIndex],
                            freq: orders[items[0].dataIndex] * 50,
                            view: viewDescription()
                        }),
                        label: context => {
                            if (context.parsed.y === null) return `${context.dataset.label}: –`;

                            const text = `${context.dataset.label}: ${formatValue(context.parsed.y, unit)}`;
                            const isPhase = context.dataset.seriesKey !== "limit";

                            return isPhase && exceeds(context.dataset.seriesKey, context.dataIndex)
                                ? `${text}  ${t("harm.aboveLimitMark")}`
                                : text;
                        }
                    }
                }
            },

            scales: {
                x: { grid: { display: false } },
                y: {
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: unit === "%" ? t("harm.axisPct") : `[${unit}]`
                    }
                }
            }
        }
    });

    updateSpectrumKpis(measurement, orders, phases, percent);

    chartStatus.textContent = t("harm.statusSpectrum", {
        count: formatNumber(harmonicsData.intervals ?? harmonicsData.timestamps.length),
        max: orders[orders.length - 1] || "–",
        view: viewDescription()
    });
}


function renderHarmonicTrend(measurement) {
    const order = harmonicsState.order;
    const phases = visibleHarmonicPhases(measurement);
    const unit = harmonicUnit();
    const timestamps = harmonicsData.timestamps;
    const limit = measurement.kind === "u" && harmonicsState.scale === "pct"
        ? EN50160_LIMITS[order]
        : undefined;

    const datasets = phases.map(phase => ({
        seriesKey: phase,
        label: SERIES_STYLE[phase].label,
        data: timestamps.map((_, k) => harmonicValue(harmonicsData.phases[phase], order, k)),
        borderColor: SERIES_STYLE[phase].color,
        backgroundColor: SERIES_STYLE[phase].color,
        borderWidth: 1.8,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.2,
        spanGaps: true
    }));

    if (limit !== undefined) {
        datasets.push({
            seriesKey: "limit",
            label: t("harm.limit"),
            data: timestamps.map(() => limit),
            borderColor: LIMIT_COLOR,
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
            pointHoverRadius: 0
        });
    }

    const resolution = resolutionText(harmonicsData.step, HARMONICS_RAW_STEP);

    setChartHeading(
        t("harm.trendTitle", { measurement: localized(measurement.label), order, freq: order * 50 }),
        limit !== undefined
            ? `${t("harm.trendLimit", { order, limit: formatValue(limit, "%") })} · ${resolution}`
            : resolution,
        unit === "%" ? t("harm.pctOfH1") : unit
    );

    if (measurementChart) measurementChart.destroy();

    measurementChart = new Chart(document.getElementById("chartCanvas"), {
        type: "line",

        data: {
            labels: timestamps.map(ts => formatTimeLabel(ts, harmonicsData.step)),
            datasets
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,

            interaction: { intersect: false, mode: "index" },

            plugins: {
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
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: unit === "%" ? t("harm.trendAxisPct", { order }) : `H${order} [${unit}]`
                    }
                }
            }
        }
    });

    // KPIs for the first visible phase. Average and maximum come from the
    // 10-minute values (summary); the limit count uses the points shown.
    const phase = phases[0];
    const values = phase
        ? timestamps.map((_, k) => harmonicValue(harmonicsData.phases[phase], order, k))
            .filter(v => v !== null)
        : [];

    if (values.length === 0) {
        setKpis([]);
    } else {
        const note = `${SERIES_STYLE[phase].label} · H${order}`;
        const above = limit !== undefined ? values.filter(v => v > limit).length : null;
        const average = summaryValue(phase, order, "avg");
        const maximum = summaryValue(phase, order, "max");

        setKpis([
            { label: t("kpi.latest"), value: formatValue(values[values.length - 1], unit), note },
            { label: t("kpi.average"), value: average === null ? "--" : formatValue(average, unit), note: `${note} · ${periodNote()}` },
            { label: t("kpi.maximum"), value: maximum === null ? "--" : formatValue(maximum, unit), note: `${note} · ${periodNote()}` },
            above === null
                ? { label: t("harm.intervals"), value: formatNumber(values.length), note: resolution }
                : { label: t("harm.aboveLimit"), value: t("harm.ofCount", { count: formatNumber(above), total: formatNumber(values.length) }), note: resolution }
        ]);
    }

    chartStatus.textContent = t("harm.statusTrend", {
        count: formatNumber(timestamps.length),
        resolution,
        order
    });
}


function updateSpectrumKpis(measurement, orders, phases, percent) {
    if (phases.length === 0 || orders.length === 0) {
        setKpis([]);
        return;
    }

    const unit = harmonicUnit();
    const description = viewDescription();

    // Largest harmonic over all visible phases (in the shown scale)
    let largest = null;

    phases.forEach(phase => {
        orders.forEach((order, i) => {
            const value = harmonicsState.scale === "pct"
                ? percent[phase][i]
                : aggregateHarmonic(phase, order);

            if (value !== null && (!largest || value > largest.value)) {
                largest = { phase, order, value };
            }
        });
    });

    // Orders with at least one phase above its limit (voltage only)
    let limitKpi;

    if (measurement.kind === "u") {
        const above = orders.filter((order, i) =>
            EN50160_LIMITS[order] !== undefined &&
            phases.some(phase => percent[phase][i] !== null &&
                percent[phase][i] > EN50160_LIMITS[order]));

        limitKpi = {
            label: t("harm.aboveEN"),
            value: above.length === 0 ? t("harm.none") : above.map(o => `H${o}`).join(", "),
            note: `${description} · ${t("harm.indicative")}`
        };
    } else {
        limitKpi = {
            label: t("harm.limits"),
            value: "–",
            note: t("harm.limitsNote")
        };
    }

    // Fundamental of the first visible phase
    const phase = phases[0];
    const fundamental = aggregateHarmonic(phase, 1, "abs");

    setKpis([
        {
            label: t("harm.largest"),
            value: largest ? `H${largest.order} · ${formatValue(largest.value, unit)}` : "--",
            note: largest ? `${SERIES_STYLE[largest.phase].label} · ${description}` : ""
        },
        limitKpi,
        {
            label: t("harm.fundamental"),
            value: fundamental === null ? "--" : formatValue(fundamental, harmonicsData.unit),
            note: `${SERIES_STYLE[phase].label} · ${description}`
        },
        {
            label: t("harm.intervals"),
            value: formatNumber(harmonicsData.intervals ?? harmonicsData.timestamps.length),
            note: t("harm.tenMinValues")
        }
    ]);
}


function showHarmonicTrend(order) {
    harmonicsState.order = order;
    renderHarmonics();
}


// ------------------------------------------
// Control events
// ------------------------------------------

document.querySelectorAll("#harmonicsViewGroup button").forEach(button => {
    button.addEventListener("click", () => {
        harmonicsState.view = button.dataset.view;
        renderHarmonics();
    });
});

document.getElementById("harmonicsTime").addEventListener("input", event => {
    harmonicsState.timeIndex = Number(event.target.value);
    renderHarmonics();
});

document.getElementById("harmonicsScale").addEventListener("change", event => {
    harmonicsState.scale = event.target.value;
    renderHarmonics();
});

document.getElementById("harmonicsRange").addEventListener("change", event => {
    harmonicsState.maxOrder = Number(event.target.value);
    renderHarmonics();
});

document.getElementById("harmonicsBack").addEventListener("click", () => {
    harmonicsState.order = null;
    renderHarmonics();
});
