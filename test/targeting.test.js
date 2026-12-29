import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderStatus, resolveTarget } from '../combat.js';

const row = (entity_id, name, dead = false) => ({ entity_id, name, dead, hp: dead ? 0 : 5, max_hp: 5, conditions: [] });

test('a prefix shared with the dead means the living one', () => {
    const order = [row('g2', 'Goblin Warrior 2', true), row('g1', 'Goblin Warrior 1')];

    assert.deepEqual(resolveTarget(order, 'goblin'), { entityId: 'g1' });
});

test('only the living are listed as ambiguous', () => {
    const order = [row('g1', 'Goblin 1', true), row('g2', 'Goblin 2'), row('g3', 'Goblin 3')];

    assert.deepEqual(resolveTarget(order, 'goblin'), { error: 'ambiguous target "goblin" — matches: Goblin 2, Goblin 3' });
});

test('a whole name shared with the dead means the living one', () => {
    const order = [row('a', 'Bandit', true), row('b', 'Bandit'), row('c', 'Bandit Captain')];

    assert.deepEqual(resolveTarget(order, 'bandit'), { entityId: 'b' });
});

test('the dead match when nobody living does, and an id always does', () => {
    const order = [row('g1', 'Goblin 1', true), row('g2', 'Goblin 2'), row('o', 'Ogre', true)];

    assert.deepEqual(resolveTarget(order, 'ogre'), { entityId: 'o' });
    assert.deepEqual(resolveTarget(order, 'g1'), { entityId: 'g1' });
});

test('a | in a name or condition does not break the status row', () => {
    const table = renderStatus({ round_number: 1, order: [{ ...row('a', 'Élan|x'), conditions: ['a|b'] }] });

    assert.match(table, /\| Élan\\\|x \| 5\/5 \| a\\\|b \|/);
});
