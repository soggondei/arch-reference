using System;
using System.Linq;

namespace LvLab
{
    // Read only the bounded geometry of the approved coordination proposal.
    // The writer does not accept layer names, annotations, handles or CAD commands.
    internal sealed class Coordination
    {
        internal readonly double[][] Columns, Windows, Fixtures, Risers;
        internal readonly double[][][] Pipes;
        internal readonly double[] SleeveY = new double[2];
        const double Epsilon = .01; // millimetres

        static object[] Items(object value, int min, int max)
        {
            var a = value as object[];
            PlanInput.Check(a != null && a.Length >= min && a.Length <= max);
            return a;
        }

        static double[] Point(object value)
        {
            var p = Items(value, 2, 2);
            return new[] { PlanInput.Mm(p[0]), PlanInput.Mm(p[1]) };
        }

        static bool Same(double[] a, double[] b)
        {
            return Math.Abs(a[0]-b[0]) <= Epsilon && Math.Abs(a[1]-b[1]) <= Epsilon;
        }

        static bool Contains(double[] box, double[] point)
        {
            return point[0] >= box[0]-Epsilon && point[0] <= box[2]+Epsilon &&
                   point[1] >= box[1]-Epsilon && point[1] <= box[3]+Epsilon;
        }

        static double[][] Boxes(object value, int min, int max)
        {
            var boxes = Items(value, min, max).Select(PlanInput.Box).ToArray();
            for (int i = 0; i < boxes.Length; i++)
            {
                var b = boxes[i];
                PlanInput.Check(b[2]-b[0] >= 1 && b[3]-b[1] >= 1);
                for (int j = 0; j < i; j++) PlanInput.Check(!PlanInput.Clash(boxes[j], b));
            }
            return boxes;
        }

        internal Coordination(PlanInput plan, object value)
        {
            var fields = PlanInput.Fields(value, "columns", "windows", "fixtures", "risers", "pipes");
            Columns = Boxes(fields["columns"], 8, 8);
            Windows = Boxes(fields["windows"], 1, 12);
            Fixtures = Boxes(fields["fixtures"], 2, 2);
            Risers = Items(fields["risers"], 4, 4).Select(Point).ToArray();
            Pipes = Items(fields["pipes"], 2, 2).Select(v => Items(v, 2, 12).Select(Point).ToArray()).ToArray();

            var room = plan.Room;
            var west = new[] { room[0]-plan.T, room[1], room[0], room[3]+plan.T };
            var north = new[] { room[0], room[3], room[2], room[3]+plan.T };
            foreach (var col in Columns)
            {
                PlanInput.Check(Math.Abs(col[2]-col[0]-150) <= Epsilon && Math.Abs(col[3]-col[1]-150) <= Epsilon &&
                    Math.Abs(PlanInput.Area(plan.Outer,col) - PlanInput.Area(col)) < .000005 &&
                    !PlanInput.Clash(col, plan.Stair) && !PlanInput.Clash(col, west) && !PlanInput.Clash(col,north));
            }
            foreach (var win in Windows)
            {
                // Allow up to .01 mm of rounding along each wall face.
                double tolerance = Epsilon*(win[2]-win[0]+win[3]-win[1])/1000000;
                PlanInput.Check(Math.Abs(PlanInput.Area(plan.Outer,win)-PlanInput.Area(win)) <= tolerance &&
                    PlanInput.Area(plan.Inner,win) <= tolerance &&
                    !Columns.Any(col => PlanInput.Clash(col,win)));
            }
            foreach (var f in Fixtures)
            {
                PlanInput.Check(Contains(room,f) && Contains(room,new[]{f[2],f[3]}) &&
                    !Columns.Any(col => PlanInput.Clash(col,f)));
            }

            // Riser centres are projections, not shaft dimensions. M2 may fall
            // beyond a revised parapet and is drawn only as a reference.
            double xmin = plan.Outer.Min(v => v[0]), xmax = plan.Outer.Max(v => v[0]);
            double ymin = plan.Outer.Min(v => v[1]), ymax = plan.Outer.Max(v => v[1]);
            var nearby = new[] { xmin-2000, ymin-2000, xmax+2000, ymax+2000 };
            var floor = new[] { xmin, ymin, xmax, ymax };
            for (int i = 0; i < Risers.Length; i++)
            {
                PlanInput.Check(Contains(nearby,Risers[i]));
                for (int j = 0; j < i; j++) PlanInput.Check(!Same(Risers[i],Risers[j]));
            }

            // M1 left to WC and M1 right to basin, as assumed by the solver.
            for (int i = 0; i < Pipes.Length; i++)
            {
                var pipe = Pipes[i];
                PlanInput.Check(Same(pipe[0],Risers[i]) && Contains(Fixtures[i],pipe.Last()));
                int crossings = 0;
                for (int j = 0; j < pipe.Length; j++)
                {
                    PlanInput.Check(Contains(floor,pipe[j]));
                    if (j == 0) continue;
                    double dx = Math.Abs(pipe[j][0]-pipe[j-1][0]), dy = Math.Abs(pipe[j][1]-pipe[j-1][1]);
                    PlanInput.Check(Math.Min(dx,dy) <= Epsilon && Math.Max(dx,dy) > Epsilon);
                    double x0 = Math.Min(pipe[j][0],pipe[j-1][0]), y0 = Math.Min(pipe[j][1],pipe[j-1][1]);
                    var strip = new[]{x0-60,y0-60,x0+dx+60,y0+dy+60};
                    PlanInput.Check(!PlanInput.Clash(strip,north) && !PlanInput.Clash(strip,plan.Stair) &&
                        !PlanInput.Clash(strip,Fixtures[1-i]) && !Columns.Any(c=>PlanInput.Clash(c,strip)));
                    if (!PlanInput.Clash(strip,west)) continue;
                    PlanInput.Check(dy <= Epsilon && pipe[j-1][0] <= west[0]-60+Epsilon &&
                        pipe[j][0] >= west[2]+60-Epsilon && y0 >= room[1]+100-Epsilon &&
                        y0 <= room[3]-100+Epsilon);
                    SleeveY[i] = y0;
                    crossings++;
                }
                PlanInput.Check(crossings == 1);
            }
            PlanInput.Check(Math.Abs(SleeveY[0]-SleeveY[1]) >= 120-Epsilon);
        }

        internal bool SameReferences(Coordination other)
        {
            return Risers.Zip(other.Risers,Same).All(equal => equal);
        }
    }
}
