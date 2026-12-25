// api.js — all backend API calls for PQ Monitor

/**
 * Central fetch wrapper used by all api.* methods.
 * Automatically attaches the Bearer token from sessionStorage.
 * On 401 it clears the session and redirects to /login — callers never
 * need to handle unauthenticated responses themselves.
 */
async function apiFetch(url, options = {}) {
    const token = getToken();
    const resp = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { "Authorization": "Bearer " + token } : {}),
            ...options.headers,
        },
    });

    if (resp.status === 401) {
        clearSession();
        window.location.href = "/login";
        return null;
    }

    if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`${resp.status}: ${text}`);
    }

    return resp.json();
}

const api = {
    // Auth
    login(username, password) {
        return fetch("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password }),
        }).then(r => r.json().then(data => {
            if (!r.ok) return Promise.reject(data);
            return data;
        }));
    },

    logout:  ()                       => apiFetch("/api/logout", { method: "POST" }),
    me:      ()                       => apiFetch("/api/me"),
    users:   ()                       => apiFetch("/api/users"),
    createUser: (username, password, role) => apiFetch("/api/users", {
        method: "POST",
        body: JSON.stringify({ username, password, role }),
    }),
    deleteUser:  (username) => apiFetch(`/api/users/${enc(username)}`, { method: "DELETE" }),
    unlockUser:  (username) => apiFetch(`/api/users/${enc(username)}/unlock`, { method: "POST" }),
    changePassword: (username, password) => apiFetch(`/api/users/${enc(username)}/password`, {
        method: "PATCH",
        body: JSON.stringify({ password }),
    }),
    changeMyPassword: (currentPassword, newPassword) => apiFetch("/api/me/password", {
        method: "PATCH",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    }),
    resetRequests:        ()              => apiFetch("/api/forgot-password/requests"),
    resolveResetRequest:  (id, password) => apiFetch(`/api/forgot-password/requests/${id}/resolve`, {
        method: "POST",
        body: JSON.stringify({ password }),
    }),

    // Data
    meters:       ()                              => apiFetch("/api/meters"),
    parameters:   (meter)                         => apiFetch(`/api/parameters?meter=${enc(meter)}`),
    days:         (meter, params)                 => apiFetch(`/api/days?meter=${enc(meter)}&parameters=${enc(params)}`),
    series:       (meter, params, day)            => apiFetch(`/api/series?meter=${enc(meter)}&parameters=${enc(params)}&day=${day}`),
    seriesRange:  (meter, params, start, end)    => apiFetch(`/api/series?meter=${enc(meter)}&parameters=${enc(params)}&start=${enc(start)}&end=${enc(end)}`),
    live:         ()                              => apiFetch("/api/live"),
    status:       ()                              => apiFetch("/api/status"),

    // Harmonics
    harmonicDays: (meter, kind)                   => apiFetch(`/api/harmonics/days?meter=${enc(meter)}&kind=${kind}`),
    harmonics:    (meter, kind, day)              => apiFetch(`/api/harmonics?meter=${enc(meter)}&kind=${kind}&day=${day}`),

    // Alarms
    alarms:       (meter = null)                  => apiFetch(`/api/alarms${meter ? "?meter=" + enc(meter) : ""}`),
    alarmEvents:  (acknowledged = false)           => apiFetch(`/api/alarms/events?acknowledged=${acknowledged}`),
    alarmAck:     (eventId)                        => apiFetch(`/api/alarms/events/${eventId}/acknowledge`, { method: "POST" }),

    // Audit
    audit:        (limit = 100)                   => apiFetch(`/api/audit?limit=${limit}`),
    auditEvent:   (action, detail)                => apiFetch("/api/audit/event", {
        method: "POST",
        body: JSON.stringify({ action, detail }),
    }),

    // Reports
    reportPQ:    (meter, start, end)  => apiFetch(`/api/reports/pq?meter=${enc(meter)}&start=${enc(start)}&end=${enc(end)}`),
    reportAlarm: (meters, start, end) => apiFetch(`/api/reports/alarm?meters=${enc(meters)}&start=${enc(start)}&end=${enc(end)}`),
    reportAudit: (start, end)         => apiFetch(`/api/reports/audit?start=${enc(start)}&end=${enc(end)}`),
};

// Shorthand to safely include user-supplied values in query strings
function enc(v) { return encodeURIComponent(v); }
