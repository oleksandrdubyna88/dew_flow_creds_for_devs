# PLAN — an agent sends a file of up to 2 MiB to an SSH host, and gets back its path and hash

> Status: **not started, 2026-12-05.** A stub: it records the need, what was measured, what the code says and the
> cost, so the work is not lost. Scope: a new use action of the broker and a new MCP tool (`src_vs_code/src`,
> `src_mcp/src`, `contract/`), with their consent text, tests and help. Found beside
> [PLAN_open_terminal_attaches_a_session.md](PLAN_open_terminal_attaches_a_session.md) (its story O1 and Q9), which
> goes first. It needs the owner's yes before a full plan is written.

## 1. Symptom

The coai extension will let a person paste an image for an agent that works on a remote host. A real screenshot is
100 KB to 2 MB. The only road to a host today is `creds_exec`, with the bytes as base64 text inside the command.
Measured by the coai spike on 2026-12-05 (reported by the lead): a PNG of 1,968 bytes arrived with an equal hash; a
PNG of 47,832 bytes failed at once with "An error occurred invoking 'creds_exec'."

## 2. What the code says (read, not reproduced)

It is not a limit of the command line. There are two caps:

1. `MAX_REMOTE_COMMAND_CHARS = 8000` (`src_vs_code/src/sshExecCommand.ts:89-100`). 1,968 bytes is 2,624 base64
   characters and passes. About 5.9 KB of bytes is the real ceiling, and the refusal is a clear sentence.
2. `MAX_REQUEST_BODY_BYTES = 64 KiB` (`src_vs_code/src/brokerProtocol.ts:16`; `contract/broker-v1.json`,
   `limits.maxRequestBodyBytes`). 47,832 bytes is 63,776 base64 characters, and the JSON body goes over the cap.
   `readBody` then destroys the request (`brokerRequests.ts:306-316`), so the 413 of `credsAgentServer.ts:488-493`
   probably never arrives. `BrokerClient.PostAliasAsync` (`src_broker_client/src/BrokerClient.cs:170`) catches no
   transport error (only the health probe does, `:142`), so the MCP SDK reports its own general error.

The first task of a full plan reproduces both, with the sizes.

## 3. Why the existing road cannot grow

- A model cannot write 2.8 MB of base64 as a tool argument. So the bytes cannot come through the model.
- The 64 KiB cap is one number for every route, and the command is shown whole in the consent dialog and copied into
  the journal.

## 4. Sketch

An upload verb with a fixed remote script, not a stdin channel for `creds_exec`: nothing that the agent writes runs on
the host. The agent names a local file; the window reads it (a regular file, at most 2 MiB), shows the person the
path, the size, the sha256 and the host, and sends the bytes over ssh's stdin (`-T`) to a script that writes a
mode-600 temporary file. The answer is `{ path, sha256, bytes }`.

## 5. What it costs

- A new use action and route: `brokerProtocol.ts`, `contract/broker-v1.json`, the embedded `BrokerContract`.
- A new MCP tool, `contract/mcp-tools-v1.json`, the help in five languages, the README's claims.
- A written decision in the Remote Bridge's table (`bridgeAllowList.ts`; the default is deny).
- A consent text and a journal line that hold the hash and never the bytes.
- The ssh spawn with stdin, an exec slot, a timeout, and a host with no `mktemp` or no `sha256sum`.
- **A growth surface on the host:** the temporary files. The plan must say how large, who deletes them, and what
  happens after an interrupted upload (`common/planning-docs.md`).
- **A new power for an agent:** a local file goes to a host that only the vault's key reaches. It needs its own
  switch, or a dialog every time, and its own security review.
- Tests on both sides and a scenario with a real `sshd`.

In size it is about equal to the whole of the session-terminal plan.

## 6. Open questions

1. A local path that the window reads, or bytes from a client that is not a model?
2. Its own switch on the entry, or always a dialog?
3. Who deletes the files on the host, and when?
4. The cap: 2 MiB, or another number?
