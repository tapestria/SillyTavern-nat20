// The fight in progress: its state, target resolution, the status table and the
// commands that start, play and end it.

import { bridgeFetch, getSettings, normalizeSlug, requireBridgeVersion, saveSettings } from './bridge.js';
import { postToChat, run } from './chat.js';
import { renderGrid } from './grid.js';
import { findRosterEntry, parseCommaList, sharedIdGroups, writeBackHp } from './roster.js';

// The bridge combat_id of the in-progress fight, if any — module-level
// because it outlives any single slash-command invocation (turn commands
// need it) but doesn't belong in persisted settings (a combat doesn't
// survive a page reload the way the roster does).
let activeCombatId = null;

// The roster PCs' entity_ids in that fight: the view's order doesn't say who
// is on which side, and a summon's side is its owner's (view.summons).
let activePartyIds = new Set();

/**
 * Projects a roster entry down to the exact shape /v1/combat expects for a
 * party member — the roster entry itself carries extra bookkeeping fields
 * (hp_max, dice_remaining, summary) that PartyValidateRequest doesn't
 * declare. The bridge doesn't forbid extra fields (no `extra="forbid"`), so
 * sending them wouldn't error, but shipping only the fields the combat-start
 * payload actually documents is deliberate hygiene — an explicit allow-list,
 * never a spread.
 * @param {object} entry
 */
export function projectPartyMember(entry) {
    return {
        name: entry.name,
        entity_id: entry.entity_id,
        build: entry.build,
        spells_known: entry.spells_known ?? [],
        hp_current: entry.hp_current,
    };
}

function clearActiveCombat() {
    activeCombatId = null;
    activePartyIds = new Set();
}

/**
 * Carries the party's HP from an /end reply to the roster.
 * @returns {string} A line saying what it is now, or '' if the reply has none.
 */
function keepHp(ended) {
    const written = writeBackHp(getSettings().roster ?? {}, ended.outcome?.residual_hp);
    if (!written.length) return '';
    saveSettings();
    return `\nHP after the fight: ${written.map((e) => `${e.name} ${e.hp_current}/${e.hp_max}`).join(', ')}`;
}

// The party's HP in the fight in progress, by entity_id; empty if there is
// none or the bridge cannot say.
async function liveHp() {
    if (!activeCombatId) return new Map();
    const view = await bridgeFetch(`/v1/combat/${activeCombatId}`).catch(() => null);
    return new Map((view?.order ?? [])
        .filter((o) => activePartyIds.has(o.entity_id))
        .map((o) => [o.entity_id, o.hp]));
}

/**
 * Calls a route of the active combat. A 404 means the bridge ended it (it
 * keeps a bounded number of combats live, and forgets them on restart), so
 * the stored id is cleared rather than left to fail every later command.
 * @param {string} subpath '' for the view, or e.g. '/intent'.
 * @param {{method?: string, body?: object}} [options]
 */
async function combatFetch(subpath, options) {
    try {
        return await bridgeFetch(`/v1/combat/${activeCombatId}${subpath}`, options);
    } catch (err) {
        if (err.status === 404) {
            clearActiveCombat();
            err.message = 'the bridge no longer knows this combat (ended or expired) — start a new one with /nat20-fight';
        }
        throw err;
    }
}

/**
 * Whether one side has no living combatant left. An intent's `over` flag
 * stays false until /end, so a decided fight is read from the view's `dead`.
 * Summons count for their owner's side.
 * @param {object} view A bridge GET /v1/combat/{cid} payload.
 * @param {Set<string>} [partyIds] The roster PCs in the fight.
 * @returns {'foes'|'party'|null} The side that fell, if any.
 */
export function fallenSide(view, partyIds = activePartyIds) {
    const summons = view.summons ?? {};
    const isParty = (id) => partyIds.has(id) || partyIds.has(summons[id]?.owner_id);
    const order = view.order ?? [];
    const foes = order.filter((o) => !isParty(o.entity_id));
    const party = order.filter((o) => partyIds.has(o.entity_id));
    if (foes.length && foes.every((o) => o.dead)) return 'foes';
    if (party.length && party.every((o) => o.dead)) return 'party';
    return null;
}

/**
 * Posts a combat envelope's narration block to chat, then reads the view to
 * tell the user when the fight is decided (only /end closes it).
 * @param {{narration?: string}} result
 */
async function postCombatResult(result) {
    if (result.narration) await postToChat(result.narration);
    const view = await run(() => combatFetch(''));
    const fallen = view && fallenSide(view);
    if (fallen === 'foes') await postToChat('⚔️ Every foe is down — /nat20-end to settle the fight.');
    else if (fallen === 'party') await postToChat('⚔️ The whole party is dead — /nat20-end to close the fight.');
}

// A bare `|` in a cell would end it and break the row.
function tableCell(text) {
    return String(text).replace(/\|/g, '\\|');
}

/** The markdown turn-order table /nat20-status posts. */
export function renderStatus(view) {
    const rows = (view.order ?? []).map((o) => {
        const marker = o.entity_id === currentActorId(view) ? '➤' : '';
        const conditions = [o.dead ? 'dead' : null, ...(o.conditions ?? [])].filter(Boolean).join(', ');
        return `| ${marker} | ${tableCell(o.name)} | ${o.hp}/${o.max_hp} | ${tableCell(conditions)} |`;
    });
    const table = [
        '| | Name | HP | Conditions |',
        '| --- | --- | --- | --- |',
        ...rows,
    ].join('\n');
    return `📊 **Round ${view.round_number}**\n${table}`;
}

/**
 * Resolves a user-typed target reference against a combat view's `order`
 * list: an exact `entity_id` match wins outright, then a case-insensitive
 * whole-name match ("Bo" when "Bob" is also fighting), then a
 * case-insensitive prefix match on combatant name (so "goblin" can hit
 * "Goblin Warrior 1" without the caller knowing the synthesized entity id).
 * When several names match, the dead ones count only if no living one does.
 * @param {Array<{entity_id: string, name: string}>} order
 * @param {string} targetText
 * @returns {{entityId: string}|{error: string}}
 */
export function resolveTarget(order, targetText) {
    const text = String(targetText ?? '').trim();
    if (!text) return { error: 'no target specified' };

    const exact = order.find((o) => o.entity_id === text);
    if (exact) return { entityId: exact.entity_id };

    const lower = text.toLowerCase();
    const named = order.filter((o) => typeof o.name === 'string' && o.name.toLowerCase() === lower);
    if (named.length === 1) return { entityId: named[0].entity_id };
    const livingNamed = named.filter((o) => !o.dead);
    if (livingNamed.length === 1) return { entityId: livingNamed[0].entity_id };
    const prefixed = order.filter(
        (o) => typeof o.name === 'string' && o.name.toLowerCase().startsWith(lower),
    );
    const living = prefixed.filter((o) => !o.dead);
    const matches = living.length ? living : prefixed;
    if (matches.length === 1) return { entityId: matches[0].entity_id };
    if (matches.length === 0) return { error: `no combatant matching "${text}"` };
    return {
        error: `ambiguous target "${text}" — matches: ${matches.map((m) => m.name).join(', ')}`,
    };
}

// GET /v1/combat/{id} returns `current_actor` as the composite
// "<entity_id> (<Name>)" string (routes_combat.py), not a bare entity_id —
// this pulls the id back out so actor-defaulting and the status marker can
// compare it against roster/order entity_ids.
export function currentActorId(view) {
    return String(view?.current_actor ?? '').split(' ')[0];
}

// Splits a turn-command's raw unnamed-arg text into a leading slug token
// (spell/item/feature id) and whatever's left as the target reference — used
// by /nat20-cast, /nat20-use-item, and /nat20-feature, whose target (unlike
// /nat20-attack's) can be omitted entirely for self-targeted uses.
export function parseSlugAndTarget(raw) {
    const text = String(raw ?? '').trim();
    const match = /^(\S+)\s*(.*)$/.exec(text);
    if (!match) return { slug: '', target: '' };
    return { slug: match[1], target: match[2].trim() };
}

/**
 * The creatures the user commands in this fight: the roster PCs in it, plus
 * the summons they own. A summon acts under the entity_id its
 * `combatant_joined` event carried, which is its key in `view.summons`.
 * @returns {Array<{entity_id: string, name: string}>}
 */
function commandableRows(view) {
    const summons = view.summons ?? {};
    return (view.order ?? []).filter((o) =>
        activePartyIds.has(o.entity_id) || activePartyIds.has(summons[o.entity_id]?.owner_id));
}

/**
 * Words for the engine's bare reason codes that leave a player stuck, each
 * naming the way out. Any other message is returned unchanged.
 * @param {string} message The bridge's refusal.
 * @param {{advancingMonster?: boolean}} [options] True for /nat20-next, where
 *   `not_actor_turn` means the turn belongs to the party.
 */
export function describeRefusal(message, { advancingMonster = false } = {}) {
    if (message === 'actor_incapacitated') {
        return 'this character cannot act — end the turn with /nat20-pass';
    }
    if (message === 'not_actor_turn' && advancingMonster) {
        return 'it is a party member\'s turn — act for them, or end the turn with /nat20-pass';
    }
    return message;
}

// Where the slug in an intent field is looked up. A feature is not here: the
// engine says itself when a character does not have one, at no cost.
const SLUG_SOURCES = {
    weapon_id: { category: 'items', noun: 'weapon' },
    spell_id: { category: 'spells', noun: 'spell' },
    item_id: { category: 'items', noun: 'item' },
};

/**
 * Throws if the bridge has no such weapon, spell or item. The engine takes an
 * unknown one as an action that does nothing, so a typo would cost the turn.
 */
async function requireKnownSlug(idField, slug) {
    const source = SLUG_SOURCES[idField];
    if (!source) return;
    try {
        await bridgeFetch(`/v1/srd/${source.category}/${encodeURIComponent(slug)}`);
    } catch (err) {
        if (err.status === 404) err.message = `there is no ${source.noun} "${slug}" — the turn was not used`;
        throw err;
    }
}

/**
 * Shared submit path for the five in-combat turn commands (attack, cast,
 * use-item, feature, pass): resolves the actor (explicit `pc=`, naming a roster PC
 * or a summon it owns, or failing that the current actor if it's one of
 * those), resolves an optional target reference against the live combat
 * view, and posts `/v1/combat/{id}/intent`.
 * @param {string} intentType e.g. 'attack', 'cast_spell', 'use_item', 'use_feature'.
 * @param {string} idField The intent body field the slug rides in, e.g. 'weapon_id'.
 * @param {string} slugValue The raw (un-normalized) slug typed by the user.
 * @param {Record<string, string|undefined>} named Command named args (`pc=`, etc.).
 * @param {string} targetText Raw target text, or '' for no target.
 * @param {Record<string, string|number>} [extra] Further `PlayerIntent`
 *   fields (slot_level, activity_id, stat_block_action_id); the bridge
 *   refuses any key `PlayerIntent` doesn't declare.
 * @returns {Promise<string>} The resolved target/actor entity_id, or '' on error.
 */
async function submitIntent(intentType, idField, slugValue, named, targetText, extra = {}) {
    if (!activeCombatId) {
        await postToChat('⚠️ nat20: no active combat — start one with /nat20-fight');
        return '';
    }

    const view = await run(() => combatFetch(''));
    if (!view) return '';

    const commandable = commandableRows(view);
    let actorId;
    if (named?.pc) {
        const resolved = resolveTarget(commandable, String(named.pc));
        if (resolved.error) {
            await postToChat(`⚠️ nat20: pc=${named.pc}: ${resolved.error} among your party and its summons`);
            return '';
        }
        actorId = resolved.entityId;
    } else {
        const currentId = currentActorId(view);
        if (!commandable.some((o) => o.entity_id === currentId)) {
            await postToChat("⚠️ nat20: not your party's turn — specify pc=<name>, or /nat20-next for a foe");
            return '';
        }
        actorId = currentId;
    }

    const body = { actor_id: actorId, intent_type: intentType, ...extra };
    if (idField && slugValue) body[idField] = normalizeSlug(slugValue);

    if (targetText) {
        const resolved = resolveTarget(view.order ?? [], targetText);
        if (resolved.error) {
            await postToChat(`⚠️ nat20: ${resolved.error}`);
            return '';
        }
        body.target_id = resolved.entityId;
    }

    if (body[idField]) {
        const known = await run(async () => {
            await requireKnownSlug(idField, body[idField]);
            return true;
        });
        if (!known) return '';
    }

    let result;
    try {
        result = await combatFetch('/intent', { method: 'POST', body });
    } catch (err) {
        await postToChat(`⚠️ nat20: ${describeRefusal(err.message)}`);
        // A 422 the engine raised mid-resolution may already have spent the
        // actor's Action or left it partway through a move: show where the
        // turn stands now rather than leave the user to guess.
        if (err.status === 422) {
            const after = await run(() => combatFetch(''));
            if (after) await postToChat(renderStatus(after));
        }
        return '';
    }
    await postCombatResult(result);
    return body.target_id ?? actorId;
}

// A named arg as a whole number, or undefined when it wasn't given.
function optionalInt(value) {
    if (value === undefined || value === null || value === '') return undefined;
    return Number(value);
}

export function registerCombatCommands({ cmd, SlashCommandNamedArgument, ARGUMENT_TYPE }) {
    cmd('nat20-fight',
        'Start a combat: /nat20-fight party=Elara,Brom goblin-warrior goblin-warrior (party defaults to the whole roster)',
        [
            SlashCommandNamedArgument.fromProps({ name: 'party', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named, args) => {
            const monsters = String(args ?? '').trim().split(/\s+/).filter(Boolean).map(normalizeSlug);
            if (!monsters.length) {
                await postToChat('⚠️ nat20: /nat20-fight needs at least one monster slug, e.g. /nat20-fight goblin-warrior');
                return '';
            }

            const roster = getSettings().roster ?? {};
            let entries;
            if (named?.party) {
                entries = [];
                for (const name of parseCommaList(named.party)) {
                    const entry = findRosterEntry(roster, name);
                    if (!entry) {
                        await postToChat(`⚠️ nat20: no roster PC named "${name}"`);
                        return '';
                    }
                    if (!entries.includes(entry)) entries.push(entry);
                }
            } else {
                entries = Object.values(roster);
            }

            if (!entries.length) {
                await postToChat('⚠️ nat20: No party — create one with /nat20-pc first');
                return '';
            }

            const clashes = sharedIdGroups(entries);
            if (clashes.length) {
                const names = clashes.map((group) => group.join(' and ')).join('; ');
                await postToChat(`⚠️ nat20: ${names} share one entity_id, so the fight would merge them — ` +
                    're-save one with /nat20-pc name=<name>, or remove it with /nat20-pc-remove');
                return '';
            }

            // The fight this one replaces is ended only after the new one
            // starts, so its damage is read now and taken along.
            const hurt = await liveHp();
            const body = {
                party: entries.map((entry) => {
                    const member = projectPartyMember(entry);
                    if (hurt.has(entry.entity_id)) member.hp_current = hurt.get(entry.entity_id);
                    return member;
                }),
                monsters,
                seed: Math.floor(Math.random() * 2 ** 31),
            };

            const result = await run(async () => {
                await requireBridgeVersion();
                return bridgeFetch('/v1/combat', { method: 'POST', body });
            });
            if (!result) return '';

            // The bridge keeps a fight live until /end, so the one this
            // replaces is ended rather than left to hold one of its bounded
            // combat slots. Only after the new one started: a start the
            // bridge refuses must not cost the user the fight in progress.
            if (activeCombatId) {
                const previous = await bridgeFetch(`/v1/combat/${activeCombatId}/end`, { method: 'POST', body: {} })
                    .catch(() => null); // best-effort: a 404 means it's already gone
                if (previous) {
                    await postToChat(`🏁 Previous combat ended — ${previous.outcome?.ended_reason ?? 'unknown'}` +
                        keepHp(previous));
                }
            }
            activeCombatId = result.combat_id;
            activePartyIds = new Set(entries.map((e) => e.entity_id));
            await postCombatResult(result);
            return activeCombatId ?? '';
        });

    cmd('nat20-attack',
        'Attack in combat: /nat20-attack weapon=<slug> pc=<name> <target>  |  a summon: ' +
        '/nat20-attack pc=<summon> action=<stat-block action, e.g. rend> <target>',
        [
            SlashCommandNamedArgument.fromProps({ name: 'weapon', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'action', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named, args) => {
            const target = String(args ?? '').trim();
            if (!target) {
                await postToChat('⚠️ nat20: /nat20-attack needs a target, e.g. /nat20-attack weapon=longsword goblin');
                return '';
            }
            if (!named?.weapon && !named?.action) {
                await postToChat('⚠️ nat20: /nat20-attack needs weapon=<slug>, or action=<id> for a summon, ' +
                    'e.g. /nat20-attack weapon=longsword goblin');
                return '';
            }
            const extra = named?.action ? { stat_block_action_id: normalizeSlug(named.action) } : {};
            return submitIntent('attack', 'weapon_id', named?.weapon, named, target, extra);
        });

    cmd('nat20-cast',
        'Cast a spell in combat: /nat20-cast pc=<name> [slot=<level>] <spell-slug> <target>',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'slot', typeList: ARGUMENT_TYPE.NUMBER }),
        ],
        async (named, args) => {
            const { slug, target } = parseSlugAndTarget(args);
            if (!slug) {
                await postToChat('⚠️ nat20: /nat20-cast needs a spell slug, e.g. /nat20-cast pc=Elara fire-bolt goblin');
                return '';
            }
            const slotLevel = optionalInt(named?.slot);
            if (slotLevel !== undefined && !(Number.isInteger(slotLevel) && slotLevel >= 1)) {
                await postToChat(`⚠️ nat20: slot= needs a spell slot level (1–9), got "${named.slot}"`);
                return '';
            }
            return submitIntent('cast_spell', 'spell_id', slug, named, target, { slot_level: slotLevel });
        });

    cmd('nat20-use-item',
        'Use an item in combat: /nat20-use-item pc=<name> <item-slug> <target>',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named, args) => {
            const { slug, target } = parseSlugAndTarget(args);
            if (!slug) {
                await postToChat('⚠️ nat20: /nat20-use-item needs an item slug, e.g. /nat20-use-item potion-of-healing');
                return '';
            }
            return submitIntent('use_item', 'item_id', slug, named, target);
        });

    cmd('nat20-feature',
        'Use a class feature in combat: /nat20-feature pc=<name> [activity=<id>] <feature-slug> <target>',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'activity', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named, args) => {
            const { slug, target } = parseSlugAndTarget(args);
            if (!slug) {
                await postToChat('⚠️ nat20: /nat20-feature needs a feature slug, e.g. /nat20-feature second-wind');
                return '';
            }
            const extra = named?.activity ? { activity_id: String(named.activity).trim() } : {};
            return submitIntent('use_feature', 'feature_id', slug, named, target, extra);
        });

    cmd('nat20-pass',
        'End a party member\'s turn without acting, e.g. when unconscious: /nat20-pass pc=<name>',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named) => submitIntent('pass', null, '', named, ''));

    cmd('nat20-next', 'Advance the current monster\'s turn', [],
        async () => {
            if (!activeCombatId) {
                await postToChat('⚠️ nat20: no active combat — start one with /nat20-fight');
                return '';
            }
            let result;
            try {
                result = await combatFetch('/advance-monster', { method: 'POST', body: {} });
            } catch (err) {
                // A server error here is a foe action the engine can't resolve yet; the
                // foe may pick another on a retry, or keep failing.
                const hint = err.status === 500 || err.serverFault
                    ? ' — the engine couldn\'t run this foe\'s action: retry /nat20-next, or /nat20-end to close the fight'
                    : '';
                const message = describeRefusal(err.message, { advancingMonster: true });
                await postToChat(`⚠️ nat20: ${message}${hint}`);
                return '';
            }
            await postCombatResult(result);
            return activeCombatId ?? '';
        });

    cmd('nat20-status', 'Show the current combat round, turn order, HP, and conditions', [],
        async () => {
            if (!activeCombatId) {
                await postToChat('⚠️ nat20: no active combat — start one with /nat20-fight');
                return '';
            }
            const view = await run(() => combatFetch(''));
            if (!view) return '';
            await postToChat(renderStatus(view));
            return String(view.round_number);
        });

    cmd('nat20-map', 'Draw the battlefield: who stands where, plus terrain and walls', [],
        async () => {
            if (!activeCombatId) {
                await postToChat('⚠️ nat20: no active combat — start one with /nat20-fight');
                return '';
            }
            const view = await run(() => combatFetch(''));
            if (!view) return '';

            // Display only: thousands of characters of markup would
            // otherwise be read by the model on every later generation.
            await postToChat(`🗺️ **Round ${view.round_number}**\n${renderGrid(view)}`, { hidden: true });
            return String(view.round_number);
        });

    cmd('nat20-end', 'End the current combat and show the outcome', [],
        async () => {
            if (!activeCombatId) {
                await postToChat('⚠️ nat20: no active combat — start one with /nat20-fight');
                return '';
            }
            const result = await run(() => combatFetch('/end', { method: 'POST', body: {} }));
            if (!result) return '';
            clearActiveCombat();

            const outcome = result.outcome ?? {};
            let msg = `🏁 Combat ended — ${outcome.ended_reason ?? 'unknown'}`;
            const xpAwarded = outcome.xp_awarded ?? {};
            const totalXp = Object.values(xpAwarded).reduce((sum, xp) => sum + xp, 0);
            if (totalXp > 0) msg += ` — XP: ${totalXp}`;
            const lootDrops = outcome.loot_drops ?? [];
            if (lootDrops.length > 0) {
                const items = lootDrops.map((drop) => {
                    const label = drop.name ?? drop.item_id;
                    return drop.quantity && drop.quantity !== 1 ? `${label} x${drop.quantity}` : label;
                });
                msg += ` — Loot: ${items.join(', ')}`;
            }
            msg += keepHp(result);
            if (result.narration) msg += `\n${result.narration}`;
            await postToChat(msg);
            return outcome.ended_reason ?? '';
        });
}
