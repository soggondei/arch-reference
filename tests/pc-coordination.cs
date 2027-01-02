// PowerShell from the repository root. No ZYXCAD installation or files needed.
// $test = Join-Path $env:TEMP ("coord-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.Collections.Generic;
using System.Linq;
using System.Web.Script.Serialization;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;

internal static class TestCoordination
{
    static object Box(double x, double y, double a, double b) { return new { x0=x, y0=y, x1=a, y1=b }; }
    static object Column(double x, double y) { return Box(x,y,x+.15,y+.15); }
    static double[] P(double x,double y) { return new[]{x,y}; }
    internal static Record Sample(string name, bool coordinated)
    {
        var plan = new {
            plan=name, stamp=new string('a',64), floor=3, t=.2, shell=.2, add=51,
            outer=new[]{P(0,0),P(10,0),P(10,6),P(0,6)},
            inner=new[]{P(.2,.2),P(9.8,.2),P(9.8,5.8),P(.2,5.8)},
            stair=Box(.1,4.3,5,5.9), entry=new{x=2.5,width=.9},
            reference=Box(7,-.7,9.8,.9), originalDoor=new{x=8,width=.9},
            room=Box(6.5,.2,9.8,2), door=new{x=7.8,width=.9},roomArea=5.94,storageArea=39.56,
            coordination=new {
                columns=new[]{Column(.4,.02),Column(3,.02),Column(5,.02),Column(9,.02),
                    Column(5.25,5.82),Column(6.5,5.82),Column(7.8,5.82),Column(9.2,5.82)},
                windows=new[]{Box(1,.02,2,.18),Box(3.5,.02,4.7,.18),Box(7.5,.02,8.5,.18)},
                fixtures=new[]{Box(6.7,.5,7.1,1.2),Box(9.3,.5,9.7,1.1)},
                risers=new[]{P(6,1),P(6.15,1),P(7.5,6.1),P(7.65,6.1)},
                pipes=new[]{new[]{P(6,1),P(6,1.12),P(6.9,1.12)},new[]{P(6.15,1),P(6.15,.39),P(9.5,.39),P(9.5,.78)}}
            }
        };
        var json = new JavaScriptSerializer { MaxJsonLength=16384,RecursionLimit=10 };
        var result = (Record)json.DeserializeObject(json.Serialize(plan));
        if(!coordinated)result.Remove("coordination");
        return result;
    }
    static int invalid;
    static void Reject(Action<Record> change)
    {
        var b=Sample("B",true);
        change((Record)b["coordination"]);
        try {PlanInput.Parse(new object[]{Sample("A",true),b});}
        catch(FormatException){invalid++;return;}
        throw new Exception("Accepted invalid geometry test "+invalid);
    }
    static void Check(bool ok) { if(!ok)throw new Exception("Unexpected geometry or layer state"); }

    // Late-bound test doubles only. In-memory verification exercises handles,
    // per-layer visibility, native polyline vertices and annotation text.
    public class Entity
    {
        public string Name {get;set;}
        public string Layer {get;set;}
        public string Handle {get;set;}
        public bool LayerOn {get;set;}
        public int Color {get;set;}
        public bool Closed {get;set;}
        public double[] Coordinates {get;set;}
        public double[] StartPoint {get;set;}
        public double[] EndPoint {get;set;}
        public string TextString {get;set;}
        public string StyleName {get;set;}
        public string FontFile {get;set;}
        public double[] Center {get;set;}
        public double Radius {get;set;}
        public double StartAngle {get;set;}
        public double EndAngle {get;set;}
    }
    public class FakeDrawing
    {
        public string FullName { get; private set; }
        public int ActiveSpace {get;set;}
        public Entity ActiveLayer {get;set;}
        public FakeDrawing ActiveDocument {get{return this;}}
        public readonly FakeLayers Layers=new FakeLayers();
        public readonly FakeLayers TextStyles=new FakeLayers();
        public FakeDrawing ModelSpace {get{return this;}}
        public readonly List<Entity> Entities=new List<Entity>();
        public int Count {get{return Entities.Count;}}
        public FakeDrawing()
        {
            FullName = System.IO.Path.GetFullPath("in-memory.dwg");
            ActiveSpace=1;
            Layers.Add("0");
            TextStyles.Add("lvlab-ko").FontFile="existing.shx";
        }
        public class FakeLayers
        {
            readonly List<Entity> entries=new List<Entity>();
            public int Count {get{return entries.Count;}}
            public Entity Add(string name)
            {
                var layer=new Entity {Name=name,LayerOn=true};
                entries.Add(layer);
                return layer;
            }
            public Entity Item(int index){return entries[index];}
            public Entity Item(string name){return entries.Single(x=>x.Name==name);}
        }
        public Entity HandleToObject(string id){return Entities.Single(x=>x.Handle==id);}
        public void Activate(){}
        public void SetVariable(string name,string value){}
        public object GetVariable(string name){return 4;}
        public void Regen(int mode){}
        public void ZoomWindow(double[] a,double[] b){}
        public Entity Append(Entity entity)
        {
            entity.Handle=(Entities.Count+1).ToString("X");Entities.Add(entity);return entity;
        }
        public Entity AddLightWeightPolyline(double[] pts){return Append(new Entity{Coordinates=(double[])pts.Clone()});}
        public Entity AddLine(double[] a,double[] b)
        {
            return Append(new Entity{StartPoint=(double[])a.Clone(),EndPoint=(double[])b.Clone()});
        }
        public Entity AddText(string text,double[] position,double height){return Append(new Entity{TextString=text});}
        public Entity AddArc(double[] c,double radius,double start,double end)
        {
            return Append(new Entity{Center=c,Radius=radius,StartAngle=start,EndAngle=end});
        }
    }
    static void Draw(PlanInput plan)
    {
        var d=new FakeDrawing();
        var drawing=new PlanDrawing(plan,d.ModelSpace.Count);
        drawing.Draw(d,d,d.FullName);
        drawing.Verify(d,d.FullName);
        Check(d.TextStyles.Item("lvlab-ko").FontFile=="existing.shx");
        var text=d.Entities.Where(e=>e.TextString!=null).ToArray();
        Check(text.All(e=>e.StyleName=="LVLAB-KO-2"));
        Check(text.Any(e=>e.TextString.Contains("3층 증축 "+plan.Plan+"안")));
        Check(text.Any(e=>e.TextString.Contains("화장실  5.94 m²")));
        Check(text.Any(e=>e.TextString.Contains("창고  39.56 m²")));
        var style=d.TextStyles.Item(text[0].StyleName);
        string font=style.FontFile;
        Check(System.IO.Path.GetFileName(font)=="malgun.ttf");
        text[0].StyleName="Standard";
        try {drawing.Verify(d,d.FullName);throw new Exception("Undetected text style change");}
        catch(System.IO.InvalidDataException){text[0].StyleName=style.Name;}
        style.FontFile="simplex.shx";
        try {drawing.Verify(d,d.FullName);throw new Exception("Undetected font change");}
        catch(System.IO.InvalidDataException){style.FontFile=font;}
        var paths=d.Entities.Where(e=>e.Layer=="LV64-PIPE" && !e.Closed).ToArray();
        if(plan.Services==null){Check(paths.Length==0);return;}
        Check(paths.Length==2 && paths[0].Coordinates[0]==6000 && paths[1].Coordinates.Last()==780);
        Check(d.Entities.Count(e=>e.Layer=="LV64-PIPE" && e.Closed)==2);
        Check(d.Entities.Count(e=>e.Layer=="LV64-COLUMN" && e.Closed)==8);
        Check(d.Entities.Count(e=>e.Layer=="LV64-RISER" && e.Closed)==4);
        Check(d.Entities.Any(e=>e.Layer=="LV64-WINDOW" && e.Closed));
        Check(d.Entities.Any(e=>e.Layer=="LV64-BASIN" && e.Closed));
        Check(d.Entities.Any(e=>e.Layer=="LV64-WC" && e.Closed));
        Check(text.Any(e=>e.TextString.Contains("슬리브·접속 미확정")));
        paths[1].Coordinates[0]+=1;
        try {drawing.Verify(d,d.FullName);}
        catch(System.IO.InvalidDataException){return;}
        throw new Exception("Undetected pipe coordinate change");
    }
    public static void Main()
    {
        Draw(PlanInput.Parse(new object[]{Sample("A",false)})[0]);
        var batch=PlanInput.Parse(new object[]{Sample("A",true),Sample("B",true)});
        Draw(batch[0]); Draw(batch[1]);
        try {PlanInput.Parse(new object[]{Sample("A",true),Sample("B",false)});throw new Exception("Mixed batch");}
        catch(FormatException){invalid++;}
        Reject(r=>r.Add("command","not a command"));
        Reject(r=>r.Remove("risers"));
        Reject(r=>r["windows"]=null);
        Reject(r=>r["fixtures"]=new object[0]);
        Reject(r=>r["windows"]=new object[13]);
        Reject(r=>((object[])r["columns"])[1]=((object[])r["columns"])[0]);
        Reject(r=>((Record)((object[])r["columns"])[0])["x1"]=.80);
        Reject(r=>((Record)((object[])r["windows"])[0])["y1"]=1.0);
        Reject(r=>((Record)((object[])r["fixtures"])[1])["x1"]=double.PositiveInfinity);
        Reject(r=>((Record)((object[])r["fixtures"])[0])["y0"]=0);
        Reject(r=>((object[])((object[])r["risers"])[3])[0]=8.0);
        Reject(r=>((object[])((object[])r["risers"])[1])[0]="6.15");
        Reject(r=>((object[])r["pipes"])[0]=new object[13]);
        Reject(r=>((object[])r["pipes"])[0]=((object[])r["pipes"])[1]);
        Reject(r=>((object[])((object[])r["pipes"])[0])[1]=new object[]{6.9,.6});
        Reject(r=>((object[])((object[])r["pipes"])[0])[2]=new object[]{8,1.12});
        Console.WriteLine("Legacy and coordinated drawing verification passed, rejected "+invalid+" invalid inputs.");
    }
}
