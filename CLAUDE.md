# Club app (club.gadibitton.co.il)

This repo is PUBLIC, and GitHub Pages serves every file in it. Never put a secret, a phone number of staff or members, or any personal data in a tracked file or a commit message.

## Security

These rules are mandatory for every change.

1. New code is secure by default: closed unless access is explicitly allowed.
2. Every permission is checked on the server: `firestore.rules` or the Worker (`contest-api/src/index.js`).
3. Hiding a button or a screen is never a security measure.
4. No passwords, API keys or sensitive data in client code or in publicly readable documents. The Firebase web API key is public by design; everything else is a secret.
5. All outside input is validated on the server, and escaped when shown (`escHtml` / `esc`; `escJsAttr` inside inline handlers).
6. Database access is limited to what the role needs. Allowlists are by Firebase UID, never by email.
7. Any change to permissions, sign-in or an API needs a security review (`/security-review`) before release.
8. Every vulnerability found gets a check in `tests/security-regression.js`. Never delete or loosen a check to make it pass.
9. Never weaken a security mechanism to fix a bug.
10. Before every release: run `node tests/security-regression.js` (must pass) and review the changes for security again.

Never run attack tests on the live site, Firebase, the Worker or real users.

### Releasing

Publishing needs the owner's approval. There are three separate parts:

- Pages: `git push` to master publishes the site.
- Worker: `npx wrangler deploy` in `contest-api/`.
- Database rules: `firebase deploy --only firestore:rules`.

When a change touches more than one, release in the order that keeps open pages working (usually pages, then the Worker, then the rules).
