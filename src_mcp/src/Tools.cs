using System.Text.Json;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// The tool catalog: what an agent may ask this binary to do.
/// </summary>
/// <remarks>
/// <para>This file holds level 1 of the ladder — <c>creds_list</c>, what a person opened to
/// agents and what may be done with each — plus <c>creds_config_snippet</c>. Level 2 lives in
/// <see cref="UseTools"/> and the folder verbs in <see cref="FolderTools"/>.</para>
/// <para><b>This paragraph used to say there was one tool, deliberately</b>, because level 2's
/// routes were "gated by the consent modal alone, not by the per-entry switches", and publishing
/// them before they honoured those switches would have let an agent use an entry the switches say
/// it may not. That was true when it was written and stopped being true when the routes landed:
/// the surface is sixteen tools, every one of them behind its entry's or folder's own switch.
/// Corrected on PR #106 — a comment promising a restraint the code no longer has is worse than no
/// comment.</para>
/// <para><b>The consent cadence issue #95 added reaches the USE routes only.</b>
/// <c>handleMcpUse</c> lets a call through without a dialog when the entry's policy already
/// answered (<c>prompts = !read.preConsented</c>); <c>handleMcpCreate</c>, <c>handleMcpDelete</c>
/// and every folder verb call <c>door.admit(res, true)</c> and raise one every time. Saying it the
/// looser way — "behind that entry's cadence as well" — is the mistake this pull request spent its
/// review correcting elsewhere, and it was caught here too.</para>
/// <para>Every answer is a JSON string rather than a structured object. That keeps the tool
/// schema trivial — no reflection over our own types, which is what an AOT binary with
/// reflection-based JSON turned off wants — and it is what agents read anyway.</para>
/// </remarks>
internal static class Tools
{
    internal const string ListName = "creds_list";

    internal const string ConfigSnippetName = "creds_config_snippet";

    internal const string ConfigSnippetDescription =
        """
        How an application reads one CONFIG entry from the vault — the code to paste, per
        language, with the file it goes into.

        A `config` entry is a whole config file (appsettings.Development.json, .env) kept out of
        git; the app reads it at startup through a long-lived key. Call with just the entry `id`
        (a kind "config" row from creds_list) to get the language catalog; call again with
        `language` (and optionally `variant`) to get the snippet, WHERE it goes ("Program.cs,
        before builder.Build()."), and the environment variable the key must arrive in.

        You can never read the config's CONTENT here, and you can never mint the key: if the
        entry's `codeAccessEnabled` is false, the person must run "Enable Code Access…" on it in
        VS Code — the key is shown once, to them. Your half is pasting the snippet and telling
        them where the key goes.
        """;

    /// <summary>
    /// The snippet answer, from the first window that recognises the id.
    /// </summary>
    /// <remarks>
    /// <para>First-answer rather than merge: a snippet is per entry, and two windows holding
    /// the same vault give the same answer. A body whose <c>error</c> is set means "that window
    /// does not see this config" — the next window may; only when every window refuses is the
    /// refusal the answer.</para>
    /// </remarks>
    internal static async Task<string> ConfigSnippetAsync(
        BrokerContract contract, string entry, string? language, string? variant, CancellationToken ct = default)
    {
        var route = contract.ReadRoute("mcpConfigSnippet", "/v1/mcp/config-snippet");
        var query = $"{route}?id={Uri.EscapeDataString(entry)}"
            + (string.IsNullOrEmpty(language) ? "" : $"&language={Uri.EscapeDataString(language)}")
            + (string.IsNullOrEmpty(variant) ? "" : $"&variant={Uri.EscapeDataString(variant)}");
        if (query.Length > MaxAddressBytes)
        {
            return TooLongAddress();
        }

        var read = await Windows.ReadAllAsync(contract, query, ct);
        if (read.Bodies.Count == 0)
        {
            return NoAnswer(read.RouteRefused);
        }

        string? refusal = null;
        foreach (var body in read.Bodies)
        {
            if (!body.Contains("\"error\"", StringComparison.Ordinal))
            {
                return body;
            }
            refusal ??= body;
        }
        return refusal ?? NoWindow();
    }

    internal const string KindsName = "creds_kinds";

    internal const string KindsDescription =
        """
        List the KINDS of entry this vault holds — one line each, and whether you may create it.

        Call it when you do not know which kind fits what you are storing, or before
        creds_kind_help. The answer is JSON: `kinds`, one { kind, label, summary, creatable } per
        kind. It needs no entry or folder to be opened to you; it is the vault's own vocabulary.
        """;

    internal const string KindHelpName = "creds_kind_help";

    internal const string KindHelpDescription =
        """
        Everything you may set on an entry of one `kind`: each field, its JSON type, whether it is
        required, what it means, and a complete example creds_create body. Fields not listed here
        cannot be set by you — there is no other field, and a request naming one is refused.

        The secret is its own line: it travels as `secret` (or `secretKind`, where the window can
        make it), never inside `fields`. A `payment` entry cannot be created by an agent, and the
        answer says so instead of listing fields.
        """;

    /// <summary>
    /// The catalogue, from the first window that answers.
    /// </summary>
    /// <remarks>
    /// First-answer rather than merge, for the snippet's reason: the table is the same in every
    /// window of one extension version, and two windows on different versions are a state the
    /// person resolves by updating, not one this binary should paper over by merging.
    /// </remarks>
    internal static async Task<string> KindsAsync(BrokerContract contract, CancellationToken ct = default)
    {
        var read = await Windows.ReadAllAsync(contract, contract.ReadRoute("mcpKinds", "/v1/mcp/kinds"), ct);
        return read.Bodies.Count == 0 ? NoAnswer(read.RouteRefused) : read.Bodies[0];
    }

    /// <summary>One kind's help. A word that is not a kind comes back as the window's own refusal.</summary>
    internal static async Task<string> KindHelpAsync(BrokerContract contract, string kind, CancellationToken ct = default)
    {
        var route = contract.ReadRoute("mcpKindHelp", "/v1/mcp/kind-help");
        var query = $"{route}?kind={Uri.EscapeDataString(kind)}";
        if (query.Length > MaxAddressBytes)
        {
            return TooLongAddress();
        }

        var read = await Windows.ReadAllAsync(contract, query, ct);
        return read.Bodies.Count == 0 ? NoAnswer(read.RouteRefused) : read.Bodies[0];
    }

    /// <summary>
    /// The longest address a read is asked with. A window reads it as a header and cuts the connection over 16 KiB, and what
    /// goes into it is an id and a word or two. Escaped, so it is ASCII and its length is its bytes.
    /// </summary>
    private const int MaxAddressBytes = 8 * 1024;

    private static string TooLongAddress() =>
        UseTools.Failure(BrokerContract.TooLong(MaxAddressBytes), "Call again with short values: a kind word for creds_kind_help; an entry id, a language and a variant for creds_config_snippet.");

    internal const string ListDescription =
        """
        List the credentials the person has explicitly opened to you in CredsForDevs — SSH hosts,
        databases, VPNs, saved commands and scripts.

        `folder` is the name of ONE folder above the entry, and only when that folder is open to you too.
        When the entry takes its access switches from a folder, it is the folder that gave them,
        which can be a folder above the entry's own folder. When the entry has switches of its own,
        it is the entry's own folder. It is empty when that folder is not open to you, and when the
        entry is at the top of the vault. `dependsOn` names the entries this one needs that are open
        to you; when it needs one that is not, the list ends with
        "(a dependency that is not open to agents)".
        In `command`, "(a creds reference that is not open to agents)" stands in the place of a
        creds:// reference that is not open to you, or that is missing, broken or ambiguous.

        You get the NON-SECRET half of each: name, kind, folder, host, user, port, and for a
        database a connection string with the password removed. You never get a password, a
        private key, a VPN config or a one-time-code seed, and there is no way to ask for one.
        `hasPassword` tells you a password exists so you can say so; it does not tell you what
        it is.

        Everything is invisible until the person turns a switch on for that entry, so an empty
        list means nothing has been opened to you — not that the vault is empty. Each entry's
        `can` says what is allowed beyond looking.

        The answer is a JSON array. Each `id` is opaque and belongs to THIS vault: quote it back
        exactly, and call this again rather than reusing one from earlier in a long session — an
        id does not survive its entry being deleted and re-created.
        """;

    /// <summary>
    /// Every visible entry, from every open window, merged.
    /// </summary>
    /// <remarks>
    /// <para>Merged by entry id, keeping the first: windows are asked newest-first, and the same
    /// vault unlocked in two windows would otherwise be listed twice. Two DIFFERENT entries can
    /// share a name — that is what the folder is for — so the id is the only safe key.</para>
    /// <para>Never throws at the caller. A tool that threw would reach the model as a protocol
    /// error with no sentence it can act on; "no window is open" is something a person fixes in
    /// two seconds when the answer says so.</para>
    /// </remarks>
    internal static async Task<string> ListAsync(BrokerContract contract, CancellationToken ct = default)
    {
        var route = contract.ReadRoute("mcpEntries", "/v1/mcp/entries");
        var read = await Windows.ReadAllAsync(contract, route, ct);
        if (read.Bodies.Count == 0)
        {
            return NoAnswer(read.RouteRefused);
        }

        return JsonSerializer.Serialize(Merge(read.Bodies), McpJsonContext.Default.McpEntryArray);
    }

    /// <summary>
    /// Several windows' answers, as one list.
    /// </summary>
    /// <remarks>
    /// <para>By entry id, keeping the FIRST. Windows are asked newest-first, and the same vault
    /// unlocked in two windows would otherwise be listed twice — which an agent would read as
    /// two databases where there is one. Two DIFFERENT entries can share a name (that is what
    /// the folder is for), so the id is the only safe key.</para>
    /// <para>Separate from the reading so it can be tested without a listener: this is the part
    /// with a decision in it.</para>
    /// </remarks>
    internal static McpEntry[] Merge(IEnumerable<string> bodies)
    {
        var merged = new List<McpEntry>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var body in bodies)
        {
            foreach (var entry in EntriesIn(body))
            {
                if (seen.Add(entry.Id))
                {
                    merged.Add(entry);
                }
            }
        }
        return [.. merged];
    }

    private static IEnumerable<McpEntry> EntriesIn(string body)
    {
        var parsed = Windows.Parse(body, McpJsonContext.Default.McpEntriesResponse);
        return parsed?.Entries ?? [];
    }

    /// <summary>
    /// The one failure worth spelling out, because it is the one that will happen.
    /// </summary>
    /// <remarks>
    /// Told apart from an empty vault on purpose: "no window is open" and "nothing has been
    /// opened to you" call for completely different next moves, and an agent that cannot tell
    /// them apart will confidently give the wrong advice about whichever one it guessed.
    /// </remarks>
    internal static string NoWindow()
    {
        var announced = Windows.Announced();
        var failure = new ToolFailure(
            "No CredsForDevs window answered.",
            Windows.NoWindowHint(announced == 0
                ? "Open the folder in VS Code with the CredsForDevs extension installed and unlock the vault. Nothing is readable until a window is running."
                : $"{announced} window(s) announced themselves but none is listening now — they were probably closed. Open one and try again."));
        return JsonSerializer.Serialize(failure, McpJsonContext.Default.ToolFailure);
    }

    /// <summary>
    /// Why a read of every window came back with nothing — in the words the cause deserves.
    /// </summary>
    /// <remarks>
    /// <para>Two causes, and telling a person the wrong one costs them the afternoon. No window
    /// answered at all is <see cref="NoWindow"/>. A window that answered our health probe and
    /// then declined the route is OPEN — reporting that as a closed window sends somebody
    /// reopening a window that was never shut, which is exactly what happened to
    /// <c>creds_folders</c> from 0.85.0 to 0.89.0: the listing was wired behind POST while every
    /// client GETs it, so the 404 arrived at the person as "no window answered" while the same
    /// window was serving <c>creds_list</c> in the same second.</para>
    /// <para>Pure, and separate from the reading, so the sentence is a test rather than a hope.</para>
    /// </remarks>
    internal static string NoAnswer(int routeRefused)
    {
        if (routeRefused == 0)
        {
            return NoWindow();
        }
        var failure = new ToolFailure(
            "This CredsForDevs window does not serve that request.",
            "The window answered, so it is open and listening — it has no such route. The "
                + "extension and creds-mcp are different versions: update the CredsForDevs "
                + "extension in VS Code, reload the window, and try again.");
        return JsonSerializer.Serialize(failure, McpJsonContext.Default.ToolFailure);
    }
}
