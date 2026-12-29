import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    currentActorId, describeRefusal, fallenSide, parseSlugAndTarget, projectPartyMember, renderStatus,
    resolveTarget,
} from '../combat.js';

const order = [
    { entity_id: 'char:bo', name: 'Bo' },
    { entity_id: 'char:bob', name: 'Bob' },
    { entity_id: 'mon:goblin-warrior-1', name: 'Goblin Warrior 1' },
    { entity_id: 'mon:goblin-warrior-2', name: 'Goblin Warrior 2' },
];

test('resolves a target by exact entity_id', () => {
    assert.deepEqual(resolveTarget(order, 'mon:goblin-warrior-2'), { entityId: 'mon:goblin-warrior-2' });
});

test('prefers a whole name over a prefix of a longer one', () => {
    assert.deepEqual(resolveTarget(order, 'bo'), { entityId: 'char:bo' });
});

test('resolves a unique name prefix', () => {
    assert.deepEqual(resolveTarget(order, 'goblin warrior 2'), { entityId: 'mon:goblin-warrior-2' });
    assert.deepEqual(resolveTarget(order.slice(0, 3), 'gob'), { entityId: 'mon:goblin-warrior-1' });
});

test('reports an ambiguous, unknown or empty target', () => {
    assert.match(resolveTarget(order, 'goblin').error, /ambiguous.*Goblin Warrior 1, Goblin Warrior 2/);
    assert.match(resolveTarget(order, 'orc').error, /no combatant matching "orc"/);
    assert.match(resolveTarget(order, '  ').error, /no target/);
});

/** A view of one PC, a spirit it summoned and one foe, with the named ones dead. */
function fight(...dead) {
    const spirit = 'summon:char:bo:draconic-spirit:1';
    return {
        summons: { [spirit]: { owner_id: 'char:bo' } },
        order: ['char:bo', spirit, 'mon:goblin-warrior-1'].map((id) => ({ entity_id: id, dead: dead.includes(id) })),
    };
}

test('sees which side has fallen', () => {
    const party = new Set(['char:bo']);

    assert.equal(fallenSide(fight(), party), null);
    assert.equal(fallenSide(fight('mon:goblin-warrior-1'), party), 'foes');
    assert.equal(fallenSide(fight('char:bo'), party), 'party');
});

test('does not count a living summon as a foe', () => {
    const party = new Set(['char:bo']);

    assert.equal(fallenSide(fight('mon:goblin-warrior-1'), party), 'foes');
});

test('reads the entity_id out of current_actor', () => {
    assert.equal(currentActorId({ current_actor: 'char:bo (Bo)' }), 'char:bo');
    assert.equal(currentActorId({}), '');
});

test('renders the turn order with a marker on the current actor', () => {
    const table = renderStatus({
        round_number: 3,
        current_actor: 'char:bo (Bo)',
        order: [{ entity_id: 'char:bo', name: 'Bo', hp: 0, max_hp: 9, dead: true, conditions: ['prone'] }],
    });

    assert.equal(table, '📊 **Round 3**\n| | Name | HP | Conditions |\n| --- | --- | --- | --- |\n'
        + '| ➤ | Bo | 0/9 | dead, prone |');
});

test('splits a slug from an optional target', () => {
    assert.deepEqual(parseSlugAndTarget(' fire-bolt  goblin warrior 1 '), { slug: 'fire-bolt', target: 'goblin warrior 1' });
    assert.deepEqual(parseSlugAndTarget('second-wind'), { slug: 'second-wind', target: '' });
    assert.deepEqual(parseSlugAndTarget(''), { slug: '', target: '' });
});

test('sends the bridge only the documented party member fields', () => {
    const entry = { name: 'Bo', entity_id: 'char:bo', build: { level: 1 }, hp_current: 9, hp_max: 9, summary: 'x' };

    assert.deepEqual(projectPartyMember(entry),
        { name: 'Bo', entity_id: 'char:bo', build: { level: 1 }, spells_known: [], hp_current: 9 });
});

test('words only the refusals that leave a player stuck', () => {
    assert.match(describeRefusal('actor_incapacitated'), /cannot act.*\/nat20-pass/);
    assert.match(describeRefusal('not_actor_turn', { advancingMonster: true }), /party member.*\/nat20-pass/);
    assert.equal(describeRefusal('not_actor_turn'), 'not_actor_turn');
    assert.equal(describeRefusal('no_slot_available', { advancingMonster: true }), 'no_slot_available');
});
