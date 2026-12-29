import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as bridge from '../bridge.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { isLoopback, normalizeBridgeUrl } = bridge;

// Just enough of jQuery to remember each selector's value, text and handlers.
const elements = new Map();
function $(selector) {
    if (!elements.has(selector)) {
        const el = { value: '', label: '', handlers: {} };
        el.val = (value) => (value === undefined ? el.value : ((el.value = value), el));
        el.text = (label) => ((el.label = label), el);
        el.on = (event, handler) => ((el.handlers[event] = handler), el);
        el.append = el.toggleClass = () => el;
        elements.set(selector, el);
    }
    return elements.get(selector);
}

const st = await loadExtension({ $ });

test('tidies the typed URL', () => {
    assert.equal(normalizeBridgeUrl('  http://127.0.0.1:8020//  '), 'http://127.0.0.1:8020');
    assert.equal(normalizeBridgeUrl('https://example.com/nat20/'), 'https://example.com/nat20');
    assert.equal(normalizeBridgeUrl('  '), 'http://127.0.0.1:8020');
    assert.equal(normalizeBridgeUrl(undefined), 'http://127.0.0.1:8020');
});

test('refuses what is not an http(s) URL', () => {
    for (const bad of ['localhost:8020', '/api', '127.0.0.1:8020', 'ftp://127.0.0.1', 'http://']) {
        assert.throws(() => normalizeBridgeUrl(bad), /must be an http:\/\/ or https:\/\/ address/, bad);
    }
});

test('knows this machine from another', () => {
    for (const url of ['http://127.0.0.1:8020', 'http://127.9.8.7', 'http://localhost:1', 'http://[::1]:8020']) {
        assert.equal(isLoopback(url), true, url);
    }
    for (const url of ['http://192.168.1.5:8020', 'http://127.0.0.1.example.com', 'http://localhost.example.com']) {
        assert.equal(isLoopback(url), false, url);
    }
});

test('a command uses the tidied URL, and sends nothing to a bad one', async () => {
    const urls = [];
    globalThis.fetch = async (url) => {
        urls.push(url);
        return { ok: true, status: 200, json: async () => ({ total: 1 }) };
    };
    st.context.extensionSettings.nat20 = { bridgeUrl: ' http://127.0.0.1:8020// ' };
    await st.call('nat20-roll', {}, '1d1');

    st.context.extensionSettings.nat20.bridgeUrl = '/relative';
    const { posted } = await st.call('nat20-roll', {}, '1d1');

    assert.deepEqual(urls, ['http://127.0.0.1:8020/v1/roll']);
    assert.match(posted[0], /must be an http/);
});

test('the panel warns of a remote host and reports a bad URL', () => {
    fakeBridge(() => [200, {}]);
    const type = (value) => {
        $('#nat20_bridge_url').val(value);
        $('#nat20_bridge_url').handlers.input();
        $('#nat20_bridge_url').handlers.change();
    };

    type('http://192.168.1.5:8020');
    assert.equal($('#nat20_remote_notice').label, 'Character data will be sent to 192.168.1.5:8020.');

    type('http://localhost:8020');
    assert.equal($('#nat20_remote_notice').label, '');
    assert.equal($('#nat20_status').label, '');

    type('nonsense');
    assert.equal($('#nat20_remote_notice').label, '');
    assert.match($('#nat20_status').label, /must be an http/);
});
