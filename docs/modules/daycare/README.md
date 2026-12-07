# Daycare

Public-reference module at `/daycare/`, next to Day Trips in `explore-play`.

## Canonical files

- `src/data/daycare.json`: branch-specific facts, source IDs, dates, assessment, questions and official-record summaries.
- `src/data/daycareTypes.ts` and `daycareSchema.mjs`: public allowlist and evidence contracts.
- `src/modules/daycare/`: source-linked cards, observable decision criteria and shared labels.
- `src/pages/daycare.astro`, `src/styles/daycare.css`: complete server-rendered reference content.
- `src/lib/daycareFiltering.mjs`, `daycareUi.ts`: public URL filters and up to three comparisons.
- `tests/daycare.test.mjs`, `tests/daycare-browser.spec.ts`: provenance, filtering, comparison and no-JavaScript acceptance.

## Decision standard

Compare the actual room, its teachers and daily routines. Kiddie Academy Fair Lawn is a functional reference for classroom streaming and programs, not an independently certified safety benchmark. No overall numeric score, arbitrary weighting, stars or inferred quality ranking. Default order is alphabetical. Focus labels describe the next question to resolve, not a quality tier.

Care and active supervision, staff continuity, classroom interaction, official findings and remediation, food, actual activity time, physical space, parent transparency, admission suitability and contract costs are distinct dimensions. A feature or low price cannot compensate for an unresolved material care concern. School marketing is a public promise, not proof of classroom execution.

## Evidence semantics

- `halfDay.published` requires branch-provider support, concrete hours and a minimum age for the program under review. `lead` retains narrower third-party or corporate clues; it does not pass the published-half-day filter. Part-week enrollment and full-price early pickup are not automatically half-day contracts.
- Parent live streaming, old official live-camera descriptions, request-only footage, confirmed staff monitoring and unknown parent access are separate statuses. App photos and recorded clips do not establish live access. Parent live access alone does not establish unlimited sessions or outdoor coverage.
- Each non-null fact has field-level source IDs. Unknown facts remain null. No guessed prices, drive times, vacancies or family preferences are published.
- Age fields describe the particular half-day program reviewed on this page, not every program at that school. Junior Nursery, 2.5’s, TWO’s and Stepping Stones records do not stand in for separate three-year-old programs. A 35-month upper scope does not imply mandatory birthday transfer; school-year cutoffs and staying in class require confirmation. The UI explains this.
- No counts of complaints or violations are used as safety scores. One complaint may appear under multiple portal categories; group it by its number and date.
- For official findings, preserve the distinction between an allegation and what investigators actually confirmed. Include observed corrective measures without asserting they prove sustained remediation.
- The ChildCareNJ page dynamically loads complaints. A search extraction showing “Loading” is not an empty record. “No substantiated complaints in the last five years” does not mean no inspection violations, unreported incidents or care concerns.
- “Report as of” dates are portal listing dates, not automatically inspection dates. Report links may be recorded as links observed, but unread PDF bodies must not be described as reviewed.
- NJ age codes 1/2/3/4 are categories (Infant/Toddler/Preschool/School age), not years of age.
- Match a business to its actual licensed branch. Tender Years addresses are separate licenses; RMS Paramus is not a similarly named school's website; Apple’s marketed Paramus campus is in Washington Township; JJ’s matching licensed identity is Jumpin Jax Kids Corp., with the suite/contract detail still worth confirming.

## Privacy and interaction

Public business evidence and generalized assessments only. Do not publish household attendance, child identity/age, home location, private tours or personal reactions. School selections in URL parameters are public reference IDs. No household notes or local-storage fallback. Maps are user-initiated external links; there are no third-party embeds or trackers.

All records, details and evidence are readable without JavaScript. JavaScript adds combined filters, native-search clearing, bookmarkable state and a three-school comparison that retains fact sources. Clearing filters preserves deliberate comparison selections; clearing comparisons is a separate action. Unknown or unsupported conditions may produce an honest, recoverable empty state.

## Verification

Run focused daycare tests during changes, then `pnpm run verify` before release. The existing responsive suite includes this route at 375, 768, 1024 and 1440 pixels. The focused suite also exercises a three-school comparison at 360 pixels.

`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` optionally selects an installed Chromium executable in environments where the standard browser cache is unavailable; default CI browser selection is unchanged. A browser that cannot start is an unrun UI check, never a passing test.
