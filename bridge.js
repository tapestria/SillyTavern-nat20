// The client for nat20-bridge and the settings that say where it is.

export const MODULE = 'nat20';

const DEFAULTS = { bridgeUrl: 'http://127.0.0.1:8020', roster: {} };

/**
 * @returns {ReturnType<typeof SillyTavern.getContext>}
 */
export function getCtx() {
    return SillyTavern.getContext();
}

/**
 * Returns the persisted nat20 settings object, seeded with defaults on
 * first access. Mutating the returned object and calling `saveSettings()`
 * is how callers persist changes (matches ST's extensionSettings idiom).
 * @returns {{ bridgeUrl: string, roster: Record<string, object> }}
 */
export function getSettings() {
    const { extensionSettings } = getCtx();
    extensionSettings[MODULE] = { ...DEFAULTS, ...(extensionSettings[MODULE] ?? {}) };
    return extensionSettings[MODULE];
}

export function saveSettings() {
    getCtx().saveSettingsDebounced();
}

/**
 * Calls the nat20-bridge REST API.
 * @param {string} path Path under /v1, e.g. "/v1/health".
 * @param {{method?: string, body?: object}} [options]
 * @returns {Promise<object>} Parsed JSON body on 2xx.
 * @throws {Error} With the bridge's `detail` message (or a network-error
 *   message) on failure.
 */
export async function bridgeFetch(path, { method = 'GET', body } = {}) {
    const url = getSettings().bridgeUrl.replace(/\/$/, '') + path;
    let resp;
    try {
        resp = await fetch(url, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error(`nat20-bridge unreachable at ${url} — is \`nat20-bridge\` running?`);
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        const err = new Error(formatDetail(data.detail) ?? `bridge error ${resp.status}`);
        err.status = resp.status;
        throw err;
    }
    return data;
}

// A 422 for a body that doesn't validate carries FastAPI's list of errors
// ({loc, msg}) as `detail`; every other error carries a string.
export function formatDetail(detail) {
    if (!Array.isArray(detail)) return detail;
    return detail
        .map((e) => {
            const field = (e?.loc ?? []).filter((part) => part !== 'body').join('.');
            return field ? `${field}: ${e?.msg}` : String(e?.msg ?? JSON.stringify(e));
        })
        .join('; ');
}

// The oldest bridge this extension speaks to: 0.7.0 rolls every Initiative
// itself, refuses unknown intent keys, and reports summons and the grid.
const MIN_BRIDGE_VERSION = [0, 7, 0];

export function bridgeVersionOk(version) {
    const parts = String(version ?? '').split('.').map((p) => parseInt(p, 10));
    for (let i = 0; i < MIN_BRIDGE_VERSION.length; i++) {
        const part = Number.isNaN(parts[i]) || parts[i] === undefined ? 0 : parts[i];
        if (part !== MIN_BRIDGE_VERSION[i]) return part > MIN_BRIDGE_VERSION[i];
    }
    return true;
}

/**
 * Throws unless the bridge reports a version this extension speaks to; an
 * older bridge still starts a basic combat but answers later intents
 * differently, so the mismatch surfaces up front instead of mid-fight.
 */
export async function requireBridgeVersion() {
    const health = await bridgeFetch('/v1/health');
    if (!bridgeVersionOk(health.bridge)) {
        throw new Error(`nat20-bridge ${health.bridge} is too old — this extension needs ` +
            `${MIN_BRIDGE_VERSION.join('.')} or newer (\`uvx nat20-bridge@latest\`)`);
    }
    return health;
}

// Canonical SRD slugs are hyphen-separated (cure-wounds, magic-missile) and
// the bridge does exact slug matches — used for /nat20-lookup.
export function normalizeSlug(text) {
    return String(text).trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '');
}
