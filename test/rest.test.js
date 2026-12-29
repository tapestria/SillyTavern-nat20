import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as rosterModule from '../roster.js';
import { fakeBridge, loadExtension } from './support/st.js';

const { hitDiceAfter } = rosterModule;
const st = await loadExtension();
const roster = () => st.context.extensionSettings.nat20.roster;

// Levels as the bridge reports them: from `classes` when the build has them.
const levelOf = (build) => (build.classes ? Object.values(build.classes).reduce((a, b) => a + b) : build.level);
const classOf = (build) => (build.classes ? Object.keys(build.classes)[0] : build.class_slug);

let requests;
let hitDie;
beforeEach(() => {
    hitDie = 'd10';
    st.context.extensionSettings.nat20 = { roster: {} };
    requests = fakeBridge((method, path, body) => {
        if (path === '/v1/party/validate') {
            return [200, {
                member: {
                    entity_id: body.entity_id ?? 'char:multi', hp_max: 20, hp_current: body.hp_current ?? 20,
                    character_level: levelOf(body.build), class_slug: classOf(body.build),
                    skill_proficiencies: [], save_proficiencies: [],
                },
                summary: 'Multi',
            }];
        }
        if (path.startsWith('/v1/srd/classes/')) return [200, { hit_die: hitDie }];
        if (path === '/v1/rest/short') {
            return [200, { healed: 8, hp_current: Math.min(body.hp_current + 8, body.hp_max), dice_remaining: body.dice_remaining - 1 }];
        }
        return [200, { roll_total: 1 }];
    });
});

const multiclass = (fighter) => JSON.stringify({ name: 'Multi', build: { species_slug: 'human', classes: { fighter, wizard: 1 } } });
const sent = (path) => requests.findLast((r) => r.path === path).body;

test('a multiclass build rests with its whole level and its class', async () => {
    await st.call('nat20-pc-import', {}, multiclass(4));

    await st.call('nat20-rest', { pc: 'Multi', dice: 1 }, 'short');
    await st.call('nat20-check', { pc: 'Multi' }, 'athletics');

    assert.ok(requests.some((r) => r.path === '/v1/srd/classes/fighter'));
    const { hit_die_size, dice_total, dice_remaining } = sent('/v1/rest/short');
    assert.deepEqual({ hit_die_size, dice_total, dice_remaining }, { hit_die_size: 10, dice_total: 5, dice_remaining: 5 });
    assert.equal(sent('/v1/check').proficiency_bonus, 3);
});

test('reports the HP regained, not the roll', async () => {
    await st.call('nat20-pc-import', {}, multiclass(2));
    roster().Multi.hp_current = 17;

    const hurt = await st.call('nat20-rest', { pc: 'Multi', dice: 1 }, 'short');
    const whole = await st.call('nat20-rest', { pc: 'Multi', dice: 1 }, 'short');

    assert.match(hurt.posted[0], /heals 3, HP 20\/20/);
    assert.match(whole.posted[0], /heals 0, HP 20\/20/);
});

test('a level gained brings its hit die', async () => {
    await st.call('nat20-pc-import', {}, multiclass(2));
    roster().Multi.dice_remaining = 1;

    await st.call('nat20-pc-import', {}, multiclass(4));

    assert.equal(roster().Multi.dice_remaining, 3);
    assert.equal(hitDiceAfter({ character_level: 5, dice_remaining: 5 }, 3), 3);
    assert.equal(hitDiceAfter(undefined, 3), 3);
});

test('an entry saved by an earlier version is brought up to date on first rest', async () => {
    roster().Multi = {
        name: 'Multi', entity_id: 'char:multi', hp_current: 5, hp_max: 20, dice_remaining: 1,
        build: { species_slug: 'human', classes: { fighter: 2, wizard: 1 } },
    };

    await st.call('nat20-rest', { pc: 'Multi', dice: 1 }, 'short');

    assert.equal(sent('/v1/rest/short').dice_remaining, 3);
    assert.equal(sent('/v1/rest/short').dice_total, 3);
});

for (const [label, prepare, message] of [
    ['no class', () => { delete roster().Multi.class_slug; }, /names no class/],
    ['an unreadable hit die', () => { hitDie = 'lots'; roster().Multi.class_slug = 'odd'; }, /cannot read the hit die of class "odd"/],
]) {
    test(`${label} is an error rather than a d8`, async () => {
        await st.call('nat20-pc-import', {}, multiclass(2));
        prepare();

        const { posted } = await st.call('nat20-rest', { pc: 'Multi', dice: 1 }, 'short');

        assert.match(posted[0], message);
        assert.equal(requests.some((r) => r.path === '/v1/rest/short' || r.path === '/v1/srd/classes/'), false);
    });
}
