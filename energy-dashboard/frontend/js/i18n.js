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

        "kpi.latest": "Latest value",
        "kpi.lastMeasurement": "Last measurement",
        "kpi.average": "Average",
        "kpi.maximum": "Maximum",
        "kpi.selectedDay": "Selected day",
        "kpi.count": "Measurements",
        "kpi.dataPoints": "Data points",

        "day.title": "Select Day",
        "day.previous": "Previous day",
        "day.next": "Next day",
        "day.loading": "Loading...",
        "day.noData": "No data",

        "chart.measurement": "Measurement",
        "chart.hint": "Use the buttons to show or hide lines",
        "series.total": "Total",
        "series.notMeasured": "Not measured by this meter",

        "status.loading": "Loading measurements...",
        "status.loadedOne": "{points} measurements loaded ({lines} line)",
        "status.loadedMany": "{points} measurements loaded ({lines} lines)",
        "status.noDay": "No measurements for this day.",
        "status.noData": "No measurements available.",
        "error.meters": "Error loading meters.",
        "error.parameters": "Error loading measurement parameters.",
        "error.measurements": "Error loading measurements.",

        "harm.viewGroup": "Values shown",
        "harm.avg": "Daily average",
        "harm.max": "Daily maximum",
        "harm.time": "At time",
        "harm.timeOfDay": "Time of day",
        "harm.scale": "Scale",
        "harm.scalePct": "% of fundamental",
        "harm.scaleAbs": "Absolute (V / A)",
        "harm.orders": "Orders shown",
        "harm.range": "Orders 2–{n}",
        "harm.back": "Back to spectrum",
        "harm.viewAvg": "daily average",
        "harm.viewMax": "daily maximum",
        "harm.viewAt": "at {time}",
        "harm.viewSelected": "selected time",
        "harm.noData": "No harmonics measured on this day.",
        "harm.limit": "EN 50160 limit",
        "harm.spectrumTitle": "{measurement} – spectrum",
        "harm.clickHint": "Click a bar to see that harmonic over the day",
        "harm.limitHint": " · red marks: EN 50160 limits (indicative, the standard uses weekly 95 % values)",
        "harm.pctOfH1": "% of H1",
        "harm.tooltipTitle": "Harmonic H{order} ({freq} Hz) · {view}",
        "harm.aboveLimitMark": "⚠ above limit",
        "harm.axisPct": "% of fundamental (H1)",
        "harm.statusSpectrum": "{count} ten-minute intervals · orders H2–H{max} · {view}",
        "harm.trendTitle": "{measurement} – H{order} ({freq} Hz) over the day",
        "harm.trendLimit": "Dashed line: EN 50160 limit for H{order} ({limit})",
        "harm.tenMinValues": "10-minute values",
        "harm.tenMinIntervals": "10-minute intervals",
        "harm.trendAxisPct": "H{order} in % of H1",
        "harm.intervals": "Intervals",
        "harm.aboveLimit": "Above limit",
        "harm.ofCount": "{count} of {total}",
        "harm.statusTrend": "{count} ten-minute intervals · H{order}",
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

        "kpi.latest": "Aktueller Wert",
        "kpi.lastMeasurement": "Letzte Messung",
        "kpi.average": "Mittelwert",
        "kpi.maximum": "Maximum",
        "kpi.selectedDay": "Gewählter Tag",
        "kpi.count": "Messwerte",
        "kpi.dataPoints": "Datenpunkte",

        "day.title": "Tag auswählen",
        "day.previous": "Vorheriger Tag",
        "day.next": "Nächster Tag",
        "day.loading": "Wird geladen...",
        "day.noData": "Keine Daten",

        "chart.measurement": "Messgröße",
        "chart.hint": "Linien über die Schaltflächen ein- und ausblenden",
        "series.total": "Gesamt",
        "series.notMeasured": "Von dieser Messstelle nicht gemessen",

        "status.loading": "Messwerte werden geladen...",
        "status.loadedOne": "{points} Messwerte geladen ({lines} Linie)",
        "status.loadedMany": "{points} Messwerte geladen ({lines} Linien)",
        "status.noDay": "Keine Messwerte für diesen Tag.",
        "status.noData": "Keine Messwerte vorhanden.",
        "error.meters": "Fehler beim Laden der Messstellen.",
        "error.parameters": "Fehler beim Laden der Messparameter.",
        "error.measurements": "Fehler beim Laden der Messwerte.",

        "harm.viewGroup": "Angezeigte Werte",
        "harm.avg": "Tagesmittelwert",
        "harm.max": "Tagesmaximum",
        "harm.time": "Zeitpunkt",
        "harm.timeOfDay": "Uhrzeit",
        "harm.scale": "Skala",
        "harm.scalePct": "% der Grundschwingung",
        "harm.scaleAbs": "Absolut (V / A)",
        "harm.orders": "Angezeigte Ordnungen",
        "harm.range": "Ordnungen 2–{n}",
        "harm.back": "Zurück zum Spektrum",
        "harm.viewAvg": "Tagesmittelwert",
        "harm.viewMax": "Tagesmaximum",
        "harm.viewAt": "um {time}",
        "harm.viewSelected": "gewählter Zeitpunkt",
        "harm.noData": "An diesem Tag wurden keine Oberschwingungen gemessen.",
        "harm.limit": "EN-50160-Grenzwert",
        "harm.spectrumTitle": "{measurement} – Spektrum",
        "harm.clickHint": "Balken anklicken, um diese Oberschwingung im Tagesverlauf zu sehen",
        "harm.limitHint": " · rote Markierungen: EN-50160-Grenzwerte (Richtwert, die Norm nutzt 95-%-Wochenwerte)",
        "harm.pctOfH1": "% von H1",
        "harm.tooltipTitle": "Oberschwingung H{order} ({freq} Hz) · {view}",
        "harm.aboveLimitMark": "⚠ über Grenzwert",
        "harm.axisPct": "% der Grundschwingung (H1)",
        "harm.statusSpectrum": "{count} 10-Minuten-Intervalle · Ordnungen H2–H{max} · {view}",
        "harm.trendTitle": "{measurement} – H{order} ({freq} Hz) im Tagesverlauf",
        "harm.trendLimit": "Gestrichelte Linie: EN-50160-Grenzwert für H{order} ({limit})",
        "harm.tenMinValues": "10-Minuten-Werte",
        "harm.tenMinIntervals": "10-Minuten-Intervalle",
        "harm.trendAxisPct": "H{order} in % von H1",
        "harm.intervals": "Intervalle",
        "harm.aboveLimit": "Über Grenzwert",
        "harm.ofCount": "{count} von {total}",
        "harm.statusTrend": "{count} 10-Minuten-Intervalle · H{order}",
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
