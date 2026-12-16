import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_FOLDER, extensionFolder } from '../folder.js';

const base = 'http://127.0.0.1:8000/scripts/extensions/third-party';

test('reads the folder of a default install', () => {
    assert.equal(extensionFolder(`${base}/SillyTavern-nat20/index.js`), 'SillyTavern-nat20');
});

test('reads a folder with another name', () => {
    assert.equal(extensionFolder(`${base}/my-fork/index.js`), 'my-fork');
});

test('decodes an encoded folder name', () => {
    assert.equal(extensionFolder(`${base}/Nat20%20rules/index.js`), 'Nat20 rules');
});

test('ignores a query string or a hash', () => {
    assert.equal(extensionFolder(`${base}/other-name/index.js?v=2#x`), 'other-name');
});

test('works behind a path prefix', () => {
    const url = 'https://example.org/st/scripts/extensions/third-party/other-name/index.js';
    assert.equal(extensionFolder(url), 'other-name');
});

test('falls back to the default folder when the URL has no third-party folder', () => {
    assert.equal(extensionFolder('http://127.0.0.1:8000/index.js'), DEFAULT_FOLDER);
    assert.equal(extensionFolder(`${base}/index.js`), DEFAULT_FOLDER);
    assert.equal(extensionFolder('not a url'), DEFAULT_FOLDER);
});
