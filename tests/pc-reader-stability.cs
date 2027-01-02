// Standalone .NET Framework test. Only compile this and CadReader.cs.
// csc /nologo /warnaserror /codepage:65001 /reference:System.Web.Extensions.dll,Microsoft.CSharp.dll scripts\pc-codex\CadReader.cs tests\pc-reader-stability.cs
using System;
using System.Collections.Generic;
using System.Reflection;

namespace LvLab
{
    internal static class PlanWriter
    {
        internal static string Fingerprint(object document)
        {
            var d = (Drawing)document;
            return d.Saved ? d.Stamp : null;
        }
    }

    internal sealed class Drawing
    {
        public string Name = "detail.dwg", FullName = "mock/detail.dwg", Stamp = new string('a', 64);
        public bool Active = false, Saved = true;
        public int ActiveSpace = 1, Units = 4, Modified = 0;
        public string Seed = "3";
        public readonly Entities ModelSpace = new Entities();
        public Entities PickfirstSelectionSet { get { return ModelSpace; } }
        public object GetVariable(string name)
        {
            if (name == "INSUNITS") return Units;
            if (name == "HANDSEED") return Seed;
            if (name == "DBMOD") return Modified;
            throw new NotSupportedException();
        }
    }

    internal sealed class Entities
    {
        public long ObjectID = 555;
        public readonly List<Entity> Rows = new List<Entity>();
        public int Calls;
        public int Count { get { return Rows.Count; } }
        public Entity Item(int i) { Calls++; return Rows[i]; }
    }

    internal sealed class Entity
    {
        public string ObjectName = "AcDbText", Layer = "Wall", Handle = "1", TextString = "sample";
        public long OwnerID = 555;
        public double Area = 40;
        public double[] InsertionPoint = { 2, 3, 0 }, Normal = { 0, 0, 1 };
        public double[] StartPoint = { 0, 0, 0 }, EndPoint = { 2, 7, 0 };
    }

    internal static class ReaderTests
    {
        private static readonly MethodInfo Scan = typeof(CadReader).GetMethod("Scan",
            BindingFlags.Static | BindingFlags.NonPublic);
        private static int tests;

        static void Assert(bool value, string detail)
        {
            if (!value) throw new Exception(detail);
            tests++;
        }

        private static object Read(Drawing d, Action<Drawing> during, Action<Drawing> verify = null, bool selection = false, bool revision = false)
        {
            int begins = 0, processed = 0;
            bool repeat = false;
            Action<object> progress = delegate(object raw)
            {
                dynamic r = raw;
                if (r.kind == "begin")
                {
                    begins++;
                    during(d);
                    return;
                }
                if (r.kind != "progress" || r.processed < processed || r.processed > d.ModelSpace.Count)
                    throw new Exception("invalid progress");
                processed = r.processed;
                if (raw.GetType().GetProperty("verifying") != null && !repeat)
                {
                    repeat = true;
                    if (verify != null) verify(d);
                }
            };
            var value = revision
                ? typeof(CadReader).GetMethod("ScanCore",BindingFlags.Static | BindingFlags.NonPublic)
                    .Invoke(null,new object[]{d,d.Name,"model",progress,true})
                : Scan.Invoke(null, new object[] { d, d.Name, selection ? "selection" : "model", progress });
            Assert(begins == 1, "one begin");
            return value;
        }

        private static Drawing Sample()
        {
            var d = new Drawing();
            d.ModelSpace.Rows.Add(new Entity());
            d.ModelSpace.Rows.Add(new Entity { ObjectName = "AcDbLine", Handle = "2" });
            d.ModelSpace.Rows.Add(new Entity { ObjectName = "AcDbCircle", Handle = "3" });
            d.ModelSpace.Rows.Add(new Entity { ObjectName = "AcDbBlockReference", Handle = "4" });
            return d;
        }

        private static void Reject(string reason, Action<Drawing> during, Action<Drawing> verify = null,
            Action<Drawing> before = null, bool selection = false)
        {
            var d = Sample();
            if (before != null) before(d);
            dynamic result = Read(d, during, verify, selection);
            Assert(result.kind == "error" && result.code == "changed" && result.reason == reason, reason);
        }

        private static void Drift(Drawing d) { d.Modified = 16; }

        public static void Main()
        {
            var plain = Sample();
            dynamic ok = Read(plain, d => { });
            Assert(ok.kind == "result" && !ok.revalidated && plain.ModelSpace.Calls == 4, "stable fast path");
            var diff=Sample();
            foreach(var name in new[]{"A-WID","DOR","0","A-DIM","LV615-OLD","LV616-PIN","축선"})
                diff.ModelSpace.Rows.Add(new Entity{ObjectName="AcDbLine",Layer=name,Handle=(diff.ModelSpace.Count+1).ToString("X")});
            dynamic old=Read(diff,d=>{});
            dynamic expanded=Read(diff,d=>{},revision:true);
            Assert(old.openPaths.Count==1 && expanded.openPaths.Count==4, "revision linework and layer exclusions");
            dynamic stale=Read(diff,Drift,d=>d.ModelSpace.Rows[4].EndPoint[1]++,revision:true);
            Assert(stale.kind=="error" && stale.reason=="data", "changed window in second pass");
            var large = Sample();
            for (int i = 5; i <= 1674; i++) large.ModelSpace.Rows.Add(new Entity { Handle = i.ToString("X") });
            ok = Read(large, Drift, d=>d.Modified=24);
            Assert(ok.kind == "result" && ok.revalidated && ok.revalidationReason == "dbmod" &&
                ok.total == 1674 && large.ModelSpace.Calls == 3348 && ok.stamp == large.Stamp, "bounded background repeat");
            ok = Read(Sample(), d=>d.Seed="FFF");
            Assert(ok.kind == "result" && ok.revalidated && ok.revalidationReason == "seed", "background seed repeat");
            Reject("source", Drift, d=>d.Stamp="other");
            Reject("source", Drift, d=>d.FullName="other/detail.dwg");
            Reject("source", Drift, d=>d.Active=true);
            Reject("saved", Drift, d=>d.Saved=false);
            Reject("units", Drift, d=>d.Units=6);
            Reject("count", Drift, d=>d.ModelSpace.Rows.RemoveAt(2));
            Reject("name", Drift, d=>d.Name="other.dwg");
            Reject("data", Drift, d=>d.ModelSpace.Rows[0].TextString="other");
            Reject("data", Drift, d=>d.ModelSpace.Rows[0].InsertionPoint[0]++);
            Reject("data", Drift, d=>d.ModelSpace.Rows[1].EndPoint[0]++);
            Reject("data", Drift, d=>d.ModelSpace.Rows[2].Area++);
            Reject("data", Drift, d=>d.ModelSpace.Rows[3].Handle="AA");
            Reject("data", Drift, d=>d.ModelSpace.Rows.Reverse());
            Reject("incomplete", Drift, d=>d.ModelSpace.Rows[0].TextString="");
            Reject("identity", d=>d.ModelSpace.Rows[1].Handle="1");
            Reject("dbmod", Drift, null, d=>d.Saved=false);
            Reject("dbmod", Drift, null, d=>d.Stamp=null);
            Reject("dbmod", Drift, null, d=>d.Active=true);
            Reject("seed", d=>d.Seed="5", null, d=>d.Active=true);
            Reject("dbmod", Drift, null, d=>d.Active=true, true);
            Reject("selection", d=>d.Active=false, null, d=>d.Active=true, true);
            Console.WriteLine("Reader stability checks passed: " + tests);
        }
    }
}
