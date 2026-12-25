// auth.js — session token management for PQ Monitor

const TOKEN_KEY = "pq_token";
const USER_KEY  = "pq_user";

function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
}

function getUser() {
    try {
        return JSON.parse(sessionStorage.getItem(USER_KEY) || "null");
    } catch {
        return null;
    }
}

function setSession(token, username, role) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify({ username, role }));
}

function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
}

// Guard used at the top of every protected page — redirects to /login if no token
function checkAuth() {
    if (!getToken()) {
        window.location.href = "/login";
        return false;
    }
    return true;
}

async function logout() {
    const token = getToken();
    if (token) {
        try {
            await fetch("/api/logout", {
                method: "POST",
                headers: { "Authorization": "Bearer " + token }
            });
        } catch (_) {}
    }
    clearSession();
    window.location.href = "/login";
}

/**
 * Called once per page after auth check.  Beyond wiring up the nav bar it also:
 *  - starts the live clock in the topbar
 *  - fires the audit "screen_open" event for this page
 *  - polls /api/alarms every 60 s and updates the nav alarm badge
 * Returns a promise that resolves once the audit event is sent (or silently fails).
 */
function initNav() {
    const user = getUser();
    if (!user) return Promise.resolve();

    const usernameEl = document.getElementById("nav-username");
    if (usernameEl) usernameEl.textContent = user.username;

    const roleEl = document.getElementById("nav-role");
    if (roleEl) {
        roleEl.textContent = user.role;
        roleEl.className   = "role-badge role-" + user.role.toLowerCase();
    }

    // Highlight current page (works for sidebar-link and nav-link)
    const page = window.location.pathname.replace("/", "") || "dashboard";
    document.querySelectorAll("[data-page]").forEach(link => {
        link.classList.toggle("active", link.dataset.page === page);
    });

    // Hide admin and audit links for non-admins
    if (user.role !== "Admin") {
        ["admin", "audit"].forEach(p => {
            const link = document.querySelector(`[data-page="${p}"]`);
            if (link) link.style.display = "none";
        });
    }

    // Live clock
    function tick() {
        const el = document.getElementById("topbarClock");
        if (!el) return;
        el.textContent = new Date().toLocaleTimeString("de-DE", {
            timeZone: "Europe/Berlin",
            hour: "2-digit", minute: "2-digit", second: "2-digit"
        });
    }
    tick();
    setInterval(tick, 1000);

    // Log screen open — returns promise so callers can await it if needed
    let _auditReady = Promise.resolve();
    if (typeof api !== "undefined" && api.auditEvent) {
        _auditReady = api.auditEvent("screen_open", page).catch(() => {});
    }

    // Alarm badge — keep nav count fresh on every page
    if (typeof api !== "undefined") {
        const _refreshBadge = () => {
            api.alarms().then(d => {
                const b = document.getElementById("alarmBadge");
                if (!b) return;
                const n = d?.count ?? 0;
                b.textContent = n;
                b.hidden = n === 0;
            }).catch(() => {});
        };
        _refreshBadge();
        setInterval(_refreshBadge, 60_000);
    }

    return _auditReady;
}

function getAuthHeaders() {
    const token = getToken();
    return token ? { "Authorization": "Bearer " + token } : {};
}
