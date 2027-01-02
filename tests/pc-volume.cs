// From the repository root. In-memory only, no connection to CAD or personal files.
// $test = Join-Path $env:TEMP ("volume-" + [Guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /warnaserror /codepage:65001 /reference:Microsoft.CSharp.dll,System.Core.dll,System.Web.Extensions.dll "/out:$test" /main:TestVolume scripts\pc-codex\PlanInput.cs scripts\pc-codex\PlanDrawing.cs scripts\pc-codex\Coordination.cs scripts\pc-codex\PlanWriter.cs scripts\pc-codex\Volume.cs scripts\pc-codex\Support.cs scripts\pc-codex\Evidence.cs scripts\pc-codex\RevisionViews.cs scripts\pc-codex\SheetReview.cs scripts\pc-codex\ChangeDrawing.cs scripts\pc-codex\ColumnLink.cs tests\pc-coordination.cs tests\pc-volume.cs
// if ($LASTEXITCODE -eq 0) { try { & $test } finally { Remove-Item -LiteralPath $test } }

using System;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using LvLab;
using Record = System.Collections.Generic.Dictionary<string,object>;
using Drawing = TestCoordination.FakeDrawing;
using Entity = TestCoordination.Entity;

internal static class TestVolume
{
    static int rejected;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength=16384, RecursionLimit=10 };
    public sealed class PolyDrawing : Drawing
    {
        public Entity Add3DPoly(double[] points)
        {
            return Append(new Entity{Coordinates=(double[])points.Clone()});
        }
    }

    internal static Record Sample(string name)
    {
        var result=TestCoordination.Sample(name,true);
        var volume=new {
            slab=.15,floor=.30,height=3.4,
            tops=new[]{3.0,3.0,3.0,3.0,3.4,3.4,3.4,3.4},
            beams=new[]{new[]{6.0,.1,2.8,6.2,5.9,3.0},new[]{.2,4.2,3.0,9.8,4.4,3.3}},
            rises=new[]{.4,0},
            lines=new[]{
                new[]{new[]{6,1,.10},new[]{6,1.2,.104},new[]{6.9,1.2,.122},new[]{6.9,.85,.129}},
                new[]{new[]{6.15,1,.12},new[]{6.15,.39,.1322},new[]{9.5,.39,.1992},new[]{9.5,.8,.2074}}
            },
            diameters=new[]{.114,.06},grades=new[]{.02,.02}
        };
        result["volume"]=Json.DeserializeObject(Json.Serialize(volume));
        return result;
    }
    static void Require(bool valid,[System.Runtime.CompilerServices.CallerLineNumber] int line=0)
    {
        if(!valid) throw new Exception("Volume test failed at line "+line);
    }
    static void Reject(Action<Record> change)
    {
        var data=Sample("A");
        change((Record)data["volume"]);
        try { PlanInput.Parse(new object[]{data}); }
        catch(FormatException) { rejected++;return; }
        throw new Exception("Accepted invalid volume "+rejected);
    }
    static void Verify(PlanInput plan,Drawing d)
    {
        var drawing=new PlanDrawing(plan,d.ModelSpace.Count);
        drawing.Draw(d,d,d.FullName);
        drawing.Verify(d,d.FullName);
        var v=plan.Study;
        Require(!d.Entities.Any(e=>e.Layer=="LV64-PIPE"));
        Require(d.Entities.Any(e=>e.Layer=="LV65-CHECK" && e.TextString!=null &&
            e.TextString.Contains("개구부 미승인")));
        Require(d.Entities.Count(e=>e.Layer=="LV65-NOTE" && e.TextString!=null &&
            e.TextString.Contains("낙차"))==2);
        Require(d.Entities.Count(e=>e.Layer=="LV65-M1")==2);
        var a=d.Entities.First(e=>e.Layer=="LV65-M1");
        Require(a.StartPoint[2]==-v.Slab-300 && a.EndPoint[2]==v.Lines[0][0][2]);
        var wc=d.Entities.First(e=>e.Layer=="LV65-WC" && e.TextString==null);
        if(d is PolyDrawing)
        {
            Require(d.Entities.Count(e=>e.Layer=="LV65-COLUMN")==32);
            Require(d.Entities.Count(e=>e.Layer=="LV65-SLAB")==plan.Outer.Length);
            Require(d.Entities.Count(e=>e.Layer=="LV65-BEAM")==v.Beams.Length*4);
            var b=d.Entities.First(e=>e.Layer=="LV65-BEAM");
            Require(b.Coordinates.Last()==v.Beams[0][5]+v.Rises[0]);
            Require(wc.Coordinates.SequenceEqual(v.Lines[0].SelectMany(q=>q)));
            wc.Coordinates[5]+=.5;
        }
        else
        {
            Require(d.Entities.Count(e=>e.Layer=="LV65-COLUMN")==96);
            Require(wc.StartPoint.SequenceEqual(v.Lines[0][0]));
            wc.EndPoint[2]+=.5;
        }
        Console.WriteLine("{0}  {1}  {2} entities  {3} layers  {4:F2} mm  {5:F2} mm",
            plan.Plan,d.GetType().Name,d.Entities.Count,d.Layers.Count-1,v.Runs[0],v.Runs[1]);
        try {drawing.Verify(d,d.FullName);}
        catch(InvalidDataException) {return;}
        throw new Exception("Undetected Z change");
    }

    public static int Main(string[] args)
    {
        try { Run(args); return 0; }
        catch(Exception e) { Console.Error.WriteLine(e.GetType().Name+" "+e.Message); return 1; }
    }
    static void Run(string[] args)
    {
        var both=PlanInput.Parse(new object[]{Sample("A"),Sample("B")});
        Verify(both[0],new PolyDrawing());
        Verify(both[1],new Drawing());
        try { PlanInput.Parse(new object[]{Sample("A"),TestCoordination.Sample("B",true)}); throw new Exception("Mixed"); }
        catch(FormatException) {rejected++;}
        var missing=Sample("A");missing.Remove("coordination");
        try { PlanInput.Parse(new object[]{missing}); throw new Exception("Missing coordination"); }
        catch(FormatException) {rejected++;}
        Reject(v=>v["command"]="invalid");
        Reject(v=>v["slab"]=double.NaN);
        Reject(v=>v["floor"]=.12);
        Reject(v=>v["height"]=2.0);
        Reject(v=>v["tops"]=new object[7]);
        Reject(v=>((object[])v["tops"])[0]=0);
        Reject(v=>v["rises"]=null);
        Reject(v=>((object[])v["rises"])[0]=2);
        Reject(v=>v["beams"]=new object[21]);
        Reject(v=>((object[])v["beams"])[0]=new object[]{6.0,.3,0,6.3,1.2,.12});
        Reject(v=>((object[])v["beams"])[0]=new object[]{6.2,1.1,.08,6.5,1.3,.4});
        Reject(v=>((object[])v["beams"])[1]=new object[]{6.2,1.1,.08,6.5,1.3,.4});
        Reject(v=>((object[])v["beams"])[1]=new object[]{5.9,.9,-.2,6.2,1.2,-.1});
        Reject(v=>((object[])v["beams"])[1]=new object[]{-2,1,3,10,2,4});
        Reject(v=>((object[])v["diameters"])[0]=.21);
        Reject(v=>((object[])v["grades"])[0]=.025);
        Reject(v=>((object[])v["grades"])[1]=".02");
        Reject(v=>((object[])v["lines"])[1]=new object[11]);
        Reject(v=>((object[])((object[])v["lines"])[0])[0]=new object[]{6,1.01,.1002});
        Reject(v=>((object[])((object[])v["lines"])[0])[1]=new object[]{5.9,1.2,.104});
        Reject(v=>((object[])((object[])v["lines"])[0])[3]=new object[]{6.9,.80,.130});
        Reject(v=>((object[])v["lines"])[0]=new object[]{
            new object[]{6,1,.10},new object[]{6,.85,.103},new object[]{6.9,.85,.121}});
        Console.WriteLine("Rejected {0} invalid inputs, saw Z edits in both write modes.",rejected);
        if(args.Length>0)
        {
            var request=(Record)Json.DeserializeObject(File.ReadAllText(args[0]));
            foreach(var plan in PlanInput.Parse((object[])request["plans"]))
                Verify(plan,new PolyDrawing());
        }
    }
}
