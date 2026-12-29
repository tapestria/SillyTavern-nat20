// The party roster: looking characters up, storing them, and the commands that
// act on one outside a fight.

import { bridgeFetch, getSettings, normalizeSlug, saveSettings } from './bridge.js';
import { postToChat, run } from './chat.js';

// Maps a skill slug (as typed by the user, in any casing/spacing) to the
// ability score it's keyed off of per SRD 5.2 — needed because /v1/check
// always wants `ability`, even for skill checks.
const SKILL_ABILITY = {
    acrobatics: 'dex',
    animal_handling: 'wis',
    arcana: 'int',
    athletics: 'str',
    deception: 'cha',
    history: 'int',
    insight: 'wis',
    intimidation: 'cha',
    investigation: 'int',
    medicine: 'wis',
    nature: 'int',
    perception: 'wis',
    performance: 'cha',
    persuasion: 'cha',
    religion: 'int',
    sleight_of_hand: 'dex',
    stealth: 'dex',
    survival: 'wis',
};

// SKILL_ABILITY keys are snake_case — used for /nat20-check's skill arg and
// /nat20-save's ability arg, kept distinct from SRD slug normalization above.
export function normalizeSkillKey(text) {
    return String(text).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
}

const ABILITIES = {
    str: 'strength', dex: 'dexterity', con: 'constitution',
    int: 'intelligence', wis: 'wisdom', cha: 'charisma',
};

/**
 * Sets `hp_current` on the roster entries a fight ended with.
 * @param {Record<string, object>} roster
 * @param {Record<string, number>} [residualHp] The end reply's
 *   `outcome.residual_hp`: entity_id to remaining HP, party members only.
 * @returns {Array<{name: string, hp_current: number, hp_max: number}>} The
 *   entries written.
 */
export function writeBackHp(roster, residualHp = {}) {
    const written = [];
    for (const entry of Object.values(roster)) {
        if (!Object.hasOwn(residualHp, entry.entity_id)) continue;
        entry.hp_current = Math.max(0, Math.min(residualHp[entry.entity_id], entry.hp_max));
        written.push(entry);
    }
    return written;
}

/**
 * A character's one-line summary. The bridge words it at validation, so the HP
 * in it is swapped for the roster's current figures.
 */
export function partyLine(entry) {
    if (!entry.summary) {
        const classLevel = entry.build
            ? `${entry.class_slug ?? entry.build.class_slug} ${entry.character_level ?? entry.build.level}`
            : '';
        return `**${entry.name}** (${classLevel}) — HP ${entry.hp_current}/${entry.hp_max}`;
    }
    return entry.summary.replace(/HP \d+\/\d+(?=, AC )/, `HP ${entry.hp_current}/${entry.hp_max}`);
}

/**
 * Why /nat20-check or /nat20-save cannot roll what was typed, or null. The
 * bridge rolls any name it is given (an unknown skill as Strength, an unknown
 * ability as a flat d20), so it has to be refused here.
 * @param {'skill'|'saving_throw'} kind
 * @param {string} arg
 */
export function checkArgError(kind, arg) {
    const key = normalizeSkillKey(arg);
    if (kind === 'skill') {
        if (Object.hasOwn(SKILL_ABILITY, key)) return null;
        return `unknown skill "${arg}" — use one of: ${Object.keys(SKILL_ABILITY).join(', ')}`;
    }
    if (Object.hasOwn(ABILITIES, key) || Object.values(ABILITIES).includes(key)) return null;
    const names = Object.entries(ABILITIES).map(([short, full]) => `${short} (${full})`);
    return `unknown ability "${arg}" — use one of: ${names.join(', ')}`;
}

/** The proficiency lists of a validated `member`, in the form /v1/check matches. */
export function proficienciesOf(member) {
    return {
        skill_proficiencies: (member.skill_proficiencies ?? []).map(normalizeSkillKey),
        save_proficiencies: (member.save_proficiencies ?? []).map(normalizeSkillKey),
    };
}

/** The /v1/party/validate body for a character already on the roster. */
function validateBody(entry) {
    return {
        name: entry.name,
        entity_id: entry.entity_id,
        build: entry.build,
        spells_known: entry.spells_known,
        hp_current: entry.hp_current,
    };
}

// The level an entry's hit dice were counted against. Earlier versions stored
// only the build, where a multiclass one has no `level`, and counted 1.
function countedLevel(entry) {
    return entry.character_level ?? (Number(entry.build?.level) || 1);
}

/**
 * What the roster keeps of a validated `member`: level, class, proficiencies.
 * `build` cannot say the first two when it lists several `classes`.
 */
function derivedFrom(member) {
    return {
        character_level: member.character_level,
        class_slug: member.class_slug,
        ...proficienciesOf(member),
    };
}

/**
 * The hit dice left once `before` (an entry already on the roster) is at
 * `level`: a level gained brings its die with it.
 */
export function hitDiceAfter(before, level) {
    if (!before) return level;
    const counted = countedLevel(before);
    const remaining = before.dice_remaining ?? counted;
    return Math.min(remaining + Math.max(0, level - counted), level);
}

// An entry saved by an earlier version lacks what is derived from a validated
// character; ask the bridge once and keep it.
async function ensureDerived(entry) {
    if (entry.character_level && entry.skill_proficiencies && entry.save_proficiencies) return;
    const result = await bridgeFetch('/v1/party/validate', { method: 'POST', body: validateBody(entry) });
    const dice = hitDiceAfter(entry, result.member.character_level);
    Object.assign(entry, derivedFrom(result.member), { dice_remaining: dice });
    saveSettings();
}

function capitalize(text) {
    const s = String(text).replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Finds a roster entry by PC name, case-insensitively, whether the roster
 * object is keyed by name or by some other id with a `.name` field.
 * @param {Record<string, object>} roster
 * @param {string} pcName
 * @returns {object|null}
 */
export function findRosterEntry(roster, pcName) {
    if (Object.hasOwn(roster, pcName) && roster[pcName]) return roster[pcName];
    const lower = pcName.toLowerCase();
    for (const key of Object.keys(roster)) {
        const entry = roster[key];
        if (key.toLowerCase() === lower) return entry;
        if (entry && typeof entry.name === 'string' && entry.name.toLowerCase() === lower) return entry;
    }
    return null;
}

/**
 * Whether an id the bridge returned cannot be this character's: it is empty
 * after `char:` (a name with no ASCII letters or digits), or another roster
 * entry already has it (names differing only in case or punctuation).
 * @param {Record<string, object>} roster
 * @param {string} entityId
 * @param {string} [ownKey] The roster key of the character being stored.
 */
export function idNeedsReplacing(roster, entityId, ownKey) {
    if (!entityId || entityId === 'char:') return true;
    return Object.keys(roster).some((key) => key !== ownKey && roster[key]?.entity_id === entityId);
}

/** A `char:pc-<random>` id no roster entry has. */
export function mintEntityId(roster) {
    let entityId;
    do {
        entityId = `char:pc-${Math.random().toString(36).slice(2, 8)}`;
    } while (idNeedsReplacing(roster, entityId));
    return entityId;
}

/**
 * The names of the entries that share an `entity_id` with another of them, one
 * group per shared id. In a fight they would be one combatant with one HP pool.
 * @param {Array<{name: string, entity_id: string}>} entries
 * @returns {string[][]}
 */
export function sharedIdGroups(entries) {
    const byId = new Map();
    for (const entry of entries) {
        if (!byId.has(entry.entity_id)) byId.set(entry.entity_id, []);
        byId.get(entry.entity_id).push(entry.name);
    }
    return [...byId.values()].filter((names) => names.length > 1);
}

/**
 * Validates a character, giving it an id of its own when the bridge's answer
 * is one it cannot keep.
 * @param {object} requestBody The /v1/party/validate body.
 * @param {string} storeKey The roster key the character is stored under.
 * @returns {Promise<{result: object, sent: object}>} The bridge's answer and
 *   the body that produced it (carrying the minted id, if one was needed).
 */
async function validateWithOwnId(requestBody, storeKey) {
    const validate = (body) => bridgeFetch('/v1/party/validate', { method: 'POST', body });
    const result = await validate(requestBody);
    const roster = getSettings().roster ?? {};
    if (!idNeedsReplacing(roster, result.member.entity_id, storeKey)) return { result, sent: requestBody };
    const sent = { ...requestBody, entity_id: mintEntityId(roster) };
    return { result: await validate(sent), sent };
}

/**
 * Builds and submits a /v1/check request (skill check or saving throw) for
 * a named roster PC, then narrates the result.
 * @param {'skill'|'saving_throw'} kind
 * @param {Record<string, string|number|undefined>} named `/nat20-check`/`/nat20-save` named args (pc, dc).
 * @param {string} arg The skill (for `skill`) or ability (for `saving_throw`).
 */
async function checkCommand(kind, named, arg) {
    const pcName = named?.pc;
    if (!pcName) {
        await postToChat('⚠️ nat20: specify pc=<name>, e.g. /nat20-check pc=Elara dc=15 stealth');
        return '';
    }

    const roster = getSettings().roster ?? {};
    const entry = findRosterEntry(roster, String(pcName));
    if (!entry) {
        await postToChat(`⚠️ nat20: no roster PC named "${pcName}" — add one with /nat20-pc`);
        return '';
    }

    const argError = checkArgError(kind, arg);
    if (argError) {
        await postToChat(`⚠️ nat20: ${argError}`);
        return '';
    }

    const body = {
        kind,
        ability_scores: entry.build?.ability_scores ?? {},
    };

    let label;
    if (kind === 'skill') {
        const skill = normalizeSkillKey(arg);
        body.skill = skill;
        body.ability = SKILL_ABILITY[skill] ?? 'str';
        label = `${capitalize(skill)} check`;
    } else {
        body.ability = normalizeSkillKey(arg);
        label = `${capitalize(arg)} save`;
    }

    if (named.dc !== undefined && named.dc !== null && named.dc !== '') {
        body.dc = Number(named.dc);
        if (!Number.isInteger(body.dc)) {
            await postToChat(`⚠️ nat20: dc= needs a whole number, got "${named.dc}"`);
            return '';
        }
    }

    const result = await run(async () => {
        await ensureDerived(entry);
        body.proficiency_bonus = 2 + Math.floor((entry.character_level - 1) / 4);
        body.proficient_skills = entry.skill_proficiencies;
        body.proficient_saves = entry.save_proficiencies;
        return bridgeFetch('/v1/check', { method: 'POST', body });
    });
    if (!result) return '';

    let msg = `📋 ${entry.name} ${label}`;
    if (body.dc !== undefined) msg += ` vs DC ${body.dc}`;
    msg += `: **${result.roll_total}**`;
    if (result.success === true) msg += ' — success';
    else if (result.success === false) msg += ' — failure';
    await postToChat(msg);
    return String(result.roll_total);
}

// Splits a comma-separated named-arg value ("fire-bolt, magic-missile") into
// a trimmed, empty-filtered list — used for /nat20-pc's spells=/equipment=.
export function parseCommaList(text) {
    if (text === undefined || text === null || text === '') return [];
    return String(text).split(',').map((s) => s.trim()).filter(Boolean);
}

// Builds the {str,dex,con,int,wis,cha} ability_scores object /v1/party/validate
// expects from /nat20-pc's named args. A named arg that's actually present
// overrides; anything omitted falls back to `existing` (an in-progress
// update's current scores) and finally to the SRD default of 10 — this is
// what lets `/nat20-pc name=elara level=4` update just the level without
// resetting every other ability score to 10.
export function abilityScoresFromNamed(named, existing = {}) {
    const pick = (key) => {
        const value = named?.[key];
        if (value === undefined || value === null || value === '') {
            return existing[key] !== undefined ? existing[key] : 10;
        }
        return Number(value);
    };
    return {
        str: pick('str'), dex: pick('dex'), con: pick('con'),
        int: pick('int'), wis: pick('wis'), cha: pick('cha'),
    };
}

/** The roster entry an upsert of `name` updates, and the key it is stored under. */
function findSlot(name) {
    const roster = getSettings().roster ?? {};
    const existing = findRosterEntry(roster, name);
    const storeKey = existing ? Object.keys(roster).find((k) => roster[k] === existing) : undefined;
    return { existing, storeKey };
}

/**
 * Shared /v1/party/validate → roster-store path used by /nat20-pc and
 * /nat20-pc-import. On success, stores the validate request body plus the
 * bits the bridge computed (entity_id, hp_max, current summary), persists,
 * and narrates the one-line summary.
 * @param {object} requestBody `{name, build, spells_known?, hp_current?, entity_id?}`.
 * @param {object} [opts]
 * @param {string} [opts.storeKey] Existing roster key to overwrite in place
 *   (case-insensitive re-run of `/nat20-pc` on an already-known PC), instead
 *   of defaulting to `requestBody.name` — avoids creating a second,
 *   differently-cased roster slot for the same character.
 * @param {object} [opts.existingEntry] The roster entry being updated, if
 *   any — its `hp_current`/`dice_remaining` are preserved (hp_current capped
 *   to the possibly-new hp_max) rather than reset by a partial update.
 * @returns {Promise<object|null>} The stored roster entry, or `null` on error
 *   (the `run()` funnel has already posted the bridge's error to chat).
 */
async function validateAndStore(requestBody, { storeKey, existingEntry } = {}) {
    const key = storeKey ?? requestBody.name;
    const validated = await run(() => validateWithOwnId(requestBody, key));
    if (!validated) return null;
    const { result, sent } = validated;

    const settings = getSettings();
    const hpMax = result.member.hp_max;
    const hpCurrent = requestBody.hp_current !== undefined
        ? (result.member.hp_current ?? hpMax)
        : existingEntry
            ? Math.min(existingEntry.hp_current ?? hpMax, hpMax)
            : (result.member.hp_current ?? hpMax);

    const entry = {
        ...sent,
        entity_id: result.member.entity_id,
        hp_max: hpMax,
        hp_current: hpCurrent,
        dice_remaining: hitDiceAfter(existingEntry, result.member.character_level),
        ...derivedFrom(result.member),
        summary: result.summary,
    };
    settings.roster[key] = entry;
    saveSettings();
    await postToChat(`✅ ${partyLine(entry)}`);
    return entry;
}

// GET /v1/srd/classes/{slug} → hit_die ("d10") → 10, memoized per class slug
// for the lifetime of the page (rest commands need it every call).
const hitDieCache = new Map();

async function getHitDieSize(classSlug) {
    // Without a slug the route is the class list, which has no hit die.
    if (!classSlug) throw new Error('the bridge names no class for this character, so its hit die is unknown');
    if (hitDieCache.has(classSlug)) return hitDieCache.get(classSlug);
    const entry = await bridgeFetch(`/v1/srd/classes/${encodeURIComponent(classSlug)}`);
    const match = /^d(\d+)$/.exec(String(entry.hit_die ?? '').trim());
    if (!match) throw new Error(`cannot read the hit die of class "${classSlug}"`);
    const size = Number(match[1]);
    hitDieCache.set(classSlug, size);
    return size;
}

/**
 * The character and item that `/nat20-equip` or `/nat20-unequip` names, or
 * null after saying what is missing.
 */
async function equipmentTarget(command, args) {
    // The item is the last word, since a name can have spaces and a slug cannot.
    const [, pcName, item] = /^(.*\S)\s+(\S+)$/.exec(String(args).trim()) ?? [];
    const slug = normalizeSlug(item ?? '');
    if (!pcName || !slug) {
        await postToChat(`⚠️ nat20: /${command} needs a PC name and an item slug, ` +
            `e.g. /${command} Elara hb-frost-brand`);
        return null;
    }

    const roster = getSettings().roster ?? {};
    const entry = findRosterEntry(roster, pcName);
    if (!entry) {
        await postToChat(`⚠️ nat20: no roster PC named "${pcName}" — add one with /nat20-pc`);
        return null;
    }

    const key = Object.keys(roster).find((k) => roster[k] === entry);
    const equipment = Array.isArray(entry.build?.equipment) ? entry.build.equipment : [];
    return { entry, key, slug, equipment };
}

/**
 * Re-validates a character with `equipment` and stores what the bridge makes of
 * it. A refusal leaves the entry as it was.
 * @returns {Promise<string>} The character's entity_id, or '' on a refusal.
 */
async function setEquipment(entry, key, equipment) {
    const build = { ...entry.build, equipment };
    const validated = await run(() => validateWithOwnId({ ...validateBody(entry), build }, key));
    if (!validated) return '';
    const { member, summary } = validated.result;

    Object.assign(entry, derivedFrom(member), {
        build,
        entity_id: member.entity_id,
        hp_max: member.hp_max,
        hp_current: member.hp_current ?? member.hp_max,
        dice_remaining: hitDiceAfter(entry, member.character_level),
        summary,
    });
    saveSettings();
    await postToChat(`✅ ${partyLine(entry)}`);
    return entry.entity_id ?? '';
}

export function registerRosterCommands({ cmd, SlashCommandNamedArgument, ARGUMENT_TYPE }) {
    cmd('nat20-check',
        'Skill check for a roster PC: /nat20-check pc=Elara dc=15 stealth',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'dc', typeList: ARGUMENT_TYPE.NUMBER }),
        ],
        async (named, skill) => checkCommand('skill', named, String(skill)));

    cmd('nat20-save',
        'Saving throw for a roster PC: /nat20-save pc=Elara dc=15 dex',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'dc', typeList: ARGUMENT_TYPE.NUMBER }),
        ],
        async (named, ability) => checkCommand('saving_throw', named, String(ability)));

    cmd('nat20-pc',
        'Create/update a roster PC: /nat20-pc name=Elara class=wizard species=elf-high level=3 ' +
        'str=8 dex=14 con=13 int=15 wis=12 cha=10 spells=fire-bolt,magic-missile equipment=quarterstaff',
        [
            SlashCommandNamedArgument.fromProps({ name: 'name', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'class', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'species', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'subclass', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'level', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'str', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'dex', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'con', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'int', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'wis', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'cha', typeList: ARGUMENT_TYPE.NUMBER }),
            SlashCommandNamedArgument.fromProps({ name: 'spells', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'equipment', typeList: ARGUMENT_TYPE.STRING }),
        ],
        async (named) => {
            if (!named?.name) {
                await postToChat('⚠️ nat20: /nat20-pc needs name=, class=, species=, and level=, e.g. ' +
                    '/nat20-pc name=Elara class=wizard species=elf-high level=3 str=8 dex=14 con=13 int=15 wis=12 cha=10');
                return '';
            }

            // Case-insensitive: re-running /nat20-pc on an already-known PC
            // (any casing) updates that same roster slot instead of creating
            // a second one (findRosterEntry is what every other command uses
            // to look PCs up, so staying consistent with it here matters).
            const { existing, storeKey } = findSlot(String(named.name));
            const existingBuild = existing?.build ?? {};

            if (!existing && (!named.class || !named.species || !named.level)) {
                await postToChat('⚠️ nat20: new PCs need class=, species=, and level=, e.g. ' +
                    '/nat20-pc name=Elara class=wizard species=elf-high level=3 str=8 dex=14 con=13 int=15 wis=12 cha=10');
                return '';
            }

            // Merge onto the existing build so an update that only passes
            // e.g. level= doesn't revert every omitted field (ability
            // scores back to 10, equipment/spells to empty) — new PCs have
            // no existingBuild, so this is a no-op for them.
            const requestBody = {
                name: existing ? existing.name : String(named.name),
                build: {
                    species_slug: named.species ? normalizeSlug(named.species) : existingBuild.species_slug,
                    class_slug: named.class ? normalizeSlug(named.class) : existingBuild.class_slug,
                    level: (named.level !== undefined && named.level !== null && named.level !== '')
                        ? Number(named.level) : existingBuild.level,
                    ability_scores: abilityScoresFromNamed(named, existingBuild.ability_scores),
                    equipment: (named.equipment !== undefined && named.equipment !== null && named.equipment !== '')
                        ? parseCommaList(named.equipment).map(normalizeSlug)
                        : (existingBuild.equipment ?? []),
                },
            };
            const subclassSlug = named.subclass ? normalizeSlug(named.subclass) : existingBuild.subclass_slug;
            if (subclassSlug) requestBody.build.subclass_slug = subclassSlug;

            const spells = (named.spells !== undefined && named.spells !== null && named.spells !== '')
                ? parseCommaList(named.spells).map(normalizeSlug)
                : (existing?.spells_known ?? []);
            if (spells.length) requestBody.spells_known = spells;

            if (existing?.entity_id) requestBody.entity_id = existing.entity_id;

            const entry = await validateAndStore(requestBody, { storeKey, existingEntry: existing });
            return entry?.entity_id ?? '';
        });

    cmd('nat20-pc-import',
        'Import a roster PC from raw JSON, e.g. /nat20-pc-import {"name":"Elara","build":{"species_slug":"elf-high",' +
        '"class_slug":"wizard","level":3,"ability_scores":{"str":8,"dex":14,"con":13,"int":15,"wis":12,"cha":10}}}',
        [],
        async (_named, raw) => {
            let requestBody;
            try {
                requestBody = JSON.parse(String(raw));
            } catch {
                await postToChat('⚠️ nat20: /nat20-pc-import needs valid JSON, e.g. /nat20-pc-import ' +
                    '{"name":"Elara","build":{"species_slug":"elf-high","class_slug":"wizard","level":3,' +
                    '"ability_scores":{"str":8,"dex":14,"con":13,"int":15,"wis":12,"cha":10}}}');
                return '';
            }
            if (!requestBody?.name) {
                await postToChat('⚠️ nat20: imported JSON needs a "name" field');
                return '';
            }

            // As /nat20-pc: a name already on the roster, in any casing,
            // updates that entry, which keeps its name, id, HP and hit dice.
            const { existing, storeKey } = findSlot(String(requestBody.name));
            if (existing) {
                requestBody.name = existing.name;
                requestBody.entity_id ??= existing.entity_id;
                requestBody.spells_known ??= existing.spells_known;
            }

            const entry = await validateAndStore(requestBody, { storeKey, existingEntry: existing });
            return entry?.entity_id ?? '';
        });

    cmd('nat20-party', 'List roster PCs', [],
        async () => {
            const roster = getSettings().roster ?? {};
            const names = Object.keys(roster);
            if (!names.length) {
                await postToChat('nat20: roster is empty — add a PC with /nat20-pc');
                return '';
            }

            const lines = names.map((key) => `- ${partyLine(roster[key])}`);
            await postToChat(`🎭 **Party**\n${lines.join('\n')}`);
            return String(names.length);
        });

    cmd('nat20-pc-remove', 'Remove a PC from the roster: /nat20-pc-remove Elara', [],
        async (_named, pcName) => {
            const roster = getSettings().roster ?? {};
            const entry = findRosterEntry(roster, String(pcName));
            if (!entry) {
                await postToChat(`⚠️ nat20: no roster PC named "${pcName}"`);
                return '';
            }

            const key = Object.keys(roster).find((k) => roster[k] === entry);
            delete roster[key];
            saveSettings();
            await postToChat(`🗑️ removed ${entry.name} from the roster`);
            return entry.name;
        });

    cmd('nat20-equip',
        'Add equipment to a roster PC and re-validate: /nat20-equip Elara hb-frost-brand',
        [],
        async (_named, args) => {
            const target = await equipmentTarget('nat20-equip', args);
            if (!target) return '';
            const { entry, key, slug, equipment } = target;

            // Validation keeps a slug it does not know, so ask for the item
            // first. This route knows homebrew (hb-) items too.
            const item = await run(async () => {
                try {
                    return await bridgeFetch(`/v1/srd/items/${encodeURIComponent(slug)}`);
                } catch (err) {
                    if (err.status === 404) err.message = `there is no item "${slug}" — nothing was added`;
                    throw err;
                }
            });
            if (!item) return '';

            if (equipment.some((carried) => normalizeSlug(carried) === slug)) {
                await postToChat(`nat20: ${entry.name} already has ${slug}`);
                return entry.entity_id ?? '';
            }
            return setEquipment(entry, key, [...equipment, slug]);
        });

    cmd('nat20-unequip',
        'Remove equipment from a roster PC and re-validate: /nat20-unequip Elara hb-frost-brand',
        [],
        async (_named, args) => {
            const target = await equipmentTarget('nat20-unequip', args);
            if (!target) return '';
            const { entry, key, slug, equipment } = target;

            const index = equipment.findIndex((carried) => normalizeSlug(carried) === slug);
            if (index < 0) {
                await postToChat(`⚠️ nat20: ${entry.name} has no ${slug}`);
                return '';
            }
            return setEquipment(entry, key, equipment.toSpliced(index, 1));
        });

    cmd('nat20-rest',
        'Short/long rest for a roster PC: /nat20-rest pc=Elara dice=2 short  |  /nat20-rest pc=Elara long',
        [
            SlashCommandNamedArgument.fromProps({ name: 'pc', typeList: ARGUMENT_TYPE.STRING }),
            SlashCommandNamedArgument.fromProps({ name: 'dice', typeList: ARGUMENT_TYPE.NUMBER }),
        ],
        async (named, kind) => {
            const restKind = String(kind).trim().toLowerCase();
            if (restKind !== 'short' && restKind !== 'long') {
                await postToChat('⚠️ nat20: /nat20-rest needs "short" or "long", e.g. /nat20-rest pc=Elara dice=2 short');
                return '';
            }

            const pcName = named?.pc;
            if (!pcName) {
                await postToChat('⚠️ nat20: specify pc=<name>, e.g. /nat20-rest pc=Elara dice=2 short');
                return '';
            }

            const roster = getSettings().roster ?? {};
            const entry = findRosterEntry(roster, String(pcName));
            if (!entry) {
                await postToChat(`⚠️ nat20: no roster PC named "${pcName}" — add one with /nat20-pc`);
                return '';
            }

            let diceToSpend;
            if (restKind === 'short') {
                diceToSpend = Number(named.dice);
                if (!diceToSpend) {
                    await postToChat('⚠️ nat20: /nat20-rest short needs dice=<n>, e.g. /nat20-rest pc=Elara dice=2 short');
                    return '';
                }
            }

            const conModifier = Math.floor((Number(entry.build?.ability_scores?.con ?? 10) - 10) / 2);
            let hpBefore;

            const result = await run(async () => {
                await ensureDerived(entry);
                const hitDieSize = await getHitDieSize(entry.class_slug);
                hpBefore = entry.hp_current;
                const body = {
                    hit_die_size: hitDieSize,
                    dice_remaining: entry.dice_remaining ?? entry.character_level,
                    dice_total: entry.character_level,
                    hp_current: entry.hp_current,
                    hp_max: entry.hp_max,
                };
                if (restKind === 'short') {
                    body.dice_to_spend = diceToSpend;
                    body.con_modifier = conModifier;
                    return bridgeFetch('/v1/rest/short', { method: 'POST', body });
                }
                return bridgeFetch('/v1/rest/long', { method: 'POST', body });
            });
            if (!result) return '';

            entry.hp_current = result.hp_current;
            entry.dice_remaining = result.dice_remaining;
            saveSettings();
            // The change in HP: the bridge's `healed` is what was rolled, which
            // can be more than the character was missing.
            await postToChat(`💤 ${entry.name} takes a ${restKind} rest — heals ${entry.hp_current - hpBefore}, ` +
                `HP ${entry.hp_current}/${entry.hp_max}, hit dice remaining ${entry.dice_remaining}`);
            return String(entry.hp_current);
        });
}
