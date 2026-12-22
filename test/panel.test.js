import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('the stylesheet leaves the drawer to SillyTavern, which keeps it closed until it is clicked', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const drawer = rules.filter(([, selector]) => /\.inline-drawer-content\s*(,|$)/.test(selector.trim()));

    assert.deepEqual(drawer.filter(([, , body]) => /\bdisplay\s*:/.test(body)).map(([, selector]) => selector.trim()), []);
});
