// A stand-in for the SillyTavern page: just enough of getContext(), jQuery and
// fetch to load index.js under Node and drive its slash commands.

/**
 * @param {object} [overrides]
 * @param {() => Promise<string>} [overrides.renderTemplate] Loads the panel.
 * @param {(selector: string) => object} [overrides.$] Stands in for jQuery.
 */
export async function loadExtension({ renderTemplate = async () => '', $: query } = {}) {
    const commands = new Map();
    const chat = [];
    const context = {
        extensionSettings: {},
        saveSettingsDebounced() {},
        chat,
        addOneMessage() {},
        async saveChat() {},
        renderExtensionTemplateAsync: renderTemplate,
        SlashCommandParser: { addCommandObject: (command) => commands.set(command.name, command) },
        SlashCommand: { fromProps: (props) => props },
        SlashCommandNamedArgument: { fromProps: (props) => props },
        ARGUMENT_TYPE: { STRING: 'string', NUMBER: 'number' },
    };
    const element = {};
    for (const method of ['append', 'val', 'on', 'text', 'toggleClass']) element[method] = () => element;
    let ready;
    globalThis.SillyTavern = { getContext: () => context };
    globalThis.$ = query ?? (() => element);
    globalThis.jQuery = (start) => { ready = start(); };

    const exports = await import('../../index.js');
    await ready;

    /** Runs a command and returns what it returned and what it posted to chat. */
    async function call(name, named = {}, unnamed = '') {
        const before = chat.length;
        const result = await commands.get(name).callback(named, unnamed);
        return { result, posted: chat.slice(before).map((message) => message.mes) };
    }

    return { commands, context, exports, call };
}

/**
 * Replaces fetch with a fake bridge.
 * @param {(method: string, path: string, body: object|undefined) => [number, object]} route
 * @returns {Array<{method: string, path: string, body: object|undefined}>} The requests made.
 */
export function fakeBridge(route) {
    const requests = [];
    globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
        const request = { method, path: new URL(url).pathname, body: body ? JSON.parse(body) : undefined };
        requests.push(request);
        const [status, data] = route(request.method, request.path, request.body);
        return { ok: status < 300, status, json: async () => data };
    };
    return requests;
}
