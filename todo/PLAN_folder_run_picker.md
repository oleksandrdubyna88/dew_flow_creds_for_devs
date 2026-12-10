# PLAN — Run in Folder opens a picker: check the sessions to start, remembered per folder and search

> Status: **E1 built on `feat/folder-run-picker`, 2026-12-07; not merged, the eight hand checks are open.** Scope: the VS Code extension only (`src_vs_code`): the folder run's road,
> a new webview page, a local memory in `globalState`, the help in five languages, README, CHANGELOG, `research/`. Issue #463.

Stories: [PLAN_folder_run_picker_E1.md](PLAN_folder_run_picker_E1.md). Every `file:line` below was read on `origin/main` at
`a8ebda79` (extension 1.27.0). Paths are under `src_vs_code/` unless they start with `research/` or `todo/`.

## Goal

With many terminal sessions in a folder, the green arrow on the folder (*Run All in Folder*) starts every entry. The owner wants to
search, tick some sessions and run only those, and to get the same ticks back the next time, so that only **Run** is left to press.

## The owner's decisions (#463, 2026-12-07), not reopened

| # | Decision |
|---|---|
| 1 | The arrow on a folder always opens a picker, with a search and without one. It lists the Terminal entries of the folder **and of every subfolder**. In search mode it lists only the matches. Matching is the search's own, partial matches included. |
| 2 | A folder named exactly `skip`, at any depth, is ignored with everything in it, also when the search finds it. The Trash is never listed. |
| 3 | Each row has a checkbox. **Run** starts only the checked rows. |
| 4 | The choice is remembered per (folder, search text). The empty search is a pair of its own. It is stored on this computer only, in VS Code's storage: not in the vault, not synced. |
| 5 | A kept entry keeps its box. An entry that was not in the list the last time is highlighted green once and is unchecked. An entry that is gone disappears. |
| 6 | Each row's line is collapsed by default and can be expanded to the exact line. The picker replaces #430's paged question on this road, so every line stays reachable before Run. |

On this road they replace decision A (only the folder's direct entries) and decision C (always a modal that lists the lines) of
`research/PLAN_terminal_folder_run.md:98-100`, and the paging of `research/PLAN_folder_run_pages.md`. Decision B there (an entry
whose terminal is open is not typed into) stays.

## Today (verified)

1. **The arrow.** Command `credSshManager.runFolder`, title *Run All in Folder* (`package.json:1026-1034`), hidden from the palette
   (`:1302-1305`), on a folder row as `inline@0` and in its menu (`:1425-1434`) when the row's context value ends in `:runall`:
   a folder of type `terminal` that is not in the Trash (`src/treeRowText.ts:121`).
2. **The target.** The handler notes user activity and reads the folder again from storage
   (`src/commands/folderRunCommand.ts:111-128`). `folderTarget` refuses a missing node, a node that is not a folder, a folder of
   another type and a folder in the Trash (`src/folderRun.ts:414-430`). One run per (account, folder) at a time
   (`folderRunCommand.ts:135-147`). The handler does not read the lock state.
3. **The rows.** `planFolderRun(storage.getChildren(account, folder), facts)` (`folderRunCommand.ts:151`, `folderRun.ts:84-93`) reads
   the folder's DIRECT children only. Each entry is one row, and the first reason wins (`folderRun.ts:95-187`): not a Terminal
   entry; no command, or a refused `{name}` (`planLaunch`, `:120-132`); a control character in the name, or `{config}` in the
   line (`:166-171`); the shell's refusal (`:135`); a name shared with another row that could run (`:174-187`); else `open` when
   a live terminal of its title exists, else `run`. Subfolders are only named: "N subfolders are not run" (`:318-323`).
4. **The question.** It is always asked (`folderRunCommand.ts:160-171`), as one native modal or as parts of at most 32 lines and
   4,000 characters, at most 99 parts (`folderRun.ts:25`, `:28`; `src/folderRunPages.ts:53`, `:93`, `:142`, `:168`;
   `folderRunCommand.ts:174-183`). Every line is shown whole, with `(new)` on a line not approved on this machine
   (`folderRunCommand.ts:150`, `folderRun.ts:299-302`, `src/commandTrust.ts:42-45`). The open terminals are recorded before the
   first part (`folderRunCommand.ts:166`, `:186-188`).
5. **After the answer** (`runChosen`, `folderRunCommand.ts:199-211`): the lines to type are trusted in one write (`trustAll`); the
   dependency chain runs, with every direct entry excluded (`src/dependencyRunHost.ts:78-87`); then `prepareAndType`
   (`folderRunCommand.ts:214-229`) prepares each SSH-linked row in row order (`:247-259`) and types with no await in between
   (`:296-302`): the re-check `settleRow` (`folderRun.ts:352-361`), each line into a NEW terminal (`folderRunCommand.ts:345-354`,
   `src/terminalGuard.ts:68-74`), and one report (`folderRun.ts:378-403`).
6. **What is typed** is `row.line`, resolved once when the rows are made (`folderRun.ts:12-15`). An entry edited while the modal is
   open is typed as it was shown.
7. **The search plays no part.** The handler never reads the filter, and its host cannot reach the tree provider
   (`src/commands/runCommands.ts:31-47`, `src/extension.ts:826`).
8. **Nothing is remembered**, because there is nothing to choose.

**The search today.**

- A query is lowercased and split on white space, and every term must be found (`searchTerms`, `src/treeSearch.ts:25-30`), each
  as a substring of the row's own text (`matchesTerms`, `:57-59`). That substring test is the partial match. The text is the
  name, folder type, user, host, port, database or VPN type, command, command note, key path, script language and tags
  (`nodeHaystack`, `:34-55`), and never a secret.
- `has:`, `is:` and `mcp:` tokens are capability filters (`src/searchPredicates.ts:83-98`, `:119-125`). `buildJudge` joins them
  with the text (`src/providerSearch.ts:18-40`).
- Under a folder the tree shows each child that matches or has a matching descendant (`filterChildren`,
  `treeSearch.ts:193-214`). When the folder's own text matches a pure text search, the tree shows all its direct children
  (`parentMatched`, `src/treeDataProvider.ts:451-462`). That flag reads the direct parent only. The count on the search row
  carries it down every level (`countMatches`, `treeSearch.ts:236-274`), so the count and the tree can differ for an entry two
  levels below a folder matched by name.
- The live query is `provider.searchQuery` (`treeDataProvider.ts:251-253`). `treeDataProvider.ts` is 800 lines long, the limit.

**What else the design rests on.**

- The extension's other pages are webviews already (eleven `createWebviewPanel` sites). Their shared parts: `escapeHtml` and
  `jsonForScript` (`src/webviewHtml.ts:112-114`, `:162-164`); the policy
  `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-…'` with a fresh nonce (`src/backupPage.ts:202`, `:214-215`);
  a message reader that checks every field (`isBackupPageMessage`, `backupPage.ts:88-94`); page scripts run in tests by
  `runFragment` (`src/test/miniDom.ts:154-178`); the text zoom every page carries (`src/zoomControl.ts`,
  `src/uiScaleHost.ts:37-62`).
- Every lock closes the open forms (#258): a registry (`src/formPanels.ts:72-96`) hooked to the lock event
  (`closeFormsOnLock`, `src/lockNow.ts:46-51`, wired at `src/extension.ts:274`). The forms' options keep a hidden page alive
  (`FORM_WEBVIEW_OPTIONS`, `formPanels.ts:35-39`).
- A memory in `globalState` with a size bound exists: `ExpansionMemory` (`src/treeExpansion.ts:28`, `:37`, `:93-137`). It holds
  account and node ids in the clear (`:50-54`). Nothing in this extension calls `setKeysForSync`, so `globalState` does not travel
  with Settings Sync.
- The tree's names, hosts and lines are sealed at rest under a device key (`src/storageManager.ts:147-195`,
  `src/metadataCipher.ts`). Ids are not.
- A terminal's title is `Creds: <direct parent folder> / <entry>` (`src/terminalTitles.ts:29-32`, `:66-70`), and it is the key a
  terminal is found by (`src/pinnedTerminal.ts:192-195`).
- Every place that can put a question on the screen is listed in a ledger that a test holds exact
  (`src/test/promptSiteLedger.ts:71`, `promptSites.test.ts`).

## Design

### 1. The surface: a webview panel (D1)

| Need | QuickPick | Tree view | Webview panel |
|---|---|---|---|
| Checkboxes | yes (`canPickMany`) | yes (`TreeItem.checkboxState`) | yes |
| A collapsible row with the exact line, never cut | no: an item's texts are single lines that the widget cuts | no: a child row is one line, cut at the view's width, whole only in a hover | yes: `<details>` with a wrapped `<pre>` |
| A green highlight for a new row | no | the label's colour, through a decoration provider | yes |
| A Run button | an accept key or a small title icon | a title-bar icon only | a labelled button |
| A place for what the run will do (what closing means, what is not awaited) | no | one message line | text on the page |
| Keyboard | yes | yes | native controls, plus a few keys |
| Theme colours | yes | yes | the `--vscode-*` variables |
| Cost | none | a second view in the side bar | an HTML surface that holds vault text |

The two "no" cells for the QuickPick and the tree view are from the API's documentation, not measured here. **A webview panel**,
because the picker is the person's consent for the typed lines, and only a webview can show every line whole. Its cost is known
here: the other pages pay it with shared parts.

**The panel (D2).** `createWebviewPanel('credSshFolderRunPicker', …, ViewColumn.Active, FORM_WEBVIEW_OPTIONS)`: scripts on,
`localResourceRoots: []`, and the page kept while its tab is hidden, so the ticks survive. One picker per window: a click on any
folder's arrow closes the open picker and opens a new one. The page is written once (`webview.html` is assigned once per panel),
and a reload of the window does not bring it back (no serializer).

**The page (D3).**

- The policy of the other pages, with a fresh nonce per page. No remote content: no `src`, no `href`, no font, no image.
- Every text that comes from the vault (a folder name, an entry name, a line, a reason) goes through `escapeControl`
  (`src/transitSecretReport.ts:244`) and then `escapeHtml`, exactly once, in one function. The page script is a constant: no
  vault text is written into it, and it reads the rows from the page.
- A row is addressed by its **index** in the list. The page holds no entry id.
- Layout per row: a checkbox, then `<details>` whose `<summary>` is the folder path under the picked folder, the name and the
  marks (`new`, `terminal open`, `over SSH`, `not approved`), and whose body is the line in a `<pre>` that wraps and is never
  cut. A row that cannot run has no checkbox and shows its reason.
- Above the rows: the folder, the search the list was made for, `Check all`, `Uncheck all`, `Expand all`, `Collapse all`, the
  zoom control. Below: `READ_EACH_LINE` (`src/dependencyRun.ts:242`), the not-awaited sentence, the closing paragraph when a
  listed row has a terminal open (`folderRun.ts:223-227`, `:325-330`), and the buttons **Run**, **Close Open Terminals and Run**
  (present when a listed row is open; `folderRun.ts:30-31`) and **Cancel**.
- Green: a row that is new in the list gets a left border and the word `new` in
  `var(--vscode-credSshManager-newArrival, …)`, the colour the tree uses for an arrival (`package.json:288`). The word is there
  so that the mark does not depend on colour.
- Keys: Tab reaches every control; Space ticks; Enter on a summary opens it; Up and Down move between rows, Right opens a row
  and Left closes it; Ctrl+Enter is **Run**; Escape is **Cancel**. When the page opens with a ticked row, the focus is on
  **Run**.

**The messages (D4).** The page is untrusted input.

| Direction | Message | Check |
|---|---|---|
| page to host | `{ type: 'run', rows: number[], closing: boolean }` | exactly these keys; `rows` has 1 to N members, each an integer index of a row that had a checkbox, no index twice; `closing` is a boolean |
| page to host | `{ type: 'cancel' }` | exactly this key |
| page to host | `{ type: 'zoom', delta }` | handed to `applyZoomDelta`, which takes only a finite number |
| host to page | `{ type: 'uiScale', px, label }` | the shared `zoomApplyScript`: only this type, only a finite `px`; `label` is set as text |

A message that fits no row of the table types nothing, closes the picker and says so in one warning and one log line. No text
from the page is ever typed, shown or stored: only indices and one boolean come back. The page's script has one message listener,
the zoom's.

### 2. The list

**The scope (D5).** A walk from the picked folder over `storage.getChildren`, in display order: in each folder its subfolders
first, each whole, then its own entries (`siblingOrder`, `src/stateKeys.ts:37-51`). The walk does not enter:

- a subfolder whose name is exactly `skip` (the same bytes: `Skip` and `skip ` are ordinary folders);
- a Trash folder (`isTrashFolder`, `src/trash.ts:28-30`). The picked folder itself cannot be in the Trash (`folderTarget`); the
  test is for a nested folder that sync or a hand edit marked as Trash;
- a folder it has visited, so a parent cycle in synced data ends.

The rule about `skip` is for the folders BELOW the picked one (open question 2).

**Which rows can run (D6).** Per walked folder, today's `planFolderRun` over that folder's unfiltered children with that
folder's facts, unchanged. Then one more reason over the whole scope: two rows that could run and have the same terminal title
(the same parent folder NAME and the same entry name, in different folders) would share a terminal, so neither runs, as two
same-named rows of one folder do today. A non-Terminal entry is not listed. A Terminal entry that cannot run is listed without a
checkbox, with its reason. Whether a row can run does not depend on the search.

**Which rows are listed (D7).** Without a search: every Terminal entry of the scope. With a search: those the filtered tree
shows under the picked folder, walked with the same exclusions. The rule is the tree's own, called and never copied:

- `shownChildren(source, accountId, parent, judge, terms, memo)` is extracted into `treeSearch.ts` from
  `treeDataProvider.ts:451-462` (the `parentMatched` test and the `filterChildren` call). The provider's `getChildren` calls it,
  and a new public `shownChildrenOf(accountId, parent)` on the provider calls it with the provider's own judge, terms and memo.
- `RunCommandsHost` gets `shownTree: { query(): string; childrenOf(accountId, parent): readonly TreeNode[] }`, filled from the
  provider at `extension.ts:826`.
- `folderRunList.ts` takes `shownChildrenOf` as a parameter and imports neither `treeSearch` nor `searchPredicates`.

So the list is what the person sees in the tree: a substring match, every term, the capability filters, and all direct children
of a folder matched by its name. Where the count and the tree differ, the picker follows the tree. The page says which search
the list was made for. A query of white space only is no search.

**Bounds.** At most 2,000 listed rows and 1,000,000 characters of names and lines as shown. Both are chosen, not measured. A
list over either opens no picker: one sentence gives the count and says to narrow the search or to run a subfolder. The count
stops one row past the bound. The bounds limit the page, not the work before it: the whole scope is walked and every row judged
(titles, the `skip` dependency check) before the count starts (a deviation, below).

**Nothing to pick.** No Terminal entry in the scope, nothing that matches, or no row that can run: a notice (the last with the
reasons, as today), no picker, and the memory is not written.

### 3. The memory

**Key (D8).** `(accountId, folderId, searchKey)`. `searchKey` is the empty string for no search; otherwise it is the SHA-256 of
`searchTerms(query).join(' ')`, the search's own split, so two spellings that the search treats alike share a pair. The search
text itself is never stored: it is typed text, it can be a fragment of what the tree seals at rest, and a paste can put anything
into the box.

**What is stored.** One `globalState` key, `credSshManager.folderRunPicks`:

    { "v": 1, "pairs": [ { "a": "<accountId>", "f": "<folderId>", "s": "<searchKey>", "rows": { "<entryId>": 0 | 1 } } ] }

`rows` holds every entry the picker listed for the pair the last time, with 1 for a ticked one. `pairs` is ordered oldest first.
It holds ids and one hash: no name, no line, no search text, no secret. Someone who can read the profile's state file sees
which entry ids were under which folder id, and can confirm a guessed search word; names, hosts and lines stay sealed. Sealing
this value under the device key was considered and left out: it needs a second reader of that key, for ids the expansion memory
already holds in the clear. The value is read as untrusted input: a shape that does not parse is an empty memory, never a throw.

**The rules (D9).** Pure functions in `folderRunMemory.ts`, with the store passed in, as `treeExpansion.ts` does.

| Moment | What happens |
|---|---|
| The picker opens, the pair has no memory | No row is green, no row is ticked (open question 1). |
| The picker opens, the pair has a memory | A listed row that the memory holds is **kept**: ticked when the memory says so and D10 allows it. A listed row that the memory does not hold is **new**: green, unticked. A remembered row that is not listed is **gone**. |
| Right after the page is shown | Nothing is written (changed 2026-12-07, `## Changes`): a new row stays green on every open until a Run. |
| **Run** | The one write: `rows` becomes exactly the listed ids; gone ids drop here. A ticked row is 1; a row shown ticked and unticked by the person is 0; a row shown unticked because it cannot run or its line is not approved keeps its remembered tick. No write when nothing changed. |
| **Cancel**, a closed tab, a lock | Nothing more is written: the ticks of the last Run stay (open question 5). |

A failed write is logged, shown in one warning ("the ticks were not saved"), and does not stop the run. Two windows that write at the same moment can lose one pair's update; the
cost is ticks to set again, never a run, because the memory only pre-ticks boxes and D10 guards what a pre-tick may do.

### 4. Consent and security

The picker is the consent. These hold, and each has a test.

1. **Every line the host may type was sent to the page whole**, in that row's own block. The host cannot see the screen, so it
   promises what it sent. What the screen then does is the page script's rule, proved by running the script.
2. **A box comes back ticked only when it is remembered AND the row's exact line is approved on this machine (D10)**
   (`isCommandTrusted`, the entry id and the line). A remembered row whose line is not approved comes back unticked, marked
   `not approved`. Reason: a line can arrive or change by sync or an accepted share (`commandTrust.ts:6-24`). Without this, a
   changed line would sit collapsed behind a remembered tick and one press of Run would type it unread. With it, a line typed
   after "only press Run" is one this person approved before, unchanged, which is what a single arrow types with no question
   today.
3. **A line that is not approved opens when its row is ticked, and stays open while it is ticked (D11)**, also under `Check all`.
   The first run of a folder therefore shows each line it types, as the paged question did; later runs stay collapsed.
4. **Run types only what was shown, and nothing that changed (D12).** See section 5.
5. **Approval is recorded as today**: `trustAll` for the lines to type, in one write, before the chain.
6. **A lock closes the picker (D13).** The panel is registered in its own registry made by `createFormPanelRegistry()` and
   hooked with `closeFormsOnLock`, both as they are. It is not put in `formPanels`: the lock notice counts those as forms with
   typed input lost. A Run message that arrives after the panel closed is dropped.
7. **The dependency chain keeps its own question** (`describeRunPlan`), for the lines the chain runs. The picker replaces only
   the folder's question.

A lock does not stop a new click on the arrow: today's handler has no lock check, and #463 does not ask for one.

### 5. Run: derive again, compare, then today's launcher (D12)

When a valid `run` message arrives:

1. The picker closes first, so a second press cannot start a second run.
2. The folder is read again (`folderAt`). A refusal is a warning, and nothing runs.
3. The scope is built again from storage (section 2, D5 and D6; no search is needed for it). For each chosen index, in list
   order, the host takes the entry id it kept for that index and the row the fresh scope gives for that id:
   - no such row (deleted, in the Trash, moved out, now under a `skip` folder): not typed, "it is no longer under this folder";
   - a row that cannot run now: not typed, with its reason;
   - a row whose name, line, folder path or SSH link is not what the page was sent: not typed, "it changed while the picker
     was open: open the picker again";
   - otherwise it is typed. The row comes from the fresh scope, so the line is derived from the entry id at this moment, and
     it equals the line that was shown. Its `run` or `open` kind is the one the page showed.

   An entry that no longer matches the search but is otherwise as shown is typed: the consent was for the line.
4. The memory is written (section 3).
5. The launcher runs as it is: `runChosen` with a plan of the chosen rows, the terminals recorded when the page was made for
   the chosen `open` rows only (`Close Open Terminals and Run` closes those objects and no others: an unticked row's terminal
   stays open), and, as the chain's `exclude`, every entry of the scope,
   listed or not. Today's rule ("a direct entry named under *Depends on* is not awaited") thus covers the subfolders too, and
   the sentence on the page says so.

The launcher's own checks after its awaits stay: `settleRow`, each row's terminal key read from storage by id
(`entryTerminalKeyOf`), and for an SSH row `linkedNow` and `recheckedLine`. As today, an edit made while the chain runs does
not change what is typed: the shown line is.

Two small widenings of the launcher: the open terminals are recorded with each row's own parent folder (today one folder is
every row's parent, `folderRunCommand.ts:92-94`), and a row below a subfolder is named `sub / name` in the report. The guard
"one run per folder at a time" (`oneAtATime`) covers the run, not the open picker.

**Order (D14).** The terminals start in the order of the fully expanded tree: in each folder its subfolders first, each whole,
then its own entries, the ticked rows only. SSH rows are prepared in that order before anything is typed; then every line is
typed in that order, each into a new terminal. The lines do not wait for each other.

### 6. What goes (D15)

The folder's native question and its paging have no other caller, so they go with their tests: `folderRunPages.ts`,
`folderQuestion` (`folderRun.ts:230`; the function of the same name in `pinOnCreate.ts:122` is another one and stays),
`disclosures` and its placements, `lineSection`, `subfolderSentence`, the two caps, `planAndAsk`, `ask` and `askParts`. Their
sentences that still hold move to the page. The ledger row `folderRunCommand.ts#askParts#showWarningMessage#1` goes, and the
new `createWebviewPanel` site gets its row. The command's title becomes **Run in Folder…** (open question 4); its id stays.

## Growth budget

| What grows | Size | Who retires it | Interrupted |
|---|---|---|---|
| `credSshManager.folderRunPicks` | One remembered row is about 42 bytes of JSON, one pair's header about 150. At 18 pairs of 40 rows: about 33 KB. Hard bound: 200 pairs and 5,000 rows in all, about 240 KB. | On every write, in this order: pairs of accounts that are no longer listed; for the written pair's account, pairs whose folder no longer exists; then the oldest pairs, until both bounds hold. The written pair is the newest and is never dropped. | A write that did not land leaves the earlier value. There is no in-flight state. |
| The open picker | One panel per window, at most 2,000 rows | Run, Cancel, a lock, the tab's close, a new picker, a window reload | Nothing is stored for it |

## Boundaries

| Item | Who builds it | The other plan's part |
|---|---|---|
| Decisions A and C, and the paging, on the folder road | this plan | `research/PLAN_terminal_folder_run.md` and `research/PLAN_folder_run_pages.md` get one line under their status that points here (story S5) |
| A folder-level command template, `fresh` disposing by name, the other items of `todo/PLAN_terminal_runs_followups.md` | that plan | none: disjoint, no order between them |

## Not in this plan

- A lock check on the arrow. Checkboxes per subfolder. A filter box inside the picker (the search is the tree's).
- A change to terminal titles, so that two folders of one name stop colliding (D6 refuses such rows and says why).
- The single arrow, the chain's question, the agent's roads.

## Build order

S1 the list, S2 the memory (S1 and S2 do not depend on each other), S3 the page, S4 the road (needs S1 to S3), S5 the words.
One branch `feat/folder-run-picker` from `origin/main`, one pull request. S1 to S3 add modules that nothing calls until S4.

## Test plan, red first

Each test is written first and seen failing on its assertion, not on a missing module: the module is added with its signature
and an empty answer before the test runs. Names state the guarantee. The full list is in the stories.

| Area | File | What it proves |
|---|---|---|
| The list | `folderRunList.test.ts` | nesting at three levels in tree order; `skip` at any depth, exact name only; a nested Trash; a cycle ends; a non-Terminal entry is not listed; a row that cannot run is listed with its reason; a title shared across folders stops both; both bounds |
| The list and the search | `folderRunListSearch.test.ts` | with the REAL provider under the `vscode` stub, for a set of queries, the listed ids equal the Terminal entries reachable through `getChildren`, minus `skip` and Trash; a `skip` folder that matches is still left out; `folderRunList.ts` imports no search module, with a companion that the scan finds `treeDataProvider.ts` importing it |
| The memory | `folderRunMemory.test.ts` | first open; new, kept, gone; green once; a tick only when remembered and approved; Run and Cancel; both bounds and the three prunings; a malformed stored value is an empty memory; the stored value holds no search text (a sentinel query) |
| The page | `folderRunPickerPage.test.ts` | the policy and the nonce; no `src` or `href`; a hostile name and line (`<img>`, `</script>`, `</pre>`, a newline, a bidi control) leave the page's tag sequence equal to a plain row's; a 5,000-character line is whole; the script, RUN by `runFragment`: what Run posts, a not-approved row opens when ticked and cannot be closed while ticked, the buttons' states, the one message listener ignores anything but a finite `uiScale` |
| The message reader | `folderRunPickerPage.test.ts` | each row of the D4 table, and each way to break it: an extra key, an index out of range, twice, a float, a string, a row with no checkbox, an empty list, a non-boolean `closing`, an unknown type |
| The road | `folderRunPicker.test.ts`, the migrated `folderRun*.test.ts` | the arrow opens a picker and types nothing; Run types exactly the lines the page was sent, in tree order; an entry edited, moved, trashed or put under `skip` while the picker is open is not typed and is named; text in a message is never typed; a second Run message does nothing; a lock closes the picker and a later message types nothing; `Close Open Terminals and Run` closes only the terminals recorded at the page; the memory after Run and after Cancel |
| The words | `folderRunHelp.test.ts`, `folderMenu.test.ts`, `helpCoverage.test.ts`, `promptSites.test.ts` | the five languages hold the new labels byte for byte and their own sentences; the manifest's menu is unchanged but for the title; the ledger is exact |

`miniDom` gets two properties (`open`, `disabled`) with their own tests. The page and its script read their ids and classes
from one exported table, and a test checks that the rendered page holds each one the script asks for.

## Hand checks (the owner, in a real window)

1. Keyboard only: open, tick, expand, Run, Cancel. 2. Dark, light and high-contrast themes: the green row and the word `new`.
3. A folder of 200 sessions opens and scrolls without a pause. 4. *Lock Vaults* while the picker is open closes it.
5. Hide the tab and come back: the ticks are kept. 6. A Remote-SSH or WSL window. 7. A search that matches a folder by name
lists what the tree shows. 8. Run with all ticked from memory: only one press.

## Docs

- Help, five languages (`helpEn.ts`, `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts`, article `basics`): the picker, the
  subfolders, `skip`, the search, the memory on this computer, green, collapsed lines and when one opens itself, what Run and
  the closing button do. The sentences about parts, 32, 4000 and 99 go. English is the source; labels stay English.
- `README.md` of the extension (`:281-295`, and the list at `:1312`). `CHANGELOG.md` under `[Unreleased]`: Changed.
- `research/module_extension.md`: the folder-run paragraph (`:2246`), the menu sentence (`:2392`), the tree filter (`:3076`,
  `shownChildren`), a new paragraph for the page, the messages and the memory. `research/module_tests.md` (`:1544`, `:1675`).
  `research/architecture.md`: no module or repository interaction changes, so no change.
- `todo/README.md`: a row for this plan and one for its stories, committed with them. On promotion, `research/README.md`.

## Definition of Done

- [ ] `npm run typecheck` and `npm test` green in `src_vs_code`, at lowered priority; the summary gives each new test's failure
      message and its pass. The server is untouched; its build and suite run once, as `PROJECT.md` asks.
- [ ] The eight hand checks are done by the owner, or listed as not done.
- [ ] The plan review reached `proceed` before the first test; the code review ran on the finished branch; `/security-review`
      ran, because the change adds a webview that holds vault text and decides what is typed.
- [ ] Docs as above. `plan-lifecycle.mjs` and `pin-check.mjs` pass. Both documents promoted together, with deviations.
- [ ] Delivery: the extension's release line (an `extension-v*` tag). The summary says whether it was cut; nothing is deployed.

## Open questions, each with its default

1. **The first open of a pair.** By decision 5 every row is new. Default: nothing is green (there is no "last time" to compare
   with) and nothing is ticked; `Check all` is one press.
2. **The arrow on a folder that is itself named `skip`, or sits in one.** Default: its picker lists it. The rule leaves out
   `skip` folders below the picked folder.
3. **D10 and D11.** A remembered tick is not restored for a line that is not approved on this machine, and such a line opens
   itself when ticked. This narrows "kept entries keep their box" and "collapsed by default" for that one case. Default: as
   designed. Without them, a line changed by sync is typed unread behind a remembered tick.
4. **The title.** Default: **Run in Folder…**, since the arrow no longer runs all. The command id stays.
5. **Cancel after changing ticks.** Default: the ticks of the last Run stay; a changed tick is saved only by Run.

## Changes

- 2026-12-07: the owner decided all five open questions at their defaults (also posted on issue #463); the section above stands
  as written, each default now the owner's decision. No scope change.
- 2026-12-07: the owner's rule is exactly "nothing in skip runs", and the security review (M2) found the plan short of it: a
  ticked row whose *Depends on* named an entry in a `skip` folder ran that entry through the chain. Now a row whose chain would run
  something below a folder named `skip`, or in the Trash, is listed without a checkbox and with its reason
  (`it depends on "<name>", which is in a skip folder`), Run refuses it if it is forged, and the page and the help say so. The
  review's other items (M1, L1-L7) change no decision and are recorded under Delivery and deviations.
- 2026-12-07: the CodeRabbit review of #469 found that the memory written when the page is shown was not rolled back by Cancel.
  The owner's rule is that Cancel saves nothing and a new entry is green on its first show; the coordinator chose the reading
  "Cancel saves nothing": the show-time write is gone, Run is the only write, and a new row is green on every open until a Run
  (§3's table). The review's other threads change no decision and are recorded under Delivery and deviations.
- re-reviewed 2026-12-07

## Epics

### E1 — The picker replaces the folder question

- **Goal.** Everything above, in one release of the extension.
- **Scope.** `src/folderRunList.ts`, `src/folderRunMemory.ts`, `src/folderRunPickerPage.ts`, `src/folderRunPicker.ts` (new);
  `src/commands/folderRunCommand.ts`, `src/folderRun.ts`, `src/treeSearch.ts`, `src/treeDataProvider.ts`,
  `src/commands/runCommands.ts`, `src/extension.ts`, `package.json` (changed); `src/folderRunPages.ts` (removed); tests; docs.
- **Dependencies.** None outside this repository. No new package.
- **Cornerstones.** S1 (the list decides what may run), S3 (the page and its message reader), S4 (Run derives again and
  compares). A cornerstone gets its spec from a judge before a coder's brief; the message reader and the Run comparison are
  security judgements.
- **Done when.** The Definition of Done above holds.
- **Stories.** [PLAN_folder_run_picker_E1.md](PLAN_folder_run_picker_E1.md).

## Delivery and deviations (so far)

E1 was built on `feat/folder-run-picker` on 2026-12-07, one commit per story. It is not pushed and not released. Deviations:

- **The review of the stories.** The plan gate ran `review_plan` on this parent document only. The E1 document was not sent to the
  reviewers on its own.
- **Who wrote the cornerstones.** One build agent wrote S1-S5, the cornerstones included. No judge wrote a separate spec before a
  coder's brief.
- **S4's road tests came after the code.** The first 25 tests of `folderRunPicker.test.ts` were written next to the road, not seen red
  first. In their place, the five break-its of E1 § S4 were run against the compiled code. Four of them turned their tests red.
  The fifth, closing by title instead of by object, turned red only rename and close tests in the migrated suites
  (`research/module_tests.md`).
- **The old suites answer through a fake panel.** They were migrated to `fakePicker.ts`, a fake panel that answers as the old
  question did, rather than rewritten one by one. Tests whose guarantee the picker changed were rewritten and renamed.
- **`miniDom`** gained `focus()` and `focused` for the page's keyboard tests.
- **S4's road tests seen red after the fact.** With the sources S4 changed taken back to `623896e2` in a scratch worktree, all
  26 tests of `folderRunPicker.test.ts` (then) failed, 26 of 26 (`research/module_tests.md`).
- **The security review (2026-12-07).** It found no High defect. Each item below was fixed and its test seen red first:
  - **M1:** the page escapes invisible characters and spaces other than U+0020 (`pickerVisible`).
  - **M2:** nothing in `skip` runs, not even as a dependency (the `## Changes` line above).
  - **L1:** a lock after Run types nothing.
  - **L2:** `terminalOs` and the dependencies are in the fingerprint.
  - **L3:** a tick is rendered only for an approved line, and the script opens a not-approved tick at its start.
  - **L4:** the CSP has `base-uri` and `form-action`, and the style goes by nonce with no `unsafe-inline`.
  - **L5:** a sign-out closes the picker.
  - **L6:** remembered ticks are read as own properties.
  - **L7:** the host-level D10 test passed when written and was turned red by a break-it.
- **The CodeRabbit review of #469 (2026-12-07).** Each fix was seen red first (`research/module_tests.md`):
  - **The bounds do not bound the walk.** §2 said the walk stops one row past the bound; only the count does. `folderRunScope`
    walks and judges the whole folder first. Kept: the walk is linear in the folder's size, and the one superlinear part, the
    dependency check, is now bounded (next item).
  - **The dependency check** looks at each dependency once per row (a set per row) and stops at `MAX_CHAIN_DEPTH`, where the
    chain itself refuses; a deeper chain makes the row unable to run, with that reason.
  - **The character bound** counts what the page shows (`pickerVisible`).
  - **A lock undone by an unlock, a sign-out, or the folder gone after Run** types none of the picked lines. A `RunGate` taken
    at Run hears `onDidLock` and checks the account and the folder after every await up to the lines, before the chain too.
    A second CodeRabbit round added `personStop` to the chain's request: the gate is read after the chain's approval and
    before each step, so no step starts after a lock; a step already typed is not taken back. The same round re-checks each
    picked row's chain for `skip` and the Trash after the trust write (`chainsCheckedAgain`).
  - **A remembered tick of an unapproved runnable row** survives a Run of other rows.
  - **The page's skip sentence** says a `skip` folder below the picked one is left out and the picked folder is listed.
- **The whole-plan re-review (2026-12-07)**, after the second change line: the coai plan gate on this document and on the E1
  document, each in its own session; `proceed` on both, one of two reviewers answered (the other was rate limited). Accepted:
  the E1 acceptance list still named the show-time write test (fixed). Declined with reasons: listing the picked folder when it
  is named `skip` (the owner's decision on open question 2), a save-only Run for an empty selection (the owner's decision on
  open question 5 and D4), restating the parent's decisions in the stories document, and a scope-size budget for the walk (the
  deviation above). The first two go to the owner as questions.

