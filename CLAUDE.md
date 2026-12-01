@AGENTS.md

## Orchestration contract — read first (v1.0, 2026-11-12)

This section governs every Claude Code session in this repo. It **supersedes** the "Myke applies" /
"WRITTEN, NOT APPLIED" convention in older reports and in the archived CLAUDE.md: those describe the state when
they were written, not a rule. Copies of this contract live in each Faraday repo; keep them identical.

### Systems of record
- **Linear (team `FDY`) holds the work.** One issue = one unit of work = one branch = one PR. The
  Claude Code prompt lives in the issue under a collapsible `+++ Agent notes` section. Label
  **`Agent Ready`** means the prompt is complete and every decision has a recommendation: pick it up
  without asking. No label, or open questions in the issue: work the parts that are decided and list
  the rest in the PR.
- **Notion holds context and the long-running narrative.** Read any Notion links in the issue before
  starting. Log every session in the **Faraday Run Log** database
  (https://app.notion.com/p/42aa6cf894e244438127ac80870c9905, data source
  `collection://fbfb83d3-5c48-4716-8e7e-820dd701b3ff`): create the row at start (Status `Running`),
  update it at close. Decisions Myke makes go to the **Faraday Decision Log** database.
- **The repo holds the durable rules (this file) and the evidence (`docs/`).** Per-issue findings go in
  `docs/<area>/<TICKET>-*.md`, never as new CLAUDE.md sections. Add to CLAUDE.md only a rule a future
  session must obey, in at most ~10 lines, inside the section for its area.

### Authority tiers
- **Tier 1 — just do it:** read anything (repo, Linear, Notion, read-only SQL against prod); write
  code, migrations, tests, docs; run local harnesses; open PRs; update Linear issues and Notion pages.
- **Tier 2 — do it after verification passes, then report:** apply migrations to production with the
  Supabase connector; deploy edge functions; merge your own PR once checks and harnesses are green
  (squash, into the default branch); set your Linear issue to Done.
- **Tier 3 — prepare, never execute (Myke's):** revoking `anon`/`authenticated` grants on live tables;
  lifting an audience gate; anything that emails, texts or charges a real subscriber; setting or
  rotating secrets/API keys; DNS; deleting production rows outside a migration's documented scope;
  Stripe live mode; anything the issue marks as a product decision. Put the exact command and its
  rollback in the PR's "Human actions" field and in a Linear comment.

**When to stop and ask (only these):** a Tier 3 action; a decision with no recommendation that cannot
be undone; a verification that fails after one rollback-and-retry; a required connector that errors
twice. Otherwise make the call, state it in the PR, and keep going.

### Production database protocol (Tier 2)
1. **Claim the lane.** Only one open `FDY` issue may carry the **`DB Lane`** label. If another issue
   has it, finish everything else and wait; never apply in parallel. Remove the label when done.
2. **Window:** never apply or deploy 07:00–09:00 UTC (crawl + Predicts lanes).
3. **Inventory first:** decide applied/not-applied from object existence (`to_regclass`,
   `to_regprocedure`, `information_schema`) as well as `supabase_migrations.schema_migrations`.
4. **One file per `apply_migration` call,** each only after its local harness passes; verify before the next.
5. **Verify** (this replaces "Myke checks the UI"): the file's own gate committed; role probes as
   `anon`/`authenticated` in a rolled-back transaction match the baseline except intended changes;
   service-side readers return the same rows; `estate_access_for(<owner>, 'workbench')` is still
   `usable`; advisor delta is zero or names only intended objects. Save before/after JSON under `docs/`.
6. **Failure:** roll back that one file with its header's rollback, confirm the rollback held, stop.
   Never fix forward in production.
7. Never `DROP FUNCTION` (stalls here; retire by `ALTER … RENAME` + revoke). Patch deployed function
   bodies from the deployed source with asserted `replace()`, never retyped.

### Parallel-safety rules
- Branch name: `claude/fdy-<number>-<slug>`. Never commit to another session's branch or edit files
  another open PR owns; if you must, say so in your PR and in both Linear issues.
- Migration filenames take the **current UTC timestamp when the file is created**. Before merging,
  fetch the default branch, check no other migration shares or follows your timestamp in a way that
  breaks an apply-order dependency, and rebase.
- **Default branch of this repo:** `main`. Supabase project: `ycadmmngkdhvpcsrcuaq` (shared with the
  Faraday engine repo, Mykemiller/Faraday).

### Session close-out (definition of done)
1. PR description = the repo's PR template, fully filled.
2. Linear: evidence comment, status Done (or In Review with the reason), `DB Lane` removed.
3. Notion Run Log row: Status, PR, Prod changes (UTC times), Human actions left (target: none).
4. Final message ends with a one-sentence summary.

## Always-on agents run on the agent platform (FDY-376 · AOA-00, 2026-12-01)

- Agent state lives in `public.agent_*` (Supabase). Write ONLY through the `agent_*` RPCs (`agent_enqueue`, `agent_begin_run`, `agent_record_call`, `agent_end_run`, …); every table is RLS-on, service-role only. Evidence: `docs/aoa00/`.
- A run ends one of three ways — `message`, `silent`, `ask_myke` — via `agent_end_run`. Never leave a run `running`; the 15-min lease + `agent-platform-tick` (pg_cron, every minute) reap it.
- No model name in agent code: steps resolve through `agent_model_routing` (append-only, reason required). Every Claude call is logged with `agent_record_call` (five token counts; cost computed in the DB). Fable needs an approved `fable_use` question.
- New agent = handler in `src/lib/agent-platform/handlers.ts` + routing rows + `spec_version`; it stays `enabled=false`, `L0` until Myke promotes it.
- `academy_agent_staff` is a VIEW over `agent_registry` (old table: `academy_agent_staff_legacy_20261201`). Tests: `npm run test:agent-platform`; SQL harness: `PGLITE_DIR=~/.cache/lo-pglite node scripts/aoa00/pglite-harness.mjs`.

## Editing a season whose puzzles already exist (CC-LO-POSTGEN-CONFIG-GUARD-1.0, claude/lo-postgen-guard, 2026-10-06)

Once `seasons.generated_at` is stamped, the season configuration splits in two.
Most of it is read at PLAY time (scoring, hints, team rules, visibility) and
keeps applying to the bank that is already there. A short list was read ONCE, by
the generator, and editing it now changes **nothing already written**. The guard
says so before the save, requires an acknowledgement, and marks the audit row.
No DB change, no trigger change, no auto-regeneration.

- **D1 — one list, one place.** `GENERATION_SHAPING_FIELDS` in
  `src/lib/league-office/season-config-logic.ts`: config
  `play_days_of_week`/`games_per_day`/`difficulty_curve`; slate
  `is_enabled`/`difficulty_floor`/`difficulty_ceiling`/`puzzle_count`/
  `appears_on_days`/`starts_on`/`ends_on`; and **every** `season_theme_mix` and
  `season_difficulty_mix` row (compared as a set, so PostgREST row order never
  reads as a change). A test asserts play-time fields (`max_hints_per_game`,
  `scoring_profile`, `max_teams_per_subscriber`, slate `weight`…) are NOT on it.
- **`shapingFieldsChanged(before, after)` is pure and is the ONLY definition.**
  The editor calls it to decide whether to show the checkbox; `saveConfigDraft`
  calls the same function to decide whether to refuse. Two rules keep it honest:
  a column the `after` side does not carry **at all** is "not supplied", never
  "cleared" (the editor's slate working copy has no `puzzle_count`), and
  `null`/`undefined` and `14`/`"14.00"` compare EQUAL (PostgREST numerics come
  back as strings and the writer normalizes mixes to 2dp on every save — without
  this every save after the first would report a phantom mix change).
- **D2 — persistent banner** on the Config editor whenever `generated_at` is
  set: generation date + `<n> approved, <m> already served`. Counts come from
  `bankCommitment()` in `generation-status.ts` — approved = Published+Live+
  Retired, served = Live+Retired, and the projection is the single column
  `published`. No puzzle name, clue, answer or date reaches the browser.
- **D3 — acknowledged and audited.** A shaping diff after generation needs the
  ReasonDialog's **optional `acknowledge` checkbox** (the mechanism
  CC-LO-GEN-CONFORMANCE-1.0 D4 already added — do NOT add a second one):
  "I understand existing puzzles will not change". Unacknowledged ⇒ API 409
  `{ postGenerationWarning, shapingFields }`. On success the `config.save` audit
  row carries `after.post_generation_edit = true`, `after.post_generation_fields`
  and `after.generated_at`. Non-shaping edits save exactly as before, and the
  season row is read only when the diff is non-empty — a scoring-only save costs
  no extra query.
- **D4 — Unlock copy only.** Unlocking a generated season now says config edits
  will not regenerate puzzles. The action, its API and its audit row are
  unchanged. `seasons.generated_at` was added to the `Season` type and to
  `seasonCols` in `data.ts` to carry it.
- **D5 — no auto-regeneration.** The banner, the dialog and the unlock copy all
  point at `Regenerate from date` (CC-LO-REGENERATE-FROM-DATE-1.0) as the only
  thing that replaces puzzles that already exist.
- Tests: `npm run test:season-config` (60, 11 new). Untouched and still green:
  `test:generation`, `test:gen-conformance`, `test:config-enforcement`,
  `test:regenerate`, `test:hint-rules`, `test:team-rules`, `test:season-scoring`,
  `test:theme-allocation`, `test:generation-difficulty`, `test:schedule`,
  `test:slate-enforced`, `test:generation-domain`, `test:lobby-model`,
  `test:season-resolve`.

## How many hints does a season give? (CC-DC-HINTS-FROM-CONFIG-1.0, claude/dc-hints-config, 2026-10-06)

**The hint budget and the hints on/off switch come from the season's effective
config — never a constant.** `src/lib/seasons/hint-rules.ts` is the one
server-side answer: `hintRulesFor(headers, seasonId)` reads
`v_season_effective_config` (the ONLY authority on which config version is in
force — reading `season_config` directly picks drafts and superseded rows) and
returns `{ hintsEnabled, maxHints }`. The pure half, `hintRules(row)`, is the
tested decision.

**`BANK_HINT_SLOTS = 3` is the ceiling, and it lives in
`src/lib/league-office/season-config-logic.ts`.** The generator writes three
hint tiers per puzzle, so `maxHints = min(max_hints_per_game, 3)`: a season set
to 4 has no fourth hint for anyone to reveal. Three enforcers of the same
constant — `sanitizeConfigPatch` clamps new saves to [0, 3]; `localFindings`
and `generationFindings` raise the `max_hints_exceeds_bank` ERROR on a stored
value above it; the serve path mins. Football and HOT SUMMER were both saved at
4 before the clamp (measured 2026-10-06) and surface the finding until re-saved.

**The wire.** `/api/challenge/today` adds `hintsEnabled` and `maxHints` to the
EXISTING `rules` object beside `scoring` — additive; a client that reads
neither behaves as before. `DailyChallenge.jsx` passes them to all 7 games via
`HintRulesContext`; `/challenge/hints` fetches the same route. Both spend the
same localStorage budget key, whose SHAPE
(`faraday_hints_${day}_${gameType}`, FAR-198) this pack does not touch.

**Fail soft.** No key, no season, no effective config, a transport error, an
older payload — all read as hints ON with a budget of 3, which is exactly what
every season served before this pack. A rules read that went wrong must never
silently take hints away.

**Out of scope: `hint_penalty_pct`.** That column is read by
`scoring/season-scoring.ts` and shipped in `rules.scoring`. This pack never
touches it.

Tests: `npm run test:hint-rules`, plus the clamp/finding cases in
`test:season-config`, `test:generation` and `test:config-enforcement`.

## How many teams may a player join? (CC-DC-TEAM-CAP-FROM-CONFIG-1.0, claude/dc-team-cap, 2026-10-06)

**The per-player team cap and the maximum team size come from the season's
effective config — never a constant.** `src/lib/seasons/team-rules.ts` is the
one server-side answer: `teamRulesFor(headers, seasonId)` reads
`v_season_effective_config` (the ONLY authority on which config version is in
force — reading `season_config` directly picks drafts and superseded rows) and
returns `{ maxTeamsPerPlayer: max_teams_per_subscriber ?? 5, maxTeamSize:
max_team_size ?? null }`. The decisions beside it are pure and tested:
`canJoinAnotherTeam`, `isTeamSetAllowed`, `isTeamFull`, `teamLimitMessage`.
`npm run test:team-rules` also greps `/api/teams` for a hardcoded 5.

**Fail soft.** No key, no row, a draft-only season, a transport error — all
return the historical default of 5 and no size limit. A rules read that went
wrong must never lock players out.

**Grandfathering.** Lowering a cap removes nothing. A player already above it
keeps every membership and may still save their roster (to leave a team, or to
re-confirm it unchanged); they simply may not grow — that is
`isTeamSetAllowed`, which is why the upsert checks the desired count against
`max(cap, current)` rather than the cap alone. The block is
`team_limit_reached` + `teamCap` on the wire, copy: *"This season allows N
teams — leave one to join another."*

**`team_full` (400)** is new: a join into a team already holding `max_team_size`
members this season. Members are `COUNT(DISTINCT subscriber_id)`, season-scoped,
`pending = false`, `left_at IS NULL` — `memberCountsPath` + `tallyMemberCounts`,
never a row count (CC-LO-TEAM-COUNTS-1.0).

**The number travels with the data.** `/api/teams` (both GETs and the upsert)
and `/api/account` return `teamCap` / `maxTeamSize`; `OTPGate.jsx`,
`account/page.tsx`, `DailyChallenge.jsx` and the invite landing render it with a
5 fallback. The unfiltered `/api/teams` listing carries the cap; the `?q=`
search does not, because that branch is unauthenticated and re-queried per
keystroke — every caller loads the unfiltered list first.

**`min_team_size` stays `not_enforced`, deliberately.** There is no point in the
lifecycle at which a team being too SMALL can be refused: blocking the join that
would leave a team under-sized blocks the first member of every team, and
dissolving under-sized teams at lock is a product decision nobody has made.

**DEPLOY ORDER: app first, migration after.**
`supabase/migrations/20261007030000_team_join_cap_from_config.sql` re-creates
`team_join` from the deployed body (quoted in full in its header) with the cap
read from the config and the same size check. **It is NOT applied by the PR that
adds it.** Until someone runs it, `team_join` still allows 5 for RPC callers —
i.e. the `/team-action` edge function only. Every first-party surface goes
through `/api/teams`, which already honours the config. The migration carries a
verification gate (signature, SECURITY INVOKER, `search_path`, volatility,
return type, all four EXECUTE grants, the freeze/window guards, the
`'group limit reached'` token the edge function's `DOMAIN_ERR` regex needs) and
a rollback note. Diff `pg_get_functiondef('public.team_join'::regproc)` against
the header before applying; if it has drifted, re-derive rather than apply.

## Is this setting a rule yet? (CC-LO-CONFIG-ENFORCEMENT-STATUS-1.0, claude/lo-config-enforcement, 2026-10-06)

**THE RULE: wiring a field up = flipping its `CONFIG_ENFORCEMENT` entry, IN THE
SAME PR.** `src/lib/league-office/config-enforcement.ts` classifies every column
the Season Configurator can write — the 31 in `CONFIG_FIELDS` and the 10
`season_games` columns `normalizeGameRow` writes — as `enforced` / `partial` /
`not_enforced`, each with the reader that enforces it (`by`) and one sentence
for the commissioner (`note`). `npm run test:config-enforcement` fails in BOTH
directions: an unclassified writable column, and an entry for a column the
editor cannot write. It also re-reads `normalizeGameRow` out of
`season-write.ts`, so a new slate column cannot ship unclassified. A table that
lags the code is worse than no table — if you make a field real, flip it here.

Surfaces: a "Not enforced yet" / "Partly enforced" chip next to the field in
ConfigEditor (`Field` / `Toggle` take `enforcement="<column>"`; the `note` is
the tooltip; inputs stay editable and values still save), and one line —
`notEnforcedFields` + `summarizeNotEnforced` — on the season detail page's
"effective now" panel and in both generate confirms. Fields still on their
system default are skipped, so the count is decisions someone actually made.

**D7 — season scoring is now real.** `src/lib/scoring/season-scoring.js` is
plain JS and pure, imported verbatim by `DailyChallenge.jsx` AND
`/api/score`:

```
seasonScore = round( clamp(raw,0,150) × pointsMax/150 × (1 − min(hintPenaltyPct × clamp(hints,0,3), 100)/100) )
  pointsMax      = season_games.points_override ?? 150
  hintPenaltyPct = season_config.hint_penalty_pct ?? 0
```

`/api/challenge/today` ships `rules.scoring = { [runtime_key]: { pointsMax,
hintPenaltyPct }, streakBonus }` for the CALLER's resolved season
(`resolveSeasonFor`, never a `status=eq.active` pick) so the score card can show
the right number immediately. **The client is told the rules; it is never
believed about them.** The POST to `/api/score` carries `score` (the raw 0..150
roll-up), `hintsUsed` and `scoringVersion: 2` — and no rules. The route resolves
`points_override` / `hint_penalty_pct` ITSELF via
`src/lib/scoring/season-rules-server.ts`, from the season
`fn_season_for_subscriber_row` gives for that subscriber, and writes the
recomputed score to `dc_completions` (through complete-puzzle),
`dc_daily_attempts`, `score_events` and `leaderboard_daily`.

**Which config:** `v_season_effective_config`, not `state=eq.active`. That view
is the repo's one authority on what is in force, and the two already disagree
in production — config `667c488f…` is `state='active'` with an `effective_to`
of 2026-09-05, so the raw predicate returns a version whose window closed a
month ago. The hint penalty is additionally gated on `hints_enabled`: a season
that gives no hints cannot charge for them.

**EVERY write is scaled — there is no version branch** (Myke, 2026-10-06,
overriding the original "no `scoringVersion` ⇒ unchanged" decision). A browser
on a bundle cached from before the deploy still gets its score scaled
server-side; it will briefly DISPLAY a larger number than was stored, and that
self-heals on reload. A leaderboard whose rows mean different things depending
on which bundle each player had cached is worse than a stale display.
`scoringPathFor` existed to choose between the two paths and has been deleted
rather than left as a dead abstraction. `scoringVersion` is still accepted and
echoed (it says the caller is hint-aware) and decides nothing.

`hintsUsed` stays opt-in: absent ⇒ 0 ⇒ no penalty. Never invent a penalty for a
client that did not report hints.

**The ceiling is the safety property.** `clamp(raw,0,150) × pointsMax/150` is at
most `pointsMax`, because the raw is clamped BEFORE scaling — a streak
multiplier already folded in by `calcScore`, or an invented 10⁹, both clamp to
150 — and the hint factor is in [0,1]. No client, stale or crafted, can write
above the configured per-game maximum. Tested exhaustively over
(ceiling × penalty × hints × raw).

**Nothing rescores history.** The route only ever writes the completion in front
of it; completions written before the deploy keep their stored score. There is
no backfill and there must not be one — mid-season retroactive rescoring was
explicitly ruled out.

**`hint_penalty_pct`'s default was a trap.** The column is
`numeric NOT NULL DEFAULT 25.00` and nothing read it, so seven of ten rows sat
on an un-chosen 25.00 — three of them `active`. Wiring it up would have started
charging 25% per hint on three live seasons nobody configured. Myke ruled the
unconfigured penalty is ZERO:
`supabase/migrations/20261006230000_season_config_hint_penalty_default_zero.sql`
moves the default to 0.00 and rewrites the five never-chosen rows BY ID (the two
`superseded` ones are history and are deliberately left alone). **Apply it
before the deploy that ships season scoring.** Never write `?? 0` and call it
"the answer for a season that configures nothing" — a NOT NULL column with a
default cannot tell you nobody chose.

**`streak_bonus_enabled` is `partial`, not `enforced`, and that is deliberate.**
`calcScore` folds the readiness multiplier into the raw score before the server
sees it, so there is no un-bonused number left for `/api/score` to recover: the
flag is applied by feeding `calcScore` `streak = 0` (`useScoringStreak` /
`effectiveStreak`) and a stale or hand-rolled client keeps the bonus. Marking it
`enforced` would have left the one scoring rule the server cannot hold as the
one field shown with no chip, since `enforcementChip` suppresses the chip for
enforced fields. Moving it server-side means moving the multiplier out of
`calcScore`, which touches all seven game components.

**The hint budget is keyed on the CENTRAL day, read at call time**
(`src/lib/dc-day.js`). It used to be `new Date().toISOString().slice(0,10)` —
UTC, and frozen at module load. UTC midnight is 7pm CDT, so a session at
7:01pm CT read the NEXT day's budget (reset, `hintsUsed` 0, penalty evaded) and
the next morning read that same key back and charged for the previous evening's
hints. Harmless as analytics; wrong as score math. `/api/score` and
`/api/challenge/today` both delegate their `centralDate` to the same
`chicagoDay`, so there is ONE definition. The `faraday_hints_<day>_<gameType>`
key SHAPE is unchanged. `faraday_daily_*` is still on the frozen UTC slice on
purpose — it is a local scratch, not score math.

`hintsUsed` is still client-reported — there is no server record of hints spent
(the budget lives in `localStorage`) — so a client that under-reports pays no
penalty. That is unchanged from before this pack, where the same field was
written verbatim to `dc_completions.hints_used`; it is clamped to 0..3 server-
side. Flipping `hint_penalty_pct` to `enforced` does NOT claim the hint count is
trustworthy, only that the configured penalty is applied to it.

Still `not_enforced` after this pack, deliberately: `drop_lowest_n_days`,
`team_score_method`, `team_score_top_n`, `signals_per_correct`,
`scoring_profile`, `publish_leaderboard`, `leaderboard_visibility`,
`publish_standings_at`, `hints_enabled`, `max_hints_per_game`,
`late_submission_grace_hours`, `registration_opens_on`, `min_team_size`,
`max_team_size`, `target_solve_rate_pct`, `season_games.weight`,
`season_games.sort_order`. `max_teams_per_subscriber` is `partial`: lowering it
warns, and the join path in `/api/teams` still enforces a hardcoded 5.

## Replacing an approved season from a date (CC-LO-REGENERATE-FROM-DATE-1.0, claude/lo-regenerate-from, 2026-10-06)

**MIGRATION FIRST, THEN THE APP.** `supabase/migrations/20261006214500_dc_puzzle_bank_superseded.sql`
creates `dc_puzzle_bank_superseded` and `dc_daily_theme_superseded` — `LIKE` the
live tables plus `superseded_at / superseded_reason / superseded_by / audit_id`,
RLS enabled with ZERO policies, `anon` and `authenticated` revoked BY NAME
(Supabase's default ACL grants them everything on a new public table, and these
rows carry `answer_key`). It ends in a DO block that refuses to commit unless
every property holds. Deploying the app first is harmless but useless: the
archive insert fails and `season.regenerate_from` aborts BEFORE deleting
anything.

**The feature.** Two Tier 2 actions on `/api/league-office/action`, both DRY RUN
BY DEFAULT — only a literal `dryRun: false` executes, in the dispatcher
(`dryRun: input.dryRun !== false`) and again in the action (`if (input.dryRun
!== false) return <report>`):

- `season.regenerate_from {seasonId, cutoffDate, reason, dryRun}` — archives and
  removes this season's `Published`/`Unpublished` rows from the cutoff onward
  plus its OWN theme days for the same range, then queues an ordinary full run.
- `season.restore_superseded {seasonId, fromDate, reason, dryRun}` — the undo.

**Every rule is pure and lives in `src/lib/league-office/regenerate-logic.ts`**
(`regenerationPlan`, `restorePlan`, `projectedAllocation`), tested by
`npm run test:regenerate`. The server action adds mechanics only.

**The four safety properties, and how each is enforced:**
1. *Cutoff ≥ today+2 CT.* `MIN_CUTOFF_LEAD_DAYS`; today+1 belongs to the
   midnight rotation. `hoursUntilCutoff` is measured to 00:00 America/Chicago
   with a two-pass offset so a DST Sunday is not an hour out.
2. *Nothing Live or Retired is ever touched.* A single `Live`/`Retired` row
   anywhere in `[cutoff, ends_on]` BLOCKS the whole operation — it is not
   skipped, because its presence means the range is not what the commissioner
   thinks it is. And the DELETE is issued by PRIMARY KEY against exactly the ids
   that are already in the archive, so a row that turns Live mid-operation is
   not in the list at all.
3. *Archive before delete, verified by count.* Select full rows → insert into
   the archive → **read the archive back** filtered on the operation's single
   `superseded_at` batch key → abort if `archived ≠ selected`. A 200 on the
   insert is not evidence. Themes are archived before any delete runs, so an
   abort anywhere leaves a complete archive and an untouched bank. Delete order
   is puzzles then themes (`dc_staging_theme_fk` points
   `(season_id, theme_date)` at `dc_daily_theme`); restore order is the reverse.
4. *Restore never overwrites.* `restorePlan` returns only slots that are EMPTY
   and dated ≥ `todayCT()` (a `fromDate` in the past is clamped to today), and
   the insert carries `Prefer: resolution=ignore-duplicates` — ON CONFLICT DO
   NOTHING. `merge-duplicates` would be an upsert and a test forbids it.

**`dc_daily_theme` is season-scoped on BOTH sides.** The table also holds the
shared platform corpus (`season_id IS NULL`) that every season's Phase A draws
from. Measured 2026-10-06 for Football: 114 season-scoped theme rows in
`[2026-10-10, 2027-01-31]` and 114 platform rows on the same dates. Every query
in this feature is `season_id=eq.<season>`; deleting the NULL rows would break
generation for the whole league.

**Why no `generated_at` bypass was needed.** `generationFindings` has no
`generated_at` gate — the full-run conditions are lock, in-flight run and
approved pilot, all of which a regenerating season already satisfies. And the
worker derives its pending slots from the live bank, so the emptied range is
exactly what it refills; `phase_cursor.regenerate_from` records WHY the run
exists and changes nothing about how it behaves.

**Restored rows keep their Public ID.** `dc_assign_public_id()` returns early
when `new.public_id is not null` (verified against the live function
2026-10-06), so a restored puzzle comes back under the ID already in players'
share text rather than being minted a new one.

**New rows arrive `Unpublished` and still need Approve Puzzles** — which on this
stack also shows the CC-LO-GEN-CONFORMANCE-1.0 table, so the replacement is
approved against the configuration that made it.

**Football dry run, cutoff 2026-10-10 (SELECT-only + the pure planner,
2026-10-06):** 570 Published / 0 Live / 0 Retired removable, 0 untouchable, 114
season theme days, 114 days in range (114 x 5 enabled games = 570). Projected
replacement under config `3bf84bc8-f202-4a2d-9a89-9dcc38f36711`: T-002 35.31%
(40d) - T-005 29.41% (34d) - T-007 35.28% (40d); The Brief 0/40/74, Rackl
0/0/114, Dark Fiber 0/0/114, Frequency 16/34/64, The Stack 0/40/74
(foundational/practitioner/expert). Nothing was executed.

## Configured vs generated, on the panel that approves it (CC-LO-GEN-CONFORMANCE-1.0, claude/lo-gen-conformance, 2026-10-06)

**A season is configured twice over — a theme mix and a difficulty mix, plus a
slate that bounds each game to its own band window — and until now the only
way to learn whether the bank that came out resembled the configuration that
went in was to run the SQL yourself.** `src/lib/league-office/generation-conformance.ts`
is that comparison, as ONE pure function over plain objects:
`conformance({themeMix, difficultyMix, slate, themeRows, bankRows, seasonDates})`
→ `{rows, worst}`. No React, no Next, no Supabase client, no I/O, no top-level
side effects; its only imports are `theme-allocation.js` and `difficulty.js`,
which are themselves import-free. A plain node script can call it directly, and
a test asserts that stays true.

**Six dimensions, one threshold.** `theater` and `sector` (share of days),
`difficulty` (share of bank rows) are SHARE rows: |Δ| ≤ 5 pts `ok`, ≤ 10
`warn`, > 10 `fail`, judged on the same one-decimal number that is displayed.
`difficulty_window` (bank rows outside their game's floor/ceiling),
`coverage` (enabled game × season date cells with no row) and `exclusion`
(days using an excluded theater/sector/thread) are COUNT rows: any non-zero
breach is a `fail`. Targets are not read raw — they go through
`themeQuotas()`'s normalization, so theater targets are rescaled to 100 and
sector targets to 100 *within their theater*, which is what the allocator
actually laid the calendar out against.

**The Football fixture is a real bank, and its failures are real.** Measured
2026-10-06 against `02701ead-a03e-4489-adb9-24d3c6787eec` / config
`3bf84bc8-f202-4a2d-9a89-9dcc38f36711`: theaters T-007 `fail` −16.8, T-005
`fail` +10.9, T-002 `warn` +5.9; difficulty foundational `warn` +5.8, expert
`warn` −5.9; `difficulty_window` `fail` 167 (Dark Fiber 60 · Rackl 59 · The
Brief 24 · The Stack 24 — the two expert-only games plus two foundational-below-
floor sets); `exclusion` and `coverage` `ok`. **Note for a REGENERATED bank:**
only Frequency's window admits `foundational`, so a correctly-generated bank
can reach ~2.88% foundational against a configured 14.41% and the `difficulty`
rows will read `fail`. That is the configuration contradicting itself, not the
generator misbehaving, and the thresholds must NOT be loosened to hide it.

**Read-only, and the approval is never blocked (D5).** `getGenerationStatus()`
returns `conformance` only once a run has written a row (before that every
dimension would read 100% short), from two extra reads whose projections are
four and three columns — `theme_date, theater_id, sector_code, thread_codes`
and `puzzle_type, go_live_date, difficulty`. No `puzzle_content`, no hints, no
`answer_key`, no `answer_explanation`: nothing here needs an answer to say
whether a bank matches its configuration. Both reads are PAGED (`qPaged`), because
a silently truncated PostgREST page would read as a coverage FAILURE for rows
that are sitting right there.

**The panel shows it; the Approve dialog makes you say it.** `GenerationPanel`
renders a collapsible "Configured vs generated" table (dimension · target ·
generated · Δ · status chip · note), collapsed when all `ok` and expanded when
anything is not. When `worst === 'fail'`, Approve Puzzles lists the failing
rows in the confirm dialog and `ReasonDialog`'s new optional `acknowledge` prop
requires "I understand the bank does not match the configuration" before the
button enables. Approval itself still proceeds; what changes is the record —
`approveSeasonPuzzles` RE-DERIVES conformance server-side and writes
`conformance_ack: true` plus `conformance_failures` (the `dimension:key` list)
into the existing audit row's `after` payload. A checkbox in a browser is
presentation, never enforcement.

Tests: `npm run test:gen-conformance` (19). Unchanged: `test:generation`,
`test:generation-readonly`, `test:season-config`, `test:theme-allocation`,
`test:generation-difficulty`, `test:schedule`, `test:slate-enforced`,
`test:generation-domain`.

## A puzzle's domain describes what it is about (CC-DC-GEN-DOMAIN-FIDELITY-1.0, claude/dc-domain-fidelity, 2026-10-06)

**The day's theme sector is the editorial contract for what the puzzle is
ABOUT, and a puzzle that drifts off it is flagged for the commissioner before
approval — never silently refiled and never silently shipped.** `domain` was,
and remains, `dc_daily_theme.sector_code`: measured 2026-10-06 against the live
Football season (`02701ead-a03e-4489-adb9-24d3c6787eec`), 0 of 595 bank rows
carried a `domain` differing from their day's sector, because nothing ever
chose it per puzzle. The gap was never the column — it was that nothing checked
whether the puzzle the model wrote actually belonged under it.

**The prompt states the boundary and asks for a self-report.** Both copies of
`prompts.js` (`src/lib/generation/` and `scripts/far287/lib/`, twins) now carry
the sector's NAME and its one-line scope per ITEM — `dc_daily_theme` has no
sector-definition column, so `theme_blurb`, the row's own statement of what the
day covers, is that line — and require the puzzle's PRIMARY subject to sit
inside it. Each array element gains two keys beside `difficulty`:
`domain_fit` (`"on"|"adjacent"|"off"`) and `domain_fit_reason` (≤ 120 chars,
never answer content).

**The self-report is ADVISORY and can never cost a slot.** `puzzle-schema`'s
`normalizeDomainFit()` reads a missing, misspelled, junk or nested value as
`"unknown"`; `validateContent()` is untouched and still ignores extra keys. A
model that forgets to self-report loses nothing — the slot is the expensive
thing, the self-report is the cheap one.

**`deriveValidation()` is the one writer of the verdict**, called by both the
worker and the FAR-287 CLI. `on` / `adjacent` / `unknown` ⇒ `validation_status
= 'passed'` and no note, exactly as before. `off` ⇒ `'review'` plus ONE entry,
`{ key: "domain_fit_off", reason }`. The reason is clamped to 120 characters
and WITHHELD outright if it repeats the answer key or any distinctive token of
it — `validation_errors` carries structural notes and never puzzle content,
which is the same property CC-DC-GEN-FAILURE-VISIBILITY-1.0 relies on.
`validation_status` has no CHECK (verified 2026-10-06), so `'review'` is a
legal new value; existing rows are NOT backfilled and serving is unchanged.

**The commissioner is told, not blocked.** `getGenerationStatus()` returns
`offDomain: {date, game, reason}[]` from `offDomainFlags()`, derived from the
SAME draft query that already produced the approve count — projected to exactly
four columns (`go_live_date, puzzle_type, validation_status,
validation_errors`), so there is no puzzle content in the payload to leak. The
panel renders an amber "N puzzles flagged off-domain" banner with the list, and
the Approve dialog repeats the count. Approve stays enabled: a season may ship
off-domain puzzles knowingly, it may not ship them unknowingly.

**Batch sizing is unmoved.** The two keys add a fixed ≈40 output tokens per
puzzle. Against CC-DC-GEN-BATCH-HARDENING-1.0's worst case (The Brief, ~662
tokens/puzzle, started at 5) that is 3,310 → 3,510 of a 16,000 cap — 20.7% →
21.9%. No `TYPE_BATCH_SIZE` entry changed.

**Editorial follow-up, out of scope here:** D22 *Industry Media & Analyst
Coverage* is the joint most-used Football sector (14 of 119 days, 11.8%, tied
with D1 *Chips & Density*, measured 2026-10-06). Whether a sector that is
coverage ABOUT the buildout should be a playable puzzle sector at all is a
commissioner's call, not a generator fix.

Tests: `npm run test:generation-domain` (new, 26) — prompt twin equality,
tolerance of a missing/junk/nested self-report, the reason clamp, the
answer-leak withholding, `deriveValidation` across on/adjacent/off/unknown, the
panel's read side, and source guards that neither insert path hardcodes
`validation_status: "passed"` and that the draft projection names no content
column. `test:generation` and the rest of the generation suite are unchanged
and still green.

## One calendar decides which games play on which dates (CC-DC-GEN-SCHEDULE-FIELDS-1.0, claude/dc-schedule-fields, 2026-10-06)

**`src/lib/seasons/schedule.ts` is THE definition of "which games play on which
dates", and validation, generation and serving all read it.** Four columns
described the season calendar and were read by nothing:
`season_config.play_days_of_week`, `season_config.games_per_day`,
`season_games.appears_on_days` and `season_games.starts_on/.ends_on`. Targets
were `dayCount × enabled games`, the worker built its slot list as the full
`dates × types` product, and `/api/challenge/today` applied only the slate — so
a Mon–Fri season generated and served Saturdays and a Monday-only game ran
seven days a week. A commissioner could set all four fields and change nothing.

**The rule.** A game plays on a date iff the date is inside both
`[season.starts_on, season.ends_on]` and `[game.starts_on ?? -∞, game.ends_on ??
+∞]`, its ISO weekday (1=Mon…7=Sun, computed from the plain `YYYY-MM-DD` at UTC
noon — these are already CT serve days) is in
`normalizeDayMask(config.play_days_of_week)`, and — when the game names any
`appears_on_days` — in that mask too. `appears_on_days` null/empty means every
play day; `play_days_of_week: []` means NEVER (an empty mask is an instruction,
a null one is an unset field). `appears_on_days` can only NARROW the season's
play days, never re-open one.

**`games_per_day` is a VALIDATION rule, never a selector.** More games
scheduled on a day than the cap allows is the blocking finding
`games_per_day_below_scheduled`, naming the first dates. Nothing anywhere picks
a game to drop: a season silently serving four of five configured games would
be invisible from every surface. A new `game_never_scheduled` WARNING names an
enabled game the calendar never reaches.

**Serving.** `/api/challenge/today` applies `narrowToScheduled()` to the result
of `filterToSlate()`, keeping every D4 fail-safe — with one deliberate
exception: a narrowing to **zero** games is HONOURED, because "a Saturday in a
Mon–Fri season" is a correct answer of no puzzles. The lobby renders it as
`no_puzzles` (CC-DC-LOBBY-EMPTY-STATE-1.0), never as mocks. A non-empty
schedule that matches nothing live still falls back, as the slate filter does.
`resolveSeasonSchedule()` returns null — no narrowing — when there is no active
config, when the date is outside the season window (that is
CC-DC-SEASON-GOLIVE-1.0's business), or when nothing WOULD be narrowed, which
is every production season but one.

**`season_games.weight` stays unenforced.** It has no defined meaning anywhere
— every live row is 1.000 — and inventing one (a sampling probability? a
scoring multiplier?) would be a product decision, not a schedule fix.

**Themes still cover every season date.** `dc_daily_theme` is keyed by date,
not by game; a non-play day gets a theme row no puzzle uses, which keeps the
worker's inserts in agreement with the theme quotas the checklist validates
against (`dayCount`).

Tests: `npm run test:schedule` (new, 27), plus `test:slate-enforced` (24) and
`test:generation` (48) extended additively — nothing deleted. The zero-game day
is asserted end to end: `narrowToScheduled()` → `lobbyModel()` → `no_puzzles`,
with a full fixture map supplied and `isProd` true.

## Each game is generated inside its own difficulty window (CC-DC-GEN-DIFFICULTY-PERGAME-1.0, claude/gen-difficulty-pergame, 2026-10-06)

**`season_games.difficulty_floor` / `.difficulty_ceiling` and the per-game rows
of `season_difficulty_mix` are AUTHORITATIVE for that game's mix, and the
commissioner sees what they do to the season before generating.** Both were
configured and read by nothing. The Football slate (config
`3bf84bc8-f202-4a2d-9a89-9dcc38f36711`) pins Rackl and Dark Fiber
expert–expert and The Brief and The Stack practitioner–expert, and the season
banked **167 rows below their own game's floor** anyway — Dark Fiber 60, Rackl
59, The Brief 24, The Stack 24 (measured 2026-10-06 15:38 CT). The worker
SELECTed `season_games` as `game_id,is_enabled` only, and filtered every
`applies_to_game_id` mix row out before allocating.

`effectiveTypeMix({ seasonMix, perGameRows, floor, ceiling })` in
**`src/lib/generation/difficulty.js`** (CLI twin
`scripts/far287/lib/difficulty.mjs`) is the one place that resolves this. Pure.
It starts from the game's OWN mix rows when any of them names a band we know,
else the season mix; **drops** every band outside `[floor, ceiling]` (canonical
order `foundational < practitioner < expert`; a null, absent or unrecognised
bound is OPEN on that side, so a stale enum cannot stop a season); and
renormalizes what is left with `normalizeTo100`'s exact semantics — scale,
round to 2dp, residual onto the largest share. Clipping never clamps onto the
nearest in-window band, which would invent a mix nobody configured. A floor
DEEPER than the ceiling returns **null**: there is nothing to generate and
guessing would be worse than stopping.

The worker now loads `difficulty_floor,difficulty_ceiling` with the slate,
keyes the per-game override rows by `runtime_key` through `game_catalog`, and
passes the result to `planDifficulty` through the `perTypeMix` seam
CC-DC-GEN-DIFFICULTY-ALLOCATION-1.0 D5 reserved — so the largest-remainder
totals and the curve placement are untouched. Rackl is now 100% expert over
119 days; The Brief is 0 / 34.84 / 65.16 → 0 / 42 / 78 puzzles. A null window
fails the run short with `difficulty_window_empty: <type>`.

League Office (`generation-logic.ts`): a null window is the blocking error
**`difficulty_window_empty`**, named per game. `realizedDifficultyMix(input)`
weights each enabled game's effective mix by its scheduled days and, when any
band moves more than **`DIFFICULTY_SHIFT_WARN_PTS` = 5 points**, warns
**`difficulty_mix_shifted_by_game_rules`** — on Football, *"Per-game floors
shift the season mix from 14/30/56 to 3/20/77"* (realized 2.88 / 19.90 /
77.22; expert is 21.4 points off its configured 55.77). `generation-status.ts`
SELECTs the two columns so the checklist can say it. ConfigEditor's slate table
gains a read-only **Effective mix** cell per game (`— / 35 / 65`; a dropped
band is an em dash, not a 0), computed client-side with the same helper via the
`season-config-logic.ts` re-export, so the preview cannot drift from the run.
No new inputs.

Tests: `npm run test:generation-difficulty` (60) pins the helper, the twin and
the perTypeMix integration; `npm run test:generation` (35) pins the Football
shift and the empty window. CC-DC-GEN-DIFFICULTY-CANON-1.0 and
CC-DC-GEN-DIFFICULTY-ALLOCATION-1.0 are untouched. **Existing staging rows were
not modified** — the 167 floor violations are remediated by the separate
regenerate-from-date issue, not here.

## Generated difficulty matches the mix and follows the curve (CC-DC-GEN-DIFFICULTY-ALLOCATION-1.0, claude/gen-difficulty-allocation, 2026-10-06)

**The season difficulty mix is apportioned in WHOLE PUZZLES per game, and
`difficulty_curve` decides which dates carry the deeper bands.** The worker used
to draw each slot's band from a ten-slot bag (`difficultyFor(mix, idx * 7 +
types.indexOf(type))`), which could only quantize a mix to tenths and read
`difficulty_curve` not at all. Football asks for 14.41 / 29.82 / 55.77 over 119
days × 5 games; the bag gave it 10/30/60 per ten slots and the bank landed
**120 foundational / 178 practitioner / 297 expert** where the mix wanted
**85 / 180 / 330** (measured 2026-10-06), and its configured `ramp` produced a
flat period-10 sawtooth.

`planDifficulty({ dates, types, mix, curve, seed, perTypeMix })` in
**`src/lib/generation/difficulty.js`** is the only thing that decides this now.
It is pure, seeded on the season id, and returns `Map<"type|date", band>`. Per
TYPE the normalized mix becomes whole counts over that type's date count by
**largest remainder**, so every game lands within ±1 puzzle of the mix and the
counts sum exactly to the date count — Football is now 17 / 36 / 66 per game,
85 / 180 / 330 for the season. **The curve moves dates, never totals:** `flat`
is a seeded even interleave (phase-shifted per type so two games do not stack
their expert days; no run of more than 3 identical bands on the Football
fixture), `ramp` and `wave` rank-match the bands in ascending depth to
`curvePoints(curve, dates.length)`, and `custom` places as flat because no
custom shape is stored anywhere — the League Office warns
`difficulty_curve_custom_unsupported` rather than letting the sparkline imply
otherwise.

`curvePoints` and `DIFFICULTY_CURVES` **moved out of `season-config-logic.ts`**
into `difficulty.js` and are re-exported from their old home, so the editor's
sparkline and the generator read one function; `curvePoints` now returns exactly
`n` points (the preview-era 2..200 clamp would have truncated a long season).
The worker computes the plan **once per slice over the FULL season date list and
every enabled type** and each slot looks itself up, so band counts are a property
of the season rather than of whichever slice ran. `difficultyFor` stays exported
for `scripts/far287/generate-puzzles.mjs`; the CLI twin
`scripts/far287/lib/difficulty.mjs` mirrors the allocator and
`npm run test:generation-difficulty` pins the two copies to identical output.
**Out of scope (follow-up):** per-game mix rows (`applies_to_game_id`) and
per-game `difficulty_floor`/`difficulty_ceiling` — `perTypeMix` is the seam they
plug into. CC-DC-GEN-DIFFICULTY-CANON-1.0 is untouched: canonical bands only,
model self-report still audit-only in `difficulty_raw`. Existing staging rows
were not modified.

## The theme calendar obeys the mix, not the corpus dates (CC-DC-GEN-THEME-ALLOCATION-1.0, claude/gen-theme-allocation, 2026-10-06)

**`target_pct` is AUTHORITATIVE for which theme each season day carries, and
`src/lib/generation/theme-allocation.js` is the only module that decides it.**
Phase A of the worker used to build the calendar out of the CORPUS's own dates:
it matched the corpus row whose `theme_date` equalled the season date,
substituted the nearest-dated non-excluded row otherwise, and never read
`target_pct` at all — it did not even SELECT the column. So Football's configured
mix (T-002 35.31 / T-005 29.41 / T-007 35.28, T-001/003/004/006 excluded) was
decorative, and because only 45 of the 500 corpus rows are T-007, a 35% emphasis
could not have been met by date-matching however the exclusions fell. The same
fallback made the calendar a function of the corpus WINDOW: a season date past
2027-12-13 drew the tail rows repeatedly and then threw `no corpus theme row
available for <date>`.

`allocateThemeCalendar({ dates, corpusRows, mixRows, seed })` is pure — no I/O,
no clock, seeded on the season id — and returns one `{date, sourceId}` per season
date. Included Theater-level rows (sector and thread null, not excluded) are
normalized to 100 and converted to whole days by **largest remainder** over
`dates.length`; a Theater that also carries included Sector-level rows splits its
own quota the same way, otherwise its sectors are free. Exclusions apply on all
three axes exactly as the old `passes` did. **Corpus row date is read by
nothing**: inside a quota, sectors rotate least-used-first, unused rows are
preferred, and an exhausted pool reuses least-recently-used — which is what
removes the corpus-window gap and the 2027-12-13 failure. Spread is a
deterministic interleave: no Theater runs more than 2 consecutive days and no
sector repeats back to back whenever the quotas admit it (a Theater holding more
than two thirds of the season cannot be spread that way by any arrangement, and
the allocator takes the unavoidable run rather than failing).

**An included Theater or Sector with zero eligible corpus rows is an ERROR, never
a silent redistribution onto its neighbours.** The League Office checklist blocks
it as `theme_quota_unfillable` (condition 7, fed by `corpusThemeCounts` — a
`theater_id, sector_code, count(*)` projection assembled in
`generation-status.ts`; that pre-flight cannot see thread exclusions, so it is
conservative and the worker is the authority), and the worker fails the run with
`theme:unfillable:<theater>`. Phase A computes the plan over the WHOLE season so
the quotas are season-wide but inserts only dates that have no row yet: the
`dc_daily_theme` row shape is unchanged, resume stays correct, and no existing
theme row is ever modified or deleted. `normalizeTo100` is mirrored from
`season-config-logic.ts` and `npm run test:theme-allocation` pins the mirror
alongside the Football fixture (119 days ⇒ T-002 42 · T-005 35 · T-007 42).

## An empty lobby says it is empty (CC-DC-LOBBY-EMPTY-STATE-1.0, claude/lobby-empty-state, 2026-10-05)

**In production the Daily Challenge lobby NEVER substitutes `MOCK_PUZZLES` for a
missing puzzle — not on a failed fetch, not on a missing season, not for one
absent game.** Football Season sat at `upcoming` with 595 `Published` and 0
`Live` rows, so `/api/challenge/today` returned
`{"puzzles":{},…,"season":null}` while the lobby rendered a full, playable
seven-game suite of FIXTURES on top of it — a day-long outage that was invisible
precisely because the fake lobby looked healthy (FDY-43/46 B4). The whole
decision is now one pure function, `lobbyModel()` in **`src/lib/lobby-model.ts`**
(`loading | error | no_season | no_puzzles | live`), pinned by
`npm run test:lobby-model`; `DailyChallenge.jsx` computes it once and branches on
`mode`, header menus and the in-game switcher take its `servedKeys` so neither
can route into a game with no puzzle, and the "n/N puzzles today" denominator is
its `servedCount`, never a hardcoded 7. Outside production the fixture fallback
survives for developer convenience, labelled `MOCK` on every tile;
`/api/challenge/today` also ships `nextSeason: {name, starts_on} | null`
(`src/lib/seasons/next-season.ts` — earliest platform-scoped `upcoming` season
after `todayCT()`) so the empty card can say when the next one starts.

## A season that starts today serves today (CC-DC-SEASON-GOLIVE-1.0, claude/season-golive, 2026-10-05)

**One module owns "make today correct": `src/lib/seasons/golive.ts`.** Before it,
`upcoming → active` was written only by the nightly `fn_leaderboard_rollover()`
and `Published → Live` only by `/api/cron/rotate` behind a CT-midnight guard, so
the Football Season created at 12:43 UTC on its own start date served nothing all
day and the 595 rows approved at 21:43 for that date never went Live.
`goLiveToday()` now runs activate → rotate (through the `@/lib/puzzle-bank`
facade, never `fn_dc_rotate_live_set` directly) → re-sync `dc_daily_page_content`
on demand, and is called from `createSeason`, `updateSeason` (window moved, no
explicit status, not a close), `approveSeasonPuzzles` (dates include today), and
the hourly backstop `/api/cron/season-golive` at `:15`.

**It is promote-only and never throws.** `activateDueSeasons` filters
`status=eq.upcoming` within the window and writes only `status: active` —
closing stays with `fn_leaderboard_rollover()`, which also archives the
leaderboard. Every failure comes back in `GoLiveResult.skipped` under the
`[season-golive]` log prefix, because each caller is a side effect of some other
write that already succeeded; it is idempotent, so a second run activates
nothing, promotes nothing and leaves today's day-content row alone. Put any new
"is this season serving today?" rule in that module, not at a call site, and
keep the 05:00/06:00 UTC rotate + sync crons as they are.

## One slice per run; a taken slot is a skip (CC-DC-GEN-LEASE-AUTOADVANCE-1.0, claude/gen-lease-autoadvance, 2026-10-05)

**The generator was competing with itself.** Every entry point —
`/api/cron/generation-worker` (every 10 min), the League Office "Advance now"
button, and the kick fired on run creation — claimed "the oldest in-flight run"
with nothing but `completed_at is null and superseded_at is null`. Two slices
could therefore be inside the SAME run at once, each with its own `occupied`
snapshot taken once at slice start, both generating the same
`(season_id, puzzle_type, go_live_date)` slot. The loser's insert died on
`unique dc_staging_season_type_date_uniq` (SQLSTATE **23505**) and the worker
scored it as a FAILURE. That was **84% of the failures in the 2026-10 full run**,
plus the Anthropic spend for every duplicate.

- **D1 — a slice LEASES the run; no schema change.** The flag lives in the
  existing `phase_cursor` jsonb as **`slice_active`**, set by the claim and
  cleared by the release. A run is claimable when `slice_active` is not exactly
  `true`, **or** its heartbeat is older than **`STALE_LEASE_MS = 180_000`** (the
  worker heartbeats after every batch, so a silent lease is a dead slice — a
  function killed at Vercel's 300s wall is reclaimed on the next cron firing).
  Rules live in **`src/lib/generation/lease.js`**; `withLease()` takes its claim,
  work and release as injected effects, which is why "released on a normal exit
  AND on a thrown exit" is a unit test rather than a code review.
- **The claim is a compare-and-swap on `last_heartbeat_at`.** The claiming PATCH
  is filtered on the EXACT heartbeat value the claimer read (`eq.<value>`, or
  `is.null` for a never-heartbeated run), so of two slices that read the same row
  only one can write; the loser gets 0 rows back. **Plain PostgREST filters
  only** — deliberately no jsonb-path predicate, whose syntax could 400 a live
  production slice. The residual read→write gap is absorbed by D2.
- **A held lease is `{ idle: true, note: "lease held" }`, never an error.** The
  cron must treat "someone else is working" as the normal case.
- **Release is in a `finally`**, so a thrown slice frees the run for the next
  firing instead of parking it for 180s. A release that itself fails is logged
  and **never masks the slice's own result or exception**. Every `checkpoint()`
  re-stamps `slice_active: true` and records what it wrote, so the release flips
  the flag without rolling back the slice's progress.
- **D2 — 23505 on `dc_staging_season_type_date_uniq` is a BENIGN SKIP.** The slot
  is filled, which is the outcome the slice wanted: it increments
  `skippedExisting`, does **not** touch `failed_count`, and is **not** recorded
  in `phase_cursor.failures`. **Any other 23505** (a different unique index) is
  still a failure.
- **A duplicate counts as PROGRESS.** `pendingAfter` subtracts it and the
  zero-progress clause requires `duplicateSkips === 0`, so **a slice whose every
  slot was already filled finishes the run `complete` instead of `failed_short`**
  — the bug that let a finished bank be reported as dead. The zero-progress
  THRESHOLD itself is unchanged (one full sweep, 0 written, ≥1 failure). Rules in
  **`src/lib/generation/slots.js`** (`isBenignSlotConflict`, `sliceOutcome`).
- **D3 — "Continue until done" replaces "Advance now."** The panel drives worker
  slices **sequentially** (each POST awaited in full, then the run re-read; never
  two slices in flight) and stops on the first of: the run's status leaves
  `generating`/`queued`; **3** consecutive slices with no increase in
  `written_count`; **60** slices; Stop pressed; a POST failed. Stop is honoured
  BETWEEN slices so the one in flight still checkpoints. A slice that reports
  `idle` (the cron holds the lease) backs off 4s and is not an error. Loop rules
  in **`src/lib/generation/advance.js`** (`advanceUntilDone`, `advanceDecision`,
  `trackProgress`) — the panel only supplies the effects.
- **The loop is a convenience, never the mechanism.** Closing the tab reverts the
  run to the ten-minute cron; nothing needs the browser back. "Advance one slice"
  keeps the old single-shot behaviour reachable.
- **No migration, no new column, no run restart.** Shipping this under a run that
  is mid-flight is safe: slices are stateless and resume from the DB, and a run
  whose `phase_cursor` has no `slice_active` is simply claimable.
- Tests: `npm run test:generation-lease`
  (`src/lib/generation/lease-autoadvance.test.mjs`, 39 tests — no network, no DB,
  no clock).

## Generation writes CANONICAL difficulty bands (CC-DC-GEN-DIFFICULTY-CANON-1.0, claude/gen-difficulty-canon, 2026-10-05)

**`dc_puzzle_bank_staging.difficulty` accepts exactly three values.** The column carries

```
CHECK dc_puzzle_bank_staging_difficulty_canon
  (difficulty IS NULL OR difficulty IN ('foundational','practitioner','expert'))
```

and the generator used to write the legacy strings `easy`/`medium`/`hard`. Every
insert was therefore rejected by Postgres, so a League Office run finished with
**0 rows written** and no obvious cause in the UI — pilot run
`0118d976-ca9a-4f8f-b3c3-f1c9f1ae347a` failed 5/5 with
`violates check constraint "dc_puzzle_bank_staging_difficulty_canon"`.

- **The canonical list lives in ONE place: `src/lib/generation/difficulty.js`** —
  `CANONICAL_BANDS`, `LEGACY_ALIASES` (mirrors `puzzle_difficulty_alias`),
  `canonicalDifficulty()`, `difficultyFor()` and `resolveRowDifficulty()`. The CLI
  resolves modules only inside `scripts/far287`, so it carries the twin
  `scripts/far287/lib/difficulty.mjs` — exactly as `prompts` and `puzzle-schema`
  are already twinned. `src/lib/generation/difficulty.test.mjs` fails the suite if
  the two copies ever disagree on output.
- **D1 — the season-assigned band wins.** `difficulty` is derived from
  `season_difficulty_mix` via `difficultyFor(mix, slot)`, which always returns a
  canonical band: mix rows are canonicalized, unrecognisable rows are dropped, and
  an empty/all-junk mix falls back to foundational 40 / practitioner 40 / expert 20.
  **The model's self-reported difficulty is never written to `difficulty`.**
- **D2 — the model's self-report is audit-only**, stored verbatim in
  `difficulty_raw` (text, nullable). Nothing reported → `NULL`, never `''`.
- **The prompts ask for the canonical vocabulary** (`"difficulty":
  "foundational|practitioner|expert"`) and define the three bands from
  `puzzle_difficulty_band`: foundational = entry-level, general data-center
  literacy; practitioner = working-professional, day-to-day domain familiarity;
  expert = specialist, deep subject-matter depth. A standing test asserts the
  substring `easy|medium|hard` appears in neither prompt file.
- **No trigger, no relaxed CHECK.** The strict constraint is what caught this;
  softening it would have turned a loud failure into silently mislabelled puzzles.
- **If you add a band**, change `puzzle_difficulty_band`, the CHECK, and
  `CANONICAL_BANDS` together — nowhere else hard-codes the list.

## A failed run must say WHY (CC-DC-GEN-FAILURE-VISIBILITY-1.0, claude/gen-failure-visibility, 2026-10-05)

**A generation run that writes 0 rows has to be diagnosable from the panel and
from the logs — without ever storing or showing answer content.** The difficulty
CHECK bug above took far too long to find because the evidence was destroyed on
the way out: `sb()` truncated the PostgREST body at 200 chars and the per-item
handler sliced that string *again*, so the SQLSTATE (`23514`) and the constraint
name were cut off; the run row carried an `error` string only on `failed_short`;
and League Office rendered written/failed counts and nothing else.

- **Reason naming lives in ONE place: `src/lib/generation/failure-reasons.js`** —
  `parsePostgrestError()`, `failureKey()`, `mergeFailures()`,
  `restErrorMessage()`, `lastFailureEntry()`, `topFailure()`, `clampMessage()`,
  `failuresFrom()`, `lastFailureFrom()`. Pure, no I/O, shared by the worker, the
  server-side status assembler and the client panel.
  Tests: `npm run test:generation-failures`.
- **Keys are short and stable** so counts sum across worker slices and compare
  between runs: `db:<sqlstate>:<constraint|->`, `model:<httpStatus|error>`,
  `schema`, `hints`, `copy`, `subject-repeat`, `no-content`, `skip:no-spec`.
  A 23514 on this table reads `db:23514:dc_puzzle_bank_staging_difficulty_canon`
  — the key alone names the bug.
- **`sb()` throws `SupabaseRestError`**, whose `message` is
  `Supabase <METHOD> <table> <status> <code> <message>` (≤500 chars) and which
  carries `status`/`code`/`hint`/`constraint` for keying. Nothing truncates it a
  second time.
- **Every checkpoint writes the reasons.** `phase_cursor.failures` is
  `mergeFailures(what the DB had when this slice claimed the run, what this
  slice has seen)` — so a resumed run accumulates and a repeated checkpoint is
  idempotent — plus `phase_cursor.last_failure = { key, message (≤300), at }`.
- **PostgREST's `details` is never read, stored or rendered.** On a constraint
  violation Postgres puts the whole offending row in `details` ("Failing row
  contains (…)"), which for `dc_puzzle_bank_staging` means the puzzle content,
  the hints and the answer key. `code` + `message` + the constraint NAME
  diagnose the fault; `details` adds nothing but an answer leak.
  `clampMessage()` scrubs it (including from a truncated body) on every path,
  and the test asserts a planted answer string appears in no returned value.
- **`generation-status.ts` drops `phase_cursor`** and exposes three whitelisted
  projections per run (`failures`, `lastFailure`, `error`) as `GenRunView`. A
  jsonb blob passed through wholesale is how a future field gets rendered by
  accident.
- **The panel shows one line** under a run with failures:
  `Top failure: <key> ×<n> — <message> · +N other reasons`, plus the existing
  `failed_short` summary. Counters, run-status semantics, batch logic and
  prompts are untouched.
- **If you add a failure path**, give it a key in `failureKey()` and route it
  through `fail()`/`noteFailure()` — do not `console.error` a bare string, and
  never put model output or row data in the message. The per-item messages the
  worker persists are structural (`"Rackl g0: label"`, `"hints: must be
  distinct"`, `"count phrase"`); `puzzle-schema.js` never echoes content values
  into them, which is what makes them safe to render.

## FULL runs survive truncation and the function limit (CC-DC-GEN-BATCH-HARDENING-1.0, claude/gen-batch-hardening, 2026-10-05)

**The worker asked for 8–12 puzzles in a call capped at `max_tokens: 4096` and
then ignored `stop_reason`.** When the answer hit the cap the JSON ended
mid-object, `parseArray()` salvaged what it could, and every slot past that point
was recorded as `no-content` — a structural, perfectly repeatable failure that
looked like the model declining to answer. The offline sizing (chars/4 off the
`prompts.js` exemplars, ×1.6 for hints + explanation + the JSON wrapper) says
**The Brief costs ~662 output tokens/puzzle, so the OLD minimum batch of 8 could
not fit 4096 no matter what the model did**; Circuit at 8 (~3.1k) was one verbose
explanation from the same cliff.

- **Sizing, splitting and the budget guard live in ONE pure module:
  `src/lib/generation/batching.js`** — `TYPE_BATCH_SIZE`, `startingBatchSize()`,
  `genMaxTokens()`, `createBudget()`, `runBatchWithSplit()`. No I/O, no imports,
  no clock of its own; the model call is injected. Unlike `difficulty` and
  `puzzle-schema` it is **shared, not twinned** — `scripts/far287` imports it
  directly, because it imports nothing itself.
  Tests: `npm run test:generation-batching`.
- **`max_tokens` is 16000** (`DC_GEN_MAX_TOKENS` overrides; a value < 1024 is
  ignored as a typo). `callModel()` returns `{ text, stopReason, ms }` — the old
  `Promise<string>` is what threw away the only truncation signal there is.
- **Per-type STARTING batch size:** The Brief 5, Circuit/Frequency/Rackl 8,
  Signal Drop/The Stack/Dark Fiber 10, default 8 for a new catalog game. The
  worker's `batchSize` (8–12) is an **upper bound only** — it clamps 10 down to
  8, it never lifts The Brief's 5 up. Every one of these sits under 70% of the
  16k cap on the estimate (worst: The Brief at ~21%).
- **A truncated result is never partially trusted.** On
  `stop_reason === "max_tokens"` the result is kept only when the count of
  complete parsed objects **equals** the count asked for. Anything less is
  discarded whole and the slice is **split in half and retried immediately**,
  recursively, down to size 1. A size-1 call that still truncates is a real
  failure with reason key `truncated`. A salvaged prefix would silently write an
  unknown subset — that is the trap, not the fix.
- **Fewer objects WITHOUT truncation is not a split.** `stop_reason end_turn`
  with 6 of 8 elements is the model answering short; it stays on the existing
  `no-content` path. A thrown call is a whole-sub-slice `model:<status>` failure
  and does not split — a transport error says nothing about output length.
- **No model call is STARTED that cannot finish.** The guard requires
  `elapsed + EMA(batch duration) <= budgetMs` (alpha 0.5, seeded pessimistically
  at 60s) **before every call, including each split retry**. The old code
  checked `elapsed > budgetMs` once per batch, so a batch begun at 249s on a
  250s budget ran into Vercel's 300s wall and lost its work uncheckpointed.
  Slots refused by the guard are **unattempted, not failed** — they stay pending
  and the next invocation resumes them, and `sweptAll` is false so the
  zero-progress rule does not misfire.
- **Both worker routes spend 230s of their 300s `maxDuration`** (down from
  250s): `/api/cron/generation-worker`, `/api/lo/generation/worker`.
- **Every split and every refusal emits one structured line** on the existing
  `{ at: "generation-worker", run, type, … }` shape: `step: "split"` (with
  `size`, `parsed`, `halves`, `depth`), `step: "truncated"`,
  `step: "truncated-complete"`, `step: "budget-stop"` (with `elapsedMs`,
  `emaMs`, `budgetMs`).
- **Prompts, difficulty logic, run-status semantics and the zero-progress rule
  are untouched.** If you add a game type, give it a `TYPE_BATCH_SIZE` entry
  sized off the same chars/4 × 1.6 estimate; the default 8 is a guess, not a
  measurement.

## Adding a new game (CC-DC-GAME-REGISTRY-1.0, 2026-08-21)

**`game_catalog` is the source of truth for the game roster.** Adding a game is a
catalog row plus its runtime component. **No migration, no function change, no
schema change** — proven on prod: a test row with prefix `TSTP` published as
`TSTP-27-01-01-00512` with zero code or DDL changes, then rolled back.

1. **Insert the catalog row** (or use League Office → Game Library → New Game,
   which creates it as `new_idea`).
2. **Fill the publishability fields:** `public_id_prefix` (exactly four
   uppercase letters, UNIQUE), `short_code`, `runtime_key`. A CHECK constraint
   makes `lifecycle_state='live'` impossible without all three, and the season
   slate editor greys the game out — with the specific missing field named —
   until they are set.
3. **Fill the presentation columns:** `route_slug`, `accent_hex` /
   `accent_deep_hex` / `accent_glow_rgba`, `lobby_sort_order`,
   `lobby_description`, `lobby_time_estimate`, `lobby_format_chip`,
   `par_seconds`, `take_voice`, `grid_fit`, `share_epoch` (the game's day #1 —
   **pinned, never derived**, or every share number in the wild shifts).
   Behaviour flags: `signal_enabled`, `is_core` (counts toward the full-set
   streak), `name_is_answer` (**defaults TRUE — fail closed**; leave it true if
   the puzzle name IS the answer), `is_hero_cta`.
4. **Build the runtime component** and register it in `GAME_COMPONENTS` in
   `src/components/DailyChallenge.jsx`, keyed on `runtime_key`. Add its
   generation prompt (`src/lib/generation/prompts.js`) and content validator
   (`src/lib/generation/puzzle-schema.js`) the same way, plus tile art
   (`scripts/build-game-icons.mjs`). Every one of these is a registry lookup
   that DEGRADES on a miss — no hints, no card grid, "puzzle not found", a
   skipped generation slice — so a catalog row can exist before its code does.
5. **Promote it:** `new_idea → in_test → live` via League Office → Game Library
   → the game drawer → Lifecycle (a reason is required). `new_idea → live` is
   deliberately blocked: a concept must be exercised in test first.

**Never re-add a hardcoded game list.** The pattern this replaced was ~20 tables
keyed on DISPLAY NAME across 50 files, which is why renaming a game used to
orphan its data. Runtime dispatch keys on `runtime_key`; every persisted row
keys on the `game_id` FK. Tests build rows with `src/lib/test-factories.js`
rather than naming live games.

Two things that look like duplicates and are not:
- `sort_order` (League Office catalog order) is **not** `lobby_sort_order`
  (player-facing locked tile order). They have never matched.
- `description` (League Office copy) is **not** `lobby_description` (tile copy).
- `public_id_prefix` (RACK-style, mints Public IDs) is **not** `short_code`.
  Two live systems; never derive one from the other.

## ⚠️ The Daily Challenge lives on ONE host (CC-DC-CANONICAL-DOMAIN-1.0, claude/dc-canonical-domain-v2, 2026-10-03)

**DC pages render on `www.faradaydailychallenge.com` and nowhere else.** Every other
host that can reach a DC page **308s** to the canonical one, query string intact.
This makes structural what PR #112 only made true of the *links* — before this, every
DC page also answered **200 on `www.faraday-intelligence.ai`** (verified live
2026-10-02: `/challenge`, `/challenge/{hints,answers,about,signals}`, `/leaderboard`,
`/free-agency`, `/auth`, `/account`, `/messages`, `/share`, `/help/*` — all of them).

### The host map — `src/lib/hosts.ts`

**One pure function owns the whole decision:** `resolveHostRoute(host, pathname, search)`
→ `{kind:"rewrite"|"redirect"|"next"}`. `src/proxy.ts` is only edge wiring (Next 16
renamed `middleware` → `proxy`). The decision is pure so it can be unit-tested —
`npm run test:hosts`, 81 cases — instead of discovered in production.

| Host | Behaviour |
|---|---|
| `www.faradaydailychallenge.com` | `/` rewrites to `/challenge` (lobby at the bare root, **200, never a redirect**); every other path serves itself |
| `faradaydailychallenge.com` | Vercel 308s to www at the edge. Treated as a DC host in code **so it can never redirect to itself** |
| `www.faraday-intelligence.ai` + apex | DC page path → **308** to the canonical origin. Storefront pages, `/terms*`, `/privacy`, `/academy`, `/internal/*` stay put |
| `www.faraday-player.com` + apex | DC page path → **308**. Everything else falls through to the Academy (see below) |
| `*.vercel.app`, `localhost` | **Never redirected** — preview QA must work, including the Academy branch's |

### Three rules that are load-bearing

1. **Only `src/lib/hosts.ts` may build a URL on the DC domain.** Everything else
   imports `DC_CANONICAL_ORIGIN` / `DC_CANONICAL_HOST` — including
   `src/lib/share/manifest.js`, whose `CANONICAL_ORIGIN` (PR #112) is now a
   re-export. **Never** derive a DC URL from `VERCEL_PROJECT_PRODUCTION_URL`,
   `VERCEL_URL` or `NEXT_PUBLIC_SITE_ORIGIN`: the first follows Vercel's
   "primary domain" setting (and Vercel reports the DC domain as *this* project's
   production URL, so it looks right until someone changes it), and the last
   belongs to the Academy's player domain. Enforced by the D14 guard in
   `src/lib/hosts.test.ts`.
2. **`/api/*`, `/_next/*`, `/manifest.webmanifest` and anything with a file
   extension are NEVER redirected cross-host.** A 308 on a POST re-sends the body
   to another origin; a 308 on `/api/cron/rotate` or `/api/cron/sync-day-content`
   breaks the cron, which fires against the project's production URL. The
   extension rule is not belt-and-braces: `/public/share/icons/*.png` and
   `/public/share/fonts/*` are real assets sitting **underneath** the `/share` DC
   page prefix, so without it, consolidating `/share` would 404 every share-card icon.
3. **The lobby must answer 200 at the bare DC root.** `next.config.ts` keeps its
   host-conditioned `/` → `/challenge` rewrite as deliberate defence in depth; it
   agrees with `resolveHostRoute` by construction. Do not "clean up" one of them.

### What is NOT a DC page (deliberately)

`/terms`, `/terms/*` and `/privacy` are **shared** — the master Terms is the canonical
legal body for every Faraday storefront and `/privacy` covers both surfaces by name,
so they answer on whichever host the reader arrived on. `/about`, `/who-is-faraday`,
`/merch`, `/library`, `/briefing-library`, `/signal-room`, `/jurisdiction-watch`,
`/intelligent-alert`, `/live-agent`, `/thought-forge`, `/legal` are brand pages — the
DC masthead (`SiteHeaderNav`) links to them under "More Faraday" by design, so they
still render on the DC host. Closing *that* direction would be a product change.

### Canonical tags

Every DC page declares `alternates.canonical` on the DC origin via
`dcPageMetadata()` (`src/lib/dc-metadata.ts`). `metadataBase` is **pinned to
`DC_CANONICAL_ORIGIN`, never derived from the Host header** — one deployment answers
for three brands, and reading `headers()` in `generateMetadata` would both opt the
route out of static rendering and make the canonical depend on who answered. Most DC
pages are client components and cannot export metadata, so they carry a three-line
segment `layout.tsx`. Token-bearing URLs (`/auth`, `/leaderboard/join/[token]`) get
`robots: noindex` and **no** canonical instead — the token is the payload.

### ⚠️ Instruction to `cc-academy-player`

**Rebase onto main and plug into `resolveHostRoute` — do not add a second host
router.** This branch landed first (main was at the production SHA with zero
unshipped commits, so there was nothing to race). Your `src/proxy.ts` is superseded
by the one here; chain `routeForPlayerHost` **after** `resolveHostRoute` in the
existing `proxy()`, so a DC page path on `faraday-player.com` 308s home and
everything else keeps your behaviour byte-for-byte. Note this **intentionally
overrides** your catch-all rewrite-into-`/academy` for DC paths only: a stale DC link
on the player domain should go home, not hit an Academy 404.

### One-time consequence

The DC session is a `dc_session` token in **localStorage, which is per-origin**, and
DC auth is entirely custom (`register-with-magic-link` / `send-otp` / `verify-otp` +
`dc_magic_links`) — **Supabase Auth/GoTrue is not used anywhere**, so its Site URL and
redirect allow-list are irrelevant to sign-in. Players who signed in on
`faraday-intelligence.ai` arrive at the canonical domain **signed out** and re-auth by
magic link. Same one-time cost PR #112 noted for the first cutover.

## Seasons are independent and MAY overlap (CC-LO-SEASONS-OVERLAP-1.0, claude/lo-seasons-overlap, 2026-09-10)

**Two seasons may cover the same calendar days.** The Leaderboard-V2-era rule
"no two seasons may cover the same calendar day" (the `seasons_no_overlap` →
`seasons_no_overlap_per_league` EXCLUDE constraint) is retired by migration
`20260910180000_lo_seasons_allow_overlap.sql`. Which teams a season covers is
decided by `season_scopes` (see "Season scoping" below), never by its dates — a
conference beta inside the platform season, or a test season beside a live one,
is the intended model.

- **Removed, do not re-add:** the DB exclusion constraint, `findOverlappingSeason`
  in `season-config-logic.ts`, the wizard's Window-step "These dates overlap …"
  callout + `step2Ok` gate, and the `createSeason` 409 pre-check. A guard test in
  `npm run test:season-config` fails if a `findOverlappingSeason` export returns.
- **Order of operations:** the app change is safe to deploy first — until the
  migration is applied, the DB still refuses, and `seasonWriteMessage` maps that
  refusal to "apply migration 20260910180000" rather than the old advice.
- **⚠️ Step 2 is NOT done — the "single active season" assumption.**
  `fn_leaderboard_rollover` flips every season containing today to `active`, and
  ~15 readers resolve THE active season as `status='active' ORDER BY starts_on DESC
  LIMIT 1` (roster-freeze + FA gates, `/api/teams`, `/api/score` lock check,
  `/api/leaderboard/*`, `/api/messages`, `/api/season/active`,
  `season-slate-server.ts`, LO `write.ts`). With overlapping seasons each silently
  picks the most recently started one. **Safe while overlapping seasons cover
  disjoint teams; not safe for two seasons over the same teams.** Making those
  readers scope-aware (season for THIS subscriber / team) is the next ticket —
  designed as **CC-LO-CONCURRENT-SEASONS-1.0** (`docs/lo-concurrent-seasons/README.md`,
  D1 + D2 locked by Myke 2026-09-10; build not started). Its two prerequisites are
  Myke gates: apply migration 20260910180000 and set `DC_PUZZLE_SOURCE=supabase`.
- `seasons.league_id` lost its last constraint role; it is still read by
  `fn_season_roster_carry_forward` and the generation `no_league` gate.

## Concurrent seasons — THE season is per subscriber (CC-LO-CONCURRENT-SEASONS-1.0, claude/lo-concurrent-seasons, 2026-09-10)

Step 2 of "seasons may overlap". Design: `docs/lo-concurrent-seasons/README.md`
(D1–D9 locked by Myke 2026-09-10). Migration
`supabase/migrations/20260911000000_lo_concurrent_seasons.sql` — **NOT applied
to prod** (verified against a PGlite stub of the schema, fixture checks in
`~/.cache/lo-pglite/run.js` pattern; rollback bodies in
`docs/lo-concurrent-seasons/rollback-pre-phase-a.sql`). ⚠️ Prerequisites, both
Myke gates: apply `20260910180000` (the overlap EXCLUDE was still on prod on
2026-09-10) and set `DC_PUZZLE_SOURCE=supabase` (the Airtable serve path has
no season concept).

- **There is no "the active season" any more. Never pick one by
  `status=eq.active … limit 1`.** `fn_season_for_subscriber(subscriber)` is THE
  resolver: a confirmed (`pending=false`, `left_at IS NULL`) membership on a team
  inside the season's `fn_season_scope_teams()` puts you in that season (D5); a
  carve-out (league/conference-scoped) season beats the platform season, then
  latest start, then id (D3); no such membership ⇒ `fn_default_season()` = the
  platform-scoped active season (D4), which may be NULL. `NULL` subscriber =
  default season. TS callers go through `src/lib/seasons/resolve.ts`
  (`resolveSeasonFor(headers, subscriberId|null)`, one RPC, fail-soft null).
  **`npm run test:season-resolve` fails the build on any `seasons?status=eq.active`
  / `status === "active"` pick outside the excused files.** Excuses are named in
  the test; add one only for a status CHIP, never for a pick.
- **Readers moved (17 in TS + 5 SQL RPCs):** today/guess/season-active/playoffs/
  score/teams/leaderboard-season/leaderboard-team/signals(tz)/messages(×3)/
  messaging.server/league-playoffs.server.fetchActiveSeason(subscriberId)/
  free-agency page/LO data.ts(×3)/LO write.ts; SQL: `team_create`, `team_join`,
  `team_leave`, `team_get_my_teams` (email → subscriber → resolver),
  `fn_group_member_emails` + `team_leaderboard(NULL)` (default season).
  `fn_leaderboard_rollover` now snapshots + precomputes EVERY season containing
  the day (its `active_season` output key is now the default season).
- **The bank is one puzzle per (season, type, date)** —
  `dc_staging_season_type_date_uniq` is `UNIQUE NULLS NOT DISTINCT`, so
  season-less rows stay one-per-type-per-day. **A NULL `season_id` row is the
  PLATFORM's puzzle** (D6): it serves to anyone whose season has no row of that
  type that day; a season's own row beats it for its members. The serve read is
  `published=eq.Live & (season_id = X or season_id is null)` ordered season rows
  first; `getLivePuzzles({seasonId})` keeps the first row per type, which IS the
  precedence — do not "simplify" the ordering away. `/api/challenge/today?token=`
  and `/api/challenge/guess {token}` carry the session so the set is the
  caller's; the lobby re-fetches on sign-in/out (`useEffect` keyed on
  `sessionToken`).
- **Approve is per season:** `fn_dc_approve_season_puzzles(season, dates, actor)`
  — a NEW name, not a defaulted third parameter on `fn_dc_approve_puzzles`
  (that would be an overload and every 2-arg caller would keep hitting the
  old body — the PWR-01 cron-244 trap). The old function stays for the
  season-less import path. The generation worker's "occupied dates" check is
  filtered to the season's own rows: platform rows no longer block generation.
- **League Office never resolves a season implicitly (D9):** `membership.add`
  takes `seasonId` from the header `?season` selector and refuses under "All
  Seasons"; the team page's Add button is hidden until a season is picked.
  `getDashboard` / `getScoringResetPreview` fall back to `loadDefaultSeason()`.
- **Known limits, deliberately not this CC:** `global_leaderboard` /
  `_phase` are date-window based (FAR-415) — under overlap each season's global
  board includes the other season's players. `dc_daily_page_content` is
  `UNIQUE(puzzle_date)` (D7): takes/signals describe the DEFAULT season's slate;
  a carve-out member with a different puzzle gets the explanation fallback.
  `fn_group_member_emails` (group mail) uses the default season.
  `workbench_health_compute` picks one season for a status card — informational.
  `lo_reset_season_scoring` exists only as a never-applied repo migration
  (Part C renamed its column); it does not exist on prod.

## Season mixes always total 100% · bank alarm is post-generation (CC-LO-MIX-NORMALIZE-1.0, claude/lo-mix-normalize, 2026-09-10)

Two Season Configurator defects found on demo season "demo 2" (season
`69e42099…`, config `188fc0a3…`, 2026-09-10): the editor saved AND promoted a
**111% difficulty mix and a 140.2% theme mix** (the DB validator only warned),
and the season page then showed four amber **"0 days of Published/Live
coverage ahead"** banners for a season that had not generated anything yet.
Both read as error conditions to the operator; neither was actionable.

- **A mix is relative, so the WRITER owns the 100% total.**
  `normalizeThemeMix()` / `normalizeDifficultyMix()` in `season-config-logic.ts`
  are THE definition of a 100%-group (included Theater-level rows; the
  season-wide bands; each per-game override, independently) and rescale it
  proportionally to exactly 100 (all-zero → even split, via `normalizeTo100`).
  `saveConfigDraft` and the copy-from-season path both call them AFTER
  clamping, so an off-100 mix can no longer reach `season_theme_mix` /
  `season_difficulty_mix` through the app. `ConfigEditor` calls the same two
  functions on its local state before the PATCH (so the screen shows what was
  saved), **re-normalizes on every Exclude/Include toggle** (an excluded
  Theater's share goes to the rest — before, excluding one dropped the total
  below 100 and the operator hand-bumped the others past it), and the TotalBar
  says "scaled proportionally to 100% when saved". `localFindings` no longer
  reports `*_mix_not_100` — it would describe a state that cannot persist.
- **Migration `20260911010000_lo_mix_totals_are_errors.sql` — NOT applied to
  prod** (Myke's convention: ship in the PR). Flips `theme_mix_not_100` /
  `difficulty_mix_not_100` in `season_config_validate` from `warning` to
  `error`, so `season_config_promote` refuses an un-normalized mix that arrives
  by SQL or a future writer. Verified on a PGlite stub of the schema (gate
  passes, idempotent, a normalized config yields no findings). The app is safe
  to deploy first — it never writes an off-100 mix, so the flip cannot block it.
  ⚠️ Once applied, any EXISTING off-100 config can only be promoted after a
  re-save through the editor (which normalizes). demo 2's active v1 is the only
  such config today; re-saving it lands at 21.17/45.05/33.78 and
  7.85/11.31/29.96/11.31/39.57 (T-006/T-007 stay excluded at their stored 14.29).
- **The bank-minimum alarm keys on `seasons.generated_at`, not `status`.**
  `bankAlarmApplies()` — it is AUTO-031's post-generation role ("the bank is
  running dry under live players"); before generation the GENERATABLE
  checklist is the guide and "0 days" is the starting state, not an alarm.
  Deliberately NOT keyed on `status = 'active'`: an active-but-un-generated
  season would alarm for the same non-reason the day the nightly rollover
  flips it, and `npm run test:season-resolve` rightly refuses a status pick.
  Trade-off: a season served only by platform (season_id NULL) rows and never
  generated is not watched from this panel.
- **Coverage is per season and clipped to its window.** `bankCoverageWindow()`
  = the next 14 serve days ∩ `[starts_on, ends_on]`; a season with 5 days left
  needs 5, not 14 (`bankMinimumFindings(keys, coverage, required)`), and a
  season >14 days out or already ended has nothing to cover. The staging read is
  `or=(season_id.eq.<id>,season_id.is.null)` — this season's rows plus the
  platform fallback (CC-LO-CONCURRENT-SEASONS D6) — never another season's
  puzzles, which cannot serve here. The old read was global and today-anchored.
- Verified: `test:season-config` 47 · `test:generation` 20 · `test:season-resolve`
  4 · `test:game-library` 26 · `test:slate-filter` 18 · `next build` green ·
  tsc error count identical to main (17, all pre-existing Deno test files) ·
  eslint identical (1 pre-existing PlayoffPanel warning). The Supabase MCP is
  **read-only** from a session container — nothing was written to prod.
- Not touched, deliberately: the `no_playoff_date` / `no_freeze_date` checklist
  gates (Part A CHECKs; a demo season still has to set them or the gate needs
  its own decision), and `season_config_clone` (copies verbatim — its source is
  normalized by construction once this ships).

## Playoffs are OPTIONAL — a season with no playoff date is GENERATABLE (CC-LO-PLAYOFF-OPTIONAL-1.0, claude/lo-playoff-gates-optional, 2026-09-10)

Follow-on to CC-LO-MIX-NORMALIZE-1.0. demo 2 (`69e42099…`) had every mix fixed and
still could not generate: the GENERATABLE checklist (condition 2 in
`generation-logic.ts`) hard-required `seasons.playoff_starts_on` AND
`seasons.roster_freeze_on`, so a demo/regular-only season was un-generatable
until it invented a playoff. Myke's decision: the two gates are optional for a
season with no playoffs.

- **"No playoffs" = `playoff_starts_on IS NULL`. There is no flag.** The DB
  already models it that way — every Part A CHECK (`seasons_playoff_window`,
  `seasons_freeze_order`, `seasons_freeze_not_too_early`) is `IS NULL OR …` —
  and `league-playoffs/phase.ts` already reads a NULL date as "regular for the
  whole run" (`seasonPhase`, `phaseWindow`). The gate was the only surface that
  disagreed. Do NOT add a `has_playoffs` column; that would be a second source
  of truth for a fact the date already carries.
- **Condition 2 now:** `playoff_starts_on` set → `roster_freeze_on` REQUIRED
  (`no_freeze_date`) + `playoff_outside_window` + `freeze_after_playoff` as
  before. `playoff_starts_on` NULL → no error; `generationWarnings()` emits
  `no_playoffs` ("runs as a regular season for its whole window") so the confirm
  modal shows it and a forgotten date is visible, never silent. A freeze WITHOUT
  a playoff is allowed and still obeys `freeze_too_early` (quarter rule).
  `no_playoff_date` is retired — nothing else consumed it (checked: UI renders
  findings by message only).
- `season-write.ts` `updateSeason` never required the dates (ordering rules only,
  all `playoff && …` guarded) — unchanged except comments. `SeasonDatesCard`
  copy now says both are optional and when the freeze becomes required;
  `PlayoffPanel`'s no-date callout says the season simply has no playoffs.
- Verified: `test:generation` 24 (was 20; 5 new condition-2 cases) ·
  `test:playoffs` · `test:season-config` · `next build` · tsc/eslint == main.
- **Prod state at ship time:** migration `20260911010000` (mix totals → error)
  APPLIED to prod 2026-09-10 in this session (deployed body diffed first — it
  matched the migration verbatim except the two severities). demo 2 has
  `playoff_starts_on = roster_freeze_on = NULL` and stays that way; Myke
  re-saves its config himself.

## ⚠️ Puzzle content is NEVER truncated by character count (CC-DC-FIBR-LAYOUT-1.0, claude/fibr-definition-wrap-we04u2, 2026-08-05)

**Dark Fiber's Definition column was clipping 60.6% of the live bank** — `GameDarkFiber`
and `GameDarkFiberReplay` each rendered `def.length > 80 ? def.slice(0,80)+"…" : def`.
That is a **JavaScript string slice, not a CSS constraint**: the tail was destroyed
before it reached the DOM, so no amount of CSS could recover it, and there was no
expand affordance to recover it by hand. A clipped definition is a broken puzzle.

- **The rule: a cell that renders puzzle content gets `overflowWrap:"anywhere"` +
  `textWrap:"pretty"` and lets the row grow. Never a `.slice()`, never `truncate` /
  `line-clamp` / `text-overflow`, never a fixed `height` on the row.** Apply this to
  any new game surface that renders authored copy.
  - `anywhere` not `break-all` — the bank's long tokens are all hyphenated compounds
    (`chip-on-wafer-on-substrate` 26 chars, `Singapore-headquartered` 23), which break
    cleanly at hyphens; `break-all` would shred ordinary words mid-syllable.
  - `pretty` suppresses the single-trailing-word orphan that reads as a dangling phrase.
  - `minWidth:0` on the column, because a **grid item defaults to `min-width:auto` =
    min-content** — without it the longest word can force the track wider than its `1fr`
    share and blow out the row. This is the load-bearing half of the fix at 360px.
- **Measured against the live bank** (`dc_puzzle_bank_staging`, 36 Dark Fiber puzzles /
  216 definitions): longest **209 chars**, p95 **181**, mean 103, **131 over the old
  80-char cut**. The layout is verified against the real 209-char CAPEX entry.
- **The 2-column grid was deliberately left alone (Myke, 2026-08-05).** ⚠️ Dark Fiber is
  **not** a term|definition table — the right column is `shuffledDefs`, deliberately
  desynchronised from the left. **Stacking a term above "its" definition would print the
  answer key.** Any future responsive work here must preserve that shuffle; the only
  answer-safe stack is Terms-block-above-Definitions-block.
- **The share card is unaffected and must stay that way**: `buildShare.js` encodes Dark
  Fiber as `{pairs, mistakes}` counts (`p5m2`) and never reads `def`. No `next/og`
  payload carries definition text.
- Verified: 0/6 ellipsised at 360/768/1024/1440 (was 6/6), no CSS clipping, no
  horizontal scroll at 360px, replay surface renders the full 209-char definition. A
  shuffle-invariant computed-style fingerprint over all 7 games is **byte-identical for
  the other 6**; only Dark Fiber moved. `next build` green, 9 test suites pass, ESLint
  identical to baseline (27 problems / 10 errors / 17 warnings — all pre-existing).
  **Zero writes to Airtable or Supabase; no content was rewritten to fit.**

## ⚠️ `team_memberships` is SEASON-KEYED — never COUNT(*) it (CC-LO-TEAM-COUNTS-1.0, claude/league-office-member-counts-xp9bj3, 2026-08-03)

**One row per (subscriber, team, season).** A player on a team for three seasons owns
three rows. **Any** headcount over this table must be
`COUNT(DISTINCT subscriber_id)` **scoped to a season** — never `COUNT(*)`, never
`rows.length`. This is the SECOND bug caused by that table's shape in one day (the
first was the season-scope work above); treat a row count over `team_memberships` as
a defect on sight.

- What it cost: League Office rendered **8 members** beside Cloud and Platforms —
  `ipadfun` and `justcoolyo` ×3 seasons, `myke_testid` ×2 — while its leaderboard
  score came from **3** players. Correct scoring looked broken; it burned real
  diagnostic time on 2026-08-03.
- **The rule lives in `src/lib/league-office/member-counts.ts`** (pure:
  `memberCountsPath(seasonId)` + `tallyMemberCounts(rows)`), tested by
  `npm run test:member-counts` (7). `data.ts` `loadMemberCounts()` is the only
  reader, and **both** `listTeams()` and `getLeagueTree()` go through it — they used
  to carry two independent tallies, which is why the Teams and Leagues pages could
  disagree. A **third** copy lived in a `getLeagues()` reader with zero callers; it
  was deleted, not repaired.
- **Filters mirror `team_leaderboard` EXACTLY, because the leaderboard is correct and
  the console aligns to it** — `pending` split into its own bucket, `left_at IS NULL`,
  and **deliberately NO `dc_subscribers.active` filter.** The ticket's D5 asked for one
  citing `team_leaderboard_season`; that is the per-player board *inside* a team.
  `team_leaderboard` — the function these counts reconcile against — has no `active`
  predicate, so adding one would desync the two surfaces the day an opted-out
  subscriber holds an active-season membership. Dropping D5 is also what makes
  Team_Sheba read **5** (the opted-out `darkhorse` counts), matching the ticket's own
  acceptance table. **Do not "harden" this by re-adding an active filter.**
- **The header SEASON selector (`?season`) now drives these counts.** It was
  URL-state read by exactly one page (the dashboard, and only to label a card), so
  changing it moved nothing. A specific season ⇒ distinct members **in that season**;
  "All Seasons" (`""`) ⇒ distinct people who have **ever** been on the team. Both page
  headings state which reading is on screen — a count that silently changes meaning is
  the original complaint.
- **`resolveSeasonScope()` is a fail-safe, not ceremony.** An unrecognised season id
  degrades to All Seasons. Without it a stale/bogus id reaches PostgREST, 400s, and
  `q()` swallows it to `[]` — every team would read **0 members** and look like a data
  loss.
- Verified 2026-08-03 against live prod: All Seasons — Cloud and Platforms 3 ·
  Team_Sheba 5 · Deloitte 3 · Strategy & Growth 3 · Independent players 2 ·
  Lonely hearts 1. Hot summer Final Beta — Cloud and Platforms 3 · Team_Sheba 1 ·
  Deloitte 2 · Strategy & Growth 1 · Network Edge 0 · Grid Champions 2. Active-season
  counts match `team_leaderboard(NULL,50).members` **1:1 for all 8 teams it returns**;
  the only absentees are **Lonely hearts** and **Network Edge**, both at 0 Hot-summer
  members — the permitted mismatches.
- **⚠️ Container egress to `*.supabase.co` is policy-blocked**, so the pages cannot be
  driven over HTTP from a session container. Verification ran two ways instead: SQL
  against live prod via the Supabase MCP, and the real `listTeams`/`getLeagueTree`
  against the real 35 prod rows through a strict PostgREST interpreter that throws on
  any filter it doesn't recognise (66/66 checks).
- **`getTeam()` — FIXED in the follow-up (same branch name, second PR).** The team
  detail roster is now **one entry per person**, grouped by
  `groupRosterBySubscriber()` in `member-counts.ts`, and follows the same `?season`
  scope as the cards — so a card reading "3 members" can no longer open a roster of 8.
  The "Reassign captain" `<select>` is one option per person (it offered each of them
  2–3 times).
  - ⚠️ **`membership.deny` / `membership.move` each delete/relocate ONE membership
    row — one season.** So the pre-fix duplicated roster was not merely cosmetic:
    "Remove" on a 3-season member deleted a single season and left them on the
    roster. Grouping does NOT change that contract — instead, a grouped entry with
    >1 season makes the operator choose: **Remove** renders a "Season to remove"
    `<select>` whose option VALUES are the membership ids (this is why `membershipId`
    was added to the `ExtraField` select union), and **Move** — whose one extra field
    is already spent on the destination team — is replaced by a "Pick a season to
    move" hint. **Never auto-pick a season for a destructive action.**
  - Also fixed there: `addable` filtered on "ever on this team in ANY season", but
    `membership.add` writes for the **ACTIVE** season and already rejects a duplicate
    there — so a Season-1-only member was permanently un-re-addable. `getTeam` now
    fetches the team's rows **unscoped** and derives two readings from them (roster =
    header scope, addable = active season); a season-filtered fetch cannot serve both.
- **STILL BROKEN — same root, deliberately out of scope.** Fix next:
  - `listSubscribers()` `teamCount` — `ipadfun` reads **9** teams (really 6),
    `justcoolyo` **8** (really 4).
  - `getSubscriber()` — memberships list duplicates a team per season; `totals.teams`
    counts rows.
  - `getDashboard()` `pendingRequests` — counts pending rows (0 today, so latent).

## Season scoping (CC-LO-SEASON-SCOPE-1.0, claude/lo-season-scope, 2026-08-03)

**A season is scoped by a SET of include/exclude rules, resolved at read time.**
Not by a column, not by a materialised team list.

- Rules live in `season_scopes (season_id, scope_type, scope_ref_id, is_excluded)`.
  `scope_type` is `platform | league | conference | team`.
- **Includes** may be `platform`, `league` or `conference`. Never `team` — a season is
  scoped by league or conference, and named teams are how you carve one out.
- **Excludes** may be `league`, `conference` or `team`, and each carries its OWN type.
  Never infer an exclusion's type from the include mode: that is exactly how three
  TEAM ids came to be stored as `league` rows for `Hot summer Final Beta`.

**Exclusion always wins (D3).** A team excluded directly, or through its conference, or
through its league, is out — even if separately included. There is no "most specific
wins" tie-break to reason about.

**No include rows ⇒ the whole platform (D4).** An explicit non-excluded `platform` row
means the same thing. A `platform` include may coexist with exclusions ("everyone except
X"); it may not coexist with league/conference/team includes, and the writer rejects that
combination.

**Archived teams ARE in scope.** Myke's call, 2026-08-03. `team_leaderboard` has no
`is_active`/`archived_at` filter and `Lonely hearts` (archived) ranks 5th in Season 1 and
3rd in Season 2; filtering would silently re-rank two closed seasons. Exclude an archived
team by name if you want it gone. Correspondingly, the ref-validation trigger rejects an
archived ref on an INCLUDE row only — archived EXCLUDES are legal and necessary.

**Conference membership is per-season (D6).** Resolve a team's conference from
`team_conference_memberships` **for that season**, falling back to `teams.conference_id`
only when the team has no row for it. `teams.conference_id` alone is NOT sufficient —
`Strategy & Growth` is in Independent's GENERAL for Seasons 1–2 and Deloitte-2026's
DELOITTE for the active season.

### The single writer

`lo_set_season_scope(p_season_id, p_scopes, p_staff_email, p_reason)` is the **only** thing
that writes `season_scopes`. It validates, replaces the set, and writes exactly one
`lo_audit_log` row (`season.set_scope`) carrying the resolved before/after including the
team list. `p_reason` is mandatory and must never be defaulted or auto-filled —
`lo_audit_log.reason` is NOT NULL and the value IS the audit trail.

- `season_config_save_bundle(p_scopes := …)` **raises**. It used to delete a season's whole
  scope set and rewrite it as a side effect of a slate save, and its `snapshot()` never
  recorded scopes — so the rewrite left no trace. Do not re-add it.
- HTTP: `POST /api/lo/seasons/[id]/scope`. `PATCH /api/lo/configs/[configId]` no longer
  accepts a `scope` key.
- Closed seasons are refused. Active seasons return a 409 + `scopeWarning` naming every
  team entering and leaving; the UI must show that and re-POST with `confirm:true`.
  `locked_at` does NOT gate scope — scope belongs to the season, not to the frozen puzzle
  config, and every approved season is locked.

### Reading it

| Function | Use |
|---|---|
| `fn_season_scope_resolve(season, rules)` | THE implementation. Everything else delegates. |
| `fn_season_scope_teams(season)` | The saved-rules wrapper. **This is what read paths filter on.** |
| `fn_season_scope_summary(season)` | Saved scope + names + team list. |
| `fn_season_scope_preview(season, rules)` | Unsaved rules, no write. `season` may be NULL (create wizard). |

Consumers already wired: `team_leaderboard`, `fn_company_team_standings`,
`fn_company_standings`, `fn_season_roster_carry_forward` (which also returns
`{carried, skipped_out_of_scope, from_season}` — it used to return `integer`).
`global_leaderboard` / `_phase` deliberately are **not** — FAR-415.

Never resolve scope in TypeScript. The old `resolveScopeTeamCount` did, against
`teams.conference_id` only, and disagreed with the engine for any team that changed
conference between seasons. It is gone.

### `seasons.league_id` is legacy — for scoping

**Never use it to decide which teams a season covers.** It is *not* dead, though, and must
not be dropped casually — it is still read by `fn_season_roster_carry_forward` (default
source-season selection) and the generation `no_league` gate. (The
`seasons_no_overlap_per_league` exclusion constraint that also read it was dropped by
CC-LO-SEASONS-OVERLAP-1.0, 2026-09-10.) See the column comment.

### RLS

`season_scopes`, `leagues` and `conferences` have RLS **disabled**. Known, tracked
separately, deliberately untouched by this work.

## League Playoffs (CC-LEAGUE-PLAYOFFS-1.0, claude/league-playoffs-implementation-b78mg6, 2026-08-02)

`seasons.playoff_starts_on` / `roster_freeze_on` were pure metadata — a full DB
sweep found **zero** functions, views, triggers or crons reading them; the only
behavioural reader was `generation-logic.ts` condition 2. They are now
load-bearing. Phase 0 findings: `docs/league-playoffs/PHASE-0-FINDINGS.md`;
Part 1 evidence: `PART-1-REPORT.md`. Down-migrations: `part1-down.sql`,
`part2-down.sql`.

- **⚠️ `season_config.roster_lock_on` is a DIFFERENT column** from
  `seasons.roster_freeze_on` (versioned config, shown as "Roster lock" in the LO,
  still read by nothing). Never conflate them. The freeze keys on
  `seasons.roster_freeze_on` — what the DB CHECKs and the generation gate agree on.
- **All phase/freeze dates resolve in `seasons.tz`** (per-season IANA zone,
  fallback `America/Chicago`) — before this, no date math honoured that column.
  Derived state is computed **server-side once** and handed to clients
  (`/api/season/active`, `/api/leaderboard/*`); a browser must never re-derive it
  or two timezones will disagree about the boundary day.
- **Single source of truth for the rules:** `src/lib/league-playoffs/phase.ts`
  (pure) + `server.ts` (loading + the route guard). `npm run test:playoffs` (21).
  ⚠️ `phaseWindow()` there and `fn_season_phase_window()` in SQL implement the
  SAME rules — **keep them in sync**; the TS copy drives UI, the SQL copy drives
  what actually gets summed.

### Part 1 — roster freeze (migration `20260802120000…`)
- Once `today >= roster_freeze_on`, players cannot join/leave/create teams for
  the rest of the season. No freeze date → never frozen (inert for 5 of 6
  seasons; only *Hot summer Final Beta*, freeze 2026-08-17, is affected).
  **Frozen and locked are independent** — the freeze lands first, so its copy
  takes precedence in the UI.
- **⚠️ The guard is deliberately NOT a table trigger.** LO `membership.add` /
  `membership.move` write `team_memberships` directly over service-role
  PostgREST, so a trigger would freeze the **commissioner** out of their own
  override. Instead: `fn_season_roster_frozen()` inside `team_join` /
  `team_leave` / `team_create` (raises **`FRZ01`**), **plus** `rosterFreezeGuard()`
  in the four player routes (`/api/teams` create · join_by_token · upsert, and
  `/api/leaderboard/team/[teamId]` leave) — which bypass the RPCs entirely and
  would otherwise leak. Staff writes touch neither layer, so the exemption falls
  out by construction. **Do not consolidate this into a trigger.**
- `fn_season_roster_frozen` is **SECURITY DEFINER** because `seasons` is RLS-on
  with zero policies — an invoker read sees no row and the guard would fail
  **open**. Wire code = `roster_frozen` (403), message
  "Rosters are frozen for the playoffs."

### Part 2 — phase-windowed scoring (migration `20260802130000…`)
- **`fn_season_phase_window(season, phase)`** → inclusive `[from_on, to_on]`:
  `full` = starts→ends (the legacy behaviour), `regular` = starts→playoff−1,
  `playoff` = playoff→ends. **ZERO ROWS means the phase does not exist for that
  season — never widen it to the full season**, or regular-season points get
  reported as playoff points.
- Three **new sibling RPCs** — `global_leaderboard_phase`,
  `team_leaderboard_phase`, `team_total_score_phase`. **The three originals are
  untouched** (same names, signatures, results); each sibling is its original
  with only the date predicate swapped for a window join. Membership still keys
  on the SEASON, not the phase.
- **`?phase=` on `/api/leaderboard/season` and `/api/leaderboard/team/[teamId]`.**
  `phase=full` (the default, and anything unrecognised) calls the **ORIGINAL**
  RPCs — so the app is safe to deploy before the migration is applied.
- `/leaderboard` gains a **Season · Playoffs** toggle, rendered only when the
  season configures playoffs, and a "Playoffs begin <date>" state so an
  unopened playoff board never reads as "everyone scored zero".

### Grants — deliberately narrower than the older RPCs
All five new functions are **`service_role` only**. Verified: anon/authenticated
see 0 rows in `seasons`/`dc_subscribers`, and the team_* RPCs raise
`subscriber not found` before the freeze check, so wider grants are unreachable
dead weight costing 10 advisor findings.
> **⚠️ anon/authenticated must be revoked BY NAME.** Supabase ships
> `ALTER DEFAULT PRIVILEGES` granting EXECUTE on every new public function to
> PUBLIC, anon, authenticated, postgres and service_role **at CREATE time**, so
> `revoke … from public` alone leaves the role grants intact. The Part 1
> in-migration gate caught exactly this.

### Part 3 — seeding + bracket (migration `20260802140000…`)
- **Four tables**, all RLS-on / zero policies: `dc_playoff_config` (per-season
  format · team|player · qualifier_count · seeding_source) · `dc_playoff_brackets`
  (one per season, unique index) · `dc_playoff_seeds` · `dc_playoff_matchups`.
- **Config is COPIED onto the bracket, not referenced**, and seed
  `display_name`/`seed_points` are snapshotted — editing config or renaming a
  team later must never reinterpret a bracket that has already been played.
- **Advancement never fabricates.** A matchup decides only once its round's
  window has **closed**; byes are the one exception. Ties → better seed; a tie
  with no seeds stays UNDECIDED. Seeding reads the REGULAR window, so playoff
  points can't feed back into the seeding that produced them.
- **⚠️ `fn_playoff_recompute` iterates ROUND BY ROUND, never one cursor over all
  matchups.** A single cursor snapshots its rows, so a round-2 row is read with
  `participant_a` still NULL even after round 1 propagated a winner into it —
  its points get cached against an empty slot. This was a real bug the
  acceptance harness caught; the round-by-round form is what makes recompute
  idempotent in ONE pass. Do not "simplify" it back.
- **Tier 2 cases** `playoff.configure|seed|recompute|clear` → `playoff-write.ts`,
  one `lo_audit_log` row each (`domain='playoffs'`). Re-seeding logs as
  `playoff.reseed` with the replaced bracket as `before`; `recompute` logs ONLY
  when something moved. **There is deliberately no "set winner" action.**
  Surface: the "Playoffs" card on `/league-office/seasons/[id]`.
- Error codes: `PLY01` no config · `PLY02` no seeding window · `PLY03` no
  playoff window · `PLY04` <2 qualifiers · `PLY05` window shorter than rounds.

### Part 4 — subscriber surfaces
- **`GET /api/playoffs`** (public, read-only, token optional for "you" marking).
  **FAILS SOFT on the bracket tables** — the phase/countdown half reads only
  `seasons`, so the banner works before the Part 3 migration is applied.
- **`PlayoffBanner`** beside `BroadcastBanner` in `DailyChallenge.jsx`; copy
  logic is pure + tested in `src/lib/league-playoffs/banner.ts` (it lives in the
  lib, not the `.tsx`, because the test runner can't load JSX). Precedence: live
  playoffs > countdown (mentioning the freeze only within 7 days) > frozen.
  Renders nothing when the season configures no playoffs.
- **Read-only bracket** on the `/leaderboard` Playoffs tab; `?view=playoffs`
  deep-links to it. **ScoreCard** prefixes "playoff points ·" inside the window
  via `PlayoffPhaseContext` (context, not a prop — ScoreCard is rendered from
  all 7 games). Scoring itself is unchanged; this is a relabel.
- `DailyChallenge` fetches `/api/playoffs` ONCE and passes it to the banner, so
  the page makes one request rather than two.

### Status — ALL THREE MIGRATIONS APPLIED to prod 2026-08-02 (Myke-approved)
Applied in dependency order (Part 3 needs Part 2's `fn_season_phase_window`);
every in-migration gate passed. Post-apply verification against the **live**
functions, 9/9 in `BEGIN … ROLLBACK`: `team_join`/`team_leave` blocked with
`FRZ01` while frozen · **a staff direct write still succeeded while frozen** ·
regular 4283 + playoff 7932 = full 12215 · the original `global_leaderboard`
still returns 12215 · a real 3-team bracket seeded to 2 decided / 1 undecided ·
no open-window matchup decided on points · cached points === a fresh
recomputation · recompute idempotent in one pass.

**Advisor delta was exactly the prediction: +4 `rls_enabled_no_policy` INFO,
one per new table, and nothing else** (886 → 894; ERROR 26 and WARN 244 both
unchanged; `function_search_path_mutable` still 63; anon/authenticated
`security_definer_function_executable` still 85/87 — the by-name revokes held).

Prod data untouched throughout: 23 memberships, 234 score_events, 47 audit rows,
0 rows in all four playoff tables. **The freeze is now live for Hot Summer
(2026-08-17).** Down-migrations: `part1-down.sql` · `part2-down.sql` ·
`part3-down.sql`. Tests: `npm run test:playoffs` (55).

## Artifact envelope metadata backfill (CC-INGEST-METADATA-EXTRACTION-1.0, claude/artifact-metadata-extraction-go9os8, 2026-08-01)

Recovers title/publisher metadata already stored in `public.artifacts` so the
`match_artifacts` v1.2 citability predicate can see it. **Both migrations
APPLIED to prod 2026-08-01 (Myke-approved), all gates passed — citable pool
now 28,280, exactly the projection.** Full evidence + execution record:
`docs/ingest-metadata-extraction/REPORT.md`; rollback:
`docs/ingest-metadata-extraction/down.sql`.

- **Canonical envelope keys = `title`/`summary`/`source`** (what v1.2 already
  reads; the 13k legacy faraday-crawl rows already conform). Poller keys
  `source_name`/`source_key`/`license`/`license_status`/`idf_domains`/
  `confidence_cap` are preserved verbatim — additive normalisation, fill-gaps
  only, nothing overwritten. **`match_artifacts` itself is unchanged.**
- **Migration `20260801130000…` (Part 1, direct publishers):** 15,336 rows
  where `source_name` is a real publisher — title = first line of
  `raw_content` (the publisher's own headline; 173 unbroken-body rows
  correctly get none), summary = post-`\n\n` text, source = `source_name`.
  Citable pool 13,117 → **~28,280** (gap to the ticket's 28,453 = the 173
  headline-less rows). Proven in BEGIN..ROLLBACK against prod.
- **Migration `20260801130001…` (Part 2, stub titles — Myke-optional):** the
  245k Google News stubs gain their real headline as `title` (Google's
  `" - Publisher"` suffix kept, never parsed). **They NEVER gain a `source`**
  — their `source_name` is the crawler's search query, and the DB gate raises
  if any stub ends up with one. Citability unchanged by construction (stub
  URL fails the predicate). Multi-minute runtime — apply via
  `apply_migration`/psql, not a 60s interactive window.
- **The ~1.6k "bare" rows (LinkedIn posts, ISO filings) are deliberately
  untouched**: measured first-line-as-title precision ~55% vs the 98% bar.
  Write-set sample precision (200 rows hand-checked, stratified): **156/156**.
- **Write path is canonical at the source since 2026-08-01:**
  `source-poller` **v1.4** (deployed BEFORE the backfill — no gap window)
  writes `title`/`summary` on every insert and `source` only when
  `scope <> 'query_feed'`. Its VCS record now lives in the **Faraday repo**
  (`supabase/functions/source-poller/`). Both migrations stay idempotent —
  safe to re-run as a sweep if ever needed.
- Scratch evidence tables were dropped after sign-off (0 remaining).

## Artifact tagging spine (CC-ARTIFACT-TAGGING-SPINE-1.0, claude/artifact-tagging-spine-xd930e, 2026-08-01)

Three tagging axes (IDF domain/sub-domain · citation · jurisdiction) made measurable.
Migration `20260801120000_artifact_tagging_spine.sql` (**APPLIED to prod 2026-08-01**,
additive only, advisor delta = 4 intended `rls_enabled_no_policy` INFOs); full findings:
`docs/artifact-tagging-spine/REPORT.md`. **No writes to `artifacts`/`entities`/
`artifact_entities`** — every §6 STOP condition held.

- **Domain tags are lane labels, not content truth: 42.3% strict precision** (200-row
  stratified hand-check; no domain reaches 90%; D15 0%, D18/D19 22%). AUTO-199 is
  **94.6% of the corpus** and stamps `ifs_domains` from `source_registry.idf_domains`
  per SOURCE — its local-gov-watch lanes stamp `[D13,D18]` on obituaries. Treat
  `ifs_domains` as collection provenance until enrichment-stage re-verification lands.
- **Sub-domain 2.9% root cause = never attempted for AUTO-199** (dedicated crawlers
  AUTO-060+ are already 100% tagged; that path is fully harvested). v1 keyword rules
  (`tagspine_subdomain_rules`, 31 rules) staged **6,919 candidates on 5,993 artifacts**
  in `artifact_subdomain_candidates` — measured **69.5% strict / 90.0% lenient**, below
  the 90% bar, so they are **STAGED ONLY — never bulk-write `artifacts.ifs_subdomains`
  without Myke sign-off**. Per-rule: D3.4 100%, D7.2 100%, D18.2 89% · D13.3 47%,
  D2.5 0% strict. ⚠️ `ifs_subdomains` is `'{}'` (empty array, NOT null) on untagged
  rows — guard with `coalesce(cardinality(...),0)=0`, never `array_length(...)=0`.
- **Jurisdiction axis exists: `artifact_jurisdictions`** (confidence + method on every
  row, never denormalised onto artifacts) — **17,970 pairs / 14,807 artifacts (5.4%)**,
  populated ONLY via the entity path: `tagspine_geo_entity_map` classifies all 270
  geography entities (146 resolved · 78 held_ambiguous · 46 non_jurisdictional).
  75-pair hand-check: **0 wrong** (61 correct / 14 plausible) — passes the bar.
  **The lane_scope shortcut (gsearch:loc-* → target place) measured 49% aboutness and
  was REJECTED** — do not populate it; Google News city queries drift to wrong-state
  homonyms and statewide stories. Honest ceiling ~6.5% until jurisdiction resolution
  runs at entity-extraction time. Spine gotchas: names carry LSAD suffixes
  ("Columbus city"), **no CDP rows** (Ashburn VA unresolvable), metro tier has corrupt
  `state_abbr` (Northern Virginia→TN).
- **`v_artifact_tagging_health`** (service-role only): per-domain axis coverage +
  readiness predicates. All consumers require **citable** (= the 20260801091150
  contract). Ready today: **Library/Academy 7,880 · JW 3,721** (of 275,393).
- **Citability moved mid-task 13,117 → 28,280** — the CC-INGEST-METADATA-EXTRACTION
  backfill landed during execution. **D18 stays effectively uncitable (278/31,045,
  0.9%)**: it is one lane of Google News redirect stubs; Opposition Register /
  Permitting Denial cannot ship until loc-lane ingest resolves real publisher URLs —
  tagging cannot fix an uncitable source.
- **Myke queue:** approve/deny promoting the ≥85%-strict rule subset (~2,400 artifacts);
  set the JW confidence threshold (view reports ≥0.8); dispose of the 78 held entities
  (Ashburn, Georgia-state-vs-country first); D18 ship/hold decision.

## League model Part A — seasons join leagues (CC-LEAGUE-MODEL-1.0, claude/league-model-supabase-cutover-i5t9q2, 2026-08-01)

Part A of the league → conference → durable-team restructure. Migration
`20260801000001_league_model_part_a_seasons_join_leagues.sql` (**APPLIED to
prod 2026-08-01**, Myke-approved); full findings + acceptance evidence:
`docs/league-model/PART-A-REPORT.md`; down-migration (proven in
BEGIN..ROLLBACK): `docs/league-model/part-a-down.sql`.

- **⚠️ `leagues` / `conferences` pre-existed prod, created OUTSIDE VCS** — 3
  leagues (`DELOITTE`, `DELOITTE-2026`, `INDEPENDENT`) + one `GENERAL`
  conference each, already live-bound by the LO season-scope feature
  (`season_scopes.scope_ref_id`, `loadScopeOptions`). Decision (Option 1,
  Myke 2026-08-01): **adopt & extend, never recreate** — `code` plays the
  spec's `slug` role. The earlier "conferences is empty" note below is stale.
- **`seasons.league_id` is NOT NULL → INDEPENDENT** (D1). It was load-bearing
  for the exclusion constraint `seasons_no_overlap_per_league` (`league_id with
  =` + daterange `&&`) — **that constraint was dropped 2026-09-10
  (CC-LO-SEASONS-OVERLAP-1.0); seasons may now overlap freely.**
  Also new: `playoff_starts_on`, `roster_freeze_on` + 3 CHECKs (playoff inside
  season; freeze ≤ playoff; freeze ≥ starts_on + quarter-length).
- **`createSeason` now writes `league_id`** (resolved by `code='INDEPENDENT'`
  per request, never a hardcoded uuid) — without it every LO season creation
  500s on the NOT NULL. (The wizard's overlap pre-check is gone as of
  CC-LO-SEASONS-OVERLAP-1.0.)
- **`team_conference_memberships` (team, conference, season)** created — RLS
  on, zero policies (deny-all, service-role only). Empty until Part B.
- **The spec's `season_games` was deliberately NOT created** — that name is
  the live Game Library table; per-season slates are `season_config` +
  `season_games` + `season_difficulty_mix`.
- **Known singleton assumption, deferred:** ~18 call sites resolve "THE
  active season" (`status='active' LIMIT 1`, or date-containment in
  `fn_leaderboard_rollover`). Safe while only INDEPENDENT runs seasons;
  becomes "active season FOR a league" in later parts. Enumerated in the
  Part A report/PR.
- Advisor delta: exactly +1 intended `rls_enabled_no_policy` INFO. Pre-existing
  `rls_disabled_in_public` ERRORs on leagues/conferences left as found.

## League model Part B — durable-franchise teams (CC-LEAGUE-MODEL-1.0, claude/league-model-supabase-cutover-i5t9q2, 2026-08-01)

Part B: the teams-as-hierarchy model (`group_type`/`parent_id`/`season` label)
is retired; org structure lives in **conferences + team_conference_memberships**.
Full findings + acceptance evidence: `docs/league-model/PART-B-REPORT.md`.

- **⚠️ TWO-PHASE MIGRATION.** Phase 1 `20260801000002…` (data + all function
  rewrites) — **APPLIED to prod 2026-08-01**. Phase 2 `20260801000003…`
  (drops `teams.season`/`group_type`/`parent_id` + the hierarchy trigger) —
  **apply ONLY after this PR's Vercel prod deploy is live**; until then both
  old and new app code work against the schema.
- **Q1 (Myke): the demo DELOITTE company team was DELETED** (5 @example.com
  members, zero overlap with the real DELOITTE-2026 team, 0 conversations);
  the demo DELOITTE league + conference are ARCHIVED, never deleted (Q4c).
- **Q2: `team_conference_memberships` is DERIVED from real play** (distinct
  (team, season) pairs in team_memberships → 12 rows, 6 teams × S1+S2) and
  **kept live by `trg_team_memberships_tcm_autofill`** — do not hand-write
  tcm rows; insert the membership and let the trigger fill it.
- **Q3: DELOITTE-2026 + Network Edge + HCI live in the Deloitte ORG
  conference** (the DELOITTE-2026 league's GENERAL conf upgraded in place:
  code DELOITTE, type 'org'). Lonely hearts → new private conference;
  SHEBA/PE → INDEPENDENT GENERAL. "Company" now MEANS org-type conference:
  `fn_company_standings`/`fn_company_team_standings` take conference ids,
  and `fn_group_member_emails(p_group)` accepts a team id OR conference id.
- **RPC wire compat:** `team_create` keeps its 5-arg signature —
  `p_group_type`/`p_parent_code` are accepted and IGNORED (team-action still
  passes them; no redeploy needed there). `team_get_my_teams` return columns
  changed (`conference_code`/`conference_name` replace group_type/parent_*).
  Edge fns `get-team-leaderboard` (v15) + `get-leaderboard` (v17) redeployed.
- **Q4b: LO season-scope "leagues" now come from the REAL `leagues` table**
  (loadLeagues previously read top-level `teams` rows, and season_scopes
  stored team ids). Hot summer Final Beta's team-id scope rows were reset to
  one `platform` row.
- **Acceptance:** team_leaderboard byte-identical before/after; memberships
  29→24 (exactly the approved demo rows); every team has tcm rows; a team
  provably joined two conferences in two leagues (rolled back). Company
  standings changed BY DESIGN (one merged "Deloitte" org at 7109).

## League model Part C — scoring attribution derived (CC-LEAGUE-MODEL-1.0, claude/league-model-supabase-cutover-i5t9q2, 2026-08-01)

Part C: season attribution for scoring is **derived at read time** (date +
membership), never stored per event. Migration `20260801000004…` (**APPLIED to
prod 2026-08-01**, all six acceptance criteria verified live — the old-vs-new
diff was ZERO rows); full evidence: `docs/league-model/PART-C-REPORT.md`.

- **`score_events.season_id` → `legacy_season_id`** (nullable, audit-only —
  NEVER dropped, NEVER written by new code). A score event counts in every
  season whose date range contains `played_at::date`; team attribution joins
  `team_memberships` for that season. **Do NOT fan out writes** and do NOT
  add season_id to `dc_completions`/`leaderboard_daily`.
- **`season_scores` / `team_scores` views replaced in place** (they predated
  Part C with stored-column semantics); new **`team_daily_scores`** carries
  the per-day points + **hints rollup from `dc_completions.hints_used`** (the
  ONLY per-play hints record — LO season config stores hint *policy*, not
  usage; usage is real since 2026-07-03/FAR-287).
- **RPC signatures kept:** `global_leaderboard` / `team_leaderboard_season` /
  `team_total_score` still take `p_season_id` — it now selects the season
  whose DATE WINDOW attributes rows — so `/api/leaderboard/season` and
  `/api/leaderboard/team/[teamId]` needed zero changes. All three gained
  `SET search_path` (they are SECURITY DEFINER and previously lacked it).
- **`/api/score` writes score_events unconditionally and without a season id**
  (C2) — the old active-season gate on the write is gone; the season lock
  check remains. The LO reset-preview count reads `legacy_season_id`.
- **⚠️ Repo-only `20260728000001_lo_reset_season_scoring.sql` was never
  applied to prod** and targets the old column name — rewrite it against
  `legacy_season_id` before ever applying.

## League model Part C½ — puzzle serving Airtable → Supabase (CC-LEAGUE-MODEL-1.0, claude/league-model-supabase-cutover-i5t9q2, 2026-08-01)

Part C½: `dc_puzzle_bank_staging` holds the complete forward serve set; the
only remaining cutover step is **Myke setting `DC_PUZZLE_SOURCE=supabase` in
Vercel + redeploy** (rollback = unset + redeploy). Evidence:
`docs/league-model/PART-C-HALF-REPORT.md`; updated runbook:
`docs/dc-supabase-serving/README.md`.

- **⚠️ HARD DEADLINE: the bank runs dry after 2026-08-14** — Airtable AND
  staging both end there. CC-2 (fill the bank: insert → `fn_dc_approve_puzzles`
  → rotation) must land before 2026-08-15 regardless of the flag.
- **"Forward only import" (Myke 2026-08-01):** 98 rows imported (7 Live
  2026-08-01 + 91 Published 2026-08-02..14, 7 types × 14 days), the ~268
  Retired/historical rows deliberately skipped — no runtime path resolves a
  retired public id. All original Public IDs preserved (`dc_public_id_seq`
  untouched at 365; the mint trigger skips rows arriving with an id). The
  historical `--apply` backfill in `backfill-airtable-to-staging.mjs` is
  **superseded — do not run it** (header comment says so).
- Import ran as Airtable MCP reads → per-day SQL INSERTs (container egress is
  policy-blocked; no AIRTABLE_API_KEY exists server-side), transcribing the
  backfill script's exact mapping, except **forward rows carry
  `theme_date = go_live_date`** (real dc_daily_theme rows exist from 08-01).
  Aug 8–11 rows have NULL hints — faithful to Airtable (never authored).
  98/98 per-row RETURNING checks green; rolled-back
  `fn_dc_rotate_live_set('2026-08-02')` dry run promoted/retired 7/7.
- **`dc_puzzle_bank_staging.season_id`** (uuid NULL → seasons, migration
  `20260801000005…`, **APPLIED to prod 2026-08-01**) — forward hook only; the
  serve path never reads it; season slates stay `season_config`/`season_games`.
- `puzzle-bank.js` `PUZZLE_TYPES` re-export repointed onto
  `supabase-puzzle-bank.js` so the Phase-5 Airtable-lib deletion can't orphan
  the facade. **The Airtable lib itself is still in tree — delete only after
  the flag flip + one watched rotation cycle** (guardrail unchanged).
- AC6 (Signal Drop answer/`answer_key` never in client payloads) is asserted
  by `npm run test:puzzle-bank`; AC7 re-verified: zero anon/authed policies
  on any `dc_*` table.

## League model Part D — season builder + generation worker (CC-FARADAY-LEAGUE-1.0, claude/faraday-league-model-91w9rf, 2026-08-01)

Part D: calendar-wide pre-generation is retired; a commissioner configures a
season and generates its puzzles from `/league-office/seasons/[id]` ("Puzzle
generation" card). Migration `20260801140000_league_model_part_d_season_generation.sql`
(**APPLIED to prod 2026-08-01**, Myke-approved); full evidence + Hot Summer
runbook: `docs/league-model/PART-D-REPORT.md`.

- **Themes are season-scoped**: `dc_daily_theme.season_id` (the 500 NULL-season
  rows are the reusable CORPUS — never served, never deleted). ⚠️ The old
  `UNIQUE(theme_date)` + simple staging FK are GONE — replaced by unique
  `(season_id, theme_date)` + partial unique on corpus dates + the composite
  MATCH SIMPLE FK `dc_staging_theme_fk` (the 98 season-less C½ import rows skip
  it, documented). Run `34dd26f6` is superseded (DEC-3) — never resume it.
- **Worker = Vercel Node routes** (Myke's "vercel edge function" call, 2026-08-01
  — literal Edge can't run 60s batches): one engine
  (`src/lib/generation/worker.ts`), two triggers — staff `POST
  /api/lo/generation/worker` and cron `/api/cron/generation-worker` (*/10,
  `maxDuration=300`). Bounded slices; heartbeat + `phase_cursor` + honest
  counters checkpointed per batch; pilot = 1 puzzle/game (DEC-5) on the first
  globally-free date; zero-progress sweep → `failed_short` (stops + reports);
  full completion stamps `seasons.generated_at`. Generated rows are ALWAYS
  Draft/Unpublished with `public_id` NULL (trigger mints on publish, DEC-6).
- **Validation is server-side once** (`generation-logic.ts` pure +
  `generation-status.ts` loader): conditions 1–10 mapped onto the live model —
  slate = `season_games`→`game_catalog` live/runtime_key (Logo Match =
  `dead_game`, Myke re-confirmed it never existed); NEW `season_games.
  puzzle_count` (NULL = day count; `<` errors, `>` only WARNS — the global
  `UNIQUE(puzzle_type, go_live_date)` makes DEC-2 surplus unrepresentable in
  the v1 single-league bank); **theme-mix `sector_code`s ARE the D1–D23 codes**
  and are checked live against the Domain Registry (fail-soft to corpus).
- **Locked seasons reject config mutation AT THE DB** (`55P03` triggers on
  season_config + all three child tables) with ONE exemption: state-machine
  bookkeeping UPDATEs (`state/effective_from/effective_to/applied_at`) still
  pass so promote/apply_due survive a lock. Do not "tighten" that exemption —
  it keeps the hourly cron from aborting on locked seasons.
- **Tier 2 cases** `season.generate_pilot|generate_full|approve_pilot|
  approve_puzzles` → `generation-write.ts` (each re-derives the status before
  writing; one audit row, `domain='seasons'`). Approve calls
  `fn_dc_approve_puzzles(dates, actor)` with the SEASON's draft dates.
- **Alarms**: stall banner (heartbeat >30 min) + the bank-minimum alert (any
  configured game <14 days Published/Live ahead — AUTO-031's role, now real).
- **DEC-7 guard is a test**: `npm run test:generation-readonly` — Airtable
  access exists ONLY in `src/lib/generation/corpus.ts` and is GET-only; also
  asserts the worker never writes `public_id`/Published. Logic tests:
  `npm run test:generation` (17). Ports `src/lib/generation/{puzzle-schema,
  prompts}.js` are verbatim copies of the far287 lib (script stays for local use).
- **Critical path**: Hot Summer needs config → pilot (lands 2026-08-15; Aug
  3–14 are covered by the import) → approve → full (~147 puzzles) → approve →
  lock, before 2026-08-15. Needs Anthropic credit on the Vercel key.

## Messaging — captain broadcast + 1:1 DMs (CC-DC-MESSAGING-1.0, claude/dc-messaging-ad1e0b, 2026-07-31)

In-app messaging v1: captain → team broadcasts + open 1:1 DMs, with
block / report / mute. Migration `20260730000001_dc_messaging.sql`
(**APPLIED to prod 2026-07-29**, Myke-approved); authorization matrix
(18 cases) verified live against the branch preview with observed status
codes, fixtures cleaned to 0 rows.

- **Five tables, one conversation model.** `dc_conversations` has two
  CHECK-enforced shapes: `team_broadcast` keyed `(team_id, season_id)` (one
  channel per team per season, lazily created) and `direct` keyed by the
  ORDERED pair `(pair_low < pair_high)` — the partial unique index +
  `fn_dc_find_or_create_direct` RPC make find-or-create race-safe (verified:
  two concurrent first-sends → one conversation). `dc_messages` is
  append-only (soft delete via `deleted_at`; the API never SQL-DELETEs);
  `dc_message_blocks`, `dc_message_reports` complete the set. RLS deny-all,
  zero policies — NEVER add one (dc_sessions identity, no Supabase JWT).
- **`dc_conversation_members` is read/mute STATE ONLY — never the
  authorization source.** Authorization is derived per request in
  `authorizeConversation()` (`src/lib/messaging/server.ts`): direct → viewer
  is in the pair; broadcast → viewer has a non-pending `team_memberships`
  row for `(team_id, season_id)`. Denials collapse to 403 `not_permitted`
  (existence never leaks).
- **Captaincy is re-verified server-side on EVERY broadcast send/delete**
  (`teams.captain_id` re-fetched — captaincy rolls on leave; a cached value
  would be a security bug).
- **Blocks are stored one-way, enforced both ways** — either direction
  silences the pair (threads vanish from both inboxes, unreachable by id,
  sends → 403 `not_deliverable` with no block confirmation). Blocks do
  **NOT** suppress team broadcasts: blocking a teammate (even the captain)
  never cuts you off from team announcements.
- **Season lock deliberately does NOT block sending** — messaging is not a
  roster change. Do not "fix" this into a lock check (commented in the
  send path).
- **Rate limits** live in `src/lib/messaging/rules.ts` (pure, tested —
  `npm run test:messaging`): 10 broadcasts/team/24h (soft-deleting never
  refunds quota), 10 new DM threads/24h (counted against the OPENER),
  200 DMs/24h, 2000-char bodies. Enforced in `/api/messages` POST.
- **DM reach is OPEN to all players**; block is currently the only reach
  control. `/api/messages/directory` (handle prefix search, handle-only
  output) is therefore effectively a player directory for any signed-in
  user — accepted v1 trade-off, commented in the route. **Recommended
  fast-follow: a "who can message me" setting.**
- **Reports snapshot `body_snapshot` at report time** and survive message
  deletion; queue = `/league-office/reports` (the Rail's "Disputes & Flags"
  item, now live) + `/api/league-office/reports` (requireStaff; status
  triage only, deliberately not the Tier-2 audited-action funnel).
  Reporters only ever get `{ok:true}` — moderation state is never revealed.
- **`notification-preferences.ts` intentionally NOT extended** — v1 is
  in-app only. `direct_message` and `team_broadcast` are the RESERVED
  category ids for phase-2 email/SMS delivery.
- **Surfaces:** `/messages` inbox (two-pane ≥900px), `TeamBroadcastPanel`
  on the team page, the masthead **message dock** (below), and "Messages (n)"
  in the `SiteHeaderNav` gear menu (badge fetched via `?scope=unread` on
  /messages, /leaderboard, and the team page; the in-app masthead dock
  fetches its own total once on mount).
- **PostgREST gotcha (real bug caught live):** `dc_messages` has TWO FKs to
  `dc_subscribers` (`author_id`, `deleted_by`) — embeds must hint
  `dc_subscribers!dc_messages_author_id_fkey(...)` or every thread read
  silently returns empty.

### Messaging dock (CC-DC-MSG-DOCK-1.0, claude/dc-msg-dock-amt5yx)

Site-wide chat trigger + slide-down panel: a chat-bubbles glyph in BOTH
mastheads (`SiteHeaderNav.tsx` and the `HeaderIconNav` row in
`DailyChallenge.jsx`, between the @handle chip and the grid icon) opens a
dropdown of **Message my Captain · My Team · A Player · The Commissioner**;
choosing one slides `src/components/messaging/MessageDock.tsx` down from
under the masthead (~200ms, `prefers-reduced-motion` → none; Escape /
outside-click / trigger close it — never mid-send). Pure overlay: no route
change, no game-state writes, mounted as a masthead sibling so it can never
unmount a puzzle or trip the game-switcher confirm. Signed-out → no trigger.

- **The gold unread dot MOVED from the gear trigger to the chat trigger**
  (aria-label "Messages — n unread"); the gear keeps its "Messages (n)"
  item. This closed the old "lobby badge mirror" follow-up — the in-app
  masthead now shows the badge via the dock's own `?scope=unread` fetch.
- **Shared components, not forks (D8):** `ThreadPane` / `MessageRow` /
  `NewMessageSearch` were extracted from `MessagesApp.tsx` into their own
  files under `src/components/messaging/` — the dock and `/messages` render
  the identical thread/composer/search UI. `/messages` behavior unchanged.
- **`GET /api/messages?scope=commissioner` (D4):** resolves the League
  Office staff allowlist email (`league-office/constants.ts` STAFF — the
  source of truth, never a hardcoded uuid) → dc_subscribers by email
  (citext) per request. Valid session required (anon → 401). Returns
  `{available, subscriber_id, handle, is_self}`; no subscriber row →
  `{available:false}` → item disabled. Sends go through the ordinary DM
  path — normal rate limits and block rules apply.
- **`GET /api/messages?scope=captain` (D2):** fresh per-team captain
  resolution for the viewer's season teams. The dock re-resolves at menu
  open AND **on every captain-item send** (its "captain" target POSTs
  `to_subscriber_id` from a just-fetched resolution) — a captaincy roll
  between open and send lands in the NEW captain's thread, never the stale
  one. Do not "optimize" this into a cached id.
- **Menu derivation is pure + tested:** `src/lib/messaging/dock-menu.ts`
  (`npm run test:messaging`, now rules + dock-menu). D2/D3/D4 matrix: no
  teams → captain disabled ("Join a team first."), viewer captains every
  team → captain hidden, >1 eligible team → inline picker; non-member →
  My Team absent; commissioner unavailable → disabled, is_self → hidden.
  Hiding/disabling is never enforcement — every send re-authorizes
  server-side.
## League Office Game Library (CC-LO-GAME-LIBRARY-1.0, 2026-07-30)

`/league-office/game-library` — the extensible game catalog: status board, lifecycle
control, and which games are configured for which season. Ops note:
**`ops/2026-07-30-lo-game-library.md`**; Phase 0 investigation:
`docs/lo-game-library/PHASE-0-FINDINGS.md`.

- **⚠️ LIFECYCLE ≠ SEASON ASSIGNMENT (D1) — do not collapse them.** `game_catalog.
  lifecycle_state` (enum `game_lifecycle_state`: `new_idea → in_test → live → retired`)
  is **ONE state per game**. "Assigned to a season" is a **many-to-many relationship** in
  `season_games`, always **derived** for display, never stored as a state. All 7 live
  games are simultaneously Live *and* assigned to 4 seasons — a single-state model
  cannot represent that. Allowed transitions (server-enforced in `checkTransition`):
  `new_idea→in_test`, `in_test→live|new_idea`, `live→retired`, `retired→live`. There is
  deliberately **no `new_idea→live`**. Every transition requires a reason.
- **⚠️ D4 IS RETIRED (Myke, 2026-08-02) — THE SLATE NOW GATES SERVING.** It used to be
  advisory: `/api/challenge/today` selected on publish state alone and never read
  `season_config`/`season_games`. It now narrows the day's Live puzzles to the ACTIVE
  season's enabled games. `npm run test:advisory-only` is **replaced by
  `npm run test:slate-enforced` (13)** — replaced, not deleted, because the old guard
  asserted the served set could not change, which is now false. The new one keeps the
  structural half INVERTED (the serve route MUST reference the slate), so silently
  removing enforcement fails a test with the reason beside it.
  - **Two fail-safes, both load-bearing — do not "simplify" them away.** Enforcement only
    ever NARROWS a slate that resolved successfully; a null / empty / entirely-unmatched
    slate serves EVERYTHING. This is not defensive padding: **3 of 6 prod seasons have no
    active `season_config`**, so a naive implementation blacks out their lobby. The
    resolver (`season-slate-server.ts`) never throws, and `DC_SLATE_ENFORCEMENT=off` is
    the kill switch.
  - **Filtering is applied to the RESULT of `getLivePuzzles()`**, which makes it
    backend-agnostic — identical on the Airtable and Supabase paths, and independent of
    the `DC_PUZZLE_SOURCE` cutover.
  - **Resolution joins `game_catalog.runtime_key`, never `game_key`** (D3). `game_key` is
    a slug nothing joins on; using it would match nothing and look like "no slate
    configured" forever. Only a config in state `active` gates serving — never a draft or
    scheduled version.
  - **The client had to change too.** The lobby renders from the hardcoded `GAME_CONFIGS`
    array and the bank fills missing types from MOCK data, so filtering the API alone left
    all 7 tiles up serving mocks. `/api/challenge/today` now returns `slate`, and the
    lobby grid, `GameSwitcher` and the All Games menu all render through `seasonGames()`.
  - ⚠️ **Serving <7 games takes TWO edits.** Every config ships `games_per_day = 7`
    against 7 enabled games, so disabling one trips `games_per_day_exceeds_slate` and
    blocks promotion — `games_per_day` must be lowered in the season config editor too.
    That validator is deliberately unchanged.
- **⚠️ `short_code` and the Public ID prefix are TWO LIVE SYSTEMS (D8) — never derive one
  from the other.** `game_catalog.short_code` = RKL/SGD/STK/CIR/DKF/FRQ/BRF;
  `game_catalog.public_id_prefix` = RACK/SGNL/STAK/CIRC/FIBR/FREQ/BRIF, matching the
  `public_id` values `trg_dc_assign_public_id` mints. **Share links in the wild use the
  prefix.** Both are stored; neither is computed.
- **`runtime_key` is the join key the runtime actually uses (D3).** The serving path keys
  games by display name as free text (`dc_completions.puzzle_type`,
  `dc_daily_attempts.game_type`, `dc_solve_time_bands.game_type`,
  `dc_puzzle_bank_staging.puzzle_type`), while `game_key` is a snake_case slug **nothing
  joins on**. `runtime_key` names that orphan join so it is testable. Unique (partial
  index); a CHECK requires it for `live`. **`game_key` is never editable; `runtime_key`
  freezes once live** — both enforced by the `sanitizeCatalogPatch` whitelist and again in
  `updateGame`.
- **Editing a season's slate reuses the PR #120 state machine (D5).** `draft`/`scheduled`
  are written in place; **`active` is cloned + promoted** (`season_config_clone` → edit the
  draft → `season_config_promote`), which yields v+1 active with the prior version
  superseded. **Do NOT insert a second row already in state `active`** — that trips
  `season_config_one_active_uq` (recorded as "defect 3" for migration 20260730000001).
  `closed`/`superseded`/`cancelled`/locked seasons are refused.
- **⚠️ Every config ships `games_per_day = 7` against exactly 7 enabled games, so ANY
  unassign trips the `games_per_day_exceeds_slate` validator** and blocks promotion. The
  write path validates *before* promoting, discards the orphan clone, and reports the real
  finding. Lowering `games_per_day` belongs to the **season config editor** — this surface
  deliberately does not rewrite it as a side effect of a slate toggle.
- **D9 is a database trigger, not UI validation:** `trg_season_games_assignable` rejects
  assigning any game whose lifecycle is not `live`/`in_test`. It fires on INSERT and on
  UPDATE **only when `game_id` changes**, so retiring a game does not brick edits to its
  existing rows. Because `saveConfigBundle` replaces a slate by DELETE + INSERT, retiring
  an assigned game would make that slate unsaveable — so `checkTransition` refuses to
  retire while assignments exist and tells staff to unassign first.
- **Writes** go through the existing Tier 2 funnel: `executeAction` cases `game.create`,
  `game.lifecycle_change`, `game.update`, `game.reorder`, `game.season_assign`,
  `game.season_unassign` → `game-library-write.ts`, one `lo_audit_log` row each
  (`domain='game_library'`, populated `before`/`after`). A versioned assignment also writes
  `season.config_version_created` (target_type `season_config`). **`season_config_promote`
  self-logs — do not double-log it.**
- **Migrations `20260730000002` (lifecycle + trigger) and `20260730000003` (11-concept
  backlog seed) — APPLIED to prod 2026-07-30 (Myke-approved).** Both carry in-migration
  verification gates that raise and roll back on an unexpected count. Catalog is now **18
  rows: 7 `live` + 11 `new_idea`**; `season_games` unchanged at **28**. Seeded concepts are
  `is_active=false` so `loadGameCatalog()`'s default filter keeps them out of the season
  slate editor. `category` gained a new value **`spatial`** (Grid Lock, Mesh) — there is no
  CHECK constraint on `category`, so nothing needed extending.
- **RLS untouched (D10).** `game_catalog`, `season_games`, `season_config`,
  `season_difficulty_mix` all have **RLS disabled**; every read is server-side service-role
  (5 call sites, no anon/authenticated path). Logged as a separate security item — do not
  enable RLS as a side effect of this surface.
- Tests: `npm run test:game-library` (26) · `npm run test:slate-enforced` (13).
  `npm run build` green.

## League Office season configuration (CC-LO-SEASON-CONFIG-1.0, PR #120, 2026-07-30)

Commissioner-facing season config: create a season end-to-end without SQL, edit a
versioned **effective-dated** config, schedule a change for a future date, and read a
diffable version history. Full runbook: **`docs/lo-season-config/README.md`**.

- **Routes:** `/league-office/seasons` (index + scope/slate/version columns + row menu)
  · `/seasons/new` (4-step wizard — **nothing is written until step 4 submits**) ·
  `/seasons/[id]` (version timeline · effective-now · two-version diff · action bar) ·
  `/seasons/[id]/config/[configId]` (the editor, sections A–I). **11 `/api/lo/*` routes**,
  each independently re-verifying staff; every mutation writes ONE `lo_audit_log` row
  (`domain='seasons'`) with a mandatory reason. `season_config_promote` self-logs — do
  NOT double-log it.
- **⚠️ Migration `20260730000001_season_config_effective_dating_fix.sql` — APPLIED to
  prod 2026-07-30 (Myke-approved).** It repairs **four defects in the already-applied
  season_config_* functions**, found by exercising the real RPCs: (1) `promote()` ALWAYS
  threw — `set state = case … end` yields `text` and Postgres won't implicitly cast to
  the `season_config_state` enum (`42804`); (2) scheduling superseded the incumbent
  immediately, leaving the season with **no config in force** until the effective date;
  (3) `apply_due()` demoted + promoted in ONE statement via data-modifying CTEs, tripping
  `season_config_one_active_uq` (`23505`); (4) superseding at the same instant a version
  took effect violated `effective_to > effective_from`. **Defects 1 and 2 masked each
  other** — nothing could ever be promoted, so the scheduling path was never reached.
  Also hardened: two overdue scheduled versions → **latest wins**, older superseded.
  **Do NOT "simplify" `apply_due()` back into a single statement** — that is defect 3.
- **Editing rule (enforced at the API, not just the UI):** `draft`/`scheduled` are
  writable; **`active` is READ-ONLY and cloning is the only path** — that is what makes
  the version history trustworthy. A locked season (`seasons.locked_at`) rejects every
  config mutation with `423`. `sanitizeConfigPatch` is whitelist-only, so a client can
  never promote itself by PATCHing `state`.
- **Optimistic concurrency is a FINGERPRINT, not `updated_at`** — that column does not
  exist on `season_config`, and the child rows (games, mixes) carry no timestamps at all,
  so a row-timestamp guard could not detect a slate edit even in principle. The editor
  round-trips a hash over the config **and** its children; a concurrent write moves it →
  `409` + reload prompt.
- **Cross-season copy is NOT `season_config_clone()`.** That RPC resolves its source from
  its own `p_season_id` and writes back into the **same** season — aiming it at a source
  season would add a stray draft there and return an id for the wrong season. Same-season
  versioning still uses the RPC. The source pick also cannot be a PostgREST `order`:
  sorting by the enum puts `draft` **first** and would copy a stale draft over the live
  config (use `pickFocusConfig`).
- **Catalog-driven slate:** rendered from `game_catalog` merged with `season_games`, so
  an 8th puzzle type appears with **zero code change**. Theme hierarchy comes from live
  `dc_daily_theme` — public labels only, never D-codes.
- **Cron** `/api/cron/season-config-apply` hourly at **:05** → `season_config_apply_due()`.
  An audit row is written ONLY when something actually flipped.
- **Verified:** 17-assertion harness (promote-now · schedule · incumbent stays live during
  the wait · cron flip · exactly-one-active · idempotent re-run · validation refusal ·
  two-overdue) all PASS — run pre-apply AND again against the **deployed** functions,
  inside `BEGIN … ROLLBACK` (0 test rows persisted; 4 seasons / 4 configs / 1 active
  unchanged). Advisor: **no new findings** — the `function_search_path_mutable` WARN and
  the `season_config` `rls_disabled_in_public` ERROR are pre-existing (the untouched
  `season_config_clone`/`_validate` carry the same WARN). `npm run test:season-config` (22).
- **Known gaps:** child writes are **not transactional** (PostgREST cannot do
  multi-statement transactions — a mid-sequence failure returns an explicit "reload before
  editing further" rather than pretending atomicity); `conferences` is empty so the
  conference scope option is disabled; Thread-level theme allocation is stored/read but the
  editor exposes Theater + Sector.

## Game icon art refresh (CC-DC-ICON-REFRESH-1.0, feat/dc-icon-refresh, 2026-07-30)

**One-time upgrade, and it supersedes FAR-394's per-game color decision.** The
seven game icons were hand-drawn inline SVG (Ch.09b geometry, recolored to jewel
tones by FAR-394 two days earlier). They are now **raster art**, authored outside
the repo. The "do not recreate the icons" rule in the cosmetic-buff section still
stands for everything after this pass.

- **Art is a build artifact, not code.** `scripts/build-game-icons.mjs` crops the
  1280² masters to the 1024² tile at `(128,50)` and emits `public/icons/games/`:
  `<slug>-tile-{128,256}.png` (label cropped — every surface already renders the
  game name as HTML text) and `<slug>-share.png` (640², label baked in, for the
  share card). Don't hand-edit the PNGs; re-run the generator. `sharp` is
  deliberately **not** a project dependency — it's a throwaway install (see the
  script header), so `next build` is unaffected.
- **Slugs follow routes, not labels.** Three masters carry a shorter baked label
  than the game key: `SIGNAL`→`Signal Drop`, `FIBER`→`Dark Fiber`,
  `THE CIRCUIT`→`Circuit`. Accepted by Myke; the share card reads "SIGNAL" for
  Signal Drop. Signal Drop's *glyph* also contains the word SIGNAL (it's the
  word-search answer), visible beside the HTML label at 64px — also accepted.
- **FAR-394 jewel tones are retired** (Myke-approved 2026-07-30). `GAME_ACCENT` is
  still the single source of truth and still `{accent, deep, glow}`, so
  `TodaysSignalCard` and the lobby hover glow are unchanged in shape. What the
  accent *means* changed: it used to BE the pictogram ink drawn on the forest
  tile; the pictogram is now baked art, so the accent only drives the hover glow
  and the Signal card.
- **The accents are NOT each icon's dominant color, on purpose.** Three masters
  are predominantly cyan; taking each one's modal color collapsed Signal Drop /
  Circuit / The Brief to Δ5–Δ20 and failed FAR-394's distinguishability guard,
  and Dark Fiber's core violet read 2.56:1 on forest (min 3). Each accent is
  therefore drawn from a **different real color already inside its own master** —
  Signal Drop its red waveform, The Brief its magenta highlight rows, Dark Fiber
  its lighter violet halo. **No icon was recolored.** `npm run test:contrast` is
  **29/29, closest pair Δ70**. Three mirrors must stay in sync: `GAME_ACCENT`
  (GameIcon.jsx), `--color-game-*`/`--color-neon-*` (globals.css), and the gate's
  own copy in `scripts/contrast-check.mjs`.
- **Corner geometry:** the masters have opaque `#1a1a1a` corners (no alpha) and a
  baked ~8.6% radius. The tile container's 20% radius + `overflow:hidden` clips
  them away — don't drop the container radius below ~10% or the dark corners
  reappear on the cream lobby cards. `boxSizing:border-box` on the tile is load-
  bearing: without it the 1px hairline renders the art `(size-2)×size`, oblong.
- **Removed:** `GameIconDefs` (shared SVG `<defs>`, no longer referenced) and
  `src/components/gameIconSvg.js` (the share-card SVG mirror FAR-394 required —
  there is no longer a second copy of the geometry to keep in sync).
  `buildShareIconBlob` now fetches the pre-rendered PNG instead of rasterising SVG
  on a canvas, which removes the canvas-taint and `toBlob`-availability paths.
- **Verified:** `next build` green · `npm run test:contrast` 29/29 · ESLint
  identical to the `origin/main` baseline (68 problems / 31 errors / 37 warnings)
  · 21/21 assets serve `200 image/png` · live headless pass on `/` and `/challenge`
  (7/7 icons, 0 broken, 0 console errors, 0 404s) plus in-game header + switcher.
- **Not touched:** `design-reference/faraday-daily-challenge-lobby.html` keeps the
  original pictogram geometry as provenance. League Office game-dot neons
  (`src/lib/league-office/constants.ts`) remain a separate internal registry —
  still the follow-up FAR-394 flagged.

## Legal pages · LLC footer · signup clickwrap (CC-DC-LEGAL-1.0, claude/legal-terms-privacy-footer-05ytxi, 2026-07-30)

**Operating entity = `Faraday Intelligence LLC`, a Minnesota limited liability
company.** That exact string is the attribution everywhere — footer notice and
both documents. Product names carry ™ in legal copy: Faraday Intelligence™,
Faraday Daily Challenge™, Jurisdiction Watch™.

- **Routes: `/terms` and `/privacy`** — two separate pages, both **static site
  content with the copy inline in the page component** (no CMS, no Airtable, no
  Supabase, **no new dependency** — the repo still ships only next/react/react-dom).
  The old combined `/legal` placeholder is now a **`permanentRedirect("/terms")`**
  (D1: replaced-with-`/terms`, chosen over an index page because only two nav
  links pointed at it). Keep `/legal` as a redirect — do not delete it.
- **Effective-date convention:** one `effectiveDate` literal per page component,
  currently **July 30, 2026**. ToS §7 / Privacy §10 promise that a material change
  is signalled by bumping it — so **edit the literal in the page, never a shared
  constant**, and bump it whenever the text changes materially.
- **Shell** `src/components/LegalDocument.tsx` — SiteHeaderNav + title + effective
  date + sibling cross-link, with the section/paragraph/list typography applied
  once via arbitrary-variant classes. Contact route is the **Feedback page**
  (`/help/feedback`), never a raw email address.
- **Footer** `src/components/SiteFooter.tsx` — `© 2026 Faraday Intelligence LLC.
  All rights reserved. · Terms · Privacy`. Baked into `DcStubPage` + `StubPage`
  (so every stub inherits it) and added per-page to the 18 `SiteHeaderNav` routes,
  `/live-agent`, `/jurisdiction-watch`. Three surfaces carry a **hand-rolled twin**
  instead, because they don't style from the Tailwind `@theme`: the dark in-app
  shell at the bottom of `DailyChallenge.jsx` (covers lobby + all 7 games +
  account + gate; flips light/dark by `screen`), the storefront `/` footer, and
  the two `/library` forest footers. **Edit all four when the notice changes.**
  Not reached, deliberately: `/league-office/*` (staff-only internal), `/auth`
  (transient verify screen), the pure redirects (`/legal`, `/notifications`,
  `/academy`, the 7 per-game routes), and `/api/*`.
- **Clickwrap** — "By continuing you agree to the Terms of Service and Privacy
  Policy." rendered **immediately under the submit button** in
  `src/components/OTPGate.jsx` (the live registration flow: email → `send-otp` →
  `verify-otp`; mounted by `DailyChallenge.jsx`, `/account`,
  `/account/notifications`). D4: adjacent assent, **no checkbox**. Links open in a
  new tab so an in-progress sign-up is never lost. `src/components/SocialGate.tsx`
  (the `register-with-magic-link` caller) got the same line, but note it is
  **imported by nothing** — dead code kept in tree. **No auth logic, edge
  function, schema, or RLS was touched.**
- **No cookie-consent banner (D6), and that is a verified finding, not an
  assumption:** the repo has zero third-party analytics/ad trackers — no gtag,
  GTM, `@vercel/analytics`, PostHog, Segment, Plausible, or pixel. If one is ever
  added, the banner question reopens.
- **Verified:** `npm run build` green · `npm run test:contrast` 29/29 · headless
  pass over `/terms /privacy /legal /challenge /account /leaderboard
  /help/feedback` — footer on all 7, clickwrap on the `/account` gate, `/legal`
  308s to `/terms`, **no console errors from these routes** (the only console
  noise is the sandbox's blocked Google Fonts + the 500s from unset local
  Airtable/Supabase env). ESLint unchanged: same 2 pre-existing errors before
  and after.

## League Office Announcements → in-app player banner (claude/new-session-ilg5cd, 2026-07-29)

Commissioner-authored **rich-text broadcasts** rendered as a dismissible banner in
the Daily Challenge shell. The **existing** sidebar "Announcements" item (which was
disabled with a `SOON` badge) is now live — **no second "Broadcast" nav entry**;
"broadcast" stays internal/table/action vocabulary and the send-button verb.

- **Schema** `20260729000002_lo_broadcasts.sql` (**APPLIED to prod 2026-07-29**,
  Myke-approved): `lo_broadcasts` (body_html/body_text/cta/severity/starts_at/
  expires_at/created_by_email/revoked_at) + `lo_broadcast_dismissals`
  (PK `(broadcast_id, subscriber_id)`). Both **RLS deny-all, no policies** — DC
  players hold no Supabase JWT (identity is the custom `dc_sessions` token), so an
  `auth.uid()` policy could never fire and an anon SELECT would leak staged rows.
  Approved 2026-07-29; visibility is enforced in the route instead.
- **Sanitizing is server-side at WRITE time, non-negotiable.**
  `src/lib/league-office/sanitize-html.ts` (hand-rolled — **zero new deps**; the
  repo ships only next/react/react-dom). Allowlist `p,br,strong,b,em,i,u,ul,ol,li,a`
  + `a[href,title]`, href schemes **https:/mailto: only**; disallowed tags are
  stripped (content kept) except script/style/iframe/svg/… whose content is dropped
  too; entities are decoded before the scheme check (kills `&#106;avascript:`);
  raw payloads >2,000 chars rejected. **`lo_broadcasts.body_html` always holds the
  sanitized output — the raw payload is never stored**, and `body_text` is derived
  from the sanitized html. The composer's live preview re-runs the same pure module
  client-side for PRESENTATION only (never the security boundary).
- **Write path = the existing Tier 2 funnel**: `broadcast.send` / `broadcast.revoke`
  cases in `executeAction` → one `lo_audit_log` row each (`domain='comms'`,
  `after` carries the sanitized body + recipient count, `reversible=true`; revoke
  writes `reverts_id`=send row **and** stamps `reverted_by` back on it so the Audit
  Log shows "Reverted" instead of a dead Revert button). A Revert clicked on a send
  row routes to the same revoke. Non-staff → 403 from `/api/league-office/action`.
- **Player path** `/api/broadcast`: GET returns the single most recent live,
  non-dismissed broadcast (`order=starts_at.desc&limit=1` — **query rule, not a DB
  constraint**, so a future-dated one can be staged); POST writes one dismissal row
  keyed to the **session-resolved** subscriber_id, never a body-supplied one.
  No token → no banner and no write. `BroadcastBanner` mounts between the masthead
  and `<main>` in `DailyChallenge.jsx` (`/challenge` only, per scope);
  `BroadcastBannerView` is shared with the composer preview so staff see exactly
  what players see.
- **Audience** = `dc_subscribers.active=true`, resolved at read time — **no
  fan-out table**, no per-team/per-season targeting (v1).
- **Validated live 2026-07-29** (2 throwaway subscribers + 5 broadcasts, all cleaned
  up — 0 rows left): 3 live candidates → **exactly 1 banner**, the newest (AC 8);
  expired + revoked never returned (AC 4/5); **A's dismissal did not affect B**, and
  a replayed dismiss stayed 1 row (AC 3); revoking what B still had showing dropped
  B to the next live one (revoke is global). `severity` CHECK rejects off-list values;
  **anon SELECT returns 0 rows** (deny-all holds). `get_advisors` (security): both new
  tables raise ONLY the intended `rls_enabled_no_policy` INFO — no new ERROR/WARN.
- Tests: `npm run test:broadcast` (28). `npm run build` green.

## Faraday Signal — Brief pilot (FAR-385, claude/faraday-signal-brief-pilot-393v91, 2026-07-29)

Daily "Faraday Signal" items (headline + body + optional source link), authored
**directly in Supabase** — table **`dc_daily_signal`** (migration
`20260729120000…`, **APPLIED to prod 2026-07-29**; RLS deny-all like every
`dc_*` table — NEVER add an anon/authed policy). No new Airtable coupling.
Docs + QA screenshots: `docs/far385-faraday-signal/README.md`.

- **Matching runs in the sync-day-content cron (05:10 UTC), never at request
  time.** `src/lib/signal-matcher.ts` (`matchSignalsForDay`, pure,
  `npm run test:signal-matcher`, 11 tests) scores per (puzzle, signal):
  pin override (`pinned_for_date` [+ optional `pinned_puzzle_type`] wins
  outright, latest `updated_at` on collision) · sub-domain +10 · domain +5 ·
  tag +2 · recency tiebreak. Tiers: ≥10 → `matched` ("Related Signal");
  else any published signal in the 3-day window (`signal_date` ∈
  [serve−2, serve]) → `lead` ("Elsewhere in the Sector"); else `none` → no
  card. **All 7 games get `matched_signal_id`/`signal_match_tier`/denormalized
  `signal{…}` in `dc_daily_page_content.puzzles[*]`** (jsonb shape change only,
  no migration; sync route decorates after `buildDayContentRow`, fail-soft to
  tier `none` so day pages never lose their sync to the signal layer).
- **Serve = the Take pattern:** `/api/challenge/today` `fetchTodaysTakes` now
  also attaches `puzzles[type].signal` `{tier, headline, body, source_url,
  source_label, signal_date}` — still one Supabase read, no client fetch. Like
  the Take, it rides the pre-solve payload but is rendered ONLY on the
  completion screen (non-spoiling by construction — no answer material).
- **Render:** `TodaysSignalCard.tsx` (self-contained; FAR-394 accent passed as
  prop) mounted in `ScoreCard` below `FaradaysTake`, gated by
  **`SIGNAL_ENABLED_GAMES = new Set(["The Brief"])`** in `DailyChallenge.jsx` —
  CC-FAR385-2 adds Signal Drop/Rackl by adding strings there. `none`/missing →
  renders nothing (no placeholder). All 7 ScoreCard call sites pass
  `signal={puzzle.signal}`.
- **Metadata reality (2026-07-29):** CC-1 landed same-day (see the
  CC-DC-SUPABASE-SERVING section below) but `DC_PUZZLE_SOURCE` is unset in
  prod → sync source is Airtable, whose Domain/Sub-Domain links are
  unpopulated (FAR-178, Myke) — so puzzles carry only `topic` + `puzzle_name`;
  the matcher accepts exact label-vs-topic matches meanwhile, and structured
  `matched` is effectively pin-only until the links land. `day-content.ts`
  gathers `domain_name`/`sub_domain` public labels fail-soft on the Airtable
  path; the staging path resolves `domain_name` via `resolveDomainName` and
  leaves `sub_domain` null (staging stores D#.# codes; no code→public-label
  map exists yet — flagged cutover gap). Signal `domain`/`sub_domain` are
  **IDF 4.0 public labels only, never D-codes**.
- **Seeded 2026-07-28** (3 rows, `source_label='seed'`): live 07-28 row
  decorated via the real matcher — Brief `matched` (pin), others `lead`;
  anon-key read of `dc_daily_signal` = 0 rows; advisor: only the intended
  `rls_enabled_no_policy` INFO. Playwright QA: matched/lead/none/other-game
  states all correct. `npm run build` green.

## DC serving: Airtable → Supabase (CC-DC-SUPABASE-SERVING-1.0, claude/dc-supabase-serving-migration-01yg02, 2026-07-29)

The Daily Challenge serving path is being repointed onto
**`dc_puzzle_bank_staging`**, behind **`DC_PUZZLE_SOURCE`** = `airtable`
(default) | `supabase` — the facade `src/lib/puzzle-bank.js` picks per call;
the 3 routes (today/guess/rotate) and the day-content sync all switch together.
Full runbook + phase status: **`docs/dc-supabase-serving/README.md`**.

- **Schema (migration `20260729000001…`, APPLIED to prod 2026-07-29):**
  `public_id` (unique; minted by `trg_dc_assign_public_id` ONLY on the first
  transition into Published/Live/Retired — drafts never carry one; format
  `TYPE4-YY-MM-DD-NNNNN`, GLOBAL `dc_public_id_seq` seeded at 365 = Airtable
  max 00364 + 1), `approved_by/approved_at`, `(published, go_live_date)` index.
  `theme_date`/`hint_*`/`answer_key` are now nullable ONLY for imported rows
  (`airtable_record_id` set) — the `dc_staging_import_or_complete` CHECK still
  requires them for generated rows (synthetic dc_daily_theme rows were rejected:
  theme copy is subscriber-facing).
- **Rotation = `fn_dc_rotate_live_set(date)`** — ONE transaction, exact
  AUTO-128 semantics (promote Published+today first, retire Live+strictly-before),
  idempotent; the Airtable rotator's partial-failure mode no longer exists.
  **Approval = `fn_dc_approve_puzzles(date[], actor)`** — the ONLY
  Unpublished→Published path; nothing auto-publishes. Both RPCs service-role
  only. RLS stays deny-all — NEVER add an anon policy (rows carry answers).
- **`src/lib/supabase-puzzle-bank.js`** mirrors airtable-puzzle-bank's 4 exports
  exactly; `puzzle_content` is jsonb (never JSON.parse); `answer_key` is never
  selected on the serve path; Signal Drop still routes through
  `toPublicSignalPuzzle`. Tests: `npm run test:puzzle-bank` (10).
- **State (2026-07-29):** flag unset in prod (= airtable, behavior unchanged).
  Today's 7 Live rows pilot-imported to staging; parity verified deep-equal on
  all 7 types (jsonb key reordering is the one accepted delta class). Full
  373-row backfill (`scripts/dc-migrate/backfill-airtable-to-staging.mjs`,
  dry-run default) + flag flip + Airtable-path deletion are the remaining
  Phase-5 ops steps — run the runbook in order. CC-2 (fill the bank) sequences
  first.

## Daily Challenge editorial palette (FAR-394, claude/daily-challenge-editorial-palette-9tvxzv, 2026-07-28)

Moved the DC from raw neon-on-dark toward Faraday's institutional editorial
palette — **color tokens only** (spacing/type/layout are FAR-395). Runs BEFORE
FAR-395 per the ticket so layout primitives build against final styling; both
touch `DailyChallenge.jsx`, so coordinate if run in parallel.

- **Per-game differentiator: raw neon → one desaturated jewel tone per game.**
  Single source of truth is now **`GAME_ACCENT`** in `src/components/GameIcon.jsx`
  (`{accent, deep, glow}` per game): Rackl teal `#2F9C8B` · Circuit sapphire
  `#4C90BD` · Dark Fiber amethyst `#9A74C0` · Signal Drop garnet `#C86A85` ·
  Frequency rust `#C06A3C` · The Stack bronze `#A08A3A` · The Brief olive
  `#7CA34A`. `GAME_NEON` is kept as a back-compat alias (`{neon,glow}` → accent).
  The pictogram fills (GameIcon.jsx), the **share-card SVG mirror**
  (`gameIconSvg.js` — MUST stay in sync), the lobby hover glow, and the
  `globals.css` `--color-game-*`/`--color-neon-*` mirror all derive from these.
  **These per-game values are a PROPOSED design pass** — the ticket asks to
  confirm final values with Myke/design; The Stack (bronze) is the one adjacent to
  gold and most worth a look.
- **Surfaces standardized on Warm White `#F8F5F0`** (was the near-identical Warm
  Cream `#EEE6DA`): `C.cream` in `DailyChallenge.jsx` and `SiteHeaderNav.tsx` is
  now an alias === `white` (avoids re-touching every ref) and the Rackl sample
  `textColor`s were repointed. Warm Cream stays in `globals.css`
  (`--color-warm-cream`) for the homepage editorial double-rule + League Office —
  both out of scope, untouched.
- **Accessibility:** `scripts/contrast-check.mjs` extended → **29/29 WCAG 2.1 AA**;
  adds warm-white surface pairings + each jewel ≥3:1 on the forest tile (they are
  `aria-hidden` decorative graphics, not text) + a jewel/gold/sage
  distinguishability guard (Δ≥40; closest pair Stack↔Gold Δ66). Run
  `npm run test:contrast` after any color edit.
- **Verified:** `next build` green; visual QA screenshotted at desktop (1440) +
  mobile (390), lobby + in-game. Report + full token table:
  `docs/far394-editorial-palette/qa-report.md`. League Office game-dot neons
  (`src/lib/league-office/constants.ts`) are a separate internal registry, left
  as-is (staff-only, out of the lobby+games scope) — flagged as a follow-up.

## Faraday's Take on completion (FAR-389, claude/faraday-take-completion-tquznw, 2026-07-28)

Reconciles the first-cut Take (shipped in "Launch backlog 1–3") with the full
FAR-389 ticket. Full spec: **`docs/far389-faradays-take.md`**.

- **Take source = a dedicated `Faraday Take` field** (multilineText), SEPARATE
  from the per-question `explanation` keys inside `Puzzle Content` and from the
  (non-existent) `Answer Explanation` concept. Confirmed 2026-07-28 against the
  live Puzzle Bank: **none of `Faraday Take` / `Answer Explanation` / `Take
  Byline` exist yet** — so no field collision. **BLOCKED on Myke** to add
  `Faraday Take` (+ optional `Take Byline`) manually in Airtable; the code reads
  them **by name** (`day-content.ts`) so they light up with no redeploy. Do NOT
  write the schema via API (canonical bank rejects it).
- **Voice by game type** — `src/lib/faradays-take.ts` `TAKE_VOICE_BY_TYPE`:
  Gilbert Faraday (Rackl · The Stack · Dark Fiber · Frequency), Mach Eigen
  (Circuit · The Brief · Signal Drop). `resolveTakeByline` = override → voice →
  Gilbert. The `Take Byline` field overrides per puzzle.
- **Fallback, never blank** — when no Take is authored, the win screen surfaces
  the puzzle's own per-question `explanation` (`deriveTakeFallback`) in PLAIN
  (non-italic, unsigned) styling. Derived client-side from content the browser
  already has → works day one, no field/store needed. Only Circuit/Brief/
  Frequency carry explanations; the other four show nothing until authored.
- **Render:** `FaradaysTake.tsx` (voiced italic-serif Take + byline · plain
  fallback · else null), threaded through `ScoreCard` for all 7 games. Read path
  unchanged in shape: `day-content` sync → `dc_daily_page_content` →
  `/api/challenge/today` (`fetchTodaysTakes`), now reading `Faraday Take` not
  `Answer Explanation`. The FAR-287 Answers page keeps `Answer Explanation`.
- **Recurring cost flagged:** every new puzzle needs a Take authored in Airtable
  (else fallback). No AI auto-drafting (out of scope). Tests: `npm run test:take`
  (9). `npm run build` green.

## Daily Challenge domain = faradaydailychallenge.com (claude/dc-canonical-domain, 2026-07-28)

**The Daily Challenge is canonical on `faradaydailychallenge.com` (+ `www`).** Every
subscriber-facing DC link now uses it: the in-game share card + team invite
(`SITE_URL`/`DC_URL`/`SHARE_URL` in `DailyChallenge.jsx`), the `/share` hub, the
`/leaderboard` share text, and the **auth magic-link base** (`MAGIC_LINK_BASE` in
`supabase/functions/register-with-magic-link` → `…/auth`, so the session is set on
the same origin the player uses). This **amends the FAR-119 invariant** that had
`faradaydailychallenge.com` 301-ing to `faraday-intelligence.ai/daily-challenge`.
The **storefront / brand site + the other 7 products stay on `faraday-intelligence.ai`**
— only DC-facing URLs moved.

- **Two operational prerequisites, both outside the repo:**
  1. **Vercel:** `faradaydailychallenge.com` (+ `www`) must be attached to the
     **`v0-faraday-daily-challenge-n2u5`** project and **follow current production**.
     It was found (2026-07-28) pinned to a stale pre-#101 deployment
     (`dpl_AHvf9Hkq…`) — which is why the domain showed the old "Coming soon"
     glossary while `faraday-intelligence.ai` served the finished page. Repoint /
     un-pin it in the Vercel dashboard.
  2. **Supabase:** redeploy `register-with-magic-link` so the new `MAGIC_LINK_BASE`
     takes effect (merging the code alone does nothing — edge fns deploy separately).
     One-time: subscribers who authed on the old origin will re-auth on the new one.
- The branded root opens the lobby. As of **CC-DC-CANONICAL-DOMAIN-1.0** that is
  `resolveHostRoute` (`src/lib/hosts.ts`) plus the host-conditioned `/` → `/challenge`
  rewrite in `next.config.ts`. The stale `vercel.json` rewrite pointing at
  `/daily-challenge` is not what serves it — see that section before touching either.

## ⚠️ League Office auth kill-switch (owner-requested, 2026-07-28)

The League Office staff gate can be fully **disabled** with one env var:
`NEXT_PUBLIC_LEAGUE_OFFICE_OPEN=1` (or `true`). When set, both the client
`StaffGate` and the server `requireStaff()` bypass all session/allowlist checks and
grant commissioner access to **anyone** with the URL — on the public production
domain. This exposes player PII and the destructive Tier 2 actions (reset season
scoring, pause accounts, …). A red "Authorization is DISABLED" banner renders while
it's open, and any audited write is attributed to `auth-disabled@league-office.local`.

- **Default (env unset) = gate fully enforced** (mykemiller@gmail.com only), exactly
  as before. Merging the code alone changes nothing.
- **Open it:** set the env in Vercel + redeploy. **Restore it:** delete the env +
  redeploy (`NEXT_PUBLIC_` is inlined at build, so a redeploy is required either way).
- One `NEXT_PUBLIC_` flag drives both layers, so you can't open one and forget the
  other. Helper: `isLeagueOfficeOpen()` in `src/lib/league-office/constants.ts`.

## Intelligence Readiness rewards (FAR-393, claude/intelligence-readiness-streak-lsaa9m, 2026-07-28)

The daily play **streak** is reframed subscriber-side as **"Intelligence Readiness"**
and now pays out **real Faraday tokens** at milestones. Rename + reward layer only —
the streak counter and its scoring multiplier (`calcScore`/`getStreakMultiplier`,
`dc_subscribers.play_streak` written by `complete-puzzle`) are **unchanged**. Phase-0
investigation + final design: `docs/far393-intelligence-readiness/PHASE-0-FINDINGS.md`.

- **Source of truth = `dc_subscribers.play_streak`** (NOT `leaderboard_daily.streak`,
  which is a denormalized mirror). Timezone anchor = `America/Chicago` (server-computed).
- **One Faraday wallet = `live_agent_token_ledger`**, keyed to `dc_subscribers.id`.
  Migration `20260728120000_far393_readiness_rewards.sql` (**APPLIED to prod
  2026-07-28**) adds a **durable `bonus_balance`** (survives the monthly plan reset;
  spent before plan balance; **spendable by the free tier** — so earned tokens buy real
  Live-Agent answers). `token_transactions` is NOT used: its FK points at the empty
  `subscribers` table, so it can't key a DC player (and its `CHECK`s reject
  `tokens_burned<0` / `kind='streak_grant'`).
- **Grant path = `dc_grant_readiness_reward(subscriber, threshold)`** (SECURITY DEFINER,
  the ONLY sanctioned write). Server-verifies `play_streak` against the DB (never trusts
  the client), enforces **no pre-ship backfill** (`run start = last_day−(streak−1) ≥
  epoch 2026-07-28`) and **abuse caps**, credits `bonus_balance`, logs to
  **`dc_streak_grants`** (RLS deny-all; audit + idempotency). `/api/score` calls it after
  `complete-puzzle` when the new `playStreak` is exactly 5 or 10, and returns
  `readinessReward` only when a grant fired.
- **Ladder:** 3-day = cosmetic "Readiness: Building" (no wallet write); **5-day = +1
  token** (cap 1 / rolling 30 days); **10-day = +3 tokens** (cap 1 / calendar week — the
  FAR-393 "Friday brief" tier was **descoped** to a token grant, no brief-unlock model
  exists). Token amounts (1/3) provisional.
- **`live_agent_debit` rewritten** to spend `bonus_balance` first and let any tier spend
  it; monthly reset still only touches the plan `balance`. No edge-fn deploy (it's a
  Postgres RPC via PostgREST).
- **Copy rename** across `DailyChallenge.jsx`, `/account`, `/account/notifications`
  (label only — `streak_at_risk` key is a fixed contract), `/challenge/answers`,
  `/help/[topic]`, `/merch`, `OTPGate`, `teasers` — no subscriber-facing "streak" wording
  remains. `league-office/*` (internal admin) intentionally unchanged.
- **Validated live** (throwaway subscriber, cleaned up): 5→+1, 30-day dup blocked,
  real-fn pre-ship blocked, 10→+3, weekly dup blocked, free-tier bonus debit + idempotent
  replay + drain-to-`not_entitled`. `get_advisors` (security): only the intended
  `rls_enabled_no_policy` INFO on `dc_streak_grants`; both new fns set `search_path`; **no
  new RLS gaps**. `npm run build` green.

## Merch product preview grid (CC-DC-MERCH-1.0, claude/merch-product-grid-v4u07i, 2026-08-02)

`/merch` still renders through `DcStubPage` ("Coming soon" — no cart, no pricing,
no Stripe) but now carries a **static 3-tile product preview grid**: Faraday Cap ·
Faraday Academy Polo · Faraday Academy Quarter-Zip.

- **The product list is a hardcoded `PRODUCTS` array at the top of
  `src/app/merch/page.tsx`** — no CMS, no Airtable, no data layer. A fourth item
  is one object plus its `<slug>.webp`/`.jpg` pair in **`public/merch/`**
  (1200×1200, trimmed and centered on white, ~6% pad, webp q88).
- **First `next/image` call site in the repo.** `GameIcon.jsx` deliberately uses a
  raw `<img>` (its comment explains why: no gain at ≤64px) — that stays. Local
  `/public` files need **no `next.config.ts` change**; don't add one.
- **The tiles are `aspect-square` + `fill` + `object-contain`**, so every tile is
  uniform and reserves its own space (no CLS) regardless of the source photo's
  aspect. The supplied art was three off-spec screenshots at three different
  sizes; they were trimmed/padded/squared before commit. Don't hand-edit the
  webp/jpg — re-derive from the masters.
- **⚠️ Two spacing/contrast gotchas, both deliberate — don't "clean them up":**
  the disclaimer uses `mb-6` on the `<ul>` rather than `mt-*` on itself, because
  `DcStubPage` wraps children in `space-y-3` whose sibling selector outranks a
  plain margin-top utility; and it uses `text-near-black/70`, not the `/50` used
  for muted chrome elsewhere, because `/50` measures **3.46:1** at 11px and fails AA.
- **Known pre-existing a11y defect, NOT introduced here:** `DcStubPage`'s
  "← Back to the Daily Challenge" link is `text-near-black/50` at 11px = **3.46:1**,
  a serious axe `color-contrast` violation on **every** stub page (`/about`,
  `/share`, …), and the one remaining violation on `/merch`. One-word fix
  (`/50` → `/70` in `src/components/DcStubPage.tsx`) — left alone because it is
  outside this task's file scope and would restyle ~18 pages.
- Verified: `npm run build` green · `npm run test:contrast` 29/29 · ESLint clean on
  the route · headless pass at 375/768/1440 (1-up / 2-up / 3-up, no horizontal
  scroll, 0 broken images, 0 missing alt, webp served via the image optimizer) ·
  `prefers-reduced-motion: reduce` → no hover transform · back-link focus ring is
  the global 2px gold `a:focus-visible`.

## Daily Challenge header — icon-dropdown nav (feature/header-icon-nav)

> **FDY-445 (CC-BRAND-MASTHEAD-1.0) supersedes the wordmark/status layout below.** The forest bar is the
> vendored shared masthead `src/lib/faraday-masthead/` 1.1.0 (+ `faraday-gate` 1.2.0 beside it, FDY-460) — **never edit
> either vendored copy**; re-vendor from the Workbench package (`npm test` runs `check-drift.mjs`). DC passes
> `appName="Daily Challenge"`, `homeHref="/challenge"`, the @handle + score chips as `context`. The dock + five
> dropdowns live in `<AppBar overflow="visible">` (never re-add a local `.fm-appbar-in` override); their CSS is ONE copy in `src/components/dcAppBarStyles.ts` (AppBar colours are
> asserted in `scripts/contrast-check.mjs`). Menu items/links are still edited in `buildHeaderMenus` /
> `buildSiteMenus`. Predicts + `/intelligent-alert` wear the same masthead. Evidence: `docs/brand/FDY-445-masthead.md`.

The masthead in `src/components/DailyChallenge.jsx` uses an **icon-dropdown** nav:
wordmark ("Faraday" / "DAILY CHALLENGE") flush left (no BrandMark tile; clickable
→ lobby), the ambient status (handle + Today's/Season Total Score, hidden ≤430px)
and **five right-aligned icon triggers** — **All Games (grid) · Help & Feedback (?)
· Compete (trophy) · Account (gear) · More Faraday (hamburger)** — each opening a
click-toggle dropdown (design-review menu structure, 2026-07-02):

- **All Games** = the 7 games in lobby-grid order (`GAME_CONFIGS` in-app;
  `DC_GAMES` in SiteHeaderNav → `/challenge?game=<type>` deep-links; keep in sync).
- **Help & Feedback** = Hints / Tips and Tricks / Questions (+ the FAR-287
  "TODAY'S CHALLENGE" group) — the `/help/*` stubs are served by the single
  dynamic route `/help/[topic]`. **Glossary / Report a Bug / Feedback moved to
  the gear (Account) menu (Myke, 2026-07-03)** — same `/help/*` hrefs, shown in
  both the authed and signed-out gear states, below a divider.
- **Compete** = Leaderboard — Today / Leaderboard — Season (both `/leaderboard`;
  no today-only view yet) / Teams (`/leaderboard?view=teams` deep-link) / Free
  Agency (`/free-agency` stub, "Trade window: TBD").
- **More Faraday** = About (`/about` stub) / Who is Faraday (`/who-is-faraday`
  stub) / Share / Invite (`/share` stub) / Notifications (`/notifications` stub) /
  Faraday Merchandise (`/merch` stub) / **Faraday Academy — disabled/grayed, no
  link (reserved for a later phase, do NOT wire)** / Terms-Privacy (**now `/terms`,
  a real page — see the Legal pages section at the top; `/legal` redirects there**).
  Other Faraday products (Jurisdiction Watch, Signal Room, …) deliberately NOT in
  this menu. No "Sign Up" in the gear menu by design.
- Stub pages share `src/components/DcStubPage.tsx` (DC masthead + "Coming soon"
  chip). Repoint menu items in the two build*Menus helpers when real pages exist.

- **Edit the dropdown text/links in ONE place:** the `buildHeaderMenus()` helper
  (just above the `DailyChallenge` component). Each item is `{label, onClick}` /
  `{label, href}` / `{label, current}` / `{label, disabled:true}` / `{divider:true}`.
  The Account menu is auth-conditional (`email` present → Account / Settings /
  Notifications / Glossary–Bug–Feedback / Sign Out; else → Sign In +
  Glossary–Bug–Feedback; Settings opens the same Account screen today).
- **Behavior** lives in `HeaderIconNav` (single-open `open` state, click-outside +
  `Escape` close, caret flip). Icons are inline SVG (`NavGlyph`, stroke 1.8, no
  icon lib). Styling is `.dc-*` classes in the injected `<style>` block (built from
  the `C` tokens; respects `prefers-reduced-motion`).
- The old `NavPill` letter nav (D·L·A) was replaced; `NavPill` remains defined but
  unused. Streak-flame / MW chip / LIVE pulse were already gone; their orphaned CSS
  (`@keyframes pulse`, the `.fdc-mw, .fdc-live` media rule) was also removed in this
  pass (Myke-confirmed "retire live/mw/streak flame").
- Placeholder links to flag: Leaderboard Today/Season both →/leaderboard (no
  time-range views yet); every `/help/*`, `/about`, `/who-is-faraday`, `/share`,
  `/notifications`, `/merch`, `/free-agency` link lands on a stub (`/legal` no
  longer does — it redirects to the real `/terms`).
  Repoint in `buildHeaderMenus` / `buildSiteMenus` when real pages exist.
- **Standalone Next routes** (`/account`, `/leaderboard`, …) use the twin
  component `src/components/SiteHeaderNav.tsx` — same icon-dropdown look/behavior
  but **href-based** nav (no in-app screen state). Edit its dropdown text/links in
  `buildSiteMenus()`. It injects the shared `.dc-*` styles once per document
  (`id="dc-sitenav-styles"`). `/account` adopted it (feature/account-header-teams);
  `/leaderboard` swapped off the old D·L·A `NavLetter` nav 2026-07-03 — every
  standalone DC surface is now on `SiteHeaderNav`.

## Teams — Free Agency "pending" retired (feature/account-header-teams)

Players join **up to 5 teams, effective immediately** — the Free Agency deferral
(`pending`) is gone. `/api/teams` writes memberships `pending=false` on join/create
and **heals any lingering `pending=true` rows** for the subscriber/season on every
upsert; `/account` also self-heals a legacy pending membership on load (one-shot).
At the cap the picker shows "Max teams reached, leave a team to join a new team."
The `team_memberships.pending` column is retained (always written `false`) — the
leaderboard season query still filters `pending=eq.false`, so immediate joins now
count in standings. **Both account surfaces are aligned** (feature/account-inapp-align):
the standalone `/account` page and the in-app account screen inside
`DailyChallenge.jsx` (`screen="account"`) now share identical team behavior —
immediate joins, no `pending` badge, `canEditTeams = session && !isLocked`, and the
same max-teams copy. The Free-Agency deferral / notice copy was removed from both.

## Teams reconciled · MW retired · Team Captain (claude/teams-reconcile-mw-captain-fj04pj, 2026-07-03)

**`team_memberships` (subscriber_id + season_id) is THE membership table** — the
email-keyed `team_members` is dropped, and the MW currency is fully retired
(columns `teams.mw_total`, `team_members.my_mw`, `dc_subscribers.mw_balance`,
`dc_completions.mw_earned` + the completion→team MW trigger all gone).
Migrations `20260703120000_teams_reconcile_captain.sql` (additive: captain +
data migration) and `20260703120001_retire_mw_and_team_members.sql`
(RPC rewrites + drops) — **both applied to prod 2026-07-03**, with the MW-free
edge fns (`complete-puzzle`, `verify-otp`, `verify-magic-link`,
`create-subscriber`) deployed in between (the old deployed complete-puzzle
REQUIRED `mwEarned`, so `/api/score`'s forward was 400-ing silently — fixed).

- **Team Captain (MVP):** `teams.captain_id` → `dc_subscribers.id`
  (ON DELETE SET NULL). Creator = captain automatically: `/api/teams` create
  sets it, and the `team_create` RPC sets it. `team_leave` rolls captaincy to
  the earliest remaining member; last-member leave deletes the team (unless a
  company with child teams). This column is the hook for the FUTURE
  trade-approval session — no trade/Trading Window/League Office logic exists.
- **RPCs kept their names/signatures** (`team_create/join/leave`,
  `team_get_my_teams`, `team_leaderboard`, `fn_group_member_emails`) but now
  run on `team_memberships` (active season, `pending=false`); `team_join` cap
  is 5 (canon). `team_get_my_teams.role` derives from `captain_id`
  ('creator'/'member'); `team_leaderboard` ranks by season score
  (`score_events`), return column `mw` → `score`. Legacy `team_get_my_team`
  (singular) dropped.
- **"Signals" = score now:** every ranking/cache fn (`fn_leaderboard_daily/
  season`, `fn_player_rank_*`, `fn_group_member_board`, `fn_leaderboard_rollover`,
  `fn_dc_completion_cache_upsert`, `fn_backfill_daily_cache`) sums
  `dc_completions.score` where it previously summed `mw_earned` (which had
  degraded to a flat 5/puzzle) — global/season standings are score-based.
- **`teams.season` (text) DEPRECATED:** founding-era label only (mixed formats
  "Summer 2026"/"Season 1 — Power Crunch"), now nullable + commented; still
  stamped on create for continuity. Never filter/join on it — season scoping is
  `team_memberships.season_id`.

## Daily Challenge notification settings (claude/daily-challenge-notifications, 2026-07-03)

Subscriber-facing alert preferences at **`/account/notifications`** ("Daily Challenge
Alerts"), light-cream theme matching `/account` (same Card/SL styling; new light
`Toggle` switch + SMS/Email `ChannelChip` components local to the page).

- **Data:** `dc_subscribers.notification_preferences` (jsonb, nullable — migration
  `20260703000001…`, **not yet applied to prod**; apply at promotion). NULL = defaults.
  Shape: `{master_enabled, categories.{reminder_to_play|streak_at_risk|
  teammate_completed|leaderboard_movement}.{enabled, channels.{sms,email}}}` —
  the four category keys are a **fixed contract**; do not rename.
- **Single source of truth:** `src/lib/notification-preferences.ts` — defaults,
  `normalizeNotificationPreferences()` (coerces NULL/partial/junk to full shape),
  and **`shouldSendNotification(prefs, category, channel)`** — THE send gate.
  No sender for these four alert types exists yet (the OTP/ops mailers are
  unrelated); any future cron/worker/edge sender MUST call the gate before each
  send. Master off silences everything; per-category settings persist underneath.
- **API:** `/api/account` GET now returns `notification_preferences` (normalized);
  POST `action:"update-notifications"` + `preferences` (normalized server-side
  before PATCH). Same token/service-role pattern as the other account actions.
- **Save behavior:** auto-save per toggle (optimistic, revert on failure) — same
  immediate-save pattern as the /account team picker. Master-off dims + disables
  the category list without discarding values.
- **Nav:** "Notifications" added to the gear (Account) menu directly after
  Settings in BOTH `buildSiteMenus` and `buildHeaderMenus`; the More Faraday
  "Notifications" entries repointed `/notifications` → `/account/notifications`;
  the old `/notifications` stub is now a redirect (kept so old links never 404).

## Daily Challenge day-content pages (FAR-287, claude/daily-challenge-content-pages, 2026-07-03)

Three day-level pages covering the FULL daily set (all 7 types), reached from a
second labeled group ("TODAY'S CHALLENGE") in the "?" Help dropdown of BOTH
`buildHeaderMenus` and `buildSiteMenus` (new `{heading:"…"}` menu-item type):
**`/challenge/hints`** (Hints Today) · **`/challenge/about`** (About Today's
Challenge) · **`/challenge/answers`** (Answers Today). The evergreen `/help/hints`
stub stays — "Hints Today" is a distinct, day-scoped page.

- **Data:** `dc_daily_page_content` (one row per CT serve day; migration
  `20260703000002…`, **not yet applied to prod** — apply at promotion). RLS
  deny-all/service-role-only, deliberately NOT public-read like
  `library_catalog_cache`: the `puzzles` jsonb carries answers + explanations,
  so an anon-key SELECT policy would leak ungated answers via PostgREST.
- **Sync (idempotent):** `/api/cron/sync-day-content` (vercel.json 05:10 +
  06:10 UTC, ten minutes after the AUTO-128 rotator; same midnight-Chicago
  guard + CRON_SECRET + `?force=1`, plus force-only `?date=` backfill). Gather
  logic in `src/lib/day-content.ts` (`buildDayContentRow`): reads the bank's
  Live rows **by field NAME** (Hint 1/2/3 exist; **"Answer Explanation" +
  "Domain"/"Sub-Domain" links are Phase-1 prerequisites Myke adds in Airtable —
  absent fields → nulls, never a sync failure**), resolves Domain → IDF Domain
  Registry `Domain ID`, and picks one Academy course per domain (base
  `appzhpKGOI248bCDQ` / `Courses`, `School ID` = Domain ID, free-with-URL
  first) at SYNC time — pages never touch Airtable. Upsert keys on
  `puzzle_date` (`resolution=merge-duplicates`).
- **Reads:** `/api/challenge/day-content` (hints/about; answers STRIPPED) and
  `/api/challenge/answers` (THE gate: a puzzle's answer unlocks only when the
  subscriber completed it that day per `dc_completions`, or the day rolled
  over; partial unlock normal; anonymous today = all locked). Live stats
  (completion % from `dc_daily_attempts`/`dc_completions`, avg `hints_used`)
  are computed fresh per request — NEVER stored in generated content.
- **Hint gate (FAR-198) untouched:** the Hints page spends the SAME
  localStorage budget key as the in-game HintControl
  (`faraday_hints_${TODAY}_${gameType}`, UTC-slice day, HINT_MAX 3) — shared
  budget, no duplicated/modified enforcement. New: the game now reports that
  count at completion (`/api/score` forwards optional `hintsUsed` →
  `complete-puzzle`, which always accepted it; previously nothing sent it, so
  `dc_completions.hints_used` was always 0). Analytics-only — never score input.
- **Academy links (FAR-21 reversed):** hint tier-3 footers + missed-puzzle recs
  on Answers deep-link the course `URL` (fallback `/academy` lobby redirect).
  The More Faraday "Faraday Academy — disabled" menu item is separate nav
  design and stays. Follow-ups flagged: no Supabase-synced Academy catalog
  exists yet (sync queries the Courses base live, daily, server-side); Academy
  lobby has no per-course/per-school deep-link scheme beyond the `URL` field.
- **Verified:** `extractAnswer` (all 7 Puzzle Content shapes) + about/course
  pickers pass 24 checks against the real 2026-07-03 live set; `npm run build`
  green. Env needed (already provisioned): `AIRTABLE_API_KEY` (its PAT must
  also read the Academy base for course recs — fails soft to no-nudge if not),
  `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`.

## Faraday Intelligence site canon (set 2026-06-19, engine-as-site — approved by Myke; FAR-119)

This repo **is the entire `faraday-intelligence.ai` site** — not just the Daily
Challenge. The domain `faraday-intelligence.ai` (+ `www`) lives on this Vercel
project (`v0-faraday-daily-challenge-n2u5`, `prj_A7MhvdAWivMLOccGMTp6AFYZQ1s1`).

Routes:
- `/` — storefront homepage, 8 storefronts (`src/app/page.tsx`)
- `/challenge` — Daily Challenge lobby; `/daily-challenge` rewrites to it (canonical DC URL)
- per-product stub pages (`/intelligent-alert`, `/live-agent`, `/briefing-library`,
  `/jurisdiction-watch`, `/signal-room`, `/thought-forge`, `/academy`)
- `/leaderboard` — scaffold (Preview; full build gated on FAR-64/71)
- `/api/ask` (server-side Anthropic), `/api/subscribe` (Beehiiv), `/api/lexicon` (Airtable)

Invariants:
- **No `basePath`** (the domain root is served here). Don't re-add it.
- ~~`faradaydailychallenge.com` (+ `www`) **301** → `faraday-intelligence.ai/daily-challenge`~~
  **SUPERSEDED** — first by PR #112 (DC links moved to the DC domain) and now
  structurally by **CC-DC-CANONICAL-DOMAIN-1.0**: the redirect runs the other way.
  DC pages are canonical on `www.faradaydailychallenge.com` and 308 off every other
  host. The host decision lives in `src/lib/hosts.ts`, not `vercel.json`.
- Production deployment URL must stay public (Deployment Protection = *Only Preview
  Deployments*) so the custom domains serve.
- Env required: `ANTHROPIC_API_KEY`, `BEEHIIV_API_KEY`, `BEEHIIV_PUB_ID`, `AIRTABLE_API_KEY`.
- Per-product token meters are **DRAFT (FAR-46)** — do not publish meter values.
  IDF copy is count-agnostic (Nine Core Domains OK; total count unpublished).
- The brand repo `Faraday-intelligence` is **retired/dormant** (no production
  domain). Do not build new surfaces there. This supersedes the earlier
  basePath+proxy arrangement (FAR-63) and reverses Decision Log D2.

## Daily Todo Digest — faraday-todo-daily (AUTO-050, CC-13, added 2026-06-24)

> **AUTO-050 collision resolved 2026-06-25 (FAR-204, Myke-approved):** the Daily Faraday
> Todo Digest **keeps AUTO-050**; the duplicate *PUC & Utility Rate Case Monitor* (Designed)
> was moved off it to **AUTO-177**. No code/redeploy change to this function.

Edge function `supabase/functions/faraday-todo-daily/index.ts` fires daily at **05:00 CT**
(DST-safe: pg_cron fires at both 10:00 UTC and 11:00 UTC; function guards on
`America/Chicago` hour 5). Sends "Myke's Faraday Todo List" to mykemiller@gmail.com.

**Data pulled (read-only):**
- **Jira:** open FAR issues + 24h transitions (REST v3, cloud `2cdbb127-783f-4329-bec5-26223393fcfe`)
- **GitHub:** commits + open/merged PRs in last 24h across 6 repos (`GITHUB_READ_PAT`)
- **Engine health:** artifact count + stale-automation check from `automation_health_log`

**Snapshot + diff:** writes to `register_daily_snapshot` (unique on `snapshot_date` CT date).
Diffs status changes vs yesterday's `jira_open` snapshot column. `email_sent=true` gates
idempotency — the second cron fire at 11:00 UTC is a no-op if the first succeeded.

**Email transport:** Resend (`RESEND_API_KEY`), from `challenge@faraday-intelligence.ai`.
Failure sends a short "digest failed" notice and writes a health-log row — never fails silent.

**Secrets required (set in Supabase before go-live):**
- `JIRA_API_TOKEN` — Atlassian API token for mykemiller@gmail.com
- `JIRA_USER_EMAIL` — defaults to `mykemiller@gmail.com` if not set
- `GITHUB_READ_PAT` — GitHub PAT with read access to all 6 repos
- `RESEND_API_KEY` — already provisioned

**pg_cron jobs:** `faraday-todo-daily-1000utc` (`0 10 * * *`) + `faraday-todo-daily-1100utc`
(`0 11 * * *`) — both active in `cron.job`. Migration:
`supabase/migrations/20260624000001_register_daily_snapshot.sql`.

**Airtable:** **AUTO-050** registered in Automation Registry (`appxfti7VuoHYUeu6 / tbl1ef6FgxUc3Uevg`,
record `recvgnvCL3etK0Vs4`, Status=Active).

**Tests:** `supabase/functions/faraday-todo-daily/faraday-todo-daily.test.ts`

## Daily Challenge rotation cron (AUTO-128, fixed 2026-06-22)

The Daily Challenge serves the Airtable **Puzzle Bank** (`src/lib/airtable-puzzle-bank.js`):
base `appxfti7VuoHYUeu6`, table `tbliJaRmctbIWJC43` ("Faraday Puzzle Bank").
`/api/challenge/today` reads `Published = "Live"`; `/api/cron/rotate` rotates the
serve set nightly at midnight America/Chicago.

**Root cause of the recurring 500 (fixed):** the helper read the Airtable key from
`FARADAY_AIRTABLE_API_KEY`, but the June-19 engine-as-site migration (FAR-119)
standardized Airtable creds under **`AIRTABLE_API_KEY`** (see `/api/lexicon`), which
is what production provisions. The key was therefore unset for the Puzzle Bank, so
every read *and* write threw — the consumer masked it (catch → empty `{}` → mock
fallback, 200) while the rotator surfaced it as a 500 at the promote step. The
helper now reads `AIRTABLE_API_KEY` first, with `FARADAY_AIRTABLE_API_KEY` (and
`AIRTABLE_BASE_ID` / `AIRTABLE_TABLE_ID`) as legacy fallbacks. **`AIRTABLE_API_KEY`
must have write access to the Puzzle Bank** (it is the same Airtable PAT used by
the lexicon route; ensure its scope includes write, not just read).

**Hardened rotate contract** (`/api/cron/rotate` + `rotateLiveSet`):
- **Promote:** `Published = "Published"` AND `Go Live Date = today` (Chicago) → `Live`.
- **Retire:** `Published = "Live"` AND `Go Live Date < today` (strictly before, day-
  granular `DATETIME_DIFF`) → `Retired`. Never touches today's or a future-dated row.
- **Idempotent:** both filters are self-correcting — a re-run finds nothing to
  promote (already `Live`) or retire (prior set already `Retired`); never double-promotes.
  The 06:00-UTC safety re-run after the 05:00-UTC run is a safe no-op.
- **Guard:** runs only at hour 0 in America/Chicago (DST-aware via `Intl`), unless
  `?force=1`. `CRON_SECRET` (Bearer) enforced when set; `?force=1` still requires it.
- **Logging:** failures log structured JSON (`step` = promote/retire, `recordIds`,
  upstream `error`/`cause`) via `RotationError` — not a truncated message.
- Promote runs before retire so a mid-run failure never leaves zero `Live` rows.

**Puzzle Bank field / option IDs** (stable across renames — use these):
- `Published` (singleSelect) field `fldLzhFxNWLnvJlvW`: `Published`=`seljRJZrs4HBwJrtU`,
  `Live`=`selNKyT2AewWpWJA9`, `Retired`=`selakY5RgVqZW1DSL`, `Unpublished`=`sel3PyzvmWXbN3HCv`.
- `Go Live Date` field `fldemR86qFJXwJe6g`; `Puzzle Type` field `fldQ6d9fdAdE4bqkT`;
  `Puzzle Name` field `fld1Et18F9muU7nWl`; `Puzzle Content` (JSON) field `fldBNhNWxcig4j4D8`;
  `Status` field `fld7qyUy5UP7EoUVu` (`Approved`=`sellYe934cbLkfCDw`).
- 7 puzzle types: Rackl, Signal Drop, The Stack, Circuit, The Brief, Dark Fiber, Frequency.
- June 14–19 sets were skipped during the outage and stay `Published` (never shown) — accepted; do not backfill.

## Faraday crawl pipeline (ingest path invariants, set 2026-06-23)

### Parser hardening — `faraday-crawl` edge function
Root cause of 2026-06-23 crash: single Anthropic call for all automations hit
`MAX_TOKENS=8000` and truncated JSON at position 26257, zeroing the whole run.

**Pattern (apply to any LLM gather step):**
1. **Batch-chunk the input** so no single call can truncate at `max_tokens`.
   `BATCH_SIZE=3` automations per call; concurrent via `Promise.allSettled`.
2. **Strip fences before parse** — `extractAndParse()` removes ` ```json ` fences
   and trims whitespace before `JSON.parse`.
3. **Salvage on parse failure** — scan truncated output for complete `{...}` objects
   that contain `auto_id`, `source_url`, and `title`. Log raw excerpt to health log.
4. **Per-automation try/catch isolation** — one failing batch logs `success=false`
   for its automations only; the rest of the fleet still writes artifacts.

`extractAndParse` is exported for unit tests. Tests: `faraday-crawl.test.ts`.

### Crawl health-check alert — `faraday-crawl-healthcheck` (AUTO-178, FAR-253 / Stream A, 2026-06-26)
Post-crawl zero-artifact monitor. pg_cron `faraday-crawl-healthcheck-0800utc`
(`0 8 * * *`) fires 1h after the 07:00 `faraday-crawl-daily` run. If the
`artifacts` table got **0 new rows in the trailing 2h** (`CRAWL_HEALTHCHECK_WINDOW_HOURS`,
default 2), it emails Myke via Resend (`ops@faraday-intelligence.ai`); otherwise a
silent no-op. The alert body lists the most recent `automation_health_log` failure
reasons so the cause is visible without log-diving. Auth: `verify_jwt=false` +
`fcron_…` CRON_TOKEN (a JWT would 401 the cron — the faraday-crawl v2 trap).
Counts on `artifact_id` (the artifacts PK is `artifact_id`, not `id`).
Tests: `faraday-crawl-healthcheck.test.ts`. Distinct from `faraday-daily-ops`
(13:00, 36h digest) and `faraday-watchdog` (6h, 36h auto-recovery actuator).

> **2026-06-26 incident note:** the 06-23 JSON-truncation bug was already fixed
> (FAR-188) and healthy through 06-24 (296 new artifacts). The stall since 06-25
> is a **depleted `ANTHROPIC_API_KEY` credit balance** (Anthropic 400 across
> faraday-crawl + scorer/idf-entities/two-analyst) — a billing issue, not code.
> Top up credits to restore artifact flow; this health-check would have paged on
> the morning of 06-25.

### Email ingestion — `ingest-email` edge function
Payload contract (POST body):
```
{ "secret": "<ingest_config.secret>",  // body field, not Authorization header
  "from":   "<original sender email>",
  "subject": "...", "text": "...", "html": "...",
  "received_at": "<ISO-8601>",
  "message_id": "<gmail msg id>",       // used as content_hash basis + source_url
  "urls": ["https://..."] }
```
Auth: `secret` compared constant-time against `ingest_config` (id=1).
Allowlist: `from` (after stripping display name, lowercasing) must equal
`mykemiller@gmail.com`. Rejected senders → 403; bad secret → 401; no artifact written.

Dedup: `content_hash = sha256(message_id)` if present, else `sha256(subject+"\n"+text)`.
`source_url = "gmail:<message_id>"`. Idempotent — replaying the same message_id
does not double-insert (`ON CONFLICT content_hash DO NOTHING`).

Governance (approved by Myke 2026-06-23):
- `source_type = "email"` — migration `20260623000001_add_source_type_email.sql`
  (`ALTER TYPE source_type_enum ADD VALUE IF NOT EXISTS 'email'`).
- `auto_id = "AUTO-049"` — registered in Airtable Automation Registry.
  `crawler_id = "ingest-email_v1.0"` (stable).

Tests: `ingest-email.test.ts` (unit tests for `safeEqual`, `normalizeEmail`, `sha256Hex`,
allowlist logic).

### Automation Registry (Airtable `appxfti7VuoHYUeu6` / `tbl1ef6FgxUc3Uevg`)
As of 2026-06-23: 46 active automations. `faraday-crawl` edge function covers 27
web-search-eligible automations (AUTO-001, 011–014, 016–017, 023–024, 027–034,
036–038, 040–041, 043–047). MCP-dependent automations (LinkedIn AUTO-002/015,
CB Insights AUTO-019, Morningstar AUTO-020, DC Hub AUTO-022, SEC EDGAR AUTO-042)
still require the full desktop-agent run.
Locked ranges: AUTO-027–032 (Intelligence Crawl), AUTO-121–127 (Daily Challenge),
AUTO-128 (reserved: rotation/JPS). Do not reassign these IDs.
AUTO-040 in the registry = "arXiv Pre-Publication Feed" (academic). The orchestrator
wrapper that previously logged as AUTO-040 on failure has been removed; failures
now log per-automation with their correct IDs.

## Daily Challenge cosmetic buff (readability · handle · account · switcher)

- **`muted` token** is **`#9A938C`** (was `#6B6560`, failed AA at 3.3:1 — now
  6.3:1 on `bg #0D110E`). `dim #2A2520` is **decorative only** (dividers, dots,
  drag handles, placeholders — never readable text). Type-scale floor across the
  games + homepage: nothing readable below **11px**; primary prompts ≥16px;
  options/tiles/terms ≥13px; explanations ≥12px. Two token systems: the in-game
  JS object `C` in `src/components/DailyChallenge.jsx`, and the homepage Tailwind
  `@theme` tokens in `src/app/globals.css`.
- **Contrast gate:** `npm run test:contrast` (`scripts/contrast-check.mjs`)
  asserts every readable pairing clears WCAG AA. Run after touching colors/sizes.
- **Handle:** canonical `dc_subscribers.handle` (already existed) is mirrored
  client-side at `/auth` (verify-magic-link returns it) under `HANDLE_STORAGE_KEY`
  and rendered on every puzzle (in-game header) + lobby, with an email-local-part
  fallback. `get-subscriber-state` does NOT carry it (kept no-deploy).
- **Account / settings:** route `/account` (`src/app/account/page.tsx`). Team &
  company are the Leaderboard V2 typed-group hierarchy (`teams.group_type` +
  `parent_id`); editing reuses the existing `team-action` edge function (no new
  function). "Leave the game" = **soft opt-out** (`dc_subscribers.active=false`,
  no hard delete) via the Next route `src/app/api/account/route.ts`.
- **`active` column:** `supabase/migrations/20260622160000_add_subscriber_active.sql`
  (additive, reversible — apply at promotion). Opt-out is enforced **client-side**
  this pass (stops streak accrual, hides from the in-app team board via
  `OPTED_OUT_STORAGE_KEY`). Full exclusion from the locked Leaderboard V2 ranking
  RPCs is a **deferred follow-on** (needs a ranking-RPC deploy — out of the
  no-deploy boundary).
- **Required env (set in Vercel before promotion):** `SUPABASE_SERVICE_ROLE_KEY`
  (server-only) so `/api/account` can read/write `dc_subscribers.active`; without
  it the route returns 500 "Account service not configured".
- **Game switcher:** `GameSwitcher` in `DailyChallenge.jsx` reuses the locked neon
  icons from `src/components/GameIcon.jsx` (ported from
  `design-reference/faraday-daily-challenge-lobby.html`). Switching mid-puzzle
  confirms before discarding. Do not recreate the icons.
- **Untouched:** scoring (`calcScore`, streak/MW), puzzle content, locked brand
  palette + type families. No Vercel/Supabase prod deploy in this change.

## IDF 4.0 data-source coverage bridge (FAR-199, set 2026-06-23)

Coverage of the IDF 4.0 canon (23 Domains / **116 Sub-Domains**, Notion
`37189a0c-1680-8199-bca1-cf304a45bbde`) by the **running** Automation Registry
(Airtable `appxfti7VuoHYUeu6` / `tbl1ef6FgxUc3Uevg`). A `Designed` or `Broad-only`
crawler is **not** coverage.

**Coverage state (post FAR-200 + FAR-202 activation, 2026-06-24):** 61 Dedicated-Active ·
3 Dedicated-Designed · 21 Broad-only · 31 Whitespace. The 10 Tier-1 dedicated crawlers
**AUTO-060–069** (D1.4/.5/.7/.8, D2.5/.6/.7/.8/.10, D10.4) **and the 50 Tier-2 D11–D23
crawlers AUTO-070–119 are now Active** (FAR-202): query sets authored in
`coverage-bridge.ts` `TIER2_ACTIVATION`, merged into the live fleet (`faraday-crawl` v6,
87 automations), Registry flipped Designed→Active. AUTO-118→D17.2, AUTO-119→D17.1.

- **Coverage Matrix** (single source of truth): `scripts/idf4-coverage-matrix.mjs`
  → `docs/idf4-coverage/coverage-matrix.{md,csv}` (116 rows; asserts per-Domain
  counts match canon). Mirrored to Notion `38889a0c-1680-81d5-83e8-d02f1cc3b12a`.
- **Tier-1 activation:** `faraday-crawl` edge fn **v3** (`verify_jwt:false`) merges
  `TIER1_ACTIVATION` (AUTO-060–069, in `coverage-bridge.ts`) into `AUTOMATIONS` via
  `mergeApproved`. Two health-log dry runs, 0 failures, 80 artifacts all unique
  `content_hash` (idempotent). **`verify_jwt` was true — the daily cron sends the
  CRON_TOKEN (not a JWT), so the gateway was 401-ing it; v3 sets `verify_jwt:false`
  (custom CRON_TOKEN/service-key auth in the body) which fixes the cron too.**
- **Scaffold (inert):** `coverage-bridge.ts` `WHITESPACE_SCAFFOLDS` — 39 routines
  on real ids **AUTO-137→175** (placeholders retired), `Designed` in the Registry,
  not yet built. Tests: `coverage-bridge.test.ts`.
- **Plan / findings:** `docs/idf4-coverage/deployment-and-source-fit.md`,
  `docs/idf4-coverage/data-integrity-findings.md`.

**AUTO-ID range:** next free ID is **`AUTO-178`** (NOT AUTO-134 — 134/135/136 are
Active engine fns). Block **`AUTO-137 → AUTO-175`** granted (2026-06-24) and
registered Designed; **`AUTO-176`** = the reassigned *Community Opposition &
Moratorium Tracker* (moved off the AUTO-049 collision); **`AUTO-177`** = the reassigned
*PUC & Utility Rate Case Monitor* (Designed; moved off the AUTO-050 collision so the
Daily Faraday Todo Digest keeps **AUTO-050**, FAR-204). AUTO-055 = Lexicon-Powered Puzzle
Draft Agent (unchanged).

**Data-integrity resolutions (2026-06-24, all applied):**
- **AUTO-049 collision** — Designed *Community Opposition & Moratorium Tracker*
  reassigned to **AUTO-176**; AUTO-049 stays Email Ingestion (Active).
- **AUTO-028/029 vs Industry Conferences** — the 6 "primary target" annotations in
  `tblb1S5IKFBPEmUJL` repointed to the new D8.2 routine **AUTO-168**.
- **Stale 3.x tags** fixed in the operational source (`index.ts` AUTOMATIONS):
  AUTO-028→D12, 029→D13, 030→D14, 031→D11, 032→D17. (The Airtable `IFS Domains`
  cell is generated `aiText`/cosmetic — not the routing source; left to regenerate.)
- **IDF registry staleness (still flagged — separate gate, FAR-205):** Airtable
  Sub-Domain Registry (`tbla7rtRY9AaeoWhu`) = 59 "Coming Soon" rows w/o stable D#.#
  IDs; Supabase `faraday_domains`=16, `faraday_subdomains`=4 (need 23/116). Not
  backfilled.

**Governance:** all of the above was **explicitly approved by Myke (2026-06-24)** —
ID block, AUTO-049 reassignment, stale-tag fix, conference repoint, and full Tier-1
activation (deploy + dry-run + flip). No `source_type` enum was added; the 39
whitespace routines remain Designed pending per-routine build.

## IDF 4.0 sub-domain tagging layer (FAR-319 Wave 0, claude/idf-4-subdomain-coverage-id5ln0, 2026-07-05)

Sub-domain feed coverage is now measurable: **`artifacts.ifs_subdomains text[]`**
(migration `20260705000001…`, **NOT yet applied** — apply, THEN deploy
`faraday-crawl` v1.2, in that order; the function writes the new column).
D#.# codes are validated against `faraday_subdomains.subdomain_code`
(116/116 backfilled) by a BEFORE trigger that STRIPS invalid codes with a
WARNING — never rejects the row (ingest chunks of 10). `splitIfsTags()` in
`faraday-crawl/index.ts` (pure, tested) routes dedicated-crawler D#.# tags into
`ifs_subdomains` and derives the parent D# into `ifs_domains` — before this,
Tier-1/2 crawlers wrote D#.# codes INTO `ifs_domains` (historical rows keep
that convention until backfill). Backfill: `scripts/idf4-subdomain-backfill.mjs`
(dry-run default; Phase A deterministic split 1.9k rows, Phase B LLM
precision-gated for the ~3.9k domain-only rows — high-confidence,
domain-consistent only, no forced assignments). Coverage query (fed = ≥1
artifact/14d per sub-domain, reads BOTH conventions):
`docs/idf4-coverage/subdomain-feed-coverage.sql`. Baseline 2026-07-05:
**60/116 fed**; Waves 1–2 of FAR-319 (AUTO-060–119) were already live via
FAR-200/202 — the push to ≥70 runs through Phase-B backfill + whitespace
crawlers. Verification report: `docs/idf4-coverage/wave0-verification-report.md`.

**Wave 3 (same branch): the AUTO-137→176 block was RESHAPED** per Myke's
FAR-319 approvals comment (2026-07-05): AUTO-137 = D18.1 Opposition Tracker
(Designed, supersedes both the old AUTO-176 assignment and the interim
AUTO-137=D7.1 scaffold), **AUTO-138–152 = `WAVE3_ACTIVATION`** (the 15 priority
whitespace crawlers: D7.1–7.4, D9.1–9.4, D10.1/.2/.3/.5, D4.5/.6, D6.3 — wired
into the fleet, ≥4 sources each), AUTO-153–163 + 167–175 = renumbered inert
scaffolds with **D8.2 pinned at AUTO-168** (Industry Conferences annotations
reference it). **D3 reconciliation:** PR #84 (merged) self-assigned
AUTO-164/165/166/176/177 → D3.1/.4/.5/.2/.3 — those IDs stay with the live D3
feeds; the 4 displaced scaffolds (D11.6, D16.5, D16.6, D18.3) sit on PROPOSED
ids **AUTO-179–182** (`placeholder:true`, pending Myke grant; AUTO-178 =
crawl healthcheck; next free = AUTO-183).
Registry renumber/flips = prepared change list only (`docs/idf4-coverage/
wave3-whitespace-activation.md`, incl. corpus gaps: CoolIT, Boyd, Danfoss,
Holder, BladeRoom, Compass, Apollo, Emerald AI). Dry-run harness:
`scripts/idf4-crawler-dryrun.mjs` (no-write; blocked 07-05 on the depleted
Anthropic credit balance — run before any Status flip).

## Daily Challenge win-screen daily total + persistence (FAR-211 + FAR-207, shipped 2026-06-24)

**FAR-211 (Display):** `ScoreCard` now renders `score/dayTotal` on every win screen.
`/dayTotal` uses sage `#8CA68A` at 22px/500-weight, subordinate to the 48px gold score.
Label beneath reads "this game / today · {puzzleType}". First game of the day shows
`N/N`; each subsequent game shows `thisGame/cumulativeToday`. All 7 puzzle types share
the change via the single `ScoreCard` component.

**FAR-207 (Persistence):** Three-layer accumulation:
1. **Seed on load** — `subscriber-state` already returns `todayCompletions` (from
   `dc_completions`). The hydration effect now sums those scores and seeds `lastDailyTotal`.
   Returning authenticated subscribers load with their correct running total, not zero.
2. **In-session optimistic total** — `onGameComplete` updates `lastDailyTotal` immediately
   (pre-server-response) for both authenticated (via `todayCompletions` sum) and anonymous
   (simple `t + score` increment) players.
3. **Authoritative server write** — `/api/score` POST upserts `leaderboard_daily` and locks
   `dc_daily_attempts`; the response `runningDailyTotal` reconciles the optimistic value.

**Schema (applied 2026-06-24):**
- `dc_daily_attempts` — one-attempt-per-day idempotency gate; UNIQUE on
  `(subscriber_id, game_type, play_date)`. Migration: `20260624000001_dc_daily_attempts.sql`.
- `leaderboard_daily` — running daily score aggregate; PRIMARY KEY `(subscriber_id, play_date)`.
  Migration: `20260624000002_leaderboard_daily.sql`.
- Both have RLS enabled (service-role-only write path via `/api/score`).

**Identity / isolation:** daily totals are keyed to `dc_subscribers.id` (UUID, stable across
handle edits); no player's total can leak into another's session.

## [2026-06-24] Daily Challenge Go-Live UI Polish

- Added AccountPage screen (screen="account") with handle, streak, MW, tier, game history, sign out
- Added ComingSoonModal triggered by all 7 product links (lobby bottom section)
- Added Signal Room and Thought Forge to Coming Soon product list
- Removed: LIVE pulse indicator, Faraday Tip of the Day block, Academy nav button, @handle label (standalone chip replaced by clickable handle chip linking to Account)
- Account link placed in header top-left (⚙ Account), visible on lobby + all game screens
- Branch: feature/go-live-ui-polish | PR: https://github.com/Mykemiller/v0-faraday-daily-challenge/pull/38

## [2026-06-24] Fix: Rackl solved-group item mismatch
- Bug: solved group banners displayed g.items from static PUZZLE_DATA instead of tiles state
- Fix: derive solvedItems from tiles array filtered by groupIdx
- File: faraday-daily-challenge.jsx — GameRackl, solved groups render block (~line 409)
- Branch: fix/rackl-solved-group-items | PR: https://github.com/Mykemiller/v0-faraday-daily-challenge/pull/39

## Daily Results State
- Key: `faraday_daily_{YYYY-MM-DD}` in localStorage
- Shape: `{ [gameType: string]: { score: number, completedAt: number, puzzleSnapshot: object } }`
- One entry per game per calendar day. Never overwrite an existing entry.
- Profile key: `faraday_profile` → `{ handle, name, email, favoriteTeams: string[] }`
- todayScore is always derived: Object.values(dailyResults).reduce((s,r) => s + r.score, 0)

## Live Agent — RAG-backed subscriber Q&A (CC-06 / FAR-29, set 2026-06-23)

Retrieval-grounded Q&A over the live `artifacts` corpus (Supabase
`ycadmmngkdhvpcsrcuaq`, 2,937+ artifacts and growing). **Built here, not in the
retired `Faraday-intelligence` repo** (CC-06 named that repo, but it's
dormant/no-domain per FAR-119; the Live Agent surface already lives here, so this
is its home — confirmed with Myke). Supersedes the ungrounded `/api/ask` teaser
for the `/live-agent` product (that homepage widget is unchanged).

**Hard requirement — no confabulation.** Every answer is grounded in retrieved
artifacts and cites them; the agent declines ("I don't have that in the corpus
yet.") when retrieval lacks coverage (the ZutaCore principle — prefer "not in
corpus" over a guess). Enforced twice: a retrieval gate (`decideGrounding`) before
the model is ever called, and a strict system prompt that forbids outside
knowledge and requires `[n]` citations.

**Retrieval — two paths, one corpus, one shape** (`src/lib/live-agent.ts`):
- **Semantic** — `artifacts.embedding` (pgvector `vector(1024)`, HNSW cosine) via
  `match_artifacts()`. Query embeddings from **Voyage** `voyage-3.5` (1024-dim;
  `VOYAGE_API_KEY`). Backfill: `supabase/functions/embed-artifacts` (idempotent,
  resumable — only embeds rows where `embedding IS NULL`; run on a cron until
  `done`).
- **Lexical** — `search_artifacts_text()` (weighted `tsvector` over
  title/summary/raw_content). The always-on fallback — needs **no embedding
  provider**, so the surface works before the corpus is embedded. The route
  prefers semantic and falls back to lexical when there's no Voyage key, the embed
  call fails, or semantic returns nothing.
  - **Recall:** an **OR-of-lexemes** tsquery (each query lexeme quoted, joined by
    `|`), NOT `websearch_to_tsquery`/`plainto_tsquery` — those AND every term, so a
    conversational question needs all its words in one artifact and recall
    collapses to ~0 (this was a real bug the eval caught).
  - **No-confab gate = `coverage`, not rank.** Each row returns
    `coverage` = (# distinct query lexemes the doc contains) / (# query lexemes).
    Coverage is **query-length invariant** where `ts_rank_cd` is not — a 1-word
    in-corpus query and a 5-word off-topic query can tie on rank but never on
    coverage. `decideGrounding` refuses below **`COVERAGE_FLOOR = 0.34`**.
    Calibrated on the live corpus: in-corpus (incl. 1-word) cover ≥0.60; off-topic
    cover ≤0.33 (they snag ≤1 incidental lexeme, e.g. "chocolate chip cookies" →
    "chip"). **Retrieval-mode eval: 18/18 = 100%** (12 in-corpus grounded, 6
    out-of-corpus refused).

**Generation:** `claude-opus-4-8`, adaptive thinking, `max_tokens` 1024, no
sampling params (removed on 4.8). Frozen system prompt (caches cleanly); corpus
context is appended in the user turn only.

**Entitlement + token meter** (migration `…180100_live_agent_entitlements.sql`):
Live Agent costs **1 token per answered question**. The debit is the ONLY
financial guard — **atomic, server-side** (`live_agent_debit()` RPC), idempotent
by `request_id` (a transient 502 can be retried with the same id without
double-charging). Tiers/grants live in the **`live_agent_plan` table** (provisional;
`free`=not entitled, `member`=50, `pro`=200/month, no rollover) — NOT hardcoded in
code. **Refused/un-answered questions are free** (gate runs before the debit).
Per FAR-46 (DRAFT meters): the UI never publishes balances/prices — it shows only
"Grounded · N sources" or "Not in corpus", and server-returned gate messages.

**Surface:** `/api/live-agent` (Next route, mirrors `/api/account`'s service-role
pattern) + `src/components/LiveAgent.tsx` (client widget, reads the `dc_session`
token) + `/live-agent` page (upgraded from stub → live).

**Migrations (ADDITIVE + reversible):**
`20260623180000_live_agent_rag.sql` (embedding column + HNSW + `fts` + retrieval
RPCs, `SET search_path`, service-role-only grants),
`20260623180100_live_agent_entitlements.sql` (plan/ledger/usage + `live_agent_debit`,
RLS-on/deny-all). **Applied to `ycadmmngkdhvpcsrcuaq` (Myke-approved)** and
validated live: retrieval eval 18/18; `live_agent_debit` exercised end-to-end
(charge → idempotent duplicate → second charge → free-tier `not_entitled`), test
rows cleaned up. Security advisor: no new WARN/ERROR (the 3 `rls_enabled_no_policy`
INFOs on the `live_agent_*` tables are the intended deny-all posture — service role
bypasses RLS). **No prod app/edge-function deploy** in this PR.

**Required env (Vercel, before promotion):** `SUPABASE_SERVICE_ROLE_KEY`
(corpus + RPCs), `ANTHROPIC_API_KEY` (generation; already provisioned),
`VOYAGE_API_KEY` (optional — enables semantic; lexical works without it).

**Eval + tests:** `eval/live-agent-eval.jsonl` (12 in-corpus → grounded+cited,
6 out-of-corpus → refuse) scored by `scripts/live-agent-eval.mjs` (FULL mode hits
the route; RETRIEVAL mode checks the gate via the FTS RPC — no token spend).
Pure-logic unit tests: `src/lib/live-agent.test.ts`,
`supabase/functions/embed-artifacts/embed-artifacts.test.ts` (`deno test`).
