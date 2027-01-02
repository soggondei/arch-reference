using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace LvLab
{
    internal sealed partial class TitleDrawing
    {
        internal object Review{get;private set;}
        const string LegendLayer="LV619-NOTES";
        sealed class Note
        {
            internal string Id,Layer,Text;
            internal double[] Pos;
            internal bool Editable;
        }
        sealed class Proof
        {
            internal Page Plan;
            internal string File;
            internal Dictionary<string,Note> Notes=new Dictionary<string,Note>();
            internal Dictionary<string,string> Legend=new Dictionary<string,string>();
            internal HashSet<string> Moved=new HashSet<string>();
            internal object Send()
            {
                return new {number=Plan.Sheet.Number,scale=Plan.Sheet.Scale,bounds=Plan.Sheet.Bounds,
                    file=File,moved=Moved.ToArray(),legend=Legend,
                    notes=Notes.Values.Select(n=>new object[]{n.Id,n.Layer,n.Text,n.Pos[0],n.Pos[1],n.Editable}).ToArray()};
            }
        }
        sealed class Shift
        {
            public string id{get;set;}
            public string key{get;set;}
            public double x{get;set;}
            public double y{get;set;}
        }
        sealed class Report
        {
            public string number{get;set;}
            public int checkedCount{get;set;}
            public int before{get;set;}
            public int text{get;set;}
            public int dimension{get;set;}
            public int leader{get;set;}
            public int clip{get;set;}
            public Shift[] moves{get;set;}
        }

        static Report[] AnalyzeProofs(string folder,Proof[] jobs,bool final)
        {
            var json=new JavaScriptSerializer{MaxJsonLength=8388608};
            string root=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string python=Path.Combine(root,@".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe");
            string script=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"preflight.py");
            string input=Path.Combine(folder,"sheets619.json"),output=Path.Combine(folder,"review619.json");
            Require(File.Exists(python)&&File.Exists(script)&&!File.Exists(input)&&!File.Exists(output),"proof runtime");
            var request=new {final,sheets=jobs.Select(p=>p.Send()).ToArray()};
            File.WriteAllText(input,json.Serialize(request),new UTF8Encoding(false));
            try{
                var start=new ProcessStartInfo(python,"-I -B \""+script+"\""){
                    WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true
                };
                using(var proc=Process.Start(start)){
                    var error=proc.StandardError.ReadToEndAsync();
                    if(!proc.WaitForExit(120000)){
                        try{proc.Kill();}catch(InvalidOperationException){}
                        throw new TimeoutException("proof analysis");
                    }
                    if(proc.ExitCode!=0)throw new IOException(error.Result);
                }
                Require(new FileInfo(output).Length<1024*1024,"proof response size");
                Report[] rows=json.Deserialize<Report[]>(File.ReadAllText(output));
                Require(rows.Length==jobs.Length,"proof pages");
                for(int i=0;i<jobs.Length;i++){
                    var r=rows[i];
                    Require(r.number==jobs[i].Plan.Sheet.Number&&r.moves!=null&&r.before>=0&&
                        r.before<=r.checkedCount&&r.moves.Length<=r.before&&(!final||r.moves.Length==0),"proof order");
                }
                return rows;
            }finally{File.Delete(input);File.Delete(output);}
        }

        Proof[] CollectNotes(object document,List<string> files)
        {
            dynamic doc=document;
            long owner=doc.ModelSpace.ObjectID;
            var jobs=pages.Select((p,i)=>new Proof{Plan=p,File=files[i]}).ToArray();
            foreach(string id in original.Notes){
                dynamic t=doc.HandleToObject(id);
                string type=t.ObjectName;
                Require((long)t.OwnerID==owner&&(type=="AcDbText"||type=="AcDbMText"),"note type");
                var xy=Coords((object)t.InsertionPoint);
                string layer=t.Layer;
                var job=jobs.Single(j=>{
                    double[] b=j.Plan.Sheet.Bounds;
                    return xy[0]>=b[0]&&xy[0]<=b[2]&&xy[1]>=b[1]&&xy[1]<=b[3];});
                // A horizontal baseline may be returned just below 2*pi.
                bool editable=type=="AcDbText"&&Math.Abs(Math.IEEERemainder((double)t.Rotation,2*Math.PI))<.001&&
                    !original.Captions.Contains(id)&&!pages.Any(p=>p.Sheet.Handle==id)&&
                    !(bool)doc.Layers.Item(layer).Lock;
                job.Notes.Add(id,new Note{Id=id,Layer=layer,Text=t.TextString,Pos=xy,Editable=editable});
            }
            return jobs;
        }

        readonly List<Note> changed=new List<Note>();
        void VerifyPreflight(object document)
        {
            dynamic doc=document;
            foreach(var n in changed){
                dynamic t=doc.HandleToObject(n.Id);
                var pos=Coords((object)t.InsertionPoint);
                Require((string)t.TextString==n.Text&&(string)t.Layer==n.Layer&&
                    Math.Abs(pos[0]-n.Pos[0])<.02&&Math.Abs(pos[1]-n.Pos[1])<.02,"saved note "+n.Id);
            }
        }

        string noteStyle=KoreanStyle;
        void CreateLegendLayer(object document)
        {
            dynamic doc=document;
            Require(!Exists((object)doc.Layers,LegendLayer),"existing legend");
            doc.Layers.Add(LegendLayer);
            if(original.Korean.Length==0){
                noteStyle="LV619-KR";
                Require(!Exists((object)doc.TextStyles,noteStyle),"existing note style");
                dynamic style=doc.TextStyles.Add(noteStyle);
                style.FontFile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts),"malgun.ttf");
            }
        }
        void LegendText(object space,string text,double x,double y,double h)
        {
            dynamic paper=space;
            var pos=Point(x,297-y);
            dynamic t=paper.AddText(text,pos,h);
            t.StyleName=noteStyle;
            t.Layer=LegendLayer;
            t.ScaleFactor=.85;
            t.Update();
            changed.Add(new Note{Id=t.Handle,Layer=LegendLayer,Pos=pos,Text=text});
        }
        static void Rule(object space,double y)
        {
            dynamic paper=space;
            dynamic line=paper.AddLine(Point(310,297-y),Point(403,297-y));
            line.Layer=LegendLayer;
        }
        void DrawLegend(object document,Proof job)
        {
            dynamic doc=document;
            doc.ActiveLayout=doc.Layouts.Item(job.Plan.Layout);
            object space=doc.PaperSpace;
            Rule(space,42);
            LegendText(space,"재료 및 마감 주석",311,50,3.25);
            LegendText(space,job.Plan.Sheet.Number,384,50,2.5);
            Rule(space,53);
            LegendText(space,"번호",311,58,1.85);
            LegendText(space,"도면 표기",323,58,1.85);
            Rule(space,60);
            foreach(var pair in job.Legend.OrderBy(p=>p.Key,StringComparer.Ordinal)){
                double y=65+(Int32.Parse(pair.Key,Inv)-1)*6.6;
                LegendText(space,pair.Key,312,y,2.05);
                LegendText(space,pair.Value,323,y,2.05);
            }
            Rule(space,62+job.Legend.Count*6.6);
        }

        void ApplyShift(object document,Proof job,Shift move)
        {
            dynamic doc=document;
            var note=job.Notes[move.id];
            Require(note.Editable&&job.Moved.Add(move.id)&&move.key!=null,"uneditable note");
            var p=job.Plan;
            var b=p.Sheet.Bounds;
            var pos=Point((move.x-213.5)/p.Scale+(b[0]+b[2])/2,
                (139-move.y)/p.Scale+(b[1]+b[3])/2);
            pos[2]=note.Pos[2];
            Require(pos[0]>b[0]&&pos[0]<b[2]&&pos[1]>b[1]&&pos[1]<b[3]&&
                Math.Abs(pos[0]-note.Pos[0])*p.Scale<40&&Math.Abs(pos[1]-note.Pos[1])*p.Scale<4,"move range");
            dynamic t=doc.HandleToObject(note.Id);
            Require((string)t.TextString==note.Text&&(string)t.Layer==note.Layer,"note changed");
            if(move.key.Length>0){
                Require(Regex.IsMatch(move.key,@"\A(?:0[1-9]|1[0-9]|2[0-5])\z"),"note key");
                string existing;
                if(job.Legend.TryGetValue(move.key,out existing))Require(existing==note.Text,"legend conflict");
                else job.Legend.Add(move.key,note.Text);
                note.Text=move.key;
                t.TextString=move.key;
                t.StyleName=noteStyle;
                t.Height=1.5/p.Scale;
                t.ScaleFactor=.68;
                if(labels.ContainsKey(note.Id))labels[note.Id]=move.key;
            }
            if((int)t.Alignment!=0)t.Alignment=0;
            t.InsertionPoint=pos;
            t.Update();
            note.Pos=pos;
            changed.Add(note);
        }

        void ReviewPages(object app,object copy,object plot,string path,List<string> files)
        {
            try{
                dynamic cad=app;
                string folder=Path.GetDirectoryName(path);
                Proof[] jobs=CollectNotes(copy,files);
                var rows=AnalyzeProofs(folder,jobs,false);
                var todo=new List<Proof>();
                for(int i=0;i<jobs.Length;i++){
                    if(rows[i].moves.Length==0)continue;
                    Require(PlanWriter.Owns(copy,path)&&PlanWriter.Owns((object)cad.ActiveDocument,path),"review target");
                    var job=jobs[i];
                    if(todo.Count==0)CreateLegendLayer(copy);
                    foreach(var move in rows[i].moves)ApplyShift(copy,job,move);
                    if(job.Legend.Count>0)DrawLegend(copy,job);
                    todo.Add(job);
                    job.File="fixed-"+(i+1).ToString("D2",Inv)+".pdf";
                    PlotPage(copy,plot,job.Plan.Layout,Path.Combine(folder,job.File));
                    files[i]=job.File;
                }
                var check=todo.Count==0?new Report[0]:AnalyzeProofs(folder,todo.ToArray(),true);
                Review=rows.Select((r,i)=>{
                    var after=check.FirstOrDefault(q=>q.number==r.number)??r;
                    Require(after.checkedCount>=r.checkedCount&&after.before<=r.before,"proof regression");
                    return new {r.number,@checked=r.checkedCount,r.before,after=after.before,
                        moved=jobs[i].Moved.Count,keys=jobs[i].Legend.Count,r.text,r.dimension,r.leader,r.clip};
                }).ToArray();
            }catch(Exception e){throw new TitlePlotException("review"){Source=e.ToString()};}
        }
    }
}
