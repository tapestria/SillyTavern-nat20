// Nat20 Rules Engine — SillyTavern UI extension.
//
// Talks to a localhost FastAPI sidecar ("nat20-bridge", default
// http://127.0.0.1:8020) that wraps the nat20 rules engine. This file wires up
// the settings panel and registers the slash commands; the rest is in bridge.js,
// chat.js, roster.js, combat.js and content.js.

import { bridgeFetch, getCtx, getSettings, isLoopback, normalizeBridgeUrl, requireBridgeVersion,
    saveSettings } from './bridge.js';
import { postToChat } from './chat.js';
import { registerCombatCommands } from './combat.js';
import { registerContentCommands } from './content.js';
import { extensionFolder } from './folder.js';
import { registerRosterCommands } from './roster.js';

// The install folder's real name, so the settings panel loads after a fork or
// a rename of the repository (SillyTavern names the folder after the URL).
const EXTENSION_ID = extensionFolder(import.meta.url);

function setStatus($el, ok, text) {
    $el.text(text)
        .toggleClass('nat20-status--ok', ok)
        .toggleClass('nat20-status--error', !ok);
}

async function onTestConnectionClick() {
    const $status = $('#nat20_status');
    setStatus($status, true, 'checking…');
    try {
        const health = await requireBridgeVersion();
        setStatus($status, true, `bridge ${health.bridge} · engine ${health.engine} · data ${health.data}`);
    } catch (err) {
        setStatus($status, false, err.message);
    }
}

async function onHomebrewImportClick() {
    const $status = $('#nat20_status');
    const category = $('#nat20_homebrew_category').val();
    const raw = $('#nat20_homebrew_json').val();
    let payload;
    try {
        payload = JSON.parse(raw);
    } catch {
        setStatus($status, false, 'Invalid JSON');
        return;
    }
    try {
        // POST /v1/homebrew/{category} with the raw entry JSON as the body;
        // category is one of items/monsters/spells/species/classes/
        // subclasses/backgrounds/feats/features. Success returns the entry's
        // slug; failure carries the server's `detail` message.
        const result = await bridgeFetch(`/v1/homebrew/${encodeURIComponent(category)}`, { method: 'POST', body: payload });
        setStatus($status, true, `Imported as "${result.slug}".`);
    } catch (err) {
        setStatus($status, false, err.message);
    }
}

// Says, under the URL field, when character data will leave this machine.
function showRemoteNotice() {
    let notice = '';
    try {
        const url = normalizeBridgeUrl(getSettings().bridgeUrl);
        if (!isLoopback(url)) notice = `Character data will be sent to ${new URL(url).host}.`;
    } catch {
        // Not a usable URL, so nothing will be sent; the status line says why.
    }
    $('#nat20_remote_notice').text(notice);
}

function onBridgeUrlInput() {
    const settings = getSettings();
    settings.bridgeUrl = $('#nat20_bridge_url').val();
    saveSettings();
    showRemoteNotice();
}

// On leaving the field rather than on each keystroke, so a half-typed URL is
// not reported as wrong.
function onBridgeUrlChange() {
    try {
        normalizeBridgeUrl(getSettings().bridgeUrl);
        setStatus($('#nat20_status'), true, '');
    } catch (err) {
        setStatus($('#nat20_status'), false, err.message);
    }
}

function registerCommands() {
    const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument,
        ARGUMENT_TYPE } = getCtx();

    const cmd = (name, helpString, namedArgs, callback) =>
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name, helpString, namedArgumentList: namedArgs, callback,
        }));

    const parser = { cmd, SlashCommandNamedArgument, ARGUMENT_TYPE };
    registerContentCommands(parser);
    registerRosterCommands(parser);
    registerCombatCommands(parser);
}

async function loadSettingsPanel() {
    const settingsHtml = await getCtx().renderExtensionTemplateAsync(`third-party/${EXTENSION_ID}`, 'settings');
    $('#extensions_settings2').append(settingsHtml);

    const settings = getSettings();
    $('#nat20_bridge_url').val(settings.bridgeUrl);

    $('#nat20_bridge_url').on('input', onBridgeUrlInput);
    $('#nat20_bridge_url').on('change', onBridgeUrlChange);
    showRemoteNotice();
    onBridgeUrlChange();
    $('#nat20_test_connection').on('click', onTestConnectionClick);
    $('#nat20_homebrew_import').on('click', onHomebrewImportClick);
}

jQuery(async () => {
    // First, so the commands work even if the settings panel cannot load.
    registerCommands();
    try {
        await loadSettingsPanel();
    } catch (err) {
        console.error('[nat20] could not load the settings panel:', err);
    }
});

export { bridgeFetch, getSettings, postToChat };
