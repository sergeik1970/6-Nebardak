const actions = new Set([
    "test_start",
    "test_complete",
    "questionnaire_complete",
    "layout_generated",
    "plan_png_export",
]);
const key = "stylefinder:pending-actions:v1";
const expiry = 24 * 60 * 60 * 1000;
type Pending = { id: string; action: string; created: number };
const pending = new Map<string, Pending>();
let initialized = false;
let sending = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let delay = 1000;

function save() {
    try {
        if (pending.size) sessionStorage.setItem(key, JSON.stringify(Array.from(pending.values())));
        else sessionStorage.removeItem(key);
    } catch {
        // Private browsing may allow only the in-memory queue.
    }
}

async function flush() {
    if (sending || !pending.size) return;
    sending = true;
    clearTimeout(retry);
    try {
        for (const [id, { action, created }] of Array.from(pending)) {
            if (Date.now() - created < expiry) {
                try {
                    const response = await fetch("/api/site-traffic/action", {
                        method: "POST",
                        credentials: "omit",
                        mode: "same-origin",
                        referrerPolicy: "origin",
                        keepalive: true,
                        headers: {
                            "Content-Type": "application/json",
                            "X-Requested-With": "stylefinder",
                        },
                        body: JSON.stringify({ id, action }),
                    });
                    // An unread error body would keep the request open.
                    await response.body?.cancel();
                    if (response.status !== 204 && response.status !== 400) continue;
                } catch {
                    continue;
                }
            }
            pending.delete(id);
            save();
        }
    } finally {
        sending = false;
        if (pending.size) {
            retry = setTimeout(flush, delay);
            delay = Math.min(delay * 2, 60000);
        } else delay = 1000;
    }
}

export function resumeSiteActions() {
    if (initialized || typeof window === "undefined") return;
    initialized = true;
    try {
        const saved: Pending[] = JSON.parse(sessionStorage.getItem(key) || "[]");
        for (const item of saved) {
            if (
                actions.has(item.action) &&
                /^[a-f0-9-]{36}$/.test(item.id) &&
                Number.isFinite(item.created)
            ) {
                pending.set(item.id, item);
            }
        }
    } catch {
        // Ignore inaccessible or corrupt storage.
    }
    window.addEventListener("online", flush);
    window.addEventListener("pageshow", flush);
    void flush();
}

function receiptId() {
    if (window.crypto.randomUUID) return window.crypto.randomUUID();
    // Older mobile WebViews have secure random bytes but no randomUUID().
    const bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20),
    ].join("-");
}

// No goal parameters, answers, cookies, account identifiers or project URLs.
export function recordSiteAction(action: string) {
    if (typeof window === "undefined" || !actions.has(action)) return;
    if (process.env.NEXT_PUBLIC_STATIC_EXPORT === "true") return;
    resumeSiteActions();
    const id = receiptId();
    pending.set(id, { id, action, created: Date.now() });
    save();
    void flush();
}
