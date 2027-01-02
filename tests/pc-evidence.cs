// Source checks, force equilibrium and drawing verification in memory only.
// $test = Join-Path $env:TEMP ("evidence-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" /main:TestEvidence scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs tests\pc-volume.cs tests\pc-support.cs tests\pc-evidence.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;
using Drawing = TestCoordination.FakeDrawing;
using Poly = TestVolume.PolyDrawing;

internal static class TestEvidence
{
    static int rejected;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer {MaxJsonLength=16384,RecursionLimit=10};

    internal static Record Sample(string name,bool match=false)
    {
        var result=TestSupport.Sample(name);
        var evidence=new {
            flags=match?new[]{0,0,0,0,12,1}:new[]{1,0,1,1,0,0},
            axis=new[]{6,3.2,2.5,1,1.25,2.5,1.5},forces=new[]{20,16,15.6,15.96},
            reserve=match?new[]{4,.5,1.25}:new double[0],
            prior=match?new[]{24.5,24.6}:new double[0]
        };
        result["evidence"]=Json.DeserializeObject(Json.Serialize(evidence));
        return result;
    }

    static void Check(bool valid,[System.Runtime.CompilerServices.CallerLineNumber]int line=0)
    {
        if(!valid)throw new Exception("Failed evidence check at line "+line);
    }
    static void Near(double value,double expected) {Check(Math.Abs(value-expected)<.00001);}
    static void Reject(Action<Record,Record> edit,bool pair=false,bool match=false)
    {
        var item=Sample(pair?"B":"A",match);
        edit(item,(Record)item["evidence"]);
        try {PlanInput.Parse(pair?new object[]{Sample("A",match),item}:new object[]{item});}
        catch(FormatException) {rejected++;return;}
        throw new Exception("Accepted invalid evidence "+rejected);
    }
    static void Verify(PlanInput plan,Drawing d)
    {
        var audit=plan.Audit;
        var model=new PlanDrawing(plan,d.ModelSpace.Count);
        model.Draw(d,d,d.FullName);
        model.Verify(d,d.FullName);
        var entities=d.Entities;
        int first=entities.FindIndex(v=>v.Layer.StartsWith("LV67-"));
        Check(first>0 && entities.Skip(first).All(v=>v.Layer.StartsWith("LV67-")));
        Check(entities.Any(v=>v.Layer=="LV66-WALL"));
        Check(entities.Take(first).Any(v=>v.TextString!=null&&v.TextString.Contains("기존 RC 천공 금지")));
        var labels=entities.Skip(first).Where(v=>v.TextString!=null).Select(v=>v.TextString).ToArray();
        Check(labels.Any(v=>v.Contains("06-7")&&v.Contains("R1 수직반력 비교")&&v.EndsWith(plan.Plan+"안")));
        Check(labels.Any(v=>v.Contains("천공 금지")&&v.Contains("시공용 사용 금지")));
        Check(labels.Any(v=>v.Contains("지붕 재하 구간 고정")) && labels.Any(v=>v.Contains("[2] 민감도")));
        Check(labels.Any(v=>v.Contains("A2* - B2′")) && labels.Any(v=>v.Contains("설계용 사용 금지")));
        Check(labels.Any(v=>v.Contains("잔여내력 미확정"))==(audit.Reserve.Length==0));
        Check(labels.Any(v=>v.Contains("자료상 D/C"))==(audit.Reserve.Length!=0));
        if(audit.Reserve.Length!=0)
            Check(labels.Any(v=>v.Contains(audit.Reserve[2]>=1?"이설 후 D/C 1 이상":"일부 항목만 검토")&&v.Contains("전체 구조 내력 미확정")));
        var status=labels.Where(v=>v.StartsWith("현장명")||v.StartsWith("배근"))
            .SelectMany(v=>v.Split('/')).Select(v=>v.Trim()).ToArray();
        string[] keys={"현장명","개정 이력","배근"};
        for(int i=0;i<keys.Length;i++)
            Check(status.Contains(keys[i]+"   "+(audit.Flags[i]==1?"불일치":"불일치 미검출")));
        Check(status.Contains("자료 누락   "+(audit.Flags[3]==1?"있음":"미검출")));
        Check(labels.Any(v=>v.Contains("PDF 미첨부"))==(audit.Flags[4]==0));
        if(audit.Flags[4]>0)
            Check(labels.Any(v=>v.Contains(audit.Flags[4]+"쪽")&&v.Contains(audit.Flags[5]==1?"입력 자료 일치":"일치 미확인")));
        Check(labels.Any(v=>v.Contains("S-601")&&v.Contains("자료 미제공"))==(audit.Prior.Length==0));
        Check(d.Layers.Count-1==34);
        var x=entities.Where(v=>v.Layer=="LV67-AXIS"&&v.Closed).Select(v=>v.Coordinates[0]).ToArray();
        Check(x.Length==6);
        Near((x[1]-x[0])/(x[3]-x[2]),audit.Axis[0]/audit.Axis[1]);
        Near((x[3]-x[2])/(x[5]-x[4]),audit.Ratio);
        var forces=entities.Where(v=>v.Layer=="LV67-RXN").ToArray();
        Console.WriteLine("{0} {1} added {2} entities. +{3} new evidence row. +{4} reactions. A2 shift {5:F0} mm",
            plan.Plan,d.GetType().Name,entities.Count,first,entities.IndexOf(forces[0]),plan.Bearing.Shift);
        Console.WriteLine("A2 {0}, {1}, {2}   B2 {3}, {4}, {5}   {6}",
            forces[2].TextString,forces[4].TextString,forces[6].TextString,
            forces[3].TextString,forces[5].TextString,forces[7].TextString,forces[8].TextString);
        string old=forces[6].TextString;
        forces[6].TextString="different value";
        try {model.Verify(d,d.FullName);throw new Exception("Missed reaction edit");}
        catch(InvalidDataException) {forces[6].TextString=old;}
        entities.First(v=>v.Layer=="LV67-AXIS"&&v.Closed).Coordinates[0]+=.5;
        try {model.Verify(d,d.FullName);throw new Exception("Missed support symbol edit");}
        catch(InvalidDataException) {}
    }

    static Record Linked(string plan,bool approved=false)
    {
        var row=Sample(plan,approved);
        if(approved)((Record)row["evidence"])["reserve"]=new object[]{3,.8,1.0};
        var p=PlanInput.Parse(new object[]{row})[0];
        var s=p.Bearing;
        row["link"]=new Record{
            {"mode",approved?"approved":"review"},{"revision",approved?"R01":""},
            {"approval",approved?"TEST_01-2.1":""},
            {"axes",new object[]{s.X,s.Seat[1],s.Seat[1]+s.Shift,s.Seat[1]+p.Audit.Axis[0]*1000,s.Y}}
        };
        return row;
    }
    static void RejectLink(params object[] batch)
    {
        try{PlanInput.Parse(batch);}
        catch(FormatException){rejected++;return;}
        throw new Exception("Accepted invalid column linkage");
    }
    static void VerifyLink(PlanInput p,Drawing d)
    {
        var model=new PlanDrawing(p,d.ModelSpace.Count);
        model.Draw(d,d,d.FullName);model.Verify(d,d.FullName);
        var entities=d.Entities;
        Check(entities.Any(e=>e.Layer=="LV67-RXN"));
        var note=entities.Where(e=>e.Layer=="LV620-HOLD").Select(e=>e.TextString).ToArray();
        Check(note.Count(t=>t.Contains(p.Link.Approved?"사용자 확인 기록":"검토 보류"))==3);
        Check(note.Count(t=>t.Contains("시공용 사용 금지"))==3);
        if(p.Link.Approved)Check(note.Count(t=>t.Contains("TEST_01-2.1"))==3);
        foreach(string layer in new[]{"LV620-PLAN","LV620-SECTION","LV620-DETAIL"})
            Check(entities.Count(e=>e.Layer==layer&&e.Closed)>=3);
        var axes=entities.Where(e=>(e.Layer=="LV620-OLD"||e.Layer=="LV620-NEW")&&e.Coordinates!=null).ToArray();
        Check(axes.Length==12);
        double offset=axes[0].Coordinates[0]-p.Bearing.Seat[1];
        for(int i=0;i<12;i++)
            Near(axes[i].Coordinates[0]-offset,p.Link.Y[i%4]);
        foreach(int i in new[]{1,6,11}){
            axes[i].Coordinates[0]+=.01;
            try{model.Verify(d,d.FullName);throw new Exception("Undetected projected axis edit");}
            catch(InvalidDataException){axes[i].Coordinates[0]-=.01;}
        }
        model.Verify(d,d.FullName);
        Console.WriteLine("06-20 {0} {1} verified, 3 views, {2} linked axes",p.Plan,p.Link.Approved?"record":"review",axes.Length);
    }
    static void TestLinks()
    {
        var batch=PlanInput.Parse(new object[]{Linked("A"),Linked("B")});
        VerifyLink(batch[0],new Poly());VerifyLink(batch[1],new Drawing());
        VerifyLink(PlanInput.Parse(new object[]{Linked("A",true)})[0],new Poly());
        RejectLink(Linked("A",true),Linked("B",true));
        RejectLink(Linked("A"),Sample("B"));
        for(int i=0;i<5;i++){
            var p=Linked("A");
            ((object[])((Record)p["link"])["axes"])[i]=999999;
            RejectLink(p);
        }
        foreach(var key in new[]{"sheets","changes"}){
            var p=Linked("A");p[key]=null;RejectLink(p);
        }
        foreach(var key in new[]{"approval","revision"}){
            var p=Linked("A",true);((Record)p["link"])[key]="bad / label";RejectLink(p);
            p=Linked("A");((Record)p["link"])[key]="R1";RejectLink(p);
        }
        foreach(var ratio in new[]{new object[]{1,.5,1.01},new object[]{1,1.01,.5},new object[0]}){
            var p=Linked("A",true);((Record)p["evidence"])["reserve"]=ratio;RejectLink(p);
        }
        var missing=Linked("A",true);((Record)missing["evidence"])["prior"]=new object[0];RejectLink(missing);
        var mismatch=Linked("A");mismatch["link"]=Linked("A",true)["link"];RejectLink(mismatch);
        var unbound=Linked("A");unbound.Remove("evidence");RejectLink(unbound);
    }

    public static int Main(string[] args)
    {
        try {Run(args);return 0;}
        catch(Exception e) {Console.Error.WriteLine(e.GetType().Name+" "+e.Message);return 1;}
    }
    static void Run(string[] args)
    {
        TestLinks();
        var basis=PlanInput.Parse(new object[]{Sample("A"),Sample("B")});
        var e=basis[0].Audit;
        Near(e.Shift,.72);Near(e.Ratio,3.2/2.48);
        Near(e.Q1,8);Near(e.Q2,13);Near(e.Total,62);
        for(int i=0;i<3;i++)
        {
            Near(e.A[i]+e.B[i],62);
            Near((i==2?.72:0)*e.A[i]+(i==0?6:3.2)*e.B[i],208.4);
        }
        Check(e.A[0]>0 && e.A[1]<0 && e.A[2]<e.A[1]);
        Verify(basis[0],new Poly());
        Verify(basis[1],new Drawing());
        var unresolved=Sample("A");
        ((Record)unresolved["evidence"])["flags"]=new object[]{0,1,0,1,12,0};
        Verify(PlanInput.Parse(new object[]{unresolved})[0],new Poly());
        var a=Sample("A",true);
        ((object[])((Record)a["evidence"])["reserve"])[2]=.94;
        var both=PlanInput.Parse(new object[]{a,Sample("B",true)});
        Verify(both[0],new Poly());Verify(both[1],new Poly());

        Reject((p,v)=>p.Remove("support"));
        Reject((p,v)=>p.Remove("evidence"),true);
        Reject((p,v)=>v["command"]="not allowed");
        Reject((p,v)=>v["flags"]=null);
        Reject((p,v)=>v["flags"]=new object[7]);
        Reject((p,v)=>((object[])v["flags"])[1]=.5);
        Reject((p,v)=>((object[])v["flags"])[1]=2);
        Reject((p,v)=>((object[])v["flags"])[2]=false);
        Reject((p,v)=>((object[])v["flags"])[4]=20001);
        Reject((p,v)=>((object[])v["flags"])[4]=0,false,true);
        for(int i=0;i<4;i++)Reject((p,v)=>((object[])v["flags"])[i]=1,false,true);
        Reject((p,v)=>((object[])v["flags"])[3]=0,true);
        Reject((p,v)=>v["axis"]=new object[6]);
        Reject((p,v)=>((object[])v["axis"])[1]=3.3);
        Reject((p,v)=>((object[])v["axis"])[0]=3.1);
        Reject((p,v)=>((object[])v["axis"])[3]=0);
        Reject((p,v)=>((object[])v["axis"])[4]=double.PositiveInfinity);
        Reject((p,v)=>((object[])v["axis"])[6]=2,true);
        Reject((p,v)=>v["forces"]=new object[3]);
        Reject((p,v)=>((object[])v["forces"])[0]=double.NaN);
        Reject((p,v)=>((object[])v["forces"])[1]=14);
        Reject((p,v)=>((object[])v["forces"])[2]="15");
        Reject((p,v)=>((object[])v["forces"])[0]=21,true);
        Reject((p,v)=>v["prior"]=new object[]{10,0});
        Reject((p,v)=>v["prior"]=new object[]{10});
        Reject((p,v)=>v["prior"]=new object[]{10,11},true);
        Reject((p,v)=>v["prior"]=new object[]{"22",23});
        Reject((p,v)=>v["reserve"]=new object[]{4,.35,.9});
        Reject((p,v)=>v["reserve"]=new object[]{0,.35,.9},false,true);
        Reject((p,v)=>v["reserve"]=new object[]{1.5,.35,.9},false,true);
        Reject((p,v)=>v["reserve"]=new object[]{1,.35,-.9},false,true);
        Reject((p,v)=>v["reserve"]=new object[]{1,.35},false,true);
        Console.WriteLine("{0} malformed requests rejected.",rejected);
        if(args.Length>0)
        {
            var job=(Record)Json.DeserializeObject(File.ReadAllText(args[0]));
            foreach(var p in PlanInput.Parse((object[])job["plans"]))Verify(p,new Poly());
        }
    }
}
