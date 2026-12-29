import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();

const view = {
    round_number: 2,
    current_actor: 'char:brom (Brom)',
    order: [
        { entity_id: 'char:brom', name: 'Brom', hp: 0, max_hp: 12, dead: false, conditions: ['unconscious'] },
        { entity_id: 'mon:goblin-warrior-1', name: 'Goblin Warrior 1', hp: 10, max_hp: 10, dead: false, conditions: [] },
    ],
};

let refusal = null;
const requests = fakeBridge((method, path) => {
    if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
    if (path === '/v1/combat') return [200, { combat_id: 'c1' }];
    if (method === 'POST' && refusal) return [422, { detail: refusal }];
    if (path.endsWith('/intent')) return [200, { narration: "Brom's turn ends." }];
    return [200, view];
});

st.context.extensionSettings.nat20 = {
    bridgeUrl: 'http://127.0.0.1:8020',
    roster: { Brom: { name: 'Brom', entity_id: 'char:brom', build: {}, hp_current: 12 } },
};

test('/nat20-pass needs a fight', async () => {
    const { posted } = await st.call('nat20-pass');

    assert.match(posted[0], /no active combat/);
});

test('/nat20-pass ends the turn of a character who cannot act', async () => {
    await st.call('nat20-fight', {}, 'goblin-warrior');

    const { posted } = await st.call('nat20-pass');

    const intent = requests.find((r) => r.path === '/v1/combat/c1/intent');
    assert.deepEqual(intent.body, { actor_id: 'char:brom', intent_type: 'pass' });
    assert.equal(posted[0], "Brom's turn ends.");
});

test('/nat20-pass takes pc= by name', async () => {
    requests.length = 0;

    await st.call('nat20-pass', { pc: 'brom' });

    const intent = requests.find((r) => r.path === '/v1/combat/c1/intent');
    assert.deepEqual(intent.body, { actor_id: 'char:brom', intent_type: 'pass' });
});

test('an incapacitated actor is told to pass', async () => {
    refusal = 'actor_incapacitated';

    const { posted } = await st.call('nat20-attack', { weapon: 'longsword' }, 'goblin');

    assert.match(posted[0], /cannot act/);
    assert.match(posted[0], /\/nat20-pass/);
});

test("/nat20-next on a party member's turn says so and names /nat20-pass", async () => {
    refusal = 'not_actor_turn';

    const { posted } = await st.call('nat20-next');

    assert.match(posted[0], /party member's turn/);
    assert.match(posted[0], /\/nat20-pass/);
});

test('other refusals are posted as the bridge wrote them', async () => {
    refusal = 'not_actor_turn';
    const attack = await st.call('nat20-attack', { weapon: 'longsword' }, 'goblin');
    assert.equal(attack.posted[0], '⚠️ nat20: not_actor_turn');

    refusal = 'no_slot_available';
    const next = await st.call('nat20-next');
    assert.equal(next.posted[0], '⚠️ nat20: no_slot_available');
});
