import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as content from '../content.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { cleanDescription, formatEntry } = content;
const st = await loadExtension();

beforeEach(() => {
    st.context.extensionSettings.nat20 = { roster: {} };
});

test('summarises a monster from its stats and actions', () => {
    const goblin = {
        name: 'Goblin Warrior', description: '', ac: 15, hp: 10, cr: 0.25, creature_type: 'fey',
        actions: [{ name: 'Scimitar' }, { name: 'Shortbow' }],
    };

    assert.equal(formatEntry('monsters', goblin),
        '📖 **Goblin Warrior** (monsters)\nAC 15 · HP 10 · CR 1/4 · fey\nActions: Scimitar, Shortbow');
});

test('summarises a weapon from its figures', () => {
    const longsword = {
        name: 'Longsword', description: '', cost_gp: 15, weight: 3, rarity: 'common', properties: ['versatile'],
        damage_parts: [{ dice: '1d8', damage_type: 'slashing' }],
        versatile_damage: { dice: '1d10', damage_type: 'slashing' },
    };

    assert.equal(formatEntry('items', longsword), '📖 **Longsword** (items)\n' +
        '15 gp · 3 lb · 1d8 slashing (versatile 1d10 slashing) · versatile · common');
});

test('keeps an item description under its figures, and only the description elsewhere', () => {
    assert.equal(formatEntry('items', { name: 'Potion', cost_gp: 50, description: 'Drink it.' }),
        '📖 **Potion** (items)\n50 gp\nDrink it.');
    assert.equal(formatEntry('feats', { name: 'Alert', description: 'x'.repeat(301) }),
        `📖 **Alert** (feats)\n${'x'.repeat(300)}…`);
});

test('strips template markup', () => {
    assert.equal(cleanDescription('A fire. [[lookup @labels.description.affects capitalize]] in a ' +
        '[[lookup @labels.description.template]] burns.'), 'A fire. … in a … burns.');
    assert.equal(cleanDescription('Takes [[/damage 2d8 type=fire]] damage, then [[/r 1d6]]{Roll 1d6}.'),
        'Takes 2d8 fire damage, then Roll 1d6.');
    assert.equal(cleanDescription('[[2 + @item.level]]{Level [[lookup @item.level]] darts}'), 'Level … darts');
    assert.equal(cleanDescription('Is &amp;Reference[Frightened apply=false]. @Embed[Compendium.x inline]'),
        'Is Frightened.');
});

test('a miss suggests up to five matching slugs', async () => {
    const requests = fakeBridge((method, path) => {
        if (path === '/v1/srd/monsters') return [200, { slugs: ['a', 'b', 'c', 'd', 'e', 'f'] }];
        return /^\/v1\/srd\/\w+$/.test(path) ? [200, { slugs: [] }] : [404, { detail: 'unknown' }];
    });

    const { result, posted } = await st.call('nat20-lookup', {}, 'gobl');

    assert.equal(result, '');
    assert.equal(posted[0], '⚠️ nat20: no SRD entry found for "gobl" — did you mean: a, b, c, d, e?');
    assert.equal(requests.filter((r) => /^\/v1\/srd\/\w+$/.test(r.path)).length, 3);
});
