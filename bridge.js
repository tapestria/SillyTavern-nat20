// The client for nat20-bridge and the settings that say where it is.

export const MODULE = 'nat20';

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:8020';
const DEFAULTS = { bridgeUrl: DEFAULT_BRIDGE_URL };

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
    const settings = { ...DEFAULTS, ...(extensionSettings[MODULE] ?? {}) };
    settings.roster = usableRoster(settings.roster);
    extensionSettings[MODULE] = settings;
    return settings;
}

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The saved roster, or an empty one if what was saved is not a roster: a
 * hand-edited or damaged settings file must not stop every command. An entry
 * that is not an object holds no character, so it is dropped.
 */
function usableRoster(saved) {
    if (!isPlainObject(saved)) return {};
    for (const [key, entry] of Object.entries(saved)) {
        if (!isPlainObject(entry)) delete saved[key];
    }
    return saved;
}

export function saveSettings() {
    getCtx().saveSettingsDebounced();
}

/**
 * The base URL to put a route after: the typed one without surrounding space
 * or trailing slashes, or the default when nothing was typed.
 * @param {string} text
 * @throws {Error} When it is not an http(s) URL. A relative one would send
 *   requests, and the roster in them, to the SillyTavern server itself.
 */
export function normalizeBridgeUrl(text) {
    const typed = String(text ?? '').trim();
    if (!typed) return DEFAULT_BRIDGE_URL;
    let url;
    try {
        url = new URL(typed);
    } catch {
        url = null;
    }
    if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
        throw new Error(`Bridge URL "${typed}" must be an http:// or https:// address, e.g. ${DEFAULT_BRIDGE_URL}`);
    }
    return url.href.replace(/\/+$/, '');
}

/** Whether a normalised URL points at this machine. */
export function isLoopback(url) {
    const { hostname } = new URL(url);
    return hostname === 'localhost' || hostname === '[::1]' || /^127(\.\d+){3}$/.test(hostname);
}

// A bridge that accepts a connection and never answers must not leave a
// command pending. A combat route gets longer: the engine may be working.
const TIMEOUT_MS = 10_000;
const COMBAT_TIMEOUT_MS = 60_000;

/**
 * One request and its JSON body, abandoned after `timeoutMs`.
 * @returns {Promise<{resp: Response, data: unknown}>} `data` is null when the
 *   body is not JSON.
 * @throws The fetch's own error on a network failure; an error with
 *   `timedOut` set when the time ran out.
 */
async function send(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const resp = await fetch(url, { ...init, signal: controller.signal });
        const data = await resp.json().catch((err) => {
            if (err instanceof SyntaxError) return null;
            throw err;
        });
        return { resp, data };
    } catch (err) {
        if (!controller.signal.aborted) throw err;
        throw Object.assign(new Error(`nat20-bridge did not answer within ${timeoutMs / 1000} s (${url})`),
            { timedOut: true });
    } finally {
        clearTimeout(timer);
    }
}

/** Whether `GET /v1/health` at this address answers at all. */
async function answersHealth(base) {
    try {
        const { resp } = await send(`${base}/v1/health`, { method: 'GET' }, TIMEOUT_MS);
        return resp.ok;
    } catch {
        return false;
    }
}

/**
 * What a request that failed below HTTP means. The bridge's 500 replies carry
 * no CORS header, so a browser reports them as a network failure too; a health
 * probe tells that apart from a bridge that is not there.
 */
async function networkError(base, path) {
    if (path !== '/v1/health' && await answersHealth(base)) {
        return Object.assign(new Error('the bridge is running but this request failed ' +
            '(a server error; see the bridge\'s terminal)'), { serverFault: true });
    }
    return new Error(`nat20-bridge unreachable at ${base + path} — is \`nat20-bridge\` running?`);
}

/**
 * Calls the nat20-bridge REST API.
 * @param {string} path Path under /v1, e.g. "/v1/health".
 * @param {{method?: string, body?: object}} [options]
 * @returns {Promise<object>} Parsed JSON object of a 2xx reply.
 * @throws {Error} With the bridge's `detail` message and the HTTP `status`, or
 *   a message saying how the request failed. `serverFault` is set when the
 *   bridge is up but the request died without a readable reply.
 */
export async function bridgeFetch(path, { method = 'GET', body } = {}) {
    const base = normalizeBridgeUrl(getSettings().bridgeUrl);
    const url = base + path;
    const init = {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    };
    let reply;
    try {
        reply = await send(url, init, path.startsWith('/v1/combat') ? COMBAT_TIMEOUT_MS : TIMEOUT_MS);
    } catch (err) {
        if (err.timedOut) throw err;
        throw await networkError(base, path);
    }
    const { resp, data } = reply;
    if (!resp.ok) {
        const err = new Error(formatDetail(data?.detail) ?? `bridge error ${resp.status}`);
        err.status = resp.status;
        throw err;
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(`unexpected reply from ${url} — is this URL really nat20-bridge?`);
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
