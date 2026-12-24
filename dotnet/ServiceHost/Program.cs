using System.Diagnostics;
using System.Net.Http.Headers;
using System.ServiceProcess;
using System.Text.Json;

if ((args.Length != 2 && !(args.Length == 3 && (args[2] == "--verify" || args[2].StartsWith("--service-name=")))) || !Path.IsPathFullyQualified(args[0]) || !Path.IsPathFullyQualified(args[1]))
    throw new ArgumentException("Expected absolute application root and Node executable paths.");
var verifying=args.Length==3 && args[2]=="--verify";
var serviceName=args.Length==3 && !verifying?args[2][15..]:"Magarr";
if(!System.Text.RegularExpressions.Regex.IsMatch(serviceName,@"^Magarr(?:-[A-Za-z0-9_-]{1,40})?$"))throw new ArgumentException("Invalid service name.");
var service = new MagarrService(Path.GetFullPath(args[0]), Path.GetFullPath(args[1]), verifying, serviceName);
if (verifying) service.VerifyLifecycle();
else
{
    // A start refused because the runtime is owned was already reported to Windows as stopped.
    try { ServiceBase.Run(service); } catch (Exception) when (service.RuntimeOwned) { }
}

sealed class MagarrService : ServiceBase
{
    private const int RestartExitCode = 75;
    // instanceOwnedExitCode in src/instance-lock.mjs: another Magarr process owns this runtime.
    private const int OwnedExitCode = 76;
    // ERROR_SERVICE_ALREADY_RUNNING: what Windows shows for a start that found the runtime owned.
    private const int AlreadyRunningError = 1056;
    private const string OwnedMessage = "Another Magarr instance owns this runtime. The service is not running; nothing else was stopped.";
    public bool RuntimeOwned { get; private set; }
    private volatile bool starting;
    private int endedOnPurpose;
    private readonly string root;
    private readonly string node;
    private readonly bool verifying;
    public MagarrService(string root, string node, bool verifying=false, string serviceName="Magarr") { this.root=root;this.node=node;this.verifying=verifying;ServiceName=serviceName;CanShutdown=true; }
    public void VerifyLifecycle() { OnStart([]);Console.WriteLine("Magarr child readiness verified.");OnStop();Console.WriteLine("Magarr child graceful shutdown verified."); }
    private Process? child;
    private volatile bool stopping;
    private int restarting;
    private int port;
    private string urlBase = "";
    private StreamWriter? log;
    private readonly object logLock = new();

    protected override void OnStart(string[] args)
    {
        if(!verifying)RequestAdditionalTime(150000);
        // The log comes first, so a settings file that had to be restored is on record.
        log = new StreamWriter(Path.Combine(root, "runtime", $"service-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid():N}.log"), false) { AutoFlush = true };
        ReadSettings();
        starting = true;
        try
        {
            LaunchChild();
            starting = false;
            if (child!.HasExited) throw new InvalidOperationException("Magarr exited during service startup.");
        }
        catch
        {
            stopping=true;StopOwnChild();
            // A reported start failure with its reason. Windows records no crash and runs no recovery action.
            if (child is { HasExited: true, ExitCode: OwnedExitCode }) { RuntimeOwned = true; WriteLog(OwnedMessage); ExitCode = AlreadyRunningError; }
            throw;
        }
        finally { starting = false; }
    }

    private void ReadSettings()
    {
        var settingsPath = Path.Combine(root, "runtime", "settings.json");
        string text;
        // A settings file that cannot be read gives way to the last copy that loaded, as when the
        // server starts: scripts/read-startup-config.mjs restores it and answers with the same two values.
        try { text = File.ReadAllText(settingsPath).TrimStart('\uFEFF'); using var check = JsonDocument.Parse(text); if (check.RootElement.ValueKind != JsonValueKind.Object) throw new JsonException(); }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException) { text = RestoredSettings(); }
        using var settings = JsonDocument.Parse(text);
        port = settings.RootElement.TryGetProperty("port", out var value) ? value.GetInt32() : 8786;
        urlBase = settings.RootElement.TryGetProperty("urlBase", out var baseValue) ? baseValue.GetString() ?? "" : "";
        if(urlBase.Length > 100 || (urlBase != "" && !System.Text.RegularExpressions.Regex.IsMatch(urlBase,@"^/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$")))throw new InvalidOperationException("Invalid URL base.");
        if (port < 1024 || port > 65535) throw new InvalidOperationException("Invalid application port.");
    }

    private string RestoredSettings()
    {
        var script = Path.Combine(root, "scripts", "read-startup-config.mjs");
        if (!File.Exists(node) || !File.Exists(script)) throw new FileNotFoundException("Magarr runtime is incomplete.");
        var start = new ProcessStartInfo(node) { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(script);
        using var reader = Process.Start(start) ?? throw new InvalidOperationException("The settings file could not be read.");
        reader.ErrorDataReceived += (_, e) => WriteLog(e.Data);reader.BeginErrorReadLine();
        var answer = reader.StandardOutput.ReadToEndAsync();
        if (!reader.WaitForExit(30000)) { try { reader.Kill(); } catch (InvalidOperationException) { } throw new InvalidOperationException("The settings file could not be read."); }
        if (reader.ExitCode != 0) throw new InvalidOperationException("The settings file is damaged and no saved copy could be used. Inspect the private service log.");
        WriteLog("The settings file could not be read. The last saved copy is in use.");
        return answer.GetAwaiter().GetResult();
    }

    private void LaunchChild()
    {
        ReadSettings();
        var script = Path.Combine(root, "scripts", "start-server.mjs");
        if (!File.Exists(node) || !File.Exists(script)) throw new FileNotFoundException("Magarr runtime is incomplete.");
        var start = new ProcessStartInfo(node) { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add(script);
        start.Environment["MAGARR_SERVICE"] = "1";
        start.Environment["MAGARR_SERVICE_NAME"] = ServiceName;
        start.Environment["MAGARR_PORT"] = port.ToString();
        var next = new Process { StartInfo = start, EnableRaisingEvents = true };
        next.OutputDataReceived += (_, e) => WriteLog(e.Data);
        next.ErrorDataReceived += (_, e) => WriteLog(e.Data);
        next.Exited += OnChildExited;
        child = next;
        next.Start();next.BeginOutputReadLine();next.BeginErrorReadLine();
        WaitForReady().GetAwaiter().GetResult();
    }

    private void OnChildExited(object? sender, EventArgs e)
    {
        if (stopping || sender is not Process exited || !ReferenceEquals(exited, child)) return;
        // OnStart reports a child that ends during startup. Exiting here would be logged as a crash.
        if (starting) return;
        if (exited.ExitCode is 0 or OwnedExitCode) { StopOnPurpose(exited.ExitCode); return; }
        if (exited.ExitCode != RestartExitCode) { WriteLog("Magarr process exited unexpectedly."); Environment.Exit(1); return; }
        if (Interlocked.Exchange(ref restarting, 1) == 1) return;
        WriteLog("Magarr restart requested.");
        try { LaunchChild(); }
        catch
        {
            if (child is { HasExited: true, ExitCode: 0 or OwnedExitCode }) { StopOnPurpose(child.ExitCode); return; }
            stopping=true;StopOwnChild();Environment.Exit(1);
        }
        finally { restarting = 0; }
    }

    private void StopOnPurpose(int code)
    {
        // The child ended deliberately: an authenticated shutdown (0), or another Magarr process
        // owns this runtime (76). Report a normal stop, so Windows records no crash and runs no
        // recovery action. No other process is stopped.
        if (Interlocked.Exchange(ref endedOnPurpose, 1) == 1) return;
        stopping = true;
        WriteLog(code == OwnedExitCode ? OwnedMessage : "Magarr shut down on request. The service is stopping.");
        if (verifying) { Environment.Exit(code == 0 ? 0 : 1); return; }
        ExitCode = 0;
        Stop();
    }

    private void StopOwnChild()
    {
        try { if (child is { HasExited: false }) child.Kill(entireProcessTree: true); } catch { }
    }

    private void WriteLog(string? line) { if (line is null) return; lock(logLock) { log?.WriteLine(line); } }
    private async Task<HttpClient> Client()
    {
        var token = (await File.ReadAllTextAsync(Path.Combine(root, "runtime", "api-token"))).Trim();
        var client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { BaseAddress = new Uri($"http://127.0.0.1:{port}{urlBase}/"), Timeout = TimeSpan.FromSeconds(3) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }
    private async Task<bool> IsOwnServer(HttpClient client)
    {
        using var response = await client.GetAsync("api/v1/system-status");
        response.EnsureSuccessStatusCode();
        using var status = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return status.RootElement.GetProperty("processId").GetInt32() == child?.Id;
    }
    private async Task WaitForReady()
    {
        var deadline=Stopwatch.StartNew();
        while(deadline.Elapsed < TimeSpan.FromSeconds(120))
        {
            if (child!.HasExited) throw new InvalidOperationException("Magarr exited during service startup.");
            try { using var client = await Client(); if (await IsOwnServer(client)) return; } catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException or JsonException or KeyNotFoundException) { }
            await Task.Delay(500);
        }
        throw new System.TimeoutException("Magarr did not become ready. Inspect the private service log.");
    }
    protected override void OnStop()
    {
        stopping = true;if(!verifying)RequestAdditionalTime(120000);
        StopChild().GetAwaiter().GetResult();
        lock(logLock) { log?.Dispose();log=null; }
    }
    private async Task StopChild()
    {
        if (child is null || child.HasExited) return;
        using var client = await Client();
        if (!await IsOwnServer(client)) throw new InvalidOperationException("Refusing to stop a different process.");
        using var response = await client.PostAsync("api/v1/shutdown", new StringContent("{}", System.Text.Encoding.UTF8, "application/json"));
        response.EnsureSuccessStatusCode();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(110));
        await child.WaitForExitAsync(timeout.Token);
    }
    protected override void OnShutdown() => OnStop();
}
