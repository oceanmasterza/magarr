#nullable enable
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using NzbDrone.Common.Http;
using NzbDrone.Core.Indexers;
using NzbDrone.Core.Indexers.Newznab;

// Narrow process boundary: reuse arr feed parsing, keep magazine identity outside the TV domain.
// No downloader, torrent-removal or filesystem-import capabilities exist in this process.
var jsonOptions = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
try
{
    var input = await Console.In.ReadToEndAsync();
    if (input.Length > 16 * 1024 * 1024) throw new InvalidDataException("Input limit exceeded");
    var request = JsonSerializer.Deserialize<BridgeRequest>(input, new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? throw new InvalidDataException("Missing request");
    if (request.Action != "parse-newznab") throw new InvalidDataException("Unsupported operation");
    using var xmlReader = XmlReader.Create(new StringReader(request.Xml), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 16 * 1024 * 1024 });
    var document = XDocument.Load(xmlReader);
    if (document.Root?.Name.LocalName != "rss" && document.Root?.Name.LocalName != "error") throw new InvalidDataException("Unexpected feed document");
    var httpRequest = new HttpRequest("https://indexer.invalid/api?apikey=redacted");
    var header = new HttpHeader { ContentType = "application/rss+xml; charset=utf-8" };
    var response = new IndexerResponse(new IndexerRequest(httpRequest), new HttpResponse(httpRequest, header, request.Xml));
    var parser = new NewznabRssParser();
    var releases = parser.ParseResponse(response);
    if (releases.Count != document.Descendants("item").Count()) throw new InvalidDataException("One or more feed items failed parsing");
    var mapped = releases.Select(r => new { r.Guid, r.Title, r.Size, r.DownloadUrl, r.InfoUrl, r.PublishDate });
    Console.WriteLine(JsonSerializer.Serialize(new { ok = true, source = "Sonarr NewznabRssParser", releases = mapped }, jsonOptions));
}
catch (Exception error)
{
    // Error messages from provider/parser exceptions may include credentials; expose only the type.
    Console.WriteLine(JsonSerializer.Serialize(new { ok = false, error = error.GetType().Name }, jsonOptions));
    Environment.ExitCode = 1;
}

internal sealed record BridgeRequest(string Action, string Xml);
