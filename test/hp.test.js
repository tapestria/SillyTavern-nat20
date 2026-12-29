import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as rosterModule from '../roster.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { partyLine, writeBackHp } = rosterModule;
const st = await loadExtension();
const roster = () => st.context.extensionSettings.nat20.roster;

let requests;
let refuseStart;
let fights = 0;
beforeEach(() => {
    refuseStart = false;
    st.context.extensionSettings.nat20 = {
        roster: {
            Brom: { name: 'Brom', entity_id: 'char:brom', build: {}, hp_current: 44, hp_max: 44, summary: 'Brom — lvl 5 human fighter, HP 44/44, AC 16, slots {}' },
        },
    };
    requests = fakeBridge((method, path) => {
        if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
        if (path === '/v1/combat') return refuseStart ? [422, { detail: 'no' }] : [200, { combat_id: `c${++fights}` }];
        if (path.endsWith('/end')) return [200, { outcome: { ended_reason: 'forced', residual_hp: { 'char:brom': 34 } } }];
        return [200, { order: [{ entity_id: 'char:brom', name: 'Brom', hp: 34 }] }];
    });
});

test('writes residual HP to the matching entries, within 0 and the maximum', () => {
    const stored = {
        A: { entity_id: 'char:a', hp_current: 9, hp_max: 9 },
        B: { entity_id: 'char:b', hp_current: 9, hp_max: 9 },
        C: { entity_id: 'char:c', hp_current: 9, hp_max: 9 },
    };

    const written = writeBackHp(stored, { 'char:a': -3, 'char:b': 40, 'mon:x-1': 2 });

    assert.deepEqual(Object.values(stored).map((e) => e.hp_current), [0, 9, 9]);
    assert.equal(written.length, 2);
    assert.deepEqual(writeBackHp(stored, undefined), []);
});

test('the party line shows current HP, not the HP at validation', () => {
    assert.equal(partyLine({ summary: 'B — lvl 1 human fighter, HP 12/12, AC 10, slots {}', hp_current: 0, hp_max: 12 }),
        'B — lvl 1 human fighter, HP 0/12, AC 10, slots {}');
});

test('/nat20-end keeps the damage', async () => {
    await st.call('nat20-fight', {}, 'goblin-warrior');

    const { posted } = await st.call('nat20-end');

    assert.match(posted[0], /HP after the fight: Brom 34\/44/);
    assert.equal(roster().Brom.hp_current, 34);
    assert.match((await st.call('nat20-party')).posted[0], /HP 34\/44, AC 16/);
    await st.call('nat20-fight', {}, 'goblin-warrior');
    assert.equal(requests.findLast((r) => r.path === '/v1/combat').body.party[0].hp_current, 34);
});

test('a fight replaced by another passes its damage on and keeps it', async () => {
    await st.call('nat20-fight', {}, 'goblin-warrior');

    const { posted } = await st.call('nat20-fight', {}, 'goblin-warrior');

    assert.equal(requests.findLast((r) => r.path === '/v1/combat').body.party[0].hp_current, 34);
    assert.match(posted[0], /Previous combat ended — forced\nHP after the fight: Brom 34\/44/);
    assert.equal(roster().Brom.hp_current, 34);
    await st.call('nat20-end');
});

test('a refused start leaves the fight and the roster as they were', async () => {
    await st.call('nat20-fight', {}, 'goblin-warrior');
    refuseStart = true;

    await st.call('nat20-fight', {}, 'goblin-warrior');

    assert.equal(roster().Brom.hp_current, 44);
    assert.equal(requests.filter((r) => r.path.endsWith('/end')).length, 0);
    await st.call('nat20-end');
});
