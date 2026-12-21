import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bridgeVersionOk, formatDetail, normalizeSlug } from '../bridge.js';

test('accepts 0.7.0 and newer bridges', () => {
    for (const version of ['0.7.0', '0.7.1', '0.8.6', '0.10.0', '1.0', '0.7']) {
        assert.equal(bridgeVersionOk(version), true, version);
    }
});

test('refuses older bridges and missing versions', () => {
    for (const version of ['0.6.9', '0.6', '0', '', undefined, null, 'dev']) {
        assert.equal(bridgeVersionOk(version), false, String(version));
    }
});

test('passes a string detail through', () => {
    assert.equal(formatDetail('actor_incapacitated'), 'actor_incapacitated');
    assert.equal(formatDetail(undefined), undefined);
});

test('flattens a list of validation errors, naming each field without "body"', () => {
    const detail = [
        { loc: ['body', 'build', 'level'], msg: 'Field required' },
        { loc: ['body'], msg: 'Value error' },
        {},
    ];

    assert.equal(formatDetail(detail), 'build.level: Field required; Value error; {}');
});

test('turns a name into an SRD slug', () => {
    assert.equal(normalizeSlug('  Cure Wounds '), 'cure-wounds');
    assert.equal(normalizeSlug('magic_missile'), 'magic-missile');
    assert.equal(normalizeSlug("Hunter's Mark"), 'hunters-mark');
    assert.equal(normalizeSlug('!!!'), '');
});
