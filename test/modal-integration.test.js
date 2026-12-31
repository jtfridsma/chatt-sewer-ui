import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { MODERN_BRIDGE_EVENTS } from '../src/scripts/modern/bridge/events.js';

async function createModalWindow(footer) {
    const { outputFiles } = await build({
        stdin: {
            contents: `export { setupModernModalIntegration } from './src/scripts/modern/modal-integration.js';`,
            resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'modalIntegration',
    });
    const dom = new JSDOM(
        `<div class="modal in">
            <h2 class="modal-title">Payment</h2>
            <form><table><tbody><tr ng-repeat="account in accounts">
                <td>123</td><td><input name="amtToPay" value="100"></td>
            </tr></tbody></table></form>
            <div class="modal-footer"><p>Total: $100.00</p>${footer}</div>
        </div>`,
        { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    dom.window.eval(outputFiles[0].text);
    return dom.window;
}

test('preserves the original amount due when the enhancement is toggled', async () => {
    const window = await createModalWindow('');
    try {
        const { document, modalIntegration } = window;
        const first = modalIntegration.setupModernModalIntegration();
        const due = () => document.querySelector('.csui-payment-amount-due__value');
        assert.equal(due().textContent, '$100.00');

        document.querySelector('input').value = '50';
        document.querySelector('.modal-footer p').textContent = 'Total: $50.00';
        first.destroy();
        assert.equal(due(), null);

        const second = modalIntegration.setupModernModalIntegration();
        assert.equal(due().textContent, '$100.00');
        assert.equal(
            document.querySelector('.csui-payment-total-due__value').textContent,
            '$100.00'
        );
        assert.equal(
            document.querySelector('.csui-payment-total-notice').textContent,
            'Amount to pay is $50.00 less than total due.'
        );
        assert.equal(document.querySelector('input').value, '50');
        second.destroy();
    } finally {
        window.close();
    }
});

const buttons = `
    <button type="button" class="btn" ng-click="payToken()"><span>Pay using stored method</span></button>
    <button type="button" class="btn" ng-click="payNonToken()">Pay using new method</button>
    <button type="button" class="btn" ng-click="cancel()">Cancel</button>
    <button type="button" class="btn" ng-click="forgetToken()">Forget</button>
`;

test('keeps the automatic payment prompt separate from payment methods and restores its answer', async () => {
    const window = await createModalWindow(`
        <button class="btn btn-warning" ng-click="cancel()">Cancel</button>
        <button class="btn btn-primary" ng-click="next()">Next</button>
    `);
    const { document, modalIntegration } = window;
    try {
        const modal = document.querySelector('.modal');
        modal.querySelector('.modal-title').textContent = 'Set Accounts to Use Payment';
        const footer = modal.querySelector('.modal-footer');
        const next = footer.querySelector('.btn-primary');
        const form = modal.querySelector('form');
        for (const answer of ['No', '<b class="ng-binding">Yes</b>']) {
            form.innerHTML = `<p>Use this payment source for all accounts?
                <input type="checkbox"><span class="switchery"><small></small></span> ${answer}</p>`;
            const input = form.querySelector('input');
            const originalAnswer = form.querySelector('p').lastChild;
            const integration = modalIntegration.setupModernModalIntegration();
            assert.equal(modal.dataset.csuiModalKind, 'auto-pay');
            assert.equal(modal.querySelector('.csui-payment-actions'), null);
            assert.equal(next.parentElement, footer);
            assert.equal(input.checked, false);
            input.click();
            await new Promise((resolve) => window.requestAnimationFrame(resolve));
            await new Promise((resolve) => window.requestAnimationFrame(resolve));
            const wrappers = form.querySelectorAll('[data-csui-generated="auto-pay-answer"]');
            assert.equal(wrappers.length, 1);
            assert.equal(wrappers[0].firstChild, originalAnswer);
            integration.destroy();
            assert.equal(form.querySelector('p').lastChild, originalAnswer);
            assert.equal(input.checked, true);
            assert.equal(modal.hasAttribute('data-csui-modal-kind'), false);
        }
    } finally {
        window.close();
    }
});

function capturePaymentTimeout(window) {
    let callback;
    window.setTimeout = (fn, delay) => {
        assert.equal(delay, 1000);
        callback = fn;
        return 1;
    };
    window.clearTimeout = () => {
        callback = null;
    };
    return () => {
        const run = callback;
        callback = null;
        run();
    };
}

test('filters repeated Pay Now clicks across dashboard renders without delaying payment', async () => {
    const { outputFiles } = await build({
        entryPoints: ['src/scripts/main.js'],
        bundle: true,
        write: false,
    });
    const { window } = new JSDOM('<button type="button">Pay Now</button>', {
        url: 'https://share.dwcorp.com/WebShare/Account.aspx?clientKey=3652',
        runScripts: 'outside-only',
        pretendToBeVisual: true,
    });
    const { document } = window;
    window.performance.now = () => 0;
    try {
        const calls = [];
        document.querySelector('button').addEventListener('click', () => {
            calls.push('open');
            document.body.insertAdjacentHTML(
                'beforeend',
                `<div class="modal in"><div class="modal-footer">${buttons}</div></div>`
            );
            document
                .querySelector('[ng-click="payToken()"]')
                .addEventListener('click', () => calls.push('pay'));
        });
        window.eval(outputFiles[0].text);
        await new Promise((resolve) =>
            document.addEventListener('DOMContentLoaded', resolve, { once: true })
        );
        const account = { accountNumber: '123' };
        const detail = { ok: true, accounts: [account], selectedAccount: account };
        for (let i = 0; i < 2; i++) {
            window.dispatchEvent(new window.CustomEvent(MODERN_BRIDGE_EVENTS.state, { detail }));
            const root = document.getElementById('csui-modern-dashboard').shadowRoot;
            root.querySelector('[data-action="pay-now"]').click();
        }
        const pay = document.querySelector('[ng-click="payToken()"]');
        pay.click();
        pay.click();
        assert.deepEqual(calls, ['open', 'pay']);
    } finally {
        document.getElementById('csui-enabled-toggle')?.click();
        window.close();
    }
});

test('blocks rapid payment clicks before portal handlers, including after a button replacement', async () => {
    const window = await createModalWindow(buttons);
    const { document, modalIntegration } = window;
    const expire = capturePaymentTimeout(window);
    try {
        const stored = document.querySelector('[ng-click="payToken()"]');
        const other = document.querySelector('[ng-click="payNonToken()"]');
        const cancel = document.querySelector('[ng-click="cancel()"]');
        const calls = [];
        stored.addEventListener('click', () => calls.push('stored'));
        cancel.addEventListener('click', () => calls.push('cancel'));
        const integration = modalIntegration.setupModernModalIntegration();
        assert.equal(stored.dataset.csuiPaymentLabel, 'Pay with stored method');
        assert.equal(other.dataset.csuiPaymentLabel, 'Pay with new method');
        stored.disabled = true;
        stored.click();
        stored.disabled = false;
        stored.querySelector('span').click();
        assert.equal(stored.disabled, false);
        assert.equal(stored.dataset.csuiPaymentLabel, 'Processing…');
        assert.equal(document.querySelector('[role="status"]').textContent, 'Processing…');
        assert.equal(document.querySelectorAll('[data-csui-payment-locked]').length, 2);
        stored.click();
        const replacement = other.cloneNode(true);
        other.replaceWith(replacement);
        replacement.addEventListener('click', () => calls.push('new'));
        const repeat = new window.MouseEvent('click', { bubbles: true, cancelable: true });
        replacement.dispatchEvent(repeat);
        assert.equal(repeat.defaultPrevented, true);
        cancel.click();
        assert.deepEqual(calls, ['stored', 'cancel']);
        expire();
        assert.equal(stored.dataset.csuiPaymentLabel, 'Pay with stored method');
        assert.equal(document.querySelector('[data-csui-payment-locked]'), null);
        replacement.click();
        assert.equal(replacement.dataset.csuiPaymentLabel, 'Processing…');
        replacement.click();
        assert.deepEqual(calls, ['stored', 'cancel', 'new']);
        integration.destroy();
        assert.equal(document.querySelector('[data-csui-payment-locked]'), null);
        assert.equal(document.querySelector('.csui-payment-status'), null);
        replacement.click();
        replacement.click();
        assert.deepEqual(calls, ['stored', 'cancel', 'new', 'new', 'new']);
    } finally {
        window.close();
    }
});

test('extends the guard while WebShare is busy and releases on errors or dialog close', async () => {
    const window = await createModalWindow(buttons);
    const { document, modalIntegration } = window;
    const expire = capturePaymentTimeout(window);
    const integration = modalIntegration.setupModernModalIntegration();
    const modal = document.querySelector('.modal');
    const pay = modal.querySelector('[ng-click="payToken()"]');
    const other = modal.querySelector('[ng-click="payNonToken()"]');
    const frame = () => new Promise((resolve) => window.requestAnimationFrame(resolve));
    const sync = async () => {
        await frame();
        await frame();
    };
    let calls = 0;
    other.addEventListener('click', () => calls++);
    try {
        pay.click();
        pay.disabled = true;
        expire();
        other.click();
        assert.equal(calls, 0);
        assert.equal(pay.dataset.csuiPaymentLabel, 'Processing…');
        pay.disabled = false;
        await sync();
        assert.equal(pay.dataset.csuiPaymentLabel, 'Pay with stored method');

        other.click();
        assert.equal(calls, 1);
        modal.insertAdjacentHTML(
            'afterbegin',
            '<span us-spinner><span class="spinner"></span></span>'
        );
        expire();
        other.click();
        assert.equal(calls, 1);
        modal.querySelector('.spinner').remove();
        await sync();
        assert.equal(other.dataset.csuiPaymentLabel, 'Pay with new method');

        pay.click();
        modal.setAttribute('aria-busy', 'true');
        expire();
        assert.equal(pay.dataset.csuiPaymentLabel, 'Processing…');
        pay.disabled = true;
        modal.insertAdjacentHTML('afterbegin', '<div class="alert-danger">Payment failed</div>');
        await sync();
        assert.equal(pay.dataset.csuiPaymentLabel, 'Pay with stored method');
        assert.equal(pay.disabled, true);
        other.click();
        assert.equal(calls, 2);
        modal.classList.remove('in');
        await sync();
        assert.equal(other.dataset.csuiPaymentLabel, 'Pay with new method');
        assert.equal(document.querySelector('[data-csui-payment-locked]'), null);
    } finally {
        integration.destroy();
        window.close();
    }
});
