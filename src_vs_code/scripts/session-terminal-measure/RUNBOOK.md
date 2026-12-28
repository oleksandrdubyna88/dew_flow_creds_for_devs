# RUNBOOK: measure how a terminal behaves when ssh is its own process

For the owner. About 25 minutes in total. This is step S0 of
named SSH sessions ([issue #486](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/486)).

The tool opens a few terminals in VS Code. Each terminal runs `ssh` (or `node`) directly, with no shell.
The tool records how each terminal ends. It writes a results draft. You answer a few short questions.

The tool uses NO secret and NO creds key.
It does not start the creds extension, the vault, or the creds MCP.
ssh runs with `BatchMode=yes`. It never asks for a password.

## What is in this folder

| File | What it is |
|---|---|
| `start.cjs` | The one command. It makes a run folder, opens VS Code, and waits for the draft. |
| `measure.cjs`, `driver.cjs` | The cases and the measures. |
| `ext\extension.cjs` | The small extension that VS Code loads for one run. |
| `args-check.cjs` | A script that writes the words it received. Case M3 uses it. |
| `*.d.cts` | Type files for the unit tests. You can ignore them. |

No file here is part of the CredsForDevs extension. The extension package does not contain this folder.

## What the tool measures

| Row | Question | Run |
|---|---|---|
| M2 | Does the tab close when ssh ends? What are `exitStatus.code` and `reason`? What do you see for exit 255? | Run 1 |
| M3 | Does Windows pass `shellArgs` correctly? Test: a path with a space, a quote, a backslash, and a remote command as one word. | Run 1 |
| M4 | In a Remote-WSL window: does `shellPath: 'ssh'` work? Does `/mnt/c/Windows/System32/OpenSSH/ssh.exe` work? | Run 2 |
| M5 | Does a variable of the extension reach a new terminal? Does VS Code mark the old terminals? What do restored terminals show? | Run 1 and Run 2 |

## Before you start

1. VS Code must be installed on Windows.
2. Node.js must be at this path:
   `$env:APPDATA\fnm\node-versions\v26.14.0\installation\node.exe`
3. The folder must be at `C:\Users\<you>\creds-session-measure`.
   In WSL the same folder is `/mnt/c/Users/<you>/creds-session-measure`.
4. Optional: pick one ssh target of your own. Use a target that needs no password and no key from the vault.
   Your own ssh-agent or your own key in `~/.ssh` is fine.
   The target adds the rows "exit 0" and "exit 1". Without a target, those rows say "needs a host".
   Test the target first in PowerShell:
   ```powershell
   ssh -o BatchMode=yes -o ConnectTimeout=5 YOUR-TARGET "exit 0"; $LASTEXITCODE
   ```
   The last line must be `0`. If it is not `0`, use no target.

## Run 1: a Windows window (about 10 minutes)

1. Open PowerShell.
2. Set the node path and go to the folder:
   ```powershell
   $node = "$env:APPDATA\fnm\node-versions\v26.14.0\installation\node.exe"
   cd C:\Users\<you>\creds-session-measure
   ```
3. Start the tool. Add `--target` only if you have a good target:
   ```powershell
   & $node start.cjs --target YOUR-TARGET
   ```
   Without a target:
   ```powershell
   & $node start.cjs
   ```
4. One new VS Code window opens. Do not close the PowerShell window.
5. Wait 5 seconds. Terminals open and close by themselves. Watch the tab strip of the terminal panel.
6. A question appears at the top of the window after the first row (exit 255).
   Choose the answer that matches what you saw. The choices are fixed. Do not type anything.
7. Near the end, a terminal "creds-measure new" opens. The tool reads one line from it.
   If a question asks you to type a command in that terminal, type it. Then answer.
8. A question asks about the terminal "creds-measure old". Look at its tab.
   Does it show a mark that its environment changed? You can hover the tab. Answer Yes or No.
9. PowerShell prints `Finished. Draft: <path>`. The run is over.

### Restored terminals (one more minute)

1. In the same VS Code window, press `F1`. Type `Developer: Reload Window`. Press Enter.
2. Wait 5 seconds. Look at the terminals "creds-measure old" and "creds-measure new". Did they come back? Is there a mark?
3. Press `F1`. Type `creds session measure: record the restored terminals`. Press Enter.
4. Choose the answer that matches what you saw.

## Run 2: a Remote-WSL window (about 10 minutes)

This run starts from Windows, in PowerShell. The tool then runs on the Windows side. CredsForDevs runs on the same side.

1. Find the name of your distribution:
   ```powershell
   wsl -l -q
   ```
2. Start the tool. Replace `Ubuntu` with your name:
   ```powershell
   & $node start.cjs --remote-wsl Ubuntu
   ```
   With a target, add `--target YOUR-TARGET`. The target must also work inside WSL.
3. A Remote-WSL window opens. Do steps 5 to 9 of Run 1. Do the "Restored terminals" part too.
4. Watch for this in the first question: the tab may stay open, or show a message. Choose what you saw.
5. When the run is over, open `results-wsl-ui.md`. In the table "The host", the row "extension host platform" must start with `win32`.
   If it starts with `linux`, the tool ran on the WSL side. Tell the lead. The other rows are still valid for that side.

### Optional, only if Run 2 fails to start

Use this route from a WSL shell. The tool then runs inside WSL (the other side). The draft says so.

```bash
cd /mnt/c/Users/<you>/creds-session-measure
node start.cjs
```

Node.js and the `code` command must work inside WSL. The draft is `results-wsl-inside.md`.

## What to send

Send these files from the run folders under `out\`:

- `results-windows.md` (Run 1)
- `results-wsl-ui.md` (Run 2)
- `results-wsl-inside.md` (only if you used the optional route)

The PowerShell window prints each path. The files hold:

- case names, exit codes, times, and the words you chose;
- the version of VS Code and the type of the system;
- your target name, if you gave one.

The files hold no user name and no host name. Your home folder is written as `~`.
They hold no secret and no text that a terminal showed. Read each file once before you send it.

## After the run

1. Close the VS Code windows that the tool opened.
2. You can delete the folder `out` inside `creds-session-measure`. It holds only the run folders.
3. The tool changed nothing else on the computer. It did not install an extension.

## If something goes wrong

| What you see | What to do |
|---|---|
| `No Code.exe found` | Add `--code "C:\Users\<you>\AppData\Local\Programs\Microsoft VS Code\Code.exe"`. |
| `Unknown or incomplete argument` | Check the spelling of the option. Run `& $node start.cjs --help`. |
| `no ssh program` in the draft | Add `--ssh "C:\Windows\System32\OpenSSH\ssh.exe"`. |
| The window opens and nothing happens | Press `F1`. Run `creds session measure: run the measures`. |
| You close the window early | The draft keeps every finished row. Start the tool again for a new run. |
| A row says `createTerminal threw` | Keep the row. It is a result. |
