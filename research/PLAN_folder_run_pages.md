# PLAN — Run on a terminal folder asks in pages instead of refusing

> Status: **IMPLEMENTED, 2026-12-05**, on `fix/folder-run-pages`; deviations and what is open: § Delivery and deviations.
>
> Superseded by [PLAN_folder_run_picker.md](../todo/PLAN_folder_run_picker.md) (#463, D15): the question in parts and `folderRunPages.ts` were removed; the picker replaces them.

Scope: `folderRun.ts`, the new pure `folderRunPages.ts`, `commands/folderRunCommand.ts`, their tests, the help in five languages, the
extension README, `research/module_extension.md`, `research/module_tests.md`, the CHANGELOG. Issue #430. Parent design:
[PLAN_terminal_folder_run.md](PLAN_terminal_folder_run.md) §3 (the modal, the caps) and §Hand checks 8.

## Symptom

*Run All in Folder* on a Terminal folder is refused before anything runs when its question is over 4000 characters or more than
32 entries have a line (`folderRun.ts:22`, `:25`, `beforeAsking` `:203`, `capRefusal` `:216`, `sizeRefusal` `:224`). The owner's
folder `wsl` holds about ten long `claude …` lines and already fails at the character cap (6193 characters). The owner wants every
entry to run, "even with 100 sessions".

## Why the caps exist, and what must hold

One native modal vouches for every line it types (`trustAll` records each line when it is accepted), so it must show each line in
full, and a native dialog does not scroll (parent hand check 8, passed for 20 lines and one long line; 32 lines and 4000 characters
are chosen, not measured). So the caps stay, **per question**. They are not dropped and nothing is shown less: more questions are
asked. Every typed line is shown whole, with the same escaping (`escapeControl`) and the same `(new)` marks, in a question that
fits both caps as rendered.

## Design (decisions, each with its reason)

**D1. Pages, nothing typed until all are accepted.** The line rows are split into consecutive pages. One modal per page, titled
`Run the entries of "wsl"? (part 1 of 4)`. All page texts are built in the same tick as the plan and the open-terminal snapshot,
before the first modal, so `(new)` marks and the snapshot describe one moment (as the single question does today). Cancel or
dismiss on any page ends the click silently (as today): no trust is written, no chain runs, nothing is typed or closed. The
single-page case is today's question, byte for byte, with today's buttons: the whole question is tried first, and pages exist only
when it does not fit.

**D2. Packing.** Items, in the order the single question shows them: `run` rows, `open` rows, then the not-run rows, then the
subfolder names. Greedy and consecutive: add the next item while the page, **rendered**, is at most `MAX_QUESTION_CHARACTERS` (4000)
and holds at most `MAX_FOLDER_LINES` (32) line rows. The measure is the rendered text, so an escape counts as what it shows
(`\u000a` is six) and the page's own header, section titles, `(new)` note and `READ_EACH_LINE` count. No constant for the overhead.
The two constants keep their names and values; their comments say "per question".

**D3. Numbering continues within a section, across parts.** A line's number is its index in its section over the whole run, as it
would be in one question (`Typed, each into a new terminal:` 1–32 on part 1, 33–64 on part 2). Reason: the person and the report
can say "line 37", and a restart at 1 on every part reads as the same lines again. A section that continues keeps its title.

**D4. What each page carries.**

| Content | Every page | Last page only |
|---|---|---|
| title with `(part i of n)` and a sentence: this question has n parts, nothing is typed until every part is accepted, Cancel on any part types nothing | yes | |
| the line rows of the page, in full, with `(new)` | yes | |
| the `(new) marks …` note, only when a row on the page is new | yes | |
| `READ_EACH_LINE` (each page vouches for its own lines) | yes | |
| the not-run rows on the page (grouped by reason) | yes, where they fall | |
| the subfolder names on the page, as the sentence `N subfolders are not run: a, b.` with that page's N | yes, where they fall | |
| `NOT_AWAITED`, the closing paragraph (and, when the folder's name was cut in the title, the full name once) | | yes |

**One placement rule for subfolders: packed across pages.** Subfolder names are items like not-run rows (they come last in item
order), each page writes its sentence from the names that fall on it, and the count in it is that page's count. No list can make a
question too long, and no name is lost. Test 8 holds a subfolder list that spans more than one page.

The last page is the one where the run is chosen, so what the choice means is on it: `NOT_AWAITED`, and the closing paragraph,
which also says that the entries with a terminal open were shown under *Terminal already open* in the parts of this question. If
that tail does not fit with the remaining items, the tail gets a page of its own (a page with no lines is allowed as the last one).
The tail is bounded (fixed sentences and a bounded folder name), so it always fits a page alone. Not-run rows and subfolder names
are not consent (nothing in them is typed), but they are packed as items with the same caps.

**D5. Buttons: the choice is per run, made on the LAST page.** Earlier pages offer one button, `Next` (and the automatic Cancel).
The last page offers `folderButtons(plan)` exactly as today (`Run`, `Close Open Terminals and Run`, or only the second when every
line row is open). Reason: a mixed choice across pages (`Run` on one, closing on another) has no clear meaning, and a closing
button on page 1 would authorise closing before the person has seen the rest. `Next` is never a run choice: only a last-page
button reaches `runChosen`.

**D6. One line too long for any page.** Today's whole-run refusal is gone, and so is "refuse because of one entry". A row whose
line, alone on a page with the longest header (`(part 999 of 999)`), still renders over 4000 characters is made a **not-run row**
with a reason (`its line is N characters, too long to show in one question (at most M): shorten it to run it here`, or, when the line alone would fit and the name makes it too long, `its name and line together are N characters …: shorten the name or the line to run it here`), before the
pages are built. It is never truncated and never typed, it is named in the not-run section and in the report, and the other
entries run. The test is applied only when the whole question does not fit; a single-page question is unchanged. If every line row
is dropped, the click reports as "nothing to type" with no modal (`nothingToType`), and that notice **names every skipped entry
with its reason** (`Typed 0 of N in "F". Not run: a, b — its line is … characters, too long …`), as a warning; a command-level test
holds it. Reason: refusing the whole folder for one entry contradicts #430 ("they must all start"), and a row that cannot be shown
in full cannot be vouched for.

**D7. Names that cannot fit.** (a) The folder's name in the title, which every page repeats, is bounded: over 60 characters
(as shown) it is the first 60, then `…`; when it was cut, the LAST page carries the full name once, cut at 500 characters with an
explicit `… (N more characters)`. The report after the run (`folderReport`) always carries the whole name as today. With a bounded
title the page overhead is bounded, so every page can take at least one item and packing always ends. (b) A single not-run name,
reason or subfolder name over the page budget (sync can store an unbounded name) is shown cut with the same explicit
`… (N more characters)`, so it fits a page alone. Only these informational strings can be cut; a line never is. Nothing cut is typed.

**D8. The guards across pages.** The snapshot of open terminals is taken before page 1 (`openTerminals`, `folderRunCommand.ts:175`)
and is the only authority to close, so a terminal opened while any page sat is not in it: the re-check after the last await
(`settleRow`/`appeared`) leaves it alone and its line is not typed, exactly as today. The trust-line re-check of linked rows
(`recheckedLine`, `CHANGED_ROW`) happens after the chain and the preparation, i.e. after the last page, unchanged. `oneAtATime` wraps
the whole page sequence, so a second click while any page is open still says it is already waiting. `trustAll` runs only after the
last page is accepted.

**D9. Size of the sequence.** At most `MAX_PARTS` = 99 pages (changed in code round 2; the first version had no cap, see Delivery and
deviations). A person answers every page before anything runs, so the count is bounded; a run that would need more is refused
before the first question (`partsRefusal`: the entries, the rows that will not run and the subfolders it has, the most a run
takes, and the way out: move some into a subfolder). The count is in every title, so the person knows how many questions come, and
every page is measured with the two digits of the bound. Nothing is stored; the pages are in memory for one click, bounded by
the number of entries (at least one row per page, at most 32). Growth budget: none (no table, cache, file or process).

## Changed files

| File | Change |
|---|---|
| `src_vs_code/src/folderRun.ts` | `beforeAsking` loses `capRefusal` and `sizeRefusal` and keeps `nothingToType`; the section builders the pages reuse are exported; constants' comments say "per question"; `folderQuestion` unchanged |
| `src_vs_code/src/folderRunPages.ts` (new, pure, no `vscode`) | `fitRows(folderName, plan, isNew)` (D6: a plan with the too-long rows made not-run) and `folderPages(folderName, plan, isNew)`: `{ text, buttons }[]`, one entry for a question that fits |
| `src_vs_code/src/commands/folderRunCommand.ts` | `planAndAsk` calls `fitRows` then `beforeAsking`; `ask` shows the pages in turn and stops on a dismissal; only the last page's answer reaches `runChosen` |
| `src_vs_code/src/helpEn.ts` `helpDe.ts` `helpEs.ts` `helpRu.ts` `helpUk.ts` | the cap sentence (`More than 32 lines, or a question over 4000 characters, is refused …`) becomes the pages rule; English is the source, labels quoted stay English |
| `src_vs_code/README.md:290`, `research/module_extension.md:2239` (and the sentence `up to 32 lines` near it), `research/module_tests.md` folder-run table | as-is text, the new tests' rows |
| `src_vs_code/CHANGELOG.md` | `[Unreleased]` → `### Fixed`: Run on a terminal folder no longer refuses a long or large folder; it asks in parts (#430) |
| `todo/README.md` | this plan's row (this commit) |

`folderRun.ts` stays far under 800 lines (about 400); the new module is about 150; the command file about 360. No version bump here
(a release is its own task).

## Tests (red-first: written and run against the unchanged code, the failure messages kept, then the code)

Pure, new `src/test/folderRunPages.test.ts` (imports `folderRunPages` with no `vscode`):

1. `a_question_that_fits_is_one_page_and_is_todays_text_and_buttons` — equals `folderQuestion` and `folderButtons`.
2. `thirty_three_lines_are_two_pages_each_within_both_caps` — 32 + 1, titles `(part 1 of 2)`, `(part 2 of 2)`.
3. `long_lines_split_by_characters_and_a_page_of_exactly_4000_is_kept` — boundary: exactly 4000 stays, one character more moves the row.
4. `every_line_appears_whole_in_exactly_one_page_in_order` — 100 rows of 200 characters, no truncation, no repeat, `(new)` kept per row.
5. `numbering_continues_within_a_section_across_pages` — page 2's run section starts at 33; the open section is numbered from 1 on its own.
6. `an_escape_counts_as_what_it_shows_in_a_page` — a newline in a line counts six.
7. `earlier_pages_offer_only_next_and_the_last_page_offers_todays_buttons`.
8. `the_tail_is_on_the_last_page_and_read_each_line_on_every_page` — `NOT_AWAITED` and the closing paragraph only last; and `a_subfolder_list_spanning_pages_names_every_subfolder_once`.
9. `a_tail_that_does_not_fit_gets_a_page_of_its_own`.
10. `a_line_too_long_for_any_page_is_not_run_with_a_reason_and_the_rest_are_paged` — `fitRows` boundary exact; and the same line in a question that fits is NOT dropped (D6 applies only when paging).
11. `every_line_too_long_reports_with_no_modal` — `beforeAsking` after `fitRows`; and at command level (`folderRunPagesCommand.test.ts`) the warning names each skipped entry and its reason, no modal, nothing typed.
12. `not_run_rows_and_subfolders_never_make_a_page_too_long` — 200 not-run rows; a 5000-character name is cut with the explicit count.
12b. `an_oversized_folder_name_is_bounded_in_the_title_and_packing_ends` — a 10,000-character folder name: every rendered page is within both caps, every item still appears once, the title is bounded and the last page carries the cut name once.

World, new `src/test/folderRunPagesCommand.test.ts` (the `folderWorld`/`held` stub world, the S3 pattern):

13. `forty_entries_are_asked_in_two_parts_and_all_forty_are_typed` — click `Next`, then `Run`.
14. `ten_long_lines_like_the_wsl_folder_run_after_every_part` — the symptom in the issue.
15. `cancel_on_the_second_part_types_nothing_trusts_nothing_and_runs_no_chain`.
16. `cancel_on_the_first_part_asks_no_second`.
17. `next_is_never_a_run_choice` — a non-last page's button types nothing and trusts nothing until the last page.
18. `a_terminal_opened_while_the_second_part_sat_is_left_alone_and_not_typed` (the D8 snapshot); and `a_terminal_closed_while_a_part_sat_is_not_run_saying_so`.
19. `a_second_click_while_any_part_is_open_does_nothing`.
20. `a_linked_row_on_the_second_part_whose_ssh_entry_changed_during_the_first_is_not_typed` (`sshRoadWorld` pattern).
21. `closing_button_on_the_last_part_closes_the_snapshot_terminals_of_every_part` — the open rows split over two pages.

Tests changed because the refusal is gone (named in the red run): `folderRun.test.ts` the cap tests (`:160-170`, `:370-394`: the
33-entry and the over-4000 refusals become "one more page" and the boundary tests move to `folderRunPages.test.ts`),
`folderRunCommand.test.ts:97` (`thirty_three_lines_refuse_with_no_modal`), `folderRunEdges.test.ts:79-101` (the bound tests). All
other existing folder-run tests stay as they are and green. `folderRunHelp.test.ts`: `VERBATIM` keeps `32` and `4000`, `OWN_WORDS`
gains each language's words for "in parts" (translations checked for facts: the numbers, "nothing typed until every part is
accepted", the English labels).

Mutations (kept in `module_tests.md` like S5's): the cap check moved from `<=` to `<`; the page header's `(part i of n)` dropped;
`Next` accepted as a run choice; the snapshot taken after page 1; `trustAll` before the last page; a line cut instead of moved.

## Docs

`research/module_extension.md` (the folder-run section: the caps are per question, the pages, the last-page choice, the too-long
row), `src_vs_code/README.md`, the five help articles, `research/module_tests.md`, the CHANGELOG. The parent plan
`PLAN_terminal_folder_run.md` stays as the history of the decision; this plan's promotion records the deviation (the refusal became
pages). Run `node .agents/conventions/tools/plan-lifecycle.mjs` and the help tests.

## Hand check (owner, in a real window, not gating)

1. The `wsl` folder with its ten long lines: two or three parts, every line readable in full, no scrolling, the buttons visible.
2. A folder of about 40 short entries: part 1 shows 32 lines and ends at the dialog's bottom with the button visible (this measures
   32 lines, which hand check 8 did not: it passed at 20). A page of about 4000 characters likewise.
3. Cancel on part 2: nothing typed, no terminal closed. `Next`, `Next`, `Run`: every entry typed.
4. 100 entries: the sequence is tolerable; if not, say so (a larger page is a measurement, not a guess).
5. With a terminal open for an entry on part 1, `Close Open Terminals and Run` on the last part closes it and types its line.

## Definition of Done

- [x] The tests above written first and watched failing, then green; `npm run typecheck` and `npm test` in `src_vs_code` green, lowered.
- [x] The five help articles, README, `module_extension.md`, `module_tests.md`, CHANGELOG updated; this plan promoted with its deviations.
- [x] `node .agents/conventions/tools/plan-lifecycle.mjs` and `pin-check.mjs` pass.
- [x] The coai plan gate (`review_plan`) at `proceed` before the tests (the coordinator's gate, 3 of 4 findings accepted); [ ] `review_code` on the finished branch is the coordinator's next step.

## Delivery and deviations

Built as designed (D1-D9), except D9, which changed in code round 2 (a bound of 99 parts: the unbounded sequence let a hostile or
huge folder ask hundreds of questions and made the marker width unknowable), and the wording of D6's reason, which code round 4
split in two (below). Deviations, all small:

- **The measure is wider than the plan said.** A part is measured with `(part 99 of 99)` AND `This question has 99 parts` (four digits
  until code round 2, see below), so a part of a run of two stays 3 characters under the cap (2 from the marker, 1 from the count),
  not 2. Tests use that slack (`SLACK`) to hit the bound exactly.
- **`beforeAsking(folderName, plan)` lost its `isNew` parameter** (it no longer measures anything); the S5 mutations M17-M21 are retired.
- **An answer that is not a button of the part ends the click** (planned only for `Next`/dismiss): any non-listed answer, on any part,
  types nothing. Test 17 became `a_part_that_is_not_the_last_never_runs_anything_whatever_it_is_answered`.
- **Test names and counts differ from the list above:** 20 pure and 13 command tests (module_tests.md names them). The old
  refusal tests were rewritten as "not refused" (`folderRun.test.ts`, `folderRunCommand.test.ts`, `folderRunEdges.test.ts`).
- **Mutations, all run and all red:** the bound `<` for `<=` (2 tests); the part marker dropped from the title (7); a non-last part's
  answer accepted as the run (1, `a_part_that_is_not_the_last_never_runs_anything_whatever_it_is_answered`); `runChosen` from the first
  part (5); the open-terminal snapshot taken after part 1 (2, among them the new
  `a_terminal_opened_while_the_first_part_sat_is_not_closed_by_the_closing_button_and_its_row_is_left_alone`, written because
  the first version of the snapshot test opened its terminal during part 2 and so could not tell part 1 from the start); a line
  cut to 150 characters instead of moved (9). The plan's "`trustAll` before the last part" is the `runChosen`-from-the-first-part
  mutation: `trustAll` is the first thing `runChosen` does, and nothing else calls it.
- **Code round 1 (coai), four findings, all accepted:** (2) `fitRows` judged a row alone as number 1, so a line that fits as `1.`
  but not as `10.` reached `fitted` and threw, stopping the whole run: it now judges each row at its number in its section, and
  packing cannot throw on a plan that went through it; (1) the single question and the parts each chose their disclosure
  sentences: they are now ONE list, `disclosures()`, with a placement per item; (3) every probe rendered all the rows left (101 s
  for 1,000 rows of 3,000 characters, now 0.4 s): a probe is limited to the items that can share a part; (0) the doc said the
  whole name once: it is cut at 500 characters with an explicit marker. The `Next` stray-answer check is unchanged.
- **Code round 2 (coai), five findings, all accepted:** (2) parts were unbounded while packing measured four digits: a run now takes
  at most `MAX_PARTS` = 99 parts (99 x 32 = 3,168 lines, far past a folder a person keeps in one place), every part is measured with
  that width, and a run needing more is refused before any question by `partsRefusal` (entry count, the most a run takes, "move some
  into a subfolder"); `folderPages` throws on such a plan, and packing stops one part past the bound so judging a huge folder stays
  bounded (the 1,000-row timing test now times the refusal, and a new one times a run of about 90 parts); the five help articles,
  README and CHANGELOG say it (one own-words regexp per language); (3) packing kept slicing the whole rest per part: it keeps one
  list and a start index and slices only the bounded window; (4) approving rewrote the trust list once per line: `trustCommands`
  reads once, adds all, and writes once, and `trustAll` uses it (red first: 100 writes against 1; first written in a separate file,
  moved into `commandTrust.ts` in round 3); (0) `fitRow` no longer mutates its counters, it
  returns the next ones; (1) the cancellation test was named for part 2 but cancelled part 3: renamed
  `cancel_on_the_last_part_after_two_nexts_types_nothing_and_trusts_nothing`, and a real middle-part cancel test added.
- **Code round 3 (coai), five findings, all accepted:** the batch trust moved INTO `commandTrust.ts` (`commandTrustBatch.ts` and its
  test file deleted; the coordinator had made the file editable by writing its NUL as `'\0'`, same fingerprints): `trustCommand` is a
  batch of one over the same key constant, so the key exists once, and the batch tests sit in `commandTrust.test.ts` with a store
  that answers nothing for another key and records every key written; membership against the stored list is a `Set`; the plan text
  and `module_extension.md` no longer say "one at a time"; the refusal for too many parts now says the limit is on everything the
  questions show (lines, not-run rows, subfolder names) and advises fewer entries, fewer or shorter names, or a subfolder.
- **Code round 4 (coai), two findings, both accepted:** (0) D9 still said "no cap on the number of pages": rewritten for the 99-part
  limit and its refusal; (1) a row skipped because its NAME and line together do not fit was told "its line is N characters …
  shorten it", even for `ls`: when the line alone (no name) would fit, the reason is now `its name and line together are N
  characters, too long to show in one question (…): shorten the name or the line to run it here`; a line that does not fit alone
  keeps the old wording (red first: a 4,000-character name with `ls` was told `its line is 2 characters`).
- **The help tests** gained one own-words regexp per language and `part 1 of 4`, `Next` in the verbatim list.

Open: the owner's hand checks above (not run: nothing here drives a native dialog); the `review_code` round; a release (no version
bump here). Nothing grows.

## Changes

- 2026-12-05, plan gate `proceed`, three findings accepted before any code: D7 gained the bounded folder name in the title (a); D6 names every skipped entry in the "nothing to type" notice; D4 has one placement rule for subfolder names (packed across pages). A fourth finding (make the real-window check a release gate) was rejected: the per-page caps are today's shipped caps, and the hand check stays the owner's, not gating.
- 2026-12-05, code round 2: a bound on the parts (99) with a refusal before any question, one write of the trust list, packing over one list and an index, immutable counters in `fitRows`: see Delivery and deviations. D9 changed (no cap became 99 parts) and is rewritten above; D1-D8 did not change.
- 2026-12-05, code round 4: D9 text brought in line with the code; a row skipped because its name and line together do not fit says so (see Deviations).
