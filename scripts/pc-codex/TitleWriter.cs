using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace LvLab
{
    internal sealed class TitleFitException : Exception
    {
        internal TitleFitException(string message) : base(message) {}
    }

    internal sealed class TitlePlotException : Exception
    {
        internal string Code {get;private set;}
        internal TitlePlotException(string code) : base(code)
        {
            // Only public status codes can leave the PC, never a CAD message.
            Code=code=="merge"||code=="media"||code=="review"?code:"plot";
        }
    }

    internal sealed class TitleSheet
    {
        internal string Number,Title,Project,Scale,Date,Revision,Handle;
        internal double X,Y;
        internal double[] Bounds;
    }

    // The browser identifies two open, saved DWGs by name and fingerprint.
    // Only the source carries sheet rows. Never accept filenames for output,
    // arbitrary command strings, template bytes or a path from the browser.
    internal sealed class TitleInput
    {
        internal string Name,Stamp;
        internal int Total;
        internal double[] Bounds;
        internal TitleSheet[] Sheets;
        internal string[] Korean=new string[0];
        internal string[] Captions=new string[0];
        internal string[] Notes;

        static void Check(bool ok) { if(!ok)throw new FormatException(); }
        static double Num(object value)
        {
            Check(value is int||value is long||value is decimal||value is double);
            double n=Convert.ToDouble(value,CultureInfo.InvariantCulture);
            Check(Math.Abs(n)<=1e8);
            return n;
        }
        static double[] Box(object[] values)
        {
            Check(values.Length==4);
            var b=values.Select(Num).ToArray();
            Check(b[0]<b[2]&&b[1]<b[3]);
            return b;
        }
        static string Label(object value,int max)
        {
            string s=(string)value;
            Check(s.Length<=max&&s==s.Trim()&&Regex.IsMatch(s,@"[A-Za-z0-9가-힣]")&&
                Regex.IsMatch(s,@"\A[A-Za-z0-9가-힣ㄱ-ㅎㅏ-ㅣ .,_()\[\]+&/#'·ㆍ–—~-]+\z"));
            return s;
        }
        static TitleSheet Sheet(object raw,double[] bounds)
        {
            object[] a=(object[])raw;
            Check(a.Length==13);
            var row=new TitleSheet{
                Number=(string)a[0],Title=Label(a[1],60),Project=Label(a[2],80),
                Scale=(string)a[3],Date=(string)a[4],Revision=(string)a[5],Handle=(string)a[6],
                X=Num(a[7]),Y=Num(a[8]),Bounds=Box(a.Skip(9).ToArray())
            };
            Check(Regex.IsMatch(row.Number,@"\A[A-Za-z0-9가-힣._-]{1,24}\z"));
            Check(Regex.IsMatch(row.Revision,@"\A[A-Za-z0-9._-]{1,12}\z"));
            Check(Regex.IsMatch(row.Handle,@"\A[A-Fa-f0-9]{1,16}\z"));
            DateTime date;
            Check(DateTime.TryParseExact(row.Date,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out date));
            if(row.Scale!="NTS"){
                Check(Regex.IsMatch(row.Scale,@"\A1:[1-9][0-9]{0,3}(?:\.[0-9]{1,3})?\z"));
                Check(Decimal.Parse(row.Scale.Substring(2),CultureInfo.InvariantCulture)<=2000);
            }
            // A title anchor can sit outside the plotted plan crop. Allow a
            // bounded blank margin but require overlap with the scanned model.
            var crop=row.Bounds;
            Check(row.X>=bounds[0]-1&&row.X<=bounds[2]+1&&row.Y>=bounds[1]-1&&row.Y<=bounds[3]+1);
            for(int axis=0;axis<2;axis++)
                Check(crop[axis]>=bounds[axis]-15000&&crop[axis+2]<=bounds[axis+2]+15000&&
                    crop[axis]<bounds[axis+2]&&crop[axis+2]>bounds[axis]);
            return row;
        }
        static string[] Handles(object raw,int limit,HashSet<string> unique)
        {
            var ids=(object[])raw;
            Check(ids.Length<=limit);
            string[] result=ids.Cast<string>().ToArray();
            foreach(string id in result)
                Check(Regex.IsMatch(id,@"\A[A-Fa-f0-9]{1,16}\z")&&unique.Add(id.TrimStart('0')));
            return result;
        }
        static TitleInput FileInput(object raw,bool source,bool preflight)
        {
            var r=(Dictionary<string,object>)raw;
            bool repair=source&&r.ContainsKey("korean");
            bool captions=source&&r.ContainsKey("captions");
            Check(r.Count==(source?5:4)+(repair?1:0)+(captions?1:0)+(source&&preflight?1:0));
            double total=Num(r["total"]);
            Check(total>=1&&total<=100000&&total==Math.Floor(total));
            var p=new TitleInput{Name=(string)r["name"],Stamp=(string)r["stamp"],Total=(int)total,
                Bounds=Box((object[])r["bounds"])};
            Check(CadServer.Drawing(p.Name)&&!p.Name.StartsWith("LV-LAB_Sheet_",StringComparison.OrdinalIgnoreCase));
            Check(Regex.IsMatch(p.Stamp,@"\A[0-9a-f]{64}\z"));
            if(source){
                var unique=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if(repair)p.Korean=Handles(r["korean"],512,unique);
                if(captions)p.Captions=Handles(r["captions"],24,unique);
                if(preflight){
                    // Notes cover all text in the selected crops, including
                    // any text already marked for a font or scale repair.
                    p.Notes=Handles(r["notes"],1400,new HashSet<string>(StringComparer.OrdinalIgnoreCase));
                    Check(p.Notes.Length>0&&p.Notes.All(id=>id.TrimStart('0').Length>0));
                }
                object[] rows=(object[])r["sheets"];
                Check(rows.Length>=1&&rows.Length<=12);
                p.Sheets=rows.Select(row=>Sheet(row,p.Bounds)).ToArray();
                Check(p.Sheets.Select(s=>s.Number).Distinct(StringComparer.OrdinalIgnoreCase).Count()==rows.Length);
                Check(p.Sheets.Select(s=>s.Handle).Distinct(StringComparer.OrdinalIgnoreCase).Count()==rows.Length);
                for(int i=0;i<p.Sheets.Length;i++)
                    for(int j=0;j<i;j++){
                        var a=p.Sheets[i].Bounds;
                        var b=p.Sheets[j].Bounds;
                        Check(a[2]<=b[0]||b[2]<=a[0]||a[3]<=b[1]||b[3]<=a[1]);
                    }
            }
            return p;
        }
        internal static TitleInput[] Parse(string source,object[] plans,bool preflight=false)
        {
            Check(plans!=null&&plans.Length==2);
            var a=FileInput(plans[0],true,preflight);
            var b=FileInput(plans[1],false,false);
            Check(a.Name==source&&!String.Equals(a.Name,b.Name,StringComparison.OrdinalIgnoreCase));
            return new[]{a,b};
        }
    }

    internal static partial class PlanWriter
    {
        internal static object Titles(string source,object[] plans)
        {
            return PrepareTitles(source,plans,false);
        }

        internal static object Plot(string source,object[] plans)
        {
            return PrepareTitles(source,plans,true);
        }

        internal static object Preflight(string source,object[] plans)
        {
            return PrepareTitles(source,plans,true,true);
        }

        static object PrepareTitles(string source,object[] plans,bool plot,bool preflight=false)
        {
            TitleInput[] data;
            try{data=TitleInput.Parse(source,plans,preflight);}catch{return Error("invalid");}
            object cad;
            try{cad=Marshal.GetActiveObject("ZYXCAD.Application");}catch{return Error("offline");}
            return WriteTitles(cad,data,Folder,plot);
        }

        // The plotter checks individual layouts and page count. Bind the final
        // bytes to the completed merge, independently of the saved DWG digest.
        static string PdfDigest(string path)
        {
            var info=new FileInfo(path);
            if(!info.Exists||info.Length<16||info.Length>512L*1024*1024||
                (info.Attributes&FileAttributes.ReparsePoint)!=0)throw new TitlePlotException("merge");
            using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
            using(var sha=SHA256.Create()){
                var header=new byte[5];
                if(stream.Read(header,0,5)!=5||Encoding.ASCII.GetString(header)!="%PDF-")throw new TitlePlotException("merge");
                var end=new byte[Math.Min(1024L,stream.Length)];
                stream.Seek(-end.Length,SeekOrigin.End);
                if(stream.Read(end,0,end.Length)!=end.Length||
                    !Encoding.ASCII.GetString(end).TrimEnd().EndsWith("%%EOF",StringComparison.Ordinal))
                    throw new TitlePlotException("merge");
                stream.Position=0;
                return Convert.ToBase64String(sha.ComputeHash(stream));
            }
        }

        static object WriteTitles(object application,TitleInput[] data,Func<string> folder,bool plot=false)
        {
            dynamic cad=application;
            string stage="source",dir=null;
            bool published=false;
            try{
                if(Convert.ToInt32(cad.ActiveDocument.GetVariable("CMDACTIVE"),Inv)!=0)return Error("busy");
                var basis=data[0];
                var title=data[1];
                bool preflight=basis.Notes!=null;
                if(preflight&&!plot)return Error("invalid");
                object original=Find((object)cad.Documents,basis.Name);
                object template=Find((object)cad.Documents,title.Name);
                if(original==null||template==null)return Error("missing");
                string from=((dynamic)original).FullName,standard=((dynamic)template).FullName;
                Func<bool> fresh=()=>Owns(original,from)&&Owns(template,standard)&&
                    Fingerprint(original)==basis.Stamp&&Fingerprint(template)==title.Stamp;
                if(!fresh())return Error("stale");
                // Use a fresh directory for the copy and any local diagnostics.
                // Do not expose a path, exception or drawing data to the client.
                stage="folder";
                string root=folder();
                string staging=Path.Combine(root,".titles-"+Guid.NewGuid().ToString("N"));
                if((Directory.CreateDirectory(staging).Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException();
                dir=staging;
                stage="anchor";
                TitleDrawing.CheckSource(original,basis);
                stage="template";
                TitleDrawing.CheckTemplate(template,title);

                stage="copy";
                string id=DateTime.Now.ToString("yyyyMMdd_HHmmss",Inv)+"_"+Guid.NewGuid().ToString("N").Substring(0,8);
                string name="LV-LAB_Sheet_"+id+".dwg",path=Path.Combine(dir,name),final=Path.Combine(root,name);
                string pdfName=Path.ChangeExtension(name,".pdf"),pdf=Path.Combine(dir,pdfName),finalPdf=Path.Combine(root,pdfName);
                string pdfStamp=null;
                if(File.Exists(final)||(plot&&File.Exists(finalPdf)))throw new IOException();
                using(var input=new FileStream(from,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
                using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
                if(Digest(path)!=basis.Stamp||!fresh())return Error("stale");

                stage="open-copy";
                var drawing=new TitleDrawing();
                dynamic copy=Open((object)cad,path);
                try{
                    stage="anchor";
                    TitleDrawing.CheckSource((object)copy,basis);
                    stage="draw";
                    drawing.Draw((object)cad,(object)copy,path,template,basis,title);
                    if(plot){
                        stage="plot";
                        if(!Owns((object)copy,path)||File.Exists(pdf))throw new IOException();
                        drawing.Plot((object)cad,(object)copy,path,pdf);
                        if(preflight){
                            stage="review";
                            var serializer=new JavaScriptSerializer {MaxJsonLength=6144,RecursionLimit=10};
                            if(drawing.Review==null||Encoding.UTF8.GetByteCount(serializer.Serialize(drawing.Review))>6144)
                                throw new TitlePlotException("review");
                        }
                        stage="merge";
                        pdfStamp=PdfDigest(pdf);
                    }
                    stage="save-copy";
                    // In paper space ZYXCAD can return the active dirty copy's
                    // state for background documents. Check the on-disk inputs
                    // here, then validate both live documents after closing the
                    // temporary copy, before anything reaches the output folder.
                    if(!Owns(original,from)||!Owns(template,standard)||
                        Digest(from)!=basis.Stamp||Digest(standard)!=title.Stamp)return Error("stale");
                    if(!Owns((object)copy,path))throw new IOException();
                    copy.Save();
                }finally{
                    if(Owns((object)copy,path))copy.Close(false);
                }
                stage="publish";
                string digest=Digest(path);
                if(digest==null||digest==basis.Stamp)throw new IOException();
                if(!fresh())return Error("stale");
                if(plot&&PdfDigest(pdf)!=pdfStamp)throw new TitlePlotException("merge");
                File.Move(path,final);
                published=true;
                stage="verify";
                object opened=Open((object)cad,final);
                drawing.Verify(opened,final);
                if(Digest(final)!=digest)throw new IOException();
                if(!fresh())return Error("partial");
                if(plot){
                    stage="publish-pdf";
                    if(PdfDigest(pdf)!=pdfStamp)throw new IOException();
                    File.Move(pdf,finalPdf);
                    if(PdfDigest(finalPdf)!=pdfStamp)throw new IOException();
                }
                try{File.Delete(Path.ChangeExtension(path,".bak"));Directory.Delete(dir,false);}catch(IOException){}
                if(preflight)return new {kind="preflight",source=basis.Name,template=title.Name,name,verified=true,
                    count=basis.Sheets.Length,pdf=pdfName,pages=basis.Sheets.Length,review=drawing.Review};
                if(plot)return new {kind="plot",source=basis.Name,template=title.Name,name,verified=true,
                    count=basis.Sheets.Length,pdf=pdfName,pages=basis.Sheets.Length};
                return new {kind="titles",source=basis.Name,template=title.Name,name,verified=true,count=basis.Sheets.Length};
            }catch(Exception e){
                if(dir!=null)try{
                    using(var writer=new StreamWriter(new FileStream(Path.Combine(dir,"failure.txt"),FileMode.CreateNew,FileAccess.Write,FileShare.Read))){
                        writer.WriteLine(stage+" "+e.GetBaseException().HResult.ToString("X8",Inv)+" "+e);
                        if(e is TitlePlotException&&!String.IsNullOrEmpty(e.Source))writer.WriteLine(e.Source);
                    }
                }catch{}
                if(stage=="publish-pdf")return Error("partial");
                if(e is TitlePlotException)return Error(((TitlePlotException)e).Code);
                if(stage=="plot"||stage=="merge"||stage=="review")return Error(stage);
                return Error(e is TitleFitException?"fit":stage=="anchor"?"anchor":stage=="template"?"template":
                    stage=="verify"?"verify":published?"partial":"write");
            }
        }
    }
}
