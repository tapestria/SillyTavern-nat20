// What the extension says in chat. `postToChat` is the only place that touches
// SillyTavern chat internals; call it rather than reaching into the context.

import { getCtx, MODULE } from './bridge.js';

/**
 * Inserts a narrator-style message into the current chat so the LLM
 * narrates around it. This is the single function in the extension that
 * touches SillyTavern chat internals (ctx.chat / addOneMessage / saveChat) —
 * keep it that way so future ST message-shape drift only needs a fix here.
 * @param {string} text
 */
export async function postToChat(text) {
    const ctx = getCtx();
    const message = {
        name: 'Nat20',
        is_user: false,
        is_system: false,
        send_date: Date.now(),
        mes: text,
        extra: { isSmallSys: false },
    };

    // ST's own callers push to `chat` before calling addOneMessage (see
    // public/script.js `addOneMessage`, which reads `chat.indexOf(mes)` to
    // find the message it just rendered), so mirror that order here.
    if (Array.isArray(ctx.chat)) {
        ctx.chat.push(message);
    }

    if (typeof ctx.addOneMessage === 'function') {
        ctx.addOneMessage(message);
    } else if (typeof ctx.sendSystemMessage === 'function') {
        // Defensive fallback for older/unusual ST builds where
        // addOneMessage isn't exposed on the context.
        ctx.sendSystemMessage('generic', text);
    } else {
        console.warn(`[${MODULE}] no chat-insertion API available on context; message not displayed:`, text);
    }

    if (typeof ctx.saveChat === 'function') {
        await ctx.saveChat();
    }
}

/** Shared error funnel: bridge errors land in chat instead of the console. */
export async function run(fn) {
    try {
        return await fn();
    } catch (e) {
        await postToChat(`⚠️ nat20: ${e.message}`);
        return null;
    }
}
