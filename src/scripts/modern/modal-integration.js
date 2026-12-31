const MODAL_OPEN_CLASS = 'csui-modern-modal-open';
export const PAYMENT_CLICK_INTERVAL_MS = 1000;

export function setupModernModalIntegration() {
    let observer = null;
    let syncFrame = null;
    let modalOpen = null;
    let pendingPayment = null;
    let paymentTimer = null;

    function clearPayment() {
        if (paymentTimer !== null) window.clearTimeout(paymentTimer);
        paymentTimer = null;
        if (pendingPayment) syncPaymentLabels(pendingPayment.modal);
        pendingPayment = null;
    }

    // Capture before Angular's click handler, even if the portal swaps buttons
    // or changes the dialog title while processing the first click.
    function guardPaymentClick(event) {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest('.modal .modal-footer [ng-click]');
        const action = button?.getAttribute('ng-click');
        if (action !== 'payToken()' && action !== 'payNonToken()') return;
        if (pendingPayment) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (button.matches(':disabled, .disabled, [aria-disabled="true"]')) return;

        // Don't set disabled on the portal's controls. Its first click handler
        // must run normally, and only WebShare can re-enable a native control.
        const modal = button.closest('.modal');
        pendingPayment = { modal, action };
        syncPaymentLabels(modal, action);
        paymentTimer = window.setTimeout(() => {
            paymentTimer = null;
            sync();
        }, PAYMENT_CLICK_INTERVAL_MS);
    }

    function sync() {
        const modals = getOpenModals();
        if (pendingPayment) {
            const { modal, action } = pendingPayment;
            if (
                !modals.includes(modal) ||
                (paymentTimer === null && !isPaymentBusy(modal, action))
            ) {
                clearPayment();
            }
        }
        modals.forEach((modal) => {
            tagModal(modal, pendingPayment?.modal === modal ? pendingPayment.action : null);
        });
        const nextOpen = modals.length > 0;
        if (nextOpen !== modalOpen) {
            modalOpen = nextOpen;
            setModalOpenState(nextOpen);
        }
    }

    function scheduleSync(records) {
        if (!records.some(canAffectModal) || syncFrame !== null) return;
        syncFrame = window.requestAnimationFrame(() => {
            syncFrame = null;
            sync();
        });
    }

    document.addEventListener('click', guardPaymentClick, true);
    observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            'class',
            'style',
            'hidden',
            'disabled',
            'aria-disabled',
            'aria-busy',
            'aria-invalid',
        ],
        characterData: true,
    });
    sync();

    return {
        destroy() {
            document.removeEventListener('click', guardPaymentClick, true);
            observer?.disconnect();
            clearPayment();
            observer = null;
            if (syncFrame !== null) window.cancelAnimationFrame(syncFrame);
            syncFrame = null;
            modalOpen = false;
            setModalOpenState(false);
            document.querySelectorAll('.modal[data-csui-modern-modal]').forEach((modal) => {
                modal.removeAttribute('data-csui-modern-modal');
                modal.removeAttribute('data-csui-modal-kind');
                modal.removeAttribute('data-csui-modal-variant');
                modal
                    .querySelectorAll("[data-csui-generated='auto-pay-answer']")
                    .forEach((wrapper) => wrapper.replaceWith(...wrapper.childNodes));
                modal
                    .querySelectorAll("[data-csui-generated='payment-amount-due']")
                    .forEach((detail) => detail.remove());
                modal
                    .querySelectorAll("[data-csui-generated='payment-total-due']")
                    .forEach((detail) => detail.remove());
                modal
                    .querySelectorAll("[data-csui-generated='payment-total-notice']")
                    .forEach((notice) => notice.remove());
                modal
                    .querySelectorAll("[data-csui-generated='payment-account-value']")
                    .forEach((value) => {
                        value.before(...value.childNodes);
                        value.remove();
                    });
                modal
                    .querySelectorAll("[data-csui-generated='payment-totals']")
                    .forEach((summary) => {
                        const total = summary.querySelector(':scope > p');
                        if (total) summary.before(total);
                        summary.remove();
                    });
                modal
                    .querySelectorAll("[data-csui-generated='payment-actions']")
                    .forEach((actions) => {
                        actions.before(...actions.querySelectorAll('.btn'));
                        actions.remove();
                    });
                modal.querySelectorAll('[data-csui-payment-form]').forEach((table) => {
                    table.removeAttribute('data-csui-payment-form');
                    table.querySelectorAll('[data-csui-payment-row]').forEach((row) => {
                        row.removeAttribute('data-csui-payment-row');
                        // Keep the original due snapshot across enhancement toggles.
                    });
                });
            });
            document
                .querySelectorAll('.modal-title[data-csui-modal-icon]')
                .forEach((title) => title.removeAttribute('data-csui-modal-icon'));
        },
    };
}

function canAffectModal(record) {
    const target = record.target;
    if (target instanceof Element && target.closest('.modal')) return true;
    if (record.type === 'characterData') return target.parentElement?.closest('.modal') !== null;
    if (record.type !== 'childList') return false;
    return [...record.addedNodes, ...record.removedNodes].some(
        (node) =>
            node instanceof Element && (node.matches('.modal') || node.querySelector('.modal'))
    );
}

function getOpenModals() {
    return Array.from(document.querySelectorAll('.modal')).filter((modal) => {
        const style = window.getComputedStyle(modal);
        return modal.classList.contains('in') && style.display !== 'none';
    });
}

function tagModal(modal, processingAction) {
    if (!modal.hasAttribute('data-csui-modern-modal')) {
        modal.setAttribute('data-csui-modern-modal', 'true');
    }

    const title = modal.querySelector('.modal-title');
    const titleText = title?.textContent?.trim() || '';
    const kind = getModalKind(titleText);
    const variant = getModalVariant(titleText);
    if (modal.getAttribute('data-csui-modal-kind') !== kind) {
        modal.setAttribute('data-csui-modal-kind', kind);
    }
    if (variant) modal.setAttribute('data-csui-modal-variant', variant);
    else modal.removeAttribute('data-csui-modal-variant');

    if (title && title.getAttribute('data-csui-modal-icon') !== getModalIcon(kind)) {
        title.setAttribute('data-csui-modal-icon', getModalIcon(kind));
    }

    if (kind === 'payment') enhancePaymentModal(modal, processingAction);
    if (kind === 'auto-pay') wrapAutoPayAnswer(modal);
}

// Keep the portal's original text or Angular binding intact while CSS shows
// the answer from :checked. Only wrap a standalone answer beside the switch.
function wrapAutoPayAnswer(modal) {
    const track = modal.querySelector('input[type="checkbox"] + .switchery');
    let answer = track?.nextSibling;
    while (answer && (answer.nodeType === Node.COMMENT_NODE || !answer.textContent.trim())) {
        answer = answer.nextSibling;
    }
    if (!answer || answer.matches?.("[data-csui-generated='auto-pay-answer']")) return;
    if (answer.nodeType !== Node.TEXT_NODE && !answer.matches('b, strong, span')) return;
    if (!/^(yes|no)$/i.test(answer.textContent.trim())) return;

    const wrapper = document.createElement('span');
    wrapper.setAttribute('data-csui-generated', 'auto-pay-answer');
    answer.before(wrapper);
    wrapper.append(answer);
}

function enhancePaymentModal(modal, processingAction) {
    const totalDue = enhancePaymentForm(modal);

    const footer = modal.querySelector('.modal-footer');
    const total = footer?.querySelector('p');
    const amount = total?.textContent?.match(/\d[\d,]*(?:\.\d{1,2})?/)?.[0];
    if (amount) {
        setAttributeIfChanged(total, 'data-csui-payment-total', amount);
    } else {
        total?.removeAttribute('data-csui-payment-total');
    }
    syncPaymentTotalDue(footer, total, totalDue, amount);

    const actions = ensurePaymentActionGroup(footer);
    syncPaymentLabels(modal, processingAction);
    reorderPaymentActions(actions);
}

function isPaymentBusy(modal, action) {
    const visible = (selector) =>
        Array.from(modal.querySelectorAll(selector)).some((element) => {
            if (element.closest('[hidden], .ng-hide')) return false;
            const style = window.getComputedStyle(element);
            return style.display !== 'none' && style.visibility !== 'hidden';
        });
    // A visible validation error can leave a spinner or disabled button behind.
    // Release our guard, but never infer a transaction result from these hints.
    if (visible('.alert-danger, .has-error, .text-danger:not(:empty), [aria-invalid="true"]'))
        return false;
    const button = modal.querySelector(`.modal-footer [ng-click='${action}']`);
    return (
        modal.matches('[aria-busy="true"]') ||
        button?.matches(':disabled, .disabled, [aria-disabled="true"]') ||
        visible('[aria-busy="true"], [us-spinner] .spinner, [us-spinner] [role="progressbar"]')
    );
}

function syncPaymentLabels(modal, processingAction) {
    const labels = [
        ['payToken()', 'Pay with stored method'],
        ['payNonToken()', 'Pay with new method'],
        ['forgetToken()', 'Forget stored method'],
    ];
    labels.forEach(([action, label]) => {
        const button = modal.querySelector(`.modal-footer .btn[ng-click='${action}']`);
        if (!button) return;
        const processing = action === processingAction;
        setAttributeIfChanged(
            button,
            'data-csui-payment-label',
            processing ? 'Processing…' : label
        );
        button.toggleAttribute(
            'data-csui-payment-locked',
            !!processingAction && action !== 'forgetToken()'
        );
    });
    const status = modal.querySelector('.csui-payment-status');
    if (status) setTextIfChanged(status, processingAction ? 'Processing…' : '');
}

function enhancePaymentForm(modal) {
    const table = modal.querySelector('form > table');
    if (!table) return null;

    setAttributeIfChanged(table, 'data-csui-payment-form', 'true');
    let totalDue = 0;
    let hasDue = false;
    table.querySelectorAll('tr[ng-repeat]').forEach((row) => {
        setAttributeIfChanged(row, 'data-csui-payment-row', 'true');
        const input = row.querySelector("input[name='amtToPay']");
        const initialDue = row.getAttribute('data-csui-payment-due') || input?.value || '';
        const amount = parseCurrencyAmount(initialDue);
        if (amount === null) return;

        const formattedAmount = formatCurrency(amount);
        setAttributeIfChanged(row, 'data-csui-payment-due', formattedAmount);
        ensurePaymentAmountDue(row, formattedAmount);
        totalDue += amount;
        hasDue = true;
    });

    return hasDue ? formatCurrency(totalDue) : null;
}

function ensurePaymentAmountDue(row, amount) {
    const accountCell = row.querySelector(':scope > td:first-child');
    if (!accountCell) return;

    ensurePaymentAccountValue(accountCell);

    let detail = accountCell.querySelector("[data-csui-generated='payment-amount-due']");
    if (!detail) {
        detail = document.createElement('span');
        detail.className = 'csui-payment-amount-due';
        detail.setAttribute('data-csui-generated', 'payment-amount-due');

        const label = document.createElement('span');
        label.className = 'csui-payment-amount-due__label';
        label.textContent = 'Amount Due';
        const value = document.createElement('span');
        value.className = 'csui-payment-amount-due__value';
        detail.append(label, value);
        accountCell.append(detail);
    }

    const value = detail.querySelector('.csui-payment-amount-due__value');
    if (value) setTextIfChanged(value, `$${amount}`);
}

function ensurePaymentAccountValue(accountCell) {
    if (accountCell.querySelector("[data-csui-generated='payment-account-value']")) return;

    const value = document.createElement('span');
    value.className = 'csui-payment-account-value';
    value.setAttribute('data-csui-generated', 'payment-account-value');

    Array.from(accountCell.childNodes)
        .filter((node) => !(node instanceof Element && node.matches('.csui-payment-amount-due')))
        .forEach((node) => value.append(node));
    accountCell.prepend(value);
}

function syncPaymentTotalDue(footer, total, amount, paymentAmount) {
    if (!footer) return;

    let detail = footer.querySelector("[data-csui-generated='payment-total-due']");
    if (!amount) {
        detail?.remove();
        footer.querySelector("[data-csui-generated='payment-total-notice']")?.remove();
        return;
    }

    let summary = footer.querySelector("[data-csui-generated='payment-totals']");
    if (!summary) {
        summary = document.createElement('div');
        summary.className = 'csui-payment-totals';
        summary.setAttribute('data-csui-generated', 'payment-totals');
        footer.insertBefore(summary, total || footer.firstChild);
    }

    if (!detail) {
        detail = document.createElement('span');
        detail.className = 'csui-payment-total-due';
        detail.setAttribute('data-csui-generated', 'payment-total-due');

        const label = document.createElement('span');
        label.className = 'csui-payment-total-due__label';
        label.textContent = 'Total Due';
        const value = document.createElement('span');
        value.className = 'csui-payment-total-due__value';
        detail.append(label, value);
    }

    placePaymentSummaryItem(summary, total);
    placePaymentSummaryItem(summary, detail, total);
    syncPaymentDifferenceNotice(summary, amount, paymentAmount, detail);

    const value = detail.querySelector('.csui-payment-total-due__value');
    if (value) setTextIfChanged(value, `$${amount}`);
}

function syncPaymentDifferenceNotice(summary, totalDue, totalPayment, previous) {
    let notice = summary.querySelector("[data-csui-generated='payment-total-notice']");
    const due = parseCurrencyAmount(totalDue);
    const payment = parseCurrencyAmount(totalPayment);
    const difference = payment === null || due === null ? null : payment - due;

    if (difference === null || Math.abs(difference) < 0.005) {
        notice?.remove();
        return;
    }

    if (!notice) {
        notice = document.createElement('span');
        notice.className = 'csui-payment-total-notice';
        notice.setAttribute('data-csui-generated', 'payment-total-notice');
    }

    const direction = difference > 0 ? 'more than' : 'less than';
    setTextIfChanged(
        notice,
        `Amount to pay is $${formatCurrency(Math.abs(difference))} ${direction} total due.`
    );
    placePaymentSummaryItem(summary, notice, previous);
}

function placePaymentSummaryItem(parent, item, previous = null) {
    if (!item) return;

    const reference = previous ? previous.nextSibling : parent.firstChild;
    if (item.parentNode === parent && item === reference) return;
    parent.insertBefore(item, reference);
}

function setAttributeIfChanged(element, name, value) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function setTextIfChanged(element, value) {
    if (element.textContent !== value) element.textContent = value;
}

function parseCurrencyAmount(value) {
    const normalized = String(value).replace(/[^\d.-]/g, '');
    if (!normalized) return null;

    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
}

function formatCurrency(value) {
    return Number(value).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function ensurePaymentActionGroup(footer) {
    if (!footer) return null;

    let actions = footer.querySelector("[data-csui-generated='payment-actions']");
    if (!actions) {
        const buttons = footer.querySelectorAll(':scope > .btn');
        if (!buttons.length) return null;

        actions = document.createElement('div');
        actions.className = 'csui-payment-actions';
        actions.setAttribute('data-csui-generated', 'payment-actions');
        const status = document.createElement('span');
        status.className = 'csui-payment-status';
        status.setAttribute('role', 'status');
        actions.append(status);
        footer.append(actions);
        buttons.forEach((button) => actions.append(button));
    }
    return actions;
}

function reorderPaymentActions(actionContainer) {
    if (!actionContainer) return;

    const actionOrder = ['payToken()', 'cancel()', 'payNonToken()', 'forgetToken()'];
    const orderedActions = actionOrder
        .map((action) => actionContainer.querySelector(`.btn[ng-click='${action}']`))
        .filter(Boolean);
    if (!orderedActions.length) return;

    const primary = ensurePaymentActionRow(actionContainer, 'primary');
    const secondary = ensurePaymentActionRow(actionContainer, 'secondary');
    const knownActions = new Set(orderedActions);
    const additionalActions = Array.from(actionContainer.querySelectorAll('.btn')).filter(
        (action) => !knownActions.has(action)
    );

    syncPaymentActionRow(primary, orderedActions.slice(0, 2));
    syncPaymentActionRow(secondary, [...orderedActions.slice(2), ...additionalActions]);
}

function syncPaymentActionRow(row, actions) {
    const currentActions = Array.from(row.querySelectorAll(':scope > .btn'));
    const isCurrentOrder =
        currentActions.length === actions.length &&
        actions.every((action, index) => currentActions[index] === action);
    if (isCurrentOrder) return;

    row.replaceChildren(...actions);
}

function ensurePaymentActionRow(actionContainer, name) {
    const selector = `:scope > [data-csui-generated='payment-action-row-${name}']`;
    let row = actionContainer.querySelector(selector);
    if (row) return row;

    row = document.createElement('div');
    row.className = `csui-payment-actions__row csui-payment-actions__row--${name}`;
    row.setAttribute('data-csui-generated', `payment-action-row-${name}`);
    actionContainer.append(row);
    return row;
}

function getModalKind(title) {
    const normalized = title.trim().replace(/\s+/g, ' ').toLowerCase();
    // This prompt has a Next/Cancel footer, not payment method controls.
    if (normalized === 'set accounts to use payment') return 'auto-pay';
    if (normalized.includes('password')) return 'password';
    if (normalized.includes('profile')) return 'profile';
    if (normalized.includes('pay')) {
        return 'payment';
    }
    return 'generic';
}

function getModalVariant(title) {
    return title.trim().toLowerCase() === 'remember payment' ? 'remember-payment' : '';
}

function getModalIcon(kind) {
    if (kind === 'password') return 'lock';
    if (kind === 'profile') return 'account_circle';
    if (kind === 'payment' || kind === 'auto-pay') return 'payments';
    return 'edit_note';
}

function setModalOpenState(open) {
    document.documentElement.classList.toggle(MODAL_OPEN_CLASS, open);

    const modernRoot = document.getElementById('csui-modern-dashboard');
    if (!modernRoot) return;

    if (open) {
        modernRoot.setAttribute('aria-hidden', 'true');
        modernRoot.inert = true;
    } else {
        modernRoot.removeAttribute('aria-hidden');
        modernRoot.inert = false;
    }
}
