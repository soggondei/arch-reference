using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace LvLab
{
    // Called only on the connector's STA thread. No document activation, command
    // execution, selection mutation, external references or file access.
    internal static class CadReader
    {
        private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
        private static readonly Regex DrawingName = new Regex(
            @"^[^\\/:*?""<>|\x00-\x1f]+\.dwg\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex Handle = new Regex(@"^[0-9a-fA-F]{1,32}\z");
        private static readonly Regex Prefix = new Regex(
            @"^(?:Ac|Zc|Zx|Od)Db", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        private static bool ValidName(string name)
        {
            return !String.IsNullOrEmpty(name) && name.Length <= 255 && DrawingName.IsMatch(name);
        }

        private static object Error(string code) { return new { kind = "error", code }; }
        private static bool Busy(Exception e)
        {
            int hr = e.GetBaseException().HResult;
            return hr == unchecked((int)0x80010001) || hr == unchecked((int)0x8001010A);
        }

        public static object Read(string op, string name, string scope, Action<object> progress)
        {
            bool listing = op == "list";
            if (!listing && (op != "scan" || !ValidName(name) || (scope != "model" && scope != "selection")))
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
                return Scan(document, name, scope, progress ?? delegate(object record) { });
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
            }

            internal bool Current(object document, object entities, string name, int count, bool selection)
            {
                dynamic doc = document, objects = entities;
                if (!String.Equals((string)doc.Name, name, StringComparison.Ordinal) || (int)objects.Count != count)
                    return false;
                if (selection && (!(bool)doc.Active || (int)doc.ActiveSpace != 1 ||
                    (int)doc.PickfirstSelectionSet.Count != count)) return false;
                var next = new Snapshot(document);
                return Units == next.Units && seed == next.seed && modified == next.modified &&
                    saved == next.saved && modelCount == next.modelCount;
            }
        }

        private static string EntityKind(dynamic entity)
        {
            // ObjectName works on generic entity dispatches as well as typed
            // interfaces. Explicitly exclude 3D polylines, arcs and blocks.
            string cls = null;
            try { cls = (string)entity.ObjectName; }
            catch (Exception e) { if (Busy(e)) throw; }
            if (!String.IsNullOrEmpty(cls))
            {
                switch (Prefix.Replace(cls, "").ToLowerInvariant())
                {
                    case "circle": return "circle";
                    case "ellipse": return "ellipse";
                    case "hatch": return "hatch";
                    case "region": return "region";
                    case "2dpolyline": case "lwpolyline": case "polyline": return "polyline";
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
                case 21: case 32: return "text";
                case 23: case 24: return "polyline";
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

        private static double[] Extents(dynamic entity)
        {
            // Extents are optional and used only to locate a shape on screen.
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
                return bounds[0] < bounds[2] && bounds[1] < bounds[3] ? bounds : null;
            }
            catch (Exception e) { if (Busy(e)) throw; return null; }
        }

        private static object Scan(object document, string name, string scope, Action<object> progress)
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
            progress(new { kind = "begin", name, scope, total, units });
            var shapes = new List<object>();
            var texts = new List<object>();
            var selected = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int failed = 0, omitted = 0, skippedOpen = 0, chars = 0;
            Stopwatch pulse = Stopwatch.StartNew(), freshness = Stopwatch.StartNew();
            for (int i = 0; i < total; i++)
            {
                if (i > 0 && (i % 30 == 0 || pulse.ElapsedMilliseconds >= 2000))
                {
                    progress(new { kind = "progress", processed = i });
                    pulse.Restart();
                }
                if (freshness.ElapsedMilliseconds >= 12000)
                {
                    if (!stamp.Current(document, (object)objects, name, total, selection)) return Error("changed");
                    freshness.Restart();
                }
                dynamic entity = objects.Item(i);
                string handle = null;
                if (selection)
                {
                    if ((long)entity.OwnerID != modelId) return Error("selection");
                    handle = (string)entity.Handle;
                    selected.Add(handle);
                }
                try
                {
                    string type = EntityKind((object)entity);
                    if (type == null) continue;
                    if (type == "polyline" && !(bool)entity.Closed) { skippedOpen++; continue; }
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
                    if (!seen.Add(handle)) return Error("changed");
                    if (type == "text")
                    {
                        chars += text.Length;
                        texts.Add(new { handle, layer, text });
                    }
                    else
                    {
                        double[] bounds = Extents((object)entity);
                        shapes.Add(new { handle, layer, type, area, bounds });
                    }
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception e)
                {
                    if (Busy(e)) return Error("busy");
                    failed++;
                }
            }
            if (!stamp.Current(document, (object)objects, name, total, selection)) return Error("changed");
            if (selection)
            {
                // Count can stay unchanged when the user replaces a selection.
                dynamic current = doc.PickfirstSelectionSet;
                for (int i = 0; i < total; i++)
                {
                    if ((string)current.Item(i).Handle != selected[i]) return Error("changed");
                    if (pulse.ElapsedMilliseconds >= 2000)
                    {
                        progress(new { kind = "progress", processed = total });
                        pulse.Restart();
                    }
                }
                if (!stamp.Current(document, (object)objects, name, total, selection)) return Error("changed");
            }
            return new { kind = "result", name, scope, total, units, shapes, texts, skippedOpen, failed, omitted,
                readAt = DateTime.UtcNow.ToString("o", Invariant) };
        }
    }
}
