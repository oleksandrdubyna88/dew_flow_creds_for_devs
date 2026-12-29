using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// Which refusal means "ask the next window", and which means "you have your answer".
/// </summary>
/// <remarks>
/// <para>An entry id came from a list that had already merged every open window, so this binary
/// does not know which one holds it and asks them in turn. What ends that walk is the only
/// decision in it — and reading the HTTP status alone got it wrong, which the integration test
/// found: <c>not_supported</c> rides on 404 exactly as <c>not_found</c> does, so "this kind of
/// entry has no such action" looked like "not my entry". Every window was then asked, and the
/// person was finally told that no window answered: wrong, and nothing they could act on.</para>
/// <para>Getting it wrong the other way is worse than a bad message. Falling through after a
/// real refusal — the person clicked Deny, the switch is off — means asking the next window,
/// which raises a second consent prompt for a call that was already decided.</para>
/// </remarks>
public sealed class WindowsTests
{
    private const string NotFound = @"{""error"":{""code"":""not_found""}}";
    private const string Denied = @"{""error"":{""code"":""denied""}}";

    [Fact]
    public void Not_found_is_the_one_refusal_that_means_try_the_next_window()
    {
        Windows.MeansNotMine(new BrokerReply(404, NotFound)).Should().BeTrue();
    }

    [Fact]
    public void A_real_refusal_ends_the_walk_rather_than_raising_a_second_prompt()
    {
        Windows.MeansNotMine(new BrokerReply(403, Denied)).Should().BeFalse();
    }
}
