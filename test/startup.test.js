import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadExtension } from './support/st.js';

test('the commands register when the settings panel cannot load', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    const st = await loadExtension({ renderTemplate: async () => { throw new Error('404'); } });

    assert.equal(st.commands.size, 23);
    assert.match(errors.mock.calls[0].arguments[0], /settings panel/);
});
