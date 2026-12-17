# Testing

Agent-facing guide for how we test Pet Assistant: what to cover, where tests live, and how to run them.

## North star

Test **behavior at meaningful boundaries**. Prefer confidence over line coverage — **no coverage targets, no tautological “code we wrote” tests**. Write a test only when it catches a regression a user (or API consumer) would feel, or locks a non-obvious contract. Prefer fewer sharp tests over many shallow ones.

The check before writing one: name the regression it catches. If the only way it can fail is someone rewriting the code while the behavior stays the same, it is not a test.

Tests must be fast and run on potato hardware (Raspberry Pi class hosts) with no external cloud dependencies in CI.

## Test pyramid

| Layer               | What                                                                      | Where                                          |
| ------------------- | ------------------------------------------------------------------------- | ---------------------------------------------- |
| **Unit**            | Pure functions, shared form contracts, deterministic edge cases           | Colocated `test/` (`*.test.ts` / `*.test.tsx`) |
| **Contract**        | Cross-package serialization, algorithm parity (gaps TypeBox cannot catch) | `packages/api/test/contracts/`                 |
| **API integration** | Full route stack via `inject()` + temp SQLite                             | `packages/api/test/integration/`               |
| **Browser E2E**     | Deferred (optional tiny Playwright smokes later — not for business rules) | —                                              |

## What TypeBox already covers

Shared schemas in `packages/shared/src/schemas/api/` are the JSON contract between API and UI. Fastify validates every response against registered TypeBox schemas at runtime.

**Do not** maintain schema golden fixture files or assert `Value.Check(schema, body)` in tests — that duplicates Fastify validation and couples tests to shape instead of behavior.

## Boundaries map

### `packages/shared`

- **Unit:** binary codecs (`binary/litterbox/`), schema helpers (`feederFoodCompartments.ts`)
- **Not:** route handlers, React components

### `packages/api`

- **Unit:** `StateAnalyzer`, `analyticsCoverage`, `enrichFoodIntake`, SurePet timeline mapping — existing suites under `src/services/**/test/`
- **Integration:** HTTP `inject()` → route → Kysely → SQLite → serialize → response
- **Not:** line-by-line route handler tests; real SurePet/ESPHome cloud calls

### `packages/ui`

- **Unit (lib):** day ranges, regional/format helpers, untracked intervals, litterbox decode/bout helpers
- **Unit (shared UX):** form hooks (`useDraftForm`, `useAppForm`, `useUnsavedBlocker`) and kit/chrome contracts (`FormActions` submitting, `FormShell` submit+error, `ConfirmDialog` confirming) via jsdom + Testing Library
- **Not:** page/route React trees, snapshots, thin prop-plumbing wrappers, Playwright for business rules

Business / persistence rules stay on **API unit + `inject()` integration** — do not retest them in UI pages or E2E.

## UI React unit harness

`packages/ui` runs `tsx --tsconfig ./tsconfig.app.json --test` on `**/test/*.test.ts` and `**/test/*.test.tsx`, preloading three files:

- [`scripts/test-module-hooks.mjs`](scripts/test-module-hooks.mjs) — module resolution shortcuts every test process shares (the API preloads it too)
- [`src/test/css-hooks.mjs`](packages/ui/src/test/css-hooks.mjs) — CSS import stub
- [`src/test/register.ts`](packages/ui/src/test/register.ts) — jsdom globals, jsdom `Event` constructors (override Node’s)
- [`src/test/render.tsx`](packages/ui/src/test/render.tsx) — `renderWithProviders` (minimal i18n; optional `MemoryRouter`)
- [`src/test/domSafeAssert.ts`](packages/ui/src/test/domSafeAssert.ts) — installed by `register.ts`; a failing `node:assert/strict` comparison on a DOM node reports a short markup preview instead of exhausting memory
- Stay on `node:test` + `assert` — no Vitest/Jest
- Module hooks use the in-thread `registerHooks`, never `register()`: an off-thread loader puts a worker round trip on every module every test file imports

Focused UI run:

```bash
# from packages/ui
npm run test:unit
npm run test:file -- src/hooks/form/test/
```

## API integration harness

`buildApp` takes an injected database, so tests run against a temp one. Use helpers in `packages/api/test/helpers/`:

```ts
import { after, before } from 'node:test';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { insertPet } from '../helpers/fixtures.ts';

let ctx: TestDbContext;

before(async () => {
  ctx = await createTestDb();
});

after(async () => {
  await destroyTestDb(ctx);
});

// Given empty DB
// When POST /api/pets { name: "Mochi" }
// Then 201, body.name === "Mochi", GET / lists one pet
```

**Lifecycle per test file:**

1. `createTestDb()` — `mkdtemp`, `createDb(tmpPath)`, `migrateToLatest(db)`
2. `createTestApp(ctx)` — `buildApp({ db, logger: false })`
3. `app.inject({ method, url, payload })` — assert status + behavioral fields
4. `destroyTestDb(ctx)` — `db.destroy()`, remove temp dir

**Seed factories** (`fixtures.ts`): `insertPet()`, `insertLitterboxEvent()`, etc. First argument is always the `db` instance. Factory inputs are **derived** from Kysely `New*` row types and shared event data shapes (`Partial<Pick<NewPet, …>>`, `Pick<LitterboxUseEventData, …>`) — do not add parallel `Insert*Options` interfaces.

**Integration manager in tests:** use `createTestIntegrationManager(db)` (same provider registry as production). Routes depend on `DeviceIntegrationContext` — the narrow port implemented by `IntegrationManager`. Stub account-level behavior via `registerAccountManager` on the real manager.

**What is in the slice:** Fastify routes, real migrations, real SQLite, TypeBox response validation.

**What is out:** browser, Vite, production DB, real provider clouds. Mock `fetch` at the provider adapter boundary when testing normalization.

## TDD workflow

1. **Identify the boundary** — pure logic? wire contract? route + DB?
2. **Write one failing test** describing user-visible or API-consumer behavior.
3. **Run it and watch it fail** — for the reason you expect. A test that passes before the fix is testing nothing; one that fails for an unrelated reason (missing fixture, unhydrated harness, an insert the FK rejects anyway) will pass later without proving the fix. Read the assertion diff, not just the red.
4. **Implement minimally** until green.
5. **Refactor** without adding behavior — the tests you just wrote are the net.

**Pure refactors** (moving state, extracting a predicate, collapsing two passes into one) have no red step, because behavior must not change. Pin the contract most at risk with a characterization test, confirm it is **green before** you touch anything, then refactor under it. Do not manufacture a failing test to make the sequence look orthodox.

## Can it fail?

A test named for a regression must fail when that regression is put back. When the code already exists, check by hand: break it the way the name says (drop the guard, spread the object, skip the reset), run the test, see it fail, restore the code. An audit that did this found eight tests that passed against the bug they were named for. Each one was blind in one of these ways:

- **The harness merges what the bug would separate.** A helper keyed rows by timestamp, so a visit and its weight child became one entry. The test then read the child and never saw the visit. Read the outcome through a query that could show the bug: count the rows of one type, or select the row the name is about.
- **The fixture trips a different guard.** A "skipped meal" fixture also weighed 0 g, so the zero-amount guard returned early and the skipped rule went untested. Change only the input the test is about, and keep every other field realistic.
- **The oracle is the code under test.** A credential compared against the function that derives it passes with any derivation. Use a literal worked out independently (a published vector, or the value computed once by another tool).
- **The vector misses the edge.** A decrypt test whose plaintext filled a whole block could not see a padding bug, and a reassembly test with no lost fragment could not see a missing reset. Protocol and crypto tests need the case the fix was for.
- **The check names a few spellings of the leak.** Asserting that `rtc_token` is absent misses `rtcToken`. Pin an allowlist of keys: `deepEqual(Object.keys(dto).sort(), […])`.
- **The test observes too late.** After a failure clears, the very next poll fetches whether or not the failure was cleared. Observe at the moment the two behaviours differ, such as a tick before the retry would have been due.
- **The input has one candidate.** An IPv4-preference test whose device had only an IPv4 address chose it whatever the rule was. Give a choosing rule something to choose between.
- **The property is claimed, not checked.** A "submits sequentially" test passed with `Promise.all`. A name that claims ordering, concurrency or "once" must fail under the alternative. If no test can show the property, put the evidence in the commit message.

Three more habits keep a suite from failing for nothing:

- **Assert outcomes, not calls.** A test of a flag asserts what the flag changes (the segments stitched, the rows stored). Add a decoy the flag must exclude. Which directories were listed is not an outcome.
- **Tolerate a retune.** Do not tick exactly `LIMIT * BEATS` or expect exactly the default retry count. Tick generously and assert the fault or the recovery. Restate a tuning constant only when the number is what the user experiences, such as a 5-second grace period before a feed is called lost.
- **One layer owns each rule.** Test a mapping table at the cheapest layer that can see it. Higher layers test the wiring once, and never repeat the table.

### Boundary decision tree

- Touches shared schema? → update schema + integration test via `inject()`; no golden files
- Binary codec or serialization transform? → unit/contract round-trip test
- New/changed route? → integration test asserting observable behavior
- Provider normalization? → adapter unit test with inline vendor JSON fixture
- UI-only date/format math? → `ui/lib` unit test
- Shared form draft/discard/leave guard? → UI hook/kit unit test (jsdom)
- Duplicated algorithm API ↔ UI? → parity contract test; consider moving to `shared`
- Page-level “click Save”? → skip (thin glue); extend API + kit tests instead
- Performance change (an index, a query reshaped, fewer reads)? → no test for the speed. Keep or add behavior tests for what the change touches (totals, ordering, the edge rows), and put the measurement, before → after and on what data, in the commit message

### Naming

- Files: `*.test.ts` / `*.test.tsx`
- `describe` = resource or behavior area
- `it` / `test` = observable outcome

## Provider testing

- Mock HTTP at the provider client boundary (e.g. SurePet timeline JSON → stored event rows)
- Route tests stay provider-agnostic — no `provider === 'surepet'` gates in generic routes
- Mock clouds (`packages/api/test/helpers/mockCloud/`, and each provider's `test/mockCloud.ts`) are test equipment. A test asserts what our code does with their replies, and never what the mock itself returns or counts. A mock cloud's own test checks only that every capture still passes the real readers.
- Test doubles are named `mock…`, not `fake…`
- ESPHome fixture harness (`analyzerHarness.test.ts`) is opt-in; household telemetry stays gitignored

## Anti-patterns

- Line-by-line route handler unit tests
- React render snapshots / className inventory
- Tautological “renders the title prop” tests
- Coverage % gates or coverage-motivated suites
- Schema golden JSON fixtures
- Real cloud calls in CI
- Testing implementation details: internal call order, private helpers, query plans or index names, generated SQL, which column a value is stored in, a constraint or schema accepting the shape it declares. Each fails only when the code is rewritten, never when behavior breaks, and driving it through `inject()` or recording the SQL a route ran does not change that
- Exporting a private builder or helper so a test can call it with arguments the test made up
- Testing code that nothing in production calls. Delete the code, and its tests go with it
- A test harness that hand-copies production wiring (the provider list, the plugin order). Call the function production calls
- Results that depend on the host: the local time zone, a real network request (a public STUN server), a heavy subprocess on every run. Fix the zone, pass no ICE servers, and skip with `SKIP_WITHOUT_FFMPEG` (`packages/api/test/helpers/ffmpeg.ts`) when the tool is missing
- Rationale essays in test files — a paragraph arguing why the behavior is right, or restating a rule that already lives on the code under test. The `it(...)` name is the explanation; see [AGENTS.md → Code comments](AGENTS.md#code-comments)
- Deleting a test alongside an unrelated change. Removing coverage is its own commit with its own reason, not a side effect
- Parallel `Insert*Options` / fixture interfaces that duplicate Kysely `New*` or shared event types
- `as unknown as IntegrationManager` test doubles — inject account managers on the real manager instead
- `toISOString().split('T')[0]` in test fixtures (use `date-fns` `format` for local calendar dates)
- Playwright (or page RTL) to re-assert API business rules

## Commands

```bash
npm test                  # all workspaces
npm run test:unit         # unit tests only (all workspaces)
npm run test:integration  # API integration tests only
```

Every test script runs through [`scripts/test-guard.mjs`](scripts/test-guard.mjs), which stops the run when one test process passes `TEST_GUARD_PROCESS_MB` of memory or all of them pass `TEST_GUARD_TOTAL_MB`. Set `TEST_GUARD_VERBOSE=1` to print the peaks. It also points Node's compile cache at `node_modules/.cache/node-compile-cache`; `NODE_DISABLE_COMPILE_CACHE=1` runs without it.

**Focused runs** — pass a file, directory or glob to the package's `test:file` script, so it runs under the same guard; do not call `node --test` or `tsx --test` directly:

```bash
# from packages/api
npm run test:file -- src/services/devices/providers/esphome/test/analyzerSmoke.test.ts
npm run test:file -- src/services/devices/providers/esphome/test/
npm run test:file -- 'src/services/**/surepet/**'

# from packages/ui
npm run test:file -- src/hooks/form/test/
```

**PR gate:** `npm run lint && npm run typecheck && npm run test`

## Examples

| Test                                         | Type        | File                                                                             |
| -------------------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| Known cat plateau → eliminating period       | Unit        | `packages/api/src/services/devices/providers/esphome/test/analyzerSmoke.test.ts` |
| Pets CRUD via inject                         | Integration | `packages/api/test/integration/pets.test.ts`                                     |
| Litterbox encode → API serialize → UI decode | Contract    | `packages/api/test/contracts/litterboxRoundTrip.test.ts`                         |
| Draft dirty + discard confirm                | Unit (UI)   | `packages/ui/src/hooks/form/test/useDraftForm.test.tsx`                          |
| Confirm while busy blocks Escape             | Unit (UI)   | `packages/ui/src/components/ui/test/ConfirmDialog.test.tsx`                      |
| Device outage → untracked interval           | Unit (API)  | `packages/api/src/services/analytics/test/analyticsCoverage.test.ts`             |
