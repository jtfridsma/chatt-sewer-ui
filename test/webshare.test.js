import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

test('guest-payment label retries stop after wrapping and remain stopped on re-enable', async () => {
    const { outputFiles } = await build({
        stdin: {
            contents: `export { setupWebShareEnhancements } from './src/scripts/templates/webshare.js';`,
            resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'webshare',
    });
    const dom = new JSDOM('<html data-csui-enabled="true"><body></body></html>', {
        runScripts: 'outside-only',
    });
    const { window } = dom;
    const pending = new Map();
    let nextId = 0;
    window.setTimeout = (callback) => {
        pending.set(++nextId, callback);
        return nextId;
    };
    window.clearTimeout = (id) => pending.delete(id);
    try {
        window.eval(outputFiles[0].text);
        window.webshare.setupWebShareEnhancements({
            isChattWebShare: true,
            pageType: 'guest-pay',
        });
        assert.equal(pending.size, 1);
        const label = window.document.createElement('label');
        label.textContent = 'Enter the account number you wish to pay below.';
        window.document.body.append(label);
        const retry = [...pending.values()][0];
        pending.clear();
        retry();
        const wrapper = label.querySelector('.csui-guestpay-label-text');
        assert.ok(wrapper);
        assert.equal(pending.size, 0);

        for (const enabled of [false, true]) {
            window.document.documentElement.toggleAttribute('data-csui-enabled', enabled);
            window.dispatchEvent(
                new window.CustomEvent('csui-theme-toggle', { detail: { enabled } })
            );
        }
        assert.equal(label.querySelector('.csui-guestpay-label-text'), wrapper);
        assert.equal(pending.size, 0);
    } finally {
        window.close();
    }
});
