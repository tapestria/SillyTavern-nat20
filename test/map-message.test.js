import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();

test('the map is shown but kept out of the prompt; narration is not', async () => {
    fakeBridge((method, path) => {
        if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
        if (path === '/v1/combat') return [200, { combat_id: 'c1', narration: 'Battle is joined.' }];
        return [200, { round_number: 1, order: [], grid: { width: 2, height: 2 } }];
    });
    st.context.extensionSettings.nat20 = { roster: { Brom: { name: 'Brom', entity_id: 'char:brom', build: {} } } };

    await st.call('nat20-fight', {}, 'goblin-warrior');
    await st.call('nat20-status');
    await st.call('nat20-map');

    const hidden = st.context.chat.map((message) => [message.mes.slice(0, 2), message.is_system]);
    assert.deepEqual(hidden, [['Ba', false], ['📊', false], ['🗺', true]]);
});
