import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();
const roster = () => st.context.extensionSettings.nat20.roster;
const carried = () => roster().Brom.build.equipment;

let requests;
let refuse;
beforeEach(() => {
    refuse = false;
    st.context.extensionSettings.nat20 = {
        roster: { Brom: { name: 'Brom', entity_id: 'char:brom', build: { equipment: ['shield'] }, hp_current: 5, hp_max: 12 } },
    };
    requests = fakeBridge((method, path, body) => {
        if (path === '/v1/srd/items/longsword' || path === '/v1/srd/items/shield') return [200, { slug: 'x' }];
        if (path.startsWith('/v1/srd/items/')) return [404, { detail: 'unknown items slug' }];
        if (refuse) return [422, { detail: 'refused' }];
        return [200, {
            member: { entity_id: body.entity_id, hp_max: 12, hp_current: body.hp_current, character_level: 1 },
            summary: 'Brom',
        }];
    });
});

const validations = () => requests.filter((r) => r.path === '/v1/party/validate');

test('refuses an item the bridge does not have', async () => {
    const { posted } = await st.call('nat20-equip', {}, 'Brom nope-item');

    assert.match(posted[0], /there is no item "nope-item"/);
    assert.deepEqual(carried(), ['shield']);
    assert.equal(validations().length, 0);
});

test('adds an item once', async () => {
    await st.call('nat20-equip', {}, 'Brom longsword');
    const again = await st.call('nat20-equip', {}, 'Brom Longsword');

    assert.deepEqual(carried(), ['shield', 'longsword']);
    assert.match(again.posted[0], /already has longsword/);
    assert.equal(validations().length, 1);
});

test('/nat20-unequip removes one item and re-validates', async () => {
    carried().push('longsword', 'longsword');

    await st.call('nat20-unequip', {}, 'Brom longsword');

    assert.deepEqual(carried(), ['shield', 'longsword']);
    assert.deepEqual(validations()[0].body.build.equipment, ['shield', 'longsword']);
    assert.equal(roster().Brom.hp_current, 5);
});

test('/nat20-unequip says when the item is not carried', async () => {
    const { posted } = await st.call('nat20-unequip', {}, 'Brom longsword');

    assert.match(posted[0], /Brom has no longsword/);
    assert.equal(requests.length, 0);
});

for (const [command, args] of [['nat20-equip', 'Brom longsword'], ['nat20-unequip', 'Brom shield']]) {
    test(`/${command} changes nothing when the bridge refuses the build`, async () => {
        refuse = true;

        const { posted } = await st.call(command, {}, args);

        assert.match(posted[0], /refused/);
        assert.deepEqual(carried(), ['shield']);
    });
}

test('takes a character name with a space in it', async () => {
    const sir = { name: 'Sir Brom', entity_id: 'char:sir-brom', build: { equipment: [] }, hp_current: 5, hp_max: 12 };
    roster()['Sir Brom'] = sir;

    await st.call('nat20-equip', {}, 'Sir Brom longsword');
    assert.deepEqual(sir.build.equipment, ['longsword']);

    await st.call('nat20-unequip', {}, 'sir brom  longsword');
    assert.deepEqual(sir.build.equipment, []);
});
