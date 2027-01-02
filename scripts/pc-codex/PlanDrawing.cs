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
                        if(input.Link!=null)
                        {
                            Names=Names.Concat(new[]{Plan20,Section20,Detail20,Old20,New20,Dim20,Note20,Hold20}).ToArray();
                            colors=colors.Concat(new short[]{7,7,7,30,3,4,7,2}).ToArray();
                        }
                        if (input.Sheets!=null)
                        {
                            Names=Names.Concat(new[]{Plan8,Section8,Base8,Before8,After8,Dim8,Note8,Hold8,List8}).ToArray();
                            colors=colors.Concat(new short[]{9,9,6,8,3,4,7,30,4}).ToArray();
                            if(input.Changes!=null)
                            {
                                Names=Names.Concat(new[]{Old9,New9,Window9,Door9,Note9,Hold9}).ToArray();
                                colors=colors.Concat(new short[]{30,3,4,2,7,30}).ToArray();
                            }
                        }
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
        string noteStyle;
        const string NoteFont="malgun.ttf";
        void PrepareNotes(object document)
        {
            // Only style the added TEXT entities in our own copy. Leave imported
            // text, the active style and any same-named style definition intact.
            dynamic styles=((dynamic)document).TextStyles;
            int count=styles.Count;
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for(int i=0;i<count;i++)names.Add((string)styles.Item(i).Name);
            noteStyle="LVLAB-KO";
            for(int i=2;names.Contains(noteStyle);i++)noteStyle="LVLAB-KO-"+i;
            string font=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts),NoteFont);
            if(!File.Exists(font))throw new InvalidDataException("맑은 고딕 글꼴을 확인하세요.");
            dynamic style=styles.Add(noteStyle);
            style.FontFile=font;
        }
        void Label(object model,string layer,double x,double y,double size,string text)
        {
            dynamic label=((dynamic)model).AddText(text,P(x,y),size);
            label.StyleName=noteStyle;
            Track((object)label,layer,delegate(object val){
                dynamic e=val;
                Require((string)e.TextString==text && (string)e.StyleName==noteStyle);
            });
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
                    !name.StartsWith("LV67-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV68-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV69-",StringComparison.OrdinalIgnoreCase) &&
                    !name.StartsWith("LV620-",StringComparison.OrdinalIgnoreCase));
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
                if(i==0) Label(model,Riser,x-790,y-45,105,"M1 참고");
                if(i==2) Label(model,Riser,x-780,y-335,105,"M2 참고");
            }
            if (Input.Study==null)
                Label(model,Review,left,bottom-2540,110,
                    "입상관은 투영 위치 표시   /   벽체 관통부 폭 120 mm는 검토용 가정");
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
            string text="화장실  "+N(Input.RoomArea)+" m²";
            foreach(double height in new[]{115.0,95.0})
            foreach(double fy in new[]{.50,.38,.62,.25,.75,.14,.86})
            foreach(double fx in new[]{.50,.40,.60,.30,.70,.22,.78})
            {
                double width=(3*1.45+(text.Length-3)*.9)*height;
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
            PrepareNotes(document);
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
            Label(model,Note,s[0]+430,s[1]+420,150,"계단실  /  고정");
            Label(model,Note,left+750,(s[1]+bottom)/2,180,"창고  "+N(p.StorageArea)+" m²");
            if (p.Services==null)
                Label(model,Note,mid-Math.Min(720,width*.4),r[1]+170,Math.Min(120,width/16),"화장실  "+N(p.RoomArea)+" m²");
            else DrawServices(model,left,bottom,top);
            Label(model,Dim,x,north+140,115,"문 폭 "+N(w));
            Label(model,Note,left,top+940,225,"LV LAB    /    "+p.Floor+"층 증축 "+p.Plan+"안"+
                (p.Link!=null?"    /    06-20":p.Changes!=null?"    /    06-9":p.Sheets!=null?"    /    06-8":p.Audit!=null?"    /    06-7":p.Bearing!=null?"    /    06-6":p.Study!=null?"    /    06-5":p.Services==null?"    /    06-3":"    /    06-4"));
            Label(model,Note,left,top+470,155,"증축 면적  "+N(p.Add)+" m²     |     화장실  "+N(width)+" x "+N(depth)+"     |     칸막이벽  T"+N(t));
            Label(model,Dim,left,bottom-1050,135,"서측 벽 ΔX "+N(r[0]-p.Reference[0])+"    |    북측 벽 ΔY "+N(depth-p.Reference[3]+p.Reference[1])+"    |    출입문 ΔX "+N(x-p.OriginalDoor[0])+"   (06-2 대비, mm)");
            Label(model,Dim,left,bottom-1430,135,"출입문  X "+N(x)+"    Y "+N(r[3])+"    W "+N(w)+"    |    화장실 서측 벽~문틀 "+N(x-r[0])+"    |    WCS mm");
            if (p.Services==null)
            {
                Label(model,Alert,left,bottom-1890,120,"검토용   /   기둥 위치·창호·문 열림 방향·설비 확인");
                Label(model,Alert,left,bottom-2230,120,"원본 도면층 숨김   /   칸막이벽 LV63-WALL   /   출입문 LV63-DOOR");
            }
            else
            {
                Label(model,Alert,left,bottom-1890,120,"검토안   /   구조체·가새·창호·설비 확인 필요");
                Label(model,Alert,left,bottom-2230,120,"M1 슬리브·접속 미확정   /   M2 연장 없음   /   원본 도면층 숨김");
            }
            if(p.Study!=null) DrawVolume(model,left,right,bottom,top);
            double row6=Math.Min(bottom-2800,top-7040)-500;
            if(p.Bearing!=null) DrawSupport(model,left,right,row6);
            double row7=row6-4950;
            if(p.Audit!=null) DrawEvidence(model,left,right,row7);
            double listX=Math.Max(left+24300,right+13600);
            double[] linkBounds=p.Link==null?null:DrawLink(model,listX,top+940);
            if(p.Sheets!=null) DrawSheetReview(model,listX,top+940);
            double changeTop=Math.Min(row7-6100,top-19200);
            if(p.Changes!=null)DrawChanges(model,left,changeTop);
            d.Regen(1);
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            if (p.Link!=null) app.ZoomWindow(P(left-1150,Math.Min(row7-5800,linkBounds[1]-650)),P(linkBounds[0]+650,top+1750));
            else if (p.Changes!=null) app.ZoomWindow(P(left-1150,changeTop-10300),P(listX+23800,top+1750));
            else if (p.Sheets!=null) app.ZoomWindow(P(left-1150,Math.Min(row7-5800,top-18800)),P(listX+23800,top+1750));
            else if (p.Audit!=null) app.ZoomWindow(P(left-1150,row7-5800),P(Math.Max(left+21700,right+12400),top+1750));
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
            string font=d.TextStyles.Item(noteStyle).FontFile;
            Require(String.Equals(Path.GetFileName(font),NoteFont,StringComparison.OrdinalIgnoreCase));
            foreach(string name in Names) Require((bool)d.Layers.Item(name).LayerOn);
            foreach(string name in hidden) Require(!(bool)d.Layers.Item(name).LayerOn);
            foreach(var check in checks)check(document);
            if(Input!=null&&Input.Link!=null)VerifyLink(document);
        }
    }
}
