using System.Net;
using System.Text;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The two cloud clients, over a stubbed transport: what they send, and what they make of the answer.
/// </summary>
/// <remarks>
/// <para>A stub rather than a live bucket, because what is under test is the REQUEST — the method, the
/// path, the signed headers, the continuation token — and a live service would test somebody's network
/// and a set of credentials nobody should commit. The signatures themselves are pinned separately
/// against the published vectors in <c>AwsSigV4Tests</c> and <c>AzureSharedKeyTests</c>.</para>
/// <para>What none of this covers is a real service's answer to a real request. That gap is named in
/// <c>research/module_tests.md</c> rather than papered over: nothing here proves AWS accepts what this
/// client sends, only that it sends what the specification says.</para>
/// </remarks>
public class BackupTargetTests
{
    private static readonly DateTimeOffset Noon = DateTimeOffset.Parse("2026-09-07T12:00:00Z").ToUniversalTime();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task AnS3UploadIsAPathStylePutThatIsThenVerified()
    {
        // Path style, because every S3-compatible service accepts it and only some accept the other —
        // that one choice decides whether "S3-compatible" means what an operator thinks it does.
        var stub = new StubTransport()
            .Answer(HttpStatusCode.OK)
            .Answer(HttpStatusCode.OK, headers: [("Content-Length", "9")]);
        var target = S3(stub);

        var outcome = await target.PutAsync("cred-vault-20260907-030405Z.cvbk", Body(), 9, Ct);

        outcome.Ok.Should().BeTrue(outcome.Why);
        stub.Sent.Should().HaveCount(2);
        stub.Sent[0].Method.Should().Be(HttpMethod.Put);
        stub.Sent[0].RequestUri!.ToString().Should().Be(
            "https://s3.example.com/vaults/backups/cred-vault-20260907-030405Z.cvbk");
        stub.Sent[0].Headers.GetValues("Authorization").Single().Should().StartWith("AWS4-HMAC-SHA256 Credential=");
        stub.Sent[0].Headers.GetValues("x-amz-content-sha256").Single().Should().Be(AwsSigV4.UnsignedPayload);
        stub.Sent[1].Method.Should().Be(HttpMethod.Head, "an accepted upload is not a stored one until it is checked");
    }

    [Fact]
    public async Task AnUploadTheServiceStoredSHORTIsAFailureAndNotASuccess()
    {
        // UNSIGNED-PAYLOAD leaves the body out of the signature, so a 200 means the request was
        // accepted rather than that the bytes are there. Without the check, a truncated upload reads as
        // a good backup and the only moment anybody finds out is a restore.
        var stub = new StubTransport()
            .Answer(HttpStatusCode.OK)
            .Answer(HttpStatusCode.OK, headers: [("Content-Length", "5")]);

        var outcome = await S3(stub).PutAsync("cred-vault-20260907-030405Z.cvbk", Body(), 9, Ct);

        outcome.Ok.Should().BeFalse();
        outcome.Why.Should().Contain("5 bytes where 9 were sent");
    }

    [Fact]
    public async Task AnAzureUploadCarriesTheTwoHeadersWithoutWhichItIsA400()
    {
        var stub = new StubTransport()
            .Answer(HttpStatusCode.Created)
            .Answer(HttpStatusCode.OK, headers: [("Content-Length", "9")]);

        var outcome = await Azure(stub).PutAsync("cred-vault-20260907-030405Z.cvbk", Body(), 9, Ct);

        outcome.Ok.Should().BeTrue(outcome.Why);
        stub.Sent[0].Headers.GetValues("x-ms-blob-type").Single().Should().Be("BlockBlob");
        stub.Sent[0].Headers.GetValues("x-ms-version").Single().Should().Be(AzureSharedKey.Version);
        stub.Sent[0].Headers.GetValues("Authorization").Single().Should().StartWith("SharedKey myaccount:");
    }

    [Fact]
    public void DestinationRetentionNeverEmptiesTheDestination()
    {
        // The shell backup's floor, applied where it matters most: on a destination that may be the
        // only copy left, deleting everything old is deleting everything.
        var all = new[]
        {
            new RemoteArchive("cred-vault-20260101-030000Z.cvbk", 10),
            new RemoteArchive("cred-vault-20260102-030000Z.cvbk", 10),
        };

        ArchiveTargets.Expired(all, Noon, 30).Should().BeEmpty("every one of them is old");
    }

    [Fact]
    public void DestinationRetentionRemovesWhatAgedOutAndLeavesWhatItCannotAccountFor()
    {
        var all = new[]
        {
            new RemoteArchive("cred-vault-20260101-030000Z.cvbk", 10),
            new RemoteArchive("cred-vault-20260906-030000Z.cvbk", 10),
            new RemoteArchive("somebody-elses-object.bin", 10),
        };

        var expired = ArchiveTargets.Expired(all, Noon, 30);

        expired.Should().ContainSingle().Which.Name.Should().Be("cred-vault-20260101-030000Z.cvbk");
    }

    [Fact]
    public async Task AServiceThatSendsHEADERSAndThenStallsIsGivenUpOnRatherThanWaitedFor()
    {
        // The failure CodeRabbit found and nothing here could see: the token carried into the body
        // read came from a CancellationTokenSource that had already been disposed, and disposing a
        // source kills its timer — so the read had NO deadline at all, and a service that answered
        // 200 and then went quiet would hold a backup run for ever. Measured on .NET 10: after
        // Dispose(), IsCancellationRequested stays false and Register() does not throw, so the code
        // read as correct at every call site.
        var stalling = new StallingBody();
        using var http = new HttpClient(stalling);
        var target = new S3Target(
            http,
            new S3TargetConfig(
                "https://s3.example.com", "eu-central-1", "vaults", "backups", "AKIDEXAMPLE", "secret"),
            new FrozenClock(),
            // A quarter of a second, because the real two minutes is not a test anybody runs — which
            // is exactly why the deadline could ship broken.
            new ArchiveTargets.TargetDeadlines(
                TimeSpan.FromMilliseconds(250), TimeSpan.FromMilliseconds(250), TimeSpan.FromMilliseconds(250)));

        var listing = target.ListAsync(Ct);
        var finished = await Task.WhenAny(listing, Task.Delay(TimeSpan.FromSeconds(10), Ct));

        finished.Should().BeSameAs(listing, "a read with no deadline never comes back at all");
        (await listing).Ok.Should().BeFalse();
        (await listing).Why.Should().Contain("did not answer within");
    }

    /// <summary>A factory that hands every caller the same stubbed transport.</summary>
    private sealed class OneClient(StubTransport transport) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(transport, disposeHandler: false);
    }

    /// <summary>
    /// A service that answers 200 with its headers and then never finishes the body.
    /// </summary>
    /// <remarks>
    /// The shape a hung proxy, a half-closed connection and an overloaded gateway all produce, and
    /// the only one that can tell a request deadline from a deadline that also covers the read.
    /// </remarks>
    private sealed class StallingBody : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StreamContent(new NeverEndingStream()),
            });
    }

    /// <summary>A stream that is never at its end and never produces a byte.</summary>
    private sealed class NeverEndingStream : Stream
    {
        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position
        {
            get => 0;
            set => throw new NotSupportedException();
        }

        public override async ValueTask<int> ReadAsync(
            Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            // Awaited rather than continued: a ContinueWith that returns 0 turns a CANCELLED wait
            // into a clean end of stream, and the read then looks like an empty body instead of a
            // deadline. That is a stub that would have hidden the very defect this test is for.
            await Task.Delay(Timeout.Infinite, cancellationToken);
            return 0;
        }

        public override Task<int> ReadAsync(
            byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private static Stream Body() => new MemoryStream(Encoding.UTF8.GetBytes("some bytes"[..9]));

    private static S3Target S3(StubTransport stub) => new(
        new HttpClient(stub),
        new S3TargetConfig(
            "https://s3.example.com", "eu-central-1", "vaults", "backups", "AKIDEXAMPLE", "secret"),
        new FrozenClock());

    private static AzureBlobTarget Azure(StubTransport stub) => new(
        new HttpClient(stub),
        new AzureTargetConfig(
            "https://myaccount.blob.core.windows.net",
            "vaults",
            "backups",
            "myaccount",
            "bXlhY2NvdW50a2V5bXlhY2NvdW50a2V5bXlhY2NvdW50a2V5MDA="),
        new FrozenClock());

    private sealed class FrozenClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Noon;
    }
}
