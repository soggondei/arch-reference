// PowerShell, from the repository root. Compile only the server and these test doubles.
// $test = Join-Path $env:TEMP ("cad-test-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /warnaserror /reference:System.Web.Extensions.dll "/out:$test" scripts\pc-codex\CadServer.cs tests\pc-cad-server.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace LvLab
{
    static class CadReader
    {
        public static object Read(string op, string name, string scope, Action<object> emit)
        {
            return new { kind = op == "list" ? "list" : "result" };
        }
    }

    static class PlanWriter
    {
        internal static readonly ManualResetEventSlim Resume = new ManualResetEventSlim();
        internal static readonly ManualResetEventSlim Started = new ManualResetEventSlim();
        internal static int Calls;
        internal static bool Sta;
        public static object Revision(string source, object[] plans) { return new {kind="revision"}; }
        public static object Titles(string source, object[] plans)
        {
            return new {kind="titles",source,count=plans.Length,sta=Thread.CurrentThread.GetApartmentState()==ApartmentState.STA};
        }
        public static object Plot(string source,object[] plans)
        {
            return new {kind="plot",source,count=plans.Length,pages=plans.Length,sta=Thread.CurrentThread.GetApartmentState()==ApartmentState.STA};
        }
        public static object Preflight(string source,object[] plans)
        {
            return new {kind="preflight",source,count=plans.Length,pages=plans.Length,review=new {checkedNotes=10},
                sta=Thread.CurrentThread.GetApartmentState()==ApartmentState.STA};
        }
        public static object Redlines(string source, object[] plans) { return new {kind="redlines"}; }
        public static object Write(string source, object[] plans)
        {
            Interlocked.Increment(ref Calls);
            Sta = Thread.CurrentThread.GetApartmentState() == ApartmentState.STA;
            if (source == "fault.dwg") throw new IOException("private detail");
            if (source == "slow.dwg")
            {
                Started.Set();
                if (!Resume.Wait(10000)) throw new TimeoutException();
            }
            return new { kind = "dwg", count = plans.Length };
        }
    }

    static class CadServerTests
    {
        const string Origin = "https://arch-reference.vercel.app";
        const string Doc = "{\"op\":\"planDwg\",\"source\":\"한글.dwg\",\"plans\":[{\"plan\":\"A\"},{\"plan\":\"B\"}]}";
        static readonly string Pair = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".txt");
        static readonly CadServer Server = new CadServer(Pair, null);
        static readonly MethodInfo Handle = typeof(CadServer).GetMethod("Handle", BindingFlags.Instance | BindingFlags.NonPublic);
        static int checks;

        static void Check(bool valid, string name)
        {
            if (!valid) throw new Exception(name);
            checks++;
        }

        // Each request uses its own ephemeral loopback socket. Never start the
        // real listener or connect to its port. Only the HTTP Host field is fixed.
        static string Call(string body, string path = "cad", string origin = Origin, char key = 'a', bool drop = false)
        {
            var loop = new TcpListener(IPAddress.Loopback, 0);
            using (var client = new TcpClient { ReceiveTimeout = 5000 })
            {
                TcpClient incoming;
                loop.Start();
                try
                {
                    client.Connect((IPEndPoint)loop.LocalEndpoint);
                    incoming = loop.AcceptTcpClient();
                }
                finally { loop.Stop(); }
                using (incoming)
                using (var stream = client.GetStream())
                using (var reader = new StreamReader(stream))
                {
                    int length = Encoding.UTF8.GetByteCount(body);
                    string header = "POST /v1/" + path + " HTTP/1.1\r\nHost: 127.0.0.1:43878\r\nOrigin: " + origin +
                        "\r\nX-LV-Browser: " + new string(key, 64) + "\r\nContent-Type: application/json\r\nContent-Length: " + length + "\r\n\r\n";
                    // Oversized requests must be rejected from the header alone.
                    byte[] bytes = Encoding.UTF8.GetBytes(header + (length > 192*1024 ? "" : body));
                    stream.Write(bytes, 0, bytes.Length);
                    Action serve = () => Handle.Invoke(Server, new object[] { incoming });
                    if (drop)
                    {
                        var response = Task.Run(serve);
                        if (!PlanWriter.Started.Wait(5000)) throw new TimeoutException("writer");
                        while (!String.IsNullOrEmpty(reader.ReadLine())) { }
                        client.Client.Shutdown(SocketShutdown.Send);
                        if (!response.Wait(5000)) throw new TimeoutException("disconnect");
                        return "";
                    }
                    serve();
                    incoming.Close();
                    return reader.ReadToEnd();
                }
            }
        }

        static void Run()
        {
            var parser = new System.Web.Script.Serialization.JavaScriptSerializer();
            var plain = parser.DeserializeObject("{\"plan\":\"A\"}");
            var service = parser.DeserializeObject("{\"plan\":\"B\",\"coordination\":{}}");
            var volume = parser.DeserializeObject("{\"plan\":\"A\",\"coordination\":{},\"volume\":{}}");
            var invalid = parser.DeserializeObject("{\"plan\":\"A\",\"coordination\":{},\"volume\":null}");
            Check(CadServer.WriteDeadline(new[]{plain,service})==300000, "plan and service time limit");
            Check(CadServer.WriteDeadline(new[]{volume})==600000, "volume time limit");
            Check(CadServer.WriteDeadline(new[]{volume,service})==300000, "mixed time limit");
            Check(CadServer.WriteDeadline(new[]{invalid})==300000, "invalid time limit");
            var linked=parser.DeserializeObject("{\"plan\":\"A\",\"coordination\":{},\"volume\":{},\"evidence\":{},\"link\":{}}");
            Check(CadServer.JobDeadline("planDwg",new[]{linked})==1200000,"linked drawing time limit");
            Check(CadServer.JobDeadline("preflightDwg",null)==1200000, "preflight time limit");
            Check(CadServer.JobDeadline("plotDwg",null)==900000&&CadServer.JobDeadline("list",null)==25000,
                "plot and list time limits");
            Check(Call(Doc).Contains("403 Forbidden") && !File.Exists(Pair), "no initial pairing on write");
            var titles = Doc.Replace("planDwg","titleDwg");
            Check(Call(titles).Contains("403 Forbidden") && !File.Exists(Pair), "titles cannot pair");
            var plot = Doc.Replace("planDwg","plotDwg");
            Check(Call(plot).Contains("403 Forbidden") && !File.Exists(Pair), "plot cannot pair");
            var preflight = Doc.Replace("planDwg","preflightDwg").Replace("\"plan\":\"A\"","\"notes\":[\"A1\"]");
            Check(Call(preflight).Contains("403 Forbidden") && !File.Exists(Pair), "preflight cannot pair");
            Check(Call("{\"op\":\"list\"}").Contains("\"kind\":\"list\"") && File.Exists(Pair), "legacy list");
            Check(Call("{\"op\":\"scan\",\"name\":\"한글.dwg\",\"scope\":\"model\"}").Contains("\"kind\":\"result\""), "legacy scan");
            Check(Call("{\"op\":\"revisionScan\",\"name\":\"한글.dwg\",\"scope\":\"model\"}").Contains("\"kind\":\"result\""), "revision scan");
            Check(Call("{\"op\":\"revisionScan\",\"name\":\"한글.dwg\",\"scope\":\"selection\"}").Contains("400 Bad"), "no partial revisions");
            Check(Call("{}", "status").Contains("\"planDwg\":1"), "capability");
            Check(Call("{}", "status").Contains("\"titleDwg\":1"), "title capability");
            Check(Call(titles, "status").Contains("400 Bad"), "no titles through status");
            Check(Call(titles, key:'b').Contains("403 Forbidden"), "paired titles only");
            Check(Call(titles, origin:"https://example.org").Contains("403 Forbidden"), "title origin");
            Check(Call(titles.Replace("한글","../test")).Contains("400 Bad"), "no title path");
            Check(Call(titles.Replace(",{\"plan\":\"B\"}", "")).Contains("400 Bad"), "titles require two drawings");
            Check(Call(titles + new string(' ', 32*1024)).Contains("400 Bad"), "title size limit");
            string routed = Call(titles + new string(' ', 17000));
            Check(routed.Contains("\"kind\":\"titles\"") && routed.Contains("\"source\":\"한글.dwg\"") &&
                routed.Contains("\"count\":2") && routed.Contains("\"sta\":true"), "paired title route and STA");
            Check(Call("{}", "status").Contains("\"plotDwg\":1"), "batch plot capability");
            Check(Call(plot, "status").Contains("400 Bad"), "no plot through status");
            Check(Call(plot, key:'b').Contains("403 Forbidden"), "paired plots only");
            Check(Call(plot, origin:"https://example.org").Contains("403 Forbidden"), "plot origin");
            Check(Call(plot.Replace("한글","../test")).Contains("400 Bad"), "no plot source path");
            Check(Call(plot.Replace("\"source\":","\"pdf\":\"file.pdf\",\"source\":")).Contains("400 Bad"), "no output path");
            Check(Call(plot.Replace(",{\"plan\":\"B\"}", "")).Contains("400 Bad"), "plots require two drawings");
            Check(Call(plot + new string(' ', 32*1024)).Contains("400 Bad"), "plot size limit");
            string plotted = Call(plot + new string(' ', 17000));
            Check(plotted.Contains("\"kind\":\"plot\"") && plotted.Contains("\"source\":\"한글.dwg\"") &&
                plotted.Contains("\"pages\":2") && plotted.Contains("\"sta\":true"), "paired plot route and STA");
            Check(Call("{}", "status").Contains("\"preflightDwg\":1"), "preflight capability");
            Check(Call(preflight, "status").Contains("400 Bad"), "no preflight through status");
            Check(Call(preflight, key:'b').Contains("403 Forbidden"), "paired preflight only");
            Check(Call(preflight, origin:"https://example.org").Contains("403 Forbidden"), "preflight origin");
            Check(Call(preflight.Replace("한글","../test")).Contains("400 Bad"), "no preflight source path");
            Check(Call(preflight.Replace("\"source\":","\"pdf\":\"file.pdf\",\"source\":")).Contains("400 Bad"), "no preflight output path");
            Check(Call(preflight.Replace(",{\"plan\":\"B\"}", "")).Contains("400 Bad"), "preflight requires two drawings");
            Check(Call(preflight + new string(' ', 64*1024)).Contains("400 Bad"), "preflight size limit");
            string reviewed = Call(preflight + new string(' ', 33*1024));
            Check(reviewed.Contains("\"kind\":\"preflight\"") && reviewed.Contains("\"source\":\"한글.dwg\"") &&
                reviewed.Contains("\"pages\":2") && reviewed.Contains("\"review\":") &&
                reviewed.Contains("\"sta\":true"), "paired preflight route and STA");
            Check(Call(Doc, "status").Contains("400 Bad"), "route");
            Check(Call(Doc, origin: "https://example.org").Contains("403 Forbidden"), "origin");
            Check(Call(Doc, key: 'f').Contains("403 Forbidden"), "other browser");
            Check(Call(Doc.Replace("한글", "../test")).Contains("400 Bad"), "source path");
            Check(Call(Doc.Replace(".dwg", ".dxf")).Contains("400 Bad"), "source extension");
            Check(Call(Doc.Replace("\"B\"", "\"A\"")).Contains("400 Bad"), "duplicate plan");
            Check(Call(Doc.Replace("\"op\":", "\"other\":0,\"op\":")).Contains("400 Bad"), "extra property");
            Check(Call(Doc + new string(' ', 17000)).Contains("400 Bad"), "write size limit");
            var revision = Doc.Replace("planDwg", "revisionDwg");
            Check(Call(revision, key: 'b').Contains("403 Forbidden"), "paired revisions only");
            Check(Call(revision.Replace(",{\"plan\":\"B\"}", "")).Contains("400 Bad"), "revision requires two drawings");
            Check(Call(revision + new string(' ', 192*1024)).Contains("400 Bad"), "revision size limit");
            Check(Call(revision + new string(' ', 17000)).Contains("\"kind\":\"revision\""), "revision route");
            Check(Call(Doc.Replace("planDwg", "redlineDwg")).Contains("\"kind\":\"redlines\""), "redline route");
            Check(Call("{\"op\":\"list\"}" + new string(' ', 2100)).Contains("400 Bad"), "legacy size limit");
            Check(PlanWriter.Calls == 0, "rejected requests never write");
            string answer = Call(Doc + new string(' ', 2200));
            Check(answer.Contains("application/x-ndjson") && answer.Contains("\"count\":2") && answer.EndsWith("\n"), "two plans");
            Check(PlanWriter.Sta && PlanWriter.Calls == 1, "single STA call");
            string fault = Call(Doc.Replace("한글", "fault"));
            Check(fault.Contains("\"code\":\"write\"") && !fault.Contains("private detail"), "sanitized exception");

            string slow = Doc.Replace("한글", "slow");
            try
            {
                Call(slow, drop: true);
                Check(CadServer.Writing && Call(Doc).Contains("409 Conflict"), "busy even after disconnect");
                Check(Call(titles).Contains("409 Conflict"), "no titles during other writes");
                Check(Call(plot).Contains("409 Conflict"), "no plots during other writes");
                Check(Call(preflight).Contains("409 Conflict"), "no preflight during other writes");
            }
            finally { PlanWriter.Resume.Set(); }
            Check(SpinWait.SpinUntil(() => !CadServer.Writing, 5000) && PlanWriter.Calls == 3, "worker finished");
            Check(Call(slow).Contains("\"kind\":\"dwg\"") && PlanWriter.Calls == 3, "retry without second write");
            Check(Call(slow).Contains("\"kind\":\"dwg\"") && PlanWriter.Calls == 4, "ack clears replay");
            Check(Call(Doc.Replace(",{\"plan\":\"B\"}", "")).Contains("\"count\":1"), "A only");
            Check(Call(Doc.Replace("{\"plan\":\"A\"},", "")).Contains("\"count\":1"), "B only");
        }

        static int Main()
        {
            try
            {
                Run();
                Console.WriteLine(checks + " isolated CadServer checks passed.");
                return 0;
            }
            catch (Exception e) { Console.Error.WriteLine(e.GetBaseException().Message); return 1; }
            finally { Server.Dispose(); File.Delete(Pair); }
        }
    }
}
