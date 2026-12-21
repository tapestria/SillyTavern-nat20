import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadExtension } from './support/st.js';

const st = await loadExtension();

// Every command the extension registers, with what a user sees of it.
const COMMANDS = {
    'nat20-attack': {
        args: ['weapon:string', 'pc:string', 'action:string'],
        help: 'Attack in combat: /nat20-attack weapon=<slug> pc=<name> <target>  |  a summon: /nat20-attack pc=<summon> action=<stat-block action, e.g. rend> <target>',
    },
    'nat20-cast': {
        args: ['pc:string', 'slot:number'],
        help: 'Cast a spell in combat: /nat20-cast pc=<name> [slot=<level>] <spell-slug> <target>',
    },
    'nat20-check': {
        args: ['pc:string', 'dc:number'],
        help: 'Skill check for a roster PC: /nat20-check pc=Elara dc=15 stealth',
    },
    'nat20-end': {
        args: [],
        help: 'End the current combat and show the outcome',
    },
    'nat20-equip': {
        args: [],
        help: 'Add equipment to a roster PC and re-validate: /nat20-equip Elara hb-frost-brand',
    },
    'nat20-feature': {
        args: ['pc:string', 'activity:string'],
        help: 'Use a class feature in combat: /nat20-feature pc=<name> [activity=<id>] <feature-slug> <target>',
    },
    'nat20-fight': {
        args: ['party:string'],
        help: 'Start a combat: /nat20-fight party=Elara,Brom goblin-warrior goblin-warrior (party defaults to the whole roster)',
    },
    'nat20-forge-item': {
        args: ['name:string', 'base:string', 'bonus:number', 'damage:string'],
        help: 'Forge a magic item: /nat20-forge-item name="Frost Brand" base=longsword damage=1d6:cold bonus=1',
    },
    'nat20-homebrew-import': {
        args: ['category:string'],
        help: 'Import homebrew content: /nat20-homebrew-import category=items {"name":"Frost Brand",...} (default: items)',
    },
    'nat20-lookup': {
        args: [],
        help: 'Look up an SRD entry by name, e.g. /nat20-lookup fireball',
    },
    'nat20-map': {
        args: [],
        help: 'Draw the battlefield: who stands where, plus terrain and walls',
    },
    'nat20-next': {
        args: [],
        help: 'Advance the current monster\'s turn',
    },
    'nat20-party': {
        args: [],
        help: 'List roster PCs',
    },
    'nat20-pass': {
        args: ['pc:string'],
        help: 'End a party member\'s turn without acting, e.g. when unconscious: /nat20-pass pc=<name>',
    },
    'nat20-pc': {
        args: ['name:string', 'class:string', 'species:string', 'subclass:string', 'level:number', 'str:number', 'dex:number', 'con:number', 'int:number', 'wis:number', 'cha:number', 'spells:string', 'equipment:string'],
        help: 'Create/update a roster PC: /nat20-pc name=Elara class=wizard species=elf-high level=3 str=8 dex=14 con=13 int=15 wis=12 cha=10 spells=fire-bolt,magic-missile equipment=quarterstaff',
    },
    'nat20-pc-import': {
        args: [],
        help: 'Import a roster PC from raw JSON, e.g. /nat20-pc-import {"name":"Elara","build":{"species_slug":"elf-high","class_slug":"wizard","level":3,"ability_scores":{"str":8,"dex":14,"con":13,"int":15,"wis":12,"cha":10}}}',
    },
    'nat20-pc-remove': {
        args: [],
        help: 'Remove a PC from the roster: /nat20-pc-remove Elara',
    },
    'nat20-rest': {
        args: ['pc:string', 'dice:number'],
        help: 'Short/long rest for a roster PC: /nat20-rest pc=Elara dice=2 short  |  /nat20-rest pc=Elara long',
    },
    'nat20-roll': {
        args: [],
        help: 'Roll dice, e.g. /nat20-roll 2d6+3',
    },
    'nat20-save': {
        args: ['pc:string', 'dc:number'],
        help: 'Saving throw for a roster PC: /nat20-save pc=Elara dc=15 dex',
    },
    'nat20-status': {
        args: [],
        help: 'Show the current combat round, turn order, HP, and conditions',
    },
    'nat20-unequip': {
        args: [],
        help: 'Remove equipment from a roster PC and re-validate: /nat20-unequip Elara hb-frost-brand',
    },
    'nat20-use-item': {
        args: ['pc:string'],
        help: 'Use an item in combat: /nat20-use-item pc=<name> <item-slug> <target>',
    },
};

test('registers every slash command with its help and named arguments', () => {
    const registered = Object.fromEntries([...st.commands.values()].map((command) => [command.name, {
        args: command.namedArgumentList.map((arg) => `${arg.name}:${arg.typeList}`),
        help: command.helpString,
    }]));

    assert.deepEqual(registered, COMMANDS);
});

test('index.js keeps its exports', () => {
    assert.deepEqual(Object.keys(st.exports).sort(), ['bridgeFetch', 'getSettings', 'postToChat']);
});
