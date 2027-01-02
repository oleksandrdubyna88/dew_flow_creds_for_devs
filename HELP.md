# CredsForDevs: the help

The same text as **Help** in the extension (the yellow question mark), without its pictures. It is written by `npm run help:md`: change the texts in `src_vs_code/src/helpEn.ts` and not here.

For an AI: answer from this text, in the language of the question, with the exact names of the commands. If it does not say, tell the person so. Never ask for a password, a PIN, a key or a recovery code.

## Find a message and its remedy

### What it is

Lists the messages and problems of CredsForDevs, each with its cause and what to do. Search it yourself, or give it to an AI and ask.

### Why

A message often says what happened, but not what to do next. An AI that has this text can answer from it and does not have to guess.

### How to set it up

Nothing to set up. The help works without a network connection.

### How to use it

**Search yourself**

- Copy the message, without names and numbers of your own.
- Paste it into the search box of the help.
- If nothing is found, use fewer words from the middle of the message.

**Ask an AI**

- Press **Copy for an AI** in an article to copy that article, or **Copy the whole help for an AI** in the index to copy everything.
- Paste it into the chat.
- Or give an AI with internet access the address of the same text: https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/main/HELP.md

Then tell the AI:

- the exact message, or what you see;
- what you did just before;
- your system: Windows, macOS, Linux or WSL, and whether the window is a remote one;
- the version of the extension, from the **Extensions** view of VS Code;
- that it must answer from this help, and say so when the help has no answer.

**Never give an AI** a password, a PIN, a key, a recovery code, a one-time code, a token of **Share with Claude Code…** or a connection string with a password. No answer needs them.

**CredsForDevs: Show Diagnostics** opens the log of the window. Read the text before you share it. Take out names, addresses and paths that are private.

### What can go wrong

An AI can guess and sound sure. Check that the command or button it names stands in the help before you follow it. Be careful with advice to delete or reset something, and make a backup first. See *Keep dated copies of a vault*.

The address shows the text for the newest version. If your extension is older, a button can be missing or have another name. The help inside the extension fits your version.

To let an AI work with your entries, and not only answer questions, see *Open entries to agents*.

## Start using CredsForDevs

### What it is

CredsForDevs keeps your passwords, keys, servers and commands in VS Code, encrypted, and lets you use them without typing them again. This page takes you from an empty view to a first entry that is also stored in a second place.

### Why

Without this, secrets live in notes, chats and `.env` files. Here they live in one vault that follows you to your other computers.

### How to set it up

Open the **CredsForDevs** view: its icon is in the Activity Bar.

- Press the **Add Account** button in the title bar of the view: the sign of a person with a plus.
- Choose Microsoft or Google and sign in. *Sign in and remove an account* has the details.
- A new empty account gets nine folders, one for each kind of entry.

### How to use it

Add a first entry:

- Right-click the `passwords` folder and choose **Add Entity**.
- Fill in **Name**, the login and the password. Press **Save**.
- Click the new row. The entry opens, and each value has a copy button beside it.

Then give the vault a second place. Until you do, it exists on this computer only.

- Right-click the account row and choose **Set Sync Location…**.
- Choose `Folder…` for a folder on your disk, a network share or a synced drive. Choose `Vault server URL…` if your team runs a server.
- Right-click the account row and choose **Set Sync PIN**. Use at least 8 characters, or at least 12 if they are all digits. Use the same PIN on every computer.
- Press **Sync Now (NAS)** in the title bar of the view.

The vault is encrypted before it leaves your computer. Somebody who opens the file there can see whose account it is, but not your entries.

Automatic sync is off at first. *Sync a vault between computers* shows how to turn it on. Next, read *View, add and copy an entry*.

### What can go wrong

- Without a sync location everything works, but a lost disk means a lost vault. VS Code shows a red warning every hour until you set one.
- Nobody can reset a forgotten sync PIN. Set up a recovery code, see *Print a recovery code*.
- When you change the sync location, nothing is copied from the old place. The next sync writes your vault to the new one.
- A folder suits one person, or a few people who trust each other. A server also checks who sends a shared entry.

### Messages

- **No account profiles yet — run "CredsForDevs: Add Account" first.**
  - Why: The command needs an account, and there is none.
  - What to do: Press **Add Account** in the title bar of the view and sign in. See *Start using CredsForDevs*.

## Sign in and remove an account

### What it is

Adds an account to CredsForDevs with your Microsoft or Google sign-in, and removes it again. Each account has its own tree and its own vault.

### Why

The sign-in says who you are, so a vault server can let you in and colleagues can share with you. You need an account also when you use one computer and no server.

### How to set it up

**Microsoft:** nothing to prepare. The sign-in of VS Code is used.

**Google:** you need an OAuth client once. In the Google Cloud Console choose **Credentials**, create an OAuth client ID of the type **Desktop app**, and keep its client id and client secret. If you sync with a vault server, its operator must add the same client id to `GOOGLE_AUDIENCES`.

### How to use it

- Press **Add Account** in the title bar of the view, and choose **Microsoft** or **Google**.
- The first time with Google, paste the client id, then the client secret. Then finish the sign-in in the browser within 5 minutes.
- If you already have a vault, set its location and its PIN: see *Sync a vault between computers*. Its entries appear after the next sync. If you have none, you get a set of empty folders.

What to do next is in *Start using CredsForDevs*.

**If Google refuses the client:** run **CredsForDevs: Reset Google OAuth** from the Command Palette and press **Reset**. It forgets the client secret and all Google sign-ins of this computer. It does not forget the client id: if that is wrong, also empty the setting `credSshManager.googleClientId`.

**On a company server, for a role that may not export,** there is no second question. The vault stays on the server as it was at the last sync, so press **Sync Now (NAS)** before you remove the account. See *Roles and projects in a company*.

**To remove an account:** right-click it -> **Sign Out / Remove Account** -> **Remove**. If the account has a sync location, a second question follows:

- **Keep remote** removes the account from this computer only. You can add it again later and get back everything that was synced. So press **Sync Now (NAS)** before you remove it.
- **Delete remote too** also deletes the vault in the sync location. A computer that still has this account writes its copy there again at its next sync.
- `Esc` stops everything, and nothing is removed.

**Microsoft and a vault server:** leave `credSshManager.microsoftApiScope` empty. Most servers give the value themselves. Fill it in only when the operator of the server gives you one.

### What can go wrong

Without a sync location and without a snapshot, removing an account deletes the only copy of its entries. Check *Sync a vault between computers* or *Keep dated copies of a vault* first.

Removing a Microsoft account does not end the Microsoft session of VS Code. End it in the **Accounts** menu of the Activity Bar.

### Messages

- **Google token exchange failed: …**
  - Why: Google did not accept the client id or the client secret.
  - What to do: Run **CredsForDevs: Reset Google OAuth** from the Command Palette and press **Reset**. If the client id is wrong, also empty the setting `credSshManager.googleClientId`. Then press **Add Account** again and paste both values.
- **Vault server rejected the … token for … (401). Sign in again.**
  - Why: The sign-in ended, or the server expects another tenant or application. Nothing in your vault is lost.
  - What to do: Sign in again. If the message stays, ask the operator to check `MS_TENANT`, `MS_AUDIENCES` or `GOOGLE_AUDIENCES`.
- **Vault server refused … (403) — outside the allowed domain, or not permitted.**
  - Why: The domain of your email address is not on the list of the server, or your account may not use it.
  - What to do: Ask the operator to add the domain to `ALLOWED_DOMAINS`, or use your company account.
- **Microsoft sign-in needs `credSshManager.microsoftApiScope` set to your Entra app registration’s API scope**
  - Why: An old server does not tell the extension which Microsoft scope it needs. The row **Team** then shows `refused (401)`.
  - What to do: Ask the operator for the value and write it into `credSshManager.microsoftApiScope`. Servers from version 0.2.3 on give it themselves when `MS_CLIENT_SCOPE` is set.
- **Timed out waiting for the Google sign-in redirect (5 minutes).**
  - Why: The sign-in in the browser was not finished in 5 minutes.
  - What to do: Press **Add Account** again, and finish the sign-in in the browser tab that opens.
- **State mismatch in the Google redirect — possible interception.**
  - Why: The answer came from another sign-in, most often from an old browser tab.
  - What to do: Close the old tabs of the Google sign-in and press **Add Account** again. If it happens each time, do not go on: ask the person who looks after your computer.
- **No active … session for …. Sign in now?**
  - Why: VS Code no longer has a sign-in for this account.
  - What to do: Press **Sign in** and choose the same account. If you choose another one, the restore stops with **Restore failed: no active**.
- **Local profile removed, but the remote vault could not be deleted: …**
  - Why: The folder or the server could not be reached, or you may not write there.
  - What to do: The account is gone from this computer, and the vault is still in the old place. Delete the file there by hand, or ask the operator of the server.

## Sync a vault between computers

### What it is

Keeps one vault the same on all your computers, through a folder or a server of your choice. You sync by hand, or the extension does it by itself.

### Why

With no sync location, the entries are on this computer only, and a broken disk takes them with it. Which place to choose is in *Start using CredsForDevs*.

### How to set it up

- Right-click the account -> **Set Sync Location…**, and choose **Folder…** or **Vault server URL…**. A server address is checked before it is saved. For a git repository see *Sync through a git repository*.
- Right-click the account -> **Set Sync PIN**. This PIN encrypts the vault. Use at least 8 characters, or at least 12 if you use only digits. One repeated character and well-known passwords are refused.
- Run **Sync Now (NAS)** once, to write the vault to the new place.
- On each other computer, add the same account, set the same location and type the same PIN.

For automatic sync, turn on `credSshManager.autoSync` in the VS Code Settings. It is off by default. When it is on, a sync runs at start, a few seconds after each change, and every 5 minutes (`credSshManager.autoSyncIntervalMinutes`).

### How to use it

Press **Sync Now (NAS)** in the title bar of the view. It syncs all accounts, and then says what it did:

- **Sync finished**: changes were received or sent.
- **Already in sync**: there was nothing to do. The message can also name the last time this vault was sent.
- **Nothing can sync yet** or **Synced 1 of 2 accounts**: an account is not ready. The message gives the reason, and a button that fixes it or shows the details. The same reason stands in grey on the account row.

**To change the PIN**, run **Set Sync PIN** again. A message says that the old PIN no longer opens the vault. Type the new one on every other computer.

How changes of two computers are put together is in *Choose between sync and snapshots*.

### What can go wrong

While an account has no sync location, a red message reminds you every hour. No setting turns it off. A local folder is enough to stop it.

An account with a location that did not sync for 3 days shows a warning every 4 hours.

Sync needs an unlocked vault: see *Lock and unlock the vault*. With a security key and no stored PIN, you touch the key once. Then syncs run without it until the vault locks.

If you change the PIN while the location cannot be reached, the vault there keeps the old PIN. Run **Set Sync PIN** again when the location is back.

When you change the location, the vault in the old place stays there. Nothing deletes it.

On a company server, **Set Sync Location…** is refused for a role that may not export. See *Roles and projects in a company*.

### Messages

- **No sync location for …: the data is stored on this computer only and can be lost**
  - Why: The account has no sync location. The message comes back every hour and cannot be turned off.
  - What to do: Press **Set Sync Location…** in the message and choose a folder or a server. A local folder is enough to stop the message, but it does not protect you from a broken disk.
- **… cannot be reached: the name is not found (no DNS record).**
  - Why: The address has a typing mistake, or it is known only inside your company network. The location was not saved.
  - What to do: Check the address, connect the VPN, and run **Set Sync Location…** again.
- **… answers, but it is not a Cred Vault Server (…**
  - Why: Another website or a sign-in page of a proxy answered. The location was not saved.
  - What to do: Ask the operator for the exact address. Type it without `/api` at the end.
- **Vault server unreachable (…): …**
  - Why: There is no network, the VPN is off, or the certificate is not trusted. A server that is starting or overloaded says **did not answer within 60s** instead. Your vault on this computer is complete.
  - What to do: Check the network and the VPN, wait a minute, and run **Sync Now (NAS)** again. For a certificate problem, tell the operator: see *Install your own vault server*.
- **Nothing can sync yet. …**
  - Why: No account is ready. The message names the first one and the reason: locked, no location, or no PIN.
  - What to do: Press the button in the message. It opens the command that fixes this reason.
- **the NAS file does not decrypt with this machine's PIN**
  - Why: The PIN was changed on another computer, or you typed another one here. Or you changed it here while the sync location could not be reached.
  - What to do: Run **Set Sync PIN** and type the PIN that the vault still has: the one of the other computer, or your old one. Nothing was overwritten.
- **The vault of … failed its integrity check — its stored file (account, unlock keys, or the encrypted blob) was modified at the sync location.**
  - Why: Something other than CredsForDevs changed the vault file. Sync of this account is paused, and the data on this computer is safe.
  - What to do: Find out who can write to the sync location. Put back a good copy of the file, for example the newest snapshot under the old file name, and sync again.
- **Vault upload failed: HTTP …**
  - Why: The server did not take the vault. With 413 the vault is larger than the server allows (8 MiB by default). With 429 too much was sent in a short time.
  - What to do: For 429, wait a few minutes. For 413, remove large attachments and images, or ask the operator to raise `MAX_VAULT_BYTES`.
- **No Sync PIN and no security key — the vault cannot be opened for sync.**
  - Why: This computer does not know how to open the vault.
  - What to do: Run **Set Sync PIN**. If the vault already exists on another computer, type the same PIN as there.
- **the vault was being changed while it was synced. Nothing was replaced; run the sync again.**
  - Why: Entries were saved, again and again, while the sync was running.
  - What to do: Run **Sync Now (NAS)** again when nothing is being saved.
- **… has not synced for … days.**
  - Why: The vault was locked, or the folder or server could not be reached. The message often adds the reason.
  - What to do: Unlock the vault, make the location reachable, and press **Sync Now** in the message.
- **The vault server at … no longer serves this version of CredsForDevs. Update the extension.**
  - Why: The server is newer than your extension.
  - What to do: Update CredsForDevs in the Extensions view and reload the window.
- **Use at least 8 characters — this PIN guards data stored off your machine.**
  - Why: The sync PIN is too short. A PIN of digits only needs at least 12 of them.
  - What to do: Type a longer PIN. Several words are easy to remember. The PIN of one entry may be shorter: see *Protect an entry with its own PIN*.
- **Could not unlock the vault with the current PIN/key — PIN not changed.**
  - Why: To change the PIN, the vault must first be opened with the old PIN or a security key.
  - What to do: Run **Set Sync PIN** again and answer the second question with the old PIN or the key. If you have neither, use **Unlock Vault (Recovery Code)…**.

## View, add and copy an entry

### What it is

An entry holds one thing you need: a password, a server, a key, a command. You see all entries as a tree in the **CredsForDevs** view, and you open, copy or use them from there.

### Why

One place and one way to work for every kind of secret.

### How to set it up

Nothing to set up. You need an account first: see *Start using CredsForDevs*.

### How to use it

**Add.** Right-click an account or a folder and choose **Add Entity**. Fill in **Name** and choose a **Type**: Credential, SSH connection, SSH key, VPN, Database, Terminal command, Script, Config file or Payment instrument. In a folder with a type, the type is already chosen. Press **Save** or Ctrl+S (Cmd+S on a Mac). Esc closes the form without saving.

**Open.** Click a row to open the entry. The next click uses the same tab. Double-click to keep the entry in a tab of its own. **View Details** in the right-click menu does the same. Esc closes the tab.

**Copy.** Most values have a copy button beside them. Passwords and other secrets show as dots, and the button copies the real value. **Copy All** at the top copies the main fields as text, with the password and the notes, but without private keys, files and card data. An SSH entry also has the row **SSH command**. If Windows shows a second row, **SSH command (any machine)**, take that one for another computer.

**Change.** Right-click the entry and choose **Edit**. Passwords, private keys, VPN files and the secrets of one-time codes are not shown in the form. Leave these fields empty to keep them. Other fields show what is stored: the login, notes, a connection string, a config file, a card. **If you empty one of these and save, the value is deleted.**

The right-click menu shows what an entry can do:

- **Copy Password**, **Copy Login** and **Copy One-Time Code**.
- **Open Site in Browser**, when the entry has a URL.
- **Connect SSH** for a server: see *Connect to a server over SSH*.
- **Run in Terminal** for a command: see *Save and run terminal commands*.

**Refresh** in the title bar draws the tree again. VS Code adds **Collapse All** beside it. The view remembers which rows were open, also after a restart.

### What can go wrong

- Text you did not save is lost when the form closes. Locking the vault closes open forms.
- **Toggle SSH (on/off)** does almost nothing today. **Connect SSH** stays in the menu, and the next save of the entry turns SSH on again. It only decides whether the entry is offered as a jump host. To put a server away, move it to the Trash, see *Delete and restore entries*.
- On Linux without a system keyring, VS Code stores secrets in a weak form. The extension warns you once. Install `gnome-keyring` or `kwallet`.

### Messages

- **The computer running this VS Code window — not a machine you are connected to — may have no OS keyring for VS Code to use: …**
  - Why: On this Linux computer no keyring was found. VS Code then stores secrets in a weak form that other people could read from the disk.
  - What to do: Install `gnome-keyring` or `kwallet` on the computer where the VS Code window runs, start it in your session, and sign in again. The warning is shown only once.
- **Name is required. / Host is required for an SSH connection. / Port must be an integer between 1 and 65535.**
  - Why: The form is not complete, or the port is not a number. Nothing was saved.
  - What to do: Fill in the field that the message names and press **Save** again. You can leave the port empty.
- **"…" is not a web address. / … only http and https. / This URL contains a user name or password, so it is not opened. …**
  - Why: The **URL** field holds something that is not opened in a browser: another kind of address, or one with a password in it.
  - What to do: Right-click the entry, choose **Edit** and write the address as `https://shop.example.com`. Put the login and the password into their own fields.
- ****Toggle SSH (on/off)** seems to do nothing.**
  - Why: The command only decides whether the entry is offered as a jump host. **Connect SSH** stays, and the next save of the entry turns SSH on again.
  - What to do: Nothing is broken. To put a server away, move it to the Trash (see *Delete and restore entries*) or to another folder.

## Sort entries into folders

### What it is

Folders keep your tree in order. You can give a folder a type and a colour, move entries between folders, and make copies.

### Why

A long flat list is slow to read. A folder can also carry one rule, such as agent access, for everything in it.

### How to set it up

Nothing to set up. A new account already has nine folders.

### How to use it

**Add a folder.** Right-click an account or a folder and choose **Add Folder**. Type a name, then choose a type:

- one of the nine kinds: the folder then accepts only entries of that kind;
- **Any type**: the folder accepts everything;
- **Project**: a folder with nine folders inside. See *Give a project its own folders*.

Inside a typed folder there is no such question. The new folder gets the same type. Right-click a folder and choose **Change Folder Type…** to change it later.

**Move.** Drag a row onto a folder, or right-click it and choose **Move to Folder…**. **(profile root)** in that list is the top level of the account.

**Order.** Right-click a folder and choose **Move Up** or **Move Down**. Entries are always in alphabetical order.

**Colour.** Right-click a folder, choose **Edit** and pick one of twelve colours. Terminals opened from the folder get this colour. A folder without a colour gets one when its first terminal opens.

**Copy.** Right-click an entry or a folder and choose **Clone…**. The copy of an entry has the same settings but no secrets. The copy of a folder is empty.

**Several rows.** Hold Ctrl (Cmd on a Mac) or Shift and click the rows. **Delete**, **Restore**, **Share with…** and **Export / Share Externally…** then act on all rows of the same account. Every other command acts on one row.

### What can go wrong

- You cannot move rows from one account to another. Share or export them instead: see *Share entries with colleagues*.
- **Change Folder Type…** moves nothing. Entries that do not fit the new type stay in the folder.
- **Change Folder Type…** with **Project** does not add the nine folders. Only **Add Folder** does that.
- A folder cannot go back to having no colour. Open terminals keep the colour they started with.
- Folders that your company manages cannot be moved, renamed or deleted here. See *Roles and projects in a company*.

### Messages

- **Folder "…" holds only … entities — "…" is ….**
  - Why: The folder has a type and accepts only entries of that kind.
  - What to do: Choose a folder of the right type, or right-click the folder and choose **Change Folder Type…** and **Any type**.
- **Cannot move items between account profiles. / Cannot move a folder into itself.**
  - Why: You dropped a row on another account, or a folder on itself or on a folder inside it.
  - What to do: Drop the row on a folder of the same account. To bring an entry to another account, create it there again or use **Share with…**. See *Share entries with colleagues*.
- ****Move Up** and **Move Down** are not in the menu of an entry.**
  - Why: Only folders have an order of their own. Entries are always in alphabetical order.
  - What to do: Change the name of the entry, for example to `1 web server`, if it must come first.

## Give a project its own folders

### What it is

A project folder holds everything for one project, already sorted. You create it in one step and get nine folders inside, one for each kind of entry.

### Why

You do not build the same set of folders by hand for each project. You can also open or close a whole project to AI agents in one place.

### How to set it up

Nothing to set up.

### How to use it

- Right-click the account, or a folder without a type, and choose **Add Folder**.
- Type the name of the project, for example `Warehouse`.
- In the list of types choose **Project**.

You get a folder with these nine folders inside: `db`, `vpn`, `ssh keys`, `ssh connections`, `passwords`, `terminal`, `scripts`, `config`, `payments`. Each accepts only its own kind of entry.

They are ordinary folders. You can rename them, move them, delete the ones you do not need, and add more.

To set agent access for the whole project, right-click the project folder and choose **Edit**. Open **Agent access** and tick what agents may do. The folders and entries inside follow it, unless you set something else on one of them. *Open entries to agents* explains each permission.

### What can go wrong

- **Change Folder Type…** with **Project** changes only the type of the folder. It adds no folders. To get them, add a new folder with the type **Project** and move your entries there.
- A project folder is not a company project. Company projects are made on a server by an administrator, and they decide who may see what. See *Roles and projects in a company*.

### Messages

- **I changed a folder to the type **Project**, and no folders appeared.**
  - Why: **Change Folder Type…** changes only the type. The nine folders are made only when you add a new folder.
  - What to do: Right-click the account, choose **Add Folder** and then **Project**. Move your entries into the new folder.

## Find an entry fast

### What it is

Type a few letters and the tree shows only the entries that match. You can also search by what an entry has, for example a one-time code.

### Why

A search is faster than opening folders one by one.

### How to set it up

Nothing to set up.

### How to use it

**Filter the tree.** Press the **Filter Credentials…** button in the title bar of the view, or click the **Search** row at the top of the tree. With the focus in the view you can press Ctrl+Alt+F (Cmd+Alt+F on a Mac). The tree changes as you type. Enter keeps the filter, Esc brings back the previous one.

The filter reads names, hosts, users, ports, commands and their descriptions, key paths, script languages and tags. With several words, an entry must match all of them.

You can add special words:

- `has:totp`, `has:cli`, `has:env`, `has:code-access`, `has:deps`, `has:attachment`, `has:image`
- `is:ephemeral` for entries that delete themselves: see *Make an entry delete itself*
- `mcp:visible`, `mcp:usable`, `mcp:rotate`, `mcp:create`, `mcp:delete-own`, `mcp:delete-any` for what agents may do: see *Open entries to agents*
- `mcp:folder-edit`, `mcp:folder-create`, `mcp:folder-delete-own`, `mcp:folder-delete-any` for what agents may do with folders

For example, `web mcp:usable` finds entries with `web` in them that agents may use.

**Go back to the full tree.** Press **Clear Filter** in the title bar, or the × on the **Search** row. The row you had selected stays in sight.

**Open an entry by name.** Press Ctrl+Alt+P (Cmd+Alt+P on a Mac), or run **CredsForDevs: Go to Credential…**. Type a part of the name and press Enter. The entry opens. The list holds the entries of all your accounts.

**Find an entry by its id.** Agents and the log of their calls (*See what agents did*) name entries by id. Choose **Show Entry by id…** in the ... menu of the view and paste the id. The tree shows the row.

### What can go wrong

- The filter never reads secrets or the **Notes** field. It does not read the login of a **Credential** either.
- Special words find entries, not folders. A folder stays in the tree when something inside it matches.
- While a filter is on, other entries look as if they are gone. Look at the **Search** row first.

### Messages

- **nothing matches / unknown filter: …**
  - Why: A filter is on and hides every entry that does not match. Or a special word is misspelled, for example `has:otp` instead of `has:totp`.
  - What to do: Press **Clear Filter** in the title bar of the view, or the × on the **Search** row. *Find an entry fast* has the list of special words.
- **No entry with id "…" is in any unlocked vault. Ids are per vault — check the right account is signed in.**
  - Why: The entry was deleted, is in a locked vault, or belongs to another account.
  - What to do: Unlock the vault, or add the account the id comes from, and run **Show Entry by id…** again.

## Commands, shortcuts and text size

### What it is

Work faster with the keyboard, find the commands that have no button, and make the text larger or the colours clearer.

### Why

Some commands are only in the Command Palette, and nobody finds them by clicking.

### How to set it up

Nothing to set up. To change a shortcut, open **Keyboard Shortcuts** in VS Code and search for `CredsForDevs`.

### How to use it

**Shortcuts.** On a Mac press Cmd instead of Ctrl:

- Ctrl+Alt+P: **Go to Credential…**
- Ctrl+Alt+L: **Lock Vaults (clear cached keys)**
- Ctrl+Alt+F: **Filter Credentials…**
- Ctrl+Alt+C: **Copy Password** of the selected row
- Ctrl+Alt+Enter: **Connect SSH** to the selected row

The last three work only with the focus in the view. Click a row first.

**Commands without a button.** Open the Command Palette (Ctrl+Shift+P) and type `CredsForDevs:`:

- **Go to Credential…**: see *Find an entry fast*
- **Generate Password or Passphrase…**: see *Generate passwords, keys and phrases*
- **Health Report (weak, reused, exposed)**: see *Find weak and reused passwords*
- **Check Clipboard for Vault Secrets** and **Scan This File for Vault Secrets**
- **Export Secrets (backup to NAS)** and **Import Secrets (restore backup)**
- **Withdraw a Share You Sent…**
- **Forget Agent Consents on This Machine**
- **Set Up the WSL Agent Relay**
- **Prepare Database Container**, useful on Windows only: see *Let an agent query a database*
- **Show Diagnostics**

**Text size.** The − and + buttons are at the top of every form, entry and help page. They change all CredsForDevs pages.

**Help.** Press **Help** in the title bar of the view. Search at the top, and choose one of five languages there.

**Settings.** **Settings** in the ... menu opens a page with one group, **Databases through a Remote Bridge**. It is about databases without a trusted certificate or without TLS. All other settings are in VS Code Settings. Search there for `credSshManager`. *All settings and what they do* explains each one.

**Colours of the tree.** Add them to `workbench.colorCustomizations` in VS Code. The names begin with `credSshManager.`, for example `credSshManager.folderIcon`, `credSshManager.historyIcon`, `credSshManager.searchAccent` and `credSshManager.depColor1` to `credSshManager.depColor12`.

**When something goes wrong.** Run **Show Diagnostics**. It opens the log of this window. **Copy path** in the message copies where the file is.

### What can go wrong

- Commands for one entry or folder need its row. From the Command Palette they do nothing. Right-click the row instead. Most commands for an account ask which account you mean.
- Read the log before you send it to somebody. It can hold paths and addresses of your network.
- The labels of buttons and commands are in English in every language. Only the help and its own buttons are translated.

### Messages

- **A command from the Command Palette or a shortcut does nothing.**
  - Why: Most commands need a row of the tree, and the Command Palette does not give them one. Most shortcuts work only with the focus in the **CredsForDevs** view.
  - What to do: Right-click the row and choose the command there, or click the row and press the keys again. To choose other keys, see *Commands, shortcuts and text size*.

## All settings and what they do

### What it is

Here you find every setting of CredsForDevs, its default, and what it changes.

### Why

Most people need two or three of them. The menus set some of them for you.

### How to set it up

Open VS Code Settings (Ctrl+, or Cmd+, on a Mac) and search for `credSshManager`. **Settings** in the ... menu of the view is another page. It is only about databases that a Remote Bridge reaches without a trusted certificate or without TLS.

### How to use it

**Sync.** See *Sync a vault between computers*.

- `credSshManager.nasBackupPath` (empty): the folder or server address for accounts without a location of their own.
- `credSshManager.accountNasPaths` (empty): the sync location of each account, as `"email": "location"`. **Set Sync Location…** fills it in.
- `credSshManager.autoSync` (`false`): sync in the background.
- `credSshManager.autoSyncIntervalMinutes` (`5`): minutes between background syncs. The smallest value is 1.
- `credSshManager.gitDeployKeys` (empty): which SSH key entry opens which git address. See *Sync through a git repository*.

**Snapshots.** See *Keep dated copies of a vault*.

- `credSshManager.backupLocation` (empty): the folder for snapshots of accounts without a folder of their own.
- `credSshManager.accountBackupPaths` (empty): the snapshot folder of each account. **Set Backup Location…** fills it in.
- `credSshManager.backupIntervalHours` (`24`): hours between snapshots. `0` turns them off.
- `credSshManager.accountBackupIntervals` (empty): the same for each account. **Set Backup Schedule…** fills it in.
- `credSshManager.backupRetainDays` (`30`): days to keep old snapshots. `0` keeps all. The newest one is never deleted.

**Protection.** See *Lock and unlock the vault*.

- `credSshManager.autoLockMinutes` (`720`): minutes without your work before the vault locks. `0` means never. It counts for every window on this computer, and works in user settings only.
- `credSshManager.secretClipboardTtlSeconds` (`45`): seconds before a copied secret is removed from the clipboard. The smallest value is 5.
- `credSshManager.breachCheck` (`false`): let the health report ask whether a password has leaked. See *Find weak and reused passwords*.

**Sign-in.** See *Sign in and remove an account*.

- `credSshManager.googleClientId` (empty): your own Google client for the Google sign-in.
- `credSshManager.microsoftApiScope` (empty): leave it empty. Fill it in only when the operator of your vault server gives you a value.

**Databases.** See *Keep database logins and open them*.

- `credSshManager.dbExtensions` (empty): which VS Code extension opens which type of database.
- `credSshManager.acceptSelfSignedDatabaseCertificates` (`false`): let agents reach a database through a Remote Bridge when its certificate is not trusted or when it has no TLS at all. With `true`, somebody between you and the server can pretend to be the database, and can get the password. It works in user settings only.

**Commands and terminals.** See *Save and run terminal commands*.

- `credSshManager.readCliHelp` (`true`): run `<tool> --help` to fill in the notes of a command.
- `credSshManager.restoreTerminals` (`true`): open your terminals again after a restart. It works in user settings only. See *Terminals after a restart*.

**Agents.** See *Share one entry with an agent*. These two work in user settings only.

- `credSshManager.agentGrantIdleMinutes` (`60`): minutes without use before the access of an agent ends. `0` means no such limit.
- `credSshManager.agentGrantMaxCalls` (`0`): how many calls one access allows. `0` means no limit.

**SSH agent in WSL.** See *SSH keys from the vault in WSL*. These three work in user settings only.

- `credSshManager.wslAgentRelay` (`false`): let programs in WSL use the keys of the SSH agent.
- `credSshManager.wslRelayCommand` (`creds`): how the `creds` program is started in WSL.
- `credSshManager.wslRelayDistros` (empty): which distributions get the relay. Empty means the default one.

**Pages and help.** See *Commands, shortcuts and text size*.

- `credSshManager.uiScale` (`0`): text size of all CredsForDevs pages, from `-5` to `5`. The − and + buttons change it.
- `credSshManager.helpLanguage` (`en`): language of the help: `en`, `ru`, `uk`, `de` or `es`.

### What can go wrong

- A setting that works in user settings only is ignored in the settings of a project. This way a project you download cannot change it.
- Settings are not encrypted, and VS Code can sync them. Never write a password or a PIN there.
- The text of `credSshManager.microsoftApiScope` in VS Code says that it is required. Most servers give the value themselves, so it can stay empty.

## Keep database logins and open them

### What it is

Store the login of a database once, and open it in the database extension you already use, without typing the password.

### Why

Connection strings with passwords often end up in files and chats. Here the string stays encrypted, and you copy it with or without the password.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **Database**.

- Choose the **Type**: postgres, mysql, mssql, mongodb, redis, clickhouse, elasticsearch or cassandra.
- Paste a **Connection string**, or fill in **Host**, **Port**, **Database**, **User** and **Password**. Each side fills in the other.
- For Cassandra the field **Database** is called **Keyspace**.
- For ClickHouse, Elasticsearch and Cassandra tick **Require TLS** if the server uses TLS (HTTPS). Then an agent's query never sends the password without TLS.
- Press **Save**.

To open it, you need a database extension in VS Code. If you have none, CredsForDevs offers to install one.

### How to use it

**Open.** Right-click the entry and choose **Open in DB Extension**. The same button is on the row. The string with the password goes to the clipboard, and the extension opens:

- In Database Client, turn on **Use Connection String** and press Ctrl+V.
- In MongoDB for VS Code, paste the string into the field that opens.

**Copy.** Right-click the entry:

- **Copy Connection String** copies everything, with the password.
- **Copy Connection String (no password)** leaves the password out. The host and the user name stay in it.

**Use another extension.** Set `credSshManager.dbExtensions`. The key is the type, the value is the id of the extension:

- `{ "mysql": "cweijan.vscode-mysql-client2" }`

AI agents can run queries without seeing the password: see *Let an agent query a database*. To reach a database behind a server, see *Use your vault on a remote host*.

### What can go wrong

- The string on the clipboard holds the password. It is cleared after 45 seconds, see *Clear secrets from the clipboard*.
- The form shows the stored connection string with its password. Take care when you share your screen.
- The database extension may save the connection in its own storage. CredsForDevs does not control that.

### Messages

- **For … the recommended extension is "…" (…) — it is not installed.**
  - Why: VS Code has no extension that can open this type of database.
  - What to do: Press **Install** in the message, wait until it is ready, and choose **Open in DB Extension** again.
- **Connection string — INCLUDING THE PASSWORD — copied to the clipboard. "…" exposes no add-connection command — open it and paste manually.**
  - Why: This database extension cannot be opened at the right place by another extension.
  - What to do: Open the extension, add a new connection and paste the string. Do it before the clipboard is cleared.
- **"…" has no stored connection string. / No connection string stored for this entry.**
  - Why: The entry was saved without a connection string and without a host.
  - What to do: Choose **Edit** and fill in **Connection string**, or **Host** and the other fields.
- **Nothing was copied: the password could not be told apart from the rest of this connection string.**
  - Why: The string has an unusual form, and the program could not be sure that the password is removed.
  - What to do: Choose **Edit** and write the string in the usual form, for example `postgresql://user:password@host:5432/name`.

## Start a VPN from the tree

### What it is

Keep the configuration of a VPN encrypted in the vault, and start or stop it with one click.

### Why

The config file often holds a key. In the vault it is encrypted, and it is on every computer you sync.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **VPN**.

- Choose the **VPN type**: openvpn, wireguard, ikev2, l2tp or other.
- Choose the **Config file (.ovpn / .conf / …)** from your disk.
- Leave **Started by** on **— built-in (detected) —** for OpenVPN and WireGuard.
- Press **Save**. Then delete the file you chose: saving does not remove it.

For another program, first save its command as an entry, see *Save and run terminal commands*. Then choose that entry in **Started by**. Write `{config}` in the command where the path of the config file must stand.

### How to use it

**Start.** Press **Start VPN** on the row, or right-click it. The computer asks for administrator rights. If the VPN program is missing, press **Install** in the message. Wait until the installation in the terminal ends, then start again.

**Stop:**

- WireGuard: **Stop VPN** on the row.
- OpenVPN on Windows: close the window it runs in.
- OpenVPN on Linux or a Mac: press Ctrl+C in its terminal.
- Started by your own command: stop it where that command runs.
- OpenVPN Connect: this program works in its own window. CredsForDevs only gives it the file. Press **Import profile** once, then connect and disconnect there.

**Get the file back.** Right-click the entry and choose **Save VPN Config As…**.

A VPN can also start before a server connection or a command that needs it. See *Run all commands of a folder*.

### What can go wrong

- WireGuard keeps running after you close VS Code. Use **Stop VPN** first.
- The types ikev2, l2tp and other have no start button until you choose something in **Started by**.
- A command that runs over SSH cannot use `{config}`. The file is on your computer, not on the server.
- While a VPN is in use, its config is also in a private folder of the extension, without encryption. It is removed when VS Code closes.
- A file you save with **Save VPN Config As…** is not encrypted. Delete it when you are done.

### Messages

- **… is not installed. Install it?**
  - Why: The program that runs this type of VPN is not on your computer.
  - What to do: Press **Install** and wait for the end of the work in the terminal. Then press **Start VPN** again.
- **"…" has no stored VPN config — open Edit and upload the file first.**
  - Why: The entry has no config file.
  - What to do: Choose **Edit** and pick the file in **Config file (.ovpn / .conf / …)**.
- **"…" is a … entry. The built-in launcher starts only WireGuard and OpenVPN — …**
  - Why: CredsForDevs cannot start this type by itself.
  - What to do: Save the command that starts your VPN as a **Terminal command** entry, and choose it in **Started by**. See *Start a VPN from the tree*.
- **OpenVPN runs in the foreground of the terminal it started in — press Ctrl+C there to disconnect. …**
  - Why: An OpenVPN connection lives in its own terminal or window, so **Stop VPN** cannot end it.
  - What to do: Press Ctrl+C in that terminal. On Windows close the OpenVPN window. With OpenVPN Connect, disconnect in its own window.
- **The launcher "…" has no command — … / The launcher "…" runs over SSH, and its line uses {config}, a file on this machine. …**
  - Why: The command chosen in **Started by** is empty, or it runs on a server while the config file is on your computer.
  - What to do: Open that command with **Edit**. Fill it in, or remove `{config}`, or set **Runs over SSH** to **Do not use**.

## Keep config files with secrets

### What it is

Store a whole config file, such as `.env` or `appsettings.json`, encrypted in the vault. Write it into a project when you need it, or let your program read it straight from the vault.

### Why

A config file with passwords in a project is easy to commit by mistake.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **Config file**.

- Choose the **Format**: JSON, .env, YAML, XML, TOML or INI.
- Type the **File name**, for example `.env`. It is a name, not a path.
- Paste the text into **Contents** and press **Save**.

The form checks the text as you type and shows the line with a mistake. You can save a file with a mistake. Its row in the tree then begins with `!!!-`.

### How to use it

**Change one value.** Choose **Edit**. For JSON and .env, the **Fields** tab shows each value on its own line. The rest of the file stays as it is, with its comments. For the other formats use **Raw**.

**Write it to disk.** Right-click the entry, choose **Write Config File Here…**, pick a place and press **Write config file**. If git does not ignore that place, you are asked first.

**See the last change.** Right-click it and choose **Show What Changed**. You see the names of the values that changed, not the values.

**Read it from your program.** No file is needed:

- Right-click the entry and choose **Enable Code Access…**. A key is now on the clipboard. It is shown only once.
- Put the key into the environment variable `CREDSFORDEVS_KEY`.
- Open the entry. In **Read this from code** choose your **Language**. There is ready code for 20 languages. It reads JSON: for another format, change the line that reads the text.

This needs the `creds` program (see *Use entries from a terminal*) and an open VS Code. To close the access, right-click the entry and choose **Revoke Code Access…**.

### What can go wrong

- A written file is an ordinary file without encryption. Add it to `.gitignore`.
- A file that git already tracks is never overwritten.
- If you lose the key, it cannot be shown again. Revoke the access and enable it again.
- **When you share the entry, the whole text is sent, with every secret in it.** The hint in the form says something else, and it is wrong today. To prevent it, tick **Not for export**.
- AI agents do not get the text.
- An entry with its own PIN cannot be read from code. See *Protect an entry with its own PIN*.

### Messages

- **The name of a config file in the tree begins with `!!!-`.**
  - Why: The text does not fit its format, for example a bracket is missing.
  - What to do: Choose **Edit**. The form shows the line with the mistake. Also look whether **Format** is right.
- **"…" is tracked by git. Writing a config of secrets into a tracked file is one …**
  - Why: Git already tracks the file, so your secrets would go into the next commit. The file is not written.
  - What to do: Write it under another name that `.gitignore` covers, or remove the file from git first with `git rm --cached`.
- **Not open to code yet. Right-click this entry and choose Enable Code Access…**
  - Why: No key has been made for this entry, or the access was revoked.
  - What to do: Right-click the entry, choose **Enable Code Access…** and put the new key into `CREDSFORDEVS_KEY`.

## Store cards, bank details and phrases

### What it is

Keep a bank card, bank details or a wallet phrase in the vault. You can also store a number mixed with a false one, so that somebody who sees it does not know which is real.

### Why

You need the whole card when you pay, and you do not want it in a note.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **Payment instrument**. Choose the **Form**:

- **Bank card**: number, **Expires**, name, **CVV**, **PIN** and the billing address. The form reads the **Payment system** from the number and warns you about a typing mistake. Paste a whole address and press **Split pasted address into fields**.
- **Bank details**: **IBAN**, **Account number**, **SWIFT / BIC** and the bank.
- **Hidden phrase**: the words of a wallet. This form is always woven. For a new phrase, see *Generate passwords, keys and phrases*.

**To weave a card or bank value**, tick its box, for example **Store the number woven with a decoy**. Then:

- Choose a **Weaving method** and remember it. It is stored nowhere. **Give each field its own method…** lets you choose one for each field.
- In **The other half** leave the decoy, or choose **My own second value — a real one I choose** and type a second real value of the same length.

**For a phrase**, **Second column** offers the same choice. **Layout** is **One under the other** or **Side by side**.

### How to use it

Click the entry to open it.

- An ordinary value has a copy button. A card number has two: digits only, and groups of four.
- **Show** displays the **CVV** or the **PIN** after one more question.
- For a woven value, pick your method and press **Unweave**. You get two rows. Copy the one you recognise. The page does not say which is real. A phrase asks a question first and hides again after 90 seconds.

### What can go wrong

- If you forget the method, the value is lost. Nobody can tell you the method, and it is not in a backup.
- Weaving helps when somebody sees the value. It does not stop somebody who can try every possibility.
- An entry with a woven value has no **Edit**. Read the value, make a new entry with it, and delete the old one.
- A CVV, a PIN, a phrase and second values that are kept without weaving are never sent when you share the entry. A woven number is sent with both halves. An export holds everything: see *Export entries to a file*.
- When you change the **Form**, the values of the old form are deleted. You are asked first.

A password can be woven too, see *Hide a password inside a pair*.

### Messages

- **This … does not add up. Worth checking — … / The checksum of … does not hold for ….**
  - Why: A digit or a word is wrong, two of them changed places, or another **Wordlist** is chosen.
  - What to do: Compare the value with your card or paper before you save. This matters most for a woven value, because nobody can check it later. For a phrase of your own words this is normal.
- **This entry has a field stored woven with a decoy (…). There is no original to put back in the form — …**
  - Why: A payment entry with a woven value cannot be edited, and **Edit** is not in its menu.
  - What to do: Open the entry, press **Unweave** and copy the value. Make a new entry with it and delete the old one.

## Get one-time codes for logins

### What it is

CredsForDevs shows the one-time code that a site asks for after the password, in the same entry as the password.

### Why

You do not need to pick up your phone each time you log in.

### How to set it up

You need the secret of the code. A site shows it as a QR code, or as text under "cannot scan?".

Right-click the entry, choose **Edit** and go to **One-time code (TOTP)**:

- Paste the text, or the `otpauth://` address, into the seed field.
- Or copy the QR code as a picture, press **Paste a QR image (Ctrl+V)** and then Ctrl+V.
- For Steam tick **Steam Guard (5-character code)**.
- Press **Save**.

**From Google Authenticator:** choose **Transfer accounts** and **Export accounts** in the app, and bring a picture of the QR code to your computer. If it holds several accounts, choose the one for this entry. Paste it again for the next entry.

### How to use it

- Right-click the entry and choose **Copy One-Time Code**. Paste it into the site.
- Or click the entry. The page shows the code and how many seconds it has left.

Some services ask for two codes in a row, for example AWS. In **Edit** tick **Show the next code as well as the current one**. Then copy the current code first and the next code after it.

To take the code out of an entry, choose **Edit** and tick **Remove the stored seed**. To list all entries with a code, type `has:totp` into the filter: see *Find an entry fast*.

### What can go wrong

- The password and the code are now in one place. For your most important accounts keep the code on another device.
- Keep the backup codes of the site. Without the secret, nobody can restore the code.
- The clock of your computer must be right. If it is wrong, the site refuses the code.
- Codes that count uses instead of time (HOTP) are not supported. Codes that use MD5 are not supported either.
- Do not leave the picture of a QR code on your disk. Anybody who has it can make your codes.
- When you share the entry, you are asked whether to send the secret of the code too. See *Share entries with colleagues*.

### Messages

- **The one-time code seed must be an otpauth:// URI or a base32 secret (letters A-Z, digits 2-7).**
  - Why: The text is not the secret of a code. Often it is the six-digit code itself or a part of the secret.
  - What to do: Copy the whole secret that the site shows under "cannot scan?", or paste the QR code.
- **That paste did not arrive as a picture. / That is not the shape of a QR code. / The QR code was found but is incomplete — …**
  - Why: The clipboard holds no picture, or the picture is too small, not sharp, or cut off at an edge.
  - What to do: Make the QR code larger on the screen and take a screenshot to the clipboard, with a white edge around the code. Press **Paste a QR image (Ctrl+V)** and then Ctrl+V.
- **That QR code is not an authenticator code. It carries: … / "…" was skipped: it is a counter-based (HOTP) code, …**
  - Why: The QR code holds something else, for example a web address. Or the account uses codes that count uses, which are not supported.
  - What to do: Use the QR code from the page where the site turns on the second step. Keep HOTP codes in your old app.
- **The codes just changed. Copy this pair again, in order — … / The codes changed since you copied the first one. …**
  - Why: A new code began between the two copies, so the pair no longer fits.
  - What to do: Copy the current code and then the next one again, in this order.
- **The site refuses a code that looks right.**
  - Why: The clock of your computer is wrong, or the code comes from another account.
  - What to do: Turn on automatic time in your system settings. If it still fails, set up the code again on the site.

## Keep notes and files with an entry

### What it is

Every entry has room for a note, one file and one image. They are encrypted together with the entry.

### Why

Recovery codes, a contract or a screenshot of a setup page belong beside the password they explain.

### How to set it up

Nothing to set up.

### How to use it

Right-click the entry and choose **Edit**.

- **Notes**: type any text, on as many lines as you like.
- **Additional file (pdf, office, text, archives — never executables)**: choose a file from your disk.
- **Additional image**: choose a picture.

Press **Save**.

To use them, open the entry with a click:

- The note is shown on the page.
- The **Additional** part has a button that saves the file to your disk, and one that saves the image.
- Click the image to make it twice as large. Click again to make it larger still. The third click makes it small again.

A new file takes the place of the old one. To delete one, choose **Edit** and tick **Remove the stored file** or **Remove the stored image**.

Each can be up to 4 MB. These types are accepted:

- files: pdf, doc, docx, xls, xlsx, ppt, pptx, odt, ods, odp, rtf, txt, md, csv, json, xml, yaml, yml, log, zip, 7z, gz, tar
- images: png, jpg, jpeg, gif, webp, bmp, svg

### What can go wrong

- The old versions of an entry do not keep the file or the image. If you replace a file, the old one is gone. See *Go back to an older version*.
- A card or a bank account with a woven value has no **Edit**. Add the note, the file and the image before you save it. See *Store cards, bank details and phrases*.
- The name of the file is not secret. Do not put a secret in the name.
- A PIN on the entry covers its secrets, but not the file and the image. See *Protect an entry with its own PIN*.
- When you share the entry, the notes are sent, but the file and the image are not. An export holds all three: see *Export entries to a file*.
- A file you save to your disk is an ordinary file, without encryption. Delete it when you are done.
- An agent can learn that an entry has notes, but it does not get their text.

### Messages

- **"…" is not an allowed type for this field. / "…" is larger than 4 MB.**
  - Why: The field accepts only the types in the list, up to 4 MB. Programs and scripts are never accepted.
  - What to do: Put the file into a `.zip` archive, or make it smaller. See *Keep notes and files with an entry*.

## Generate passwords, keys and phrases

### What it is

Create a strong password, passphrase, API key, SSH key pair or wallet phrase. You can do it in the form of an entry, or get a password on the clipboard without an entry.

### Why

A random password is stronger than one you make up, and you do not have to remember it.

### How to set it up

Nothing to set up.

### How to use it

**On the clipboard.** Run **CredsForDevs: Generate Password or Passphrase…** from the Command Palette. Choose `Password` for 32 mixed characters, or `Passphrase` for six words. The result is on the clipboard and is stored nowhere. It is cleared after a while, see *Clear secrets from the clipboard*.

**In an entry.** Open the form of an entry with a password. Under the password field there are three buttons:

- **Generate password** uses **Length** and the boxes `a-z`, `A-Z`, `0-9` and `!#%`. The password has at least one character from each box you ticked.
- **Generate passphrase** uses **Words**: 4, 5, 6, 8 or 10.
- **Generate API key** makes a key of 43 characters. It ignores the length and the boxes.

The new value is shown at once, and **Hide** covers it. It is stored when you press **Save**.

**An SSH key.** In the form of an **SSH key**, choose the type and press **Generate key pair**. `Ed25519 (recommended)` fits most servers. Copy the public key to your server.

**A wallet phrase.** In a **Payment instrument** with the form **Hidden phrase**, choose the number of words and the **Wordlist**, then press **Generate phrase**. The lists are BIP-39 in English, Japanese, Korean, Spanish, Chinese (Simplified and Traditional), French, Italian, Czech and Portuguese, and Monero in English. The last word carries a correct checksum. To save it, see *Store cards, bank details and phrases*.

### What can go wrong

- The generator does not change a password on the website or the server. Do that there, then save.
- If you copy a generated password and close the form without saving, the vault does not have it.
- Six words are weaker than 32 random characters. For a master password take eight words or more.
- Some sites refuse signs such as `#` or `%`. Untick `!#%` for them.
- A wordlist fixes which lengths are possible. If you ask for another length, the form takes a possible one and says so.

## Make an entry delete itself

### What it is

Give an entry a lifetime, and it deletes itself when the time is over.

### Why

A guest password or a token for one evening should not stay in your vault for years.

### How to set it up

Nothing to set up. The lifetime is a field of the entry.

### How to use it

Add a new entry, or right-click one and choose **Edit**. In **Lifetime** choose:

- **Forever**: the entry stays. This is the usual choice.
- **1 hour** or **1 day**: counted from the moment you save.
- **Until VS Code closes**: deleted when you open VS Code again, if it was closed for at least five minutes.
- **Until an agent uses it once**: deleted after one use by an AI agent. SSH keys do not have this choice. Do not use it for config files and payment instruments: the form offers it, but the entry then stays forever.

The row in the tree shows what is left, for example `expires in 5 h`.

When you edit the entry later, **Lifetime** stands on **Keep as is**. Leave it, and the old end time stays. Choose another value to start a new time. Choose **Forever** to keep the entry.

**Delete it now.** Right-click the entry and choose **Burn Now…**, then press **Burn**. This command is only on entries with a lifetime.

To see all such entries, type `is:ephemeral` into the filter: see *Find an entry fast*.

### What can go wrong

- The entry does not go to the Trash, see *Delete and restore entries*. Its secrets and its old versions are deleted on all your synced computers, and you cannot get them back.
- The time is checked once a minute, while VS Code is open. If VS Code is closed, the entry is deleted the next time you open it.
- When you copy the password yourself, that is not a use by an agent. The entry stays.
- A snapshot made earlier still holds the entry, see *Keep dated copies of a vault*.
- The password itself stays valid on the server. Change it there if it must stop working.

### Messages

- **An entry is gone, and it is not in the Trash.**
  - Why: It had a lifetime, and the time was over. Or somebody deleted it permanently on another computer.
  - What to do: Only a snapshot can bring it back, see *Keep dated copies of a vault*. To prevent this, set **Lifetime** to **Forever**.

## Go back to an older version

### What it is

Each time you change an entry, the old version is kept. The last three stay, so you can look at an old value, copy it, or bring it back.

### Why

You changed a password and the server still wants the old one. The old one is here.

### How to set it up

Nothing to set up.

### How to use it

**Look.** Open the entry in the tree with the arrow on its row. The old versions are below it: **previous version**, **2 versions ago**. Click one to open it.

**Copy an old secret without changing anything.** Open the entry. In **Dates & history**, press the copy button beside the version you need. It copies the password of that version. If there is none, it copies the private key, the connection string or the VPN file.

**Bring a version back.**

- Right-click the old version and choose **Restore This Version…**.
- Press **Restore** in the question.

The entry gets the old values. What it held before becomes the newest old version, so you can undo this the same way.

**Make a second entry.** Right-click an old version and choose **Clone…**. You get a new entry with the settings of that version and without its secrets.

Some things stay as they are now when you restore: agent access, **Not for export**, the lifetime, the PIN, code access, the SSH agent setting, the attached file and the image.

### What can go wrong

- Only three versions are kept. The fourth change removes the oldest one.
- Old versions are on this computer only. They are not synced, shared or put in a backup.
- The attached file and the image are not part of a version. See *Keep notes and files with an entry*.
- **Delete Permanently** removes the old versions too. **Move to Trash** keeps them: see *Delete and restore entries*.
- An entry with its own PIN asks for it before it shows an old version. See *Protect an entry with its own PIN*.

### Messages

- **That version is no longer kept. / the entry this version belongs to no longer exists**
  - Why: Only three versions are kept, and a newer change has pushed this one out. Or the entry itself was deleted.
  - What to do: Press **Refresh**. If you need the old value, look for it in a snapshot, see *Keep dated copies of a vault*.
- **Restoring "…" stopped part-way: … Run Restore This Version… on the same version again to finish it.**
  - Why: An error stopped the restore, so the entry holds a part of the old and a part of the new values.
  - What to do: Right-click the same version and choose **Restore This Version…** again.

## Delete and restore entries

### What it is

A deleted entry goes to the **Trash**, and you can bring it back. You can also delete it for good.

### Why

A wrong click should not cost you a password.

### How to set it up

Nothing to set up. The **Trash** folder appears in the account when you choose **Move to Trash** for the first time.

To empty it on a schedule, right-click the **Trash** row and choose **Empty the Trash Automatically…**. Choose 1, 3, 7, 30, 90 or 365 days. The days count from the moment an entry was deleted. The choice travels with the vault to your other computers. At first the Trash keeps everything until you empty it.

### How to use it

**Delete.** Right-click an entry or a folder and choose **Delete**. To delete several rows, hold Ctrl (Cmd on a Mac) and click them first. Then choose:

- **Move to Trash**: you can bring it back later.
- **Delete Permanently**: the entry, its secrets and its old versions are removed. The next sync removes them from your other computers too.

**Bring back.** Open **Trash**, right-click the row and choose **Restore**. The entry returns to its old folder. If that folder is gone, it returns to the top level of the account.

**Empty.** Right-click the **Trash** row and choose **Empty the Trash Now**. The question says how many items will be deleted.

Agents cannot see or use anything in the Trash.

### What can go wrong

- **Delete Permanently** and **Empty the Trash Now** cannot be undone here. Only a snapshot made earlier can bring the entry back, see *Keep dated copies of a vault*.
- The Trash is synced. What you empty here is emptied on your other computers.
- Entries with a lifetime skip the Trash when their time is over. See *Make an entry delete itself*.
- The two commands that empty the Trash are only in the menu of the **Trash** row. They do nothing from the Command Palette.
- If the password is still valid on the server, deleting the entry does not change that. Change the password there.

### Messages

- **I cannot find the command that empties the Trash.**
  - Why: The two commands are only in the menu of the **Trash** row. The row appears after you choose **Move to Trash** for the first time.
  - What to do: Right-click the **Trash** row in the tree, not the title of the view.

## Import hosts and passwords

### What it is

Brings your SSH hosts and logins into the vault from a file, so that you do not type them again.

### Why

One complete vault is easier to trust than two half-filled places.

### How to set it up

Export your data from the other program to a file. These files are read:

- `~/.ssh/config`: each host becomes an SSH entry with its address, user, port, jump host and port forwards. The key file is not imported: only its path is kept.
- CSV from Bitwarden, KeePass, LastPass or Termius: name, user, password, address, notes, one-time code and folder.
- JSON from Bitwarden or 1Password: login items only.

A `.kdbx` file of KeePass is not read. Export it from KeePass as CSV.

### How to use it

- Right-click the account -> **Import from ~/.ssh/config or another manager…**, and choose the file. The format is found by itself.
- A question shows how many entries were found and how many are left out. It gives the reason for the first eight.
- Press **Import**. Nothing is written before that.

SSH hosts go to the folder **Imported SSH**. Logins from JSON, and CSV rows without a folder, go to the folder **Imported**. Logins with an address come in as password entries, not as SSH entries.

**A file from a colleague** who used **Export / Share Externally…** is opened with **Import from External…**, also on the account row. Type the password that they told you. See *Export entries to a file*.

Then delete the exported file: the passwords in it can be read by anyone.

### What can go wrong

An import only adds. If you import the same file twice, you have everything twice.

From a CSV file, spaces at the beginning and the end of a password are lost. From a web address only the name of the site is kept. Compare a few entries before you delete the exported file.

Lines such as `Host *` are left out, because they are rules and not hosts.

If the folder asks for a PIN for each entry, you type it once. Without it, its entries are left out: see *Protect an entry with its own PIN*.

### Messages

- **Nothing to import from … (read as …)**
  - Why: The file has no column for a name or a password, no logins, or another format.
  - What to do: Export again as CSV or JSON. A `.kdbx` file is not read: export it from KeePass as CSV.
- **Import failed: …**
  - Why: For a protected file, the password is most often wrong. Otherwise the file is damaged or is not an export of CredsForDevs.
  - What to do: Type the password again, without spaces around it, or ask for a new file. A file from another program needs **Import from ~/.ssh/config or another manager…**.

## Export entries to a file

### What it is

Writes entries or a folder to one file, for a person who does not use your sync location.

### Why

A partner or a new computer may have no access to your server or folder. A file with a password can go by mail or on a stick.

### How to set it up

Nothing to set up. The other person needs CredsForDevs to open a protected file.

### How to use it

- Right-click an entry, a folder or a selection -> **Export / Share Externally…**.
- Choose **Password-protected file**.
- A password is ready in the box and on the clipboard. Press Enter to take it, or type your own.
- Choose where to save the `.enc` file.
- Send the file one way and tell the password another way, for example by phone. If you took the ready password, the last message has **Copy again** and **Show PIN** (it shows this password). After you close it, the password cannot be shown again. If you typed your own, you type it twice, and there are no such buttons.

The other person opens it with **Import from External…** on the account row: see *Import hosts and passwords*.

**Without protection:** choose **Plain JSON — NOT protected**. A second question says how many entries everyone will be able to read. Press **Write plain JSON** only if another program must read the file, and delete the file after that.

**To stop an entry from leaving**, open **Edit** -> **General** and tick **Not for export**. It is then left out of exports and of shares, and the message names it. Sync, backup and your own use do not change. A card or a bank account with a woven value has no **Edit**, so tick the box before you save it the first time.

### What can go wrong

An export holds more than a share does. The CVV and the PIN of a card, second values, the secret of the one-time code, and the attached file and image go into the file.

If an entry has a PIN of its own, you type it first. In the file, only the password of the file protects it: see *Protect an entry with its own PIN*. If you do not type the PIN, nothing is exported.

A file cannot be taken back. With colleagues on the same location it is better to share, see *Share entries with colleagues*.

A company can forbid its developers to export: see *Roles and projects in a company*.

### Messages

- **Exporting is not allowed for your role on this server (…).**
  - Why: Your company does not let developers export.
  - What to do: Ask a colleague who may export, or ask an administrator to change your role.
- **… is protected with its own PIN, so nothing was exported.**
  - Why: You did not type the PIN of a protected entry in the selection.
  - What to do: Start again and type each PIN, or leave that entry out of the selection.
- **Nothing to …: … marked Not for export.**
  - Why: Everything that you chose has the mark **Not for export**.
  - What to do: Open **Edit** -> **General** of the entry and untick it, if the entry may leave.

## Connect to a server over SSH

### What it is

Opens an SSH session to a saved server with one click, with the key or password from the vault. The entry also keeps its jump host and port forwards.

### Why

You do not need key files on each computer or long `ssh` commands. A password is never on the command line.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **SSH connection**. Fill in **Host**, **Port** (22 if empty) and **User**. Then choose how to sign in:

- **SSH key source** with another entry of the vault: its key is used.
- **SSH key source** with **— own key (below) —**: paste the key into **Private key (content)**. Or choose a **Type** and press **Generate key pair**; Ed25519 is the recommended type. Or write the path of a key file in **Key path (alternative to key content)**.
- A password, if the server takes no key.

CredsForDevs takes the first it finds: a stored key, then a key path, then a password.

For a new key pair, copy **Public key (content)** and add it to `~/.ssh/authorized_keys` on the server yourself.

**Advanced connection** (optional):

- **Jump host (bastion)**: another SSH entry that is reached first. Up to 4 in a chain. If you sign in to the server with a password, a jump host that asks for a password gets this password too. Use a key to avoid this.
- **Tags**: words with spaces between them, shown on the row and found by the filter, see *Find an entry fast*.
- **Forward the SSH agent (-A)**: the server can use the keys of your agent, see *Use SSH keys without key files*.
- **+ Add forward**: **Local -L** or **Remote -R**, written as `port:host:hostport`, such as `5432:db.example.com:5432`. Clear the tick of a row to switch it off.

### How to use it

- Press the green arrow on the row, or right-click and choose **Connect SSH**. In the tree, `Ctrl+Alt+Enter` (macOS: `Cmd+Alt+Enter`) does the same.
- The first time, compare the fingerprint of the server and press **Trust and connect**, see *Check the identity of a server*.
- The terminal is named `Creds SSH: <folder> / <entry>`.

If the computer has no `ssh` program, CredsForDevs offers to install it. Press **Install**, finish the steps in the terminal and connect again.

To run one saved command on the server, see *Save and run terminal commands*.

### What can go wrong

- A port forward that cannot be read is left out without a message. After you save, open the form again and check that the row is there.
- Anyone with root on a server with a forwarded agent can ask your agent to sign while you are connected.
- **Toggle SSH (on/off)** in the menu does not hide **Connect SSH**. Today it only decides whether other entries can choose this one as a jump host, and the next save turns it on again.
- In a WSL or remote window some connections work differently, see *Connect from a WSL or remote window*.

### Messages

- **"…" has no host configured — cannot start SSH.**
  - Why: **Host** is empty.
  - What to do: Open **Edit** and fill in **Host**.
- **"…" has a host or login that ssh must not be given — cannot start SSH.**
  - Why: **Host** or **User** has a character that is not allowed there, such as a space.
  - What to do: Write only the host name or address in **Host**, without `ssh` and without the user. The user and the port have fields of their own.
- **the OpenSSH client is not installed. Install it?**
  - Why: This computer has no `ssh` program in its `PATH`.
  - What to do: Press **Install** and follow the terminal. On Windows it needs a PowerShell that runs as administrator. Then press the green arrow again.
- **The key entity referenced by "…" no longer exists — using its own key settings.**
  - Why: The entry under **SSH key source** was deleted.
  - What to do: Restore it from the Trash, or open **Edit** and choose another key.
- **The jump host referenced by "…" no longer exists in this vault.**
  - Why: The entry under **Jump host (bastion)** was deleted.
  - What to do: Restore it, see *Delete and restore entries*. Or open **Edit** and choose another jump host under **Advanced connection**.
- **The jump hosts of "…" lead in a circle.**
  - Why: A jump host uses this server as its own jump host. With `chains more than 4 jump hosts` the chain is too long.
  - What to do: Open the jump hosts with **Edit** one after another and set **Jump host (bastion)** to **— none —** where it is not needed.
- **The jump host "…" cannot be used: its address is not a valid host.**
  - Why: The address of the jump host has a character that is not allowed, or its user name has `$` or a backslash.
  - What to do: Correct **Host** or **User** in the entry of the jump host.
- **"…" has a double quote in its key path, jump host, known-hosts file or remote command, and a Windows ssh client would split it**
  - Why: A double quote cannot be given to `ssh` on Windows.
  - What to do: Remove the quotes from **Key path (alternative to key content)**. A path with spaces needs no quotes there.
- **A port forward does not work.**
  - Why: The port on your computer is in use, the row is switched off, or the entry was not connected with **Connect SSH**. Versions up to 1.37.0 also left out a row that they could not read, without a message.
  - What to do: Open **Edit** and look at the row: it must be there, have its tick, and read `port:host:hostport`, such as `5432:db.example.com:5432`. Then run **Connect SSH** again and read what ssh prints.
- **Port forward … cannot be read. Write it as port:host:hostport, such as 5432:db.example.com:5432. Nothing has been saved.**
  - Why: The row is not a port forward: a part is missing, or the port is not a number from 1 to 65535.
  - What to do: Write `port:host:hostport`, such as `5432:db.example.com:5432`: the port on this side, and then the host and the port on the other side. To leave the row out, remove it.
- **The server says "Permission denied (publickey)".**
  - Why: The server does not know this key for this user.
  - What to do: Check **User**. Then add **Public key (content)** of the key entry to `~/.ssh/authorized_keys` of that user on the server.
- **Too many authentication failures**
  - Why: `ssh` offered several keys of the agent, and the server stopped before the right one came.
  - What to do: Open **SSH Agents** in the tree and choose **Unload from This Agent** for the keys that you do not need now. Or name one key in the command: `-o IdentitiesOnly=yes -i <key file>`.
- **ssh: connect to host … port …: Connection timed out / Connection refused**
  - Why: The server does not answer at this address and port. This is before any key or password is used.
  - What to do: Check **Host** and **Port** of the entry. Then check that the server runs, that your VPN is on, and that a firewall lets your address in.

## Check the identity of a server

### What it is

Makes sure that you connect to your own server and not to another computer that answers in its place. CredsForDevs shows the fingerprint of the server once, keeps its key in the entry and checks it at every later connection.

### Why

Somebody between you and the server could read what you type and take your password. A changed key is the sign of this.

### How to set it up

Nothing to set up. To be able to compare, get the fingerprint from the owner of the server. Or run this on the server itself, for a key of the type `ssh-ed25519`:

`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`

### How to use it

**First connection.** A question shows the type of the key and its fingerprint. Compare it with the one that you have. If they are the same, press **Trust and connect**. The key is then saved in the entry and syncs to your other computers, so they do not ask again.

**The key has changed.** A message says that the host key has changed, and the connection stops.

- If you know that the server was reinstalled or moved, compare the new fingerprint and press **I rebuilt it — replace the pin**.
- If you do not know why it changed, do not connect. Ask the owner of the server.

**Forget the key.** If a rebuild is planned, open the entry with **Edit**. Under **Advanced connection** you see **Pinned host key**. Tick **Forget the pinned host key** and save. The next connection shows the new fingerprint and asks again, if the server answers the check.

### What can go wrong

- If you press **Trust and connect** without comparing, the check protects only later connections and not the first one.
- If the server does not answer the check, for example because only a jump host can reach it, you do not see this question and no key is saved. `ssh` can then ask in the terminal. If you sign in with a password, a new key is accepted without a question, so use an SSH key for such a server. A key that is already saved in the entry is still checked.
- A rebuilt server looks the same as an attack. Only the fingerprint from the owner of the server tells you which it is.

See *Connect to a server over SSH*.

### Messages

- **THE HOST KEY FOR "…" HAS CHANGED.**
  - Why: The server shows another key than the saved one. It was reinstalled or moved, or another computer answers in its place.
  - What to do: Press **I rebuilt it — replace the pin** only if you know that the server was rebuilt and the new fingerprint is right. Otherwise do not connect, and ask the owner of the server.
- **"…" did not present its saved host key, so CredsForDevs did not connect. Nothing was sent to that host.**
  - Why: You see this when you install `creds` on a host or open a Remote Bridge. The server shows another key than the saved one.
  - What to do: Do not replace the saved key because of this message. Ask the owner of the server if it was rebuilt. If it was, get the fingerprint of its key from them. If it was not, do not connect.
- **Host key verification failed**
  - Why: The key of the server or of a jump host is not the one that `ssh` knows. If it is a jump host, your own `known_hosts` file may have an old key.
  - What to do: Read which host the lines above this message name. Compare its fingerprint with the owner of the server before you change anything. Check your `~/.ssh/config` for another `HostName` or `Port` for this host.
- **CredsForDevs could not read the version of the ssh program on this computer (…)**
  - Why: The first `ssh` in your `PATH` did not answer. The server is not the reason.
  - What to do: Run `ssh -V` in a terminal. If it shows no version, install OpenSSH or correct the `PATH`, and restart VS Code.
- **The saved host key of "…" cannot be handed to ssh, so nothing was sent to that host.**
  - Why: The folder where VS Code keeps its data has a character in its path that `ssh` reads wrongly, such as `%` or a quote.
  - What to do: Start VS Code with another data folder (`--user-data-dir`), or move the folder to a path without that character.

## Use SSH keys without key files

### What it is

Gives `ssh` and `git` a key from the vault without a key file on the disk. VS Code asks you before a program uses the key, unless you allowed it for some time.

### Why

A key file can be copied, and an ordinary SSH agent signs without telling you.

### How to set it up

Right-click an SSH key and choose **Add to SSH Agent**. Then open a new terminal: it has `SSH_AUTH_SOCK` set. For WSL, see *SSH keys from the vault in WSL*.

The agent takes Ed25519, ECDSA and RSA keys without a passphrase.

### How to use it

Run `ssh` or `git` as usual. The question names the key, what it signs and the VS Code window.

- **Allow once**: this request only.
- **Allow for 10 minutes**: every use of this key for ten minutes.
- **Allow longer…**: only for SSH logins, `git push` and `git fetch` included. Choose 1, 4, 8 or 12 hours.
- **Deny**: refuse. A question without an answer is refused after 5 minutes.

A login with an OpenSSH user certificate for the key counts as an SSH login too. A request marked as forwarded with `ssh -A` never gets a longer time than 10 minutes.

**Commands on the row of the key**

- **Ask for Every Use Again** ends the time that you allowed. The key stays loaded.
- **Resume SSH Agent Prompts** is for a key that says **prompts paused**. After 6 questions in 10 minutes the key is refused without asking. The pause also ends when nothing asks for 10 minutes.
- **Remove from SSH Agent** takes the key out.

**SSH Agents** in the tree shows the keys of all your VS Code windows. The keys of this window have a menu: **Ask for Every Use Again**, **Resume Prompts** and **Unload from This Agent**. An unloaded key comes back when the window reloads. A key with a PIN of its own does not: choose **Remove from SSH Agent** and then **Add to SSH Agent**. For a key of another window, go to that window.

**A tool that needs a file.** **Install SSH Key to System (~/.ssh)** writes the key to your `.ssh` folder. The files stay there until **Remove Installed Key…** deletes them. The key stays in the vault.

To sign commits, see *Sign Git commits with a vault key*.

### What can go wrong

- While a time is open, every program of yours that reaches the agent can use the key, WSL and AI agents in a terminal included. Locking the vault in any window ends all open times.
- **Allow longer…** is missing when the vault is locked, when auto-lock is off, or when an RSA login asks for the old SHA-1.
- Only OpenSSH 8.9 or newer on this computer marks forwarded requests. Without the mark, a longer time covers such a login too.
- When the VS Code window with the key closes, nothing asks and nothing signs.
- If you save a new key into an entry with a PIN of its own, the agent drops the key. Choose **Remove from SSH Agent** and then **Add to SSH Agent**.

### Messages

- **"…" has no private key stored in the vault. Open Edit and paste it, or point the entity at a key file (which the agent cannot serve).**
  - Why: The entry has only a path to a key file, or only a public key.
  - What to do: Open **Edit** and paste the key into **Private key (content)**.
- **"…" cannot be served: the key is protected by its own passphrase, and this agent never asks for one.**
  - Why: The agent takes only keys without a passphrase. The vault encrypts the key itself.
  - What to do: Copy the key file and run `ssh-keygen -p -f "id_ed25519-copy"` on the copy: enter the old passphrase, then press Enter twice. Paste the copy into the entry with **Edit** and delete the copy. To ask for a secret again, use **Protect with a PIN…**, see *Protect an entry with its own PIN*.
- **"…" cannot be served: the key text is damaged or incomplete.**
  - Why: A part of the key was not copied.
  - What to do: Copy the whole file again, from the `BEGIN` line to the `END` line, and paste it with **Edit**.
- **… keys are not supported by this agent (Ed25519, RSA and ECDSA P-256/384/521 are)**
  - Why: The key is a DSA key or belongs to a hardware security key.
  - What to do: Use another key. **Generate key pair** in the form of an SSH key makes one; Ed25519 is the recommended type.
- **the RSA key is … bits long, and this agent serves RSA keys of 1024 to 16384 bits.**
  - Why: The RSA key is too short or too long. Similar messages say that its numbers are wrong.
  - What to do: Make a new key, best an Ed25519 key, and add its public part on the servers.
- **"…" showed 6 signing prompts in 10 minutes, so further requests for this key are refused without asking.**
  - Why: A program asked for the key again and again.
  - What to do: Press **Resume Prompts**. If you closed the message, run **Resume SSH Agent Prompts** from the row of the key or the Command Palette. If the requests are yours, answer **Allow for 10 minutes**. If not, find the program first.
- **signing failed for … from agent: agent refused operation**
  - Why: The agent has the key, but did not sign. The question was denied or nobody answered it in 5 minutes, the questions for this key are paused, the vault was locked, or the key was removed or replaced meanwhile.
  - What to do: Look for the question in the VS Code window that holds the key, then run the command again and choose **Allow once**. If the key says **prompts paused** under **SSH Agents**, choose **Resume Prompts** in its menu. If no question comes, unlock the vault and look whether the key is still listed there.
- **That signing request had already been refused — it waited longer than …, or its program had gone. Nothing was signed.**
  - Why: You answered after 5 minutes, or the program had stopped.
  - What to do: Run the `ssh` or `git` command again and answer sooner.
- **A signing prompt for "…" is still open from an earlier request — answer or close it.**
  - Why: An old question for this key is still on the screen, perhaps in another VS Code window.
  - What to do: Find it and press **Deny** or close it. Then repeat the command.
- **"…" is no longer served by the SSH agent: …**
  - Why: The key in the entry was changed. The new one cannot be read, or the entry has a PIN of its own and the agent never asks for it.
  - What to do: Correct the key if the message says so. Then right-click it, choose **Remove from SSH Agent** and then **Add to SSH Agent**, and enter the PIN if asked.
- **ssh or git says "Permission denied", and VS Code does not ask.**
  - Why: The terminal was open before the key was added, it is outside VS Code, the window with the key is closed, or the questions of the key are paused.
  - What to do: Open a new terminal in the window that has the key and run `ssh-add -l`. If the key is not listed, choose **Add to SSH Agent**. Look at **SSH Agents** in the tree: it shows the keys and the pause.
- **marked, not loaded here**
  - Why: The entry was added to the agent, but this window does not have the key. It was unloaded, or it needs its PIN.
  - What to do: Right-click the key entry, choose **Remove from SSH Agent** and then **Add to SSH Agent**.
- **The key "…" has changed meanwhile. Nothing was done. The list is up to date now.**
  - Why: The row under **SSH Agents** was out of date when you chose the command.
  - What to do: Choose the command again on the new row.
- **announces an agent, does not report; reload that window**
  - Why: That window runs an older version of the extension. With `stopped reporting at …, state unknown` the window does not answer.
  - What to do: Go to that window and run **Developer: Reload Window** from the Command Palette.
- **"…" has no stored key content — open Edit and paste the private/public key first.**
  - Why: **Install SSH Key to System (~/.ssh)** found no key text in the entry.
  - What to do: Open **Edit** and paste the key, or press **Generate key pair**.
- **Nothing to remove — no "…" in ~/.ssh.**
  - Why: The key was not installed on this computer, or the entry was renamed after that. The name of the file comes from the name of the entry.
  - What to do: Look in the `.ssh` folder for a file with the old name and delete it yourself.

## Sign Git commits with a vault key

### What it is

Sets up Git to sign your commits and tags with an SSH key that stays in the vault. Others can then see that a commit is really yours.

### Why

GitHub and GitLab show signed commits as verified. You need no GPG and no key file.

### How to set it up

- Right-click an SSH key and choose **Add to SSH Agent**, see *Use SSH keys without key files*.
- Right-click it again and choose **Copy Git Signing Config**. The commands are now on the clipboard.
- Paste them into a terminal and run them.
- Add the public key (**View Details** of the entry shows it) at GitHub or GitLab as a **signing** key. It is a separate kind there: a key that you added for login is not used to check signatures.

The commands change your global Git settings: `gpg.format`, `user.signingkey`, `commit.gpgsign` and `tag.gpgsign`. On Windows also `gpg.ssh.program`, so that Git uses the OpenSSH of Windows.

### How to use it

Open a new terminal in VS Code and commit as usual. VS Code asks before the key signs. Answer **Allow once**, or **Allow for 10 minutes** if you make several commits or also push.

To look at the last signature, run `git log --show-signature -1`. Git can check it on your computer only if you have set `gpg.ssh.allowedSignersFile`. GitHub and GitLab check it without this.

To stop signing, run `git config --global commit.gpgsign false` and the same for `tag.gpgsign`.

### What can go wrong

- The key must be in the agent when you commit. If VS Code is closed or the key is not loaded, the commit fails.
- All your repositories are affected, because the settings are global. For one repository only, take `--global` out of the commands and run them in that repository.
- In a terminal outside VS Code, `SSH_AUTH_SOCK` is not set. The copied text has the line for it, as a comment.
- On Windows, the `ssh` that comes with Git for Windows cannot reach the agent.
- In WSL, Git needs the relay, see *SSH keys from the vault in WSL*.

### Messages

- **"…" has no private key stored, so there is no public half to sign with.**
  - Why: The entry holds no key text, only a path or nothing.
  - What to do: Paste the key into **Private key (content)** in **Edit**, then choose **Copy Git Signing Config** again.
- **That key could not be read as an SSH public key, so no config was produced.**
  - Why: CredsForDevs could not get a usable public key from this entry.
  - What to do: Open **Edit**, paste the whole **Private key (content)** and **Public key (content)** again, save, and choose **Copy Git Signing Config** again.
- **git commit fails while it signs, for example with "Couldn't get agent socket?".**
  - Why: Git does not reach the SSH agent, so it cannot sign the commit. The terminal is outside VS Code or was open before the key was added.
  - What to do: Choose **Add to SSH Agent** on the key and commit in a new terminal of VS Code. In WSL, set up the relay, see *SSH keys from the vault in WSL*.
- **GitHub or GitLab shows my signed commits as "Unverified".**
  - Why: The public key was added there only as a key for login, or the email of the commit does not belong to your account.
  - What to do: Add the same public key as a **signing** key, and check `git config user.email`.

## Connect from a WSL or remote window

### What it is

Explains what **Connect SSH** does in a VS Code window that is connected to WSL, to an SSH host or to a container. In WSL it usually works. In the other two it does not.

### Why

CredsForDevs runs on your own computer, and the terminal of such a window runs on another system. That system cannot read a key file of your computer.

### How to set it up

**WSL.** Usually there is nothing to set up: the terminal starts the `ssh` program of Windows (the optional feature OpenSSH Client), and the key stays in Windows.

To use the `ssh` of the distribution instead, run **Set Up the WSL Agent Relay** from the Command Palette and choose **Add to SSH Agent** on the key. See *SSH keys from the vault in WSL* and *Use SSH keys without key files*.

**An SSH host.** Install `creds` there and use the bridge, see *Use your vault on a remote host*.

**A container.** Nothing connects it to your keys. Use a window on your own computer.

### How to use it

Press **Connect SSH** as usual. If something is missing, one message names all of it. It has a button for the first thing to do:

- **Set Up the Relay and Connect** or **Set Up the WSL Agent Relay**: starts the relay.
- **Add Key to Agent**: loads the key into the agent.
- **Copy the Windows Command**: puts the command on the clipboard, for a terminal in Windows.
- **Choose a Distribution…**: when several distributions are possible.
- **Try Again**: when the distribution did not answer.
- **Open Remote Bridge…**: in a window on an SSH host.

### What can go wrong

- An entry with a password does not work in a WSL window. Connect from a window on your own computer, or give the entry a key.
- When the `ssh` of Windows is used, a port forward opens in Windows and not in the distribution, and **Forward the SSH agent** carries the keys of the Windows agent. A message says this when you connect.
- If the window has folders from two distributions, or no folder at all, CredsForDevs may not know which distribution you mean. Open one folder in the right one.

See *Connect to a server over SSH*.

### Messages

- **Your keys are held on this computer, and nothing bridges a … window to them yet — only WSL is reachable, through the agent relay.**
  - Why: The window is connected to an SSH host or a container.
  - What to do: For an SSH host, install `creds` there and press **Open Remote Bridge…**, see *Use your vault on a remote host*. Otherwise connect from a window on your own computer.
- **This entry authenticates with a PASSWORD, which is supplied through a helper script written on this computer — a path that shell cannot run.**
  - Why: A password cannot be passed into WSL.
  - What to do: Connect from a window on your own computer, or press **Copy the Windows Command** and use it in a Windows terminal. A key works in WSL.
- **The WSL agent relay is switched off, so … cannot reach the SSH agent on this computer.**
  - Why: The `ssh` of Windows was not found either, so the connection needs the relay.
  - What to do: Press the button that sets up the relay. Or install the optional feature OpenSSH Client in Windows and connect again.
- **This key is not loaded into the SSH agent. The relay carries the agent, not the file**
  - Why: The relay works, but the agent does not have this key.
  - What to do: Press **Add Key to Agent**.
- **This entry points at a key FILE on this computer rather than one held in the vault.**
  - Why: WSL cannot use a key file of Windows, and the `ssh` of Windows was not found.
  - What to do: Press **Copy the Windows Command** and use it in Windows, or open **Edit** and paste the key into **Private key (content)**.
- **This window has folders in more than one WSL distribution, so there is no single one to ask for the key**
  - Why: CredsForDevs cannot know which distribution you mean. The same happens in a window without a folder: `This window has no folder open`.
  - What to do: Open a window with one folder from the distribution that you want. Or press **Choose a Distribution…** and pick one.
- **This host's key is pinned, and … did not answer when asked where that file is**
  - Why: The distribution is stopped or still starting, so the key of the server cannot be checked.
  - What to do: Open a terminal in the distribution to start it, then press **Try Again**.

## Save and run terminal commands

### What it is

Keeps a command with its arguments and your notes, and runs it with one click.

### Why

You do not have to remember long commands. Each argument has a note, so you know later what it is for.

### How to set it up

- Right-click a folder, choose **Add Entity** and pick **Terminal command**.
- Paste the whole command into **Command**. It is split into rows, one for each argument. **Split pasted command into rows** does the same, and **+ Add argument** adds an empty row.
- Correct the notes of the rows. To fill them, CredsForDevs runs the tool as soon as you paste, without a question. It asks only for help, with `--help`, `help` or `-h`. To stop this, turn off `credSshManager.readCliHelp` before you paste.
- Clear the tick of a row to keep an argument without using it.
- **Full command** shows what will run. Save.

### How to use it

- Press the green arrow on the row, or right-click and choose **Run in Terminal**. The terminal is named `Creds: <folder> / <entry>`.
- The first run on a computer shows the line and asks. Read it and press **Run**. The same line is not asked about again. A changed line is.
- If the terminal of the entry may still be busy, CredsForDevs shows that terminal and asks. **Type It Anyway** sends the line to the program that runs there.
- **Show Command and Notes** in the menu of the entry opens the line with your notes. **Copy Command** copies the line.

**Name in the command.** Write `{name}` where the name of the entry must stand, for example `tmux new -A -s {name}`. When you rename the entry, the command follows.

**Runs on** says for which system the line is written. Another system refuses it. **— not set (default terminal) —** always uses your default terminal.

**Runs over SSH** names one of your SSH entries. The line then runs on that server with the key, port and jump host of that entry, and the shell stays open after it. **Runs on** then means the server, so set it to Linux or macOS. See *Connect to a server over SSH*.

To start many commands at once, see *Run all commands of a folder*. To use a secret in a command, see *Use secrets in commands safely*.

### What can go wrong

- A line typed into a busy terminal goes to the program inside it, such as an editor or a tmux session. Press **Type It Anyway** only if you want that.
- With `{name}`, the name of the entry can have only letters, digits and `. _ -`, and cannot start with `.` or `-`.
- Over SSH, a Windows server is not supported. The login shell there must be sh, bash, zsh, ksh or dash.
- If the entry is **Visible to agents**, agents can read the text in **Command**. Do not write a password there.
- An agent can run a line over SSH only if the SSH entry itself is also **Usable by agents**.
- A share and an export leave **Runs over SSH** out. An old version of CredsForDevs runs such an entry on its own computer, so update all your computers first.

### Messages

- **"…" has no command yet — edit it and fill in the command.**
  - Why: The entry was saved without a command.
  - What to do: Right-click the entry, choose **Edit** and fill in **Command**.
- **"…" will not run: this entry's name cannot stand in for {name}, because only letters, digits and . _ - are allowed**
  - Why: The command has `{name}`, and the name of the entry has a space or another character that a shell could read as a command.
  - What to do: Rename the entry, for example `api-logs` in place of `api logs`. If you need the text `{name}` itself, write `{na''me}` in Bash, outside double quotes.
- **"…" is written for Windows, and this terminal runs Linux. Edit it and change "Runs on"**
  - Why: **Runs on** names another system than the one of this window.
  - What to do: Run the entry on a computer with that system. If the line works here too, open **Edit** and change **Runs on**, or choose **— not set (default terminal) —**.
- **"…" is still running a command, so this line was not typed:**
  - Why: The terminal of this entry is open and its last command has not ended. After a run over SSH this is normal: the shell on the server is still open.
  - What to do: Wait, or stop the command and press the green arrow again. Press **Type It Anyway** only if the program in that terminal should get the line.
- **CredsForDevs cannot tell whether "…" has finished its last command — no shell integration reported it, or the window was reloaded since**
  - Why: VS Code did not report the end of the last command. This is usual after a reload of the window, and in a shell without the shell integration of VS Code.
  - What to do: Look at the terminal. If it shows an empty prompt, press **Type It Anyway**. Or close the terminal and press the green arrow: a new one opens.
- **"…" closed while the question was open, so nothing was typed. Run it again to open a new terminal.**
  - Why: The terminal was closed before you answered.
  - What to do: Press the green arrow again.
- **Could not read help from … — is it installed and on PATH? Write the notes yourself.**
  - Why: CredsForDevs runs the tool with `--help`, `help` or `-h` to fill the notes, and the tool gave no help text. You may also see `… --help, but it documents none of these arguments` or `Help lookup is off`.
  - What to do: Write the notes yourself; the command works without them. If the lookup is off, turn on `credSshManager.readCliHelp`. If the tool is missing, install it.
- **Nothing was run: "…" is not a plain tool name, and anything that could mean something to a shell is never executed.**
  - Why: The command begins with something other than the name of a program, so CredsForDevs did not ask it for `--help`.
  - What to do: Write the notes yourself. The command can still be saved and run.
- **"…" runs over an SSH connection that is no longer in this vault.**
  - Why: The SSH entry under **Runs over SSH** was deleted. If it is in the Trash or is not an SSH entry any more, the message says that.
  - What to do: Restore the SSH entry from the Trash, see *Delete and restore entries*. Or open **Edit** and choose another one under **Runs over SSH**, or **— Do not use —**.
- **"…" is written for Windows and is set to run over SSH. A Windows remote is not supported yet.**
  - Why: With **Runs over SSH**, **Runs on** means the server. A new entry starts with the system of your own computer.
  - What to do: If the server runs Linux or macOS, set **Runs on** to that system. A command on a Windows server cannot be run in this way.
- **"…" has a line break in its command, which cannot be sent over SSH as one command.**
  - Why: The command has more than one line.
  - What to do: Put the steps on one line and join them with `;` or `&&`.
- **This terminal is Windows PowerShell 5.1, which cannot pass a double quote to ssh correctly.**
  - Why: The command has a double quote, and this old PowerShell changes it on the way to `ssh`. A newer PowerShell can have the same problem with an old setting.
  - What to do: Install PowerShell 7 (`pwsh`) and make it the default terminal, or write the command without double quotes.
- **With Runs over SSH the server says "command not found", but the command works when I am logged in.**
  - Why: The line runs in a login shell that is not interactive. Tools that only the interactive part of `~/.bashrc` sets up, such as nvm or conda, are not in its `PATH`.
  - What to do: Set the `PATH` in the login file of your shell on the server: `~/.profile`, or `~/.bash_profile` if it exists, for Bash; `~/.zprofile` for zsh. Or write the full path of the program.

## Run all commands of a folder

### What it is

Starts many terminal commands in one step: you tick them in a list, and each one opens in its own terminal. It can also run the commands that others need before them.

### Why

A working day often starts with the same servers, logs and sessions. You open them all at once and choose each time what you need.

### How to set it up

The folder must have the type **Terminal command**. For another folder, right-click it, choose **Change Folder Type…** and pick this type.

**Commands that must finish first.** Open the entry with **Edit**. Under **Depends on**:

- Tick **This entry needs other entries to be usable**.
- Press **+ Add dependency**, and choose a folder and an entry. You can pick a colour.
- Tick **Execute what is executable first**. The terminal commands in this list then run first, in order, each after the one before has ended.

### How to use it

- Press the green arrow on the folder, or right-click it and choose **Run in Folder…**.
- Tick the commands. **Check all** and **Uncheck all** change all ticks. **Expand all** shows the exact lines.
- Press **Run**. Each ticked line is typed into a new terminal. An entry that already has an open terminal is left alone.
- **Close Open Terminals and Run** is there when a listed entry has an open terminal. It closes the open terminals of the ticked entries and starts them again.

Your ticks are remembered on this computer. A green row marked **new** was not in the list last time. If the tree is filtered, the page lists only what the filter shows.

Subfolders are included. A subfolder named exactly `skip` is left out with everything in it.

**In the tree,** an entry and the entries that need it have the same colour. Under an entry that others need, **Depended on by** lists them by folder. The button **Go to the Original Folder** on a folder there clears the filter and shows the folder in the tree.

**Execute what is executable first** also works before **Run in Terminal**, **Run Script**, **Run with Secrets (creds:// references, output masked)** and **Start VPN**, but not before **Connect SSH**.

### What can go wrong

- The lines of a folder do not wait for each other. Keep a command that must end first outside the folder, and name it under **Depends on**.
- A dependency that never ends holds the whole run. It waits in the terminal `Creds: before <folder>`. Close that terminal to stop the run.
- **Close Open Terminals and Run** ends what runs in those terminals. A tmux session goes on.
- The report says **Typed**, not started: CredsForDevs does not see whether the command worked.

See *Save and run terminal commands* and *Terminals after a restart*.

### Messages

- **"…" holds no Terminal entry to run, in itself or in its subfolders (a folder named skip is left out).**
  - Why: The folder has no terminal commands, or all of them are in a subfolder named `skip`.
  - What to do: Add a command, or rename the `skip` folder.
- **No Terminal entry of "…" or of its subfolders matches the search, so there is nothing to pick.**
  - Why: The tree is filtered, and **Run in Folder…** lists only what the filter shows.
  - What to do: Press **Clear Filter** in the title of the view and start again.
- **A folder has no green arrow and no Run in Folder… in its menu.**
  - Why: Only folders of the type **Terminal command** have it.
  - What to do: Right-click the folder, choose **Change Folder Type…** and pick **Terminal command**.
- **"…" lists more than 2,000 entries (…), too many for one picker, so none was opened.**
  - Why: The folder has too many commands for one page, or their text is too long.
  - What to do: Run a subfolder, or filter the tree first, see *Find an entry fast*.
- **Typed … of … in "…". Not run: …**
  - Why: Some ticked entries were not started. The reason stands after each name: the entry was changed or moved while the page was open, its terminal was closed meanwhile, or its SSH entry changed.
  - What to do: Open **Run in Folder…** again and press **Run**. If an entry still does not start, press its own green arrow to see why.
- **another direct entry has the same name, and they would share one terminal**
  - Why: Two entries of the folder have the same name, so neither has a check box. The same happens with two folders of one name that hold entries of one name.
  - What to do: Rename one of them.
- **A run of "…" is already waiting for you or for its dependencies, so this click did nothing.**
  - Why: An earlier run of this folder is not finished: a page or a question is open, or a command that must end first still runs.
  - What to do: Look for the page **Run in Folder** and for the terminal `Creds: before …`. Close that terminal to stop the run.
- **Nothing was typed in "…" and no entry's terminal was closed: the dependencies did not finish.**
  - Why: A command that had to run first failed or was stopped, or its terminal was closed.
  - What to do: Read its output in the terminal `Creds: before …`, correct it and run the folder again. A command that never ends does not belong under **Depends on** with **Execute what is executable first**.
- **Nothing was typed in "…": the vaults were locked.**
  - Why: The vault was locked after you pressed **Run**, by you, by another window or by auto-lock.
  - What to do: Unlock the vault and run the folder again, see *Lock and unlock the vault*.
- **These entries depend on each other in a circle, so there is no order to run them in: … → … → ….**
  - Why: Each entry in the list waits for another one in the same list.
  - What to do: Open one of them with **Edit** and remove the row under **Depends on** that closes the circle.
- **"…" exited with code …. Continue anyway (an installer that finds the tool already there often does this), or stop here?**
  - Why: A command that runs first ended with an error.
  - What to do: Read its output. Press **Continue** if the error does not matter, or **Stop**.
- **"…" runs over the SSH connection "…", which signs in with a password. A dependency step cannot**
  - Why: A command that runs first cannot use an SSH entry with a password.
  - What to do: Give that SSH entry a key, or run the command with its own green arrow before.
- **CredsForDevs cannot tell when "…" finishes in this terminal (it reports no shell integration).**
  - Why: VS Code does not see the end of commands in this shell.
  - What to do: Wait until the command has ended well, then press **Continue**. To avoid the question, turn on `terminal.integrated.shellIntegration.enabled`, or use a shell that VS Code supports.
- **1 dependency no longer exists in this vault**
  - Why: An entry under **Depends on** was deleted. The row in the tree has the mark `!`, or `●` if other dependencies remain.
  - What to do: Restore the entry, see *Delete and restore entries*. Or open the entry that needs it with **Edit** and remove the row.

## Terminals after a restart

### What it is

Opens the terminals of your entries again after you reload or restart VS Code. Terminals that only attach to tmux come back by themselves, and for the others you are asked.

### Why

A restart or an update of VS Code ends its terminals. You get your working set back without looking for each entry.

### How to set it up

Nothing to set up. The setting `credSshManager.restoreTerminals` is on by default.

To let one command always start by itself, open its entry with **Edit** and tick **Run again by itself after a restart of VS Code**.

### How to use it

After a restart, unlock the vault if it is locked. Then:

- A command that only attaches to tmux (`tmux attach …` or `tmux new -A -s …`, also through plain `ssh`) opens by itself. So does an entry with **Keep in tmux and start Claude Code**, see *Keep Claude Code running on a server*.
- The other commands that were open are named in one notice. **Run These** runs them now.
- **Always Run These** runs them now and after every later restart. If a command first needs another one that must ask you or runs over SSH, it is only offered again.

To stop this for one entry, open it with **Edit** and clear **Run again by itself after a restart of VS Code**. To stop it for all entries, turn off `credSshManager.restoreTerminals`. This also clears the list of open terminals.

### What can go wrong

- The whole command runs again, and so do the approved commands that it depends on. A command that creates something creates it again.
- Only an unchanged line that you approved on this computer runs again. After a change, run the entry once with its green arrow.
- Commands with **Runs over SSH** are offered each time and never start by themselves. An entry that keeps Claude Code in tmux is the exception.
- A terminal that you closed yourself stays closed. Nothing in the Trash or in a folder named `skip` comes back.
- If you close the notice, the commands that it names are not offered again. Start them with their green arrows or all at once, see *Run all commands of a folder*.
- The choice of **Always Run These**, and the tick in **Run again by itself after a restart of VS Code**, are kept on this computer, for exactly that command. They do not sync.

### Messages

- **Not opened again: … — its command changed since it was opened.**
  - Why: Only the exact line that was open may run again. With `its command is not approved on this computer` the line was never confirmed here.
  - What to do: Press the green arrow on the entry, read the line and press **Run**.
- **CredsForDevs could not save which entries run again by themselves.**
  - Why: VS Code could not write its storage, for example because the disk is full.
  - What to do: Open the entry with **Edit** and tick **Run again by itself after a restart of VS Code** again.
- **After a restart no terminal comes back and there is no notice.**
  - Why: The vault is locked, `credSshManager.restoreTerminals` is off, or the terminals were not opened from entries. A terminal that you closed yourself does not come back.
  - What to do: Unlock the vault and wait a few seconds. Then check the setting. Start the commands with **Run in Folder…**.

## Keep Claude Code running on a server

### What it is

Opens Claude Code in a tmux session on a server, and takes you back to the same session and conversation each time. It is a box in the form of a terminal command.

### Why

The session goes on when your connection drops or your computer restarts. You do not need to write the tmux and `claude` commands yourself.

### How to set it up

Install tmux and Claude Code on the server, and sign in to Claude Code there once. Then:

- Right-click a folder, choose **Add Entity** and pick **Terminal command**.
- **Name** is also the name of the tmux session and of the conversation. Use 1 to 64 letters, digits, `_` and `-`. It cannot start with `-`.
- Tick **Keep in tmux and start Claude Code**. The fields of an ordinary command are hidden.
- **Server**: choose one of your SSH entries, or **Another host from my ssh config…** and type the **Host**.
- **Folder on the host**: the full path of the project, such as `/srv/shop-api`. You cannot use `~`. Empty means your home folder.
- **What runs** shows the result. Save.

### How to use it

Press the green arrow on the entry. The first time you confirm the server and the folder. Then:

- If the session runs, you are back in it.
- If not, a new session starts, and the conversation with this name in this folder goes on.
- If there is no such conversation, the terminal asks. Press `n` and Enter for a new one, `r` for the list of Claude Code, or `s` for a shell.

To continue an old conversation, use its folder and give the entry its exact name.

To leave, close the terminal. The session goes on. After a restart of VS Code the terminal opens again by itself, see *Terminals after a restart*. **Run in Folder…** starts such entries too, see *Run all commands of a folder*.

### What can go wrong

- A new name means a new session. The old one stays on the server until you end it there.
- Only the green arrow, **Run in Folder…** and the opening after a restart start it. A dependency, a VPN's **Started by**, **Run with Secrets (creds:// references, output masked)** and an agent are refused.
- With **Another host from my ssh config…** your own ssh setup gives the key. For a key from the vault, choose an SSH entry, see *Connect to a server over SSH*.
- A share and an export leave the SSH entry out. Choose the server again after an import.

### Messages

- **With tmux the name can have 1 to 64 letters, digits, _ and -. It cannot start with -.**
  - Why: The name of the entry is also the name of the tmux session.
  - What to do: Change **Name**, for example `shop-api` in place of `shop api`.
- **Write the full path, such as /home/me/app. You cannot use ~ here.**
  - Why: **Folder on the host** is not a full path, or has a character that is not allowed.
  - What to do: Write the whole path from `/`. To get it, run `pwd` in that folder on the server.
- **Choose a server: one of your SSH entries, or a host you type.**
  - Why: No server is chosen, or the chosen SSH entry was deleted. An entry that came by a share or an import has no server: `it keeps Claude Code in tmux but has no server`.
  - What to do: Open **Edit** and choose the **Server**.
- **Another entry … already has the tmux session "…" on this server, in another folder.**
  - Why: tmux knows a session only by its name, so the two entries would open the same one.
  - What to do: Give this entry another name, or the same folder.
- **creds: … is open in another Claude Code here. Close it there, then press Enter. s = shell**
  - Why: Another Claude Code on this server has the same conversation open.
  - What to do: Close it there and press Enter in this terminal. Type `s` and Enter to get a shell.
- **creds: no conversation … in this folder. n = new, r = list of Claude Code, s = shell**
  - Why: Claude Code has no conversation with the name of this entry in this folder.
  - What to do: Type `n` and Enter for a new one, or `r` to choose from the list. To continue an old conversation, give the entry its exact name and folder.
- **creds: Claude Code ended with an error. No other conversation was started.**
  - Why: Claude Code stopped, or the server does not find the program `claude`. Its own message stands above this line.
  - What to do: You are in a shell on the server. Run `claude` there and follow what it says: install it, or sign in.
- **"…" will not run: it keeps Claude Code in tmux, which does not end and needs a person at a terminal.**
  - Why: The entry was started as a dependency, by a VPN, by **Run with Secrets** or by an agent.
  - What to do: Start it with its own green arrow or with **Run in Folder…**.

## Save and run scripts

### What it is

Keeps a whole script in the vault and runs it with one click. The parts that change are variables in rows of their own.

### Why

Small scripts get lost in folders and chats. Here the script stays the same, and you edit only the values.

### How to set it up

- Right-click a folder, choose **Add Entity** and pick **Script**.
- Choose the **Language** and write the text in **Script**.
- Write `${NAME}` where a value must stand.
- Press **+ Add variable** for each name, and fill in the name, the value and a note. Clear the tick of a row to leave the variable out.

Bash, PowerShell, Python and JavaScript can run. The program must be installed: `bash`, `powershell` (Windows) or `pwsh` (macOS and Linux), `python`, `node`. SQL, YAML, JSON, Dockerfile and other texts are only kept, and you copy them.

### How to use it

- Press the green arrow on the entry, or right-click and choose **Run Script**.
- The first time, read the script and press **Run**. A change of the text, the language or the names of the variables asks again. A new value does not.
- If the script prints one of its variables, a second question says so. Press **Run** only if the value may be seen in the terminal.

Each run opens a new terminal. The values are given to it as environment variables and are not written into the script file.

To use a secret from the vault, write a reference as the value of a variable, such as `creds://anna@example.com/Databases/orders/dbPassword`. Then choose **Run with Secrets (creds:// references, output masked)** in the menu, and not **Run Script**. See *Use secrets in commands safely*.

To run other commands before the script, see *Run all commands of a folder*.

### What can go wrong

- The warning about printing finds only simple cases, such as `echo ${TOKEN}`. It does not find a value that a tool prints.
- A variable reaches the script only if its row is ticked and `${NAME}` stands in the text.
- Names that decide what a program runs, such as `PATH` or `NODE_OPTIONS`, are not passed on.
- In Python and JavaScript, write `${NAME}` without quotes around it. CredsForDevs replaces it with code that reads the variable.
- A script runs on this computer. It has no **Runs over SSH**.

### Messages

- **This script is empty — open Edit and write it first.**
  - Why: The entry has no text in **Script**.
  - What to do: Right-click the entry, choose **Edit** and write the script.
- **A … script has no interpreter to hand it to — SQL needs a database, data formats are not programs.**
  - Why: Only Bash, PowerShell, Python and JavaScript can run.
  - What to do: Open **View Details**, copy the text and use it in the right program. If the language is wrong, change **Language** in **Edit**.
- **This script prints … — the value will be visible in the terminal and its history. Run anyway?**
  - Why: The script writes one of its variables to the output, for example with `echo`.
  - What to do: If the value is secret, close the question and remove that line. If it is not, press **Run**; this text of the script is not asked about again.
- **A variable of a script is empty, or ${NAME} stays in the text.**
  - Why: The row is not ticked, the name differs, or the name is reserved, such as `PATH`. In Python and JavaScript, quotes around `${NAME}` also stop it from being filled in.
  - What to do: Open **Edit**, tick the row and compare the names. Use a name of your own, such as `API_TOKEN`, and take away the quotes.

## Use secrets in commands safely

### What it is

Lets a command or a script use a secret from the vault without writing the secret in it. You write a reference, and the value is filled in only while the command runs.

### Why

A password in a command stays in the shell history, and a password in the output stays on the screen and in logs. Here the command holds only a name, and the output hides the value.

### How to set it up

Write a reference where the value must stand, in an argument of a terminal command, in a script or in a script variable:

`creds://<account email>/<folder>/<entry>/<field>`

For example `creds://anna@example.com/Databases/orders/dbPassword`.

- The field is one of `password`, `privateKey`, `publicKey`, `dbConnection`, `dbPassword`, `notes`, `totp`.
- The folder is needed only if two entries have the same name.
- Write a space as `%20`, for example `Online%20shop`.
- In a Bash command, write the reference outside quotes or inside double quotes.

### How to use it

- Right-click the terminal command or the script and choose **Run with Secrets (creds:// references, output masked)**.
- The first time, read the line and press **Run**.
- A terminal shows the output. In place of a secret you see `<CREDS_MASKED:NAME>`.

Do not use **Run in Terminal** for such a command: it does not fill in references.

If the command has **Runs over SSH**, the values go to the server on the input of `ssh`, not on a command line. Such a run has no keyboard input, so a command that asks a question usually stops. It works only in a local VS Code window.

See *Save and run terminal commands* and *Save and run scripts*. To give a secret to all new terminals, see *Secrets as environment variables*.

### What can go wrong

- When the command ends with `[exit 0]`, the terminal stays open, so that you can read the output. Press `Enter` in it to close it.
- Only the value itself and its usual encoded forms are hidden. A value shorter than 8 characters is not hidden, and a tool can print a value in another form.
- While the command runs, programs of the same user on that computer can read its environment. This is so on a server too.
- A woven password and a value with a PIN of its own cannot be used in this way. Nothing runs, and the message says why.
- Over SSH nobody is asked for anything. A key file with a passphrase, a typed second factor or a security key PIN fails with `Permission denied`.
- If you close the terminal of an SSH run, the command on the server can go on until it ends.

### Messages

- **"…" holds no creds:// reference. Write one as a value — creds://<account email>/<entity>/<field> — then run this again.**
  - Why: The command has no reference that can be read. The name of the field may be wrong, or a name has a space.
  - What to do: Check the field, for example `password` or `dbPassword`, and write each space as `%20`. For a command without secrets use **Run in Terminal**.
- **Nothing was run: No signed-in account with the email "…" — … cannot be resolved.**
  - Why: The first part of the reference is not the email of an account in this window.
  - What to do: Correct the email, or sign in to that account.
- **Nothing was run: No entity "…" in … — … cannot be resolved.**
  - Why: There is no entry with this name in this folder. It was renamed or moved, or the reference has a typing mistake.
  - What to do: Compare the folder and the name with the tree and correct the reference.
- **"…" is ambiguous in …: …. Add the folder to the reference so it names one of them.**
  - Why: Several entries have this name.
  - What to do: Add the folder before the name, such as `Databases/orders`. If two entries are in the same folder, rename one.
- **"…" has no … stored — … resolves to nothing.**
  - Why: The entry exists, but this field is empty.
  - What to do: Fill in the field, or use another one. The password of a database entry is `dbPassword`, not `password`.
- **"…" would be read by cmd.exe, which expands a secret into the line before it reads the line**
  - Why: Your default terminal is `cmd.exe`. It could run a part of the secret as a command.
  - What to do: Open **Edit** and set **Runs on** to Windows; the command then runs in PowerShell. Or make PowerShell your default terminal.
- **"…" would hand a secret that holds a double quote, or a space and a final backslash, to a program as an argument**
  - Why: PowerShell would split this value into several parts. A similar message names `cmd.exe` and characters such as `&`, `|` or `%`.
  - What to do: Change the secret to one without these characters, or use a shell that is not PowerShell. If the message says "Name the program's .exe", you can also write the `.exe` of the program in the command.
- **"…" writes a creds:// reference …, where the shell cannot give it a value safely**
  - Why: The reference stands inside single quotes, or in a place where the shell reads it as code.
  - What to do: Write it outside quotes or inside double quotes.
- **Could not find … in a folder of PATH; nothing was started.**
  - Why: The program is not installed on this computer, or VS Code started before its folder was added to `PATH`.
  - What to do: Install it, or close all windows of VS Code and start it again.
- **Run with Secrets over SSH works only in a local VS Code window, and this window is not one.**
  - Why: The window is connected to WSL, a server or a container.
  - What to do: Open a window on your own computer and run the entry there.
- **creds: the script with the values did not arrive whole, and nothing was run.**
  - Why: A startup file on the server, such as `~/.bashrc`, reads the keyboard input, for example with `read`.
  - What to do: On the server, put that line where only an interactive shell runs it: `case $- in *i*) … ;; esac`.

## Secrets as environment variables

### What it is

Puts a secret into an environment variable of every new terminal in VS Code. Tools that read such a variable then work without a file with secrets.

### Why

Many tools expect a name such as `GITHUB_TOKEN` or `DATABASE_URL`. You do not need to keep the value in `.bashrc` or in a `.env` file.

### How to set it up

- Right-click the entry and choose **Edit**.
- Under the secret, tick **Expose this secret in new integrated terminals as env variable**. A private key, a public key, a connection string and a database password have a box of their own with similar words.
- Accept the name that is offered, such as `ENV_ORDERS_DBPASSWORD`, or type your own. Your own name must begin with `ENV_` or end like the name of a secret, such as `API_KEY`, `GITHUB_TOKEN`, `PGPASSWORD` or `DB_USER`. For a connection string, `DATABASE_URL` is allowed too.
- Save.

### How to use it

Open a **new** terminal in VS Code. The variable is there. A terminal that was open before does not have it.

Open the entry with **View Details** to check it. Beside the name of the variable are three buttons:

- **Copy variable name** copies the name, not the secret.
- **ENV** writes the present value into the variable again, for new terminals. Use it when the variable is missing, for example on a second computer.
- **✓?** opens a terminal named `env check: <name>` and shows whether the variable is there.

To stop, open **Edit**, clear the box and save.

If only one command needs the secret, write a reference to it into the command: the value is then given to that command only. See *Use secrets in commands safely*.

### What can go wrong

- Every program that you start in such a terminal can read the variable.
- It works only in the terminals of VS Code, in the window where you saved. A shell outside VS Code does not get it, and nothing is written to a file.
- In a window that is connected to another computer, the value goes to that computer. A message says so.
- Deleting the entry does not remove the variable. Clear the box and save first, then delete the entry.
- A woven password and a value behind a PIN are not written. See *Hide a password inside a pair* and *Protect an entry with its own PIN*.

### Messages

- **"…" is not a name for a secret: a binding may take the default name (ENV_…) or a name that ends like one**
  - Why: The name does not begin with `ENV_` and does not end like the name of a secret, such as `API_KEY` or `GITHUB_TOKEN`. An ending such as `URL` is only for a connection string.
  - What to do: Change the name in **Edit**, or take the one that is offered.
- **"…" is a name that decides what a program runs (a search path, a start-up hook, a loader option), so a binding may not set it.**
  - Why: Names such as `PATH` or `NODE_OPTIONS` are not allowed. A name with a space or a `-` is refused too: `is not a name a shell can read`.
  - What to do: Use another name with letters, digits and `_`, such as `API_TOKEN`.
- **$… was not written: …**
  - Why: The value cannot be used without you: the entry has a PIN of its own, or the password is woven with a decoy. The reason stands after the name.
  - What to do: Copy the value by hand when you need it, or take the protection away from this entry. See *Protect an entry with its own PIN* and *Hide a password inside a pair*.
- **The variable is not in my terminal.**
  - Why: The terminal was open before you saved, or it is outside VS Code. On a second computer only the name arrives with the sync.
  - What to do: Open a new terminal in VS Code. If the variable is still missing, open the entry with **View Details**, press **ENV** and then **✓?**.
- **$… reaches another computer: the new terminals of this window run there (…)**
  - Why: The window is connected to a server or a container, so its terminals run there and the value goes with them.
  - What to do: If you do not want this, open **Edit** in this window, clear the box and save. Then close the terminals that are open.

## Share one entry with an agent

### What it is

Gives an AI agent the use of one entry without giving it the password or key. You copy ready instructions with a token and paste them into the chat with the agent. VS Code does the work, and the agent gets only the output.

### Why

A password in a chat stays in the transcript and in every log made from it. A token names one entry only, asks you first, and ends with the VS Code window.

### How to set it up

The agent must run on the same computer as VS Code and needs Node.js there, because the instructions start a small program of the extension with `node`. An agent inside a container cannot reach the window.

Two settings limit how long a token works. Set them in your User settings; a project cannot change them.

- `credSshManager.agentGrantIdleMinutes`: the token ends after this many minutes without use. The default is 60. `0` means no such limit.
- `credSshManager.agentGrantMaxCalls`: the token ends after this many calls. The default is 0, which means no limit.

### How to use it

- Right-click the entry in the tree and choose **Share with Claude Code…**.
- Paste the clipboard into the chat with the agent at once. The clipboard is cleared after a short time, like every copied secret.
- The first call asks you in VS Code. Press **Allow** or **Deny**. One **Allow** covers every later call with this token, and later calls do not ask.

What the agent can do depends on the entry:

- SSH entry: run a command on the host, or open a terminal for you.
- Database: run a query. See *Let an agent query a database*.
- Terminal command or script: run exactly what you saved. The agent cannot change it or add arguments.
- Credential: put the value into an environment variable of VS Code terminals that are opened later. The agent gets the names only.
- VPN: start or stop it. You answer the administrator question of the system.

SSH keys, config files and payment entries cannot be shared this way. To share a host, share its SSH entry.

To give an agent lasting access to several entries, see *Open entries to agents*.

### What can go wrong

The token stops when the VS Code window closes or reloads. Share the entry again to get a new one. After **Deny**, the same token stays refused.

A stored command or script runs for an agent only after you have approved its exact text on this computer: run it once from the tree and press **Run** in the question. After each change of its text, you must do this again.

One **Allow** is wide: on an SSH entry it lets the agent run any command until the token ends. Anyone who has the token and can run programs on your computer can use it.

Calls with a token are not on the page **MCP logs**. They are in the output panel **CredsForDevs: Agent Access**.

### Messages

- **"…" has nothing an agent could do with it.**
  - Why: SSH keys, config files and payment entries cannot be shared with a token.
  - What to do: For a key, share the SSH entry that uses it.
- **no CredsForDevs window is listening for this token — the VS Code window that shared it has closed or reloaded.**
  - Why: A token ends with the VS Code window that made it. An agent inside a container gets the same message, because it cannot reach the window.
  - What to do: Choose **Share with Claude Code…** again and give the agent the new text. Run the agent on the computer where VS Code runs.
- **This grant expired: …**
  - Why: The token was not used for too long, or it reached its limit of calls.
  - What to do: Share the entry again. To change the limits, set `credSshManager.agentGrantIdleMinutes` or `credSshManager.agentGrantMaxCalls` in your User settings.
- **"…" has not been run on this machine yet. Run it once from the tree so a person sees …, then retry.**
  - Why: An agent may run a saved command or script only after you approved exactly this text on this computer. A change of the text, also by a sync, needs a new approval.
  - What to do: Read the command, run it once from the tree, press **Run** in the question, and let the agent try again.
- **"…" has no host configured — there is nothing an agent could connect to.**
  - Why: The SSH entry has no host.
  - What to do: Right-click the entry, choose **Edit**, fill in the host and share it again.
- **that is not a CredsForDevs grant token — copy the whole token from the shared snippet.**
  - Why: A part of the token is missing.
  - What to do: Copy the whole token, with the number, the dot and everything after it. If the text is gone, share the entry again.
- **Unknown or missing grant token.**
  - Why: The window does not know this token. It comes from another window, or the window was reloaded.
  - What to do: Share the entry again.
- **"…" is set to run over an SSH connection that is not open to agents, so nothing ran.**
  - Why: The command runs on a host, and the SSH entry of that host is not open to agents.
  - What to do: Edit the SSH entry and turn on **Usable by agents** under **Agent access**. Then let the agent try again.
- **"…" exports no environment variable. Open Edit and switch one on first.**
  - Why: No variable is turned on in the entry, so there is nothing to put into a terminal.
  - What to do: Edit the entry and turn on a variable. See *Secrets as environment variables*.

## Open entries to agents

### What it is

Lets AI agents see and use the entries that you choose, over MCP. Ten switches in the forms of entries and folders say what is allowed. All are off at first.

### Why

An agent should reach only what you opened. The switches are saved with the entry or folder, so you can see and change them in one place.

### How to set it up

- Install the server once: the **...** menu of the CredsForDevs view → **Install...** → **Install the MCP Server…**. See *Install creds and the MCP server*.
- Paste the copied block into the configuration of your agent and restart the agent.
- Right-click an entry or a folder, choose **Edit** and go to **Agent access**. Turn on what you need and save.

What you set on a folder holds for everything inside it, unless an entry or folder below has its own setting.

### How to use it

**Switches for entries.** Each one also turns on the ones above it:

- **Visible to agents**: the agent sees the name, host, user, port and other open fields. It also reads the text in **Command** of a saved command, so do not write a password there. It sees that there are notes, but not their text.
- **Usable by agents**: the agent can ask to run commands or queries with it.
- **Agents may replace the secret**: the extension makes a new password, and the agent never sees it. Only for SSH entries and databases.
- **Agents may create entries**: set it on a folder.
- **Agents may delete what they created**
- **Agents may delete anything here**

**Switches for folders.** Here too, each one turns on the ones above it, and **Visible to agents**:

- **Agents may rename and move folders**
- **Agents may create folders**
- **Agents may delete folders they created**
- **Agents may delete any folder here**

In the tree, an opened entry has a small pentagon. Each lit edge is one allowed step. The two delete switches for entries share one edge, and the switches for folders have none.

Under the switches, **Other ways agents can reach this entry** lists what else is open now, for example a name for the `creds` program or an open Remote Bridge. Press **manage…** to change it.

VS Code asks you before the agent acts. How often it asks is a setting of its own: see *Answer an agent's question*. What each tool does is in *What an agent can and cannot do*.

### What can go wrong

Turning on a switch far down the list also allows everything above it. **Agents may create entries** therefore also lets agents use the entries of that folder and replace their secrets.

A switch on a folder also holds for entries that are added there later.

An agent can never change a switch. It can move a folder only to a place where it may also rename and move folders, because a moved folder can get other permissions there.

What an agent deletes goes to the Trash, and you can restore it there. An entry with a lifetime is gone at once. Nothing in the Trash answers agents.

Agents cannot create payment entries.

### Messages

- **No CredsForDevs window answered…**
  - Why: No VS Code window with the extension is open, or the entry that the agent named does not exist any more.
  - What to do: Open VS Code and unlock the vault. Let the agent call `creds_list` again. In WSL, see *Connect an agent that runs in WSL*.
- **The agent sees an empty list of entries.**
  - Why: No entry is open to agents, or the vault is locked. All switches are off at first.
  - What to do: Unlock the vault, edit the entry or its folder and turn on **Visible to agents** or **Usable by agents** under **Agent access**.
- **"…" is not open to agents for that. Turn on …**
  - Why: The needed switch is off. The message names it.
  - What to do: If you want to allow it, edit the entry or folder and turn on that switch under **Agent access**.
- **No folder is open to agents for creating entries. Turn on "Agents may create entries" on the folder this belongs in.**
  - Why: An agent can create entries only in folders that you opened for it.
  - What to do: Edit the folder and turn on **Agents may create entries**. This also lets agents use the entries there and replace their secrets.
- **Several folders are open for creating entries — name one in "folder": …**
  - Why: More than one folder is open for new entries, and the agent named none.
  - What to do: Tell the agent which folder to use. If two folders have the same name, rename one.
- **The folder "…" asks for a PIN on every new entry, and …**
  - Why: The PIN was not typed, was wrong three times, or came too late. Nothing was created.
  - What to do: Let the agent try again. Press **Allow** and type the PIN that the protected entries of this folder use.
- **"…" was not moved: that destination is not open to agents …**
  - Why: An agent may move a folder only to a place where it may also rename and move folders.
  - What to do: Turn on **Agents may rename and move folders** on the destination, or move the folder yourself.

## Answer an agent's question

### What it is

Shows you what an agent wants to do with an entry and waits for your answer. The question opens in VS Code for each call that needs your permission. Nothing runs before you press **Allow**.

### Why

You see the exact command or query before it runs. You also decide how often you are asked.

### How to set it up

Nothing to set up. Without a change, VS Code asks every time.

To be asked less often, open the entry or its folder with **Edit** and go to **Agent access**. Under the switches, choose one:

- **Inherit from the folder**: the folder above decides. If no folder above has a setting, this choice is called **Not set here**, and VS Code asks every time.
- **Ask every time**: the default.
- **Ask once every 12 hours**: one **Allow** can cover up to 12 hours, on this computer only, for every agent and every action that the switches allow.
- **Never ask**: the switches alone decide. Every call is still written to **MCP logs**.

This choice is for calls over MCP. A call by name from the `creds` program always asks. Creating, deleting and folder changes always ask too.

### How to use it

- Read who asks. The name comes from the caller and is not checked.
- Read the entry, the time and the command or query.
- Read the last lines. They say what **Allow** covers: this call, all later calls with a token, or up to 12 hours.
- Press **Allow** or **Deny**. Escape refuses this call only.

Through a Remote Bridge (see *Use your vault on a remote host*) the question also names the server, and **Deny** is the first button.

When an agent sends a picture to a host, there is a third button, **Allow images for this session**. It covers up to 100 more pictures for the same entry, session and address, for up to 12 hours in this window. It covers no commands.

To take back all 12-hour permissions and all permissions for pictures on this computer, run **CredsForDevs: Forget Agent Consents on This Machine** in the Command Palette and press **Forget them**. Entries set to **Never ask** still do not ask, because that is a setting. It does not end the tokens of **Share with Claude Code…**, see *Share one entry with an agent*.

**Limits of a call**

- The question waits five minutes. Then the call ends, and a later click changes nothing.
- One window shows one such question at a time, and at most five in a minute. The five are counted separately for each Remote Bridge. Calls with a token on this computer are not counted.
- A command stops after 30 seconds. Start long work in the background on the host.
- At most 256 KB of output and 256 KB of error text come back.
- At most 8 commands run at the same time. A request holds at most 64 KB, a query 8000 characters and a picture 3 MB.

### What can go wrong

A command that seems to hang in the terminal or in the chat often waits for your answer. Look at all VS Code windows: the question opens in the window that holds the entry.

With **Never ask** on a folder, entries that are added there later do not ask either.

Output is searched for the stored values of the entry, and they are replaced with `<CREDS_MASKED…>`. A value shorter than 8 characters is not replaced, so the agent can see it. Of changed values, only the URL-encoded and the Base64 form are found.

### Messages

- **Nobody answered within five minutes. …This request did not run.**
  - Why: The question waited five minutes for you. It can still be on the screen, but an answer does nothing now.
  - What to do: Close the old question in VS Code and start the call again. Look at all VS Code windows: the question opens in the one that holds the entry.
- **The human did not allow …**
  - Why: Somebody pressed **Deny**, or closed the question.
  - What to do: If it was a mistake, start the call again and press **Allow**. After **Deny** on a token, share the entry again.
- **Another request holds this window's dialog place. …**
  - Why: An earlier question of this window is not finished. It can be behind another window.
  - What to do: Answer it, or wait for the running call. If you see nothing, run **Developer: Reload Window** in that window.
- **the remote command hit the time ceiling and was terminated.**
  - Why: A command stops after 30 seconds.
  - What to do: Start long work in the background on the host and ask for the result later, or open a terminal.
- **The action ran, and its output could not be redacted, so it is withheld. Do NOT retry…**
  - Why: The command ran, but the extension could not remove the secrets from its output, so it shows none.
  - What to do: Do not repeat the command. Check on the host or in the database what it did.
- **A command of creds or an agent does nothing and seems to hang.**
  - Why: VS Code is waiting for your answer.
  - What to do: Go to VS Code and answer the question. It can be behind another window.
- **That request had already ended, so this answer changed nothing.**
  - Why: You answered after the call had ended.
  - What to do: Ask the agent, or run the command again, and answer the new question.
- **Too many requests: … may prompt at most 5 times a minute.**
  - Why: Programs on this computer may ask you five times in a minute, and each Remote Bridge five times too. Only calls with a token on this computer are not counted.
  - What to do: Wait a minute. If you did not start these calls, find out which program does.
- **output was truncated at the size ceiling and the command was stopped.**
  - Why: At most 256 KB of output come back.
  - What to do: Ask for less, for example with `tail` or `grep`, or write the output to a file on the host.
- **The request is too long: a request may hold at most 65536 bytes…**
  - Why: The command or text is too long.
  - What to do: Shorten it or split it into several calls. Nothing was done.
- **Too many … are already running.**
  - Why: At most eight commands run at the same time in one window.
  - What to do: Wait until one ends and try again.

## What an agent can and cannot do

### What it is

Lists what an agent can do with the entries you opened to it, and what it can never do. An agent has 20 tools over MCP.

### Why

Read this before you turn on a switch in *Open entries to agents*, and when an agent says that it cannot do something.

### How to set it up

Nothing to set up. After an update of the extension, update `creds-mcp` too. `creds-mcp --version` prints its version; inside WSL it also prints the version of the Windows half.

### How to use it

**Look**

- `creds_list`, `creds_folders`: entries and folders without any secret.
- `creds_kinds`, `creds_kind_help`: the kinds of entry and their fields.
- `creds_config_snippet`: sample code that reads a config entry, never its content.

**Use**

- `creds_exec`: one command on an SSH host.
- `creds_query`: one query. See *Let an agent query a database*.
- `creds_run`: a stored command or script, unchanged.
- `creds_export_env`: puts the variables of a credential into VS Code terminals opened later. The agent gets the names only.
- `creds_vpn_up`, `creds_vpn_down`: you answer the administrator question.
- `creds_put_image`: stores a PNG, JPEG, GIF or WebP picture of up to 3 MB on a host, in `~/.coai-images`. Each new picture first removes those that are older than a day.

**Terminals**

`creds_open_terminal` opens an SSH terminal for you. The agent cannot read it or type in it.

- `session` attaches a tmux session by its name. `create-or-attach` makes it when it is missing; `attach-only` never does.
- `start` runs Claude Code in a new session. It can set the folder and the name of the conversation, resume one (`resume`), or resume it only if it was saved (`sessionId` with `resumeIfSaved`).
- `greet`, together with `sessionId`, sends a first `Hello`, so that the new conversation is saved. `stayOpen`, together with `resume`, keeps a shell open when a resumed conversation ends with an error.
- `keepFocus` leaves the keyboard where it is.
- `creds_end_session` ends a tmux session. Everything in it stops.

**Change**

- `creds_create`, `creds_delete`: the kind of the folder decides which fields are allowed.
- `creds_create_folder`, `creds_edit_folder`, `creds_delete_folder`.
- `creds_rotate`: a new password for an SSH entry or a database. The agent writes `{{creds:new}}` where the value belongs.

For a new password the agent can choose the length (8 to 128), the character sets and no look-alike characters. For a passphrase it can choose 3 to 24 words and the separator.

### What can go wrong

Some tools allow more than their names say. `creds_exec` can do everything that the user of the host can do. `creds_query` can change or delete data if the database user may.

An agent cannot:

- read a password, key, note, VPN file or one-time code;
- change the name, host, user or port of an entry. It can only delete the entry and create a new one;
- make an SSH key pair, or replace the secret of any entry other than SSH and database;
- restore from the Trash, set a lifetime, or change a switch;
- log in where a person must type a code or a passphrase, or touch a security key;
- share, sync, back up, import or export.

`creds-mcp` writes a log for each run: `%LOCALAPPDATA%\creds-for-devs\logs` on Windows, `~/.local/state/creds-for-devs/logs` on Linux, `~/Library/Logs/creds-for-devs` on macOS. What agents did is in *See what agents did*.

### Messages

- **This CredsForDevs window does not serve that request.**
  - Why: The extension and `creds-mcp` have different versions.
  - What to do: Update the extension and reload the window. Then choose **Install the MCP Server…** again and restart the agent.
- **The far side changed; the new value was not stored in the vault; the person was told and offered the value.**
  - Why: The password was changed on the host or in the database, but it could not be saved in the entry. The old one does not work any more.
  - What to do: Do not repeat the change. Take the value that VS Code offers you and save it in the entry at once.
- **Permission denied**
  - Why: Commands for agents log in without a person. A passphrase, a typed code or a security key is not possible there.
  - What to do: Use a stored password or a key without a passphrase, or load the key into the SSH agent. Otherwise let the agent open a terminal for you.
- **The terminal that an agent opened closes at once with the code 127 or 255.**
  - Why: With 127, `tmux` is not installed on the host. With 255, the SSH connection failed or broke.
  - What to do: For 127, install `tmux` on the host. For 255, test the entry with **Connect SSH**.
- **The far side changed. The entry was protected with a PIN while it ran, so the new value is kept on the person's machine…**
  - Why: The entry got a PIN while the password was being changed.
  - What to do: Open the entry and type its PIN. The new password is then stored. Do not repeat the change.
- **This entry connects through a jump host, and creds_put_image cannot check which server that reaches. Nothing was sent.**
  - Why: Pictures cannot be sent to a host behind a jump host. They cannot be sent through a Remote Bridge either.
  - What to do: Copy the picture to the host yourself, for example with `scp`.

## Let an agent query a database

### What it is

Lets an agent run a query on a stored database without seeing its password. PostgreSQL, MySQL, MariaDB and SQL Server work on this computer. Through a Remote Bridge, an agent on a server can also query MongoDB, Redis, ClickHouse, Elasticsearch and Cassandra.

### Why

An agent often has to look at real data. It sends the query, VS Code logs in, and only the answer goes back.

### How to set it up

- Edit the database entry, go to **Agent access** and turn on **Usable by agents**. How often VS Code asks you is described in *Answer an agent's question*.
- Give the entry a database user with only the rights that the agent needs. Those rights are the real limit.

**An agent on this computer.** Install the client and have it on your PATH: `psql` for PostgreSQL, `mysql` for MySQL and MariaDB, `sqlcmd` for SQL Server. The other types are refused here.

**An agent on a server.** Open a Remote Bridge and tick the database, see *Use your vault on a remote host*. The agent there needs `creds-mcp`.

- On Windows, for PostgreSQL, MySQL, MariaDB and SQL Server, run **CredsForDevs: Prepare Database Container** in the Command Palette once. It needs a current WSL with `wslc` and a network connection, and takes some minutes. Run it again when a message asks for it after an update.
- On Linux, a bridge can query SQL Server with Microsoft's `sqlcmd`, in the versions that were tested. PostgreSQL, MySQL and MariaDB are refused there.
- MongoDB, Redis, ClickHouse, Elasticsearch and Cassandra need no client, on Windows and Linux.
- From macOS, no database can be queried through a bridge.

### How to use it

The agent calls `creds_query`. With a token, `creds db <token> -- "select 1"` does the same. What it sends:

- PostgreSQL, MySQL, MariaDB, SQL Server, ClickHouse: SQL. For ClickHouse, store the HTTP port, usually 8123, or 8443 with TLS.
- MongoDB: one command as JSON, such as `{"find": "users"}`.
- Redis: one command, such as `GET user:1`.
- Elasticsearch: one request, such as `GET /orders/_search`, with the body below it.
- Cassandra: one CQL statement, such as `SELECT * FROM orders LIMIT 10`. At most 1000 rows come back, and the answer says when there can be more.

For MongoDB, Redis and Elasticsearch only commands of a fixed list are allowed.

Through a bridge, the address in the entry is read from the server: `localhost` is that server. TLS with a valid certificate is expected. To accept others, open **Settings** in the **...** menu of the view and turn on **Accept Self Signed Database Certificates**.

Redis, ClickHouse, Elasticsearch and Cassandra are sent the password itself, so the connection has to protect it. Without TLS, or with a certificate that no public authority signed, the first query is refused and a notice asks you. Press **Allow for this database** only if you know this database. Then the agent must send the query again. If **Accept Self Signed Database Certificates** is off, the notice leads you to **Settings** first: turn it on there.

**Settings** lists under **Passwords sent without TLS** what you allowed. Clear a box to take it back. With **Require TLS** in the entry, the password is never sent without TLS.

### What can go wrong

**Accept Self Signed Database Certificates** holds for all database entries. The first certificate is taken without a question and remembered. Somebody in the place of the database at that moment can get the password. For Redis, ClickHouse, Elasticsearch and Cassandra you are asked about it.

Agents may not send commands of the client program itself, such as `\copy` in `psql`, because they could read the password.

If you edit a Redis, ClickHouse, Elasticsearch or Cassandra entry in a version of the extension that does not know this type yet, it is saved as PostgreSQL. Choose the type again, and check **Require TLS** and the port.

### Messages

- **"…" is not on this machine's PATH — install the … client, or query it yourself.**
  - Why: A query on this computer needs the client program of the database: `psql`, `mysql` or `sqlcmd`.
  - What to do: Install the program, restart VS Code and try again.
- **… can be queried only through a Remote Bridge, from an agent on a server.**
  - Why: Redis, ClickHouse, Elasticsearch and Cassandra are not available to an agent on this computer. For MongoDB the message is “cannot be queried through the broker”.
  - What to do: Use an agent on a server through a Remote Bridge (see *Use your vault on a remote host*), or query the database yourself.
- **Refused: …**
  - Why: The query holds a command of the client program, for example a line that begins with a backslash in `psql`. Such commands could read the password.
  - What to do: Send plain SQL. If a table or column has such a name, keep it on the same line as the SQL before it.
- **A database query through a Remote Bridge runs its client in a Linux container on this computer, and the container is not ready…**
  - Why: On Windows, the container with the database clients must be built once, and again after some updates.
  - What to do: Run **CredsForDevs: Prepare Database Container** in the Command Palette and wait for the message that it is ready. It needs a current WSL: update it with `wsl --update` if the command says that `wslc` is missing.
- **A Remote Bridge runs a database query only with a client and system whose behaviour was measured.**
  - Why: On Linux, SQL Server is the only database with a client program that a bridge can query. On macOS a bridge queries no database.
  - What to do: Query PostgreSQL, MySQL and MariaDB through a bridge from a Windows computer, or query them without a bridge.
- **"…" does not allow TCP forwarding, which a database query needs.**
  - Why: The SSH server of the host forbids the connection to the database.
  - What to do: Ask the administrator to allow it in `sshd_config` (`AllowTcpForwarding`, `PermitOpen`).
- **The database of "…" at …, as seen from "…", does not answer. Check the host and the port, and that the database runs.**
  - Why: The address is read from the server: `localhost` is the server, not your computer.
  - What to do: Check the host and port in the entry from that point of view, and that the database runs. No password was sent.
- **Its database has a self-signed certificate, one of a private CA or one for another name, or no TLS …**
  - Why: Through a bridge, only a valid certificate of a public authority is accepted at first.
  - What to do: If you know this database, press **Open Settings** and turn on **Accept Self Signed Database Certificates**. Read the risk there first.
- **… shows another certificate than the remembered one, so the query was not run.**
  - Why: The certificate was replaced, a SQL Server without a certificate of its own was restarted, or another program answers in its place.
  - What to do: Press **Trust the new one** only if you know why it changed. Otherwise ask the administrator.
- **… has no TLS, and … is sent its password as it is.**
  - Why: Redis, ClickHouse, Elasticsearch and Cassandra get the password without protection when there is no TLS.
  - What to do: Turn on TLS in the database. Or press **Allow for this database** in the notice, if you accept the risk, and let the agent ask again.
- **The port of "…" is that of ClickHouse's native protocol.**
  - Why: The entry holds port 9000 or 9440. Agents ask ClickHouse over HTTP.
  - What to do: Edit the entry and store the HTTP port, usually 8123, or 8443 with TLS.
- **The database container needs wslc (Windows Subsystem for Linux with containers).**
  - Why: WSL is missing or too old.
  - What to do: Install WSL or update it with `wsl --update`. Then run **CredsForDevs: Prepare Database Container** again.
- **The database container could not be built (exit …). The output is in the CredsForDevs log.**
  - Why: Often the network connection is missing.
  - What to do: Run **CredsForDevs: Show Diagnostics**, read the last lines and check the network. Then run **CredsForDevs: Prepare Database Container** again.
- **The text holds …**
  - Why: A person allows each query by reading it. This one holds a sign that shows nothing, looks like a space and is none, or changes how the text around it looks, or a gap so long that the rest is out of sight.
  - What to do: The agent can send the query again without that sign or with a shorter gap. Where the sign belongs to the data, it can be written with a function of the database, such as `CHR()`, or in JSON as `\u` and its number.
- **… cannot be … through a Remote Bridge.**
  - Why: For MongoDB, Redis and Elasticsearch only commands of a fixed list are allowed.
  - What to do: Use one of the commands that the message names. For Redis, use `SCAN` and not `KEYS`.
- **… cannot be used through a Remote Bridge, because Cassandra keeps password hashes or the statements of others there.**
  - Why: Cassandra keeps password hashes or the statements of others there. The name may not stand in the statement at all, not even in a text or a comment, and not in the field **Keyspace** of the entry.
  - What to do: Use another keyspace, and leave the name out of the statement. To see the users of Cassandra, sign in to it yourself.

## Let an agent read cloud storage

### What it is

Lets an agent list and read what is in Amazon S3, without seeing the key. It can only read: it cannot change or delete anything.

### Why

Logs, reports and exports are often kept in cloud storage. The agent names a file, VS Code signs the request with your key, and only the answer goes back.

### How to set it up

Right-click a folder, choose **Add Entity**, type a **Name** and choose the type **Database**. Under **Database or cloud storage**, open **Type** and choose one of the group **Cloud storage**:

- **Amazon S3**: fill in **Region**, **Access key ID**, **Secret access key** and **Bucket**. Under **More** there is a place for a session token, and for the account that must own the bucket. The key needs the right `s3:GetObject` for the files and `s3:ListBucket` for the bucket. It needs `s3:ListAllMyBuckets` only to list all buckets.

An agent can use only the bucket that you name. Type `*` only if it needs all that the key can open. The sentence below the fields says what the entry is for.

Make a key that can only read, and only what the agent needs. Its rights are the real limit.

Then go to **Agent access** and turn on **Usable by agents**. How often VS Code asks you is described in *Answer an agent's question*.

### How to use it

The agent calls `creds_query` with one command, on this computer or on a server through a bridge (*Use your vault on a remote host*). The question shows the command, where the request goes and with which account, and what the agent gets.

Through a bridge the agent is not told what the entry is for, so give it the name.

- `LIST my-bucket/reports/` shows one folder: the folders in it, and the files with size and time. `LIST` alone shows all buckets, if the entry is for all.
- `HEAD my-bucket/reports/june.csv` shows the size, the type, the time and the ETag. The ETag changes with the content: compare it if you read a file in parts.
- `GET my-bucket/reports/june.csv` gives the text, at most 200 KiB at a time. The answer says how to read on, such as `bytes=204800-`.

Put a name with a space in double quotes. If a list is not complete, the answer gives `after=…`, and the agent repeats the command with it.

The request goes from this computer straight to the provider, over HTTPS, also when the agent is on a server.

### What can go wrong

- The agent gets the content of a file, with every secret that stands in it. Only the secrets of this entry itself are masked, not others in the file. Do not rely on it: in another spelling they are not found.
- Only text in UTF-8 is given. For other files the agent is told the type and the size.
- No proxy is used. A network that lets HTTPS out only through a proxy, or one that reads the traffic with its own certificate, does not work.
- Only Amazon S3 itself is used, not other services that are compatible with S3.
- If you edit such an entry in an older version of the extension, it is saved as PostgreSQL. Choose the type and fill in the fields again.

### Messages

- **This entry is only for the … "…". / This entry is only for one …, and the command is not about that one.**
  - Why: The agent named another bucket than the one in the entry. Or it asked for the list of all.
  - What to do: Open the entry, look up the name and tell it to the agent: through a bridge the message does not give it. To allow another one, make an entry for it, or change the name in the entry.
- **… did not allow it.**
  - Why: The key of the entry is wrong, has ended, or lacks the right to do this. A rule or a firewall of the storage can also refuse this computer.
  - What to do: Check the key and its rights on the page of the provider. For Amazon S3, check the region, the session token and the account of the bucket owner too.
- **No secure connection to the cloud storage could be made.**
  - Why: This computer cannot reach the provider straight over HTTPS. CredsForDevs uses no proxy for it.
  - What to do: Check the network. In a network that allows only a proxy, a cloud storage cannot be used.
- **The certificate shown for the cloud storage is not a valid one of a public authority, so nothing was sent: …**
  - Why: The certificate could not be verified. Often a company proxy or a security program reads the traffic and shows its own one.
  - What to do: Ask the administrator of the network to leave the address of the storage out of it. A company certificate installed on this computer does not help, and neither does the setting for self-signed certificates.

## See what agents did

### What it is

Shows what AI agents did with your entries over MCP, with the time and the result. The page also shows what you refused or did not answer.

### Why

A question shows you one action (see *Answer an agent's question*). The page shows the whole picture, for example an agent that asks for the same thing again and again.

### How to set it up

Nothing to set up. Lines appear when agents use entries that you opened to them. See *Open entries to agents*.

### How to use it

- Open the **...** menu of the CredsForDevs view and choose **MCP logs**.
- Each line shows when, what, the entry, the outcome and details. Times are in UTC.

The buttons above the list show only a part. Each has a number:

- **Everything**
- **Refused**: what the agent asked for and did not get.
- **Secrets replaced**: each password that was changed.
- **Secrets from the agent**: entries whose secret the agent supplied itself, so the agent knows that value.
- **Could not generate**: secrets that the extension was asked to make and could not.

When an agent gives you the id of an entry, choose **Show Entry by id…** in the same menu, paste the id and press Enter. The entry is shown in the tree.

To follow calls as they happen, open the output panel and choose **CredsForDevs: Agent Access**. It also shows calls with a token and calls of the `creds` program, which are not on the page.

### What can go wrong

The page is not a full record:

- Lists that an agent reads leave no line.
- A request that is refused before you are asked can leave no line, for example when a switch is off.
- A request that fails inside the window can be missing.
- Files older than 14 days are deleted, and the page shows at most 2000 lines.

If the page is empty although an agent is set up, usually no entry is open to agents. All switches are off at first.

If the secret of an entry came from the agent, it may be in the transcript of the chat. Replace it if that matters.

## Use your vault on a remote host

### What it is

Lets `creds` and AI agents on a remote SSH host use entries that you choose. Your vault stays on your computer: each request comes back to it through the SSH connection, and you are asked there.

### Why

A program on another machine cannot reach your VS Code window. The bridge opens one way back to it, for the entries you tick and no others.

### How to set it up

- The host needs Linux on x86_64 or aarch64. Right-click its SSH entry and choose **Install `creds` on the Host…**. VS Code shows the command first. Press **Install it** or **Replace it**.
- For an agent on the host, install `creds-mcp` there too (see *Install creds and the MCP server*): **Install...** → **Copy install command for another machine...** → `creds-mcp` → **Linux, WSL or a container**.
- Open the needed entries to agents. See *Open entries to agents*.

The host needs `creds` 0.6.0 and `creds-mcp` 0.12.0 or later.

### How to use it

- Right-click the SSH entry of the host and choose **Open Remote Bridge…**.
- Tick the entries that may be used from there. Only entries of the same account that are open to agents are listed.
- On the host, use `creds` or start your agent. Both find the bridge by themselves.

Through a bridge you can run a command on an SSH entry, query a database (see *Let an agent query a database*), run a saved command or script, and list entries. Names for `creds` must be enabled as on your computer, see *Use entries from a terminal*.

These do not work through a bridge: opening a terminal, environment variables, config files, VPN, creating, deleting or changing entries and folders, replacing a secret, ending a tmux session and sending pictures. Do them in VS Code.

To close it, right-click the entry and choose **Close Remote Bridge**.

**The section Bridges**

**Bridges** in the tree lists every bridge that any VS Code window on this computer holds. A green dot marks an open one. Each row shows its state (connecting, open, waiting or locked) and **this window** or **another window**. Clear the checkbox of a row to close that bridge.

### What can go wrong

The bridge stays open until you close it. It returns after a lost connection and after a restart of VS Code, when the vault is open. **Lock Vaults (clear cached keys)** closes it until you unlock.

The bridge logs in by itself. A host that wants a typed code, or a key with a passphrase that no SSH agent holds, cannot be bridged, even if your own terminal is connected.

A saved script, and a saved command whose **Runs on** is empty or Linux, runs on the host. Its text goes there as written, so do not write passwords into it. It is refused if it has a `creds://` reference, or if it is a script with variables that are switched on. A command with **Runs on** set to Windows runs on your Windows computer and can use references. Commands for macOS and commands with **Runs over SSH** are refused.

An SSH entry that forwards your SSH agent cannot be used through a bridge.

### Messages

- **No entry of the account … is opened to agents, so the bridge to "…" would serve nothing.**
  - Why: A bridge lists only entries of the same account that are open to agents. The host itself is not listed.
  - What to do: Edit an entry, turn on **Usable by agents** under **Agent access**, and open the bridge again.
- **The bridge to "…" did not come up: …**
  - Why: SSH could not log in without a person.
  - What to do: Check the password or key of the entry. A host that wants a typed code cannot be bridged.
- **Another VS Code window holds the bridge to "…". Close it there first…**
  - Why: Only one window can hold the bridge to a host.
  - What to do: Clear the checkbox of its row under **Bridges** in the tree. Then open the bridge again.
- **the Remote Bridge of this server did not accept the call: it was closed or reopened since this login learned of it.**
  - Why: The bridge was closed, or the vault was locked.
  - What to do: Unlock the vault. If there is no bridge, choose **Open Remote Bridge…** again. If a program is old, install `creds` on the host again.
- **"…" could not be used through this Remote Bridge. The reason is in the agent journal on the computer that holds the vault.**
  - Why: The host gets no details, because they could show private things.
  - What to do: On your computer, open the output panel **CredsForDevs: Agent Access**. The reason is in the last lines.
- **Cannot install on "…": …**
  - Why: The host has no build (only Linux on x86_64 and aarch64), or it has neither `curl` nor `wget`.
  - What to do: Install `curl` on the host. Other systems cannot use a bridge.
- **A Remote Bridge does not serve this request. A person can do it in the VS Code window.**
  - Why: Through a bridge only commands, queries, saved commands or scripts and lists work.
  - What to do: Do it in VS Code on your computer.
- **"…" is set to forward this computer's SSH agent, and the shared agent answers for every loaded key.**
  - Why: An entry that forwards your SSH agent is not used through a bridge.
  - What to do: Turn off agent forwarding in that entry, or use it from your computer.
- **"…" holds a creds:// reference, and through a Remote Bridge it would run on the server, so the value would have to go there. Nothing ran.**
  - Why: The saved command would run on the host, and the secret would go there too. A script with variables is refused for the same reason.
  - What to do: On a Windows computer, set **Runs on** of the command to Windows, so that it runs there. Otherwise run it from the tree.
- **Could not install on "…": …**
  - Why: Often the user of the host may not write to `/usr/local/bin`, or the host has no connection to GitHub.
  - What to do: Choose **Copy install command for another machine...** → `creds` → **Linux, WSL or a container** and paste the line in a terminal of the host. It installs to `~/.local/bin`.

## Connect an agent that runs in WSL

### What it is

Lets an AI agent inside WSL use the vault of your VS Code window on Windows. The extension installs `creds-mcp` on both sides and connects them.

### Why

A program in WSL cannot reach the window on Windows directly. Without this, the agent is told that no window answered, although VS Code is open.

### How to set it up

- In VS Code on Windows, open the **...** menu of the view → **Install...** → **Install the MCP Server…**.
- At **Where does the agent run?**, choose **Inside WSL — …** with the name of your distribution.
- Wait for the message. The configuration block is then on your clipboard.
- Paste it into the configuration of the agent inside that distribution, for example `~/.claude.json` there, and restart the agent.

The distribution needs `curl`, `tar`, `sha256sum` and a network connection. Repeat the steps for each distribution.

By hand: **Copy install command for another machine...** → `creds-mcp` → **Linux, WSL or a container**. Then register `~/.local/bin/creds-mcp` in your agent and set the variable `CREDS_MCP_WINDOWS_BINARY` to the full path of `creds-mcp.exe` as WSL sees it.

### How to use it

- Keep a VS Code window open on Windows with the vault unlocked.
- Check with `claude mcp list` inside WSL. It should show `creds` as connected.
- Use it as on Windows. The same switches hold, see *Open entries to agents*, and the questions open in VS Code on Windows.

After an update, choose **Install...** → **Check the WSL MCP install**. It asks a running distribution for its versions. If one is older, press **Update**, paste the new block and restart the agent. **Later** asks again the next day, and **Not for this version** stops the reminder for this version. VS Code also checks once a day, and never starts a distribution for it.

### What can go wrong

The check knows only the installation that the extension made last. A configuration that you wrote by hand is not checked.

If you choose **This machine (Windows)** for an agent in WSL, the agent gets a Windows path and no Linux program.

If you set `CREDS_ENDPOINT_DIR` in WSL, also run `export WSLENV=CREDS_ENDPOINT_DIR/p`. Without it, Windows does not see the variable.

For the program `creds` in WSL, see *Use creds inside WSL*.

### Messages

- **this looks like WSL, but creds-mcp.exe could not be started …**
  - Why: The Linux `creds-mcp` does not find the Windows program.
  - What to do: Choose **Install the MCP Server…** → **Inside WSL — …** again and paste the new block. By hand, set `CREDS_MCP_WINDOWS_BINARY` to the full path of `creds-mcp.exe`.
- **The MCP server whose config this extension last copied for … is older than this window's creds-mcp …**
  - Why: One of the two halves is an old version.
  - What to do: Press **Update**, paste the new block into the configuration of the agent in WSL and restart the agent.
- **No WSL distribution is running. Start the one your agent lives in, then check again…**
  - Why: The check never starts a distribution.
  - What to do: Open a terminal of that distribution and choose **Check the WSL MCP install** again.
- **Could not install the MCP server in …. The distribution needs curl, tar and sha256sum, and a network path to GitHub.**
  - Why: A program or the network connection is missing in the distribution.
  - What to do: Install the missing programs there, check the network and try again.

## Install creds and the MCP server

### What it is

Installs the two helper programs: `creds` for the terminal and `creds-mcp` for AI agents. Both ask your VS Code window to do the work, so they do not need your passwords. One command is different: `creds config` prints a whole config file, with the passwords in it. See *Keep config files with secrets*.

### Why

The extension works inside VS Code only. These programs let a terminal, a script or an agent use the same entries.

### How to set it up

You need a network connection to GitHub. There are builds for Windows, Linux and macOS, x64 and arm64. Each download is checked against the checksum of the release. If the two differ, nothing is installed. If VS Code cannot read the checksum, nothing is installed either.

### How to use it

Open the **...** menu of the CredsForDevs view and choose **Install...**. It contains:

- **Install `creds` (terminal CLI)…**: installs `creds` on this computer. See *Use entries from a terminal*.
- **Install the MCP Server…**: installs `creds-mcp` and puts a configuration block on the clipboard.
- **Check the WSL MCP install**: on Windows only. See *Connect an agent that runs in WSL*.
- **Copy install command for another machine...**: gives you one line to paste there.

**creds.** The program first goes into the storage of the extension. Press **Add to PATH** after the install, or later **Add creds to PATH** in the same menu item, to find it by name. It then moves to `%LOCALAPPDATA%\Programs\creds` on Windows or `~/.local/bin` elsewhere. Open a new terminal afterwards. On Linux and macOS your shell profile is not changed; if the folder is not on your PATH, you get the line to add.

Choose **Install `creds` (terminal CLI)…** again to get **Update to …** when there is a newer version, **Copy the path** or **Remove creds**.

**MCP server.** Paste the block into `~/.claude.json` for Claude Code on this computer, into `.mcp.json` in the folder of one project, or into `.vscode/mcp.json` for VS Code. VS Code names the outer field `servers` and not `mcpServers`: change it there. Then restart the agent.

**Another machine.** Choose `creds` or `creds-mcp`, then the machine. There is no line for macOS. The list also has **Remove the creds folder from your user PATH**. It copies a PowerShell line that undoes the PATH entry and deletes no file.

### What can go wrong

The programs are not signed yet. Windows Smart App Control can block `creds.exe` and `creds-mcp.exe`: Windows says that it blocked an app, or the program does not start. Whether you want to run unsigned programs on that computer is your decision. The extension cannot change it, and everything inside VS Code works without them.

A `creds` that CredsForDevs did not put in that folder is replaced only after you agree.

Use **Remove creds** before you uninstall the extension. Uninstalling leaves the program and the PATH entry behind.

### Messages

- **Could not install …: the download does not match the checksum this release publishes …**
  - Why: The download was damaged or changed on the way. Nothing was installed.
  - What to do: Try again later, if possible in another network. If it happens again, do not install the file, and report it.
- **Could not install …: the checksum of this release could not be read (…), so the download was not checked and nothing was installed. Try again**
  - Why: VS Code could not read a checksum for the file: it may be missing, the request failed, or a page of your network answered instead of GitHub. The file was not checked, so nothing was installed.
  - What to do: Try again. If it stays, open github.com in a browser first: a hotel or company network may ask you to sign in.
- **Windows blocks creds.exe or creds-mcp.exe, or the program does not start.**
  - Why: The programs are not signed yet, and Smart App Control blocks unsigned programs.
  - What to do: It is your decision whether unsigned programs may run on that computer. The extension cannot change it. Everything inside VS Code works without these programs.
- **The terminal says that the command creds was not found.**
  - Why: `creds` is still in the storage of the extension, or the terminal was opened before the install.
  - What to do: Choose **Install...** → **Install `creds` (terminal CLI)…** → **Add creds to PATH** and open a new terminal. On Linux and macOS, add the line that VS Code shows to your shell profile.
- **Cannot tell what is published (…). … is not installed.**
  - Why: GitHub did not answer, or it limits the number of requests.
  - What to do: Check the network or proxy and try again later.

## Use entries from a terminal

### What it is

Lets you use an entry from any terminal with the program `creds`, for example `creds ssh web-1 -- uname -a`. VS Code runs the command and returns the output. `creds` does not get the password or key for this.

### Why

Scripts and terminals outside VS Code often need a host from your vault. With `creds` you do not copy a password into them.

### How to set it up

- Install the program: the **...** menu of the view → **Install...** → **Install `creds` (terminal CLI)…**, then **Add to PATH**. See *Install creds and the MCP server*.
- Right-click an entry and choose **Enable CLI Access…**. Type a name of 1 to 40 lowercase letters, digits, `-` and `_`. It must begin with a letter or digit. The name is not a secret.
- To take the name back, choose **Enable CLI Access…** again and then **Remove "…"**.

### How to use it

Keep VS Code open with the vault unlocked. Then type in any terminal:

- `creds ls`: lists the names.
- `creds ssh web-1 -- uname -a`: runs a command on a host. Everything after `--` is the command.
- `creds terminal web-1`: opens an SSH terminal in VS Code.
- `creds run api-logs`: runs a saved command or a saved script.

VS Code asks for each call by name; only `creds ls` does not ask. Press **Allow**. See *Answer an agent's question*.

The other commands take a name too. The entry page shows the exact line for the entry:

- `creds db orders -- "select 1"`: runs a query. See *Let an agent query a database*.
- `creds env api-key`: puts the value into VS Code terminals opened later.
- `creds vpn-up office` and `creds vpn-down office`: start and stop a VPN.

Every command also takes a token in place of the name: right-click the entry, choose **Share with Claude Code…** and take the token from the copied text. With a token, one **Allow** covers the later calls too.

**`creds` 0.7.1 and older** know only `ssh`, `terminal` and `run` by name. They answer to the other commands that the name is not enabled. `creds --version` shows yours; install it again to update it.

The other commands, the exit codes and the variables are in *Commands, exit codes and variables of creds*.

### What can go wrong

The first thing you see is often nothing: the command waits until you answer the question in VS Code.

Put double quotes around a longer command and single quotes inside it. Windows PowerShell removes inner double quotes, and then another command runs than you typed.

`creds env` is refused in a Remote-SSH or container window, because the value would go to another computer.

A command stops after 30 seconds. For work that takes longer or needs typing, use `creds terminal`.

### Messages

- **no CredsForDevs window is running, or none has been used yet this session.**
  - Why: No VS Code window with the extension is open on this computer. On a remote host, no bridge is open.
  - What to do: Open VS Code and unlock the vault. On a remote host, choose **Open Remote Bridge…** on your computer. Exit code 90.
- **no running VS Code window has "…" enabled for the CLI. Enable it on the entry with "Enable CLI Access".**
  - Why: The name does not exist, or your `creds` is old: 0.7.1 and older answer this to `db`, `script`, `env`, `vpn-up` and `vpn-down` even when the name is enabled.
  - What to do: Check the name with `creds ls`, and the version with `creds --version`. To update, install `creds` again. Until then, take a token from **Share with Claude Code…**.
- **An agent cannot export a secret here: the value would land in the terminals of another computer …**
  - Why: The window is a Remote-SSH or container window, or the call came through a Remote Bridge.
  - What to do: Do it in a local window, or save a command that does the work and let the agent run that.
- **no entry is enabled for the CLI yet — use "Enable CLI Access" on one in VS Code.**
  - Why: No entry has a name for the terminal.
  - What to do: Right-click an entry and choose **Enable CLI Access…**.

## Commands, exit codes and variables of creds

### What it is

Lists the remaining commands of `creds`, its exit codes and the variables it reads. Use it for scripts, and to find out why a call failed.

### Why

A script or an agent must know if the remote command failed or if the call never got there. The exit code says it.

### How to set it up

Nothing to set up. Install `creds` first: see *Use entries from a terminal*.

### How to use it

**Other commands**

- `creds --help`: shows all commands. A name and a token both work: see *Use entries from a terminal*.
- `creds --version`: shows the version of the program.
- `creds config -`: prints one config file. The key is read from the input, never from the command line. `creds config` without an argument takes the key from `CREDSFORDEVS_KEY`. See *Keep config files with secrets*.
- `creds relay`: only in WSL, gives `ssh` and `git` there the keys of the SSH agent. See *SSH keys from the vault in WSL*.

**Exit codes**

The code of a remote command is passed on unchanged. Codes 89 to 99 can also come from `creds`; then a line with `[creds-for-devs]` explains it.

- 89: the VPN was not started or stopped.
- 90: no VS Code window answered.
- 91: the token is unknown or has expired.
- 92: you pressed **Deny**, or no window knows the config key.
- 93: the entry is gone, its name is not enabled, or it cannot do this.
- 94: too many calls, or another question is open.
- 95: the connection was lost or the call failed. The command may have run.
- 96: the command line is wrong.
- 97: nobody answered within five minutes, or the question was closed.
- 98: the command took too long and was stopped.
- 99: a program is missing, for example `psql`, or `creds.exe` from WSL.

**Variables**

- `CREDS_CALLER_SESSION`: the session name that the question shows.
- `CREDS_ENDPOINT_DIR`: where to look for VS Code windows, if your VS Code uses an unusual folder.
- `CREDS_WINDOWS_BINARY`, `CREDS_MCP_WINDOWS_BINARY`: in WSL, the full path of `creds.exe` or `creds-mcp.exe`.
- `CREDS_RELAY_SOCKET`: the socket path of `creds relay`.
- `CREDS_WINDOW`: set by the extension in its terminals, so that `creds-mcp` opens a tmux session in that window. Do not set it yourself.
- `CREDS_MCP_NO_PARENT_WATCH`: set it to `1` when a launcher starts `creds-mcp` and then ends.
- `CREDS_LOG_DIR`, `CREDS_LOG_LEVEL` (`information`, `debug` or `verbose`), `CREDS_LOG_RETENTION_DAYS` (default 14, `0` keeps all): the logs of `creds-mcp` and `creds relay`. Other `creds` commands write no log.

### What can go wrong

A remote command can itself end with a code from 89 to 99. Look for the `[creds-for-devs]` line to tell the two apart.

After code 95, check on the host what happened before you repeat the command.

A key that you once typed after `creds config` was visible to other programs. The call is refused, but replace that key.

### Messages

- **lost the connection to VS Code (…) — the action may or may not have run.**
  - Why: The window was closed or reloaded during the call. Exit code 95.
  - What to do: Check on the host what happened before you repeat the command.
- **a config key is never taken as an argument — any process on this machine can read a command line.**
  - Why: The key stood in the command line, where other programs can read it.
  - What to do: Use `creds config -` and pass the key on the input, or set `CREDSFORDEVS_KEY`. Make a new key, because the old one was visible.
- **no running VS Code window holds that config key. It may have been revoked, or the window that minted it may be closed.**
  - Why: The key was revoked, or the VS Code window with this vault is not open.
  - What to do: Open VS Code and unlock the vault. If it still fails, make a new key with **Enable Code Access…**. See *Keep config files with secrets*.

## Use creds inside WSL

### What it is

Makes the program `creds` work in a WSL terminal with the vault of your VS Code window on Windows. The Linux `creds` passes each call to `creds.exe` on Windows.

### Why

A Linux program cannot reach the window on Windows alone. The extension installs both halves and connects them, so you do not set anything in each shell.

### How to set it up

- In VS Code on Windows, open the **...** menu of the view → **Install...** → **Install `creds` (terminal CLI)…**.
- At **Also make creds work inside WSL?**, tick your distributions. Escape means not now.
- Later, choose the same menu item and then **Set Up in WSL…**.

The set-up installs the Linux `creds` in `~/.local/bin` and writes a small file, `~/.config/creds/windows-binary`, with the path of `creds.exe`. If your login shell sets `XDG_CONFIG_HOME`, the file is written there too.

By hand: `creds --help` inside the distribution shows the line that writes this file.

### How to use it

- Wait for the message of each distribution. **creds works in …** means that a VS Code window answered. Otherwise the message lists what to fix.
- Open a new WSL terminal and type `creds ls`.
- Use it as on Windows. See *Use entries from a terminal*.

To remove it, choose the same menu item and then **Remove from WSL…**. This works also after `creds` itself was removed on Windows.

### What can go wrong

A program that is started without a login shell, for example with `wsl.exe -e`, does not find `creds` by name. Give it the full path of `creds`.

`creds` looks for `creds.exe` in this order: the variable `CREDS_WINDOWS_BINARY`, the file, the PATH of Windows. An old variable therefore wins over the file.

If you set `CREDS_ENDPOINT_DIR` in WSL, also run `export WSLENV=CREDS_ENDPOINT_DIR/p`.

Uninstalling the extension leaves the Linux `creds` and the file in place. Use **Remove from WSL…** before.

For `ssh` and `git` in WSL with keys of the vault, see *SSH keys from the vault in WSL*. For an AI agent in WSL, see *Connect an agent that runs in WSL*.

### Messages

- **creds in … is not fully set up — … thing(s) to fix:**
  - Why: A check in the distribution failed.
  - What to do: Do what each line says. Often another `creds` comes first on the PATH, or no VS Code window is open. Then choose **Set Up in WSL…** again.
- **this looks like WSL, but the Windows binary could not be started …**
  - Why: The Linux `creds` does not find `creds.exe`. Exit code 99.
  - What to do: In VS Code on Windows, choose **Install `creds` (terminal CLI)…** → **Set Up in WSL…** for this distribution.
- **No WSL distribution is installed.**
  - Why: Windows has no distribution, or WSL itself is missing. Then the message says that `wsl.exe` did not answer.
  - What to do: Install a distribution with `wsl --install` and try again.

## SSH keys from the vault in WSL

### What it is

Lets `ssh` and `git` inside WSL use the SSH keys that are loaded in VS Code on Windows. VS Code on Windows asks you before a key is used, unless you allowed it for some time.

### Why

A program in WSL cannot reach the SSH agent on Windows by itself. The relay carries the requests, and the key stays on Windows.

### How to set it up

This works on Windows only.

- Install `creds` on Windows and in the distribution: in the **...** menu of the view, **Install...**, then **Install `creds` (terminal CLI)…** and its item **Set Up in WSL…**. See *Use creds inside WSL*.
- Right-click an SSH key and choose **Add to SSH Agent**, see *Use SSH keys without key files*.
- Open the Command Palette and run **CredsForDevs: Set Up the WSL Agent Relay**. If you have several distributions, tick those that you want. If something is missing, a message names it.
- When the relay listens, press **Add to ~/.bashrc**. With **Copy the line** you add the line to the file of your shell yourself. Without this line, `ssh` and `git` do not find the relay.

The command turns on `credSshManager.wslAgentRelay` and writes your choice to `credSshManager.wslRelayDistros`.

### How to use it

Open a **new** WSL terminal and run `ssh-add -l`. It lists your key. Then use `ssh` and `git` as usual. The question appears in VS Code on Windows, with the same answers as in *Use SSH keys without key files*.

The relay is the command `creds relay` inside the distribution. VS Code starts it while a key is in the agent, so you do not have to run it.

**Another place for the socket.** Set `CREDS_RELAY_SOCKET` in the login file of the distribution, such as `~/.profile`, and run the set-up again. Then correct the path in `~/.bashrc` yourself: the set-up does not change a line that is already there.

If `creds` has another name or path in the distribution, set `credSshManager.wslRelayCommand`.

### What can go wrong

- While you allow a time without questions, every program of yours in WSL can use the key. See *Use SSH keys without key files*.
- Without VS Code on Windows, or without a key in the agent, nothing answers in WSL.
- If the relay stops, VS Code starts it again. After 3 quick failures in a row it gives up and writes this only to the log: **CredsForDevs: Show Diagnostics**. Check `creds` in the distribution, then run the set-up again.

### Messages

- **The WSL relay is a Windows-only bridge — elsewhere ssh reaches the agent directly.**
  - Why: You ran the command on macOS or Linux.
  - What to do: Nothing to do. Use **Add to SSH Agent** and a new terminal.
- **CredsForDevs: no WSL distributions found. `wsl -l -q` listed none.**
  - Why: WSL has no distribution installed, or it did not answer.
  - What to do: Run `wsl -l -q` in a Windows terminal. If the list is empty, run `wsl --install`.
- **The SSH agent relay in … cannot work yet — … thing(s) missing:**
  - Why: The program `creds` is missing on Windows or in the distribution, or no key is in the agent. The list says which.
  - What to do: Do what stands beside each item, then run **Set Up the WSL Agent Relay** again.
- **CredsForDevs: the relay in … reported no socket.**
  - Why: `creds relay` did not start in the distribution.
  - What to do: Run `creds --version` in the distribution. If it fails, install `creds` there, see *Use creds inside WSL*. To see the reason, run **CredsForDevs: Show Diagnostics**. It opens the output channel **CredsForDevs**.
- **The relay is running in …, but the agent did not answer through it: …**
  - Why: The relay does not reach the agent on Windows, or the agent has no key.
  - What to do: Check under **SSH Agents** in the tree that the key is loaded, then run the set-up again. To see more, run **CredsForDevs: Show Diagnostics**. It opens the output channel **CredsForDevs**.
- **The WSL agent relay is switched on but is not listening.**
  - Why: It is still starting, or it gave up after several failures because `creds` does not work in the distribution.
  - What to do: Try again after a few seconds. Then run **Set Up the WSL Agent Relay**: it names what is missing.
- **In WSL, ssh-add -l says "Could not open a connection to your authentication agent".**
  - Why: The terminal does not know the relay. The line was not added to `~/.bashrc`, the terminal was open before, or you use another shell, such as zsh.
  - What to do: Run **Set Up the WSL Agent Relay** again and press **Add to ~/.bashrc**, then open a new terminal. For another shell press **Copy the line** and paste it into the file of that shell.
- **… bytes; a unix socket path may be at most 107 on this platform. Set CREDS_RELAY_SOCKET to something shorter.**
  - Why: The path of the socket is too long. Other messages say that the path has a quote, or that something else is already there: `is not a socket the relay can replace`.
  - What to do: Set `CREDS_RELAY_SOCKET` to a short path that is free and has no quotes, such as `/tmp/creds-anna.sock`, in the login file of the distribution. Then run the set-up again and correct the path in `~/.bashrc`.

## Lock and unlock the vault

### What it is

Locks your vaults after a time that you choose, and opens them again with the sync PIN, a security key or a printed recovery code. Any one of them is enough.

### Why

Lock the vault when you leave the computer. Sync stops, and the PINs of entries and the permissions that you gave are forgotten.

### How to set it up

- **PIN:** right-click the account -> **Set Sync PIN**. Its rules are in *Sync a vault between computers*. It is not the PIN of one entry, which is in *Protect an entry with its own PIN*.
- **Security key:** right-click the account -> **Add Security Key (YubiKey)…**, and give the key a name. The browser opens, and you touch the key twice within 2 minutes. You need a sync location, one finished sync, a PIN, Chrome or Edge as the default browser, and a FIDO2 key with a PIN of its own (YubiKey 5 or newer). You can add more keys.
- **Time:** right-click the account -> **Set Auto-Lock…**, and choose 1, 3, 5, 8, 12 or 24 hours, or **Never by itself**. The default is 12 hours. For minutes, use the setting `credSshManager.autoLockMinutes`.
- **Paper:** make a recovery code before you need it, see *Print a recovery code*.

### How to use it

The status bar, at the bottom right, shows **Vault open** or **Vault locked** (yellow). Click it to lock or to unlock. The same commands are on the account row:

- **Unlock Vault (Security Key)…** also takes the PIN. If the vault has both, it asks which one you want. After it, the account syncs.
- **Lock Vaults (clear cached keys)**, or `Ctrl+Alt+L` (`Cmd+Alt+L` on macOS), locks every vault.

Auto-lock counts the time since you last used a secret: opened, copied, edited or connected. Mouse movement and automatic sync do not count.

On a company server these items are not on the account row: start them from the Command Palette.

**Remove Security Key…** takes a key off the vault. Before you remove the last one, set the sync PIN on this computer. The vault then gets a new encryption key under that PIN. If this computer does not know the PIN, the encryption key stays the same.

A key that was added before version 0.81 still works. When you use it, the extension asks you to register it again: press **Re-register now**.

### What can go wrong

A lock stops sync and closes open entry forms. Text that you did not save is lost. It also forgets the PINs of entries and ends permissions to sign with SSH keys without a question.

Entries on this computer can still be used while the vault is locked.

Firefox and Safari cannot add a security key. The PIN works without a browser.

Snapshots made before you removed a key can still be opened with that key.

The lock is one for all windows: see *Use several VS Code windows at once*.

### Messages

- **Auto-sync: the vault of … is locked on this machine.**
  - Why: The vault was locked by hand or after the auto-lock time, and sync waits.
  - What to do: Press **Unlock…**. Do not press **Set Sync PIN…** if you only want to unlock: a new PIN must then be typed on every computer.
- **Vault stays locked.**
  - Why: The PIN was wrong, or you closed the question.
  - What to do: Run **Unlock Vault (Security Key)…** again. It also takes the PIN. If you have lost both, see *Print a recovery code*.
- **… has no vault yet — run "Sync Now" once, then …**
  - Why: A security key and a recovery code are stored in the synced vault file, and there is no such file yet.
  - What to do: Set a sync location, run **Sync Now (NAS)** once, and then repeat the command.
- **the PRF extension needs Chrome/Edge and a FIDO2 key with hmac-secret (YubiKey 5 and newer).**
  - Why: The browser or the key cannot do what is needed. Firefox and Safari cannot do it.
  - What to do: Make Chrome or Edge the default browser, and use a YubiKey 5 or a newer key. Until then, unlock with the PIN.
- **this vault asks the key to verify you, not just to be touched.**
  - Why: You closed the question of the browser, the time ran out, or the key has no PIN of its own.
  - What to do: Set a PIN on the key with `ykman fido access change-pin`, and try again. Use a separate security key: Windows Hello and Touch ID cannot be added here.
- **Timed out waiting for the security key (2 minutes).**
  - Why: The key was not touched in time, or the page is behind another window.
  - What to do: Start the command again in VS Code, and use the new browser page. An old page does not work any more.
- **The form of an entry closed by itself, and my changes are gone.**
  - Why: The vaults were locked while the form was open. A lock closes all forms.
  - What to do: Type the changes again. If it happens often, choose a longer time in **Set Auto-Lock…**.

## Use several VS Code windows at once

### What it is

All VS Code windows of one computer share one lock: lock or unlock one, and the others follow. Windows that use the same VS Code profile also share the same entries.

### Why

You can keep a window for each project and do not unlock the vault in each one.

### How to set it up

Nothing to set up. After an update of the extension, reload every open window: run **Developer: Reload Window** in each.

### How to use it

- **Lock** in one window, and all windows lock. The lock stays after a restart of VS Code.
- **Unlock** in one window with the PIN, a security key or the recovery code, and all windows open.
- **Auto-lock** looks at all windows together. Work in one window keeps the others open. If two windows have different times, the shorter time is used.
- **A new window** starts open when another window has the vaults open or you used them a short time ago. Otherwise it starts locked.
- **An entry** that you save in one window appears in the others by itself. To read the shared data at once, press **Refresh** in the title bar of the view.

What each window keeps for itself:

- the PIN of a protected entry: every window asks for it once (see *Protect an entry with its own PIN*);
- an account whose vault is sealed to a company server: every window is unlocked separately (see *Roles and projects in a company*);
- an unlock while no account has a vault in a sync location: there is nothing to check a PIN against, so it opens this window only.

If you come back after the auto-lock time, your first click locks the vaults. Unlock them again as described in *Lock and unlock the vault*.

### What can go wrong

A window that still runs an older version of the extension does not know the shared lock. It can stay open after you lock the others. Reload it.

If a message says that the other windows could not be told about a lock, they may still be open. Lock the vaults in each of them, or close them.

If a message says that a part of the data could not be read, look at the entries that you changed last, and run **Sync Now (NAS)**.

### Messages

- **The vaults are locked in this VS Code window, but the other VS Code windows could NOT be told (…**
  - Why: The file that the windows share could not be written. Vaults in the other windows are still open.
  - What to do: Lock the vaults in each other window, or close those windows.
- **Unlocked in this VS Code window only.**
  - Why: There was no synced vault to check a PIN or a key against.
  - What to do: Set a sync location and run **Sync Now (NAS)** once. After that, one unlock opens every window.
- **CredsForDevs could not read a part of its data on this computer and uses its last copy.**
  - Why: A file of the extension was damaged or could not be read. The newest changes on this computer may be missing.
  - What to do: Look at the entries that you changed last, and run **Sync Now (NAS)**. It brings back what was synced.
- **Another window is still storing a value of …. Try again in a moment. / Another window closed while it stored a value of ….**
  - Why: Another window saved a new value, and this window has not received it within ten seconds. The old value is neither shown nor synced, so that it cannot replace the new one. If that window was closed in the middle, only a reload shows which value was stored.
  - What to do: Wait a moment and try again. If the message says that the window closed, run **Developer: Reload Window** here and look at the value. If it is still the old one, save the new one again.
- **CredsForDevs was updated. Reload your other VS Code windows, so that they save the new way too.**
  - Why: Another window still runs the old version.
  - What to do: Run **Developer: Reload Window** in each other window.

## Print a recovery code

### What it is

Gives you a code on paper that opens the vault when you have lost both the PIN and the security key.

### Why

A PIN can be forgotten, and a key can be lost. Without this code a private vault then stays closed for ever.

### How to set it up

You need a sync location, one finished sync and a PIN: see *Sync a vault between computers*.

- Right-click the account -> **Set Up Recovery Code…**, and unlock the vault if it asks.
- A page shows the code. It begins with `RC1-`. The page is shown once.
- Press **Print…**, or write the code down by hand. There is no copy button, because other programs can read the clipboard.
- Press **I have written it down**.

Keep the paper where you keep documents, and not beside the computer. Do not take a photo of it.

### How to use it

On a company server, start these commands from the Command Palette.

When you cannot open the vault:

- Right-click the account -> **Unlock Vault (Recovery Code)…**.
- Type the code from the paper. Dashes, spaces and capital letters do not matter. A typing mistake is found at once.
- Press **Set a new PIN**, and choose one. Then type the new PIN on your other computers.

The code stays valid after you use it.

**To replace the code**, run **Set Up Recovery Code…** again and press **Generate a new code**. The old paper stops working: destroy it.

**To remove it**, right-click the account -> **Remove Recovery Code…** -> **Remove**.

### What can go wrong

The code opens the vault for everyone who has the paper and a copy of the vault file.

The code can stop working when you remove the last security key. The extension says so first and offers a new one.

It also stops working when recovery officers open your vault, and when a company seals your vault to its server. A sealed vault cannot have a printed code: see *Roles and projects in a company*.

**Import / Restore** does not take the code. A snapshot needs its own PIN or security key: see *Get a vault back from a snapshot*.

The code opens the vault. It does not open an entry that has a PIN of its own: see *Protect an entry with its own PIN*.

On a company server with recovery officers there may be another way: see *Recover the vault of a colleague*.

### Messages

- **That code has a mistyped character — the checksum does not match.**
  - Why: One of the characters is not the one on the paper.
  - What to do: Compare the code with the paper, group by group, and type it again.
- **… has no recovery code set up. It can only be created while the vault still opens.**
  - Why: No code was ever made for this vault, or it was removed.
  - What to do: Try the PIN or a security key, also on another computer that can still open the vault. If none works, nobody can open it, except recovery officers of a company: see *Recover the vault of a colleague*.
- **That is not this vault’s recovery code.**
  - Why: The code is from another account, or a newer code replaced it.
  - What to do: Look at the email and the date on the paper, and choose the right account. If a newer paper exists, use that one.

## Protect an entry with its own PIN

### What it is

Encrypts the secrets of one entry, or of all entries in a folder, with a PIN that only you know. The entry then asks for it also when the vault is open.

### Why

An open vault shows everything in it. Use a second PIN for the few things that need more, such as a production database or a company card.

### How to set it up

Nothing to set up. The PIN needs at least 4 characters. It is not the sync PIN, and it is stored nowhere.

### How to use it

**One entry:** right-click it -> **Protect with a PIN…**, and type the PIN twice. Sealed are the password, the key, the login and its web address, notes, the one-time code, the connection string, the VPN configuration, the config text, card and bank details, second values, and the kept versions. **Not sealed** are the name, the server and user name of an SSH entry, commands, scripts, attachments and images.

**A folder:** right-click it -> **Protect Every Entry with a PIN…**. Entries that already have a PIN keep it. From then on the folder asks for a PIN for every new entry, also one that you import or accept. **Stop Asking for a PIN Here** ends this. It does not change the entries.

**Each day:** open, copy, connect or edit as usual. The window asks for the PIN once and remembers it until you lock the vault or close the window. **Save** seals your changes again.

**To take the PIN off:** right-click the entry -> **Remove PIN Protection…**, and type the PIN. To choose another PIN, then run **Protect with a PIN…** again.

**Who cannot use the entry:**

- Agents do not see it at all.
- Nothing automatic can use it: an environment variable, a `creds://` reference, a deploy key for git sync. Each says why.
- The health report leaves it out, see *Find weak and reused passwords*.

**Share and export** ask for the PIN first. The PIN does not travel: the other person chooses one of their own. See *Share entries with colleagues*. Sync and snapshots keep the protection.

**Rotated password waiting** on a row means that an agent changed the password on the far side while you were protecting the entry. Open the entry and type its PIN: the new password is stored. Until then it exists on this computer only, so do not delete the entry.

### What can go wrong

**A forgotten PIN cannot be recovered.** No backup, sync or recovery code opens the entry.

After five wrong PINs in a row you wait 30 seconds. Each further wrong PIN doubles the wait, up to 15 minutes. Nothing is deleted.

A file that you save from the entry, such as a key or a VPN configuration, is not protected by the PIN.

If **Protect Every Entry with a PIN…** stops in the middle, run it again.

If two computers change the same protected entry before they sync, one change wins. The other is kept as an older version, see *Go back to an older version*.

Use version 1.12 or newer on all computers. An older one can remove the protection.

### Messages

- **Too many wrong PINs for "…". Nothing has been changed — try again in … s.**
  - Why: You typed five or more wrong PINs in a row.
  - What to do: Wait as long as the message says. The right PIN ends the count. Nothing is ever deleted.
- **That PIN does not open "…".**
  - Why: The PIN is wrong, or the entry was protected under another PIN than the rest of its folder.
  - What to do: Try the PIN that was used when this entry was protected. A forgotten PIN cannot be recovered.
- **… holds a damaged protected value (…). Removing the PIN cannot open it**
  - Why: One sealed value of the entry cannot be read any more.
  - What to do: **Remove the PIN from the rest** opens the other values and leaves the damaged one as it is. To get it back, restore a snapshot: see *Get a vault back from a snapshot*.

## Hide a password inside a pair

### What it is

Store a password mixed with a second one, character by character. Somebody who sees your open vault cannot tell which password is real.

### Why

It helps when other people can see your screen, or when somebody gets a copy of an open vault.

### How to set it up

Right-click the entry, choose **Edit** and go to **Secret**.

- Type the password.
- Tick **Store this password woven with a decoy**.
- Choose a **Weaving method** and remember it. There are twelve, and the form shows an example of each. The list is in a new order each time, but the names stay the same.
- In **The other half** leave **A decoy, generated for you**. Or choose **My own second value — a real one I choose** and type a second password of yours. It must have the same length and the same kinds of characters.
- Press **Save**.

### How to use it

- Click the entry to open it.
- In the row **Password — stored woven with a decoy** choose your method.
- Press **Unweave**.
- Two values appear. Copy the one you recognise. The page does not say which one is real.

**To store another password**, choose **Edit** and type it. The box stays ticked, so choose the method again.

**To stop weaving**, choose **Edit**, type the password again and untick the box.

**To keep a second password without weaving**, leave the box unticked and fill in **Second password**. It gets a row of its own, with a copy button.

Cards and wallet phrases can be woven too: see *Store cards, bank details and phrases*.

### What can go wrong

- **Do not forget the method.** It is not in the vault, in a backup or in the sync, and nobody can tell it to you. You can only try the methods one by one and look for a password that you recognise.
- Weaving does not stop somebody who can try every possibility. It comes on top of the encryption of the vault.
- Nothing can use a woven password for you: not a terminal, not an SSH connection, not an agent. You copy it yourself.
- The health report (see *Find weak and reused passwords*) and the search for secrets in files leave woven passwords out.
- **When you share the entry, the woven password travels with both halves.** If the other half is a real password of yours, the other person gets it too. They also need the method from you. Only a second password that is kept without weaving is not sent. An export holds everything.

### Messages

- **I forgot the weaving method.**
  - Why: The method is stored nowhere, so nobody can tell it to you.
  - What to do: Nothing here can find it. Set a new password on the site and save it in the entry.
- **… cannot be woven — … / Both must be the same length — … / Woven together they would hide nothing — … / … use different kinds of character. …**
  - Why: The password has only one character, or your second value does not fit the first: another length, other kinds of characters, or the same value.
  - What to do: Type a second value with the same length and the same kinds of characters, or choose **A decoy, generated for you**.
- **This password cannot be rebuilt: what is stored is not a whole woven pair. … / This value cannot be rebuilt: …**
  - Why: The stored value is damaged or incomplete.
  - What to do: Look at an older version of the entry (see *Go back to an older version*) or at a snapshot (see *Keep dated copies of a vault*). If there is none, set a new password on the site.

## Clear secrets from the clipboard

### What it is

When you copy a secret, CredsForDevs removes it from the clipboard after 45 seconds.

### Why

A forgotten password on the clipboard ends up in the wrong window sooner or later.

### How to set it up

Nothing to set up. To change the time, set `credSshManager.secretClipboardTtlSeconds` in VS Code Settings. The smallest value is 5 seconds.

### How to use it

Copy as usual: with **Copy Password** in the right-click menu, or with a copy button on the page of an entry. A short message says that the clipboard will be cleared.

After that time:

- if the clipboard still holds the value you copied, it is emptied;
- if you copied something else since then, nothing happens.

When you copy a second secret, the time starts again.

These are cleared too: one-time codes, connection strings, generated passwords, **Copy All**, and every copy button on the page of an entry.

These are not cleared: **Copy Login** and **Copy Command** from the right-click menu, the key that **Enable Code Access…** gives you, and the backup key of a company server (see *Back up a company server*). Copy something else after you use them.

To find out whether something on the clipboard is a secret of yours, run **CredsForDevs: Check Clipboard for Vault Secrets**. See *Check a text for your secrets*.

### What can go wrong

- If you close VS Code before the time is over, the value stays on the clipboard. Copy something else.
- Some programs keep a history of the clipboard, for example Clipboard History in Windows or a clipboard manager. They keep their own copy, and CredsForDevs cannot remove it. Turn the history off, or leave VS Code out of it.
- A clipboard that is shared between devices may have sent the value on already.
- Any program on your computer can read the clipboard during that time.

### Messages

- **"…" has no login. / "…" has no stored password. / Nothing to copy — the field is empty.**
  - Why: The entry has no value in this field.
  - What to do: Choose **Edit**, fill it in and press **Save**.
- **The secret is still on the clipboard after 45 seconds.**
  - Why: VS Code was closed before the time was over, or a clipboard manager put the value back from its history.
  - What to do: Copy something else. Delete the value in your clipboard manager and turn off its history.
- **I paste, and nothing comes.**
  - Why: The time was over, and the clipboard was emptied.
  - What to do: Copy the secret again. To get more time, raise `credSshManager.secretClipboardTtlSeconds`.

## Find weak and reused passwords

### What it is

One command checks your vault and this computer, and lists the passwords and keys you should change.

### Why

You cannot see in a tree that two entries have the same password.

### How to set it up

Nothing to set up.

The report can also ask whether a password is in a known leak. This is off at first. To turn it on, set `credSshManager.breachCheck` to `true`.

### How to use it

- Open the Command Palette and run **CredsForDevs: Health Report (weak, reused, exposed)**.
- If the check for leaks is on, you are asked each time. Press **Check them** to go on.
- The report opens as a document. The most important lines are marked HIGH, the others MEDIUM.

It lists:

- passwords that several entries share;
- passwords that are easy to guess, also those of databases;
- private keys in `~/.ssh` that have no passphrase;
- passwords and tokens in the `.env` files of the open project.

The report names the entry or the file, and never shows the password.

Under each line the report says what to do. For a weak or shared password: generate a new one in the entry (see *Generate passwords, keys and phrases*), change it on the site, and run the report again.

To find secrets of your vault in one file or on the clipboard, see *Check a text for your secrets*.

### What can go wrong

- The check for leaks sends the first five characters of a hash of each password to the service Have I Been Pwned. The password itself is not sent.
- If that service cannot be reached, a password counts as not found. No line about a leak is not a proof.
- The report also works while the vault is locked. It reads the passwords that are stored on this computer, of all accounts.
- Entries with their own PIN and woven passwords are not checked.
- At most 50 `.env` files are read. Files in `node_modules` are left out.
- Do not save the report in a project. It names your weak places.

### Messages

- **An entry with a weak password is not in the health report.**
  - Why: Entries with their own PIN and woven passwords are not checked.
  - What to do: Look at these entries yourself. See *Find weak and reused passwords*.

## Check a text for your secrets

### What it is

Before you paste or send a text, check whether it holds a secret from your vault.

### Why

Logs and config files often carry a password that nobody noticed.

### How to set it up

Nothing to set up. Nothing leaves your computer during the check.

### How to use it

Both commands are in the Command Palette only.

**A file.** Open it in the editor and run **CredsForDevs: Scan This File for Vault Secrets**. If you select a part of the text first, only that part is checked.

**The clipboard.** Copy the text and run **CredsForDevs: Check Clipboard for Vault Secrets** before you paste it.

If something is found, the message names the kind of secret and the line, for example `PASSWORD (line 4)`. If the secret has an environment variable, you see the name of the variable. The value is never shown. In a selection, the lines are counted from its start.

The check knows passwords, private keys, VPN configs, connection strings, notes and second values. It also finds them when they are written in base64 or encoded for a URL.

When a secret is found:

- take it out of the text;
- if the text was already sent, change the password. See *Generate passwords, keys and phrases*.

### What can go wrong

No result is not a proof that the text is clean. The check does not find:

- secrets shorter than eight characters;
- secrets that are not in your vault;
- entries with their own PIN, and woven values;
- the text of config entries, the secrets of one-time codes, the first values of cards and bank details, and the variables of scripts;
- a secret that somebody split or changed;
- a note or another value of several lines, except a private key: the check reads line by line.

Both commands also work while the vault is locked. They read the secrets that are stored on this computer, of all accounts.

The check looks only when you ask. It does not watch your files or your clipboard. To look for weak passwords and for `.env` files with secrets, run the health report, see *Find weak and reused passwords*.

### Messages

- **No vault secrets found in …**
  - Why: The text has no secret that the check knows. Short, woven and PIN-protected secrets are never found.
  - What to do: Read the text yourself before you send it. *Check a text for your secrets* lists what is not found.

## Keep dated copies of a vault

### What it is

Writes a dated, encrypted copy of your vault to a folder that you choose, by itself and on a schedule. Such a copy is called a snapshot.

### Why

Sync also carries your mistakes: an entry that you delete here is deleted everywhere. A snapshot keeps the vault as it was that day. The difference is in *Choose between sync and snapshots*.

### How to set it up

A snapshot is a copy of the synced vault file. So first set a sync location and sync once: see *Sync a vault between computers*.

- Right-click the account -> **Set Backup Location…**, and choose a folder on another disk than the sync location: a NAS, an external drive, or a folder that a cloud program syncs. The first snapshot is taken at once.
- Right-click the account -> **Set Backup Schedule…**, and choose **Hourly**, **Every 6 hours**, **Daily** (the default), **Weekly**, **Off** or **Custom…**.
- Snapshots are kept for 30 days. Change this in `credSshManager.backupRetainDays`; `0` keeps them all. The newest one is never deleted.

One folder for all accounts is `credSshManager.backupLocation`, and one schedule is `credSshManager.backupIntervalHours`. For single accounts there are `credSshManager.accountBackupPaths` and `credSshManager.accountBackupIntervals`. On a company server, the two commands are refused for a role that may not export.

### How to use it

Nothing to do each day. While VS Code runs, the extension looks every 15 minutes whether a snapshot is due. If the vault did not change, it writes none.

To take one now, open the **...** menu of the view -> **Snapshot Vault Now**. It says **Vault snapshot taken.**, or for which account there is no snapshot, and why. The file is called `vault_<account>_<provider>_<date>.enc`.

To get a vault back, see *Get a vault back from a snapshot*.

**Backup to NAS** in the same menu is something else. It writes the vault into the sync **folder** and replaces the file there, with no date. The Command Palette also has it as **Export Secrets (backup to NAS)**. For most people **Sync Now (NAS)** and snapshots are the right choice.

### What can go wrong

A snapshot folder on the same disk as the sync location is lost together with it. The extension warns you about a folder inside the sync location only.

A snapshot opens with the PIN and the security keys that were valid on that day. Keep an old PIN as long as you keep its snapshots.

Kept versions of entries are not in a snapshot: see *Go back to an older version*.

A company can forbid its developers to take snapshots: see *Roles and projects in a company*.

### Messages

- **nothing has been synced yet, so there is nothing to snapshot. Run "Sync Now (NAS)" first.**
  - Why: A snapshot is a copy of the synced vault file, and there is no such file.
  - What to do: Set a sync location, run **Sync Now (NAS)**, and then **Snapshot Vault Now**.
- **No snapshot was taken. …**
  - Why: No file was written. The message says why: for each account, or for the whole command.
  - What to do: **No snapshot folder is set:** use **Set Backup Location…**. **No sync location is set** or **nothing has been synced yet:** set one and run **Sync Now (NAS)**. **No account is signed in:** add an account. **Another snapshot is still being written:** wait a minute and run the command again. If the folder cannot be reached or written to, check the folder.
- **Vault snapshot taken for …. Not for …: …**
  - Why: One account got its file, and another one did not. The message says why.
  - What to do: Do what it says for the account it names, and run **Snapshot Vault Now** again.
- **That is inside the sync location.**
  - Why: You chose a snapshot folder inside the sync folder. One broken disk would take both.
  - What to do: Choose a folder on another disk. **Use it anyway** keeps your choice.
- **NAS backup path is not configured (setting "credSshManager.nasBackupPath").**
  - Why: **Backup to NAS** writes into a sync folder, and no account has one. It cannot write to a server.
  - What to do: Use **Sync Now (NAS)** and snapshots instead, or set a folder with **Set Sync Location…**.

## Get a vault back from a snapshot

### What it is

Puts a dated copy of a vault back in the place of the one you have now.

### Why

You deleted something important, or the vault is damaged. Look into the Trash first (see *Delete and restore entries*): an entry that is still there comes back without a snapshot.

### How to set it up

You need the `.enc` file, a sign-in with the same account, and the PIN or security key that was valid on the day of the snapshot.

If you want to bring back entries that were **deleted and synced**, turn off `credSshManager.autoSync` before you start. Otherwise a sync follows after a few seconds and deletes them again.

**On a new or reinstalled computer**, install the extension and restore from the file. With a Google account, first set `credSshManager.googleClientId`, and have the client secret ready: the sign-in asks for it. The file does not contain the previous versions of entries, the saved PIN, or the settings of VS Code, such as the folders for sync and snapshots. Set the folders again.

### How to use it

- Open the **...** menu of the view -> **Import / Restore**, and choose the file. The Command Palette also has it as **Import Secrets (restore backup)**.
- Sign in, if it asks.
- Open the file with the PIN or the key. If the file has only a PIN, a security key cannot open it.
- Read the question, and press **Replace**. The tree of this account is **replaced**. Entries that are not in the snapshot disappear from this computer, with their secrets, their kept versions and a new password from a rotation that you had not taken yet. Changes that were never synced are lost.

**Before the next sync**, change each deleted entry that you want to keep: **Edit**, then **Save**. This is enough, even if you change nothing. If its folder was deleted too, do the same with the folder first, or the entry goes to the top level. **Clone…** does not help, because the copy has no password.

- **Deleted on another computer:** the later time wins. Check that the clock of this computer is right, and look at the entry again after the sync.
- **A payment entry with a woven value** has no **Edit**. Open it, unweave and copy the value, and make a new entry with it.

Then run **Sync Now (NAS)**, look at the result, and turn automatic sync on again.

**Unlock Vault (Security Key)…** and **Unlock Vault (Recovery Code)…** start a sync too. Do not use them before you have saved the entries.

### What can go wrong

The next sync does not keep the old state. It merges the restored tree with the vault in the sync location:

- entries that are newer there come back, and so do newer changes;
- an entry that was deleted there is deleted again, unless you saved it after the restore;
- an entry that was in the Trash goes back to the Trash, where you can restore it.

So a restore does not take all your computers back to an old day. How the merge decides is in *Choose between sync and snapshots*.

If you only need to see one old password, first run **Sync Now (NAS)**. Then restore, copy the password, and sync again. The sync brings back only what was synced before.

### Messages

- **An entry that I restored from a snapshot disappeared again after a sync.**
  - Why: The sync location remembers the deletion, and the deletion is newer than the entry in the snapshot. If another computer deleted the entry, the later time wins, so a wrong clock matters too.
  - What to do: Check the clock of this computer. Turn off `credSshManager.autoSync`, restore again, and open each such entry with **Edit** and press **Save** before the next sync. Then sync. For a payment entry with a woven value, which has no **Edit**, make a new entry with the value.
- **Restore failed: …**
  - Why: Most often the PIN is wrong: a snapshot opens with the PIN of its own day. **Unsupported backup version** means that a newer extension made the file.
  - What to do: Try the PIN that you used on that day, or update the extension. Nothing on this computer was changed.
- **After a restore and a sync, newer entries and changes are back.**
  - Why: A sync merges the restored tree with the vault in the sync location. Newer changes win.
  - What to do: This is how it should be. To keep an old value, open the entry after the restore, press **Edit** and **Save**, and then sync.
- **Restore cancelled — the backup stayed locked.**
  - Why: The file has a security key or a PIN, and it was not opened with either.
  - What to do: Run **Import / Restore** again. Use a key or the PIN that was valid when the file was made.
- **This vault file's integrity signature is missing or does not match — it was altered outside CredsForDevs.**
  - Why: The file was changed after it was written, or it is damaged. Nothing on this computer was changed.
  - What to do: Use another snapshot, and find out who can write to the folder.

## Choose between sync and snapshots

### What it is

Shows which of the two you need: sync makes all computers the same, and snapshots keep old states. Most people want both.

### Why

They protect you from different things. Sync helps when a computer breaks. A snapshot helps when you delete or overwrite something by mistake.

### How to set it up

Set up each one in its own article: *Sync a vault between computers* and *Keep dated copies of a vault*. Put them on different disks.

### How to use it

**Sync**

- There is one vault file. Every computer reads it and writes it.
- Changes of two computers are merged entry by entry. If you change `web-1` here and `orders` there, both changes stay.
- If both computers change the same entry, the change that knew about the other one wins. If neither knew, the one with the later time wins. One exception: if only one of them added or removed the PIN of the entry, that one wins.
- A deletion is a change too. It travels to every computer.
- An entry that is changed after it was deleted elsewhere stays.

**Snapshots**

- There are many files, each with a date.
- They are never merged, and a deletion does not reach them.
- They are for getting something back: see *Get a vault back from a snapshot*.

**Neither has** the kept versions of an entry. They stay on the computer where you made the change.

Both files are encrypted on your computer before they are written. A folder, a server or a cloud service holds only the encrypted file.

### What can go wrong

One folder for both is one place to lose both.

A sync is not a backup. After a deletion has travelled, the synced vault no longer has the entry.

A restored snapshot is merged at the next sync like every other change. An entry that was deleted after the snapshot is deleted again, unless you save it after the restore: see *Get a vault back from a snapshot*.

## Sync through a git repository

### What it is

Keeps the encrypted vault in a private git repository that you already have. Each sync pulls and pushes by itself.

### Why

You need no server and no shared folder, and every version of the vault file stays in the history of the repository.

### How to set it up

You need `git` on each computer, and a **private** repository. It can be empty.

**With an HTTPS address:** right-click the account -> **Set Sync Location…** -> **Vault server URL…**, and type an address that ends in `.git`, for example `https://git.example.com/anna/vault.git`. Without `.git` it is taken for a vault server. Git on this computer must already be signed in to that address. The extension does not ask for a token.

**With an SSH address:** the same box refuses it. Write it into the VS Code setting `credSshManager.accountNasPaths`:

- `{ "anna@example.com": "git@git.example.com:anna/vault.git" }`

Addresses that begin with `ssh://` or `git+` work there too.

**To use an SSH key from your vault**, add the setting `credSshManager.gitDeployKeys`. Write the address exactly as in the location, and the id of the SSH key entry:

- `{ "git@git.example.com:anna/vault.git": "<entry id>" }`

The pages of the extension do not show the id. An agent that may see the entry gets it from `creds_list`. Check an id with **Show Entry by id…**. Without this setting, git uses the keys that this computer already has.

### How to use it

Set a PIN and press **Sync Now (NAS)**, as with every other location: see *Sync a vault between computers*.

- The vault is on a branch of its own, `creds-vault`. Your other branches are not touched.
- A key from your vault is written to a file that only you can read, because git needs a file. The extension deletes it when the window closes, or at the next start.
- The extension merges the changes of two computers. Git itself never merges the file.
- To go back to an older file, take it out of the history of `creds-vault` and restore it, see *Get a vault back from a snapshot*.

### What can go wrong

Do not commit to `creds-vault` by hand.

Do not use a public repository. The file is encrypted, but everyone can see when and how often you change it.

**Delete remote too**, when you remove the account, deletes the file but not its history. The old versions stay in the repository.

A key entry with a PIN of its own cannot be used for sync, because nobody is there to type the PIN. See *Protect an entry with its own PIN*.

### Messages

- **Must start with http:// or https://**
  - Why: The box takes only web addresses. An address such as `git@git.example.com:anna/vault.git` is refused.
  - What to do: Write the address into the setting `credSshManager.accountNasPaths`. The form is in *Sync through a git repository*.
- **… refused the credentials. Check the deploy key or token configured for this account.**
  - Why: Git could not sign in to the repository.
  - What to do: For SSH, check that the address in `credSshManager.gitDeployKeys` is exactly the one in the location, and that the key may write. For HTTPS, sign in with git on this computer; the extension does not take a token.
- **… has no "creds-vault" branch yet. It will be created on the first successful sync.**
  - Why: This is normal before the first sync. It can also mean that the address is not a repository.
  - What to do: Run **Sync Now (NAS)** again. If the message stays, check the address with `git ls-remote`.
- **Another machine wrote to … first. The next sync will merge and retry — nothing was lost.**
  - Why: Two computers synced at the same moment.
  - What to do: Run **Sync Now (NAS)** again.
- **It is the deploy key for …, so this sync cannot authenticate with it.**
  - Why: The key entry has a PIN of its own, is empty, or is damaged. The first part of the message says which.
  - What to do: Right-click the key entry -> **Remove PIN Protection…**, or name another key entry in `credSshManager.gitDeployKeys`.

## Share entries with colleagues

### What it is

Sends an entry or a folder, encrypted, to a person who uses the same sync location. They open it with a PIN that you tell them.

### Why

A password in a chat stays in the chat. A shared entry goes from your vault into theirs.

### How to set it up

You and your colleague set the same server or folder in **Set Sync Location…**, and both sync once. Then each of you sees the other under **Team**.

On a shared folder, anyone can write a false sender name. So compare fingerprints once: you run **Show Signing Fingerprint…** on your account row, and your colleague compares it with the one in the question about your first share. If they differ, do not accept. On a server this is not needed.

### How to use it

**To send**

- Right-click an entry, a folder or a selection -> **Share with…**, and choose the people.
- If an entry has a one-time code, tick it only if the other person must produce codes too. It is not ticked.
- A PIN is ready in the box and on the clipboard. Press Enter to take it, or type your own. Tell it to your colleague by phone or another way. If you took the ready PIN, the message that follows has **Copy again** and **Show PIN**.

To write an entry for somebody and not keep it, right-click the person under **Team** -> **Create Entity for…**.

**To receive**

- Under **Shared with me**, right-click the entry -> **Accept…**, and type the PIN. To take several, press the button **Accept All from Sender…** on the row of the sender, or **Accept All Shared…** on the row **Shared with me**.
- If an older copy from the same person is there, choose **Update it** or **Keep both**. **Update it** replaces your copy. If the new one has no password, your old password is removed.
- **Decline** removes one. **Decline All from Sender…** and **Decline All Shared…** are buttons on the same two rows. They ask once, with the number.

**To take it back**, run **Withdraw a Share You Sent…** from the Command Palette. It works on a server only, and only until somebody accepts.

### What can go wrong

After a share is accepted, you cannot take it back. Change the password.

These never travel, and the message names them: the CVV and the PIN of a card, a hidden phrase, and second values that are kept without weaving.

Attachments, images and links to other entries do not travel either. The message does not say so.

**A woven password or card number travels with both halves.** If both are real, the other person gets both: see *Hide a password inside a pair*.

If your entry has a PIN of its own, you type it to share, and the other person chooses a new one: see *Protect an entry with its own PIN*.

On a server a share waits 31 days, if the operator has not chosen another time, and then disappears. On a folder, a declined share can appear again.

For a person without your sync location, see *Export entries to a file*.

### Messages

- **No team found on this account's NAS folder — people appear after their first sync there.**
  - Why: No colleague has synced to the same place yet, or your locations differ. The message says folder also for a server.
  - What to do: Compare the addresses in **Set Sync Location…**. Both of you run **Sync Now (NAS)**. If the row **Team** shows a warning sign, rest the mouse on it to read the reason.
- **… does not decrypt with that PIN — or its label was edited after it was sealed.**
  - Why: The PIN is not the one of this share. Each share has a PIN of its own.
  - What to do: Ask the sender for the PIN of this share. If it is right and still fails, ask them to share the entry again.
- **This is signed by a DIFFERENT key than the one pinned for …**
  - Why: The sender has a new computer or a new installation, or somebody else wrote the share.
  - What to do: Call the sender and compare the code of **Show Signing Fingerprint…**. Press **Trust this key anyway** only when they are the same.
- **… had already been accepted or declined — it cannot be taken back. Rotate the secret instead.**
  - Why: Your colleague was faster.
  - What to do: Change the password or the key at the place where it is used.
- **Left in "Shared with me"**
  - Why: You closed a question, or you gave no PIN for a folder that asks for one. The share is still there.
  - What to do: Accept it again when you have decided.
- **Withdrawing only applies to a vault server**
  - Why: On a folder or a git repository a share is delivered at once.
  - What to do: Ask your colleague to decline it. If they may not know the secret, change it.

## Roles and projects in a company

### What it is

Decides what each person may do on a company server: **admin**, **member** or **dev**. A project gives each of its people a folder of the same name, and lets them share what is in it with each other.

### Why

A company can let developers use passwords without letting them carry the vault away.

### How to set it up

Roles exist only on a server whose operator named recovery officers: see *Recover the vault of a colleague*. An officer is always an administrator. Everybody else begins as **member**.

### How to use it

**To see your own role**, right-click your account -> **My Role and Policy…**. It shows your role, what is allowed, your projects and the offline time.

**An administrator** opens **Team** and right-clicks a person:

- **Set Role…**: choose the role. For **dev**, choose also whether the person may share inside projects or not at all.
- **New Project…**: type a name. It is also on the **Team** row.
- **Assign to Project…**: choose the project and what the person may share in it. A folder with the name of the project appears in their vault by itself.
- **Remove from Project…**: choose what happens to their folder. You can leave it, or delete it from every computer of this person. A deleted folder cannot be restored.

**A dev cannot** export, back up to disk, take snapshots, share outside a project, or move an entry out of a project. Each time a message says why.

The vault of a dev is also sealed to the server. After that, the printed recovery code and the security keys no longer open it. A dev can add security keys again with **Add Security Key (YubiKey)…**, while signed in and while the server answers. A printed code is not possible for a sealed vault.

### What can go wrong

**Offline time.** An account that has not reached the server for 24 hours does not open. One successful **Sync Now (NAS)** opens it again, and nothing is lost. A server can have another time: **My Role and Policy…** shows yours. No command in this version changes it.

**Deactivated.** Messages can speak of a deactivated account. This version has no command to deactivate or activate a person. Ask the operator of the server.

**A role that may not export** keeps its vault on the company server:

- **Set Sync Location…**, **Set Backup Location…** and **Set Backup Schedule…** are refused with a message;
- **Sign Out / Remove Account** removes the account from this computer only, and does not offer to delete the vault on the server.

A project on the server is not the same as a folder of the type Project: see *Give a project its own folders*.

### Messages

- **Keeping the vault of this account in another place is not allowed for your role on this server (…).**
  - Why: Your company keeps the vaults of developers on its own server.
  - What to do: Leave the vault where it is, or ask an administrator to change your role.
- **Backing this account up to disk is not allowed for your role on this server (…).**
  - Why: Your company does not let developers write their vault to a disk.
  - What to do: Ask the operator of the server whether the vaults are backed up there. If you need a copy of your own, ask an administrator to change your role.
- **Set Sync Location…, Set Backup Location…, Set Backup Schedule… or Sign Out / Remove Account does nothing.**
  - Why: These commands need an account. From the Command Palette they do not know which one, and do nothing.
  - What to do: Right-click the row of the account and choose the command there.
- **… has not reached its organisation server recently enough to keep working offline.**
  - Why: The account had no contact with the company server for longer than the offline time, which is 24 hours by default. Nothing was deleted.
  - What to do: Connect to the network or the VPN and run **Sync Now (NAS)**.
- **… has been deactivated by an administrator, so this vault cannot be opened here.**
  - Why: The server says that the account is not active.
  - What to do: Ask the operator of the server. This version has no command that activates an account.
- **This vault is now sealed to your organisation server, so …**
  - Why: You became a **dev**, or the key of the server was replaced. The security keys that you added before do not open the vault any more, and neither does a printed code from the time before you were a dev.
  - What to do: Destroy a printed code if you have one. Unlock with your sync PIN, and add your security keys again with **Add Security Key (YubiKey)…** while you are signed in.
- **This vault is sealed to your organisation server, and the key of the server could not be read, or it has changed. Sign in if needed, run Sync Now, then try again.**
  - Why: To write a key into a sealed vault, VS Code needs the key that the server holds. The server did not answer, your sign-in has ended, or the key of the server was replaced and your vault has not been synced since.
  - What to do: Run **Sync Now** and sign in if it asks. Then add or remove the security key again. Nothing was changed.
- **This vault is sealed to your organisation server, so it cannot have a printed recovery code: the paper would open it without the server.**
  - Why: Your role is **dev**, and your vault opens only together with the server. A code on paper would open it without the server.
  - What to do: Keep your sync PIN safe, and add a second security key as a reserve: see *Lock and unlock the vault*. If you lose both, ask your admin.
- **This vault is no longer sealed to your organisation server, so any security key must be registered again.**
  - Why: You are no longer a **dev**. Your vault opens without the server again, but the keys that were added while it was sealed do not fit any more.
  - What to do: Unlock with your sync PIN, and add your security keys again with **Add Security Key (YubiKey)…**.
- **Your role on this server allows sharing only from inside a project folder.**
  - Why: You are a **dev**, and the entry is not in a folder of a project.
  - What to do: Move the entry into the project folder, or ask an administrator to put you on the project.
- **your role on this server does not allow moving entries out of a project. Deleting it is still possible.**
  - Why: Developers may not take entries out of a project folder.
  - What to do: Leave the entry there, or ask an administrator.
- **There are no projects on this server yet — create one first.**
  - Why: Nobody has made a project.
  - What to do: Right-click **Team** -> **New Project…**, and then assign the person.
- **removed from this vault because your organisation took you off the project.**
  - Why: An administrator removed you from the project and chose to delete the folder.
  - What to do: The folder cannot be restored here. Ask an administrator if it was a mistake.

## Recover the vault of a colleague

### What it is

Lets several recovery officers of a company, acting together, open the vault of a person who is gone. One officer alone cannot do it, and the server cannot do it.

### Why

When a person leaves, the company still needs the passwords in their vault.

### How to set it up

**This version has no command to finish the setup of recovery.** The officers' commands work only on a server where the setup was finished. On other servers **Accept Recovery Share…** finds nothing, and no vault can be recovered.

- The operator writes at least three officers into `CORP_RECOVERY_OFFICERS` in the `.env` of the server, and how many must act together into `CORP_RECOVERY_THRESHOLD` (2 by default).
- To see the state, right-click the account -> **Corporate Recovery…**. The page says whether recovery is off, not finished or on. It also shows the officers and the fingerprint of the recovery key. Officers see a table of past recoveries: when, whose vault, who started it and who helped. The command only shows; it changes nothing on the server.
- Each officer sets a sync PIN, runs **Accept Recovery Share…** and types the PIN that they were told. The share stays on that computer. Only when all officers have done this can recovery be switched on.
- When recovery is on, compare the fingerprint with an officer by phone. Only then press **I have checked this fingerprint**.

### How to use it

On a server where recovery is on, all commands are on the account row of an officer:

- The first officer runs **Recover a Colleague’s Vault…**, types the email and presses **Start recovery**. A session id and a check-code are copied. They send both to the other officers and **read the check-code aloud**.
- As many officers as the server asks for run **Contribute to a Recovery…** and type only the id. The first officer may be one of them. If the code on the screen is the same, they press **The code matches — contribute my share**. If it is not, they stop.
- When enough officers have contributed, the first officer runs **Finish a Recovery…** in the **same window**, types the session id again and chooses a temporary PIN for the vault. This officer must have accepted a share on this computer.
- They tell the PIN to the person who will open the vault. The vault still belongs to the account of the colleague, so it opens only after a sign-in with that account. Then change the PIN with **Set Sync PIN**.

### What can go wrong

The old PIN, security keys and recovery code of that vault stop working. Every recovery is recorded, and all officers can see it.

If the first window is closed, or **Finish a Recovery…** fails for any reason, that recovery is over. Start a new one.

A vault that did not sync after recovery was switched on cannot be opened in this way.

With recovery on, every vault of the server is sealed to the officers' key at its next sync. The person is told, but not asked.

Your own way out is a recovery code, see *Print a recovery code*. Roles are in *Roles and projects in a company*.

### Messages

- **Corporate recovery is configured but not finished.**
  - Why: The operator named the officers, but the setup was not finished. This version has no command to finish it.
  - What to do: Nothing can be done in this version. Everybody should make a recovery code, see *Print a recovery code*. A **dev** with a sealed vault cannot have one.
- **Only … of … officers have contributed so far.**
  - Why: The recovery was finished too early. The officer who started it is not counted without contributing. A failed finish ends the recovery.
  - What to do: Start a new one with **Recover a Colleague’s Vault…**. This time, wait until enough officers have run **Contribute to a Recovery…**, and only then run **Finish a Recovery…**.
- **The corporate recovery KEY on this server is not the one this machine pinned.**
  - Why: The officers made a new key, or somebody replaced it.
  - What to do: Call an officer and compare the fingerprint. Press **I have checked this fingerprint** only when it is the same.
- **No recovery shares are waiting for you.**
  - Why: No setup was run on this server, you have already accepted your share, or it waited too long.
  - What to do: Open **Corporate Recovery…** to see the state. If it says that recovery is not finished, this version cannot finish it.
- **This window did not start that recovery.**
  - Why: The recovery can be finished only in the window where it began, and only while that window stays open.
  - What to do: Start a new one with **Recover a Colleague’s Vault…**.
- **vault carries no corporate escrow wrap**
  - Why: The vault was not synced after recovery was switched on, or its owner did not accept the key.
  - What to do: It cannot be opened in this way. Ask the person for their PIN or their recovery code.

## See who shared what

### What it is

Shows what happened on a company server: shares and what became of them, roles, projects and assignments.

### Why

You can find out later who gave a password to whom, and whether it was accepted.

### How to set it up

Nothing to set up. A server with recovery officers keeps the log from the start. Other servers keep none.

### How to use it

Right-click your account -> **Event Log…**. The newest rows are at the top.

- **Everything**, **Shares**, **People** and **Projects** show one group of rows.
- **Load more** shows older rows, up to 2000 in one tab.
- The columns are **When**, **What**, **Who**, **About**, **Entry** and **Detail**. The times are in your time zone.

A shared entry can be sent, accepted, declined, withdrawn or expired. An expired share waited too long, and nobody took it.

### What can go wrong

What you see depends on your role. An administrator sees the whole company. Everybody else sees only the rows that name them. Your role is in *Roles and projects in a company*.

The log has the name and the kind of an entry, and never its content. Do not write a secret into the name of an entry.

If the tab says that the server does not keep a log, the server is too old. Ask its operator to update it: see *Update, back up and restore a server*.

How a share is sent and taken back is in *Share entries with colleagues*.

### Messages

- **This server does not keep an event log.**
  - Why: The server is older than this function.
  - What to do: Ask the operator to update it: see *Update, back up and restore a server*.

## Check the state of your server

### What it is

Shows an administrator the version, the size and the last backup of the company server, in the tree and on a page of figures.

### Why

You see that an update is waiting or that a backup failed, and you need no access to the server itself.

### How to set it up

Nothing to set up. Only administrators and recovery officers of a company server have it: see *Roles and projects in a company*.

### How to use it

Open your account in the tree, and then **Server**:

- **Version** shows the version that runs. If a newer one exists, it shows both, for example `1.4.0 → 1.5.0 available`.
- **Vaults** shows how many vaults there are, their size, and how many shares wait to be accepted.
- **Backup** shows the destinations and the last run. Click it to open **Server Backup…**: see *Back up a company server*.

For more figures, right-click the account -> **Server Metrics…**. The page shows:

- **Process**: when the server started and how long it has been running;
- **Requests since start**: all requests, and how many ended with an error;
- **Vault traffic since start**: reads and writes;
- **On disk now**: vaults, waiting shares, and the free space on the disk.

The figures are from the moment when you opened the page. Run the command again for new ones.

### What can go wrong

A warning sign on **Server** has its reason in the tooltip: rest the mouse on the row.

- **unreachable**: the server did not answer. The figures below are the last known ones.
- **refused (403)**: you are not an administrator any more, or the server is older than this function.
- **older than this section**: the server does not have these figures at all.

You cannot update the server from here. Its operator does that: see *Update, back up and restore a server*.

### Messages

- **This server refused to show its metrics.**
  - Why: You are not an administrator any more, or the server is too old to show them to administrators.
  - What to do: Check your role with **My Role and Policy…**. If it is right, ask the operator to update the server.

## Back up a company server

### What it is

Makes one encrypted archive of the data and the settings of the server, every day, and can send it to cloud storage. You need no access to the server itself.

### Why

A dead disk then does not take the passwords of the whole company with it.

### How to set it up

You must be an administrator or a recovery officer, and the operator must set `LOGIN_KEY_KEK` on the server: see *Install your own vault server*.

- Right-click your account -> **Server Backup…**.
- Press **Mint backup key…**. The words of the key are shown **once**. Write them down, and press **I have saved it**. Keep them neither on this computer nor on the server. **Copy to clipboard** is not cleared by itself: copy something else after you use it.
- Set **Hour (UTC)** and **Keep for (days)**, and press **Save**.
- Press **Add destination…**, choose **S3 (or S3-compatible)** or **Azure Blob Storage**, fill in the form, and press **Add destination**. The server tests it by writing a small file and deleting it.

Without a destination, the archives stay on the disk of the server.

### How to use it

The page shows the last run, the newest archive and the result for each destination.

- **Back up now** starts a run.
- **Download newest archive** saves the `.cvbk` file on your computer.
- **Edit** and **Remove** change a destination. Archives that are already there stay there.

To restore, the operator runs `restore-archive.sh` on the server and types the words of the key: see *Update, back up and restore a server*.

This archive is not the `.tar.gz` that the server host writes itself. That one is not encrypted, and it is made without any key.

### What can go wrong

**Without the words, no archive can be opened, by anybody.** The key cannot be changed from this page.

The archive does not hold the TLS certificate of the server.

If `LOGIN_KEY_KEK` is set but there is no key or no backup yet, a message reminds you once a day. If the last run failed, it reminds you once an hour. A run that reached only one of two destinations counts as failed too.

The state is also in the tree: see *Check the state of your server*. Your own vault has its own copies: see *Keep dated copies of a vault*.

### Messages

- **This server cannot seal an archive: no deployment key is configured.**
  - Why: `LOGIN_KEY_KEK` is not set on the server.
  - What to do: The operator makes a value with `openssl rand -base64 32`, writes it into `.env` and starts the server again.
- **A key was minted and nobody confirmed writing its words down**
  - Why: The server made a key, but its words did not reach VS Code, for example because the connection broke. No backup runs until this is solved.
  - What to do: Press **Mint backup key…** again, write the new words down, and press **I have saved it**.
- **The key was minted and its words were discarded.**
  - Why: Nobody has the words, so no archive made with this key can ever be opened.
  - What to do: The operator deletes `org/backup/key.sealed` and `org/backup/key.shown` in the data folder of the server. Then press **Mint backup key…** again.
- **Server backup for … last FAILED: …**
  - Why: The last run did not finish, or a destination refused the archive.
  - What to do: Open **Server Backup…** and read the column **Trouble**. Correct the destination with **Edit**, and press **Back up now**.

## Install your own vault server

### What it is

Runs a Cred Vault Server for your team, on your own machine, with Docker. It keeps the encrypted vaults and delivers shares.

### Why

A server knows who sends a share, lets people in by their work account, and needs no shared disk. It cannot read the vaults.

### How to set it up

You need a machine with Docker, a name such as `vault.example.com`, and the folder `deploy` of the CredsForDevs repository. In that folder:

- Copy `.env.example` to `.env`.
- Set `ALLOWED_DOMAINS` to the email domains that may sign in, for example `example.com`.
- Set a way to sign in: `MS_TENANT` for Microsoft, or `GOOGLE_ENABLED=true` and `GOOGLE_AUDIENCES` for Google. For Microsoft, also register an application and set `MS_AUDIENCES` and `MS_CLIENT_SCOPE`. The steps are in `deploy/README.md`.
- Choose `TLS_MODE`, and set `DOMAIN` or `PUBLIC_IP`.
- For backups made by the server (see *Back up a company server*) and for developer accounts, add `LOGIN_KEY_KEK`. Make the value with `openssl rand -base64 32`, and keep a copy of it.
- Run `docker compose up -d`.

**`TLS_MODE`** has four values:

- `domain`: a public name; the certificate comes by itself. Port 80 must be open to the internet.
- `ip`: a public address without a name. Port 80 must be open here too.
- `custom`: your own certificate, for an internal network. Put `fullchain.pem` and `privkey.pem` into `conf/live/custom/` in the folder `CERT_DIR`.
- `none`: another proxy in front handles HTTPS. Also set `REQUIRE_HTTPS=false`, or the server refuses every request with 403. The security settings for that proxy are in `deploy/README.md`.

**Without Docker:** each server release has programs for Linux and Windows. They speak plain HTTP, so put an HTTPS proxy in front.

### How to use it

Check that it works: `curl https://vault.example.com/api/health` must answer with `"storage":"writable"`.

Then give the address to your colleagues. They choose it in **Set Sync Location…** -> **Vault server URL…**: see *Sync a vault between computers*.

For roles, projects and the event log, name the recovery officers in `.env`: see *Recover the vault of a colleague*.

Updates, copies and restoring are in *Update, back up and restore a server*.

### What can go wrong

A self-signed certificate does not work. Use a real one, or one from a company authority that all computers trust.

`DATA_DIR` must be on a local disk. The server does not start on a network disk.

**Do not lose or change `LOGIN_KEY_KEK`.** Without it, the vaults of developers open only through the recovery officers, and **Server Backup…** cannot use its key and its destinations any more.

One vault can have up to 8 MiB, and one share up to 1 MiB. Attachments count.

### Messages

- **TLS is not ready: no certificate has been issued yet.**
  - Why: The server has no certificate. Port 80 is not open to the internet, or the name does not point to this machine.
  - What to do: Look into `docker compose logs certbot`. Correct the DNS record or the firewall, and run `docker compose restart certbot`. The server takes the new certificate within a minute.
- **The container vault starts again and again.**
  - Why: `ALLOWED_DOMAINS` is empty, no sign-in provider is set, or `DATA_DIR` is on a network disk.
  - What to do: Read the first lines of `docker compose logs vault`: they name the reason. Correct `.env` and run `docker compose up -d`.

## Update, back up and restore a server

### What it is

Keeps your own Cred Vault Server up to date, and brings it back after a failure. All commands run in the folder `deploy` on the server.

### Why

The server holds the vaults of the whole team. Practise a restore before you need one.

### How to set it up

First install the server, see *Install your own vault server*. In `.env`, set `BACKUP_DIR` to another disk or a mounted network folder. `BACKUP_INTERVAL_HOURS` is 24 and `BACKUP_RETAIN_DAYS` is 30 by default.

### How to use it

**Check**

- `docker compose ps`: the container `vault` must be `healthy`.
- `docker compose logs -f vault` shows what it does.

**Update**

- `./update.sh` takes the version that is written in `.env`, and `./update.sh 1.4.0` goes to another one. The vaults are not touched.
- `./update.sh --rollback` goes back one version. Run it again to go back further, up to three steps.

**There are two kinds of backup:**

- **The `.tar.gz` of the host.** The server writes it by itself once a day into `BACKUP_DIR`, if something changed. The vaults in it are encrypted, but the file itself is not. **It also holds the private keys of your TLS certificate**, so let only administrators read that folder. It does not contain `.env`. `./backup.sh` makes one now.
- **The `.cvbk` archive of Server Backup….** An administrator sets it up in VS Code. It is encrypted with a key of its own: see *Back up a company server*.

**Restore a `.tar.gz`**

- `./restore.sh --list` shows the files.
- `./restore.sh` takes the newest one, and `./restore.sh <file>` takes another.

**Restore a `.cvbk`**

- `bash restore-archive.sh <file> --verify-only` checks the file and the key, and changes nothing.
- `bash restore-archive.sh <file>` restores it. It asks for the words of the backup key.
- **Then look for `.env.snapshot.restored` beside `.env`.** It holds the settings and secrets of the old server. An older script leaves them in `DATA_DIR` as `config-snapshot.env`, where everybody who can read the folder can read them. On a new machine, take the value of `Vault__LoginKey__Kek` from it and write it into `.env` under the name `LOGIN_KEY_KEK`. Run `docker compose up -d` and check that the vaults of developer accounts open. If the script put the old data back because the server did not start, write the key first and run the script again with the same archive. Delete the file only when the vaults open.

### What can go wrong

Keep `.env` in a safe place of its own. Without `LOGIN_KEY_KEK` from it, the vaults of developers do not open after a restore.

If an update does not become healthy, the script stops with an error and prints the command to go back.

Both restore scripts put the present data aside in a folder with `.before-restore-<time>` in its name. Delete it yourself when all is well. `./restore.sh` also writes the certificates of the backup over the present ones.

With `TLS_MODE=ip`, a certificate lives for about six days. If its renewal stops, nobody can connect within a week. Look into `docker compose logs certbot`.

An administrator sees the version and the last backup also in VS Code: see *Check the state of your server*.

### Messages

- **is not a readable archive; nothing was changed**
  - Why: The file is damaged or is not a `.tar.gz` of the host. A `.cvbk` file needs the other script.
  - What to do: Choose another file from `./restore.sh --list`, or use `bash restore-archive.sh` for a `.cvbk` file.
- **no .env here — run this from the deploy/ directory.**
  - Why: The script was started in another folder, or `.env` does not exist there.
  - What to do: Go to the folder `deploy` and start the script again.
