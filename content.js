// Commands about dice and game content rather than a character or a fight.

import { bridgeFetch, normalizeSlug } from './bridge.js';
import { postToChat, run } from './chat.js';

// The content categories the bridge knows, in the order /nat20-lookup tries
// them when guessing what a query is.
const CATEGORIES = [
    'spells', 'items', 'monsters', 'species', 'classes',
    'subclasses', 'backgrounds', 'feats', 'features',
];

/**
 * Looks up an SRD entry by name, guessing its category (spells, items,
 * monsters, ...) by trying each in turn, and posts a trimmed summary.
 * @param {string} query
 */
async function lookupCommand(query) {
    const slug = normalizeSlug(query);
    if (!slug) {
        await postToChat('⚠️ nat20: /nat20-lookup needs a name, e.g. /nat20-lookup fireball');
        return '';
    }

    for (const category of CATEGORIES) {
        let entry;
        try {
            entry = await bridgeFetch(`/v1/srd/${category}/${encodeURIComponent(slug)}`);
        } catch (err) {
            if (err.status === 404) continue; // not in this category
            await postToChat(`⚠️ nat20: ${err.message}`);
            return '';
        }
        const description = typeof entry.description === 'string' ? entry.description : '';
        const summary = description.length > 300 ? `${description.slice(0, 300)}…` : description;
        await postToChat(`📖 **${entry.name}** (${category})${summary ? `\n${summary}` : ''}`);
        return entry.name;
    }

    await postToChat(`⚠️ nat20: no SRD entry found for "${query}"`);
    return '';
}

export function registerContentCommands({ cmd, SlashCommandNamedArgument, ARGUMENT_TYPE }) {
    cmd('nat20-roll', 'Roll dice, e.g. /nat20-roll 2d6+3', [],
        async (_named, dice) => {
            const r = await run(() => bridgeFetch('/v1/roll',
                { method: 'POST', body: { dice: String(dice) } }));
            if (r) await postToChat(`🎲 ${dice} → **${r.total}**`);
            return r ? String(r.total) : '';
        });

    cmd('nat20-lookup',
        'Look up an SRD entry by name, e.g. /nat20-lookup fireball',
        [],
        async (_named, query) => lookupCommand(String(query)));

    cmd('nat20-homebrew-import',
        'Import homebrew content: /nat20-homebrew-import category=items {"name":"Frost Brand",...} (default: items)',
        [
            SlashCommandNamedArgument.fromProps({ name: 'category', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named, raw) => {
            let payload;
            try {
                payload = JSON.parse(String(raw));
            } catch {
                await postToChat('⚠️ nat20: /nat20-homebrew-import needs valid JSON, e.g. ' +
                    '/nat20-homebrew-import category=items {"name":"Frost Brand"}');
                return '';
            }
            const category = named?.category ? String(named.category).trim() : 'items';
            if (!CATEGORIES.includes(category)) {
                await postToChat(`⚠️ nat20: unknown category "${category}" — use one of: ${CATEGORIES.join(', ')}`);
                return '';
            }
            const result = await run(() => bridgeFetch(`/v1/homebrew/${encodeURIComponent(category)}`,
                { method: 'POST', body: payload }));
            if (!result) return '';
            await postToChat(`✅ Imported as "${result.slug}".`);
            return result.slug ?? '';
        });

    cmd('nat20-forge-item',
        'Forge a magic item: /nat20-forge-item name="Frost Brand" base=longsword damage=1d6:cold bonus=1',
        [
            SlashCommandNamedArgument.fromProps({ name: 'name', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'base', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'bonus', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'damage', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named) => {
            if (!named?.name || !named?.base) {
                await postToChat('⚠️ nat20: /nat20-forge-item needs name= and base=, e.g. ' +
                    '/nat20-forge-item name="Frost Brand" base=longsword damage=1d6:cold bonus=1');
                return '';
            }

            const body = { name: String(named.name), base: normalizeSlug(named.base) };
            if (named.bonus !== undefined && named.bonus !== null && named.bonus !== '') {
                body.bonus = Number(named.bonus);
            }
            if (named.damage) body.extra_damage = String(named.damage);

            const result = await run(() => bridgeFetch('/v1/forge/item', { method: 'POST', body }));
            if (!result) return '';
            await postToChat(`🔨 ${result.summary}`);
            return result.slug ?? '';
        });
}
