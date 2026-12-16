// Where SillyTavern installed this extension.
//
// SillyTavern names a third-party extension's folder after the last part of
// the URL the user pasted, so the folder is not always "SillyTavern-nat20"
// (a fork, a renamed repository or a manual copy each land elsewhere). The
// settings panel has to be loaded from the real folder, which is the one this
// module was served from.

export const DEFAULT_FOLDER = 'SillyTavern-nat20';

/**
 * The extension's folder under `third-party/`, read from a module URL such as
 * `http://host/scripts/extensions/third-party/<folder>/index.js`.
 *
 * @param {string} moduleUrl usually `import.meta.url`
 * @returns {string} the folder name, or DEFAULT_FOLDER if the URL has none
 */
export function extensionFolder(moduleUrl) {
    let segments;
    try {
        segments = new URL(moduleUrl).pathname.split('/');
    } catch {
        return DEFAULT_FOLDER;
    }
    const i = segments.lastIndexOf('third-party');
    const folder = i >= 0 ? segments[i + 1] : '';
    if (!folder || i + 2 >= segments.length) return DEFAULT_FOLDER;
    try {
        return decodeURIComponent(folder);
    } catch {
        return folder;
    }
}
