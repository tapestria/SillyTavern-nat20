import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();

let requests;
beforeEach(() => {
    st.context.extensionSettings.nat20 = { roster: {} };
    requests = fakeBridge(() => [200, { slug: 'hb-x' }]);
});

test('an unknown homebrew category is refused without calling the bridge', async () => {
    const { posted } = await st.call('nat20-homebrew-import', { category: 'nope/..' }, '{"name":"x"}');

    assert.match(posted[0], /unknown category "nope\/\.\." — use one of: spells, items, monsters/);
    assert.equal(requests.length, 0);
});

test('a known category is imported', async () => {
    await st.call('nat20-homebrew-import', { category: ' feats ' }, '{"name":"x"}');

    assert.deepEqual(requests.map((r) => r.path), ['/v1/homebrew/feats']);
});

test('the help and the JSON error put category= before the JSON', async () => {
    assert.match(st.commands.get('nat20-homebrew-import').helpString, /\/nat20-homebrew-import category=items \{/);

    const { posted } = await st.call('nat20-homebrew-import', {}, 'not json');

    assert.match(posted[0], /\/nat20-homebrew-import category=items \{/);
});

test('a class slug from imported JSON stays one path segment', async () => {
    st.context.extensionSettings.nat20.roster = {
        X: {
            name: 'X', entity_id: 'char:x', build: {}, hp_current: 1, hp_max: 2,
            character_level: 1, class_slug: 'a/b?c', skill_proficiencies: [], save_proficiencies: [],
        },
    };

    await st.call('nat20-rest', { pc: 'X' }, 'long');

    assert.equal(requests[0].path, '/v1/srd/classes/a%2Fb%3Fc');
});

test('/nat20-roll without dice says what it needs', async () => {
    const st = await loadExtension();
    const requests = fakeBridge(() => [200, { total: 0 }]);

    const { result, posted } = await st.call('nat20-roll', {}, ' ');

    assert.match(posted[0], /\/nat20-roll needs dice/);
    assert.equal(result, '');
    assert.equal(requests.length, 0);
});
