# PLAN — Run in Folder picker, epic E1: the stories

> Status: **S1-S5 built on `feat/folder-run-picker`, 2026-12-07; not merged, the hand checks are open.** Scope: the five stories of epic E1 of
> [PLAN_folder_run_picker.md](PLAN_folder_run_picker.md) (issue #463), each with its acceptance checks.

D-numbers and section numbers are the parent's. References were read on `origin/main` at `a8ebda79`; paths are under
`src_vs_code/`. Order: S1 and S2 (independent), S3, S4, S5. One branch, one pull request, one commit per story or more.

## For every story

- **Red first.** Add the module with its signature and an empty answer, write the test, and see it fail on its assertion (not
  on a missing module). Then the code. The summary gives the failure message and the pass for each test below.
- A test's name is the guarantee, as written below. Fixtures go through the real function (`planFolderRun`, the real provider):
  a fixture that the code declines proves nothing.
- A pure module imports no `vscode` (`PROJECT.md` rule 3). Files stay under 800 lines, functions under 50. Values are immutable.
  Numbers and sentences are named constants. Text a person reads is English.
- Run: `cd src_vs_code && npm run typecheck && npm test`, at lowered priority (`PROJECT.md` § Commands).
- A cornerstone gets a spec from a judge before a coder's brief (`subagent-models.md`). Each cornerstone lists its break-its:
  remove the named line, see the named test go red, put the line back.

## S1 — The list (CORNERSTONE)

**Goal.** One pure function says which rows the picker lists and which of them can run (D5, D6, D7, the bounds).

**Files.** New: `src/folderRunList.ts`, `src/test/folderRunList.test.ts`, `src/test/folderRunListSearch.test.ts`. Changed:
`src/treeSearch.ts`, `src/treeDataProvider.ts`, `src/folderRun.ts`.

**Change.**

1. `treeSearch.ts`: `shownChildren(source, accountId, parent, judge, terms, memo?)`, where `parent` is a node or `null` for the
   account's root. It holds the two statements of `treeDataProvider.ts:451-462`: the `parentMatched` test and the
   `filterChildren` call.
2. `treeDataProvider.ts`: `getChildren` calls `shownChildren`; a new public `shownChildrenOf(accountId, parent)` calls it with
   the provider's judge, terms and memo. The file stays at 800 lines or fewer. What the tree draws does not change.
3. `folderRunList.ts`:
   - `SKIP_FOLDER_NAME = 'skip'`, `MAX_PICKER_ROWS = 2000`, `MAX_PICKER_CHARACTERS = 1_000_000`.
   - Input: the picked folder; `childrenOf(folderId)` (storage, unfiltered); `factsOf(folder)`; `titleOf(name, folder)`;
     and, for a search only, `shownChildrenOf(folder)`.
   - `folderRunScope(...)`: the walk of D5; per folder `planFolderRun(childrenOf(folder.id), factsOf(folder))`; the
     cross-folder title reason of D6; each row with its parent node and its path of folder names under the picked folder;
     `scopeIds` (every entry of the scope, of any kind); the number of `skip` folders left out.
   - `listedRows(scope, ...)`: all Terminal rows of the scope, or, with `shownChildrenOf`, those whose id the filtered walk
     reaches. The same function decides which subfolders both walks enter.
   - A list over a bound is an answer of its own kind with the count, not a throw.
   - It reaches a line only through `planFolderRun`: it imports no `resolveCommand` and reads no `sshEntityId`, so
     `launchRoadScan.test.ts` needs no new entry.
4. `folderRun.ts`: the reason for a shared title across folders, next to `SHARED_NAME`; an optional `label` on a row, which an
   outcome's name uses when it is set.

**Acceptance checks.**

- [x] `the_folder_and_three_levels_of_subfolders_are_listed_in_the_order_of_the_expanded_tree`
- [x] `a_folder_named_skip_is_left_out_with_everything_under_it_at_any_depth`
- [x] `only_the_exact_name_skip_is_left_out_not_Skip_and_not_skip_with_a_space`
- [x] `the_picked_folder_is_listed_even_when_it_is_named_skip` (open question 2's default)
- [x] `a_nested_folder_marked_as_trash_is_never_listed`
- [x] `a_parent_cycle_ends_the_walk` (the fake source throws after a fixed number of calls, so a loop fails and does not hang)
- [x] `an_entry_that_is_not_a_terminal_entry_is_not_listed_and_is_in_the_scope_ids`
- [x] `a_terminal_entry_that_cannot_run_is_listed_with_its_reason`, once per reason that `planFolderRun` gives
- [x] `two_rows_that_could_run_under_one_terminal_title_in_different_folders_both_stop`
- [x] `a_terminal_open_for_a_row_does_not_mark_a_same_named_row_of_another_folder_as_open`
- [x] `a_list_over_the_row_bound_or_the_character_bound_is_refused_and_the_walk_stops_one_row_past_it`
- [x] `for_every_query_the_list_is_what_the_filtered_tree_shows_under_the_folder`: the REAL `CredTreeDataProvider` under the
      `vscode` stub (as `treeProviderSearch.test.ts` loads it); the expected ids are collected by walking its `getChildren`.
      Queries: one term that is a substring; two terms; a term that matches a subfolder's name; a term that matches the picked
      folder's name; `has:deps`; an unknown `has:x`; white space only; a term that matches nothing.
- [x] `a_skip_folder_that_the_search_finds_is_still_left_out`
- [x] `whether_a_row_can_run_does_not_depend_on_the_search` (a same-named sibling that the search hides still stops the row)
- [x] `the_list_builder_imports_no_search_module`, with `the_scan_finds_the_provider_importing_tree_search`
- [x] `treeProviderSearch.test.ts`, `treeSearch.test.ts` and `treeSearchMemo.test.ts` pass unchanged

**Break-its.** Remove the `skip` test from the walk: the two `skip` tests go red. Hand `childrenOf` in as `shownChildrenOf`:
the query test goes red. Remove the visited set: the cycle test goes red.

## S2 — The memory

**Goal.** Pure rules for what is remembered per pair, and the bounded stored value (D8, D9, D10, the growth budget).

**Files.** New: `src/folderRunMemory.ts`, `src/test/folderRunMemory.test.ts`.

**Change.**

- `PICKS_KEY = 'credSshManager.folderRunPicks'`, `MAX_PAIRS = 200`, `MAX_REMEMBERED_ROWS = 5000`.
- `searchKeyOf(terms)`: `''` for no term, else the SHA-256 (base64) of `terms.join(' ')`. The caller passes
  `searchTerms(query)`.
- `parsePicks(raw: unknown)`: the stored shape of the parent's section 3, checked field by field; anything else is the empty
  memory.
- `openState(pair, listed)`: per listed row (`id`, `canRun`, `approved`) its `ticked` and `isNew`, by the table of D9 and by D10.
- `afterShown(picks, key, listedIds)` and `afterRun(picks, key, shown, tickedIds)`: new values; the written pair moves to the end.
  (`afterShown` was removed after the CodeRabbit review of #469: Run is the only write; the parent's `## Changes`.)
- `pruned(picks, key, live)`: the three prunings of the growth budget, in its order.
- The store is passed in (`get`, `update`), as `treeExpansion.ts:22-26` does.

**Acceptance checks.**

- [x] `the_first_open_of_a_pair_ticks_nothing_and_marks_nothing_new` (open question 1's default)
- [x] `a_kept_row_keeps_its_tick_a_new_row_is_green_and_unticked_and_a_gone_row_drops`
- [x] `a_new_row_is_green_once_and_plain_at_the_next_open` (now `a_new_row_is_green_until_a_run_and_plain_after_it`)
- [x] `a_remembered_tick_is_not_restored_while_the_line_is_not_approved_and_is_restored_once_it_is`
- [x] `a_listed_row_that_cannot_run_keeps_its_remembered_tick_through_a_run`
- [x] `showing_the_page_keeps_every_remembered_tick_of_a_listed_row`
- [x] `no_search_and_a_search_are_two_pairs_and_case_or_spacing_alone_is_one_pair`
- [x] `one_folder_id_in_two_accounts_is_two_pairs`
- [x] `the_stored_value_holds_ids_and_one_hash_and_no_search_text` (a sentinel query is not in the JSON)
- [x] `past_two_hundred_pairs_or_five_thousand_rows_the_oldest_pairs_go_and_the_written_pair_stays`
- [x] `pairs_of_an_account_that_is_no_longer_listed_go_at_the_next_write`
- [x] `pairs_of_a_folder_that_no_longer_exists_go_at_the_next_write_of_that_account`
- [x] `a_stored_value_of_a_wrong_shape_is_an_empty_memory`, over a table: `null`, a string, an array, another `v`, a pair
      with a missing field, a row value that is not 0 or 1
- [x] `nothing_is_written_when_nothing_changed`

## S3 — The page and its messages (CORNERSTONE)

**Goal.** A pure module renders the page, holds its script and reads its messages (D3, D4, D11).

**Files.** New: `src/folderRunPickerPage.ts`, `src/test/folderRunPickerPage.test.ts`. Changed: `src/test/miniDom.ts` (the
properties `open` and `disabled` on an element), `src/test/miniDom.test.ts`.

**Change.**

- `renderPickerPage(state)`: `state` is the folder's name, the search text to show, the count of `skip` folders left out, the
  text scale, and per row: path, name, line or reason, `run` / `open` / cannot run, `ticked`, `isNew`, `approved`, over SSH.
  One function writes vault text into the page: `escapeHtml(escapeControl(text))`.
- `pickerPageScript()`: no parameter, so no value can reach the script. It ticks, opens and closes rows, keeps a not-approved
  ticked row open, sets the buttons' states and counts, handles the keys, and posts `run`, `cancel` and `zoom`. It reuses
  `zoomButtonsScript()` and `zoomApplyScript()` and adds no message listener of its own.
- `readPickerMessage(value: unknown, canRun: readonly boolean[])`: the table of D4. It answers a typed message or `undefined`.
- `PICKER_DOM`: one exported table of the ids, classes and data attributes that the page writes and the script reads.

**Acceptance checks.**

- [x] `the_page_allows_only_its_own_nonced_script_and_loads_nothing`: the policy is the other pages' string; two pages have two
      nonces; a page of plain rows has no `src=`, `href=`, `<link`, `<img` and `<iframe`
- [x] `a_hostile_folder_name_entry_name_line_or_reason_adds_no_tag_to_the_page`: the page's sequence of tags equals that of a
      page with plain values. Values: `<img src=x onerror=alert(1)>`, `</script><script>`, `</pre>`, `"` and `'`, `&lt;`
- [x] `a_line_break_or_a_bidi_control_in_a_name_or_a_line_is_drawn_as_a_visible_escape`
- [x] `a_line_of_five_thousand_characters_is_on_the_page_whole`
- [x] `two_different_lists_give_the_same_script_and_the_page_holds_no_entry_id`
- [x] `every_row_is_collapsed_at_first_and_a_row_that_cannot_run_has_no_checkbox_and_shows_its_reason`
- [x] `a_new_row_carries_the_word_new_and_the_arrival_colour`
- [x] `the_closing_button_is_on_the_page_only_when_a_listed_row_has_a_terminal_open`
- [x] `the_rendered_page_holds_every_id_and_class_the_script_asks_for`
- [x] The script, run by `runFragment` over a document built from `PICKER_DOM`:
  - [x] `run_posts_the_indices_of_the_ticked_rows_in_order_and_which_button_was_pressed`
  - [x] `ticking_a_row_whose_line_is_not_approved_opens_it_and_it_cannot_be_closed_while_it_is_ticked`
  - [x] `check_all_ticks_every_row_that_has_a_checkbox_and_opens_the_ones_not_approved`
  - [x] `run_is_off_with_nothing_ticked_and_the_closing_button_is_off_without_a_ticked_open_row`
  - [x] `escape_posts_cancel_and_ctrl_enter_does_what_run_does`
  - [x] `the_only_message_listener_takes_a_finite_ui_scale_and_ignores_every_other_message`
- [x] `a_run_message_is_read_only_with_exactly_its_keys_and_valid_indices`, over a table: a good one; an extra key; `rows`
      empty; an index below 0, at N, twice, a float, a string, of a row with no checkbox; more than N members; `closing`
      that is not a boolean; `rows` that is not an array
- [x] `cancel_and_zoom_are_read_and_any_other_type_null_or_a_string_is_refused`
- [x] `miniDom`'s two new properties have their own tests

**Break-its.** Drop `escapeHtml` on the line: the hostile test goes red. Let the reader pass an index of a row with no
checkbox: its test goes red. Let it pass an extra key: its test goes red. Remove the re-open in the script: the not-approved
test goes red.

## S4 — The road (CORNERSTONE)

**Goal.** The arrow opens the picker; Run derives again, compares and hands over to today's launcher; the native question and
its paging go (D2, D12, D13, D14, D15; the parent's sections 4 and 5).

**Files.** New: `src/folderRunPicker.ts` (the `vscode` half: the panel, one per window, the lock registry),
`src/test/folderRunPicker.test.ts`. Changed: `src/commands/folderRunCommand.ts`, `src/commands/runCommands.ts` (the host's
`shownTree`), `src/extension.ts` (`:826`), `src/folderRun.ts` (what D15 names goes; the new notices), `src/test/folderWorld.ts`
(a fake panel: its options, its page, a way to send it a message, its `dispose`; a helper that ticks every row and presses a
button), `src/test/promptSiteLedger.ts`. Removed: `src/folderRunPages.ts`, `src/test/folderRunPages.test.ts`,
`src/test/folderRunPagesCommand.test.ts`. Migrated to the helper: `folderRun.test.ts`, `folderRunCommand.test.ts`,
`folderRunEdges.test.ts`, `folderRunTitlesDuringTheWait.test.ts`, `sshRoadFolder.test.ts`, `terminalTitleRoads.test.ts`,
`sshLinkRoads.test.ts`, `consentContractEpoch8.test.ts`.

**Change.**

1. The handler: activity, `folderAt`, the scope and the list (S1), the nothing-to-pick notices and the bound's refusal, the
   memory's `openState` (S2) with `isCommandTrusted` as `approved`, the terminals recorded per open row with the row's own
   parent, the page (S3), then `afterShown` (removed after the CodeRabbit review of #469: nothing is written on show).
2. `folderRunPicker.ts`: the panel with `FORM_WEBVIEW_OPTIONS`; the page assigned once; `pushUiScaleTo`; a registry made by
   `createFormPanelRegistry()` and hooked with `closeFormsOnLock(host.vaultKeys, registry)`; a new picker disposes the old one.
3. A message: `readPickerMessage`. Not readable: close, warn, one log line. `zoom`: `applyZoomDelta`. `cancel`: close. `run`:
   the five steps of the parent's section 5, under `oneAtATime`.
4. The launcher: the two widenings of section 5. `runChosen`, `prepareAndType` and `typeAll` are otherwise untouched.
5. `launchRoadScan.test.ts` allow-lists four launcher lines of `folderRunCommand.ts` by their exact text. A line that is edited
   gets its entry edited in the same commit.
6. A migrated test keeps its name and its assertions about terminals, trust, the chain and the report; only the way it
   answers the question changes. A test about the text of a native question or about parts goes with that code, after its
   guarantee is named in S3 or here.

**Acceptance checks.**

- [x] `the_arrow_opens_a_picker_and_types_nothing_trusts_nothing_and_closes_nothing`
- [x] `the_panel_runs_scripts_loads_no_local_resource_and_keeps_its_page_while_hidden`
- [x] `the_page_is_written_once_per_panel`
- [x] `run_types_exactly_the_lines_the_page_was_sent_for_the_ticked_rows_in_tree_order` (the lines are read back from the page)
- [x] `an_unticked_row_is_never_typed_and_never_trusted`
- [x] `an_entry_whose_line_name_folder_or_ssh_link_changed_while_the_picker_was_open_is_not_typed_and_is_named`, one case each
- [x] `an_entry_trashed_deleted_or_moved_under_a_skip_folder_while_the_picker_was_open_is_not_typed`
- [x] `an_entry_that_stopped_matching_the_search_and_is_otherwise_as_shown_is_typed`
- [x] `a_folder_trashed_or_retyped_while_the_picker_was_open_runs_nothing`
- [x] `a_message_that_carries_text_types_nothing_and_closes_the_picker` (`{ type: 'run', rows: [0], closing: false, line: 'x' }`)
- [x] `a_second_run_message_does_nothing`
- [x] `a_lock_closes_the_picker_and_a_message_after_it_types_nothing`
- [x] `the_lock_notice_does_not_count_the_picker_as_a_form`
- [x] `a_click_on_another_arrow_replaces_the_open_picker`
- [x] `close_open_terminals_and_run_closes_only_the_terminals_recorded_when_the_page_was_made`
- [x] `close_open_terminals_and_run_leaves_the_terminal_of_an_unticked_open_row_open`
- [x] `run_leaves_a_ticked_row_alone_when_its_terminal_is_open`
- [x] `an_entry_of_the_scope_named_under_depends_on_is_not_run_by_the_chain_and_one_outside_the_scope_is`
- [x] `a_row_below_a_subfolder_runs_under_its_own_folders_title_and_the_report_names_it_with_its_path`
- [x] `the_report_counts_the_ticked_rows`
- [x] `the_memory_is_written_at_run_only_so_cancel_saves_nothing_and_a_new_row_stays_green_until_a_run` (it replaced
  `the_memory_is_written_when_the_page_is_shown_and_at_run_and_not_at_cancel` after the CodeRabbit review of #469: nothing is
  written on show or at Cancel)
- [x] `the_second_open_comes_back_with_the_same_ticks_and_one_run_message_starts_them`
- [x] `a_memory_write_that_fails_is_logged_and_warned_and_the_run_goes_on`
- [x] `nothing_to_pick_opens_no_picker_and_writes_no_memory`: no Terminal entry; nothing matches; no row can run
- [x] `a_list_over_a_bound_opens_no_picker_and_says_how_many`
- [x] `promptSites.test.ts` and `launchRoadScan.test.ts` pass, the ledger changed in both directions
- [x] No source file names `folderRunPages`, `askParts`, `MAX_FOLDER_LINES` or `MAX_QUESTION_CHARACTERS` (a grep, once).
      `folderQuestion` of `pinOnCreate.ts` is another function and stays

**Break-its.** Type the row the page was made from, without the fresh comparison: the changed-entry tests go red. Skip
`readPickerMessage`: the text test goes red. Register the panel in `formPanels`: the notice test goes red. Close the terminals
of a row's title instead of the recorded objects: the closing test goes red. Write the memory at Cancel: its test goes red.

## S5 — The words

**Goal.** The manifest, the help, the README, the CHANGELOG and `research/` say what the arrow now does, and nothing they say
is about the question that went.

**Files.** `package.json` (the title, by open question 4); `src/helpEn.ts`, `src/helpDe.ts`, `src/helpEs.ts`, `src/helpRu.ts`,
`src/helpUk.ts`; `src/test/folderRunHelp.test.ts`; `README.md` and `CHANGELOG.md` of the extension;
`research/module_extension.md`, `research/module_tests.md`; one pointer line in `research/PLAN_terminal_folder_run.md` and in
`research/PLAN_folder_run_pages.md`; `todo/README.md`.

**Change.** As the parent's § Docs. English first, then the four translations of the same paragraphs. Labels and commands stay
English in every language (`PROJECT.md` rule 7).

**Acceptance checks.**

- [x] `folderRunHelp.test.ts`, changed first and seen red: its verbatim list holds the new labels (`Run in Folder…`, `Run`,
      `Close Open Terminals and Run`, `Check all`, `skip`) and no longer `32`, `4000`, `part 1 of 4`, `Next`; each language
      has its own sentence for: the subfolders are listed; `skip`; only the search's matches; remembered on this computer;
      green once (since the CodeRabbit review of #469: green until a Run); a line that is not approved opens when ticked
- [x] `helpCoverage.test.ts` and `folderMenu.test.ts` pass (the menu's clauses are unchanged)
- [x] The README paragraph and the CHANGELOG entry say: a picker, subfolders, `skip`, the search, the memory, green, collapsed
      lines, and that the question in parts is gone
- [x] `research/module_extension.md` and `research/module_tests.md` describe the picker and name every new test file; no
      sentence there describes the paged question as running
- [x] `node .agents/conventions/tools/plan-lifecycle.mjs` and `node .agents/conventions/tools/pin-check.mjs` pass
- [ ] The eight hand checks of the parent are handed to the owner with the build to try, and their results are recorded in
      the parent
