// Commands about dice and game content rather than a character or a fight.

import { bridgeFetch, normalizeSlug } from './bridge.js';
import { postToChat, run } from './chat.js';

// The content categories the bridge knows, in the order /nat20-lookup tries
// them when guessing what a query is.
const CATEGORIES = [
    'spells', 'items', 'monsters', 'species', 'classes',
    'subclasses', 'backgrounds', 'feats', 'features',
];

const DESCRIPTION_LIMIT = 300;

/**
 * A description without the Foundry markup the SRD data carries. A token's
 * `{label}` is kept, as are plain damage and healing dice; what only a
 * character sheet could work out (`[[lookup …]]`) becomes `…`, so the sentence
 * shows that something is left out.
 */
export function cleanDescription(text) {
    let out = String(text ?? '')
        .replace(/\[\[\/damage (\d+(?:d\d+)?) type=(\w+)\]\](?!\{)/g, '$1 $2')
        .replace(/\[\[\/(?:r|healing) (\d+(?:d\d+)?)(?: type=\w+)?\]\](?!\{)/g, '$1')
        .replace(/&(?:amp;)?reference\[([^\]\s]+)[^\]]*\](?:\{([^{}]*)\})?/gi, (_m, word, label) => label ?? word)
        .replace(/@Embed\[[^\]]*\](?:\{[^{}]*\})?/g, '');
    // Repeated, because a label can hold a token of its own.
    for (let before = ''; before !== out;) {
        before = out;
        out = out.replace(/\[\[(?:(?!\[\[|\]\]).)*\]\](?:\{([^{}]*)\})?/g, (token, label) =>
            label ?? (token.startsWith('[[lookup ') ? '…' : ''));
    }
    return out.replace(/ {2,}/g, ' ').replace(/ +([.,;:])/g, '$1').trim();
}

const FRACTIONS = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' };

function words(text) {
    return String(text).replace(/_/g, ' ');
}

function monsterLines(entry) {
    const stats = [
        entry.ac != null && `AC ${entry.ac}`,
        entry.hp != null && `HP ${entry.hp}`,
        entry.cr != null && `CR ${FRACTIONS[entry.cr] ?? entry.cr}`,
        entry.creature_type && words(entry.creature_type),
    ].filter(Boolean).join(' · ');
    const actions = (entry.actions ?? []).map((action) => action.name).filter(Boolean).join(', ');
    return [stats, actions && `Actions: ${actions}`];
}

function itemLines(entry) {
    const dice = (part) => `${part.dice} ${part.damage_type}`;
    let damage = (entry.damage_parts ?? []).map(dice).join(' + ');
    if (damage && entry.versatile_damage) damage += ` (versatile ${dice(entry.versatile_damage)})`;
    const properties = (entry.properties ?? []).map(words).join(', ');
    return [[
        entry.cost_gp ? `${entry.cost_gp} gp` : '',
        entry.weight ? `${entry.weight} lb` : '',
        damage,
        entry.base_ac ? `AC ${entry.base_ac}` : '',
        properties,
        entry.rarity ? words(entry.rarity) : '',
    ].filter(Boolean).join(' · ')];
}

/** The chat message for a looked-up entry, from the fields its category has. */
export function formatEntry(category, entry) {
    const lines = category === 'monsters' ? monsterLines(entry)
        : category === 'items' ? itemLines(entry)
            : [];
    let description = cleanDescription(entry.description);
    if (description.length > DESCRIPTION_LIMIT) description = `${description.slice(0, DESCRIPTION_LIMIT)}…`;
    return [`📖 **${entry.name}** (${category})`, ...lines, description].filter(Boolean).join('\n');
}

// Up to five slugs containing `slug`, from any category. Only a courtesy on a
// miss, so a bridge that fails here just yields what was found.
async function suggestSlugs(slug) {
    const found = new Set();
    try {
        for (const category of CATEGORIES) {
            const { slugs } = await bridgeFetch(`/v1/srd/${category}?q=${encodeURIComponent(slug)}`);
            for (const match of slugs ?? []) found.add(match);
            if (found.size >= 5) break;
        }
    } catch {
        // The miss itself is still worth reporting.
    }
    return [...found].slice(0, 5);
}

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
        await postToChat(formatEntry(category, entry));
        return entry.name;
    }

    const near = await suggestSlugs(slug);
    await postToChat(`⚠️ nat20: no SRD entry found for "${query}"` +
        (near.length ? ` — did you mean: ${near.join(', ')}?` : ''));
    return '';
}

export function registerContentCommands({ cmd, SlashCommandNamedArgument, ARGUMENT_TYPE }) {
    cmd('nat20-roll', 'Roll dice, e.g. /nat20-roll 2d6+3', [],
        async (_named, dice) => {
            if (!String(dice ?? '').trim()) {
                await postToChat('⚠️ nat20: /nat20-roll needs dice, e.g. /nat20-roll 2d6+3');
                return '';
            }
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
