using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace LvLab
{
    // Match both sides by their shared issue ID. Geometry remains in each
    // source's WCS until the old outline is drawn in the new plan's frame.
    internal sealed class RevisionMark
    {
        internal int Id;
        internal string Floor,Kind,Action,Handle,Note;
        internal double[] Points;
        internal double Dx,Dy;
        internal bool Missing {get{return Points.Length==0;}}
        internal string Code {get{return "D"+Id.ToString("00",CultureInfo.InvariantCulture);}}
        internal double[] Placed(bool old)
        {
            if(!old)return Points;
            return Points.Select((v,i)=>v+(i%2==0?Dx:Dy)).ToArray();
        }
        internal static double[] Box(double[] p)
        {
            double a=p[0],b=p[1],u=a,v=b;
            for(int i=2;i<p.Length;i+=2){
                a=Math.Min(a,p[i]);b=Math.Min(b,p[i+1]);
                u=Math.Max(u,p[i]);v=Math.Max(v,p[i+1]);
            }
            return new[]{a,b,u,v};
        }
        internal static bool Intersects(double[] a,double[] b)
        {
            return a[0]<=b[2]+1 && a[1]<=b[3]+1 && a[2]>=b[0]-1 && a[3]>=b[1]-1;
        }
    }

    internal sealed class RevisionInput
    {
        internal string Name,Stamp;
        internal int Total;
        internal double[] Bounds;
        internal RevisionMark[] Marks;

        static void Check(bool ok){if(!ok)throw new FormatException();}
        static double Num(object v)
        {
            Check(v is int||v is long||v is double||v is decimal);
            double n=Convert.ToDouble(v,CultureInfo.InvariantCulture);
            Check(Math.Abs(n)<=1e8);
            return n;
        }
        static int Count(object v,int max)
        {
            double n=Num(v);
            Check(n>=1&&n<=max&&n==Math.Floor(n));
            return (int)n;
        }
        static RevisionMark Mark(object row,bool old,double[] bounds)
        {
            var a=(object[])row;
            Check(a.Length==9);
            var points=(object[])a[5];
            Check(points.Length<=130 && points.Length%2==0);
            var m=new RevisionMark{
                Id=Count(a[0],99999),Floor=(string)a[1],Kind=(string)a[2],Action=(string)a[3],
                Handle=(string)a[4],Points=points.Select(Num).ToArray(),Dx=Num(a[6]),Dy=Num(a[7]),Note=(string)a[8]};
            Check(m.Floor.Length<=64 && m.Floor.Split('+').All(f=>Regex.IsMatch(f,@"\A(?:(?:PH|B)?[1-9][0-9]{0,2}F|RF)\z")));
            Check(new[]{"벽체","실","창","문","도형"}.Contains(m.Kind));
            Check(new[]{"변경","이동","추가","삭제","증가","감소"}.Contains(m.Action));
            Check(m.Note.Length<=42&&Regex.IsMatch(m.Note,@"\A[0-9A-Za-z가-힣 /+().>㎡-]*\z"));
            Check(m.Missing==(old?m.Action=="추가":m.Action=="삭제"));
            if(m.Missing)Check(m.Handle=="");
            else {
                Check(Regex.IsMatch(m.Handle,@"\A[0-9A-Fa-f]{1,32}\z"));
                Check(RevisionMark.Intersects(RevisionMark.Box(m.Points),bounds));
                Check(m.Placed(old).All(v=>Math.Abs(v)<=1e8));
            }
            return m;
        }
        static RevisionInput FileInput(object raw,bool old)
        {
            var r=(Dictionary<string,object>)raw;
            Check(r.Count==5);
            var p=new RevisionInput{Name=(string)r["name"],Stamp=(string)r["stamp"],Total=Count(r["total"],100000)};
            Check(CadServer.Drawing(p.Name)&&!p.Name.StartsWith("LV-LAB_Diff_",StringComparison.OrdinalIgnoreCase));
            Check(Regex.IsMatch(p.Stamp,@"\A[0-9a-f]{64}\z"));
            p.Bounds=((object[])r["bounds"]).Select(Num).ToArray();
            Check(p.Bounds.Length==4&&p.Bounds[0]<=p.Bounds[2]&&p.Bounds[1]<=p.Bounds[3]);
            var marks=(object[])r["marks"];
            Check(marks.Length>=1&&marks.Length<=24);
            p.Marks=marks.Select(m=>Mark(m,old,p.Bounds)).ToArray();
            Check(p.Marks.Select(m=>m.Id).Distinct().Count()==marks.Length);
            return p;
        }
        internal static RevisionInput[] Parse(string source,object[] plans)
        {
            Check(plans.Length==2);
            var a=FileInput(plans[0],true);
            var b=FileInput(plans[1],false);
            Check(a.Name==source&&!String.Equals(a.Name,b.Name,StringComparison.OrdinalIgnoreCase));
            Check(a.Marks.Length==b.Marks.Length);
            for(int i=0;i<a.Marks.Length;i++){
                var x=a.Marks[i];
                var y=b.Marks[i];
                Check(x.Id==y.Id && x.Floor==y.Floor && x.Kind==y.Kind && x.Action==y.Action &&
                    x.Dx==y.Dx && x.Dy==y.Dy && x.Note==y.Note);
            }
            return new[]{a,b};
        }
    }

    internal static partial class PlanWriter
    {
        internal static object Revision(string source,object[] plans)
        {
            RevisionInput[] data;
            try{data=RevisionInput.Parse(source,plans);}catch{return Error("invalid");}
            dynamic cad;
            try{cad=Marshal.GetActiveObject("ZYXCAD.Application");}catch{return Error("offline");}
            string stage="source",dir=null;
            bool published=false;
            try{
                if(Convert.ToInt32(cad.ActiveDocument.GetVariable("CMDACTIVE"),Inv)!=0)return Error("busy");
                var basis=data[0];
                var revised=data[1];
                object original=Find((object)cad.Documents,basis.Name);
                object current=Find((object)cad.Documents,revised.Name);
                if(original==null||current==null)return Error("missing");
                Func<bool> fresh=()=>Fingerprint(original)==basis.Stamp&&Fingerprint(current)==revised.Stamp;
                if(!fresh())return Error("stale");
                stage="anchor";
                PlanDrawing.CheckRevision(original,basis);
                PlanDrawing.CheckRevision(current,revised);

                stage="copy";
                string root=Folder(),from=((dynamic)current).FullName;
                string id=DateTime.Now.ToString("yyyyMMdd_HHmmss",Inv)+"_"+Guid.NewGuid().ToString("N").Substring(0,8);
                dir=Path.Combine(root,".revision-"+Guid.NewGuid().ToString("N"));
                if((Directory.CreateDirectory(dir).Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException();
                string name="LV-LAB_Diff_"+id+".dwg",path=Path.Combine(dir,name),final=Path.Combine(root,name);
                if(File.Exists(final))throw new IOException();
                using(var input=new FileStream(from,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
                using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
                if(Digest(path)!=revised.Stamp||!fresh())return Error("stale");

                stage="open-copy";
                var drawing=new PlanDrawing(revised);
                dynamic copy=Open((object)cad,path);
                try{
                    stage="anchor";
                    PlanDrawing.CheckRevision((object)copy,revised);
                    stage="draw";
                    drawing.DrawRevision((object)cad,(object)copy,path,basis,revised);
                    stage="save-copy";
                    if(!Owns((object)copy,path))throw new IOException();
                    copy.Save();
                }finally{
                    if(Owns((object)copy,path))copy.Close(false);
                }
                stage="publish";
                string digest=Digest(path);
                if(digest==null||digest==revised.Stamp)throw new IOException();
                if(!fresh())return Error("stale");
                File.Move(path,final);
                published=true;
                stage="verify";
                object opened=Open((object)cad,final);
                drawing.Verify(opened,final);
                if(!fresh())return Error("partial");
                try{File.Delete(Path.ChangeExtension(path,".bak"));Directory.Delete(dir,false);}catch(IOException){}
                return new {kind="revision",source=source,current=revised.Name,name=name,verified=true,count=revised.Marks.Length};
            }catch(Exception e){
                if(dir!=null)try{
                    using(var writer=new StreamWriter(new FileStream(Path.Combine(dir,"failure.txt"),FileMode.CreateNew,FileAccess.Write,FileShare.Read)))
                        writer.WriteLine(stage+" "+e.GetBaseException().HResult.ToString("X8",Inv)+" "+e);
                }catch{}
                return Error(stage=="anchor"?"anchor":stage=="verify"?"verify":published?"partial":"write");
            }
        }
    }
}
