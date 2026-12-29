# Pet Assistant - Codebase Context

## Project Overview

This is a **Pet Assistant** application focused on cat health monitoring through smart litterbox analysis. The project is a monorepo with two main packages:

- **API** (`packages/api`): Fastify-based TypeScript backend with SQLite database
- **UI** (`packages/ui`): React + TypeScript frontend with Vite

## Architecture

### Backend (`packages/api`)

- **Framework**: Fastify with TypeBox for schema validation
- **Database**: SQLite with Kysely query builder
- **TypeScript**: Native TypeScript execution with `--experimental-strip-types`
- **Structure**:
  - `src/main.ts` - Server entry point
  - `src/routes/` - API route handlers (pets, events, devices)
  - `src/database/` - Database configuration, migrations, and types
  - `<repo>/data/database.sqlite` - SQLite database file (`SQLITE_PATH` overrides it)

### Frontend (`packages/ui`)

- **Framework**: React 19 + TypeScript
- **Build Tool**: Vite
- **Routing**: React Router v7
- **State Management**: TanStack Query for server state
- **Charts / metrics**: Custom SVG and layout components (no Chart.js)
- **Icons**: Lucide React

## Code Standards & Patterns

### Date & Timezone

**NEVER** use `new Date().toISOString().split('T')[0]` or `date.toISOString().split('T')[0]` to obtain a local calendar date string. `toISOString()` returns UTC, which will produce the wrong calendar date for users in positive UTC offsets during the hours around midnight.

**ALWAYS** use one of:

- `format(date, 'yyyy-MM-dd')` from `date-fns` (uses local time)
- `createDayRange(date?)` from `@/lib/utils` when you need a full `DateRange` for a single day

### Regional formatting (display)

**NEVER** format user-visible dates, times, or grouped numbers with raw `format(…, 'HH:mm')`, `Intl.NumberFormat(undefined)`, or hardcoded locales in components.

**ALWAYS** use `useFormatters()` from `@/hooks/context/useRegionalPreferences` for display formatting. Calendar math (`yyyy-MM-dd` ranges, API query windows) uses `date-fns` + `useRegionalPreferences().timezone` — not display prefs.

### Code comments

Comments are documentation for whoever reads the file next. They are not a message to a reviewer and not a record of the conversation that produced the code.

**NEVER**:

- Address the reader or the requester (“you’ll notice”, “as discussed”, “your concern about…”).
- Narrate the change or its history (“now we also…”, “this used to…”, “previously this shipped…”, “the regression was…”). That is what git is for.
- Re-argue a decision that is already settled, or defend the code against an objection nobody reading it has.
- Use markdown headings, bold, or bullet lists inside a comment.
- Restate the signature or the line directly below.
- Repeat a rule's rationale in a second file. See **one owner per rule** below.

**ALWAYS**:

- State what the code does, and why it is shaped that way, in plain declarative prose.
- Keep it to a sentence or two — three at the absolute outside, and treat reaching for a third as a signal the reasoning belongs somewhere else. A decision that genuinely needs paragraphs goes in `{root}/docs/`, and the comment points at it. `summaries/` is not committed, so nothing tracked points into it: a code comment, a test's `todo` reason or a doc must stand without it.
- Give shared types and non-obvious functions a short doc comment.

#### One owner per rule

A rule that shows up in more than one place gets **one** home: the function, predicate, or schema field that decides it. That is the only site that carries the _why_. Every other site names the owner and says nothing more.

When the same non-obvious constraint applies in three or four places, that is a signal to **extract the predicate first and comment it once** — not to paste the reasoning at each call site. `isDeviceReachable` (API) and `isDeviceActive` (UI) exist for exactly this reason.

- **NEVER** copy a rationale paragraph across files. Duplicated prose is duplicated code with no compiler to catch the drift: when the rule changes, N−1 copies quietly start lying.
- **NEVER** restate a rule in a test that already lives on the code under test. `it('drops recognizers that are switched off')` is the whole explanation.
- **ALWAYS** prefer naming the owner (“an offer list, so it drops what `isDeviceActive` rejects”) over re-deriving its argument.

#### Comments in tests

A test's `describe` / `it` names carry the behavior; a comment adds only what the assertions cannot show on their own:

- The real-world sequence a fixture simulates (“`disconnect()` reports offline, then the socket closes and reports again”).
- Why a fixture is shaped oddly (a device owned by one test so ordering cannot couple them).
- A trap in the harness (mock timers, hydration required before events emit).

Not: why the behavior is desirable, what the production code does instead, or what a reviewer might object to.

### Code quality

The bar a senior reviewer holds every change to.

**Types, not assertions.**

- **NEVER** use `as` to make a value fit a type, or `!` to drop `null`. Annotate the variable, parameter or return type instead and let inference carry the literal (`const NOT_FOUND: Static<typeof Http404NotFoundSchema> = {…}`), or narrow with a check.
- `as const` is fine where it _derives_ something the code uses (a tuple whose element type becomes a union). It is not a patch for an object literal that lost its literal types because it had no declared type to be checked against.
- In tests, use the typed accessor (`res.json<T>()`), not `res.json() as T`.

**Control flow reads top to bottom.**

- Error and missing-record paths are **early returns**: `if (!pet) return reply.code(404).send(PET_NOT_FOUND);` then `return pet;`. Not `return pet ?? reply…`, not a ternary that hides a branch inside an expression.
- **One level of ternary at most.** A second level becomes a small named function with early returns, or a lookup table. A choice between operations (which write to run, which promise to wait on) is a named `const` or function first, never an expression inside `Promise.all([…])` or an argument list.
- A growing `if` or `switch` chain over types or providers becomes a **lookup table or a registry** (`devicePageRegistry`).

**One owner per value, not just per comment.**

- A rule both sides of the wire enforce (a pattern, a size limit, an accepted-types list, an enum) is **exported from `shared`** and imported by both, user-facing copy included: the message takes the value as a parameter rather than repeating "2MB". A comment saying "same rule as the API's X" or "the API's limit" is the smell: it means there are two copies.
- **NEVER** add a function that only renames another (`currentPresence = (db, ids) => presenceAt(db, ids)`). Call the real one.
- Within one request, **never read the same row twice**: pass what you already loaded (`pet.presence`) instead of querying it again, and fetch independent reads with `Promise.all`.

**Nothing speculative.** Build for what is planned, not for what might happen. Delete code nothing calls. **NEVER** store a value that can be recomputed just to save a code change.

**Derive or map — decide which before writing a second type.** Two declarations that look alike are either the same thing or two things that agree today. Ask which before choosing.

- **Same thing, same layer → derive.** They cannot legitimately disagree, so a second copy only buys the freedom to be wrong. The owner is whatever has to exist at runtime: a schema when something validates against it (`Static<typeof X>`), an `as const` list when something iterates it (`(typeof X)[number]`), otherwise a plain type in `shared`. Examples: the domain event payloads are `Static` of the stored schemas; `EventTypeSchema` is `Type.Index(EventDataSchema, ['type'])`; a request's "part of a target" is `Pick<FoodTarget, …>`.
- **Different layers by policy → two declarations, and the mapping is the check.** The stored archive, the wire DTO, a service model and a form draft change for different reasons. Keep each declared on its own and join them with a function that builds one from the other field by field, with a declared return type and no cast (`withTarget`, `routes/mappers/events.ts`). Drift then fails to compile at the seam, which is also where a deliberate divergence gets written.
- **NEVER** `Pick` / `Omit` / `Extract` across a layer boundary. It reintroduces the coupling the boundary exists to prevent, and hides it in a type expression.
- **Within one layer, `Pick` / `Omit` only for "is part of"**, never for "happens to have the same fields".
- A one-way assignability check (`const x: Domain = parse(...)`) is not a drift check: a field added only to the source, or an optional field added only to the target, still compiles. When two types must stay identical, derive one from the other.
- Migrations are frozen history: they keep their own literal copies (CHECK lists, unions) and never import a live constant.

**React renders are pure.**

- Anything that allocates or subscribes — `URL.createObjectURL`, timers, listeners — is created and released in an **effect**, never in render or `useMemo` (both can run more than once).
- A derived array or object handed to context or to memoized children is memoized at its source, so consumers do not see a new value every render.
- The page container owns page chrome (`SettingsFormPage`, title, back, loading); a form component owns only the form.

**Names say what a thing is.** i18n keys and identifiers carry their role. Field labels are `*_label_*` and select options are `*_option_*`; never two keys under one prefix where some are labels and some are options. One word for one thing: use the project's existing term before inventing another.

**Every threshold has a source.** A health or detection threshold cites a guideline, vendor code or a measurement ([docs/nutrition-sources.md](docs/nutrition-sources.md) is the model). With no source, leave it out.

**Tests.** One behaviour per `it`; never `cleanup()` and re-render to test a second case inside the same test. A test pins what a user or API consumer would notice, **never how the code is written** — [TESTING.md → Anti-patterns](TESTING.md#anti-patterns) owns the list, query plans and storage layout included. A test named for a regression must fail when that regression is put back; [TESTING.md → Can it fail?](TESTING.md#can-it-fail) lists how tests go blind.

**Test data is made up.** The repository is public, and a cloud id is enough to aim at someone's devices. **NEVER** put a real account's identifiers in a test, fixture or captured payload: pet, chip, household, device and user ids, serial numbers, MAC addresses, emails, tokens. Invent obviously made-up ones (`70001`, `cat@example.com`) and rewrite a captured response before it is committed.

### CSS Architecture

**IMPORTANT**: We prioritize native, semantic CSS with minimal inline styles. NO FUCKING TAILWIND.

#### CSS File Structure

Every component MUST have a corresponding CSS file:

```tsx
// MyComponent.tsx
import './MyComponent.css';
return (
  <div className="my-component">
    <a className="some-class" />
  </div>
);
```

```css
/* MyComponent.css */
.my-component {
  /* Component styles */

  .some-class {
    /* Nested element styles */
    &:disabled {
      /* Pseudo-selector styles */
    }
    @media (max-width: 768px) {
      /* Responsive styles close by the affected class */
    }
  }
}
```

**ALWAYS use CSS variables** from `packages/ui/src/theme.css` instead of hardcoding values.
**ALWAYS use CSS nesting** with one single top-level classname that contains everything else.

#### Images from the server

**Anything the server serves is drawn through `FallbackImage`** — never a bare
`<img>`. Enforced by `packages/ui/src/test/serverImages.test.ts`.

Media rows outlive their files: a snapshot is pruned, a volume is remounted
somewhere else, a seeded database names photos nobody has. A bare `<img>` answers
that with the UA's broken-image glyph and the alt text spilling out of a 52px
square. `FallbackImage` answers it with an icon sized to its box, and it is the
only place that behaviour is written down.

- `Avatar` and `MediaTile` already render through it, so reach for those first —
  a pet's photo is an `Avatar`, a wall of media is a `MediaGrid` of `MediaTile`s.
- `fit="contain"` where the photo _is_ the content (an event's full frame);
  the default `cover` is for anything that reads as a thumbnail.
- The exemptions are the primitive itself and a local object-URL preview of a
  file the user just picked — there is no request there to fail.

#### One stylesheet, one namespace

There is no CSS modules and no code splitting here: every stylesheet is
concatenated into one global sheet, so a class declared at the outermost level
of two files is one class that two components take turns losing. Three clauses,
enforced by `packages/ui/src/test/cssStructure.test.ts`:

- **One top-level class per file.** Everything else nests inside it. Reopening
  the same root under `@media (prefers-color-scheme: dark)` to restate tokens is
  still one namespace and is fine. `@media` / `@supports` / `@container` are
  transparent to this rule — a second root does not become legal by hiding
  inside a breakpoint.
- **The root is named after the file.** `CardList.css` → `.card-list`. A route's
  stylesheet takes a `page-` prefix and drops the redundant `Page` suffix —
  `Overview.css` → `.page-overview`, `AddEditPetPage.css` → `.page-add-edit-pet`
  — which is what keeps `.overview` and `.settings` out of the namespace
  components draw from. Colocated components under `pages/*/components/` are
  ordinary components and take no prefix.
- **No file selects outside its own namespace.** Never another component's
  class, and no bare element selector on markup you did not author. A component
  that needs to style what a caller passed it says so at the slot, with `>` or
  `@scope` — it does not reach down the tree and hope.

The global layer — `index.css`, `App.css`, `theme.css`, `styles/*.css` — is
exempt: those are the only sheets that own bare element selectors and
free-standing utilities.

`KNOWN_VIOLATIONS` in the checker is **empty**, and that is the finished state:
every stylesheet in `src` now names its own namespace. It may only shrink, and a
file that starts passing **must** have its line deleted in the same commit — a
stale entry fails the suite, so the list cannot rot into a graveyard. Adding a
name back needs the justification a revert would.

**No raw spacing `px` in component CSS.** Padding, margin, gap, and inset must use `--space-*` (or a semantic token that resolves to one, e.g. `--card-padding`, `--page-section-gap`). Same for type: `--text-*` / `--font-*` / `--line-height-*`, not bare `13px` / `600`.

- **NEVER** copy a design-file number into CSS because Figma said `15px`. Map it to the nearest existing token (`15` → `--space-md` / `16px` is fine; do not invent `15px`).
- If the design needs a value that is **not** on the scale and snapping would materially change the layout, **stop and confirm with the user before adding a new token** in `theme.css`. Do not silently ship a one-off `px` or a local custom property that is just a magic number in disguise.
- Hairlines, borders, and shadows may keep literal `px` where the theme already does (`1px` borders, shadow blur radii). That exception is not a license for layout spacing.

#### Sizing & layout

These are the rules that keep chrome from drifting between routes. Each one exists because a page, a control, or an element decided its own geometry and stopped agreeing with its neighbours.

**Controls take their height from the scale, never from their padding.** `--control-height-sm|md|lg` is what `.button`, `.input`, `.select` and composed fields like `SearchInput` resolve to. The scale steps up below 768px so nothing tappable lands under 44px.

- **NEVER** set `padding` on `.button` to resize it. Padding no longer decides the height, so it only breaks the box. Set `--button-padding-inline`, `--button-height` or `--button-font-size`.
- A new control that shares a row with a button or a field **MUST** take its `min-height` from the scale. Buttons sized by padding and fields sized by different padding can never agree — that is how the default button ended up 13px taller than the input beside it.

**Two page measures, and only two.** `#content` caps at `--page-measure-wide`; a single-column list or form opts down with `.page-shell-narrow`. `.page-shell-wide` / `.page-shell-bleed` opt out entirely.

- **NEVER** give a page root its own `max-width` + `margin: 0 auto`. Each measure is centred inside the last, so a private width moves the app bar sideways on every navigation into and out of that route, and the offsets compound per level.
- Shell classes live in `src/styles/page-shell.css`. A page's own stylesheet describes what is _inside_ the page, not how wide the page is.

**Page rhythm is two tokens:** `--page-header-gap` (below `AppHeader`) and `--page-section-gap` (between a page's top-level sections). **NEVER** override `.app-header`'s margin from a page stylesheet. The one exception is a page laid out as a gapped flex column, which zeroes the margin and lets the column gap carry it.

**Header actions anchor to the heading's first line.** `.app-header-bar` is `align-items: start` on desktop, and `.app-header-actions` carries `min-height: var(--app-header-title-line)` so a control shorter than the `<h1>` still centres on it. **NEVER** restore `align-items: center` there: a grid row is as tall as its tallest cell, so centring drops the primary button by half a subtitle on the pages that have one, and pushes the `<h1>` down on the pages whose action is tall.

**Form controls do not inherit the document font.** `index.css` resets `button, input, select, textarea { font: inherit }`.

- **NEVER** re-add a local `font-family: inherit` / `font: inherit` band-aid to a component.
- A className worn by both an `<a>` and a `<button>` — `CardListItem`, `AppHeaderBar`'s back control, anything that renders a link for a route and a button for an action — **MUST** be checked at both. Only the `<button>` keeps the UA's `line-height: normal`, and a few pixels of difference there moves everything below it.

### Component Architecture

#### Use the kit — flag gaps, never hand-roll

**Screens are built from the components that already exist, as they are.** Before writing markup or CSS for anything that looks like a list, row, card, header, field, button group or sheet, find the component that already draws it (`components/ui/`, `components/ui/form/`, `CardList`, `FormSection`, `PickerList`, …) and use it.

- **NEVER** swap a kit component for your own markup because it renders slightly wrong — a missing gap, a column that does not line up, a header that sits too close. A hand-rolled copy forks the look: the next screen uses the real component and the two drift apart.
- **Fix it at the owner, or stop and ask.** A defect that is plainly the component's own (a missing `gap`) is fixed in that component's stylesheet so every caller gets it, and the summary says so. Anything that changes the component for its other callers is **flagged to the user before** any workaround: which component, what is wrong, and the options. Asking first is always cheaper than custom markup that has to be torn out later.
- **When nothing in the kit fits, the page may have its own part.** Search `components/` and the other pages' `components/` folders first. Ask before building it, or show a small prototype, and name the new part and the gap it fills in the PR or summary. It lives in that page's `components/` folder. A design file that draws it does not replace asking.
- **A second page needing it moves it to the shared kit**, and both pages import it. Never copy it, and never import it from another page's folder.
- A page or feature stylesheet **lays out** kit components (a grid, a measure, a gap between them). It never restyles them or re-creates their parts.

#### Composition over extension

**Strong preference: compose. Do not extend, and never duplicate.** When something needs to do more, the answer is another part composed alongside the existing ones — not a prop that switches what the component _is_, and not a second component that copies the first one's machinery in order to add one mark to it.

The test: a prop that changes what a component **looks like** is fine — `ChartLegend`'s `bar` / `inline` resolves to a class and nothing else. A prop that changes what a component is **made of** — adding structure, handlers, or whole regions — is the wrong shape.

The shape to reach for: the parent owns the shared machinery (the scale, the layout, the measuring, the state) and publishes it through context; every mark, field, or panel is a child that asks for what it needs and draws itself. Adding a capability is then an import and a child declaration, and the parent never learns what the new thing is. `components/charts/Trace.tsx` + `TraceLayers.tsx` + `traceScale.ts` is the worked example.

**Do not cite this codebase as precedent for the opposite.** Most of it predates this rule. "The neighbouring component does it this way" is a **finding, not a justification** — treat what you find as work to flag and migrate, not as a pattern to copy. Known open case: `WeightSignalChart` gates **27 sites** off one `isInteractive` flag — axis strip, playhead, pointer handlers, bout shading, μ/σ overlays — which is two components wearing one name. Expect more; the shape to spot is a boolean or `mode` prop guarding whole regions, and two files carrying the same scaling/measuring code.

When you meet one: migrate it if you are already editing that file, and say so. If the migration is genuinely a separate change — `WeightSignalChart`'s pointer math depends on its letterboxed `meet` viewBox, so folding it in moves the coordinate system with drag behaviour riding on it — flag it explicitly in your summary instead of quietly extending it further. **Never add a new branch to a flag that is already the problem.**

#### Dumb views, logic in the container

**A component that renders should not also decide.** Split every non-trivial surface in two:

- **The view** — props in, markup out. No fetching, no analysis, no `useMemo` over domain data, ideally no `t()`. It takes values that are already resolved and already formatted, so it can be read, reused, and rendered in a test without a provider stack. `ReadoutGrid`, `SectionLabel`, `ChartLegend`, `SheetPageHeader` and every `TraceLayers` layer are this.
- **The container** — the wrapper that does the deciding: hooks, queries, domain math, i18n, formatting. It owns the _what_, composes dumb views for the _how_, and is the only half that knows the domain.

Pure domain math leaves React entirely, into a plain module beside the component (`litterboxPeriodStats.ts`, `analyzeWaterSegments.ts`, `buildEventFacts.tsx` → `EventFacts.tsx`). Prefer returning **domain values** (numbers, indices, token names) and formatting in the container — a model that has to be handed a `t` to be tested is harder to test than one that returns numbers.

The smell: a component file that imports an analyzer _and_ declares markup. If you are reaching for `useMemo` to derive a reading inside a component that also renders it, the derivation belongs one level out.

#### TypeScript Component Pattern

```tsx
import * as React from 'react';
import { cn } from '@/lib/utils';
import './ComponentName.css';

interface ComponentNameProps extends React.ComponentProps<'div'> {
  variant?: 'default' | 'primary' | 'secondary';
  size?: 'sm' | 'md' | 'lg';
  customProp?: string;
}

const ComponentName = React.forwardRef<HTMLDivElement, ComponentNameProps>(
  (
    {
      className,
      variant = 'default',
      size = 'md',
      customProp,
      children,
      ...props
    },
    ref,
  ) => {
    return (
      <div
        className={cn('component-name', variant, size, className)}
        ref={ref}
        {...props}
      >
        {children}
      </div>
    );
  },
);

ComponentName.displayName = 'ComponentName';

export { type ComponentNameProps };
export default ComponentName;
```

- Define utility functions outside the component whenever they don't depend on props or state.
- Avoid typecasting unless absolutely necessary.
- Avoid `any` unless absolutely necessary.

#### Utility Functions

- Use `cn()` from `@/lib/utils` for conditional class names
- Reuse generic unknown-shape helpers from `@/lib/utils` (for example `isRecord()` and `getStringValue()`) instead of redefining local copies.
- Always forward refs for reusable components
- Export both component and prop types

#### UI copy

**UI copy — keep it quiet.** Default surfaces show label, value, and actions only. Do not add helper text, footnotes, or "why this matters" paragraphs unless the user explicitly asks or the interaction is genuinely non-obvious. Explanations belong in edit/confirm flows or docs — not stacked under every read-only field.

#### Screens and behaviour

- **NEVER** select, advance or change a setting on the person's behalf. Show unknown as unknown, never as zero.
- Cover the empty, error and offline states, and check the screen at phone and desktop widths.
- Say each thing once: no label, icon or section that repeats what is already on screen.
- **NEVER** open a dialog or drawer over another. A sub-step is a page inside the open one (`SheetPages`). The exception is a `ConfirmDialog` for a true destructive.

#### Forms

**Contract:** draft locally → primary **Save** persists → **Cancel** discards. Never auto-save (on change / blur / debounce) on anything that looks like a form — including a page of switches, which gets the same row with the primary disabled until dirty. Cancel must not act as a “back” after already saving.

**The commit row** — a screen that disagrees with these rules is wrong:

- One row per screen, after the last card (or `FormTile` grid), **in the page column** — `FormShell` wraps `FormCard`, never the other way round. A `FormActions` inside a `FormCard` is a bug, and so is a second Save in the page header.
- `Cancel` (`neutral`) · primary, right-aligned, `padding-top: --space-lg`, **no hairline above it**. One filled button per row.
- **Navigation is not a form action.** Page back and step back are the `AppHeaderBar` back control; the row never grows a Back. `leading` is the far end of the row: the page's destructive, or state (“2 new selected”). Never a second commit.
- **Card-local buttons are tools** — Test recognition, Rescan, Scan barcode. Left-aligned inside the card at the point of use, `size="sm"`, `secondary` for the real tool and `ghost` for the incidental one. Never in the commit row.
- Mobile stacks the same row full width in flow. **Nothing is sticky, fixed or floating** — `MobileNav` is the app's only fixed bottom surface.
- Modals own their footer: desktop dialog gets the pair, a mobile sheet gets one primary (handle and scrim already dismiss). `DialogFooter` and `ConfirmDialog` follow the same grammar as the row — `Cancel` is `neutral` there too, and only the confirm is filled.
- **Destructives sit in `leading`** — `danger`, opening a `ConfirmDialog`, as far from the commit as the row is wide. `FormShell.css` buys that distance back in vertical space once the row stacks.
- **An entity with a lifecycle** (close/reopen as well as delete) moves those out of the row into a trailing `CardList` below it, one row per action with a `sm` button; `PetLifecycleSection` is the reference. `leading` stays for pages with only a delete.

**Kit** (`packages/ui/src/components/ui/form/`):

- `FormShell` — `<form>` + optional `FormError` + `FormActions`; wraps the card
- `FormCard` / `FormCardHead` / `FormCardBody` — the card the fields sit on, its tile + title + subtitle header (provider brand tile, or `DeviceTypeTile` for devices), and the field stack
- `FormTile` — one field as a mini-card, label left and a compact control right, laid out in a `ResponsiveTileGrid` inside `FormShell`. For forms made of many small values (a device's settings), where a full-width field per value stretches a three-digit number across the page. The tile is the surface, so no `FormCard` goes around the grid; the section heading is a `SectionHeader` above it, outside any tile
- `FormActions` — `Cancel` (`neutral`) left, Save/Create/Register (`primary`) right, optional `leading` at the far end; `cancelVariant` only where the default is genuinely wrong
- `FormInlineDiscard` — a `FormActions` preset (Keep editing `neutral` · Discard `danger`) that swaps into a dirty modal's footer; **never** a second `Dialog` over the form modal
- `FormError` — mutation error banner
- `FormInput` / `FormSelect` / `FormTextarea` / `FormDatePicker` / `FormSwitch` — RHF-wired fields
- Dumb controls (`Input`, `Select`, …, `FormField`) for non-RHF / draft-mode sections
- `LabeledSwitchField` — switch + enabled/disabled label

**Hooks** (`packages/ui/src/hooks/form/`):

- Entity / multi-field pages → `useAppForm` (RHF wrapper) + controlled `Form*` fields
- Small sections / modal field clusters → `useDraftForm` + dumb controls in `FormField`
- `useDraftForm` requires a content-aware `baselineKey` (not entity id alone) so server refreshes resync the draft; use `requestReset` for Cancel-that-discards without navigate
- Full-page leave guard → `useUnsavedBlocker(isDirty)` + `DiscardUnsavedDialog`. **Cancel just navigates** (e.g. `navigate('/settings')`) — do not also call `requestDiscard` before navigate, or the user gets two confirms.
- Modal dismiss when dirty → `requestDiscard` + swap footer to `FormInlineDiscard` (Keep editing / Discard). **Never** stack a second Dialog over the form modal.
- What the app can undo → do it at once and offer Undo in a toast (`useToast`), never ask first. Deleting an event and changing its cat are the reference (`useUndoToast`). The undo names the exact save it takes back, and a refusal says so.
- True destructives (a delete with no way back) → `ConfirmDialog` is fine (different intent than discard).
- Chart-heavy annotation draft stays local in `AnnotationWorkspace` (custom dirty + `onDirtyChange` for visit/route guards) — do not force it through `useDraftForm` for bout drag perf.

**Chrome:**

- Settings edit pages → `SettingsFormPage` + `LoadingState`
- Provider / device add + edit → `PageBackLink` + `FormCard` + `FormCardHead` + `FormCardBody` (never fields on the bare page background)
- Destructives with no undo → `ConfirmDialog` (never `window.confirm`)
- Full-page unsaved leave → `DiscardUnsavedDialog`
- In-modal unsaved discard → `FormInlineDiscard`

**Wizards:** the header back control walks the plan — labelled with the step it lands on, and with the page outside the wizard on the first step, where back is the way out. The row is the same `Cancel` · `Continue`/`Register`/`Finish` every other form has, where Cancel abandons the flow. Both route through the shell's `requestLeave`, so a step-local `requestDiscard` would ask twice; report dirty state up with `onDirtyChange` instead. A step whose only action is Continue (`PickProviderStep`, `SelectAccountStep`) still spaces it like the row: `--space-lg`, no hairline.

### API Patterns

- Use TypeBox for request/response validation
- Organize routes by resource (e.g., pets, events)

#### Types

- Derive types using TypeBox Static<> for DTOs
- Derive db types using Kysely
- Define interfaces and types in `src/types/` and reuse them when possible.
- Always search for existing types before creating new ones.
- Avoid typecasting unless absolutely necessary.
- Avoid `any` unless absolutely necessary.

#### Schema names

A schema's name says which slot of an HTTP exchange it fills, so a reader knows which way it travels and where it plugs in.

- **A schema that fills a slot is named after it:** `…ParamsSchema`, `…QuerySchema`, `…BodySchema`, `…ResponseSchema` for Fastify's `params`, `querystring`, `body` and `response`. It keeps the suffix even when it only re-exports a shared shape (`PutPetPresenceBodySchema = PetPresenceSchema`).
- **Parts and enums take no slot suffix.** `EventTypeSchema` and `PetMicrochipSchema` travel both ways, and a suffix on them would be wrong half the time.
- **A vendor cloud's schemas start with the vendor** (`PetKit…`, `PetLibro…`, `SurePet…`) and use the same suffixes from the client's side: `…BodySchema` is what we send, `…ResponseSchema` is what their endpoint returns, and `…ResponseEnvelopeSchema` is the wrapper a cloud puts around every response. A compiled check is named after its schema, without the vendor prefix and with `Check` in place of `Schema` (`SessionResponseCheck`).
- **Stored and configuration shapes are not messages:** `…ConfigSchema`, `…RuntimeStateSchema`, `Stored…Schema`.
- Bodies still named `…RequestSchema` and SurePet's `…Payload…` / `…Data…` names predate this rule and are renamed in one pass. Never add a new one.

#### Errors

- HTTP error bodies are `{ statusCode, error, message }`, declared with the schemas in `src/routes/httpErrorSchemas.ts`. **NEVER** redeclare them per route file or hand-build one inline.
- A missing record is a **404 with that schema**, never `throw new Error('… not found')`, which Fastify answers with a 500.
- A guard in a service throws an `Error` subclass carrying `statusCode` (`PresenceWriteRefused`). The route lets it propagate and Fastify's default handler writes the body; routes do not translate refusal objects into replies.

#### Persistence vs API schemas

- Kysely DB types (`packages/api/src/database/types/`) are declared **independently** of `packages/shared/src/schemas/api/` DTOs. Only genuinely representation-independent primitives may be shared across the boundary (id lists such as `ENERGY_MODEL_IDS`, enums such as `EventCauseDTO`).
- The stored schemas in `storedEventData.ts` **own** the domain payload types: `domain/events.ts` is their `Static`, so the canary validates exactly what the code reads. When storage has to diverge from what the code works with, that is when a separate domain type and a real Stored→domain mapper appear — not before.
- **Never** alias a JSON DB column type to an API DTO type (e.g. `export type EventData = EventDataDTO` in `EventTable.ts`).
- Persisted-row validation uses a **DB-owned corruption canary** (`parseStoredEventData`), not the API response schema (`EventDataSchema` / `parseEventData`). The canary rejects out-of-band garbage; it is not a normalization or coercion layer.
- `EventDataSchema` / `parseEventData` remain the Fastify wire contract for POST/PATCH bodies and API responses after serialization.
- **Out of scope / future story:** full bidirectional Stored↔DTO mapping when persistence shapes intentionally diverge from the wire contract, and multi-row resiliency (skip corrupt rows in list endpoints with partial-success accounting). Do not mistake boundary restoration for those being solved.

#### Route Structure

```typescript
import { Type, type FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { db } from "../database/index.ts";

// Schema definitions
const GetEntitySchema = Type.Object({
  id: Type.Number(),
  name: Type.String(),
  // ... other properties
});

const entityRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  fastify.get(
    "/",
    {
      schema: {
        response: {
          "200": Type.Array(GetEntitySchema),
        },
      },
    },
    async () => {
      return await db.selectFrom("entity").selectAll().execute();
    },
  );

  // ... other routes
}
export default const entityRoutes;
```

#### Database Patterns

- Use Kysely query builder for type-safe SQL
- Define table types in `src/database/types/`
- Handle migrations in `src/database/migrations/`
- Use TypeBox for API schema validation

#### Query performance (potato hardware)

**Assume potato hardware.** This app runs on Raspberry Pis and other low-end hosts — not just dev laptops. Micro-lags compound: sequential awaits, N+1 queries, and extra HTTP hops that feel "free" locally add up fast under real load.

**Default patterns:**

- **Independent reads** → `Promise.all` (e.g. parent row + child rows when both keys are known upfront). Never await sequentially out of habit.
- **Related rows for many parents** → one batched query (`WHERE parent_id IN (...)`), then group in JS. Never loop-query per row.
- **API shape** → embed small related payloads (e.g. `children[]` on single-resource GET) instead of a second round-trip when the row count is tiny (0–2).
- **Lists** → paginate flat; if nested relations are needed, batch-fetch for the page — not N+1 per item.

SQLite is in-process, so JOIN vs two parallel queries is usually a wash for single-row lookups; prefer whichever keeps handler code simple. The win is avoiding _sequential_ chains and _N+1_ loops, not JOIN theology.

#### Device providers and integration boundary

External integrations (ESPHome, SurePet, inference, cameras, etc.) follow a **provider-agnostic wrapper** with the smallest blast radius: vendor-specific HTTP, auth, and payload shapes live under `packages/api/src/services/devices/providers/<name>/` only. Routes, shared DTOs, and UI must not grow per-provider snowflakes (no `/accounts/:id/<vendor>/…` endpoints, no `useSurePet*` hooks, no `provider === 'surepet'` feature gates).

**Composable surface (shared + routes):**

- **Capabilities** on each `DeviceProvider` and returned by `GET /devices/providers` — UI and wizards branch on flags (`supports_discovery`, `supports_pet_linking`, `skip_discovery`, `supported_device_types`, etc.), not hardcoded provider names.
- **Generic account actions** — e.g. `GET /devices/accounts/:id/discover`, `GET /devices/accounts/:id/remote-pets`; the route resolves the account manager and calls optional methods (`discoverDevices`, `listRemotePets`) without checking `account.provider`.
- **Normalized linking** — `ProviderRemotePet` / `ProviderPetLink` in `packages/shared/src/schemas/api/integrations.ts`; persisted links use `external_pet_id` and opaque `metadata` (e.g. tag IDs). Providers map to/from their cloud API inside the provider package only.
- **Lifecycle hooks** on `AccountManager` when needed (e.g. `onDeviceRegistered`) instead of provider checks in route handlers.

**Where provider-specific code is allowed:** provider package implementation, provider-scoped config/state schemas in shared when needed for validation (e.g. `surepet.ts` account credentials), provider-named UI **flow** modules under `packages/ui/.../flows/<provider>/` for registration forms only — not for transport types or API paths. Event `provider_data` may stay discriminated by provider for dedup/ingest; do not mirror that in generic settings or list APIs.

**Provider state siloing (UI):** Only **provider-specific UI modules** may import provider-scoped shared schemas (e.g. `SureFeederState` from `surepet.ts`) or parse `device.state` / account config internals. Generic device surfaces — list cards, detail page shells, settings lists — must stay ignorant of vendor field names and enum values.

- **Wire format:** `GetDeviceResponse.state` remains `Record<string, unknown>`. Live state from controllers should include a flat `provider` discriminant (same pattern as event `provider_data`), e.g. `{ provider: 'surepet', bowl_status, ... }`.
- **Parsing:** Provider UI owns the parse, e.g. `parseWithSchema(SurePetDeviceStateSchema, device.state)` in `devicePageRegistry`, and maps enums to labels. Do not cast `device.state as SureFeederState` in generic components.
- **Composition:** Use registries (e.g. `devicePageRegistry`, `deviceCardStatusRegistry`) keyed by `device.provider` + `device.type` to mount provider views. Registries import provider components; generic callers only call `resolveDevicePage(device)` / `resolveDeviceCardStatus(device)`.
- **Colocation:** Provider device UI lives under `packages/ui/src/pages/devices/components/<provider>/` (detail views, card status widgets, formatters). Registration wizards stay under `.../flows/<provider>/`.

When adding a new cloud provider, extend capabilities + optional `AccountManager` methods first; add a new generic route only if the capability is truly new and shared across future providers.

## Domain Context

### Core Entities

1. **Pets** - Cat profiles with basic information
2. **Devices** - Smart litterbox devices
3. **Events** - Litterbox usage events with sensor data

### Key Features

- **Litterbox Analytics**: Weight-based visit detection and analysis
- **Health Monitoring**: Tracking elimination patterns and weights
- **Data Visualization**: Charts for visit frequency, weight trends
- **Event Processing**: Raw sensor data analysis and pattern recognition

### Data Flow

1. Smart litterbox sensors generate raw weight data
2. Events are processed to detect visit phases (entry, elimination, exit)
3. Frontend visualizes patterns and trends
4. Manual verification and annotation capabilities

## Development Commands

### Root workspace

```bash
npm run test                    # All workspaces (see TESTING.md)
npm run test:unit               # Unit tests only
npm run test:integration        # API integration tests
```

### API (`packages/api`)

```bash
npm run start                   # Start dev server with watch mode
npm run migrate                 # Run database migrations
npm run reset-db               # Reset database and run migrations
```

### UI (`packages/ui`)

```bash
npm run start                   # Start Vite dev server
npm run build                   # Build for production
npm run lint                    # Run ESLint
npm run preview                 # Preview production build
```

## File Naming Conventions

- **Components**: PascalCase (`PetSummaryCard.tsx`)
- **CSS Files**: kebab-case matching component (`pet-summary-card.css`)
- **API Routes**: lowercase (`pets.ts`, `events.ts`)
- **Database Types**: PascalCase with Table suffix (`PetTable.ts`)
- **Utilities**: camelCase (`apiClient.ts`, `utils.ts`)

## Import Patterns

### Frontend

```typescript
// External libraries first
import React from 'react';
import { useQuery } from '@tanstack/react-query';

// Internal imports with @ alias
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { PetCard } from '@/components/pet/PetCard';

// CSS import last
import './ComponentName.css';
```

### Backend

```typescript
// External libraries first
import { Type } from '@fastify/type-provider-typebox';

// Internal imports with relative paths
import { db } from '../database/index.ts';
```

## Dependencies Overview

### Shared

- **TypeScript**: Primary language for both frontend and backend
- **Node.js**: Runtime environment
- **Binary payloads** (`packages/shared/src/binary/`): versioned encode/decode for compact DB/network blobs (e.g. litterbox `raw_data`). Prefer `Uint8Array` APIs; API code may wrap with `Buffer` where needed.

### Backend Key Dependencies

- **Fastify**: Web framework
- **TypeBox**: Schema validation
- **Kysely**: SQL query builder
- **better-sqlite3**: SQLite driver

### Frontend Key Dependencies

- **React 19**: UI framework
- **TanStack Query**: Server state management
- **React Router v7**: Client-side routing
- **Custom charts**: SVG/CSS metric and signal views in components
- **Vite**: Build tool and dev server

## Theme & Design System

The application uses a comprehensive design system defined in `theme.css` with:

- **Dark/Light mode support** via `prefers-color-scheme`
- **Consistent color palette** for primary, secondary, success, warning, error states
- **Semantic spacing scale** from 2px to 64px
- **Typography scale** from 12px to 48px
- **Control height scale** (`--control-height-*`) shared by buttons and form fields, stepping up under 768px for touch
- **Page measures** (`--page-measure-wide` / `--page-measure-narrow`) and **page rhythm** (`--page-header-gap`, `--page-section-gap`)
- **Border radius** and **shadow** systems
- **Z-index layering** for modals, dropdowns, tooltips

Always reference these variables instead of hardcoding values to maintain design consistency and enable easy theming updates. See [Sizing & layout](#sizing--layout) for the rules that go with the last two scales.

# General rules

- **Commit messages** — use Conventional Commits with a package scope: `type(scope): imperative subject` (e.g. `fix(ui): hide stale compartment selectors`). Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`, `build`. Scopes: `api`, `ui`, `shared`, or cross-cutting `docs` / `deps`. See [CONTRIBUTING.md](CONTRIBUTING.md#commit-messages).
- **Testing** — see [TESTING.md](TESTING.md) for boundaries, harness usage, TDD workflow, and anti-patterns. Commands live in [CONTRIBUTING.md](CONTRIBUTING.md#tests).
- Any summary .md or explanation of changes MUST go in the `{root}/summaries/`
  folder, so as not to pollute the git history.
- Always assume Both the UI and API are running in the background when you want to run things.
  If you want to test something, ask the user.
- I repeat, no fucking tailwind. anywhere.
