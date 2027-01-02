// In-memory change overlay verification. All geometry is synthetic.
// $test = Join-Path $env:TEMP ("changes-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" /main:TestChanges scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs tests\pc-volume.cs tests\pc-support.cs tests\pc-evidence.cs tests\pc-revision.cs tests\pc-changes.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.IO;
using System.Linq;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;
using Drawing = TestCoordination.FakeDrawing;

internal static class TestChanges
{
    static int rejected;
    static void Check(bool ok,[System.Runtime.CompilerServices.CallerLineNumber]int line=0)
    {
        if(!ok)throw new Exception("Change test failed at line "+line);
    }
    static void Near(double actual,double expected){Check(Math.Abs(actual-expected)<.00001);}
    static Record Box(double x,double y,double u,double v)
    {
        return new Record {{"x0",x},{"y0",y},{"x1",u},{"y1",v}};
    }
    static Record Sample(string name)
    {
        var p=TestRevision.Sample(name);
        p["changes"]=new Record {
            {"bounds",new object[]{.2,-.7,9.8,5.8,5.15,4.15}},
            {"windows",new object[0]},{"duplicates",0}
        };
        return p;
    }
    static void Reject(Action<Record,Record> mutate,bool pair=false)
    {
        var p=Sample(pair?"B":"A");
        mutate(p,(Record)p["changes"]);
        object[] input=pair?new object[]{Sample("A"),p}:new object[]{p};
        try {PlanInput.Parse(input);}
        catch(FormatException)
        {
            dynamic r=PlanWriter.Write("in-memory.dwg",input);
            Check(r.kind=="error"&&r.code=="invalid");
            rejected++;return;
        }
        throw new Exception("Invalid comparison accepted at "+rejected);
    }
    static void Tamper(PlanDrawing w,Drawing d,Action change,Action restore)
    {
        change();
        try {w.Verify(d,d.FullName);throw new Exception("Change overlay edit went undetected");}
        catch(InvalidDataException) {}
        finally {restore();}
        w.Verify(d,d.FullName);
    }
    static void Verify(PlanInput p,Drawing d)
    {
        var w=new PlanDrawing(p,0);
        w.Draw(d,d,d.FullName);w.Verify(d,d.FullName);
        var rows=d.Entities.Where(q=>q.Layer.StartsWith("LV69-")).ToArray();
        Check(d.Entities.Any(q=>q.Layer=="LV68-LIST"));
        if(p.Changes==null){Check(rows.Length==0&&d.Layers.Count==44);return;}
        Check(d.Layers.Count==50&&rows.Select(z=>z.Layer).Distinct().Count()==6);
        var c=p.Changes;
        Near(c.Net,55.2);Near(c.Storage,49.8);Near(c.AsDrawn,48.8325);
        Near(c.Toilet,4.48);Near(c.Threshold,.18);Near(c.Wall,.74);
        var text=rows.Where(v=>v.TextString!=null).Select(v=>v.TextString).ToArray();
        Check(text.Any(t=>t.Contains("06-9")&&t.Contains(p.Plan+"안")&&t.Contains("변경점")));
        Check(text.Any(t=>t.Contains("구조 확인 보류")&&t.Contains("시공용 사용 금지")));
        foreach(string t in new[]{"49.8000","39.5600","-10.2400","4.4800","5.9400","+1.4600","55.2000","46.5600","-8.6400"})
            Check(text.Contains(t));
        Check(text.Any(t=>t.Contains("마감선 기준 48.8325")));
        Check(text.Any(t=>t.Contains("RC 기준 조정분 0.9675")));
        Check(text.Any(t=>t.Contains("출입문 개구부")&&t.Contains("수량 변동 없음")));
        Check(text.Any(t=>t.Contains("화장실 문")&&t.Contains("ΔX -200")&&t.Contains("ΔY 1100")));
        Check(text.Any(t=>t.Contains("창 폭 합계 3200")&&t.Contains("중복 제외 "+c.Duplicates+"개")));
        Check(text.Any(t=>t.Contains("원본 외창 미검출"))==(c.Windows.Length==0));
        Check(text.Any(t=>t.Contains("외창 식별")&&t.Contains("증감 "+(c.Windows.Length==0?"+3":"-1"))));
        var old=rows.Where(q=>q.Layer=="LV69-BEFORE"&&q.Closed).ToArray();
        var next=rows.Where(q=>q.Layer=="LV69-AFTER"&&q.Closed).ToArray();
        var windows=rows.Where(q=>q.Layer=="LV69-WIN"&&q.Closed).ToArray();
        Check(old.Length==4+c.Windows.Length&&next.Length==4&&windows.Length==3);
        double[] contour=old[0].Coordinates,inner=next[0].Coordinates;
        Check(contour.Length==12&&inner.Length==8);
        double k=(contour[2]-contour[0])/9600;
        Check(k>0);
        Near((inner[1]-contour[1])/k,900);
        Near((contour[6]-contour[0])/k,4950);
        Near((windows[1].Coordinates[2]-windows[1].Coordinates[0])/k,1200);
        var move=rows.Single(q=>q.Layer=="LV69-DOOR"&&q.Coordinates!=null&&q.Coordinates.Length==4);
        var pts=move.Coordinates;
        Near((pts[2]-pts[0])/k,-200);Near((pts[3]-pts[1])/k,1100);
        var delta=rows.Single(q=>q.TextString=="-10.2400");
        Tamper(w,d,()=>delta.TextString="0",()=>delta.TextString="-10.2400");
        Tamper(w,d,()=>pts[0]++,()=>pts[0]--);
        Tamper(w,d,()=>contour[6]++,()=>contour[6]--);
        var win=windows[0];
        Tamper(w,d,()=>win.Closed=false,()=>win.Closed=true);
        Console.WriteLine("{0} {1} comparison objects, {2} original windows",p.Plan,rows.Length,c.Windows.Length);
    }
    public static void Main()
    {
        Verify(PlanInput.Parse(new object[]{TestRevision.Sample("A")})[0],new Drawing());
        var both=PlanInput.Parse(new object[]{Sample("A"),Sample("B")});
        Verify(both[0],new TestVolume.PolyDrawing());Verify(both[1],new Drawing());
        var data=Sample("B");
        var review=(Record)data["changes"];
        review["windows"]=new object[]{Box(1,-.9,2,-.7),Box(6,5.8,7,6),Box(0,1,.2,2),Box(9.8,2,10,3)};
        review["duplicates"]=2;
        Verify(PlanInput.Parse(new object[]{data})[0],new TestVolume.PolyDrawing());
        Reject((p,t)=>p.Remove("sheets"));
        Reject((p,t)=>p.Remove("changes"),true);
        Reject((p,t)=>((object[])t["bounds"])[4]=5.25,true);
        Reject((p,t)=>t["windows"]=new object[]{Box(1,-.9,2,-.7)},true);
        Reject((p,t)=>p["changes"]=null);
        Reject((p,t)=>t["text"]="untrusted");
        Reject((p,t)=>t["storageArea"]=1);
        Reject((p,t)=>t.Remove("bounds"));
        Reject((p,t)=>t["bounds"]=new object[5]);
        foreach(var bad in new object[]{"0.2",Double.NaN,Double.PositiveInfinity,1e10,.4})
            Reject((p,t)=>((object[])t["bounds"])[0]=bad);
        Reject((p,t)=>((object[])t["bounds"])[1]=-.8);
        Reject((p,t)=>((object[])t["bounds"])[2]=10);
        Reject((p,t)=>((object[])t["bounds"])[3]=7);
        Reject((p,t)=>((object[])t["bounds"])[4]=4);
        Reject((p,t)=>((object[])t["bounds"])[5]=4.4);
        Reject((p,t)=>t["duplicates"]=-1);
        Reject((p,t)=>t["duplicates"]=.5);
        Reject((p,t)=>t["duplicates"]=10001);
        Reject((p,t)=>t["windows"]=new object[65]);
        Reject((p,t)=>t["windows"]=new object[]{Box(2,1,3,1.2)});
        Reject((p,t)=>t["windows"]=new object[]{Box(1,-.9,2,-.7),Box(1.8,-.9,3,-.7)});
        Reject((p,t)=>t["windows"]=new object[]{Box(1,-.9,1.1,-.7)});
        Reject((p,t)=>t["windows"]=new object[]{Box(5,5.8,7,6)});
        Console.WriteLine("Rejected {0} invalid comparisons before CAD access",rejected);
    }
}
