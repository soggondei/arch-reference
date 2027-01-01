using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;

namespace LvLab
{
    // Native model-space geometry on new layers of a private DWG copy.
    // All positions are in the source drawing's WCS, in millimetres.
    internal sealed partial class PlanDrawing
    {
        internal readonly PlanInput Input;
        readonly int originalCount;
        readonly List<string> hidden=new List<string>();
        readonly List<Action<object>> checks=new List<Action<object>>();
        readonly HashSet<string> ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        static readonly CultureInfo Inv=CultureInfo.InvariantCulture;
        const string Outer="LV63-EXT", Core="LV63-STAIR", Wall="LV63-WALL", Door="LV63-DOOR",
            Dim="LV63-DIM", Note="LV63-NOTE", Alert="LV63-CHECK";
        const string Column="LV64-COLUMN", Window="LV64-WINDOW", Wc="LV64-WC", Basin="LV64-BASIN",
            Pipe="LV64-PIPE", Riser="LV64-RISER", Review="LV64-NOTE";
        readonly string[] Names={Outer,Core,Wall,Door,Dim,Note,Alert};
        readonly short[] colors={7,9,3,2,4,7,30};

        internal PlanDrawing(PlanInput input,int original)
        {
            Input=input;
            originalCount=original;
            if (input.Study!=null)
            {
                Names=Names.Concat(new[]{Window,Wc,Basin,Riser,Post3,Beam3,Slab3,Wc3,Basin3,M1,Check3,Profile,Note3,WcProfile,BasinProfile}).ToArray();
                colors=colors.Concat(new short[]{4,7,7,2,6,8,9,30,150,2,2,9,7,30,150}).ToArray();
                if (input.Bearing!=null)
                {
                    Names=Names.Concat(new[]{Lower,Cap,Plate,Jacket,Load,Note6,Hold}).ToArray();
                    colors=colors.Concat(new short[]{9,4,6,3,2,7,30}).ToArray();
                    if (input.Audit!=null)
                    {
                        Names=Names.Concat(new[]{Axis7,Reaction7,Ref7,Hold7,Check7}).ToArray();
                        colors=colors.Concat(new short[]{4,2,9,30,7}).ToArray();
                    }
                }
            }
            else if (input.Services!=null)
            {
                Names=Names.Concat(new[]{Column,Window,Wc,Basin,Pipe,Riser,Review}).ToArray();
                colors=colors.Concat(new short[]{6,4,7,7,30,2,9}).ToArray();
            }
        }
        static void Require(bool ok) { if(!ok)throw new InvalidDataException(); }
        static string N(double n) {return n.ToString("0.###",Inv);}
        static double[] P(double x,double y) {return new[]{x,y,0.0};}
        static void Match(double actual,double expected) {Require(Math.Abs(actual-expected)<.001);}
        static void Point(object coordinates,double[] expected)
        {
            var data=coordinates as Array;
            Require(data!=null && data.Length==expected.Length);
            int i=0;
            foreach(object value in data) Match(Convert.ToDouble(value,Inv),expected[i++]);
        }
        void Track(object entity,string layer,Action<object> check)
        {
            dynamic item=entity;
            item.Layer=layer;
            // Imported sheets can have a fixed true-black current pen even
            // when the new layer uses a contrasting colour.
            item.Color=(short)256;
            string handle=item.Handle;
            Require(!String.IsNullOrEmpty(handle) && ids.Add(handle));
            checks.Add(delegate(object doc){
                dynamic e=((dynamic)doc).HandleToObject(handle);
                Require((string)e.Layer==layer && (string)e.Handle==handle && (int)e.Color==256);
                check((object)e);
            });
        }
        void Path2(object model,string layer,double[] coords,bool closed)
        {
            dynamic line=((dynamic)model).AddLightWeightPolyline(coords);
            line.Closed=closed;
            Track((object)line,layer,delegate(object val){
                dynamic e=val;
                Require((bool)e.Closed==closed);
                Point((object)e.Coordinates,coords);
            });
        }
        void Ring(object model,string layer,double[][] poly)
        {
            var coords=new List<double>();
            foreach(double[] v in poly)coords.AddRange(v);
            Path2(model,layer,coords.ToArray(),true);
        }
        void Box(object model,string layer,double x,double y,double a,double b)
        {
            Require(a>x && b>y);
            Path2(model,layer,new[]{x,y,a,y,a,b,x,b},true);
        }
        void Swing(object model,string layer,double x,double y,double width,bool north)
        {
            Path2(model,layer,new[]{x,y,x,y+(north?width:-width)},false);
            double start=north?0:Math.PI*1.5, end=north?Math.PI*.5:Math.PI*2;
            var hinge=P(x,y);
            object arc=((dynamic)model).AddArc(hinge,width,start,end);
            Track(arc,layer,delegate(object val){
                dynamic e=val;
                Point((object)e.Center,hinge);
                Match((double)e.Radius,width);
                Match(Math.Cos((double)e.StartAngle),Math.Cos(start));
                Match(Math.Sin((double)e.StartAngle),Math.Sin(start));
                Match(Math.Cos((double)e.EndAngle),Math.Cos(end));
                Match(Math.Sin((double)e.EndAngle),Math.Sin(end));
            });
        }
        void Label(object model,string layer,double x,double y,double size,string text)
        {
            object label=((dynamic)model).AddText(text,P(x,y),size);
            Track(label,layer,delegate(object val){Require((string)((dynamic)val).TextString==text);});
        }
        void Layers(object document)
        {
            dynamic d=document,layers=d.Layers;
            int count=layers.Count;
            Require(count>0 && count<1500);
            for(int i=0;i<count;i++)
            {
                string name=layers.Item(i).Name;
                Require(!name.StartsWith("LV63-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV64-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV65-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV66-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV67-",StringComparison.OrdinalIgnoreCase));
                if((bool)layers.Item(i).LayerOn) hidden.Add(name);
            }
            for(int i=0;i<Names.Length;i++)
            {
                dynamic layer=layers.Add(Names[i]);
                layer.Color=colors[i];
                if(i==0)d.ActiveLayer=layer;
            }
            foreach(string name in hidden) layers.Item(name).LayerOn=false;
        }

        // Use the measured fixture envelopes. The internal outlines are
        // schematic symbols, not manufacturer details or connection sizes.
        void Fixture(object model,string layer,double[] box)
        {
            double x=box[0],y=box[1],w=box[2]-x,h=box[3]-y;
            Box(model,layer,x,y,x+w,y+h);
            bool toilet=layer==Wc;
            if (toilet) Path2(model,layer,new[]{x,y+h*.25,x+w,y+h*.25},false);
            var oval=new double[32];
            for (int i=0;i<16;i++)
            {
                double a=i*Math.PI/8;
                oval[2*i]=x+w*(.5+.36*Math.Cos(a));
                oval[2*i+1]=y+h*((toilet?.625:.5)+.30*Math.Sin(a));
            }
            Path2(model,layer,oval,true);
        }
        void DrawServices(object model,double left,double bottom,double top)
        {
            var s=Input.Services;
            if (Input.Study==null)
                foreach (var c in s.Columns) Box(model,Column,c[0],c[1],c[2],c[3]);
            foreach (var w in s.Windows)
            {
                Box(model,Window,w[0],w[1],w[2],w[3]);
                double x=(w[0]+w[2])/2,y=(w[1]+w[3])/2;
                Path2(model,Window,w[2]-w[0]>w[3]-w[1]?
                    new[]{w[0],y,w[2],y}:new[]{x,w[1],x,w[3]},false);
            }
            Fixture(model,Wc,s.Fixtures[0]);
            Fixture(model,Basin,s.Fixtures[1]);
            if (Input.Study==null)
            {
                foreach (var pipe in s.Pipes) Path2(model,Pipe,pipe.SelectMany(v=>v).ToArray(),false);
                foreach (double y in s.SleeveY)
                    Box(model,Pipe,Input.Room[0]-Input.T,y-60,Input.Room[0],y+60);
            }
            for (int i=0;i<s.Risers.Length;i++)
            {
                // Diamond symbols at the source centres, never a shaft diameter.
                double x=s.Risers[i][0],y=s.Risers[i][1];
                Path2(model,Riser,new[]{x-50,y,x,y-50,x+50,y,x,y+50},true);
                if(i==0) Label(model,Riser,x-790,y-45,105,"M1 REF");
                if(i==2) Label(model,Riser,x-780,y-335,105,"M2 REF");
            }
            if (Input.Study==null)
                Label(model,Review,left,bottom-2540,110,
                    "RISER MARKS = PROJECTIONS   /   WALL BOXES = 120 mm STUDY WIDTH ONLY");
            RoomLabel(model,left,top);
        }
        void RoomLabel(object model,double left,double top)
        {
            var s=Input.Services;
            var r=Input.Room;
            var d=Input.Door;
            var obstacles=new List<double[]>(s.Fixtures);
            obstacles.AddRange(s.Columns);
            obstacles.Add(new[]{d[0],r[3]-d[1],d[0]+d[1],r[3]});
            foreach (var pipe in Input.Study==null?s.Pipes:Input.Study.Lines)
                for (int i=1;i<pipe.Length;i++)
                {
                    var a=pipe[i-1];var b=pipe[i];
                    obstacles.Add(new[]{Math.Min(a[0],b[0])-1,Math.Min(a[1],b[1])-1,
                        Math.Max(a[0],b[0])+1,Math.Max(a[1],b[1])+1});
                }
            string text="WC  "+N(Input.RoomArea)+" m2";
            foreach(double height in new[]{115.0,95.0})
            foreach(double fy in new[]{.50,.38,.62,.25,.75,.14,.86})
            foreach(double fx in new[]{.50,.40,.60,.30,.70,.22,.78})
            {
                double width=text.Length*height;
                double x=r[0]+fx*(r[2]-r[0])-width/2,y=r[1]+fy*(r[3]-r[1])-height/2;
                var label=new[]{x-65,y-65,x+width+65,y+height+65};
                if (label[0]<r[0] || label[2]>r[2] || label[1]<r[1] || label[3]>r[3] ||
                    obstacles.Any(b=>PlanInput.Clash(b,label))) continue;
                Label(model,Note,x,y,height,text);
                return;
            }
            Label(model,Note,left+7900,top+955,135,text);
        }

        internal void Draw(object application,object document,string path)
        {
            dynamic app=application,d=document;
            Require(PlanWriter.Owns(document,path) && (int)d.ModelSpace.Count==originalCount);
            d.Activate();
            if ((int)d.ActiveSpace!=1) d.ActiveSpace=1;
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            Layers(document);
            d.SetVariable("CECOLOR","BYLAYER");
            object model=d.ModelSpace;
            var p=Input;
            var r=p.Room;
            var s=p.Stair;
            double t=p.T,x=p.Door[0],w=p.Door[1],a=p.Entry[0],b=p.Entry[1];
            double west=r[0]-t,north=r[3]+t;
            double lining=Math.Min(200,Math.Min((s[3]-s[1])/3,Math.Min(a-s[0],s[2]-a-b)));
            Ring(model,Outer,p.Outer);
            Ring(model,Outer,p.Inner);
            Box(model,Wall,west,r[1],r[0],north);
            Box(model,Wall,r[0],r[3],x,north);
            Box(model,Wall,x+w,r[3],r[2],north);
            Swing(model,Door,x,r[3],w,false);
            Box(model,Core,s[0],s[1],s[0]+lining,s[3]);
            Box(model,Core,s[2]-lining,s[1],s[2],s[3]);
            Box(model,Core,s[0]+lining,s[3]-lining,s[2]-lining,s[3]);
            if(a>s[0]+lining+.001)Box(model,Core,s[0]+lining,s[1],a,s[1]+lining);
            if(s[2]-lining>a+b+.001)Box(model,Core,a+b,s[1],s[2]-lining,s[1]+lining);
            Swing(model,Core,a,s[1]+lining,b,true);
            double left=Double.MaxValue,right=Double.MinValue,top=Double.MinValue,bottom=Double.MaxValue;
            foreach(var v in p.Outer){
                left=Math.Min(left,v[0]);right=Math.Max(right,v[0]);
                top=Math.Max(top,v[1]);bottom=Math.Min(bottom,v[1]);
            }
            double width=r[2]-r[0],depth=r[3]-r[1],mid=(r[0]+r[2])/2;
            double row=bottom-510,col=right+440;
            Path2(model,Dim,new[]{r[0],row,r[2],row},false);
            Path2(model,Dim,new[]{col,r[1],col,r[3]},false);
            foreach(double u in new[]{r[0],r[2]})Path2(model,Dim,new[]{u,row-100,u,bottom-100},false);
            foreach(double v in new[]{r[1],r[3]})Path2(model,Dim,new[]{right+100,v,col+100,v},false);
            Label(model,Dim,mid-195,row+85,125,N(width));
            Label(model,Dim,col+130,(r[1]+r[3])/2,125,N(depth));
            Label(model,Note,s[0]+430,s[1]+420,150,"STAIR  /  FIXED");
            Label(model,Note,left+750,(s[1]+bottom)/2,180,"STORAGE  "+N(p.StorageArea)+" m2");
            if (p.Services==null)
                Label(model,Note,mid-Math.Min(500,width*.4),r[1]+170,Math.Min(120,width/14),"WC  "+N(p.RoomArea)+" m2");
            else DrawServices(model,left,bottom,top);
            Label(model,Dim,x,north+140,115,"W "+N(w));
            Label(model,Note,left,top+940,225,"LV LAB    /    "+p.Floor+"F    /    PLAN "+p.Plan+
                (p.Audit!=null?"    /    06-7":p.Bearing!=null?"    /    06-6":p.Study!=null?"    /    06-5":p.Services==null?"    /    06-3":"    /    06-4"));
            Label(model,Note,left,top+470,155,"ADDITION  "+N(p.Add)+" m2       |       WC  "+N(width)+" x "+N(depth)+"       |       PARTITION  T "+N(t));
            Label(model,Dim,left,bottom-1050,135,"WEST WALL  dX "+N(r[0]-p.Reference[0])+"    |    NORTH WALL  dY "+N(depth-p.Reference[3]+p.Reference[1])+"    |    DOOR  dX "+N(x-p.OriginalDoor[0])+"   (mm vs 06-2)");
            Label(model,Dim,left,bottom-1430,135,"DOOR  X "+N(x)+"    Y "+N(r[3])+"    W "+N(w)+"    |    WC  WEST JAMB OFFSET "+N(x-r[0])+"    |    WCS mm");
            if (p.Services==null)
            {
                Label(model,Alert,left,bottom-1890,120,"REVIEW ONLY   /   CHECK COLUMN POSITIONS, WINDOWS, DOOR SWINGS AND SERVICES");
                Label(model,Alert,left,bottom-2230,120,"SOURCE LAYERS OFF   /   PARTITIONS AND DOOR ON LV63-WALL AND LV63-DOOR");
            }
            else
            {
                Label(model,Alert,left,bottom-1890,120,"PROPOSED ONLY   /   REVIEW STRUCTURE, BRACING, WINDOWS AND SERVICES");
                Label(model,Alert,left,bottom-2230,120,"M1 SLEEVE AND TIE-IN UNCONFIRMED   /   M2 NOT EXTENDED   /   SOURCE LAYERS OFF");
            }
            if(p.Study!=null) DrawVolume(model,left,right,bottom,top);
            double row6=Math.Min(bottom-2800,top-7040)-500;
            if(p.Bearing!=null) DrawSupport(model,left,right,row6);
            double row7=row6-4950;
            if(p.Audit!=null) DrawEvidence(model,left,right,row7);
            d.Regen(1);
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            if (p.Audit!=null) app.ZoomWindow(P(left-1150,row7-5800),P(Math.Max(left+21700,right+12400),top+1750));
            else if (p.Bearing!=null) app.ZoomWindow(P(left-1150,row6-5150),P(Math.Max(left+21000,right+11300),top+1750));
            else if (p.Study==null) app.ZoomWindow(P(left-850,bottom-2800),P(right+1800,top+1750));
            else app.ZoomWindow(P(left-1150,Math.Min(bottom-2800,top-7040)),P(right+11300,top+1750));
            Require((int)d.ModelSpace.Count==originalCount+checks.Count);
        }

        internal void Verify(object document,string path)
        {
            dynamic d=document;
            Require(PlanWriter.Owns(document,path) && (int)d.ModelSpace.Count==originalCount+checks.Count);
            Require(Convert.ToInt32(d.GetVariable("INSUNITS"),Inv)==4);
            foreach(string name in Names) Require((bool)d.Layers.Item(name).LayerOn);
            foreach(string name in hidden) Require(!(bool)d.Layers.Item(name).LayerOn);
            foreach(var check in checks)check(document);
        }
    }
}
