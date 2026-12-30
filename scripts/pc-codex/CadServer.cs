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
        int busy;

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

        bool Paired(string key)
        {
            lock (pairingLock)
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
                catch (IOException)
                {
                    var info = new FileInfo(pairingPath);
                    if (!info.Exists || info.Length != 64 || (info.Attributes & FileAttributes.ReparsePoint) != 0) return false;
                    return File.ReadAllText(pairingPath, Utf8) == key;
                }
            }
        }

        static string Value(Dictionary<string,object> data, string key)
        {
            object raw;
            return data.TryGetValue(key, out raw) ? raw as string : null;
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
                length < 2 || length > 2048)
            {
                Reply(stream, "400 Bad Request", new { error = "요청 형식을 확인하세요." }, true);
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
            string op, name, scope;
            bool status = parts[1] == "/v1/status";
            try
            {
                var parser = new JavaScriptSerializer { MaxJsonLength = 2048, RecursionLimit = 4 };
                var job = parser.DeserializeObject(Utf8.GetString(body)) as Dictionary<string,object>;
                if (job == null) throw new FormatException();
                op = Value(job, "op");
                name = Value(job, "name");
                scope = Value(job, "scope");
                bool list = op == "list" && job.Count == 1;
                bool scan = op == "scan" && job.Count == 3 && (scope == "model" || scope == "selection") &&
                    name != null && name.Length <= 255 && name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
                    name.Length > 4 && name.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase);
                if (status ? job.Count != 0 : !(list || scan)) throw new FormatException();
            }
            catch (Exception)
            {
                Reply(stream, "400 Bad Request", new { error = "열린 도면과 범위를 확인하세요." }, true);
                return;
            }
            if (!Paired(browser))
            {
                Reply(stream, "403 Forbidden", new { error = "처음 연결한 브라우저에서 다시 시도하세요." }, true);
                return;
            }
            if (status)
            {
                Reply(stream, "200 OK", new { version = 1, cad = 1, busy = Volatile.Read(ref busy) != 0 }, true);
                return;
            }
            if (Interlocked.CompareExchange(ref busy, 1, 0) != 0)
            {
                Reply(stream, "409 Conflict", new { error = "진행 중인 CAD 조회가 끝난 뒤 다시 시도하세요." }, true);
                return;
            }
            ReadCad(client, stream, op, name, scope);
        }

        void ReadCad(TcpClient client, NetworkStream stream, string op, string name, string scope)
        {
            // COM can block while a modal window is open. The HTTP worker must
            // still return a timeout, without letting a second call overlap it.
            var cancel = new CancellationTokenSource();
            var queue = new BlockingCollection<object>(16);
            Action<object> emit = record => queue.Add(record, cancel.Token);
            var worker = new Thread(delegate()
            {
                try { emit(CadReader.Read(op, name, scope, emit)); }
                catch (OperationCanceledException) { }
                catch (Exception) { queue.TryAdd(new { kind = "error", code = "read" }); }
                finally
                {
                    queue.CompleteAdding();
                    Interlocked.Exchange(ref busy, 0);
                }
            });
            try
            {
                worker.IsBackground = true;
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
            }
            catch { Interlocked.Exchange(ref busy, 0); throw; }

            try
            {
                Notify(op == "list" ? "열린 도면 목록 조회 중" : "도면과 면적 읽는 중");
                Reply(stream, "200 OK", null, true);
                var serializer = new JavaScriptSerializer { MaxJsonLength = MaxOutput, RecursionLimit = 12 };
                var clock = Stopwatch.StartNew();
                long last = 0, limit = op == "list" ? 25000 : 900000;
                int bytes = 0;
                string message = "연결 대기 중";
                while (!queue.IsCompleted)
                {
                    if (stopped || client.Client.Poll(0, SelectMode.SelectRead)) return;
                    if (clock.ElapsedMilliseconds > limit || clock.ElapsedMilliseconds - last > 45000)
                    {
                        Write(stream, "{\"kind\":\"error\",\"code\":\"timeout\"}\n");
                        Notify("응답 지연 · CAD 작업 상태를 확인하세요");
                        return;
                    }
                    object record;
                    if (!queue.TryTake(out record, 300)) continue;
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
