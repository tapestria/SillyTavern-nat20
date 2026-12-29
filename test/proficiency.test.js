import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as rosterModule from '../roster.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { checkArgError, proficienciesOf } = rosterModule;
const st = await loadExtension();
const roster = () => st.context.extensionSettings.nat20.roster;

let requests;
beforeEach(() => {
    st.context.extensionSettings.nat20 = { roster: {} };
    requests = fakeBridge((method, path, body) => {
        if (path === '/v1/party/validate') {
            return [200, {
                member: {
                    entity_id: 'char:brom', hp_max: 22, hp_current: 22, character_level: 3, class_slug: 'fighter',
                    skill_proficiencies: ['athletics', 'sleight-of-hand'], save_proficiencies: ['con', 'str'],
                },
                summary: 'Brom',
            }];
        }
        return [200, { roll_total: 10 }];
    });
});

const checks = () => requests.filter((r) => r.path === '/v1/check').map((r) => r.body);

test('sends the proficiencies the bridge derived', async () => {
    await st.call('nat20-pc', { name: 'Brom', class: 'fighter', species: 'human', level: 3 });

    await st.call('nat20-check', { pc: 'Brom' }, 'Sleight of Hand');
    await st.call('nat20-save', { pc: 'Brom' }, 'Strength');

    for (const body of checks()) {
        assert.deepEqual(body.proficient_skills, ['athletics', 'sleight_of_hand']);
        assert.deepEqual(body.proficient_saves, ['con', 'str']);
    }
    assert.equal(checks()[0].skill, 'sleight_of_hand');
    assert.equal(requests.filter((r) => r.path === '/v1/party/validate').length, 1);
});

test('an entry saved without them is validated once, on first use', async () => {
    roster().Brom = { name: 'Brom', entity_id: 'char:brom', build: { level: 3 }, hp_current: 7 };

    await st.call('nat20-save', { pc: 'Brom' }, 'con');
    await st.call('nat20-save', { pc: 'Brom' }, 'con');

    assert.deepEqual(requests.map((r) => r.path), ['/v1/party/validate', '/v1/check', '/v1/check']);
    assert.deepEqual(roster().Brom.save_proficiencies, ['con', 'str']);
    assert.equal(roster().Brom.hp_current, 7);
});

test('/nat20-equip stores them too', async () => {
    roster().Brom = { name: 'Brom', entity_id: 'char:brom', build: {} };

    await st.call('nat20-equip', {}, 'Brom longsword');

    assert.deepEqual(roster().Brom.save_proficiencies, ['con', 'str']);
});

for (const [command, arg, listed] of [
    ['nat20-check', 'basketweaving', /unknown skill "basketweaving".*acrobatics.*survival/],
    ['nat20-check', 'constructor', /unknown skill/],
    ['nat20-save', 'luck', /unknown ability "luck".*str \(strength\).*cha \(charisma\)/],
]) {
    test(`/${command} ${arg} is refused without calling the bridge`, async () => {
        roster().Brom = { name: 'Brom', entity_id: 'char:brom', build: {} };

        const { posted } = await st.call(command, { pc: 'Brom' }, arg);

        assert.match(posted[0], listed);
        assert.equal(requests.length, 0);
    });
}

test('normalises skill and save names', () => {
    assert.deepEqual(proficienciesOf({ skill_proficiencies: ['animal-handling'] }),
        { skill_proficiencies: ['animal_handling'], save_proficiencies: [] });
    assert.equal(checkArgError('skill', 'Animal Handling'), null);
    assert.equal(checkArgError('saving_throw', 'WIS'), null);
});

test('refuses a dc= that is not a whole number', async () => {
    const requests = fakeBridge(() => [200, { roll_total: 12 }]);
    st.context.extensionSettings.nat20 = { roster: { Brom: { name: 'Brom', build: {} } } };

    for (const [command, arg] of [['nat20-check', 'stealth'], ['nat20-save', 'dex']]) {
        const { posted } = await st.call(command, { pc: 'Brom', dc: 'hard' }, arg);
        assert.match(posted[0], /dc= needs a whole number, got "hard"/);
    }
    assert.equal(requests.length, 0);
});
