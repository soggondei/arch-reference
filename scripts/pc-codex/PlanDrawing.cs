using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;

namespace LvLab
{
    // Native model-space geometry on new layers of a private DWG copy.
    // All positions are in the source drawing's WCS, in millimetres.
    internal sealed class PlanDrawing
    {
        internal readonly PlanInput Input;
        readonly int originalCount;
        readonly List<string> hidden=new List<string>();
        readonly List<Action<object>> checks=new List<Action<object>>();
        readonly HashSet<string> ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        static readonly CultureInfo Inv=CultureInfo.InvariantCulture;
        const string Outer="LV63-EXT", Core="LV63-STAIR", Wall="LV63-WALL", Door="LV63-DOOR",
            Dim="LV63-DIM", Note="LV63-NOTE", Alert="LV63-CHECK";
        static readonly string[] Names={Outer,Core,Wall,Door,Dim,Note,Alert};

        internal PlanDrawing(PlanInput input,int original)
        {
            Input=input;
            originalCount=original;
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
                Require(!name.StartsWith("LV63-",StringComparison.OrdinalIgnoreCase));
                if((bool)layers.Item(i).LayerOn) hidden.Add(name);
            }
            short[] colors={7,9,3,2,4,7,30};
            for(int i=0;i<Names.Length;i++)
            {
                dynamic layer=layers.Add(Names[i]);
                layer.Color=colors[i];
                if(i==0)d.ActiveLayer=layer;
            }
            foreach(string name in hidden) layers.Item(name).LayerOn=false;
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
            Label(model,Note,mid-Math.Min(500,width*.4),r[1]+170,Math.Min(120,width/14),"WC  "+N(p.RoomArea)+" m2");
            Label(model,Dim,x,north+140,115,"W "+N(w));
            Label(model,Note,left,top+940,225,"LV LAB    /    "+p.Floor+"F    /    PLAN "+p.Plan+"    /    06-3");
            Label(model,Note,left,top+470,155,"ADDITION  "+N(p.Add)+" m2       |       WC  "+N(width)+" x "+N(depth)+"       |       PARTITION  T "+N(t));
            Label(model,Dim,left,bottom-1050,135,"WEST WALL  dX "+N(r[0]-p.Reference[0])+"    |    NORTH WALL  dY "+N(depth-p.Reference[3]+p.Reference[1])+"    |    DOOR  dX "+N(x-p.OriginalDoor[0])+"   (mm vs 06-2)");
            Label(model,Dim,left,bottom-1430,135,"DOOR  X "+N(x)+"    Y "+N(r[3])+"    W "+N(w)+"    |    WC  WEST JAMB OFFSET "+N(x-r[0])+"    |    WCS mm");
            Label(model,Alert,left,bottom-1890,120,"REVIEW ONLY   /   CHECK COLUMN POSITIONS, WINDOWS, DOOR SWINGS AND SERVICES");
            Label(model,Alert,left,bottom-2230,120,"SOURCE LAYERS OFF   /   PARTITIONS AND DOOR ON LV63-WALL AND LV63-DOOR");
            d.Regen(1);
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            app.ZoomWindow(P(left-850,bottom-2800),P(right+1800,top+1750));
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
