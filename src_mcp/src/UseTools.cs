using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// Level 2: asking a window to USE a credential, without ever receiving it.
/// </summary>
/// <remarks>
/// <para>Every one of these posts to <c>/v1/mcp/use/&lt;action&gt;</c> and comes back with what
/// the action produced — a command's output, a query's rows, "opened". <b>None of them can
/// return a secret</b>, because no response shape in the protocol has a field one could travel
/// in; the window holds the password, uses it, and answers with the result.</para>
/// <para>Two gates stand in front of each, and they are not the same gate. The entry's
/// <b>Usable by agents</b> switch says an agent may ask at all — off by default, and off for
/// every entry that existed before the feature. The consent modal in the window says whether
/// this particular call happens, showing the person the real entry and the real command — and
/// how often it appears is the entry's own consent setting (#95): every time, once every 12
/// hours, or never. Turning the switch on does not pre-authorise anything, and a never-ask entry
/// is still bounded by the switches and recorded in the journal.</para>
/// <para>The tool descriptions say both of those out loud. A model that does not know a human
/// will be asked writes a different, worse plan — one that batches twenty calls, or apologises
/// in advance for something that is going to work.</para>
/// </remarks>
internal static class UseTools
{
    /// <summary>One tool: what it is called, what it posts to, and what to tell the model.</summary>
    /// <remarks>
    /// <c>Route</c> is set only for the one tool that does not live under the use prefix.
    /// Deleting is not a use of a credential, so it has a route of its own.
    /// </remarks>
    internal sealed record UseTool(string Name, string Action, string Title, string Description, bool OwnRoute = false);

    /// <summary>The routes that are not under the use prefix, by action.</summary>
    private static string RouteFor(BrokerContract contract, UseTool tool) =>
        tool.Action switch
        {
            "delete" => contract.DeleteRoute(),
            "create" => contract.CreateRoute(),
            _ => contract.McpUseRoute(tool.Action),
        };

    /// <summary>
    /// The catalog, as data.
    /// </summary>
    /// <remarks>
    /// The actions are the broker's own vocabulary, the same words the CLI's verbs map onto. A
    /// name invented here would be a second vocabulary to keep in step with the first.
    /// </remarks>
    internal static readonly UseTool[] All =
    [
        new(
            "creds_exec",
            "exec",
            "Run a command on a host",
            """
            Run a shell command on an SSH host from the person's vault. Give the entry's `id` from
            creds_list and the `command` to run; you get its stdout, stderr and exit code back.

            You never receive the key or the password — the window connects with it. When a dialog
            is due the person is shown the entry and the exact command and must approve it; how
            often that happens is this entry's consent setting — every time, once every 12 hours,
            or never. Assume a few seconds of waiting whenever one is due, and do not batch: on the
            default setting twenty calls is twenty prompts.
            """),
        new(
            "creds_query",
            "query",
            "Run a query on a database",
            """
            Run a SQL query against a database entry from the person's vault. Give the entry's
            `id` from creds_list and the `query`; you get the result back as text.

            The password never reaches you or the command line — it goes to the client through its
            environment. When this entry's consent setting asks, the person approves the query and
            sees it in full before doing so — so write queries you would be comfortable showing them.
            """),
        new(
            "creds_run",
            "run",
            "Run a saved command or script",
            """
            Run what a `terminal` or `script` entry already holds — the command the person saved,
            not one you supply. Give the entry's `id` from creds_list.

            Use this when creds_list showed you an entry of kind `terminal` or `script`: its own
            `command` field tells you what it will do. In that text
            "(a creds reference that is not open to agents)" stands in the place of a creds://
            reference that is not open to you, or that is missing, broken or ambiguous.
            The person approves the run when this
            entry’s consent setting asks for one.
            """),
        new(
            "creds_open_terminal",
            "terminal",
            "Open a terminal for the person",
            """
            Open an interactive terminal on an SSH host, in the person's editor, connected with
            the stored credential. Give the entry's `id` from creds_list.

            This is for THEM, not for you: you cannot read what happens in it or type into it. Use it
            when the next step needs a human at a prompt — and the person approves the opening whenever
            this entry's consent setting asks for one.

            `session` (optional) names a tmux session on the host: 1 to 64 letters, digits, "_" or "-",
            and it cannot begin with "-". The terminal then runs `tmux new-session -A -s <session>`: it attaches the session, and
            creates it when it is not there. With `sessionMode: "attach-only"` it only attaches, and the
            terminal ends at once when the host has no such session. With `session`, ssh is the
            terminal's own process: the tab closes when ssh ends, and a call after that opens a new one.
            While a tab for the same entry and session is open, and the entry's host, login and port are still the ones it was opened with,
            a call shows that tab and opens nothing; after one of them is edited, a new tab opens and the old one stays.

            `start` (optional) says what a NEW session runs. It is accepted only with `session`, and
            never with `sessionMode: "attach-only"`: a reconnect starts nothing. It is an object:
            `program` is "claude" (the only program, required). The rest are optional: `resume` is the id of a Claude Code
            conversation to resume (8-4-4-4-12 hexadecimal digits); `sessionId` is the id a new conversation gets
            (`--session-id`), not together with `resume`; `resumeIfSaved: true`, with `sessionId`, resumes that conversation
            when it was saved and otherwise starts a new one with that id; `greet: true`, with `sessionId`, gives only a NEW
            conversation the fixed first message `Hello` (the last word of the `--session-id` command), so Claude Code saves it
            once it has read that message and a later `resume` finds it (the echo confirms the launch, not the message);
            `stayOpen: true`, with `resume` only, is for a conversation that must be continued and never replaced: when Claude Code
            does not end normally (it did not find the conversation, or it failed), the terminal says so, a shell stays
            open in the same folder, and no new conversation is started (while that shell runs, a later call with the same `session`
            shows it; to try again, end the session first); `name` (the alphabet of `session`) is the name
            Claude Code shows for it (`--name`), with or without `resume`; `folder` is an absolute path on the host of at
            most 1024 letters, digits, spaces and the characters / . _ - + @. The terminal then runs
            `tmux new-session -A -s <session> [-c <folder>] --` followed by `claude` with those options, started through
            the account's login shell so that `~/.profile` sets PATH. So a new session starts Claude Code, and
            an existing session is only attached: `start` does nothing then, and an echoed `sessionId` or `name` is not
            proof that Claude got it. When Claude Code is not installed on the host, the new session ends at once and the
            tab closes, except with `stayOpen`, which leaves a shell open.
            The answer echoes `start` as the window understood it. A window older than `start` opens the session without
            Claude Code; a window older than `name`, `sessionId` and `resumeIfSaved` opens nothing; the call says so. A
            window older than `greet` is asked once more without it (it refused before any dialog): its echo of `start` then
            has no `greet`, and the answer adds `greetSkipped`, a sentence saying Claude Code got no first message (a new, empty
            conversation is then saved only once the person types in it; a resumed one needs nothing). In the same way a window
            older than `stayOpen` is asked once more without it: it still only resumes, and the answer adds `stayOpenSkipped`,
            a sentence saying that the tab then closes when Claude Code cannot open the conversation.
            The person's approval shows what will start. To end a session, use creds_end_session.

            `keepFocus: true` (optional, with or without `session`) opens the terminal and leaves the keyboard focus where it is: use it
            when nobody is waiting for the tab, for example when you attach sessions again. No tab is brought to the front: a new
            one opens in the background of the terminal panel, a reused one stays where it is. A call without `session` for an entry with a
            password replaces that entry's earlier tab, as always, even when the person types in it. The answer then has `keepFocus: true`. A window
            older than the field opens the terminal and gives it the focus; the answer then has no `keepFocus` and adds `keepFocusSkipped`, a
            sentence that says so. The person's approval, when the entry asks for one, is a dialog and still takes the focus.

            The answer says `opened`, and with `session` also `reused`, `terminal` (the last part of the
            tab's title) and `window` (the process id and remote kind of the VS Code window that opened it). That window
            is one where CredsForDevs runs and holds the entry. It can be another window than yours, and
            it is never a window in Restricted Mode. Tell the person which window it is.

            `opened` means the editor created the terminal. It does not mean that ssh started, that ssh connected or that tmux attached.
            A launch failure shows in that terminal; a later failure closes the tab with ssh's exit code.
            """),
        new(
            "creds_end_session",
            "endSession",
            "End a tmux session on a host",
            """
            End one tmux session on an SSH host: every program running in it stops, and unsaved work in them is lost. Give the
            entry's `id` from creds_list and the `session` name (1 to 64 letters, digits, "_" or "-", not beginning with "-").
            The window runs `tmux kill-session` for exactly that name over ssh. No terminal opens, and a tab attached to the
            session closes. Use it for a session you or the person no longer need. The person approves it when this entry's
            consent setting asks, and the dialog names the session.

            The answer is `session`, `outcome`, `exitCode` (null when the command did not run or did not end) and, except for
            "ended", a `reason`. `outcome` is "ended";
            "not_there" (no session of that name, or no tmux server); "declined" (the person said no, or nobody answered);
            "unreachable" (ssh could not connect, or there was no answer in time, and then the session may or may not have
            ended); or "failed" (tmux is not on the host, or could not end it: the session may still be running). A switch
            that is off, or an entry that is not served, is an error instead.
            """),
        new(
            "creds_put_image",
            "putImage",
            "Store an image on a host",
            """
            Store one image on an SSH host as a file, so that a program in a tmux session there can read it. Give the entry's `id`
            from creds_list, the `session` name (1 to 64 letters, digits, "_" or "-", not beginning with "-"), the `destination`
            ("user@host" from the `user` and `host` of creds_list, or the host alone when the entry has no user) and the `port` you believe it connects to, the `format` (png, jpg, gif or webp) and the `data`:
            the plain base64 of the image, at most 3 MiB before the encoding.

            Nothing is sent when the entry connects to another server than `destination` and `port`, when it goes through a jump
            host, or when the bytes are not an image of that format. You cannot choose the path or run anything: the file gets a
            random name in `~/.coai-images` of the entry's user, readable by that user only, and images there that are a day old
            are deleted. The session is not looked up on the host.

            The answer is `stored`, `session`, `destination`, `port`, `path` (the file on the host) and `bytes`. The person approves
            it when this entry's consent setting asks. In the dialog they can also allow later images for the same session
            name for up to 12 hours, and those calls ask nobody. When an answer says that it is not known whether the image was
            stored, do not send it again without asking.
            """),
        new(
            "creds_vpn_up",
            "up",
            "Bring a VPN up",
            """
            Bring up a VPN connection from the person's vault. Give the entry's `id` from
            creds_list.

            Reach for this when an entry's `dependsOn` names a VPN and the host it fronts is not
            answering: that dependency is the person saying "this needs that first". A dependency
            that is not open to you is not named: `dependsOn` then ends with
            "(a dependency that is not open to agents)", and you cannot bring that one up — tell the
            person which entry needs it. You get back
            whether it came up, never the configuration. The person approves it whenever this
            entry's consent setting asks — every time, once every 12 hours, or never.
            """),
        new(
            "creds_vpn_down",
            "down",
            "Take a VPN down",
            """
            Take down a VPN connection you or the person brought up. Give the entry's `id` from
            creds_list. Courtesy after a task that needed one; the person approves it when this
            entry’s consent setting asks.
            """),
        new(
            "creds_rotate",
            "rotate",
            "Replace a secret, without ever seeing it",
            """
            Change a credential on the far side AND in the vault, in one step, without the new
            secret ever reaching you. Give the entry's `id` from creds_list and a `statement`
            containing the literal text {{creds:new}} where the new secret goes:

              ALTER USER app IDENTIFIED BY '{{creds:new}}'

            The window generates the value, substitutes it, runs the statement, snapshots the old
            value into that entry's history, and stores the new one. You get back that it worked
            and whatever the statement printed — with the new secret masked out of it. You never
            see either value, old or new.

            Only a statement that SUCCEEDS updates the vault, so a refusal on the far side leaves
            everything as it was. If the person protected the entry with a PIN while the statement
            ran, the answer says `stored: "quarantined"`: the far side changed, and the new value is
            kept on the person's machine, outside the entry, until they next enter its PIN — then it
            is stored. Do not retry the rotation; the old value no longer works.

            Needs the entry's "Agents may replace the secret" switch, which is a rung above using it,
            and when a dialog is due the person approves the statement — they see it with
            {{creds:new}} still in it, which is what makes it safe to show them.

            `secretKind` picks what gets made: "password" (the default) or "passphrase". Key pairs
            and certificates are not made here — ask for one and you get a refusal saying why,
            which you can pass on rather than guess at.

            You can also say WHAT the value should look like, which matters when the far side caps
            the length or forbids symbols: `length` (8-128), `lower`, `upper`, `digits`, `symbols`,
            `avoidAmbiguous` for a password; `words` (3-24) and `separator` (one of - _ . a space,
            or empty) for a passphrase. Anything you leave out stays as it normally would. Asking
            for a password with every character set off is refused rather than drawn, and the
            person sees what you asked for in the prompt.
            """),
        new(
            "creds_delete",
            "delete",
            "Move an entry to the Trash",
            """
            Move an entry from the person's vault to the Trash. Give the entry's `id` from
            creds_list.

            It goes to the Trash and nowhere else — you cannot delete permanently, and there is no
            argument that would let you. Restoring is dragging it back out, so this is reversible
            until the Trash empties on the timer they chose.

            Needs the entry's delete switch, which may be set to only what an agent created
            itself; on that setting this refuses for anything the person made. They approve each
            deletion, and the prompt says the Trash rather than the word "delete".
            """,
            OwnRoute: true),
        new(
            "creds_create",
            "create",
            "Store an entry you just made",
            CreateDescriptionFor(BrokerContract.Current.CreatableKinds()),
            OwnRoute: true),
        new(
            "creds_export_env",
            "exportEnv",
            "Put a credential into the person's terminals",
            """
            Make an entry's secret available to NEW terminals the person opens, as the environment
            variable they configured for it. Give the entry's `id` from creds_list.

            You are told the variable NAMES that were written and never their values — that is the
            whole point of the verb: the person's own shell gets the secret, you get the names to
            refer to. Existing terminals are unaffected, and the person approves the write when this
            entry's consent setting asks for one.
            """),
    ];

    /// <summary>
    /// The create tool's description, with the kinds named from the contract rather than typed here.
    /// </summary>
    /// <remarks>
    /// <para>The list was a literal and had drifted from the window's (plan §2.4) — the same way the
    /// folder tool's had, each kept in step by nobody. It now comes from the embedded contract, which
    /// the window generates from its own table, and <c>KindCatalogTests</c> asserts the words here are
    /// exactly that list. Payment is absent because the owner decided an agent does not store a card
    /// (D-A), and the sentence says so rather than leaving the model to guess at an omission.</para>
    /// </remarks>
    internal static string CreateDescriptionFor(IReadOnlyList<string> kinds) =>
        $$"""
        Save an entry into the person's vault — a credential for something you just provisioned, or
        a command or script they asked you to keep. Give a `name`, a `kind` ({{string.Join(", ", kinds)}})
        and the kind's own `fields`; a `payment` entry cannot be created by an agent.

        Look at the target folder's `holds` and `fields` first (creds_folders) and send only those: a
        typed folder decides the kind, and anything the kind does not take is refused with a sentence
        naming what it does — nothing is created. If you are not told exactly what to create, call
        creds_kinds and creds_kind_help; the help carries a complete example body. `fields` is a JSON
        object: a string field is a string, `port` an integer, an enum field one of its words, and
        `args` / `vars` an array of { value, note?, enabled? } rows (`vars` rows also carry `name`).
        `host`, `user` and `port` may still be sent at the top level where the kind has them.

        You do NOT choose where it goes. It lands in a folder the person opened for this, and if
        they opened more than one you name which in `folder` — creds_list shows the folders entries
        live in. If none is open, this refuses and says which switch to turn on.

        PREFER `secretKind` over `secret`. Naming a kind — "password" or "passphrase" — has the
        window make the value, so it never enters your context; that is how every other call in
        this server works. Send `secret` only when you already hold the value because you
        provisioned the thing yourself — a connection string, a config body, a VPN configuration or
        a private key can only arrive this way. When you do, the person's journal records that the
        secret came from you, which is the honest cost of that path. The secret never goes inside
        `fields`.

        You can shape what gets made instead of taking the default 32 characters of everything:
        `length` (8-128), `lower`, `upper`, `digits`, `symbols`, `avoidAmbiguous` for a password;
        `words` (3-24) and `separator` for a passphrase. Use them when the system you are
        provisioning has rules — a length cap or no symbols is exactly the case where an agent would
        otherwise generate the value itself and put it in its context. Anything omitted stays as it
        normally would.

        The entry is marked as agent-created, which is what the narrow delete permission keys on.
        They approve the creation, and for a command or a script they see the whole of it first.
        """;

    /// <summary>
    /// Perform one action and answer with whatever the window said.
    /// </summary>
    /// <remarks>
    /// <para>The body is built here rather than taken from the model: `entry` is the id, and the
    /// one extra field an action needs (a command, a query) is added under the name the broker
    /// expects. A model handing over a whole JSON body would be a model choosing which fields
    /// this program sends.</para>
    /// <para>Failures come back as an object with a sentence in it, never as a thrown exception.
    /// An MCP client shows a tool error to the model, and the model has to act on it: "no window
    /// answered" and "that entry is not open to you" are both fixable in seconds when the answer
    /// says so.</para>
    /// </remarks>
    internal static async Task<string> InvokeAsync(
        BrokerContract contract,
        UseTool tool,
        CallerRecord caller,
        string entryId,
        string? extraName,
        string? extraValue,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(entryId))
        {
            return NoEntry();
        }

        var route = RouteFor(contract, tool);
        var reply = await Windows.PostAsync(contract, route, Body(contract, caller, entryId, extraName, extraValue), ct);
        if (reply is null)
        {
            return NoWindowFailure();
        }

        return reply.Status == 200 ? reply.Body : Refused(reply);
    }

    /// <summary>
    /// The window to ask first: the window that asked, for a call with a session, and nobody for any other call, so every other
    /// call and every other tool keeps the order of today (PLAN_open_terminal_attaches_a_session.md section 5).
    /// </summary>
    internal static int? WindowFor(string? session, int? window) => session is null ? null : window;

    /// <summary>Nobody answered for that entry: no window at all, or none that holds it.</summary>
    internal static string NoWindowFailure() =>
        Failure(
            "No CredsForDevs window answered for that entry.",
            Windows.NoWindowHint(Windows.Announced() == 0
                ? "Open the folder in VS Code with the CredsForDevs extension and unlock the vault."
                : "The entry id may be stale — call creds_list again. Ids do not survive the entry being deleted and re-created."));

    /// <summary>
    /// Opening a terminal, with or without a tmux session (PLAN_open_terminal_attaches_a_session.md, S5).
    /// </summary>
    /// <remarks>
    /// <para>A call with no <paramref name="session"/> and no <paramref name="sessionMode"/> is exactly
    /// <see cref="InvokeAsync"/>: the same body, the same route, the same answer, byte for byte. A call with
    /// either is checked here by <see cref="SessionRule"/> before anything is posted, so a bad name never leaves
    /// this binary; the window checks it again.</para>
    /// <para>A window older than the argument ignores it and opens a plain shell, and answers 200 as before. The
    /// new window echoes <c>session</c>, so a 200 with no echo is turned into a failure sentence rather than
    /// an agent being told that a tmux session is open (D5).</para>
    /// </remarks>
    internal static async Task<string> TerminalAsync(
        BrokerContract contract,
        UseTool tool,
        CallerRecord caller,
        string entryId,
        string? session,
        string? sessionMode,
        CancellationToken ct = default,
        int? window = null,
        JsonNode? start = null,
        bool keepFocus = false)
    {
        if (string.IsNullOrWhiteSpace(entryId))
        {
            return NoEntry();
        }

        if (SessionRule.Refusal(session, sessionMode, start) is { } refusal)
        {
            return Failure(refusal, HintFor("invalid_request"));
        }

        var reply = await Windows.PostAsync(contract, RouteFor(contract, tool), TerminalBody(contract, caller, entryId, session, sessionMode, start, keepFocus), ct, WindowFor(session, window));
        if (StartForOlderWindow(reply, start) is not { } older)
        {
            return reply is null ? NoWindowFailure() : KeepFocus.Said(TerminalAnswer(reply, session, start), keepFocus);
        }

        // An older window refused `greet` or `stayOpen` before any dialog: ask it once more without the flag; its echo then has none.
        reply = await Windows.PostAsync(contract, RouteFor(contract, tool), TerminalBody(contract, caller, entryId, session, sessionMode, older.Start, keepFocus), ct, WindowFor(session, window));
        return reply is null ? NoWindowFailure() : KeepFocus.Said(older.Say(TerminalAnswer(reply, session, older.Start)), keepFocus);
    }

    /// <summary>
    /// The <c>start</c> to post once more, or null: only for the 400 <c>invalid_request</c> whose message is the shape sentence of a released
    /// window that does not know a flag this call sent (it refuses it in <c>validate</c>, before any dialog), and then the same start without
    /// that flag. Any other refusal, status or code is answered as it came.
    /// </summary>
    internal static StartWithoutFlag? StartForOlderWindow(BrokerReply? reply, JsonNode? start) =>
        reply is { Status: 400 } && ErrorOf(reply) is { Code: "invalid_request" } error ? SessionRule.WithoutUnknownFlag(error.Message, start) : null;

    /// <summary>
    /// The refusal of an end call that also carries an argument of an opening call, by the names the client sent: the SDK drops an argument a
    /// tool does not declare, so without this a call that meant to start something would end the session.
    /// </summary>
    internal static string? EndSessionExtraRefusal(IEnumerable<string>? arguments) =>
        arguments?.Any(name => name is "start" or "sessionMode") is true ? SessionRule.EndTakesNoStart : null;

    /// <summary>
    /// <c>creds_end_session</c>: the body is the entry and the session, the answer is the window's outcome, and a consent that was not
    /// given is the outcome <c>declined</c>. No terminal opens; the caller's own window is asked first, as for a session.
    /// </summary>
    internal static async Task<string> EndSessionAsync(
        BrokerContract contract,
        UseTool tool,
        CallerRecord caller,
        string entryId,
        string? session,
        int? window = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(entryId))
        {
            return NoEntry();
        }

        if (session is null || !SessionRule.IsName(session))
        {
            return Failure(SessionRule.BadName, HintFor("invalid_request"));
        }

        var reply = await Windows.PostAsync(contract, RouteFor(contract, tool), EndSessionBody(contract, caller, entryId, session), ct, window);
        return reply is null ? NoWindowFailure() : EndSessionAnswer(reply, session);
    }

    /// <summary>The body of an end call: the entry, the session, the caller. Its own method so the set of keys is a unit test.</summary>
    internal static string EndSessionBody(BrokerContract contract, CallerRecord caller, string entryId, string session) =>
        Bodies.Compose([new KeyValuePair<string, string>(EntryKey, entryId), new KeyValuePair<string, string>("session", session)], caller, contract);

    /// <summary>
    /// The window's outcome as it came; a consent that was not given as the outcome <c>declined</c>; any other refusal as the error it is,
    /// with the word that the window may be older when the refusal is one an older window gives an action it does not know.
    /// </summary>
    internal static string EndSessionAnswer(BrokerReply reply, string session)
    {
        if (reply.Status == 200)
        {
            return SessionRule.Echoes(reply.Body, session)
                ? reply.Body
                : Failure("The window did not say what became of the session; it may or may not have ended.", HintFor(null));
        }

        var error = ErrorOf(reply);
        return IsNotAllowed(error) ? Declined(session, error?.Message) : EndRefused(reply, error);
    }

    /// <summary>The person said no, or nobody answered: the two refusals that are about consent and not about the entry.</summary>
    private static bool IsNotAllowed(BrokerErrorDetail? error) =>
        error is { Code: "consent_timeout" } or { Code: "denied", Message: SessionRule.GrantNotAllowed };

    private static string Declined(string session, string? reason) =>
        new JsonObject { ["session"] = session, ["outcome"] = "declined", ["exitCode"] = null, ["reason"] = reason }.ToJsonString();

    private static string EndRefused(BrokerReply reply, BrokerErrorDetail? error) =>
        error?.Code is "denied" or "not_supported"
            ? Failure(error.Message ?? "The window refused the call.", $"{HintFor(error.Code)} {MayBeOlder}")
            : Refused(reply);

    private const string MayBeOlder =
        "If the entry is already open for use, that window's CredsForDevs may be older than creds_end_session: ask the person to update the extension.";

    /// <summary>
    /// The answer to a terminal call: a refusal in the window's words, an old window's plain shell named as one, a window that knows
    /// <c>session</c> and not <c>start</c> named as one, or the window's own body.
    /// </summary>
    internal static string TerminalAnswer(BrokerReply reply, string? session, JsonNode? start = null)
    {
        if (reply.Status != 200)
        {
            return SessionRule.IsOlderThanTheFields(ErrorOf(reply)?.Message, start)
                ? Failure(SessionRule.OldWindowFieldsError, SessionRule.OldWindowFieldsHint)
                : Refused(reply);
        }

        if (session is not null && !SessionRule.Echoes(reply.Body, session))
        {
            return Failure(SessionRule.OldWindowError, SessionRule.OldWindowHint);
        }

        return SessionRule.Normalised(start) is { } sent && !SessionRule.EchoesStart(reply.Body, sent)
            ? Failure(SessionRule.OldWindowStartError, SessionRule.OldWindowHint)
            : reply.Body;
    }

    /// <summary>
    /// The terminal body, field by field: the entry, then the session, its mode, its start and keepFocus only when they were sent (a false keepFocus is not). The start is the
    /// normalised one (the id in lower case). Its own method so the SET of keys is a unit test.
    /// </summary>
    internal static string TerminalBody(BrokerContract contract, CallerRecord caller, string entryId, string? session, string? sessionMode, JsonNode? start = null, bool keepFocus = false)
    {
        var fields = new List<KeyValuePair<string, JsonNode>> { new(EntryKey, JsonValue.Create(entryId)) };
        if (session is not null)
        {
            fields.Add(new("session", JsonValue.Create(session)));
        }

        if (sessionMode is not null)
        {
            fields.Add(new("sessionMode", JsonValue.Create(sessionMode)));
        }

        if (SessionRule.Normalised(start) is { } wire)
        {
            fields.Add(new("start", wire));
        }

        if (keepFocus)
        {
            fields.Add(new(KeepFocus.Key, JsonValue.Create(true)));
        }

        return Bodies.Compose(fields, caller, contract);
    }

    /// <summary>
    /// Creating an entry: the one call whose body names no entry.
    /// </summary>
    /// <remarks>
    /// Its own method rather than another shape threaded through <see cref="InvokeAsync"/>,
    /// because the difference is not one more optional field — it is that there is nothing to
    /// address. Everything else about it is the same: the window decides where it lands, the
    /// person approves, and the refusal comes back in the window's own words.
    /// </remarks>
    internal static async Task<string> CreateAsync(
        BrokerContract contract,
        UseTool tool,
        CallerRecord caller,
        string name,
        string kind,
        string? secretKind,
        string? secret,
        string? folder,
        string? host,
        string? user,
        int? port = null,
        IReadOnlyList<(string Key, string? Value)>? draw = null,
        JsonObject? fields = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return Failure("No name was given.", "Give the new entry a name the person will recognise.");
        }

        // A window older than `fields` would ignore them and store an entry with none — an agent
        // told "created" about a terminal entry with an empty command. The catalogue route arrived
        // with `fields`, so a window that does not serve it cannot be sent them; the refusal names
        // the update, and nothing is created.
        if (fields is not null)
        {
            var probe = await Windows.ReadAllAsync(contract, contract.ReadRoute("mcpKinds", "/v1/mcp/kinds"), ct);
            if (probe.Bodies.Count == 0)
            {
                return Tools.NoAnswer(probe.RouteRefused);
            }
        }

        var reply = await Windows.PostAsync(
            contract,
            RouteFor(contract, tool),
            CreateBody(contract, caller, name, kind, secretKind, secret, folder, host, user, port, draw, fields),
            ct);
        if (reply is null)
        {
            return Failure(
                "No CredsForDevs window answered.",
                Windows.NoWindowHint("Open the folder in VS Code with the CredsForDevs extension and unlock the vault."));
        }
        return reply.Status == 200 ? reply.Body : Refused(reply);
    }

    /// <summary>
    /// The create body, field by field. Its own method so the SET of keys is a unit test.
    /// </summary>
    /// <remarks>
    /// `fields` is the one value that is an OBJECT rather than a string: the kind's own shape, as
    /// the model composed it and as the window will judge it. It is passed through whole because the
    /// window is the authority on what it may contain — this binary neither knows the kinds' fields
    /// nor should, or there would be a second table to keep in step.
    /// </remarks>
    internal static string CreateBody(
        BrokerContract contract,
        CallerRecord caller,
        string name,
        string kind,
        string? secretKind,
        string? secret,
        string? folder,
        string? host,
        string? user,
        int? port,
        IReadOnlyList<(string Key, string? Value)>? draw,
        JsonObject? fields)
    {
        var strings = new Dictionary<string, string> { ["name"] = name, ["kind"] = kind };
        Put(strings, "secretKind", secretKind);
        Put(strings, "secret", secret);
        Put(strings, "folder", folder);
        Put(strings, "host", host);
        Put(strings, "user", user);
        Put(strings, "port", port?.ToString());
        PutAll(strings, draw);
        var body = strings.Select(pair => new KeyValuePair<string, JsonNode>(pair.Key, JsonValue.Create(pair.Value)));
        return Bodies.Compose(fields is null ? body : body.Append(new("fields", fields.DeepClone())), caller, contract);
    }

    /// <summary>
    /// Rotating: the statement, and optionally what kind of secret to make.
    /// </summary>
    /// <remarks>
    /// Its own method only because the body carries two named fields rather than one. Everything
    /// else — the gate, the prompt, the refusal in the window's own words — is
    /// <see cref="InvokeAsync"/>'s, and the body is still built here rather than handed over by a
    /// model.
    /// </remarks>
    /// <summary>What a rotation asks for: the entry, the statement, and what kind of secret to make, shaped how.</summary>
    internal sealed record Rotation(
        string EntryId,
        string Statement,
        string? SecretKind,
        IReadOnlyList<(string Key, string? Value)>? Draw = null);

    internal static async Task<string> RotateAsync(
        BrokerContract contract,
        UseTool tool,
        CallerRecord caller,
        Rotation rotation,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(rotation.EntryId))
        {
            return NoEntry();
        }

        var reply = await Windows.PostAsync(
            contract,
            RouteFor(contract, tool),
            RotateBody(contract, caller, rotation.EntryId, rotation.Statement, rotation.SecretKind, rotation.Draw),
            ct);
        if (reply is null)
        {
            return Failure(
                "No CredsForDevs window answered for that entry.",
                "The entry id may be stale — call creds_list again.");
        }
        return reply.Status == 200 ? reply.Body : Refused(reply);
    }

    /// <summary>
    /// The generation options, each left out when it was not asked for.
    /// </summary>
    /// <remarks>
    /// A null list is no options at all, which is the ordinary case. The separator is the one
    /// field whose EMPTY value is meaningful ("join the words with nothing"), so it travels when
    /// it is non-null rather than when it is non-empty — everything else uses <see cref="Put"/>.
    /// </remarks>
    private static void PutAll(
        Dictionary<string, string> fields,
        IReadOnlyList<(string Key, string? Value)>? draw)
    {
        foreach (var (key, value) in draw ?? [])
        {
            if (value is not null && (key == "separator" || value.Length > 0))
            {
                fields[key] = value;
            }
        }
    }

    /// <summary>An absent optional field is left out rather than sent as an empty string.</summary>
    private static void Put(Dictionary<string, string> fields, string key, string? value)
    {
        if (!string.IsNullOrWhiteSpace(value))
        {
            fields[key] = value;
        }
    }

    /// <summary>The rotate body, field by field. Its own method so the SET of keys is a unit test.</summary>
    internal static string RotateBody(
        BrokerContract contract,
        CallerRecord caller,
        string entryId,
        string statement,
        string? secretKind,
        IReadOnlyList<(string Key, string? Value)>? draw)
    {
        var fields = new Dictionary<string, string> { [EntryKey] = entryId, ["statement"] = statement };
        Put(fields, "secretKind", secretKind);
        PutAll(fields, draw);
        return Bodies.Compose(fields, caller, contract);
    }

    /// <summary>
    /// The request body, built field by field — never a blob handed over by a model — plus the
    /// caller label, attached by <see cref="Bodies.Compose"/> under the contract's field name.
    /// </summary>
    internal static string Body(BrokerContract contract, CallerRecord caller, string entryId, string? extraName, string? extraValue)
    {
        var fields = new Dictionary<string, string> { [EntryKey] = entryId };
        if (extraName is not null && extraValue is not null)
        {
            fields[extraName] = extraValue;
        }
        return Bodies.Compose(fields, caller, contract);
    }

    /// <summary>
    /// A refusal, passed on with the window's own sentence.
    /// </summary>
    /// <remarks>
    /// The broker already says the useful thing — which switch to turn on, that the person
    /// declined, that this kind of entry has no such action. Rewriting it here would be a second
    /// place to keep those sentences correct, and the second copy is always the vague one.
    /// </remarks>
    internal static string Refused(BrokerReply reply)
    {
        var error = ErrorOf(reply);
        return Failure(
            error?.Message is { Length: > 0 } message ? message : $"The window refused the call (HTTP {reply.Status}).",
            HintFor(error?.Code));
    }

    private const string EntryKey = "entry";

    private static string NoEntry() => Failure("No entry id was given.", "Call creds_list first and pass an entry's `id`.");

    /// <summary>The code and the message of a refusal, or null when the body holds none.</summary>
    private static BrokerErrorDetail? ErrorOf(BrokerReply reply) => Windows.Parse(reply.Body, McpJsonContext.Default.BrokerErrorEnvelope)?.Error;

    /// <summary>What to do about it — one sentence per refusal a person can actually act on.</summary>
    private static string HintFor(string? code) =>
        code switch
        {
            "invalid_request" => "The request itself was wrong — the message names what. Nothing was done; fix it and call again (for creds_create, creds_kind_help says what the kind takes).",
            "denied" => "Ask the person to allow it, or to turn the switch on in the entry's Agent access section — unless the message says it cannot be done by an agent at all, in which case the person does it themselves.",
            "not_found" => "Call creds_list again — the entry may have been deleted or the window closed.",
            "not_supported" => "Either that action does not apply to this kind of entry, or the window cannot generate the kind of secret you asked for — the message says which. If it is the generator, you can offer to make the value yourself and let the person decide.",
            "payload_too_large" => "Make the call again with less in it: the same call again is refused the same way.",
            "too_many_requests" => "Too many prompts too quickly. Wait a moment and make one call, not several.",
            "consent_timeout" => "Nobody answered the prompt. Ask the person to look at their editor.",
            "tool_missing" => "The machine is missing a program this needs — the message says which.",
            _ => "Tell the person what you were trying to do; the window's own log has the detail.",
        };

    internal static string Failure(string error, string hint) =>
        JsonSerializer.Serialize(new ToolFailure(error, hint), McpJsonContext.Default.ToolFailure);
}
