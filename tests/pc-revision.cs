// In-memory A/B sheet checks and projection round trip. No live ZYXCAD calls.
// $test = Join-Path $env:TEMP ("revision-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" /main:TestRevision scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs tests\pc-volume.cs tests\pc-support.cs tests\pc-evidence.cs tests\pc-revision.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.IO;
using System.Linq;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;
using Drawing = TestCoordination.FakeDrawing;
using Entity = TestCoordination.Entity;

internal static class TestRevision
{
    static int rejected;
    static void Check(bool valid,[System.Runtime.CompilerServices.CallerLineNumber]int line=0)
    {
        if(!valid)throw new Exception("Revision check failed at line "+line);
    }
    static void Near(double actual,double expected) {Check(Math.Abs(actual-expected)<.001);}
    static object[] Counts(Record t) {return (object[])t["counts"];}
    static object[] Marks(Record t) {return (object[])t["marks"];}
    internal static Record Sample(string name)
    {
        var p=TestEvidence.Sample(name);
        p["sheets"]=new Record {
            {"template",1},{"counts",new object[]{10,10,0,0,0,0,0,0,0,10}},
            {"marks",Enumerable.Repeat<object>(128,10).ToArray()}
        };
        if(name=="B")
        {
            // A different A2* centre with a beam on the original two axes.
            var columns=(object[])((Record)p["coordination"])["columns"];
            var post=(Record)columns[2];
            post["y0"]=.04;post["y1"]=.19;
            var beams=(object[])((Record)p["volume"])["beams"];
            beams[0]=new object[]{5,-.625,2.8,5.15,5.375,3};
        }
        return p;
    }

    static void Reject(Action<Record,Record> change,bool pair=false)
    {
        var p=Sample(pair?"B":"A");
        change(p,(Record)p["sheets"]);
        var args=pair?new object[]{Sample("A"),p}:new object[]{p};
        try {PlanInput.Parse(args);}
        catch(FormatException)
        {
            // Parsing has already failed. The writer must reject before COM.
            dynamic result=PlanWriter.Write("in-memory.dwg",args);
            Check(result.kind=="error" && result.code=="invalid");
            rejected++;
            return;
        }
        throw new Exception("Malformed revision accepted at case "+rejected);
    }
    static void Tamper(PlanDrawing writer,Drawing d,Action change,Action restore)
    {
        change();
        try {writer.Verify(d,d.FullName);throw new Exception("Missed revision edit");}
        catch(InvalidDataException) {}
        finally {restore();}
        writer.Verify(d,d.FullName);
    }
    static double MidX(Entity v) {return (v.Coordinates[0]+v.Coordinates[2])/2;}
    static void Verify(PlanInput p,Drawing d)
    {
        var w=new PlanDrawing(p,0);
        w.Draw(d,d,d.FullName);
        w.Verify(d,d.FullName);
        var rows=d.Entities.Where(e=>e.Layer.StartsWith("LV68-")).ToArray();
        Check(d.Entities.Any(e=>e.Layer=="LV67-RXN"));
        Check(d.Entities.Any(e=>e.Layer=="LV66-WALL"));
        if(p.Sheets==null)
        {
            Check(rows.Length==0 && d.Layers.Count==35);
            return;
        }
        Check(d.Layers.Count==44 && rows.Select(e=>e.Layer).Distinct().Count()==9);
        var text=rows.Where(e=>e.TextString!=null).Select(e=>e.TextString).ToArray();
        Check(text.Any(t=>t.Contains("06-8")&&t.Contains(p.Plan+"안")));
        Check(text.Any(t=>t.Contains("내력 판정 보류")&&t.Contains("시공용 사용 금지")));
        Check(text.Any(t=>t.Contains("기존 RC 천공 금지")));
        var ids=rows.Where(e=>e.Layer=="LV68-LIST"&&e.TextString!=null&&e.TextString.StartsWith("A-")).ToArray();
        Check(ids.Select(v=>v.TextString).SequenceEqual(new[]{"A-101","A-102","A-103","A-104","A-105","A-203","A-204","A-205","A-206","A-207"}));
        Check(text.Any(t=>t.Contains("기본 목록 기준"))==p.Sheets.Template);
        if(p.Sheets.Template)
        {
            Check(text.Count(t=>t=="개정 미확인")==10);
            Check(!text.Any(t=>t=="입력 목록과 일치"));
        }
        else
        {
            Check(text.Any(t=>t.Contains("사용자 목록 기준")));
            Check(text.Contains("누락") && text.Contains("중복") && text.Contains("개정 상이"));
            Check(text.Any(t=>t.Contains("목록 외")&&t.Contains("개정 미확인")));
            Check(text.Contains("현장 상이") && text.Contains("현장 미상") && text.Contains("도명 확인"));
            Check(text.Contains("대조 범위 밖") && text.Contains("입력 목록과 일치"));
        }

        // Move the actual column independently of the old axes. Both views
        // have the same horizontal scale even if section height is enlarged.
        var posts=rows.Where(v=>v.Layer=="LV68-NEW"&&v.Closed).ToArray();
        var cap=rows.First(v=>v.Layer=="LV68-BASE"&&v.Closed);
        Check(posts.Length==4);
        Near(MidX(posts[2])-MidX(posts[0]),7500);
        Near(MidX(posts[3])-MidX(posts[1]),7500);
        Near(MidX(cap),MidX(posts[1]));
        var old=rows.Where(v=>v.Layer=="LV68-OLD"&&v.TextString==null).Take(2).ToArray();
        double k=(old[1].Coordinates[0]-old[0].Coordinates[0])/6000;
        Check(k>0);
        Near((MidX(posts[0])-old[0].Coordinates[0])/k,p.Plan=="A"?720:740);
        Near((MidX(posts[1])-old[0].Coordinates[0])/k,3200);
        Near((MidX(posts[1])-MidX(posts[0]))/k,p.Bearing.Span);
        Check(text.Contains(p.Plan=="A"?"수정 경간 2480 mm":"수정 경간 2460 mm"));
        Check(text.Any(t=>t.Contains("일치하는 보 미확인"))==(p.Plan=="A"));
        Check(rows.Count(v=>v.Layer=="LV68-SECT"&&v.Closed)==(p.Plan=="A"?1:2));
        Tamper(w,d,()=>ids[0].TextString="A-999",()=>ids[0].TextString="A-101");
        Tamper(w,d,()=>posts[2].Coordinates[0]++,()=>posts[2].Coordinates[0]--);
        Tamper(w,d,()=>cap.Coordinates[1]++,()=>cap.Coordinates[1]--);
        Console.WriteLine("{0} {1} added {2} review objects; span {3:F0} mm",p.Plan,d.GetType().Name,rows.Length,p.Bearing.Span);
    }

    static void Run()
    {
        Verify(PlanInput.Parse(new object[]{TestEvidence.Sample("A")})[0],new Drawing());
        var batch=PlanInput.Parse(new object[]{Sample("A"),Sample("B")});
        Verify(batch[0],new TestVolume.PolyDrawing());
        Verify(batch[1],new Drawing());
        var custom=Sample("B");
        custom["sheets"]=new Record {
            {"template",0},{"counts",new object[]{9,11,1,1,1,1,1,1,1,2}},
            {"marks",new object[]{256,1,130,4,8,16,32,64,128,0}}
        };
        Verify(PlanInput.Parse(new object[]{custom})[0],new TestVolume.PolyDrawing());

        Reject((p,t)=>p.Remove("evidence"));
        Reject((p,t)=>p.Remove("sheets"),true);
        Reject((p,t)=>t["template"]=0,true);
        Reject((p,t)=>{Counts(t)[5]=1;Marks(t)[0]=136;},true);
        Reject((p,t)=>p["sheets"]=null);
        Reject((p,t)=>t["commands"]="forbidden");
        Reject((p,t)=>t.Remove("counts"));
        Reject((p,t)=>t.Remove("marks"));
        Reject((p,t)=>t["template"]=.5);
        Reject((p,t)=>t["template"]=2);
        Reject((p,t)=>t["counts"]=new object[11]);
        Reject((p,t)=>t["marks"]=new object[9]);
        Reject((p,t)=>Counts(t)[2]=-1);
        Reject((p,t)=>Counts(t)[0]=0);
        Reject((p,t)=>Counts(t)[0]=501);
        Reject((p,t)=>Counts(t)[1]=9);
        Reject((p,t)=>Counts(t)[1]=11);
        Reject((p,t)=>Counts(t)[2]=11);
        Reject((p,t)=>Counts(t)[3]=1.5);
        Reject((p,t)=>Counts(t)[7]=1);
        Reject((p,t)=>Counts(t)[8]=1);
        Reject((p,t)=>Counts(t)[9]=9);
        Reject((p,t)=>Marks(t)[9]="128");
        Reject((p,t)=>Marks(t)[9]=257);
        Reject((p,t)=>Marks(t)[9]=256);
        Reject((p,t)=>Marks(t)[0]=0);
        Reject((p,t)=>Marks(t)[0]=129);
        Reject((p,t)=>Marks(t)[0]=130);
        Reject((p,t)=>Marks(t)[0]=132);
        Console.WriteLine("Rejected {0} invalid requests before CAD access.",rejected);
    }
    public static int Main()
    {
        try {Run();return 0;}
        catch(Exception e) {Console.Error.WriteLine(e.ToString());return 1;}
    }
}
