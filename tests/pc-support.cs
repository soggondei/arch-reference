// In-memory write, serialized input validation and reopen checks. No CAD installation is required.
// $test = Join-Path $env:TEMP ("support-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" /main:TestSupport scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs tests\pc-volume.cs tests\pc-support.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;
using Drawing = TestCoordination.FakeDrawing;
using Poly = TestVolume.PolyDrawing;

internal static class TestSupport
{
    static int rejected;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength=16384, RecursionLimit=10 };

    internal static Record Sample(string name)
    {
        var result=TestVolume.Sample(name);
        result["floor"]=6;
        var cols=(object[])((Record)result["coordination"])["columns"];
        cols[3]=Json.DeserializeObject(Json.Serialize(new {x0=5,y0=2.50,x1=5.15,y1=2.65}));
        var detail=new {
            walls=Enumerable.Range(0,5).Select(i=>
                new[]{4.775,i<2?2.375:2.475,3.5*(i-5),5.375,2.675,3.5*(i-4)}).ToArray(),
            plate=new[]{.30,.30,.025},cap=new[]{.60,.45,.20,.09,.35,.02},
            grid=new[]{.21,.21,.016},seat=new[]{5.075,-.625},reference=new[]{65,15,18}
        };
        result["support"]=Json.DeserializeObject(Json.Serialize(detail));
        return result;
    }
    static void Check(bool valid,[System.Runtime.CompilerServices.CallerLineNumber]int line=0)
    {
        if(!valid) throw new Exception("Failed support check at line "+line);
    }
    static void Reject(Action<Record,Record> edit,bool paired=false)
    {
        var p=Sample(paired?"B":"A");
        edit(p,(Record)p["support"]);
        try {PlanInput.Parse(paired?new object[]{Sample("A"),p}:new object[]{p});}
        catch(FormatException) {rejected++;return;}
        throw new Exception("Accepted invalid support "+rejected);
    }
    static object[] Wall(Record s,int i) {return (object[])((object[])s["walls"])[i];}
    static void Move(Record p,Record s,double y,double width,double depth)
    {
        var post=(Record)((object[])((Record)p["coordination"])["columns"])[3];
        post["y0"]=y-.075;post["y1"]=y+.075;
        ((object[])s["cap"])[0]=width;
        ((object[])s["cap"])[1]=depth;
        for(int i=0;i<5;i++)
        {
            var w=Wall(s,i);
            w[0]=5.075-width/2;w[1]=y-(i<2?.2:.1);
            w[3]=5.075+width/2;w[4]=y+.1;
        }
    }

    static void Verify(PlanInput p,Drawing d)
    {
        var plan=new PlanDrawing(p,d.ModelSpace.Count);
        plan.Draw(d,d,d.FullName);
        plan.Verify(d,d.FullName);
        var s=p.Bearing;
        var entities=d.Entities;
        var texts=entities.Where(e=>e.TextString!=null && e.Layer.StartsWith("LV66-")).Select(e=>e.TextString).ToArray();
        Check(texts.Any(t=>t.Contains("B2′ 주각 보강안") && t.Contains("예비 검토용")));
        Check(texts.Any(t=>t.Contains("기존 RC 천공 금지")));
        Check(texts.Any(t=>t.Contains("전이보") && t.Contains("우회 검토")));
        Check(texts.Any(t=>t.Contains("재사용 금지")));
        Check(texts.Any(t=>t.Contains("반력 재산정")));
        Check(texts.Any(t=>t.Contains("압축 N") && t.Contains("인발 U") && t.Contains("순인발 목표") && t.EndsWith("kN")));
        Check(texts.Any(t=>t.Contains("내력 미검토")));
        Check(texts.Any(t=>t.Contains("시공용 사용 금지")));
        Check(entities.Count(e=>e.Layer=="LV65-M1")==2);
        Check(d.Layers.Count-1==29);
        int n=d is Poly?4:12;
        var columns=entities.Where(e=>e.Layer=="LV65-COLUMN").ToArray();
        Check(columns.Length==8*n);
        var walls=entities.FindIndex(e=>e.Layer=="LV66-WALL");
        Check(walls>0 && entities.Skip(walls).All(e=>e.Layer.StartsWith("LV66-")));
        for(int i=0;i<10;i++)
        {
            string layer=i<5?"LV66-WALL":i<7?"LV66-CAP":i==7?"LV66-PLATE":"LV66-JACKET";
            var prism=entities.Skip(walls+i*n).Take(n).ToArray();
            Check(prism.Length==n && prism.All(e=>e.Layer==layer && !e.Closed && e.TextString==null));
            var points=prism.SelectMany(e=>d is Poly?e.Coordinates:e.StartPoint.Concat(e.EndPoint)).ToArray();
            var z=points.Where((v,k)=>k%3==2).ToArray();
            if(i<5)
            {
                Check(z.Min()==s.Walls[i][2] && z.Max()==(i==4?-s.Slab:s.Walls[i][5]));
                Check(points[0]==s.Walls[i][0] && points[1]==s.Walls[i][1]);
            }
            if(i==5) Check(z.Min()==0 && z.Max()==s.Cap[2]);
            if(i==6) Check(z.Min()==s.Cap[2] && z.Max()==s.Cap[2]+s.Cap[5]);
            if(i==7) Check(z.Min()==s.Cap[2]+s.Cap[5] && z.Max()==s.PostBase);
            if(i>7) Check(z.Min()==-s.Cap[4] && z.Max()==0);
        }
        for(int i=0;i<8;i++)
        {
            var post=columns[n*i];
            Check((d is Poly?post.Coordinates:post.StartPoint)[2]==(i==3?s.PostBase:0));
        }
        Console.WriteLine("{0} {1} {2} entities, 1F +{3}, cap +{4}, offset {5:F1} mm, shift {6:F1} mm",
            p.Plan,d.GetType().Name,entities.Count,walls,walls+5*n,s.Offset(s.Walls[0]),s.Shift);
        var altered=entities[walls+7*n];
        if(d is Poly) altered.Coordinates[5]+=.5;
        else altered.EndPoint[2]+=.5;
        try {plan.Verify(d,d.FullName);}
        catch(InvalidDataException) {return;}
        throw new Exception("Plate Z change missed");
    }

    public static int Main(string[] args)
    {
        try {Run(args);return 0;}
        catch(Exception e) {Console.Error.WriteLine(e.GetType().Name+" "+e.Message);return 1;}
    }
    static void Run(string[] args)
    {
        var batch=PlanInput.Parse(new object[]{Sample("A"),Sample("B")});
        Check(batch[0].Bearing.PostBase==245 && batch[0].Bearing.Offset(batch[0].Bearing.Walls[0])==50);
        Verify(batch[0],new Poly());
        Verify(batch[1],new Drawing());
        Reject((p,s)=>p["floor"]=5);
        Reject((p,s)=>p.Remove("volume"));
        Reject((p,s)=>p.Remove("support"),true);
        Reject((p,s)=>((object[])s["reference"])[0]=60,true);
        Reject((p,s)=>((object[])s["grid"])[0]=.2,true);
        Reject((p,s)=>s["command"]="unexpected");
        Reject((p,s)=>s["walls"]=new object[4]);
        Reject((p,s)=>Wall(s,1)[2]=-11);
        Reject((p,s)=>Wall(s,1)[4]=double.NaN);
        Reject((p,s)=>Wall(s,4)[5]=.1);
        Reject((p,s)=>Wall(s,3)[0]=15);
        Reject((p,s)=>Wall(s,3)[1]=2.474);
        Reject((p,s)=>Wall(s,0)[3]=5.5);
        Reject((p,s)=>{Wall(s,0)[1]=2.37;Wall(s,1)[1]=2.37;}); // contact limit
        Reject((p,s)=>{Wall(s,0)[4]=2.64;Wall(s,1)[4]=2.64;}); // post off wall
        Reject((p,s)=>Move(p,s,4.175,.60,.45)); // stair
        Reject((p,s)=>Move(p,s,1.575,1.9,.8)); // branch
        Reject((p,s)=>Move(p,s,.70,.6,1.2)); // adjacent post
        Reject((p,s)=>Move(p,s,5.54,.6,.8)); // adjacent post
        Reject((p,s)=>((object[])s["seat"])[0]=4.9);
        Reject((p,s)=>((object[])s["seat"])[1]=3);
        Reject((p,s)=>((object[])s["cap"])[1]=.32);
        Reject((p,s)=>((object[])s["cap"])[4]=.15);
        Reject((p,s)=>((object[])s["cap"])[5]=0);
        Reject((p,s)=>((object[])s["plate"])[0]=.61);
        Reject((p,s)=>((object[])s["plate"])[2]=-.025);
        Reject((p,s)=>((object[])s["grid"])[1]=.13);
        Reject((p,s)=>((object[])s["grid"])[0]=.295);
        Reject((p,s)=>((object[])s["grid"])[2]=".016");
        Reject((p,s)=>((object[])s["reference"])[1]=double.PositiveInfinity);
        Reject((p,s)=>((object[])s["reference"])[2]=-1);
        Console.WriteLine("Rejected {0} invalid support inputs and detected Z edits in both modes.",rejected);
        if(args.Length>0)
        {
            var request=(Record)Json.DeserializeObject(File.ReadAllText(args[0]));
            foreach(var plan in PlanInput.Parse((object[])request["plans"])) Verify(plan,new Poly());
        }
    }
}
