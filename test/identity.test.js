import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as rosterModule from '../roster.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { idNeedsReplacing, mintEntityId, sharedIdGroups } = rosterModule;
const st = await loadExtension();
const roster = () => st.context.extensionSettings.nat20.roster;

// The bridge's own rule for an id it is not given.
const derivedId = (name) => `char:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

let requests;
beforeEach(() => {
    st.context.extensionSettings.nat20 = { roster: {} };
    requests = fakeBridge((method, path, body) => {
        if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
        if (path === '/v1/party/validate') {
            const entity_id = body.entity_id ?? derivedId(body.name);
            return [200, { member: { entity_id, hp_max: 12, hp_current: body.hp_current ?? null }, summary: body.name }];
        }
        return [200, {}];
    });
});

const sheet = { class: 'fighter', species: 'human', level: 1 };

test('an id is replaced when it is empty or another entry has it', () => {
    const stored = { Elara: { entity_id: 'char:elara' } };

    assert.equal(idNeedsReplacing(stored, 'char:', 'Li'), true);
    assert.equal(idNeedsReplacing(stored, 'char:elara', 'Elara!'), true);
    assert.equal(idNeedsReplacing(stored, 'char:elara', 'Elara'), false);
    assert.equal(idNeedsReplacing(stored, 'char:brom', 'Brom'), false);
    assert.match(mintEntityId(stored), /^char:pc-[a-z0-9]+$/);
});

test('lists the names that share an id', () => {
    assert.deepEqual(sharedIdGroups([
        { name: 'A', entity_id: 'char:a' }, { name: 'B', entity_id: 'char:' }, { name: 'C', entity_id: 'char:' },
    ]), [['B', 'C']]);
});

test('characters whose names give no id or the same id get their own', async () => {
    for (const name of ['张伟', '李娜', 'Bo b', 'Bo-b']) await st.call('nat20-pc', { name, ...sheet });

    const ids = Object.values(roster()).map((entry) => entry.entity_id);
    assert.equal(new Set(ids).size, 4);
    assert.equal(ids.includes('char:'), false);
    assert.equal(roster()['Bo b'].entity_id, 'char:bo-b');
    // The stored id is the one the bridge validated.
    assert.equal(requests.at(-1).body.entity_id, roster()['Bo-b'].entity_id);
});

test('/nat20-pc-import updates the same entry whatever the casing', async () => {
    await st.call('nat20-pc', { name: 'Elara', ...sheet, spells: 'fire-bolt' });
    roster().Elara.hp_current = 5;

    await st.call('nat20-pc-import', {}, JSON.stringify({ name: 'elara', build: { species_slug: 'human', class_slug: 'wizard', level: 1 } }));

    assert.deepEqual(Object.keys(roster()), ['Elara']);
    const { name, entity_id, hp_current, spells_known, build } = roster().Elara;
    assert.deepEqual({ name, entity_id, hp_current, spells_known, class: build.class_slug },
        { name: 'Elara', entity_id: 'char:elara', hp_current: 5, spells_known: ['fire-bolt'], class: 'wizard' });
});

test('/nat20-fight refuses entries that share an id, and names them', async () => {
    Object.assign(roster(), {
        Elara: { name: 'Elara', entity_id: 'char:elara', build: {} },
        elara: { name: 'elara', entity_id: 'char:elara', build: {} },
    });

    const { posted } = await st.call('nat20-fight', {}, 'goblin-warrior');

    assert.match(posted[0], /Elara and elara share one entity_id/);
    assert.equal(requests.length, 0);

    // Re-saving one of them gives it an id of its own.
    await st.call('nat20-pc', { name: 'elara' });
    assert.notEqual(roster().elara.entity_id, 'char:elara');
});

test('a name listed twice in party= seats the character once', async () => {
    await st.call('nat20-pc', { name: 'Elara', ...sheet });

    await st.call('nat20-fight', { party: 'Elara,elara' }, 'goblin-warrior');

    assert.equal(requests.find((r) => r.path === '/v1/combat').body.party.length, 1);
});
