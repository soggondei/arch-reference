using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace LvLab
{
    internal sealed partial class TitleDrawing
    {
        readonly Dictionary<string,string> captions=new Dictionary<string,string>();
        void MatchScales(object document,bool write)
        {
            dynamic doc=document;
            long owner=doc.ModelSpace.ObjectID;
            foreach(string id in original.Captions){
                dynamic label=doc.HandleToObject(id);
                string kind=label.ObjectName;
                Require((long)label.OwnerID==owner&&(kind=="AcDbText"||kind=="AcDbMText"),"scale owner");
                if(write){
                    var xy=Coords((object)label.InsertionPoint);
                    var sheet=original.Sheets.Single(s=>s.Bounds[0]<=xy[0]&&s.Bounds[1]<=xy[1]&&
                        s.Bounds[2]>=xy[0]&&s.Bounds[3]>=xy[1]);
                    string text=label.TextString;
                    var match=Regex.Match(text.Trim(),@"\ASCALE\s*[:=]?\s*1\s*[:/]\s*(\d{1,4}(?:\.\d{1,3})?)\z",
                        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
                    Require(match.Success,"scale caption");
                    if(sheet.Scale=="NTS"||Decimal.Parse(sheet.Scale.Substring(2),Inv)!=Decimal.Parse(match.Groups[1].Value,Inv)){
                        text="SCALE  "+sheet.Scale;
                        label.TextString=text;
                        label.Update();
                    }
                    captions.Add(id,text);
                }
                Require((string)label.TextString==captions[id],"scale verification");
            }
        }

        // All arguments consist of fixed options, generated ASCII filenames or
        // parsed numeric object IDs. No CAD text or paths from the client.
        static string Qpdf(string folder,string arguments)
        {
            var root=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string bin=Path.Combine(root,@"PDF24\qpdf\bin\qpdf.exe");
            if(!File.Exists(bin))bin=Path.Combine(root,@"qpdf\bin\qpdf.exe");
            if(!File.Exists(bin))throw new TitlePlotException("merge");
            var start=new ProcessStartInfo(bin,arguments){
                WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardOutput=true,RedirectStandardError=true
            };
            using(var proc=Process.Start(start)){
                var output=proc.StandardOutput.ReadToEndAsync();
                var error=proc.StandardError.ReadToEndAsync();
                if(!proc.WaitForExit(30000)){
                    try{proc.Kill();}catch(InvalidOperationException){}
                    throw new TitlePlotException("merge");
                }
                if(proc.ExitCode!=0)throw new IOException("qpdf "+error.Result);
                return output.Result;
            }
        }
        static void CheckPages(string folder,string file,int count)
        {
            var list=Regex.Matches(Qpdf(folder,"--show-pages "+file),@"(?m)^page \d+:\s+(\d+)\s+(\d+)\s+R");
            if(list.Count!=count)throw new TitlePlotException("merge");
            foreach(Match page in list){
                string id=page.Groups[1].Value+","+page.Groups[2].Value;
                string text=Qpdf(folder,"--show-object="+id+" "+file);
                if(!text.Contains("/Contents"))throw new TitlePlotException("plot");
                // Resolve inherited boxes in a page tree. Each section may
                // have a different drawing scale, but all pages are A3.
                Match box=null;
                for(int depth=0;depth<8;depth++){
                    box=Regex.Match(text,@"/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]");
                    if(box.Success)break;
                    var parent=Regex.Match(text,@"/Parent\s+(\d+)\s+(\d+)\s+R");
                    if(!parent.Success)break;
                    text=Qpdf(folder,"--show-object="+parent.Groups[1].Value+","+parent.Groups[2].Value+" "+file);
                }
                if(box==null||!box.Success)throw new TitlePlotException("media");
                var b=Enumerable.Range(1,4).Select(i=>Double.Parse(box.Groups[i].Value,Inv)*25.4/72).ToArray();
                double x=b[2]-b[0],y=b[3]-b[1];
                if(Math.Abs(Math.Min(x,y)-297)>0.5||Math.Abs(Math.Max(x,y)-420)>0.5)
                    throw new TitlePlotException("media");
            }
        }
        static void WaitForPage(string file)
        {
            for(int i=0;i<180;i++){
                if(File.Exists(file))try{
                    using(var stream=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){
                        if(stream.Length>1024){
                            var tail=new byte[1024];stream.Seek(-tail.Length,SeekOrigin.End);
                            if(stream.Read(tail,0,tail.Length)==tail.Length&&Encoding.ASCII.GetString(tail).Contains("%%EOF"))return;
                        }
                    }
                }catch(IOException){}
                Thread.Sleep(200);
            }
            throw new TitlePlotException("plot");
        }
        static void PlotPage(object document,object plotter,string layout,string file)
        {
            dynamic doc=document,plot=plotter;
            dynamic la=doc.Layouts.Item(layout);
            doc.ActiveLayout=la;
            string device=la.ConfigName;
            if(!device.EndsWith(".pc5",StringComparison.OrdinalIgnoreCase)||
               device.IndexOf("PDF",StringComparison.OrdinalIgnoreCase)<0)throw new TitlePlotException("media");
            if((int)doc.GetVariable("PSTYLEMODE")==1){
                string table=Names((object)la.GetPlotStyleTableNames()).FirstOrDefault(n=>
                    String.Equals(n,"monochrome.ctb",StringComparison.OrdinalIgnoreCase));
                if(table!=null){la.StyleSheet=table;la.PlotWithPlotStyles=true;}
            }
            la.PlotWithLineweights=true;
            doc.Regen(1);
            Require((string)doc.ActiveLayout.Name==layout&&!File.Exists(file),"active plot layout");
            plot.PlotToFile(file);
            WaitForPage(file);
        }
        internal void Plot(object app,object copy,string path,string pdf)
        {
            dynamic doc=copy,cad=app;
            string folder=Path.GetDirectoryName(path);
            Require(pages.Count>0&&PlanWriter.Owns(copy,path)&&
                pdf==Path.ChangeExtension(path,".pdf")&&!File.Exists(pdf),"plot job");
            string name=Path.GetFileName(pdf);
            Require(Regex.IsMatch(name,@"\ALV-LAB_Sheet_\d{8}_\d{6}_[0-9a-f]{8}\.pdf\z"),"plot file");
            var files=new List<string>();
            object background=null;
            try{
                try{background=doc.GetVariable("BACKGROUNDPLOT");}
                catch(System.Runtime.InteropServices.COMException){}
                if(background!=null)doc.SetVariable("BACKGROUNDPLOT",(short)0);
                object plot=doc.Plot;
                foreach(var page in pages){
                    Require(PlanWriter.Owns(copy,path)&&PlanWriter.Owns((object)cad.ActiveDocument,path),"plot target changed");
                    string part="page-"+(files.Count+1).ToString("D2",Inv)+".pdf";
                    PlotPage(copy,plot,page.Layout,Path.Combine(folder,part));
                    files.Add(part);
                }
                if(original.Notes!=null)ReviewPages(app,copy,plot,path,files);
            }finally{
                if(background!=null)doc.SetVariable("BACKGROUNDPLOT",background);
                if(PlanWriter.Owns(copy,path))doc.ActiveLayout=doc.Layouts.Item(pages[0].Layout);
            }
            try{
                foreach(string part in files)CheckPages(folder,part,1);
                Qpdf(folder,"--empty --pages "+String.Join(" ",files)+" -- "+name);
                Qpdf(folder,"--check "+name);
                CheckPages(folder,name,pages.Count);
            }catch(TitlePlotException){throw;}
            catch(Exception e){throw new TitlePlotException("merge"){Source=e.Message};}
            // A PDF viewer can keep the newly plotted pages open. Cleanup is
            // best effort and never closes a viewer or invalidates the batch.
            foreach(string part in files.Concat(Enumerable.Range(1,pages.Count)
                .Select(i=>"page-"+i.ToString("D2",Inv)+".pdf")).Concat(new[]{"plot.log"}).Distinct()){
                try{File.Delete(Path.Combine(folder,part));}
                catch(IOException){}
                catch(UnauthorizedAccessException){}
            }
        }
    }
}
