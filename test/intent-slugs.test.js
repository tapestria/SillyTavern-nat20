import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeBridge, loadExtension } from './support/st.js';

const st = await loadExtension();

const view = {
    current_actor: 'char:brom (Brom)',
    order: [
        { entity_id: 'char:brom', name: 'Brom', hp: 12, max_hp: 12, dead: false },
        { entity_id: 'mon:ogre-1', name: 'Ogre 1', hp: 68, max_hp: 68, dead: false },
    ],
};
const KNOWN = ['/v1/srd/items/longsword', '/v1/srd/items/potion-of-healing', '/v1/srd/spells/fire-bolt'];

const requests = fakeBridge((method, path) => {
    if (path === '/v1/health') return [200, { bridge: '0.8.6' }];
    if (path === '/v1/combat') return [200, { combat_id: 'c1' }];
    if (path.startsWith('/v1/srd/')) return KNOWN.includes(path) ? [200, {}] : [404, { detail: 'unknown slug' }];
    if (path.endsWith('/intent')) return [200, { narration: 'done' }];
    return [200, view];
});
const intents = () => requests.filter((r) => r.path.endsWith('/intent'));

st.context.extensionSettings.nat20 = {
    roster: { Brom: { name: 'Brom', entity_id: 'char:brom', build: {}, hp_current: 12 } },
};
await st.call('nat20-fight', {}, 'ogre');

beforeEach(() => { requests.length = 0; });

// The engine resolves a slug it does not know as an action that does nothing.
for (const [command, named, args, slug] of [
    ['nat20-attack', { weapon: 'longswrod' }, 'ogre', 'longswrod'],
    ['nat20-cast', {}, 'fire-blot ogre', 'fire-blot'],
    ['nat20-use-item', {}, 'potion', 'potion'],
]) {
    test(`/${command} refuses an unknown slug rather than spend the turn`, async () => {
        const { posted } = await st.call(command, named, args);

        assert.match(posted[0], new RegExp(`there is no \\w+ "${slug}" — the turn was not used`));
        assert.equal(intents().length, 0);
    });
}

test('/nat20-attack needs weapon= or action=', async () => {
    const { posted } = await st.call('nat20-attack', {}, 'ogre');

    assert.match(posted[0], /needs weapon=<slug>, or action=<id> for a summon/);
    assert.equal(intents().length, 0);
});

test('known slugs and a stat-block action are submitted', async () => {
    await st.call('nat20-attack', { weapon: 'Longsword' }, 'ogre');
    await st.call('nat20-cast', {}, 'fire-bolt ogre');
    await st.call('nat20-use-item', {}, 'potion-of-healing');
    await st.call('nat20-attack', { action: 'rend' }, 'ogre');

    assert.deepEqual(intents().map(({ body }) => body.weapon_id ?? body.spell_id ?? body.item_id ?? body.stat_block_action_id),
        ['longsword', 'fire-bolt', 'potion-of-healing', 'rend']);
});
