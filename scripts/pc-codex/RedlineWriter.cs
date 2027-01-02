using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace LvLab
{
    internal sealed class RedlineMark
    {
        internal int Id;
        internal string Floor, Category, Member, Metric, Sheet, First, Last;
        internal double Before, After, X, Y, Width0, Center0, Width1, Center1;
        internal bool IsBefore;
    }

    internal sealed class RedlinePlan
    {
        internal string Name, Stamp;
        internal int Total;
        internal double[] Bounds;
        internal RedlineMark[] Marks;

        static void Check(bool value) { if(!value) throw new FormatException(); }
        static double Num(object v)
        {
            Check(v is int||v is double||v is decimal||v is long);
            double n=Convert.ToDouble(v,CultureInfo.InvariantCulture);
            Check(Math.Abs(n)<=1e8);
            return n;
        }
        static int Count(object v,int max)
        {
            double n=Num(v);
            Check(n>=1&&n<=max&&Math.Floor(n)==n);
            return (int)n;
        }
        static string Text(object v,int max)
        {
            string t=v as string;
            Check(!String.IsNullOrWhiteSpace(t)&&t.Length<=max&&Regex.IsMatch(t,@"\A[0-9A-Za-z가-힣′· _+().-]+\z"));
            return t;
        }
        static RedlineMark Mark(object v)
        {
            object[] a=v as object[];
            Check(a!=null&&a.Length==17&&a[8] is bool&&a[13] is string&&a[14] is string);
            var m=new RedlineMark{
                Id=Count(a[0],24),Floor=Text(a[1],8),Category=Text(a[2],8),Member=Text(a[3],32),
                Metric=Text(a[4],8),Sheet=Text(a[5],20),Before=Num(a[6]),After=Num(a[7]),
                IsBefore=(bool)a[8],Width0=Num(a[9]),Center0=Num(a[10]),Width1=Num(a[11]),Center1=Num(a[12]),
                First=(string)a[13],Last=(string)a[14],X=Num(a[15]),Y=Num(a[16])};
            Check(Regex.IsMatch(m.Floor,@"\A(?:(?:PH|B)?[1-9]\d{0,2}F|RF)\z")&&m.Before!=m.After);
            Check(new[]{"층고","축선","기둥","보","창호"}.Contains(m.Category));
            Check(new[]{"층고","레벨","X","Y","Z","폭","높이","간격","두께","길이"}.Contains(m.Metric));
            Check(Regex.IsMatch(m.First,@"\A[0-9A-Fa-f]{1,32}\z"));
            if(m.Width0==0) Check(m.Center0==0&&m.Center1==0&&m.Width1==0&&m.Last=="");
            else {
                Check(m.Category=="창호"&&(m.Metric=="폭"||m.Metric=="X")&&Regex.IsMatch(m.Last,@"\A[0-9A-Fa-f]{1,32}\z"));
                Check(m.Width0>=200&&m.Width0<=25000&&m.Width1>=200&&m.Width1<=25000);
                Check(Math.Abs(m.Before-(m.Metric=="폭"?m.Width0:m.Center0))<.001&&Math.Abs(m.After-(m.Metric=="폭"?m.Width1:m.Center1))<.001);
            }
            return m;
        }
        internal static RedlinePlan[] Parse(string source,object[] rows)
        {
            Check(rows!=null&&rows.Length>=1&&rows.Length<=8);
            var files=new List<RedlinePlan>();
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(object raw in rows){
                var r=(Dictionary<string,object>)raw;
                Check(r.Count==5);
                var p=new RedlinePlan{Name=(string)r["name"],Stamp=(string)r["stamp"],Total=Count(r["total"],100000)};
                Check(CadServer.Drawing(p.Name)&&names.Add(p.Name)&&!p.Name.StartsWith("LV-LAB_Redline_",StringComparison.OrdinalIgnoreCase));
                Check(Regex.IsMatch(p.Stamp,@"\A[0-9a-f]{64}\z"));
                p.Bounds=((object[])r["bounds"]).Select(Num).ToArray();
                Check(p.Bounds.Length==4&&p.Bounds[0]<=p.Bounds[2]&&p.Bounds[1]<=p.Bounds[3]);
                object[] marks=(object[])r["marks"];
                Check(marks.Length>=1&&marks.Length<=24);
                p.Marks=marks.Select(Mark).ToArray();
                foreach(var m in p.Marks){
                    double mx=m.X+(m.IsBefore?m.Center0:m.Center1);
                    Check(mx>=p.Bounds[0]-1&&mx<=p.Bounds[2]+1&&m.Y>=p.Bounds[1]-1&&m.Y<=p.Bounds[3]+1);
                }
                files.Add(p);
            }
            Check(files[0].Name==source);
            foreach(var g in files.SelectMany(p=>p.Marks).GroupBy(m=>m.Id)){
                var a=g.First();
                Check(g.Any(m=>m.IsBefore)&&g.Any(m=>!m.IsBefore));
                Check(g.All(m=>m.Floor==a.Floor&&m.Category==a.Category&&m.Member==a.Member&&m.Metric==a.Metric&&
                  m.Before==a.Before&&m.After==a.After&&m.Width0==a.Width0&&m.Width1==a.Width1&&m.Center0==a.Center0&&m.Center1==a.Center1));
            }
            return files.ToArray();
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string RedOld="LV615-OLD",RedNew="LV615-NEW",RedPin="LV615-PIN",RedLead="LV615-LEAD",
                     RedText="LV615-TEXT",RedFrame="LV615-FRAME";
        internal PlanDrawing(int total)
        {
            originalCount=total;
            Names=new[]{RedOld,RedNew,RedPin,RedLead,RedText,RedFrame};
            colors=new short[]{30,3,1,4,7,8};
        }
        static double[] XYArray(object values)
        {
            return ((Array)values).Cast<object>().Select(v=>Convert.ToDouble(v,Inv)).ToArray();
        }
        static object RedEntity(object doc,string handle)
        {
            dynamic d=doc,item=d.HandleToObject(handle);
            Require(String.Equals((string)item.Handle,handle,StringComparison.OrdinalIgnoreCase));
            Require((long)item.OwnerID==(long)d.ModelSpace.ObjectID);
            return item;
        }
        static void CheckJamb(object entity,double x,double y)
        {
            int stride,calls=500;
            string kind=CadReader.EntityKind(entity,out stride);
            Require(kind=="line"||kind=="polyline");
            double[][] p=CadReader.OpenPath(entity,stride,ref calls);
            Require(p!=null);
            for(int i=1;i<p.Length;i++)
                if(Math.Abs(p[i][0]-p[i-1][0])<.1&&Math.Abs(p[i][0]-x)<=1.1&&Math.Abs((p[i][1]+p[i-1][1])/2-y)<=1.1&&Math.Abs(p[i][1]-p[i-1][1])>=60)return;
            throw new InvalidDataException("개구부 끝선이 바뀌었습니다.");
        }
        internal static void CheckLocations(object doc,RedlinePlan plan)
        {
            dynamic d=doc;
            Require((int)d.ModelSpace.Count==plan.Total);
            foreach(var m in plan.Marks){
                object v=RedEntity(doc,m.First);
                if(m.Width0>0){
                    double x=m.X+(m.IsBefore?m.Center0:m.Center1),r=(m.IsBefore?m.Width0:m.Width1)/2;
                    CheckJamb(v,x-r,m.Y);
                    CheckJamb(RedEntity(doc,m.Last),x+r,m.Y);
                }else{
                    dynamic ent=v;
                    object low,high;
                    ent.GetBoundingBox(out low,out high);
                    double[] a=XYArray(low),b=XYArray(high);
                    bool inside=m.X>=a[0]-1&&m.X<=b[0]+1&&m.Y>=a[1]-1&&m.Y<=b[1]+1;
                    if(!inside){
                        double[] p=XYArray((object)ent.InsertionPoint);
                        Match(p[0],m.X);Match(p[1],m.Y);
                    }
                }
            }
        }
        internal void DrawRedline(object application,object document,string path,RedlinePlan plan)
        {
            dynamic app=application,d=document;
            Require(PlanWriter.Owns(document,path)&&(int)d.ModelSpace.Count==originalCount);
            d.Activate();
            if((int)d.ActiveSpace!=1)d.ActiveSpace=1;
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            dynamic layers=d.Layers;
            int count=layers.Count;
            Require(count>0&&count<5000);
            for(int i=0;i<count;i++)Require(!((string)layers.Item(i).Name).StartsWith("LV615-",StringComparison.OrdinalIgnoreCase));
            for(int i=0;i<Names.Length;i++){
                dynamic layer=layers.Add(Names[i]);
                layer.Color=colors[i];
                if(Names[i]==RedPin)d.ActiveLayer=layer;
            }
            PrepareNotes(document);
            double[] b=(double[])plan.Bounds.Clone();
            try{
                double[] ext=XYArray((object)d.GetVariable("EXTMIN"));
                if(ext[1]<b[1]&&Math.Abs(ext[1])<=1e8)b[1]=ext[1];
            }catch(COMException){}
            double[] view=RedlineSketch((object)d.ModelSpace,plan.Marks,b);
            d.Regen(1);
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            app.ZoomWindow(P(view[0],view[1]),P(view[2],view[3]));
            Require((int)d.ModelSpace.Count==originalCount+checks.Count);
        }
    }

    internal static partial class PlanWriter
    {
        sealed class RedlineCopy
        {
            internal object Original;
            internal RedlinePlan Plan;
            internal PlanDrawing Drawing;
            internal string From,Temp,Final;
        }

        internal static object Redlines(string source,object[] plans)
        {
            RedlinePlan[] inputs;
            try{inputs=RedlinePlan.Parse(source,plans);}catch{return Error("invalid");}
            dynamic cad;
            try{cad=Marshal.GetActiveObject("ZYXCAD.Application");}catch{return Error("offline");}
            string dir=null,stage="source";
            int published=0;
            try{
                if(Convert.ToInt32(cad.ActiveDocument.GetVariable("CMDACTIVE"),Inv)!=0)return Error("busy");
                var batch=new List<RedlineCopy>();
                foreach(var p in inputs){
                    object doc=Find((object)cad.Documents,p.Name);
                    if(doc==null)return Error("missing");
                    if(Fingerprint(doc)!=p.Stamp)return Error("stale");
                    batch.Add(new RedlineCopy{Plan=p,Original=doc,From=(string)((dynamic)doc).FullName,Drawing=new PlanDrawing(p.Total)});
                }
                string root=Folder();
                string id=DateTime.Now.ToString("yyyyMMdd_HHmmss",Inv)+"_"+Guid.NewGuid().ToString("N").Substring(0,8);
                dir=Path.Combine(root,".review-"+Guid.NewGuid().ToString("N"));
                if((Directory.CreateDirectory(dir).Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException();
                int index=0;
                foreach(var c in batch){
                    stage="anchor";
                    PlanDrawing.CheckLocations(c.Original,c.Plan);
                    string name="LV-LAB_Redline_"+id+"_"+(++index).ToString("00",Inv)+".dwg";
                    c.Temp=Path.Combine(dir,name);
                    c.Final=Path.Combine(root,name);
                    stage="copy";
                    if(File.Exists(c.Final))throw new IOException();
                    using(var input=new FileStream(c.From,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
                    using(var output=new FileStream(c.Temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
                    if(Digest(c.Temp)!=c.Plan.Stamp||Fingerprint(c.Original)!=c.Plan.Stamp)return Error("stale");
                }
                foreach(var c in batch){
                    stage="open-copy";
                    dynamic copy=Open((object)cad,c.Temp);
                    try{
                        stage="anchor";
                        PlanDrawing.CheckLocations((object)copy,c.Plan);
                        stage="draw";
                        c.Drawing.DrawRedline((object)cad,(object)copy,c.Temp,c.Plan);
                        stage="save-copy";
                        if(!Owns((object)copy,c.Temp))throw new IOException();
                        copy.Save();
                    }finally{
                        if(Owns((object)copy,c.Temp))copy.Close(false);
                    }
                    var rev=Digest(c.Temp);
                    if(rev==null||rev==c.Plan.Stamp)throw new IOException();
                }
                if(batch.Any(c=>Fingerprint(c.Original)!=c.Plan.Stamp))return Error("stale");
                var files=new List<object>();
                foreach(var c in batch){
                    stage="publish";
                    File.Move(c.Temp,c.Final);
                    published++;
                    stage="verify";
                    object opened=Open((object)cad,c.Final);
                    c.Drawing.Verify(opened,c.Final);
                    files.Add(new {source=c.Plan.Name,name=Path.GetFileName(c.Final),verified=true,count=c.Plan.Marks.Length});
                }
                if(batch.Any(c=>Fingerprint(c.Original)!=c.Plan.Stamp))return Error("partial");
                foreach(var c in batch)try{File.Delete(Path.ChangeExtension(c.Temp,".bak"));}catch(IOException){}
                try{Directory.Delete(dir,false);}catch(IOException){}
                return new {kind="redlines",files=files.ToArray()};
            }catch(Exception e){
                if(dir!=null)try{
                    using(var writer=new StreamWriter(new FileStream(Path.Combine(dir,"failure.txt"),FileMode.CreateNew,FileAccess.Write,FileShare.Read)))
                        writer.WriteLine(stage+" "+e.GetBaseException().HResult.ToString("X8",Inv)+" "+e);
                }catch{}
                return Error(stage=="anchor"?"anchor":stage=="verify"?"verify":published>0?"partial":"write");
            }
        }
    }
}
