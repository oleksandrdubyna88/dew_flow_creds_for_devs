using CredsBroker;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// The C# side of the two-sided contract check.
/// </summary>
/// <remarks>
/// <para>The TypeScript side asserts that <c>contract/broker-v1.json</c> matches the code it was
/// generated from. This asserts that the copy embedded in this binary is the same file, and that
/// this implementation's own tables agree with it.</para>
/// <para>Together they are the whole anti-drift mechanism. What they prevent is specific: a
/// client sending <c>vpn-up</c> to a route the broker renamed, or reporting exit 95 where the
/// other client reports 0. Neither shows up as an error — it shows up as an agent drawing a
/// wrong conclusion in somebody's terminal, with nothing in any log to explain it.</para>
/// </remarks>
public class BrokerContractTests
{
    [Fact]
    public void The_caller_block_is_in_the_contract_and_names_exactly_the_fields_this_side_sends()
    {
        // Enumerated from the record's own JSON, never retyped: a field added to `CallerRecord`
        // without a contract entry — or the other way round — fails here rather than arriving at
        // the window as an unknown key it silently ignores.
        var contract = BrokerContract.Current;

        contract.Caller.Should().NotBeNull("this build's embedded contract carries the caller block");
        contract.CallerField().Should().Be("caller");
        var sent = CallerIdentity.ToJson(new CallerRecord("a", "s", "n", "c")).Select(p => p.Key);
        contract.Caller!.Fields.Should().Equal(sent);
        contract.Caller.FlatPrefix.Should().Be("caller", "the fallback shape the window also reads");
        contract.CallerMaxFieldChars().Should().Be(CallerIdentity.MaxFieldChars, "the cap this side applies is the one the window declares");
        contract.Caller.MaxLabelChars.Should().Be(160);
        contract.Version.Should().Be(1, "additive: no route, status or verb moved");
    }
}
