// Talking to the Apps Script backend, plus the loading/message feedback around it.

// Messages go inside an open dialog, since modal dialogs cover everything else on the page.
// `action` adds a button to the message, like Undo: { label, run }.
function showMessage(msg, type, action) {
    const dialog = document.querySelector('dialog[open]');
    const container = dialog ? dialog.querySelector('.dialog-message') : document.getElementById('error-container');
    container.innerHTML = `<div class="${type}"><span>${escapeHtml(msg)}</span>${action ? `<button type="button" class="message-action">${escapeHtml(action.label)}</button>` : ''}</div>`;
    if (action) {
        container.querySelector('.message-action').onclick = () => {
            container.innerHTML = '';
            action.run();
        };
    }
    clearTimeout(container._timer);
    container._timer = setTimeout(() => { container.innerHTML = ''; }, action ? 8000 : 5000);
}

function showError(msg) {
    showMessage(msg, 'error');
}

function showSuccess(msg, action) {
    showMessage(msg, 'success', action);
}

// Everything goes through js/backend.js, which works on the Supabase database (or, in demo
// mode, on an in-memory one). `backend` is set up when you sign in.
let backend = null;

async function api(action, payload = {}) {
    if (!backend) throw new Error('Not signed in');
    const handler = backend[action];
    if (!handler) throw new Error('Unknown action: ' + action);
    return handler(payload);
}

// Shows a spinner on the button and disables it until fn finishes, so a slow
// save can't be submitted twice. Errors from fn are shown as messages.
async function runAction(button, busyText, fn) {
    if (button && button.disabled) return;
    const original = button ? button.innerHTML : '';
    if (button) {
        button.disabled = true;
        button.innerHTML = `<span class="spinner"></span>${escapeHtml(busyText)}`;
    }
    try {
        await fn();
    } catch (err) {
        showError(err.message);
    } finally {
        if (button) {
            button.disabled = false;
            button.innerHTML = original;
        }
    }
}

function submitButton(event) {
    return event.submitter || event.target.querySelector('button[type="submit"]');
}
