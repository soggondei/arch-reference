using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;

namespace LvLab
{
    // Only numeric geometry enters the CAD writer. Do not accept paths, layer
    // names, drawing commands, labels or arbitrary source entity handles.
    internal sealed class PlanInput
    {
        public string Plan, Stamp;
        public int Floor;
        public double[][] Outer, Inner;
        // Lengths in mm. Boxes are [x0, y0, x1, y1], openings [x, width].
        public double[] Room, Stair, Reference, Door, Entry, OriginalDoor;
        public double T, Shell, RoomArea, StorageArea, Add;
        internal readonly Coordination Services;
        internal readonly Volume Study;
        internal readonly Support Bearing;
        internal readonly Evidence Audit;
        internal readonly ColumnLink Link;
        internal readonly SheetReview Sheets;
        internal readonly ChangeDrawing Changes;
        const double Eps = .00001; // mm
        const double SqM = 1000000;

        internal static void Check(bool valid)
        {
            if (!valid) throw new FormatException("수정안의 평면 치수와 면적, 원본 대조 정보를 확인하세요.");
        }

        internal static Dictionary<string,object> Fields(object value, params string[] keys)
        {
            var fields = value as Dictionary<string,object>;
            Check(fields != null && fields.Count == keys.Length && keys.All(fields.ContainsKey));
            return fields;
        }

        internal static double Number(object value, double low, double high)
        {
            Check(value is int || value is long || value is double || value is decimal);
            double n = Convert.ToDouble(value, CultureInfo.InvariantCulture);
            Check(n >= low && n <= high);
            return n;
        }

        internal static double Mm(object value)
        {
            return Number(value, -1e7, 1e7) * 1000;
        }

        internal static double[] Box(object value)
        {
            var r = Fields(value, "x0", "y0", "x1", "y1");
            var box = new[] { Mm(r["x0"]), Mm(r["y0"]), Mm(r["x1"]), Mm(r["y1"]) };
            Check(box[2] > box[0] && box[3] > box[1]);
            return box;
        }

        static double[] Gap(object value, double[] box)
        {
            var r = Fields(value, "x", "width");
            double x = Mm(r["x"]), w = Number(r["width"], .001, 20) * 1000;
            Check(x > box[0] + .001 && x + w < box[2] - .001);
            return new[] { x, w };
        }

        // 04-5 supplies either a rectangle or a single step. 06-2 requires a
        // continuous southern edge. Enforce the canonical SW-first CCW order
        // before deriving widths and interior offsets, rejecting intersections.
        static double[][] Ring(object value)
        {
            var points = value as object[];
            Check(points != null && (points.Length == 4 || points.Length == 6));
            var p = points.Select(v => {
                var a = v as object[];
                Check(a != null && a.Length == 2);
                return new[] { Mm(a[0]), Mm(a[1]) };
            }).ToArray();
            for (int i = 0; i < p.Length; i++)
            {
                int axis = i % 2;
                var a = p[i];
                var b = p[(i + 1) % p.Length];
                Check(a[1-axis] == b[1-axis] && Math.Abs(b[axis] - a[axis]) >= .1 - Eps);
                if (axis == 0) Check(i == 0 ? b[0] > a[0] : b[0] < a[0]);
                if (i >= 2) Check(a[1] > p[0][1]);
            }
            return p;
        }

        static double Overlap(double lo, double hi, double a, double b)
        {
            return Math.Max(0, Math.Min(hi, b) - Math.Max(lo, a));
        }

        internal static bool Clash(double[] a, double[] b)
        {
            return Overlap(a[0], a[2], b[0], b[2]) > Eps && Overlap(a[1], a[3], b[1], b[3]) > Eps;
        }

        internal static double Area(double[] r)
        {
            return (r[2] - r[0]) * (r[3] - r[1]) / SqM;
        }

        // Integrate horizontal strips against a rectangular clipping box.
        internal static double Area(double[][] p, double[] clip = null)
        {
            double sum = 0;
            for (int i = 2; i < p.Length; i += 2)
            {
                double x0 = p[i+1][0], x1 = p[i][0], y0 = p[0][1], y1 = p[i][1];
                sum += clip == null ? (x1 - x0) * (y1 - y0) :
                    Overlap(x0, x1, clip[0], clip[2]) * Overlap(y0, y1, clip[1], clip[3]);
            }
            return sum / SqM;
        }

        void Validate()
        {
            Check(Inner.Length == Outer.Length);
            for (int i = 0; i < Outer.Length; i++)
            {
                var before = Outer[(i + Outer.Length - 1) % Outer.Length];
                var after = Outer[(i + 1) % Outer.Length];
                double dx = Math.Sign(before[1] - after[1]), dy = Math.Sign(after[0] - before[0]);
                Check(Math.Abs(Inner[i][0] - Outer[i][0] - Shell * dx) <= Eps &&
                      Math.Abs(Inner[i][1] - Outer[i][1] - Shell * dy) <= Eps);
            }
            double outerArea = Area(Outer), inside = Area(Inner);
            // The addition area follows column axes, not the finish outline.
            Check(outerArea <= 1e6 && Add <= outerArea + .000001);
            Check(Math.Abs(Area(Outer, Stair) - Area(Stair)) < .000001 &&
                  Stair[0] <= Inner[0][0] && Stair[2] > Inner[0][0] && Stair[2] < Inner[1][0] &&
                  Stair[1] > Inner[0][1]);
            for (int i = 2; i < Inner.Length; i += 2)
                if (Inner[i+1][0] < Stair[2]) Check(Inner[i][1] > Stair[1] && Inner[i][1] <= Stair[3]);
            Check(Room[2] == Inner[1][0] && Room[1] == Inner[0][1] &&
                  Math.Abs(Reference[2] - Room[2]) <= 1 + Eps && Reference[0] - T > Stair[2] &&
                  Door[1] == OriginalDoor[1] && Room[3] - Room[1] > Door[1] &&
                  Reference[3] - Reference[1] > OriginalDoor[1]);
            var wet = new[] { Room[0] - T, Room[1], Room[2], Room[3] + T };
            var access = new[] { Entry[0], Stair[1] - Entry[1], Entry[0] + Entry[1], Stair[1] };
            var approach = new[] { Door[0], wet[3], Door[0] + Door[1], wet[3] + Door[1] };
            Check(!Clash(wet, Stair) && !Clash(wet, access) && !Clash(approach, Stair) &&
                  Math.Abs(Area(Inner, wet) - Area(wet)) < .000001 &&
                  Math.Abs(Area(Inner, approach) - Area(approach)) < .000001);
            Check(Math.Abs(RoomArea - Area(Room)) <= .000001 &&
                  Math.Abs(StorageArea + Area(wet) + Area(Inner, Stair) - inside) <= .000004);
        }

        PlanInput(object value)
        {
            var keys = new[] { "plan", "stamp", "floor", "outer", "inner", "t", "shell",
                "room", "door", "stair", "entry", "roomArea", "storageArea", "add", "reference", "originalDoor" };
            var raw = value as Dictionary<string,object>;
            if (raw != null && raw.ContainsKey("coordination"))
                keys = keys.Concat(new[]{"coordination"}).ToArray();
            if (raw != null && raw.ContainsKey("volume"))
            {
                Check(raw.ContainsKey("coordination"));
                keys = keys.Concat(new[]{"volume"}).ToArray();
            }
            if (raw != null && raw.ContainsKey("support"))
            {
                Check(raw.ContainsKey("volume"));
                keys = keys.Concat(new[]{"support"}).ToArray();
            }
            if (raw != null && raw.ContainsKey("evidence"))
            {
                Check(raw.ContainsKey("support"));
                keys = keys.Concat(new[]{"evidence"}).ToArray();
            }
            if (raw != null && raw.ContainsKey("sheets"))
            {
                Check(raw.ContainsKey("evidence"));
                keys = keys.Concat(new[]{"sheets"}).ToArray();
            }
            if (raw != null && raw.ContainsKey("link"))
            {
                Check(raw.ContainsKey("evidence")&&!raw.ContainsKey("sheets")&&!raw.ContainsKey("changes"));
                keys = keys.Concat(new[]{"link"}).ToArray();
            }
            if (raw != null && raw.ContainsKey("changes"))
            {
                Check(raw.ContainsKey("sheets"));
                keys = keys.Concat(new[]{"changes"}).ToArray();
            }
            var r = Fields(value, keys);
            Plan = r["plan"] as string;
            Stamp = r["stamp"] as string;
            Check((Plan == "A" || Plan == "B") && Stamp != null && Stamp.Length == 64 &&
                  Regex.IsMatch(Stamp, @"\A[0-9a-f]{64}\z"));
            double floor = Number(r["floor"], 1, 300);
            Floor = (int)floor;
            Check(Floor == floor);
            Outer = Ring(r["outer"]);
            Inner = Ring(r["inner"]);
            T = Number(r["t"], .001, 3) * 1000;
            Shell = Number(r["shell"], .001, 3) * 1000;
            Room = Box(r["room"]);
            Stair = Box(r["stair"]);
            Reference = Box(r["reference"]);
            Door = Gap(r["door"], Room);
            Entry = Gap(r["entry"], Stair);
            OriginalDoor = Gap(r["originalDoor"], Reference);
            RoomArea = Number(r["roomArea"], .000001, 1e6);
            StorageArea = Number(r["storageArea"], .000001, 1e6);
            Add = Number(r["add"], .000001, 1e6);
            Validate();
            if (r.ContainsKey("coordination")) Services = new Coordination(this, r["coordination"]);
            if (r.ContainsKey("volume")) Study = new Volume(this, r["volume"]);
            if (r.ContainsKey("support")) Bearing = new Support(this, r["support"]);
            if (r.ContainsKey("evidence")) Audit = new Evidence(this, r["evidence"]);
            if (r.ContainsKey("link")) Link = new ColumnLink(this,r["link"]);
            if (r.ContainsKey("sheets")) Sheets = new SheetReview(r["sheets"]);
            if (r.ContainsKey("changes")) Changes = new ChangeDrawing(this,r["changes"]);
        }

        public static PlanInput[] Parse(object[] plans)
        {
            Check(plans != null && plans.Length >= 1 && plans.Length <= 2);
            var result = plans.Select(v => new PlanInput(v)).ToArray();
            if (result.Length == 2)
            {
                var a = result[0];
                var b = result[1];
                Check(a.Plan == "A" && b.Plan == "B" && a.Floor == b.Floor && a.Stamp == b.Stamp &&
                    a.T == b.T && a.Shell == b.Shell && a.Stair.SequenceEqual(b.Stair) &&
                    a.Entry.SequenceEqual(b.Entry) && a.Reference.SequenceEqual(b.Reference) &&
                    a.OriginalDoor.SequenceEqual(b.OriginalDoor) &&
                    (a.Services == null) == (b.Services == null) &&
                    (a.Study == null) == (b.Study == null) &&
                    (a.Bearing == null) == (b.Bearing == null) &&
                    (a.Audit == null) == (b.Audit == null) &&
                    (a.Link == null) == (b.Link == null) &&
                    (a.Sheets == null) == (b.Sheets == null) &&
                    (a.Changes == null) == (b.Changes == null));
                if (a.Services != null) Check(a.Services.SameReferences(b.Services));
                if (a.Bearing != null) Check(a.Bearing.SameDetail(b.Bearing));
                if (a.Audit != null) Check(a.Audit.SameBasis(b.Audit));
                if (a.Link != null) Check(!a.Link.Approved&&!b.Link.Approved);
                if (a.Sheets != null) Check(a.Sheets.SameList(b.Sheets));
                if (a.Changes != null) Check(a.Changes.SameSource(b.Changes));
            }
            return result;
        }
    }
}
