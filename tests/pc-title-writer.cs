// From repository root in PowerShell. Compile against a mock TitleDrawing.
// $src = (Get-ChildItem scripts/pc-codex/*.cs -Exclude TitleDrawing.cs,TitlePlot.cs,TitlePreflight.cs).FullName
// $exe = Join-Path $env:TEMP ("title-test-" + [guid]::NewGuid() + ".exe")
// & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /warnaserror /main:LvLab.TitleHarness /reference:Microsoft.CSharp.dll,System.Web.Extensions.dll,System.Drawing.dll,System.Windows.Forms.dll "/out:$exe" $src tests\pc-title-writer.cs
// if ($LASTEXITCODE -eq 0) { try { & $exe } finally { Remove-Item -LiteralPath $exe } }
using System;
using System.Linq;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;
namespace LvLab {
 public class FakeDocument {
    public string FullName;
    public string Name{get{return Path.GetFileName(FullName);}}
    public bool ReadOnly,Closed,Drawn;
    public int Saves;
    public bool Saved=true;
    public bool Input;
    public FakeDocument(string path,bool original) {FullName=path; Input=original;}
    public int GetVariable(string key) {return key=="INSUNITS"?4:0;}
    public void Save() {
        Saves++;
        if(Input||!Drawn||Closed)throw new InvalidOperationException();
        if(TitleDrawing.Failure=="post-save")File.WriteAllText(Path.ChangeExtension(FullName,".pdf"),"%PDF-1.7\nAfter save\n%%EOF\n",Encoding.ASCII);
        File.AppendAllText(FullName,"checked");
    }
    public void Close(bool save) {
        Closed=true;
        if(Input||save)throw new InvalidOperationException();
    }
 }
 public class FakeDocs {
    public List<FakeDocument> docs=new List<FakeDocument>();
    public FakeDocument Item(int i){return docs[i];}
    public int Count{get{return docs.Count;}}
    public FakeDocument Open(string path,bool readOnly){
        if(!File.Exists(path)||readOnly||docs.Any(d=>d.Input&&d.FullName==path))throw new InvalidOperationException();
        var opened=new FakeDocument(path,false);docs.Add(opened);return opened;
    }
 }
 public class FakeCAD {
    public FakeDocs Documents=new FakeDocs();
    public FakeDocument ActiveDocument {get{return Documents.docs.First();}}
 }
 internal sealed class TitleDrawing {
    internal static string Failure;
    string stagedPdf;
    string[] notes;
    internal object Review {get;private set;}
    internal static void CheckSource(object document,TitleInput source) {
        if(Failure=="anchor")throw new InvalidOperationException();
    }
    internal static void CheckTemplate(object document,TitleInput title) {
        if(Failure=="template")throw new InvalidOperationException();
    }
    internal void Draw(object cad,object copy,string path,object template,TitleInput source,TitleInput title) {
        var doc=(FakeDocument)copy;
        if(doc.Input || ((FakeDocument)template).Name!=title.Name || doc.FullName!=path)throw new InvalidOperationException();
        if(Failure=="fit")throw new TitleFitException("fit");
        if(Failure=="stale")((FakeDocument)template).Saved=false;
        if(Failure=="write")doc.FullName=((FakeDocument)template).FullName;
        notes=source.Notes;
        doc.Drawn=true;
    }
    internal void Plot(object cad,object copy,string path,string pdf) {
        var doc=(FakeDocument)copy;
        if(doc.Input||doc.Saves>0||!doc.Drawn||doc.FullName!=path||Path.ChangeExtension(path,".pdf")!=pdf)
            throw new InvalidOperationException();
        stagedPdf=pdf;
        if(notes!=null){
            if(Failure=="review")throw new TitlePlotException("review");
            if(Failure=="large")Review=new {label=new string('가',2100)};
            else if(Failure=="huge")Review=new {label=new string('x',6144)};
            else if(Failure!="missing")Review=new {checkedNotes=notes.Length};
        }
        if(Failure=="media"||Failure=="plot"||Failure=="merge")throw new TitlePlotException(Failure);
        if(Failure=="private")throw new TitlePlotException("private driver details"){Source="private plugin message"};
        if(Failure=="absent")return;
        string content=Failure=="empty"?"":Failure=="truncated"?"%PDF-1.7\nIncomplete\n":
            Failure=="invalid"?"%TXT-1.7\nNot PDF\n%%EOF\n":"%PDF-1.7\nMock output\n%%EOF\n";
        File.WriteAllText(pdf,content,Encoding.ASCII);
    }
    internal void Verify(object opened,string final) {
        var doc=(FakeDocument)opened;
        if(stagedPdf!=null){
            if(File.Exists(Path.ChangeExtension(final,".pdf")))throw new InvalidOperationException("PDF published before DWG verification");
            if(Failure=="post-open")File.WriteAllText(stagedPdf,"%PDF-1.7\nAfter reopen\n%%EOF\n",Encoding.ASCII);
        }
        if(doc.Input||doc.Drawn||doc.Saves>0||doc.FullName!=final||!File.ReadAllText(final).EndsWith("checked")||Failure=="verify")
            throw new InvalidOperationException();
    }
 }
 // Test-only peer of PlanWriter, using temporary files and a simulated
 // application. Never request a CAD session, start the server or use Folder().
 internal static partial class PlanWriter {
    internal static object Simulate(object app,TitleInput[] inputs,string root,bool plot=false){
        return WriteTitles(app,inputs,()=>root,plot);
    }
 }
 internal static class TitleHarness {
    static int count;
    static readonly string FolderPath=Path.Combine(Path.GetTempPath(),"lv-"+Guid.NewGuid().ToString("N").Substring(0,16));
    static JavaScriptSerializer ser=new JavaScriptSerializer();
    static void Check(bool condition,string description) { count++; if(!condition)throw new Exception(description); }
    static bool Accept(string body,bool preflight=false){
        try{ return TitleInput.Parse("원본.dwg",(object[])ser.DeserializeObject(body),preflight).Length==2; }catch{return false;}
    }
    const string row=@"[""A-101"",""1층 평면도 [근린생활시설] · 영업부"",""건축사사무소 1-3 증축 공사"",""1:150.5"",""2024-02-29"",""R00"",""A1F"",200,500,-14900,1000,8000,21000]";
    const string second=@"[""A-102"",""2층 평면도"",""건축사사무소 1-3 증축 공사"",""NTS"",""2024-02-29"",""A.01"",""A1E"",1200,1500,8000,100,11800,21000]";
    static void Main(){
        Directory.CreateDirectory(FolderPath);
        try{Run();}finally{Directory.Delete(FolderPath,true);}
    }
    static void Run(){
        var a=new FakeDocument(Path.Combine(FolderPath,"원본.dwg"),true);
        var b=new FakeDocument(Path.Combine(FolderPath,"도곽.dwg"),true);
        File.WriteAllText(a.FullName,"AC10"+new string('s',88),Encoding.ASCII);
        File.WriteAllText(b.FullName,"AC10"+new string('t',88),Encoding.ASCII);
        string aStamp=PlanWriter.Fingerprint(a),bStamp=PlanWriter.Fingerprint(b);
        string payload=@"[{""name"":""원본.dwg"",""stamp"":""" + aStamp + @""",""total"":3,""bounds"":[0,0,12000,20000],""sheets"":[" + row + ","+ second+@"]},{""name"":""도곽.dwg"",""stamp"":""" +bStamp+ @""",""total"":1,""bounds"":[0,0,420,297]}]";
        Check(Accept(payload),"valid payload");
        Check(Accept(payload.Replace("\"sheets\"","\"korean\":[\"FF1\",\"1B\"],\"sheets\"")),"optional text handles");
        Check(!Accept(payload.Replace("\"sheets\"","\"korean\":[\"FF1\",\"ff1\"],\"sheets\"")),"duplicate text handles");
        Check(!Accept(payload.Replace("\"sheets\"","\"korean\":[\"..\"],\"sheets\"")),"bad text handle");
        Check(Accept(payload.Replace("\"sheets\"","\"captions\":[\"FF1\",\"1B\"],\"sheets\"")),"optional scale handles");
        Check(Accept(payload.Replace("\"sheets\"","\"captions\":[\"FF1\"],\"korean\":[\"1B\"],\"sheets\"")),"scale and Korean handles");
        Check(!Accept(payload.Replace("\"sheets\"","\"captions\":[\"FF1\",\"ff1\"],\"sheets\"")),"duplicate scale handles");
        Check(!Accept(payload.Replace("\"sheets\"","\"captions\":[\"FF1\"],\"korean\":[\"0ff1\"],\"sheets\"")),"duplicate across repairs");
        Check(!Accept(payload.Replace("\"sheets\"","\"captions\":[\"..\"],\"sheets\"")),"bad scale handle");
        Check(!Accept(payload.Replace("\"total\":1","\"captions\":[],\"total\":1")),"no repairs on template");
        var handles=Enumerable.Range(1,25).Select(n=>n.ToString("X")).ToArray();
        Check(Accept(payload.Replace("\"sheets\"","\"captions\":"+ser.Serialize(handles.Take(24))+",\"sheets\"")),"24 caption handles");
        Check(!Accept(payload.Replace("\"sheets\"","\"captions\":"+ser.Serialize(handles)+",\"sheets\"")),"caption limit");
        string reviewed=payload.Replace("\"sheets\"","\"notes\":[\"AF\",\"B2\"],\"korean\":[\"AF\"],\"captions\":[\"B2\"],\"sheets\"");
        Check(Accept(reviewed,true),"notes may include Korean and scale repairs");
        Check(!Accept(reviewed),"notes forbidden in legacy requests");
        Check(!Accept(payload,true),"preflight requires notes");
        Check(!Accept(reviewed.Replace("\"total\":1","\"notes\":[\"CC\"],\"total\":1"),true),"no template notes");
        foreach(var badNotes in new[]{"[]","null","[0]","[\"00\"]","[\"../note\"]","[\"ABCDEF01234567890\"]","[\"AF\",\"0af\"]"})
            Check(!Accept(reviewed.Replace("[\"AF\",\"B2\"]",badNotes),true),"bad notes "+badNotes);
        var all=Enumerable.Range(1,1401).Select(i=>i.ToString("X16")).ToArray();
        string large=payload.Replace("\"total\":3","\"total\":1600").Replace("\"sheets\"","\"notes\":"+ser.Serialize(all.Take(1400))+",\"sheets\"");
        Check(Accept(large,true),"1400 full-width handles");
        Check(!Accept(large.Replace(ser.Serialize(all.Take(1400)),ser.Serialize(all)),true),"preflight handle limit");
        Check(TitleInput.Parse(a.Name,(object[])ser.DeserializeObject(payload))[0].Notes==null,"legacy default notes");
        foreach(var swap in new[]{new[]{"A-102","a-101"},new[]{"A1E","a1f"},new[]{"NTS","1:2001"},new[]{"NTS","1:0.1"},
            new[]{"NTS","1:2000.001"},new[]{"1:150.5","1:2:3"},new[]{"2024-02-29","2025-02-29"},new[]{"A1E","AXE"},
            new[]{"A.01","R 1"},new[]{"A.01","R012345678901"},new[]{"A-101","A+101"},new[]{"2층 평면도","잘못된\\n문자"},
            new[]{"2층 평면도","%<Field>%"},new[]{"2층 평면도"," -- "},new[]{"건축사사무소",new string('가',81)},
            new[]{"원본.dwg","../원본.dwg"},new[]{"도곽.dwg","원본.dwg"},new[]{"도곽.dwg","D:/t.dwg"},
            new[]{aStamp,"bad"},new[]{bStamp,"bad"},new[]{"\"total\":3","\"total\":0"},new[]{"\"total\":1","\"total\":1.2"},
            new[]{"-14900","-15500"},new[]{"21000","100"},new[]{"8000,100","7999,100"},new[]{"200,500","-25,500"},new[]{"1200,1500","\"1200\",1500"},
            new[]{"1200,1500","1200,1e80"},new[]{"12000,20000","-10,20000"},new[]{"420,297","420"},new[]{"\"total\":1","\"sheets\":[],\"total\":1"},
            new[]{row+","+second,""},new[]{row+","+second,string.Join(",",Enumerable.Repeat(row,13))}})Check(!Accept(payload.Replace(swap[0],swap[1])),"accepted invalid "+swap[0]+" => "+swap[1]);
        foreach(string variant in new[]{"1:1","1:2000","1:1999.999"}) Check(Accept(payload.Replace("NTS",variant)),"scale "+variant);
        foreach(string failure in new[]{"anchor","template","fit","stale","write","verify","success"}){
            a.Saved=true;b.Saved=true;
            var App=new FakeCAD();
            App.Documents.docs.Add(a);App.Documents.docs.Add(b);
            string root=Directory.CreateDirectory(Path.Combine(FolderPath,failure)).FullName;
            TitleDrawing.Failure=failure;
            var inputs=TitleInput.Parse(a.Name,(object[])ser.DeserializeObject(payload));
            var response=ser.Serialize(PlanWriter.Simulate(App,inputs,root));
            Check(!response.Contains("Exception")&&!response.Contains("lv-"),"private error disclosed");
            Check(a.Saves==0&&b.Saves==0&&!a.Closed&&!b.Closed,"input modified "+failure);
            a.Saved=true;b.Saved=true;
            Check(PlanWriter.Fingerprint(a)==aStamp&&PlanWriter.Fingerprint(b)==bStamp,"input changed");
            if(failure=="success"){
                Check(Directory.GetDirectories(root).Length==0&&Directory.GetFiles(root).Length==1,"staging cleanup");
                Check(response.Contains("\"verified\":true")&&response.Contains("\"kind\":\"titles\"")&&response.Contains("\"count\":2"),response);
                Check(Regex.IsMatch(response,@"LV-LAB_Sheet_[0-9]{8}_[0-9]{6}_[0-9a-f]{8}\.dwg"),response);
                Check(App.Documents.Count==4&&App.Documents.Item(2).Closed&&App.Documents.Item(2).Saves==1&&!App.Documents.Item(3).Closed,"copy lifecycle");
            }else{
                Check(response.Contains("\"code\":\""+failure+"\""),response+" expected "+failure);
                if(failure!="verify"){
                    // Only the isolated staging document may be saved before
                    // the final live-document check, never the two inputs.
                    if(failure=="stale")
                        Check(App.Documents.Count==3&&App.Documents.Item(2).Saves==1&&App.Documents.Item(2).Closed,"staging lifecycle");
                    else Check(App.Documents.docs.All(d=>d.Saves==0),"save ran too soon");
                    Check(Directory.GetFiles(root).Length==0,"premature publication");
                }
                if(failure!="stale")Check(Directory.GetFiles(root,"failure.txt",SearchOption.AllDirectories).Length==1,"missing local diagnostic");
            }
        }
        var plots=new Dictionary<string,string>{{"media","media"},{"plot","plot"},{"merge","merge"},{"private","plot"},
            {"absent","merge"},{"empty","merge"},{"invalid","merge"},{"truncated","merge"},{"post-save","merge"},
            {"verify","verify"},{"post-open","partial"},{"stale","stale"},{"success",null}};
        foreach(var scenario in plots){
            var app=new FakeCAD();
            app.Documents.docs.Add(a);app.Documents.docs.Add(b);
            string root=Directory.CreateDirectory(Path.Combine(FolderPath,"plot-"+scenario.Key)).FullName;
            TitleDrawing.Failure=scenario.Key;
            var inputs=TitleInput.Parse(a.Name,(object[])ser.DeserializeObject(payload));
            var response=ser.Serialize(PlanWriter.Simulate(app,inputs,root,true));
            Check(a.Saves==0&&b.Saves==0&&!a.Closed&&!b.Closed,"plot touched open inputs");
            a.Saved=true;b.Saved=true;
            Check(PlanWriter.Fingerprint(a)==aStamp&&PlanWriter.Fingerprint(b)==bStamp,"plot changed original");
            Check(!response.Contains("private")&&!response.Contains("lv-"),"plot error disclosed");
            if(scenario.Value==null){
                var output=Directory.GetFiles(root,"*.dwg").Single();
                var pdf=Path.ChangeExtension(output,".pdf");
                Check(Directory.GetDirectories(root).Length==0&&Directory.GetFiles(root).Length==2,"plot staging cleanup");
                Check(File.ReadAllText(pdf).Contains("Mock output"),"PDF output");
                Check(response.Contains("\"kind\":\"plot\"")&&response.Contains("\"verified\":true")&&
                    response.Contains("\"count\":2")&&response.Contains("\"pages\":2"),response);
                Check(response.Contains("\"name\":\""+Path.GetFileName(output)+"\"")&&
                    response.Contains("\"pdf\":\""+Path.GetFileName(pdf)+"\""),"matching DWG/PDF names");
                Check(app.Documents.Count==4&&app.Documents.Item(2).Closed&&app.Documents.Item(2).Saves==1,"plot copy lifecycle");
            }else{
                Check(response.Contains("\"code\":\""+scenario.Value+"\""),scenario.Key+" expected "+scenario.Value+" got "+response);
                Check(Directory.GetFiles(root,"*.pdf").Length==0,"premature PDF publication");
                if(scenario.Key!="verify"&&scenario.Key!="post-open")
                    Check(Directory.GetFiles(root,"*.dwg").Length==0,"premature DWG publication");
                if(scenario.Key!="stale")
                    Check(Directory.GetFiles(root,"failure.txt",SearchOption.AllDirectories).Length==1,"missing plot diagnostic");
                if(scenario.Key=="private")
                    Check(File.ReadAllText(Directory.GetFiles(root,"failure.txt",SearchOption.AllDirectories).Single()).Contains("private plugin message"),"missing local plot source");
            }
        }
        foreach(string mode in new[]{"missing","large","huge","review","ok"}){
            var app=new FakeCAD();
            app.Documents.docs.Add(a);app.Documents.docs.Add(b);
            string root=Directory.CreateDirectory(Path.Combine(FolderPath,"r-"+mode)).FullName;
            TitleDrawing.Failure=mode;
            var inputs=TitleInput.Parse(a.Name,(object[])ser.DeserializeObject(reviewed),true);
            Check(inputs[0].Notes.SequenceEqual(new[]{"AF","B2"})&&inputs[1].Notes==null,"source notes only");
            string response=ser.Serialize(PlanWriter.Simulate(app,inputs,root,true));
            Check(a.Saves==0&&b.Saves==0&&!a.Closed&&!b.Closed,"preflight input state");
            Check(PlanWriter.Fingerprint(a)==aStamp&&PlanWriter.Fingerprint(b)==bStamp,"preflight input digests");
            if(mode=="ok"){
                Check(Directory.GetDirectories(root).Length==0&&Directory.GetFiles(root).Length==2,"preflight staging cleanup");
                Check(response.Contains("\"kind\":\"preflight\"")&&response.Contains("\"verified\":true")&&
                    response.Contains("\"review\":{\"checkedNotes\":2}")&&response.Contains("\"pages\":2"),response);
                var output=Directory.GetFiles(root,"*.dwg").Single();
                Check(File.Exists(Path.ChangeExtension(output,".pdf")),"preflight pair");
            }else{
                Check(response.Contains("\"code\":\"review\""),mode+" code "+response);
                Check(Directory.GetFiles(root).Length==0&&app.Documents.docs.All(d=>d.Saves==0),"review required before save");
                Check(Directory.GetFiles(root,"failure.txt",SearchOption.AllDirectories).Length==1,"review diagnostic");
            }
        }
        Console.WriteLine(count+" isolated title, plot and preflight checks passed.");
    }
 }
}
