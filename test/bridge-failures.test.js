import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();
const { bridgeFetch } = st.exports;

beforeEach(() => {
    st.context.extensionSettings.nat20 = { roster: {} };
});

// A fetch that never answers, and gives up only when told to.
const hang = (url, { signal } = {}) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});

// A fetch that fails below HTTP for every path but, optionally, the health check.
const failing = ({ healthUp }) => {
    const paths = [];
    globalThis.fetch = async (url) => {
        const { pathname } = new URL(url);
        paths.push(pathname);
        if (healthUp && pathname === '/v1/health') {
            return { ok: true, status: 200, json: async () => ({ bridge: '0.8.6' }) };
        }
        throw new TypeError('fetch failed');
    };
    return paths;
};

for (const [path, seconds] of [['/v1/roll', 10], ['/v1/combat/abc/intent', 60]]) {
    test(`gives up on ${path} after ${seconds} s`, async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        globalThis.fetch = hang;
        let outcome = 'pending';
        bridgeFetch(path).catch((err) => { outcome = err.message; });
        const settle = () => new Promise((resolve) => setImmediate(resolve));

        t.mock.timers.tick(seconds * 1000 - 1);
        await settle();
        assert.equal(outcome, 'pending');

        t.mock.timers.tick(1);
        await settle();
        assert.match(outcome, new RegExp(`did not answer within ${seconds} s`));
    });
}

test('a network failure with the health check up is a server error', async () => {
    const paths = failing({ healthUp: true });

    await assert.rejects(bridgeFetch('/v1/roll'), (err) => err.serverFault === true
        && /running but this request failed/.test(err.message));
    assert.deepEqual(paths, ['/v1/roll', '/v1/health']);
});

test('a network failure with the health check down is an unreachable bridge', async () => {
    const paths = failing({ healthUp: false });

    await assert.rejects(bridgeFetch('/v1/roll'), /unreachable at .*\/v1\/roll/);
    assert.deepEqual(paths, ['/v1/roll', '/v1/health']);
});

test('a failed health check is not probed again', async () => {
    const paths = failing({ healthUp: false });

    await assert.rejects(bridgeFetch('/v1/health'), /unreachable/);
    assert.deepEqual(paths, ['/v1/health']);
});

test('/nat20-next keeps its retry-or-end hint on a server error', async () => {
    fakeBridge((method, path) => {
        if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
        if (path === '/v1/combat') return [200, { combat_id: 'c1' }];
        return [200, { order: [] }];
    });
    st.context.extensionSettings.nat20.roster = { Brom: { name: 'Brom', entity_id: 'char:brom', build: {} } };
    await st.call('nat20-fight', {}, 'goblin-warrior');
    failing({ healthUp: true });

    const { posted } = await st.call('nat20-next');

    assert.match(posted[0], /running but this request failed.*retry \/nat20-next, or \/nat20-end/);
});

for (const [label, json] of [
    ['not JSON', async () => { throw new SyntaxError('bad'); }],
    ['a JSON array', async () => []],
    ['JSON null', async () => null],
]) {
    test(`a 2xx reply that is ${label} is an error`, async () => {
        globalThis.fetch = async () => ({ ok: true, status: 200, json });

        const { posted } = await st.call('nat20-roll', {}, '1d20');

        assert.match(posted[0], /unexpected reply .* is this URL really nat20-bridge\?/);
    });
}

test('/nat20-lookup moves on from a 404', async () => {
    const requests = fakeBridge((method, path) => (path === '/v1/srd/monsters/ogre'
        ? [200, { name: 'Ogre' }]
        : [404, { detail: 'unknown slug' }]));

    const { result } = await st.call('nat20-lookup', {}, 'ogre');

    assert.equal(result, 'Ogre');
    assert.equal(requests.length, 3);
});

test('/nat20-lookup reports any other failure once and stops', async () => {
    const requests = fakeBridge(() => [500, { detail: 'boom' }]);

    const { posted } = await st.call('nat20-lookup', {}, 'ogre');

    assert.deepEqual(posted, ['⚠️ nat20: boom']);
    assert.equal(requests.length, 1);
});
