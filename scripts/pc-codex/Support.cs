using System;
using System.Linq;

namespace LvLab
{
    // Numeric overlays from verified plan and section scans only. All lengths
    // arrive in metres; force envelopes retain their source units (kN).
    internal sealed class Support
    {
        internal readonly double[][] Walls;
        internal readonly double[] Plate,Cap,Grid,Reference,Seat;
        internal readonly double X,Y,PostBase,Slab,Shift,Span;
        const double Tol=.025; // mm
        static void Check(bool ok) {PlanInput.Check(ok);}
        static bool Same(double a,double b) {return Math.Abs(a-b)<=Tol;}
        static object[] List(object value,int count)
        {
            var items=value as object[];
            Check(items!=null&&items.Length==count);
            return items;
        }
        static double[] Lengths(object value,int count)
        {
            return List(value,count).Select(PlanInput.Mm).ToArray();
        }
        internal static double Width(double[] wall) {return wall[4]-wall[1];}
        internal double Offset(double[] wall) {return Y-(wall[4]+wall[1])/2;}

        internal Support(PlanInput p,object value)
        {
            var v=PlanInput.Fields(value,"walls","plate","cap","grid","reference","seat");
            Check(p.Floor==6 && p.Study!=null && p.Services!=null);
            Walls=List(v["walls"],5).Select(row=>Lengths(row,6)).ToArray();
            Plate=Lengths(v["plate"],3);
            Cap=Lengths(v["cap"],6);
            Grid=Lengths(v["grid"],3);
            Seat=Lengths(v["seat"],2);
            Reference=List(v["reference"],3).Select(n=>PlanInput.Number(n,.001,100000)).ToArray();
            var b=p.Services.Columns[3];var a=p.Services.Columns[2];
            X=(b[0]+b[2])/2;Y=(b[1]+b[3])/2;Slab=p.Study.Slab;
            double ay=(a[1]+a[3])/2;
            Shift=ay-Seat[1];Span=Y-ay;
            Check(Same(Seat[0],X)&&Same((a[0]+a[2])/2,X)&&
                Math.Abs(Shift)<5000&&Span>=500&&Span<=16000&&Y-Seat[1]>=500);
            // Only the local wall slice beneath the cap is drawn. Its cut
            // length is neither a measured wall extent nor an effective width.
            for(int i=0;i<Walls.Length;i++)
            {
                var w=Walls[i];
                Check(Same(w[0],X-Cap[0]/2)&&Same(w[3],X+Cap[0]/2)&&
                    Width(w)>=100-Tol&&Width(w)<=800+Tol&&w[1]<=b[1]+Tol&&b[3]<=w[4]+Tol&&
                    w[5]-w[2]>=1000&&w[5]-w[2]<=12000&&
                    Same(w[5],i<4?Walls[i+1][2]:0));
                var group=Walls[i<2?0:4];
                Check(Same(w[1],group[1])&&Same(w[4],group[4]));
            }
            Check(Same(Offset(Walls[4]),0)&&Width(Walls[4])>=b[3]-b[1]-Tol);
            // Keep the same lower-wall contact limit as the preliminary
            // comparison. Passing it does not establish any capacity.
            Check(6*Math.Abs(Offset(Walls[0]))<=Width(Walls[0])*1.000001);
            Check(Cap[0]<=2000&&Cap[1]<=2000&&Cap[2]>=50&&Cap[2]<=900&&
                Cap[3]>=20&&Cap[3]<=400&&Cap[4]>Slab&&Cap[4]<=-Walls[4][2]&&
                Cap[5]>=1&&Cap[5]<=100&&Width(Walls[4])+Cap[3]*2<=Cap[1]+Tol);
            Check(Plate[0]<Cap[0]&&Plate[1]<Cap[1]&&Plate[2]>=5&&Plate[2]<=100);
            Check(Grid[2]>=6&&Grid[2]<=80);
            for(int i=0;i<2;i++)Check(Grid[i]>b[i+2]-b[i]+Grid[2]&&Grid[i]+Grid[2]<Plate[i]);
            PostBase=Cap[2]+Cap[5]+Plate[2];
            Check(PostBase+200<p.Study.Tops[3]);
            ClearBase(p);
        }

        void ClearBase(PlanInput p)
        {
            var foot=new[]{X-Cap[0]/2,Y-Cap[1]/2,X+Cap[0]/2,Y+Cap[1]/2};
            var r=p.Room;var d=p.Door;var e=p.Entry;
            var blocked=new[]{
                p.Stair,
                new[]{e[0],p.Stair[1]-e[1],e[0]+e[1],p.Stair[1]},
                new[]{r[0]-p.T,r[1],r[0],r[3]+p.T},
                new[]{r[0],r[3],r[2],r[3]+p.T},
                new[]{d[0],r[3]-d[1],d[0]+d[1],r[3]+p.T+d[1]}
            };
            foreach(var box in blocked.Concat(p.Services.Fixtures).Concat(p.Services.Columns.Where((c,i)=>i!=3)))
                Check(!PlanInput.Clash(foot,box));
            for(int i=0;i<p.Study.Lines.Length;i++)
            {
                var line=p.Study.Lines[i];double radius=p.Study.Diameters[i]/2;
                for(int k=0;k<line.Length;k++)
                {
                    var u=line[Math.Max(k-1,0)];var v=line[k];
                    if(Math.Min(u[2],v[2])-radius>PostBase)continue;
                    var strip=new[]{Math.Min(u[0],v[0])-radius,Math.Min(u[1],v[1])-radius,
                        Math.Max(u[0],v[0])+radius,Math.Max(u[1],v[1])+radius};
                    Check(!PlanInput.Clash(foot,strip));
                }
            }
        }

        internal bool SameDetail(Support other)
        {
            return Walls.SelectMany(w=>w).SequenceEqual(other.Walls.SelectMany(w=>w))&&
                Plate.SequenceEqual(other.Plate)&&Cap.SequenceEqual(other.Cap)&&Grid.SequenceEqual(other.Grid)&&
                Reference.SequenceEqual(other.Reference)&&Seat.SequenceEqual(other.Seat)&&Same(Slab,other.Slab);
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string Lower="LV66-WALL",Cap="LV66-CAP",Plate="LV66-PLATE",Jacket="LV66-JACKET",
            Load="LV66-PATH",Note6="LV66-NOTE",Hold="LV66-HOLD";

        void BearingModel(object model,Support s)
        {
            double x=s.X,y=s.Y;
            var cap=s.Cap;var bp=s.Plate;
            for(int i=0;i<s.Walls.Length;i++)
            {
                var w=s.Walls[i];
                Prism(model,Lower,Quad(w[0],w[1],w[3],w[4]),w[2],i==4?-s.Slab:w[5],0);
            }
            var wall=s.Walls[4];
            Prism(model,Cap,Quad(x-cap[0]/2,y-cap[1]/2,x+cap[0]/2,y+cap[1]/2),0,cap[2],0);
            var bed=Quad(x-bp[0]/2,y-bp[1]/2,x+bp[0]/2,y+bp[1]/2);
            Prism(model,Cap,bed,cap[2],cap[2]+cap[5],0);
            Prism(model,Plate,bed,cap[2]+cap[5],s.PostBase,0);
            foreach(var edge in new[]{wall[1]-cap[3],wall[4]})
                Prism(model,Jacket,Quad(wall[0],edge,wall[3],edge+cap[3]),-cap[4],0,0);
            // The assumed jacket wraps the wall at the slab level. Do not
            // cut the slab, place bore holes, or model any anchor embedment.
        }

        // All details below the working plan have separate scales. Only
        // BearingModel is registered directly to the surveyed WCS axes.
        void BearingDetail(object model,double left,double top,Support s)
        {
            var cap=s.Cap;var bp=s.Plate;var grid=s.Grid;var post=Input.Services.Columns[3];
            double x=left+1300,y=top-1910,f=Math.Min(2200/cap[0],1960/cap[1]);
            double cx=cap[0]*f/2,cy=cap[1]*f/2;
            double wx=bp[0]*f/2,wy=bp[1]*f/2;
            double px=(post[2]-post[0])*f/2,py=(post[3]-post[1])*f/2;
            double half=Support.Width(s.Walls[4])/2;
            Label(model,Note6,left,top,185,"06-6   /   B2' BASE STUDY   /   PRELIMINARY ONLY");
            Label(model,Note6,left,top-450,129,"PLAN  +Y UP");
            Label(model,Note6,left+2950,top-450,129,"SECTION  Y / Z");
            Box(model,Cap,x-cx,y-cy,x+cx,y+cy);
            Box(model,Plate,x-wx,y-wy,x+wx,y+wy);
            Box(model,Note6,x-px,y-py,x+px,y+py);
            foreach(double sign in new[]{-1.0,1.0})
            {
                double wy0=y+sign*half*f;
                Path2(model,Lower,new[]{x-cx,wy0,x+cx,wy0},false);
                foreach(double side in new[]{-1.0,1.0})
                {
                    double u=x+sign*grid[0]*f/2,v=y+side*grid[1]*f/2;
                    // Plus signs denote centres in the conceptual detail only.
                    Path2(model,Load,new[]{u-55,v,u+55,v},false);
                    Path2(model,Load,new[]{u,v-55,u,v+55},false);
                }
            }
            x=left+3930;
            f=Math.Min(1750/cap[1],1660/(s.PostBase+cap[4]));
            y=top-2070-(s.PostBase-cap[4])*f/2;
            double hi=y+s.PostBase*f,k=y+cap[2]*f,h=hi-bp[2]*f;
            double foot=y-cap[4]*f,wall=half*f,j=(half+cap[3])*f;
            Box(model,Lower,x-wall,foot,x+wall,y-s.Slab*f);
            Box(model,Jacket,x-j,foot,x-wall,y);
            Box(model,Jacket,x+wall,foot,x+j,y);
            Box(model,Note6,x-1150,y-s.Slab*f,x+1150,y);
            Box(model,Cap,x-cap[1]*f/2,y,x+cap[1]*f/2,k);
            Box(model,Cap,x-bp[1]*f/2,k,x+bp[1]*f/2,h);
            Box(model,Plate,x-bp[1]*f/2,h,x+bp[1]*f/2,hi);
            double proj=(post[3]-post[1])*f/2;
            Path2(model,Note6,new[]{x-proj,hi+360,x-proj,hi,x+proj,hi,x+proj,hi+360},false);

            double note=left+5400;
            double outside=grid[1]/2-half;
            Label(model,Note6,note,top-450,124,"01   /   CAP + BOTH WALL FACES");
            Label(model,Cap,note,top-885,118,"RC CAP  "+N(cap[0])+" x "+N(cap[1])+"   /   STUDY");
            Label(model,Plate,note,top-1220,118,"BP  "+N(bp[0])+" x "+N(bp[1])+" x "+N(bp[2]));
            Label(model,Load,note,top-1555,118,"4-M"+N(grid[2])+"   /   "+N(grid[0])+" x "+N(grid[1])+"  AXES");
            Label(model,Note6,note,top-1890,115,"5F WALL  T"+N(2*half)+"   /   Y DIRECTION");
            Label(model,Hold,note,top-2225,110,"AXIS "+N(Math.Abs(outside))+" mm "+(outside>=0?"OUTSIDE":"INSIDE")+" WALL FACE");
            Label(model,Hold,note,top-2560,110,"CAP OVERHANG  "+N(cap[1]/2-half)+" mm / FACE");
            Label(model,Jacket,note,top-2895,108,"PARTIAL CUT / JACKET DEPTH AND TIES TBD");
            Label(model,Note6,left,top-3430,114,"01   CAP / PLATE / JACKET SHAPES ARE SCHEMATIC.  UPPER ANCHORS IN NEW CAP ONLY.");
            Label(model,Hold,left,top-3780,114,"NO RC DRILLING.  VERIFY INTERFACE, BAR LOCATIONS, STAIR CLEARANCE AND WATERPROOFING.");
            Label(model,Hold,left,top-4130,114,"DETAILS NTS   /   NO SLAB-ONLY BEARING   /   RECHECK STEEL LENGTH AND CONNECTIONS.");
        }

        void LoadPath(object model,double left,double top,Support s)
        {
            // Enlarged offsets in a schematic transverse section, +Y right.
            double x=left+1450,axis=top-980;
            double factor=1040/s.Walls.Max(w=>Support.Width(w)+2*Math.Abs(s.Offset(w)));
            Label(model,Note6,left,top,177,"B2'   /   CONDITIONAL LOAD PATH   /   SECTION +Y");
            Label(model,Note6,left,top-460,116,"A2 SHIFT Y "+N(s.Shift)+"   /   SPAN "+N(s.Span)+"   /   SOURCE "+N(s.Span+s.Shift)+" mm");
            for(int i=0;i<s.Walls.Length;i++)
            {
                var w=s.Walls[i];double y=axis-(5-i)*420;
                Box(model,Lower,x+(w[1]-s.Y)*factor,y,x+(w[4]-s.Y)*factor,y+370);
                Label(model,Note6,left+140,y+105,132,(i+1)+"F");
            }
            Path2(model,Load,new[]{x,axis+125,x,axis-2070},false);
            Path2(model,Load,new[]{x-110,axis-1950,x,axis-2070,x+110,axis-1950},false);
            Label(model,Note6,left+2390,top-980,114,"B2' OLD ENVELOPE   /   NOT FOR REUSE");
            Label(model,Note6,left+2390,top-1290,114,
                "N "+N(s.Reference[0])+"   U "+N(s.Reference[1])+"   TARGET "+N(s.Reference[2])+"  kN");
            Label(model,Note6,left+2390,top-1600,114,
                "3-5F   T"+N(Support.Width(s.Walls[4]))+"   eY "+N(s.Offset(s.Walls[4]))+" mm");
            Label(model,Note6,left+2390,top-1910,114,
                "1-2F   T"+N(Support.Width(s.Walls[0]))+"   eY "+N(s.Offset(s.Walls[0]))+" mm");
            Label(model,Hold,left+2390,top-2240,114,"RECALCULATE REACTIONS   /   CHECK 3F TRANSFER");
            Label(model,Hold,left+2390,top-2560,114,"A2 SUPPORT AND FOUNDATION UNVERIFIED");
            Label(model,Note6,left+2390,top-2880,114,"LOCAL WALL SLICES ONLY   /   NO CAPACITY CHECK");
            Label(model,Note6,left,top-3430,112,"IF RC VERIFIED   /   COMPRESSION VIA CAP.  UPLIFT VIA CAP TIES AND JACKETS.");
            Label(model,Load,left,top-3780,112,"02   IF UNVERIFIED, STUDY A BYPASS BEAM OR POSTS TO CONFIRMED SUPPORTS.");
            Label(model,Hold,left,top-4130,112,"SUPPORTS / CONNECTIONS / FOOTINGS TBD.  NOT FOR CONSTRUCTION.");
        }

        void DrawSupport(object model,double left,double right,double top)
        {
            var s=Input.Bearing;
            double x=Math.Max(left+10400,right+1100);
            BearingModel(model,s);
            BearingDetail(model,left,top,s);
            LoadPath(model,x,top,s);
        }
    }
}
