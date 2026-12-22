import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();

for (const saved of [null, 'x', []]) {
    test(`a saved roster of ${JSON.stringify(saved)} counts as empty and can be added to`, async () => {
        fakeBridge(() => [200, { member: { entity_id: 'char:brom', hp_max: 12, character_level: 1 }, summary: 'Brom' }]);
        st.context.extensionSettings.nat20 = { roster: saved };

        assert.match((await st.call('nat20-party')).posted[0], /roster is empty/);
        await st.call('nat20-pc', { name: 'Brom', class: 'fighter', species: 'human', level: '1' });

        const { roster } = st.context.extensionSettings.nat20;
        assert.equal(JSON.parse(JSON.stringify(roster)).Brom.hp_max, 12);
    });
}

test('a roster entry that is not a character is dropped and the others are kept', async () => {
    const brom = { name: 'Brom', entity_id: 'char:brom', summary: 'Brom — lvl 1 human fighter' };
    st.context.extensionSettings.nat20 = { roster: { Gone: null, Brom: brom } };

    const { posted } = await st.call('nat20-party');

    assert.match(posted[0], /Brom — lvl 1/);
    assert.deepEqual(st.context.extensionSettings.nat20.roster, { Brom: brom });
});
