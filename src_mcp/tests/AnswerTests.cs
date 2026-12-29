using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// Which answers carry the protocol's error flag.
/// </summary>
/// <remarks>
/// <para>Every refusal on this surface used to arrive as an ordinary successful result whose body
/// happened to carry an <c>error</c> — so an agent checking the flag and not the body read "the
/// person refused" as "it worked". The body was always readable; the signal was missing.</para>
/// <para>What is under test is the one decision that adds it, and both directions matter equally:
/// a refusal not flagged is the defect this closes, and a SUCCESS flagged as an error is a new one
/// — a client would show a working call as a failure, and an agent would retry something that
/// already happened.</para>
/// </remarks>
public sealed class AnswerTests
{
    [Fact]
    public void The_flag_travels_with_the_body_rather_than_replacing_it()
    {
        // The shape is unchanged and still reaches the model: flagging is not throwing, and the
        // `hint` is the half a person can act on.
        var refused = Answer.From("""{"error":"…","hint":"Ask the person to allow it."}""");

        refused.IsError.Should().BeTrue();
        refused.Content.Should().ContainSingle();
        refused.Content[0].Should().BeOfType<ModelContextProtocol.Protocol.TextContentBlock>()
            .Which.Text.Should().Contain("hint");
    }
}
