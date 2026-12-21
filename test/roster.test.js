import assert from 'node:assert/strict';
import { test } from 'node:test';

import { abilityScoresFromNamed, findRosterEntry, normalizeSkillKey, parseCommaList } from '../roster.js';

test('turns a skill name into its key', () => {
    assert.equal(normalizeSkillKey(' Sleight of Hand '), 'sleight_of_hand');
    assert.equal(normalizeSkillKey('animal-handling'), 'animal_handling');
    assert.equal(normalizeSkillKey('DEX'), 'dex');
});

test('splits a comma list and drops empty items', () => {
    assert.deepEqual(parseCommaList('fire-bolt, magic-missile,,'), ['fire-bolt', 'magic-missile']);
    assert.deepEqual(parseCommaList(''), []);
    assert.deepEqual(parseCommaList(undefined), []);
});

test('defaults omitted ability scores to 10', () => {
    assert.deepEqual(abilityScoresFromNamed({ str: '16', dex: '' }),
        { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 10 });
});

test('merges given ability scores over the existing ones', () => {
    const existing = { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 };

    assert.deepEqual(abilityScoresFromNamed({ int: '17' }, existing), { ...existing, int: 17 });
});

test('finds a roster entry by key or name, ignoring case', () => {
    const elara = { name: 'Elara' };
    const brom = { name: 'Brom' };
    const roster = { Elara: elara, 'slot-2': brom };

    assert.equal(findRosterEntry(roster, 'Elara'), elara);
    assert.equal(findRosterEntry(roster, 'eLARA'), elara);
    assert.equal(findRosterEntry(roster, 'brom'), brom);
    assert.equal(findRosterEntry(roster, 'Mira'), null);
});
