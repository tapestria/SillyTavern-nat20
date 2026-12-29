# SillyTavern-nat20

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](./LICENSE)
[![Engine: nat20](https://img.shields.io/badge/engine-nat20-green.svg)](https://github.com/tapestria/nat20)
[![By: tapestria.quest](https://img.shields.io/badge/by-tapestria.quest-8a2be2.svg)](https://tapestria.quest)

> **Deprecated since 29 December 2026.** Version 0.3.0 is the last planned release, and there will be no
> new features. For fifth edition rules in SillyTavern, use
> **[SillyTavern-Glitnir](https://github.com/tapestria/SillyTavern-Glitnir)**: there is nothing to run beside
> SillyTavern, the model calls the tools by itself, and your characters and campaigns are saved.
>
> This extension keeps working. Stay with it if you play offline or without an account, use Text Completion
> or a model without function calling, or need homebrew spells and classes.

**Real 5e SRD dice and rules in your SillyTavern chats.** The model narrates; the
rules engine decides attacks, damage, checks, saves and spells.

A [SillyTavern](https://github.com/SillyTavern/SillyTavern) UI extension that
talks to `nat20-bridge`, a localhost FastAPI sidecar around the
[nat20](https://github.com/tapestria/nat20) SRD 5.2 rules engine. It lets a
SillyTavern chat resolve real 5e combat mechanics (attacks, checks, saves,
spellcasting, etc.) instead of relying on the LLM to freehand dice math, and
narrates the results back into chat.

> 🎲 **Made by the team behind [Tapestria](https://tapestria.quest)**, an AI-run tabletop
> RPG set in Aethernia, a persistent dark-fantasy world that every player shares. Nat20
> is the rules engine the game runs on. If you like real 5e rules under your AI
> roleplay, **[join the Tapestria alpha waitlist](https://tapestria.quest)**.

This repo is **only** the browser-side extension. It does not ship, install,
or configure the bridge itself — the bridge is a separate process you start
yourself (see below). There is no SillyTavern server-plugin involved and no
`config.yaml` changes are required; this is a pure client-side extension plus
an external sidecar it calls over HTTP.

## Install

1. In SillyTavern: **Extensions → Install extension**, paste this repo's git
   URL (`https://github.com/tapestria/SillyTavern-nat20`), and install.
2. Start the bridge in a terminal (it must be running before you use the
   extension):

   ```bash
   uvx nat20-bridge
   # or
   uv tool run nat20-bridge
   ```

   The extension needs `nat20-bridge` 0.7.0 or newer; it refuses to start a
   fight on an older one. If `uvx` has cached an older release, run
   `uvx nat20-bridge@latest`.

   Useful flags:

   | Flag | Default | Purpose |
   | --- | --- | --- |
   | `--host` | `127.0.0.1` | Interface to bind |
   | `--port` | `8020` | Port to bind |
   | `--data-dir` | `~/.nat20-bridge` | Directory for homebrew/session data |
   | `--max-combats` | `16` | How many fights stay live; starting one more ends the least recently used |

3. In SillyTavern, open **Extensions → Nat20 Rules Engine** and confirm the
   **Bridge URL** matches where you started the bridge (default
   `http://127.0.0.1:8020`), then click **Test connection**. A green status
   line showing `bridge <ver> · engine <ver> · data <ver>` means you're
   connected.

## Command reference

SillyTavern's STscript grammar requires all `name=value` arguments to appear
before any positional/unnamed arguments on the line, so always put `weapon=`,
`pc=`, `party=`, etc. first and the plain-text argument(s) last.

| Command | Description |
| --- | --- |
| `/nat20-roll <dice>` | Roll dice via the bridge, e.g. `/nat20-roll 2d6+3`. |
| `/nat20-check pc=<name> [dc=<n>] <skill>` | Skill check for a roster PC, e.g. `/nat20-check pc=Elara dc=15 stealth`. Adds the proficiency bonus when the bridge says the build grants the skill (from a background or choices, which `/nat20-pc` does not set: use `/nat20-pc-import` with `background_slug`); an unknown skill is refused with the list of valid ones. |
| `/nat20-save pc=<name> [dc=<n>] <ability>` | Saving throw for a roster PC, e.g. `/nat20-save pc=Elara dc=15 dex`. Takes a short or full ability name and adds the proficiency bonus when the class grants it. |
| `/nat20-lookup <name>` | Look up an SRD entry by name across spells/items/monsters/etc, e.g. `/nat20-lookup fireball`. Shows a monster's AC, HP, CR, type and actions, an item's cost, weight, damage and properties, and the description where there is one. A miss lists up to five slugs containing what was typed. |
| `/nat20-pc name=<n> class=<slug> species=<slug> [subclass=<slug>] level=<n> str= dex= con= int= wis= cha= [spells=<a,b>] [equipment=<a,b>]` | Create or update (case-insensitive, in place) a roster PC. |
| `/nat20-pc-import <json>` | Import a roster PC from raw `/v1/party/validate`-shaped JSON. A name already on the roster (in any casing) updates that entry: the build is replaced by the imported one, and its id, HP and hit dice are kept. |
| `/nat20-party` | List roster PCs with class/level/HP/summary. |
| `/nat20-pc-remove <name>` | Remove a PC from the roster. |
| `/nat20-equip <name> <item-slug>` | Add an item to a PC's equipment and re-validate, e.g. `/nat20-equip Elara hb-frost-brand`. The last word is the item, so the name may contain spaces. An item the bridge does not have (SRD or homebrew) is refused, and one the PC already has is not added again. |
| `/nat20-unequip <name> <item-slug>` | Remove one item from a PC's equipment and re-validate. |
| `/nat20-rest pc=<name> dice=<n> short` / `/nat20-rest pc=<name> long` | Short or long rest for a roster PC. Reports the HP actually regained. |
| `/nat20-fight [party=<name,name,...>] <monster-slug>...` | Start a combat against the given monster slugs (each instantiated separately, so repeat a slug for multiple copies). `party=` defaults to the whole roster; errors if the roster is empty. Stores the returned `combat_id` for subsequent turn commands. |
| `/nat20-attack weapon=<slug> [pc=<name>] <target>` / `/nat20-attack action=<id> [pc=<summon>] <target>` | Submit an attack intent. `pc=` picks the actor explicitly: a party PC in the fight, or a creature one of them summoned (Summon Dragon's Draconic Spirit); otherwise the current actor, if it's one of those. A summon attacks with an action from its stat block (`action=rend`). `<target>` matches an `entity_id` exactly, then a whole combatant name, then a name prefix (names case-insensitive); when several match, dead combatants are skipped unless only the dead match (errors on no match or ambiguous matches). |
| `/nat20-cast [pc=<name>] [slot=<level>] <spell-slug> [<target>]` | Submit a cast-spell intent; `slot=` upcasts; target is optional for self-targeted spells. |
| `/nat20-use-item [pc=<name>] <item-slug> [<target>]` | Submit a use-item intent. |
| `/nat20-feature [pc=<name>] [activity=<id>] <feature-slug> [<target>]` | Submit a use-feature intent (class features); `activity=` picks one option of a multi-option feature such as Channel Divinity. |
| `/nat20-pass [pc=<name>]` | End the turn of a party member or a summon. A turn stays open while its actor still has something left to do (a level 5 fighter after one attack, for example, or a summon), and an unconscious (or dead) character still gets turns; this ends either. |
| `/nat20-next` | Advance the current monster's turn. If the engine can't resolve the action the foe picked (a few stat blocks, listed in nat20's backlog), it says so: retry, or `/nat20-end`. |
| `/nat20-status` | Render a markdown table of the current round's turn order, HP, and conditions, with `➤` marking the current actor. |
| `/nat20-map` | Draw the battlefield: a token per combatant on the bridge's grid, plus blocked/difficult/cover terrain and wall segments. The current actor is ringed, dead combatants struck through, and a cell holding several combatants shows a count badge. The map is display-only: it is posted as a hidden message, so the model does not read it. |
| `/nat20-end` | End the active combat, post the outcome (`ended_reason`, XP, loot if present), and clear the stored combat id. |
| `/nat20-forge-item name="<name>" base=<slug> [bonus=<n>] [damage=<XdY:type>]` | Forge a magic item via `/v1/forge/item`, e.g. `/nat20-forge-item name="Frost Brand" base=longsword damage=1d6:cold bonus=1`. |
| `/nat20-homebrew-import [category=<cat>] <json>` | Import homebrew content via `/v1/homebrew/{category}` (default `items`); same endpoint the settings-panel importer uses. |

Every roster character has its own `entity_id`. The bridge makes one from the
ASCII letters and digits of the name; when that leaves nothing, or another
character already has it, the extension stores a `char:pc-<random>` id instead.
`/nat20-fight` refuses to start if two of the chosen characters still share one
(a roster saved by an earlier version): re-run `/nat20-pc name=<name>` for one
of them to give it a new id.

A `|` character ends a slash command, so JSON containing one cannot be passed
to `/nat20-pc-import` or `/nat20-homebrew-import` as it is. Import homebrew like
that through the settings panel instead.

A request the bridge does not answer is given up after 10 seconds (60 for a
fight's requests). A failed request is followed by one health check, to tell a
bridge that is not running from one that is running but hit a server error
(its terminal has the details).

Hit points carry out of a fight. When one is closed, by `/nat20-end` or by
starting another, each character's HP on the roster becomes what they ended it
with, and the next fight and `/nat20-rest` start from there. A character at 0
HP stays on the roster and begins the next fight unconscious. A fight the
bridge has already forgotten (restarted or expired) leaves the roster as it was.

The fight in progress is known only to the browser tab that started it, whatever
chat is open there. Reloading the page, or opening SillyTavern in another tab,
loses track of it: the turn commands answer "no active combat" and its damage
does not reach the roster, so run `/nat20-end` before you reload. The roster is
part of SillyTavern's settings, which the last tab to save overwrites; change it
in one tab at a time.

`/nat20-attack`, `/nat20-cast` and `/nat20-use-item` refuse a weapon, spell or
item the bridge does not have, and the turn is not used.

Every combat-turn command errors with "no active combat" if none is running
(start one with `/nat20-fight`). Only `/nat20-end` closes a fight: after each
turn the extension reads the combat view and, once every foe (or every party
member) is dead, posts a reminder to `/nat20-end`. Starting a new fight ends
the previous one, and if the bridge no longer knows the stored fight (it was
restarted, or the fight expired) the extension clears it. When the engine
refuses an intent partway through (the bridge's 422), the extension posts the
turn order so you can see what was already spent.

## Settings

- **Bridge URL** — base URL of the running `nat20-bridge` process. Surrounding
  spaces and trailing slashes are ignored, an empty field means
  `http://127.0.0.1:8020`, and only `http://` and `https://` addresses are
  used. For a host other than this machine, the panel says that character data
  will be sent there.
- **Homebrew JSON** — pick a category (items, monsters, spells, species,
  classes, subclasses, backgrounds, feats, features), paste the raw entry
  JSON, and click **Import homebrew** to `POST` it to
  `/v1/homebrew/{category}` on the bridge. Success shows the returned slug;
  failure shows the bridge's error message.

Settings persist under SillyTavern's `extensionSettings.nat20`:

```json
{
    "bridgeUrl": "http://127.0.0.1:8020",
    "roster": {
        "<character name>": {
            "name": "...",
            "entity_id": "...",
            "build": {},
            "spells_known": [],
            "hp_current": 0,
            "hp_max": 0,
            "dice_remaining": 0,
            "character_level": 0,
            "class_slug": "...",
            "skill_proficiencies": [],
            "save_proficiencies": [],
            "summary": "..."
        }
    }
}
```

## Manual smoke test

Run this after installing the extension and starting the bridge to confirm
the end-to-end path works. Each step's expected chat output is shown as a
loose shape — exact wording/rolls will vary.

1. Start `nat20-bridge`.
2. Load SillyTavern, open the Nat20 extension panel, click **Test
   connection**.
   - Expect: a green status line `bridge <ver> · engine <ver> · data <ver>`.
3. `/nat20-pc name=Elara class=wizard species=elf-high level=3 str=8 dex=14 con=13 int=15 wis=12 cha=10 spells=fire-bolt,magic-missile`
   - Expect: `✅ Elara — <class/level/HP summary>` in chat.
4. `/nat20-forge-item name="Frost Brand" base=quarterstaff damage=1d6:cold bonus=1`
   - Expect: `🔨 <forged-item summary>` in chat (a slug like `hb-frost-brand`).
5. `/nat20-equip Elara hb-frost-brand`
   - Expect: `✅ Elara — <summary>` (the bridge re-validated the build with
     the new item; the summary line itself doesn't list equipment).
6. `/nat20-fight goblin-warrior`
   - Expect: the fight's opening narration block posted to chat (round 1,
     initiative order established).
7. `/nat20-status`
   - Expect: a markdown table (`| | Name | HP | Conditions |`) with `➤`
     marking whoever's turn it is.
8. If it's Elara's turn: `/nat20-attack weapon=quarterstaff goblin` (or
   `/nat20-cast fire-bolt goblin`). If it's the goblin's turn: `/nat20-next`.
   - Expect: narration of the attack/spell/monster-turn's outcome; repeat
     this step (checking `/nat20-status` as needed) until one side is down.
   - Expect on the finishing turn: `⚔️ Every foe is down — /nat20-end to
     settle the fight.`
9. `/nat20-end`
   - Expect: `🏁 Combat ended — <victory/defeat_tpk/flee/forced>` with XP/loot
     if the bridge returned any.

## Known limitations

- **A multiclass character's rest rolls one hit die size**, that of the class
  the bridge names as its class, for every die: the bridge's rest takes a single
  size.
- **Expertise is not applied** to `/nat20-check`: the bridge's check takes
  proficiencies only, so an expert skill adds the proficiency bonus once.
- Engine gaps (stat blocks it can't run yet, features that raise) are tracked
  in [nat20](https://github.com/tapestria/nat20)'s backlog.
- **Monster movement ignores occupancy, so `/nat20-map` can stack tokens.**
  PC moves honour occupied cells, but the engine's monster walk paths don't
  (a documented asymmetry upstream), so a monster may end its move inside
  another combatant's square. The map overlaps stacked tokens and shows a
  count badge rather than hiding any, but the topmost token still covers
  the others.

## Development

`index.js` wires up the settings panel and registers the commands; `bridge.js`,
`chat.js`, `roster.js`, `combat.js` and `content.js` hold the rest, and reach
SillyTavern only inside functions, so Node can import them. `grid.js` and
`folder.js` are pure and unit-tested, as are the helpers in the other modules.
Tests use Node's built-in runner — no dependencies to install:

```bash
npm test
```

## License

AGPL-3.0-or-later — see [LICENSE](./LICENSE).

---

Built by the [Tapestria](https://github.com/tapestria) team. Nat20 is the deterministic
rules oracle behind [Tapestria](https://tapestria.quest), an AI-run tabletop RPG where
every player's choices change one shared, persistent world. Join the alpha waitlist at
**[tapestria.quest](https://tapestria.quest)**.
