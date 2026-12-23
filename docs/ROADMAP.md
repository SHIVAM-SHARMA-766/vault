# Roadmap

Where Vault is going, in what order, what is finished and what is left. Written for the
people building it and for an AI assistant picking up the work cold, so it says why as well
as what.

| Document | Role |
|---|---|
| **This page** | The plan, and progress against it |
| [STATUS.md](../STATUS.md) | The running log: what changed, when, and what it took |
| [KNOWN-ISSUES.md](KNOWN-ISSUES.md) | Limits and accepted risks of what exists today |
| [`decisions/`](../decisions/) | Why things are the way they are |

Last revised: 2026-11-07 (phase 2 built)

## At a glance

```mermaid
flowchart LR
  p0["Phase 0<br/>Foundation<br/>✅ done"]:::done --> p1["Phase 1<br/>Complete personal vault<br/>✅ closed · domain deferred"]:::done
  p1 --> p2["Phase 2<br/>Self-hosted product<br/>✅ built · 3 decisions open"]:::done
  p2 --> p3["Phase 3<br/>Service desk · teams<br/>✅ built"]:::done
  p3 --> p35["Phase 3.5<br/>Improvement pass<br/>⬜ next"]:::next
  p35 --> p4["Phase 4<br/>Browser extension"]:::later
  p4 --> p5["Phase 5<br/>Android"]:::later
  p5 --> p6["Phase 6<br/>Enterprise"]:::later
  classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef now fill:#fef9c3,stroke:#ca8a04,color:#713f12
  classDef next fill:#e0e7ff,stroke:#4f46e5,color:#1e1b4b
  classDef later fill:#f3f4f6,stroke:#9ca3af,color:#374151
```

| Phase | Goal | State |
|---|---|---|
| 0 — Foundation | Keys for sharing, local stack, browser tests, release pipeline | ✅ Done 2026-11-06 |
| 1 — Complete personal vault | Everything one person needs, hardened and monitored | ✅ Closed 2026-11-07; domain deferred, operator steps carried |
| 2 — Self-hosted product | Anyone installs and upgrades it with one command | ✅ All 8 steps built 2026-11-07; licence, pricing and update channel still to decide |
| 3 — Service desk, then teams | Help and support built in; then organizations, shared collections, policies | ✅ Built 2026-11-07 |
| 3.5 — Improvement pass | Harden, polish and speed up everything built so far, before a second client | ⬜ Next |
| 4 — Browser extension | Autofill, the main way a password manager is used | 🟡 Stages 1–5 built ([0029](../decisions/0029-browser-extension.md)); store submission is the operator's step |
| 5 — Android | Autofill and biometric unlock on the phone | ⬜ Planned |
| 6 — Enterprise | SSO, SCIM, HA | ⬜ Planned |

## The target

**A zero-knowledge password manager that anyone runs on their own server** — one person on a
home server, a family, or a company with hundreds of people
([0010](../decisions/0010-self-hosted-product.md)). It does the job Zoho Vault, 1Password and
Bitwarden do, for personal and business use alike, delivered the way Bitwarden's self-hosted
edition is: a signed package the
customer installs and upgrades, with no central service and nothing phoning home. Two things
are not negotiable: the server never holds anything readable, including who you are
(addresses are keyed hashes) and what you store (names, URLs and tags are encrypted too); and
the customer never depends on us to keep running.

This project's own deployment on OCI is the reference instance and demo, run with the same
package customers get.

**Three editions, one codebase** ([0030](../decisions/0030-editions.md), 2026-11-21): *personal*
(one account, self-hosted), *business* (the company's server, self-hosted) and *hosted* (the
operator's own service, with business tenants). It replaces 0010's "no separate editions".
Each edition shows only what its people need. The crypto, storage, upgrades and tests stay
shared.

The first client after the web app is a **browser extension**, because that is where a
password manager is actually used — and because code installed from a package is not served
by the hostname, which closes the largest accepted risk (threat A3) for everyone who uses it.

## Where it stands

| Area | Today |
|---|---|
| Distribution | A container image and two Compose profiles anyone can install ([INSTALL.md](INSTALL.md)); signed releases on tag |
| Cryptography | PBKDF2 → HKDF key hierarchy, random vault key, recovery key, AES-256-GCM everywhere, identity key pairs (P-256), encrypted export format ([0001](../decisions/0001-cryptography-and-key-hierarchy.md), [0009](../decisions/0009-identity-keys-and-sharing.md)) |
| Vault | Seven entry types with their own fields, nested folders, custom fields, password history with restore, search, favourites, TOTP codes, generator, clipboard clearing, auto-lock, password health, import from nine formats, encrypted and CSV export |
| Account | Change master password, recovery key sign-in and rotation, TOTP two-factor with recovery codes, signed-in devices, security activity |
| Administration | Roles (owner, admin, marketing, viewer), invitations, account management, audit log, website editor ([0006](../decisions/0006-admin-panel.md), [0007](../decisions/0007-roles-and-site-editing.md)) |
| API | Typed error codes, request ids, generated OpenAPI document, one configuration module |
| Delivery | Merge to `main` → CI publishes → host pulls, verifies, rolls back ([0005](../decisions/0005-pull-based-releases.md), [0008](../decisions/0008-release-pipeline.md)) |
| Operations | Health probe and eight OCI alarms, daily verified export, scripted restore drill |
| Quality | 327 unit and API tests, 16 browser tests, CI on every change incl. the container, an install profile, backup/restore and upgrades |
| Infrastructure | One always-free OCI instance, MySQL HeatWave (always free), $0 a month |

## How it compares

What a team buyer expects, against what exists. ✓ built · ◐ partly · — not yet. The phase is
where it lands.

| Capability | Zoho Vault | 1Password | Vault | Phase |
|---|---|---|---|---|
| Customer runs it on their own servers | — | — | ◐ one hand-built instance | 2 |
| Signed releases, SBOM, safe upgrades | n/a | n/a | — | 2 |
| Zero-knowledge encryption of passwords | ✓ | ✓ | ✓ | — |
| Names, URLs, tags encrypted too | ◐ | ✓ | ✓ | — |
| Recovery without the server | ◐ | ✓ (Emergency Kit) | ✓ (recovery key) | — |
| Change master password / recovery login in the UI | ✓ | ✓ | ✓ | 1 |
| Folders, password history, custom fields in the UI | ✓ | ✓ | ✓ | 1 |
| Import from other managers, export | ✓ | ✓ | ✓ | 1 |
| Password health (weak, reused, old) | ✓ | ✓ (Watchtower) | ✓ | 1 |
| Breach check without revealing passwords | ◐ | ✓ | — | 1 (decision needed) |
| Two-factor sign-in for the account | ✓ | ✓ | ✓ TOTP | 1 |
| Device and session management | ✓ | ✓ | ✓ | 1 |
| Secret key mixed into the KDF | ✓ opt-in ([0027](../decisions/0027-secret-key.md)) | ✓ | — | 1 |
| Organizations, teams, shared collections | ✓ | ✓ | ✓ | 3 |
| Per-collection permissions, hide-password | ✓ | ✓ | ✓ | 3 |
| Organization policies (password strength, 2FA required) | ✓ | ✓ | ✓ | 3 |
| Per-item access audit | ✓ | ✓ | ✓ | 3 |
| Emergency / break-glass access | ✓ | ✓ | ✓ | 3 |
| Browser extension with autofill | ✓ | ✓ | — | 4 |
| Passkeys | ◐ | ✓ | — | 4–5 |
| Mobile apps with autofill and biometrics | ✓ | ✓ | — | 5 |
| Offline access | ✓ | ✓ | — | 4–5 |
| SSO (OIDC/SAML), SCIM provisioning | ✓ | ✓ | ✓ | 6 (admin console phase 5) |
| CLI and secrets for developers | ◐ | ✓ | ✓ | 6 (admin console phase 5) |

## Principles every phase keeps

1. **Nothing readable on the server.** A feature that needs the server to see content is
   redesigned or not built. Every feature names, in its decision record, what the server
   learns.
2. **No third parties in the trust path.** No analytics, CDNs, fonts, icon services, or
   external APIs from the client. Where an outside service is unavoidable (breach checks), it
   gets a decision record and a privacy-preserving protocol.
3. **Every new trust boundary enters the threat model** before the feature ships.
4. **Every user-facing flow has a browser test** in `tests/e2e`, and every API route has
   tests for who may and may not call it.
5. **One release path.** Merge to `main`. No hand deploys of code.
6. **Deployment is configuration.** Nothing in the product names a host, provider, region or
   address; this project's own instance is configured like any customer's.
7. **The customer never depends on us at run time.** No telemetry, no licence server, no
   update check they cannot turn off.
8. **$0 for this project's own infrastructure** (the reference instance and the pipeline);
   customers choose and pay for theirs.

## Phases

Each phase has exit criteria. A phase is done when all of them hold, not when its list is
empty.

### Phase 0 — Foundation ✅ (2026-11-06)

- [x] Identity key pairs on every account; the sharing model designed ([0009](../decisions/0009-identity-keys-and-sharing.md))
- [x] One-command local stack (`npm run dev:stack`) and browser tests in CI
- [x] `prevent_destroy` on the database; CI green on a clean checkout
- [x] Release pipeline live (merge → publish → host pulls)

### Phase 1 — A complete, hardened personal vault ✅ (closed 2026-11-07)

Closed by the operator with the domain deferred. The open operator items below carry
forward and do not block phase 2.

The core every later phase builds on must be finished and trustworthy first.

**Product** — all done

| | Item | Where to see it |
|---|---|---|
| ✅ | Account settings: change master password, rotate recovery key, recovery-key sign-in, identity fingerprint | Settings — [guide](USER-GUIDE.md#account-settings) |
| ✅ | Two-factor sign-in (TOTP) with recovery codes, enforced by the server | Settings → Two-factor |
| ✅ | Signed-in devices: list, name, sign out; security activity | Settings — [guide](USER-GUIDE.md#devices-and-activity) |
| ✅ | Nested folders, every type's own fields, custom fields, password history with restore | Vault — [guide](USER-GUIDE.md#folders-and-history) |
| ✅ | Import (Chrome/Edge/Brave, Firefox, Safari, Bitwarden JSON+CSV, 1Password, LastPass, KeePass, Zoho Vault, any named-column CSV) and export (encrypted, plain CSV behind the master password) | Import & export — [guide](USER-GUIDE.md#import-and-export) |
| ✅ | Password health: weak, reused, old, unencrypted site | Vault → Password health — [guide](USER-GUIDE.md#password-health) |
| ⬜ | WebAuthn / security key as a second factor | Not started; proposed to land with passkeys in phase 4 |

**Platform** — all done

- [x] Client architecture: router, feature modules, shared UI kit
- [x] `packages/core`: item model, search, import/export parsers, password health — no React
- [x] API: request ids in logs, typed error codes, OpenAPI generated from the routes

**Self-host prerequisites** — all done

- [x] One configuration module, no installation-specific defaults ([configuration.md](configuration.md))
- [x] Storage stays behind its interface, enforced by a test

**Operations**

- [x] Monitoring and alerting on the free tier: health probe, eight alarms incl. a heartbeat ([runbook](runbook.md#alerts))
- [x] Restore drill, scripted, with a reminder alarm ([runbook](runbook.md#the-quarterly-restore-drill))
- [ ] **Operator:** `apply.sh`, confirm the alert mail, `deploy.sh`, run the first drill
- [ ] **Operator:** buy a domain and move the reference instance to it (threat A3) — *deferred 2026-11-07*

**Exit criteria**

| Criterion | State |
|---|---|
| Every API capability has a UI | ✅ |
| 2FA works end to end | ✅ browser-tested |
| Import from three managers tested with **real** export files | ⬜ tested with fixtures in each published format; real files still needed |
| Alerts reach a phone | ⬜ built; needs the operator steps above |
| The domain is live | ⏸ deferred by the operator (2026-11-07) |

**Decisions this phase still owes** — see [Open decisions](#open-decisions): Argon2id (decided in
[0028](../decisions/0028-argon2id.md), being built). Secret key: built ([0027](../decisions/0027-secret-key.md)); breach checks: [0019](../decisions/0019-breach-check.md).

### Phase 2 — The self-hosted product ✅ (built 2026-11-07)

What a customer installs. Built before teams because packaging, configuration and upgrades
touch every part of the system, and are cheaper to get right while it is small.

**Steps, in order**

| # | Step | State |
|---|---|---|
| 1 | Storage: SQLite and PostgreSQL beside MySQL, one contract suite, versioned migrations ([0012](../decisions/0012-storage-drivers-and-migrations.md)) | ✅ |
| 2 | One server process serves the client, the site and the API, with the Caddyfile's headers | ✅ |
| 3 | Container image: non-root, `/data` volume, health check, secrets generated on first start | ✅ |
| 4 | First-run setup: a one-time link in the log creates the owner | ✅ |
| 5 | Install profiles: personal (SQLite + Caddy) and business (PostgreSQL + Caddy); [INSTALL.md](INSTALL.md) | ✅ |
| 6 | Backups: encrypted, to disk and any S3-compatible store; restore onto any driver, tested in CI | ✅ |
| 7 | Mail: the customer's SMTP for invitations and sign-in / recovery notices | ✅ |
| 8 | Supply chain and upgrades: multi-arch signed images with SBOM and provenance, [SECURITY.md](../SECURITY.md), upgrades tested | ✅ |

All decided in [0013](../decisions/0013-distribution-and-releases.md). **Left for the operator:**
choose the update channel, licence and pricing; tag the first release (`git tag v1.0.0`),
which runs the image workflow.

**Scope**

- [x] **Two install profiles from one image**:
  - *Personal*: one container with SQLite and built-in TLS — small enough for a Raspberry Pi
    or a free cloud VM, started with one command.
  - *Business*: Compose with PostgreSQL and a reverse proxy, documented for HA in phase 6.
  - A tarball with systemd units as the alternative to containers.
- [x] **First-run setup**: a one-time token in the server log lets the first visitor create the
  owner. Replaces `ALLOW_REGISTRATION` and `ADMIN_EMAILS` for customers.
- [x] **Storage**: PostgreSQL alongside MySQL; SQLite for a single server. One store contract test
  suite that every adapter passes.
- [x] **Schema migrations**: versioned, run on start, tested from every supported version.
- [x] **Backups**: scheduled encrypted exports to local disk or any S3-compatible store; restore
  documented and tested.
- [x] **Mail**: the customer's SMTP for invitations and security notices.
- [x] **Supply chain**: signed images and tarballs (signing key held outside CI in plain form),
  SBOM, reproducible builds, a security policy and disclosure address.
- [x] **Admin documentation**: install, configure, upgrade, back up, restore, rotate secrets.
- [ ] **Licensing**, once decided: verified offline, never a run-time dependency.

**Exit criteria**

| Criterion | State |
|---|---|
| Personal profile runs on a 1 GB ARM board with one command | ◐ the image is built for arm64 and runs in 218 MB; not yet tried on a real board |
| Fresh VM to a business install with TLS in under 15 minutes, following the docs | ◐ the profile comes up on TLS in CI and locally in minutes; needs a real domain to time end to end |
| Upgrades across releases without manual steps | ✅ every earlier schema migrates; CI upgrades the previous image's volume |
| Restore from backup tested in CI | ✅ in the image job, into a fresh container |
| A tampered image is refused | ◐ images are signed and `cosign verify` refuses a tampered one; verifying is the customer's step |

### Phase 3 — Service desk, then teams ✅ (built 2026-11-07)

**Part A — Service desk (ITSM) ✅ built 2026-11-07** ([0014](../decisions/0014-service-desk.md)). Requested by the operator on 2026-11-07: the
product needs its own help and support, so access requests, sign-in problems and questions
do not depend on email threads or chat outside it. Built before teams because teams will
generate exactly these requests, and because a company evaluating Vault expects it.

- [x] Public requests from the sign-in screen, no account needed: **request access** (when
  registration is not open) and **can't sign in / lost my authenticator**. Rate-limited, and
  the answer never reveals whether an address has an account (threat A7).
- [x] **Help & support** for signed-in users: tickets with a category, a conversation, status
  (open → in progress → waiting → resolved → closed), and optional email updates.
- [x] **Service desk** in the admin panel: a queue with filters, assignment, priority, replies
  and staff-only notes; one-click actions — approve an access request (creates and emails an
  invitation), reset two-factor sign-in for a locked-out account after verifying the person.
- [x] A **support** role: works the queue and issues invitations, nothing else.
- [x] Privacy: ticket text is readable by staff (it is not vault data, and the UI says never
  to put a password in it); a requester's email address is kept only while the ticket is
  open and erased when it closes; resolved tickets close themselves after seven days.

**Part B — Teams** ([0015](../decisions/0015-organizations-and-collections.md)).

| # | Step | State |
|---|---|---|
| 1 | Organizations: create, invite by address, accept, **confirm by fingerprint**, remove | ✅ 2026-11-07 |
| 2 | Collections: create, seal the key to members, move items in and out, shared items in the vault | ✅ 2026-11-07 |
| 3 | Permissions per collection: view, edit, manage; hide passwords as a labelled policy | ✅ 2026-11-07 |
| 4 | Removal rotates collection keys and re-encrypts | ✅ 2026-11-07 |
| 5 | Groups, so collections are granted to teams | ✅ 2026-11-07 |
| 6 | Organization policies: 2FA required, master password strength, session length | ✅ 2026-11-07 |
| 7 | Access audit: who opened, copied, edited or shared which item | ✅ 2026-11-07 |
| 8 | Emergency access ✅; organization recovery — not built, an open decision for 3.5 ([0016](../decisions/0016-teams-completion.md)) | ✅ 2026-11-07 |
| 9 | Organization administration grows in the admin panel; operator roles stay for running the service | ✅ 2026-11-07 |

**Exit criteria:** two people in an organization share a collection, one is removed and cannot
read anything added after; every step has browser tests with two browsers; threat A11 is
mitigated by the confirmation step.

### Phase 3.5 — Improvement pass

Requested by the operator on 2026-11-07: once teams are done and before the extension, a
phase that adds no new surface and makes everything existing better. A second client
multiplies the cost of every rough edge, so they are paid down first.

- [ ] Organization recovery: decide whether to offer it at all ([0016](../decisions/0016-teams-completion.md)).
- [x] Independent security review of everything since phase 1: one critical (cross-organization
  item access) and five medium/low findings fixed with regression tests; one design gap
  recorded as threat A15 (signed key grants).
- [ ] Decide the crypto questions: ~~signed key grants (A15)~~ (built: 0025), ~~secret key in the KDF~~ (built: 0027), ~~breach checks~~ (decided: [0019](../decisions/0019-breach-check.md)),
  Argon2id.
- [x] Performance: 5,000-item vault unlocks in **1.1 s** at 4× CPU throttle (was 4.2 s) — imported
  keys cached (dropped on wipe), long lists drawn incrementally; first load 111 → 77 KB gzipped.
  `node scripts/bench.mjs`. Backup streaming not needed at intended sizes.
- [x] Accessibility: every screen passes axe-core WCAG 2.1 AA in light and dark (contrast fixed),
  checked in CI.
- [x] Error messages, empty states and onboarding reviewed end to end (E0, E3, E8 below).
- [ ] Test gaps: ~~a live SMTP test~~ (done: STARTTLS delivery and plain-text refusal, in CI); real export files for import, an ARM board, a timed install — need the operator.
- [ ] Documentation and screenshots refreshed.

**Exit criteria:** no open 🔴 item in KNOWN-ISSUES without a recorded decision; every screen
passes an accessibility check; the 5,000-item vault unlocks in under two seconds on a phone.

#### Product backlog from the Zoho Vault / 1Password comparison (2026-11-07)

The operator asked for everything below to be built one by one, each reviewed and tested. IDs
are stable so work can be referred to by number. ✅ done · ⬜ open.

**A. Handing Vault to one person**
- ✅ A1 One-line installer: asks profile and address, writes `.env` with fresh secrets (mode 600), backs up before an upgrade, prints the setup link; CI installs through it
- ✅ A2 First-run wizard in the browser (name and support, registration, sign-in rules, mail test and backup status, invitations)
- ✅ A3 Server name and support contact set in the admin panel; shown on sign-in and help; Reply-To of every email
- ✅ A4 "Run your own" page on the site (`/get`)
- ✅ A5 Update checker in the admin panel (every 12 h from the server, `UPDATE_CHECK=false` turns it off)
- ✅ A6 No-domain guide ([docs/no-domain.md](no-domain.md): DuckDNS + Caddy, Tailscale, Cloudflare quick tunnel; a loopback-only compose override; the app explains when it is opened over plain http)

**B. An organization on its own server**
- ✅ B1 Setup checklist in the admin panel · ✅ B2 Bulk invite (paste a list or a spreadsheet column), groups chosen at invite, send again · ✅ B3 Branding (accent colour, logo)
- ✅ B4 Member onboarding (fingerprint guidance while waiting, a welcome once confirmed) · ✅ B5 Helm chart and reverse-proxy guides (`deploy/helm/vault`, docs/kubernetes.md, docs/reverse-proxy.md) · ✅ B6 Metrics endpoint and dashboard (`/api/metrics` behind a token, Grafana dashboard and alerts)
- ✅ B7 Audit export and SIEM stream (CSV/JSON download, signed webhook) · ✅ B8 SSO (OIDC, [0021](../decisions/0021-sso.md) option 1: PKCE, ID tokens checked, the master password still unlocks, require-SSO policy with owners exempt, provisioning, tested against Keycloak) · ✅ B9 Offboarding (one step: disable, sign out, leave organizations; collections re-keyed; passwords they could see listed until changed)

**C. Backups, per user (like Zoho)**
- ✅ C1 Schedule, time and retention in Settings · ✅ C2 Destinations: on the server (download), S3-compatible, WebDAV — email left out, see [0017](../decisions/0017-personal-backups.md)
- ✅ C3 Google Drive / OneDrive ([0024](../decisions/0024-cloud-drive-backups.md): OAuth with PKCE to the operator's apps, drive.file / AppFolder scopes, chunked uploads) · ✅ C4 Encrypted offline copy that opens without the server (one HTML file, no network)
- ✅ C5 Backup history, test restore, and restore through Import & export · ✅ C6 Organization backups (encrypted export of an organization's collections, made in the admin's browser) · ✅ C7 Server backup settings in the admin UI (shown, with Back up now; values stay on the host)

**D. Features others have**
- ✅ D1 More item types (API credential, database, server, software licence, passport, driving licence, membership, crypto wallet; grouped picker; dates with an Expired badge) · ✅ D2 File attachments (key per file inside the sealed entry; personal items; in backups; [0020](../decisions/0020-attachments-and-offline-copy.md)) · ✅ D3 Secure share links (key in the link, expiry and view limits, revoke, opens in activity; [0018](../decisions/0018-share-links.md)) · ✅ D4 Archive
- ✅ D5 Breach check (k-anonymity via the server, on request; [0019](../decisions/0019-breach-check.md)) and a health dashboard with expired / expiring items · ✅ D6 Expiry and rotation reminders (expiry and "remind me to change" in health; email reminders are not possible because the server keeps no addresses) · ✅ D7 Access requests (request with a reason, approve for good or as a 1 h–1 week check-out that ends by itself, decline)
- ✅ D8 Passphrase generator (EFF large list, defaults in Preferences) · ✅ D9 Passkeys and security keys ([0022](../decisions/0022-passkeys.md)): ✅ as a second factor; ✅ unlock with a passkey (PRF, [0034](../decisions/0034-passkey-unlock.md)); ✅ storing passkeys for other sites, with the extension ([0035](../decisions/0035-passkeys-in-the-extension.md)) · ✅ D10 The crypto decisions ([0023](../decisions/0023-crypto-hardening.md)): ✅ organization recovery key ([0026](../decisions/0026-organization-recovery-key.md)); ✅ signed key grants ([0025](../decisions/0025-signed-key-grants.md)); ✅ secret key, opt-in ([0027](../decisions/0027-secret-key.md)); ✅ Argon2id ([0028](../decisions/0028-argon2id.md): our own WebAssembly, new accounts and password changes, one-click upgrade)
- ✅ D11 Share one item with one person (a direct share: two-person space, fingerprint-confirmed) · ✅ D12 Notify on access to a sensitive item (owner and admins notified on open, reveal or copy)

**E. UI/UX**
- ✅ E0 Screen-by-screen audit (first pass: phone layout bug, registration-aware sign-in, org page order) · ✅ E1 Settings in sections (Account, Security, Preferences, Emergency) · ✅ E2 Theme switch
- ✅ E3 Getting-started checklist beside a new vault · ✅ E4 Keyboard search and shortcuts · ✅ E5 Bulk actions (favorite, move, archive, delete) · ✅ E6 List views (sort, compact rows, synced)
- ✅ E7 Phone layout pass (390 px screenshots of every main screen; bulk rows, sort menu and touch targets fixed) · ✅ E8 Plain-language errors with a next step · ✅ E9 Languages, started (Hindi and Spanish for the main screens, English fallback, a language preference; more coverage to come) · ✅ E10 Notification centre (bell, unread count, ten kinds, ids and labels only)

**F. Personal settings**
- ✅ F1 Auto-lock time and lock-on-hide · ✅ F2 Clipboard clearing · ✅ F3 Generator defaults
- ✅ F4 Reveal and count options (fixed-length mask, auto-hide) · ✅ F5 Email alerts (sign-in email switch; the server holds no address, so other alerts live in activity) · ✅ F6 Default folder · ✅ F7 Date and time styles (language is E9) · ✅ F8 Delete my account

**G. Administrator settings**
- ✅ G1 Session policy (sign in again after N days, longest auto-lock, require two-factor) · ✅ G2 IP allow-list (sign-in, recovery and refresh; owners exempt) · ✅ G3 Password policy (weakest master password, checked at sign-up and change) · ✅ G4 Sharing policy (share links on/off and longest life)
- ✅ G5 Rate limits in the UI (read-only, in words) · ✅ G6 Editable email templates (subject and a message; security text fixed) · ✅ G7 Data retention (activity, audit and organization logs; shortening applies at once)

### Signing in in two steps ([0036](../decisions/0036-account-then-master-password.md))

- [x] Account first (email, account password, two-factor or single sign-on), then the master
  password, both checked by the server. The account sign-in is kept per device, so a lock asks
  only for the master password.
- [x] Existing accounts choose an account password at their next sign-in; the account password is
  reset by email or by an administrator; changing it signs other devices out.

- [x] An account first, a vault later ([0037](../decisions/0037-account-first.md)): sign-up with an
  emailed code; open servers create the vault at once, invitation-only servers take requests that
  an administrator approves in the console; the email address is the username; editable emails
  for the code, the approval and the reset link.

### Admin console, production grade (asked for 2026-11-26)

Measured against the Zoho Vault and 1Password Business consoles. Four phases, each its own
pull requests with tests.

- [x] **Phase 1: lists that scale, and acting on many accounts.**
  - The users list is searched, filtered (status, role, two-factor), sorted and paged on the
    server; a row costs two reads, not a whole vault.
  - Each account opens in a side panel with its counts, devices, organizations, staff activity
    and every action.
  - Bulk disable, enable, sign out and reset two-factor; CSV export of the matching accounts.
  - The audit log is filtered (action, text, dates) and paged.
  - Overview counts that read every vault are kept for five minutes.
  - UX fixes:
    - the sign-in page no longer redraws when the server's profile arrives (it is remembered
      from the last visit);
    - identical requests in flight are shared.
- [x] **Phase 2: security dashboard and reports.**
  - "Needs attention" on the overview (most urgent first, each opening the accounts behind
    it), and sign-ins per day over 30 days.
  - Seven reports with CSV: two-factor adoption, inactive accounts, staff, policy
    compliance, sign-ins (90 days), staff actions (30 days), organizations.
  - A weekly digest to owners and admins (policy `weeklyDigest`; opt-in, off by default since 2026-11-27).
  - The server keeps daily counters only (sign-ins, failed sign-ins, new vaults), for 400 days.
- [x] **Phase 3: admin safety.**
  - Sensitive actions need the master password in the last ten minutes on that device
    (a sign-in counts, a refresh does not); the console asks and retries.
  - `requireStaffTwoFactor` keeps staff without two-factor out of the console; it cannot be
    turned on by someone without it.
  - Role, policy and registration changes and deletions are emailed to the other owners and
    admins. (New-device sign-in emails already exist per account: Settings → sign-in email.)
- [x] **Phase 4: hosted tenants.**
  - A panel per tenant: seats used, a seat limit (members and open invitations), suspend and
    resume (members keep their own vaults; the other owners and admins are told).
  - Domain verification by a DNS TXT record (`_vault-verify.<domain>`). A verified domain is one
    company's: sign-ups at it are approved for a vault at once and listed for its admins to
    invite. Joining still takes an invitation and a fingerprint check.

- [x] **Phase 5: integrations** (asked for 2026-11-27).
  - [x] Admin API tokens: owner-made, scoped, hashed, shown once, expiring, revocable,
    audited under their name.
  - [x] SCIM 2.0 Users at `/api/scim/v2`: create emails an invitation, active false disables,
    delete offboards (the vault is kept); filters `userName` / `externalId` `eq`; Entra ID's
    string booleans accepted.
  - [x] CLI for developers (`apps/cli`): `vault login`, `list`, `read vault://item/field`,
    `run --env-file … -- cmd`; decrypted on the developer's machine, nothing secret on disk.
  - [x] SAML 2.0 sign-in (`SAML_IDP_SSO_URL`, `SAML_IDP_CERT`): signed assertions checked by
    `@node-saml/node-saml`, request ids used once, replays refused; metadata at
    `/api/auth/sso/saml/metadata`. Same ticket and master password as OIDC.

### End-user features, against Zoho Vault and 1Password (asked for 2026-11-27)

Built one at a time, each its own pull request with tests.

- [x] **2FA available**: logins at sites known to offer authenticator-app codes, with no key
  saved, are pointed out in Password health and on the item ("Add one-time code"). The list of
  sites ships with the app (`packages/core/src/twofactor-sites.ts`); nothing is fetched. Not
  counted in the score.
- [x] **Markdown in notes**: headings, lists, checklists, quotes, code and links, on the item,
  in the editor's preview and on a shared link. Read into a tree by `packages/core/src/markdown.ts`
  and drawn with ordinary elements, never as HTML; links open only for http(s). Notes without
  Markdown stay plain text; "Show plain text" shows the raw note.
- [x] **Generator history**: the last 20 generated passwords that were used or copied, newest
  first, masked until shown, kept in the preferences blob (sealed under the vault key, so the
  server sees only its size) and cleared from Preferences. Shown in the generator and in
  Preferences → Password generator.
- [x] **Related items**: link an item to others from the editor (search and pick); the item page
  lists them both ways and opens them. Ids are kept inside the sealed item (`related`), and links
  stay within one place: personal items to personal ones, a shared item to items of its
  collection, so no collection learns about another's items.
- [x] **Item templates**: a person's own kinds of item (a name, a built-in type to start from,
  labelled fields, each optionally hidden), made in Preferences, offered first in New item and
  listed in the sidebar with their items. Kept in the sealed preferences (limit raised to 48 KB);
  items remember the template id inside their blob.
- [x] **Several vaults** ([0038](../decisions/0038-several-vaults.md)): Personal (the account key,
  so nothing existing moved) plus up to 20 more, each with its own key wrapped under the account
  key. A sidebar switcher (all vaults, or one) is provided. New items go into the vault in view.
  An item can move between vaults from its page or in bulk, re-sealed together with its history.
  Imports can target a vault, and deleting a vault first moves its items to Personal. The
  extension, CLI, offline copy, personal backups and emergency access all read every vault.
- [x] **Travel mode** ([0039](../decisions/0039-travel-mode.md)): mark vaults safe for travel and
  turn it on in Settings → Security. Every other vault stops being served to any device (web,
  extension, CLI, offline copy) and cannot be changed, until it is turned off with the master
  password. Nothing is deleted.

### Product review of a hosted server ("Global"), page by page (asked for 2026-12-15)

Reviewed as the operator of a hosted server would use it: every page of the vault, settings and
the admin console, on desktop and a phone, as the owner and per staff role. Only what this
project can do now. One item at a time, each finished in detail before the next.

**Access and roles**
- [x] R1 A **Roles** page in the admin console: each staff role, what it may do in plain words
  (from the server's one permission table, not a copy), who holds it, and a way to change it.
  Today the only explanation is a tooltip on the role select. *Built: People → Roles, from
  `GET /api/admin/roles`; the user panel explains the role and links here. Found on the way: the
  role select in the user panel sent the old role (it read the choice after the select had
  redrawn), so a role change said "Role set to Support" and saved User. Fixed, and the test now
  checks the saved role, not the message.*
- [x] R2 Staff see only what their role allows, everywhere: no button that ends in "forbidden". *Built: checked by opening
  every console page as admin, support, marketing and viewer. An admin no longer gets actions on
  another admin or an owner, only an owner is offered a starting role or may send a staff
  invitation again, support sees the vault requests it could already approve, a viewer is not
  asked to finish setup, and a spent company invitation takes its form away.*

**Organization pages (admin console, organization scope)**
- [x] O1 One layout with the server pages: no inner card repeating the organization's name on
  every page; Policies and Activity lose the card-in-a-card and the repeated title.
- [x] O2 Groups and Collections: add one with a proper action, not a bare input row; each group
  and collection shows its people and access at a glance. *Built: a list, a page per group and
  collection (members, access, rename, give and take back, delete confirmed on the page), and a
  page to make one. Renaming and deleting a collection, deleting a group and taking a collection
  from a group existed on the server with no way to do them in the app; they are there now. The
  member's Request access asks on the row instead of a browser prompt.*
- [x] O3 Activity: filters (person, action, date), search and export, readable action names
  (no raw ids like recovery.set). *Built: a table with search, person, kind and date filters,
  paging and a CSV export made in the browser from decrypted names. Every server audit action
  and organization event has words, and a test fails if a new one ships without.*

**Server pages**
- [x] S1 Organizations: plain column names, members shown as joined / invited, a detail view,
  delete behind a labelled action.
- [x] S2 Service desk: filter chips like every other list, search, who a ticket is assigned to.

**Everywhere**
- [x] E1 Status pills in sentence case ("Waiting for you", "Built in"), one style for all.
- [x] E3 No browser pop-ups: every confirmation happens where the button was (a question,
  Cancel, and the action in words), and the one prompt (a reason for access) is a field on the
  row. 16 confirm() calls and one prompt() replaced; none is left.
- [x] E2 My organizations and Help & support: the page's main action where it belongs, forms
  that open from a button rather than sitting open at the bottom. *Built: New request and New organization each
  have a page of their own, opened from a button beside the title; an empty list says what it is
  for and carries the button. Nobody is offered an organization they may not create.*
- [x] E4 Admin console actions happen on the page, not in a dialog over it. *Built: deleting an account, sending an invitation
  again, publishing the website and an organization's recovery key are steps on the page. The
  master password asked before a sensitive change stays in front on purpose: it can interrupt any
  page, and nothing else should happen until it is answered.*
- [x] E5 The same in the vault. *Built: naming and deleting folders and vaults open in the detail
  pane (the whole screen on a phone), above an item being edited so nothing typed is lost; a
  share link is made under the item's own buttons.*
- [x] E6 The first-run setup wizard is a page. *Built: it takes Overview's place until it is
  finished or left for later, says so when the settings cannot be loaded, and offers to try again.*

**Second pass** (98 screens: server owner, company owner and member, desktop and phone)
- [x] P1 Phone: the section strip brings the open page into view, the vault's search has a row
  of its own so the top bar fits beside the workspace switch, and nothing scrolls sideways.
  *Built: Service desk, Invitations, Tenants and reports stack like the Audit log; each
  permission in the Roles table is named above its ticks; account addresses wrap, not cut off.*
- [x] P2 One heading style: every page has one main heading, the same size across the console,
  settings and organization pages. *Built: a group, a collection and the pages that make them are
  titled with their own name; the vault's list title is its main heading; an organization page's
  breadcrumbs are links, as on server pages.*
- [x] P3 Organization pages: inviting someone, and making or changing a permission set, each have
  a page of their own, opened from a button at the top; the list comes first.
- [x] P3b The same for the server: inviting one person, many, or a company, and adding a trusted
  contact. *Built: the code a new invitation shows once appears above the list on return.*
- [x] P4 Nothing checked is not 100 of 100: Password health, your own and an organization's, shows
  no score until there is a password to check, and an empty collection says it has no items.
- [x] P5 Touch targets: search boxes, breadcrumbs, back links and the length slider are 44 px tall
  on a phone.
- [x] P6 One spelling of "Favorites", and no Types heading in a vault with nothing in it.
- [x] P7 `scripts/demo-seed.mjs` follows the current pages. *Built: a test runs it small against a
  hosted server, twice, so a page that changes cannot break it unnoticed.*
- [x] P8 The vault's list header shows its whole title; the sort menu moves below one that is long.

**Third pass** (64 screens in dark mode with a populated company, desktop and phone)
- [x] R1 Every text is readable in light and dark: white on pale red (Delete account, Suspend, the
  notification count), initials on pale circles, the dashes in the Roles table; every main button
  has the same text color. *Built: a server with its own accent now has buttons and a logo in it
  (they stayed violet); a test measures every text on 30 screens, in both themes and each accent.*
- [x] R2 An account and a tenant open as pages with an address of their own, not a drawer over the
  list. *Built: one card per subject; the list keeps its search and filters for the way back.*
- [x] R3 The overview's counts are true: items in shared collections are counted, Refresh counts
  again instead of showing a figure up to five minutes old. *Built: the page says when an older
  figure was counted; an account's own page names its items "own items".*
- [x] R4 The console no longer says addresses never reach the server: the email address is the
  username, and staff see it.
- [x] R5 Phone: Remove sits beside the person it removes, Password health's score card wraps cleanly,
  the website editor's page list has no stray marker, and sign-in, sign-up, an item and its editor
  have a main heading.
- [x] R6 Small: an invitation's actions line up, American spelling throughout ("color").

**Fourth pass** (member, support, viewer, visitor and share-link screens, and the keyboard)
- [x] S1 Where the left column does not fit (phone, tablet), **Browse** opens it in place of the list:
  vaults, folders, shared collections and Password health could not be reached there.
- [x] S2 Notifications fit a phone; the panel ran off the left edge.
- [x] S3 *Skip to content* is the first stop for a keyboard on every signed-in page.
- [x] S4 A share link that is used up, expired or revoked says to ask for a new one, with no button
  that cannot work.
- [x] S5 Someone with nothing to administer who opens the console is shown the way back.
- [x] S6 One way back per sign-in screen; small links are easier to tap; American spelling.

**Fifth pass** (a server that fails or cannot be reached, long names, requests and tickets, import)
- [x] F1 A vault that could not be loaded says so and offers *Try again*. It claimed to be empty, invited
  the owner to add a first item, and Import & export offered a backup of 0 items.
- [x] F2 Every console page and card that fails to load says so with *Try again*. Some said *Loading…*
  for ever, and email templates could be saved over ones that had not loaded.
- [x] F3 The same for settings, tickets, notifications and organizations: *No links yet*, *Nothing
  recorded yet*, *Nobody yet* and travel mode *Off* are said only when they are true.
- [x] F4 Long addresses, subjects and words wrap instead of running off the screen.
- [x] F5 Messages on a phone use its width and stay clear of the buttons; errors stay longer.
- [x] F6 Small words: a failed load no longer says "nothing was changed"; the approval email is true
  about the address; a subject shows its limit.
- [x] F7 A big vault: the filter chips on a phone are not squeezed by a long list, a long name ends in
  "…", searching on a phone shows the results when an item is open, and an item's warning sits
  beside its icon. Names sort as people count: *Server 2* before *Server 10*.

**Sixth pass** (who may do what, checked against the server's own rules, and saves that meet a newer version)
- [x] G1 What a group may do in a collection can be changed, and the change reaches the people in it. A
  person's permission changes in place too, without removing them first.
- [x] G2 Someone in two groups gets the most either gives, and losing one keeps what the other gives. A
  group never lowers access given directly. People added by an admin without the key get it later.
- [x] G3 A collection always keeps someone who can manage it, and a manager cannot take the owner out.
  Removing its only manager says so first.
- [x] G4 The owner makes a member an admin and back; a member can leave. Access signed by a former admin
  is signed again instead of showing *Key not trusted*.
- [x] G5 An item changed or deleted on another device, or by someone else, is never silently overwritten:
  the editor says what changed and asks. A star or a move from an old copy is refused, not forced. The browser
  extension reads the item again before it updates a password.
- [x] G6 Leaving an editor with unsaved changes asks first, also for Back and closing the tab.
- [x] G7 Activity records role changes, groups, renamed collections and withdrawn invitations.
- [x] G8 Requests and group access go with the person or collection; someone already here is not invited
  again; people and groups that cannot be loaded are not shown as none.

**Seventh pass** (what happens when the connection drops or a try is refused, and the flows between two people)
- [x] H1 A vault left open renews its session once, however many requests ask at the same moment. Two
  renewals together used to look like a stolen token and sign out every device.
- [x] H2 A dropped connection no longer locks the vault or loses what is being typed. An answer lost on
  the way can be asked for again for a minute ([0036](../decisions/0036-account-then-master-password.md)).
- [x] H3 Too many tries, or the wrong network, no longer uses up the sign-in, which made the next try
  sign out every device. The browser extension follows the same rules and leaves no sign-ins behind.
- [x] H4 A trusted contact sees everything an item holds (cards, custom fields, one-time codes, files,
  notes), with a search, and is told if something could not be opened.
- [x] H5 An invitation can be declined, a contact can leave, and open access can be stopped. Both people
  are told at each step; a request is also emailed to the owner. Removing a contact asks first.
- [x] H6 Deleting an account ends its emergency access on both sides and closes its support tickets.
- [x] H7 The service desk: approving again replaces the invitation, someone who already has an account is
  not invited, tickets go only to desk staff, replies reach the person's bell, and turning off two-factor
  asks for the master password as it does in Users.
- [x] H8 A new master password keeps the device's name; every notification has its own words.

**Eighth pass** (what leaves the vault and comes back: links, backups, import and export; and the company page)
- [x] I1 An imported item can always be edited. Exports used to carry the old vault's id inside each
  item, so after an import it seemed to be in a vault it was not in. Items already imported are put right too.
- [x] I2 Export and restore keep which vault an item was in, and the links between related items. The
  person may still put everything into one vault.
- [x] I3 Two cards or notes with the same name are two items, not a duplicate. An item restored beside
  its original gets its own copy of any attached file, so deleting one leaves the other whole.
- [x] I4 A file that cannot be stored no longer stops a restore; it is named at the end. Backups with
  many attached files (up to 160 MB) can be opened. Leaving the page during an import is stopped.
- [x] I5 Exports and share links say what they leave out. An organization backup holds only collections
  whose permission set allows backups.
- [x] I6 The Backups page keeps unsaved settings and shows why connecting a drive failed. While travel
  mode keeps a vault away, backups go on but no copy can be downloaded, tested or sent elsewhere.
- [x] I7 Used and revoked links no longer count towards the limit of 100. A disabled account's links
  are shut. Revoking asks first, and a reloaded link says what happened.
- [x] I8 Deleting a company lets its domains go, and a suspended company's domain approves nobody.
  Changes made while a domain is being checked are kept. The DNS record is shown field by field.

**Ninth pass** (the ways into an account: sign-up, sign-in, recovery, two-factor, keys and passkeys)
- [x] J1 Someone whose only second factor is a security key can use it everywhere: to recover the
  account, to get new recovery codes and to delete the account. A lost key or passkey can be removed
  from a browser that cannot use keys.
- [x] J2 Recovery codes have a card of their own and are shown the same way each time. The page is not
  left before codes, a new recovery key or an Emergency Kit are saved.
- [x] J3 A wrong master password while adding a secret key no longer leaves a key in the browser that
  stopped the next sign-in. A lost connection at that moment says what happened and still shows the kit.
- [x] J4 A reset link is not used up by a refused password, and a new account password ends all other
  links. An account from before account passwords is told by email how to get in.
- [x] J5 Every change to who can get in is emailed to the owner.
- [x] J6 A stolen session cannot be used to guess either password (20 tries in 15 minutes).
- [x] J7 A request for a vault that was turned down says so, by email and on the page, and can be made
  again. The page can check for an answer, and a sign-up code can be sent again.
- [x] J8 Nobody else can register an address that has an account but no vault yet.
- [x] J9 Recovery keeps to the server's minimum password strength, and says when it will turn a
  secret key off. Removing the last second factor says what that means.

**Tenth pass** (running the server: accounts, invitations, policies, API tokens, the audit log)
- [x] K1 Every email template is kept. Those for the sign-up code, an approved request and a reset
  link were lost as soon as they were saved.
- [x] K2 An invitation's role is kept while registration is open, and its code works once. Before,
  the person became a plain user and the code still worked for someone else.
- [x] K3 A company invitation sent again is still one. Withdrawing an invitation says so when it was
  used already, names it in the audit log, and needs an owner when it is for a staff role. Someone
  who has an account is not invited again. The list says who made and who used each.
- [x] K4 SCIM: a directory can withdraw an invitation that staff sent again, and can invite again
  after one ran out or was withdrawn. A person keeps the id the directory knows after they join.
- [x] K5 The person is told when staff change their account (two-factor, account password, role,
  disabled, enabled, deleted), by email and in their own security activity.
- [x] K6 The other owners and admins are told of a new or revoked API token and of an invitation to
  join as staff. An alert about something a token did names the token.
- [x] K7 A settings card saves only what was changed on it, so two administrators do not undo each
  other. An owner outside the allowed networks can change the other policies.
- [x] K8 The audit log downloads what the filters match, with the same names as the page, and each
  download is recorded. Actions that change nothing, or are refused, leave no record.
- [x] K9 "Needs attention" opens exactly the accounts it counted.
- [x] K10 Changing a role, disabling an account, opening registration and revoking an invitation are
  asked once more. Disabling needs a recent confirmation, as deleting does.

**Eleventh pass** (the vault used every day: search, stars, one-time codes, history, files)
- [x] L1 No window over the vault. The Ctrl+K command palette and the shortcuts window are gone:
  Ctrl+K and / go to the vault's own search, where Enter opens the first item found and
  Shift+Enter copies its password, and ? lists the shortcuts in the detail pane.
- [x] L2 A star on a shared item is the person's own. It was saved in the item, so it starred the
  item for everyone in the collection, and someone who may only view it got an error.
- [x] L3 One-time codes from a whole `otpauth://` link work in the app, the extension and the
  CLI, and keep their digits, period and algorithm, also on import. The editor says at once
  whether a key can make a code, and shows the code.
- [x] L4 Restoring an earlier version keeps today's files and passkeys, folder, archive and star.
  Before, it brought back files deleted since, which could not be opened, and dropped passkeys
  saved since.
- [x] L5 Deleting several items deletes their files. They stayed on the server, counted against
  the account's 100 MB, with nothing able to remove them.

**Twelfth pass** (a person's own settings: preferences, templates, travel mode, the generator)
- [x] M1 A preference changed on one device no longer undoes one changed on another. Every save
  put back the whole copy the device read when it unlocked, so a theme picked on the laptop, or
  a star or template added there, was lost when the phone changed anything. Now each save reads
  the newest copy, changes only what was asked, and the server refuses a save made from an older
  copy so it is done again.
- [x] M2 While travel mode is on, which vaults travel cannot be changed. Unticking one hid it at
  once on every device, without the warning, and it left the list, so it could not be ticked again.
- [x] M3 Item templates are made and changed on a page of their own, not in a form inside the
  Preferences list; one opened by its address after a reload still fills in.
- [x] M4 Clearing the generator history asks first: a password not yet saved in an item is
  nowhere else. American spelling ("Capitalize").

**Thirteenth pass** (Password health and the vault's home)
- [x] N1 "All issues" lists what the sidebar counts. Logins that only could use a one-time code
  were in the list but not the count; they are under their own chip, and an otherwise empty list
  points to them.
- [x] N2 How old a password is survives other edits. An item with no recorded change date (an
  import, an older item) took the date of its last save, so a star made an old password look new;
  a shared item never updated the date, so changing its password did not clear "Old".
- [x] N3 A router, printer or NAS on the local network (172.16–31, link-local, IPv6 private,
  `.local`, `.lan`, `.home.arpa`, a bare name) is not an "Unencrypted site".
- [x] N4 The vault's home names expired and expiring cards and documents; its score is about
  passwords only, so they were in the sidebar count and nowhere on the home pane.
- [x] N5 A setting changed a moment before the vault locks is saved: since M1 a save reads
  the newest copy first, and a lock in between ended the session under it. The lock now
  waits up to five seconds for a save already on its way (not when the page closes).

**Fourteenth pass** (Emergency access, from both sides)

- [x] O1 Your trusted contacts and the people who trust you are two cards; an invitation from
  someone sat under "Nobody yet." in the card about your own contacts.
- [x] O2 A vault left to you opens on a page of its own (Settings → Emergency access → Open), with
  an address that an unlock returns to; it opened at the bottom of the card. Closed again, the
  address says so.
- [x] O3 **Approve now** asks first and says what it cannot undo: one click gave a whole vault away.
- [x] O4 An invitation says what accepting means and how long their wait is; the fingerprint
  hint names the page it is on.

**Fifteenth pass** (vaults and folders: making, naming, filling)

- [x] P1 A vault cannot be renamed to another vault's name or to Personal (only making one
  checked), and a folder cannot take the name of a folder beside it; two of one name could not be
  told apart in the sidebar or the folder list.
- [x] P2 Every vault wears the lock Personal and an item's vault badge wear; the others had the
  folder icon, and looked like folders.
- [x] P3 An empty folder or vault says so, and how to fill it, with **Add an item**; it said no
  items matched, as if a search had found nothing, or that the whole vault was empty.
- [x] P4 Beside an empty vault, the home pane and Get started count the whole account: it said
  the vault was empty and offered to add a first item, with Personal full.

**Sixteenth pass** (the item editor)

- [x] Q1 Switching an item to another type names the filled-in fields the new type has none for
  ("A secure note has no password: it is not saved. Switch back to keep it.") and saves only the
  new type's fields; a login made into a note kept its password, out of sight, in the sealed copy
  and in exports.
- [x] Q2 **Attach a file** is a button; it took the form label's layout and stretched across the
  form with its icon above the words.

**Seventeenth pass** (the public website and sign-up, as a first-time visitor)

- [x] R1 Every public page fits a phone. The Security page's key diagram widened the whole page to
  720px (its grid column grew to the diagram's longest line), so every line of text shrank; the
  diagram now scrolls inside its own box.
- [x] R2 The website names the key derivation the app uses: Argon2id, 64 MiB, as the sign-in page
  says. Home, How it works, Security and the FAQ still said 600,000 rounds of PBKDF2; Security now
  says PBKDF2 is only for accounts made before, until their owner upgrades.

**Eighteenth pass** (the browser extension: unlocking)

- [x] S1 The extension unlocks with a security key or passkey, asked for in a Vault tab on the
  server's own page. An account with nothing but a key used up one of its ten recovery codes at
  every unlock.
- [x] S2 That page, opened without the extension asking, says so and leads back to Vault.
- [x] S3 Choosing a recovery code says that each works once and what to use instead. A wrong code is
  called a wrong code; the extension said the email or password was wrong.

**Nineteenth pass** (the browser extension: inside pages)

- [x] T1 Saving or updating a login from a page says whether it worked. A save that failed closed the
  box as if it had worked, and the password was lost; it now says why and can be tried again.
- [x] T2 Only signing in offers to save a password. "Show password" and other buttons in the form
  counted too, so half a password could be offered.
- [x] T3 A login chosen from the menu in a field that cannot be filled says why.

**Twentieth pass** (the browser extension: the popup)

- [x] U1 Every item opens on a page of its own in the popup, with its fields and notes. Cards, notes
  and other items were listed as "—" with nothing to press. Hidden passwords stay hidden there, and
  opening, showing and copying a shared item is reported as in the web app.
- [x] U2 The popup says that a copied password stays on the clipboard.

**Twenty-first pass** (the browser extension: passkeys)

- [x] V1 A passkey that could not be saved or used says why, and can be tried again. The card closed
  first, so nothing was said.
- [x] V2 With Vault locked, the site's request waits and goes on once it is unlocked. Opening Vault
  cancelled it, and the person had to start again at the site.
- [x] V3 A page that asks twice gets an answer to both; the first request was left hanging.
- [x] V4 An item's page in the popup lists its passkeys.

**UI and UX review** (from 2026-12-23): how the hosted edition looks and feels, screen by screen,
is tracked in its own file, [UI-UX-PLAN.md](UI-UX-PLAN.md), sections A to K, one pull request per
section.

### Editions — user experience per edition ([0030](../decisions/0030-editions.md))

Started 2026-11-21, after the operator chose three editions. Each stage makes one edition fit its
people.

- [x] **Stage 1, the personal edition:**
  - the `EDITION` setting, with gating enforced by the server (404 `not_in_edition`) and reported by `/api/instance`;
  - the web app and the extension shaped by it, and a server panel and setup wizard for one person;
  - `reset-two-factor` from the host, the personal install guide and runbook;
  - the installer writes the edition.
- [x] **Two workspaces** ([0031](../decisions/0031-two-workspaces.md)), for every edition:
  - *My vault* | *Admin console*, with a scope picker (the server, or each organization you run);
  - organization sections Members, Groups, Collections, Policies, Activity and Recovery & backup;
  - members get *My organizations* with no admin controls;
  - demo people for every role on the reference instance (`scripts/demo-seed.mjs`).
- [ ] **Stage 2, the business edition** ([0032](../decisions/0032-business-edition.md), with the
  Zoho Vault / 1Password Business comparison):
  - [x] 2a: one company per server; **People** replaces Members (account facts and actions for
    admins who manage accounts, *Add to company*); one invitation with a sign-up code for
    newcomers.
  - [x] 2b: permission sets (*Use only*, Viewer, Editor, Manager, and custom sets of four
    rights: items level, see and copy passwords, fill, backups).
  - [x] 2c: team password health across the collections an admin manages (score, per
    collection, items to fix, breach check), in the admin's browser.
  - [x] 2d: guests: only the collections given, never the other members or groups, cannot
    ask for more, optional end date enforced by the server.
- [x] **Stage 3, the hosted edition** ([0033](../decisions/0033-hosted-edition.md)):
  - companies are invited by the operator (*Tenants → Invite a company*) and run from their own
    Admin console;
  - personal accounts keep their vaults and direct shares;
  - a tenant admin's invitations reveal nothing about other tenants;
  - applies when `EDITION=hosted` is set. The operator's responsibilities are noted, not built.

### Phase 4 — Browser extension

Design: [0029](../decisions/0029-browser-extension.md). Built in stages.

- [x] Manifest V3, Chrome and Firefox from one codebase (`apps/extension`), built from
  `packages/core` and the crypto package.
- [x] **Points at the customer's server**: the server URL is chosen at first run, and the
  extension's host permission is that origin only.
- [x] Autofill matched by exact origin and registrable domain (Public Suffix List bundled, not
  fetched); never fills into a mismatched or cross-origin frame (top frame only for now).
- [x] Unlock with the master password (secret key, authenticator or recovery code); keys in
  session storage with the account's idle rule; the extension's own Content-Security-Policy.
- [x] Talks to the API directly; no page script is ever given the vault key. Fill on click
  and by shortcut; copy username, password and TOTP code.
- [x] Shared collections, with the signed-grant checks; "hide passwords" fills but never copies; filling is reported to the organization (stage 2).
- [x] Optional all-sites permission: inline icon, save and update on form submit, generator
  in the page; follows the account's auto-lock and generator preferences (stage 3).
- [x] Store packages: reproducible Chrome and Firefox zips, the source zip for AMO, SHA256SUMS,
  the listing and privacy policy, and a packaging workflow (stage 4). Submitting is the
  operator's step: AMO and Edge are free; the Chrome Web Store's one-time fee is the operator's
  decision ([docs/extension-stores.md](extension-stores.md)).
- [x] Passkey storage and use: Vault saves the passkeys sites offer and signs in with them, the person confirming in the page; kept encrypted in the login item ([0035](../decisions/0035-passkeys-in-the-extension.md), stage 5).

**Exit criteria:** fills and saves on the top sites in a test matrix; a phishing page on a
look-alike domain gets nothing; published to the Chrome Web Store and Firefox Add-ons.

### Phase 5 — Mobile

Android first (Kotlin), configured with the customer's server URL, using the Android autofill framework; biometric unlock with the vault
key wrapped by a hardware-backed keystore key; an encrypted offline cache. iOS when there is
a reason and a Mac to build on.

**Exit criteria:** cross-implementation crypto tests pass between Android and the web
(including the `pk1` format); autofill works in the top apps in a test matrix.

### Phase 6 — Enterprise

SSO against the customer's identity provider (OIDC first, then SAML) with trusted-device key
handling; SCIM provisioning from their directory; a CLI with secrets injection for developers;
a high-availability reference architecture (several app instances, a replicated database) and
a Helm chart; documented controls customers need for their own audits (access reviews, change
management, incident response).

## Architecture direction

```
packages/crypto   primitives, key hierarchy, identity keys      (no dependencies, ever)
packages/core     item model, search, import/export, health     (no UI)
services/api      HTTP API over one table; storage behind an interface
apps/web          the web client and admin                      (feature modules)
apps/extension    MV3 extension                                 (phase 4)
apps/site         public website, templates + content
android/          Kotlin client                                 (phase 5)
```

Data stays in one table with a partition per owner. Phase 3 adds partitions for organizations
(`ORG#<id>`) holding collections, memberships and sealed collection keys, so an organization's
data is one query, as a user's is today ([0002](../decisions/0002-storage-and-data-model.md)).

The API stays one process behind Caddy until load says otherwise. When a second client
exists, routes move under `/api/v1/` and the old paths remain until the web client has moved.

## Infrastructure: the reference instance, on $0

This section is about this project's own instance and pipeline. Customers size their own.

| Limit | Value | When it bites |
|---|---|---|
| Host | 1/8 OCPU-equivalent, 1 GB RAM (`E2.1.Micro`) | Hundreds of concurrent users, or PBKDF2-heavy endpoints under attack |
| Database | `MySQL.Free`: 50 GB, no managed backups, no HA | Data size is not the issue; recovery time and the lack of point-in-time restore are |
| Object Storage | 20 GB, 50,000 requests a month, shared by backups and releases | More frequent backups or releases than about one every few minutes |
| Availability | One host, one region, idle reclamation possible | Any customer with an uptime requirement |

The reference instance stays on the free tier; a customer's install is sized by the customer,
with guidance in the admin documentation.

## Open decisions

| Decision | Phase | Notes |
|---|---|---|
| Buy a domain | — | Deferred by the operator (2026-11-07). Removes the dynamic-DNS risk (A3); accepted until then |
| Secret key in the KDF | 1 | ✅ Decided and built, opt-in: [0027](../decisions/0027-secret-key.md) |
| Breach checks | 1 | Privacy trade-off; k-anonymity at best |
| Argon2id | 1 | Needs WebAssembly in the crypto package |
| Licence | 2 → before the first public release | Open source (AGPL, as Bitwarden), source-available, or proprietary with offline keys |
| Pricing | 2 | Per user, per server, or support contracts |
| Update channel | 2 → before the first public release | The workflow pushes to GHCR, private while the repo is. Public registry, or authenticated |
| ~~Supported databases~~ | 2 | Decided: SQLite, PostgreSQL and MySQL 8 ([0012](../decisions/0012-storage-drivers-and-migrations.md)) |
| Organization recovery | 3.5 | Not built ([0016](../decisions/0016-teams-completion.md)). Opt-in, visible to members, or not offered |
| iOS | 5 | Needs Apple hardware and an account |

## Risks

- **One operator.** Bus factor of one for code, infrastructure and keys. Mitigated by
  documentation written for someone arriving cold, and by recovery that never depends on the
  operator for a user's data.
- **Our release is every customer's trust path.** One compromised build reaches every install.
  Signing, SBOMs and reproducible builds (phase 2) are the answer; until then, `main` and the
  release pipeline are protected by 2FA on the accounts that control them.
- **Browser-delivered code (A3).** On a customer's install their own domain is the trust path;
  on the reference instance it is still DuckDNS until the domain is bought.
- **Self-hosted support load.** Every customer environment differs. A narrow supported path
  (the Compose install) and good diagnostics keep it tractable.
- **Always-free reclamation.** An idle instance can be reclaimed. The data survives in the
  database and exports; the service does not. See the runbook.
- **Cryptographic format is permanent.** Every new ciphertext format is versioned and gets a
  decision record before anything is written in it.
