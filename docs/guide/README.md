# The in-app user guide

These files are the user guide shown in the tool's guide panel (the **◨** button on each page). Edit them like any
Markdown file; the tool picks them up on its next build. See [IN_APP_HELP_PLAN.md](../../IN_APP_HELP_PLAN.md).

## Files

One file per page, named `NN-<page>.md`. `NN` sets the order in the guide; `<page>` is the id the page's buttons use
(`01-connect.md` → `connect`).

## Adding a page

Everything else (loading, rendering, the panel, the buttons, the checks) is shared, so a new page needs only:

1. **The chapter:** `docs/guide/NN-<page>.md`. Copy the shape of an existing one and use the sections that apply:
   *What this page is for* (`about`), the page's areas (one section each, with a table of every field and button:
   what it shows or does), *step by step* for the main tasks, and *If something goes wrong* (`problems`: what you
   see → cause and fix). Use the labels exactly as the screen shows them.
2. **Follow the page:** in the page's component, `useHelpPage('<page>')`. An open guide then switches to this chapter
   when the user arrives, and back to the previous one when they return to it.
3. **◨ by the title:** wrap the title as `<div className="screen-title"><h2>…</h2><HelpButton page="<page>" /></div>`.
4. **ⓘ where it helps:** `<HelpButton page="<page>" section="<id>" />` next to a card title or field label. In a
   `<label>`, give the label `htmlFor` and the input an `id`, or the button becomes the label's control.
5. `npm run test:db`: it checks every link, ⓘ, ◨ and `useHelpPage` resolves.

Dialogs (`.modal-backdrop`) stop at the guide's edge, so the guide stays usable beside them.

## Module tabs: one chapter per tab, one section per stage

Every module tab has the same four stages, but what each stage shows and does differs by tab. So:

- **Shared stage chapters** (`03-discover.md` … `06-report.md`) explain the controls every tab has: the stage rail,
  sync, the asset table, the details drawer, Build plan, Run, the run table, follow-ups. Each control once.
- **Tab chapters** (`10-access-management.md` … `14-network-configurations.md`) have one section per stage:
  `{#discover}`, `{#plan}`, `{#execute}`, `{#report}`. They hold only what is true of that tab at that stage, and
  link to the shared chapter for the common controls, e.g. `[the asset table](#discover/asset-table)`.
- The stage title's **◨** (`StageTitle.tsx`) opens the tab's chapter at the current stage's section, and an open
  guide follows the tab and stage. The tab → chapter map is `MODULE_CHAPTERS` in `src/renderer/src/help/guide.ts`.
  Runtime Manager has no chapter yet (on hold), so its stages have no ◨.
- A tab-specific **ⓘ** target gets its own `##` section, with an id that starts with the stage
  (`{#discover-versions}`), placed right after that stage's section.

### Style

- **Reader:** someone running a migration from a commercial org to GovCloud. They know Anypoint; they don't know
  this tool's code. Never name files, functions or tables in a chapter.
- **Shape:** as `01-connect.md` and `02-overview.md`: short paragraphs; a table for every set of fields, buttons,
  columns or statuses (*Control | What it does*, *You see | Cause and fix*); numbered steps for tasks; callouts only
  where a mistake costs something (`IMPORTANT`, `WARNING`, `CAUTION`) or saves time (`TIP`).
- **Labels exactly as on screen**, in **bold**, including case and punctuation (**↻ Re-plan**, **Skipped / manual**).
- **Specific, not generic.** Each tab section says what *this* tab does at *this* stage: its own categories, what
  one row is, what is compared, which steps run in which order, what is skipped and why. A sentence that would be
  just as true on every tab belongs in the shared chapter, not here.
- **Only what the code does today.** No plans, no "soon". Where the code and `USER_GUIDE.md` disagree, the code wins.

### Words to use

| Word | Meaning |
|---|---|
| Wave | A saved unit of work: business groups and environments migrated together |
| Scope | The business groups and environments in a wave |
| Snapshot | The tool's saved copy of both orgs' business groups and environments |
| Sync | Reading a tab's objects from both orgs into the tool's database (Discover) |
| Org-level | An object that belongs to the whole org (root business group), shown whatever the scope |
| Status | An object's state in the asset table: **Not migrated**, **Differs**, **Migrated**, **Failed**, **Skipped / manual** (`{{assetStatuses}}` in a chapter) |
| Differs | The object exists in the target, but compared fields differ |
| Acknowledge | Accept a difference, so the object counts as migrated |
| Plan, step | The plan is the ordered list of steps Execute will run; a step is one object to create or update |
| Blocked, Manual | Plan actions the tool won't run: blocked until something else is fixed; manual, done by hand |
| Out of date | The selection, scope or sync results changed after the plan was built: **↻ Re-plan** |
| Run | One Execute pass over the plan |
| Follow-up | Something left for a person to do, listed in Report and on the Overview |

### Who explains what

| Concept | Explained in | Others link to it |
|---|---|---|
| Waves, scope, snapshot, auto-sync | `02-overview.md` | yes |
| Stage rail, sync, asset table, filters, statuses, details drawer, Acknowledge | `03-discover.md` | yes |
| Build plan, actions, Out of date, step drawer | `04-plan.md` | yes |
| Run, stop and resume, results, sign in again | `05-execute.md` | yes |
| Runs, latest result per object, follow-ups and resolving them | `06-report.md` | yes |
| A tab's categories, compared fields, steps, skips, follow-up reasons, own panels | that tab's chapter | from other tabs only when one tab depends on another |

### What each tab section covers

Every item is answered, or the section says it doesn't apply to this tab.

| Section | Must cover |
|---|---|
| `#discover` | The categories (`{{categories:<tab>}}`); what one row is; org-level vs per business group or environment; what sync reads; what **Differs** compares, per category; what can't be selected, and why; the tab's own panels, columns and drawer fields |
| `#plan` | The step types in run order and what each does; every reason for **Blocked** or **Manual**, with its fix; the tab's plan options; when the plan goes Out of date |
| `#execute` | What each step does in the target; what is skipped and why; what raises a follow-up (the reason shown); anything specific about stopping and resuming |
| `#report` | The tab's own tables (e.g. new client ids); the follow-ups it raises and how to resolve them; what to do after this tab (which tab depends on it) |

### Ask, don't guess

Writers (people or agents) ask instead of guessing when:

- the code and `USER_GUIDE.md` disagree and the reason isn't clear;
- the screen label can't be found in the code;
- it isn't clear whether a behaviour is on purpose;
- a concept seems to belong to another chapter (see *Who explains what*).

A question names the chapter and section, what is unclear, and the code lines read. Until it is answered, leave
`*Open question: …*` in the section; nothing ships with one left in.

## Format

```markdown
# Chapter title                        ← one per file, first line

## Section title {#section-id}         ← each ## is a section: a chip in the panel, and a target for ⓘ buttons

Text, **bold**, `code`, lists and tables (GitHub style).

### Sub-heading                        ← inside a section

See [Signing out](#sign-out).          ← a section of this chapter
See [Waves](#workspace/waves).         ← a section of another chapter

> [!NOTE]                              ← callouts: NOTE, TIP, IMPORTANT, WARNING, CAUTION
> Text of the callout.

{{browserLoginHosts}}                  ← a value filled in from the code
```

Rules:

- Keep the `{#section-id}` when you rename a section: buttons and links point at it.
- Raw HTML isn't rendered. Use Markdown only.
- Links to web pages open in the browser.

## Values from the code

| Placeholder | Filled with |
|---|---|
| `{{browserLoginHosts}}` | The control planes that offer browser sign-in, as a list |
| `{{assetStatuses}}` | The asset table's statuses, as the chips show them |
| `{{categories:<tab>}}` | A tab's Discover categories in table order, as a list, marked *org-level* or *not selectable*. `<tab>` is the chapter id, e.g. `{{categories:exchange}}` |
| `{{planSections:<tab>}}` | A tab's Plan sections that aren't Discover categories (API Manager, Anypoint MQ) |

Use a placeholder wherever the code has the list, so the guide can't fall behind it.

## Checks

`npm run test:db` includes `src/renderer/src/help/__tests__/guide.test.ts`, which fails when a file has no title,
two sections share an id, a placeholder is unknown, or a link or ⓘ button points at a section that doesn't exist.
