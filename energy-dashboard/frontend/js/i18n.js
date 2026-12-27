// ==========================================
// Languages: English and German
// Loaded first. All texts shown on the page are here; measurement names
// live with their definitions in dashboard.js (MEASUREMENTS).
// The language is set on <html lang="..."> by index.html before the page is
// drawn (saved choice, otherwise the browser's language).
// ==========================================

const TEXTS = {
    en: {
        "page.title": "Energy Management Dashboard",
        "header.title": "Energy Management",
        "header.subtitle": "Campus Power Monitoring",
        "language.label": "Language",
        "theme.dark": "Dark mode",
        "theme.light": "Light mode",
        "theme.toDark": "Switch to dark mode",
        "theme.toLight": "Switch to light mode",

        "data.connecting": "Connecting...",
        "data.offline": "API not reachable",
        "data.importing": "Importing new data...",
        "data.error": "Import failed – see server log",
        "data.updated": "Updated {time}",
        "data.upToDate": "Up to date (checked {time})",
        "data.connected": "API connected",

        "selection.title": "Measurements",
        "selection.subtitle": "Phase-resolved overview of the selected measurement",
        "selection.meter": "Measurement point",
        "selection.category": "Measurement category",
        "selection.measurement": "Measurement",
        "selection.allCategories": "All categories",
        "selection.loadingMeters": "Loading meters...",
        "selection.selectMeasurement": "Select measurement",
        "selection.noMeasurements": "No measurements for this meter",

        "screen.group": "Screens",
        "screen.measurements": "Measurements",
        "screen.compare": "Compare meters",
        "screen.periods": "Compare periods",
        "screen.forecast": "Forecast",

        "forecast.title": "Forecast",
        "forecast.subtitle": "Predicted power and power quality for the coming days (LightGBM model)",
        "forecast.chartHint": "Predicted hourly values for the selected measurement point",
        "forecast.status": "{days}-day forecast · generated {generated}",
        "forecast.noMeter": "No measurement points available.",
        "forecast.unavailable": "No forecast available yet. Run forecast/scripts/lgbm_forecast.py to create it.",

        "periods.title": "Compare periods",
        "periods.subtitle": "One measurement at one measurement point, with several periods on top of each other",
        "periods.summary": "Periods",
        "periods.length": "Length",
        "periods.presets": "Quick selection",
        "periods.preset.last.day": "Last {n} days",
        "periods.preset.last.week": "Last {n} weeks",
        "periods.preset.last.month": "Last {n} months",
        "periods.preset.weekday": "Same weekday, {n} weeks",
        "periods.preset.daily": "Same time, {n} days",
        "periods.preset.weekly": "Same time and weekday, {n} weeks",
        "periods.preset.inRow": "{n} windows in a row",
        "periods.window": "Newest window",
        "periods.windowHint": "or set the start and end of each window in the table",
        "periods.end": "End of period",
        "periods.durDays": "{n} d",
        "periods.chartHintCustom": "Windows on top of each other, from the start of each window",
        "periods.colPeriod": "Period",
        "periods.colDiff": "Difference to first period",
        "periods.reference": "reference",
        "periods.add": "+ Add period",
        "periods.remove": "Remove period",
        "periods.start": "Start of period",
        "periods.week": "Week {n}",
        "periods.dayN": "Day {n}",
        "periods.chartHint": "Periods on top of each other, from the start of each period",
        "periods.status": "{periods} periods · {points} points · {resolution}",
        "periods.partial": "still running",

        "compare.title": "Compare meters",
        "compare.subtitle": "One measurement at several measurement points, in the same time range",
        "compare.measurement": "Measurement",
        "compare.phase": "Phase",
        "compare.summary": "Summary",
        "compare.meters": "Measurement points",
        "compare.colMeter": "Measurement point",
        "compare.colLatest": "Latest value",
        "compare.colMin": "Minimum",
        "compare.colAvg": "Average",
        "compare.colMax": "Maximum",
        "compare.colCount": "Data points",
        "compare.colConsumed": "Consumption in period",
        "compare.colReading": "Meter reading",
        "compare.colBarAvg": "Average compared",
        "compare.colBarConsumed": "Consumption compared",
        "compare.notMeasured": "not measured at this point",
        "compare.noData": "no data in this period",
        "compare.selectMeters": "Select at least one measurement point.",
        "compare.chartHint": "One line per measurement point",
        "compare.counterHint": "Consumption since the start of the period (meter reading minus first reading)",
        "compare.consumption": "Consumption",
        "compare.status": "{meters} measurement points · {points} points · {resolution}",

        "kpi.latest": "Latest value",
        "kpi.lastMeasurement": "Last measurement",
        "kpi.average": "Average",
        "kpi.maximum": "Maximum",
        "kpi.selectedDay": "Selected day",
        "kpi.selectedRange": "Selected period",
        "kpi.count": "Measurements",
        "kpi.dataPoints": "Data points",

        "range.title": "Time range",
        "range.group": "Length of the time range",
        "range.last": "Last",
        "range.hoursGroup": "Last hours up to the newest value",
        "range.day": "Day",
        "range.week": "Week",
        "range.month": "Month",
        "range.all": "All",
        "range.custom": "Custom",
        "range.from": "From",
        "range.to": "To",
        "range.previous": "Previous period",
        "range.next": "Next period",
        "day.loading": "Loading...",
        "day.noData": "No data",

        "chart.measurement": "Measurement",
        "chart.hint": "Use the buttons to show or hide lines",
        "chart.averaged": "long range: {resolution}",
        "series.total": "Total",
        "series.notMeasured": "Not measured by this meter",

        "status.loading": "Loading measurements...",
        "status.loadingRange": "Loading measurements for the period...",
        "status.loadedOne": "{points} points shown ({lines} line) · {resolution}",
        "status.loadedMany": "{points} points shown ({lines} lines) · {resolution}",
        "status.noRange": "No measurements in this period.",
        "status.noData": "No measurements available.",
        "error.meters": "Error loading meters.",
        "error.parameters": "Error loading measurement parameters.",
        "error.measurements": "Error loading measurements.",

        "res.values": "{n}-minute values",
        "res.minuteAverages": "{n}-minute averages",
        "res.hourAverages": "{n}-hour averages",
        "res.dayAverages": "daily averages",

        "harm.viewGroup": "Values shown",
        "harm.avg": "Average",
        "harm.max": "Maximum",
        "harm.time": "At time",
        "harm.timeOfDay": "Time of day",
        "harm.scale": "Scale",
        "harm.scalePct": "% of fundamental",
        "harm.scaleAbs": "Absolute (V / A)",
        "harm.orders": "Orders shown",
        "harm.range": "Orders 2–{n}",
        "harm.back": "Back to spectrum",
        "harm.viewAvg": "average over the period",
        "harm.viewMax": "maximum over the period",
        "harm.viewAt": "at {time}",
        "harm.viewSelected": "selected time",
        "harm.noData": "No harmonics measured in this period.",
        "harm.timeAveraged": "Only for ranges up to 8 days, where the 10-minute values are shown",
        "harm.limit": "EN 50160 limit",
        "harm.spectrumTitle": "{measurement} – spectrum",
        "harm.clickHint": "Click a bar to see that harmonic over time",
        "harm.limitHint": " · red marks: EN 50160 limits (indicative, the standard uses weekly 95 % values)",
        "harm.pctOfH1": "% of H1",
        "harm.tooltipTitle": "Harmonic H{order} ({freq} Hz) · {view}",
        "harm.aboveLimitMark": "⚠ above limit",
        "harm.axisPct": "% of fundamental (H1)",
        "harm.statusSpectrum": "{count} ten-minute intervals · orders H2–H{max} · {view}",
        "harm.trendTitle": "{measurement} – H{order} ({freq} Hz) over time",
        "harm.trendLimit": "Dashed line: EN 50160 limit for H{order} ({limit})",
        "harm.tenMinValues": "10-minute values",
        "harm.trendAxisPct": "H{order} in % of H1",
        "harm.intervals": "Intervals",
        "harm.aboveLimit": "Above limit",
        "harm.ofCount": "{count} of {total}",
        "harm.statusTrend": "{count} points ({resolution}) · H{order}",
        "harm.aboveEN": "Above EN 50160",
        "harm.none": "None",
        "harm.indicative": "indicative",
        "harm.limits": "Limits",
        "harm.limitsNote": "Depend on the rated current (IEEE 519)",
        "harm.largest": "Largest harmonic",
        "harm.fundamental": "Fundamental (H1)",

        "zoom.reset": "Reset zoom",
        "zoom.hint": "Zoom: drag across the chart or Ctrl + mouse wheel · Shift + drag to move · double-click to reset",

        "footer": "Energy Management Dashboard | Campus Power Quality"
    },

    de: {
        "page.title": "Energiemanagement-Dashboard",
        "header.title": "Energiemanagement",
        "header.subtitle": "Energiemonitoring Campus",
        "language.label": "Sprache",
        "theme.dark": "Dunkler Modus",
        "theme.light": "Heller Modus",
        "theme.toDark": "Zum dunklen Modus wechseln",
        "theme.toLight": "Zum hellen Modus wechseln",

        "data.connecting": "Verbinde...",
        "data.offline": "API nicht erreichbar",
        "data.importing": "Neue Daten werden importiert...",
        "data.error": "Import fehlgeschlagen – siehe Server-Log",
        "data.updated": "Aktualisiert {time}",
        "data.upToDate": "Aktuell (geprüft {time})",
        "data.connected": "API verbunden",

        "selection.title": "Messwerte",
        "selection.subtitle": "Phasengenaue Übersicht der gewählten Messgröße",
        "selection.meter": "Messstelle",
        "selection.category": "Messkategorie",
        "selection.measurement": "Messgröße",
        "selection.allCategories": "Alle Kategorien",
        "selection.loadingMeters": "Messstellen werden geladen...",
        "selection.selectMeasurement": "Messgröße wählen",
        "selection.noMeasurements": "Keine Messgrößen für diese Messstelle",

        "screen.group": "Ansichten",
        "screen.measurements": "Messwerte",
        "screen.compare": "Messstellen vergleichen",
        "screen.periods": "Zeiträume vergleichen",
        "screen.forecast": "Prognose",

        "forecast.title": "Prognose",
        "forecast.subtitle": "Vorhergesagte Leistung und Netzqualität für die kommenden Tage (LightGBM-Modell)",
        "forecast.chartHint": "Vorhergesagte Stundenwerte für die gewählte Messstelle",
        "forecast.status": "{days}-Tage-Prognose · erstellt {generated}",
        "forecast.noMeter": "Keine Messstellen verfügbar.",
        "forecast.unavailable": "Noch keine Prognose vorhanden. forecast/scripts/lgbm_forecast.py ausführen, um sie zu erzeugen.",

        "periods.title": "Zeiträume vergleichen",
        "periods.subtitle": "Eine Messgröße an einer Messstelle, mehrere Zeiträume übereinander",
        "periods.summary": "Zeiträume",
        "periods.length": "Länge",
        "periods.presets": "Schnellauswahl",
        "periods.preset.last.day": "Letzte {n} Tage",
        "periods.preset.last.week": "Letzte {n} Wochen",
        "periods.preset.last.month": "Letzte {n} Monate",
        "periods.preset.weekday": "Gleicher Wochentag, {n} Wochen",
        "periods.preset.daily": "Gleiche Uhrzeit, {n} Tage",
        "periods.preset.weekly": "Gleiche Uhrzeit und Wochentag, {n} Wochen",
        "periods.preset.inRow": "{n} Fenster hintereinander",
        "periods.window": "Neuestes Fenster",
        "periods.windowHint": "oder Beginn und Ende jedes Fensters in der Tabelle festlegen",
        "periods.end": "Ende des Zeitraums",
        "periods.durDays": "{n} T",
        "periods.chartHintCustom": "Fenster übereinander, ab Beginn des jeweiligen Fensters",
        "periods.colPeriod": "Zeitraum",
        "periods.colDiff": "Abweichung zum ersten Zeitraum",
        "periods.reference": "Referenz",
        "periods.add": "+ Zeitraum hinzufügen",
        "periods.remove": "Zeitraum entfernen",
        "periods.start": "Beginn des Zeitraums",
        "periods.week": "KW {n}",
        "periods.dayN": "Tag {n}",
        "periods.chartHint": "Zeiträume übereinander, ab Beginn des jeweiligen Zeitraums",
        "periods.status": "{periods} Zeiträume · {points} Punkte · {resolution}",
        "periods.partial": "läuft noch",

        "compare.title": "Messstellen vergleichen",
        "compare.subtitle": "Eine Messgröße an mehreren Messstellen im selben Zeitraum",
        "compare.measurement": "Messgröße",
        "compare.phase": "Phase",
        "compare.summary": "Übersicht",
        "compare.meters": "Messstellen",
        "compare.colMeter": "Messstelle",
        "compare.colLatest": "Aktueller Wert",
        "compare.colMin": "Minimum",
        "compare.colAvg": "Mittelwert",
        "compare.colMax": "Maximum",
        "compare.colCount": "Datenpunkte",
        "compare.colConsumed": "Verbrauch im Zeitraum",
        "compare.colReading": "Zählerstand",
        "compare.colBarAvg": "Mittelwert im Vergleich",
        "compare.colBarConsumed": "Verbrauch im Vergleich",
        "compare.notMeasured": "an dieser Messstelle nicht gemessen",
        "compare.noData": "keine Daten in diesem Zeitraum",
        "compare.selectMeters": "Mindestens eine Messstelle auswählen.",
        "compare.chartHint": "Eine Linie je Messstelle",
        "compare.counterHint": "Verbrauch seit Beginn des Zeitraums (Zählerstand minus erster Zählerstand)",
        "compare.consumption": "Verbrauch",
        "compare.status": "{meters} Messstellen · {points} Punkte · {resolution}",

        "kpi.latest": "Aktueller Wert",
        "kpi.lastMeasurement": "Letzte Messung",
        "kpi.average": "Mittelwert",
        "kpi.maximum": "Maximum",
        "kpi.selectedDay": "Gewählter Tag",
        "kpi.selectedRange": "Gewählter Zeitraum",
        "kpi.count": "Messwerte",
        "kpi.dataPoints": "Datenpunkte",

        "range.title": "Zeitraum",
        "range.group": "Länge des Zeitraums",
        "range.last": "Letzte",
        "range.hoursGroup": "Letzte Stunden bis zum neuesten Wert",
        "range.day": "Tag",
        "range.week": "Woche",
        "range.month": "Monat",
        "range.all": "Alles",
        "range.custom": "Benutzerdefiniert",
        "range.from": "Von",
        "range.to": "Bis",
        "range.previous": "Vorheriger Zeitraum",
        "range.next": "Nächster Zeitraum",
        "day.loading": "Wird geladen...",
        "day.noData": "Keine Daten",

        "chart.measurement": "Messgröße",
        "chart.hint": "Linien über die Schaltflächen ein- und ausblenden",
        "chart.averaged": "langer Zeitraum: {resolution}",
        "series.total": "Gesamt",
        "series.notMeasured": "Von dieser Messstelle nicht gemessen",

        "status.loading": "Messwerte werden geladen...",
        "status.loadingRange": "Messwerte für den Zeitraum werden geladen...",
        "status.loadedOne": "{points} Punkte angezeigt ({lines} Linie) · {resolution}",
        "status.loadedMany": "{points} Punkte angezeigt ({lines} Linien) · {resolution}",
        "status.noRange": "Keine Messwerte in diesem Zeitraum.",
        "status.noData": "Keine Messwerte vorhanden.",
        "error.meters": "Fehler beim Laden der Messstellen.",
        "error.parameters": "Fehler beim Laden der Messparameter.",
        "error.measurements": "Fehler beim Laden der Messwerte.",

        "res.values": "{n}-Minuten-Werte",
        "res.minuteAverages": "{n}-Minuten-Mittelwerte",
        "res.hourAverages": "{n}-Stunden-Mittelwerte",
        "res.dayAverages": "Tagesmittelwerte",

        "harm.viewGroup": "Angezeigte Werte",
        "harm.avg": "Mittelwert",
        "harm.max": "Maximum",
        "harm.time": "Zeitpunkt",
        "harm.timeOfDay": "Uhrzeit",
        "harm.scale": "Skala",
        "harm.scalePct": "% der Grundschwingung",
        "harm.scaleAbs": "Absolut (V / A)",
        "harm.orders": "Angezeigte Ordnungen",
        "harm.range": "Ordnungen 2–{n}",
        "harm.back": "Zurück zum Spektrum",
        "harm.viewAvg": "Mittelwert im Zeitraum",
        "harm.viewMax": "Maximum im Zeitraum",
        "harm.viewAt": "um {time}",
        "harm.viewSelected": "gewählter Zeitpunkt",
        "harm.noData": "In diesem Zeitraum wurden keine Oberschwingungen gemessen.",
        "harm.timeAveraged": "Nur für Zeiträume bis 8 Tage, in denen die 10-Minuten-Werte angezeigt werden",
        "harm.limit": "EN-50160-Grenzwert",
        "harm.spectrumTitle": "{measurement} – Spektrum",
        "harm.clickHint": "Balken anklicken, um diese Oberschwingung im Zeitverlauf zu sehen",
        "harm.limitHint": " · rote Markierungen: EN-50160-Grenzwerte (Richtwert, die Norm nutzt 95-%-Wochenwerte)",
        "harm.pctOfH1": "% von H1",
        "harm.tooltipTitle": "Oberschwingung H{order} ({freq} Hz) · {view}",
        "harm.aboveLimitMark": "⚠ über Grenzwert",
        "harm.axisPct": "% der Grundschwingung (H1)",
        "harm.statusSpectrum": "{count} 10-Minuten-Intervalle · Ordnungen H2–H{max} · {view}",
        "harm.trendTitle": "{measurement} – H{order} ({freq} Hz) im Zeitverlauf",
        "harm.trendLimit": "Gestrichelte Linie: EN-50160-Grenzwert für H{order} ({limit})",
        "harm.tenMinValues": "10-Minuten-Werte",
        "harm.trendAxisPct": "H{order} in % von H1",
        "harm.intervals": "Intervalle",
        "harm.aboveLimit": "Über Grenzwert",
        "harm.ofCount": "{count} von {total}",
        "harm.statusTrend": "{count} Punkte ({resolution}) · H{order}",
        "harm.aboveEN": "Über EN 50160",
        "harm.none": "Keine",
        "harm.indicative": "Richtwert",
        "harm.limits": "Grenzwerte",
        "harm.limitsNote": "Abhängig vom Bemessungsstrom (IEEE 519)",
        "harm.largest": "Größte Oberschwingung",
        "harm.fundamental": "Grundschwingung (H1)",

        "zoom.reset": "Zoom zurücksetzen",
        "zoom.hint": "Zoom: Bereich im Diagramm aufziehen oder Strg + Mausrad · Umschalt + Ziehen zum Verschieben · Doppelklick setzt zurück",

        "footer": "Energiemanagement-Dashboard | Netzqualität Campus"
    }
};

// Number and date formats per language
const LOCALES = { en: "en-GB", de: "de-DE" };


function currentLanguage() {
    return document.documentElement.lang === "de" ? "de" : "en";
}


function currentLocale() {
    return LOCALES[currentLanguage()];
}


// Text for a key; {name} placeholders are filled from params
function t(key, params = {}) {
    const text = TEXTS[currentLanguage()][key] ?? TEXTS.en[key] ?? key;

    return text.replace(/\{(\w+)\}/g, (match, name) =>
        params[name] !== undefined ? params[name] : match);
}


// Pick the current language from a {en, de} pair (used for measurement names)
function localized(label) {
    return typeof label === "string" ? label : (label[currentLanguage()] ?? label.en);
}


// Fill the fixed texts of index.html:
// data-i18n -> text, data-i18n-aria -> aria-label, data-i18n-n -> {n}
function applyStaticTexts() {
    document.title = t("page.title");

    document.querySelectorAll("[data-i18n]").forEach(element => {
        element.textContent = t(element.dataset.i18n, { n: element.dataset.i18nN });
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(element => {
        element.setAttribute("aria-label", t(element.dataset.i18nAria));
    });

    document.querySelectorAll("#languageToggle button").forEach(button => {
        const active = button.dataset.language === currentLanguage();
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}


function saveLanguage(language) {
    document.documentElement.lang = language;
    try { localStorage.setItem("language", language); } catch (error) { /* private mode */ }
}


applyStaticTexts();
