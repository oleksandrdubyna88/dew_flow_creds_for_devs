# Changelog

All notable changes to **CredsForDevs** are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added — a green lock in the box that asks for an entry's PIN (#639)

A green closed lock stands in the title row of every box that takes the PIN of an entry, and beside *Enter the PIN* in the list that
asks how to open one. The boxes of the vault's PIN, the sync PIN and a share's PIN do not have it, so you see at once which PIN is asked.

### Added — open a PIN-protected entry with a fingerprint or a security key (#290)

*Add Fingerprint or Security Key…* on a protected entry puts Windows Hello or a FIDO2 security key beside the entry's PIN. The PIN
stays and opens the entry as before. An entry with one that can work on this computer asks how to open it: this computer, the security
key, or the PIN. One touch opens only the entry you asked for. Windows Hello is offered on Windows only and works on the computer where it was added; a security key works
on every computer. Chrome or Edge is needed, because the touch is asked for in a browser tab.

*Add Fingerprint or Security Key to Every Protected Entry…* on a folder adds it to all of them with one touch (two when the key is
new), after you type the PINs used there. *Remove Fingerprints and Security Keys…* takes them off an entry again. Adding and removing ask for the PIN also
when the entry is open. *Remove PIN Protection…* works with the PIN or with a touch; previous versions
from before the key was added open only with the PIN.

Update the extension on every computer first. An older version still asks for the PIN, and after it saves such an entry you have to
add the fingerprint again. If another computer's change brings back a fingerprint that you removed, the sync says so.

### Fixed — *Update it* with a share whose sender had it protected (#290)

When your copy of the entry had no PIN, *Update it* asked you to choose one and then stopped: the entry kept its old name and was
left half updated. Now the update lands whole, under the PIN you chose, and the previous version is kept under it too.

### Fixed — a value saved in another window is not lost while a PIN is removed or a version is restored (#290)

*Remove PIN Protection…* and *Restore This Version…* prepare an entry's new values first and write them a moment later. A value
that another VS Code window saved into the same entry in that moment was written over, with no previous version kept. Now the
removal starts again with the new value, and a restore keeps it as a previous version.

When *Remove PIN Protection…* stops for another reason than the PIN, for example a keychain that fails, the message no longer says
that the PIN does not open the entry.

## [1.38.1] — 2027-01-02 — Fixed — a restore from a file, and a query that cannot be read as it is; Removed — the first way of opening a Remote Bridge

### Fixed — a restore from a file (#632)

- **A file from before the key of the vault was changed opens again.** In an open window it was called altered, and no PIN was asked. It is now opened by its own PIN or key, and today's key and saved PIN stay as they are.
- **After the system keychain was reset, sync goes on once a restore is done.** Until now it stayed paused until VS Code was started again.
- A file written before version 0.20 keeps its notes.
- A file whose notes, configs or login fields are malformed is refused before anything is written, in a sync too.
- Every release now has to bring a vault back from a file in a second, empty VS Code. The help says what a file does not contain.

### Fixed — a query that cannot be read as it is, is refused before you are asked (#519)

- You allow an agent's query by reading it. For every type of database a query is now refused when it holds a control or formatting character or another one that is not seen, a blank other than the ordinary space, more than 5 blank lines in a row, or a gap wider than 100 blanks within a line. Tabs, ordinary line ends and ordinary emoji are allowed. The same holds for the statement with which an agent changes a stored password. The agent is told what it is and where it stands.

### Removed — the first way of opening a Remote Bridge (#590)

- Since 1.36.0 *Open Remote Bridge…* opens the bridge with a scope that you pick and a connection of its own. The way before it, which gave the server the whole agent access of the window, was still in the code, switched off. It is gone now. Nothing changes in what you see.

## [1.38.0] — 2027-01-02 — Fixed — two VS Code windows no longer undo each other's saves; Added — Cassandra, Elasticsearch and ClickHouse, Claude Code in tmux, the SSH agents of every window, a help for everything

**Reload every VS Code window after this update** (#582).

### Fixed — a false warning at the start about terminal variables (#629)

- The warning *CredsForDevs cleared $CREDS_WINDOW, $SSH_AUTH_SOCK from the terminal variables…* is gone. The extension sets both itself. If you once bound a field to `SSH_AUTH_SOCK`, choose another name in *Edit*: that name is refused.

### Added — a database entry can be a Cassandra, and an agent on a server can query it through a Remote Bridge (#519)

The new database type `cassandra` takes a `cassandra://` address (port 9042 unless it names another), with a keyspace if you like. Measured with Cassandra 4.1 and 5.0:

- **One CQL statement.** The rights of the entry's user decide what it may do. The first 1000 rows are returned as JSON, and the answer says when there can be more. Large numbers keep their digits.
- **`system_auth`, `system_traces`, `system_views` and `system.prepared_statements` are refused**: password hashes stand there, or the statements of others, a `CREATE ROLE` with its password among them.
- Only a login with user and password is used. A server that asks for another one is sent nothing of the entry.
- Cassandra is sent its password as it is, so the rules of Redis, ClickHouse and Elasticsearch hold, with the checkbox *Require TLS* too.

### Fixed — the form keeps the options of a connection string (#608)

- An edit of Host, Port, Database, User or Password keeps what else the string says, such as `sslmode=require`, `authSource=admin`, `Encrypt=True` and the scheme `mongodb+srv`. Until now the first edit of a field dropped it without a word, a demand for TLS too.
- A `mongodb+srv` address allows no port. If you type one, the string becomes `mongodb`, with `tls=true` written out unless it already says `tls` or `ssl`.

### Fixed — an agent that changes a database password changes nothing else (#622)

- The stored connection string keeps its options, such as `sslmode=require` or `Encrypt=True`, and the scheme `mongodb+srv`. Until now a rotation dropped them without a word. If an agent has rotated the password of a database entry for you, check that its options are still there; the version before it is under the entry.
- A string in which the password cannot be replaced safely is refused before anything is changed, for example a MongoDB string with several hosts.

### Fixed — three things a person could not do (#611)

- **The row of a company account** has the ordinary items too: *Add Folder*, *Set Sync Location…*, *Set Backup Location…*, *Sign Out / Remove Account* and the others. Four of them could not be started for such an account at all. For a role that may not export, the commands that change the sync location and the snapshots are refused, and removing the account leaves the vault on the company server. The VS Code settings for these places are not checked.
- **Run with Secrets** keeps its terminal open after a command that ended well, until you press Enter. Until now the tab closed at once, with the output in it.
- **The welcome text** of the empty view is shown. Three rows with nothing in them stood in its place.
- **Set Sync PIN** on an account row is about that account, and no longer asks which one.

### Fixed — texts that were not true (#611)

- **My Role and Policy…** and the list of **Set Role…** no longer say that sharing and moving are "not yet applied". They are.
- The list of folder types names all nine folders of a **Project**.
- The question of an agent that makes an entry or a folder no longer speaks of a "stored credential".
- **Delete remote too** says that a computer which still has the account writes its copy there again.
- **Read this from code**: the last line under the code changes with the language. For a config in .env, YAML, XML, TOML or INI the text under the code says that the code reads JSON, and what to put in its place (not for Bash, which writes the text as it is). An agent that asks for the code is told the same.
- The hint for a security key no longer suggests Windows Hello or Touch ID, which cannot be used there.
- The text field of a port forward has its full width again.

### Fixed — two things that went wrong without a word (#611)

- **A port forward that cannot be read** is named when you save, and the form stays open. Until now the row was gone after the save.
- **Snapshot Vault Now** says for which account no snapshot was taken, and why. Until now it always said that one was taken.

### Fixed — security keys on a vault that is sealed to an organisation server (#611)

- A **dev** can add a security key again, and remove the last one. Both failed, although the extension itself asks for the key to be registered again.
- **Set Up Recovery Code** says at once that a sealed vault cannot have a printed code. Until now it went on and ended with an HTTP error.
- When somebody is no longer a **dev**, the security keys that were sealed with the vault are taken out of it, and the person is told to register them again.

### Fixed — a download is installed only when it was checked, and a print of a secret is noticed on every line of a script (#611)

- **Install creds** and **Install the MCP Server…** stop when the checksum of the release cannot be read. Until now they installed the file with a warning.
- The question before a script that prints a secret missed a print at the start of a later line, in Bash and PowerShell.

### Changed — the help covers everything the product does, with pictures, and finds an answer from a pasted error message (#610)

- **Every feature has an article**, 67 in all, grouped by what you want to do, in English, Russian, Ukrainian, German and Spanish. Each one was compared with the code; sentences that were no longer true are gone.
- **Every article has at least one picture**, and three of them move. All of them show an invented vault.
- **Something does not work?** Paste the message into the search: the help has 327 messages and situations, each with the reason and what to do. Names of your own in the message do not matter.
- **Copy for an AI** on each article, and **Copy the whole help for an AI** on the first page, so that you can ask your assistant. The same text is `HELP.md` in the repository.

### Fixed — a MongoDB command cannot hide a letter behind another escape (#519)

In a command of an agent, letters written as `\u0041` are refused, so that you read in the question what is sent. Behind an allowed one, such as `\u00fc`, they passed. No forbidden command got through that way.

### Added — a database entry can be an Elasticsearch, and an agent on a server can query it through a Remote Bridge (#519)

The new database type `elasticsearch` takes an `http://` or `https://` address (port 9200 unless it names another). Measured with Elasticsearch 6.8, 7.17 and 9.6; OpenSearch is refused.

- **One request, written as in the console of Kibana:** `GET /orders/_search` on the first line, the body below it. Only requests of a fixed list go out: searching and counting, documents, `_bulk`,
  mappings and settings, and creating or deleting one index by its full name. SQL is not among them.
- **An index whose name starts with a dot cannot be named**, neither in the path nor in a body, because Elasticsearch keeps the password hashes of its users in one. Even so, give the entry a user with
  rights to the needed indices only: an administrator can read more than a list can stop, for example through an alias that already exists.
- **A `_bulk` that failed in part is an error**, and the failed actions are named first. Elasticsearch 6.8 wants `"_type": "_doc"` in every action, has no `_update/{id}` (use `_bulk` there),
  and takes mappings with `?include_type_name=false`.
- A new index takes no aliases, because under a name that others write to it would take their writes.
- Elasticsearch is sent its password as it is, so the rules of Redis and ClickHouse hold, with the checkbox *Require TLS* too.

### Added — a database entry can be a ClickHouse, and an agent on a server can query it through a Remote Bridge (#519)

The new database type `clickhouse` takes an `http://`, `https://` or `clickhouse://` address of ClickHouse's HTTP port (usually 8123, or 8443 with TLS). Through a Remote Bridge
the extension asks ClickHouse itself, on **Windows** and **Linux**, with no container and no client program:

- **One SQL statement.** The rights of the entry's user decide what it may do. The answer is JSON unless the statement names a `FORMAT`, and large numbers keep their digits. A statement
  that fails after its first rows is an error, never half an answer.
- **ClickHouse is sent its password as it is**, so the rules of Redis hold: with no TLS, or with a first certificate that no public CA vouches for, the query is refused and you are asked
  once for each entry, server and address. *Settings* lists what you allowed without TLS.
- The form has a new checkbox *Require TLS* for this type. An entry with it is never asked without TLS, and no permission changes that.
- The password goes only to a server that answered as a ClickHouse on the same connection. Outside a Remote Bridge an agent's query of a ClickHouse entry is refused.
- A version before this one keeps such an entry. If you edit it there, it is saved as PostgreSQL: choose `clickhouse` again in this version and check *Require TLS* and the port.

### Fixed — agents that use one SSH entry at the same time no longer end each other's connection (#241)

- An SSH terminal of an entry with a password opens beside the earlier ones. Before, each new one closed the last, also when an agent was
  working in it. Close the tabs you no longer need: each of them keeps its connection.
- Calls that start together no longer catch a helper file half written, which could fail a login now and then.

### Fixed — a save in one VS Code window is never undone by another window (#582)

With two windows open, a save in one could be lost when the other window wrote anything in the next half second, even the opening of a
folder. VS Code keeps the whole local state of an extension as one value, and a window that has not heard of a change puts its old copy back.
The state that all windows share is now in files of the extension's own storage folder, where a window changes only what it means to change
and sees the work of another window at once.

- **Reload every VS Code window after the update.** A window with the older version still saves the old way. Its saves are taken over, and
  its old state undoes nothing in the new windows, but a save made in it can still be lost. One message reminds you at the first start.
- A downgrade or a reinstall finds a copy where the older versions read it. It is made about three seconds after a change and when the
  window closes, so only a crash in those seconds can leave the last change out of it. What you allowed on this computer (trusted commands, *Always Run These*, agent approvals) is not restored from that
  copy after a reinstall; you are asked again.
- When a file cannot be read, its last copy is used and a message says that the latest changes may be missing.
- Two windows that edit at the same moment no longer give their edits the same version number.
- A password, a key or any other secret changed in one window is never taken for the old one in another: for the moment until VS Code has
  told the other window (usually a fifth of a second) the reading waits. Until now a sync in that moment could send the old password as the
  newest. When the new value does not come within ten seconds, the old one is neither shown nor synced, and a message says so.

### Added — a Terminal entry can keep Claude Code in tmux on a server (#593)

The form of a Terminal entry has a new box, **Keep in tmux and start Claude Code**. Ticked, the entry has no command to write: you pick one of
your SSH entries, or type a host on the last line of the list, and give a folder on that host if you want one.

- Running the entry attaches the tmux session that has the entry's name. If there is none, it is made, and Claude Code continues the newest
  conversation of that name in that folder.
- If no conversation is found, the tab asks: a new one, the list of Claude Code, or a shell. Nothing new starts by itself, and a conversation
  that is open in another Claude Code there is not opened twice.
- The approval shows the server, the session and the folder instead of a long line. A change of any of them asks again.
- After a restart of VS Code an open tab comes back by itself, also over an SSH entry, and does not take the keyboard. If something has to be
  asked first, it is offered instead.
- Only its own arrow and *Run in Folder…* run it. A dependency chain, a VPN's *Started by*, *Run with Secrets* and an agent are refused.
- An entry of this kind that somebody shares with you arrives without the sender's SSH entry, and a message asks you to choose a server.
- The name of the entry is the name of the session, so it can have only letters, digits, `_` and `-`. tmux and Claude Code must be installed
  on the server, which must be a Linux or macOS host.

### Added — the SSH agents of every VS Code window, in one section of the tree (#468)

Each VS Code window runs its own SSH agent, and until now a window showed only its own. The new section **SSH Agents**, below *Bridges*, has
one row for each window of this profile on this computer whose agent has started. The line of a window already says how many keys it holds
and whether one signs without asking (`3 keys · 1 signs without asking until 12:10`); open it to see the keys.

- A key shows until when it signs or logs in without asking, whether its prompts are paused, when a request marked as forwarded was last
  seen, and its fingerprint. An entry marked for the agent that a window does not serve is shown as *marked, not loaded there*,
  unless that window has more keys than its report lists (128).
- The keys of this window have three actions: **Ask for Every Use Again**, **Resume Prompts** and **Unload from This Agent**. Unload does not
  clear the mark of the entry, so the key comes back when the window reloads (one with its own PIN needs *Add to SSH Agent* again), and the message says so. No action reaches another window;
  locking the vaults still ends every signing window in all of them.
- What another window holds is shown as that window reported it, up to about 8 seconds late. A window that stopped reporting while its process
  runs, and one whose report cannot be read, say that; they never look like a window with no keys.
- **Reload every VS Code window after the update.** A window with the older version is listed as *announces an agent, does not report*.
- For this each window writes a small file in the extension's storage folder: its name, the address of its agent, and the ids, fingerprints and
  times of its keys. It holds no key and no entry name, and no signature and no prompt depends on it.

## [1.37.0] — 2027-01-01 — tmux terminals come back after a restart

### Added — tmux terminals come back after a restart of VS Code (#470)

After a reload or a restart the terminals of your entries were empty shells with the old names. Now an entry whose line only attaches to
tmux (`tmux attach …`, `tmux new -A -s …`, also through plain `ssh`) is **opened again by itself** and attached to its session: in the
window where it was open, in the same order, without taking the keyboard.

- It happens once CredsForDevs has started in that window and the vaults are open.
- The line must be unchanged and approved on this computer. If the entry runs its dependencies first, approved ones run again too.
- Everything else that was open is offered in one notice with **Run These**: another command whose tab VS Code brought back, an entry
  set to *Runs over SSH*, and dependencies that need a question. An entry whose line changed or is not approved is only named there. The old
  empty tab is closed only when CredsForDevs can see that no command was started in it; otherwise it stays beside the new one.
- **Always Run These** in that notice runs them and lets them start by themselves from then on, unless a dependency needs a question. The whole command runs, so one that creates a
  tmux session creates it again when it is gone. The choice is kept on this computer and holds for exactly that command; the entry's form
  shows it as *Run again by itself after a restart of VS Code*. An entry set to *Runs over SSH* is still only offered.
- A tab you closed stays closed. An entry in the Trash or in a folder named `skip` does not come back.
- *Restore Terminals* in the settings turns it off. Terminals opened before this version are not remembered.

### Added — an agent can continue a Claude Code conversation without the risk of a new, empty one (#568)

`start` of `creds_open_terminal` takes `stayOpen: true` together with `resume`. When Claude Code does not end normally, for example because it
does not find the conversation, the terminal now says so under Claude Code's own message, and a shell stays open in the same folder. No new
conversation is started. A normal end closes the session as before, and calls without `stayOpen` work as before. The approval text names the
shell that stays open. It needs this version of the extension and a `creds-mcp` that knows the field.

### Fixed — a sync looks again before it replaces the vault, so it does not undo what you saved meanwhile (#578)

A sync read your vault, combined it with the copy from the other computers, and then replaced everything with the result. If you saved,
added or deleted something in between, in this window or another one, and the other copy brought a change too, your change was undone
and nothing was said. Now the sync looks again right before it replaces anything, and starts again when something changed. If the vault
keeps changing, it leaves the work to the next sync; *Sync Now* then says so. One short gap remains: VS Code tells a window about a
save in another window with a small delay, and a sync that replaces the vault in that moment does not see the save yet.

### Fixed — one damaged value no longer stops the sync of the whole account (#579)

A stored value of one unusual damaged shape, for example a note with the text `{"v":1,"lock":null}`, made every sync of its account
fail. It is now treated as damaged like any other: it is carried as it is, and all other entries sync.

### Fixed — the browser page for a security key is stricter, and Cancel always ends it

An unexpected request to the page that asks for your security key could cause an error in the extension, and *Cancel* could then
keep waiting. Now such a request is refused, and *Cancel* and the two-minute limit end the step at once. The page
also answers only under its own address and only to the browser that opened it first: reloading it works as before, but when another browser or
program opens the same page, the step ends and says so (also a reload, if your browser blocks cookies for the page). If you touch the key after the step has ended, the page tells you to start again from VS Code.

### Fixed — Google sign-in goes on after an unexpected request, and Cancel always ends it (#587)

While you signed in with Google, an unexpected request from another program on this computer could raise an error inside the
extension. Such a request is now refused, and the sign-in goes on. *Cancel* and the time limit now also work while VS Code still asks whether to
open the link.

## [1.36.0] — 2026-12-31 — Remote Bridge for everybody, with MongoDB and Redis

### Changed — *Open Remote Bridge…* works the new way for everybody (#519)

The new flow of the Remote Bridge, built in 1.25.0 and kept off until now, is **on**:

- **You pick what the agent on the server may use**, and it reaches only that. The old way gave the server every entry that is open to agents.
- **Nothing to paste.** `creds` 0.6.0 and `creds-mcp` 0.12.0 or later on the server find the bridge by themselves. If yours are older, use
  *Install creds on the Host…* first; an old one says that no window answers.
- **It comes back** after a dropped connection, and after a restart of VS Code once the vault is open, until you close it. *Lock Vaults* closes
  it too, until the next unlock.
- **Every window shows every bridge** in the *Bridges* section, and can close it.
- **An agent on the server can query databases near that server**: PostgreSQL, MySQL, MariaDB and SQL Server, and from this release MongoDB
  and Redis. The agent does not get the password. On Windows a query of a SQL database runs in a container: *Prepare Database Container*
  builds it once. *Settings* has *Accept Self Signed Database Certificates* for databases without a public certificate.
  It had no effect until now: if you turned it on in an earlier version, it counts from this one.

**The extension starts with every VS Code window now**, once the window is up, also when you do not open its view. Without that a bridge would
not come back. If auto-sync is on, it runs then too, and so does the broker if an entry is open to agents.

### Added — an agent on a server can query a MongoDB through a Remote Bridge (#519)

For a VS Code on **Windows** or **Linux**:

- **The extension asks MongoDB itself**, with no `mongosh` and no container. The password stays in the extension's process and is never sent to
  the database: the login is SCRAM, and the server has to prove that it knows the password too.
- **The agent sends one database command as JSON**, such as `{"find": "users", "limit": 10}`, not a line of `mongosh`. A fixed list of
  commands goes through: reading, writing, aggregating, collections and indexes. JavaScript, other databases and the stored logins are refused.
- **The certificate rules are those of the other databases.** With *Accept Self Signed Database Certificates* on, a MongoDB with no TLS is
  accepted too, unless the entry says `tls=true` or `ssl=true`, or a certificate of this database is remembered.
  Without TLS somebody in the database's place is not sent the password, but can guess a weak one from the login, and can use the login of
  that query to work in the database.
- An entry holds one `mongodb://` address. `mongodb+srv://`, several hosts and client certificates are refused.

### Added — a database entry can be a Redis, and an agent on a server can query it through a Remote Bridge (#519)

- **The type `redis` of a database entry**, with the address as `redis://` or `rediss://` and the number of the database. *Open in DB Extension*
  hands it to Database Client.
- **An older version of the extension** keeps such an entry as it is when it syncs. If you edit the entry there, it is saved as PostgreSQL: choose
  `redis` again in this version.

Through a Remote Bridge the extension asks Redis itself, on **Windows** and **Linux**:

- **The agent sends one command**, written as for `redis-cli`. A fixed list goes through: commands that read or change keys and values, and
  `DBSIZE`, `INFO`, `PING` and `TIME`. Scripts, `CONFIG`, `ACL` and `KEYS` are refused. Off a Remote Bridge the query is refused.
- **Redis is sent its password as it is.** When the entry has a password and Redis has no TLS, or shows a first certificate that no public CA vouches for, the query is refused
  and you are asked: *Allow for this database* counts for that entry, server and address, and for a certificate only for the one shown. *Settings* lists what you
  allowed without TLS, to take it back. Both also need *Accept Self Signed Database
  Certificates*. An entry with `rediss://`, or whose certificate is remembered, never goes without TLS.
- Client certificates, clusters and Sentinel are not supported.

### Fixed — a sync no longer deletes the previous versions of your entries (#574)

A sync that brought any change from another computer deleted the *previous versions* of every entry in that account, unless the
entry had an attached file. Restoring a backup did the same. Now only an entry that is itself gone loses them. Versions that were
already deleted cannot be brought back.

### Fixed — a change that loses to *Protect with a PIN…* or *Remove PIN Protection…* on another computer is always kept (#574)

If you changed an entry on one computer while another one protected it with a PIN or removed its PIN, the decision about the PIN
wins and the change becomes a previous version. That did not happen when the computer with the change synced first: the change was
lost and nothing was said. Now one of the two computers always keeps it as the entry's newest previous version. It is the computer
that shows the message about it, and opening that version asks for the PIN if the entry has one. Update the extension on every
computer: one with an older version can still lose such a change.

## [1.35.2] — 2026-12-31 — Fixed — Set Up in WSL… no longer reports a problem after Add to PATH

### Fixed — Set Up in WSL… no longer reports a problem after Add to PATH (#570)

After *Add to PATH* the `creds.exe` that the WSL side uses is also found on the PATH inside WSL. *Set Up in WSL…* took that for a
second route and said that `creds` is not fully set up, although everything worked. It now accepts the
pointer's own file on PATH, and names both paths when the `creds.exe` there is a different file. A `CREDS_WINDOWS_BINARY` that is set is
still reported.

## [1.35.1] — 2026-12-31 — Fixed — a window no longer says "Vault locked" while the vaults are open

### Fixed — a window no longer says "Vault locked" while the vaults are open, or the other way round (#464)

The status bar and the account icons were painted only after the servers of all accounts had answered, with the lock state from before the
question. After a restart, or when you locked and unlocked in two windows, a window could keep the wrong answer. A lock shows at once now, on
the status bar and on every account. An unlock shows on the status bar at once and on each account as soon as its stored PIN is read. Each lock and unlock also leaves a line in the *CredsForDevs* output, with where it came from.

## [1.35.0] — 2026-12-31 — Added — an agent can open a terminal without taking the keyboard; Fixed — a second recovery set-up no longer costs an officer the share of the key in use

*1.35.0 was not published. Its changes come with 1.35.1.*

### Added — `creds_open_terminal` can leave the keyboard where it is (#556)

An agent or a tool that opens an SSH terminal can send `keepFocus: true`: what you type keeps going where it went, into a file or into
another terminal. No tab is brought to the front: a new one opens in the background of the terminal panel, and a reused one stays where
it is. (A plain call for an entry with a password replaces that entry's earlier tab, as before.) Without the field the terminal takes the focus, as before. The answer says `keepFocus: true`; a window older than this
version opens the terminal with the focus and `creds-mcp` then adds `keepFocusSkipped`. A dialog that asks for your approval still
takes the focus.

### Fixed — a second recovery set-up no longer costs an officer the share of the key in use (#554)

An officer's computer kept one share of the recovery key. Accepting the share of a new set-up replaced it, and when that set-up was never
finished, the officer had no share of the key every vault is sealed to. Each set-up's share is kept now, and the one of the published key is
used. The recovery page also said "This machine does not hold your share" to an officer who holds it; it is right now. Both need a vault
server with this change too; with an older one the share accepted last is used, as before.

## [1.34.0] — 2026-12-31 — Changed — one lock and one unlock for every VS Code window; Fixed — a recovery share opens the invite your PIN is for, `creds ls` leaves out deleted entries

### Changed — one lock and one unlock for every VS Code window of this computer (#464)

**Reload every VS Code window after this update.** A window that still runs an older version does not follow the others.

- **A lock in one window locks all of them**, by hand or by auto-lock, in every VS Code profile of this computer. It outlives a restart of
  VS Code: until now a new window started open.
- **An unlock in one window opens all of them**: with the PIN, a security key or the recovery code. A window that needs the key gets it from
  a window that has it, encrypted, on request, and nothing that is stored holds the key itself. If no open window has the key any more, one
  touch is asked.
- **Vaults that were open and recently used come back open** after a restart. If they were not used for longer than the auto-lock time
  (12 hours by default), VS Code starts locked.
- **The first click after the auto-lock time locks the vaults.** Until now it counted as use and kept them open.
- **Every window that follows says so** in a message, so you find the reason in each window you come to.
- **Only a vault opens the lock.** While no account here has a vault yet, an unlock opens its own window only. A backup file you choose is
  read with its PIN or key, but the lock stays.
- **A vault file that cannot be read is an error, not "no vault yet".** This is for a synced folder and a git repository: a sync could
  otherwise write a new vault over one it could not read.
- **A vault bound to an organisation's server** asks for its own touch in every window: its key is never passed on. When the server says that
  an account is deactivated, every window locks once, and the account stays refused in all of them until the server says it is active again.

### Fixed — accepting a recovery share opens the invite your PIN is for (#546)

When a recovery set-up was started again, the invites of both were waiting and only the first was tried: the PIN of the other one
"did not open the share".

### Fixed — `creds ls` no longer lists a name whose entry was deleted (#544)

A name enabled for CLI access stayed in the list after its entry was deleted, and using it found nothing. It is left out now, and listed
again if the entry comes back.

## [1.33.0] — 2026-12-30 — Added — *Add to PATH*: an installed `creds` can be found by name; Fixed — a request that is too long gets an answer

### Added — *Add to PATH*: an installed `creds` can be found by name (#159)

Install `creds` puts it in the extension's own folder, on nobody's PATH. It now offers **Add to PATH**, and the menu of an
installed `creds` offers **Add creds to PATH**. Nothing is added without that click.

- The program moves to one stable folder: `%LOCALAPPDATA%\Programs\creds` on Windows, `~/.local/bin` elsewhere. On Windows
  that folder is appended to your user PATH, and the rest of the value stays as it is stored. New terminals of the window
  find it at once; for VS Code itself and its MCP clients, quit VS Code fully and open it again.
- **The old full path stops working.** If you pasted the path that Install copied into a script or a setting, put the new one
  there: the message after the move has **Copy the path**.
- On Linux and macOS no profile is edited. When your shell does not find `creds`, the line to add is shown.
- A `creds` already in that folder is left alone until you choose **Replace it** or **Take it over**. Updates happen there.
- WSL distributions you set up are pointed at the new place, and a running agent relay is restarted. The old copy stays
  while a distribution still names it.
- **Remove creds** takes back what was put there: the program, the PATH entry only if this added it, and the folder only if
  this made it.
- **Remove creds before you uninstall the extension.** Uninstalling leaves the stable folder and the PATH entry behind.

### Fixed — a request that is too long gets an answer, not a dropped connection (#486)

A request over 64 KiB was cut off before the window could answer it: an agent saw `An error occurred invoking 'creds_exec'`.

- The window now answers that the request is too long, what the limit is and what to do instead. Nothing runs and nobody is
  asked. The limit is the same; the image route keeps its own larger one. A request over 16 MiB is still cut off.
- `creds-mcp` and `creds` from the next release say the same before they send anything, so they say it beside an older window
  too.

### Not on in this release — a Remote Bridge of the new flow stays open through one failed read, and a query goes to the address its question named

The new Remote Bridge flow is still **off** in every build that is published (see 1.25.0). What changes for a later release that turns it on:

- **One failed read of its lock file no longer closes a bridge**, for example while a scanner held the file. The bridge closes when another
  window took it over, or when the lock was not refreshed for so long that another window may take it (#520).
- **A database query goes only to the address the question named.** If the entry has another address when the query starts, the query
  is refused, and nothing is sent.
- **MongoDB says that it cannot be queried through a bridge yet**, in the log and in the list where you pick what a bridge may reach.

## [1.32.0] — 2026-12-30 — Security — a SQL Server connection string is shown to an agent without its password; Added — a Settings page; Fixed — a woven seed phrase gives nothing away by its spelling; the copied Windows command keeps your user PATH

Two things to do after this update:

- If an entry with a `Server=…;Password=…` connection string was visible to agents, change its password: earlier versions showed it to them.
- A woven seed phrase saved earlier may be worth entering again. The section on #524 below says which ones.

### Security — a SQL Server connection string is shown to an agent without its password

A database entry that you opened to agents is listed with its connection string, and the password is meant to be cut out. That worked
only for strings like `postgresql://user:password@host`. In `Server=…;Password=…` the password stayed, so an agent
that may see the entry could read it: one on this computer, and one on a server you opened a Remote Bridge to. *Copy the connection string without the password* copied it too.

- The password is now removed from `Server=…;Password=…` and ODBC strings, from JDBC, and from `?password=…` in an address.
- Where the end of the password cannot be told for sure, for example `Password=x;rest` or a `/` in the password of an address, the string
  is not shown at all, and a PostgreSQL query with such an address is refused. In an address write such a character percent-encoded.
- Put a password with a `;` in quotes, or in braces for ODBC. Unquoted, `Password=x;rest=y` reads as two options, and the second one is
  shown. A raw `&` in a `?password=…` does the same.
- A PostgreSQL query no longer passes a `?password=…` or `&sslpassword=…` of the address on psql's command line. psql has no other way
  to take `sslpassword`, so such a query needs a client key without a passphrase.

**What to do:** if an entry with such a string was visible to agents, change its password.

### Not on in this release — database queries through the new Remote Bridge flow reach the databases near the server

The new Remote Bridge flow is still **off** in every build that is published (see 1.25.0). One thing of this entry shows already: *Settings* in the
`…` menu of the view, a page with the checkbox *Accept Self Signed Database Certificates* (the VS Code setting of the same name). The checkbox has
no effect while the flow is off, and the page says so.

What a later release turns on, for a VS Code on **Windows**:

- **The database is looked for from the bridge's server.** `localhost` in an entry means that server, not your computer. The consent dialog says it:
  *Database "localhost:5432", as seen from "<server>"*. The client still runs on your computer, in a container that has no network, and its
  connection goes through ssh to the server and from there to the database. The password is not sent to the agent. The server must allow TCP
  forwarding (`AllowTcpForwarding` in its `sshd_config`).
- **The list of a bridge's entries names its account.** Only entries of the server's own account can go through its bridge, and the list now says
  which account that is.
- **SQL Server, PostgreSQL, MySQL and MariaDB.** MongoDB is still refused. Run *Prepare Database Container* again after the update: the
  container now holds the clients of all these types.
- **Self-signed certificates, by a checkbox.** A certificate of a public CA for the right name is always accepted. With
  `credSshManager.acceptSelfSignedDatabaseCertificates` on, so are a self-signed certificate, one of a private CA, one
  for another name, and a PostgreSQL, MySQL or MariaDB with no TLS. It is off by default, it covers all databases, and only your User settings can turn it on: a repository's settings are ignored.
- **The certificate is remembered** on your computer, for the entry, the server and the address. When the database shows another one, or a self-signed
  one in place of a public one, the query is refused before the password is sent, and a notice in VS Code offers *Trust the new one*.
  Only a certificate of a public CA for the right name takes the place of any other without a question.
- **A SQL Server with no configured certificate makes a new one at each restart**, so it needs that click after each restart. To stop this, give it a
  permanent certificate: on Linux with `mssql-conf set network.tlscert` and `network.tlskey`, on Windows in SQL Server Configuration Manager
  (the *Certificate* tab of the properties of *Protocols*).
- **A private CA.** The database must send the certificate of its CA together with its own, and its own must hold a name. Known limit: another
  certificate of the same CA for the same name is accepted in its place.
- **What the checkbox does not lift.** An entry that asks for a checked certificate (`verify-ca`, `verify-full`, `VERIFY_CA`, `VERIFY_IDENTITY`) still
  needs one. A database with no TLS is refused if the entry asks for TLS or a certificate of it is remembered; a PostgreSQL with no TLS must
  sign users in by SCRAM.
- **Known limits of MySQL and MariaDB.** Without TLS, a MySQL 8 user can be refused with "Access denied" until that user has logged in once after the
  server's start; a `sha256_password` user is always refused there. MariaDB users of the `ed25519` and `parsec` plugins cannot log in. A public
  certificate for an IP address cannot be used. MySQL can block the bridge's server after about 100 refused queries in a row (`max_connect_errors`);
  one query that works sets the count back.
- **Known limit: the first certificate is taken without a question.** An agent that controls the database's address at that moment can show a
  certificate of its own and get the password.
- **Known limit: a database with no TLS cannot be recognised.** Somebody in its place never gets the password itself, but gets a login answer from
  which a weak password can be guessed. Give such a database a certificate, or a long random password.

Nothing changes for a VS Code on macOS or Linux: the client runs there as before and connects from that computer. (#519)

### Fixed — a woven seed phrase no longer shows which words are yours by how they are written (#524)

A word typed with a capital was stored with it, beside a decoy that was all lower case, so the capitals named your
words. A word of the chosen wordlist is now stored the way the list spells it, in its own Unicode form. A word that is
in no list is kept exactly as you typed it, and the dialog says it stands out where it can tell you the word is not in
the list. Before saving, the dialog warns you if a word of the list will be stored in other letters than you typed,
such as without its capitals or its full-width lettering. An accent typed composed is the same letter, so it is silent.

A generated decoy is now drawn from the phrase's own wordlist. It was always drawn from the English one, so a Japanese,
French, Spanish, Monero or other non-English phrase was stored beside English words.

**A phrase saved earlier is worth entering again** if you typed it with capitals or pasted it from somewhere that may
have added them, if it has accents or is Japanese or Korean, or if its wordlist is not BIP-39 English and you let the
form generate the decoy. The stored entry cannot be repaired, because the weaving method is kept nowhere. Make a new
entry from the original phrase and delete the old one.

### Fixed — the copied Windows command no longer rewrites your user PATH

The PowerShell command of *Copy install command for another machine…* read your user PATH with every `%VAR%` already
expanded and wrote it back, so those entries became fixed text. It also took a folder such as `…\creds-old` for the
`creds` folder, and then added nothing. It now reads and writes the value as it is stored, compares whole entries, and
appends only the folder that is missing. Copy the command again if you keep it in a note or a script. (#159)

- **Remove the creds folder from your user PATH** is a new choice of the same menu item. It copies a PowerShell command
  that takes that one folder off your user PATH and deletes no file.
- The Windows choices say *Install creds and add it to your user PATH*, and the command ends by saying what to reopen.

## [1.31.1] — 2026-12-30 — Security — the copied Windows install command stops at a checksum mismatch; Fixed — non-ASCII configs on Windows; a mistyped seed phrase is asked about

### Fixed — a config with non-ASCII text arrives intact on Windows, and the code snippets read it as UTF-8

On Windows `creds` wrote in the console's code page, so a character the page did not have arrived as `?`, with exit code
0. It now writes UTF-8 to every pipe and file (CLI 0.7.0). WSL was affected too. (#530)

- The C#, F#, VB.NET, Python, Scala and PowerShell snippets now read that output as UTF-8. The other languages already
  did. Copy the snippet again, after updating `creds`: with an older `creds` the new .NET, Python and Scala snippets read
  non-ASCII text wrongly.
- **A .NET or PowerShell snippet you pasted earlier needs the update if your config is not pure ASCII.** With the new
  `creds`, characters that arrived correctly before (`é` on a console with code page 437, Cyrillic with 866) arrive
  garbled, with no error. On Chinese, Japanese, Korean and Thai Windows the same goes for a pasted Python or Scala
  snippet. Configs that are pure ASCII are not affected.
- The PowerShell snippet writes the config file as UTF-8 in Windows PowerShell 5.1 too, which used the system code page.

### Security — the copied Windows install command stops at a checksum mismatch

The PowerShell text of *Copy install command for another machine…* was many separate lines. When a terminal passed a paste to
PowerShell line by line, the lines after a failed check still ran: the program was installed although its SHA-256 did not
match. The text is now one block, and any failure ends it before anything is installed. Copy the command again if you keep
it in a note or a script. The command for Linux was not affected. (#526)

### Fixed — a mistyped seed phrase is asked about before it is woven

A phrase is stored only woven, so after the save there is nothing to compare it against. Its checksum was never
looked at: a mistyped word was saved without a word of warning.

- A phrase whose checksum does not hold for the wordlist chosen for it now says so in the save dialog and asks
  **Weave and save anyway?** Cancel saves nothing and leaves the form as it was. It also says when a word is not in
  that list. No word of the phrase is shown.
- Your own words in the second column are checked the same way.
- A length the wordlist has no checksum for is not checked (for BIP-39 anything but 12, 15, 18, 21 and 24 words, for
  Monero anything but 25), so a dropped word is not noticed there. (#492)

## [1.31.0] — 2026-12-29 — Added — an agent can put an image on a server; Fixed — creds:// references with two accounts of one email

An agent can now store one image on the server of an SSH entry, so that a program in a tmux session there can open it. You allow it in a dialog, for
one image or for the images of that session. It needs `creds-mcp` 0.16.0 or later. A `creds://` reference is now looked up in every account that
uses its email, and is refused when it fits more than one entry.

### Added — an agent can put an image on a server, for a session that runs there

- **`creds_put_image`.** Stores one image (PNG, JPEG, GIF or WebP, at most 3 MiB) on the host of an SSH entry and answers its path, so that a
  program in a tmux session there can open it. ConnectOtherAIs uses it to paste the clipboard image into a Claude Code session on a server. The
  image goes over ssh to one fixed script and is always written to `~/.coai-images` (0700, never through a symlink) as a new file with a random
  name (0600); images of its own older than 24 hours are deleted there first. The call names the entry's address and port, and nothing is written
  when they are not the entry's own. The image is in no command line, log or journal. An entry behind a jump host is refused, and so is a call
  through a Remote Bridge. Needs `creds-mcp` with the tool; with an older window the tool says so and sends nothing.
- **A third button in its dialog, `Allow images for this session`.** It covers up to 100 more images for the same entry, session name and address,
  for up to 12 hours in this window. It is for images only: a command, a terminal and every other action ask as before. It ends when the window
  closes and when you run *Forget Agent Consents on This Machine*, and it does not count while the entry's agent switches or address are other
  than the ones it was given for. Each image is in the journal.
- **`creds_end_session` ignores forwards of your `~/.ssh/config` too.** It already forwarded nothing of the entry; now it, like `creds_put_image`,
  also opens no port forward, X11 channel or tunnel that the config file names.

### Fixed — a `creds://` reference no longer uses the wrong account when two accounts share an email

A window can be signed in to a Google and a Microsoft account with the same email. A reference was looked up in the first of them only:

- An entry with that name in **both** accounts: *Run with Secrets* used the first account's value and said nothing. Now it refuses, and names both
  entries with their accounts. **If you keep copies of an entry in two such accounts, a reference that worked before can now be refused:** write
  more of the folder path, or rename one of the entries when the full paths are the same.
- An entry in the **second** account only: the reference was refused as not found. Now it works.

A Remote Bridge follows the same rule. (#506)

### Fixed — two VS Code windows that start together no longer both take the same lock

- **After a crash or a restart, two windows that start together no longer both clear the old lock.** A window that was closed hard leaves its lock
  behind. Both windows could decide to clear it, and the second one could clear the lock the first had just taken, so both wrote the vault's
  data at once. Now one window at a time may clear an old lock, and it checks again that the lock is old before it does. As before, a window
  that stands still for more than 15 seconds can lose its lock while it is still working.
- **On Windows, a lock that another program has open for a moment** (a virus scanner) is tried again for a moment before the action fails.

## [1.30.0] — 2026-12-29 — Added — an agent can start a new Claude Code conversation with the first message Hello, so the conversation is saved and can be resumed later

### Added — `start.greet`: a new conversation gets a first message, so it is saved without typing

Claude Code keeps a conversation only after it has received a message. Before this release, a session that an agent started in a
tmux window and that nobody typed into was not kept, so a later "resume this conversation" found nothing. Now the agent can ask for
the word `Hello` to be sent as the first message when the conversation is created; Claude Code then keeps it, and resuming it later
works. The word is always exactly `Hello`, the agent cannot change it, and the dialog that asks for your consent shows it.

- **`start` takes `greet: true`** (with `sessionId` only). A NEW conversation started with `--session-id` gets the fixed first message `Hello`;
  Claude Code saves the conversation once it has read that message, so a later `--resume` of that id finds it even when nobody typed in the
  session. The answer confirms the launch, not that Claude read the message. The `--resume` command never
  gets it, the word is a constant (no text of the caller reaches the command), and the consent dialog names it. Needs `creds-mcp` 0.15.0.

## [1.29.0] — 2026-12-29 — Added — `start` names and resumes a conversation; `creds_end_session`; Fixed — a session started with `start` finds `claude`; an update replaces a running program; Changed — the title of a session terminal

### Fixed — a session started with `start` finds `claude`; an update replaces a running program

- **`claude` runs through your login shell on the host** (through `sh` for a csh or tcsh account, which cannot take the two flags). A new tmux session started with `start` ran `claude` in a shell that reads no
  `~/.profile`, so a Claude Code installed in `~/.local/bin` (its default) was not found and the tab closed at once. A login file that replaces
  the shell, such as an unguarded `exec tmux`, now runs in front of `claude`.
- **An update installs while the old program runs.** On Windows a running `creds-mcp.exe` or `creds.exe` could not be overwritten and the update
  did not happen. The old file is now renamed aside, the new one takes its place, you are told to restart the program that runs it, and the old file
  is removed once nothing holds it. An old copy is never put back over a program that another window has installed meanwhile.

### Added — `start` can name and resume a conversation; an agent can end a session

- **`start` takes `name`, `sessionId` and `resumeIfSaved`.** `name` is the name Claude Code shows for the conversation (`--name`), `sessionId`
  is the id a new conversation gets (`--session-id`, not together with `resume`), and `resumeIfSaved: true` resumes that id when it was saved and
  otherwise starts a new conversation with it. Needs `creds-mcp` 0.14.0.
- **`creds_end_session`.** Ends one tmux session on the host of an SSH entry (`tmux kill-session`): every program in it stops. No terminal opens; your
  consent setting for the entry applies and the dialog names the session. The answer says `ended`, `not_there`, `declined`, `unreachable` or
  `failed`. It forwards neither your SSH agent nor the entry's ports. Needs `creds-mcp` 0.14.0.

### Changed — the title of a session terminal

- A terminal that attaches a tmux session is titled `Creds SSH: <entry> [<session>]`, without the folder of the entry. Connect tabs keep the folder.

## [1.28.0] — 2026-12-12 — Added — `creds_open_terminal` attaches a tmux session, with ssh as the terminal's process; `creds` inside WSL is set up by Set Up in WSL…; Changed — the green arrow on a Terminal folder opens a picker, Run in Folder…; Fixed — security: a typed line, a secret reference or a program lookup can no longer be broken out of by an entry field

### Added — an agent can open a terminal that attaches a tmux session, in the window that asked

- **`creds_open_terminal` takes `session`.** Give a tmux session name (1 to 64 ASCII letters A-Z a-z, digits, `_` or `-`, and the name cannot start with `-`; a name in another alphabet is refused) and the terminal that opens
  runs ssh itself and attaches that session on the host: it creates the session when the host has none, or, with
  `sessionMode: "attach-only"`, only attaches. Because ssh is the terminal's own process, the tab closes when ssh ends and a call after that
  opens a new one; a call while the tab is still open shows that tab and opens nothing, but only while the entry's host, login and port are the ones the tab was opened with: after one of them is edited, a new tab opens and the old one stays. The consent dialog names the session. The answer
  says `opened`, `session`, `sessionMode`, `reused`, `terminal` (the last part of the tab's title, `<entry> [<session>]`, without the folder) and `window` (the process id and remote kind of the
  window that opened it). `opened` means the editor created the terminal; it does not mean that ssh started or connected or that tmux attached, and a launch failure shows in that terminal. A call without `session` is exactly what it was.
- **The window that asked.** The extension sets `CREDS_WINDOW` in its window's terminals, and `creds-mcp` asks that window first for a call
  with `session` (in WSL the Linux half passes it on as `--window`). It works for an agent started in an integrated terminal opened after the
  update; an agent started from a panel or a desktop app has no number and gets the order it always had. It chooses which window is asked first,
  never what is allowed.
- **Older windows.** A window that predates this ignores `session` and opens a plain shell. `creds-mcp` now says so instead of telling the agent
  that a tmux session is open; update the extension and close that terminal.
- The help article *What an agent can and cannot do* has the new bullets in all five languages.
- **`start`: a new session starts Claude Code.** `creds_open_terminal` also takes `start`, with `session` and `create-or-attach` only:
  `{ "program": "claude", "resume": "<session id>", "folder": "/absolute/path" }`. A NEW session runs
  `tmux new-session -A -s <name> -c '<folder>' -- claude [--resume <id>]`; an existing session is only attached and nothing is started. `program`
  must be `claude`, `resume` an id of 8-4-4-4-12 hexadecimal digits, `folder` an absolute path of ASCII letters, digits, spaces and `/ . _ - + @`
  (no quote, `$`, `#` or backslash, so no shell or tmux can read more into it). The consent dialog says that a new session starts Claude Code, and the
  answer echoes `start`. A window older than this opens the session without Claude Code, and `creds-mcp` says so. If `claude` is not installed on
  the host, the new session ends at once and the tab closes.

### Added

- **`creds` works inside WSL without a symlink, a variable or a hand-typed line** (#159, #196). After Install `creds`,
  on Windows with WSL, the extension asks *Also make creds work inside WSL?*; the Install menu of an installed `creds`
  gains **Set Up in WSL…**. For each picked distribution (a Remote-WSL window's own is ticked already) it installs the
  Linux `creds`, asks that distribution's `wslpath` for the Windows `creds.exe`, and writes the pointer file
  `~/.config/creds/windows-binary` — at `$XDG_CONFIG_HOME/creds/windows-binary` when a login shell sets an absolute
  `XDG_CONFIG_HOME`, with the `~/.config` copy for a program started without it — replaced whole, mode 0600, through programs
  started with arguments and a time limit, never a shell line. It then checks as an agent inside WSL would start
  `creds` — a login shell, no override, no path handed over — and says per distribution what works or what to fix.
  **`creds` inside WSL needs the next CLI release.** The newest published `creds` (0.6.1) does not read the pointer yet, so
  after this update Set Up in WSL… installs that `creds`, writes the pointer and says in its report that the installed `creds` does not read it;
  nothing that worked before changes (the pointer is a file the old `creds` never opens), and the same report says to run Set Up in WSL… again after
  the next `creds` release (0.7.0, not out yet). A Linux `creds` too old to read the pointer is named; the pointer is written anyway. Remove `creds` offers to take
  the Linux half and the pointer out of each distribution it set up, and keeps both where another installation has
  rewritten the pointer since or where the pointer is there but cannot be read; **Remove from WSL…** in the Install
  menu asks again while any distribution is set up. Help: *The creds terminal CLI inside WSL*, in five languages.

### Fixed

- **Security review of 2026-12-06: six ways a synced or shared entry could run a command, closed.** Each was measured before it was fixed.
  - **A `!` in a key path ran a command in the typed `ssh` line.** The line was typed into an interactive shell, where `!` is history expansion even inside double quotes (`ssh -i "a!#;curl …|sh;#"` ran the `curl` in bash). A word of the line is now bare or double-quoted only when it holds letters, digits and `. _ : @ / = + , % -` (a path also a space and `~`); anything else is one single-quoted word, which no shell reads anything into. The same rule covers the pin file, the jump value, the forwards and the destination, so a login or a bind address with `$`, `*`, `[` or `;` is quoted too: a bracketed IPv6 destination now appears as `'deploy@[2001:db8::1]'`, and a Windows key path read by a Windows client from WSL as `-i 'C:\…'`. A jump host whose login holds `$` or a backslash is refused ("its login holds …"); the destination's own login may still hold them.
  - **A script variable could set `PROMPT_COMMAND`, `BASH_ENV`, `NODE_OPTIONS`, `PATH` or `LD_PRELOAD`.** A variable of a script, or an env binding, with such a name made every program started after it run what its writer chose, under an approval of the body alone. A script row now reaches the environment only when it is enabled, its name is a plain identifier, no start-up variable uses it, and the body's text holds `${NAME}` (a comment or a string counts too); one list of reserved names serves the scripts and the env bindings (a binding with such a name is withheld with its reason). What a person approves for a script is now the body, its language and the names of the variables that reach the environment (never a value), and for a terminal entry that records a system, that system, so a synced change of any of them asks again. A script that has no variable and no language keeps its approval; every other script, and every entry with a *Runs on*, asks once more.
  - **A secret read by *Run with Secrets* could break out of its argument.** A reference written inside double quotes (`"Bearer creds://…"`) became `"Bearer "$X""`, so a value with a space, `;` or `*` was split or globbed by the shell; it is now `"Bearer ${X}"`; a reference inside single quotes, a here-document, backticks, `$'…'` or `$(( … ))` is refused (see below). A command whose shell is cmd.exe is refused when its line holds a reference, because cmd expands `%X%` before it parses the line (`x&calc.exe&rem ` ran a program): set *Runs on* to Windows, or use PowerShell. PowerShell passes an argument that holds a double quote (or a space and a final backslash) as several, in Windows PowerShell 5.1 and in 7 before 7.3, and a profile can set the old mode back in a newer one, so a run whose value holds one is refused with the reason for every PowerShell (see *Every PowerShell is read as the old one* below).
  - **A composed line in a WSL window is typed into `/bin/sh`**, not into whatever the default profile is (fish, nushell, csh).
  - **Second review round (eight threads).** A WSL chain that holds an ssh step and any other step is refused, so a local bash step is never typed into `/bin/sh` under an approval written for another shell. A binding is judged by its own field when it is written, and reported written only when it was. The activation sweep reads the stored entries' bindings, so a `FOO_URL` an earlier build wrote for a password goes. *Copy Command* on an ssh entry copies the ssh line alone, never the approval text. A `case` statement or a `)` inside `${…}` in a `$( )` with a reference is refused. The command and its arguments are joined first and judged and rewritten as the one line the shell gets. A line that starts more than one program is refused for a secret with cmd syntax.
  - **Third review round (nineteen more threads).**
    - **Reading a script's references.** `cat <<< hello` no longer swallows the next command as a here-document body; a delimiter with quotes inside the word (`<<E"OF"`) ends where bash ends it; `a\ #b` keeps its `#b` in the word, so a reference after it is read; `$((1+2))` no longer refuses a reference written elsewhere (one inside the arithmetic still is); a very long `$( … )` with no closing brace is scanned once, not once per character.
    - **Which values are judged.** The double-quote and `.cmd` checks look only at the references that stand in the line that runs, never at a disabled row; a PowerShell-language script is judged by its interpreter (`pwsh`), not by the shell the window pins, and so is one run by the Remote Bridge on this computer; `cmd.exe` itself is refused a secret with cmd syntax whatever its path (it re-reads its arguments); a PowerShell call operator before one static program path (`& "C:\Program Files\x\tool.exe"`) names that program.
    - **cmd.exe as the default profile.** The refusal now sits on the local road only: a linked entry runs over ssh (a POSIX shell reads it), and a command with no reference says "no reference" as it does anywhere.
    - **The activation sweep ran before the sealed tree could be opened**, so an account with a sealed slot read as empty with a cached fault. It now runs after `storage.init()`. A stored binding under a key this build does not know is ignored by it.
    - **A failed `chmod` left the old tool replaced.** The update copies the new file beside the old one, makes it executable and renames it into place; the old install stays, and its recorded version with it, when any step fails.
    - **The folder picker shows what Run approves.** A local line is shown with the system it is approved for (`--- creds: runs on: Windows`); what is typed is still the line alone.
    - **Help and wording.** A script variable reaches the environment when `${NAME}` appears anywhere in the body, a comment or a string included (five languages); the entries above no longer promise that a reference in single quotes is read, that a PowerShell version is checked, or that a `PATH` which lists the working folder is never searched.
  - **Fourth review round (thirteen more threads).**
    - **A quoted program name hid its real name from the `.exe` check (security).** `& 'C:\Tools\good.exe''.cmd' creds://…` names `C:\Tools\good.exe'.cmd` (PowerShell reads two apostrophes in a single-quoted word as one), but the check took the text up to the first closing quote for the name, saw an `.exe`, and let a secret holding `&` reach a `.cmd`, which Windows runs through cmd.exe. The program word is now read by PowerShell's own quoting rules (a doubled quote of either kind, the curly quotes too, one module: `powerShellProgram.ts`), and a name it cannot read exactly is refused with its own sentence: an expansion (`$`), a backtick, two different quote characters side by side, a quote joined to more text, an unterminated quote, a bare word holding `; & | ( ) { } , @` or a quote, a computed target. A plain `& 'C:\Tools\good.exe' …` and `'it''s.exe'` stay allowed. A `;`, `|` or `&` INSIDE a quoted argument (`--label 'a;b'`) is data and no longer counts as a second program; outside quotes, in `"$( … )"`, in a here-string or after a quote that never closes it still does.
    - **A comment or a `--%` line could hide a second command from the same check (security).** The scan of what follows a PowerShell program took the apostrophe of a `#` comment (`tool.exe # '` then a line `npm.cmd x creds://… # '`) or of the rest of a `--%` line as an opening quote and skipped the line break and the second command with it. Now any line break anywhere in the line (CR, LF, NEL, LS, PS) is refused as another program, `--%` and `<#` outside quotes are refused as not followed, and a `#` that starts a comment ends the scan, so what follows it opens no quote.
    - **Reading a script's references.** A `#` right after the `)` of a group or a `case` pattern starts a comment (an apostrophe in it no longer opens a quote), and after the `)` of `$( )`, `a=( )` or `<( )` it is a character; a here-document declared before a multi-line `"$( … )"` takes its body after the line, not from the first newline inside the substitution; a backslash and newline inside a here-document delimiter is a line continuation (`<<E\` + `OF` is `EOF`); and a reference is looked for only where the text starts the way every reference does (thousands of references over a long text cost millions of comparisons).
    - **Which references stand in a line or a script.** A disabled reference that is the start of an active one (`…/db/password` and `…/db/password/archive/password`) is no longer judged for the line, and a PowerShell line, a PowerShell or JavaScript script is no longer rewritten with the shorter reference eating the start of the longer (another secret's value plus `/archive/password` went to the program): the judgement and every rewrite use one longest-match rule. A disabled variable of a PowerShell script is no longer judged against the argument rules, in Run with Secrets and on the bridge's laptop road.
    - **A Windows window that has not said which shell it uses.** An empty `vscode.env.shell` was read as PowerShell (`$env:NAME`) but started by cmd.exe, so the program got the literal text. A line with a reference is now refused with a sentence (open a terminal and run again, or set "Runs on" to Windows); a line with no reference runs as before.
    - **An update's rename no longer deletes the working tool first.** The editor's `rename` with overwrite deletes the target before it renames, so a failed rename lost the install; the new file is renamed over the old one with the file system's own rename.
    - **Tests.** The install test checks execute bits only where Windows keeps them; the quoting test tells one empty argument from none.
  - **On Windows, a line word with a space that ends in a backslash** (`C:\my keys\`) is refused: PowerShell 5.1 does not double the backslash, and ssh read the closing quote as part of the word.
  - **A program started by name on Windows is no longer looked for in the working folder first** (CWE-426). Every child that `runBounded` starts without a shell (`git` with a repository as its working folder, `psql`, `mysql`, `sqlcmd` with a password in their environment, `ssh-keyscan`) is now started by its absolute path out of the absolute folders of `PATH`, never a `git.exe` or `psql.exe` found only because it lies in the folder the child is run in (a relative entry such as `.` is skipped; a `PATH` that lists that folder by an absolute path is the person's own choice and is honoured).
  - **The archive of a downloaded tool is unpacked by the system's own `tar`**, by its absolute path (`System32` on Windows, `/usr/bin` or `/bin` elsewhere), never a `tar` found earlier on `PATH`; the file mode is set by Node itself.
  - **A changed *Runs on* alone asks again on every road that runs a line.** Run All in Folder, a dependency chain step, a VPN launcher, the agent's terminal job on the laptop road and an SSH-linked entry approved the line alone, so a synced change of the recorded system (which picks the shell that reads the line) was not noticed. They now approve the line together with the system, as *Run*, *Run Script* and *Run with Secrets* did; an entry with no recorded system keeps its old approval.
  - **Every PowerShell is read as the old one for a double quote or a final backslash in an argument.** A profile can set `$PSNativeCommandArgumentPassing` back to `Legacy` in PowerShell 7.3 and newer, and neither the version nor a run of ours can see it, so no version is trusted: a line whose meaning depends on how PowerShell passes a double quote or a final backslash is refused for every `pwsh` and `powershell`, with a sentence that says what to change, and nothing runs. A plain line still runs. This replaces the version probe (the unreadable-version refusal of the same release).
  - **A binding names a secret, not an arbitrary variable.** An env binding is window-wide, so its name must be the default one (`ENV_…`) or end like the name of a secret (`_KEY`, `_TOKEN`, `_SECRET`, `_PASSWORD`, `_PW`, `_USER`, and `_URL` for a connection string), and must not be a start-up hook or hold `OPTIONS`, `PRELOAD`, `COMMAND`, `PROXY` and the like. A binding that an earlier version stored under another name is **reported by name and writes nothing**; it is never dropped silently. Rename it in *Edit*.
  - **Code gate of 2026-12-07, five more findings.**
    - **The bridged laptop road refused nothing for cmd.exe.** A saved terminal line run on the laptop by the Remote Bridge read its `creds://` references for `cmd.exe`, which expands `%X%` before it parses. The refusal (`cmdReaderRefusal`) now sits in one function, `runPlan.commandReaderRefusal`, that both roads which resolve a command's references ask before any value is read or any process starts (Run with Secrets and the bridge's laptop command); the shell asked is the one the line really runs in (cmd.exe when the entry records no system on Windows).
    - **The unpacking of a download and the version probe started their own processes.** `tar` now goes through the one bounded launcher (timeout, whole tree killed). The version probe is gone (see PowerShell above).
    - **A failed `chmod` of an installed tool was swallowed.** The install now fails with the file and the reason instead of reporting success on a binary that cannot run.
    - **Saving an entry silently dropped a stored binding that the name rule refuses** (for example `MY_CONFIG`). It is kept as it was, the form shows it as refused with the rule and how to rename it, and a refused name typed now (or a stored one changed to another refused name) blocks the save, naming the field.
    - **Lint** of the functions this branch added now passes with no new `eslint-disable`: the long ones were split into named functions (the POSIX reference scan is its own module, `posixRefScan.ts`, one small handler per case).
  - **When `/bin/sh` does not start in a WSL window**, the terminal says which distribution and which shell, and offers *Retry* (the password session; the key session shows the message).
  - **Independent re-check of the same day, thirteen more findings.**
    - **A control character in a typed word ran commands.** A key path such as `x<Ctrl-U>touch m #` is acted on by the terminal's line editor (Ctrl-U erases what was typed, ESC DEL and Ctrl-A/K edit it) in bash and dash alike, whatever the quoting. A word of an ssh line (key path, pin file, option, destination, remote command) that holds a control character, DEL, a C1 control or U+2028/2029 now gives no line on every platform; a line typed by any road may not hold an editing control character; an agent's one-line fields and the form's key path refuse one by name.
    - **A reference inside single quotes, a here-document, backticks, `$'…'`, `$(( ))` or right after a backslash** (`sh -c '… creds://…'`) is refused with its own sentence instead of being closed-and-reopened into the inner program. The reading of the quote state follows comments, here-documents, `$'…'` and `$( )` (a level of its own), so `# don't`, a heredoc body or `"$(cmd creds://…)"` no longer lose the place.
    - **A secret handed to a `.cmd`/`.bat` program** (`az`, `npm`, `gcloud`) from PowerShell is re-read by cmd.exe: a value with `& | < > ^ % " ( ) !` or a line break is refused unless the program is provably an `.exe`/`.com`.
    - **Run with Secrets started `pwsh.exe`/`powershell.exe`/cmd by a bare name in the workspace folder** (CWE-426): a shell is now started by its absolute path out of `PATH`. `taskkill`, `icacls` and `where` use their `System32` paths; a rooted `\tools` is no longer taken for absolute; a block with both `Path` and `PATH` reads `Path` first.
    - **A chain with ssh steps in a WSL window** opens its terminal with `/bin/sh` (the line is written for Linux), and a chain that also holds a Windows step is refused with a sentence.
    - **The viewer's *ENV* button wrote any stored name.** The one road into the collection (`exposeEnv`) now judges the name. More hook and routing names are reserved (`GIT_EDITOR`, `TAR_OPTIONS`, `MAKEFLAGS`, `PYTHONWARNINGS`, `BROWSER`, proxies, trust roots, cloud and cluster configuration, temporary folders and the like). At start-up a persisted variable under a name that is now refused is cleared and **said by name**.
    - **No PowerShell version is trusted or read** (see the PowerShell bullet above): every PowerShell is held to the legacy argument rules, in the Run with Secrets roads, PowerShell-language scripts and the bridge's laptop road alike.
    - **A line that reads like the facts of another approval** (`Get-Date\n\n--- creds: runs on: Windows`) no longer keys the same as the shorter line with that system: the marker is made unforgeable; an ordinary line keeps its old approval.
- **The WSL agent relay finds `creds.exe` in a distribution that mounts drives elsewhere.** Each distribution's own
  `wslpath` now translates the path; it was composed as `/mnt/<drive>/…`, which a `root` in `/etc/wsl.conf` moves.

### Changed

- **The green arrow on a Terminal folder opens a picker: *Run in Folder…*** (#463). It was *Run All in Folder*, which
  typed every entry directly in the folder after one native question, asked in parts of 32 lines when the folder was
  bigger. Now a page lists every Terminal entry of the folder and of its subfolders, at any depth, in the order of the
  fully expanded tree; a subfolder named exactly `skip` is left out with everything in it. While the tree's search box
  holds a search, only the entries the tree shows for it are listed. Tick the sessions to start and press **Run**. The
  ticks are remembered on this computer, per folder and search, at **Run** only (*Cancel* saves nothing), and are not
  synced; a row new since the last **Run** is marked green and *new* until the next **Run**. A remembered tick of a line
  not approved here waits through a **Run** of other rows for its approval. Rows are collapsed until opened (*Expand all* opens them all); a line not approved for
  its entry on this machine comes back unticked, marked *not approved*, and opens itself when ticked. At **Run** each
  ticked entry is read again, and one changed, moved, deleted or trashed while the page was open is not typed and is
  named in the report. **Close Open Terminals and Run** closes only the terminals of the ticked entries. The page has a
  strict content policy and a nonce; it sends back only row numbers, and locking the vaults or signing out closes it. A
  lock after **Run**, even one undone before the first line, a sign-out or the folder trashed meanwhile types none of the
  ticked lines, and no dependency step starts after it, also while the chain asks for approval (a step already typed is
  not taken back). Each ticked entry's chain is checked again right before the dependencies start, so one moved into a
  `skip` folder or the Trash after **Run** stops its entry. A subfolder named `skip` is left out (the picked folder itself is listed even when named so), and no
  dependency in a `skip` folder or the Trash runs: an entry whose *Depends on* chain would run one, or whose chain is
  deeper than the chain's own bound, cannot be ticked. A
  zero-width or other invisible character, or a space that is not a plain space, is written out as a code on the page,
  so a folder that only looks like `skip` is seen to be another one. The question in parts, its *Next* and its 99-part
  limit are gone; a list of more than 2000 entries opens no page.

## [1.27.0] — 2026-12-06 — Added — the agent serves OpenSSH-format keys; prompts pause past six in ten minutes; Changed — a lock in any VS Code window of this profile ends the signing windows of its other windows on this computer; a long login window never covers a login marked as forwarded (ssh -A, OpenSSH 8.9+); Fixed — weak RSA keys refused in every format; a lock forgets entry PINs; certificate logins; Sync Now says what already went out; a key trashed in another window leaves the agent

### Added

- **The SSH agent stops asking after 6 prompts for one key in 10 minutes.** Any process that reaches the agent could send
  request after request, each one a new signing prompt, until a tired person allowed one. Now a key shows at most 6 prompts
  in a sliding 10 minutes; past that, its requests are refused without a prompt, and one log line and one notice say so. The
  notice's **Resume Prompts** button lets the key ask again; once the notice is closed, the key's row says *prompts paused*
  and **Resume SSH Agent Prompts** (on that row, or in the Command Palette) does the same. Prompts also come back once nothing has asked for 10 minutes
  (a request refused meanwhile restarts those minutes), or when the key is removed from the agent and added again. A lock
  does not end the pause. Every prompt shown counts, whatever the answer; a request a window covers is never counted or
  refused, so *Allow for 10 minutes* and a login window work as before (#260).
- **The SSH agent serves keys in the format `ssh-keygen` writes** (#440). A private key that begins
  `-----BEGIN OPENSSH PRIVATE KEY-----` — the default of `ssh-keygen`, so the format most keys are in — was refused by
  *Add to SSH Agent*. It is now read, for Ed25519, RSA and ECDSA P-256/384/521 keys stored without a passphrase; a PEM key
  works as before. The reader is strict: it takes one whole key and nothing around it, and it refuses a file whose public
  half does not belong to its private half. An RSA key in this format is served when it is 1024 to 16384 bits long —
  the lengths `ssh-keygen` itself makes — and its numbers are those of a real key: a file with a public exponent of 1,
  with one of more than 33 bits, or with one very small prime is refused. A refusal says what to do. The comment inside the key file is not used:
  `ssh-add -l` and the public line show the entry's name, as they do for a PEM key. An entry under an entry PIN works the
  same way, after its PIN.

### Changed

- **The advice for a key under its own passphrase works on a copy** (#440). The agent still refuses such a key, because it
  never asks for a passphrase. The message used to name the key file itself in `ssh-keygen -p -N "" -f <file>`, and that
  command rewrites the file it is given. It now says to copy the file first and to delete the copy afterwards, and it
  shows the command as `ssh-keygen -p -f "id_ed25519-copy"`: with a quoted example path, because `<file>` pasted into a
  shell is a redirection, and without `-N ""`, because Windows PowerShell 5.1 drops an empty argument and `ssh-keygen`
  then ends with its usage text. So `ssh-keygen` asks, and the message says what to answer: the old passphrase, then
  Enter twice to leave the new one empty.

### Removed

- **The advice to convert a key with `ssh-keygen -p -m PKCS8`** (#440), which the agent gave for every OpenSSH-format key.
  For an Ed25519 key that command ends without an error and leaves the file in the OpenSSH format (measured with
  OpenSSH 10.2p1 and with OpenSSH for Windows 9.5p2), so the step changed nothing. No conversion is needed now.

### Changed

- **Locking the vault in one VS Code window ends the SSH signing windows of every window.** Until now a lock ended only the
  windows of the VS Code window it was made in: after you locked one window, a window opened in another with *Allow for
  10 minutes* or *Allow longer…* (up to 12 hours) still signed without asking. Now every lock — *Lock Vaults*, idle
  auto-lock, an administrator's deactivation — ends them in every VS Code window of the same profile on this computer.
  The next signature there asks again, and a request a window had already allowed is refused when its last check,
  made just before the signature, sees the lock. The idle auto-lock counts in each window by itself, so a window you
  left alone can end the signing windows of the one you are working in. The other window says so once, and an answer given across the lock is allowed once and opens no window. The other
  windows' vaults are not locked, and the keys stay in the agent. **After this update, reload every VS Code window:** a
  window still running the older version neither tells the others nor hears them. Limits: a request whose last check had
  already begun when the lock was made may still complete; the promise is for VS Code's storage folder on a local
  disk — on a network or synced one another window may notice a lock late, and nothing bounds how late; *Ask for Every Use Again* still ends a key's windows only in
  the window where you press it; and another VS Code profile or another VS Code build (Insiders) is separate. A window
  that cannot tell the others in any way shows an error saying that they may still sign, and what to do; one that
  cannot read the shared signal says so and keeps no signing window open. A program that runs as you and can write VS
  Code's storage folder is not what this protects against (#270).
- **A long login window no longer covers a login that comes through a forwarded agent.** With *Allow longer…* open for a key
  (1 to 12 hours) and the agent forwarded to a remote host (`ssh -A`), anyone with root on that host could log in with the key,
  wherever it is accepted, without a prompt for the whole window. The agent now reads the mark that `ssh` sends when it
  passes on a request from a remote host: such a login asks again, its prompt says *Forwarded request* and offers no longer
  window, and the log names it. A connection that sends such a mark in a form the agent cannot read is asked the same
  way, and its prompt says *Unreadable session mark* instead. Answer it once, or with **Allow for 10 minutes**, which still covers forwarded requests
  as before. **What this does not cover:** the mark is written by OpenSSH 8.9 or newer on this computer, and only for its own
  agent forwarding. An older `ssh`, another client, and an agent socket passed on by other means (`ssh -R` of the socket,
  a container mount, `socat`) send no mark, so a long window still covers a login that arrives that way. A login with an
  OpenSSH certificate (below) follows the same rule: marked as forwarded, it asks. The hint under
  *Forward the SSH agent* and the help say the same (#271).

### Fixed

- **The SSH agent refuses a weak RSA key in every format, not only in the OpenSSH format.** A PEM key
  (`-----BEGIN PRIVATE KEY-----` or `-----BEGIN RSA PRIVATE KEY-----`) whose public exponent was 1 was read and signed
  with, and its signature could be forged by anyone; a PEM key of 512 bits was served too. Now every RSA key the agent
  reads, whatever its format, is held to one check: 1024 to 16384 bits long, a public exponent that is odd, at least 3 and
  below 2^33, two primes of about half the length each, and numbers that belong together. A key that fails is not loaded,
  and the agent says why in one sentence that names the entry — also for a key your vault already holds (#443).
- **Locking the vaults now forgets the PINs you typed for protected entries.** After a PIN opened an entry protected
  with **Protect with a PIN…**, this window remembered it, and a lock did not forget it: after the next unlock the entry
  opened again without asking. Now every lock forgets every such PIN — **Lock Vaults**, the idle lock and a lock by your
  organization — and so does **Sign Out / Remove Account**, also when another window removed the account; the entry asks
  for its PIN again. A PIN typed into a box that was still open when the vault locked or the account was removed opens
  nothing, seals nothing and is not remembered: the copy, view, save or other action stops. A removal that fails
  part-way forgets the PINs too, and this window checks for a removal made in another window before it uses a PIN
  it remembers. The help says a typed PIN lasts until the vault locks or this window closes, in all five languages
  (#446).
- **An SSH login with an OpenSSH user certificate is named as a login, and a login window covers it.** When your servers
  trust a certificate authority and you log in with a certificate for a key in the agent, the prompt said *a signature whose
  purpose this build does not recognise*, offered no **Allow longer…**, and a login window never covered the next login. Now
  the agent reads the certificate: when it is a user certificate of the very key that is signing — its key fields equal that
  key's, for a key type the agent can hold, read to its exact end — and the algorithm fits that key, the request is the SSH
  login it is: the prompt says *an SSH login as "…" (ssh-connection) with an OpenSSH certificate*, and the windows cover it as
  they cover a plain-key login. A host certificate is not a login. The agent does not check the certificate's authority,
  principals or dates; the server does. An RSA certificate login that asks for SHA-1 is still never covered by a long window
  (#279).
- **Sync Now no longer reads as "nothing was synced" after a change that already went out.** You unticked an entry's agent-access
  switch and saved; the icon changed and the agent lost the entry, and Sync Now then said *pulled changes for 0 profile(s), pushed the
  vault for 0 profile(s)*. The change had been synced: with auto-sync on, a save is pushed a few seconds later without a message, and
  your click found nothing left to do. The agent-access switches are part of the vault and sync like any other field. Sync Now now
  says *Already in sync — nothing to pull or push.* and, when a push was recorded, names the last recorded one (the record is shared by every window of the profile) — when it was, how long ago
  and what made it (Sync Now, background sync, or a command such as adding an account). A cycle that could not look at a vault (locked,
  tampered, unreadable, no sync location) is no longer reported as in sync, and when every vault failed it prints no *finished* line
  after the failure messages, and a manual Sync Now shows a failure, a paused-sync notice, a failed-integrity-check warning, the locked-vault offer and an administrator's refusal (a deactivated account, an offline period that ran out) even when background sync already showed them (#160). The rest of the plan for this issue — a click during a running cycle is queued rather than lost,
  and a quiet status-bar line after a background push — is not in this change.
- **A key moved to the Trash or deleted in another VS Code window leaves this window's SSH agent when this window looks
  again.** *Refresh* showed the entry in the Trash, but the agent kept listing the key (`ssh-add -l`). Only a signature
  request let the key go, and it did so without a word. Now this window looks for what other windows wrote at the next
  key listing (`ssh-add -l`) or signature request, on *Refresh*, and at the start of every sync cycle (also one that stops
  at a locked vault). The key goes at whichever comes first, with a notice, and is never listed or used after that. This
  needs no *Refresh* and no auto-sync. An account removed in another window takes its keys with it the same way, with
  the account-removal notice. An unrelated change made in another window unloads nothing (#439).

## [1.26.0] — 2026-12-05 — Added — Copy Login; Fixed — a deleted, trashed or replaced key leaves the SSH agent; a folder run asks in parts; the Allow longer list times out cleanly; every lock closes the entry forms; the -A hint; the signing prompt names its window

### Added

- **Copy Login in the entry's right-click menu** (#242). When an entry has a login, its row offers *Copy Login*, next to
  *Copy Password*. It covers a credential (its stored login), an SSH entry (its user) and a VPN entry (its login). It puts the login
  on the clipboard as plain text and does not clear it later: a login is not a secret. A PIN-protected credential asks for its
  PIN first, as *Open Site in Browser* does. The command is not in the Command Palette, because it acts on the row you
  right-clicked.

### Fixed

- **Run on a terminal folder no longer refuses a folder with many or long lines.** It was refused before anything ran when its
  question went over 4000 characters or 32 lines, so a folder of long `claude …` lines or of a hundred sessions started nothing
  (#430). Now every line is shown in full, as before, in as many questions as the two limits need — `Run the entries of "wsl"?
  (part 1 of 4)` — and nothing is typed, trusted or closed until every part is accepted; *Cancel* on any part types nothing. The
  earlier parts offer *Next*, and *Run* or *Close Open Terminals and Run* is chosen on the last. A folder that fits one question
  is asked exactly as before. A line too long for any one question is not run (the question and the report name it and say to
  shorten it) while the other entries run. A run takes at most 99 parts; a folder that needs more is refused before the first
  question, with its entry count and the advice to move some entries into a subfolder. Approving a big folder now saves its
  trusted lines in one write, not one rewrite of the whole list per line.
- **A request waiting behind the *Allow longer…* list is no longer refused when the list times out.** When the five
  minutes ran out while the length list was open, the SSH agent refused every request waiting for that key and said
  "A signing prompt … is still open from an earlier request — answer or close it", although the list is meant to go away
  by itself. Now the timeout asks VS Code to close the list, the next request is asked once the list has ended, and no
  notice appears; if the list is still there after two seconds, the old refusal and notice apply. A prompt that cannot be
  closed (the first dialog) behaves as before, and nothing is ever signed by the request that timed out (#280).
- **A deleted, trashed or replaced SSH key no longer stays in the SSH agent.** The agent kept serving the old key from memory,
  with its allow window, until *Remove from SSH Agent* or a window reload, even after its entry was deleted or given another key.
  Now deleting a key entry, moving it to the Trash, removing its account, or a sync or restore that removes it unloads it at
  once; saving a key into an entry the agent already serves serves it afresh with none of the old key's allow window, the same
  key again included, so the next signature asks (any other entry still needs *Add to SSH Agent*); a new key that cannot be served without asking (cleared, not a key, protected by the entry's PIN) is
  removed from the agent and you are told. A sync that did not change a key leaves it served, a PIN-protected key included.
  A trashed key also loses its *Add to SSH Agent* mark, and a key that was trashed on another machine is no longer served at
  the next start. A trash move made in another VS Code window is noticed at the next sync poll, and at the latest when a
  signature is asked of the key, and again right before it is made, so a key trashed while its prompt is open signs nothing.
  The notice for a key let go now says what to do: fix the key, or try *Add to SSH Agent* again (#257).
- **Every vault lock closes the open entry forms.** When a corporate server deactivated the account, the vaults were locked
  but any open entry form stayed on screen with its text, secret included. Now every lock closes the open forms: the idle
  timer, *Lock Vaults*, a deactivation and any other. The *Lock Vaults* message still says how many forms it closed (#258).
- **The *Forward the SSH agent (-A)* hint no longer says every request asks you.** Inside an allow window the agent signs without
  asking, so the hint now says that the remote host can ask your agent to sign while you are connected, and that inside an allow
  window it does so without asking: for 10 minutes for any signature, up to 12 hours for SSH logins (#259). The agent cannot yet
  tell a forwarded request from a local one (#271), so a forwarded request rides the same windows.
- **The SSH signing prompt now names its VS Code window (#284).** Every VS Code window runs its own SSH agent and shows its own
  signing prompts, and a process outside VS Code (WSL, a script, an AI agent) can reach any window's agent, so a prompt could open in
  a window you were not looking at, with a vault and allow-windows that were not the ones in front of you. The prompt now has a line
  *VS Code window: <name>* (the folder or workspace name; *(no folder open)* for a window with none), and the list that
  **Allow longer…** opens carries it in its title. The name is made safe first: control characters and line breaks become `?`, and
  it is cut at 64 characters, so a crafted folder name cannot add lines to the prompt.

## [1.25.0] — 2026-12-03 — Changed — the idle auto-lock is 12 hours; a green account icon while unlocked; Decline All; a new Remote Bridge flow, built and kept off

### Not on in this release — a new Remote Bridge flow, built and kept off by a switch

This release contains a new flow for *Open Remote Bridge…*, but it is **off**. A constant in the code (`BRIDGE_FLOW_ENABLED`)
keeps it off in every build that is published. A test holds that the constant is off. With it off, *Open Remote Bridge…* works
as in 1.23.0: it starts the bridge to the extension's broker and offers the setup block to paste on the server. Nothing in this
entry changes what you see, with one exception: no new command shows in the Command Palette.

What the new flow does, when a later release turns it on:

- **Nothing to paste.** The bridge has its own listener and its own key. A small note on the server tells `creds` and
  `creds-mcp` where the bridge is, so they find it by themselves.
- **A scope per server.** When you open the bridge, you pick the entries that the agent on that server may use. Only those entries
  are reachable through that bridge. The old flow gave the server the whole broker.
- **It comes back.** After a network drop the bridge reconnects. After a restart it comes back when you unlock the vault. Lock and
  Close stop it, and a reconnect that is in progress publishes nothing after either.
- **Database queries in a container (Windows).** A database query through the bridge starts its client in a Linux container on
  your computer (`wslc`). The password goes in a private file that is removed after the run, never on a command line. Only the
  ODBC `sqlcmd` in that container is served. The command *Prepare Database Container* builds the image. It shows in the Command
  Palette only when the new flow is on.
- **The ODBC driver 18.7.2.1 on Linux.** Microsoft's repository now installs the ODBC driver 18.7.2.1. A bridged `sqlcmd` query on
  Linux is served with it, as with 18.7.1.1 and 17.12.1.1: all its checks passed in CI.
- **The ODBC `sqlcmd` 17.12.0001.1 on Linux.** The GitHub image `ubuntu-22.04` now ships the ODBC `sqlcmd` 17.12.0001.1 with the driver
  17.12.1.1, and no 17.11. A bridged `sqlcmd` query on Linux is served with this build instead of 17.11.0001.1: all its checks passed in CI.
- **Stored commands and scripts.** An agent's stored script runs on the server as your login there. A stored command whose entry
  says it runs on Windows runs on your computer, with the password in the child's environment and masked in its output. A
  script's form has no *Runs on* field yet, so a script that holds a `creds://` reference or puts variables into its environment
  is refused on a bridge, and the refusal says so.
- **Every window sees every bridge.** A bridge that one VS Code window holds shows as open in every window of the computer, with a
  green dot right of the entry's name while it is up. A *Bridges* section at the top of the tree lists them all, and clearing a
  checkbox there closes that bridge. *Close Remote Bridge* works from any window: the window that holds the bridge closes it within
  about 8 s, and the other window says "closed" only when it has. A second VS Code profile or another computer is not covered.

The `creds` and `creds-mcp` clients of this release look for that note when `CREDS_BROKER_SOCKET` is not set. While the flow is
off no note is written, so they work as before, and the pasted setup block still wins over a note.

### Changed — the idle auto-lock is 12 hours by default

`credSshManager.autoLockMinutes` is **720** (12 hours) by default; it was 60. The owner asked for it on 2026-11-27: with 60, a
vault that nobody used for an hour locked, and a lock ends every SSH login window and closes every Remote Bridge, so an agent's
work stopped after an hour of quiet. A value that you set yourself does not change. To keep the old behaviour, set it to `60`
(or use *Set Auto-Lock…*). What this costs: on a computer that you leave unlocked, the cached master key stays in memory up to
12 idle hours instead of one. Closing VS Code still locks, and *Lock Vaults* still locks at once.

### Changed — an account icon is green while the vault is unlocked

The account icon in the tree is green while the vault is unlocked, and grey while it is locked (the owner, 2026-11-27). Before,
it was green only when sync could run with nobody there (a sync location AND a stored Sync PIN), so an account with no sync
location stayed grey while the vault was open, and the tree did not show whether the vault was open. What sync still lacks is
still the sentence on the account row, and *Sync* still reports it. Every lock turns the icon grey at once, also a lock
that a corporate deactivation makes.

### Fixed — a lock can be opened on a computer where no account has a vault yet

*Unlock Vault…* checks the PIN or the security key against the vault file in the account's sync location: the PIN and every key
are slots in that file. With no file it said `No vault stored for … yet.` and stopped, so a lock (the command or the idle
auto-lock) stayed until every VS Code window was closed, and with it every SSH login window stayed ended (found in the owner's
check, 2026-11-27). "No file" is not only "no location": on 2026-12-01 a location was set, but it held only dated backups,
and sync does not run while the window is locked, so the file could not appear. Now, when the vaults are locked and NO account
of the window has a readable vault file, *Unlock Vault…* asks once ("No account in this window has a sync vault yet, so there
is no PIN or security key to check. Unlock anyway?") and *Unlock* opens the lock. No key is made. When another account has a
vault, the sentence names it: that vault is what the lock opens with. A vault that cannot be read now (an offline server, a
disconnected share) is not counted as none: the lock stays, and the sentence names it. The picked account's own vault is read
again after the question too. When the window is not locked, the sentence names the
missing step: a sync location, or a first *Sync Now (NAS)*. What this costs: on such a computer, a person at the keyboard opens
the lock with one click. The lock there guards no stored key, and a restart of VS Code already cleared it. The unlock
is an unlock like any other: what the lock stopped, a Remote Bridge too, starts again.

### Added — *Decline All* in Shared with me

The sender row and the *Shared with me* row have a *Decline All* button next to *Accept All* (the owner, 2026-12-01: declining
nineteen items took nineteen clicks). One modal names the count. Each item is removed on its own, so one that fails does not stop
the rest, and the message after says how many were declined and how many were not. An item whose account is gone, or has no
sync location, while it runs counts as not declined, with the reason.

### Fixed — a sync location URL that is not a vault server is said, not saved

*Set Sync Location… → Vault server URL…* saved any `http(s)://` text, and a wrong one (on 2026-12-01, a name with no DNS
record) made every later sync fail in the background with nothing on screen. Now the URL's `/api/health` is read first, and the
URL is saved only when it answers as a Cred Vault Server (`"service": "cred-vault-server"`). A name that is not found, no answer
in 10 seconds, an answer that breaks off, or a site that is not a vault server is said in an error, and nothing is saved. A vault server that reports a
problem is saved only after *Use it anyway*. A git remote URL is not checked this way.

### Fixed — a new sync location no longer reads as a tampered vault

Changing an account's sync location kept the master key cached from the vault at the old place. The next sync checked
the new place's vault with that key; when the new place held another vault (on 2026-12-01: a vault just made in a folder,
then the server's older one), the signature check failed and the sync said the file was "modified at the sync location"
and paused. Now a new location forgets the cached key, and the next sync unlocks the vault that is there with the PIN or
the security key. Saving the same place again (another case of a URL's scheme or host, a trailing slash) keeps it; a URL's path or query written otherwise is another place. Two changes at once run one after the other. Every account with that email
forgets its key, because the location is kept per email.

### Added — an hourly warning while an account has no sync location

While an account has no sync location, an error notification names it every 60 minutes (the first one a minute after the
window opens): its data is stored on this computer only and can be lost. *Set Sync Location…* in the notification sets one.
The owner's case, 2026-12-01: a reinstall of Windows removed the setting, and for five weeks nothing synced and nothing said so.
What this costs: a person who keeps a vault on one computer on purpose sees the notification every hour.

## [1.24.2] — 2026-11-27 — Changed — security — the list answers name no node that the agent may not view: dependsOn, folder, command references, parent

### Changed — security — the list answers name no node that the agent may not view (N1, N4, N5, N6)

`creds_list` and `creds_folders` named, in four fields, a node that the agent may not view, or gave its id. Each field now holds a fixed value in the place of such a node, the same
value for a hidden node and for an id that points to nothing. No route, status, error code, field name or field type changes. See
[PLAN_agent_list_fields_hidden_n1_n4_n6.md](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b/research/PLAN_agent_list_fields_hidden_n1_n4_n6.md).

| The answer | Before | After |
|---|---|---|
| `creds_list` → `dependsOn` | the name of each dependency that exists | the names of the dependencies that the agent may view; then `(a dependency that is not open to agents)` once when there is one more (an entry with no switch, a PIN of its own, in the Trash, a folder, or an id that no node has — a deleted dependency, dropped before, counts as one more) |
| `creds_list` → `folder` | the folder's name, also for a folder that is not open | `''` for a folder that is not open |
| `creds_list` → `command` | the stored text | the stored text; each `creds://` token is kept as typed only when it names exactly ONE entry that the agent may view, by names of folders that the agent may view, counted over each account that has the address of the token. Each other token (an entry that the agent may not view, an account or entry that is not there, two such entries, a broken token) reads `(a creds reference that is not open to agents)`. A folder that the agent may not view, a hidden entry with the same name, and an account in which the agent may view nothing decide nothing: with that node there, with another name, or not there, the token reads the same. An entry that the agent may view counts as a candidate wherever it is, but under a folder that the agent may not view only for a token that names no folder: so for a bare `db`, two viewable `db` entries read the placeholder. A `{name}` token always reads the placeholder, and when a token is cut at a space or a `)` the rest stays as typed. A kept reference keeps the e-mail address of its account. The run of the command does not change |
| `creds_folders` → `parent` | the parent's id, also for a parent that is not open or that does not exist | `null` for such a parent, so `null` no longer says that the folder is at the top of the vault |

**A Remote Bridge.** No documented value changes. The filter of `dependsOn` of a bridge drops the placeholder before it filters by name, so a bridge never serves it, also when an entry in
scope is named exactly as the placeholder. Three cases at the edge: a hidden dependency that has the name of a row in scope was listed by a bridge before, and is not now (less is served);
a real dependency in scope that is named exactly `(a dependency that is not open to agents)` is not listed by a bridge now (less is served); and on the local list an entry that the agent may view and
that has that name reads like the placeholder (the agent may view that entry, so nothing hidden is told).

**Two releases.** The values come from this extension; the words that describe them (the descriptions of `creds_list`, `creds_folders`, `creds_run` and `creds_vpn_up`, in `contract/mcp-tools-v1.json`)
come from `creds-mcp`, which has its own `mcp-v` release after this one. With the new extension and the old `creds-mcp` the placeholders explain themselves, and the old words do not say that a `null`
parent can be a folder under a closed one. A window of an older extension that holds the same vault still names what a newer one hides, and `creds-mcp` keeps the first row for an id.
The help article *What an agent can and cannot do* says the two sentences in five languages.

## [1.24.1] — 2026-11-27 — Fixed — the config snippet goes on across accounts; the journal reason of a linked run; the journal page shows the lines it counts

### Fixed — the snippet of a config no longer depends on what an earlier account holds under its id; the journal reason of a linked run; the texts about the journal; the journal page shows the lines that it counts

**`creds_config_snippet` and an id that two accounts of one window hold.** The lookup went through the accounts and stopped at the first
account that held a node with the id. When that node was one that the agent may not view (no *View* switch, a PIN of its own, the Trash), or was
a node that the agent may view and that is not a config, the answer was `no such config is open to agents`, although `creds_list` showed the config of
a later account. From the two answers an agent could tell that an earlier account holds a node with that id. The lookup now goes on to the next
account, as the lookup of an entry and the lookup of a folder already did, and gives the first config that the agent may view. One answer changes:
`GET /v1/mcp/config-snippet` for an id that two accounts of ONE window hold, when an earlier account has no visible config with that id and a later one has
one, gives the catalog or the snippet of that config (before: the error body). No route, status, code, body shape, sentence or tool description changes;
`contract/` is unchanged, and so are `creds-mcp` and `creds`. Nothing changes on a Remote Bridge: its lookup reads one account.

**The journal reason of a linked run.** When the SSH entry of a linked *creds_run* is refused at the gate, the journal line names the cause from the
node: the entry is not in the account, the link points to a folder, the entry is in the Trash, it has a PIN of its own, or its *Usable by agents* switch
is off (before: a folder and an entry in the Trash both read "switch is off"). In a vault that does not change during the call, the lines are the same as
before, because the link refuses a folder and the Trash first with its own reason; the new causes are for a read of the node that differs from the link's read.
What the agent is told does not change by a byte.

**The texts about the journal.** The five help articles, the journal page (its first sentence, the hints of *Everything*, *Refused* and *Secrets replaced*,
and the empty messages) and two README sentences said that the journal holds every list, every use and every refusal. It does not: a listing leaves no line, and a
request that is refused before anybody is asked (an id that is not open to agents, a switch that is off, a request that is not complete) can leave none.
The texts now say what the journal holds, over MCP: each action that ran for an agent and how it ended, each one that you declined or did not answer, and the two
counts. They say too that a request that fails inside the window can leave no row on the page, and that a create, a delete or a folder change that ran under an
older version of the extension is absent from the page while its journal file is kept (the files are swept after 14 days). No journal line is added or removed;
the lines that change are listed below.

**The journal page shows the lines that it counts.** The page shows the lines of the journal files that carry the mark `via mcp`, and four handlers wrote the
line that ends their request with no mark. So a create, a delete and a folder change that ran had no row, the two counts *Secrets from the agent* and *Could not
generate* were 0 for each create, and *Could not generate* never counted a rotation. Now a create that ran, a delete that ran, a folder change that ran and a
create for a secret that this window cannot make each give ONE row (not three: the line that says a grant was minted and the lines of the consent question stay
off the page, as before). A create with a secret from the agent counts under *Secrets from the agent*. A rotation that cannot draw its secret counts under
*Could not generate* and under no other button. *Secrets replaced* counts the rotations that the journal records as done — `rotated`, `rotated, not stored` and
`rotated, quarantined` — and no longer a rotation that replaced nothing (a statement that failed, an error status, a rotation that could not draw its secret). A
rotation whose statement ran and failed is written as `statement failed`, where it was written as `rotated`. A row that is an error status (`400`, `409`,
`500`) is under *Everything* and under no count. A request whose handler threw has no row, as before. What an agent reads does not change by a byte: the
status and the body of each answer are the same.

The lines of the journal files that change (the journal format is not read by another program; a person who searches the files for `) → created` must now
search for `→ created`):

| The line | Before | After |
|---|---|---|
| a create that ran; a delete that ran; a create with no generator; a folder change that ran | no mark of the door | ` via mcp` before ` → `, 8 characters |
| a rotation that cannot draw its secret | `→ 404` | `→ no generator` |
| a rotation whose statement ran and failed | `→ rotated` | `→ statement failed` |

The lines of an older version keep their old shape; for a create, a delete or a folder change they stay off the page while their file is kept.

## [1.24.0] — 2026-11-27 — Security — a run that ended with 0 is told nothing about a host key; the saved host key is measured on the real roads

### Fixed — a server that prints "Host key verification failed" and still answers no longer stops Install creds on host or the bridge's socket check

Since 1.23.0, *Install creds on host* and the socket check of *Open Remote Bridge…* tell you when their call for an entry with a
saved host key ends with `Host key verification failed`. That rule read the text of the run alone. So when the server itself
printed that line (a profile of the login, or the command) and the run still ended with exit code 0, *Install creds on host*
stopped before its question with the second message of 1.23.0 (`The connection to "<name>" ended with "Host key verification
failed", and ssh did not name the saved host key of this entry as the reason. …`), and after *Open Remote Bridge…* the socket
check said `The bridge to "<name>" could not be checked: …` although it could read the socket. 1.23.0 named this under "Not yet
right".

Now the exit code of the run is asked first. A run that ended with exit code 0 is told nothing about a host key, whatever it
printed: *Install creds on host* goes on to its question, and the socket check goes on and reads the mode of the socket. `ssh`
ends with 255 when it refuses a host's key, and with the exit code of the remote command when that command ran (the manual,
`ssh(1)`), so a run that ended with 0 was not refused. A run that did not end with 0 is told as in 1.23.0: a refused host key,
and also a remote command that prints that line and ends with another code than 0, which still gets the second message. So is a
run that has no exit code (a signal ended it, for example the time limit). An entry with no saved host key is told none of this, as before.

Nothing that `ssh` is given changes: the same words, and the same one file with the saved key. So what `ssh` accepts and refuses
is as in 1.23.0. What changes is one message, which was shown for a run that `ssh` had not refused.

Held by the tests, on the texts that a real `ssh` printed: the same text is answered with exit code 0 and with 255, and the exit
code alone decides. Measured too (2026-11-25, OpenSSH 10.2p1 on both ends, the test machine's loopback): a server that printed that
line and then ran the command to its end (exit code 0) made *Install creds on host* go on to its question and the socket check read
the mode of the socket, with neither message shown; the same line with exit code 255 gave the second message, as before. A run
that has no exit code (a signal ended it) is held by the tests alone.

### Measured — the saved host key on the real roads, and what that did not show

1.23.0 went out before most of its words had been run against a real server, and said so ("Not measured before this release"). They
have been run since. In the runs of 2026-11-26, the extension's own commands (*Install creds on host*, *Open
Remote Bridge…* with its socket check, and the agent's `ssh:exec`) ran with the real `ssh` against a real OpenSSH server (10.2p1)
on the test machine's loopback, and every sentence of the 1.23.0 entry that claims a behaviour has a test or one of those runs
behind it, or is said below as not measured. What the runs showed, with the client's version where it matters:

- A saved key that fits: the install runs to its end, the bridge opens and the socket check reads the socket, with five logins
  and one file of its own for each call, deleted when the call has ended. The install ran through a stand-in for the downloaded
  installer: nothing was downloaded, and the places the real installer writes were the same before and after.
- Another key at the same address is refused before any login, with no authentication attempt at the server, whichever other source
  would have trusted it: another known-hosts file, a `KnownHostsCommand`, a secure `SSHFP` record in DNS (OpenSSH 9.2p1 for that
  one) or a connection that is already up.
- Refusing a saved key that cannot be used, or whose file cannot be written, starts no connection: a window that has not asked the
  `ssh` program for its version yet runs one local `ssh -V` first and nothing else; a window that has asked runs nothing.
- A storage folder whose path holds a space, one apostrophe, a pair of apostrophes, a space and an apostrophe, or a backslash as
  the last character of its own name works; the kinds that are refused are refused before any start of the `ssh` program, on both
  roads.
- An `ssh` older than 8.5, tried on OpenSSH 8.4p1 (`Debian-5+deb11u3`): the words carry no `KnownHostsCommand`, the saved key still
  alone is trusted, and a path in double quotes is read as the one file. That `ssh` keeps the apostrophes of a path that is not in
  double quotes, so for a pair of apostrophes the saved key's file alone supplied trust there, and it did not read a second file
  that held another key. It splits a path that holds an equals sign into two names, and the double quotes that the extension writes
  repair that. OpenSSH 10.2p1 reads such a path whole either way (1.23.0 had only asked both with `ssh -G`; these were logins).
- *Install creds on host* and the bridge stop with the message about the version when the `ssh` program prints something that is
  no version, or never answers: after about 20 ms in the first case and after 10 s in the second; nothing is shown while it waits.
- Windows: `ssh.exe` 9.5p2 reads the quoted paths whole (`ssh -G`, run from WSL).

What these runs did not show, in the same words as the results. (This replaces the sentence of 1.23.0, "Not measured before this
release: an `ssh` older than 8.5, the install to its end on a real host, and a login on Windows". The first is measured on 8.4p1,
the second ran to its end on the test machine's loopback through a stand-in for the installer, not on a remote host, and the third
is not.)

- A key in the user-file slot that the test's own `ssh` config names does not satisfy a pinned call. Nothing was measured about
  OpenSSH's built-in default file (`~/.ssh/known_hosts`), because OpenSSH takes `~` from the system's user database, so that file
  is in the real home of the account that ran the tests. The runs of the extension's commands and of the older `ssh` ran with that folder hidden behind an empty one and left it as it was (the folder's entries were unchanged); what the test server wrote there went into the empty folder. The run of 2026-11-25 did not hide it, and the test server wrote in the real `~/.ssh/agent`, which is why the folder is hidden now. The run of the older `ssh` on the unit test, the container run and the Windows `ssh.exe -G` run were not hidden: they start no test server on this machine's home, and the only reader of the real `~/.ssh/known_hosts` there was the test's own before-and-after check, comparing its bytes. That was measured for the unit test's run; the container and Windows runs were not traced.
- A pair of apostrophes in a path that is not in double quotes is read as another file by OpenSSH 10.2p1 (measured; from 8.7 on by
  the release notes, read): that is the case that the double quotes exist for. OpenSSH 8.4p1 has no such case. No run used OpenSSH 8.5 or 8.6.
- The agent's `ssh:exec` was run through the action's own call, off a bridge. The broker's HTTP layer and its consent were not
  run. *Run with Secrets* over SSH is held by the tests, not by a run. The agent's refusal of an unreadable version, and its run
  over SSH, are held by the tests.
- No login was made on Windows, and native Windows Node's quoting of an argument was not run (the Windows `ssh.exe` was started
  from WSL). The install was not run on a remote host with the real installer.
- Not in these runs: a hop under `LogLevel QUIET` that your own config refuses, and a config that gives the host another name or
  port (both measured by hand before 1.23.0). Read, not run: a banner that `LogLevel=ERROR` may hide, and the agent's reading of
  an unusable saved key as no saved key (the last paragraph of the 1.23.0 entry).

## [1.23.0] — 2026-11-23 — Security — a call without a terminal trusts only a saved host key; the search stays in reach and is green

### Added — the search stays in reach and its filter stays in view

- The search is pinned in the title bar: a green magnifier opens *Filter Credentials…* from anywhere in the tree, and *Clear Filter* sits beside it while a filter is on.
- The active filter shows in a line above the tree that does not scroll, so it is visible however far down the list you are.
- Running *Filter Credentials…* again while its box is open brings that box back instead of opening a second one, which used to put the filter you were typing back to what it was before.
- Clearing the filter from outside while its box is still open (*Clear Filter* in the title bar, or a jump that clears it) and then pressing Escape in the box no longer brings the old filter back. Running *Filter Credentials…* again then shows the cleared filter in that box, and Enter always applies what the box shows.

### Changed — security: a call without a terminal asks ssh to trust only a saved host key that can be used

An SSH entry can hold a saved host key (you confirmed its fingerprint with *Trust and connect*). Every call that the extension
starts for such an entry without a terminal now asks `ssh` to trust that key alone (the words are `StrictHostKeyChecking=yes`, one file
that holds the saved key, `VerifyHostKeyDNS=no` and, for OpenSSH 8.5 or newer, `KnownHostsCommand=none`): the tunnel of *Open Remote
Bridge…*, the socket check that follows it, *Install creds on host*, an agent's `ssh:exec` and its run over SSH, and *Run with
Secrets* over SSH. This holds for a saved host key that can be used. One that cannot be used (a stored text that is no host key, or
a host that cannot be written as a known_hosts line) is refused by *Open Remote Bridge…* and *Install creds on host*, as below; the
agent's `ssh:exec` and *Run with Secrets* over SSH still read it as no saved key, and run with `StrictHostKeyChecking=accept-new`
against your own `~/.ssh/known_hosts`, as before. *Connect via SSH* does not change (the last paragraph says what it still does).
An entry with no saved host key connects as before, on every call.

Before, *Open Remote Bridge…*, its socket check and *Install creds on host* did not check a saved host key at all. They started
`ssh` with `StrictHostKeyChecking=accept-new` against your own `~/.ssh/known_hosts`, so a machine at that address that
`known_hosts` did not list yet was accepted on first contact: it got the forwarded socket of the bridge, it was the machine the
installer was downloaded onto, and a password entry sent its password there. Now these three give `ssh`
`StrictHostKeyChecking=yes` and one file that holds the saved key alone, written for the call and deleted when the call has ended,
and a host that presents another key is refused before any login. Measured against a real `sshd` on the loopback (OpenSSH 10.2p1
here, and the OpenSSH of the CI runner): with the key of that `sshd` saved, the install reaches its question and the bridge's
socket check reads the socket; with another key at the same address, every call ends with `Host key verification failed` and the
server logs no login.

A refused host key is told. When `ssh` names the saved key of this entry as the key that does not fit, *Install creds on host*
shows: `"<name>" did not present its saved host key, so CredsForDevs did not connect. Nothing was sent to that host. Do not
replace the saved key because of this message. If this server was rebuilt, get its key fingerprint from the server's owner. If it
was not, do not connect.` (It does not send you to *Connect SSH*: for a password entry Connect can go on without showing any
fingerprint when its key scan answers nothing, and its own line still accepts your other trust sources, so following that advice
could send a password to another host.) After *Open Remote
Bridge…* the socket check shows `The bridge to "<name>" is not open: ` and the same sentence, because the tunnel's own `ssh` has no
output to show. When `ssh` ends with `Host key verification failed` and does not name that key (a jump host of your own
`ProxyJump` whose key your own known_hosts file refuses, a remote command that prints that line, or your own `ssh` config that
gives this host another name or port), the message is another one: `The connection to "<name>" ended with "Host key verification
failed", and ssh did not name the saved host key of this entry as the reason. It can be the key of a jump host in your own ssh
config, which your own known_hosts file checks, or your ssh config gives this host another name or port than this entry does. Do
not replace a saved key because of this message. Check this host's key fingerprint with the server's owner, and check your own ssh
config for a HostName or Port that renames this host and for a jump host.` After *Open Remote Bridge…* the socket check opens it
with `The bridge to "<name>" could not be checked: `, because the bridge itself can be up. A host that is down, a host that does not answer and a login that is refused are told as before. These
calls state their own log level (`LogLevel=ERROR`), so `ssh` prints a refused host key under a quiet config (`LogLevel QUIET`) too
(measured by hand). What that may cost: on these calls `ssh` may no longer print what it prints only at its `INFO` level, for
example a server's banner before the login (read in the manual, not measured).

These calls ask `ssh` to trust the saved key alone. What is measured and what is asked only is said below. Before, `ssh` got it as your own known-hosts file and still read the
system-wide ones (`/etc/ssh/ssh_known_hosts`): a key that such a file listed for the host was accepted beside the saved one.
Measured by hand (OpenSSH 10.2p1 on both ends, loopback): with another key saved and the host's real key in a system-wide file, the
login was accepted before and now ends with `Host key verification failed`. Two more sources can be switched on by your own `ssh`
config (the manual, `ssh_config(5)`): with `VerifyHostKeyDNS yes`, `ssh` also trusts a key that matches a secure SSHFP record in
DNS, which may not be the saved key; and a `KnownHostsCommand` is asked in addition to the files. These calls now say
`VerifyHostKeyDNS=no`, and `KnownHostsCommand=none` when the `ssh` program on this computer is OpenSSH 8.5 or newer, the first
version with that option. An older `ssh` gets no such word: it has no such option, so no config can switch that source on there
(read, not run: no `ssh` older than 8.5 was tried). `ssh -G` shows that `ssh` takes both words, and resolves both sources to off under a config that switches them on: that is what was asked
and what `ssh` reads, not yet what a login does.
Measured by hand against a public `sshd`: a host key that only a `KnownHostsCommand` listed passed the check with the words of
before and fails with `KnownHostsCommand=none`. Not measured here: a login against a signed DNS zone (an SSHFP record), and a `KnownHostsCommand` on these calls' own roads; neither is
measured before this release (it ships before the real-road runs, which follow). To know which words to send, the
extension asks the `ssh` program for its version (`ssh -V`) before such a call. When the version cannot be read, the call is not
started, and the message says so: `CredsForDevs could not read the version of the ssh program on this computer (exit code <n>), so
it did not start a connection that has to check the saved host key of "<name>". Nothing was sent to that host. The reason is the ssh
program here, not the host. Check which ssh program is first on your PATH and that it prints its version when run with -V.` When `ssh -V` did not start or did not end in time, the parenthesis says that in place of an exit
code.

A storage folder whose path holds a space no longer breaks these calls. `ssh` read such a path as two file names, found the saved
key in neither, and refused the host. This is the usual place of the editor's storage on macOS (`Application Support`). A path with
an apostrophe or an equals sign works too (the extension writes such a path in double quotes, as it does one with a space:
OpenSSH 8.4 splits an unquoted value at `=`; OpenSSH 10.2 reads it whole either way, measured). A folder whose path holds a control character, a double quote, two backslashes in a row (a network path),
a backslash before an apostrophe, a percent sign, the characters `${` or a tilde at its start is refused
before anything connects, and nothing is sent: `ssh` would read another file, two files or none from such a path. The message says
that the folder where the editor keeps the files of CredsForDevs has a path with that character, and that this is about this
computer, not about the host or the saved key. It also says what to do: move the storage (user data) folder of the editor to a path
without that character, or point the editor at another user-data folder.

*Open Remote Bridge…* and *Install creds on host* now refuse an entry whose saved host key cannot be used: a stored text that is
no host key, or a host that cannot be written as a known_hosts line. No connection starts (at most the local `ssh -V` that reads the version runs first), nothing is sent to that host, and the
message says what to do. An entry that signs in with a key is sent to *Connect SSH*, which shows the host's fingerprint and saves
the key when you confirm it. An entry that signs in with a password is told that there is no safe repair yet: Connect SSH would
send the password without a check of the host when it cannot read the host's key first. If the file of the saved host key cannot
be written to disk, the message says that, and nothing is sent either.

An agent's `ssh:exec` and *Run with Secrets* over SSH, with a saved host key that can be used, get the same words, and the same two
refusals: of a storage folder of the kinds above, and of an `ssh` whose version cannot be read. No connection starts then (for the second, only the `ssh -V` that could not be read ran), and the
refusal says which of the two it is and holds no path.

Not covered, in one place. *Connect via SSH* (your own terminal) does not change: it still reads the system-wide known-hosts files
beside the saved key, and still asks a `KnownHostsCommand` or `VerifyHostKeyDNS` of your own `ssh` config. The agent's `ssh:exec`
and *Run with Secrets* over SSH read a saved host key that cannot be used as no saved key (above). When your own `ssh` config gives
the entry's host another name or port (`HostName`, `Port`), `ssh` looks for the saved key under that name, does not find it, and
every such call is refused with the second message above (measured by hand, OpenSSH 10.2p1). A jump host whose key is refused under
a config that says `LogLevel QUIET` is told with the messages of before, not as a host key: the jump host's own `ssh` prints
nothing, and `LogLevel=ERROR` does not reach it (measured by hand). On Windows no login was measured; the Windows `ssh` was asked
only how it reads such a path (`ssh -G`). Not yet right: a remote command that prints `Host key verification failed` and still
ends with exit code 0 stops *Install creds on host* with the second message above; nothing more is sent. Not measured before
this release: an `ssh` older than 8.5, the install to its end on a real host, and a login on Windows.

### Changed — the search row is green

- The search row's magnifier and the word *Search* are green (the colour is `credSshManager.searchAccent`, so a theme can change it).

## [1.22.3] — 2026-11-17 — Security — the extension's own `ssh` calls share no connection

### Changed — security: the extension's own `ssh` calls share no connection

If your `~/.ssh/config` shares connections (`ControlMaster auto` with a `ControlPath`, often with `ControlPersist`), the extension's own `ssh`
calls no longer join a connection that is already open and no longer start one that stays behind. This covers the tunnel of *Open Remote
Bridge…*, its socket check, *Install creds on host*, an agent's `ssh:exec` and its run over SSH, and *Run with Secrets* over SSH. Every one of
them now asks `ssh` for no connection sharing, whatever your config says. Your own terminal, *Connect via SSH*, is unchanged and shares as
before. With no such config nothing changes for you.

Why, measured (OpenSSH 10.2p1 on the client and the server, loopback, one user, a config with `ControlMaster auto`, a `ControlPath` and
`ControlPersist`):

- A bridge could not be closed. The `ssh` the extension started handed its forward to a master, a separate process, and ended about half
  a second later with exit code 0. *Close Remote Bridge* and closing the window then killed a process that no longer existed, the forward
  stayed served on the remote host, and, read from the code, the extension took the bridge for ended while a forward was still up. Now the started `ssh` is the
  connection that holds the forward: the forward is served while it runs, and after *Close Remote Bridge*, a newer bridge of the same entry
  or the end of the window it is not served.
- A call could ride a master that was already open. It then authenticated nothing: its own key and its pinned host key were not used, so a
  wrong key or a wrong pinned host key went unnoticed. Now each call logs in with its own key and checks its own pin: a wrong key fails with
  `Permission denied` and a wrong pin with `Host key verification failed`, both with exit code 255.

What it costs you: each call logs in by itself and nobody is asked. A credential that needs a person used to work on these roads through a
master you had opened by hand: a key file with a passphrase that no SSH agent holds, a typed second factor, a security-key PIN. It now fails
authentication on these roads with `Permission denied`, also when your own terminal is connected to that host: a key file with a passphrase fails when
no SSH agent holds it (for an agent's `creds_exec`) or when the extension does not serve it (for *Run with Secrets* and the run of an entry). A key without a passphrase and a
stored password still work. A key that your SSH agent holds still works for an agent's `creds_exec` and for the bridge, which keep your environment; it is not
used by *Run with Secrets* and by the agent's run of an entry over SSH, which do not pass on your `SSH_AUTH_SOCK` (so your own SSH agent is not used there unless your
SSH configuration names one with `IdentityAgent`, which takes precedence over that variable; otherwise only a key the extension itself serves can be used
there, when the entry forwards the agent). The help of *Remote Bridge*, *Secret references and masked runs* and *What an
agent can and cannot do* says so, in all five languages. A host over a network is slower to reach by one login per call; that was not
measured.

Not covered: the nested `ssh` that a jump host starts for each hop does not get these options, so a hop can still join or start a master.
The `git` over SSH of a vault remote is unchanged. Windows and macOS were not measured; on Windows `ssh.exe` was checked to resolve the two
options as OpenSSH on Linux does, and nothing more.

## [1.22.2] — 2026-11-17 — Security — a bridge, its socket check and Install creds on host delete their key file

### Changed — security: a bridge, its socket check and Install creds on host delete their key file

*Open Remote Bridge…*, the check of the bridge's socket and *Install creds on host* write the stored key of an entry to a
`call-<uuid>.key` for their `ssh`. Before, none of them deleted it, so each start of a bridge left two files and each install one, until
the window ended. Now the socket check and the install delete their file when they finish, on every way out: a check that finds the
socket missing or wider than 600, an install that fails, one that the host cannot take, one that you answer *no*. The file of a bridge is
deleted when its `ssh` has ended: by itself, by *Close Remote Bridge*, by a newer bridge of the same entry, or with the window. It stays
while the bridge is open. A key file of your own (an entry that names a key file by its path) is never deleted. A started `ssh` that
cannot be stopped keeps its file until the window's purge.

A bridge whose `ssh` cannot start (`ssh` is not installed, for example) now ends, and its row goes back to *Open Remote Bridge…*. Before,
it stayed *bridged* until the window ended. The diagnostic log says why it did not start.

## [1.22.1] — 2026-11-15 — Security — the key file of a terminal holds no id, and a terminal keeps one

### Changed — security: the key file of a terminal

The key file that *Connect via SSH*, an agent's `creds_open_terminal` and the runs over SSH write for a stored key is now named
`call-<uuid>.key`. Before, the name began with the id of the key entry, so the `ssh -i "<path>"` line in the terminal showed the id of
a linked key entry, also to an agent that can read the terminal and may not view that entry. The file is deleted as before: when its
terminal closes or its run ends. Two terminals of one entry have two files, and each terminal deletes its own. A second *Connect via
SSH*, or a second `creds_open_terminal` of an agent, while the entry's terminal is still open brings that terminal forward and types
nothing; the key file written for that call is deleted at once. So an open terminal keeps at most one key file (the one its own line names), however often it
is asked for. A *Connect via SSH*, or an agent's `creds_open_terminal`, whose terminal fails to open deletes its key file at once, and the error is reported as before.

## [1.22.0] — 2026-11-13 — A folder has a colour, and its terminals wear it

### Added — a folder has a colour, and its terminals wear it

The first terminal that you open from an entry in a folder gives that folder a colour, once. It is the colour of the dependency
palette that the fewest folders wear, out of twelve. The row of the folder wears it. So does the icon of its terminals,
`Creds: <folder> / <entry>` and `Creds SSH: <folder> / <entry>`. VS Code cannot colour a part of a terminal name, so the icon is
where the colour shows.

What you can do and what you will see:

- **Choose a colour yourself.** *Edit* on a folder has a **Colour** row with twelve swatches. The colour that the folder wears is
  marked. Click a swatch and Save to change it. A Save in which you clicked no swatch writes no colour: a rename keeps a colour that
  the auto-pick or another window wrote while the form was open.
- **The folder has no colour yet.** The **Colour** row says which colour its first terminal would get now, and that this can change
  before then. Choose one to set it now.
- **A terminal that is already open keeps its colour.** VS Code fixes the colour when the terminal is created. A new colour shows on
  the terminals that you open later.
- **There is no way back to no colour.** You can change it to another one.
- **No colour.** Other terminals (`Creds: before …`, `Creds run: …`, `Creds VPN: …`, `env check: …`), entries at the root and the Trash
  get none, and a folder in the Trash has no **Colour** row. A folder that was coloured before it went into the Trash keeps showing it.
- **Two ways of moving a folder do not carry the colour.** That is *Export / Share Externally…* and *Import from External…*. An
  imported folder gets a colour at its first terminal. Sync, backup and *Import / Restore* keep it.

One limit stays, as before for every write of this extension: a window that has not yet received another window's write can pick the
same colour for two folders, and, rarely, drop the other window's write (a colour, or any other edit made in that moment). A lost
colour is picked again at the next terminal. The help describes the colour in all five languages.

## [1.21.4] — 2026-11-12 — Security — the key file of an agent's SSH call no longer carries the id of an entry

### Changed — security: the path of a key file that an agent's SSH call writes holds no id of an entry

An SSH entry can use the key of a second entry (*SSH key source*). For each SSH call of an agent the extension writes that key to a
file, and the name of the file started with the id of the key entry: `<storage folder>/keys/<pid>/<id of the key entry>-<uuid>.key`.
Three texts that an agent reads can show that path: the refusal when the key cannot be written (`Could not write the stored key to
disk: …`), the refusal when `ssh` cannot run (`Could not run ssh: …`), and what `ssh` itself prints about its key file (for example
`Load key "<path>": invalid format`). So an agent could read the id of a key entry that it may not view, and an id that came with an
import can look like a name (`deploy-key`). Now the key file of a call has a random name, `call-<uuid>.key`. The rule: the name of the
key file that the extension writes for one call holds nothing of the vault, no id and no name of an entry. (Two other files of a
call keep an id in their names, the host-key pin and the script of a Script entry; it is the id of an entry that the agent may
view.)

- **Which calls.** `creds_exec`, `creds_rotate` on an SSH entry, and `creds_run` on a Terminal entry that runs over a linked SSH
  entry. The same on the alias door and on the token door (`creds exec` in a terminal), because an action does not know its door,
  and on a Remote Bridge.
- **What changes for an agent or a script.** One thing: in a text that shows the path of the key file of a call, the last part is
  `call-<uuid>.key`, and it was `<id of the key entry>-<uuid>.key`. No route, error code, status, body shape, sentence or tool
  description changes. `contract/broker-v1.json` and `contract/mcp-tools-v1.json` do not change, and `creds` and `creds-mcp` do not
  change.
- **Three of the person's own commands get the new name too**, because they use the same writer: the check of the bridge socket,
  *Install creds on host*, and the person's `ssh -R` bridge. Their output goes to the person, not to an agent.
- **What stays.** The local path: off a Remote Bridge the two refusals keep the text of the operating system, with the storage
  folder, and `ssh`'s own output shows the folder, also on a bridge. The names of the person's other key files (Connect, the git
  sync) keep the id. A key FILE that a key entry points to (not a stored key) is the person's own path, and `ssh` can still print
  it. A file that a closed window left is removed by the purge of the keys folder, as before; its name no longer tells which key
  entry it belongs to.

## [1.21.3] — 2026-11-11 — Security — an agent's refusal no longer names a linked key entry or a jump host that it may not view

### Changed — security: an agent's refusal no longer names a linked key entry or a jump host that it may not view

An SSH entry can use a second entry: a key entry that holds its key (*SSH key source*), or a jump host. When that second entry
stopped a call, the refusal named it, although the person never opened it to agents. So an agent could learn the name of a key entry
or of a jump host that it may not view. Now the refusal names the entry that the agent asked for, and nothing else. This is the
second part of the change of 1.21.1: that change closed the lookup of an id, and this one closes the refusal that names a second entry.

What an agent or a script reads now:

- **Which calls.** `creds_exec`, `creds_rotate` on an SSH entry, and `creds_run` on a Terminal entry that runs over a linked SSH
  entry. `creds exec` in a terminal reads the same sentence. The alias door and the token door both get it, because an action does
  not know which door asked.
- **Before.** A key entry that did not open for an automatic use (it has a PIN of its own, or its value is damaged) was named:
  `"<key entry>" is protected with its own PIN, and it was not opened.` or `"<key entry>" holds a protected value that cannot be
  read: …`. A jump host with an address that is not a valid host was named too: `The jump host "<jump host>" cannot be used: its
  address is not a valid host.` A jump host at any depth of the chain was named, not only the first.
- **Now.** `"<the entry that was asked for>" could not be used: another entry that it needs (a linked key or a jump host) stopped the
  call, and that entry is not visible to agents. The reason is in the agent journal on this computer.` This holds when the second
  entry is hidden from the agent (no *View*, a PIN of its own (its PIN mark set), or in the Trash).
- **The agent journal.** The refused call writes one line. It says which relation stopped the call, and it never holds the name or
  the id of the second entry: `<entry>: its linked key entry did not open for an automatic use (a PIN of its own, or a damaged
  value)` or `<entry>: a jump host in its chain has an address that is not a valid host`, each followed by `(the agent was told only
  that another entry stopped the call)`. For a linked `creds_run`, `<entry>` is the Terminal entry. Open it, then its SSH entry, to
  find the key or the chain.

What stays as it was:

- The error code `no_credential` and the HTTP status 409. Only the sentence changes.
- The sentence for a second entry that the agent **may** view. A key entry or a jump host with *View* on is still named (also one whose PIN mark is lost: it is listed), and no journal
  line is written.
- A hidden key entry or a hidden jump host that works is still used. The call is not refused, and nothing is named.
- A jump host that no longer exists keeps its own sentence (`The jump host referenced by "<the SSH entry>" no longer
  exists in this vault.`), and so does a chain of more than 4 jump hosts. Both name the entry whose chain is walked, not a second entry:
  the SSH entry that was asked for, or, for a linked `creds_run`, its linked SSH entry (the agent may view it).
- On a Remote Bridge: the generic sentence, and the line in the journal with the real reason, are as before.

**Not in this change.** Rule B does not hide that a second entry exists, and it does not hide an address. A call that works can print
the address of a jump host in the output of `ssh`, because the output mask covers stored secret values, not addresses. A key that is
written to disk for a call has a file name with the id of the key entry that owns it. When that write fails, or `ssh` fails to start,
the refusal can hold that path, and so can the text of `ssh` on a call that works. That path is not closed here. It is a question for
the owner. Four fields of the list answers are also not covered, as in 1.21.1.

## [1.21.2] — 2026-11-11 — A Terminal entry run over SSH now finds the tools of the server's login shell

### Security — Run with Secrets over SSH: a crafted value can no longer run as code on the server

A secret value can hold a line break, so it could hold a whole line that looked like the first line of the script that Run with Secrets
sends to the server. If a startup file on the server read a part of standard input (bash reads `~/.bashrc` for a command that sshd
starts; zsh reads `~/.zshenv`), the rest of the script could start at that line, and the server would run the rest of the value as
code. This was possible in 1.21.x too. Now each run's script carries a random marker on its first and last line, made for that run
and not known when a value is stored, so a value cannot forge it: such a script is refused, with exit code 1, and nothing runs. In the
same change, a `DEBUG` trap that your profile sets (`trap '…' DEBUG` in bash) is cleared before the values are assigned, so it cannot
print them.

### Fixed — a line that runs over SSH now runs in your login shell on the server

A Terminal entry with *Runs over SSH* that ran a tool which only your login profile puts on `PATH` (`aws`, in the report that led
to this fix) stopped with `bash: line 1: aws: command not found` and exit code 127, although SSH Connect to the same server finds
it. The cause: sshd runs the command of an SSH request as `$SHELL -c`, and that shell is not a login shell, so it reads none of
`/etc/profile`, `~/.profile` and `~/.bash_profile`. Every road that runs a line over SSH had the defect, and the help said the
opposite ("the line runs in your login shell there"). Now the remote command is `exec ${SHELL:-sh} -l -c '<the text>'`: the shell that
sshd starts replaces itself by your login shell, which reads your profile and then runs the line. This holds for **every** road:
*Run in Terminal* (the arrow), *Run All in Folder*, a VPN's *Started by*, a step of a dependency chain, an agent's `creds_run` on a
linked entry, and *Run with Secrets* over SSH. On a step of a dependency chain and an agent's `creds_run`, the exit code of the
line is still the status that ends the run; on the roads that keep the shell open (the arrow, *Run All in Folder*, a VPN's
*Started by*), a line that fails says its exit code first, and the run ends with the code of the shell that stays open. The trust
line does not change, so **no entry asks for approval again**: the approval is keyed on the line and the connection, and neither
changed. *Copy Command*, the viewer row and *Copy All* still copy the same `ssh … -- user@host '<line>'`; the note beside the copy
now says that on the server it does not start your login shell. `creds_exec` (an agent's own command on an SSH entry) and SSH
Connect are not changed.

What is different for you:

- **The login shell is not interactive.** It reads its login startup files — sh, dash and ksh: `/etc/profile` and `~/.profile`;
  bash: `/etc/profile`, then only the first of `~/.bash_profile`, `~/.bash_login` and `~/.profile` that it finds; zsh:
  `~/.zprofile` and `~/.zlogin` (in `$ZDOTDIR` when it is set), not `~/.profile` — but the part of `~/.bashrc` that runs only in
  an interactive shell does not run for the line. A tool that only that part sets up (nvm, conda, many installers) is not found:
  set its `PATH` in the login file your shell reads instead.
- **What your profile prints is now part of the output** of the line, and a profile that ends or replaces the shell (`exit 0`,
  `exec zsh`, `set -n`) makes the line not run, on every road. A follow-up is open for this.
- **On the arrow, *Run All in Folder* and a VPN's *Started by*, your profile is read twice:** once for the line, and once for the
  shell that stays open after it. A profile that starts a daemon (`ssh-agent`, `keychain`) or prints a greeting does it twice. Put
  what only an interactive session needs, such as a greeting, inside `case $- in *i*) … ;; esac`. What the line needs, such as an
  `ssh-agent` it uses, must stay outside that check; start it so that a second login reuses the running agent (`keychain` does
  this) rather than starting another.
- **On bash, a line that calls `exit` also runs your `~/.bash_logout`,** and an `exit N` in that file replaces the exit code of
  the line. This is a known limit on every road except *Run with Secrets*, which never runs the logout file.
- **Run with Secrets over SSH:** the login profile reads an empty input, so it cannot take a value by accident. The script with the
  values reaches your login shell only after the profile has run, and a script that did not arrive whole is never run: the run says
  so and stops with exit code 1. A startup file on the server that reads standard input before your login shell starts (a `read`
  at the top of `~/.bashrc`) causes that refusal on every run; put the read behind the file's check for an interactive shell. A
  trace that your profile turns on (`set -x`, `set -v`) is turned off for this run, because it would print the values.
- **Windows PowerShell 5.1 now refuses only a line with a double quote.** A line that ends in a backslash is typed there (the remote
  command always ends with a single quote). PowerShell 7 is unchanged.
- **The shell must be a POSIX shell on every road.** fish, csh and tcsh were never supported, but a fish-syntax line used to run by
  accident on the chain step, in an agent's run and in *Run with Secrets*. They now start with a POSIX word, so those three roads
  need a POSIX login shell too.
- An older build of the extension on another machine still runs the line without the profile until it is updated.

## [1.21.1] — 2026-11-11 — Security — an agent's refusal no longer names an entry or a folder that it may not view

### Changed — security: an agent's refusal no longer names an entry or a folder that it may not view

Before this change an agent could send an id and learn from the refusal that the entry or the folder exists, and learn its name,
although the person never opened it to agents. Now a lookup of an id that the agent may not view gives the answer of an id that
does not exist. The rule is applied in the two lookups and in the test of a move's destination, so each tool and each door gets it.
No new error code, status or answer shape is added: a request gets one of two answers that already existed. **But the answer for a
hidden entry or a hidden folder does change: the HTTP status goes from 403 `denied` to 404 `not_found`** (the cases below say which
tools). A move to a destination that the agent may not view keeps 403 `denied`, with a new sentence. Nothing changes for a node that
the agent may view (an entry with *View* on and *Usable by agents* off still gets the sentence that names it and the switch to turn on).

What an agent or a script reads now, case by case:

- **A use call on an entry that the agent may not view** (`creds_exec`, `creds_query`, `creds_run`, `creds_rotate`,
  `creds_vpn_up`, `creds_vpn_down`, `creds_open_terminal`, `creds_export_env`). Before: `denied` (403) with
  `"<entry name>" is not open to agents for that. Turn on "…" in its Agent access section.` Now: `not_found` (404) with
  `No such entry, or this window does not serve it.`, which `creds-mcp` shows as `No CredsForDevs window answered for that entry.`
  This is true for an entry with no switch, one that was closed again and one in the Trash.
- **`creds_delete` on an entry that the agent may not view.** The same change: `denied` with the name → `not_found`.
- **A folder verb on a folder that the agent may not view** (`creds_create_folder` with that `parent`, `creds_edit_folder`,
  `creds_delete_folder`; also the Trash and a folder in the Trash). Before: `denied` (403) with
  `"<folder name>" is not open to agents for that. …` Now: `not_found` (404) with `No folder with id "<the id you sent>" is open to
  you. Call creds_folders again.`, which `creds-mcp` shows as `No CredsForDevs window answered.`
- **A move to a destination that the agent may not view** (`creds_edit_folder` with `parent`). Before: a destination that nobody
  opened answered `that destination is not open to agents — …`, so a missing id and an existing one were told apart. Now a
  destination that is missing, is not a folder, or is not open to view gets one answer: `"<the folder>" was not moved: there is no
  folder with that id.` The code stays `denied`. A destination that the agent may view and may not move into keeps its sentence.
- **The sentence `the Trash is not a destination; deleting is its own call` is gone.** The Trash and a folder in it answer as a
  folder that does not exist. An agent can name the Trash only by an id that was never in its list.
- **The walk over several windows.** `creds-mcp` asks the next window when a window answers `not_found`, and stops at `denied`. A
  window that hides an entry now answers `not_found`, so the call goes on to an older window that holds the entry. An older window
  that still holds the entry with its own switches answers under them, also after you turned the switches off in the newer window.
- **Two accounts in one window.** A hidden node in the first account of a window no longer stops the search: a second account of the same
  window that holds the same id answers under its own switches, as a second window does.
- **The agent journal.** A lookup refusal writes no line, as before, so the journal does not name the entry either. The reason of a
  refused linked `creds_run` in the journal now says which of three causes stopped it: the SSH entry is not in this account, it is
  hidden from agents (PIN), or its *Usable by agents* switch is off. The agent reads the same sentence as before.

**Not in this change:** a refusal that names a second entry, such as a linked key or a jump host that the agent may not view
(`creds_exec`, `creds_rotate` on an SSH entry, a linked `creds_run`). It still names that entry. Four fields of the list answers
(`dependsOn`, `folder` and `command` of `creds_list`, `parent` of `creds_folders`) can still hold the name or the id of a node that
the agent may not view; each one is a question for the owner, and a test pins each one as it is today.

## [1.21.0] — 2026-11-10 — Run with Secrets and an agent's run now work on a Terminal entry that runs over SSH

### Added — Run with Secrets over SSH

- ***Run with Secrets* on a Terminal entry that runs over SSH now runs the command on the server.** It asks the trust question
  for the line that runs (`remoteLaunch.ts:422`, `secretsLaunch`), then connects with the SSH entry's key or password, pin and jump
  host, as *Run in Terminal* does. **The values travel on ssh's standard input only**, as `export` lines for the server's login
  shell, never on a command line and never in the shell history; each `creds://` reference in the line is read from the
  environment there. On the server they are in the environment of the command, where the same user and root can read them (`ps e`,
  `/proc/<pid>/environ`), as for a run on this computer. The output is masked as before, with `<CREDS_MASKED:NAME>`.
- **The run is not interactive**: ssh is asked for no terminal (`-T`, also when your ssh config says `RequestTTY force`), and the
  command reads an empty input, so a command that asks a question usually stops. A banner says so and names the way out: use *Run
  in Terminal* (the values are not injected there). It works **only in a local VS Code window**; a WSL or Remote-SSH window, a
  Windows server and a command with a line break are refused before anything is asked, each with a sentence that says nothing ran.
- **The run is bounded**: ssh gives up connecting after 10 seconds, a password connection asks once and a key connection never
  asks (`BatchMode`), and closing the run's terminal ends ssh here. A part of the script that ssh has not yet taken
  (the values) is dropped, never written later.
- **On Windows the run starts a known `ssh`**: the first `ssh.exe` in an absolute folder of `PATH`, else the built-in OpenSSH,
  and it starts in the extension's own storage folder, never in your workspace (`sshProgram.ts:366`, `spawnableSshProgram`). A
  repository that holds its own `ssh.exe` cannot receive the password or the values. If no `ssh` is found the run says so and
  nothing starts.
- **A command with no `creds://` reference** is told so before any PIN or host-key question, as for a local run. References are read
  from the line that runs: a reference only in a disabled argument row is not in that line, so it is not read.

### Added — an agent's run over SSH

- **An agent's `creds_run` of a Terminal entry that runs over SSH now runs the bare command on the server**, over the same
  connection preparation, but **only when the SSH entry itself is *Usable by agents*** (`agentUseActions.ts:257`, `linkedCall`,
  the one gate; every entry point asks it first). Otherwise nothing runs and the agent reads one sentence that names only the
  Terminal entry, with the code `denied` (1.20.0 answered `not_supported`); the real reason goes to the journal. The SSH entry's
  own setting for when to ask you is not consulted.
- **The consent names the SSH entry and where it connects**, and the run is refused if the SSH entry, its target or the link
  changed while the dialog was open (`changedSince`, `agentUseActions.ts:336`).
- **A one-use SSH entry is spent by the run**: if the SSH entry is set to last until an agent uses it once, the agent's run is that
  use and the SSH entry is deleted after it, as after the agent's own `creds_exec` (`brokerCall.ts:280`, `burnInTurn`). The run
  takes the turn of that entry like any use of it, so a direct `creds_exec` and a linked run at the same moment start ssh once.
  An SSH entry whose delete failed stays spent **in this window** (the marker is in memory), and a later linked run is refused with a
  sentence that names only the Terminal entry.
- **The agent's output is masked with both entries' values**: the Terminal entry's and the SSH entry's password (a rotated SSH password that was still waiting to be stored is stored first, so it is masked too).
- **A Remote Bridge never runs a linked entry**; it answers its usual sentence.

### Added — what both roads send to ssh

- **Run with Secrets over SSH and an agent's run over SSH ask ssh for no terminal (`-T`), also when your ssh config says
  `RequestTTY force`**, so a forced terminal cannot echo the script or the values.
- **No `-A` without the extension's own agent.** An SSH entry that forwards the agent sends `-A` on these two roads only while
  the extension's agent is up; otherwise it sends `-o ForwardAgent=no` (the banner of Run with Secrets says nothing is forwarded).
- **The agent of your own shell is not passed on.** The extension host's `SSH_AUTH_SOCK` and every `CREDS_REF_…` variable are
  removed from the environment of the ssh these roads start (`sshProgram.ts:412`, `envWithout`); the roads add only the askpass
  variables of a password connection and, when the extension's agent serves the run, its own `SSH_AUTH_SOCK`. Other ordinary
  variables (`PATH`, `HOME`, …) are inherited as by every program you start. No resolved value is ever in that environment.

### Changed

- **The help says all of this in five languages**: Run with Secrets over SSH and its limits, the agent's run with its condition and
  the one-use sentence, and a warning that an older CredsForDevs does not know *Runs over SSH* (it would run such an entry on its own
  machine, and a save there removes the choice on every machine). The texts that said the secrets run is only for this machine, and
  that an agent's run refuses such an entry, are gone.
- **The README and the *Secret references* help no longer say** that a value reaches only the child process's environment: over SSH it
  reaches the server's login shell on its standard input.

### Not yet over SSH

- **An agent's VPN start** whose launcher or chain step is linked still refuses with one clear sentence, and so does **a linked
  script** (a script cannot carry a link written by this build). They never run on this computer. 1.20.0's *Not yet over SSH*
  section is no longer true of Run with Secrets and `creds_run`.

### Known limits

- **A password connection with a jump host**: the askpass program answers the jump host's password prompt with the connection's
  own password, as on SSH Connect (`todo/PLAN_askpass_answers_the_hop.md`, its own plan).
- **Your own ssh config still applies.** An `IdentityAgent` line in it can still offer your own agent; `-T` and `ForwardAgent=no` are
  requests to ssh, and the extension removes only the variable it can see. A password connection's askpass variables are in the
  local ssh's environment: a `SendEnv` pattern of yours that matches them AND a server's `AcceptEnv` could send the password,
  the limit written down in 1.19.0.
- **On Windows, `ssh` can still use the Windows ssh-agent service's default pipe when `SSH_AUTH_SOCK` is not set**; not checked yet
  (hand check 3 of the plan).
- **Closing the run's terminal stops ssh here, and sends the server no hangup**: the command on the server has no terminal and can
  keep running there until it ends.
- **Observed by hand, not in CI**: how a real server answers a wrong password, an unreachable host and a jump host's helper after a
  close are checks the owner runs (hand check 3 of the plan); the tests prove what is asked of ssh, not what a server does.

### Update every machine

- Unchanged from 1.20.0: an older version of the extension does not know the link and would run such an entry on its own machine.

## [1.20.0] — 2026-11-10 — A Terminal entry can run its command on a saved SSH connection

### Added — Runs over SSH

- **A Terminal entry has a new field, *Runs over SSH*,** in its *Terminal command* section. Pick one of your saved SSH
  connections (the same account, an entry with a valid host, not in the Trash); the default is *— Do not use —*. A link to
  an entry that was deleted shows *(missing entry)* and is kept until you change it.
- **With a connection picked, the green arrow connects over SSH first and runs the command there**, with the
  connection's key or password, host-key pin, jump host and forwards — the same preparation as *SSH Connect*. The command
  is sent as one `ssh -t … -- user@host '<command>'` line, never typed after the connection opened. **The remote shell
  stays open** after the command; a command that fails says its exit code first. Example: `tmux new -A -s {name}`.
- ***Runs on* now means the remote system** for a linked entry (Linux or macOS); the local terminal is chosen as
  *SSH Connect* chooses it. A Windows remote is refused, and the remote login shell must be POSIX-like (sh, bash, zsh, ksh).
- **The trust question shows where the command runs**: it is asked for `ssh [-p] [-J] [-A] [forwards] -- user@host
  '<command>'`, so a host, user, port, jump or forward that changes (for example by sync) asks again.
- **The same works for a VPN's *Start*** (a launcher that uses `{config}` is refused when linked, because the file is
  local), **for *Run All in Folder*** (every linked row is prepared before anything is typed; a row whose connection
  changed while the question was open is not typed; a cancelled PIN or host-key question stops the whole run) **and for a
  *Depends on* chain** (a linked step runs its command and ends; the chain asks first, then connects).
- **A password connection opens its own terminal** each time, beside any open one, and a terminal that holds a password
  is never reused by another run. Close it when the session ends.
- ***Copy Command* and the viewer copy the trust line** of a linked entry, with a note that it uses your own ssh setup.
- **Share with… and Export remove the link**; *Update it* on a shared entry keeps your own link.

### Changed

- **An SSH Connect terminal is titled `Creds SSH: <folder> / <entry>`** instead of `SSH: <user>@<host>`. An entry at the
  root is titled `Creds SSH: <entry>`. The folder is the entry's direct parent, as for the other Creds terminals. Connect a
  second time and the same session comes forward, also after you moved the entry (its tab keeps the old folder until you
  close it). A session is found by the entry, not by its tab: another entry with the same name in the same folder, or the
  same entry in another account, gets its own terminal, and a password connection closes only its own entry's earlier terminal.
- **One-time effect.** An SSH terminal opened before this update keeps its old title, and Connect opens a new one beside it once.

### Not yet over SSH

- **Run with Secrets** and an agent's **`creds_run`** refuse a linked entry with one clear sentence. They never run it on
  this computer.

### Update every machine

- **An older version of this extension does not know the link**: on a machine that still runs it, the entry would run its
  command on that machine, and saving it there removes the link for every device (sync). Update the extension wherever you
  use linked entries.

## [1.19.0] — 2026-11-10 — Security — on Windows, an entry's data can no longer run a local command through SSH Connect, and the consent dialog keeps its place until you answer

### Security — Windows: SSH Connect passes every value through as plain text

- **On a local Windows window, SSH Connect types its `ssh` line into PowerShell, and a password connection's askpass
  script runs in `cmd.exe`.** Some values in that line and in that script come from the entry — and an entry can
  arrive by sync, by *Accept Share* or by the ssh-config import. Before this release, a crafted key path, user name,
  jump host or password could be read by PowerShell or `cmd` as code and run a command on your computer. Every such
  value now reaches `ssh` unchanged: a word that PowerShell could read as code becomes a single-quoted word (PowerShell's
  typographic quotes included), ordinary words keep their form, and the askpass script no longer lets `cmd` parse the
  password. Upgrade if you use SSH Connect on Windows, above all with entries you did not write yourself.
- **Observed on real parsers**: `cmd.exe`, Windows PowerShell 5.1 and PowerShell 7 run the new tests in CI on Windows,
  and a real password login with Windows `ssh.exe` works with a password full of `cmd` special characters.
- **Known limits, documented.** A password connection puts the password in the environment of the terminal SSH
  Connect opens for it (as `CREDS_SSH_PASSWORD`, beside `SSH_ASKPASS` and `SSH_ASKPASS_REQUIRE`), so the askpass program
  can answer `ssh`. Until that terminal is closed, the shell and any program you start in it can read the password:
  close the terminal when the session ends. And if your own ssh config has a `SendEnv` pattern that matches
  `CREDS_SSH_PASSWORD` (for example `SendEnv *` or `SendEnv CREDS_*`) AND the server accepts it with `AcceptEnv`, the
  server can receive it. Neither is set by default.

### Changed — the broker's one consent dialog: the place is the dialog's until you answer it, never a timer's

- **An unanswered dialog keeps the place until you click or dismiss it.** After five minutes the agent is still told `consent_timeout`
  (504) and the call is over, but the dialog stays on screen and the place stays taken (`brokerConsent.ts:204-215`, `ask` and `timedOut`: nothing is
  told to the throttle at the timer). The next alias or MCP call that would ask hears *busy*, where 1.18.0 raised a second modal over the
  first. 1.18.0's "until you click it or five minutes pass" no longer holds: only your click or an Escape gives the place back.
- **The *busy* answer names every holder of the place, the quiet one included** (`aliasThrottle.ts:280`, `BUSY_PLACE`): *Another request holds this
  window's dialog place.*, then a consent dialog that may be standing unanswered, a prompt the request raised after its consent, asked or not (a PIN box, an install offer, a
  trust modal, a VPN question), a dependency step that may still be running in a terminal, or a request that may prompt again and may still be running
  with nothing on screen yet, in the VS Code window that owns the place; answer or finish it there, or wait for the running request to end, then try
  again, and if nothing is on screen there, reloading that window frees the place. It replaces
  *Another request is already waiting for the person to answer. Try again once they have.* and no longer says what the next call will do.
- **The timeout answer says the question is still on your screen** (`brokerProtocol.ts:102-110`, `CONSENT_TIMED_OUT_ON_PLACE` and
  `CONSENT_TIMED_OUT`). On the local alias and MCP doors, and for an agent's `create`, `delete` and folder verbs, it adds that the question keeps this
  window's shared dialog place until you answer it; a local call that carries a token holds no place and hears the shorter sentence. Both replace
  *The human did not allow this grant.* (*…did not allow this.* and *…this deletion.* for `create` and `delete`) on a timeout (`credsAgentServer.ts:664`;
  `brokerMcpDoor.ts:165`; the one chooser is `brokerRequests.ts:39`, `consentRefusal`). A Deny is answered as before.
- **A click on a dialog whose call had already ended is written down, and the notice says only that it changed nothing** (`brokerConsent.ts:249-252` and `:285-291`,
  `lateAnswer` and `ignored`; `brokerCall.ts:206-212` for the questions of an agent's `up`). An Allow or Deny on a dialog whose call timed out, or
  whose client had left, writes one journal line, `"Allow" answered after its call had ended; the answer changed nothing` (it used to read `answered
  after the request had gone — nothing decided`, and only for a client that had left), shows *That request had already ended, so this answer changed
  nothing.*, and decides nothing, as before. It does not say whether the call ran, or whether the next call will ask: neither is known there. An Escape on
  such a dialog gives the place back and says nothing.
- **An Escape on a live dialog is answered as before; a dialog that cannot open is now answered like an Escape** (`brokerConsent.ts:237-243` and
  `:258-267`, `shown` and `apply`). An Escape is refused with 504 `consent_timeout` and the door's own words, nothing is remembered, and the place goes
  back at once, as in 1.18.0: *The human did not allow this grant.* on the alias, MCP use and token doors, *The human did not allow this.* for `create`
  and the folder verbs, *The human did not allow this deletion.* for `delete`; the new timeout sentence is never said for it. A dialog that threw before it
  opened was answered 500 `internal` with the generic *The request failed inside this window…* sentence in 1.18.0, and is now answered as an Escape. A
  dialog whose promise failed after it opened (the window going down under it) was an unhandled error in 1.18.0 that kept the place until the five minutes ran
  out and the call was answered as a timeout; it is now answered as an Escape at once.
- **A quiet local MCP call that may prompt again holds the place while it runs, and is itself refused *busy* while the place is held**
  (`aliasThrottle.ts:365-375`, `admitSilentPlace`; `credsAgentServer.ts:273`, `doorFor`). When an entry's consent setting lets an MCP call through with no
  dialog, the call now takes the one dialog place until it ends if its action may put a prompt of its own on screen next: `terminal`, `up`, `down`,
  `rotate`, and an `exec` on an entry that forwards your SSH agent while the agent is running. Before, no quiet call took a place or heard *busy*, and a
  prompt such a call raised could open over another call's dialog. An asking call that arrives meanwhile hears *busy*; so does a second such quiet call.
  Any other quiet call is unchanged.
- **An agent's `up`: its request ends when its client leaves, and a question left standing keeps the place until you answer it** (`vpnRun.ts:218-231`,
  `untilSettled` and `openVpnConnect`; `dependencyRunHost.ts:373-379`, `askToContinue`; `aliasThrottle.ts:441-449`, `followUpStands`;
  `dependencyRunHost.ts:337-370`, `executed`). The OpenVPN Connect import question and the dependency chain's *Continue* question are now modals when an agent asked for the `up`. A client
  that leaves while one stands ends the request at once: its journal line is written then, not at your click, and nothing more is typed or written for it. The
  question stays on screen and keeps the place until you click it or dismiss it, as before; the alias and MCP doors hear *busy* meanwhile, and a click that lands
  afterwards imports nothing, types nothing and leaves the late-answer line above. A client that leaves while a dependency step is running and no question is up
  ends the request and gives the place back at once; before, the call stayed alive until the step ended, and the place stayed taken for ever when it never did.
  Your own Start and Stop are unchanged: the same toasts, and no request behind them.

### Fixed

- **The help and the README now show how to run tmux over `ssh` from a local window on Windows.** The line is
  `ssh -t <host> tmux new -A -s {name}`, with *Runs on* set to Windows. You replace `<host>`; the extension fills in `{name}`.
  The entry's arrow sees `ssh` end (after a detach or a dropped connection) only in PowerShell 7 (`pwsh`). In Windows
  PowerShell 5.1 and Command Prompt there is no shell integration, so the arrow asks each time. A silent drop can leave `ssh`
  waiting, and the arrow then asks. The help shows this in all five languages. No behaviour changed.

### Changed — terminal titles name the folder

- **A terminal of an entry is titled `Creds: <folder> / <entry>`** instead of `CredsForDevs: <entry>`. The folder is the
  CredsForDevs tree folder that holds the entry (the direct parent only, never the path); an entry at the root, or whose
  folder is gone, is titled `Creds: <entry>`. The Trash folder counts as a folder (`Creds: Trash / x`). This covers the entry's
  green arrow, a VPN launcher entry, a row of *Run All in Folder*, and *Run Script*. A tab or a line break in a folder name is
  written as a visible `\uXXXX`. The entry half is the entry's own name; for *Run Script* it is now the entry's name inside the
  entry, as for the arrow, where it used to be the tree node's name (the two differ only for a share that renamed one of them).
- **Three terminals keep no folder and take the short prefix:** the dependency wait terminal is `Creds: before <owner>`, the
  masked run `Creds run: <name>`, and the built-in VPN `Creds VPN: <name>`. Unchanged: `SSH: <host>`, `env check: …`,
  `Install <tool>`, the output channels, the command titles and the status bar. The folder-run help names the new wait title in
  all five languages.
- **One-time effect.** A terminal opened before this update keeps its old title and is not found again: the arrow opens a
  second terminal once, and *Run All in Folder* does not count the old one as open. The same happens after you rename a folder
  or move an entry to another folder (the title follows the current folder). There is no search for old titles.
- **Two entries that make the same title share one terminal**, as two same-named entries in one folder already did: for example
  a root entry named `x / y` and the entry `y` in a folder `x`.
- **Run All in Folder reads each entry's folder again when it types**, after its dependencies ran, so a folder renamed or an
  entry moved while the question or the dependencies were waiting is found under its current title, and no second terminal
  opens beside one the arrow opened meanwhile. Under *Run*, a terminal the question listed that is still open counts as open:
  its entry is left alone and reported so, never as "closed while the question was open".

## [1.18.0] — 2026-11-08 — Security — an agent's SQL cannot reach the database client, and the consent dialog says what an Allow covers

### Changed — an agent cannot export a secret into another computer's terminals

- **`creds env <token>` and the MCP door's `exportEnv` (an agent's export) are refused in a Remote-SSH or container
  window**, with one stable sentence and the code `denied`, before any prompt: the value would land in the terminals
  of another computer. Where you have stored a command for the job, an agent can run that instead; it then gets only
  the output. A local or WSL window is unchanged. `creds env <name>` never reached the refusal and does not now: no
  window serves that road (the CLI posts a route the broker does not register, and reports that no window has the name
  enabled), in any window, as before.
- **Saving an entry with an environment binding in such a window now warns** that the new terminals of the window
  run on another computer, where any process running under your login can read the value; that the value stays
  until you remove the binding through Edit in this window; and that deleting the entry does not remove it. The
  value is still written.
- **The CLI help article says that only `creds env <token>` is refused there** (and that `creds env <name>` is served
  by no window) and points to `run` and `script` instead, in all five languages. It does not describe the save warning.

### Changed — the broker's one consent dialog: who holds its place, and for how long

- **The place one dialog takes is the dialog's, given back when it closes** (`brokerConsent.ts`, `shown`), not when the call that raised it
  ends: a client that hangs up during its dialog leaves the modal on screen and the place taken until you click it or five minutes pass.
  Before, the place went back at the call's end and the next call could open a second modal over the first. A local call that carries a
  token is not admitted at all (`credsAgentServer.ts` runs it without `admit`), so it takes no place, and its dialog closing frees nothing of
  another call's place (`doorOfDialog`).
- **A prompt is counted when it is shown, not when the call is admitted** (`aliasThrottle.ts`, `prompted`), on the alias and MCP doors: a
  call refused before any dialog no longer spends one of the five prompts a minute.
- **A new ceiling: a caller without a token may ask at most 60 times a minute** on the alias and MCP doors, calls refused for their
  content included (`ASKING_CEILING`), with its own sentence and one journal line per minute. What is refused before the call is
  admitted is not counted (an unknown alias, a missing field, a call made while a dialog is standing), and neither is a call that carries a
  token, which is not admitted at all.
- **A long `query`, `run` or `exec` no longer makes every other asking alias and MCP call hear *busy*.** Before, every alias and MCP call that
  could prompt kept the one place until the call ended, an `exec` for its whole run included. Now a call keeps it past your Allow only if it
  may show a prompt of its own next: a local `create` (the folder's PIN box), `terminal`, `up` and `down` (the install offer when no VPN
  client is on the PATH), `rotate` (the PIN and copy prompts), and an `exec` on an entry that forwards your SSH agent, if the agent is
  running when you click Allow (its signing prompt), all keep it until that call ends, as before; `query`, `run` and any other `exec` (an entry that does not forward, or an agent that is not running at that moment) give it back when the
  dialog closes. A local call that carries a token keeps nothing: it is not admitted at all (`credsAgentServer.ts` runs it without `admit`).
- **A failure inside a request handler answers 500** with its own sentence instead of leaving the request unanswered until the client
  gives up. The agent journal records that it failed and where, with the kind of error but never its message: one line with the error's class, a
  system error name such as `ENOENT` when it has one, the route or `other`, and whether the answer had already started. It carries no
  message, so nothing a request put into the error reaches the journal.
- The grant registry reclaims in tiers (denied calls, calls that ran, Allows not yet used, then calls whose dialog is open or whose client
  left), and a call refused before anybody was asked leaves no grant behind. The exception is a call a policy had already allowed: if it is
  refused before it is reserved, it still leaves an allowed grant with no use, which the tiers now reclaim before a call whose dialog is open.
- **An agent's `up` or `down` no longer postpones auto-lock** (`vpnRun.ts`, `notePersonsAct`): an agent's call is not a person's act. Your own
  Start or Stop, an Allow or Deny click, and the other commands that already counted still count as you being at the keyboard.
- **A request target the server cannot parse, such as `GET //`, is answered `not_found`** with no journal line, instead of leaving the request
  unanswered (`requestUrl`).
- **A stored key file that cannot be removed after an SSH `exec`** (a lock on Windows) no longer replaces the finished result with an error or
  keeps one of the eight exec slots; the failure goes to the agent journal, and if the journal cannot take the line either, the result still
  stands (`removeKeyFile`).
- **A keychain read that throws during an SSH `exec`** no longer keeps one of the eight exec slots (`sshUseActions.ts`, `prepareAuth`); the
  call is answered 500 with the generic sentence and the reason goes to the agent journal.
- **Unchanged, said here so nobody reads it as new:** a dialog nobody answers still times out after five minutes, still answers the caller
  *The human did not allow this grant.*, and still gives the place back, so the next call raises a dialog while the old one may be on
  screen. A later release changes this.

### Fixed — security — an agent's SQL can no longer reach the database client's own commands

- **A stored mysql password could be sent to a host the agent named.** The `query` action's gate (`refuseQuery`) let
  mysql's `connect <db> <host>` through, and the client then connected to that host on the entry's port. Measured against a fake
  server on loopback: mysql 8.4.11 sent `MYSQL_PWD` in plaintext when the server asked for it; mariadb 11.8.6 also went to
  that host, with an empty password. Every release since 0.56.1, `extension-v1.17.0` included, carries it; update to the release that follows.
  The gate now refuses ten mysql client words (`system`, `edit`, `pager`, `nopager`, `source`, `tee`, `notee`,
  `ssl_session_data_print`, `connect`, `delimiter`) at the start of any fragment, where a fragment ends at a `;`, any
  line break (a bare CR included) or the end of a `/* */` comment, so a word hidden behind a comment that holds a `;` or a
  newline, or followed directly by a comment, is found. `ssl_session_data_print` (an underscore) was invisible to the old
  word match. Multi-line SQL with `status`, `print`, `warnings` and the like alone on a line still runs.
  A refused word that is really a name in SQL (a column called `connect`, an alias `ed`) is refused only first on a line,
  after a `;` or after a comment; the refusal now says so and to keep it on the same line as the SQL before it. A
  database type the gate has no rule for is refused rather than allowed.
- **sqlcmd's `ed` and a bare CR.** A line that is `ed` (opens the editor, which inherits `SQLCMDPASSWORD`) is refused,
  and a bare CR, or the end of a block comment, now starts a new line for the `:` and `!!` rules, and for postgres's
  backslash rule, as for mysql.
- **The same checks run a second time on the text's NFKC form**, so a fullwidth `ｓｙｓｔｅｍ`, `＼` or `：` is refused as
  what it folds to. No other character is refused as such: fullwidth text and `，（）` inside a string still pass. The
  exception is mysql's `＼`: it folds to a backslash, which mysql's rule refuses anywhere, so it is refused inside a string
  too.
- **The launches pin what a `my.cnf` could otherwise change.** psql's `-c` string now begins with one space, which ends
  psql's rule that a string starting with a backslash is a meta-command. mysql runs with `--skip-named-commands`,
  `--delimiter=;` and `--local-infile=0`, after the connection flags and before `-e`: long-form commands only at a
  statement start, the split the gate assumes, and no answer to a `LOAD DATA LOCAL INFILE` request (mariadb 11.8.6 sent
  a file with no option at all). **Changed behaviour:** a query that relied on `LOAD DATA LOCAL INFILE` from the laptop
  no longer works. Known residue: Oracle's client still honours `load-data-local-dir` from an option file under
  `--local-infile=0`; `--no-defaults` would close it but would drop the person's TLS and socket settings.

### Fixed — security — the consent dialog no longer claims an Allow covers more than it does

- **The dialog said *Allowing covers every later call on this token* on every door, and that is true on one.** On the
  token route one Allow does cover every later call. On the alias route and the MCP routes each call is its own grant,
  so an Allow covers that call only. The dialog now says *Allowing covers this call only, not any later one* there.
  Under *Ask once every 12 hours* an Allow can also quiet later MCP use calls on this machine, and the dialog now says
  so in words that match the code: *For up to 12 hours on this machine, later MCP calls from any agent to* the verbs
  of the entry *may also skip asking because of this Allow — only while this entry is set to "Ask once every 12 hours"
  and its agent switches are as they are now. Deleting still asks.* Read it plainly: the window belongs to the entry,
  not to the action, so one Allow on *run a command* also quiets *change the stored secret of* and the export for the
  window, from any MCP client that reaches a broker on this machine; that is why the sentence lists every verb. A policy or
  switch change suspends the window and changing it back resumes it, so the sentence says *only while*. The alias route
  and the token route are not quieted by it. The hours in the sentence come from the window's own constant. The token
  door's sentence is as it was, word for word.
- **One thing an Allow does changed.** An Allow on a dialog that said *this call only* no longer writes the twelve-hour
  stamp, even when the entry's policy turned to *Ask once every 12 hours* while the dialog was open (a sync, or another
  window of the same profile): the stamp is now written only after a dialog that announced the window. The grants, the
  way a stamp is read, and the policies are as they were. A lookup built without a stamp store now says *this call
  only*, as it should. Every release since the alias route (0.61.0) and the MCP door (0.69.0) carries the old sentence;
  update to the release that follows.

## [1.17.0] — 2026-11-05 — One arrow brings back a whole Terminal folder, and the green arrow no longer types into a busy terminal

### Added — one arrow brings back a whole Terminal folder, and `{name}` in a command

- **A folder of type *Terminal command* has a green arrow, *Run All in Folder*, beside its `+` and in its menu.** One
  click types the line of each entry directly in the folder, each into a new terminal of its own; subfolders are not run.
  It always asks first, in a question that lists every line in order, marks with `(new)` a line not approved before on this
  machine, and names each entry that will not run and why. **Run** leaves alone an entry whose terminal is already open;
  **Close Open Terminals and Run**, offered when any is open, closes those terminals and types their lines too. The lines
  do not wait for each other: something that has to finish first goes outside the folder, under *Depends on*. At most 32
  lines and a 4000-character question, because it has to show every line; an entry whose name holds a control character
  is not run.
- **`{name}` in a terminal command is the entry's own name,** so `tmux attach -t {name}` needs the name once and follows
  a rename. The line with the name filled in is the one shown, approved, remembered and typed, so a rename asks again,
  and an entry that already held a literal `{name}` is asked about once. Only a name of letters, digits and `. _ -`,
  starting with a letter, a digit or `_`, can stand in for it; any other name, one with a space included, is refused on
  every road rather than quoted, so that no name arriving by sync or share can become shell syntax. To keep a literal
  `{name}` in bash, outside double quotes, write `{na''me}`. An older extension types `{name}` as it stands.

### Changed — the green arrow no longer types into a terminal that may be busy

- **The green arrow and a VPN's *Started by* line type into an entry's open terminal only when the extension itself typed
  a line there and saw that command finish.** A line typed into a running `tmux attach` reached the program inside as a
  message. Otherwise the terminal is shown and you are asked, *Type It Anyway*; a start an agent asked for is refused
  instead. **This asks more often than before, deliberately:** without shell integration (cmd, or the setting off) every
  click on an open terminal asks, and after a window reload it asks until a line let through with *Type It Anyway* has been
  seen to start and end. With shell integration, repeating a command in a terminal the extension typed into, once that
  command has been seen to finish, types silently as it always did.

## [1.16.0] — 2026-10-22 — Allow longer…: SSH logins sign without asking for 1, 4, 8 or 12 hours

### Added — longer SSH windows for logins (#197)

- **A login prompt offers *Allow longer…*: 1, 4, 8 or 12 hours of SSH logins with that key without asking** — `git push`
  and `git fetch` over SSH included. A Git signature, or anything else, still asks. It is offered only while the vault is
  unlocked and idle auto-lock is on, and every lock in this VS Code window ends the window — so with the default
  60-minute auto-lock a long window usually ends after an hour unless you keep using the vault. The key's row says
  *logins without asking until 18:40*. An RSA login that asks for the old SHA-1 signature is never covered by a long
  window (its prompt says so; *Allow for 10 minutes* still covers it). Setting idle auto-lock to 0 ends every login
  window that is open and tells you once; an auto-lock that is overdue (the idle timer has not ticked yet) leaves no
  long window honoured and the prompt offers none; the list says each end time is "from your pick" — the window
  starts when you choose. The prompt now says that any process running as you that reaches the agent signs without asking
  while a window is open, and what ends it.

### Changed — idle auto-lock is a machine-wide setting, and the texts say what the prompt offers (#197)

- **`credSshManager.autoLockMinutes` is now machine-wide (User settings only):** a workspace or folder value (a
  repository's `.vscode/settings.json`) is no longer applied. It is what bounds a long login window, so a repository
  must not be able to raise it.
- **An SSH login whose algorithm does not fit the key is no longer treated as a login.** A request that names an
  algorithm the signing key cannot produce is not a login, so a long window never covers it.
- **Escape on the length list refuses the signature** (and counts as you being there); picking a length the list never
  offered is refused the same way.
- **A lock while the length list is open allows that one signature, with a message** — it opens no window.
- **Everything that describes the signing prompt now says it offers four answers** — *Allow once*, *Allow for 10
  minutes*, *Allow longer…* (SSH logins only: 1, 4, 8 or 12 hours) and *Deny* — **and that a lock in this VS Code window
  ends every window.** The help (the SSH agent, WSL relay and locking articles, in all five languages), the README, the
  walkthrough, the descriptions of `wslAgentRelay` and `autoLockMinutes`, the *WSL agent relay on* row and the notices
  shown at startup and after *Add to SSH Agent* no longer say "once, or for 10 minutes". The locking article and the
  `autoLockMinutes` description say a lock ends both kinds of window, that with auto-lock off no window longer than 10
  minutes is offered, and that the setting is machine-wide.

### Security — a program that asks and disconnects in a loop cannot grow the signing queue (#197)

- **A program that repeatedly asks for a signature and disconnects while a signing prompt is open can no longer make
  the agent hold an unbounded queue.** Each request that left the line still held a place in the key's queue until the
  open prompt was answered, so a loop of "ask, hang up" grew that queue for as long as the prompt stayed up (up to 5
  minutes). A key now holds at most 32 waiting requests, counting the ones that already left; the next is refused at
  once, as when four requests are already waiting. A real request after the prompt is answered is shown at once.

## [1.15.1] — 2026-10-22 — Security — a repository's settings cannot run a program in WSL or loosen an agent grant

### Security

- **A repository's workspace settings could switch the WSL relay on and name a program to run in WSL, and could
  loosen an AI agent's grant bounds.** A trusted repository's `.vscode/settings.json` could turn
  `wslAgentRelay` on and point `wslRelayCommand` at a program inside that repository, which the relay then ran
  inside WSL as you whenever a key was loaded; and it could raise or switch off `agentGrantIdleMinutes` and
  `agentGrantMaxCalls`, the bounds on how long and how often an agent's token works. These five settings are
  now machine-wide and are ignored in workspace and folder settings.

### Changed

- **`wslAgentRelay`, `wslRelayCommand`, `wslRelayDistros`, `agentGrantIdleMinutes` and `agentGrantMaxCalls` apply
  only from User settings.** A value set in `.vscode/settings.json` or in folder settings no longer applies;
  set it in User settings. *Set Up the WSL Agent Relay* already writes there, so a normal setup is unaffected.

## [1.15.0] — 2026-10-21 — A lock ends every SSH window, the row shows it, and one signing prompt per key

### Added — the row shows an open window, Ask for Every Use Again, and one signing prompt per key

- **A key whose window is open says so on its row** — *signs without asking until 12:10* — and the row stops saying it
  the moment the window ends (at most five minutes late after the clock changes) — an expiry, a lock, the button
  below, an unload. The time is when the window is over, rounded up to the minute, on whichever of the two clocks ends
  it first; it is not part of what the tree filter matches.
- **Ask for Every Use Again** on that row — a button beside the name, and an entry in the row's context menu — ends the
  window. The key stays loaded and the next signature asks. If a signing prompt for that key is on screen when you
  use it, answering *Allow for 10 minutes* allows that one signature and opens no window. The signing prompt now says
  what ends a window: locking the vault, and this button.
- **One signing prompt per key at a time.** A second request for a key whose prompt is on screen waits for it
  (instead of opening a second modal beside it); at most three wait, and a fifth is refused at once. A request whose
  program has gone (the `ssh` was killed, the terminal closed) leaves the queue and is never shown. A request that waited
  is told how long it has left — rounded down, and in seconds under two minutes (*45 seconds*, never a *1 minute* that is
  really thirty seconds) — and one left with under fifteen seconds is refused rather than shown a prompt it cannot
  answer, unless a window an earlier prompt opened already covers it, in which case it signs without asking. While an earlier prompt for a key is still on screen after its request was
  refused (VS Code cannot close a modal), a new request for that key is refused and you are told — *answer or close it*; a click on a prompt that
  had already been refused signs nothing and says so. An answer given across a lock or *Ask for Every Use Again* allows
  that one signature, opens no window and says so in a message. A request that has to wait is written in the agent log
  (*waiting behind the signing prompt already open for this key*), one line each.
- **A program that floods the agent is cut off.** OpenSSH asks one thing at a time; a local program that leaves one
  signing prompt open and keeps sending requests behind it is not served without limit. A connection may have at most
  32 requests waiting for their answers, and the next one closes it (the agent log says *refused a pipelined backlog
  and closed the connection*, and the prompt it was waiting on is abandoned). The agent also stops reading a connection
  whose client stops reading its answers.

### Changed — a lock ends every window

- **Locking the vaults ends every SSH signing window.** By hand (*Lock Vaults*), by the idle timer or by a corporate
  deactivation: whichever road reaches the lock, a window opened with *Allow for 10 minutes* ends with it. The key stays
  loaded and the next signature asks again. A prompt that is still on screen when the vault locks may still be answered —
  *Allow once* allows that one signature, and *Allow for 10 minutes* answered after the lock allows it once and opens no
  window.
- **Remove from SSH Agent on a connection whose key entry is gone now warns** — *"name" points at a key entry that is no
  longer in the vault* — instead of doing nothing.

## [1.14.2] — 2026-10-21 — The signing prompt names a current OpenSSH login, and a removed key never signs

### Fixed — a login to a current OpenSSH server is named, with the server's host key

- **The signing prompt names a login to an OpenSSH 8.9+ server.** Since 8.9 the client asks the agent to sign the
  host-bound form of the login request (`publickey-hostbound-v00@openssh.com`), and this agent knew only the plain
  one, so every such login asked *"…to sign a signature whose purpose this build does not recognise?"*. The prompt
  now reads *an SSH login as "git" (ssh-connection)?* and, on a line of its own, *This login is for the server whose
  host key is ED25519 SHA256:…*. The host key is what the client signed over, and OpenSSH's sshd checks it against its
  own host key — so only the server that holds that key accepts this signature. The agent does not check the server
  itself; the line tells the person which server the login is for.
- **Whatever somebody else wrote is shown in the prompt as text, never trusted.** That is the user name (it comes
  from whoever asked for the signature — a forwarded agent serves a remote `ssh`), the name of the key (an import or a
  share sets it) and the namespace of a Git or file signature. Control and format characters (newlines, right-to-left
  and zero-width marks) become `?`, a quote or backslash is escaped, and the text is cut at 64 characters with `…`;
  in the log the user name appears JSON-quoted, with control and format characters replaced by `?` like any log line. The host-key line is written by this build alone, so none of these can
  imitate it: a key named with a line break and a fake *This login is for the server…* line adds no line to the prompt.
  Only the service `ssh-connection` is a login, and the session id must be the size of a key-exchange hash (20, 32, 48
  or 64 bytes).
- **A certificate login is reported as unrecognised.** A login with an OpenSSH certificate names the certificate, and
  this agent signs with plain keys; the request is not described as a login of the plain key.
- **Only a complete login request is called a login.** The request is read whole: every field, the key it names must
  be the key being signed with, and nothing may follow the last field. A request that only *starts* like a login, names
  another key, or is the "would this key be accepted" probe (no signature flag) is described as unrecognised, which is
  the honest sentence for something this build cannot name.

### Fixed — a removed or replaced key never signs

- **A key removed while its prompt was open no longer signs.** The signing prompt can stay on screen for minutes (VS Code
  cannot close a modal), and *Allow* on it used to sign with the key even after the person had removed it from the agent
  or loaded it again. The agent now checks, after the answer, that the key it was asked about is still the one it serves
  — by object, so a key re-loaded with identical bytes is refused too — and a key object that was removed, replaced or
  disposed refuses to sign whoever holds it. The refusal is written in the agent's log, and it says *removed or
  replaced*. The log gives the reason (for example *the key is not loaded*) and the agent then writes its own *REFUSED*
  line.
- **The agent's log has one line per entry, and stops with the window.** A key's name is free text (an import or a
  share sets it), so a name with a line break could write a second line that looked like the agent's own
  `SIGNED with …` record. Control characters and line breaks in a log entry now become `?`. After the window closes the
  log writes nothing: a prompt answered, failed or timed out after that no longer writes into a closed channel.
- **A limit, stated.** A removed, replaced or disposed key cannot sign any more and its object lets go of the parsed
  key. The parsed key and the key text read from the vault stay in memory until the garbage collector runs: a Node key
  object cannot be zeroed and a JS string cannot be overwritten. This is weaker than the vault's own lock, which wipes a
  buffer the extension owns.

### Fixed — a window belongs to one generation of one key

- **Re-loading a key starts it with no window.** "Allow for 10 minutes" is remembered for the key the person answered
  about. A key that was loaded again under the same entry (a second *Add to SSH Agent* on a key that is already
  loaded, or the load of marked keys at startup) used to keep the old window and sign without asking. Every load is now
  a new generation of the key, and a window covers only the generation it was granted to.
- **An answer given across an unload or a re-load opens no window.** The signing prompt can stay on screen for minutes
  (VS Code cannot close a modal). If the key was removed, or loaded again, while it was open, *Allow for 10 minutes* on it
  used to start a window that then covered the key loaded next. The answer is now refused and no window opens; the
  agent's log says *answered after the key was removed or replaced — no window was opened*.
- **A request for a key that is not loaded is refused without a prompt.** This is a defensive check, not a fix: the
  socket offers only loaded keys, so a client cannot reach it today.
- **Every silent signature names its window in the agent's log**: *allowed without asking: 10-minute window of "name"
  until <time> (granted <time>) for <what>*.
- **A window needs two clocks to agree.** It ends when the wall clock says so, and also when a monotonic clock — one
  that a clock setting cannot move — says the ten minutes are over. Setting the system clock back after the click no
  longer stretches a window. A wall clock set back below the time of the click makes the window cover nothing until
  the clock passes that time again: the agent asks again, which is the safe direction.
- **A vault lock does not end an open 10-minute window.**

### Changed — the help and the menus say what the signing prompt really offers

- **Nothing says "every use asks" any more.** The prompt offers *Allow once*, *Allow for 10 minutes* (every use of that
  key for ten minutes — long enough for a push that signs and authenticates in one go) and *Deny*; the help, the menu and
  the READMEs said a dialog opens for every single signature, which has been false since the ten-minute window shipped.
- **The help names all three answers, in all five languages.** The article is now *The SSH agent that asks: once, or for
  10 minutes* (it was *…asks every time*), and it says what a login prompt shows: the login and, for a current OpenSSH
  server, the server's host key on a line of its own. The WSL relay article says that while a 10-minute window is open any
  process in WSL signs with that key without asking.
- **The command is plain *Add to SSH Agent***, not *(confirm every use)* and not *(asks before signing)* — a title
  that promises a question is false while a window is open. The same fix is in the setting *wslAgentRelay*, the
  key-served notices, the *Agent doors* row for WSL, the walkthrough and both READMEs.
- **Not changed, because it is still true:** the CLI door row says it asks every time — a CLI call gets a fresh grant
  for each call. The `creds` command-line help is unchanged in this release.
- **A guard.** A test reads the signing prompt's buttons from the code and fails when a help article does not name one of
  them; a second one fails when any of the replaced sentences is still in any help language, the README, the manifest or the
  code that shows the prompt.

## [1.14.1] — 2026-10-12 — A crashed window no longer slows every refusal

### Fixed — a crashed window no longer slows every refusal

- **A window that starts tidies the announcements of windows that crashed.** Every window writes a small
  `endpoints/window-<pid>.json` so `creds` and `creds-mcp` can find it, and removes it when it closes normally — but
  a window that crashed or was killed left its file behind, and nothing ever removed one: 35 had piled up on the
  machine that reported this. A window now removes, when it starts, the files whose process is provably gone — never
  its own, and never one whose process still exists (a process it may not signal counts as alive).
- **The other half is in the terminal binaries** (`creds` and `creds-mcp`, released with this): they no longer dial
  a window whose process is gone, and a closed port is refused at once instead of after Windows' two-second retry.
  Measured with a key no window holds and the 35 files: `creds config -` answered in 68 s before, under half a second
  after — on Windows and through WSL alike, where a tool reading its keys under a timeout had stopped getting any.

## [1.14.0] — 2026-10-11 — A request whose client is gone authorises nothing, and a stale WSL MCP install says so

### Added — a stale WSL MCP install says so

- **Install… → *Check the WSL MCP install*** (Windows; also in the command palette) asks the MCP server this
  extension last set up in a running WSL distribution for its version — the Linux half and the Windows half it
  starts — and says when either is older than this window's `creds-mcp`, naming both versions and both paths,
  with **Update** (the install again, its config block on your clipboard), **Later** and **Not for this
  version**. It also runs after every install into WSL and, at most once a day per distribution, when the window
  starts — only for distributions that are already running; it never starts one.
- It checks the paths of the config block it copied, never your client's config, which it does not read. A
  config written by hand is reported as *not recorded*, and Update — then paste and restart the client — is the
  remedy. It needs `creds-mcp` 0.10.0 or later on Windows, the first release that answers `--version`.

### Fixed — the *Read this from code* snippets and the CLI row

- **The PowerShell snippet keeps a config's lines.** Its file write used `Set-Content -NoNewline` on the lines
  PowerShell had captured, which concatenates them with nothing in between: a multi-line config landed on disk
  as one line with every newline gone — harmless for plain JSON, destructive for a config with `//` comments or
  any format where a line break matters. The lines are written as lines now; a real `pwsh` runs the snippet in
  the tests.
- **The C++ snippet has a Windows branch.** It was POSIX only (`setenv`, `popen`) and left Windows to a comment;
  `#ifdef _WIN32` now uses `_putenv_s`, `_popen` and `_pclose`, and takes the key back out of the environment
  right after the launch exactly as the POSIX branch does. Where a compiler exists, the tests compile and run
  the snippet against a fake `creds`.
- **The *CLI access* row of a config entry shows `creds config -`.** It used to show `creds config <alias>`, a
  line that never worked — `creds config` has no alias route: the key goes on stdin (`-`) or in
  `CREDSFORDEVS_KEY`, and since cli 0.3.1 any argument is refused. The row, its copy button and the *Enable in
  CLI* message now show the stdin form every snippet uses; the row is shown once however many names the entry
  has, and *Enable in CLI* says what a config's name is for — it lists the config in `creds ls`, it does not
  read it.

### Fixed — an agent request whose client is gone can no longer be allowed

- **A consent dialog answered after the agent had gone allows nothing and runs nothing.** When an agent's
  request ended while its *Allow / Deny* dialog was open — the agent's session closed, its tool call
  cancelled, its process killed — a later click on **Allow** used to allow the grant and run the action
  anyway, for a request nobody was waiting for. Now the request is dropped the moment its connection closes:
  the dialog stays on screen (VS Code cannot close it from code) but answering it decides nothing, and the
  *Agent Access* journal says `ABANDONED` for the request and `ignored` for the late answer. Two calls on one
  token that share a dialog are still answered for the one that stayed.
- **Every later step checks too**: nothing is remembered, no use of the grant is spent, the action never
  starts once the client has gone — and an action already running (an SSH command, a script, a query) is
  cancelled with it. A rotation already running is left to finish, so its new password is never lost.
- **The folder PIN box of an agent's create closes when the agent leaves**, instead of taking a PIN — and
  counting wrong ones — for nobody.
- **An agent's VPN start stops the moment the agent leaves.** `creds_vpn_up` / `creds_vpn_down` wait before they
  type anything — the steps the VPN runs first, the config read and its PIN, a launcher's *Run* question, OpenVPN
  Connect's import question, an install offer. If the agent had gone by then, answering any of those used to
  write the VPN config to a file, run the installers, type the launcher or start the tunnel anyway. Now nothing
  more is written or typed for it, and the journal says `ABANDONED`. A command already typed, and a tunnel
  already up, are not taken back. Your own **Start** and **Stop** are unchanged.
- **An SSH terminal an agent asked for, and its offer to install `ssh`, follow the same rule**: a late
  **Install** installs nothing for an agent that has gone, and a terminal refused because the agent left is
  journalled `ABANDONED`, not as an internal failure.
- **An agent's SSH terminal asks you nothing once the agent has gone.** Its credential lookup (the entry's PIN box),
  the host-key question, a *"this window cannot connect"* refusal and its *Set Up the Relay* / *Add Key to Agent*
  button all sit before the terminal opens. If the agent had left by then, answering any of them used to go on
  anyway: *Trust and connect* wrote the host key onto the entry, the button ran its remedy and asked the PIN and the
  host key a second time. Now an agent that has gone is asked nothing more, nothing is written, and a *Trust and
  connect* or a button pressed after it left does nothing — the next live connection asks again. Your own
  **Connect** is unchanged.
- **The journal names a step that already ran.** When a VPN start was abandoned after one of its *run first* steps
  had been typed into the terminal, the journal said *it was not launched* — true of the VPN, not of the step. It
  now says *the client left after a dependency step had been typed*; that step is the shell's and is not taken back.

## [1.13.1] — 2026-10-10 — A config key never travels on a command line

### Security — a config key never travels on a command line

- **Twenty of the twenty-two *Read this from code* snippets now hand the key to `creds config -` on stdin** and close
  it, instead of passing it as an argument. A command line is readable by every user inside WSL and
  by every process of the same user on Windows, and a config key lives for a year. C++ and Elixir,
  whose standard libraries cannot write to a child's stdin, put it in the child's
  `CREDSFORDEVS_KEY` and run `creds config` with no argument — each says so in place.
- **Needs `creds` CLI 0.3.1 or later**, which reads the key from stdin or `CREDSFORDEVS_KEY` and
  refuses it as an argument. Update the CLI first (*Install `creds` (terminal CLI)…*), then paste
  the new snippet.
- **Rotate a key that was ever passed as an argument** — by an earlier snippet, a script, or a
  long-running process: anything that could list processes while it ran may have seen it. *Revoke
  Code Access…*, then *Enable Code Access…* mints a new one.
- The code panel, the mint dialog and the config help topic say how the key reaches `creds`; the
  mint dialog no longer names `AddCredsForDevs()`, a package that was never built.

## [1.13.0] — 2026-10-03 — A folder that asks for a PIN asks it on arrival, and a waiting rotated value is stored and said at every door

### Changed — a folder that asks for a PIN asks it too when something arrives in it

- **Accepting a folder share into, or importing into, a folder whose entries are protected asks its PIN
  and seals before writing** — the same question as adding an entry there yourself, asked once per folder
  for a whole batch (several shares, a file of many entries, a CredsForDevs export), and every value is
  sealed under that PIN before it is first written, the entry marked as protected. Declined, nothing of it
  is written — no value, no entry, no folder: a share stays in *Shared with me*, and an import names the
  entries it skipped. Until now an accepted share and an import wrote their entries in the clear into such a
  folder, with no question and nothing said.
- **A share its sender protected asks one PIN, not two, in such a folder.** The folder's PIN protects it,
  and the recipient is no longer also asked to choose a PIN of their own for it. In a folder that asks
  nothing, the recipient still chooses their own. For a share that updates an entry you already have, that
  question now comes after *Update it* — never for a share you dismiss.
- **Updating an entry from a share honours the folder too.** *Update it* on an unprotected entry at the top
  of your tree, from a share that places it in a folder whose entries are protected, asks that folder's PIN
  and seals what arrives; declined, nothing changes. *Update it* on an entry you already protected with a
  PIN seals the new values under that PIN — you are no longer asked to choose a second one. A declined
  update leaves no empty folders behind.
- **An export file that recreates a folder which asks for a PIN asks it.** Importing a CredsForDevs export
  of such a folder asks for its first PIN once and seals every entry that lands in it; declined, neither the
  folder nor its entries are written.
- **One question per folder, even for a folder the same accept created**, and an accept whose PIN question
  fails still says how many shares are left pending.

### Fixed

- **A dismissed update no longer says *Accepted*.** Dismissing *Update it / Keep both* left the share in
  *Shared with me* and then announced it as accepted; *Accept All…* counted it as imported. It is now
  reported as still pending.

### Fixed — a rotated value waiting beside an entry WITHOUT a PIN is used, and you are told (2026-10-03)

- **A click on an entry whose rotated password was waiting used the old one.** A rotation that could not
  store its new value keeps it beside the entry — and that happens to an entry with no PIN too, when the
  store failed for another reason (a keychain error) or after the PIN was removed in another window or by a
  sync. Until the background sweep stored it (up to a minute), **Copy Password**, **Connect SSH** and every
  other click handed out the password the far side no longer accepts. Now a click on such an entry stores the
  waiting value first, says *"The new password of "X" from … is now stored."*, and uses it; if the stored value
  changed after the rotation, it asks which one the far side accepts. No PIN is asked, and a click on any
  other entry costs what it did.
- **An agent's use did the same.** `creds_query`, `creds_exec`, an environment binding, `creds_export_env`
  and a `creds://` reference now store a value waiting beside an unprotected entry first — exactly the store
  the rotation would have made — use the new one, and tell you so (a notification, never a dialog: the
  agent's call does not wait for you). A value whose stored counterpart changed after the rotation is never
  decided automatically: the agent uses what is stored, and your next click asks.
- **The background sweep, and the store right after a sync, put a waiting value in without telling you.**
  Both now say so, once per value, in the same words as every other place that stores one.
- **Sharing an entry stored its waiting value without telling you, and never asked about a conflict.** Sharing
  an entry whose rotated value was waiting — protected or not, on its own or inside a shared folder — now says
  *"The new password of "X" from … is now stored"* like every other place, and if the stored value changed after
  the rotation it asks which one the far side accepts before anything is sent: the share carries your choice.
- **The help says all of it in every language**, and a test now fails if a translation drops it.
- **The waiting modal and the row named a PIN on an entry without one.** After a keychain failure the modal
  said the entry "was protected with a PIN" and the row's tooltip said to enter its PIN. Both now say what
  happened and when the value goes in; the modal's button is **Store it now**, which asks for nothing on an
  entry without a PIN.

## [1.12.1] — 2026-10-02 — A protected entry is never written in the clear, and a rotation a PIN refused waits for that PIN

### Fixed — an agent's rotation could hand it the new secret (2026-10-01)

- **A rotation whose statement printed what it was given showed the agent the new password.** The broker
  masks a call's output with the entry's stored values — but a rotation into an entry that was being
  protected with a PIN stored the new value sealed (unreadable to the masker, by design) or not at all, so
  the masker held only the OLD password, and a statement composed to echo its input returned the new one
  in the clear. The same happened when such a statement failed after printing. The rotation now masks its
  own answer with the value it generated, whatever happened to it.

### Changed — a rotation refused by a PIN keeps the new value until the PIN is entered (2026-10-01)

- **Nothing to answer, nothing to lose.** When an entry is protected with a PIN while an agent's rotation
  runs, the far side already has the new password and nothing automatic may write into the entry. Until now
  the window asked you, then and there, to store it under the PIN — and if you were away or dismissed it,
  the last resort was the clipboard. Now the new value is kept on this machine, outside the entry, the
  moment the store is refused; the agent is answered at once (`stored: "quarantined"`) and told not to
  retry; and the next time you open the entry and enter its PIN, it is stored, sealed. The tree row says
  *rotated password waiting* until then. Removing the PIN, or the entry's protection removed elsewhere,
  stores it plain. If the stored value changed after the rotation, you are asked which one the far side
  accepts. Deleting the entry permanently — **Delete Permanently**, **Empty Trash** or **Burn Now…** — says
  it would lose that only copy. Until it is stored the value
  has the protection an unprotected entry's password has (the OS keychain) and it never leaves this
  machine — not in a sync, a backup, an export or a share.
- **The clipboard says what a clipboard history does.** Offered only when even keeping the value failed,
  and only after a click, the copy now says plainly that a clipboard history (Windows' Win+V, a clipboard
  manager, a remote-desktop clipboard) keeps its own copy, which the automatic clear does not empty.
- **An agent can no longer rotate a one-use entry.** An agent's call deletes a one-use entry right after
  its answer — and a rotation would have changed the password on the far side and then lost the new one
  with the entry. The rotation is now refused before anything runs, and the agent is told to have "one use"
  taken off the entry first. Only an entry that becomes one-use while a rotation is already running is
  handed to you, then and there, before the agent is answered — as a copy, and only a copy, with the
  clipboard-history warning: storing it in an entry that burns with the answer would lose it, and the
  message says so. The agent hears `stored: false`.
- **What waits beside an entry gives away nothing about what it replaced.** The record kept beside a
  waiting value carries a fingerprint of the value the rotation replaced, so the next PIN can tell whether
  the entry changed since. That fingerprint is now a slow, memory-hard derivation (scrypt) under a salt
  drawn for each value — the same kind of protection the entry's own PIN seal uses: whoever can read the
  keychain item gets no cheap way to test guesses at the old password.

### Changed — a stored secret has its own type (typed-secrets E3, 2026-10-01; for developers)

- **Nothing you see changes.** Under the hood, every value the extension keeps in the keychain is now a
  type of its own, distinct from plain text: code that hands a stored value to anything typed as text — to
  show, copy, send or parse it — without opening it first, through the entry's PIN door or one of the
  reads that never ask, no longer compiles (a template literal, `String()` or `JSON.stringify` the compiler
  cannot see; the source scans that already guarded those still do), and nothing can write text into the keychain except through the one writer that
  seals it when the entry is protected. Until now that rule was held by tests that read the source; the
  compiler holds it now, and a scan keeps the one part a type cannot see (a value copied between entries
  as it is stored). No stored byte, kept version or sync payload is different.

### Fixed — every read goes through a door, every write through one writer (typed-secrets E2, 2026-10-01)

- **The health report graded a damaged protected value and a woven password as strong, unique
  passwords.** It already skipped a sealed value for that reason; a damaged wrap (envelope text) and a
  woven pair (your value interleaved with a decoy) told the same lie. Both are now skipped: the report
  weighs only what it can read as a password.
- **A damaged protected value was used as if it were the value.** A terminal variable, a `creds://`
  reference to a note or a one-time code, an agent's database query and a git sync's deploy key each
  handed the damaged wrap on as text — the database client was even launched with it. Each now refuses it
  in words ("… holds a protected value that cannot be read"), as the viewer and every click already did.
- **An agent was shown a sealed connection string's envelope.** An entry whose PIN mark was lost while its
  connection string stayed sealed listed the ciphertext as its connection string. It now lists none.
- **A kept version's woven password was copied as its envelope**, from the version viewer's *Copy* and
  *Copy All*; and **the history row's *Copy* of a protected entry put a kept version's sealed envelope on
  the clipboard.** Both now read the version the way the live viewer reads the entry: opened once through
  the entry's door (a version sealed under the PIN the entry used to have asks for that PIN), then read
  without asking again.
- **A write decided while an entry was unprotected could land after another window protected it.** A
  share's *Update it*, an Edit and an agent's rotation read the entry's protection and wrote a moment
  later; another window protecting the entry in between received the value in the clear (until the next
  open sealed it). Every write now checks again under the same cross-window lock sync and every node
  write take — each one, not only the first, and a write that fails no longer blocks the next: an entry
  protected meanwhile is not written, nothing is stored in the clear, and you are told — a share stays in
  *Shared with me* to be accepted again. A write for an entry said to be NEW checks once that it really is.
- **Protecting an entry could overwrite a value saved a moment earlier with the old one.** *Protect with a
  PIN…* read a value, spent a second sealing it, and wrote the seal — over whatever another window had
  saved in that second. It now writes each seal under the same lock and reads the value again first: a
  value changed in between is the one that gets sealed.
- **An agent's rotation could lose the new password.** The server was changed first; if the entry was
  protected with a PIN while that ran, the vault refused the new password, kept the old one — which no
  longer worked — and the new one was gone. Now you are asked: store it under the entry's PIN, or, if not,
  copy it (the clipboard clears itself). The agent is told the password changed and was not stored; it is
  never shown the value.
- **Restore This Version… into an entry protected in another window meanwhile restored it in the clear.**
  It now writes through the same checked road: nothing is restored in the clear, and the PIN mark another
  window set stays.
- **Accepting several shares at once stopped at the first one that could not be saved**, leaving the rest
  unimported with nothing said. Each share now succeeds or fails on its own; the one that failed stays in
  *Shared with me* and the summary names it.
- **An agent could be shown a damaged protected connection string as the entry's address.** It now sees
  none.

### Fixed — two plaintext windows, closed before the typed-secrets work (2026-10-01)

- **Add into a folder that asks for a PIN wrote the new entry in the clear first, then sealed it.** The
  values went into the keychain through the storage itself and were wrapped a moment later — so a crash,
  a reload or a closed window between the two left them readable under a node that claimed nothing. Now
  every value is sealed in memory before the first write, through the same writer an agent's create in
  such a folder has always used; a create interrupted part-way leaves its slots sealed or unwritten, never
  plain, and running Add again finishes the job.
- **A share's *Update it* into an entry protected while it was empty wrote the arriving values in the
  clear under the PIN mark.** The update asked only whether something was already sealed — and an entry
  marked with *Protect with a PIN…* while it held nothing has nothing sealed yet — so it wrote plain and
  kept the mark. Now such an entry asks for its first PIN at the update (typed twice, or checked against
  the folder's protected entries, as Edit and Restore already ask it), seals every arriving value under it
  before writing, and a decline leaves the share in *Shared with me* to be accepted again.

## [1.12.0] — 2026-09-30 — The entry PIN keeps its promise, and an agent creates what the folder holds

> The entry PIN keeps its promise. A PIN-protected entry opens with everything it holds, edits
> without losing or leaking anything, and no click, automatic reader, export, share or sync hands out
> its sealed envelope or quietly takes the protection off. Update every machine you sync with — see
> the note at the end. And an agent creating an entry is told what the folder holds, may set only that
> kind's fields — and an entry that is not SSH shows no SSH line.

### Fixed — a protected entry opens, edits and never loses a value

- **Viewing a protected card showed only its name.** The viewer built the card's shape from a reading
  that turned a sealed record into nothing, so after the PIN the page had *Main → Name*, the dates and
  agent access — no number, no CVV, no second values; a credential's second-password row was hidden
  the same way. Nothing was deleted, and the whole card now opens after one PIN.
- **Edit on a protected entry deleted data.** It never asked for the PIN: the form opened with an empty
  card, empty second values and an empty login/URL, and sealed text in Notes, Config and the connection
  string. **Save then deleted the payment details, the second values and the login/URL**, dropped the
  *One-Time Code* seed flag, stored a newly typed value **in the clear**, took the PIN mark off (so
  *Remove PIN Protection…* disappeared and agents saw the entry again) and handed the new plaintext to
  terminal variables. Edit now asks once (with a notification while the values open), shows the real
  values, seals every value you change under the same PIN before it is written, leaves untouched values
  byte-identical, keeps the mark, asks again at Save if the window forgot the PIN (a decline keeps the
  form), and refuses to open over a value it cannot read.
- **A form or a confirmation left open wrote past a protection that changed meanwhile.** An entry
  protected from another window or by a sync while its Edit form was open was saved with the typed
  value in the clear and without its PIN mark; *Restore This Version…* did the same when the entry was
  protected while its confirmation waited, and sealed it again when the PIN was removed meanwhile.
  Both now decide at the moment they write: an entry whose protection changed is not touched, and you
  are told to open Edit (or run Restore) again.
- **An entry protected while it was empty lost its protection at the first open.** *Protect with a
  PIN…* on an entry that holds nothing writes only the mark, and the first open removed it as if it
  were the 0.99.0 false mark — so the first value typed into it in Edit, or brought back by *Restore
  This Version…*, was stored in the clear. The mark now stays, and the first save that stores a value
  asks for the entry's PIN — typed twice, or checked against the protected entries of its folder —
  and seals every value with it before anything is written. Declining keeps the form open; a save that
  stores nothing asks nothing. A mark over values that arrived in the clear (the 0.99.0 share) is
  still removed. *Remove PIN Protection…* on such an entry takes the protection off without asking for
  a PIN, since it holds nothing sealed to open — it used to answer that the entry was not protected.
- **Every click handed out the sealed envelope.** *Copy Password*, *Copy Connection String* (with and
  without the password), *Copy One-Time Code*, *Open in DB Extension*, *Install SSH Key to System*,
  *Save VPN Config As…*, *Start VPN*, *Connect SSH* (key and password), *Write Config File Here…*, *Add
  to SSH Agent*, *Copy Git Signing Config*, the bridge and *Show What Changed* put `{"v":1,"lock":…}` on
  the clipboard, into files, into the database extension, the VPN launcher and ssh. Each now opens the
  value through the entry's PIN box, which says what OK will do; a file written from a protected entry
  says it is outside the PIN. Connecting over a key borrowed from another protected entry asks THAT
  entry's PIN.
- **Nothing automatic gets a sealed value, and every refusal is said.** A protected config served by
  its code-access key answers the same 401 an invented key gets and audits `withheld (PIN)` (it served
  the envelope with 200); a protected git deploy key is refused with a sentence instead of written to
  disk; a `creds://` note or one-time code reads *withheld* (it read the envelope, and *absent*); the SSH
  broker refuses a protected stored key before anything reaches disk; an agent's database query refuses
  a protected connection string (it launched the client with the envelope); a protected config is no
  longer flagged *invalid*; and an entry whose PIN mark was lost while its values stayed sealed still
  has its database password withheld in words (it read as *not stored*) and still offers *Open Site
  in Browser*.
- **Export carried envelopes nobody could open**, and dropped protected entries' login and URL.
  *Export / Share Externally…* now asks each protected entry's PIN (declining any exports nothing),
  writes the opened values under the file's own password with no PIN claim, keeps login/URL, counts a
  protected CVV in its warning, and says how many protected entries go in.
- **Updating a protected entry from a share wrote plaintext into it and dropped its PIN.** *Update it*
  now asks the entry's PIN, seals every arriving value before it is written and keeps the mark; a
  share of a protected card names the CVV and second values it does not send again.
- **Sync could silently take the protection off.** A machine that had not yet seen a Protect could win
  a concurrent change on its later clock and replace the sealed values with its plaintext; the
  per-value fill could also slip the losing side's plaintext into a protected entry, or an envelope into
  a just-unprotected one. The later protection decision now wins whatever the clocks say, a sealed
  entry never borrows a plain value (nor the reverse), two machines that protected at once do not mix
  their values — but a value the winning machine's older version had no place for (a second value)
  is kept, not dropped — and the machine whose change lost keeps it as the entry's newest previous
  version and is told once, including when both machines changed it under the PIN.
- **Remove PIN Protection…** unwrapped a woven password into a plain one, and over a damaged value
  cleared the mark while that value stayed sealed. It now keeps a woven password woven, names a damaged
  value and asks first (**Remove the PIN from the rest** leaves it exactly as it was), and unseals the
  kept versions too.
- **Two windows protecting one entry under two PINs.** *Protect with a PIN…* checks for an existing PIN
  before its two PIN boxes; if another window protected the same entry under a different PIN while they
  were open, the values stayed under the other PIN (a sealed value is never replaced) while this run
  said the entry was protected with the PIN just typed, sealed its history under it and recorded a
  second protection decision. It now checks that every sealed value opens with the PIN just typed —
  silently, so it is not counted as a wrong guess — and otherwise records nothing and says the entry
  was already protected in another window under a different PIN, with nothing changed on it.
- **No dead end.** An entry whose mark was lost while its values stayed sealed offered only *Protect
  with a PIN…*, which answered "already has its own PIN" and nothing to press. The next PIN door
  restores the mark, and Protect on a protected entry offers *Remove PIN Protection…*.
- **Five wrong PINs in a row make you wait** — 30 s, doubling to 15 minutes; the right PIN resets;
  nothing is ever deleted for a wrong one. A folder-wide PIN check that opens none of the protected
  entries counts against each, and refuses while any of them is cooling. There was no limit at all.
- **Two false sentences.** The automatic refusal told you to remove the PIN "from its General section",
  which has no such control — it now says *right-click it and choose Remove PIN Protection…*; the form's
  banner said every secret is wrapped (attachments and images are not) and that you were asked for the
  PIN to open the form (you were not).

### Added — history is protected, and can be restored

- **A protected entry's kept versions are sealed under its PIN.** Until now the three kept versions from
  before the PIN stayed readable — and copyable — without it. Protect seals them on this machine;
  another machine seals its own at the first open there; opening a kept version asks the entry's PIN;
  Remove PIN unseals them.
- **Restore This Version…** — right-click a kept version to bring the entry back to it. What the entry
  holds now becomes its newest previous version, so a restore is undone the same way; a version from
  before the PIN comes back sealed; agent access, the code-access key and attachments stay today's. The
  history row used to say *"Clone it to bring it back"*, and Clone copies the metadata only.

### Fixed — an agent's entry is the kind its folder holds

- **A Terminal entry made by an agent showed a Host and an SSH command, and had no command.** Asked to
  store two PowerShell quota checks in a Terminal folder, an agent could send only a name, a kind, a
  secret and a host — so it put the API endpoint into `host`, the window stored a host on a kind that
  has none, and the viewer drew *Host* and *SSH command* `ssh <endpoint>` while *Command* stayed
  empty. `creds_create` now takes the kind's own fields (below), and a host is refused on a kind that
  has none. Fix the two entries by hand — fill *Command* and *Arguments* — or delete and recreate
  them; the next Save from the form drops the stray host.
- **SSH rows only on an SSH entry.** *SSH command*, *SSH command (any machine)*, the ssh line in *Copy
  All*, *Connect via SSH* in the tree, the `creds ssh` verb on the CLI row and the tree's `user@host`
  description no longer appear on a Terminal, VPN or other non-SSH entry that carries a host; the
  *Host* row is drawn only for the kinds that have one (SSH and VPN). An old record with a host and no
  kind of its own keeps *Connect via SSH* as before, and its viewer shows the *Host* and the SSH command
  that Connect runs.
- **Enable in CLI told a Terminal entry to use `creds ssh`.** The box that asks for the alias said
  *Then: creds ssh <name> -- <command>* for every kind, and the message after it said `creds ssh
  <alias>` for every kind but a database; both now name the same command as the viewer's CLI row —
  `creds run <alias>` for a Terminal entry, `creds vpn-up` for a VPN, and so on.
- **An agent's entry in a folder that asks for a PIN was stored in the clear.** Your own Add asks the
  folder's PIN; an agent's create did not. Now, right after you allow the creation, the window asks
  for it — the same question Add asks, checked against the folder's protected entries — and seals every
  value before anything is written. Dismissed, three PINs that open none of those entries, or not given
  within the prompt's five minutes: nothing is created, and the agent is told why. A PIN box still open
  when those five minutes run out closes with them, rather than staying on screen to take a PIN nobody
  uses — and nothing in that step is a dialog that could outlive it: how many protected entries the PIN
  opens is said in a message, not asked, and a PIN that opens none is asked again.

### Added — an agent learns what a folder holds, and sets only that

- **`creds_kinds` and `creds_kind_help`** (MCP relay 0.9.0): the kinds of entry, and one kind's fields —
  which are required, what each means — with a complete example request. Answered by the window from
  one table; the agent-access switches and everything the window keeps for itself are never named.
- **`creds_folders` says what each folder holds**: `holds` (the kind, or `any`) and, for a kind, the
  `fields` an entry created there may carry.
- **`creds_create` takes exactly the kind's fields**, in a new `fields` object, and refuses anything
  else — an unknown field, a wrong type or word, a secret inside `fields`, a required field left out —
  with a sentence naming what the kind takes; nothing is created on a refusal. The secret goes to the
  kind's own slot — a database's connection string, a config's body, a key pair's private key — not
  always to the password.
- **The consent prompt shows the whole command line of a Terminal entry and the complete body of a
  script** before it is stored, never a preview; the MCP journal records the same text.
- **Every field an agent sends is at most 64 KiB** — 65 536 bytes of UTF-8, a list of arguments or
  variables counted all together. A longer script, note or command line is refused with a sentence
  naming the field and the limit, before anything is shown or stored, and nothing is created;
  `creds_kind_help` states the limit on every free-text field.
- **A payment entry cannot be created by an agent**: `creds_kinds` lists it as not creatable and
  `creds_create` refuses it.

### Note — an older relay, a newer window, and the other way round

- A relay before 0.9.0 keeps working: its `host`, `user` and `port` are accepted where the kind has
  them, and a host on a Terminal entry is now refused instead of stored — that is the fix. A 0.9.0
  relay talking to a window before 1.12 answers `creds_kinds`, `creds_kind_help` and a `creds_create`
  that carries `fields` with a sentence saying the extension must be updated, and sends it nothing to
  create.

### Note — update every machine

- A version before 1.12 still removes the protection when it edits a protected entry, and its edit syncs
  like any other. A 1.12 window seals such an entry again and restores its mark the next time it opens
  it; until every machine you sync with is updated, edit protected entries only on updated ones.

## [1.11.0] — 2026-09-25 — Copy is not Show, Unweave, and a signing prompt that expires

> Issues #135, #136 and #153: a Copy of a CVV or a PIN no longer asks the Show question, a woven
> value's button says Unweave, the Agent Access journal names the Claude Code tab, and an unanswered
> SSH signing prompt is refused after five minutes.

### Fixed — Copy no longer asks "Show the CVV?" (#153)

- **Copying a CVV, a PIN, a second CVV/PIN, a woven row or a seed-phrase row asks nothing.** It used
  to open the *Show* dialog, copy the value, and leave the box masked — the question named an action
  you had not taken. Copy and Show are now separate: only **Show** asks, and a Copy no longer counts as
  having answered it, so the Show that follows still asks. The help says so in all five languages.

### Changed — the owner's decisions of 2026-09-24 (#136, #135)

- **The Agent Access journal now records the Claude Code tab title**, exactly as the consent dialog
  shows it — `session "creds old issues" (52d1b29a)` — sanitised the same way, so a title cannot forge
  a second session or break the line. 1.10.0 kept it out of the journal as an assumption (an AI title
  summarises a private conversation); the owner chose the other side: the journal is where "which
  session did this" is asked afterwards, and the tab title is the name you know it by (#136).
- **A woven value's button says Unweave.** On a woven password or payment field the viewer's button
  that rebuilds the two readings is now *Unweave*; every other field keeps *Show*. The notes that say
  which button to press say *Unweave*, and still say the stored value never changes. Per-row
  Show/Hide and drawing the picture before the button is pressed were declined — the two readings are
  only meaningful as a pair (#135).

### Changed — the SSH agent's signing prompt expires

- **Unanswered for five minutes, a signature is refused**, the bound the agent consent dialog has
  always had. It never expired before: a prompt found an hour later still signed, and the `ssh` or
  `git` that asked waited for it forever — now it fails with the agent's ordinary refusal and the
  *CredsForDevs: SSH Agent* log says the prompt timed out. VS Code cannot close a modal from code, so
  the dialog can still be clicked afterwards; that click signs nothing and a late *Allow for 10
  minutes* opens no window. The prompt says so: *Unanswered, it is refused after 5 minutes.*

## [1.10.0] — 2026-09-24 — the right shell, Not for export, and when an agent asked

> Issues #103, #104, #122, #131, #133, #134 and #136 in one release: a composed line runs in the machine's own shell and a
> Terminal entry says which OS it is for; an entry's site opens in the browser; an entry can be kept out of
> sharing and export; and the consent dialogs say when they were asked and which Claude Code tab is asking; and a second password that cannot pair is refused.
> An administrator configures where the server's backup goes from the Server Backup tab, and the Backup row
> tells the last run from the last success — against server 0.9 or later.

### Added — backup destinations from the Server Backup tab (#134)

- **Add, edit and remove where the server's backup goes.** The **Server Backup…** tab lists the
  configured destinations — kind, endpoint, region, bucket or container, prefix, and whether the
  server can open the sealed credentials — with *Edit* and *Remove* on each row and *Add
  destination…* below. The form takes an S3-compatible or Azure Blob destination and its two
  credential halves; the halves are sealed on the server and never shown again, so an edit that keeps a
  destination's identity (kind, endpoint, bucket or container, prefix) and leaves them empty keeps the
  ones already there — change the prefix and it is a new destination that needs both halves; a
  destination whose keys the server cannot open asks for them again. Remove asks first and says what it
  does: the archives already at that destination stay there, only this server stops sending new ones.
- **The Backup row tells the last run from the last success.** When the last run failed or only partly
  succeeded, the row reads `last run … · last success …` (or `never succeeded`) instead of the failed
  run's time alone — the number that says how much a restore would lose. The tab says the same.
- **The Vaults row counts pending shares** — `41 · 1.2 GiB · 3 pending shares (12.0 KiB)` — when there
  are any. The server had reported them all along; the row counted vault files alone.
- **The Backup row moves the moment the tab acts** — a run started, a schedule saved, a destination
  added — rather than on the next readiness tick.

### Changed — against an older server (#134)

- A server without `GET /api/org/backup/targets` (before server 0.9) gets no destinations form: a save
  without the list would silently erase the destinations this build cannot see. The tab says which
  side is older; the schedule can still be saved. A save that carries destinations waits up to two
  minutes, because the server proves every new or changed destination with a write at the bucket
  before it answers.

### Fixed

- **A second password that cannot pair is refused, the way a card's already was.** With weaving
  ticked and *My own second value* chosen, a second password of another length, the same as the
  first, or drawn on different kinds of character — or an empty box — offered *Save the password in
  the clear?* with a **Save anyway** button, and taking it stored the password unwoven. The sentence
  above the button already ended "Nothing has been saved". A card's, an IBAN's and an account
  number's pair has been refused outright since 1.8.0, and the help has always promised the same for
  the password (#52, owner decision 4). The save now does not happen, the form keeps everything
  typed, and the refusal is the payment fields' own sentence rather than a copy of it. A password too
  short to weave and a method this build does not know are unchanged — still a question, because
  there the pair is not what stops the weave.

### Fixed — a composed line reached the wrong shell (#103)

- **Start VPN typed PowerShell into bash.** The line was composed for the machine (`Start-Process -Verb
  RunAs …` on Windows) and typed into the window's DEFAULT terminal — WSL bash in the report, so
  `Start-Process: command not found`. The lines the extension composes for this machine — VPN start
  and stop, the OpenVPN Connect import, the install offer, *Run Script*, *Run with Secrets* for a
  script, and SSH connect in a local window — now run in a terminal opened with the machine's own
  shell (PowerShell 7 when installed, else Windows PowerShell; bash on macOS and Linux), whatever the
  default is. In a Remote-SSH or container window a VPN or an install refuses instead of typing into
  another computer, and it says so before offering anything.
- **An agent was told a VPN "opened" when nothing started.** `creds_vpn_up` answered success for a
  missing config, a missing tool or an unsupported type; it now reports the refusal (and
  `creds_vpn_down` says "stopped", not "started").
- **macOS is its own platform.** OpenVPN and WireGuard installed by Homebrew are found in
  `/opt/homebrew` and `/usr/local`, and a missing tool is offered as `brew install …` instead of an apt
  command.

### Added — the consent dialog names a Claude Code session by the title on its tab (#136)

- **The dialog now says which TAB is asking.** It used to name a Claude Code session by the name its
  registry derives (`coffeebar-d6`) and the first eight characters of its id — neither of which is on
  any tab, so with several sessions open the sentence could not be matched to the screen (#61). It now
  reads *Claude Code 2.1.281 · session "creds old issues" (52d1b29a) · in CoffeeBar wants to…*: the
  text on the tab, quoted, in place of the derived name, and in full up to 80 characters so whatever
  the tab cuts off is still a prefix of it. The title is read fresh on every call, so a tab renamed
  while its session runs is named by its new title.
- **Where it comes from, and where it does not.** `creds-mcp` and `creds` read the session's own
  custom title or AI title from the last 64 KB of its transcript — the same place the tab gets it —
  and never read a line of the conversation itself. Nothing is read when the caller is not a Claude
  Code session, or when another agent's variables show Codex or Gemini running inside a Claude Code
  terminal. Inside WSL there is no title yet.
- **The Agent Access journal does not record the title**, only the modal shows it: an AI title
  summarises a private conversation, and the journal keeps what it kept before.
- Filled by the next `creds-mcp` and `creds` (`contract/broker-v1.json` gained an additive
  `caller.tabTitle`; the wire version stays 1). Older binaries against this window read as before;
  these binaries against an older window send a field it ignores. The `GEMINI_CLI_SESSION_ID` rung is
  gone — Gemini never exports it; name a Gemini session with `CREDS_CALLER_SESSION` in the MCP
  server's `env`.

### Added — an entry can be marked Not for export (#122)

- **Edit → General → Not for export.** A marked entry is not offered *Share with…* or *Export / Share
  Externally…*, and both refuse it when it is part of a multi-selection. Sharing or
  exporting a FOLDER leaves marked entries out, at any depth, and names them before the first prompt;
  if nothing else is left, it refuses. A marked entry's secrets are not even read for an export, and
  its one-time code is not asked about. An accepted update of a shared entry keeps the recipient's
  own mark. *Share with Claude Code…*, backup, sync and local use are
  unaffected. *Create Entity for…* draws no box — nothing of that entry stays here to mark. The viewer
  says when the mark is on. An older version of the extension does not know the mark and drops it
  when it saves or syncs the entry.

### Added — the consent modal says when the agent asked (#131)

- **`Requested 2026-09-23 14:05:12 (UTC+03:00).`** is the line under the first sentence of the
  broker's consent modal — whichever door the agent came through: a token, an alias, the MCP
  server, a folder action. Local time with its offset. A dialog found on returning to the desk used
  to read exactly like one raised a second ago. After five minutes the broker has already stopped
  waiting and told the agent, but a modal cannot be closed from code — so the time is what says
  that answering it changes nothing. It is fixed when the dialog is raised, and a second call that
  joins the open dialog changes nothing on it. The SSH agent's signing prompt (*Use the SSH key
  "prod" to sign …?*) carries the same line — it does not expire, so a prompt found an hour later
  still signs, and the time is what says how old the request is.

### Added — open an entry's site in the browser (#104)

- **Open Site in Browser**: a button beside the URL in *View Details*, and an item in the right-click
  menu of an entry that has a URL. Copy stays. Only http and https addresses open — a stored URL can
  arrive by sync, share or import, so `file:`, `vscode:`, `javascript:` and the rest are refused by
  name, as is a URL with a user name or password in it; a bare host is taken to be https. A
  PIN-protected credential always offers the menu item — its URL is sealed until the PIN — and says
  "has no URL" after the PIN if it has none.

### Added — the person says what runs, where, and in which order (#103)

- **Runs on**, for a Terminal entry: Windows, macOS or Linux (a new entry starts on the system of the
  window's terminal — Linux in a WSL window, unset in a Remote-SSH one). Your default terminal runs it
  when it is a shell of that system, so pwsh 7 and zsh with its aliases keep working; otherwise that
  system's own shell does. On any other system it is refused, with the way back to "not set" — for
  *Run in Terminal*, *Run with Secrets* and an agent's `creds_run` alike. Entries without it behave as
  before.
- **Started by**, for a VPN: pick one of your Terminal entries instead of the built-in launcher. Its
  command runs with `{config}` replaced by the path of the stored config, so any kind of VPN — IKEv2,
  L2TP, a vendor client — becomes startable from the tree.
- **Depends on → Execute what is executable first.** Before *Run in Terminal*, *Run Script*, *Run
  with Secrets* or *Start VPN*, the entry's Terminal dependencies run in order, each one awaited; a
  dependency's own dependencies run too when it asks for the same. The chain is listed before its
  first run and whenever a line changes. A step that ends with an error asks whether to go on — an
  installer that finds its tool already there often exits that way — and closing the terminal stops
  the rest. A circular chain is refused, a dependency that uses `{config}` is sent to *Started by*,
  and a deleted or trashed dependency is named rather than skipped in silence.

### Changed

- **Requires VS Code 1.93** (August 2024) or newer — the version whose terminal can report when a
  command finished, which is what waiting for one step before the next needs.

## [1.9.7] — 2026-09-17 — what four review rounds found in 1.9.6

> **Why this is 1.9.7 and not a re-cut 1.9.6.** A build of 1.9.6 was installed on the reporting
> machine before these fixes existed, so the number is already attached to bytes. A version names a
> build, and renumbering one that somebody is running would make the number mean two things.

### Fixed — the Windows-client route, where it did not work

- **An unnameable distribution now CONNECTS through it.** The route was chosen correctly and killed
  one step later: `terminalPlatform` answered `undefined` whenever the distribution could not be
  named, so the connect path refused — as *not-wsl*, inside a WSL window. Two questions were being
  answered with one value. Which shell parses the line is bash for **every** WSL window; which
  distribution to ASK is what an unresolved name blocks, and it blocks translation, which this route
  does not do. The route's own test passed throughout, because it proved the route was chosen and
  not that a terminal opened.
- **The Remote Bridge button is offered only where the bridge is the answer.** The sentence for a dev
  container, an attached container or a Codespace has always said "connect from a window running on
  this computer"; the button beside it offered the bridge anyway.
- **A pinned host key left behind by a late refusal is now actually deleted.** The deletion was given
  the TRANSLATED path, which can never be under the directory the guard compares against, so the file
  stayed on disk. Found by writing an honest assertion for something else.

### Fixed — the relay, which had two states it could not see

- **An adopted relay is asked whether it is still there.** A window that finds the socket already
  served adopts it rather than declaring a working relay broken — and is exactly the window that
  cannot observe the owner's exit. It would go on advertising a socket that is gone, and the composed
  line carries no `-i`, so ssh does not fail: it falls back to whatever keys that shell has. A dead
  socket now refuses instead of connecting, checked with one bounded probe and only for a relay this
  window did not start.
- **The relay's stderr is assembled into lines before it is read.** A `data` event is a slice of a
  stream, not a line, so a refusal delivered in two pieces matched nothing — and the consequence was
  not a missed log line but a live relay declared broken and a retry budget spent restarting
  something that was never down.
- **`removeKeyFromAgent` follows the key an entry points at**, as *Add Key to Agent* already did. It
  was unloading an id the agent never held and clearing the flag on the connection row while the key
  row went on claiming to be served.
- **A cancelled relay setup no longer produces a retry.** *Set Up the Relay and Connect* ran the
  setup, read nothing back, and retried even when the person had cancelled the picker — so the same
  refusal appeared twice.
- **The retry asks the AGENT again, not only the window.** *Add Key to Agent* loaded the key and the
  second attempt read the answer from before it ran.

### Fixed — security and CI

- **`wsl.exe` is launched by its full path** (`%SystemRoot%\System32\wsl.exe`), at every call site.
  `CreateProcess` searches the current directory before `PATH`, so a `wsl.exe` left in the extension
  host's working directory was the program that ran, with our arguments — CWE-426, the same defect
  this repository already fixed for `ssh.exe`.
- **The host platform is handed in rather than read where the sentence is built.** A refusal names the
  machine the extension host runs on, and generating that from `process.platform` at the point of use
  made the test that asserts it depend on which operating system ran it.

### Fixed — the keyring warning, which stayed silent where it was needed

- **It asked one question and a WSL distribution with `systemd=true` answers it "fine".** Measured on
  one: a session bus present, and at the same time no `org.freedesktop.secrets` on it, no libsecret
  anywhere, no kwalletd and an empty `XDG_CURRENT_DESKTOP`. VS Code picks the basic store there with
  certainty and the check said nothing — which is worse than no check, because the silence reads as an
  answer. It now asks three and reports every one that holds. The third is the one that was missing
  and matters most: the store is chosen **from the desktop environment, before anything is tried**, so
  a session advertising none gets the basic store however much is installed.
- **The warning says WHICH machine to fix.** `extensionKind: ["ui"]` keeps the extension host on the
  computer running the window, so a reader attached to WSL or a Remote-SSH host who installs a keyring
  on the machine they connected *to* finds it did nothing.

### Known gaps, stated rather than discovered

- **A non-default `[automount] root`** makes the `/mnt/c/…` client path wrong. The route is chosen
  from a check on the Windows side and the path is a constant, so that machine gets a command that
  cannot run — visibly, in the terminal, not silently. Asking `wslpath` would close it at the cost of
  a `wsl.exe` on every click.
- **A password in a WSL window still refuses.** Its askpass helper is a shell script the distribution
  holds, a Windows process cannot exec it, and the environment carrying the password does not cross
  interop unless `WSLENV` names it.

## [1.9.6] — 2026-09-17 — Connect in a WSL window just connects

### Added

- **A WSL window now uses the Windows OpenSSH client instead of refusing.** The whole remote-window
  change was built on one premise — a key on the Windows disk cannot be used from a WSL shell — and
  only half of it is true. The DISTRIBUTION'S `ssh` cannot use it: /mnt/c reports 0777, `chmod`
  there is a no-op, and OpenSSH refuses a key whose permissions it cannot trust. The WINDOWS `ssh`,
  which WSL launches through interop at `/mnt/c/Windows/System32/OpenSSH/ssh.exe`, reads the same
  file under the ACLs that make those permissions real. Measured with an Ed25519 key in the
  `openssh-key-v1` format that the extension's own agent cannot parse at all: it authenticated.

  So Connect in a WSL window works with **every key format**, needs **no agent, no relay and no
  conversion**, and does not even need the distribution's name — nothing is translated on this
  route. The key never enters the distribution; it never leaves Windows. `ssh-keygen -p -m PKCS8`
  is still worth doing if you want the agent to serve a key, and it is no longer the price of
  connecting.

- **The relay route still wins where it can serve.** With the agent holding the key and the relay
  running, a WSL window gets the distribution's own client, as before — its `~/.ssh/config`, its
  resolver, its network namespace. The Windows client is the one that always works, not the one
  that always fits, so it takes what the relay cannot.

- **What changes meaning is said at the moment of the click, and only where it applies.** A `-L`
  forward binds on the CLIENT, and the client is now a Windows process, so `localhost:<port>` typed
  into that same terminal does not reach it; `-A` carries the Windows agent's keys. An entity that
  asks for neither is told nothing.

### Fixed

- **A distribution that could not be named no longer blocks a key-backed connection.** Two folders
  in two distributions, or none at all, used to refuse; this route asks the distribution nothing.
- **A key PATH in a WSL window connects** rather than refusing — that path was already spelled the
  way this client wants it.
- **`npm run lint` passes.** Fifteen violations had accumulated across the remote-window work and
  none of them was ever run: CI fails that step on a NEW violation, so the branch would have gone
  red on arrival. The functions were split rather than suppressed, and the connect test's fixture
  moved into `sshConnectWorld.ts`, which is also what put that file back under the 800-line ceiling.

### Still refused, and deliberately

- **A password in a WSL window.** The askpass helper is a shell script the distribution holds; a
  Windows program cannot exec it, and the environment carrying the password does not cross interop
  unless `WSLENV` names it.
- **Remote-SSH, dev containers, Codespaces.** The Windows client is reachable from WSL because WSL
  runs on this machine. There is no interop to borrow across a network.

## [1.9.5] — 2026-09-17 — a domain login reaches the host it was typed for

### Fixed

- **A login containing a backslash or a dollar reached a Linux shell changed.** `CORP\alice@host`
  arrived as `CORPalice@host` and `a$HOME@host` as `a/root@host` — connecting as somebody else,
  silently. The destination was the one argument on the composed line that carried no quoting, which
  was survivable only while every line went to a Windows shell, where a backslash is literal; the
  remote-window change composes for the distribution's shell. It is quoted now when, and only when,
  the text would not survive the shell unchanged, so an ordinary `ssh deploy@host` still reads as
  one. Raised by an independent review of the remote-window work and then measured in a real shell.
- **The conversion command the agent suggests is `-m PKCS8`, not `-m PEM`.** `-m PEM` has no
  Ed25519 form at all — `ssh-keygen` answers *invalid format* — so the first wording sent most
  people to a command that cannot run. `-m PKCS8` works for Ed25519, ECDSA and RSA, and the
  extension host reads and signs with all three.

## [1.9.4] — 2026-09-17 — the agent says which keys it cannot read, and why

### Fixed

- **`error:0900006e:PEM routines:OPENSSL_internal:NO_START_LINE`** when adding a key to the SSH
  agent. Accurate and useless. The key was in the OpenSSH format
  (`-----BEGIN OPENSSH PRIVATE KEY-----`), which the agent cannot read — and since `ssh-keygen` has
  written that format BY DEFAULT since OpenSSH 7.8, most keys are in it. The refusal now names the
  format, says that `ssh -i` with a key file is unaffected and only the agent needs this, and gives
  the one command that converts a copy.

### Known limitation, now stated instead of implied

- **The agent serves PEM keys only** (`BEGIN RSA PRIVATE KEY`, PKCS#8). This module's own
  documentation claimed the OpenSSH format was supported "since Node 12"; it is not, and measuring
  it is what found this — in the extension host, which is Electron/BoringSSL, and in plain Node 24,
  which refuses it with a different message. Teaching the agent to read `openssh-key-v1` is real
  work and is a separate change; until then, a key in that format can be used with `ssh -i` but not
  through the agent — which is what a WSL window needs.

## [1.9.3] — 2026-09-17 — Add Key to Agent follows the key an entry points at

### Fixed

- **"`<your connection>` has no private key stored in the vault"** — said about a connection whose
  **Key source** is another entry, with that key sitting in the vault beside it. An SSH connection
  usually POINTS AT the key it uses rather than carrying one, and *Add Key to Agent* was handing the
  agent the connection, which indeed has no key of its own. It follows `sshKeyEntityId` now, exactly
  as the connect path already did, and the agent is given the key. A reference to an entry that has
  been deleted is refused by name instead of loaded blindly.
- **The same refusal appearing twice, the second the instant you dismissed the first.** The remedy
  behind the button reported success whatever happened, so the connection retried, refused for the
  same reason, and said so again. The command answers now, and a refusal is shown once.

## [1.9.2] — 2026-09-17 — a working relay is used, not declared missing

### Fixed

- **"The relay in Ubuntu reported no socket. Check that `creds` is installed there."** — said about
  a relay that was running perfectly, with a key loaded and a dozen live connections through it.
  Starting a second relay on a socket somebody is already serving is correctly REFUSED rather than
  allowed to hijack it, and the refusal names the path and says *use that one* — but it goes to
  standard error, which was forwarded to the diagnostics log without being read. So the extension
  learned no socket, reported a failure, and pointed at an installation that was fine.
- That refusal is now read: the socket it names is adopted, the relay serving it is left alone and
  not restarted into the same collision, and the attempt is not counted against the restart budget.
  Found by clicking the button rather than by a test, which is why the version moved again.

## [1.9.1] — 2026-09-17 — Connect SSH knows which machine your terminal is on

### Fixed

- **Connect SSH from a VS Code window attached to WSL.** It used to compose the command for the
  machine the extension runs on — always this computer, because the extension is pinned here — and
  post it into the window's terminal, which is the distribution's shell. So a bash prompt was handed
  `ssh -i "c:\Users\…\keys\<pid>\<guid>.key"` and answered *Identity file … not accessible*.
  Translating that path is not a fix either, and this was measured rather than argued: `/mnt/c` is
  mounted without `metadata`, every file on it reads as 0777, `chmod` there does nothing, and
  OpenSSH refuses such a key as too open. The route is the WSL agent relay that already shipped —
  the command carries no `-i` at all and is pointed at the relay for that one command, so the key
  stays on this computer and every signature still asks here.
- Five things broke the same way and are fixed together: the key path, a pinned host key's
  `UserKnownHostsFile`, the askpass helper, the program word under agent forwarding, and a client
  check that stat'ed the wrong machine's `PATH`.

### Changed

- **Where the relay cannot serve the connection it is refused and said out loud**, instead of a
  command being produced that cannot work. One message names BOTH machines and every missing piece
  at once, with a button for the first of them — and no button at all where nothing this extension
  runs would fix it. A password-only entry, an entry pointing at a key file on this computer, a
  window with folders in two distributions, and every non-WSL remote window are each named
  separately.
- A new help article, *Connect SSH from a WSL window*, in all five languages.

> On the version: this work was first packaged as 1.8.2 and installed by hand for verification.
> 1.9.0 then shipped from the server, so the branch was rebased onto it and the build renumbered
> 1.9.1 — a version identifies bytes, it takes its own string even when nobody else ever sees it,
> and a 1.9.1 built on top of 1.8.1 would have been a regression wearing a higher number.

## [1.9.0] — 2026-09-17 — how often an agent has to ask is yours to set

### Added

- **A consent cadence on every entry and folder (#95): ask every time, ask once every 12 hours, or
  never ask.** Until now every MCP call raised a dialog, which is the right default and the wrong
  only option — an agent doing real work in a folder you opened for it asked once a command, and the
  twentieth identical dialog is the one somebody clicks through to make it stop. The setting sits in
  **Agent access**, on the entity form and the folder form, and is inherited from the folder exactly
  as the ten switches are.

  Three things hold whatever it says. **Creating and deleting always ask** — the cadence covers an
  agent USING an entry over MCP and nothing else, so every folder verb still asks too, and so does
  `creds ssh <alias>` from a terminal, which mints a fresh grant for every call. The entry's own
  footer says that where you would otherwise assume it. **Every call is still recorded**, in ⋯ → MCP logs, including the
  ones nobody was asked about; the journal can be filtered for exactly those. And **never-ask makes
  the switches the whole gate**, which the form says in those words beside the option, and which the
  entry's own footer names as a door: *No consent prompt — an agent may USE this entry without being
  asked.*

  The twelve-hour window is remembered **on this machine only**. It is never synced and never
  travels in a share, because a remembered answer that arrived with the entity would be a trust flag
  the sender controls. **CredsForDevs: Forget Agent Consents on This Machine** takes every such
  window back at once; changing the setting itself takes effect on the very next call.

  A quiet call raises no dialog, so it answers to its own ceiling instead — sixty a minute, apart
  from the five-prompts-a-minute budget — because on this route the prompt was the rate limit, and
  removing the prompt would otherwise have removed the limit.

- **Compatibility, including the case that is not free.** An entry with no cadence set behaves
  exactly as before: it asks every time, and nothing changes for any existing vault until somebody
  chooses otherwise. An older build **reads** a cadence it does not know by ignoring it and asking
  every call, and **syncs** it through untouched.

  But an older build that **saves** an entry drops the field, and the entry goes back to
  **inheriting** — which is quieter, not louder, whenever the folder above it says *never ask*. So
  an entry you deliberately set to *ask every time* inside a never-ask folder comes back silent if
  an older build edits it. Nothing detects that, because a dropped answer and an answer nobody gave
  are the same absence on the record. If you mix builds across machines, keep the two settings from
  disagreeing — or check the entry after an older build has touched it.

## [1.8.1] — 2026-09-16 — a patched dependency, and nothing you can see

### Security

- **`js-yaml` moves to 4.3.2**, which closes a high-severity advisory: `maxTotalMergeKeys` did not
  limit the work done for empty merge sources, so a crafted YAML document could burn CPU without
  hitting the limit that exists to stop it.

  **It does not reach you, and that is worth saying plainly rather than implying a scare.** This is a
  build-time dependency — it arrives through `@vscode/vsce`, the tool that packages the extension —
  and nothing in the shipped `.vsix` loads it or parses YAML at all. What changes is the dependency
  graph GitHub warns about on this repository. There is no behaviour in the extension to re-test, and
  nothing to do on your side.

## [1.8.0] — a second value of your own, and an accepted share arrives whole again

### Fixed

- **A payment field holding a single emoji no longer throws when you save it.** The guard that
  refuses a value too short to weave counted UTF-16 units while weaving counts characters, so one
  emoji looked like two to the guard and like one to the weave, and the save died with an error
  about sequences rather than storing anything.

- **An accepted share arrives with everything in it — password, login, URL and one-time code.**
  An entry accepted from a colleague is given a fresh local id here, so that nobody can address an
  entry in your vault. The record inside the entry went on pointing at the SENDER's id, and every
  read of a secret goes through that record — so the entry arrived listing its name and its dates
  and nothing behind it, while its values sat in the keychain under an id nothing reads. **Entries
  already accepted are repaired when this version loads them**: they become readable again with
  nothing to re-share.

- **Accepting a whole inbox at once asks for your own PIN where the sender had one.** *Accept all*
  imported each opened entry as it arrived, so an entry its sender had protected with a PIN landed
  here unprotected — the instruction to ask was honoured when accepting one share and skipped when
  accepting several. An entry you decline a PIN for now stays in *Shared with me* and is counted as
  still pending.

- **The two rows a woven value is read back through no longer put your value first every time.**
  The row said *"nothing here can tell you which one is yours, and that is deliberate"*, and the
  build did not keep that promise: the real value is woven as the first column, and every host put
  the first reading into row **a** — so under the correct method row one was always yours, and
  anyone working through the twelve methods never had to read row two. Which half is drawn first is
  now decided per entry, from the same cryptographic source the phrase generator uses, and decided
  again each time you open the entry. It is held in the extension and appears in no message, no id
  and no caption. What that buys, said exactly: somebody reading your screen, a screenshot of it or a
  backup file can no longer tell from the position which row is yours. Somebody with developer tools
  open on this machine, while a reading is showing, still can — the picture's colours are that order
  expressed, and the method is on the page beside them. Before this change row one was yours for
  every reader, so nothing here is weaker; the method remains the only thing you have to remember.

- **The refusal to edit a woven entry stops naming an action that does not exist.** It ended *"or
  view it and unweave the field first"*, and there is no unweave anywhere — undoing a weave needs
  the method, which is stored nowhere. It now names the route that does exist: open the entry, pick
  your method, press Show, copy the row you recognise, then create a new entry and delete this one.

- **The worked example is titled with the method's NAME on every form.** The card, the password and
  the phrase each titled it `f4` while every picker on every surface said *Method 4*. The label is
  the only route back to a woven value, so a surface naming a method differently from the picker you
  chose it in can cost you that value.

### Added

- **A second value of your own, everywhere a value can be woven.** A woven field used to mean your
  value shuffled with a decoy this build generated for you. The card number, the CVV, the card PIN,
  the IBAN, the account number and the password now offer what the seed phrase already offered: type
  the OTHER half yourself — two passwords, two seeds, two numbers — and it is stored encrypted like
  any other secret **even when you do not weave**, so a second value you keep for yourself has a
  place to live. The viewer shows a row for each one.

  Three things worth knowing before you use it. **A mismatched pair is refused rather than
  confirmed**: two halves that do not use the same character classes do not save, because a
  generated decoy carries guarantees a typed one cannot — Luhn and the same BIN for a card, mod-97
  and the same country for an IBAN. **A share does not carry a plain second value**, and the sender
  is told by name which ones stayed behind; a woven field travels exactly as it did before. And on a
  PAYMENT record with a woven field, a second value can only be changed by creating the entry again:
  such a record cannot be reopened in the edit form at all, which is the rule that protects a woven
  value from being re-woven and destroyed. A credential is not affected — an entry whose PASSWORD is
  woven opens for editing as it always has, with the weave box arriving already ticked, so its second
  password can be replaced or cleared like any other field.

  Written up in `research/PLAN_second_values.md`, and in the help article in all five languages.

- **A woven entry says so in Main, and a reading shows what the method did.** The form has said
  *Woven — on* since woven passwords shipped; the viewer — the one place you go to READ a value —
  said nothing. It does now, in one sentence, naming the password and any payment fields by the
  labels you have seen. And when you pick a method and press Show, the two rows are joined by the
  picture the form draws before you choose: your first row, your second row, and the stored value
  with every token coloured by which of the two rows it came from. It leaves when the rows do — on a
  refusal, when you pick another method, and when an assembled phrase closes itself.

## [1.7.0] — the forms say what they are doing, the tree says what the server is, and the dialog says who is asking

### Fixed

- **The weaving controls are reachable from the bank form, and the save no longer weaves behind
  your back.** The method picker, the warning and the picture were emitted inside the Card
  fieldset, which is hidden whenever the form is not a card. Ticking *Store the IBAN woven with a
  decoy* on a bank form therefore showed nothing at all — and the save wove it anyway, reading the
  method off the hidden picker. The method is stored nowhere, so an IBAN woven that way was
  unreadable from the moment it was written, by anyone, forever. The shared controls now sit after
  both fieldsets and appear as soon as any weave box is ticked, wherever that box lives.

- **The password example is drawn in colour, inside its box.** Every colour rule on the form is
  scoped to the example block, the card form created one, and the password form appended the same
  three columns into a plain container — so what should show your value in green, the decoy in
  orange and the weave of them was three grey unboxed lines. There was one picture and two painters,
  and only one of them was right. There is one painter now.

- **The text-size buttons now resize a form that is already open.** Pressing ± on a Create or Edit
  form wrote the setting and moved every other page — the viewer, the help page — while the form
  itself stayed exactly as it was. Opening a new form afterwards showed the new size, which is why
  the buttons looked as though they worked: a form is built once, and its text size was fixed at
  the moment it was drawn. It carried half of the machinery — the half that reports the press —
  and nothing in it ever listened for the answer.
  The page script is now one source in two halves, the buttons and the part that repaints, so a
  page that already wires its own buttons takes only the half it is missing instead of binding
  every button twice and sending two presses per click. The form also reported a press under a
  name of its own, where every other page sends one name; there is one name now.

- **The folder form is the same window as the entity form now, and it follows the text size.** It
  was drawn by a second set of rules that had quietly drifted from the first: half the page width,
  a bar with no line under it, smaller buttons, a Cancel you could not tell was a button on some
  themes, and no ± control at all — so a person who had set the text larger everywhere opened a
  folder and got the default size back. The heading read *Edit folder: name* where an entry reads
  *Edit: name* with what it is beside it. Both forms are now built from one frame and one header,
  the folder's says *Edit: name* with a **folder** chip, and pressing ± on it resizes it and every
  other open page at once.
  Also fixed underneath: a malformed text-size press could reset the size to the default instead of
  being ignored, which silently undid every step somebody had taken.

- **A button under a field no longer touches it.** *Generate key pair* sat flush against the key-type
  selector, *Split pasted address into fields* against the address box and its resize grip, and the
  phrase form's *Generate phrase* dropped underneath a full-width list rather than beside it — eleven
  places, one missing rule: the form had no row to put a field and its button in, while the read-only
  viewer had had one all along. There is one now, the pairs use it, and a test refuses any new button
  placed against a field without it.

- **A PIN floor now counts characters, not the bytes they happen to take.** Both floors were
  measured in UTF-16 code units, and one emoji is several of them: a single flag cleared the
  entry PIN's floor of four on its own, and a two-emoji PIN cleared the VAULT's floor of eight —
  the floor that exists because a vault PIN guards ciphertext sitting on a NAS, a sync server or
  somebody else's share inbox. Choosing a PIN now counts what you typed. Typing an existing PIN
  back is unchanged and always will be: an entry PIN is stored nowhere and has no recovery, so a
  floor raised under a PIN somebody already set would not strengthen their lock, it would destroy
  what the lock holds.

- **Editing an entity no longer blanks the environment variable it binds.** A field left empty in
  the form means "keep what is stored", and the save was passing that empty box on as though it
  were a new value — so changing an entity's URL wrote an EMPTY variable over its bound password,
  into every terminal opened afterwards, and reported it as set. The stored value is used again.
  A binding this build cannot act on — a field name from a newer version, a variable name no shell
  can read — is now named with its reason instead of crashing the save or vanishing from it.

- **A PIN-protected entry with an env binding says why it wrote nothing.** An entry created with a
  PIN and a binding wrote no variable and said nothing about it (#48). It still writes none — the PIN
  outranks the binding: an environment variable is something automatic, and the *PIN — on* banner
  promises nothing automatic can use the entry — but the save now says so, in the same sentence the
  viewer's `ENV` button uses, instead of skipping the binding in silence. The same holds for a woven
  password. (During this release's development the binding was briefly written from the form's
  plaintext before the seal; the code review read that as the PIN bypass it was, and it never
  shipped.) On edit, a field you just typed is written from what you typed, with storage read for
  the fields you left alone.
- **Saving an env binding says what it did.** The form wrote the variable and said nothing, so the
  terminal that was already open showed nothing and the report read "does not work on Linux"
  (#48). Create, edit and the viewer's `ENV` button now show one notice: `$NAME is set for NEW
  integrated terminals in this window. Already-open terminals keep their old environment.` — and a
  warning per name that was not written, with why.

### Added

- **The seed-phrase form shows what the method does, before the choice becomes irreversible.** It
  offered twelve methods, said the choice is kept nowhere and that forgetting it loses the phrase,
  and showed nothing whatsoever about what any of them does. It now draws the same picture the card
  and password forms draw, on six words made up for it — your own phrase is never drawn, because
  showing it beside the decoy it is woven with, under the method that wove them, would put the
  answer on screen next to the question.

- **The phrase form's method list is drawn in a fresh order, like the other two.** It was the last
  picker still listing the methods in a fixed order and naming them by position. The name belongs
  to the method now, whatever position it is drawn into, which is what makes *Method 5* mean the
  same algorithm on every surface that has to read the phrase back.

- **A Server section on an administrator's account row.** Everything the tree said about a
  corporate server was about people — the Team section and one row per colleague — so the three
  facts an administrator checks most often had to be hunted for in tabs: what version is running,
  whether something newer is published, how much the deployment holds, and whether it has ever been
  backed up. They are four rows now, above Team, and the section is there for any administrator
  rather than only for a recovery officer. An icon in it means something: the version row gains one
  only when a newer release exists, and the backup row always carries one because its job is to say
  which of five states the deployment is in. A row never claims to know something it is still
  reading, and never shows the last good answer as the current one — when a read fails it says so
  and keeps what it had.

  Underneath: the server's metrics document opens to administrators instead of recovery officers
  only, which is what made *Server Metrics…* invisible to half the people entitled to it; and the
  backup status now reports the destination kinds that are CONFIGURED, not only the ones the last
  run wrote to, so a deployment set up and not yet run can say where it will back up to.

### Changed

- **An entry's PIN has its own floor: at least four characters, anything you like.** The PIN that
  protects ONE entry — the second lock, asked after the vault is open — was judged by the vault
  PIN's rules, so `1234` was refused with a sentence about data stored off your machine, shown for
  an entry (#55). It now needs four characters and nothing else: digits alone, a repeated
  character, a word from the blocklist are all accepted, and no crack-time estimate is shown,
  because that number is about an attacker this lock does not face. The vault PIN, the sync and
  backup PINs and the share PIN that seals ciphertext in transit keep every rule they had, and a
  test drives `1234` through the transit box and watches it refused. The recipient's PIN for an
  imported protected entry is an entry PIN and follows the new rule.

  The trade-off is recorded in `pinPolicy.ts` rather than left implicit: the wrapped envelope does
  travel in backups and sync, so a four-character entry PIN is offline-attackable by somebody who
  holds the file *and* has the vault open. The entry PIN is a lock against a shoulder, a screen
  share, an agent or a colleague at an unlocked desk — and a lock nobody sets because the box
  refuses `1234` is weaker than one that is set. The help says the rule in all five languages, and
  a test asserts each language states the four-character floor in its own words.

- **"Create Entity for…" asks the type first.** From a Team row there is no folder to fix the
  kind, so the form opened on a silent `credential` and the heading *New entity [credential]* read
  as a restriction — the issue's "creates only a password" (#57). The click now opens a type pick
  before anything else — before the sending profile and the recipients — from the one kind list
  the folder-type picker is already derived from; dismissing it creates nothing. The form opens on
  the picked kind with the selector still editable and no "fixed by the folder's type" hint, because
  no folder fixed it: a wrong pick is corrected in the form, not by cancelling back through two
  other prompts.

- **The env-binding checkbox says where the value goes.** Its label reads *Expose … in new
  integrated terminals as env variable*, and a hint under every row says: written into every
  integrated terminal opened after saving, in this window only — never to a file, never to a shell
  outside VS Code. The mechanism is VS Code's environment collection on every OS; the report that
  expected the value in `.bashrc` (#48) was expecting something this product deliberately does not
  do, because it would put a private key into a plaintext file.

- **The consent modal names WHO is asking.** It used to open with *Claude Code wants to…* for every
  caller — Codex, Gemini, the `creds` CLI in a plain terminal, any other MCP client — and could not
  say which of several side-by-side Claude Code sessions had raised it, while Allow covers every later
  call on the grant (#61). The first sentence now reads *Claude Code 2.1.268 · session coffeebar-d6
  (98bf9f23) · in CoffeeBar wants to run a command on "prod"…*, from a `caller` object the client
  puts in its request body: the product and version (from the MCP client's own handshake, or
  `creds CLI`), the first eight characters of the agent's session id, the session's name from Claude
  Code's registry, and the name of the folder it works in. A client that reports nothing is
  **An agent** — never a product name by default.

  **It is a label, and the dialog says so** in its own sentence: *Identity as reported by the
  caller — a label, not a check.* Nothing decides anything with it: no switch, route, throttle or
  grant reads it. Because any local process can post any `caller` it likes, the window strips
  control and format characters, newlines and the audit separator, collapses whitespace, caps each
  field at 80 characters and the composed line at 160, drops fields that are not strings and treats
  an all-blank record as absent — so a hostile label cannot append a paragraph to a security
  dialog. The **Agent Access** audit line carries the same label as ` by <label>` between the door
  and the outcome; lines written before this release still parse. `consent` and `perform` take the
  caller as a required parameter, so a door added later cannot leave it out.

  Filled by `creds-mcp` 0.6.0 and `creds` 0.1.6 (`contract/broker-v1.json` gained an additive
  `caller` block; the wire `version` stays 1). An older binary against this window reads *An agent*;
  this window's binaries against an older extension send a field it ignores.

## [1.6.0] — the audit's nine findings closed, and a second code where enrolment asks for two

### Added

- **The next one-time code, beside the current one, where you ask for it.** Binding a virtual MFA
  device does not ask for a code — it asks for **two consecutive** codes. Huawei Cloud, AWS, Alibaba
  and Oracle all do, and one code cannot satisfy that however long you wait for it: the only way to
  fill the second field was to watch the row redraw and read it again. A failed binding says
  "codes not accepted", which reads like a wrong seed, so the real cause was invisible.

  The entry's form has a box — *Show the next code as well as the current one* — and with it ticked
  the viewer draws both rows, labelled **now** and **next**, each with its own Copy button. It is
  per entry and off by default: the everyday viewer still shows one code, expiring, which is the
  point of the field. With it on the page holds a code valid for up to two periods rather than one,
  which is a real widening of the viewer's documented exception and is why it is nobody's default.

  **Copying one code binds the other to the pair it came from.** If the period ticks while you are
  copying, the second copy is refused with a sentence saying so, rather than answered with a code
  from the pair after it: two codes from two different windows are precisely what a console rejects,
  and that failure is indistinguishable from a broken seed. The button you just pressed is left
  answering the live pair, so the refusal is recovered by exactly the gesture the message asks for —
  copy the pair again, in order — instead of leaving a button that does nothing until the panel is
  reopened. An entry **without** the preference never enters any of this: its Copy button is the
  same plain one it has always been.

  Both review rounds shaped this. The plan round found, from two vendors independently, that
  resolving the second code when the button is pressed answers whichever pair is current then; the
  code round found that the first fix for it latched and was never released, which turned the race
  into a dead button, and that copying the two codes in the other order was still unguarded.

### Security

- **Agent forwarding on Windows now launches the built-in OpenSSH by its full path.** When the
  connection needs our agent, the client is spawned directly rather than through a shell — and
  Windows resolves a bare `ssh` the way `CreateProcess` does, searching the current directory
  before `PATH`. An `ssh.exe` left in the editor's working directory would have been the client
  that received `-A` and the address of the agent holding your keys.
  The command shown in the viewer is unchanged: it is still the bare word wherever your `PATH`
  already resolves it to the built-in client, so it stays a command you could have typed. Only the
  spawn names the file. Every connection that does not need the agent still resolves through your
  own `PATH`, exactly as before.

  Raised by CodeRabbit on the pull request.
- **An entry marked "until an agent uses it once" is now used once, even by two calls at the same
  moment.** The burn runs after the answer is on the wire, deliberately — a storage failure while
  burning must not cost an agent a result it already earned — so two calls that arrived together
  both ran before either burned. And the MCP door mints a grant per call, so "one token, one use"
  was never the guarantee: two different tokens reach the same entry.
  A one-use entry now takes its turn, and the second caller is refused *before* the action runs —
  letting it through and relying on the action's own "no longer exists" lookup is still an
  invocation. Nothing else queues: two parallel queries against an ordinary entry still run at
  once, which is a capability no entry should lose for a promise only one kind of entry makes.
- **A call cap of N means N calls.** `agentGrantMaxCalls` was checked before the request body was
  read and before anybody was asked, and counted after both — and the broker shares one consent
  dialog between concurrent first calls on purpose, so under a cap of 1 two requests both passed at
  zero uses, both waited for the same Allow, and both ran. The check and the count are one step
  now. The cap is off by default, so this bites only somebody who turned it on.

  Both are audit finding #3 of 2026-09-09; record in `research/PLAN_one_use_serialized.md`.
- **The agent broker now refuses requests that look like they came from a browser.** It is a loopback
  HTTP server, and a web page in your own browser is also on loopback — and nothing checked where a
  request came from. The alias door needs no token by design (a rate limit and the consent dialog are
  its authorisation), and a page can reach it without any preflight, so a site you merely visited
  could raise that dialog in your editor and — if you pressed Allow — run the stored command. It
  could not read the output, but it did not need to.
  A request carrying an `Origin` is refused, and so is one whose `Host` is not this window's own
  loopback address **and port**. The second is the one that matters for **DNS rebinding**, where a
  page becomes same-origin with the broker and sends no `Origin` at all: what it cannot forge is the
  name it was loaded from. The unauthenticated read routes — the alias and entry lists — are behind
  the same door.
  Every real client is unaffected: the CLI, the MCP host and the WSL bridge address
  `http://127.0.0.1:<port>` and send no browser headers, which the integration tests check rather
  than assume. You are told once per window if something is knocking.
  Found in the re-verification of the 2026-09-09 product audit; record in
  `research/PLAN_broker_origin_guard.md`.
- **A vault delete that did not happen now says so, instead of reporting success and removing the
  key.** `DELETE /api/vault` promised an order — the login key is removed only once there is no vault
  left for it to belong to — and enforced it by sequence alone: the deletion returned nothing, swallowed
  a locked file in silence, and the route answered `204` and took the key anyway. On a corporate server
  every developer wrap is sealed to that key, so a vault which outlives it is a vault nobody can open,
  and the route is self-service.
  The vault now goes first and alone. If it will not go, **nothing else is touched** and the server
  answers `503` with a sentence this extension quotes verbatim rather than reporting `HTTP 503` and
  sending you looking for a bug. Retrying after the lock clears finishes the job.

  Found by the 2026-09-09 product audit (finding #4); record in
  `research/PLAN_vault_delete_verified.md`.
- **Output that cannot be redacted is now withheld, never sent raw.** The broker's promise is that an
  agent USES a credential and never sees it — and a response body carries the child's stdout, so the
  masker is the only thing between a command that prints its own password and the agent that composed
  that command. It **failed open**: any error building the table of values to redact was caught, and
  the original body went out with `hits: 0`, which in the audit line is indistinguishable from *there
  was nothing to mask*. No exception was even needed — an entry deleted or renamed during a grant's
  life produced an empty table with the same result.
  The table is read **before** the action now. A storage read that will not answer refuses the call
  while there is still nothing to undo: an agent loses a retry instead of gaining a plaintext
  credential. The comment that defended failing open argued it would trade a possible leak for a
  certain outage, and that is true of a *completed* action — which is exactly why this moved to
  before one.
  **The sharpest case is a rotation, and it is the one the review gate caught this change getting
  wrong.** A rotation writes its new secret while it runs, so no table read before it can hold that
  value; falling back to the pre-run table on a failed refresh would have masked the *old* credential
  and sent the freshly committed one in the clear. An action now says whether it changed a stored
  secret, and only that case withholds — an ordinary command still answers from the pre-run table,
  which is complete by construction. A withheld answer carries `actionRan: true`, because an agent
  that cannot tell *it did not happen* from *it happened and you cannot see it* retries, and a blind
  retry here rotates the credential twice.
  The journal follows the same rule: a driver's message is exactly where a credential turns up, so a
  reason that cannot be redacted is not written.
- **`credSshManager.maskAgentOutput` is gone.** It was declared, documented as `true` by default, and
  read by no code — masking was always on regardless of it. A switch that would turn a security
  control off is a liability when it works and a lie when it does not; removing it changes no
  behaviour.

  Found by the 2026-09-09 product audit (finding #1) and the re-verification that followed it; record
  in `research/PLAN_mask_fail_closed.md`.
- **A vault file that lost its integrity signature is now treated as altered, not as old.** The
  envelope MAC is what authenticates the *list of ways into a vault* — the payload's own AEAD tag
  deliberately does not cover `wraps`, because adding a security key rewrites them without
  re-encrypting anything. An absent signature read as "legacy, carry on" at every version, and a
  missing signature does not stop a sync, so deleting the `mac` field along with a wrap passed every
  check.
  What that bought was not a read — the payload still needs a key — but a **downgrade**: strip the
  security-key wrap and the recovery wrap, leave the PIN, and every device opens by PIN alone and
  re-signs that state as legitimate. Or strip the one wrap that still opens, and the owner is locked
  out of a file that looks fine.
  Only versions 1 and 2 were ever written unsigned, so only those may be missing a signature now.
  Everything else without one is treated as tampered.
  **And the check moved to where it can do its job.** It already existed; it ran *after* the key and
  the wrap list had been cached, so a tampered list was trusted by the time it was detected and the
  next save re-signed it. Verification now happens before anything is remembered, on the one path all
  four unlock routes share — and on the backup import and the officer-quorum recovery too, because a
  recovery that accepted a shortened list would sign it with the officers' own authority.
  The refusal is its own kind of failure with its own sentence: not "damaged" (a person restores a
  backup) and not "wrong PIN" (a person retypes a PIN that was right), but *altered outside
  CredsForDevs — check who can write to the sync location*.

  Found by the 2026-09-09 product audit (finding #2); record in
  `research/PLAN_envelope_mac_required.md`.
- **A vault file can no longer tell this build how long to spend opening it.** The scrypt cost a blob
  was sealed with travels inside it (`kdfN`/`kdfR`/`kdfP`), so raising the cost never orphans an older
  file — and, read without a bound, it was equally an instruction from whoever could write that file.
  `maxmem` capped the memory term (`N·r`); nothing capped **`p`**, which multiplies time at constant
  memory. Measured while writing the test that now pins this: `kdfP: 128` on an otherwise ordinary blob
  held a thread for **40 seconds** before answering "wrong master PIN/password", and the same blob is
  refused in **240 ms** now.
  Nobody had to click anything for that to happen. A PIN wrap is opened by background sync with the
  stored PIN, so a write-capable attacker at a shared sync location — the threat the envelope MAC exists
  for — could make every device that syncs burn a pool thread for as long as they chose. The envelope
  MAC does cover these three fields, but verifying it needs the master key, which needs the very
  derivation the parameters were bounding.
  So an open now accepts **only the parameter tuples this build has ever written** — `{2^15, 8, 1}` and
  `{2^17, 8, 1}` — and refuses everything else *before* deriving anything. An allow-list rather than a
  ceiling, because a ceiling on `p` of 16 would still let a writer make every reader sixteen times
  slower than the owner chose. All three fields absent stays what it has always been, a pre-migration
  blob read at `N=2^15`; a *partial* set is refused, because no writer here has ever produced one.
  Raising the cost in a future release adds its tuple to that list in the release that starts writing
  it, together with an envelope-version bump, so an older build refuses the file as **newer** rather
  than as corrupted — the refusal says so.
  The cost question moved out of `cryptoUtils.ts` into its own `scryptParams.ts` — which file it lives
  in is not usually changelog material, except that this one carries the rule about raising the cost,
  and a rule nobody can find is a rule that gets broken. `BackupError` moved to `backupError.ts` so the
  new module can throw it without importing `cryptoUtils` back; `cryptoUtils` re-exports it, so nothing
  that imports it from there changed.

  Found by the 2026-09-09 product audit (finding #6); the record, including what the review gate changed,
  is in `research/PLAN_kdf_params_bounded.md`.

### Fixed

- **A `creds` call over the forwarded socket works again.** The browser guard added in the previous
  change checks that `Host` names this window's own loopback address and port — and the broker's
  second listener has no port to name. That listener is a unix socket (a named pipe on Windows),
  which is what Remote-SSH forwards and what the WSL bridge relays into: a caller reaching the
  broker that way was never told a port, so the URL it composes cannot match, and every call by
  NAME over the socket was refused with 403.
  The check is skipped on that listener, which is not a hole: `Host` exists to stop DNS rebinding,
  that is a browser attack, and no page can open a unix socket or a named pipe. The browser-header
  checks still apply there, and the port listener is unchanged. What guards the socket is its file
  mode — 0600 on POSIX — and the grant token, as before.
  It reached `main` because the only thing exercising that path was a POSIX-only case in the CLI
  integration suite. There are unit tests now, driving the real second listener on both platforms.
- **Two machines signing into the same account no longer lose one of the two vaults.** Every write
  carried `If-Match` except the one that *creates* the vault — which is the write a new account
  makes. Both machines read "nothing here", both wrote with no precondition, and the second
  silently replaced the first: everything only in the losing vault gone, no error anywhere, and
  nothing to merge from because that copy was never uploaded.
  The client now says `If-None-Match: *` when it has read the vault and found none — the server has
  understood that since conditional writes landed. And a refused write no longer just forgets the
  version it held: forgetting means "write unconditionally", so a retry that skipped the re-read
  used to overwrite exactly the work the refusal protected. It now says what to do and sends
  nothing.

  Audit finding #5; record in `research/PLAN_first_write_conditional.md`.

## [1.5.0] — a share that will not open says which of three things went wrong

### Added

- **A failed share, and a failed import of an export file, now leave something to read.** Until
  now they left a toast and nothing else: `CredsForDevs: Show Diagnostics` had no line about either,
  so a report arrived as a screenshot and stopped there.

  There are exactly three things that can go wrong when a sealed item will not open at the far end —
  the bytes changed on the way, the secret is not the one it was sealed with, or the label bound
  into the ciphertext differs — and every one of them produced the same sentence about a wrong PIN.
  Two machines can now settle it between them in one comparison each. Both ends write a line:
  `share SENT` beside `share ACCEPT FAILED`, `export WRITTEN` beside `external import FAILED`. Pair
  them by `blob=`, then read in order:

  - **`blob=` differs** — the bytes that arrived are not the bytes that were sent.
  - **`blob=` matches, `key=` differs** — the two ends derived different keys, so the secret or the
    address it is combined with differs. `pin len=… ws=… unusual=…` says which: a length one
    character longer is a trailing space, and a hyphen the chat turned into an en dash is named
    with its position.
  - **both match** — the secret and the address are right, and the bound label is not: compare `aad=`.

  **Nothing in these lines is a secret, and that is a property rather than a filter.** The
  fingerprint is of the key `scrypt` produced, never of the PIN: a truncated hash OF the PIN would
  let an attacker test a candidate in a microsecond instead of the ~100 ms the KDF costs, which is
  the whole defence the design rests on, while fingerprinting the derived key costs them exactly
  what they were already paying. An unusual character is named only from a fixed table of the
  substitutions a transport makes, and only while there is ordinary text around it — a secret
  written in a non-Latin script is counted, never spelled out.

### Fixed

- **Accepting several shares at once hid what happened to the ones that failed.** The round-robin
  tries each PIN against every item, and the loop that lets a wrong PIN move on to the next item was
  discarding the reason with the exception — so an item that could not be opened for a completely
  different reason (a form this build is too old to read, a damaged blob) was counted into the same
  *"N still pending"* as a genuinely mistyped PIN. Each item that did not open is now reported with
  its own reason.

- **The export command could fail without saying so in the log**, and a plain-JSON export now
  correctly records nothing at all — there is no password to pair, so there is nothing to compare.

- **Importing a file that cannot be READ said nothing at all.** A file deleted, locked by another
  process, or on a network share that dropped between the file picker and the read produced no
  message and no diagnostic — the command ended in VS Code's generic *"running the contributed
  command failed"*, if anything reached you.

## [1.4.0] — the PIN is drawn before you are asked for one, and the export gets the same box

### Changed

- **The *One-time share PIN* box opens with a PIN already drawn**, already on your clipboard, and
  the line under it says so: *"Generated, and copied to your clipboard. Type over it to use your
  own."* The sparkle button is still there and now draws a fresh one; the eye still unmasks it for
  reading aloud.

  1.3.0 put that generator behind the sparkle, and it worked — but VS Code draws an input box's
  buttons as small dimmed glyphs in the box's title row, and the sentence under the field never
  mentioned them. The person who opened that box was looking at an empty field. A feature you have
  to find is not a feature; the honest default is the strong PIN, and typing over it is one
  keystroke.

- **The export password is asked for in that same box.** *Export / Share Externally…* had none of
  this: no generator, no reveal, and — alone among the boxes here that ask for a secret meant to
  cross to somebody else — **no confirmation of what you typed**, for a password that is the only
  key to a file outliving the session. A typo was discovered by the person who could not open the
  file, long after the plaintext was gone.

### Fixed

- **A PIN you typed over could leave the generated one on your clipboard.** Press the sparkle in
  1.3.0, then type your own PIN over it, and the share was sealed with what you typed while the
  clipboard still held what was drawn. Paste that into the chat and your recipient is given a PIN
  that looks right, opens nothing, and produces no error anywhere. A drawn value is now taken back
  the moment it stops being the one in use — when you type over it, when you press Escape, when the
  repeat box is cancelled, and when an export's save dialog is. Only ever the exact string this
  extension put there, so anything you copied yourself is untouched.

- **An interrupted export could leave a file that looks like an export and is not one.** The
  encrypted file was written straight onto the name you chose, and a write that fails partway — a
  full disk, a network share dropping — leaves it truncated under that name. The whole payload is
  one AES-GCM message, so no password opens it. Exports are now written beside the target and
  renamed into place, the way the vault file already was.

- **A failed export said nothing.** It ended the command, and what reached you was VS Code's generic
  "running the contributed command failed", if anything. It now says what failed and that nothing
  was written.

- **A failed write left a stray temporary file behind.** This affected *Backup to NAS* and folder
  sync as well: the cleanup ran only when the RENAME failed, never when the write itself did.

## [1.3.0] — the share PIN draws itself, and an encrypted archive of the whole server

### Added

- **A share PIN you no longer have to invent.** The *One-time share PIN* box has two buttons now:
  one draws a six-word passphrase and copies it, ready to paste into whatever chat you tell the
  recipient in, and one unmasks it for reading aloud. When the share lands, the message offers
  **Copy again** and **Show PIN**.

  A passphrase rather than a password because the job is not entropy but travel: it crosses a chat,
  it may be spoken, and the recipient types it back. On a vault server that PIN is the ENTIRE
  secret — a share is sealed under the recipient's address plus the PIN, and the address is
  public — so the weakest link was a person inventing one under time pressure.

  Edit what was drawn and it becomes a PIN of your own, confirmed twice like any other. The PIN
  never appears in the notification text: a notification is kept until it is dismissed, so
  **Show PIN** is a modal, which is not. And the value is copied again when the share actually
  lands, so the 45-second promise is counted from the moment you go and paste it.

- **Server Backup (corporate epic 5).** *Server Backup…* on the account row of an admin — or of a
  recovery officer, who administers unconditionally — takes one encrypted archive of everything a
  self-hosted server holds: every vault, the sealed login keys, the members registry, projects, the
  event log and a snapshot of the server's own configuration. On a schedule, and off the machine
  entirely once an S3-compatible bucket or an Azure Blob container is configured. The tab shows the
  last run, the newest archive, and a row per destination saying whether the upload arrived **and**
  whether the retention pass could then run — an archive that reached a destination whose old
  archives can no longer be listed is a success and an unbounded directory at once, and one column
  cannot say both.

  Minting the backup key shows its words **once**: what the server keeps is derived from them and
  HKDF does not run backwards, so the dialog is modal, offers Copy, and does not treat being
  dismissed as being saved. A deployment with no key, or whose last run failed, is said out loud —
  once a day, or once an hour while failing — because the failure this exists to end is a scheduler
  refusing every five minutes with nobody watching.

  Restoring is `deploy/restore-archive.sh` on the host: it asks for the same words, and checks
  everything it can — the archive verifies, the key opens it, the tree extracts — before the stack is
  stopped or a byte of current data is moved.

### Fixed

- **Copying the same secret twice in a row cut its clipboard window short.** Every copy scheduled
  its own wipe and none of them cancelled the one before, so a second copy of the SAME value left
  the earlier timer running — and it still found its own string on the clipboard and cleared it at
  the earlier deadline. The clipboard emptied before the notice said it would. A copy now cancels
  the wipe it supersedes.

## [1.2.0] — projects, an event log you can read, and a locked vault that offers to unlock

### Added

- **Projects (corporate epic 3).** An admin creates, assigns and removes projects from the tree, and
  a Team row says which project a person is on. The assigned developer's project folder appears in
  their own vault at the next sync, follows the project's name, is locked for them, and is removed
  on instruction. A developer's share carries and binds its project, so the client stops offering
  shares that could not be accepted.
- **An event-log tab (corporate epic 4).** *Event Log…* on a corporate account row answers who
  shared what: newest first, four groups to narrow by, and Load more. The server had recorded and
  served the log for two stories; this is the half a person can read. An admin sees every row, and
  so does a recovery officer.
- **Generate API key**, beside Generate password and Generate passphrase. Deliberately not the
  password generator with the length turned up, and it takes no options — length and character
  classes are ignored, because the value is meant to be pasted rather than typed.

### Fixed

- **A locked vault was offered a PIN change instead of an unlock.** The auto-sync notification
  showed both buttons unconditionally, with *Set Sync PIN* FIRST — including for a vault whose PIN
  was already stored and which had merely auto-locked. That button is not a label: it re-wraps the
  vault under a new PIN and writes it to the sync location, so every other machine stops opening the
  file until the same PIN is typed there. A five-minute idle timer proposed a fleet-wide credential
  rotation as its fix, while the readiness icon had answered *Unlock* for the same state all along.
  Now a stored PIN is offered only the unlock; the PIN offer survives where it is genuinely the fix
  (no PIN stored at all) and is never the first button. A keychain that cannot answer counts as
  "a PIN is stored", because a failed lookup is no evidence that none is — and the safe side of that
  guess is the one that does not rewrite a vault.
- **A bearer token could be sent to a git host.** `isServerLocation` accepts anything `http(s)://`,
  which `https://git.example.com/team/vault.git` passes — so a vault synced over git could be handed
  a corporate client that sends `Authorization: Bearer <token>` to a git remote. The question is
  asked once now, by `isCorpServerLocation`.
- **A failed share removal read as success.** `removeShare` discarded the server's answer, so a 500
  left the share in the inbox with nothing recorded, after the secret had already been imported.
- **A cancelled prune lost the record of what it had already deleted**, so no later sweep could
  retry those shares. It now stops early and hands back what it did.
- **The event tab kept the OLDEST rows and dropped the newest** when trimming, a "no log here" answer
  outlived the question that caused it, and a *more* with no cursor re-fetched the first page and
  appended it to itself. A request in flight is no longer drawn into a closed tab.
- **The vault is pulled before any project folder is reconciled**, and a folder that was kept is
  adopted rather than duplicated — two machines seeding one assignment offline no longer mint two.
- The event page takes its colours from `--vscode-*` alone; the literal fallbacks were copied from
  another page and were wrong on a contrast theme.
- A code-scanning alert: the page test's script-tag scan reads either spelling of the tag.

## [1.1.0] — the help speaks five languages, and one payment mark instead of nine

### Fixed

- **Every payment system was drawn beside "Payment system" at once.** All nine marks are put into
  the page hidden and the one the value names is revealed — which is how a *stored* payment system
  never reaches the page's HTML. But an author rule carrying `display` beats the browser's own
  `[hidden] { display: none }`, so on the read-only card the hiding did nothing and all nine showed.
  On the edit form the styles were absent instead, so hiding worked and layout did not: the one
  surviving mark wrapped onto the line below its own field.
- **The mark is four times the size**, 64px against the 16px of the tree glyph, and sits on a row
  that centres it beside the field — on both surfaces, from one shared rule, because a size that
  grows in one place and a row that only centres in the other is how this broke in the first place.
- **The corporate policy page promised something that had stopped being true.** It said *"applying
  it — refusing an export the policy forbids — comes in a later version. What you read here is what
  will be enforced, not yet what is."* An export or a disk backup the policy forbids **is** refused
  now, and an account past its offline lease will not open. Sharing and moving an entry out of a
  project genuinely are still only shown. So the page carries a third column saying what *this*
  build does about each row: one sentence cannot cover rows that disagree, and a page whose whole
  reason for existing is that a person can read what their server says about them must not tell a
  developer an export will work when it will be refused.
- **Six claims in the help had fallen behind the code**, counted against it rather than remembered:
  `basics` said eight kinds of entry where there are nine and gave `payment` no bullet;
  *Project folders* scaffolded seven where it scaffolds nine, with `config` and `payments` missing
  from the list, the count and the tail; *What an agent can and cannot do* said 8 kinds and
  "~200 commands" where the manifest contributes 104, and left `payment` out of the kinds that
  cannot be rotated; *Corporate roles* still said a dev can export.

### Added

- **The help is complete in all five languages** — English, Russian, Ukrainian, German and Spanish,
  35 articles each. A language that ever loses an article still falls back to English *visibly*,
  article by article, rather than making it disappear; there is simply nothing exercising that
  today.

### Changed

- **The help catalog is one file per language.** `helpContent.ts` held the schema *and* all the
  prose — 765 lines against this repository's 800-line ceiling, with two of the five declared
  languages in it, so a catalog meant to carry five could not grow one. It is now 110 lines: the
  schema, the assembly and the fallback rule, with the article order its own module and the bodies
  beside it. Nothing a reader sees changed; the move was verified by compiling the old catalog and
  diffing it field by field against the new one.

## [1.0.0] — a shared entry stops claiming a PIN it lost, and its recipient is offered one

### Fixed

- **A shared entry arrived claiming a PIN it did not have.** Sharing unwraps the values first — the
  person receiving them does not have your PIN and never will — but the mark saying "these values
  are wrapped" travelled anyway. Their copy was then hidden from their own agents, its form said
  *PIN — on*, and the command that form points at reported the entry as not protected. Copies that
  already arrived that way repair themselves the first time they are opened.
- The same mark no longer rides along on a **cloned** entry, which copies settings and no secrets.

### Added

- **The recipient of a protected entry is offered a PIN of their own.** They are told the sender had
  one, they choose theirs, and declining imports nothing — because a person who protected an entry
  did not agree to share it unprotected. The values are wrapped before anything is written, so there
  is no moment at which an unprotected copy exists on this machine — and if that wrapping fails, the
  share is not imported and the reason is shown rather than swallowed. The prompt names who sent it,
  because two people may well have sent you something called `prod-db`.
- **A folder goes on asking for a PIN after you empty it.** Running *Protect Every Entry with a PIN…*
  now also sets the folder to ask on every entry created in it afterwards — including when the folder
  was empty at the time, which nothing else could tell. **Stop Asking for a PIN Here** turns that back
  off, and changes nothing about the entries, which keep their own PINs.

## [0.99.1] — an internal failure tells the agent THAT, and the journal HOW

### Fixed

- **An agent was told how an action failed, not just that it had.** When something under a use
  action threw, the caught error’s own message went back over the wire — and a driver, a parser or
  a filesystem call names paths, versions, table names and query fragments in the text it raises.
  The agent now gets a fixed sentence and the same error CODE it always got; the reason moves to
  the agent journal, which is on this machine and is where you look when an agent reports a
  failure.

- **…and the reason is masked on the way there.** A driver's message is exactly where a credential
  turns up, so it goes through the same masker that strips secrets out of command output before it
  reaches the journal.

- **A refused use now records which door it arrived by**, like every other refusal in that journal.
  It was the one kind that did not.

_Closes the CodeQL `js/stack-trace-exposure` alert. `0.99.0` shipped without these, so the two
builds get different version strings — one string, one build._

## [0.99.0] — a PIN on an entry, and on everything in a folder

### Added

- **Protect with a PIN** on any entry. Every secret it holds — the password, the private key, the
  notes, the login and URL, the payment details, the config body, the connection string, the VPN
  configuration, the one-time-code seed — is re-encrypted under a PIN of your own, on top of the
  encryption the vault already gives it. A fresh random key seals the value, the PIN seals that
  key, and the plaintext is nowhere. A real re-encryption, not a prompt in front of a value that is
  already readable.

- **Protect Every Entry with a PIN** on a folder does the same to everything inside it, at any
  depth. It does not encrypt the folder: a folder is a place, and the protection belongs to the
  entries. Entries that already have a PIN of their own are **named before the run starts and then
  skipped** — somebody running with a new PIN expects uniformity, and would otherwise lock
  themselves out of the other entries while believing the opposite.

- **A folder may legitimately hold entries under two PINs, and the interface says which one you
  typed.** When a folder already holds protected entries, the PIN you type is checked against them
  and you are told how many it opens — *"this PIN opens 4 of the 7 protected entries here"* —
  before anything is written.

- **A new entry created in such a folder is asked for the PIN before the form opens.** Asked after,
  a dismissed box would leave an unprotected entry in a folder whose whole point is that nothing in
  it is.

- **Remove PIN Protection** takes it back off, given the PIN.

### Changed

- **Agents do not see a protected entry at all** — absent from the listing and the search, and a
  direct request by id is answered the way a made-up id is answered. An agent that can see an entry
  it can never open will keep asking, and every one of those is a door you have to answer.

- **Nothing automatic uses one.** An environment variable, a terminal, the SSH broker, a `creds://`
  reference and an agent rotation each say why instead of guessing.

- **The health report skips protected entries and says so.** The ciphertext of a random key always
  grades as a strong unique password, so scanning it would tell you your weakest habit is fine.

- **Sharing a protected entry asks for its PIN** and unwraps the values, so the recipient gets
  something they can use. Declining stops the whole share rather than quietly sending the rest of a
  selection. The copy that arrives is not protected: you are not handing over your PIN, and the
  share PIN is transit protection rather than somebody else’s.

- **A backup keeps the protection.** What is exported is what is stored, still wrapped.

### Fixed

- **Sharing a folder that held a PIN-protected entry sent it unopenable.** The folder walk did not
  ask for the entry's PIN, so what travelled was the wrap itself — and the recipient does not have
  that PIN and must never be given it. Declining now stops the whole share rather than sending the
  rest.
- **A damaged wrap could reach the screen as text.** Envelope-shaped data that will not parse was
  passed on unchanged, so it could appear in the notes box, in a connection string, and in a share.
- **A remembered PIN was scoped to the entry but not to the profile.** A restore can put one entry
  id into two profiles, and the grant would have crossed between them.
- **A folder run that hit a problem stopped without saying so.** It now reports how far it got, which
  entries it could not do, and that running it again finishes them — which is true, because it skips
  what is already protected.
- A duplicated interface declaration in the entity form panel, merged silently by TypeScript since
  the config work.

## [0.98.0] — a password stored woven with a decoy

### Added

- **A credential’s password can be stored woven with a decoy**, the way a card’s PIN already could.
  Tick *Store this password woven with a decoy* in **General**, pick one of the twelve methods, and
  what goes into the keychain is your password and a made-up one of the same shape, interleaved
  character by character. **The method is stored nowhere** — opening the entry shows two rows with
  nothing marking either, and you read the one you recognise. A wrong method answers in exactly the
  same shape as a right one, which is the property rather than an omission.

  The decoy has the same length and the same character sets as the real password: a character from a
  set your password does not use would be provably decoy.

- **The mark is shown as a fact**, on the edit form and in the viewer (*Woven — on*). What cannot be
  undone is the *unweaving* — that needs the method. Replacing the password always works, and the
  box arrives already ticked, so a replacement stays protected unless you untick it deliberately.

- **A share carries the mark**, so a recipient is told the value is woven rather than opening an
  entry full of gibberish with nothing explaining it.

### Changed

- **Nothing automatic will use a woven password, and each path says why.** An environment variable,
  a terminal, the SSH broker, a `creds://` reference and an agent rotation are handed a sentence
  instead of a guess — a wrong password injected into a login is an account lockout nobody watches
  happen. Prompting for the method and the column at each use was considered and rejected: it puts
  the choice of which half is real in front of somebody at the moment they are least able to check.

- **Withheld is no longer reported as absent.** Every automatic path used to answer
  `string | undefined`, so "there is nothing here" and "there is something here and you may not have
  it" arrived identically — a `creds://` reference to a woven password failed with *"X has no
  password stored … resolves to nothing"*, false in both halves. The distinction now lives in the
  type, so a new consumer cannot fail to see it.

- **An agent cannot rotate a woven password.** A rotation would store a new, unwoven value while the
  entry went on saying *Woven — on*, leaving the viewer with a two-column row over a plain password.
  Refused rather than silently unmarked: unmarking is a decision about somebody’s protection.

### Fixed

- **A weave that could not be done stored the password in the clear and said so nowhere.** A
  one-character password, or a method code the build has no name for, now asks before the save
  settles — with the form still open, so Cancel leaves the cursor where it was.

- **Clearing the password left the woven mark standing.** The secret was deleted and the entry went
  on claiming to be woven, so the viewer offered two rows to read for an entry with nothing in it.

- **The viewer could stamp one entry’s password with another entry’s id.** The preview tab is
  shared: a Show on one entry and a click on another while the keychain was still answering, and the
  id was sampled after the read — which is the stamp the page trusts to decide an answer is current.

## [0.97.0] — the payment batch: reading a card back the way it is printed

### Added

- **Hide beside Show.** A revealed CVV or PIN can be put away again.
- **The card number reads as it is printed** — fours, or 4-6-5 for American Express — and copies both
  ways: digits for a form that refuses spaces, groups for reading aloud. Stored as digits, because a
  woven number is permuted per character and a stored space could never be unwoven.
- **The payment system is a field you can set, with a mark beside it** — it has to be settable: a
  number stored woven has no first digits left to read the system from.
- **The billing address decomposes into cells**, the way a pasted terminal command already did.
  Paste a whole address, correct any cell, and the block underneath is assembled in the order the
  destination country writes it. That block is what a share and an export carry.
- **The weaving controls show what a method does before you choose it**: a green column, an orange
  one, and the weave of the two. Both are made up for the picture — your own value is never drawn
  beside the decoy it is woven with.
- **A phrase can be generated**, with the wordlist and the word count you choose and the checksum
  computed, so what comes out is a phrase a wallet accepts.

### Fixed

- **"Method N" named a different algorithm in the form and in the card.** The card labelled the
  twelve by position in a shuffled list, so its "Method 5" changed on every open. The label is now a
  property of the code; only the ORDER is drawn afresh.
- **The Form selector never switched the fieldset** — choosing bank details or a phrase went on
  showing the card.

### Changed

- **The slow start is measured rather than guessed at.** Five candidates were read and eliminated
  first; what shipped is instrumentation — every command through one wrap, and anything over 750 ms
  naming itself in the per-run diagnostic file.
## [0.96.0] — two windows of one profile no longer overwrite each other

### Fixed

- **An import in one window could be destroyed by an account removal in another, after being reported
  as successful.** VS Code runs a separate extension host per window, and every window of the same
  profile shares one settings store and one keychain. This extension serialised its dangerous
  operations — importing a bundle, applying a sync, removing an account, creating an entry, and the
  startup sweep — within a single window and, until now, no further.

  The failure was silent by construction. Window B's import landed, B was told it had worked, and
  window A's removal then wiped what B had written. The end state was perfectly self-consistent — the
  account gone and nothing of it left — so nothing was ever detectably broken. What was missing was
  the data, and nothing recorded that it had gone.

  Those operations now take a lock that every window of the profile can see. While another window
  holds it, yours **waits** rather than proceeding — the status bar says another window is writing —
  and nothing reports success having done nothing. The startup sweep is the one exception: another
  window holding the lock is that window doing the sweep's work, so it stands aside and tries again
  shortly after, in case that window does not finish.

  **A window that is killed while holding the lock does not block the profile.** The holder says it is
  alive every few seconds, and a lock that goes quiet becomes takeable — so a crash costs the next
  window a few seconds, not a locked vault. A window that is merely slow keeps saying so and keeps
  its turn, however long its work takes.

## [0.95.0] — Monero seeds

### Added

- **A Monero seed can be stored as one.** The wordlist picker gains **Monero (English)** beside the
  ten BIP-39 languages, and a 25-word Monero seed is checked by Monero's own rule rather than being
  taken on trust: the first three letters of each word, CRC-32'd, name which word is repeated as the
  twenty-fifth. A decoy drawn for it is drawn from the same list and matches the same checksum state,
  so neither half of a woven phrase stands out.

  This is the one thing the payment feature shipped without, and the reason it did was good: the list
  is not available as plain data from any package on npm — `monerojs` has none, and `mymonero-core-js`
  and `monero-ts` carry it only compiled into WebAssembly — and a wordlist that is *nearly* right does
  not fail to compile or fail to save. It silently makes a correct seed read as invalid, or an
  invalid one read as correct.

  So it comes from monero-project's own `english.h`, and it is checked four ways: 1626 words, all
  distinct, **all 1626 three-letter prefixes distinct** — the defining property, which any truncation
  would break — and two real 25-word seeds published by two independent projects, whose checksums
  hold only if the list is right, in order, and our arithmetic agrees with Monero's.

  A Monero seed is 25 words, which is odd, so the side-by-side layout is not offered for one — the
  form says why, as it does for any odd count.

## [0.94.1] — the copy that could belong to the entry before it

### Fixed

- **A payment value copied or shown just after switching entries could be the PREVIOUS entry's.**
  The viewer's preview tab is reused: a single click on another entry re-renders it. Reading a
  payment record from the keychain takes a moment, and during that moment the tree is live — so a
  Show or a Copy pressed on one card could be answered from the record of the card it replaced. What
  was drawn into the page was already protected; the **clipboard was not**, so copying a rebuilt row
  in that window put the earlier entry's value there instead.

  Nothing left the machine and nothing was stored wrongly — it is your own other entry, and the
  window is the length of one keychain read. It is fixed at both waiting points now: the record read
  and the confirmation dialog. A card that has been replaced answers nothing at all.

## [0.94.0] — payment instruments

### Added

- **A payment entry can now be READ.** The viewer shows the card or the bank details, a Copy per
  field, and — for anything stored woven — a method picker that rebuilds it. Until now the only way
  to see a saved card was to open it for editing.

  **Nothing stored is written into the page.** Every value arrives separately, on request, and a card
  number is never part of the HTML the window is built from. That rule already governed the form; the
  viewer is the read side of it.

- **A value can be stored woven with a decoy** — the card number, the CVV, the PIN, the IBAN or the
  account number. It is stored as your value and a decoy shuffled together under one of twelve
  methods, and **the method is kept nowhere**: not in the vault, not in a backup, not in the sync.
  Nobody can unweave it but you, from memory, and a forgotten method is a lost value. The form says
  that before you choose, along with what weaving does **not** buy — it stops somebody *reading* an
  open vault, and does nothing against somebody who can try every possibility.

  The viewer's picker shows two rows and **tells you nothing about which is yours**. A wrong method
  answers in exactly the same shape as a right one: a "looks valid" mark here would turn twelve
  methods into one second of guessing for precisely the person this protects against.

- **The CVV, the PIN and an assembled phrase ask a second time before they appear** — the only fields
  in this vault that do, and a deliberate exception rather than an oversight. Asked once per card, and
  again for the next entry; copying asks the same question, because copying is showing.

- **An entry with a woven field cannot be opened for editing**, because the form would have nothing to
  put where the original belongs and saving would weave the woven value a second time.

- **A seed phrase can be stored, and it is stored woven.** Type the phrase, pick its wordlist — ten
  BIP-39 languages, and Monero since 0.95.0 — and the entry keeps your phrase and a second column shuffled together under one
  of twelve methods. The second column is either a decoy generated to be indistinguishable from your
  phrase (same length, same list, and the same checksum state, so neither half stands out) or **your
  own words**: a second real key, if you want one entry to hold two.

  The words themselves are stored nowhere. What the vault holds is the woven sequence, and the method
  is not in it — a forgotten method is a lost phrase, and the form says so before you choose.

  The side-by-side layout appears only for an even number of words, and says why when it does not: it
  pairs two columns of equal length, and half of an odd number cannot make two equal halves. It is
  removed from the list rather than offered and then refused at the end of a filled-in form.

  Reading it back is the viewer's method picker: the words come back as two rows, and nothing marks
  either of them.

- **A payment instrument now has a form to fill in.** Choose card or bank details, and the entry asks
  for the fields that form actually has. A card knows which payment system it belongs to as
  you type the number, and says so — including when the digits do not add up, which is worth checking
  but never stops the entry being saved: people hold cards this build has never heard of.

  The CVV and the PIN are hidden as you type and stay hidden. Unlike every other kind, a stored card is
  never written into the page itself — it is handed to the editor separately, because the page is a
  string that gets built, copied and, when something goes wrong, logged.

- **Retyping an entry as a different form deletes what the old one held, and asks first.** All three
  forms share one encrypted record, so a card retyped as bank details used to leave its number, CVV and
  PIN inside — gone from the form, and still travelling in every sync, backup and export. The
  confirmation names the fields that will go and never shows their values, and it only appears when
  something is actually stored: declining leaves the entry exactly as it was.

- **Duplicate no longer makes a copy that lies about what it holds.** A duplicated entry used to
  inherit every flag that says a secret is stored — a one-time-code menu with no seed, an attachment
  row for a file that was never copied, environment variables that fill in nothing. Worst of all it
  inherited the config key, so the copy became a second answer to one application's key: with the
  original trashed, or after a sync reordered the tree, a running application could be told **"that
  key does not open a config in this window"** by an entry someone made with Duplicate.

- **A share no longer promises an attachment it cannot send**, and **an update that removes a password
  now removes it on the other side.** Attachments and images have never travelled in a share; their
  file names and sizes did, so the entry that arrived showed a file nobody could open. And a sender
  who deleted a password and re-shared the entry as an update left the old credential in place on the
  recipient's machine — the code meant to clear it was calling the one setter that keeps.

- **A half-written entry can no longer claim a secret that is not there — and a failed create no
  longer leaves one behind.** Saving, importing, restoring, accepting a share and creating through an
  agent all write the secret *before* the entry that points at it, and clear a secret only *after*
  the entry has stopped pointing at it. Interrupted at any point, what you are left with is at worst
  invisible and harmless; you never get an entry that shows a field it cannot open — the state that
  used to travel to your other machines. If a create fails partway, whatever it had already stored is
  taken back out, so nothing is left in the keychain that nothing can reach.

  Nine write paths were inverted, four of them able to lose data: a restore, a sync apply, a
  file import (each entry in the file had its own window) and an agent-created entry. Deleting an
  account now records what is going before it wipes the tree, so a crash mid-delete cannot leave
  secrets that nothing names.

- **A ninth kind of entry: a payment instrument.** A bank card, a set of bank details or a hidden
  phrase — three forms of one kind, because they differ only in their fields while the tree, the
  folders, the sharing and the trash treat them identically. A `payments` folder is seeded for new
  accounts, and a folder can be typed to it. This first change registers the kind only; the fields,
  the forms and the viewer follow.

  Until now a card or a seed phrase had nowhere to go but the **notes** of some other entry, where it
  is encrypted but not masked, reaches search, and travels into a share as ordinary text. The data
  was already in the vault — just with nothing handling it as what it is.

- **A payment instrument's values are stored as one encrypted record.** The card number, expiry,
  holder, CVV, PIN and billing details — or the beneficiary, bank, IBAN, account number and SWIFT —
  live in a single JSON record under a single OS-keychain key, exactly as a credential's login and
  URL have since 0.82. It is encrypted at rest, carried by a backup and a restore, and deleted with
  the entry. Nothing reaches plaintext metadata.

  One record rather than one per field, and it is not a shortcut: a card has nine fields and bank
  details seven, and as separate secret kinds that would be sixteen passes through the nine files a
  secret kind touches. Every seam sees one opaque secret; the difference between a card number and a
  CVV is enforced where it has to be observed — the form, the card, the share, the agent filter.

  A value of the wrong type is dropped rather than converted. Turning `4111` into `"4111"` would
  invent a card number, and records arrive from imports, syncs and shares written by other builds.

- **A crash mid-save can no longer leave an entry claiming a secret that is not there.** This one is
  not about payments — it changes how EVERY kind of entry is written, and it was found while planning
  them.

  The rule the plan asked for was “write the secret, then the entry”. That is right when a save ADDS
  something and destroys data when it removes one: clear a password, have the machine die before the
  entry is written, and the entry comes back claiming a password the keychain no longer holds. So a save
  now writes what it adds BEFORE the entry and what it clears AFTER it, and a deletion records its
  tombstone before removing the entry at all.

  What is left in the worst case is a secret nothing points at — invisible, harmless, and now collected:
  a sweep on window open removes keychain leftovers from a deletion that did not finish. It finds them
  through the deletion records, because the OS keychain cannot be listed.

  Restoring a backup and applying a sync had the order backwards in both halves and now do not.

- **A card can be shared, and the CVV and the PIN stay behind.** Handing a colleague a card is the
  point — they need the number and the expiry — and the two fields that are only ever proof the holder
  is present do not leave the vault they were typed into. The woven-field marker goes with them, so the
  recipient's card offers no unweaving of a field they do not have.

  Every other direction carries the whole record, and each is deliberate rather than incidental: a
  backup, a sync and the version history keep the CVV because scrubbing it would mean losing it on a
  restore or a rollback — a card that comes back without half its fields. An external export keeps it
  because an export is a full copy, and it already carries passwords and private SSH keys. Six
  directions, six tests, and both sides of each: the test that a share strips them matters today, and
  the test that an export does NOT is the one that matters in a year.

  An AI agent sees that a payment entry exists and its name, and no field of it — not the number, not
  the CVV, not the IBAN. That surface has no way to read a payment record at all, so it is absence by
  construction rather than filtering.

- **Restoring a backup whose entry id needed sanitising lost the config document.** Present since
  config entries shipped in 0.77.0, and found only because a payment record met the identical bug in
  review. The entry was renamed to a safe id and its document stayed under the old one, so the restored
  config read as empty while the only copy of the file became unreachable. Every other secret already
  followed the rename; the config body was the one omission in a list of nine written out by hand.

- **A payment instrument now survives a sync, and an import that renames its entry.** Two ways it
  could have been destroyed, both caught by review before release:

  A sync would have **deleted every payment record**. Adding a secret kind to the table that drives
  export and import carries it through those for free — and the sync merge is a separate, hand-written
  list. A snapshot that came back from a merge without payments read as *"there are none"*, and the
  import path then deleted the key for every entry. Saving a card and letting any ordinary change
  arrive from another machine would have lost the card, the CVV and the PIN, which exist nowhere else.
  Payments are carried through the merge now, including the case where the other side runs a build
  that has never heard of them.

  And restoring a backup whose entry id needed sanitising **stranded the record**: the entry was
  renamed, its values stayed under the old name, so the restored card read as empty and the only copy
  became unreachable.

  Both are the same shape, and it is worth stating because the next secret kind will meet it: four
  lists have to agree about a kind, and forgetting one does not fail to sync — it deletes. Only one of
  the four is guarded by a test that notices automatically, because that test builds its list of slots
  at run time instead of naming them. It is the reason a third omission was found at all.

### Changed

- **Every SecretStorage key now lives in one module.** The key grammar and the escape that makes it
  unambiguous moved out of the storage manager into `secretKeys.ts`. No key changed — that is now a
  test with hardcoded literals of every key an installed build has ever written, deliberately not
  composed the way the code composes them, because a test that builds its expectation the same way
  cannot fail. A separator changed by one character would otherwise leave every stored secret
  orphaned in the keychain with a green build, which is the worst outcome a tidying change can have.

  The escape exists for a real defect: an entry whose id was `x:sshPrivateKey` once produced exactly
  the key holding entry `x`'s private key, so saving the first one's password destroyed a real key and
  reading it back returned the password. Auditing that boundary now means reading one 120-line file
  instead of a 1100-line class.

### Fixed

- **A stray payment flag could take an established entry's kind away from it — and its password with it.**
  Every kind flag is admitted independently, so a record carrying both `isConfig` and `isPayment` is
  valid and arrives in real life through an import, an external metadata merge, or a sync with a build
  that wrote one of them. Because the new flag was read FIRST, such a record stopped being a config and
  became a payment instrument — and since a payment instrument holds no password, the next save scrubbed
  the one it had. A working config losing its secret through a flag nobody set on purpose. The new flag
  now sits at the BOTTOM of the ladder, so every kind that existed before it keeps precedence, and the
  rule for the tenth kind is written down beside it: a new flag joins the bottom, because adding one
  anywhere else can reclassify stored data.

- **A new kind of entry silently inherited three permissions written as exclusions.**
  `keepsPassword`, `canBurnOnAgentUse` and the form's Secret section are each spelled "every kind
  except these", so a kind added to the list gets all three by default. A payment instrument would
  have carried an invisible, uneditable password slot, been offered a Secret field for it, and shown
  a burn-after-first-use that nothing can trigger — the broker serves no payment field. This is the
  same shape as the config/one-time-code drift fixed in 0.92.0, so the test no longer checks a fixed
  list of kinds against the Secret section; it checks the rule that cannot ever be wrong — a kind
  that refuses to hold a password is never offered one. It caught this on the commit that added the
  kind.

## [0.93.0] — 2026-09-01

**A replaced command line re-splits its arguments.** Duplicate a terminal entry, rename it, paste a
different command — and the argument rows kept the ORIGINAL's. An Antigravity Windows entry cloned
for Linux held `install.ps1`, a pipe and `iex` under a `curl … | bash` command, and the Full command
preview showed a line that was neither the old one nor the new one. It is the line that would have
run.

The defect was a guard, not a missing feature: the change handler bailed out whenever any argument
row had text — which is every cloned entry, the exact case splitting exists for. It reaches the split
unconditionally now, and the confirm that already protected filled rows decides.

**The New-entity heading names the kind.** It said only "New entity". A new entry has nothing to be
named yet, but it always has a kind, and when the folder fixes that kind there is no choice to make
anywhere on the form — so the heading was the only place it could register, and it did not. Adding
six terminal commands in a row now says what each one is.

**The sync summary says what its numbers count.** "pushed 1" after adding six entities reads as a
count of entities; it counts profiles, and one account's vault is one push however much changed
inside it. Both numbers name their unit now.

## [0.92.0] — 2026-08-31

### Added

- **A one-time code can now be attached to any entry, not just a login.** Keys, terminal commands,
  scripts and config files refused to hold a seed until now, on the reasoning that a second factor
  belongs to a login. It does not: a saved `aws sso login`, a deploy script and an SSH key behind a
  hardware token each have one, and there was nowhere in the product to put it.

### Fixed

- **A config entry could have a seed accepted that it had no field to type into.** The rule about
  which kinds carry a one-time code was written in two places — the form's section table and the
  save path — and the two had drifted apart: the save path admitted `config`, the form showed it no
  section. Nothing could catch it, because of the pair only the section table had a test; the module
  that actually decided had none at all. There is now one predicate, read by both, and a test that
  they cannot part company again.

### Changed

- **Retyping an entry to another kind no longer destroys its one-time-code seed.** That scrubbing
  was deliberate while four kinds could not hold a seed, and silent — switch a credential to a
  script and the seed was gone with no warning. Now nothing drops it, and the explicit *Remove the
  stored seed* box is the only way out.

## [0.91.2] — 2026-08-31

### Fixed

- **A folder with no type had no icon either** — which is the state every folder you create by
  hand starts in, and the second half of the blank icons 0.91.1 fixed for `scripts` and `config`.

  The fallback drew `folder`, and that id is not a glyph: VS Code treats it as *"ask the active
  file icon theme"* and hands it the row's address to resolve. Folder rows carry a synthetic
  `dep:` address — they need one for the dependency colour and the arrival tint — which no icon
  theme knows, so the answer was nothing and the row rendered blank. It is a plain codicon now.

  The test that covered the fallback was titled *still gets a folder icon* and asserted the id
  was exactly `folder`, so it pinned the defect in place while reading as though it checked a
  glyph. It now asserts what it always meant: that the icon is one this extension draws itself.
  The same guard is on the entity icons, where the identical mistake would blank a row too.

## [0.91.1] — 2026-08-31

### Fixed

- **The `scripts` and `config` folders had no icon** — the two folders every new vault is seeded
  with. A folder's glyph came from a second switch over the entity kinds, written beside the
  first and with a `default` at the bottom, so the two kinds added after it was written fell
  through it in silence. The entity rows inside those folders had their icons all along; only the
  folder was blank.

  It now asks the entity table for the kind's icon instead of listing the kinds again, which is
  what makes the fix permanent rather than a third entry: the entity table ends in `assertNever`,
  so a ninth kind is a compile error for folders too. Verified by adding one.

  The test that should have caught it was titled *a folder of each type gets that type's icon* and
  asserted only the colour. It asserts the icon now.

## [0.91.0] — 2026-08-31

### Changed

- **The wire contract now states each route's HTTP method, and both sides check it.** The file
  that keeps the extension and the two binaries in step recorded a route's PATH and left its VERB
  to be inferred — for everything except `health` and `configRead`, which had carried theirs from
  the start. That inconsistency is what let the folder listing be filed under `reads`, where every
  client GETs, while the window served it under POST alone: it answered 404 for five releases with
  both sides' tests green, because they could assert they meant the same path and could not say
  anything about the verb.

  Each read now travels as `{ method, path, authenticated }`, like its two siblings. The check is
  on both sides and over the whole table rather than route by route, so the fifth read added
  tomorrow is covered on the day it is added: the extension asserts every read declares `GET`, is
  unauthenticated, and is actually answered by the read router — and, in the other direction, that
  nothing which performs something is. The binary asserts the same declaration against the verb it
  fetches with.

  Nothing on the wire moved: the same paths, the same verbs, the same codes. The contract's own
  `version` therefore stays 1 — what changed is that the file now says what it always meant.

## [0.90.0] — 2026-08-31

### Fixed

- **The whole folder surface was dead in every release that shipped it.** `creds_folders` answered
  `404` from 0.85.0 through 0.89.0, so an agent could not list the folders opened to it — and since
  the ids the other three tools take come from that listing and nowhere else, `creds_create_folder`,
  `creds_edit_folder` and `creds_delete_folder` were unreachable with it.

  The listing was registered in the MCP dispatch, which the window reaches only under `POST`, while
  `contract/broker-v1.json` files `/v1/mcp/folders` under `reads` beside health, aliases and
  entries — so every client GETs it, exactly as the contract says, and every GET fell through to
  404. Both sides carried a test asserting they meant the same PATH; neither could assert the
  METHOD, because the contract has no field for one. The listing now lives with the other reads,
  where it belongs on its own merits: no token, no body, nothing performed, and no secret to reveal
  since a folder holds none. `brokerContract.test.ts` now walks the contract's own `reads` table
  through the read router, so the fifth read added tomorrow is covered on the day it is added.

- **A window that declined a route reported itself as a closed window.** The binary treated "failed
  the health probe" and "passed the probe, then refused the route" as one empty answer, so the
  message was *"No CredsForDevs window answered — N window(s) announced themselves but none is
  listening now, they were probably closed"* about a window that was open, unlocked, and serving
  `creds_list` in the same second. It now says which of the two happened: a window that answers and
  has no such route is a version mismatch, and the sentence asks you to update the extension rather
  than to reopen something that was never shut.

### Added

- **The folder verbs are now driven end to end by `creds-mcp-itest.cjs`** — the real binary, the
  real broker, the real consent modal, and a real `StorageManager` rather than a recording stub.
  Six steps: what the listing shows and what it hides, a folder that reaches the tree under the
  parent it named, a move into a closed branch refused with nothing moved, a rename that lands, and
  the two delete scopes. This is the check that found the 404 above, on its first run.

- **A folder's Agent access cannot be reached by an edit — proven by sabotage, at both layers.**
  The plan for this test predicted one seam. There are three, in series: the tool's schema declares
  four fields and no `mcp`, so a model cannot send one at all; the window narrows the request body
  to three fields; and it narrows again on the way into the node. Breaking either window-side
  narrowing alone stays green because the other catches it — breaking both turns the test red with
  the folder holding the `delete: "any"` it granted itself. The test therefore posts at the broker
  route directly as well as through the binary, because the two layers stop different callers: the
  schema stops a model, and only the window's own narrowing stops a local process.

## [0.89.0] — 2026-08-31

### Added

- **Every button in the UI now has a sentence in the help.** An audit walked all 98 contributed
  commands and all 25 settings against the help corpus. Six had never been described anywhere:
  *Sign Out / Remove Account*, *Reset Google OAuth*, *Server Metrics…*, *Show Signing
  Fingerprint…*, *Accept All from Sender… / Accept All Shared…*, and *Show What Changed* /
  *Revoke Code Access…*. Four more had shipped into articles nobody updated for them: *Burn
  Now…*, *Install SSH Key to System* and *Remove Installed Key…*, *Go to Credential…*, and the
  masking every agent answer passes through — one choke point that replaces an entry's own stored
  values before the response leaves the window, which is the strongest guarantee on that page and
  was not on it.

- **Four articles the catalog was missing** — the Trash (what delete really does, and getting it
  back), bringing in what you already have (`~/.ssh/config`, Bitwarden, KeePass, LastPass,
  Termius, 1Password), checking whether a secret escaped, and copying a secret with the clipboard
  clearing itself.

- **The two grant limits are documented where the token is handed out.** `agentGrantIdleMinutes`
  and `agentGrantMaxCalls` are the only settings that shorten a *Share with Claude Code* token's
  life, and the article that explains the token said nothing about either.

### Changed

- **The help cannot fall behind the menus again.** A new test gives every command a forced choice
  with no default: the help names it verbatim, an alias declares the words the help uses instead,
  or a written sentence declares why it needs no article. The next command added to the manifest
  fails the suite until somebody decides which of the three it is. An alias is itself an
  assertion — rewrite an article and drop the phrase, and it goes red. The same choice is applied
  to every setting, where there is no button to explore in the first place.

## [0.88.0] — 2026-08-31

### Fixed

- **Nothing shared through a vault server could be opened, and the message blamed the sender.** A
  recipient was told *"This share was sent by an extension older than 0.82 and can no longer be
  opened — ask the sender to update CredsForDevs and share again"* for a share sent minutes earlier
  by a sender on the same current build. Updating changed nothing and re-sharing produced the same
  refusal, because the sentence was false in every part.

  0.82.1 began binding a share's label into its ciphertext as GCM additional authenticated data —
  over `fromEmail`, `entityName`, `entityKind` and `createdAt` — and applied it to **every**
  transport. Two of those four are precisely the fields `POST /api/shares` does not take from a
  client: the server stamps the sender from a verified token and the time from its own clock, which
  is the difference between that transport and a shared folder. The recipient therefore recomputed
  a different AAD, and the `format` field that would have said which fields were bound was not
  carried by the server at all. **Server sharing has been broken since 0.82.1 (2026-08-28), not
  since 0.85.0** — before the cutoff the same share failed one line later as *"wrong master
  PIN/password"*, a wrong-PIN message for a right PIN. Folder and git sharing were never affected.

  A share now takes its binding form from the transport: `format: 2` over a folder as before, and a
  new `format: 3` over a vault server that binds only what the server carries verbatim — the two it
  stamps need no tag from the sender, a verified token being the stronger claim. The server form is
  honoured **only** for an item that came off a vault server; off one it would be an AAD that leaves
  `fromEmail` free on the one transport where anyone with write access can choose it. Against a
  server older than contract 2 the sender seals unbound instead, as builds before 0.82 did, so an
  extension updated ahead of its deployment still shares.

  **Shares already sitting in an inbox cannot be rescued** — their AAD includes a `createdAt` that
  no longer exists anywhere. Ask the sender to share them again from 0.88.0.

- **A share arriving with `"format": null` vanished from the inbox** instead of appearing. JSON has
  no `undefined`, and the guard that reads an incoming share accepted the field only as a number or
  as absent, so a serialized null dropped the whole item and the recipient saw an empty inbox with
  nothing to ask about. The server now omits the property rather than writing the null, and the
  guard reads a null as absent.

- **The *label not bound* marker had never appeared on any row.** The tree set it and overwrote the
  same description two lines below. It renders now — and no longer appears on a vault-server share,
  whose label is stamped from a verified sign-in and needs no binding.

### Changed

- **HTTP contract version 2.** A share carries its `format` through `/api/shares`. An extension
  reads the version off the response header it was already receiving and decides how to seal
  before it seals. An old extension is served exactly as before: a client that names no version is
  served by design, and a share it posts comes back in the byte-identical shape it always did.

## [0.87.0] — 2026-08-29

### Added

- **Help: "What an agent can and cannot do"** — the map of the agent surface, taken from the code
  rather than from memory: which of the 16 tools exist, what an agent gets *implicitly* as a
  consequence of another call, and what it will run into and cannot do. The asymmetry it leads
  with: an agent can create an entry and delete it, and cannot rename one.

### Fixed

- **The help could not render a list, and printed `**emphasis**` as literal asterisks** — twelve
  places had been written as though markup were supported. Three constructs now work, escaped
  first and marked up second so the markup can only ever produce the four elements it names: a
  blank line starts a paragraph, a line beginning `- ` is a bullet, and `**text**` is emphasis.

## [0.86.0] — 2026-08-28

### Added

- **An agent can say what a generated secret should look like.** It could name a kind and nothing
  else, so every value the window drew for it was the default 32 characters of everything — a good
  default and a bad only option, because plenty of systems cap the length or forbid symbols. Now
  `creds_create` and `creds_rotate` also take `length`, `lower`, `upper`, `digits`, `symbols`,
  `avoidAmbiguous` for a password and `words`, `separator` for a passphrase. It says what it wants
  and still never learns what it gets: the draw happens in the window, and the consent prompt shows
  you what was asked for.
- **`creds_create` finally takes `port`** — its own description had promised it since the tool
  shipped, and the schema did not offer it.

### Fixed

- **A password with every character set turned off would have been stored as an empty string.**
  The generator answers with `''` when there is nothing to draw from, and nothing above it looked;
  an entry holding "" looks exactly like a working one until somebody uses it. Options are now
  validated before anything is drawn — bounds on the length and the word count, an offered
  separator, and at least one character set — with a sentence an agent can act on rather than a
  silent substitution.

## [0.85.0] — 2026-08-28

### Added

- **Folders are now something an agent can be given.** Four new switches beside the six that
  existed: *create folders*, *rename and move folders*, *delete folders they created*, *delete any
  folder here* — a second ladder over a second object, meeting the first only at "visible". An
  agent lists them with `creds_folders` and acts with `creds_create_folder`,
  `creds_edit_folder` and `creds_delete_folder`. Everything is off until you say otherwise, every
  call still raises the consent modal, and a folder goes to the Trash and nowhere else.
- **An agent can never change a permission**, and that is kept by the shape of the code rather
  than by a check: no request it can make has a field the switches could arrive in. Folder editing
  is the name, the place and the type. A move needs the grant at *both* ends — a folder passes its
  answers to everything inside it, so moving one is a permission change for its contents.

### Fixed

- **Agent access is inherited by one rule now.** Creating was resolved against a folder's own
  switch while everything else climbed the tree, so `creds_list` could hand an agent an entry
  marked creatable and the create call would then refuse it. One rule: an answer given above
  applies below until something gives its own.
- **The contract had quietly lost a route.** `mcpConfigSnippet` was in the generated JSON but not
  in the generator, so the next regeneration would have dropped it — and the binary that reads it
  by name would have fallen back to a hard-coded path without saying so. Restored, with the folder
  listing filed beside it.

## [0.84.0] — 2026-08-28

### Fixed

- **Agent access now really is inherited by everything inside a folder.** It was resolved against
  the immediate parent only, so a project folder opened to agents granted nothing to the entries
  in its sub-folders — which is the shape most vaults have, and it made the switch look broken
  rather than narrow. Inheritance walks up until something answers, so opening a folder opens what
  is under it; a sub-folder set to nothing still closes that branch, and an entry still overrides
  everything above it.
- **A sub-folder's form no longer claims nothing is reachable while its parent says otherwise.**
  It shows what it inherits, ticked, and names the folder the answer came from.
- **The "blast radius" count told you the reassuring number.** It counted direct entries only, so a
  project folder whose entries all live in sub-folders read "0 entries" next to the switch that
  opens all of them. It counts the whole subtree now.
- **An MCP agent could not find this window after a reload.** The broker's listener opened on the
  first *Share with Claude Code...*, a door nobody uses when the agent arrives over MCP — it starts
  `creds-mcp` itself and looks for the announcement that listener writes. A window with entries
  open to agents now opens it at startup; a vault with nothing opened still opens nothing.

## [0.83.2] — 2026-08-28

### Fixed

- **Sync pushed the vault on every press, and a credential's login/URL never reached your other
  machines.** One slot — `fields`, added in 0.82 — was missing from the place that reads a stored
  vault back, so the merge was told the remote had no logins or URLs at all. Two consequences from
  the one line: the merged result never matched the remote, so every cycle rewrote and re-uploaded
  the whole vault (the visible "pushed 1" with nothing changed), and the far side's values were
  dropped on arrival — a field written by one machine was erased by the next machine to sync, and
  never appeared on it. Both are covered by tests that were watched failing first, and the slot
  list is now derived from the snapshot itself, so forgetting the next one turns a test red.

## [0.83.1] — 2026-08-28

### Internal

- **`extension.ts` is 1105 lines, from 5689** (roadmap A1, closed): its helpers live in seven
  feature modules and its 96 command registrations in ten `src/commands/` modules, each behind an
  explicit host interface. Moved verbatim; nothing a command does changed. `entityShape.ts`
  (A4): the eight entry shapes as a discriminated union.

## [0.83.0] — 2026-08-28

### Added

- **Server Metrics…** on a recovery officer's account row (server 0.4.0's `/api/metrics`): the
  server's version and runtime with its support window, uptime, requests by outcome (4xx / 5xx /
  rate-limited), vault reads and writes with the bytes written, how many vaults and pending shares
  the data directory holds and their size, and the free space on that disk — one page, a snapshot,
  for whoever the operator named on the corporate-recovery roster and nobody else.

### Added

- **Install the MCP Server… asks where the agent runs.** It had one answer for a machine with two
  places an MCP client can live: on Windows it was right, and inside WSL it handed over a config
  block naming a `.exe` a Linux shell cannot start — a failure that surfaces later, in another
  program, as "server exited". Pick a distribution and it installs both halves, the Linux one with
  the same published one-liner the *Copy install command…* item hands out, and the block it copies
  names the Linux binary with the Windows one in `env`. Where the binary landed is read from the
  installer's own output rather than recomputed, and the Windows path is translated by asking the
  distribution (`wslpath`) rather than composed as `/mnt/c/...`, which is a default and not a rule.
- The help article **"Running the MCP server from inside WSL"** now walks that flow.

## [0.82.1] — 2026-08-28

### Security

- **A share's label is bound to its ciphertext** (the 2026-08-23 review's last open finding). The
  sender, name, kind and date shown *before* you decrypt are now GCM additional authenticated
  data: edit any of them after sealing and the share no longer opens. A share from an older build
  is unbound — the inbox row and the PIN prompt say so — and opens until 0.85.0; from then on it is
  refused with a request to update the sender.

## [0.82.0] — 2026-08-28

### Added

- **A credential carries a login and a URL** (the owner, 2026-08-28): an *Account* section on the
  form, two readable, copyable rows on the card. Stored **encrypted** — a keychain key of their
  own here, sealed in the vault, the share, the backup and the kept versions, merged across
  machines like every other secret — and never in plain metadata nor in an agent's listing. Shown
  in clear, unlike the password: they are identifiers, so an agent's output is not masked for them.
  The external export writes them as `login` / `url`.

## [0.81.1] — 2026-08-28

### Added

- **Burn Now…** on an entry that carries a lifetime: burn it before its time. Not the Trash —
  the modal says so — the secret, its kept versions and, by tombstone, every synced copy go for
  good, through the feature's one delete path.
- **The viewer shows the lifetime** ("expires in 3 h", "until VS Code closes") in the tree's own
  words — the card is where a person decides whether to extend.
- **The cross-machine burn is now a test, not an argument:** a burn on machine A removes the
  entry, its history and every secret on machine B after a sync, and a machine restoring a backup
  taken before the burn does not bring it back. Plus the burn path itself: no history, no key of
  any kind left.
- **The MCP server works from inside WSL, with no configuration.** An agent usually runs in a
  distribution, where `127.0.0.1` is that virtual machine's loopback and the window's announcement
  files are on a Windows disk — so it used to be told "no CredsForDevs window answered" while the
  window was open on the same computer. The Linux `creds-mcp` now hands the whole session to
  `creds-mcp.exe` through WSL interop and carries its stdio. Nothing new listens anywhere, and the
  consent modal still appears on Windows.
- **Help: "Running the MCP server from inside WSL"** — the new article says what to install on
  each side and in what order, and what each failure sentence actually means.

### Fixed

- **Notes is back on every kind of entry.** The config section's fieldset was never closed
  (since 0.77), so the Notes section rendered INSIDE it — and the page hides the config section
  for every kind but config. A structural test now checks that every fieldset closes and that
  Notes is nobody's child, for all eight kinds in both modes.
- **Edit folder says which folder** — the heading carries the folder's name.

## [0.81.0] — 2026-08-28

### Security

- **Security keys are now bound to `creds-for-devs.localhost`, not to every local page.**
  WebAuthn scopes a credential by RP ID; under the bare `localhost` any local page on any port
  could ask a registered key for this vault's PRF secret. New registrations use the extension's
  own `.localhost` name — loopback by RFC 6761, no DNS setup, measured in Edge 151 with a
  YubiKey. A key registered earlier keeps unlocking under the old name; the first time it does,
  a notification offers a one-touch re-registration, and the old wrap is retired in the same
  envelope write that adds the new one — the vault never has fewer openers, and the PIN works
  throughout. Cancelling a key prompt is final; a refusal lets the unlock try the other name.

## [0.80.7] — 2026-08-28

### Added

- **Restore for folders in the Trash, too** (the owner, 2026-08-28): first on a trashed folder's
  menu, back to where it was deleted from with everything inside it; the creation, reorder and
  change-type items stay off a folder while it is in the Trash. After any restore the tree
  reveals, selects and focuses what came back — expanded, so the place it returned to is seen.

## [0.80.6] — 2026-08-28

### Added

- **Restore, first on a deleted entry's menu** (the owner, 2026-08-28). Moving to the Trash now
  remembers the folder the entry was in; *Restore* puts it back there — or in the account root
  when that folder has since been deleted or is in the Trash itself — and reveals it with the
  green arrival tint. Entries trashed before this version restore to the root. Works on a
  multi-selection, in order.

## [0.80.5] — 2026-08-28

### Changed

- **The help mark in the title bar is yellow** (tails T21/T22 — the owner asked for a yellow
  question mark; a codicon cannot be coloured there, so it is an SVG of its own, in a dark-theme
  and a light-theme shade, the way the green Connect and DB icons already are).
- **The RP ID claim in the code is corrected** after the tails T2 measurement: on Edge 151 with a
  YubiKey, creds-for-devs.localhost resolves to loopback, is a secure context and works as a WebAuthn
  RP ID with the PRF extension. The bare localhost RP ID stays for now; its replacement is
  security-tail item 1, whose cost is re-registering every key, and that is the owner's decision.

## [0.80.4] — 2026-08-28

### Fixed

- **The viewer's Agent access frame no longer floats mid-column.** With nothing in Additional
  the two grid rows split Main's height between them and parked the frame halfway down; the
  first row is now Additional's own height and the second takes the rest, so the frame sits right
  under Additional — and at the top when there is nothing above it (the owner, 2026-08-28).

## [0.80.3] — 2026-08-28

### Changed

- **One click previews, a double click pins — the editor's own model** (the owner's call after
  0.80.2: the restore "brakes — two seconds to open — and remembers every other time"). The
  twisty-restore machinery of 0.80.1/0.80.2 is gone entirely: no re-created rows, no reveal, no
  timer. A single click selects the row and shows the entry in ONE shared preview tab that the
  next single click reuses (ten clicks on ten entries leave one tab); a double click pins that
  preview into a tab of its own, or opens one when nothing is previewed. The preview keeps focus
  in the tree, so keyboard navigation and the second click of a double click land where they
  should. A click superseded while the keychain answers shows nothing; a double click that lands
  while the first click is still loading arrives pinned. The workbench's double-click toggle on a
  row with a twisty is left as it is in every tree.
- **The viewer's Agent access frame sits in the second column**, under Additional — the viewer
  never grows a third column (the owner, 2026-08-28). The form keeps its third column at
  three-full-column width.

## [0.80.2] — 2026-08-28

### Fixed

- **Double-clicking an entry really leaves its twisty alone now** (tails T11, second attempt).
  0.80.1 put the remembered state back by refreshing the row — and the owner's tree showed it
  restoring nothing. Verified in VS Code's source: a refresh keeps an existing node's expansion
  (`PreserveOrCollapsed`) and the `collapsibleState` is read only for a NEW node. The row is
  therefore *re-created* — its id carries a generation count, the workbench refreshes the parent,
  and the row comes back as the memory says, still selected. The toggle cannot be prevented
  (`expandOnDoubleClick` is not an extension's to set), only undone.
- **Three columns no longer squeeze into the two-column width** (the owner, 2026-08-28: "far too
  narrow — you ran three into the same width"). A column keeps the width it has on a full
  two-column page (628 px); the page widens by exactly one column and one gap when the third
  one comes, and the third column appears only when the window can hold three full ones —
  below that, Agent access sits under Additional, as before.

### Changed

- **The viewer's agent access is its own frame** — the same colour as the form's Agent access
  section — in the agent column: the switches' summary, the CLI command rows (T23a) and, read-only,
  every other live door (T24b: code-access key, open Remote Bridge, WSL relay). It used to be the
  first rows of Main. The form and the viewer now share one group grid (`groupsGridCss`).

## [0.80.1] — 2026-08-28

### Added

- **The MCP section's footer names every OTHER door an agent has to this entry** (tails T24b).
  The six switches cover the broker's own actions; a CLI alias, an open Remote Bridge, the WSL
  agent relay and a config's code-access key are doors with their own lifecycles, and until now
  the one place a person reasons about agent access did not mention them. The form now lists
  whichever are live, each with a *manage…* link to the command that owns it — and shows
  nothing when none is, so the footer never becomes noise.

### Changed

- **Double-clicking an entry no longer flips its twisty** (tails T11). VS Code's own
  double-click toggle expanded or collapsed the history/dependency rows under the entry every
  second open. The click handler now remembers the row's state on the first click and puts it
  back after the viewer opens; the arrow is the only thing that expands a row.
- **Folder descriptions are underlined** (tails T30, the owner's yes). A tree description is
  plain text with no styling API, so the underline is written into the text itself (a combining
  low line after each character); entity descriptions — hosts and users a person copies by eye —
  are untouched, and search never sees the marks. Right-alignment is not possible: the API
  places descriptions inline after the label.

### Internal

- `extension.ts` shed the keyring warning and Save-As helper into `keyringWarningHost.ts` and
  `saveTextAs.ts`; the form's host half (mount, generate, door commands) moved to
  `entityFormHost.ts`. The size ratchet tightened to 5845 lines.

## [0.80.0] — 2026-08-27

### Added

- **A `config` folder in the default set.** Config entities shipped in 0.77.0 and the starter
  folders never learned: a brand-new account and every scaffolded project folder got db, vpn,
  ssh keys, ssh connections, passwords, terminal and scripts — and nowhere typed to put a config.
  Both take one list, so one line fixed both; the new test checks the list against the KIND list,
  because the old test pinned "seven folders" and passed straight through the gap. Existing
  accounts are deliberately untouched — the seed never re-runs over a vault someone has arranged.

### Added (viewer)

- **The viewer wears the form's framed groups.** Three coloured frames — *Main*, *Dates & history*,
  *Read this from code* — with the colours taken from the edit form's own section catalog, so the
  same group wears the same colour on every kind and on both pages. A kind with no code story gets
  two frames, never an empty third.

### Added (form)

- **The passphrase takes a word count** — 4 / 5 / 6 / 8 / 10 words, default 6 — beside the
  password options, clamped the same way. The palette's *Generate a secret* stopped claiming
  "20 characters" for a generator that now draws 32.
- **The generators take orders.** The password button used to draw 20 characters from all four
  classes, and nothing could ask otherwise. Now: length 6 / 8 / 12 / 16 / 32 / 64 (default 32 —
  a deliberate change to what an unattended click produces) and the four character classes as
  checkboxes, all on by default; all four off is refused with a sentence, never an empty draw.
  The key button offers Ed25519 (first, default), ECDSA P-256/384/521 and RSA 3072/4096 — the
  weaker options labelled as what they are, and RSA-2048 still deliberately absent. Every offered
  type round-trips through the extension's own SSH parser before it is called a key.
- **Buttons look like buttons.** *Generate password*, *+ Add argument*, *Split pasted command*,
  *Paste a QR image* and their siblings wore a secondary fill that sits within a few percent of
  the panel background on dark themes — they read as plain text. Action buttons now wear the
  primary palette; *Cancel* stays secondary and gains a visible border, because a dismiss action
  should read differently from a do action, but never invisibly.
- **Checkboxes you can see.** The native checkbox at webview defaults is nearly invisible on dark
  themes: checked now paints the theme's action colour (`accent-color`), and the boxes grew to
  15px, which is what thickens the border on the UNCHECKED state. The per-switch Agent-access
  colours are untouched.
- **A revision viewer names the version on its own line.** "version replaced at <date>" was glued
  to the entry's name in the title and read as part of it; it is a subtitle now, with the "at".

### Added

- **A missing tool becomes an offer, not a dead end.** Connect over SSH on a machine with no ssh
  client and the extension used to open a terminal that immediately said "command not found";
  the VPN path said "install it" and left you to find out how. Both now check first and offer to
  install: a modal names what is missing, and Yes opens a visible terminal running the
  platform's own recipe — `Add-WindowsCapability`/winget on Windows, apt on Linux, opening with
  `sudo apt update && sudo apt upgrade -y` there by explicit choice. The recipe table covers
  ssh, WireGuard, OpenVPN, the four DB CLIs and git; a machine without apt is told the command
  and that it needs adapting, never guessed at.

### Fixed

- **Editing a config no longer turns its code access off.** The form rebuilds an entry's
  metadata from its inputs and knew nothing of the code-access key's hash, so an ordinary
  rename wrote the metadata wholesale and the hash died — every `creds config` call refused
  from that moment, with nothing saying why. The write path now carries it through while the
  entry stays a config; changing the kind still retires the key deliberately, the same scrub
  sharing does. Found while building the attachment stamps below.

### Added

- **The two files exempted from the 800-line ceiling can no longer grow.** `extension.ts` had
  gone from 3,078 lines to 5,876 behind its own `eslint-disable` — the rule written to stop the
  next 3,000-line file blessed the file it was written about. `npm run ratchet` (now in CI)
  compares each exempted file against a checked-in baseline and fails when it grew; the baseline
  moves only downward, and only through `--update`.

- **Built-in help — the yellow question mark.** In the view's title bar (which now says just
  *CredsForDevs* instead of the name twice). Every feature as an article in one fixed shape —
  *what it is, why, how to set it up, how to use it, what can go wrong* — with the least
  self-explanatory ones first: *MCP logs*, *Install…*, agents over MCP, config entities, the
  CLI, the Remote Bridge, the WSL relay, corporate recovery, the printed code… A search box at
  the top, breadcrumbs and Back, the ± zoom, and a language switch (English, Russian, Ukrainian,
  German, Spanish) remembered for the help pages only — untranslated articles show English with
  a note rather than disappearing. English and Russian ship complete; pictures come later, the
  slots are there.

- **The listing is complete again — and this time a test keeps it that way.** The README had
  drifted three release lines behind the extension: zero mentions of MCP or config entities, a
  command section written when there were 47 commands (there are 90+), 13 of 23 settings. New
  sections cover config file entities, agents over MCP, the CLI/bridge/WSL commands, recovery
  (the printed code and the corporate break-glass), the capability filters, the Trash and the
  scans; the settings tables gained their eight missing rows. And because this exact drift was
  fixed once before (2026-08-24) and recurred, `listingCoverage.test.ts` now fails the build on
  the commit that ships a command or setting past the README — naming exactly what is missing.

- **Agent access gets its own column when the screen affords one.** On a wide window (1500px+)
  the edit form is three columns — Main, Additional, Agent access; at two columns the MCP block
  sits under Additional exactly as before; in one column the order is Main, then Additional,
  then Agent access. CSS placement over one markup order, so nothing about the form's content
  moved.

- **The config editor colours as you type — and JSON stopped being one colour everywhere.** The
  script body's overlay editor (type in the box, read the coloured layer) now covers the config
  *Contents* box too, with the Format select as its language. And the shared highlighter learned
  the split that carries a data file: KEYS wear their own colour, distinct from string values —
  JSON, YAML, TOML, INI and .env — the way VS Code itself colours the same document. One
  highlighter serves the form's editors, the viewer's code rows and the *Read this from code*
  panel, so they cannot drift; a test pins that stripping the colours re-yields exactly the text
  that would be saved.

- **A stored file is a described row, not a masked secret.** The viewer used to render an
  attached file as a password-style input full of dots. Now: the file's name (dark orange,
  slightly larger — one shared style on both pages), its size, and when and by whom it last
  changed; images add their pixel dimensions and the edit form shows the stored image as a
  preview beside the same metadata line. The stamps are written when the FILE changes — the
  entry's own "last changed" moves on every edit, so showing it for the file would lie — and
  entries stored before the stamps existed say "not recorded", never a guess.

### Changed

- **The MCP tree icon is a pentagon now.** An entry opened to agents used to wear its kind glyph
  over a five-stripe band — and on a credential that glyph is a padlock, which read as a lock
  state, not a kind. Per the owner's design: a regular pentagon whose five edges are the five
  switch colours, clockwise from the upper-left (green) edge, an unlit switch's edge grey; the
  centre dot in the history blue keeps the "has previous versions" signal. Entries with no agent
  access keep their normal codicons, untouched. The generated set shrank from 140 files to 20.

### Added

- **Text zoom on every page.** Two magnifier buttons beside Save (the form) and Copy All (the
  viewer): each press scales the page's text 10%, up to five steps either way, with the offset
  shown (`+3`). The value is the setting `credSshManager.uiScale`, so it syncs to your other
  machines and every open CredsForDevs page follows it at once — the press is reported, the
  setting is the truth, and no two pages can show two sizes.

- **The tree reads in layers.** A blank separator row now sits between accounts (VS Code's tree
  offers no real separators — the row is inert: no menu, no command, never at an edge). The
  account row's inline plus is gone; in its place the row counts what lives there:
  **entries / in the Trash / shared**, zeros written out, with the same numbers spelled in the
  tooltip. *New Entity* and *New Folder* left the view's title bar — with no target folder they
  could only ask, and the folder context menu is where they already work. The obvious-verb
  commands (backup, restore, lock, unlock, import, export, auto-lock, MCP logs…) carry codicons
  now — the palette and title bars show them; VS Code does not render icons in dropdown menus,
  and that limit is recorded rather than fought.

- **Agents can learn how code reads a config.** `creds_config_snippet` — a new, read-only MCP
  tool: call it with a config entry's id for the language catalog, again with a language for the
  exact code to paste and the file it goes into ("Program.cs, before builder.Build()."). It
  serves the same twenty-language catalog the viewer renders, byte-identical by test, and only
  for entries whose switches already show them to agents. The listing now says
  `codeAccessEnabled`, so an agent tells you to run *Enable Code Access…* instead of pretending
  it could mint the key — it cannot, and the tool's own description says so.
- **"Enable CLI Access" finally leads somewhere you can see.** The viewer shows the entry's CLI
  aliases as ready-to-copy commands — `creds ssh prod-db`, `creds db …`, the verb following the
  kind — beside the Agent-access block, with a line saying what the command can and cannot
  reach. Until now the mint succeeded and nothing anywhere showed the result.
- **The filter understands capabilities.** `has:totp`, `has:cli`, `has:env`, `has:code-access`,
  `has:deps`, `has:attachment`, `has:image`, `is:ephemeral`, and `mcp:visible` /
  `usable` / `rotate` / `create` / `delete-own` / `delete-any` — combinable with each other and
  with free text (`aws has:totp mcp:usable`). The MCP predicates answer through the same
  resolver the tree badge uses, folder inheritance included, so the filter and the badge cannot
  disagree. An unrecognised filter is NAMED on the search row rather than silently matched as
  text, and the predicates read metadata only — the "secrets are never searched" rule extends to
  them by construction. Inside a name-matched folder, text search still shows everything;
  capability filters deliberately do not, because a folder's name proves nothing about a child's
  capabilities.

### Fixed

- **Clicking a search result no longer cancels the search.** The filter box hid the moment focus
  left it, and the hide handler — unable to tell that from Escape — put the previous (usually
  empty) filter back: the tree un-filtered itself exactly when you clicked what it had found.
  The box now stays open while you work with the results; Escape still restores what was
  filtered before, Enter still keeps the term. Closing the search with a row selected reveals
  that row in the full tree and briefly tints it, so you keep your place.
- **A new arrival shows itself.** An accepted share, an imported bundle, a freshly created entity
  or folder is revealed in the tree and glows green for five seconds — "it worked" and "here it
  is" are one event now. The tint rides the same decoration channel as the dependency colours
  (one provider, so they cannot flicker over each other) and briefly outranks them.

- **The SSH command row stopped naming `C:\Windows` when it does not have to.** On a forwarding
  connection the viewer showed the full built-in OpenSSH path — needed only because the MSYS `ssh`
  that Git for Windows puts on PATH cannot open the agent's named pipe. The extension now probes
  which `ssh` the PATH actually resolves first: when it is already the built-in (the modern-Windows
  default), the command is the plain `ssh …` a person can paste anywhere. When the full path still
  has to be used, a second row — *SSH command (any machine)* — carries the same flags behind the
  bare word.
- **The image zoom zoomed, instead of letterboxing.** The zoom set both width and height to a
  square; the column clamped the width and the leftover height became empty bands that read as a
  broken, height-only zoom. It now drives width only — height follows the picture, and the column
  caps the box.
- **Attachments and the stored image moved into an *Additional* frame on the right** — the side and
  colour the edit form keeps them on.
- **The viewer's columns were half their old width.** The read-only viewer grew a second column in
  0.77.0 (the *Read this from code* panel) and kept the 640px body cap from its one-column days,
  while splitting into two columns at a 1000px window — so it split exactly where it had no room,
  and a config body wrapped mid-word (`"W arning"`). Both pages now take one shared width constant
  (1280px), and a test fails if either page ever gets a private number again.
- **Copy All moved to the top of the viewer.** It was the page's last element, which on a config
  entry put the one whole-entity action underneath up to 320px of scrolling code sample. It now
  sits beside the title.
- **The snippet panel's copy button copies the snippet.** It posted `field: "snippet"` to a switch
  with no case of that name, so it copied nothing and the page said "Nothing to copy — the field
  is empty" beside a visibly non-empty snippet. It now copies the snippet exactly as shown — the
  language and variant picked in the selects ride along, so C# stays C# on the clipboard. The
  button also wears the same copy glyph as every other copy button: it had re-drawn its own,
  under a comment claiming it reused the shared one.

## [0.78.0] — 2026-08-27

### Added

- **Paste a QR code to fill in a one-time code.** The seed field asked for an `otpauth://` URI or a
  base32 secret, and that text is the one thing you often cannot get: **Google Authenticator exports
  only as a picture** (*Transfer accounts → Export accounts*), and Microsoft Authenticator exports
  nothing at all, in any form. Snip the QR with `Win+Shift+S`, press `Ctrl+V` in the entry form, and
  the seed is in the field.

  It reads both kinds: the QR a service shows at enrolment, and a whole Google Authenticator export —
  every account in one picture, listed by issuer so you can pick the one this entry is for. A
  counter-based (HOTP) entry is refused **by name**, because a second copy of one advances a counter
  the first then no longer matches. A picture with no QR in it, or a QR carrying something else, says
  so instead of quietly storing rubbish — and a poster that happens to read as valid base32 is never
  mistaken for a seed.

  The reader is written from the standard rather than taken from a package: **the extension still has
  zero runtime dependencies**. Forty-one real payloads — the app stores, a device sign-in page, a
  café's wi-fi and menu and business card, a SEPA transfer, a UPI payment, a poster campaign, a
  calendar invitation, Ukrainian and Japanese text, and Google exports — are decoded in the test
  suite from pictures that are variously tiny, zoomed, inverted, blurred, noisy, cropped to the edge
  and rotated by 7°, 33° and 90°.

- **Choose whether a one-time code travels with a share.** Sharing an entry that has a TOTP seed now
  asks once, as a checkbox that starts unticked: tick it and the recipient can produce codes for that
  login too, leave it and everything else is shared while your second factor stays here. The question
  only appears when something in the selection actually has a seed.

- **Config files live in the vault now.** `appsettings.Development.json`, `.env`, and their
  relatives cannot be committed, so they are passed between developers by hand and lost regularly —
  and losing one costs days, because nothing describes what was in it. `dotnet user-secrets` solves
  "do not commit"; it solves neither "hand it to a colleague" nor "do not lose it".

  A **Config file** is its own kind of entry, with a format (JSON, `.env`, YAML, XML, TOML, INI) and
  a file name. Its contents are stored as a **secret**, like a password: never in plain metadata,
  never handed to an agent. A body that does not parse is still saved — configs get pasted in
  halves, and a vault that refuses unfinished work is a vault people keep a copy of on the side —
  but you are asked first, and the row stays marked `!!!` until it parses.

  The editor has two tabs. **Raw** is the document. **Fields** lays every value out as a row you can
  edit without hunting through braces, and it is a view over the raw text rather than a second copy
  of it: editing one row changes that one value, and your indentation, your blank lines and your
  comments are exactly where you left them.

  **Read it from code.** Enable code access on the entry and a key is minted, copied to your
  clipboard and shown once — the vault keeps only a hash, so it cannot be read back. Put the key in
  `CREDSFORDEVS_KEY`, and `creds config <key>` prints the document for your application to read at
  startup. The entry's viewer shows the code to do it in **twenty languages**, with a version picker
  where it matters (.NET 6+ against .NET Framework, ES modules against CommonJS). For .NET that
  plugs straight into `IConfiguration`; for the rest it hands you the parsed document.

  **Write config file here…** puts it on disk for the tools no provider covers — `docker compose`,
  Vite, `dotnet ef`. It refuses a path git tracks, and asks about one git does not ignore.

  **Show what changed** reports which KEYS a colleague added, removed or moved since the previous
  version — not "the config changed", and not a line diff of a reformatted document. And if a file
  of the same name is still tracked in your repository, saving says so: storing it here does not
  remove it from git, and believing otherwise is the failure this feature exists to prevent.

  **Share one with a colleague** and the document goes with it, sealed like any other secret. What
  stays behind is the access key: it was minted for your vault, and the recipient enables code
  access themselves and gets their own.

## [0.77.0] — 2026-08-27

### Security

- **A crafted entity id could write a file outside the extension's key directory.** Four places
  build a file name out of vault data — the materialised private key, the VPN config, the
  per-entity `known_hosts`, and a script body — and an id such as `x/../../../../evil` resolved
  clean out of `keys/<pid>/`. The prefix some of them add (`script-`, `known_hosts-`) stops the
  obvious `../` and nothing more, because the prefixed segment is simply popped by the `..` that
  follows it.

  **Accepting a share was never a way in** — every accepted entry is given a fresh local id, on
  purpose — but **import and restore write an envelope's nodes with their own ids**, so a backup
  file someone is talked into importing, or a sync location an attacker can write to, puts an
  arbitrary id into the tree. Connecting to that entity then writes its private key wherever the
  id says.

  Every one of those names now goes through `safeFileComponent`, which cannot produce a
  separator and appends a digest of the original whenever it had to rewrite anything — so two
  different ids can never collapse onto one file, which would be the worse bug: two entities
  sharing a key file is a connection authenticating with the wrong credential. An ordinary uuid
  is passed through untouched. `vpnCommand.ts` had been sanitising its own name for this reason
  since it was written; the other four sites had not.

- **A caller with no token could make the window raise unbounded consent dialogs.** The CLI alias
  route (`creds ssh prod-db`) carries only a NAME, and names are not secret — so the consent modal
  is the whole of its authorization, which makes the RATE of modals a security property rather
  than a nicety. Twenty unauthenticated calls raised twenty dialogs: enough to make the editor
  unusable, and — the dangerous half — enough that the twentieth is the one somebody clicks
  through to make it stop. Now one prompt may be in flight at a time and at most five a minute,
  spent when **asked** rather than when answered, since a caller whose dialog is never answered
  has still consumed the window. Token calls are deliberately not throttled: a caller holding a
  real token was already consented by a human who chose to, and punishing them for a local
  process's behaviour would turn a defence into an outage.

- **A `creds` token never falls back to a discovered window.** The endpoint files that let a
  terminal find a window by name are readable — and forgeable — by anything with write access to
  the storage folder, and the health probe only proves the far end claims our service name, which
  a forger would. A token therefore always dials the port carried inside it, and an integration
  test now fails the moment somebody adds a helpful fallback that would deliver a bearer secret to
  whoever wrote the file.

- **The Depends-on picker had the same `</script>` break-out, in new code.** The picker's
  browser program interpolates the folder list, the entity names inside it, the colours in use
  and the saved rows into the entity form's one `<script>` element — with raw `JSON.stringify`,
  which leaves `<` untouched. A folder or entity named with that sequence closed the script
  early and the rest of the form's code was parsed as markup.

  Reachable exactly as the first one was: those names come from a **synced** vault, a colleague's
  shared entry, or a restored backup.

  Fixed the same way, and this time the cause is fixed too. `webauthnPrf.ts` also carried its
  own hand-rolled copy of the escape — correct, but a duplicate sitting one import away from the
  shared one — and now uses `jsonForScript` like everything else. A new test
  (`scriptInterpolation.test.ts`) scans the whole source tree and **fails, naming the file and
  line**, on any `${JSON.stringify(…)}` interpolated into a template literal that is not on a
  short list of named, justified exceptions. This defect had been written three times by three
  different hands; it is now a red test rather than something a reader has to notice.

- **A stored value containing `</script>` could break out of the entity form's page script.**
  The form embeds three lists — command arguments, script variables and port forwards — into
  its inline `<script>` as JSON. `JSON.stringify` escapes quotes and backslashes and leaves
  `<` alone, but an HTML parser ends a script element at `</script>` wherever it appears,
  string literal included. A value carrying that sequence therefore closed the script early
  and the rest of the form's own code was parsed as markup.

  These values arrive from a **synced** vault — a colleague's shared entity, or a restored
  backup — so this was never limited to text you typed yourself. The page's CSP
  (`script-src 'nonce-…'`) stopped an injected `onerror` from running, but `style-src` is
  `'unsafe-inline'`, so an injected element could still cover the form; and either way the
  form stopped working, because half its script had become text.

  Every `<` in those literals is now escaped as `\u003c` — still valid JSON, and it closes
  `<!--` at the same time. The escaper (`jsonForScript`) sits beside the shared HTML escaper,
  and all three places that interpolate into a page script now go through it: `webauthnPrf`
  was already doing this inline, and the entity viewer was safe only because the value it
  passes is a constant icon — safe by content rather than by construction. Found by a test
  written while covering the module, and the test fails against the unfixed code.

- **Vault format v4 — roll the extension out to every machine before any of them syncs.**
  A v4 file is written the next time a vault is saved, and a build older than this one
  cannot read it (*"Unsupported backup version: 4"*). Reading v3 and v2 keeps working
  forever, so no vault has to be converted by hand — but one updated laptop syncing to a
  shared folder locks out every colleague still on 0.58.x, exactly as the v3 step did.

  What v4 changes: **the envelope header is now bound to the encrypted payload itself.**
  The header (format, version, KDF and the owning account) is plaintext, and until now the
  only thing protecting it was a separate signature — a check the code had to *remember* to
  run. Forgetting it is not hypothetical: it is precisely the MAC-healing defect fixed on
  2026-08-25, where a tampered file was decrypted, merged and re-signed, and the fresh valid
  signature made the tampering look legitimate. Binding the header as AEAD associated data
  turns that from a branch into a property: on a shared folder, a file whose `account` has
  been rewritten to name someone else now fails to decrypt at all, in the cipher, whatever
  any caller remembered to check. The signature is still written, because it lets a reader
  spot tampering without unwrapping the master key.

  Two things are deliberately **not** bound, and both are load-bearing: the unlock **wraps**,
  because adding or removing a security key rewrites them around the same master key and must
  never re-encrypt the payload; and **shares**, because colleagues legitimately append those
  to a folder envelope. Binding either would turn an ordinary action into apparent tampering.

### Added

- **Corporate recovery — a quorum of colleagues can open a vault whose owner is gone.** When the
  operator of a Cred Vault Server names recovery officers (at least three, any two of them acting
  together by default), every vault on that server also seals its key so that quorum can open it.
  The organisation's recovery key is split with Shamir's scheme at setup and then destroyed: no
  single person holds it, the server never sees it, and each officer's share lives sealed under
  their own PIN or YubiKey in their own vault.

  **You are told.** Enrolment happens automatically and without asking, which is exactly why the
  extension is obliged to say so: a notice the first time, a *Corporate Recovery…* page listing the
  officers, the key fingerprint and every recovery that has ever happened on that server, and a
  refusal to seal anything to a key that is not the one this machine pinned. A silent escrow is a
  backdoor by shape even when it is legitimate by intent, and this one is not silent.

  A recovery re-keys the vault it opened — the point is that its owner is gone — and is written
  into a record every officer can read.

- **A printable recovery code — the third way into a vault.** Until now a vault had two openers and
  both lived with one person: the PIN in a head, the security key in a pocket. Lose both and the
  data is gone, which is correct against an attacker and a disaster for the owner. *Set Up Recovery
  Code…* mints `RC1-XXXXX-…` — 30 symbols of Crockford Base32, **150 bits exactly**, with a
  checksum that names a mistyped character locally instead of letting it arrive as "wrong code" —
  and wraps the vault's master key under it, beside the PIN and every registered key. The page that
  shows it has a Print button and **no way to copy it**: a clipboard is read by clipboard managers,
  sync tools and screenshot pipelines, and this is the factor that has to outlive the laptop. It is
  shown once, stored nowhere, and generating a new one retires the old printout.

  *Unlock Vault (Recovery Code)…* is a command of its own rather than an option in the unlock
  picker, and that is the design rather than an oversight: in the case this exists for, the vault
  still *has* a PIN wrap and key wraps — it is their holder who no longer has the PIN or the key —
  so no automatic branch would ever reach the code. Listing paper beside the daily factors would
  also teach people to reach for the paper. After it opens the vault it offers a new PIN
  immediately, and that costs no second gesture from someone who has no other factor left to give.

- **Install `creds` on a remote host from the entity's own context menu.** The bridge asks a person
  to run `creds` on a machine that may never have had it, and until now the honest answer to "so
  how does it get there" was to build it and copy it by hand. *Install `creds` on the Host…* uses
  the connection the entry already describes: one probe (does it have `creds`, what architecture,
  what OS, can it download at all), a confirmation showing the **exact command** that will run —
  this puts a binary on a machine that is not yours — then the published installer, with progress
  and the resulting path. Three things are deliberate. It cannot hang: the command runs with stdin
  closed and `install.sh` uses `sudo -n` where there is no terminal, because a plain `sudo` over a
  non-interactive `ssh` waits for a password nobody can type — the same shape as the bridge's
  missing `BatchMode`. It does not believe the exit code: `curl … | sh` reports the *shell's*
  status, so a 404 body fed to `sh` exits 0 having done nothing, and success is read from the
  installer's own line instead. And it resolves the credential through the shared path, so it works
  for a password entry and not only a key one — the distinction that made the bridge quietly
  useless for exactly the hosts it existed for.

- **You can take back a share nobody has accepted yet** — `CredsForDevs: Withdraw a Share You
  Sent…`. Until now this was impossible rather than merely missing: an inbox on the vault server
  is keyed by the RECIPIENT, so the sender had no way to learn the id of the thing waiting there.
  The server now keeps the sender a **receipt** — what, to whom, when, and no ciphertext, because
  the sealed payload should exist exactly once.

  It matters most for a secret set to burn on first use: that has no deadline, so your copy could
  be gone while the pending share stayed live in an inbox you could not reach. Once the recipient
  has accepted or declined you are told **that**, not a comforting "done" — and pointed at the
  only move left, which is to rotate.

- **The vault server can tell an out-of-date extension so.** Every response now carries the
  server's contract version and the extension sends its own. If a server ever stops serving this
  version you get a sentence saying to update — instead of a `401` about a token that was never
  the problem. A server that has merely moved ahead is mentioned once, not once per sync.

  Built while nothing is broken, which is the only time it can be built: on the day a response
  shape changes, every old extension is already installed with no way to say what it speaks.

- **The WSL relay raises itself.** `CredsForDevs: Set Up the WSL Agent Relay` turns it on and
  offers to add the one `export SSH_AUTH_SOCK=…` line your shell needs; after that the relay
  starts whenever a key is loaded into the agent and stops when the last one is unloaded or the
  window closes. Nothing outlives the window — measured: killing the `wsl.exe` does kill the
  relay inside the distribution, and the socket it leaves behind is reclaimed by the next start.

  Off unless asked for (`credSshManager.wslAgentRelay`), because it widens the agent's reach
  from one Windows user to every process in that distribution running as you.

  The export line is the one part the extension cannot do for you, and the reason is worth
  knowing: VS Code's environment collection is a single namespace for every terminal of a
  window, and a Windows terminal needs the agent's named pipe where a WSL one needs the relay's
  unix path — there is no per-shell scope, and a Windows variable does not reach the
  distribution at all unless it is named in `WSLENV`. So it goes in the shell's own rc, once,
  and the command writes it there for you rather than shipping a mechanism that half-works.

- **The SSH agent, from inside WSL — `creds relay`.** Everything else in the CLI crosses into
  Windows by re-executing itself, because a call is one short exchange whose arguments are names.
  `ssh` is not that: it opens `$SSH_AUTH_SOCK` and speaks a binary protocol over a connection it
  holds, and the agent is a **named pipe** — a Windows kernel object the Linux side cannot open at
  all. So the same trick moves down one level: a unix socket inside the distribution, and one
  Windows child per accepted connection.

  `git commit -S` and `ssh` inside WSL now use a key that never enters WSL. Every signature still
  raises the consent dialog on Windows, per key and per use. The address is resolved on every
  connection, so unloading one key and loading another is picked up without restarting the relay.

  The whole design was measured with throwaway scripts before any of it was written — including
  that WSL interop pipes do not corrupt binary, which is the assumption everything rests on. The
  test that guards it drives the real `ssh-add -l` and `ssh-keygen -Y sign`/`-Y verify` **inside
  WSL**, and is skipped with a printed reason rather than silently when there is no WSL or no SDK.

  It widens the agent's reach and says so: a named pipe is reachable by one Windows user, a unix
  socket by every process in that distribution running as you. The relay is opt-in, never starts
  itself, and the dialog on Windows remains the gate.

- **A diagnostics channel you can actually attach to a bug report.** Until now the only output
  channel was the agent broker's, and every other failure — a sync that could not decrypt, a
  backup that could not be written, a transport that timed out — was a toast. A toast is right
  for interrupting you and useless afterwards: it is gone by the time anyone asks what it said.

  There is now a **CredsForDevs** output channel, and beside it a file per run at
  `logs/{date}/creds-{time}-{pid}.log` in the extension's storage folder. **CredsForDevs: Show
  Diagnostics** opens the channel and offers to copy the file path. Old runs are swept after
  two weeks, and a whole day folder goes at once so the folder never fills with empty ones.

  **No secret reaches it, and that is structural rather than a filter.** The log takes a source
  and a message; it holds no vault, no keychain handle and no way to obtain one, so a secret
  could only arrive if something formatted one in deliberately. A test drives the real failure
  messages against a vault whose every secret is a distinctive marker and greps the output for
  each of them.

- **Generate a secret instead of inventing one.** The form's Secret section makes
  passwords and passphrases; the SSH key section makes an Ed25519 pair. Strength is
  reported in **bits**, not as a coloured bar — a bar tells you how a designer felt.

  The passphrase list is exactly **256** words, which is what makes "eight bits per
  word" true rather than approximately true; the optional capital and trailing digit
  exist for sites that demand them and are deliberately not counted as strength.

  A generated key pair is drawn in the editor and saved straight to the keychain.
  `ssh-keygen` cannot do that — it writes a file by definition — and with *Add to SSH
  Agent* the key is then used without ever becoming one.

- **Import what you already have.** `~/.ssh/config`, and CSV or JSON exports from
  Bitwarden, 1Password, KeePass, LastPass and Termius. The file's content decides how
  it is read, so a misnamed export still imports; nothing lands before you have seen
  the count and what will be skipped; and every skipped row is listed with its reason
  rather than dropped in silence. Everything gets a fresh id, so an import can never
  overwrite what was already there.

  **KDBX is not read, on purpose.** KeePass's own database is Argon2-encrypted and
  Argon2 is not in Node, so a half-right implementation would be worse than none.
  KeePass exports CSV, which imports fine.

- **A health report.** Reused passwords (the finding nobody sees by eye, and the one
  that turns one breach into several), passwords under 60 bits, private keys in
  `~/.ssh` with no passphrase, and plaintext credentials in a workspace `.env` — with
  the `creds://` reference that fixes those.

  All of it runs on your machine. The one exception is opt-in and asks again each run:
  with `credSshManager.breachCheck` on, it can ask Have I Been Pwned whether a password
  appears in public breaches. What is sent is the **first five characters of its
  SHA-1** — one bucket out of a million — and the bucket is matched here, so the
  service cannot tell which password was asked about.

  No finding ever quotes the value that caused it: the report is meant to be pasted
  into a bug, and a report containing a password would be the leak.

- **The keyboard and the first five minutes.** `Ctrl+Alt+P` jumps to any credential by
  name across every account — matching exactly what the tree filter matches, so it can
  no more find a password by its value than the filter can. Plus bindings for filter,
  copy password, connect and lock; a welcome view and a four-step walkthrough for a
  clean install, which until now showed one "Search" row and nothing else; and a
  status-bar item for the lock, which is the state that decides whether background sync
  runs at all and could previously only be discovered by trying something.

- **An SSH agent that asks before every single use — and Git commit signing with it.**
  *Add to SSH Agent* on a stored key serves it from this window's memory over a socket
  of its own, and `SSH_AUTH_SOCK` is set in every terminal opened afterwards, so `ssh`
  and `git` find it with no configuration. The `0600` file the extension used to write
  for `ssh -i` stops existing: *Connect SSH* on an agent-served key passes no `-i` at
  all.

  Every use opens a dialog naming the key, its fingerprint and **what is being signed** —
  an SSH login as a named user, or a Git commit — because "a key is being used" is not
  a decision anybody can make. Allow once, allow that key for ten minutes (a push signs
  and authenticates in one breath), or deny. Every request is written down.

  *Copy Git Signing Config* gives you the `gpg.format ssh` lines with the public key
  inline, so Git signs commits with a key that exists in no file.

  Two things that were measured rather than assumed, and are why the feature works:
  the real `ssh-add -l` and the real `ssh-keygen -Y sign`/`-Y verify` — the exact
  mechanism `git` uses — are driven against the agent on Windows and on Linux/WSL in
  `npm run itest:ssh-agent`. And on Windows the signing config points `gpg.ssh.program`
  at the **built-in** OpenSSH: the `ssh-keygen` Git for Windows ships is an MSYS build
  that cannot reach a named pipe, and without that line Git fails to sign with nothing
  naming the cause.

  A key with its own passphrase is refused, with the `ssh-keygen -p -N ""` command that
  fixes it — OpenSSH uses bcrypt_pbkdf, Node has no implementation of it, and guessing
  at a KDF in a credential manager is the wrong kind of clever.

- **One-time codes (TOTP).** Paste an `otpauth://` URI or a base32 secret; the viewer
  shows the live code with a countdown, and the tree gains *Copy One-Time Code*. Steam
  Guard's five-character variant included. The seed is a secret like any other — OS
  keychain, synced inside the encrypted envelope — and **the webview never receives
  it**: what the panel is sent is the six digits, which expire on their own.

- **`creds://` secret references and *Run with Secrets*.** Write
  `creds://you@corp.com/prod-db/password` where a value would go in a command argument
  or a script variable. Running it resolves the reference into the child process's
  environment **only** — the command line carries `"$CREDS_REF_1"`, not the value, so it
  is not in the process list — and every appearance of that value in what the process
  prints is replaced with a `<CREDS_MASKED:NAME>` marker that names which secret it was, including one split across two writes.

  This is the half that was missing: a script's variables already avoided the script
  file, and the extension could only *warn* that a body might print them, because a
  normal terminal hands the child straight to the renderer and we never saw a byte.

  A reference that could mean two entities is refused, naming both, rather than quietly
  picking one — entity names are not unique, and a folder path disambiguates. The
  terminal it runs in has no PTY, so interactive prompts and progress bars behave as
  they do when piped; *Run in Terminal* is unchanged for those.

  The agent broker's `script` action masks what it returns too, which closes the same
  hole on that side. The broker's `env` verb stays, now documented as the weaker option
  rather than the only one.

- **Share with Claude Code…** — an AI coding agent can now use an SSH credential without ever
  receiving it. Right-click an SSH entity, and the clipboard gets a paste-ready snippet: a grant
  token and the two commands an agent runs. It can execute a remote command (stdout, stderr and the
  exit code come back) or ask VS Code to open the interactive terminal for you.

  The agent never sees the password or the key. It has a token, and the token buys one thing: this
  window, which already holds the credential, runs `ssh` on its behalf — the password riding that
  child's environment through the same askpass mechanism Connect has used since 0.42.0. There is no
  endpoint that returns a secret, and no response shape with a field one could travel in.

  The token carries the broker's own loopback port, so the CLI reaches the exact window that minted
  it — no discovery file to go stale, no confusion with a second window. It lives in memory only:
  closing or reloading the window ends it. The first call asks you to Allow or Deny and shows the
  command about to run; after that calls are silent, but every one of them — allowed, refused or
  failed — is a line in the new **CredsForDevs: Agent Access** output panel. Only your Allow counts
  as you being present, so a long agent run never postpones auto-lock.

  Bounded on purpose: 256 KB of output per stream, 30 s per command (raisable to 120 s), 8 at a
  time, and every child killed when the window goes.

### Changed

- **Vault format v3 — and every machine must be updated before any of them syncs.**
  A v3 file is written automatically the next time a vault is saved, and a build older
  than this one refuses it with *"Unsupported backup version: 3"*. That is a harder
  edge than the v1→v2 step, which only happened when somebody deliberately registered
  a security key: this one needs no action at all, so one updated laptop syncing to a
  shared folder can lock every colleague still on 0.43.x out of their own vault.
  **Roll the extension out to everyone first, then let anyone sync.** Reading v2 keeps
  working forever, so no vault has to be converted by hand.

  What v3 changes, and why it was worth a format bump:

  - **The payload key comes from HKDF instead of scrypt.** scrypt is deliberately slow
    because it guards a PIN a person chose; running it over a 256-bit master key buys
    nothing and cost a measured **240 ms of frozen editor** per vault read or write —
    on every sync cycle, on the single thread VS Code uses for typing. Reading a vault
    went from **256.3 ms to 0.21 ms**. PIN-bound derivations stay on scrypt, where the
    slowness is the whole point.
  - **The envelope MAC now signs the encrypted payload, not just the header.** v2
    signed `format`, `version`, `account` and `wraps` — everything except the
    secrets — so anyone who could write to a shared folder could splice an older
    legitimate payload back in, leave the header alone, and the integrity check still
    said it was fine while the vault silently reverted to pre-rotation passwords. No
    key, no PIN, no security key needed. Demonstrated before and after:
    v2 answered *ok* to a swapped payload; v3 answers *bad*.

- **The listing describes the whole extension again.** It had drifted: terminal-command entries,
  environment-variable bindings, dated snapshots, starting and stopping a VPN, attachments,
  auto-lock and `Clone…` had all shipped without ever reaching the README, and the settings table
  listed 6 of 13 settings while the command list named 29 of 47. The first screen is now a table of
  everything the extension does — a Marketplace visitor has about two sentences of patience and one
  question — with the design rationale kept below it rather than in front of it. `qna` points at
  GitHub issues instead of the Marketplace's own channel, which nobody watches; `keywords` gained
  the features people actually search for. `categories` stays `["Other"]` deliberately: VS Code
  has no security or productivity category, and filing a credential manager under "Snippets" or
  "AI" to appear in a browsable list is mis-filing.

### Fixed

- **The entry form now says which entry it is editing.** The heading read *Edit entity* over forty
  fields; two windows open on two entries of the same kind were told apart only by the tab title,
  which is the first thing a wide editor group truncates. It now names the entry and shows its kind.

- **A one-time code could still be missed when the metadata and the keychain disagreed.** The
  question about sharing a seed was raised from the plaintext "this entry has one" flag, so an entry
  whose seed was stored but whose flag never got set was never asked about — and a question that is
  never asked is a silent *no*. The flag is now believed where it vouches for a seed and checked
  against the keychain where it does not. The mirror case is closed too: a flag with nothing behind
  it can no longer travel as a claim, because what is sent is derived from the seed actually read.

- **A shared entry left its one-time code behind — and claimed it had not.** The sending half never
  read the TOTP seed, while the receiving half had always been ready to store one, so sharing an
  entry with a second factor delivered everything except the second factor. Worse, the "this entry
  has a one-time code" flag travelled regardless: the recipient got a row offering *Copy One-Time
  Code* on an entry that could not produce one. Both halves are fixed together, and the seed now
  travels only when you tick the box (above); when you do not, it is not even read.

- **The Remote Bridge menu item said "Open" while a bridge was open.** The command toggled; the
  title did not. Somebody looking for *Close* found nothing, and had to click *Open Remote Bridge…*
  on an already-open bridge to discover the choice hidden behind it — which is the project's own
  rule 8 in miniature: an action that changes state must show the state it is in. In a tree the only
  place that can live is the row's `contextValue`, so an SSH row now carries `:bridged` or
  `:nobridge` and exactly one of *Open Remote Bridge…* / *Close Remote Bridge* is offered. Two
  tokens rather than one, following the `:agenton` / `:agentoff` pair already here: a single flag
  would leave the open item needing "ssh AND NOT bridged", which shows **both** items on any row
  whose value is stale. The tree refreshes on open, on close, and — the case that matters — when a
  bridge ends by itself, so a dropped network takes the row back to *Open* instead of leaving
  *Close* offered for something that no longer exists.

- **A security review of corporate recovery, and the seven things it found.** The cryptography
  itself came through clean — the field arithmetic was checked exhaustively, the secret sharing's
  secrecy measured, no key or nonce reuse, no weak randomness. Every defect was in the wiring
  around it, and two mattered enough to say plainly: the feature's central defence (pinning the
  organisation's recovery key, so a substituted one is refused rather than trusted) existed in the
  source and was never called, and the break-glass session key was taken from the server on trust,
  so a compromised server could have collected a quorum's shares and rebuilt the organisation's
  key. Both are closed, along with five others: a key could be published for a ceremony that never
  happened, a recovery never checked the vault it opened belonged to the person it authorised, an
  accepted share took its shape from the server's plaintext instead of the sealed copy, one
  malformed contribution could abort a recovery that had a real quorum in it, and reconstructed key
  material survived every failure path instead of being wiped.

- **Removing your last security key retired the printed recovery code without saying so.** The
  removal re-keys the vault — that is the whole point, so the removed key stops opening future
  copies — and a re-key mints a fresh master key. A registered recovery code cannot come along:
  re-wrapping the new master under that code would need the code, and it lives on paper and
  nowhere else. So the code was correctly discarded and nothing said a word. The vault stayed
  openable, nothing failed, and the only thing that broke was the owner's belief that the page in
  their drawer still worked — which they would have discovered on the one day it mattered. The
  removal now warns **before** it happens, and offers a fresh code to print immediately after.
  Master-key rotation also moved into one place (`vaultRekey.ts`) instead of being inlined in the
  two branches that had already drifted apart in what they carried over.

- **A vault whose only non-PIN opener was a recovery code was misfiled by "Snapshot Vault".** The
  backup write path picks its mode by what is already in the file, and asked "is there a security
  key wrap" — written when a security key was the only other kind there was. A vault holding a PIN
  and a printed code answered no, so it was written as a self-contained PIN backup, and that path
  replaces the wraps wholesale: the printed code's slot would have been destroyed with nothing
  failing and nothing warning. The question is now "is there any wrap that is not the PIN", so the
  next kind added fails safe without anyone having to remember this code exists. Found while
  building the feature above, fixed with the failing test written first.

- **The remote install downloaded the script and then closed the pipe it arrived on.** The command
  was `curl … | sh < /dev/null`: the redirection wins over the pipe, so the shell read an empty
  stdin — which is where the *script* was arriving — executed nothing, exited, and curl died
  writing into a closed pipe (`curl: (23) Failure writing output to destination`). Both
  requirements were real and they collided on one file descriptor: the installer must reach the
  shell, and the shell must be unable to wait for input, because `sudo` over a non-interactive
  `ssh` waits forever otherwise. A file separates them — the script is downloaded, run from the
  filesystem with stdin closed, and removed unconditionally afterwards. The test that should have
  caught this asserted `< /dev/null` was *present*, which is how an assertion can be confident and
  be about the wrong property; it now checks that the script does not arrive on stdin **and** that
  stdin is closed, as two separate things. Found on a live host, which is the only place it could
  show.

- **A form emptied itself whenever you left its tab.** Press `+`, type a name, go and open a file to
  look up the password you were about to paste, come back — and every field is blank. It reads as
  the form clearing itself on focus change, and nothing in the extension ever ran: a webview panel
  created without `retainContextWhenHidden` has its page DESTROYED by VS Code the moment its tab
  goes to the background of its editor group, and rebuilt from the options it was opened with on the
  way back. Both the entity form and the folder form did this. They now keep their contents, from
  one shared options object so the two cannot drift apart on it again. The state is deliberately NOT
  persisted through VS Code's webview `setState`, which would write it to disk: these inputs hold
  plaintext passwords and private keys, and a vault that never lets a server see plaintext does not
  leave it in workspace storage to keep a form tidy. The trade this makes is that a typed-in secret
  now lives in the page until the tab closes rather than dying when it is hidden — so locking the
  vaults closes any open form, and says that it did, because auto-lock measures idle time against
  vault activity and typing into a webview is not vault activity.

- **The Remote Bridge could not authenticate, and said it was open anyway.** Four defects with one
  symptom, found on a live password-authenticated host. The bridge resolved one credential kind of
  four — a stored key — and passed `undefined` for a key file, a password and no-credential-at-all,
  so the entity that needed it most got an `ssh` with nothing to authenticate with. Its argv also
  set no `BatchMode`, and that is what turned a refusal into a hang: `ssh` waited at a password
  prompt on a pipe, forever, with a live process and an established connection. The socket check
  that would have caught it collapsed "no socket" and "this host has no `stat`" into one word and
  wrote the result to an info log — twice, before anyone noticed. And the window announced
  `Bridge open` before any of that had been checked. The credential resolution now lives in one
  place (`sshExecAuth.ts`) shared with the agent exec path, the bridge argv carries the same
  `BatchMode` / `NumberOfPasswordPrompts` pairing an exec does, an absent socket is reported to the
  person as the bridge being down and names authentication as the cause, and a structural test
  fails if anything that spawns a non-interactive `ssh` resolves a credential by hand again.

- **The Remote Bridge setup block did not say which machine it belongs on.** The block is safe to
  paste — only the `export` runs, everything else is a comment behind `#` — but the instruction
  saying to paste it *on the remote host* lived in the notification beside the button, and that
  notification is gone the moment the button is used. What survives the copy is six lines and a
  cursor in whatever terminal is in front of the person; on Windows that is PowerShell, which
  answers `export: The term 'export' is not recognized as a name of a cmdlet`. The block now opens
  by naming the destination entity and saying that pasting it locally achieves nothing, both as
  `#` comments — a comment in PowerShell and in POSIX sh alike, so the wrong shell shows the answer
  rather than only an error about a word it does not know.

- **Agent forwarding was a flag with nothing behind it.** The *Forward the SSH agent* checkbox
  put `-A` into both command builders, and on Windows it forwarded nothing — for two independent
  reasons, neither of which shows an error. The extension launched the `ssh` first on `PATH`,
  which wherever Git for Windows is installed is an MSYS build that **cannot open a named pipe**
  (`Bad file descriptor`) — and the agent listens on a named pipe on Windows. And `SSH_AUTH_SOCK`
  was published through VS Code's environment collection, which reaches **terminals**; a process
  the extension spawns never saw it.

  An `ssh` that cannot find an agent does not fail; it authenticates another way and forwards
  nothing. The unit test asserting `-A` was in the argv stayed green the whole time, because a
  sent flag says nothing about the receiver.

  Both halves are now decided in one place and applied **only when the entity asks to forward** —
  nobody is moved off their own client, and nobody's connection quietly acquires this agent as its
  **authentication** agent when it never asked. A Windows install without the built-in client
  falls back rather than failing to spawn. Asked for with no key loaded, the audit channel says
  so. The check that has teeth drives the real client against the real agent, and asserts the
  negative half too — that the client `PATH` would have given cannot reach it.

- **The context menu keeps up with the keychain.** Three ways the tree's cached per-entity
  flags could go stale, all found by an adversarial review of the 0.57 work and each now a
  test. A password saved in a **second window** of the same profile left this window's
  *Copy Password* missing until an unrelated edit — the extension now listens for the
  keychain change. Two flag refreshes running at once **raced**, and the walk that finished
  last won, so a slow one begun before an edit could put pre-edit flags back; refreshes are
  serialized and coalesced. And the revision cache was keyed by entity id alone while the
  password cache was keyed by account and id, so **two profiles holding the same entity id**
  (what a restore produces) showed one profile's versions under the other's row.

- **A share that fails to save no longer blames your PIN.** A storage failure part-way through
  importing an accepted share was reported as *"does not decrypt with that PIN"*, sending the
  reader back to retype a PIN that was correct while the real error was never shown.

## [0.76.0] — 2026-08-27

> A security, leak and performance pass over everything the MCP work added. Six findings, one of
> them serious, all fixed and each reproduced before it was. The full write-up is
> [research/SECURITY_REVIEW_2026-08-27.md](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b/research/SECURITY_REVIEW_2026-08-27.md).

### Fixed

- **A rotation could return the new secret to the agent.** The whole design of rotation is that
  nobody sees the value — and its last hole, named in its own design notes, is the far side's own
  output, because a statement can be composed to print what it was given. The masker was supposed
  to close that. It masked two fields *by name*, `stdout` and `stderr`, and the rotation answered
  in a third one called `output`: a `SELECT '{{creds:new}}'` appended to an `ALTER USER` came back
  in plaintext. Every string field is masked now, and the integration test's stub echoes what it
  is given, so the check has teeth instead of proving that nothing echoed.

- **Creating an entry could file it in the wrong folder, silently.** Folder names carry no
  uniqueness rule here, and `creds_create` picked the first match — so two accounts each with a
  "Servers" folder open to agents would put a production credential in whichever was reached
  first, until the day it was the other one. It refuses now and names the collision.

- **Listing what an agent may see cost 1000 keychain reads.** Measured on a vault with 200 entries
  opened to agents: five cross-process reads each, most of a second per call, on a route that
  raises no prompt and is therefore not rate-limited. It is cached now and forgotten the moment
  anything in the vault changes — including, correctly, by a change that lands while the list is
  being built.

- **The Install button verified nothing.** `install.sh` has refused a checksum mismatch since it
  was written; the button inside the extension, downloading the same binary from the same release
  for the same person, did not check. It does now — and a release that publishes no checksum says
  so out loud rather than skipping in silence. The MCP server's release publishes one.

- **MCP logs could not open a long history.** A fortnight of a busy agent measured at 42,000 rows
  and 10.2 MB of HTML. It shows the most recent 2000 and says how many older calls are still on
  disk.

- **An entry name from an agent had no length limit** beyond the request size, so a name could be
  sixty thousand characters — a confirmation prompt with its buttons off the screen. 200 now.

## [0.75.0] — 2026-08-27

### Added

- **Show Entry by id…**, in the ⋯ menu. An agent that lists your entries quotes an id with each,
  and that id is the one thing that names an entry unambiguously — and the one thing the tree
  filter cannot find, because the filter searches what a row says out loud and an identifier is
  deliberately not among them. So this is not a search: it resolves the id across your unlocked
  accounts and reveals the row. The filter is cleared first, because a filtered tree may not
  contain the row at all and revealing one it is not offering does nothing, silently — which
  would read as the id being wrong.

- **An agent can ask this window to MAKE the secret**, rather than supplying one. `creds_create`
  and `creds_rotate` both take a `secretKind` — *password* or *passphrase* — and the value is
  drawn here, so it never enters the agent's context. That is how every other call in this
  product works, and it is now the recommended path for creation too; supplying a value is for
  the one case where the agent already holds it because it provisioned the thing.

- **A fifth filter in the MCP logs: Could not generate.** The other half of the same question, and
  the more useful half. Certificates, TOTP seeds and SSH key pairs are not made here — each is
  refused by name, with the reason, and every refusal is recorded. Each one is a place where an
  agent's next move is to make the value itself: a run of them followed by agent-supplied secrets
  is the leak this product exists to avoid, visible before it happens rather than after.
  - The refusals say what to do instead — a certificate comes from an authority, a one-time-code
    seed from the service you are enrolling with, an SSH key pair needs its public half installed
    on the far side, which is a different operation from a longer password.
  - A word that is not a kind at all gets a different refusal listing the vocabulary. A typo and a
    policy are different problems, and only one of them is worth explaining.

### Changed

- The README now describes what an agent may do and what it can never receive; the architecture
  diagram carries `creds-mcp` and the agent; and `research/module_extension.md` documents the
  whole MCP surface — the five rungs, the three route prefixes and why they are prefixes, the
  three orderings a rotation depends on, and where the generators stop.

## [0.74.0] — 2026-08-27

### Added

- **An agent can store a credential it just made.** It provisions a host, it holds the access key,
  and `creds_create` puts it in your vault without interrupting you for a form.
  - **It does not choose where.** A folder is open to creation only if you turned its *Agents may
    create entries* switch on, and that set is the whole of what an agent may choose between —
    given a free choice it would make one, and the one it made would be wherever seemed
    convenient. With one folder open it needs no argument; with several it must name one of
    yours; with none it is refused and told which switch to turn on.
  - **A typed folder dictates the kind.** A database folder holds databases, so an entry an agent
    called something else is made as what the folder accepts — which is the same rule that applies
    to you.
  - **The entry is marked as agent-created**, and the narrow delete permission keys on exactly
    that mark. Without it, *Agents may delete what they created* would cover nothing at all.
  - Nothing can be created inside the **Trash**, whatever its switch says: the entry would be
    invisible the moment it existed.

- **A fourth filter in the MCP logs: Secrets from the agent.** This is the one call in the whole
  product where a secret travels *toward* the vault — everywhere else the window holds the value
  and the agent never sees it. That trade is real and the answer is not to pretend otherwise: the
  journal counts them, by name and by date, so it stays visible instead of becoming a habit.

### Fixed

- **An optional tool argument was required.** A parameter with no default is marked required in
  the schema an MCP client reads, so `creds_create` without a `folder` — the ordinary case, when
  only one folder is open — failed to bind and reached the model as "an error occurred". Found by
  the integration test, which is the only place a real client speaks to the real binary.

## [0.73.0] — 2026-08-27

### Added

- **An agent can delete — to the Trash, and nowhere else.** `creds_delete` moves an entry out of
  the vault and into the Trash; there is no argument that would delete permanently, and no way to
  ask for one. That is what made this permission grantable at all: the objection to letting an
  agent delete was that deletion has no undo and travels by sync to every machine, carrying the
  version history with it — and a destination that is a folder answers all of it.
  - **The narrow scope means what it says.** *Agents may delete what they created* covers exactly
    that: an entry you made yourself is refused, and the entry has to carry the mark this product
    puts on agent-created records. Reading that switch as a plain yes/no would have let an agent
    bin a production key on a permission you granted for tidying up after itself.
  - **An entry an agent may USE is not one it may delete.** Different rungs, checked per action —
    the same rule that keeps a rotation off a permission granted for a read-only query.
  - The prompt says **move to the Trash**, not "delete". They are different promises and you are
    approving the second one. The answer to the agent says `restorable: true`, so it can tell you
    the same thing.
  - It is a route of its own rather than another verb under the use prefix, because deleting is
    not a use of a credential: nothing is connected to, nothing is run, no secret is touched.

## [0.72.0] — 2026-08-27

### Added

- **MCP logs**, in the ⋯ menu: every call an AI agent made to this window — when, what, which
  entry, and what it was told. Three filters: **Everything**, **Refused** (what it asked for and
  did not get — a switch that is off, a prompt you declined, a prompt nobody answered), and
  **Secrets replaced** (every rotation; the value passed through this window and never through
  the agent).
  - **It is not a second store.** The broker already writes one line per call to disk — a file
    per run, a folder per day, swept after a fortnight — so this is that record, filtered to the
    calls that arrived through MCP. History between sessions comes free, the sweep already works,
    and no second place appears that could disagree with the first.
  - Every audit line now says **which door a call came through**: a bearer token you copied, a
    CLI alias, or an MCP client. Filtering by the verb would have been wrong — `query` is a verb
    all three can send.
  - A rotation that was **refused** counts as a refusal and not as a replacement. That is the
    only reading which leaves the "Secrets replaced" number worth trusting.
  - A refusal is matched against the broker's own error codes rather than by looking for the word
    "denied" — a refusal reads `consent_timeout`, `not_supported`, `too_many_requests` and half a
    dozen more, and a view that caught only the obvious one would under-report the exact thing
    somebody opened it to count.

## [0.71.0] — 2026-08-27

### Added

- **An agent can rotate a secret without ever seeing one — old or new.** The problem looks
  unsolvable at first: to run `ALTER USER app IDENTIFIED BY '…'` somebody has to know the new
  password, and if the agent composes that statement then the agent knows it. So it does not
  compose it. It writes a **placeholder**:

      ALTER USER app IDENTIFIED BY '{{creds:new}}'

  The window generates the value, substitutes it, runs the statement, snapshots the old value into
  that entry's history, and stores the new one. The agent is told it worked, with the new secret
  masked out of whatever the statement printed.
  - **The far side changes first.** Only a statement that actually succeeded updates the vault —
    and a non-zero exit code inside a perfectly successful call counts as failure, because a
    database refusing `ALTER USER` answers exactly that way. The other order leaves you holding a
    password the server never accepted, which looks like a working entry until you try it.
  - **The prompt shows the placeholder, not the value.** You approve the *shape* of the statement —
    what it changes and where. Displaying the generated secret would put it on your screen, in any
    screenshot, and in this window's own audit line.
  - **It needs a higher switch than using does.** Rotation asks for *Agents may replace the
    secret*; running a command asks for *Usable by agents*. A rotation cannot ride in on a
    permission you granted for a read-only query, and the refusal names the switch you would have
    to turn on.
  - The placeholder is deliberately **not** `creds://…`, which already means "the value stored
    today" everywhere else in this product. One spelling meaning both is the kind of ambiguity
    discovered by somebody rotating the wrong thing.
  - A database's password lives inside its connection string; a rotation rebuilds that string with
    the new password and **everything else exactly as you wrote it** — host, port, database,
    options.

### Fixed

- **"That action does not apply here" read as "no window has your entry".** `not_supported` and
  `not_found` share HTTP 404, and the MCP server was deciding which windows to keep asking by the
  status alone — so asking a VPN entry to run a query walked every open window and finally
  reported that none answered. It reads the error code now. Found by the integration test, which
  is the only place the two halves meet.

## [0.70.0] — 2026-08-27

### Added

- **An agent can now USE a credential it was opened to — and still cannot read one.** Seven new
  tools on the MCP server: run a command on a host, run a query on a database, run a saved command
  or script, open a terminal for you, bring a VPN up or down, and put a credential into your
  terminals as the variable you configured. Each one goes to a running window, which holds the
  secret, uses it, and answers with the result.
  - **Two gates, and they are not the same gate.** The entry's *Usable by agents* switch says an
    agent may ask at all — off by default, and off for every entry that existed before the feature.
    **The consent prompt still asks you, every single call**, showing the real entry and the real
    command. Turning a switch on pre-authorises nothing.
  - An entry that is closed is refused **before anybody is asked**. A prompt raised for something
    the switches already forbid is how a person learns to click Allow without reading.
  - The refusal names the switch — *"orders-db is not open to agents for use. Turn on Usable by
    agents…"* — so the agent can tell you what to turn on instead of reporting a mystery. An entry
    id this window does not serve is a plain "not found", and the id is not echoed back.
  - The tools tell the model that you will be asked, and to make one call rather than twenty. A
    model that does not know that writes a worse plan — and twenty prompts is how consent stops
    meaning anything. There is a test for that sentence being present in every description; it
    caught three that were missing it.
  - `creds_export_env` answers with variable NAMES and never values, the same rule the CLI's `env`
    verb has always kept.

### Fixed

- **The broker's request handling had grown a copy of itself.** The MCP action route was written
  as a copy of the alias route's body reading; both are now one function, along with the refusal
  wording, in `brokerRequests.ts`.

## [0.69.0] — 2026-08-27

### Added

- **An MCP server, so an agent can see what you opened to it — and nothing else.** `creds-mcp` is
  a separate binary (Native AOT, Windows and Linux, x64 and arm64, its own `mcp-v*` release) that
  an MCP client starts as its own process and speaks JSON-RPC to. Install it from the ⋯ menu:
  **Install the MCP Server…** downloads it into this extension's own storage — not onto your
  PATH — and puts the configuration block on your clipboard.
  - Its one tool, `creds_list`, answers the first rung of the ladder: the **non-secret half** of
    every entry whose *Visible to agents* switch is on. Name, kind, folder, host, user, port, and
    for a database a connection string **with the password removed**. There is no field in the
    shape a password, a private key, a VPN config or a one-time-code seed could travel in, and no
    request that asks for one.
  - **An empty list is a permission state, not an empty vault.** Nothing is visible until you turn
    a switch on for that entry — including every entry that existed before this feature — so the
    server is told to say that to the model rather than let it guess.
  - It asks **every open window** and merges, because the same vault unlocked in two windows would
    otherwise be listed twice and an agent would conclude there are two databases.
  - "No CredsForDevs window is open" and "nothing has been opened to you" are told apart. They
    call for opposite next moves, and an agent that could not tell them apart would confidently
    give the wrong advice about whichever it guessed.
  - Notes are **not** included — only that a note exists. Notes moved out of plaintext metadata
    into the keychain in 0.20 and are stripped when you share an entry, so the product treats them
    as a secret everywhere else; this is not the one place that stops being true.
  - Nothing in the **Trash** is visible, whatever it was granted before it was deleted.

- **Install `creds` (terminal CLI)…** in the same menu, from the same machinery. The decisions
  behind it had been written and tested for months and never wired to anything.

### Fixed

- **A deleted entry's card no longer advertises its permissions** — carried over from 0.68.0's
  fix, now also true of everything an agent can ask for: the read route resolves access through
  the same road the tree row and the card take.

## [0.68.0] — 2026-08-27

### Added

- **The tree shows agent access, in five colours, on the row itself.** An entry an agent may
  reach carries a small ladder under its icon — green *visible*, cyan *usable*, amber *may
  replace the secret*, purple *may create*, red *may delete* — the same five colours as the
  switches in the form and the bar on the card. Lit up to whatever the entry actually resolves
  to, inheritance and all.
  - **Only where there is something to say.** An entry no agent can reach — which is every entry
    until you say otherwise — keeps the editor's own icon exactly as before. The stripes appear
    where they mean something rather than as a band across a tree that has nothing to report.
  - **The Trash is not exempt from itself.** A deleted entry's row shows no access, because a
    deleted entry grants none.
  - This costs the row's one icon slot, so the seven kind glyphs are now drawn by this extension
    rather than taken from VS Code's set — for those rows only. There is no second slot: a tree
    row has one icon, one label colour and a two-character badge, and the label colour and the
    badge already belong to dependencies.
  - The icons are generated, committed, and painted from `package.json`'s own contributed
    colours, so the tree, the form and the card cannot drift apart. `npm run icons:mcp` redraws
    all 140 of them; a test fails if the extension can ask for a file the generator did not
    write, or if one is left behind that nothing reads.

### Fixed

- **Looking up a node walked the whole profile.** `getNode` was a linear scan, which was fine
  while it answered one question at a time and stopped being fine the moment a tree row asked one
  per repaint: a folder of 300 entries in a vault of a thousand nodes is a million comparisons
  per keystroke in the filter box. It is a map now, built with the cache entry that already
  exists.

## [0.67.0] — 2026-08-27

### Added

- **Folders have a form now, and it is where agent access is inherited from.** Editing a folder
  used to be an input box with its name in it, because a folder had nothing else to say. It has
  something else to say now: the same six Agent-access switches an entry has, applying to every
  entry in the folder that has no answer of its own — *including entries created there
  afterwards*, which is the whole reason folder settings exist.
  - The form says how far the switches reach before you touch one: *"…each of the 12 entries in
    this folder that has no answer of its own, and everything created here afterwards."* A folder
    setting is the one place here where ticking a box grants something to entries nobody is
    looking at.
  - **Not set stays not set.** As on an entry, opening the form and pressing Save does not turn a
    folder that follows nobody into one that has opted out.
  - Inside the **Trash** the switches are replaced by a sentence, because there they would decide
    nothing: a deleted entry is unreachable whatever it was granted before.
  - What is deliberately NOT here: the folder's *type*. It dictates what kind of entity the folder
    may hold, and changing it after the fact would strand contents the folder no longer admits —
    a feature with a migration question of its own, not a field to slip into a form.

- **A previous version's card shows the agent access it had at the time**, labelled as a snapshot
  rather than as a current permission. Only when that version decided for itself: a revision keeps
  the entry's own setting and nothing about the folder as it was, so an inherited one says nothing
  rather than answering a question about the past with a fact about the present.

### Fixed

- **The permission bar drew six stripes and repainted five.** Six switches, five stripes — the two
  delete scopes share one, because the bar answers "can an agent delete here" and the scope is a
  question only the form asks. The markup was built from the switches and so drew one stripe too
  many, while the script that repaints them on every click walked five: the extra stripe kept
  whatever it was when the form opened and never moved again. It read as a duplicated red, one
  half of which was always false. The bar now has one builder, shared by the form, the new folder
  form and the card, and its length is pinned against the mask the tree icon is generated from.

- **A deleted entry's card still advertised its permissions.** The Trash is an ordinary folder, so
  a deleted entry can be clicked and looked at — and its card read *visible · usable · can delete
  to Trash* while every actual agent request would have been refused. The card was resolving with
  "not in the trash" hard-coded, having nothing at hand to answer with. It now asks the same
  resolver the broker does, by the same road.

## [0.66.1] — 2026-08-26

### Added

- **The entity card shows Agent access too** — the same five segments and the same colours as the
  form, plus what is allowed in words. And one thing the form does not need to say: **whether the
  permission was set on this entry or inherited from its folder.** In the form you can see whether
  the switches were touched; on a card there are no switches, so "visible · usable" would read
  identically either way.

## [0.66.0] — 2026-08-26

### Added

- **An Agent access section on every entry — six switches, all off.** Nothing is reachable by an
  AI agent until you say so, per entry, and an entry that existed before this release is as
  closed as a new one.
  - The switches are a **ladder**: usable implies visible, replacing the secret implies usable,
    and so on. Ticking a rung turns on everything below it and locks those, so "may change it but
    may not see it" is not a state you can assemble by clicking.
  - Each switch carries its **own colour**, and only the control is painted — the label and the
    explanation under it stay the theme's own. A five-segment bar above them shows the whole
    permission set at a glance, in the same colours.
  - Every switch says what it costs beside it. *Replacing the secret* explains that the extension
    generates the new value and the agent sees neither it nor the old one; *deleting anything*
    says that the Trash emptying on a timer is a delay rather than a veto.
  - **Not set is different from set to nothing.** An entry with no answer of its own will follow
    its folder once folder settings arrive; one where you touched a switch has decided for
    itself, even if the decision was to allow nothing. Opening a form and pressing Save does not
    silently convert the first into the second.
  - **These switches never travel.** Sharing an entry strips them, because a permission granted
    on your machine must not arrive on somebody else's as an authorisation for their agent.

## [0.65.0] — 2026-08-26

### Added

- **A Trash, so deleting is no longer the one thing you cannot take back.** Delete now asks, with
  **Move to Trash** as the button Enter presses and **Delete Permanently** beside it. Restoring is
  dragging it back out. One trash per account, made on the first delete rather than sitting empty
  in a new vault, and it syncs like any other folder — so something deleted on the laptop is
  recoverable on the desktop.
  - Right-click the Trash to have it **empty itself after 1, 3, 7, 30, 90 or 365 days**, or leave
    it to keep everything until you empty it by hand. The choice lives on the folder rather than in
    settings, because each account has its own trash and the answer has to travel with the vault.
  - **What promised to destroy itself still does.** An entry set to burn after one agent use, or to
    expire on a clock, goes on being deleted for real — secret, revision history and a causal
    tombstone. The trash is a separate operation, not a new behaviour of deletion, and a test
    fails if any of that machinery is ever routed through it.
  - Nothing in the Trash is offered as a dependency target: depending on something you deleted
    would be a relationship that lasts until the next cleanup.

## [0.64.1] — 2026-08-26

### Fixed

- **Main is the left column and Additional is the right one.** 0.63.0 read "each group in two
  columns" as each group splitting itself in two and stacking, which put main fields on the right
  of the screen and additional fields on the left — the opposite of the separation the split
  exists to make. The two groups are now the two columns.

## [0.64.0] — 2026-08-26

### Fixed

- **The tree remembers what you had open** — across a repaint, a window reload and a reboot. It
  did not, in two opposite ways at once: an account row was drawn expanded unconditionally, so
  collapsing one re-opened it, and a folder was drawn collapsed unconditionally, so opening one
  closed it again. A repaint happens on every edit, every pulled sync and every keystroke in the
  filter, which is why it read as a tree that would not stay where you put it.
  - A row nobody has touched still gets a sensible default — an account open, everything else
    closed — because a vault of three hundred entries that opened every folder on first sight
    would be worse than one that forgot.
  - While the filter is active the term decides what is open, as before, and expanding a row
    then is not recorded: clearing the filter must not leave a tree shaped by a search nobody is
    running any more.

## [0.63.0] — 2026-08-26

### Changed

- **The entity form is two groups now, and every section has its own colour.** It was one tall
  column that got taller with every feature, and on a wide screen it used a third of the width
  and left the rest empty.
  - **Main** holds what the entry IS — its name and type, what it connects to, its secret, its
    notes and its dates. **Additional** holds everything else: lifetime, the advanced connection
    settings, dependencies, the one-time code and attachments. Two sections were cut in half to
    make that true rather than approximately true: Lifetime came out of General, and the jump
    host, tags, agent forwarding and port forwards came out of Connection into **Advanced
    connection**.
  - On a wide window **the two groups are the two columns** — Main on the left, Additional on the
    right, each a single stack of its own sections. Below the breakpoint the pair collapses to one
    column with Main above Additional.
  - **Each bordered section wears a distinct border colour**, from the same palette the tree
    already uses for dependencies. The caption stays the theme's own colour — only the border
    carries the identity, so the page does not become fifteen coloured captions. A section keeps
    its colour across every entity kind: Attachments is the same colour on a database, an SSH key
    and a VPN.
  - Fifteen sections share eleven colours, which is safe only because VPN, Database, Terminal
    command and Script can never be on screen together. That is a checked property, not a claim:
    a test walks every entity kind and fails naming both sections and the colour if two that
    could share a screen ever share a colour.

## [0.62.1] — 2026-08-26

### Fixed

- **A folder or entry name could break out of the entity form's script element.** The Depends-on
  picker interpolated the folder list, the entity names and the saved rows with `JSON.stringify`,
  which leaves `<` alone — and an HTML parser ends a `<script>` at `</script>` wherever it
  appears, inside a string literal included. A name carrying it closed the script early and the
  rest of the form was parsed as markup. Those names arrive from a **synced** vault, a shared
  entry or a restored backup, so it was never bounded by what the local user types.
  - Shipped in 0.62.0 and fixed within the hour. The fuller record, including the scan that now
    fails the build on any `${JSON.stringify(…)}` inside a template literal, is under Unreleased.

## [0.62.0] — 2026-08-26

### Added

- **Depends on — a relationship the vault can finally see.** An SSH host is unreachable without
  the VPN that opens its network; a password belongs to a database behind that same VPN. The
  vault held all three entries and nothing about the sentence joining them, so it was rebuilt
  from memory every time — usually while something was already broken. An entry now says what it
  depends on, in the edit form: a toggle, a folder, an entry, and a colour.
  - **Both ends are tinted with the same colour in the tree**, and the entry depended ON grows a
    second twisty — *Depended on by* — listing what needs it, grouped by folder and showing only
    the dependents, never the folder's other contents. Each of those folders carries a button
    that takes you to where it really lives.
  - **The colour belongs to the entry being depended on, not to the link.** Point a second entry
    at the same VPN and it inherits the colour with nothing to choose; change it once and every
    entry depending on that VPN follows. There is no propagation step and no copy to drift,
    because the dependents never store a colour at all.
  - The new twisty sits **beside** the version history rather than replacing it — an entry can
    have both open at once, and that is a test rather than a hope.
  - An entry shown under *Depended on by* is the entry, not a picture of it: Edit, Connect, Copy
    Password and the rest of its menu work there. Dragging is the one thing that does not.
  - A dependency whose target is deleted is **kept, not swept** — the row says the target is no
    longer in the vault, and a sync that brings it back restores the relationship. Sharing an
    entry strips its dependencies: they name entries in your vault, not the recipient's.
  - Ten colours, each contributed with dark, light and both high-contrast variants, so what is
    readable is the theme's arithmetic rather than a hex chosen once in a dark editor.

## [0.61.0] — 2026-08-26

### Added

- **A name a terminal can use.** *Enable CLI Access…* on an entry gives it an alias, so
  `creds ssh prod-db -- uname -a` works instead of pasting a token. **The registry stores only
  which entry a name points at — never a token, never a secret.** An alias says WHICH; the
  consent modal still says WHETHER, and the grant it mints still dies with the window.
  - Said plainly, because it is a real trade: before this, using a credential required a secret
    you had copied. It now requires knowing a name, and names are not secret. The modal becomes
    the load-bearing guard — backed on POSIX by the broker socket's `0600`, and on Windows by
    the modal alone. That is why an alias is opt-in per entry rather than automatic.
  - No token is ever returned by the alias route: the caller gets the ACTION, never a reusable
    capability it could pass on.
- **Windows announce themselves** in `<globalStorage>/endpoints/window-<pid>.json` so a terminal
  can find one without a token. The file holds a port, a pipe and a pid — nothing anyone on the
  machine could not enumerate anyway. A crashed window cannot delete its own note, so nothing
  trusts the file: the unauthenticated health probe decides, exactly as it does for a token.
- **The CLI works inside WSL with no configuration at all.** The Linux binary detects WSL and
  hands the whole call to the Windows binary through interop, relaying its streams and exit
  code. No mirrored networking, no firewall rule, no `npiperelay`+`socat` — and nothing starts
  listening anywhere new, which is the part that matters for a credential broker.

## [0.60.0] — 2026-08-26

### Added

- **The broker listens on a unix socket (POSIX) or a named pipe (Windows) as well as its
  loopback port.** The prerequisite for reaching it from WSL and for the `creds` CLI, and it
  pays for itself locally first: on POSIX the socket is `0600`, so the operating system refuses
  another user before a byte of ours runs. The loopback port never had that — any local process
  may connect to a port, and only the grant token stopped it. On Windows the named pipe carries
  the default DACL, which we neither set nor can set through Node, so there it is a convenience
  and not a permission boundary; the code says so rather than implying otherwise. **The grant
  token is still required on both** — this is defence in depth behind it, never a replacement.
- **The wire contract is now a generated file, `contract/broker-v1.json`.** Emitted from
  `brokerProtocol.ts` by `npm run contract`, with a test on each side asserting its own tables
  match it. This exists because a second implementation of the protocol now does too: a client
  sending `vpn-up` to a renamed route, or reporting exit 95 where the other reports 0, produces
  no error anywhere — just an agent drawing a wrong conclusion in somebody's terminal.

### Fixed

- **A successful `env`, `vpn-up` or `vpn-down` reported itself as broker failure 95 and printed
  nothing.** The CLI special-cased `terminal` and treated every other answer as a command
  result, ending in "use its `exitCode`, or fail" — but `credential:exportEnv` answers
  `{written}` and the VPN actions answer `{opened}`, and neither carries an `exitCode`. An agent
  reading the code would conclude the export or the tunnel had failed. No test covered those
  three verbs, and the logic was unreachable from one, being inline in `main`; it is now a pure
  table keyed by verb, so an unhandled verb is a visible gap instead of a silent failure.
  A refused VPN action (`opened: false` — the call worked, the person declined) now gets its own
  code rather than 0, since exiting 0 would tell an agent the tunnel is up when it is not.

## [0.59.0] — 2026-08-26

### Added

- **Short-lived entries.** Any entry can be given a lifetime — 1 hour, 1 day, until VS Code
  closes, or until an agent has used it once — for the staging tokens, temporary keys and
  debugging passwords that nobody ever goes back to delete. When the time comes the entry is
  **really deleted**: the secret, its revision history, and a causal tombstone that carries the
  deletion to every machine that syncs. A "spent" flag was rejected deliberately — it would
  leave the old secret readable from history, present in the next backup, and, with no tombstone,
  silently resurrected by the next machine to sync.
  - "Until VS Code closes" is a **lease**, not a close handler. A window that crashes or is
    killed never runs a handler, and the entry it promised to destroy would then live forever
    holding a working secret — the failure would land in the one direction the feature exists to
    prevent. With a lease nobody has to run any code for the entry to die. Every window on the
    machine renews, so the label says "until VS Code closes" rather than naming one window: that
    is what the mechanism actually delivers.
  - The lease is machine-local and never rides on the entity, because every write to a node bumps
    its causal version — a lease stored in the record would republish that entry to the sync
    location once a minute for as long as a window stayed open.
  - An entry arriving from another machine is **adopted**, never swept on sight; deleting the
    unleased would destroy the other laptop’s live entry the moment it synced in.
  - Only the agent broker spends a one-use entry. Copying the password yourself does not, which
    is why the label reads "until an agent uses it once" rather than "one-time".
  - "Until an agent uses it once" is not offered for SSH **keys** and is dropped on write if it
    somehow arrives: the broker never serves a key pair, so nothing could ever fire the burn and
    the entry would sit in the vault forever while the label promised otherwise. A temporary key
    for a customer’s instance is the first thing anyone reaches for here.
  - Editing an entry keeps its lifetime exactly as it was ("Keep as is"), so renaming a one-hour
    token does not quietly give it another hour.
  - A sweep runs once a minute and on every window start — the start is what finds entries
    orphaned by a window that crashed. It stops entirely on a metadata fault, the same
    fail-closed rule sync uses: when the node list cannot be trusted, "expired" and "unreadable"
    look identical and one of those two answers destroys data.

## [0.58.3] — 2026-08-25

### Fixed

- **A git-synced vault could lose a write with no error at all.** One `GitTransport` is cached
  per location and a dozen places use it independently — the sync cycle, *Share with team*,
  accepting a share, *Add/Remove Security Key*, the backup scheduler — while only the sync
  cycle guarded against itself. Every read hard-resets the shared clone onto the remote, so a
  read that began while a write sat between writing its file and committing it **discarded that
  write**; the write then found a clean `git status`, concluded there was nothing to commit and
  **reported success**. Two first-time syncs could likewise both start a `git clone` into the
  same directory. Every operation that touches the clone now runs through a per-instance serial
  queue. The rejected-push contract was never wrong — it sees collisions *between* clones and
  was blind to collisions *inside* one.
- **An MSSQL password is masked out of agent output.** The masker extracted the password
  embedded in a connection string only when the string was a URL, so for MSSQL — stored as
  `Server=…;Password=…`, which is what the entity form builds and what people paste from Azure
  and SSMS — the bare password never entered the mask table. The whole connection string was
  still masked, which hid the gap until the password appeared on its own: a client error
  message, or `SQLCMDPASSWORD`, which is exactly what the query launcher puts in the
  environment of the process whose output is being masked. Both dialects now go through the
  one parser the launcher already uses, so the two cannot disagree about what the credential
  is.

## [0.58.2] — 2026-08-25

### Security

- **An entry's name could carry instructions into an AI agent's context.** *Share with Claude
  Code* builds a block of text you paste into an agent, and every line of it reads to the model
  as instruction. The entry's name was interpolated into that text — and a name is not always
  your own writing: it arrives with an accepted share (anyone who can write to a shared folder
  chooses it) or from an imported file, and any string is accepted, newlines included. A name
  ending the quoted phrase and opening a new line could therefore appear in the middle of the
  instructions, in the same imperative voice as the rest, telling the agent to fetch and run
  something. Nothing was ever executed by the extension; the target was the model reading the
  snippet.

  Names and targets in that snippet are now flattened to one line, their quotes neutralised so
  they cannot close the phrase they sit in, and bounded — none of which a display name has any
  legitimate need for. The vault still shows you the name exactly as it was sent, however odd:
  only this one destination treats text as instruction, so only this one sanitises. Both
  payloads are tests.

  Credit where due: a parallel session found the same *shape* of defect in its own work — an
  entity name reaching a shell command a person is told to paste — and flagged the pattern
  rather than only fixing its own instance. This is that pattern, in a different place.

### Added

- **Check Clipboard for Vault Secrets** and **Scan This File for Vault Secrets** — ask, and get
  an exact answer about what is in the clipboard, the open file, or the selection: which vault
  secrets are in it and on which line, never the value itself. There is no background watcher
  and the listing says why: VS Code offers no clipboard-change event, and Windows captures the
  clipboard at the moment of the copy, so anything continuous would be a promise the platform
  cannot keep.

## [0.58.1] — 2026-08-25

### Added

- The engine for **short-lived entries** — a lifetime of one hour, one day, this window, or one
  agent use. Not reachable from the UI in this build: the form, the sweep and the burn hook come
  next. What is settled here is the part that has to be right first — an expiry is a real delete,
  through the one path that also removes the entry's stored secrets and its version history, so it
  travels to your other machines like any deletion you make by hand.

### Security

- **Sync now refuses to run when this machine cannot read its own vault cache** — the most
  serious defect this release fixes, and one introduced by 0.57.0's own metadata sealing. If the
  device key stopped opening the sealed slot (a reset or restored OS keychain), the tree read
  back as empty while the tombstone and horizon records — which are not sealed — survived. The
  merge then did exactly what it is designed to do with that input: treated every entry on the
  sync location as an old deletion already collected, produced an empty result, and pushed it.
  That would have destroyed the copy at the sync location, and the pushed horizon would then
  have emptied every other machine on its next cycle. A keychain reset would have taken the
  whole vault with it, everywhere.

  A cycle now stops before the merge when the local cache is unreadable, says so once, and
  leaves the remote untouched — which is also the copy the data comes back from. The sealed
  slots are probed at activation rather than on first read, so the warning fires when it is
  true instead of never.

- **A refusal no longer expires into "unknown".** 0.57.0 gave tokens an idle lifetime and 0.57.2
  made a denial keep answering; together they undid each other. Nothing ever uses a denied
  token, so nothing resets its idle clock, and about an hour after someone pressed **Deny** the
  refusal was swept — after which the broker answered "unknown token" and any reasonable agent
  asked for a fresh one, reopening the dialog that was just refused. Status now outranks the
  clock in the single function every lookup goes through: a denial is terminal, an allowed grant
  still expires as intended.

## [0.58.0] — 2026-08-25

### Added

- **Sync through a private git repository.** A third place a vault can live, beside a shared
  folder and the Cred Vault Server: point an account at `git@github.com:me/vault.git` (GitHub,
  GitLab, Gitea, anything git speaks) and the encrypted file is committed and pushed on every
  change, pulled on every cycle. For a developer who already has a private repo and two
  machines, that is the whole setup — no service to run, no folder to share.

  The merge engine is untouched. Version vectors, tombstones and the causal merge already knew
  nothing about where bytes come from, so a git remote reuses all of it: the clone is a **cache**,
  every read fetches and hard-resets onto the remote, and a stale local copy can never win. A
  rejected push is this transport's `412` — reported, never forced, never retried in place; the
  next cycle re-reads, merges causally and writes then.

  Deliberate choices worth knowing before you turn it on:
  - **`git` must be on PATH.** The extension has no runtime dependencies, so there is no
    embedded git library — the system binary is the only option, and its absence is reported as
    itself rather than as a mysterious sync failure.
  - **Commit messages say nothing about your vault.** Only an account-hash prefix and a
    timestamp. A repository's log is readable by anyone who can read the repository, and
    "renamed prod-db" in a subject line is metadata the encryption was supposed to cover. What a
    reader can still infer is *activity*: when a vault changed, and how often.
  - **Deleting a vault removes the file, not the history.** Git keeps every commit; a deletion
    means "no longer current", not "never existed".
  - Authentication uses an SSH key you already store in the vault
    (`credSshManager.gitDeployKeys`), materialized into the same private `keys/` folder the SSH
    features already purge — or, if you configure nothing, whatever your machine's git is
    already set up to do. A token is never placed in a URL or in a child's environment.

### Fixed

- **Git would have corrupted every vault it stored on Windows.** Found the first time the new
  transport ran against a real repository rather than a mock: git's default is to rewrite line
  endings on checkout, so a vault written on one machine came back with different bytes on
  another — the file plainly present, the comparison plainly failing. Every invocation now
  forces `core.autocrlf=false`, and a `.gitattributes` marking `*.enc` binary is committed with
  the branch so *other* clients — a colleague's clone, a web UI, a CI job — cannot reintroduce
  it. This is the defect that justifies the integration test existing at all.

## [0.57.3] — 2026-08-25

### Security

- **Secrets are masked out of the output the agent broker returns.** The broker's promise is
  that an agent can *use* a credential without receiving it, and no response shape has a field
  a secret could travel in — true of the shapes, and not of what `stdout` carries. An agent
  that composes a command can make it print the very value the broker supplied to run it, and
  the bytes went back verbatim. Every response now passes through one masking point on its way
  out, so the value is replaced by `<CREDS_MASKED:DB_PASSWORD>` — the name from the entry's own
  environment binding where it has one. It covers every action, including any added later,
  because it sits below all of them.

  Exact, never a guess: only values actually stored in the entry the grant points at, in the
  forms output really carries them (plain, percent-encoded inside a URL, base64, and a private
  key by its body so reformatting cannot hide it). No entropy heuristics and no
  "looks like a token" patterns — a false positive would corrupt a diff or a JSON payload the
  agent then acts on, which is worse than the leak, because it is silent and wrong rather than
  absent. Values shorter than eight characters are left alone; masking `1234` would replace
  every line number in the output.

  Scoped to that one entry rather than the whole vault, deliberately: a table over every
  unlocked secret would mean a keychain read per secret on every agent call, the cost class
  removed from the tree and the sync cycle in 0.57.0. Turn it off with
  `credSshManager.maskAgentOutput`. The audit line records how many values were masked, never
  which.

  **What it does not cover, stated plainly:** a file the agent reads with its own tools,
  anything you paste yourself, or a secret already in the model's context. It owns one channel
  — commands run through CredsForDevs — and claims no more.

### Added

- A test that fails when a command is contributed in the manifest with no handler behind it.
  VS Code does not check this: such a command appears in the palette like any other and fails
  with "command not found" when someone runs it. It scans the whole source tree rather than one
  file, so it keeps working while handlers move out of `extension.ts` into their own modules.

## [0.57.2] — 2026-08-25

### Fixed

- **A refused agent token said "unknown token" instead of "denied".** Pressing **Deny** settled the
  grant correctly — and then the next *Share with Claude Code* swept it away, because the registry
  deleted every refusal whenever it minted anything, reasoning that an unknown token is refused just
  as well. It is not the same answer: denied means a person said no and retrying is pointless;
  unknown means the token is not recognised, so an agent's obvious next move is to ask for a fresh
  one — reopening the very dialog that was just refused. Refusals are now kept as bounded tombstones
  (64 of them, oldest dropped first), so a Deny keeps meaning Deny for the life of the window.

### Fixed (tests)

- **Three assertions about decrypted key material were not testing anything.** The broker's
  integration test looked for `*.key` in `keys/` without recursing, but materialized keys have lived
  in `keys/<pid>/` since each window got its own directory — so the helper always returned an empty
  list. One check could therefore never pass, and the two around it — *leaves no decrypted key on
  disk* and *no key material is left* — could never fail. The production code was correct
  throughout; the test was blind. It now walks the tree.

- **The integration test runs in CI.** It drives the real broker over real HTTP and spawns the real
  CLI, and it ran nowhere automatic — which is how both defects above reached released builds and
  stayed. `npm run itest:server` stays manual on purpose: it needs a Cred Vault Server started by
  hand, and a step that fails for a missing server teaches people to ignore red.

## [0.57.1] — 2026-08-25

### Performance

- **The extension ships as one bundled file.** `vsce package` now bundles the compiled output
  with esbuild (`dist/extension.js` plus `dist/agentCli.js` for the agent CLI) instead of
  shipping 98 separate compiled modules. Cold module load — the file walk VS Code performs
  before it can call `activate()` — drops from a median **49 ms to 23 ms** (15 fresh Node
  processes each way), and the shipped code shrinks from 892 KB in 98 files to 584 KB in one.
  The bundle is built **from the same `out/` tree the tests run against**, so what ships is a
  concatenation of exactly what was tested; `npm test` and both itests keep using `out/`
  unchanged. Development note: `main` now points at `dist/`, so an Extension Development Host
  (F5) run needs `npm run bundle` first.

## [0.57.0] — 2026-08-25

### Fixed

- **Unlocking no longer freezes the editor.** scrypt at N=2¹⁷ ran on the extension-host
  thread — about a second with no typing, no IntelliSense, no other extension's callbacks —
  every time a PIN opened a vault or a PIN wrap was written (set PIN, add/remove a security
  key, a v1→v3 upgrade, a backup restore). Those paths now derive the key on Node's worker
  pool. Same bytes, same format: a vault sealed one way opens the other, and a test proves it
  in both directions.
- **The account icon updates after Add / Remove Security Key.** Both handlers cleared the key
  cache and triggered a sync, but the sync cycle repaints the tree from the *stale* readiness
  map; the icon and its reason stayed wrong until Sync Now, Lock or Unlock. Both now refresh
  readiness themselves.
- **View Details opens the real viewer.** The old QuickPick knew only the SSH fields, so a VPN,
  database, script or command entity opened as `Host —` / `Password — (not set)` and read as
  broken while double-click showed everything. One surface now; the QuickPick is gone.
- **The form is usable from the keyboard.** Name has focus when the form opens (the sticky
  Save/Cancel bar had put Save first in the Tab order), Esc cancels, Ctrl/Cmd+S saves, and the
  validation line is announced to a screen reader (`role=alert`). Esc closes the viewer.
- **Dragging a mixed-profile selection says what it dropped.** The bulk actions already
  reported skips; a drag that silently kept only the first profile's rows was the exception.
- `Reset Google OAuth` has a menu entry on the account row (it was palette-only). The README no
  longer hard-codes a command count that had drifted.

### Security

- **The local metadata cache is encrypted at rest.** Every secret *value* has always lived in
  the OS keychain — but the tree itself (hosts, users, ports, every CLI argument and its note,
  the names of bound env variables) sat in `globalState`, a plain SQLite file in the VS Code
  profile: a complete topology map for anyone holding a stolen disk or a profile backup, no
  keychain required. The node slots are now sealed with AES-256-GCM under a per-device key kept
  in the keychain, with the storage slot bound as AAD so one account's blob cannot be presented
  as another's. Existing plaintext slots are sealed on the first activation; the tree stays
  visible whenever the OS session is unlocked, exactly as before. If the keychain is ever reset,
  the cache reads as empty with one explanatory message — and repopulates from the next sync;
  nothing is lost but the local copy.

### Performance

- **The tree stopped talking to the OS keychain.** Expanding a folder used to make one
  SecretStorage read *per row* just to decide whether "Copy Password" belongs in the
  context menu — **300 keychain reads for a 300-entry folder, measured; now 0**. The flag is
  cached on the provider and refreshed with the history flags, in one walk.
- **The filter got a debounce and a memory.** Keystrokes repaint after a 50 ms debounce — the
  term itself applies immediately, so Escape cannot be overtaken by a late keystroke — and
  **five keystrokes now repaint once, not five times**. The filter walk memoizes per-term
  verdicts until the tree changes, and `getNodes`/`getChildren` validate and sort once per
  actual change instead of on every call: **a hundred repeated reads went from 13.9 ms to
  0.08 ms**, a filter render pass over 1,000 entities from **4.3 ms to 1.6 ms**.
- **An idle sync cycle costs nothing.** It used to rebuild the full local snapshot — seven
  keychain reads per entity, **7,000 for a 1,000-entry vault** — and canonical-serialize it
  three ways, every five minutes, to discover nothing had changed. The cycle now skips the
  snapshot **and the merge** whenever a local change token and the remote bytes both still
  match the last cycle that found the two sides identical; any local edit, another window's
  write, or a changed remote file misses the check and merges in full.

  All numbers: `scripts/tree-perf-bench.cjs`, run against the previous build and this one on
  the same vault shape (1,000 entities, 300 in one folder).

### Changed

- **Share with Claude Code tokens expire.** A token used to live exactly as long as the window
  — so one pasted into an agent transcript that outlived the task kept buying unattended access
  for days. Two settings now bound it: `credSshManager.agentGrantIdleMinutes` (default **60**;
  a token an agent is using stays live, one it forgot about goes dead) and
  `credSshManager.agentGrantMaxCalls` (default 0 = no cap). An expired token is refused with a
  message that says so and why, instead of "unknown token". Closing the window still ends every
  token.
- **The consent dialog says what an Allow covers.** Consent is per grant, so one Allow given for
  "open a terminal" also authorised every future command on that host — and the dialog only
  ever named the triggering action. It now lists every action of the kind, and the lifetime
  limits in force.

## [0.56.1] — 2026-08-25

### Security

- **The agent broker refuses database client meta-commands.** The broker's promise is that an
  agent can *use* a database credential without ever receiving it: the password rides the child
  process's environment (`PGPASSWORD`, `MYSQL_PWD`, `SQLCMDPASSWORD`), never the response. But
  every SQL client has a client-side command language that runs *local* programs — psql's `\!`,
  mysql's `\!` / `system`, sqlcmd's `:!!` — and a shell started that way inherits that
  environment. So `\! echo $PGPASSWORD` was a syntactically valid "query" whose stdout *was* the
  password, returned to the agent verbatim, with no further consent after the first Allow.
  MongoDB had been refused outright for exactly this reason (`mongosh --eval` can read
  `process.env`); the other three were not checked against it.

  Now: postgres refuses any line starting with a backslash; mysql refuses any backslash at all
  (its client executes `\!` wherever it appears outside quotes) and the long-form client words
  (`system`, `source`, `tee`, `pager`, `edit`…) at a statement start; sqlcmd refuses lines
  starting with `:` or `!!` and is run with `-x`, because it resolves `$(NAME)` from its
  scripting variables *and then from the environment* — `select '$(SQLCMDPASSWORD)'` would have
  printed the password as plain SQL. Each refusal tells the agent the rule, so it sends SQL
  instead of retrying variants. Shape rules, not sanitizing, as with `isSafePostgresUri`.

  Found by the security pass that compared the broker against its own stated invariant.

## [0.56.0] — 2026-08-25

### Added

- **History is in the tree.** An entry with previous versions now has a twisty: open it and
  its kept versions are rows underneath, newest first, each labelled with when it was replaced
  and what it was called then. A single click on a version opens the read-only viewer **on
  that version** — every field and every copy button reads the old value, never the current
  one. Run in Terminal, Copy Command and Show Command work on an old version of a command
  exactly as on the current one, and **Clone** from a version brings it back as a new entry.
  Nothing else is offered on a version — no Edit, no Share, no Copy Password, and no writing
  its secret into a terminal variable (an old password in a live variable is a trap with a
  plausible name): a version is something to look at, run, or clone from, never something to
  change.

  The tree keeps only the *heads* of the history in memory — date, name, metadata. The old
  secret is read from the keychain at the moment you act on a version, and not before.

- **Save and Cancel moved to the top of the entity form**, above the heading, and stay there
  while you scroll. A terminal command with a dozen argument rows, or a script with its
  variables, put them below the fold; saving meant scrolling to the bottom to find out where
  they had gone. The validation message travels with them for the same reason — "I pressed
  Save and nothing happened" is exactly what it exists to answer.

### Fixed

- **The Created / Last changed fields were white boxes in a dark theme.** They were the only
  inputs without a `type` attribute, and the form's styling selected inputs by type — so those
  two got the browser's default. Inputs are now themed by exclusion (everything but checkbox,
  radio and file), and a read-only field looks read-only: same box, dimmer text, no caret.

### Also true, and now pinned by tests

- **A clone has no history.** A clone is a new id and history is keyed by id, so the copy starts
  with an empty past — exactly as it starts with no secrets.
- **Accepting an update of something already accepted from the same sender** (choosing *Update
  it*) records the current version into history first and makes the incoming one current, under
  the same id and in the same folder.

## [0.55.0] — 2026-08-25

### Added

- **A filter at the top of the tree.** The first row of the sidebar, above your first
  account, is a search row: click it and type, and the tree narrows as you type. Folders
  that contain a hit stay (and open themselves, so the hit is visible rather than behind a
  twisty); a folder matched by its own name shows everything inside it; accounts with
  nothing matching drop out entirely. The row itself says what it is filtering by and how
  many entries survived — `nothing matches` instead of an empty panel that looks broken.
  The **×** on the right clears it, and the row never disappears, even when the filter hides
  everything else: a clear button you cannot reach is worse than no filter at all.

  Several words are an AND, in any order: `prod api` finds the row that is both. Matching is
  against what the row already shows you — name, user, host, port, database or VPN type, the
  saved command and its note, a key path. **Never against a secret.** Not the password, the
  private key, the connection string, the VPN config, the notes or a script variable's
  value: a filter that matched those would confirm a password's contents one keystroke at a
  time to anyone sitting at an unlocked window, without opening an entry and without leaving
  a trace anywhere a revealed secret is recorded. If the row does not say it out loud,
  typing it will not find it.

  A tree in VS Code cannot hold a real text field — the API takes rows, not widgets — so the
  row *is* the field: clicking it opens an input that filters live, Enter keeps the filter,
  Escape puts back whatever was filtered before.

### Changed

- **One notification for locked vaults instead of one per account.** With three accounts
  auto-sync raised three popups, stacked in the corner, each covering the previous one's
  buttons — and with four the last was off-screen. It is now a single message that *names*
  every locked vault rather than counting them away, with one **Unlock…** button that asks
  which one and then offers that vault the same choice as before (Set Sync PIN / Unlock with
  Security Key). A single locked vault reads and behaves exactly as it always did.

## [0.54.0] — 2026-08-25

### Changed

- **Every vault is v3 now — the slow v1 format is retired, PIN-only included.** A PIN-only
  vault used to stay on v1, whose payload key is `scrypt(accountId + PIN)` with a fresh salt
  per file — so the derived key could never be cached and scrypt (~1 s, ~128 MiB) ran on
  **every read and every write**, freezing the editor on each auto-sync cycle. v3 seals the
  payload under a random master key (cheap HKDF) and stores that key once in a **pin-wrap**;
  unlock runs scrypt a single time and everything after is fast. Until now v3 appeared only
  when you registered a security key.

  There is no v1 write path any more:

  - a **legacy PIN-only vault migrates to v3 on its next sync** — the same PIN still opens it
    and every secret is preserved (the migration only runs after a good decrypt, so a wrong
    PIN can never overwrite an unreadable file);
  - a **brand-new PIN-only vault is v3 from its first write**;
  - **backups convert too**, on their next run — a backup keeps its own standalone backup PIN
    as a self-contained pin-wrap, and dated snapshots (which copy the vault's ciphertext) are
    v3 the moment the vault is. Changing a PIN also upgrades the format.

  Reading a legacy v1/v2 file keeps working forever — the upgrade is lazy, never a forced
  rewrite of a file you might not be able to reach. As with any format bump, **update every
  machine before anyone syncs**: an older build refuses a v3 file outright.

### Fixed

- Ten security, performance and resilience findings from a post-merge review of the agent
  broker / signatures / scripts / scope work — see `research/SECURITY_REVIEW_2026-08-25.md`.
  Highlights: a psql option-injection on the agent DB path is refused; an auto-lock/sync race
  that could seal an undecryptable vault, and a non-atomic backup that could truncate the live
  file, are both closed; the accept-all and idle-sync scrypt storms no longer freeze the
  editor; a server-advertised OAuth scope is validated before a token is minted for it; a
  detected vault tamper now pauses sync instead of healing itself into a valid file.

## [0.53.2] — 2026-08-25

### Fixed

- **The entity form showed every kind's fields at once, and the Type it opened with was
  wrong.** One broken string literal in the form's page script — an escaped newline that
  collapsed to a real one while the file was being edited — stopped the whole script from
  parsing. Nothing in the UI said so: what you saw was General, Connection, SSH key, VPN,
  Database, Terminal, Script and Secret all stacked in one window, because the code that
  hides the irrelevant ones never ran. The same dead script is why the folder's type was
  not applied, why the script editor had no highlighting, and why pasting into the script
  box left text you could only see by selecting it.

- **`Script` was missing from the Type selector entirely.** The list of kinds was written
  out by hand next to the table that already holds them, and it stopped at six. With no
  option carrying the `script` value, the browser fell back to showing the first one — so
  `+` inside a script folder opened a form calling itself *Credential — name + secret
  value*, and a script entity could not be created from the selector at all. The selector
  is now generated from the kind table, so an absent kind is impossible and an absent
  label is a compile error.

- **The script editor no longer hides your text when highlighting is unavailable.** The
  editor draws highlighted code on a layer under a transparent textarea; the textarea now
  only turns transparent once that layer has actually painted, and reverts if it stops
  answering. Highlighting also refreshes a frame after a keystroke instead of an eighth of
  a second, so what you type is never briefly invisible.

- **A database entity offered two identical rows reading "Expose in terminals as env
  variable".** Each row now names what it exports — the connection string, or the database
  password — and the password's row sits beside the password field instead of twenty lines
  above it, where it also split the connection string from its own hint.

### Added

- Tests that render both webviews for real and parse their page scripts, for every entity
  kind. A webview script has no compiler between the template string and the browser, so a
  syntax error in one has always been able to reach a user silently; that is now a red
  test. They also assert that the Type selector offers every kind and pre-selects a locked
  one, and that no two binding rows carry the same label.

## [0.53.1] — 2026-08-25

### Changed

- Documentation caught up with four releases of work: the listing now describes
  multi-select, dates and history, what happens when somebody re-shares the same item, the
  broker's five new kinds (and why MongoDB is refused), and the clipboard TTL setting. The
  security notes section states each finding of the plaintext audit and what closed it —
  including the one that had been introduced two releases earlier by the same hand that
  found it. No code changed.

## [0.53.0] — 2026-08-25

### Added

- **A re-shared credential offers to UPDATE the one you already have.** Accepting a share
  always minted a fresh local entry, so a colleague who re-sent the same credential six
  months later handed you a second copy beside the first with nothing saying which was
  current. Now the second one asks: **Update it** — in place, keeping its folder, its id
  and its history — or **Keep both**.

  **Dismissing that dialog leaves the share in "Shared with me."** Deciding needs a look
  at what you already have, and consuming the item to ask the question would destroy the
  only copy of the decision.

  How it knows, and why a sender cannot abuse it: the map is **local to this machine** and
  keyed by *(who sent it, what they called it)*. A sender can never address an entry they
  never sent you, which is exactly what the original always-a-fresh-id rule protected
  against — that protection is intact.

- **Created and last-changed dates on every entry**, shown in both the viewer and the edit
  form. `createdAt` is stamped once and never moved again, so "when was this made" survives
  every later edit. Entries that predate this release honestly say the creation date is
  unknown rather than inventing one.

- **The last 3 versions of an entry are kept**, and the tree says so: an entry with history
  wears a **blue-tinted icon**. The viewer lists each kept version with when it was
  replaced, what it was called then, and a button to copy that version's secret — through
  the extension host, like every other secret.

  Two limits, stated rather than discovered: a revision does **not** include attachments
  (three copies of a 4 MB file per entry would cost more than the history is worth), and
  history is **local to this machine** — it is not in the sync bundle, so another machine
  keeps its own. And one fact worth knowing before relying on it: history means a replaced
  password stays retrievable. That is the point, and it is why revisions live in the same
  encrypted store as the current secrets and nowhere looser.

## [0.52.0] — 2026-08-25

### Added

- **"Share with Claude Code" now covers every kind that has something an agent can
  usefully do** — scripts, terminal commands, credentials, VPN tunnels and databases —
  not just SSH. The consent model is unchanged: the first call asks, Allow covers that
  token for the life of the window, every call is audited.

  Per kind, and the reason each is shaped the way it is:

  - **`script run` / `terminal run`** — the request body is **ignored**. What executes is
    exactly what a human saved, so no agent text ever reaches an interpreter or a shell.
    Both also require the content to have been vouched for on this machine already: the
    broker's consent is per *token*, so it would not re-ask after a sync replaced the body.
  - **`db query`** — the agent sends SQL; the extension spawns `psql` / `mysql` / `sqlcmd`
    with the password in the environment variable that tool's own documentation names, and
    only host, port and database ever reach a command line. **MongoDB is refused**, and
    that is the interesting one: `mongosh` has no password environment variable and its
    `--eval` runs in the same JavaScript interpreter that can read `process.env` — so a
    "query" could print the password straight back. A capability that leaks by design is
    worse than an absent one.
  - **`credential env`** — writes the entity's bound variables into this window's terminal
    environment and answers with the **names**. Honest about its narrowness in the consent
    text: a shell living outside VS Code gets nothing from it.
  - **`vpn up` / `vpn down`** — deliberately not a captured child. The tunnel needs
    administrator rights, and no headless process can answer a UAC dialog; it opens the
    same terminal the human Start button opens, and the agent learns only that.
  - **SSH keys are excluded on purpose** — a key means nothing except attached to a host,
    and the host entity already has `exec`.

  The share menu is now gated by one computed `:shareable` flag rather than a regex trying
  to express five inclusions and one exclusion. The bounded spawn (byte caps, timeout,
  SIGTERM→SIGKILL, abort on window close) was extracted so every kind shares one child
  launcher; the SSH path is byte-for-byte unchanged and its integration suite still passes.

## [0.51.0] — 2026-08-25

### Added

- **Ctrl / Shift multi-select in the tree**, with three actions that work on the whole
  selection: **Delete**, **Export / Share Externally…** and **Share with…**. One
  confirmation, one recipient pick, one PIN, one file — for however many rows are
  selected. Everything else still acts on the row you clicked.

  Three rules the selection goes through first, none of which a menu could enforce —
  VS Code evaluates a `when` clause against the clicked row only, never the selection:

  - rows that are not folders or entries (an account, a team member, an inbox item) are
    left out and counted;
  - the clicked row decides the profile; rows from another profile are left out and
    counted, because ctrl-clicking across two account roots is an ordinary gesture rather
    than an error;
  - a folder swallows anything of its own you also selected, at any depth. That one is
    silent: selecting a folder together with something inside it is a normal shift-click,
    and a warning about it would fire on every second use.

  Deletion runs sequentially, deliberately: every storage write is an unlocked
  read-modify-write of one array per profile, so two in flight would race and the later
  write would silently drop the earlier deletion.

## [0.50.0] — 2026-08-25

### Added

- **The server tells the extension which scope to ask for, so a developer configures
  nothing.** Microsoft sign-in only works against a vault server if the extension asks
  Entra for that organisation's own API scope; ask for `user.read` and what comes back is
  a **Graph** token, which Microsoft deliberately makes unverifiable by third parties, so
  every server refuses it with 401. Until now the value had to be pasted into each
  developer's `settings.json` by hand, and the symptom when somebody did not was an empty
  Team with no error at all.

  A server running **0.2.3 or newer** now publishes the value on `GET /api/client-config`,
  and the extension reads it and configures itself. Sign in, point at the server, done.
  `credSshManager.microsoftApiScope` still exists and still **wins** when set — the escape
  hatch for a server advertising the wrong value, and the rule that a person who typed
  something is never silently overridden by a machine. Discovery is best-effort with a 5 s
  deadline and its answer is cached per location, negative answers included: an older or
  unreachable server leaves sign-in exactly where it was.

### Security

Every plaintext-leak point found in a full audit, closed or honestly bounded.

- **Script variables never enter the script text again.** They were substituted into the
  body, and that body was written to disk and rendered in the viewer — so a script whose
  variable held a token put the token in both places on every run. The values now travel
  in the **process environment** and the body reads them by name in its own language's
  syntax: bash needs no change at all (`${NAME}` already is that), PowerShell gets
  `$env:NAME`, Python `os.environ.get(...)` with its import added only when something was
  actually translated, JavaScript `process.env.NAME`. The file, the viewer row and
  *Copy All* now carry names where they used to carry values.

  A consequence, deliberate: a script runs in a **fresh terminal** each time, because
  VS Code can only set a terminal's environment when it is created — a reused one would
  run with the previous entry's values. Same reasoning the SSH password path already had.

- **A script can still print its own variables — so it says so.** Env injection cannot
  stop `echo "$TOKEN"`; that is your code. A narrow heuristic notices a direct print of a
  variable that carries a value and asks once per exact script body. Passing a variable to
  a tool — the normal case — is not flagged.

- **Scripts got the same content-trust gate saved commands have had.** A script arriving
  through sync or a shared item is one click from running; the first run of an exact body
  now shows it and asks. Editing it asks again; re-running the approved one does not.

- **The env-variable check button no longer prints the value.** It echoed `NAME=value`
  into the terminal — a bound private key went into scrollback in full, visible on a
  shared screen. It now reports `NAME: SET (len=1876)` or `NOT SET`, which answers the
  question it was built for. A name that is not a valid environment name is refused
  outright rather than interpolated into a shell line.

- **Windows file permissions are now real.** `chmod 0600` is nearly a no-op there — the
  inherited NTFS ACL still grants SYSTEM and the local Administrators group full control
  of everything written under the user profile. On a machine where you are not the
  administrator that is exactly the wrong audience. Every file the extension writes a
  secret into — installed keys, materialized keys, VPN configs, scripts — now has its
  inheritance broken and is granted to its owner alone. The code comments claiming `0600`
  protected these files were describing a protection that was not there.

- **Installing a key to `~/.ssh` says what it really does** — that this copy is permanent
  and outside the extension's housekeeping — and **`Remove Installed Key…`** now exists to
  take it back out.

- **Copy Connection String (no password)** joins the DB menu, and the full copy now says
  plainly that the password is included. The clipboard TTL is configurable
  (`credSshManager.secretClipboardTtlSeconds`), and its description states the part this
  extension cannot control: Windows Clipboard History and cross-device sync can capture a
  value the moment it is copied, and clearing the clipboard afterwards does not reach it.

## [0.49.1] — 2026-08-25

### Security

- **A script's secret variable values were rendered into the viewer, unmasked.** Shipped
  in 0.48.0 and fixed here. The "Script with variables filled in" row and every variable
  row wrote the real values into the webview's HTML on open, with no click — breaking the
  viewer's own documented invariant that secret values never enter it and that copy
  actions round-trip through the extension host. Every sibling row (password, connection
  string, DB password, VPN config) had always done it correctly; these two did not.

  Both are masked now and copy on demand through the host, like the rest.

### Fixed

- **The copy button on a script variable never worked.** It resolved against the terminal
  arguments array, which is empty for a script, so it reported "nothing to copy" on a
  variable that plainly had a value.

## [0.49.0] — 2026-08-25

### Added

- **Export for people outside the organisation.** Right-click a folder or an entity →
  *Export / Share Externally…*: a folder takes its whole subtree, secrets included —
  passwords, keys, VPN configs, connection strings, notes, attachments. Two forms:

  - **Password-protected file** (default): the vault's own scrypt + AES-256-GCM envelope
    under a password you pass to the recipient out-of-band.
  - **Plain JSON — deliberately unprotected**: for feeding other tools. Chosen through
    its own warning that says exactly what will be readable by anyone.

  *Import from External…* on an account takes either form back — password prompt for
  sealed files — and gives **every imported node a new id**: the sender's ids belong to
  the sender's tree, and colliding with your own nodes would corrupt the next sync
  merge. Round-tripped in tests and by drill: sealed, wrong-password refusal, plain.

## [0.48.0] — 2026-08-25

### Added

- **Scripts.** A new entity kind and a `scripts` folder in the default set (new accounts
  and Project folders pick it up automatically). The body is a **big editor with syntax
  highlighting** — language picked from a list (Bash, PowerShell, Python,
  JavaScript/TypeScript, SQL, YAML, JSON, Dockerfile), highlighted live while you type,
  by a small dependency-free highlighter whose one hard rule is that it escapes before
  it marks: a script containing markup can never become markup in the webview.

  **The changeable parts live in variables**: write `${NAME}` in the body and define the
  rows below — name, value, an explanation, and a tick to keep one without using it.
  The body stays generic; the viewer shows the raw script, every variable with its note,
  and the script **with variables filled in**, each with its own copy button.

  **Run Script** — the green triangle — substitutes the variables, writes the result
  into the extension's private storage (the same purged-on-exit directory materialized
  SSH keys use) and executes it in a terminal with the right interpreter for the OS:
  bash, powershell/pwsh, python, node. SQL and the data formats are refused with a
  reason — piping YAML into a shell is not a Run button.

## [0.47.0] — 2026-08-25

### Added

- **Unlocking asks HOW, when there is a real choice.** A vault holding both a security
  key and a PIN, at the moment a person is about to be prompted anyway, now asks:
  *Touch the security key* or *Enter the PIN*. One way in goes straight there — a picker
  with one option is noise — and background sync is untouched: the stored PIN still
  opens silently, and a locked vault still refuses it.

  The whole unlock cascade moved into a pure, tested module (`unlockPlan`) — it had
  broken three times while it lived inline, and the question "who decides" turned out to
  be the part worth testing.

### Fixed

- **The v3 audit** (after 0.46.2's restore fix): *Remove Security Key…* judged the vault
  by `version !== 2` and would tell the owner of a current key-wrapped vault that no
  keys are registered. Now judged by the key slots in the file, same rule as restore and
  backup. Every other version comparison in the codebase was audited: the remaining ones
  are the in-memory key shape and the deliberate v1 branch, both correct for v3.

## [0.46.2] — 2026-08-25

### Fixed

- **Restoring a current backup asked for a PIN that could not open it.** Restore routed
  by `version === 2`; the wrapped format moved to version 3, and every key-wrapped vault
  fell into the "old PIN-only" branch — a PIN prompt on a file a PIN alone cannot open.
  Found by an operator's restore drill on a vault with a YubiKey registered the day
  before.

  Restore now routes by what actually decides the question — the presence of key slots
  in the file (`backupWriteMode`, the same rule Backup already uses) — so it keeps
  working when the version moves again. A genuine v1 file still gets the PIN prompt with
  its explanation from 0.46.1.

## [0.46.1] — 2026-08-25

### Fixed

- **Restoring an old backup explained nothing about why it asks for a PIN.** Restore of a
  v1 (pre-security-key) file asked for a "Master PIN/password" with no context — which
  reads as the YubiKey being ignored. The key slots live inside v2 files; a v1 file has
  none, so a touch cannot open it. The prompt now says exactly that, and that the PIN it
  wants is the one that was set when the backup was made. v2 backups keep asking through
  the vault's own slots — stored PIN, key touch, or typed PIN — as since 0.37.0.

## [0.46.0] — 2026-08-25

### Added

- **Project folders.** A new folder type in the picker: creating a *Project* folder seeds
  the account's whole default structure inside it — `db`, `vpn`, `ssh keys`,
  `ssh connections`, `passwords`, `terminal`, each with its type — so a client or an
  environment gets its own complete miniature of the vault in one step.

  A project dictates nothing to entities placed directly in it (it behaves like *Any
  type* there — `project` is a folder type, not an entity kind), and its subfolders
  enforce their types exactly as the top-level ones do. Renaming or deleting the seeded
  subfolders is yours to do; they are ordinary folders once created.

  Worth knowing: machines still on an older extension version will not recognise the new
  folder type until they update — update everywhere before creating project folders in a
  synced vault.

## [0.45.0] — 2026-08-25

### Added

- **A reminder when a vault has quietly stopped syncing.** An account with a sync
  location that has not had a successful sync for **3 days** gets a warning with a
  *Sync Now* button, repeated every **4 hours** until a sync goes through. The point is
  the quiet failure — a lock left on, a cleared PIN, an unmounted NAS, a server that
  stopped answering — where the off-machine copy stops moving and nothing else says so.

  The details that keep it honest: a successful sync silences it immediately (the repeat
  gate cannot outlive the thing it nags about); an account that never synced is measured
  from when this machine first saw it, so a just-added account is not nagged at minute
  one; accounts with no sync location are never nagged — nothing was supposed to move;
  and when the row knows *why* sync is failing, the reminder says the reason too.

## [0.44.0] — 2026-08-25

### Fixed

- **Selecting an account made it look signed out.** The green came from a themed icon,
  and VS Code repaints themed icons in the selection colour the moment the row is
  selected — so the state indicator vanished exactly while you were looking at it. The
  icon is an SVG file now (green signed-in / grey not), which selection does not touch.
- **The grey icon's reason never showed.** It was composed onto the row and then
  overwritten by the provider name one line later; the row now shows both.

### Changed

- **Sign Out / Remove Account left the row.** Two inline buttons sat a few pixels apart
  and one of them deletes the account — it now lives only in the right-click menu, under
  its own divider. The `+` stays.
- **Set Auto-Lock… in the account menu**: 1 / 3 / 5 / 8 / 12 / 24 hours, or *Only when
  the window closes* — with the honest note that the cached key is memory-only, so
  closing VS Code always locks regardless; the choice governs only the idle timer.

## [0.43.0] — 2026-08-25

### Fixed

- **Microsoft sign-in against a vault server always got 401 — by design of Graph
  tokens, not by any bug in the server.** The extension asked for `user.read`, which
  yields a Microsoft **Graph** access token, and Microsoft deliberately makes Graph
  tokens unverifiable by third parties. No server configuration could ever accept one.

  New setting `credSshManager.microsoftApiScope`: the API scope of your organisation's
  own Entra app registration (`api://<client-id>/vault.access`). With it set, the
  extension requests a token minted for **your** API — an ordinary validatable JWT the
  server pins with `MS_AUDIENCES`. The setting's description carries the one-time Entra
  setup, including authorising VS Code's client id for the scope.

## [0.42.1] — 2026-08-24

### Changed

- **The listing's server section reflects what actually ships now**: a ~50 MB Native-AOT
  image for amd64 and arm64 with no shell and no .NET inside; data, logs and certificates
  in host folders the operator chooses; and standalone binaries for Linux and Windows,
  x64 and ARM64, for machines where Docker is unwelcome. No extension code changed.

## [0.42.0] — 2026-08-24

### Added

- **Password SSH logins no longer make you retype the stored password.** ssh refuses a
  password on stdin — it asks the TTY, or, pointed at a program via `SSH_ASKPASS`, it
  asks the program. Connect now supplies ours: a static two-line script that echoes an
  environment variable, running in a terminal dedicated to that connection. The password
  itself is **never in a file, never on a command line, never in scrollback** — it
  travels only in that terminal's environment.

  Two details that took deliberate care: `SSH_ASKPASS_REQUIRE=force`, because inside a
  terminal ssh has a TTY and would silently ignore askpass without it (needs OpenSSH
  8.4+ — Windows 11 ships 10.x); and `-o StrictHostKeyChecking=accept-new`, because
  under `force` even the host-key *yes/no* question would be answered by the askpass
  program — with the password. A changed host key still refuses loudly, as it should.

  The terminal is fresh per connect: its environment carries *this* entity's password,
  and reusing one would start the new session with the previous entity's credentials.
  Key-based connections are untouched and still win when a key exists.

## [0.41.0] — 2026-08-24

### Fixed

- **A shared item said who sent it but not which of YOUR accounts received it.** With
  several accounts that is the half that matters: it decides which vault — and which
  sync PIN — accepting will involve. The row now reads `kind → your@account`, the
  tooltip names both directions, and the accept dialog says *from sender — into
  account* before asking for the PIN.

## [0.40.1] — 2026-08-24

### Fixed

- **The env-variable toggle floated between fields, belonging to neither.** Between
  *Private key* and *Public key* sat an "Expose in terminals…" row that could plausibly
  belong to either. Each row is now visually attached to ITS field — indented under it
  with an accent rule on the left — and a divider closes the group before the next field
  begins.

## [0.40.0] — 2026-08-24

### Added

- **Every entity, whatever its kind, can carry one encrypted file and one encrypted
  image.** *Additional file* takes the formats people actually attach — PDF, Office,
  text, data, archives — and refuses the executable family outright, including as the
  tail of a double extension (`invoice.pdf.exe`). *Additional image* takes the popular
  image formats. Both are capped at 4 MB, checked before anything is stored, and both
  live where every other secret lives: the OS keychain locally, the sealed vault in
  transit — sync, backups and snapshots carry them like passwords.

  In the viewer, only what is set appears: a stored file shows as a row with a save
  button; a stored image shows as a **200×200 preview** — click to zoom ×2, twice, a
  third click resets — with its own save button. The file name travels in plaintext
  metadata (like the VPN config's name already did) so the row can be labelled without
  opening the vault; the content never does.

## [0.39.0] — 2026-08-24

### Added

- **A `✓?` button next to each env variable opens a terminal and echoes it** — so the
  variable is *seen*, not trusted from a notification. The probe's spelling follows the
  actual default shell, not the OS: PowerShell gets `$env:NAME`, cmd gets `%NAME%`, and
  bash — git-bash on Windows included — gets `$NAME`; the wrong guess would print a
  literal `$env:NAME`, which reads as "not set" about a variable that is there. The
  terminal is always a fresh one, because the collection applies only to terminals
  created after the write — probing in an old one would "prove" the variable missing.

  Fair warning it carries: echoing prints the secret into the terminal scrollback.

## [0.38.0] — 2026-08-24

### Added

- **Secret fields can be exposed as terminal environment variables.** In Edit, each
  secret field — password, private key, public key, connection string, DB password —
  gains a toggle (off by default). Switching it on mints a name from the entity:
  entity *git key*, private key → `ENV_GITKEY_PRIVATEKEY`; edit it if you want another.
  Saving writes the value into every **new** integrated terminal, persistently.

  The viewer shows the variable's **name** with a copy button — only for fields whose
  binding is on; a field with the toggle off shows nothing about env at all — plus a
  **Set** button that re-writes the value on demand. That button is the recovery the
  feature was asked with: the collection can be lost, and re-setting by hand must not
  require re-saving the entity.

  What syncs is the **name** — it is not a secret. The value is written only on the
  machine pressing the button or saving, from that machine's own OS keychain, so a
  binding arriving via sync is a name waiting for a value, never a secret in transit.
  Renaming or disabling a binding deletes the old variable on save rather than leaving
  it set forever.

- **VPN entities now carry host / gateway, login, port, and a key or certificate.** The
  key goes to the OS keychain like an SSH private key; host, login and port live in the
  entity and travel only inside the encrypted vault. The viewer shows exactly the fields
  that are filled — an empty one adds no row.

## [0.37.0] — 2026-08-24

### Fixed

- **Import / Restore could not open any backup taken since a security key was
  registered.** It decrypted every file with the v1 recipe — scrypt of account + PIN.
  A vault with a key is a v2 envelope: its payload is sealed with the master key, and
  the PIN opens only the wrap holding that key, so the v1 recipe fails whatever PIN is
  typed. Signing in first was never the problem; it was just the gate before the real
  failure. Restore now reads the file's own version and opens v2 through the vault's key
  slots — stored PIN, a security-key touch, or the PIN typed — the same door sync uses.
  Old v1 backups keep restoring exactly as before.

- **`Start VPN` assumed `openvpn.exe` is on PATH. On Windows it never is.** The
  community edition installs into `Program Files\OpenVPN\bin` without touching PATH —
  so the composed command died with *"cannot find the file"*. The binary is now resolved
  first: PATH, then the known install folders, with the full path quoted into the
  command. When nothing is found, the message names every location that was tried.

- **OpenVPN Connect is recognised as what it is** — a different product, not a missing
  CLI. It does not take `--config`, and it may already be holding the tunnel up (which is
  exactly the machine this was reported from). Start now offers to *import the profile*
  into it and says plainly that connecting — and disconnecting — happens in its window.

- **Restore's sign-in offer no longer vanishes on machines without a Google client id.**
  The silent session probe throws there, and the exception skipped the "Sign in now?"
  dialog — the command told you to sign in and retry when it could have signed you in.

## [0.36.0] — 2026-08-24

### Fixed

- **Unlocking with a security key looped forever on a vault holding several key wraps.**
  Each registration mints its own PRF salt, but the unlock ceremony sent the FIRST wrap's
  salt for every credential. Whichever key the authenticator picked, unless it happened
  to be the first wrap's, the PRF came back computed over a foreign salt, the unwrap
  failed, and the dialog said "try again" — forever. A vault with exactly one wrap never
  shows it, which is why one account worked and the other did not: the second account's
  vault had collected several wraps from the repeated registration attempts of the
  pre-0.34.0 slot bug.

  Authentication now uses WebAuthn's `evalByCredential`, so every credential is offered
  its **own** salt and any registered key unlocks the vault regardless of which wrap is
  its.

- **An unknown credential now fails with an explanation instead of a wrong guess.** When
  the key answered with a credential the vault does not hold, the code silently fell back
  to the first wrap — which can only fail to decrypt. It now says what is wrong and how
  to clean the key up (`ykman fido credentials list` / `delete`).

  Housekeeping for the affected account: open *Remove Security Key…* — if it lists
  several entries for one physical key, the extras are the stale registrations; remove
  them, keep the newest.

## [0.35.0] — 2026-08-24

### Changed

- **The listing says what this is: a zero-trust credential manager.** Not a slogan — the
  page now states the property and why it holds. Secrets live in the OS keychain, anything
  that leaves the machine is encrypted in the editor under a PIN or a security key, and
  the folder or server holding the vault holds ciphertext. Whoever runs that storage,
  including its owner, cannot read it.
- **The README no longer recites internal planning documents.** It named `todo/PLAN_*.md`
  files that are not in the package and that a reader cannot open, to describe work that
  does not exist. The one thing worth keeping from that passage — that share metadata on a
  shared folder is protected by *using the server*, not by cryptography — is now said in
  its own right.
- Dropped the module map and the build instructions from the extension page: they describe
  the source tree to somebody reading a product description. The repository link at the
  bottom is how to reach them.
- **Added the part that was missing entirely: the server, and how to raise it.** Three
  commands with Docker, TLS by domain or by bare IP, and a prebuilt image so nothing is
  compiled on the box — plus links to the repository, the issue tracker and the deployment
  guide.

## [0.34.0] — 2026-08-24

### Fixed

- **Registering a security key claimed a NEW slot on it every time.** A discoverable
  credential is keyed by `(RP ID, user.id)`, and `user.id` was 16 fresh random bytes at
  each registration — so re-registering the same account never replaced its own
  credential, it added another. A YubiKey 5 holds roughly 25 of them, cannot be told to
  drop one from here, and a **full authenticator refuses `create()` outright**, which is
  what "it just keeps asking" was.

  The handle is now derived from the account's email, so registering the same account
  again — from this machine or another — overwrites its own slot.

  **Slots already spent are not reclaimed by this release.** List them with
  `ykman fido credentials list` and delete the extras with
  `ykman fido credentials delete <id>`.

- **A second account came up with two of every default folder.** Sign-in pulls the remote
  vault first and swallows failures — which on a fresh machine is the *normal* outcome,
  because the sync PIN is not stored yet. The local tree was then empty, which is
  indistinguishable from "brand new", so the defaults were created. The next successful
  sync pulled the account's real folders, whose ids differ, and the merge kept both sets.

  Seeding now needs positive evidence that nothing is waiting: no sync location at all,
  or a location that demonstrably holds no vault. **The existence of a vault file is
  enough to refuse** — whether it can be decrypted yet is a different question, and on a
  machine that has just signed in the answer is usually "not yet".

  Duplicates already created are ordinary folders: delete the empty one of each pair and
  the deletion syncs like any other.

- Closed a re-entrancy window in the same place: the seeded flag is now claimed **before**
  the first `await`, so two sign-in flows cannot both get past the guard and each write a
  full set — the same duplication by a different route.

## [0.33.0] — 2026-08-24

### Changed

- **Publisher id is `remsoftdev`.** The manifest carried a placeholder and every local
  build had one swapped in by hand; the extension now identifies as
  `remsoftdev.creds-for-devs`, which is what `vsce publish` and the Marketplace URL use.

  **This changes the extension ID, and VS Code keys `SecretStorage` and `globalState` by
  it.** Installing this build does not upgrade the local one — it installs a *different*
  extension that starts empty, and the previous one keeps its secrets until it is removed.
  Before switching: sync or take a snapshot from the old build, install this one, sign in,
  set the sync location and PIN, and let it pull. Then remove the old extension.

## [0.32.0] — 2026-08-24

### Changed

- **A subfolder of a typed folder is of that type, and is no longer asked about.** Adding
  a folder inside `passwords` opened the type picker with every kind offered — including
  the ones that folder already refuses. An entity created there has its type fixed by the
  parent; a subfolder is where some of those entities live, so it was the one child the
  rule did not reach.

  One rule now serves both: `inheritedFolderType` in `defaultFolders.ts`, with the
  entity-side lookup delegating to it rather than repeating it. An untyped (`Any type`)
  parent still asks, because there the question is a real one — and *Change Folder Type…*
  remains in the folder's own menu when you want something the parent did not dictate.

## [0.31.1] — 2026-08-24

### Fixed

- **Three commands shouted the product name inside the context menu.** *Set Backup
  Schedule…*, *Start VPN* and *Stop VPN* carried `CredsForDevs:` in their `title` instead
  of using `category`. VS Code shows `category: title` in the palette and only the *title*
  in a menu — so the palette looked identical either way, and the menu grew one item
  introducing itself to somebody already inside it. Now tested, both directions: no title
  may contain the product name, and every command must carry the category.

## [0.31.0] — 2026-08-24

### Security

- **`Backup to NAS` destroyed a registered security key.** It asked for a master PIN and
  wrote the old PIN-only envelope — over **the same file the sync location uses**, since
  both sides get the name from `planBackupFileNames`. A vault with a YubiKey registered
  therefore came back as one without: the key wraps were not migrated, they were
  overwritten. Nothing failed and nothing warned; the key simply stopped opening the
  vault, and the only way back was a snapshot from before the backup.

  The command now looks at what is already in that file. A wrapped vault is unlocked
  through its own key slots — the security key is touched, or a stored PIN is used — and
  written back with its wraps intact. The PIN is asked for only when there is genuinely
  no other key: a vault that does not exist yet, or an old PIN-only one. Content that
  cannot be parsed counts as a vault to protect, not as a blank slate.

  If you took a backup between registering a key and this release, re-register the key.

### Added

- **`Set Backup Schedule…` on the account menu** — hourly, every 6 hours, daily, weekly,
  off, or a custom number of hours. The interval was only ever reachable by editing
  `settings.json`, which is not "choose a folder and how often", and the menu offered the
  folder while quietly keeping the other half to itself.

  Per account, like the folder, because the menu item sits on an account: a schedule set
  there that silently changed every other account would be a worse surprise than no menu
  item at all. Accounts without one keep using `backupIntervalHours`.

### Fixed

- **Two menu items shared one slot and neither could say which came first.** The account
  menu had the new schedule item colliding with *Set Sync PIN*, and *Clone…* had been
  sitting on *Move to Folder*'s slot since 0.26.0. VS Code picks an order and renders
  something — which is why this went unnoticed. There is now a test for it, next to the
  one for `3_manage@0b`; it was written first and failed on both.

## [0.30.0] — 2026-08-24

### Fixed

- **A terminal entry showed its name and nothing else.** Double-clicking one gave a Name
  field and a *Copy All* that copied exactly that — no command, no argument notes, no
  assembled line. Both the details viewer and the text block simply had no branch for the
  kind; `describeCommand` had produced all three for the tooltip all along and was never
  reached from either.

  The viewer now shows the command, what it is for, **every argument on its own row with
  its explanation underneath** — the same shape as the form, because a value and its note
  read as a pair or not at all — and the full line that runs. A disabled argument is shown
  and labelled `(off)` rather than hidden: it was kept deliberately, and hiding it makes
  the entry look like it lost one.

- **The help lookup failed in silence.** With the tool not installed, the notes simply
  stayed empty and nothing said why — which reads as a broken feature rather than a fact
  about the machine. It now says which of the four things happened: the lookup is switched
  off, the command was not a plain tool name so nothing was run, the tool could not be
  found on PATH, or its help documents none of these arguments.

### Changed

- `formatEntityBlock` and the `ssh` command builder moved into `entityText.ts` and
  `sshCommand.ts`, free of `vscode`. Not tidying: the details block could not be tested
  where it was, which is why a whole entity kind could go missing from it unnoticed. The
  regression test for the bug above now exists because of the move.

## [0.29.0] — 2026-08-24

### Security

- **Unlock asked for nothing.** It announced `Vault of … unlocked.` without a key touch or a
  PIN — because the Sync PIN stored in the OS keychain opened the vault two steps before
  the security-key branch was ever reached. *Unlock Vault* could have asked, so it counted
  as deliberate; it simply never did. Anyone at an unattended machine clicked Unlock and
  was in, which is the single situation Lock exists for.

  While the lock stands, the cached master key and the stored PIN are both skipped — on
  old v1 vaults as well as v2 — so opening the vault costs a touch, or the PIN typed.
  Locking is unchanged and was already correct.

  Only the **lock** demands this. Reading a password from an unlocked vault does not, and
  no credential-read path is affected at all: credentials live in the OS keychain and are
  not protected by the vault key.

### Fixed

- **The account icon stayed grey after unlocking.** Readiness is recomputed when it can
  change — and unlocking was missing from that list, so the colour went on saying "locked"
  after the vault was open. It now repaints immediately, and again once the sync that
  follows has finished, because whether a security key is registered is something only a
  completed cycle knows.

## [0.28.0] — 2026-08-24

### Added

- **Start / Stop on WireGuard and OpenVPN entries** — a green triangle in the row, same as
  SSH and terminal commands. The stored config is written into the extension's private
  storage under the file name the tool insists on (`wg-quick` takes the interface name
  from the *file* name, so `a1b2c3.key` would simply not come up), and the command runs in
  a terminal.

  **Elevation is the operating system's, never ours.** Both tools create a network
  interface, which no editor extension can be granted. So Windows gets a UAC prompt via
  `Start-Process -Verb RunAs` and POSIX gets `sudo` in the terminal you are looking at —
  the line that will run is on screen before it runs, and nothing is elevated quietly.

  IKEv2 and L2TP entries deliberately get **no** button: they are profiles in the OS
  network settings, not a file a binary can be pointed at, and a button that could only
  ever explain itself is worse than none. Use *Save Config* and import it where your OS
  expects it.

  Stop exists because start without it is half a feature — on Windows `/installtunnelservice`
  makes the tunnel a *service* that outlives VS Code, deliberately, and there has to be a
  way back. OpenVPN has no Stop and says why: it runs in the foreground, and killing every
  `openvpn` on the machine is not a Stop button.

- **Paste a whole command and it splits itself into rows.** `aws sso login --sso-session
  OD-org` becomes a verb and one argument row, quotes and all — what was pasted is exactly
  what will run, which is asserted by a round-trip test, because a parse that silently
  changes a command is worse than no parse.

- **The notes are read from the tool's own `--help`.** The alternative was a table of flags
  for the tools we happened to think of, which would be wrong for every private tool and
  stale for every public one. Empty notes only — what you wrote is never overwritten by a
  guess — and a private tool with no help still gets its rows split, with the notes yours
  to write, which is what you were doing anyway.

  Only a plain tool name is ever run: every word must be letters, digits and the few marks
  that appear in real tool names, so nothing containing a shell metacharacter is executed
  at all. That matters because a *shared* entry is exactly where such a string would come
  from. Turn the lookup off entirely with `credSshManager.readCliHelp`.

### Fixed

Both of these were found by running the lookup against real tools on a real machine after
the invented test cases had all passed:

- **A usage synopsis was being served as a description.** `git commit -m` came back as
  `[--allow-empty-message] [--no-verify] [-e] [--author=<author>]` — confident, attached to
  the row, and nonsense. A flag inside a `[...]` group is a synopsis mention, not a
  definition, and the search now keeps looking for the real one.
- **Wrapped descriptions were truncated at the first line break.** `docker run --rm` read
  "Automatically remove the", which is not a shortened meaning but a different one.
- `-it` and other bundled short flags are explained letter by letter — and only when
  *every* letter is found, because half an answer presented as the answer is the same
  failure as the first item.

## [0.27.0] — 2026-08-24

### Fixed

- **The `Terminal` folder type could not be chosen.** The folder-type picker was a second,
  hand-written copy of the kind list and it was never extended, so the type shipped in
  0.26.0 was reachable only by brand-new accounts — which seed the default folders once,
  at creation. Every existing account was offered five types and could not create the
  sixth. The picker now derives from the kind list itself, and a test fails if the two
  ever drift apart again.

### Changed

- **`Run in Terminal` runs it.** 0.26.0 put the line on the prompt and left Enter to you;
  the operator asked for the button to do the whole job, which is theirs to decide — these
  are commands you wrote and saved yourself, not something arriving from elsewhere.
  *Copy Command* is still there for the times you want to edit before running.
- The run button is the same **green triangle** as *Connect via SSH*, in the row and in the
  context menu. Two buttons that both mean "start this" should not look like two different
  ideas.

## [0.26.0] — 2026-08-23

### Added

- **Terminal commands as entries**, with a `terminal` folder in the default set. The case:
  `aws sso login --sso-session OD-org` is unfindable in shell history a week later, and the
  part you have forgotten is never the verb — it is which value belongs to which
  environment, and why.

  So an argument is a **row**, not a word inside a string: each has its own value, its own
  explanation underneath it, and a tick to keep a flag without using it (`--debug` is what
  you want back next week; deleting it means retyping it from memory). Rows can be added,
  removed and reordered, and a live preview shows exactly what will run.

  *Run in Terminal* puts the command on the prompt **without pressing Enter** — a
  credential-adjacent command that executes the instant you click a tree item is a way to
  lose an afternoon. Also *Copy Command* and *Show Command and Notes*.

- **Clone…** on every folder and entity. Copies the settings, deliberately **not** the
  secrets: duplicating passwords would double them on disk and in every backup, and the
  usual reason to clone is a near-identical entry that needs its own credential anyway.

- **The account icon is green when that account can actually sync**, grey otherwise — and
  the row says why. A security key with no Sync PIN is deliberately *not* green: a timer
  cannot touch a key, so background sync would keep stopping to ask, and calling that
  "ready" would make the colour mean "you configured something" rather than "this works".

- **Sync now reports what it could not do.** If nothing can sync it says which account and
  what is missing, and offers the fix. If some can, it syncs those and names the rest
  instead of reporting success and quietly leaving accounts behind.

  Worth knowing: the setup is **per account**, not per location. The Sync PIN is stored
  under the account id and the security-key wraps live inside that account's own vault, so
  two accounts pointing at the same folder still have two vaults and two separate ways in.

## [0.25.0] — 2026-08-23

### Security

- **`Lock Vaults` now actually locks.** It used to clear the cached master key and nothing
  else — so the next automatic sync, five minutes later by default, silently reopened the
  vault using the Sync PIN saved in the OS keychain. The command told you the next sync
  "will ask for the PIN or a key touch". It did not ask; it just used the saved one.

  Locking now also **refuses that stored PIN** until somebody unlocks deliberately.
  Background sync cannot prompt, so while locked it pauses and says so instead of quietly
  undoing what you just did. Anything you trigger yourself — *Sync Now*, *Unlock Vault* —
  counts as unlocking.

- **Auto-lock after idle** (`autoLockMinutes`, 60 by default, `0` disables). The master key
  previously stayed in the extension host's memory for the whole window's life, with the
  manual command as its only eviction.

  **Idle means *you* have been idle** — an action of yours that touches a stored secret:
  opening or copying a credential, connecting, installing a key, editing an entry,
  unlocking. Not mouse movement, and explicitly **not background sync**: a cycle running
  on a timer is not you being present. That distinction is the whole feature — measuring
  "time since the key was last used" made the setting do nothing at all once `autoSync`
  was on, because sync touches the key every five minutes.

  What locking does **not** do, stated plainly because the previous message implied
  otherwise: your credentials keep working locally. Passwords, SSH keys, VPN configs and
  DB connection strings live in the OS keychain and are not protected by the vault key —
  the vault key only opens the encrypted copy that leaves the machine.

## [0.24.0] — 2026-08-23

Renamed to **CredsForDevs**, and the first release that talks to a Cred Vault Server
with a precondition rather than hoping two machines never write at once.

### Added

- **Scheduled vault snapshots.** Right-click an account → *Set Backup Location…*, and the
  extension writes a dated, encrypted snapshot into that folder on a timer
  (`backupIntervalHours`, 24 by default). Any folder works — a NAS mount, an rclone
  mount, a Google Drive or OneDrive sync folder — because the folder is all it knows.

  A snapshot is a **copy of ciphertext**: the same encrypted envelope the sync location
  already holds, so no PIN is needed to take one and it runs unattended. Restore one with
  the existing *Import / Restore*.

  This is deliberately separate from the sync location, and the difference is the point:
  **sync merges, so a deletion travels to every machine.** Snapshots are what you go back
  to when the deletion was the mistake. Choosing a folder inside the sync location asks
  for confirmation, because on one disk they die together.

  Four rules it inherits from the server's backup, each of which came from an actual
  failure rather than from taste: identical bytes are not re-written; retention never
  deletes the newest snapshot whatever its age; an empty vault is never snapshotted over
  a good history; and each file is written under a temporary name and renamed only once
  complete, because a sync client uploads whatever appears the moment it appears.

### Fixed

- **`Set Backup Location…` did not appear in the menu at all.** It was contributed with the
  group `3_manage@0b`; VS Code expects an integer after the `@`, so the item was silently
  dropped. Nothing errored — the feature was simply invisible.
- **`Lock Vaults` was reachable only from the command palette**, while `Unlock Vault` sat in
  the account menu. They are a pair: testing a security key means locking and then
  unlocking, and half of that could not be found. Lock now sits directly under Unlock.
- **You no longer appear in your own Team list.** Neither the server's `/api/team` nor the
  folder scan excludes the caller — they cannot, since neither knows which of your
  accounts is being looked at — so the account you were viewing offered to share a
  credential with itself. Your *other* accounts stay, because moving a credential from a
  work vault to a personal one is a real thing people do.

### Security

- **Copied secrets now expire.** Every clipboard copy of a password, private key, DB
  connection string or "all fields" block is cleared after 45 seconds — but only if the
  clipboard still holds exactly what was copied, so a later copy of your own is never
  destroyed. Previously a copied password stayed on the clipboard indefinitely, where
  OS clipboard history and cross-device sync could retain it.

### Fixed

- **A wedged vault server no longer hangs sync forever.** Requests to the Cred Vault
  Server had no timeout: a server that accepted the connection and then stopped answering
  left the request pending for the life of the window, and auto-sync's single-cycle guard
  meant nothing synced again. Every request now fails after 60 seconds with a message that
  distinguishes "did not answer" from "unreachable".
- `npm test` ran no tests. `node --test out/test/` resolves the directory as a module on
  Node 22+ and exited with `MODULE_NOT_FOUND`; the script now passes a glob.

### Changed

- **Renamed to CredsForDevs.** The display name, the activity-bar container, the settings
  section and all 37 command titles now read *CredsForDevs*, and the package identifier is
  `creds-for-devs`.

  Two things deliberately did **not** change, because renaming them would break data rather
  than branding:

  - the **vault format identifiers** (`cred-ssh-manager-backup`, and the HKDF context strings
    `cred-ssh-manager/webauthn` and `cred-ssh-manager/envelope-mac`). They are on-disk format
    contracts; renaming them would make every existing vault and every security-key wrap
    unreadable, including ones already sitting on a NAS or a server.
  - the **command and settings namespace** (`credSshManager.*`). Renaming settings keys would
    silently discard every user's configuration. The namespace is internal; nothing shows it
    to a user except `settings.json`.

  Because the package identifier is half the extension ID, and VS Code keys `SecretStorage`
  by that ID, **upgrading from `cred-ssh-manager` does not carry secrets across**. Export
  first (*Backup to NAS* / *Export Secrets*), install, then import.

- The extension moved into the `dew_flow_creds_for_devs` monorepo alongside the server it
  talks to (`src_vs_code/` and `src_minimalapi_server/`). The server was previously an
  undiscoverable sibling checkout.
- Licensed under MIT (was `UNLICENSED`), and prepared for Marketplace publication.

## [0.23.0] and earlier

Developed as a private extension; see `research/PLAN_sharing.md` and
`research/PLAN_audit_followups.md` in the repository for the design records of the
sharing feature and the security audit follow-ups (KDF versioning, causal-merge sync,
envelope MAC, PIN re-key, remote vault deletion, notes moved to SecretStorage).
