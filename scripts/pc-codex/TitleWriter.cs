using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace LvLab
{
    internal sealed class TitleFitException : Exception
    {
        internal TitleFitException(string message) : base(message) {}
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
        static TitleInput FileInput(object raw,bool source)
        {
            var r=(Dictionary<string,object>)raw;
            bool repair=source&&r.ContainsKey("korean");
            Check(r.Count==(source?(repair?6:5):4));
            double total=Num(r["total"]);
            Check(total>=1&&total<=100000&&total==Math.Floor(total));
            var p=new TitleInput{Name=(string)r["name"],Stamp=(string)r["stamp"],Total=(int)total,
                Bounds=Box((object[])r["bounds"])};
            Check(CadServer.Drawing(p.Name)&&!p.Name.StartsWith("LV-LAB_Sheet_",StringComparison.OrdinalIgnoreCase));
            Check(Regex.IsMatch(p.Stamp,@"\A[0-9a-f]{64}\z"));
            if(source){
                if(repair){
                    var ids=(object[])r["korean"];
                    Check(ids.Length<=512);
                    p.Korean=ids.Cast<string>().ToArray();
                    Check(p.Korean.All(h=>Regex.IsMatch(h,@"\A[A-Fa-f0-9]{1,16}\z"))&&
                        p.Korean.Distinct(StringComparer.OrdinalIgnoreCase).Count()==ids.Length);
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
        internal static TitleInput[] Parse(string source,object[] plans)
        {
            Check(plans!=null&&plans.Length==2);
            var a=FileInput(plans[0],true);
            var b=FileInput(plans[1],false);
            Check(a.Name==source&&!String.Equals(a.Name,b.Name,StringComparison.OrdinalIgnoreCase));
            return new[]{a,b};
        }
    }

    internal static partial class PlanWriter
    {
        internal static object Titles(string source,object[] plans)
        {
            TitleInput[] data;
            try{data=TitleInput.Parse(source,plans);}catch{return Error("invalid");}
            object cad;
            try{cad=Marshal.GetActiveObject("ZYXCAD.Application");}catch{return Error("offline");}
            return WriteTitles(cad,data,Folder);
        }

        static object WriteTitles(object application,TitleInput[] data,Func<string> folder)
        {
            dynamic cad=application;
            string stage="source",dir=null;
            bool published=false;
            try{
                if(Convert.ToInt32(cad.ActiveDocument.GetVariable("CMDACTIVE"),Inv)!=0)return Error("busy");
                var basis=data[0];
                var title=data[1];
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
                if(File.Exists(final))throw new IOException();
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
                File.Move(path,final);
                published=true;
                stage="verify";
                object opened=Open((object)cad,final);
                drawing.Verify(opened,final);
                if(Digest(final)!=digest)throw new IOException();
                if(!fresh())return Error("partial");
                try{File.Delete(Path.ChangeExtension(path,".bak"));Directory.Delete(dir,false);}catch(IOException){}
                return new {kind="titles",source=basis.Name,template=title.Name,name,verified=true,count=basis.Sheets.Length};
            }catch(Exception e){
                if(dir!=null)try{
                    using(var writer=new StreamWriter(new FileStream(Path.Combine(dir,"failure.txt"),FileMode.CreateNew,FileAccess.Write,FileShare.Read)))
                        writer.WriteLine(stage+" "+e.GetBaseException().HResult.ToString("X8",Inv)+" "+e);
                }catch{}
                return Error(e is TitleFitException?"fit":stage=="anchor"?"anchor":stage=="template"?"template":
                    stage=="verify"?"verify":published?"partial":"write");
            }
        }
    }
}
