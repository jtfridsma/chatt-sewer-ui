# Browser packages

One JavaScript and Sass codebase serves desktop Chrome, Edge, and Firefox. Chrome and Edge share a runtime ZIP. Firefox uses the same assets with Mozilla metadata merged from `manifest.firefox.json` during packaging. Do not maintain a second application or edit generated manifests by hand.

## Build and review sources

Use Node 24 (see `.nvmrc`) and npm. The 0.1.1 packages were prepared with Node 24.21.0 and npm 11.19.0. From the extracted source ZIP or a clean checkout, run:

```sh
npm ci
npm run package
```

This runs formatting checks, tests, and the production build, then creates:

- `dist/chatt-sewer-ui-v<VERSION>.zip`: Chrome Web Store and Microsoft Edge Add-ons.
- `dist/chatt-sewer-ui-v<VERSION>-firefox.zip`: Firefox runtime submission to addons.mozilla.org (AMO).
- `dist/chatt-sewer-ui-v<VERSION>-sources.zip`: matching source submission for AMO reviewers; not an installable extension.

The two runtime staging directories have the corresponding ZIP names without `.zip`. Their only content difference is `manifest.json`. ZIP timestamps can differ between builds; compare extracted files. The source archive includes source, tests, build scripts, lockfile, documentation, and original bundled assets. It excludes installed dependencies, generated bundles, Git metadata, local recordings, store assets, and submission drafts. Keep private material outside these source directories.

Packaging clears `dist/`. Regenerate submission documents afterward. No command signs, uploads, or publishes. Normal Firefox distribution requires Mozilla signing; an unsigned ZIP is for submission or temporary development loading.

## Compatibility

- Chromium builds target Chrome/Edge 111+, the minimum for the static MAIN-world bridge declaration.
- Firefox declares `strict_min_version: 140.0`, including built-in data consent and MAIN-world script support.
- The Firefox ID `chatt-sewer-ui@jtfridsma` is the stable signing/update identity. Keep it unchanged after the first AMO submission. If an existing AMO listing is reused, match its ID before submitting.
- Shared content-script messages use Firefox's `cloneInto` only when available. Chromium retains its existing object-event messages. No privileged APIs are exposed to the page.
- Links to bundled sample statements accept either extension scheme, but still require the same extension host and scheme. Links to another extension remain blocked.

## Firefox data declaration

The Firefox package requires `personallyIdentifyingInfo`, `authenticationInfo`, and `financialAndPaymentInfo`. These declarations cover account identifiers sent in authenticated portal requests, use of the existing portal session, and billing preferences/payment workflows delegated to the portal. Account names, service addresses, balances, statements, and payment history are processed to display the dashboard. The extension does not send these records to an extension-operated service and has no analytics endpoint.

This deliberately does not claim `none`: the extension initiates account-scoped portal requests and invokes portal settings actions. It does not read passwords or raw session cookies through an extension API; the browser attaches same-origin credentials. Firefox presents the required declarations during normal installation. Keep store disclosures and the privacy policy consistent with these flows; review the categories again if the flows change.

## Browser validation and store preparation

For Chrome use `chrome://extensions`; for Edge use `edge://extensions`. Enable Developer mode and load the Chromium staging directory. For Firefox use `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the Firefox staging manifest. Temporary Firefox installation does not substitute for testing signed installation and its consent experience.

In each browser, check both landing-page hostnames, Chattanooga tenant scoping, login, dashboard startup, account changes, settings errors/unconfirmed state, chart loading, statement links, modal cancellation, and enhancement toggles. Confirm the bundled demo opens and its sample statement works. Use only an authorized account; do not submit payments during smoke testing.

Use `docs/TEST_INSTRUCTIONS.md` for review access and scenario details. It records remaining access/video gaps; do not claim the synthetic demo verifies live integration. Supply browser-appropriate listing copy, images, a public privacy-policy URL, and reviewer access before submission. Keep the source ZIP separate from the runtime ZIP in AMO. Chrome/Edge do not need the source ZIP as their runtime upload.

References: [Mozilla source review](https://extensionworkshop.com/documentation/publish/source-code-submission/), [Firefox data declarations](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), [Edge publishing](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension).
