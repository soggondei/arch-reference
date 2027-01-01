using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.CSharp.RuntimeBinder;

namespace LvLab
{
    // A bounded, numeric-only 3D proposal. WCS XY in metres on the wire,
    // local Z from the assumed slab surface. Convert lengths to DWG mm once.
    internal sealed class Volume
    {
        internal readonly double Slab, Floor, Height;
        internal readonly double[] Tops, Rises, Diameters, Grades;
        internal readonly double[][] Beams;
        internal readonly double[][][] Lines;
        internal readonly double[] Runs=new double[2];
        internal double RiserBase { get { return -Slab-300; } }
        const double Tol=.025; // mm, including rounding of segment endpoints

        static object[] Items(object value,int min,int max)
        {
            var items=value as object[];
            PlanInput.Check(items!=null && items.Length>=min && items.Length<=max);
            return items;
        }
        static double[] Point(object value,int count)
        {
            return Items(value,count,count).Select(PlanInput.Mm).ToArray();
        }
        static bool Near(double a,double b) { return Math.Abs(a-b)<=Tol; }

        internal Volume(PlanInput plan,object value)
        {
            var v=PlanInput.Fields(value,"slab","floor","height","beams","lines","diameters","grades","tops","rises");
            Slab=1000*PlanInput.Number(v["slab"],.08,.5);
            Floor=1000*PlanInput.Number(v["floor"],.12,1);
            Height=1000*PlanInput.Number(v["height"],2,8);
            Diameters=Items(v["diameters"],2,2).Select(x=>1000*PlanInput.Number(x,.05,.2)).ToArray();
            Grades=Items(v["grades"],2,2).Select(x=>PlanInput.Number(x,.005,.05)).ToArray();
            Tops=Items(v["tops"],8,8).Select(PlanInput.Mm).ToArray();
            PlanInput.Check(Tops.All(h=>h>=500 && h<=Height+Tol));
            Beams=Items(v["beams"],1,20).Select(x=>Point(x,6)).ToArray();
            Rises=Items(v["rises"],Beams.Length,Beams.Length).Select(PlanInput.Mm).ToArray();
            Lines=Items(v["lines"],2,2).Select(line=>Items(line,2,10).Select(x=>Point(x,3)).ToArray()).ToArray();

            double left=plan.Outer.Min(q=>q[0]),right=plan.Outer.Max(q=>q[0]);
            double bottom=plan.Outer.Min(q=>q[1]),top=plan.Outer.Max(q=>q[1]);
            var solids=new List<double[]>();
            for(int i=0;i<Beams.Length;i++)
            {
                var b=Beams[i];
                var rise=Rises[i];
                double low=b[2]+Math.Min(0,rise),high=b[5]+Math.Max(0,rise);
                PlanInput.Check(b[0]>=left-1000-Tol && b[1]>=bottom-1000-Tol &&
                    b[3]<=right+1000+Tol && b[4]<=top+1000+Tol &&
                    low>=-2000-Tol && high<=Height+1000+Tol &&
                    b[3]-b[0]>=50-Tol && b[4]-b[1]>=50-Tol && b[5]-b[2]>=50-Tol &&
                    Math.Abs(rise)<=(b[4]-b[1])*.25+Tol);
                solids.Add(new[]{b[0],b[1],low,b[3],b[4],high});
            }
            for(int i=0;i<Tops.Length;i++)
            {
                var c=plan.Services.Columns[i];
                solids.Add(new[]{c[0],c[1],0,c[2],c[3],Tops[i]});
            }
            for(int i=0;i<2;i++)
            {
                double radius=Diameters[i]/2;
                var line=Lines[i];
                var start=line[0];
                var end=line.Last();
                var m1=plan.Services.Risers[i];
                var f=plan.Services.Fixtures[i];
                PlanInput.Check(Near(start[0],m1[0]) && Near(start[1],m1[1]) &&
                    Near(end[0],(f[0]+f[2])/2) && Near(end[1],(f[1]+f[3])/2));
                Clear(solids,new[]{start[0],start[1],RiserBase},start,radius);
                Clear(solids,end,new[]{end[0],end[1],Floor},radius);
                for(int j=0;j<line.Length;j++)
                {
                    var q=line[j];
                    PlanInput.Check(q[2]>=radius-Tol && q[2]<=Floor-radius+Tol);
                    if(j==0) continue;
                    var p=line[j-1];
                    double dx=Math.Abs(p[0]-q[0]),dy=Math.Abs(p[1]-q[1]);
                    double run=Math.Sqrt(dx*dx+dy*dy),rise=q[2]-p[2];
                    PlanInput.Check(Math.Min(dx,dy)<=Tol && run>Tol && rise>0 && Near(rise,run*Grades[i]));
                    Runs[i]+=run;
                    var strip=new[]{Math.Min(p[0],q[0])-radius,Math.Min(p[1],q[1])-radius,
                        Math.Max(p[0],q[0])+radius,Math.Max(p[1],q[1])+radius};
                    PlanInput.Check(Math.Abs(PlanInput.Area(plan.Outer,strip)-PlanInput.Area(strip))<.000005);
                    Clear(solids,p,q,radius);
                }
                PlanInput.Check(Near(end[2]-start[2],Runs[i]*Grades[i]));
            }
            // Two independent M1 runs must not occupy the same pipe envelope.
            var legs=Lines.Select(line=>{
                var points=new List<double[]>(line);
                points.Insert(0,new[]{line[0][0],line[0][1],RiserBase});
                points.Add(new[]{line.Last()[0],line.Last()[1],Floor});
                return points;
            }).ToArray();
            double sum=(Diameters[0]+Diameters[1])/2;
            for(int i=1;i<legs[0].Count;i++)
                for(int j=1;j<legs[1].Count;j++)
                    PlanInput.Check(Separated(legs[0][i-1],legs[0][i],legs[1][j-1],legs[1][j],sum));
        }

        // Clip each tilted centreline against the structure extended by its
        // pipe radius. Only the marked M1 legs may pass through the slab.
        static void Clear(List<double[]> solids,double[] a,double[] b,double radius)
        {
            foreach(var box in solids)
            {
                double t0=0,t1=1;
                for(int k=0;k<3;k++)
                {
                    double lo=box[k]-radius+Tol,hi=box[k+3]+radius-Tol,delta=b[k]-a[k];
                    if(Math.Abs(delta)<.000001)
                    {
                        if(a[k]<lo || a[k]>hi){t1=-1;break;}
                        continue;
                    }
                    double s=(lo-a[k])/delta,t=(hi-a[k])/delta;
                    t0=Math.Max(t0,Math.Min(s,t));
                    t1=Math.Min(t1,Math.Max(s,t));
                }
                PlanInput.Check(t1<t0);
            }
        }
        static double[] Minus(double[] a,double[] b)
        {
            return new[]{a[0]-b[0],a[1]-b[1],a[2]-b[2]};
        }
        static double Dot(double[] a,double[] b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
        static double Clamp(double t) { return Math.Min(1,Math.Max(t,0)); }
        static bool Separated(double[] a,double[] b,double[] c,double[] d,double distance)
        {
            // Closest pair on two finite segments, including parallel runs.
            var u=Minus(b,a);var v=Minus(d,c);var w=Minus(a,c);
            double uu=Dot(u,u),vv=Dot(v,v),uv=Dot(u,v),uw=Dot(u,w),vw=Dot(v,w);
            double det=uu*vv-uv*uv;
            double s=det>1e-12*uu*vv?Clamp((uv*vw-vv*uw)/det):0;
            double t=Clamp((uv*s+vw)/vv);
            s=Clamp((uv*t-uw)/uu);
            var gap=new double[3];
            for(int k=0;k<3;k++)gap[k]=w[k]+s*u[k]-t*v[k];
            return Dot(gap,gap)>=(distance-Tol)*(distance-Tol);
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string Post3="LV65-COLUMN", Beam3="LV65-BEAM", Slab3="LV65-SLAB",
            Wc3="LV65-WC", Basin3="LV65-BASIN", M1="LV65-M1", Check3="LV65-CHECK",
            WcProfile="LV65-PROFILE-WC", BasinProfile="LV65-PROFILE-BASIN",
            Profile="LV65-PROFILE", Note3="LV65-NOTE";

        bool useLines;
        void Path3(object model,string layer,params double[][] path)
        {
            // Never flatten a Z value. Older hosts lacking Add3DPoly may
            // use native 3D LINE entities with individually verified ends.
            if (!useLines && path.Length>2)
            {
                var xyz=path.SelectMany(p=>p).ToArray();
                object poly=null;
                try { poly=((dynamic)model).Add3DPoly(xyz); }
                catch (RuntimeBinderException) {useLines=true;}
                catch (COMException e)
                {
                    if (e.ErrorCode!=unchecked((int)0x80020003) &&
                        e.ErrorCode!=unchecked((int)0x80020006) &&
                        e.ErrorCode!=unchecked((int)0x80004001)) throw;
                    useLines=true;
                }
                if (!useLines)
                {
                    Track(poly,layer,delegate(object val){
                        dynamic e=val;
                        Point((object)e.Coordinates,xyz);
                        Require(!(bool)e.Closed);
                    });
                    return;
                }
            }
            for(int j=1;j<path.Length;j++)
            {
                var a=path[j-1];var b=path[j];
                object line=((dynamic)model).AddLine(a,b);
                Track(line,layer,delegate(object val){
                    dynamic e=val;
                    Point((object)e.StartPoint,a);
                    Point((object)e.EndPoint,b);
                });
            }
        }

        // A ring at each level and one upright at every corner. Each stroke
        // covers three unique edges. A sloped beam rises along the Y axis.
        void Prism(object model,string layer,double[][] ring,double lo,double hi,double rise)
        {
            int n=ring.Length;
            var lower=new double[n][];
            var upper=new double[n][];
            for(int i=0;i<n;i++)
            {
                double x=ring[i][0],y=ring[i][1],dz=rise!=0 && i>=2?rise:0;
                lower[i]=new[]{x,y,lo+dz};
                upper[i]=new[]{x,y,hi+dz};
            }
            for(int i=0;i<n;i++)
            {
                int j=(i+1)%n;
                Path3(model,layer,lower[i],lower[j],upper[j],upper[(j+1)%n]);
            }
        }
        static double[][] Quad(double x,double y,double right,double top)
        {
            return new[]{new[]{x,y},new[]{right,y},new[]{right,top},new[]{x,top}};
        }

        // Two separate unfolded profiles. All elevations are measured from
        // the local slab datum. The profile is not a section through a beam.
        void DrawProfile(object model,int i,double left,double y)
        {
            var v=Input.Study;
            var line=v.Lines[i];
            var a=line[0];var b=line.Last();
            string layer=i==0?WcProfile:BasinProfile;
            double run=v.Runs[i],drop=b[2]-a[2];
            double start=left+490,end=start+7300;
            double ratio=Math.Min(1,7300/run);
            var coords=new List<double>{start,y+a[2]};
            double station=0;
            for(int j=1;j<line.Length;j++)
            {
                double dx=line[j][0]-line[j-1][0],dy=line[j][1]-line[j-1][1];
                station+=Math.Sqrt(dx*dx+dy*dy);
                coords.Add(start+station*ratio);
                coords.Add(y+line[j][2]);
            }
            double fixture=start+run*ratio;
            Label(model,layer,left,y+1640,170,
                (i==0?"01  WC":"02  BASIN")+"   /   OD "+N(v.Diameters[i])+"   /   FALL "+N(v.Grades[i]*100)+"% TOWARD M1");
            Label(model,Note3,left,y+1250,120,
                "RUN "+N(run)+"   DROP "+N(drop)+"   M1 Z "+N(a[2])+"   FIXTURE Z "+N(b[2]));
            Box(model,Profile,left,y-v.Slab,end,y);
            Path2(model,Profile,new[]{left,y+v.Floor,end,y+v.Floor},false);
            Path2(model,layer,coords.ToArray(),false);
            Path2(model,Check3,new[]{start,y+v.RiserBase,start,y+a[2]},false);
            Path2(model,layer,new[]{fixture,y+b[2],fixture,y+v.Floor+120},false);
            // Unverified crossing is a review mark, not a sized opening.
            Path2(model,Check3,new[]{start-90,y-v.Slab-60,start+90,y+60},false);
            Label(model,Check3,left,y+v.RiserBase-210,110,
                "M1 ?     |     SLAB Z 0     |     FFL +"+N(v.Floor)+"     |     X "+N(ratio)+"   Z 1");
        }

        void DrawVolume(object model,double left,double right,double bottom,double top)
        {
            var v=Input.Study;
            for(int i=0;i<v.Tops.Length;i++)
            {
                var c=Input.Services.Columns[i];
                double baseZ=i==3 && Input.Bearing!=null ? Input.Bearing.PostBase : 0;
                Prism(model,Post3,Quad(c[0],c[1],c[2],c[3]),baseZ,v.Tops[i],0);
            }
            for(int i=0;i<v.Beams.Length;i++)
            {
                var b=v.Beams[i];
                Prism(model,Beam3,Quad(b[0],b[1],b[3],b[4]),b[2],b[5],v.Rises[i]);
            }
            Prism(model,Slab3,Input.Outer,-v.Slab,0,0);
            for(int i=0;i<2;i++)
            {
                var line=v.Lines[i];
                var a=line[0];var b=line.Last();
                string layer=i==0?Wc3:Basin3;
                Path3(model,layer,line);
                Path3(model,M1,new[]{a[0],a[1],v.RiserBase},a);
                Path3(model,layer,b,new[]{b[0],b[1],v.Floor});
            }

            double x=right+2250;
            Label(model,Note3,x,top+940,215,"06-5   /   UNFOLDED DRAIN PROFILES");
            Label(model,Note3,x,top+470,140,"LOCAL Z IN mm    |    SLAB T "+N(v.Slab)+"    |    FFL +"+N(v.Floor));
            DrawProfile(model,0,x,top-2050);
            DrawProfile(model,1,x,top-5310);
            Label(model,Check3,x,top-6750,125,"M1 THROUGH SLAB ASSUMED   /   NO OPENINGS APPROVED");
            Label(model,Note3,left,bottom-2540,110,
                "LV65 WIRE FRAMES + 3D PIPE AXES   /   ASSUMED LEVELS   /   NOT FOR CONSTRUCTION");
        }
    }
}
