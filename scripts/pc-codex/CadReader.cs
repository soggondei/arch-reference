using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace LvLab
{
    // Called only on the connector's STA thread. No document activation, command
    // execution, selection mutation or external references. A read-only
    // fingerprint binds eligible detail scans to the on-disk drawing.
    internal static class CadReader
    {
        private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
        private static readonly Regex DrawingName = new Regex(
            @"^[^\\/:*?""<>|\x00-\x1f]+\.dwg\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex Handle = new Regex(@"^[0-9a-fA-F]{1,32}\z");
        private static readonly Regex Prefix = new Regex(
            @"^(?:Ac|Zc|Zx|Od)Db", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        // Only a sampling priority. Layer names alone never prove a match.
        private static readonly Regex BoundaryLayer = new Regex(
            @"면적|구적|건폐|용적|산정|산출|외곽|경계|공제|산입|대지|area|footprint|boundary|(?:^|[^a-z])(?:gfa|far|bcr|site|lot|parcel)(?:$|[^a-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex WallLayer = new Regex(
            @"기존[-_.]?rc|rc[-_.]?벽|신설벽|외벽|벽체|외곽|외부부속|외장|마감|돌출부|기둥|구조기호|철골기호|건축면적|수평투영|(?:^|[^a-z])(?:wal|walls?|ewall|awall|exwall|extwall|fin|clad(?:ding)?|facade|outline|footprint|bcr|col(?:umn)?|pillar|stl[-_.]gir)(?:$|[^a-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex AnnotationLayer = new Regex(
            @"문자|치수|인출|축선|중심|보조선|해치|철거|한계선|지정선|건축선|후퇴|이격|(?:^|[^a-z])(?:dim|defpoints?|hatch|text|center|grid|axis|frame|note|setback|demo|limit)(?:$|[^a-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private static readonly Regex ReviewLayer = new Regex(
            @"^LV6(?:15|16)[-_]|도곽|표제란|검토표|검토선|개정구름|(?:^|[^a-z])(?:anno|annotation|leader|title|revcloud|review|markups?|txt|dims)(?:$|[^a-z])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private static bool ValidName(string name)
        {
            return !String.IsNullOrEmpty(name) && name.Length <= 255 && DrawingName.IsMatch(name);
        }

        private static object Error(string code) { return new { kind = "error", code }; }
        // Keep the existing error code for older clients. A bounded reason
        // distinguishes a real source change from a verification failure.
        private static object Changed(string reason) { return new { kind = "error", code = "changed", reason }; }
        private static bool Busy(Exception e)
        {
            int hr = e.GetBaseException().HResult;
            return hr == unchecked((int)0x80010001) || hr == unchecked((int)0x8001010A);
        }

        public static object Read(string op, string name, string scope, Action<object> progress)
        {
            bool listing = op == "list";
            bool revision = op == "revisionScan" && scope == "model";
            if (!listing && ((!revision && op != "scan") || !ValidName(name) || (scope != "model" && scope != "selection")))
                return Error("read");
            dynamic app;
            try { app = Marshal.GetActiveObject("ZYXCAD.Application"); }
            catch (Exception e) { return Error(Busy(e) ? "busy" : "offline"); }

            try
            {
                dynamic docs = app.Documents;
                int count = (int)docs.Count;
                if (count > 1000) return Error("limit");
                var names = new List<object>();
                object document = null;
                for (int i = 0; i < count; i++)
                {
                    dynamic candidate = docs.Item(i);
                    string title = (string)candidate.Name;
                    if (!ValidName(title)) continue;
                    if (listing) names.Add(new { name = title });
                    else if (String.Equals(name, title, StringComparison.Ordinal))
                    {
                        if (document != null) return Error("missing");
                        document = candidate;
                    }
                }
                if (listing)
                {
                    string active = count == 0 ? "" : (string)app.ActiveDocument.Name;
                    return new { kind = "list", active = ValidName(active) ? active : "", documents = names };
                }
                if (document == null) return Error("missing");
                Action<object> emit = progress ?? delegate(object record) { };
                return revision ? ScanCore(document,name,scope,emit,true) : Scan(document,name,scope,emit);
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception e) { return Error(Busy(e) ? "busy" : "read"); }
        }

        private static object Variable(dynamic doc, string key)
        {
            try { return doc.GetVariable(key); }
            catch (Exception e) { if (Busy(e)) throw; return null; }
        }

        private static string Seed(object value)
        {
            Array values = value as Array;
            if (values == null) return Convert.ToString(value, Invariant);
            var parts = new List<string>();
            foreach (object piece in values) parts.Add(Convert.ToString(piece, Invariant));
            return String.Join(",", parts);
        }

        private sealed class Snapshot
        {
            internal readonly int? Units;
            private readonly string seed, modified;
            private readonly bool saved;
            private readonly int modelCount;
            private readonly string backgroundPath;
            internal string RecheckReason { get; private set; }
            internal bool Background { get { return !String.IsNullOrEmpty(backgroundPath); } }

            private static string BackgroundPath(dynamic doc)
            {
                try { return (bool)doc.Active ? null : (string)doc.FullName; }
                catch (Exception e) { if (Busy(e)) throw; return null; }
            }

            internal Snapshot(object document)
            {
                dynamic doc = document;
                object units = Variable(document, "INSUNITS");
                int code = units == null ? -1 : Convert.ToInt32(units, Invariant);
                Units = code < 0 || code > 65535 ? (int?)null : code;
                seed = Seed(Variable(document, "HANDSEED"));
                modified = Seed(Variable(document, "DBMOD"));
                saved = (bool)doc.Saved;
                modelCount = (int)doc.ModelSpace.Count;
                if (saved) backgroundPath = BackgroundPath(document);
            }

            internal string Check(object document, object entities, string name, int count, bool selection, bool canRepeat)
            {
                dynamic doc = document, objects = entities;
                if (!String.Equals((string)doc.Name, name, StringComparison.Ordinal)) return "name";
                if ((int)objects.Count != count) return "count";
                if (selection && (!(bool)doc.Active || (int)doc.ActiveSpace != 1 ||
                    (int)doc.PickfirstSelectionSet.Count != count)) return "selection";
                var next = new Snapshot(document);
                if (Units != next.Units) return "units";
                if (saved != next.saved) return "saved";
                if (modelCount != next.modelCount) return "count";
                if (canRepeat && !String.Equals(backgroundPath, next.backgroundPath, StringComparison.OrdinalIgnoreCase))
                    return "source";
                string change = seed != next.seed ? "seed" : modified != next.modified ? "dbmod" : null;
                if (change == null || !canRepeat) return change;
                // A background document's GetVariable may reflect another
                // tab's state. Never ignore that signal: require a second
                // complete, identical read and unchanged on-disk source.
                RecheckReason = change;
                return null;
            }
        }

        internal static string EntityKind(dynamic entity, out int stride)
        {
            stride = 0;
            // ObjectName works on generic entity dispatches as well as typed
            // interfaces. Explicitly exclude 3D polylines, arcs and blocks.
            string cls = null;
            try { cls = (string)entity.ObjectName; }
            catch (Exception e) { if (Busy(e)) throw; }
            if (!String.IsNullOrEmpty(cls))
            {
                switch (Prefix.Replace(cls, "").ToLowerInvariant())
                {
                    case "line": return "line";
                    case "circle": return "circle";
                    case "ellipse": return "ellipse";
                    case "hatch": return "hatch";
                    case "region": return "region";
                    case "2dpolyline": stride = 3; return "polyline";
                    case "lwpolyline": case "polyline": stride = 2; return "polyline";
                    case "mtext": case "text": return "text";
                    case "3dpolyline": case "arc": case "blockreference": return null;
                }
            }
            // Numeric fallback for other ZYXCAD class prefixes and proxies.
            switch ((int)entity.EntityType)
            {
                case 8: return "circle";
                case 16: return "ellipse";
                case 17: return "hatch";
                case 19: return "line";
                case 21: case 32: return "text";
                case 23: stride = 3; return "polyline";
                case 24: stride = 2; return "polyline";
                case 28: return "region";
                default: return null;
            }
        }

        private static string Label(string text)
        {
            if (String.IsNullOrEmpty(text) || text.Length > 512) return "";
            if (Regex.IsMatch(text, @"%<|[A-Za-z]:[\\/]|\\\\|://")) return "";
            text = Regex.Replace(text, @"\\S2\^\s*;", "\u00b2");
            text = Regex.Replace(text, @"\\[AaCcFfHhQqTtWp][^;\\]{0,255};", "");
            text = Regex.Replace(text, @"\\[LlOoKk]|%%[uUoO]|[{}]", "");
            text = Regex.Replace(text, @"\\[PX~]|[\x00-\x1f]", " ");
            if (text.Contains("\\") || text.Contains("%%") || text.Contains("%<") || text.Contains("://")) return "";
            return text.Trim();
        }

        private static double[] Extents(dynamic entity, out bool flat)
        {
            flat = false;
            // Extents locate shapes and cross-check geometry. They never supply Area.
            try
            {
                object a, b;
                entity.GetBoundingBox(out a, out b);
                Array lo = a as Array, hi = b as Array;
                if (lo == null || hi == null || lo.Length < 2 || hi.Length < 2) return null;
                int i = lo.GetLowerBound(0), j = hi.GetLowerBound(0);
                var bounds = new[] { Convert.ToDouble(lo.GetValue(i), Invariant),
                    Convert.ToDouble(lo.GetValue(i + 1), Invariant), Convert.ToDouble(hi.GetValue(j), Invariant),
                    Convert.ToDouble(hi.GetValue(j + 1), Invariant) };
                foreach (double n in bounds) if (!(Math.Abs(n) < 1e18)) return null;
                flat = lo.Length == 3 && hi.Length == 3 &&
                    lo.GetValue(i + 2) is double && hi.GetValue(j + 2) is double &&
                    (double)lo.GetValue(i + 2) == 0 && (double)hi.GetValue(j + 2) == 0;
                return bounds[0] < bounds[2] && bounds[1] < bounds[3] ? bounds : null;
            }
            catch (Exception e) { if (Busy(e)) throw; return null; }
        }

        private static double[] Numbers(object value, int min, int max)
        {
            Array data = value as Array;
            if (data == null || data.Rank != 1 || data.Length < min || data.Length > max) return null;
            int start = data.GetLowerBound(0);
            var result = new double[data.Length];
            for (int i = 0; i < result.Length; i++)
            {
                object item = data.GetValue(start + i);
                if (!(item is double) || !(Math.Abs((double)item) < 1e18)) return null;
                result[i] = (double)item;
            }
            return result;
        }

        private static double[] TextPosition(dynamic entity)
        {
            try
            {
                double[] p = Numbers((object)entity.InsertionPoint, 2, 3);
                return p == null ? null : new[] { p[0], p[1] };
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception) { return null; }
        }

        private static bool Consistent(double[] bounds, double area, double left, double bottom,
            double right, double top, double computed)
        {
            double tolerance = 1e-8 * Math.Max(1, Math.Max(right - left, top - bottom));
            return Math.Abs(left - bounds[0]) <= tolerance && Math.Abs(bottom - bounds[1]) <= tolerance &&
                Math.Abs(right - bounds[2]) <= tolerance && Math.Abs(top - bounds[3]) <= tolerance &&
                Math.Abs(area - computed) <= area * 1e-8;
        }

        // Only optional geometry is budgeted. Missing evidence never drops a
        // shape or substitutes a computed value for the CAD-supplied area.
        private static object Shape(dynamic entity, string handle, string layer, string type, double area,
            double[] bounds, int stride, bool priority, ref int calls)
        {
            var basic = new { handle, layer, type, area, bounds };
            if (bounds == null || calls < 3 || (type != "polyline" && type != "circle")) return basic;
            try
            {
                // +Z OCS corresponds to WCS XY. With only XY in the payload we
                // cannot certify duplicates between different elevation planes.
                calls -= 3;
                double[] normal = Numbers((object)entity.Normal, 3, 3);
                if (normal == null || normal[0] != 0 || normal[1] != 0 || normal[2] != 1) return basic;
                if (type == "circle")
                {
                    double[] center = Numbers((object)entity.Center, 3, 3);
                    double r = (double)entity.Radius;
                    if (center == null || center[2] != 0 || !(r > 0 && r < 1e18)) return basic;
                    double x = center[0], y = center[1];
                    if (!Consistent(bounds, area, x - r, y - r, x + r, y + r, Math.PI * r * r)) return basic;
                    var circle = new[] { x, y, r };
                    return new { handle, layer, type, area, bounds, circle };
                }

                if ((double)entity.Elevation != 0) return basic;
                if (stride == 3)
                {
                    if (calls < 1) return basic;
                    calls--;
                    if ((int)entity.Type != 0) return basic;
                }
                int max = priority ? 48 : 8;
                double[] coords = Numbers((object)entity.Coordinates, stride * 3, stride * (max + 1));
                if (coords == null || coords.Length % stride != 0) return basic;
                int segments = coords.Length / stride, count = segments;
                int last = coords.Length - stride;
                if (coords[0] == coords[last] && coords[1] == coords[last + 1]) count--;
                if (count < 3 || count > max || segments > calls) return basic;
                var ring = new double[count][];
                double left = coords[0], bottom = coords[1], right = left, top = bottom;
                double twiceArea = 0;
                for (int i = 0; i < segments; i++)
                {
                    int j = stride * i;
                    if (stride == 3 && coords[j + 2] != 0) return basic;
                    if (i == count) break;
                    double x = coords[j], y = coords[j + 1];
                    int next = (i + 1) % count * stride;
                    if (x == coords[next] && y == coords[next + 1]) return basic;
                    ring[i] = new[] { x, y };
                    left = Math.Min(left, x); bottom = Math.Min(bottom, y);
                    right = Math.Max(right, x); top = Math.Max(top, y);
                    // Translate to the first vertex to avoid cancellation for survey coordinates.
                    twiceArea += (x - coords[0]) * (coords[next + 1] - coords[1])
                        - (y - coords[1]) * (coords[next] - coords[0]);
                }
                if (!Consistent(bounds, area, left, bottom, right, top, Math.Abs(twiceArea) / 2)) return basic;
                // Opposite bulges can cancel in the area sum, even with matching bounds.
                calls -= segments;
                for (int i = 0; i < segments; i++) if ((double)entity.GetBulge(i) != 0) return basic;
                return new { handle, layer, type, area, bounds, ring };
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception) { return basic; }
        }

        // Open linework is separate evidence. Never close a path, bridge a
        // gap, approximate a bulge by its chord, or include it in CAD areas.
        internal static double[][] OpenPath(dynamic entity, int stride, ref int calls)
        {
            if (calls < 4) return null;
            calls -= 4;
            double[] normal = Numbers((object)entity.Normal, 3, 3);
            if (normal == null || normal[0] != 0 || normal[1] != 0 || normal[2] != 1) return null;
            if (stride == 0)
            {
                double[] start = Numbers((object)entity.StartPoint, 3, 3);
                double[] end = Numbers((object)entity.EndPoint, 3, 3);
                if (start == null || end == null || start[2] != 0 || end[2] != 0 ||
                    (start[0] == end[0] && start[1] == end[1])) return null;
                return new[] { new[] { start[0], start[1] }, new[] { end[0], end[1] } };
            }
            if ((stride != 2 && stride != 3) || (double)entity.Elevation != 0 ||
                (stride == 3 && (int)entity.Type != 0)) return null;
            double[] coords = Numbers((object)entity.Coordinates, 2 * stride, 96 * stride);
            if (coords == null || coords.Length % stride != 0) return null;
            int count = coords.Length / stride;
            if (calls < count - 1) return null;
            calls -= count - 1;
            var result = new double[count][];
            for (int i = 0; i < count; i++)
            {
                int j = i * stride;
                if (stride == 3 && coords[j + 2] != 0) return null;
                if (i > 0 && (coords[j] == coords[j - stride] && coords[j + 1] == coords[j - stride + 1] ||
                    (double)entity.GetBulge(i - 1) != 0)) return null;
                result[i] = new[] { coords[j], coords[j + 1] };
            }
            return result;
        }

        private static object Scan(object document, string name, string scope, Action<object> progress)
        {
            return ScanCore(document,name,scope,progress,false);
        }

        private static object ScanCore(object document, string name, string scope, Action<object> progress, bool revision)
        {
            dynamic doc = document, model = doc.ModelSpace, objects = model;
            bool selection = scope == "selection";
            long modelId = 0;
            if (selection)
            {
                if (!(bool)doc.Active || (int)doc.ActiveSpace != 1) return Error("selection");
                modelId = (long)model.ObjectID;
                if (modelId == 0) return Error("selection");
                objects = doc.PickfirstSelectionSet;
            }
            int total = (int)objects.Count;
            if (total <= 0) return Error(selection ? "selection" : "empty");
            if (total > 100000) return Error("limit");
            var stamp = new Snapshot(document);
            int? units = stamp.Units;
            string fingerprint = !selection && units == 4 ? PlanWriter.Fingerprint(document) : null;
            progress(new { kind = "begin", name, scope, total, units });
            var elapsed = Stopwatch.StartNew();
            bool canRepeat = !selection && fingerprint != null && stamp.Background;
            string comparison = null;
            return ReadPass(document, (object)objects, name, scope, progress, stamp, fingerprint,
                total, modelId, canRepeat, elapsed, comparison,revision);
        }

        private static object ReadPass(object document, object collection, string name, string scope,
            Action<object> progress, Snapshot stamp, string fingerprint, int total, long modelId,
            bool canRepeat, Stopwatch elapsed, string comparison, bool revision)
        {
            dynamic doc = document, objects = collection;
            bool selection = scope == "selection";
            int? units = stamp.Units;
            string reason;
            var identities = canRepeat ? new List<string>(total) : null;
            var shapes = new List<object>();
            var texts = new List<object>();
            var openPaths = new List<object>();
            int openPathSkipped = 0, pathVertices = 0, pathCalls = revision ? 260000 : 18000;
            int maxPaths = revision ? 24000 : 3500, maxVertices = revision ? 120000 : 16000;
            var pathTime = new Stopwatch();
            var selected = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int failed = 0, omitted = 0, skippedOpen = 0, chars = 0;
            // Retain a separate COM call allowance for area boundaries even
            // when a drawing starts with thousands of symbols and fixtures.
            int normalCalls = revision ? 65000 : 3000, boundaryCalls = revision ? 24000 : 6000;
            Stopwatch pulse = Stopwatch.StartNew(), freshness = Stopwatch.StartNew();
            for (int i = 0; i < total; i++)
            {
                if (i > 0 && (i % 30 == 0 || pulse.ElapsedMilliseconds >= 2000))
                {
                    if (comparison == null) progress(new { kind = "progress", processed = i });
                    else progress(new { kind = "progress", processed = total, verifying = i });
                    pulse.Restart();
                }
                if (freshness.ElapsedMilliseconds >= 12000)
                {
                    reason = stamp.Check(document, collection, name, total, selection, canRepeat);
                    if (reason != null) return Changed(reason);
                    freshness.Restart();
                }
                dynamic entity = objects.Item(i);
                string handle = null;
                if (identities != null)
                {
                    // Include even unsupported entities in the identity check.
                    // Failure to read one must never permit a repeat.
                    try { handle = (string)entity.Handle; }
                    catch (Exception e) { if (Busy(e)) throw; }
                    if (handle == null || !Handle.IsMatch(handle)) identities = null;
                    else identities.Add(handle);
                }
                if (selection)
                {
                    if ((long)entity.OwnerID != modelId) return Error("selection");
                    handle = (string)entity.Handle;
                    selected.Add(handle);
                }
                bool readingPath = false;
                try
                {
                    int stride;
                    string type = EntityKind((object)entity, out stride);
                    if (type == null) continue;
                    if (type == "line" || (type == "polyline" && !(bool)entity.Closed))
                    {
                        if (type == "polyline") skippedOpen++;
                        readingPath = true;
                        // Do not spend the closed-geometry budget on wall or
                        // annotation layers. Leave time for the main scan.
                        if (pathCalls < 6 || pathTime.ElapsedMilliseconds >= (revision ? 540000 : 210000) ||
                            openPaths.Count >= maxPaths || pathVertices >= maxVertices)
                        { openPathSkipped++; omitted++; continue; }
                        pathTime.Start();
                        pathCalls--;
                        string pathLayer = (string)entity.Layer;
                        if (String.IsNullOrEmpty(pathLayer) || pathLayer.Length > 255)
                        { openPathSkipped++; omitted++; continue; }
                        string key = Regex.Replace(pathLayer, @"\s", "");
                        // Keep the measured dimension endpoints in the dedicated
                        // linked drawing. Other revision jobs ignore annotations.
                        bool linkDim=revision && name.StartsWith("LV-LAB_Link_",StringComparison.OrdinalIgnoreCase)
                            && pathLayer=="LV620-DIM";
                        if (!linkDim && (AnnotationLayer.IsMatch(key) || (revision ? ReviewLayer.IsMatch(key) : !WallLayer.IsMatch(key)))) continue;
                        pathCalls--;
                        handle = handle ?? (string)entity.Handle;
                        if (handle == null || !Handle.IsMatch(handle))
                        { openPathSkipped++; omitted++; continue; }
                        if (!seen.Add(handle)) return Changed("identity");
                        double[][] points = OpenPath((object)entity, stride, ref pathCalls);
                        if (points == null || pathVertices + points.Length > maxVertices)
                        { openPathSkipped++; omitted++; continue; }
                        pathVertices += points.Length;
                        openPaths.Add(new { handle, layer = pathLayer, points });
                        continue;
                    }
                    if (type == "ellipse")
                    {
                        double delta = (double)entity.EndParameter - (double)entity.StartParameter;
                        if (!(Math.Abs(delta - 2 * Math.PI) < 1e-10)) { skippedOpen++; continue; }
                    }
                    double area = 0;
                    string text = null;
                    if (type == "text")
                    {
                        if (texts.Count >= 6000) { omitted++; continue; }
                        text = Label((string)entity.TextString);
                        if (text.Length == 0 || chars + text.Length > 1000000) { omitted++; continue; }
                    }
                    else
                    {
                        if (shapes.Count >= 10000) { omitted++; continue; }
                        area = (double)entity.Area;
                        if (!(area > 0) || Double.IsInfinity(area)) { failed++; continue; }
                    }
                    handle = handle ?? (string)entity.Handle;
                    string layer = (string)entity.Layer;
                    if (handle == null || !Handle.IsMatch(handle) || String.IsNullOrEmpty(layer) || layer.Length > 255)
                    { failed++; continue; }
                    if (!seen.Add(handle)) return Changed("identity");
                    if (type == "text")
                    {
                        chars += text.Length;
                        double[] position = TextPosition((object)entity);
                        if (position == null) texts.Add(new { handle, layer, text });
                        else texts.Add(new { handle, layer, text, position });
                    }
                    else
                    {
                        bool flat;
                        double[] bounds = Extents((object)entity, out flat);
                        if (flat && bounds != null && type == "hatch")
                            shapes.Add(new { handle, layer, type, area, bounds, flat });
                        else if (BoundaryLayer.IsMatch(layer))
                            shapes.Add(Shape((object)entity, handle, layer, type, area, bounds, stride, true, ref boundaryCalls));
                        else
                            shapes.Add(Shape((object)entity, handle, layer, type, area, bounds, stride, revision, ref normalCalls));
                    }
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception e)
                {
                    if (Busy(e)) return Error("busy");
                    if (readingPath) { openPathSkipped++; omitted++; }
                    else failed++;
                }
                finally { if (readingPath) pathTime.Stop(); }
            }
            reason = stamp.Check(document, collection, name, total, selection, canRepeat);
            if (reason != null) return Changed(reason);
            if (selection)
            {
                // Count can stay unchanged when the user replaces a selection.
                dynamic current = doc.PickfirstSelectionSet;
                for (int i = 0; i < total; i++)
                {
                    if ((string)current.Item(i).Handle != selected[i]) return Changed("selection");
                    if (pulse.ElapsedMilliseconds >= 2000)
                    {
                        progress(new { kind = "progress", processed = total });
                        pulse.Restart();
                    }
                }
                reason = stamp.Check(document, collection, name, total, true, false);
                if (reason != null) return Changed(reason);
            }
            if (fingerprint != null && fingerprint != PlanWriter.Fingerprint(document)) return Changed("source");
            if (stamp.RecheckReason != null)
            {
                if (failed != 0 || omitted != 0 || identities == null || identities.Count != total ||
                    new HashSet<string>(identities, StringComparer.OrdinalIgnoreCase).Count != total)
                    return Changed("incomplete");
                var serializer = new JavaScriptSerializer { MaxJsonLength = 24*1024*1024, RecursionLimit = 12 };
                string evidence = serializer.Serialize(new { identities, shapes, texts, openPaths, skippedOpen });
                if (comparison == null)
                {
                    // Reserve time for the second read inside the server's 900 s deadline.
                    if (elapsed.ElapsedMilliseconds > 400000) return Changed(stamp.RecheckReason);
                    progress(new { kind = "progress", processed = total, verifying = 0 });
                    object fresh = doc.ModelSpace;
                    reason = stamp.Check(document, fresh, name, total, false, true);
                    if (reason != null) return Changed(reason);
                    return ReadPass(document, fresh, name, scope, progress, stamp, fingerprint,
                        total, modelId, true, elapsed, evidence,revision);
                }
                if (!String.Equals(comparison, evidence, StringComparison.Ordinal)) return Changed("data");
            }
            return new { kind = "result", name, scope, total, units, shapes, texts, openPaths, openPathSkipped, skippedOpen, failed, omitted, stamp = fingerprint,
                revalidated = comparison != null, revalidationReason = stamp.RecheckReason,
                readAt = DateTime.UtcNow.ToString("o", Invariant) };
        }
    }
}
