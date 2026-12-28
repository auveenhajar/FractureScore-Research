# FractureScore — GitHub Pages + Supabase

Standalone port of the FractureScore Research prototype. GitHub Pages hosts the web interface; Supabase hosts authentication, PostgreSQL, private image storage and the Edge Function API. No ChatGPT hosting is required. No project credentials, research records, images or user accounts are included. Use a **new Supabase project and new repository** for this build; it is not a drop-in migration of any previous FractureScore database.

## Quick start (recommended order)

You need a GitHub account, Supabase account, and Node.js 20+ (or the Supabase CLI installed with Homebrew). On macOS, open Terminal in the extracted folder containing this README. For example, type `cd ` and drag the extracted folder into Terminal, then press Enter.

### 1. Create a GitHub repository

Create a new repository at https://github.com/new, e.g. `FractureScore-Research`. Do not initialize with a README. GitHub Pages on GitHub Free typically requires a public repository. Only application source is placed there, not research data. Upload **the contents of this folder**, not the enclosing folder itself. Use GitHub Desktop or Terminal:

```sh
git init
git add .
git commit -m "Initial standalone FractureScore research app"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/FractureScore-Research.git
git push -u origin main
```

In repository **Settings → Pages**, choose Deploy from a branch, **main**, **/docs**, Save. Your site will be at `https://YOUR_USERNAME.github.io/FractureScore-Research/`. Do not select the repository root. A configuration message is expected until Supabase is connected.

### 2. Create a new Supabase project

At https://supabase.com/dashboard create a separate project (do not select the existing production FractureScore project). Choose the institutionally approved region and save its database password securely. Project Settings / API Keys and the project's Connect dialog provide:
* Project reference (the subdomain in your project URL)
* Project URL e.g. `https://abc123.supabase.co`
* Publishable key (or legacy anon public key)

The **project's secret/service_role key and database password must never be committed to GitHub**, not even temporarily.

### 3. Install the database and deploy the backend

From the same folder in Terminal:

```sh
npx supabase@latest login
npx supabase@latest link --project-ref YOUR_PROJECT_REF
npx supabase@latest db push --remote
```

Verify the linked project reference before running db push. If your installed CLI uses the older syntax, check db push --help for --linked instead. Supply the database password only if prompted. The provided migrations create seven research tables under `fracturescore_v3`, plus one private bucket `fracturescore-radiographs-v3` (JPEG/PNG/WebP only, up to 12 MB each). It deliberately fails on a pre-existing schema/bucket rather than overwriting old project resources.

Set your own confirmed account email as administrator and the exact GitHub Pages **origin** (no repository path, no final slash):

```sh
npx supabase@latest secrets set ADMIN_EMAIL="your.email@example.com" SITE_ORIGIN="https://YOUR_USERNAME.github.io"
npx supabase@latest functions deploy fracturescore
```

The function is configured with `verify_jwt=false` because it independently calls Supabase Auth to validate each bearer token and verifies study-role permissions before every operation. Anonymous requests are rejected. Do not remove this server-side validation. The function uses Supabase-provided server environment variables; no manual service key is normally required. If the default database connection is not usable in your deployment, configure the Supabase transaction pooler URL as the server-only `FRACTURESCORE_DATABASE_URL` secret, using the Connect dialog. Do not place it in browser code.

### 4. Set up Supabase Auth

In the Supabase dashboard **Authentication → URL Configuration**:
* Site URL: `https://YOUR_USERNAME.github.io/FractureScore-Research/`
* Redirect URLs: add that exact URL with `?reviewer=1` as well as the base URL.
* Enable email/password sign-in and email confirmation. For production reviewer onboarding configure approved SMTP and test confirmation/password recovery; built-in email delivery has restrictions and rate limits.
* Create/confirm the administrator account using the same email as ADMIN_EMAIL, either through app sign-up with confirmation or the Supabase Auth dashboard's user creation flow.

Anyone can create an account if public email signup is enabled, but they cannot obtain study data without a valid invitation or administrator email. Disable unused sign-in providers. Keep invitation codes private. If you disable signup, create and confirm each reviewer account through the Auth dashboard first.

### 5. Connect the GitHub frontend

Open `docs/config.js` and replace the two placeholder strings with only the project URL and public publishable/anon key from step 2. Save, commit, push.

```sh
git add docs/config.js
git commit -m "Configure Supabase public client settings"
git push
```

Wait for GitHub Pages to rebuild. Go to the base URL and sign in with the verified admin email. The first request from that account initializes the settings. The reviewer entry point is the same page with `?reviewer=1`. Reviewers authenticate to their own accounts, then redeem a coordinator-generated one-time invitation link/code. Their progress follows the authenticated account, not a specific computer.

## Version 5 — disposable pilot clock
**On a new, empty pilot Supabase project only**, before the first admin login, set:
```sh
npx supabase@latest secrets set FRACTURESCORE_PILOT_MODE=true
npx supabase@latest functions deploy fracturescore
```
The first administrator request permanently initializes the database as pilot if this server-side setting is exactly true. Never set it in the formal project. An existing initialized study cannot change mode by switching the environment setting; mismatches fail closed. A previously initialized non-pilot project is not a pilot: use a fresh disposable project rather than editing its database. The fifth migration adds the immutable study mode (as enforced by the API) and persistent per-reviewer clock offset.

1. Sign into the **pilot admin** dashboard, add a test reviewer and obtain your own invitation code. Open the reviewer URL (`?reviewer=1`) while signed into the same administrator account and redeem the code. Allocate test cases to this reviewer and launch the pilot.
2. On the reviewer home page, open **Developer tools**. Select +1 day, +7 days, or a custom positive integer (up to 3650 cumulative days). This advances only that administrator's own test reviewer clock on the server; it persists across reloads and devices. It does not change real system time, the seven-day rule, other reviewer clocks, or the required number of unrelated completed assessments. The existing documented count-only reserve fallback still applies. Finish outstanding scoring normally; opened tasks can be resumed and are not marked complete by advancing the clock.
3. Use the full formal 168-hour AND 20-unrelated settings with the pilot clock to test the actual policy. A small library can run out of reserves, so test the count requirement and its documented fallback separately. With too few unrelated cases, time advancement alone does not fabricate unrelated assessments.
4. All pilot reviewer pages display a pilot label; CSV rows and JSON protocol identify the project as pilot, and exports are named PILOT. Simulated task opening and completion stamps, clock offset at opening and the real audit timestamp for clock changes are available. Never combine these exports with formal research. Do not put real patient radiographs into the disposable project. Pilot administration/recovery audit timestamps remain real time; this feature simulates reviewer eligibility, not all project clocks.
5. On a separate formal project, leave FRACTURESCORE_PILOT_MODE unset; the Developer tools section and endpoint are unavailable, including for the administrator. Do not copy pilot records. Formal deployment requires institutional approval and a successful live-device pilot.

The reviewer home also displays local-day progress toward the soft daily goal, including completed reserves. The browser timezone offset affects only this display, not timestamp eligibility. No cap or penalty.

## First pilot — do this before uploading research data

1. Confirm the admin dashboard loads and a second, non-invited account cannot access it.
2. Upload a small set of synthetic or institutionally approved test pairs (one AP and one lateral each). Use consistent **coded** patient IDs and timepoints; never upload identifiers or the study-code crosswalk.
3. Prepare and publish a synthetic calibration exercise in Calibration, then select the pilot settings in Study protocol BEFORE locking. The defaults are formal study defaults (15 core pairs, 10 reviewers anticipated, 3 reviewers per general pair, 200 initial paired repeat allocations, minimum 150 completed, maximum 300 allocated, 168 hours AND 20 unrelated assessments). Defaults are proposals, not evidence of guaranteed power. Prefer the server-side pilot clock above to exercise the actual seven-day minimum. Shorter settings may also be used in a separate disposable pilot, never in formal data collection.
4. Add at least two reviewers and send their invitation links privately. Confirm each signs in independently.
5. Start the pilot, allocate cases using the reviewer management panel, then test joint, AP-only, lateral-only and repeat tasks. Confirm single-view tasks cannot retrieve the other view; submitting twice must not create another score. Confirm both washout gates are normally enforced; test reserve exhaustion separately. Only the count requirement may be waived, and each waiver must be recorded with its actual count and anchor.
6. Export CSV and JSON, check every row against known pilot submissions, and test pausing/withdrawing a reviewer, previewing recovery, and approving exactly the displayed replacement assignments. Check an upload and export on the surgeons' actual devices.
7. Keep pilot data separate. The library and protocol become locked at launch by design, except for the audited quarantine and replacement mechanism. Use a fresh Supabase project for formal enrollment, configure the final approved protocol, then upload the entire formal image library, verify core selection and start. New reviewers can be added after launch. Do not simply loosen the locked protocol to accelerate formal data collection.

## Administrator workflow

* **Image library:** upload core or general pair individually, inspect previews, edit/delete unassigned pairs before launch. Core pairs are intended for all reviewers; general pairs are distributed.
* **Reviewers:** create one-time invitations, allocate cases, pause/withdraw without deleting completed records, open the Coverage page to preview recovery and sample additional repeats up to the frozen cap.
* **Study protocol:** choose and freeze the scientific rules. Obtain study-team approval before starting.
* **Overview:** monitor completed coverage, repeatability and reviewer progress.
* **Coverage:** monitor conventional score counts (zero, one, two or more distinct reviewers) and matched coverage at the protocol target (3 per general pair; 10 per core pair by default). Valid conventional scores include primary A1 and separately identified reserve/rescue A1 scores; repeats do not add reviewer coverage. Matched counts require three valid primary tasks, regardless of repeat completion. Projected counts include viable pending work; they are not completed scores.
* **Recover missing coverage:** choose the full target or two-reviewer minimum and a per-surgeon batch limit (default 12 extra pairs / 36 tasks). Preview the exact patient/timepoint and reviewer assignments, extra tasks per surgeon and unresolved pairs. Nothing is added to scoring queues before explicit approval. Approval is transactional, rejects stale/expired proposals (30 minutes), and cannot create the same assignment twice. Recovery uses fresh, active, linked reviewers not previously assigned the pair, prioritizes deficits, balances outstanding workload and presentation sequences, respects washout, and does not create repeats. Paused, withdrawn, or inactive (no task/assignment activity for 14 days with assigned cases) reviewers' unfinished assignments do not count toward projected coverage. Outstanding assignments from recent unlinked invitations may still count as projected; pause/withdraw if enrollment will not proceed. All completed data remain. Additional reviewers may be needed when no unexposed reviewer is eligible, especially in the core. Recovery proposals and approved assignments are audit-linked; reserves are separate from matched analyses.
* **Ten-surgeon planning:** 15 core × 10 + 285 general × 3 = 1,005 primary reviewer-pair pathways; 3,015 initial primary encounters plus 600 repeat encounters = 3,615 planned across ten surgeons (~362 each), before reserve/recovery work. 15/day is a recommendation, not a cap. Recruitment is rolling; no original assignments are automatically moved. Existing started protocols are preserved.
* **Data export:** CSV (task-level, including unfinished tasks) and JSON (normalized records, protocol, audit). Keep exports secure.

## Analysis and design notes

Each primary paired comparison consists of three encounters: both views together, AP alone and lateral alone. AP and lateral solo scores must be aggregated within the **same assignment and phase**, never across surgeons. Follow the prespecified balanced sequence and washout rules. Selected reviewer-pair assignments also repeat both methods, adding three encounters. The app does not itself estimate power, ICC, causal effects or outcome prediction; use a separately prespecified statistical analysis plan with crossed surgeon and patient effects, longitudinal dependence, agreement and missingness. The clinical outcome linkage must remain separate and institutionally controlled. Reserve and conventional-only rescue encounters are not matched comparisons. Quarantined versions remain in the export but must be excluded from current-image experimental analysis. Analyze waived-count and corrected assessments in prespecified sensitivity analyses. The default unrelated count excludes the entire patient, not just one patient/timepoint. A late-enrolling or replacement reviewer cannot inherit another reviewer's matched comparisons.

## Files

| Path | Purpose |
|---|---|
| docs/index.html, style.css, app.js | GitHub Pages interface |
| docs/auth.js, config.js | Supabase authentication and public configuration |
| supabase/migrations/ | PostgreSQL schema and private Storage policies |
| supabase/functions/fracturescore/ | Verified-auth API, scheduling, assignment, uploads, scoring and export |
| supabase/config.toml | Supabase CLI configuration |
| supabase/functions/.env.example | Server secret names, not real secrets |
| tests/ | PostgreSQL-backed integration tests |
| package.json, package-lock.json | Reproducible local development tests |
| .github/workflows/check.yml | Automated syntax checks and integration tests |

## Local development/test

```sh
npm ci
npm run check
npm test
```

To serve the actual static frontend locally (optional), configure the public key/URL and set `LOCAL_ORIGIN=http://localhost:8000` as an Edge Function secret; add `http://localhost:8000/` and `http://localhost:8000/?reviewer=1` to Auth redirect URLs. Run `python3 -m http.server 8000 --directory docs`. This connects to the configured Supabase project; do not use real data to test. Keep the official production origin in SITE_ORIGIN.

## Security, limitations and backups

* Actual hosted Supabase/GitHub Pages deployment, real email delivery, and mobile/browser behavior still require a pilot. The included integration tests use real PostgreSQL semantics via PGlite with simulated Auth/Storage; they include both six- and ten-reviewer allocation across 300 synthetic pairs and approval-based recovery; they are not a production security assessment.
* No former production records or ChatGPT Site data were migrated. This starts with an empty database and a new independent user pool.
* The browser re-encodes raster images to PNG to discard original file metadata; this does NOT remove burned-in identifiers or guarantee clinical de-identification. DICOM is not supported. Review image fidelity for research before launch.
* Browser access is validated by the API against confirmed accounts and assigned roles. Images are private and fetched via authenticated requests, not public URLs. Restrictive storage policy and private schema are included. This does not prevent an authorized reviewer from taking a screenshot.
* This is research software, not a medical device or clinical decision tool. Institutional IRB/privacy/security and hosting approval are essential before using actual patient-derived images or data. Even de-identified records should follow institutional policy. Do not assume GitHub Pages or a default Supabase account is approved for clinical information.
* The Pages origin is shared by repositories under one GitHub username. For a formal deployment, consider a dedicated institution-approved origin/domain; set SITE_ORIGIN and Auth redirect settings accordingly. Ensure HTTPS. Do not place data or credentials in Git commits.
* Export periodically and verify backups/restorability of database **and** Storage separately. Review your Supabase plan, quotas, backup retention and email delivery before formal recruitment. The research code-to-identity mapping stays outside the app in approved storage.
* The study's feasibility and statistical power depend on actual enrollment, completion, effect sizes, patient/event counts, and the washout schedule. No power guarantee is implied.

## Official documentation

- GitHub Pages: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site
- Supabase CLI: https://supabase.com/docs/guides/local-development/cli/getting-started
- Edge Functions: https://supabase.com/docs/guides/functions/deploy
- Auth redirect URLs: https://supabase.com/docs/guides/auth/redirect-urls
- Supabase API keys: https://supabase.com/docs/guides/api/api-keys

## Backend hardening (version 3)

The current protocol is ten anticipated surgeons, no hard daily cap, no automatic redistribution if new surgeons join. Late reviewers receive core and available ordinary cases through allocation; recovery is explicitly approved. Reviewers → Manage → Add extra coverage explicitly allows intact new general pathways beyond the coverage target, up to the same individual allocation cap, without transferring or deleting anyone else's work. Existing pathways and scores remain assigned to the original reviewer. If all general targets are already assigned, an extra reviewer may initially receive only the core, then approved recovery cases. Do not infer that enrolling an eleventh automatically gives every existing surgeon fewer tasks.

### Coordinator actions (basic admin controls)

- **Coverage → Assign conventional rescue:** select the linked active surgeon and up to 50 pairs without any valid conventional score, supply a reason, and approve. One joint encounter per pair. Rescue tasks get priority among eligible tasks. The same surgeon can be selected even if they already have an incomplete experimental pathway: explicitly consent to cancel outstanding tasks for that pair. Previously completed scores remain. An open task unrelated to the rescue resumes first; if the surgeon has seen that coded visit, washout still applies. Rescue scores count toward clinical conventional coverage, never matched experimental coverage. If a rescue is unscoreable, select another reviewer rather than invent a total.
- **Reviewers → Allocate additional repeats:** choose conventional, independent, or both. Conventional adds one encounter, independent adds two, both adds three. Counts distinguish planned/valid completed conventional, independent, and both; cap 300 per method by default. Candidates must have a completed primary pathway, valid baseline for the relevant method, and be eligible active linked reviewers. Selection balances reviewer, patient, timepoint, cohort and sequence, with randomized ties. Initial repeats are quota-limited and selected with a score-blind patient/timepoint/cohort balancing heuristic within the allocation batch, not exact quotas. The repeat order remains relative to the initial pathway when both are assigned at once; separate later top-ups append their requested method after earlier tasks. Record the actual presentation timestamps and analyze order.
- **Image library → View pair → Quarantine pair:** confirm a reason and approve. The pair is retired immediately; pending/open tasks cancelled, completed tasks and original images preserved. Old scores and images are never silently overwritten, and the reviewer cannot fetch or submit a retired task. The coverage page flags unreplaced quarantines. **Exceptions → Upload replacement:** upload both verified corrected projections, approve with reason. The new image version inherits the coded patient, timepoint and cohort. The old version stays linked; full primary pathways and any originally allocated repeat methods are recreated for non-withdrawn previous experimental reviewers (paused reviewers' new tasks wait until resumed). Other already enrolled active reviewers receive the corrected core pair. New assignments may be needed for general deficits or rescues previously assigned. Prior exposures to the same coded visit, including opened cancelled tasks, anchor washout across versions. A new version counts as a new observation, never merges scores from old and new images. If the original was incorrectly coded, do not use this narrowly scoped replacement; consult the coordinator and protocol for identity correction.
- **Exceptions → Correct a score:** use the assessment ID from exports and require a documented reviewer-reported mistake and explicit approval. Validates expected original scores so a stale request cannot overwrite a newer correction. Original and replacement scores, notes, reason and admin actor are kept in the JSON audit; original submission time is unchanged and exported corrected_at identifies adjusted records. Do not use this to adjudicate disagreement or modify scores in response to outcomes.
- **Washout fallback:** normal 168 hours AND 20 completed unrelated encounters. If no regular encounter is eligible but at least one is time-ready and count-blocked, first serve a useful never-assigned general reserve. If no useful unexposed reserve exists, permit a time-ready encounter under the elapsed-time rule alone. Log a per-task exception including actual count, target and anchor. Never waive time, never globally change the protocol. Review waivers under Exceptions and run sensitivity analysis excluding affected pathways.
- **Exports:** CSV adds rescue, pair_retired, replaces, cancelled_reason, washout_waived, washout_anchor, washout_count, corrected_at. JSON retains original data and audit, including original values for corrections. Separate active experimental observations from reserves, rescues, and retired image versions. Store chart linkage independently.

### Additional API contracts (administrator only)

| Route | Request |
|---|---|
| POST admin/rescue | {reviewer, pairs: [pair IDs], reason, approved: true, cancelUnfinished: boolean} |
| POST admin/quarantine | {id, reason, approved: true} |
| POST admin/replace-pair | multipart id, reason, ap, lat, approved=yes, deidentified=yes |
| GET admin/assessment?id=... | Completed task and its current scores (for audited correction) |
| POST admin/score-correction | {id, expectedScores, scores, note, reason, approved: true} |
| POST admin/repeat-topup | {mode: "both" / "joint" / "independent", count} |
| GET admin/exceptions | Quarantine/replacement, count waivers and score correction history |

Apply all migration files in chronological order. Versions 3–5 migrations are additive and leave old study records in place; use a fresh project for formal study and pilot separately. The same exact approval and access controls are enforced server-side. A live Supabase/GitHub deployment and real browser usability/security review remain necessary before patient-derived data.

### Six-surgeon simulations

See simulations/README.md and six_surgeon_results.json. Reproduce with Python, NumPy, SciPy:
`cd simulations && python six_surgeons.py`.
The power, precision, missingness and calendar model is synthetic and does not certify clinical outcome power or real surgeon completion. The scheduler simulation uses day resolution; the real API enforces exact elapsed milliseconds. A 6-surgeon design is not guaranteed 80% power for a 0.5-point paired mean effect.

Optional full actual-API accelerated trajectory: `FS_FULL_SCHED=1 npm test` exercises one survivor from the 300-pair study through production next/submit calls, with 50-task bursts and exact persisted washout checks.

## Version 4 — ten-surgeon baseline, OTA-oriented scheduling

The default is ten surgeons, 15 core pairs, 3 reviewers per general pair, 200 paired repeat allocations, 150 valid completion targets and 300 per-method cap. New study policy is **seed-first**. In each reviewer request:
1. Resume the existing open task if any.
2. Filter all pending dependency-ready tasks by the unchanged 168-hour AND 20 other-patient washout.
3. Serve an eligible explicitly assigned conventional rescue first.
4. Randomly select an unseen primary pathway, modestly weighting core pairs, so more washout clocks begin early.
5. If none, choose an eligible continuing primary pathway. If none, choose an eligible repeat. If none, attempt the existing reserve/count-only contingency. The seven-day clock is never waived.
6. Retain the counterbalanced fixed within-pair order and repeat allocation. No hard daily cap.

The simulation compared old weighted, strict continuation-first, seed-first, and pooled-primary prioritization. Seed-first was preferred: weekday median primary completion improved from 37 to 31 elapsed days and full workload from 52 to 50; irregular median primary completion improved from 41 to 36, full from 60 to 57. Strict continuation-first actually gives fewer complete primary comparisons at day 33 because clocks become bunched. Neither primary-first policy makes complete repeats possible before the five seven-day intervals have elapsed. Actual results will depend on participation and start date; do not promise abstract readiness. Freeze scheduler policy at launch; the new migration leaves already-started studies on the old policy and changes only draft six-reviewer baseline settings to ten. If a draft already has a different explicitly configured count, it is retained. All actual washout timestamps and policy appear in exports; no automatic interim stop, and no changing score selection based on observed results. Plan a data cut and report only observed valid comparisons.

**Simulation:** see simulations/ten_surgeon_scheduler_results.json, simulations/compare_scheduler.py and simulations/README.md. Run with NumPy and SciPy. These synthetic estimates use a day-resolution approximation, balanced random assignments, 100 single-reviewer trajectories per policy per behavior, and 33 elapsed days as an illustrative deadline horizon. They do not account for real missingness, late enrollment, holidays, chart abstraction or analysis time. A 30 weekday assessment scenario is illustrative only, never a required quota.

**Testing:** `npm test` includes real PostgreSQL-compatible allocation, exception, security, and priority tests. `FS_FULL_SCHED=1 npm test` also exercises accelerated real next/submit trajectories for individual synthetic reviewers with persisted washout checks. Actual live deployment remains untested.

## Mandatory mRUST scoring calibration (version 6)

Before launching the study, open **Calibration** in research administration. The case target defaults to 10; it can be set to 1–50 while the module is a draft. For each case:

1. Obtain institutionally authorized, de-identified AP and lateral images of a historical patient outside the entire analytical cohort. Use the same coded-patient identifier system as for formal cases (not names). The API rejects matching codes in either library, including retired formal records; matching codes cannot detect incorrectly coded or duplicate patients. The coordinator must independently verify exclusion and remove burned-in identifiers from originals and annotations.
2. Obtain consensus reference scores and rationale from the approved reference panel. Enter four scores (1–4 or N/A), a brief explanation per cortex, optional teaching notes, and optional annotated projections. Annotations are reserved for the feedback phase. The app provides no clinical images or reference interpretations.
3. Save each pair and use Preview to inspect original/annotated views and reference explanations. Edit or delete draft cases as needed. Only complete cases can be saved.
4. Confirm the approved set, then select Publish calibration. The server checks the case count, image availability and patient-code separation. Published editions are immutable. Before formal launch, Unpublish calibration creates a new numbered draft with copied cases and fresh IDs; all reviewers start again, and prior editions and responses are retained in the calibration JSON archive. The current-version CSV excludes archived responses. At formal launch, unpublishing is permanently blocked.
5. Use **Preview as Surgeon** at any time to independently score all currently prepared cases (even fewer than the publication target), then review references and acknowledge completion. Preview uses the administrator session and in-memory scores only, with no reviewer identity, database submissions, or research progress. Exiting the walkthrough or reloading discards preview progress.
6. Launch formal scoring after publication. All active linked reviewers must independently submit the entire calibration set, then review each reference case and acknowledge completion. There is no passing score and original submissions cannot be changed. Saved submissions and review acknowledgements resume across sessions/devices; unsent selections are not persisted. The published reference scores are consensus, not ground truth.

Calibration lives in four separate restricted tables and a `calibration/v1/...` prefix in the existing private image bucket. Authenticated routes enforce the publication and completion gates independently of the browser. The administrator role has access to the reference key, so a participating reviewer must not use the admin view while providing blinded assessments. The formal scheduler and all formal study coverage, daily and washout counts remain unchanged. The reviewer cannot obtain another reviewer's calibration responses; reference images with annotations are unavailable until all initial cases have been submitted. Calibration responses may be exported separately (CSV/JSON) from the Calibration page; these are not part of ColX or formal analysis exports.

Draft replacements/deletion make superseded objects inaccessible through the API, but do not automatically purge old private Storage objects. Storage lifecycle cleanup must be performed in an authorized maintenance process; never delete objects still referenced by published records.

**Migration/deployment:** Apply the new additive migration `20261228000100_calibration.sql` in the correct project before deploying the matching Edge Function and frontend. Do not deploy just the frontend or just the function. Existing formal task records are preserved; the new gate will also block existing reviewers until calibration is published and completed. Do not deploy mid-study without a protocol decision about prior uncalibrated scores. The separate pilot should use test fixtures only, not real clinical images. Validate the entire sequence in a disposable pilot on actual devices before formal release. Existing authentication/enrollment and study allocation are unchanged.

Run `npm run check` and `npm test`. The dedicated calibration integration test exercises actual Postgres migrations, publication, delayed feedback, cross-reviewer access, immutable submissions, separate exports and formal access gating using synthetic nonclinical fixtures; the existing tests seed a completed calibration fixture for formal-scheduler regression checks. These tests simulate Auth/Storage and do not certify live security or clinical content.
