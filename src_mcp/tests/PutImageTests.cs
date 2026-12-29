using System.Collections.Concurrent;
using System.Text.Json;
using CredsBroker;
using CredsMcp;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary><c>creds_put_image</c> (#515): an image goes to a window that takes it, once, and to no other place.</summary>
public sealed class PutImageTests : IDisposable
{
    private const string Route = "/v1/mcp/use/putImage";
    private const string Post = "POST " + Route;
    private const string Stored = """{"stored":true,"session":"work"}""";
    private const string NotFound = """{"error":{"code":"not_found","message":"no such entry"}}""";

    private readonly string _root = Directory.CreateTempSubdirectory("creds-put-image-").FullName;
    private readonly ConcurrentQueue<string> _posted = new();

    public void Dispose() => Directory.Delete(_root, recursive: true);

    /// <summary>A window that answers health, says whether it takes images, and answers the upload with <paramref name="reply"/> (null: cuts it).</summary>
    private StubBroker Window(string name, bool takesImages, (int, string)? reply)
    {
        var window = new StubBroker((request, _) =>
        {
            if (request == Post)
            {
                _posted.Enqueue(name);
                return reply;
            }

            return request == "GET /v1/health" ? (200, StubBroker.HealthBody) : takesImages ? (200, "{}") : (404, NotFound);
        });
        var first = name == "first";
        window.Announce(_root, name, first ? Environment.ProcessId : StubBroker.AnotherLivePid, first ? "2026-12-05T11:00:00.000Z" : "2026-12-05T10:00:00.000Z");
        return window;
    }

    private Task<string> PutAsync() =>
        PutImage.PostInAsync(BrokerContract.Current, _root, Route, "{}", "work", null, TestContext.Current.CancellationToken);

    [Fact]
    public async Task A_window_older_than_the_tool_is_sent_no_image_and_the_answer_says_to_update()
    {
        await using var old = Window("first", takesImages: false, (200, Stored));

        (await PutAsync()).Should().Contain(PutImage.Older).And.Contain("update the CredsForDevs extension");
        _posted.Should().BeEmpty();
    }

    [Fact]
    public async Task The_window_that_has_the_entry_gets_the_image_past_an_older_one_and_one_without_the_entry()
    {
        await using var without = Window("first", takesImages: true, (404, NotFound));
        await using var with = Window("second", takesImages: true, (200, Stored));

        (await PutAsync()).Should().Be(Stored);
        _posted.Should().Equal("first", "second");
    }

    [Fact]
    public async Task A_cut_upload_is_not_sent_to_the_next_window_and_the_answer_does_not_say_it_failed()
    {
        await using var cuts = Window("first", takesImages: true, null);
        await using var next = Window("second", takesImages: true, (200, Stored));

        (await PutAsync()).Should().Contain("not known whether the image was stored");
        _posted.Should().Equal("first");
    }

    [Theory]
    [InlineData("""{"stored":false,"session":"work"}""")]
    [InlineData("""{"stored":true,"session":"other"}""")]
    [InlineData("not json")]
    public void A_200_that_does_not_say_this_image_was_stored_is_an_error(string body) =>
        PutImage.Answer(new BrokerReply(200, body), "work").Should().Contain(PutImage.NotConfirmed);

    [Fact]
    public void The_largest_image_fits_the_limit_of_the_window_whatever_its_bytes_are()
    {
        // 0xFB repeated is "+/v7" in base64: an encoder that escapes "+" makes the body half as large again, and the window cuts it.
        var limits = BrokerContract.Current.PutImageLimits();
        var bytes = new byte[limits.MaxBytes];
        Array.Fill(bytes, (byte)0xFB);
        var data = Convert.ToBase64String(bytes);

        var body = PutImage.Body(
            BrokerContract.Current,
            new CallerRecord("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar"),
            new PutImage.Call("e-1", "work", "deploy@prod", 22, "png", data));

        body.Length.Should().BeLessThan(data.Length + (16 * 1024));
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("data").GetString().Should().Be(data);
    }

    [Theory]
    [InlineData("work; id", "deploy@prod", 22, "png", "aGk=")]
    [InlineData("work", "", 22, "png", "aGk=")]
    [InlineData("work", "deploy@prod", 0, "png", "aGk=")]
    [InlineData("work", "deploy@prod", 22, "svg", "aGk=")]
    [InlineData("work", "deploy@prod", 22, "png", "")]
    [InlineData("work", "deploy@prod", 22, "png", "aGk=\n")]
    public void A_call_the_window_would_refuse_is_refused_before_the_upload(string session, string destination, int port, string format, string data) =>
        PutImage.Refusal(BrokerContract.Current, new PutImage.Call("e-1", session, destination, port, format, data)).Should().NotBeNull();
}
