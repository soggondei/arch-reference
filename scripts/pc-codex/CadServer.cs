using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace LvLab
{
    // One HTTP request per connection. Never register a URL ACL, expose a LAN
    // address, or accept a filesystem path or CAD command from the browser.
    internal sealed class CadServer : IDisposable
    {
        const string Origin = "https://arch-reference.vercel.app";
        const int Port = 43878;
        const int MaxOutput = 24 * 1024 * 1024;
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        readonly TcpListener listener = new TcpListener(IPAddress.Loopback, Port);
        readonly HashSet<TcpClient> clients = new HashSet<TcpClient>();
        readonly string pairingPath;
        readonly Action<string> log;
        readonly object pairingLock = new object();
        volatile bool stopped;
        // A stopped listener can still have a blocked COM call in its STA.
        static int busy;
        public static bool Writing { get { return Volatile.Read(ref busy) == 2; } }
        const int WriteLimit = 300000;
        const int MaxWriteInput = 16 * 1024;
        const int MaxTitleInput = 32 * 1024;
        const int MaxPreflightInput = 64 * 1024;
        const int MaxRevisionInput = 192 * 1024;

        static bool Linked(object[] plans)
        {
            if(!PlanList(plans))return false;
            foreach(Dictionary<string,object> row in plans){
                object link,audit;
                if(!row.TryGetValue("link",out link)||!(link is Dictionary<string,object>)||
                    !row.TryGetValue("evidence",out audit)||!(audit is Dictionary<string,object>))return false;
            }
            return true;
        }

        // Allow additional time to create and re-open XYZ wireframes and
        // linked projections. PlanInput still validates every field.
        internal static int WriteDeadline(object[] plans)
        {
            if (!PlanList(plans)) return WriteLimit;
            foreach (Dictionary<string,object> row in plans)
            {
                object study,plan;
                if (!row.TryGetValue("volume",out study) || !(study is Dictionary<string,object>) ||
                    !row.TryGetValue("coordination",out plan) || !(plan is Dictionary<string,object>))
                    return WriteLimit;
            }
            return Linked(plans)?1200000:600000;
        }

        internal static int JobDeadline(string op,object[] plans)
        {
            if(op=="planDwg")return WriteDeadline(plans);
            if(op=="preflightDwg")return 1200000;
            return op=="list"?25000:900000;
        }

        // Retain an undelivered response briefly if the browser disconnects
        // or times out while ZYXCAD is saving. Never dispatch the same work
        // twice on a retry of that request. Keep this cache in memory only.
        sealed class SavedReply
        {
            internal string Browser, Request;
            internal Stopwatch Age;
            internal object Result;
            internal int Lifetime;
        }
        static readonly List<SavedReply> undelivered = new List<SavedReply>();

        static SavedReply SavePlans(string browser, string request, string source, object[] plans, string op)
        {
            lock (undelivered)
            {
                undelivered.RemoveAll(r => r.Age.ElapsedMilliseconds >= r.Lifetime);
                var prior = undelivered.Find(r => r.Browser == browser && r.Request == request);
                if (prior != null) return prior;
            }
            object result = op=="preflightDwg" ? PlanWriter.Preflight(source,plans) :
                op=="plotDwg" ? PlanWriter.Plot(source,plans) :
                op=="titleDwg" ? PlanWriter.Titles(source,plans) :
                op=="revisionDwg" ? PlanWriter.Revision(source,plans) :
                op=="redlineDwg" ? PlanWriter.Redlines(source,plans) : PlanWriter.Write(source, plans);
            var reply = new SavedReply { Browser = browser, Request = request, Age = Stopwatch.StartNew(),
                Result = result, Lifetime = JobDeadline(op,plans) };
            lock (undelivered)
            {
                if (undelivered.Count >= 8) undelivered.RemoveAt(0);
                undelivered.Add(reply);
            }
            return reply;
        }

        public CadServer(string pairingPath, Action<string> log)
        {
            this.pairingPath = pairingPath;
            this.log = log;
        }

        public void Start()
        {
            listener.ExclusiveAddressUse = true;
            listener.Start(12);
            new Thread(Accept) { IsBackground = true }.Start();
        }

        public void Dispose()
        {
            stopped = true;
            listener.Stop();
            lock (clients) foreach (var client in clients) client.Close();
        }

        void Notify(string message)
        {
            if (!stopped && log != null)
                try { log(message); } catch (InvalidOperationException) { }
        }

        void Accept()
        {
            while (!stopped)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (ObjectDisposedException) { return; }
                catch (InvalidOperationException) { return; }
                catch (SocketException) { if (!stopped) Thread.Sleep(100); continue; }
                lock (clients)
                {
                    if (stopped || clients.Count >= 12) { client.Close(); continue; }
                    clients.Add(client);
                }
                ThreadPool.QueueUserWorkItem(Serve, client);
            }
        }

        void Serve(object state)
        {
            var client = (TcpClient)state;
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 10000;
                client.NoDelay = true;
                Handle(client);
            }
            catch (Exception) { /* A disconnected client receives no further records. */ }
            finally
            {
                lock (clients) clients.Remove(client);
                client.Close();
            }
        }

        static void Write(NetworkStream stream, string text)
        {
            byte[] bytes = Utf8.GetBytes(text);
            stream.Write(bytes, 0, bytes.Length);
        }

        // A streamed response is delimited by the connection close. The client
        // requires a final NDJSON result, so an interrupted scan is never valid.
        static void Reply(NetworkStream stream, string status, object body, bool cors)
        {
            string header = "HTTP/1.1 " + status + "\r\nConnection: close\r\nCache-Control: no-store\r\n" +
                "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'\r\n";
            if (cors) header += "Access-Control-Allow-Origin: " + Origin + "\r\nVary: Origin\r\n";
            if (status == "204 No Content")
                header += "Access-Control-Allow-Methods: POST\r\nAccess-Control-Allow-Headers: content-type,x-lv-browser\r\n" +
                          "Access-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n";
            else if (body == null) header += "Content-Type: application/x-ndjson; charset=utf-8\r\n";
            else
            {
                string json = new JavaScriptSerializer().Serialize(body);
                header += "Content-Type: application/json; charset=utf-8\r\nContent-Length: " +
                    Utf8.GetByteCount(json).ToString(CultureInfo.InvariantCulture) + "\r\n\r\n" + json;
                Write(stream, header);
                return;
            }
            Write(stream, header + "\r\n");
        }

        static string[] ReadHeader(Stream input, Stopwatch clock)
        {
            byte[] bytes = new byte[8192];
            for (int i = 0; i < bytes.Length && clock.ElapsedMilliseconds < 10000; ++i)
            {
                int next = input.ReadByte();
                if ((next < 32 && next != 10 && next != 13) || next > 126) return null;
                bytes[i] = (byte)next;
                if (i >= 3 && next == 10 && bytes[i-1] == 13 && bytes[i-2] == 10 && bytes[i-3] == 13)
                    return Encoding.ASCII.GetString(bytes, 0, i-3).Split(new[] { "\r\n" }, StringSplitOptions.None);
            }
            return null;
        }

        static string Field(Dictionary<string,string> headers, string name)
        {
            string value;
            return headers.TryGetValue(name, out value) ? value : "";
        }

        bool Paired(string key, bool allowNew)
        {
            lock (pairingLock)
            {
                if (allowNew)
                {
                    try
                    {
                        using (var file = new FileStream(pairingPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        {
                            var bytes = Encoding.ASCII.GetBytes(key);
                            file.Write(bytes, 0, bytes.Length);
                        }
                        return true;
                    }
                    catch (IOException) { }
                }
                var info = new FileInfo(pairingPath);
                if (!info.Exists || info.Length != 64 || (info.Attributes & FileAttributes.ReparsePoint) != 0) return false;
                return File.ReadAllText(pairingPath, Utf8) == key;
            }
        }

        static string Value(Dictionary<string,object> data, string key)
        {
            object raw;
            return data.TryGetValue(key, out raw) ? raw as string : null;
        }

        internal static bool Drawing(string name)
        {
            return name != null && name.Length > 4 && name.Length <= 255 &&
                name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && name.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase);
        }

        static bool PlanList(object[] plans)
        {
            if (plans == null || plans.Length < 1 || plans.Length > 2) return false;
            for (int i = 0; i < plans.Length; i++)
            {
                var row = plans[i] as Dictionary<string,object>;
                if (row == null) return false;
                string plan = Value(row, "plan");
                if (plan != "A" && plan != "B") return false;
                if (plans.Length == 2 && plan != (i == 0 ? "A" : "B")) return false;
            }
            return true;
        }

        void Handle(TcpClient client)
        {
            var clock = Stopwatch.StartNew();
            NetworkStream stream = client.GetStream();
            var input = new BufferedStream(stream, 4096);
            string[] lines = ReadHeader(input, clock);
            if (lines == null || lines.Length > 80) return;
            string[] parts = lines[0].Split(' ');
            if (parts.Length != 3 || parts[2] != "HTTP/1.1" ||
                (parts[1] != "/v1/cad" && parts[1] != "/v1/status")) return;
            var headers = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 1; i < lines.Length; ++i)
            {
                int colon = lines[i].IndexOf(':');
                if (colon <= 0 || lines[i].IndexOfAny(new[] { '\r', '\n' }) >= 0) return;
                string key = lines[i].Substring(0, colon);
                if (!Regex.IsMatch(key, @"\A[A-Za-z0-9-]+\z") || headers.ContainsKey(key)) return;
                headers.Add(key, lines[i].Substring(colon + 1).Trim());
            }
            if (Field(headers, "Host") != "127.0.0.1:43878" || Field(headers, "Origin") != Origin ||
                headers.ContainsKey("Transfer-Encoding") || headers.ContainsKey("Content-Encoding") ||
                headers.ContainsKey("Expect") || headers.ContainsKey("Upgrade"))
            {
                Reply(stream, "403 Forbidden", new { error = "회사 사이트에서 접속하세요." }, false);
                return;
            }
            if (parts[0] == "OPTIONS")
            {
                if (Field(headers, "Access-Control-Request-Method") != "POST" ||
                    (headers.ContainsKey("Content-Length") && Field(headers, "Content-Length") != "0")) return;
                Reply(stream, "204 No Content", null, true);
                return;
            }
            int length;
            string browser = Field(headers, "X-LV-Browser");
            if (parts[0] != "POST" || Field(headers, "Content-Type") != "application/json" ||
                !Regex.IsMatch(browser, @"\A[a-f0-9]{64}\z") ||
                !Int32.TryParse(Field(headers, "Content-Length"), NumberStyles.None, CultureInfo.InvariantCulture, out length) ||
                length < 2 || length > (parts[1] == "/v1/cad" ? MaxRevisionInput : 2048))
            {
                Reply(stream, "400 Bad Request", new { error = "요청 형식을 확인하세요." }, true);
                return;
            }
            // Only an already paired browser can submit the larger geometry payload.
            if (length > MaxWriteInput && !Paired(browser,false))
            {
                Reply(stream, "403 Forbidden", new { error = "처음 연결한 브라우저에서 다시 시도하세요." }, true);
                return;
            }
            byte[] body = new byte[length];
            for (int pos = 0; pos < length;)
            {
                if (clock.ElapsedMilliseconds > 15000) return;
                int n = input.Read(body, pos, length - pos);
                if (n <= 0) return;
                pos += n;
            }
            string op, name, scope, request;
            object[] plans = null;
            bool status = parts[1] == "/v1/status";
            try
            {
                var parser = new JavaScriptSerializer { MaxJsonLength = MaxRevisionInput, RecursionLimit = 10 };
                request = Utf8.GetString(body);
                var job = parser.DeserializeObject(request) as Dictionary<string,object>;
                if (job == null) throw new FormatException();
                op = Value(job, "op");
                bool sheets = op == "titleDwg" || op == "plotDwg" || op == "preflightDwg";
                if (length > (op=="preflightDwg" ? MaxPreflightInput : sheets ? MaxTitleInput :
                              op=="revisionDwg" ? MaxRevisionInput : MaxWriteInput))
                    throw new FormatException();
                bool write = op == "planDwg" || op == "redlineDwg" || op == "revisionDwg" || sheets;
                name = Value(job, write ? "source" : "name");
                scope = Value(job, "scope");
                bool list = op == "list" && job.Count == 1;
                bool scan = job.Count == 3 && Drawing(name) &&
                    ((op == "scan" && (scope == "model" || scope == "selection")) ||
                     (op == "revisionScan" && scope == "model"));
                if (write)
                {
                    object raw;
                    if (status || job.Count != 3 || !Drawing(name) || !job.TryGetValue("plans", out raw) ||
                        (plans = raw as object[]) == null) throw new FormatException();
                    if(op=="revisionDwg"||sheets){
                        if(plans.Length!=2)throw new FormatException();
                    }else if(op=="redlineDwg"){
                        if(plans.Length<1||plans.Length>8)throw new FormatException();
                    }else if(!PlanList(plans))throw new FormatException();
                }
                else if (length > 2048 || (status ? job.Count != 0 : !(list || scan))) throw new FormatException();
            }
            catch (Exception)
            {
                Reply(stream, "400 Bad Request", new { error = "열린 도면과 범위를 확인하세요." }, true);
                return;
            }
            if (!Paired(browser, plans == null))
            {
                Reply(stream, "403 Forbidden", new { error = "처음 연결한 브라우저에서 다시 시도하세요." }, true);
                return;
            }
            if (status)
            {
                Reply(stream, "200 OK", new { version = 1, cad = 1, planDwg = 1, titleDwg = 1, plotDwg = 1,
                    preflightDwg = 1, busy = Volatile.Read(ref busy) != 0 }, true);
                return;
            }
            if (Interlocked.CompareExchange(ref busy, plans == null ? 1 : 2, 0) != 0)
            {
                Reply(stream, "409 Conflict", new { error = "진행 중인 CAD 작업이 끝난 뒤 다시 시도하세요." }, true);
                return;
            }
            RunCad(client, stream, op, name, scope, browser, request, plans);
        }

        void RunCad(TcpClient client, NetworkStream stream, string op, string name, string scope,
                    string browser, string request, object[] plans)
        {
            // COM can block while a modal window is open. The HTTP worker must
            // still return a timeout, without letting a second call overlap it.
            var cancel = new CancellationTokenSource();
            var queue = new BlockingCollection<object>(16);
            Action<object> emit = record => queue.Add(record, cancel.Token);
            bool writing = plans != null;
            SavedReply saved = null;
            var worker = new Thread(delegate()
            {
                try
                {
                    if (writing)
                    {
                        cancel.Token.ThrowIfCancellationRequested();
                        saved = SavePlans(browser, request, name, plans, op);
                        emit(saved.Result);
                    }
                    else emit(CadReader.Read(op, name, scope, emit));
                }
                catch (OperationCanceledException) { }
                catch (Exception) { queue.TryAdd(new { kind = "error", code = writing ? "write" : "read" }); }
                finally
                {
                    queue.CompleteAdding();
                    Interlocked.Exchange(ref busy, 0);
                }
            });
            try
            {
                worker.IsBackground = !writing;
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
            }
            catch { Interlocked.Exchange(ref busy, 0); throw; }

            try
            {
                Notify(op=="preflightDwg" ? "주석 겹침과 잘림 검토 및 PDF 출력 중" :
                    op=="plotDwg" ? "표준 도곽 DWG 작성 및 PDF 일괄 출력 중" :
                    op=="titleDwg" ? "표준 도곽과 표제란을 적용한 DWG 사본 생성 및 검증 중" :
                    op=="revisionDwg" ? "다층 개정 비교 사본 생성 및 검증 중" :
                    writing ? "평면 DWG 사본 생성 및 대조 중" : op == "list" ? "열린 도면 목록 조회 중" : "도면과 면적 읽는 중");
                Reply(stream, "200 OK", null, true);
                var serializer = new JavaScriptSerializer { MaxJsonLength = MaxOutput, RecursionLimit = 12 };
                var clock = Stopwatch.StartNew();
                long last = 0, keepAlive = 0, limit = JobDeadline(op,plans);
                bool keepConnection=op=="preflightDwg"||(op=="planDwg"&&Linked(plans));
                int bytes = 0;
                string message = "연결 대기 중";
                while (!queue.IsCompleted)
                {
                    if (stopped || client.Client.Poll(0, SelectMode.SelectRead)) return;
                    if (clock.ElapsedMilliseconds > limit || (!writing && clock.ElapsedMilliseconds - last > 45000))
                    {
                        Write(stream, "{\"kind\":\"error\",\"code\":\"timeout\"}\n");
                        Notify(writing ? "저장 응답 지연 · 재요청 전 사본 폴더를 확인하세요" : "응답 지연 · CAD 작업 상태를 확인하세요");
                        return;
                    }
                    object record;
                    if (!queue.TryTake(out record, 300))
                    {
                        // Keep the single NDJSON result line valid while the
                        // CAD host reopens and verifies a large batch.
                        if (keepConnection && clock.ElapsedMilliseconds-keepAlive>30000)
                        {
                            Write(stream, " ");
                            keepAlive = clock.ElapsedMilliseconds;
                        }
                        continue;
                    }
                    last = clock.ElapsedMilliseconds;
                    string line = serializer.Serialize(record) + "\n";
                    bytes += Utf8.GetByteCount(line);
                    if (bytes > MaxOutput)
                    {
                        Write(stream, "{\"kind\":\"error\",\"code\":\"limit\"}\n");
                        Notify("조회 범위를 줄여 주세요");
                        return;
                    }
                    Write(stream, line);
                    if (saved != null) lock (undelivered) undelivered.Remove(saved);
                    if (line.Contains("\"kind\":\"dwg\"")) message = "평면 DWG 사본 저장 및 대조 완료";
                    if (line.Contains("\"kind\":\"redlines\"")) message = "검토 DWG 사본 저장 및 재개방 검증 완료";
                    if (line.Contains("\"kind\":\"revision\"")) message = "다층 개정 비교 DWG 저장 및 재개방 검증 완료";
                    if (line.Contains("\"kind\":\"titles\"")) message = "표준 도곽 DWG 저장 및 재개방 검증 완료";
                    if (line.Contains("\"kind\":\"plot\"")) message = "표준 도곽 DWG 검증 및 PDF 일괄 출력 완료";
                    if (line.Contains("\"kind\":\"preflight\"")) message = "출력 전 검토와 DWG 사본 검증 및 PDF 출력 완료";
                    if (line.Contains("\"kind\":\"error\"")) message = "CAD 상태를 확인하세요";
                    if (line.Contains("\"kind\":\"result\"")) message = "도면 분석 완료";
                    if (line.Contains("\"kind\":\"list\"")) message = "도면 목록 조회 완료";
                }
                Notify(message);
            }
            finally { cancel.Cancel(); }
        }
    }
}
