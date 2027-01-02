using System;
using System.Globalization;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace LvLab
{
    internal sealed partial class TitleDrawing
    {
        static readonly CultureInfo Inv=CultureInfo.InvariantCulture;
        static void Require(bool test,string msg)
        {
            if(!test)throw new InvalidDataException(msg);
        }
        static double[] Point(double x,double y){return new[]{x,y,0.0};}
        static double[] Coords(object point)
        {
            return ((Array)point).Cast<object>().Select(x=>Convert.ToDouble(x,Inv)).ToArray();
        }
        internal static void CheckSource(object document,TitleInput source)
        {
            dynamic doc=document,model=doc.ModelSpace;
            Require((int)model.Count==source.Total,"source count");
            foreach(var item in source.Sheets){
                dynamic label=doc.HandleToObject(item.Handle);
                double[] p=Coords((object)label.InsertionPoint);
                Require((long)label.OwnerID==(long)model.ObjectID&&
                        String.Equals((string)label.Handle,item.Handle,StringComparison.OrdinalIgnoreCase)&&
                        Math.Abs(item.X-p[0])<=1&&Math.Abs(item.Y-p[1])<=1,"sheet anchor");
            }
        }
        const string Frame="LVLAB_A3",ViewLayer="LV617-VIEW";
        const double Width=392,Height=241;
        static Dictionary<string,object> Attributes(object reference)
        {
            dynamic block=reference;
            Require(String.Equals((string)block.Name,Frame,StringComparison.OrdinalIgnoreCase)&&
                    (bool)block.HasAttributes,"LVLAB_A3");
            var fields=new Dictionary<string,object>(StringComparer.OrdinalIgnoreCase);
            foreach(dynamic a in (Array)block.GetAttributes())fields.Add((string)a.TagString,(object)a);
            foreach(string tag in new[]{"PROJECT","SHEET_TITLE","SER","NUM","SCALE","DATE","NOTE_01"})
                Require(fields.ContainsKey(tag),"missing "+tag);
            return fields;
        }
        static void FrameSize(object reference)
        {
            dynamic block=reference;
            object low,high;
            block.GetBoundingBox(out low,out high);
            var a=Coords(low);var b=Coords(high);double scale=block.XScaleFactor;
            Require(scale>0&&Math.Abs((double)block.YScaleFactor-scale)<0.0001&&
                Math.Abs((double)block.Rotation)<0.00001&&Math.Abs(a[0])+Math.Abs(a[1])<0.01&&
                Math.Abs(b[0]/scale-420)<0.01&&Math.Abs(b[1]/scale-297)<0.01,"A3 extents");
        }
        internal static void CheckTemplate(object document,TitleInput title)
        {
            dynamic doc=document;
            Require(title.Total==1&&(int)doc.ModelSpace.Count==1,"one block");
            object frame=doc.ModelSpace.Item(0);
            Attributes(frame);
            FrameSize(frame);
        }
        // Keep the standard's stacked series/number arrangement and retain the
        // exact number (including separators) in the first editable NOTE field.
        static Dictionary<string,string> Values(TitleSheet sheet)
        {
            int k=sheet.Number.IndexOf('-');
            if(k<1||k==sheet.Number.Length-1)k=-1;
            return new Dictionary<string,string>{
                {"PROJECT",sheet.Project},{"SHEET_TITLE",sheet.Title},
                {"SER",k>0?sheet.Number.Substring(0,k):""},{"NUM",sheet.Number.Substring(k+1)},
                {"SCALE",sheet.Scale},{"DATE",sheet.Date},
                {"NOTE_01","도면번호  "+sheet.Number+"     /     개정번호  "+sheet.Revision}
            };
        }
        static void CheckFields(object frame,TitleSheet sheet,bool write)
        {
            var fields=Attributes(frame);
            foreach(var pair in Values(sheet)){
                dynamic a=fields[pair.Key];
                if(write){a.TextString=pair.Value;a.Update();}
                Require((string)a.TextString==pair.Value&&!(bool)a.Invisible,"attribute "+pair.Key);
                if(write||pair.Value.Length==0)continue;
                double min=pair.Key=="SER"||pair.Key=="NUM"?400:pair.Key=="NOTE_01"?52:
                        pair.Key=="DATE"||pair.Key=="SCALE"?379:306;
                double max=min==400?411.8:min==52?305:min==379?399:371.8;
                double[] p,q;
                try{
                    object lo,hi;
                    a.GetBoundingBox(out lo,out hi);
                    p=Coords(lo);q=Coords(hi);
                }catch(System.Runtime.InteropServices.COMException ex){
                    // Some ZYXCAD builds expose no extents for attributes
                    // originally defined with an empty string, even after Regen.
                    if(ex.ErrorCode!=unchecked((int)0x80020010))throw;
                    double[] pos=Coords((object)a.TextAlignmentPoint);
                    double h=a.Height;
                    double width=pair.Value.Sum(c=>c>127?1.55:1.0)*h;
                    if(h<=0||width>max-min||pos[0]<min||pos[0]>max||pos[1]<8||pos[1]>26.9)
                        throw new TitleFitException(pair.Key+" alignment");
                    continue;
                }
                if(p[0]<min-0.2||q[0]>max+0.2||p[1]<7.9||q[1]>26.9)
                    throw new TitleFitException(pair.Key+" "+p[0]+","+p[1]+" "+q[0]+","+q[1]);
            }
        }
        static bool Exists(object collection,string name)
        {
            dynamic items=collection;
            try{return items.Item(name)!=null;}catch(System.Runtime.InteropServices.COMException){return false;}
        }
        static string[] Names(object raw){return ((Array)raw).Cast<string>().ToArray();}
        static void Paper(object layout)
        {
            dynamic page=layout;
            page.RefreshPlotDeviceInfo();
            string printer=Names((object)page.GetPlotDeviceNames())
                .Where(n=>n.EndsWith(".pc5",StringComparison.OrdinalIgnoreCase)&&n.IndexOf("PDF",StringComparison.OrdinalIgnoreCase)>=0)
                .OrderByDescending(n=>n.Contains("General Documentation")).FirstOrDefault();
            if(printer!=null){page.ConfigName=printer;page.RefreshPlotDeviceInfo();}
            string media=Names((object)page.GetCanonicalMediaNames())
                .Where(n=>n=="A3"||(n.IndexOf("A3",StringComparison.OrdinalIgnoreCase)>=0&&n.Contains("297")&&n.Contains("420")))
                .OrderByDescending(n=>n.IndexOf("full_bleed",StringComparison.OrdinalIgnoreCase)>=0).FirstOrDefault();
            Require(media!=null,"A3 paper not found");
            page.CanonicalMediaName=media;
            page.PaperUnits=1;
            page.PlotRotation=media.IndexOf("420",StringComparison.Ordinal)<media.IndexOf("297",StringComparison.Ordinal)?0:1;
            page.PlotType=5;
            page.UseStandardScale=false;
            page.SetCustomScale(1.0,1.0);
        }

        sealed class Page
        {
            internal TitleSheet Sheet;
            internal string Layout,Block,View;
            internal double Scale;
        }
        readonly List<Page> pages=new List<Page>();
        TitleInput original;
        const string KoreanStyle="LV617-KR";
        readonly Dictionary<string,string> labels=new Dictionary<string,string>();
        void ModelLabels(object copy,bool write)
        {
            if(original.Korean.Length==0)return;
            dynamic doc=copy,styles=doc.TextStyles;
            long owner=doc.ModelSpace.ObjectID;
            if(write){
                Require(!Exists((object)styles,KoreanStyle),"existing style");
                string font=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts),"malgun.ttf");
                Require(File.Exists(font),"Korean font");
                dynamic style=styles.Add(KoreanStyle);
                style.FontFile=font;
            }
            Require(String.Equals(Path.GetFileName((string)styles.Item(KoreanStyle).FontFile),
                                  "malgun.ttf",StringComparison.OrdinalIgnoreCase),"Korean style");
            foreach(string handle in original.Korean){
                dynamic text=doc.HandleToObject(handle);
                string kind=text.ObjectName;
                Require((long)text.OwnerID==owner&&(kind=="AcDbText"||kind=="AcDbMText"),"text owner");
                double[] xy=Coords((object)text.InsertionPoint);
                string value=text.TextString;
                if(write){
                    Require(value.Any(c=>c>='가'&&c<='힣')&&original.Sheets.Any(s=>
                        xy[0]>=s.Bounds[0]&&xy[1]>=s.Bounds[1]&&xy[0]<=s.Bounds[2]&&xy[1]<=s.Bounds[3]),"text outside sheet");
                    labels.Add(handle,value);
                    text.StyleName=KoreanStyle;
                    // Malgun is wider than the narrow legacy SHX notes. Keep
                    // their original insertion points and vertical sizes.
                    if(kind=="AcDbText"&&value.Length>=4&&String.Equals((string)text.Layer,"TEX",StringComparison.OrdinalIgnoreCase)){
                        double width=text.ScaleFactor;
                        if(width>0.6)text.ScaleFactor=Math.Max(0.6,width*0.74);
                    }
                    text.Update();
                }
                Require((string)text.StyleName==KoreanStyle&&(string)text.TextString==labels[handle],"model label");
            }
        }
        static void LoadFrame(object paperSpace,string path,object template,TitleInput title)
        {
            // Import named definitions from a byte-for-byte copy of the saved
            // standard, then insert the actual attribute block on each page.
            dynamic paper=paperSpace;
            string input=((dynamic)template).FullName;
            string local=Path.Combine(Path.GetDirectoryName(path),"LV617_"+Guid.NewGuid().ToString("N")+".dwg");
            using(var src=new FileStream(input,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
            using(var dst=new FileStream(local,FileMode.CreateNew,FileAccess.Write,FileShare.None))src.CopyTo(dst);
            try{
                using(var f=File.OpenRead(local))
                using(var hash=System.Security.Cryptography.SHA256.Create()){
                    Require(BitConverter.ToString(hash.ComputeHash(f)).Replace("-","").ToLowerInvariant()==title.Stamp,"standard changed");
                    dynamic loader=paper.InsertBlock(Point(0,0),local,1.0,1.0,1.0,0.0);
                    loader.Delete();
                }
            }finally{File.Delete(local);}
        }
        internal void Draw(object application,object copy,string path,object template,TitleInput source,TitleInput title)
        {
            Require(PlanWriter.Owns(copy,path),"wrong document");
            original=source;
            dynamic doc=copy,app=application;
            doc.Activate();
            ModelLabels(copy,true);
            MatchScales(copy,true);
            Require(!Exists((object)doc.Blocks,Frame)&&!Exists((object)doc.Blocks,"LVLAB_LOGO")&&
                    !Exists((object)doc.Layers,ViewLayer),"existing standard");
            dynamic layer=doc.Layers.Add(ViewLayer);
            layer.Plottable=false;
            dynamic frameLayer=doc.Layers.Add("LV617-TITLE");
            doc.ActiveLayer=frameLayer;
            foreach(var item in source.Sheets){
                var b=item.Bounds;
                double w=b[2]-b[0],h=b[3]-b[1];
                double scale=item.Scale=="NTS"?Math.Min(Width/w,Height/h):1/Double.Parse(item.Scale.Substring(2),Inv);
                if(w*scale>Width+1e-6||h*scale>Height+1e-6)throw new TitleFitException(item.Number);
                var page=new Page{Sheet=item,Layout="LV617-"+item.Number,Scale=scale};
                Require(PlanWriter.Owns(copy,path)&&!Exists((object)doc.Layouts,page.Layout),"existing layout");
                dynamic la=doc.Layouts.Add(page.Layout);
                doc.ActiveLayout=la;
                doc.ActiveSpace=0;
                Paper((object)la);
                dynamic paper=doc.PaperSpace;
                // Index 0 is the layout's paper viewport. Remove only floating
                // viewports auto-created by CAD on this new, empty layout.
                Require((long)paper.ObjectID==(long)la.Block.ObjectID,"active paper");
                for(int i=(int)paper.Count-1;i>0;i--){
                    dynamic autoView=paper.Item(i);
                    Require((string)autoView.ObjectName=="AcDbViewport","non-empty layout");
                    autoView.Delete();
                }
                if(pages.Count==0)LoadFrame((object)paper,path,template,title);
                dynamic frame=paper.InsertBlock(Point(0,0),Frame,1.0,1.0,1.0,0.0);
                frame.Layer="LV617-TITLE";
                FrameSize((object)frame);
                CheckFields((object)frame,item,true);
                page.Block=frame.Handle;
                dynamic vp=paper.AddPViewport(Point(213.5,158),w*scale,h*scale);
                vp.Layer=ViewLayer;
                page.View=vp.Handle;
                vp.Display(true);
                doc.MSpace=true;
                try{
                    doc.ActivePViewport=vp;
                    app.ZoomCenter(Point((b[0]+b[2])/2,(b[1]+b[3])/2),h);
                    vp.CustomScale=scale;
                }finally{doc.MSpace=false;}
                vp.DisplayLocked=true;
                app.ZoomWindow(Point(-10,-10),Point(430,307));
                pages.Add(page);
            }
            if(pages.Count>1)doc.ActiveLayout=doc.Layouts.Item(pages[0].Layout);
            doc.Regen(1);
            Verify(copy,path);
        }

        internal void Verify(object opened,string final)
        {
            Require(PlanWriter.Owns(opened,final)&&pages.Count==original.Sheets.Length,"reopen");
            CheckSource(opened,original);
            ModelLabels(opened,false);
            MatchScales(opened,false);
            VerifyPreflight(opened);
            dynamic doc=opened;
            foreach(var page in pages){
                dynamic layout=doc.Layouts.Item(page.Layout);
                long owner=layout.Block.ObjectID;
                dynamic frame=doc.HandleToObject(page.Block),vp=doc.HandleToObject(page.View);
                Require((long)frame.OwnerID==owner&&(long)vp.OwnerID==owner,"layout ownership");
                FrameSize((object)frame);
                CheckFields((object)frame,page.Sheet,false);
                var b=page.Sheet.Bounds;
                Require((bool)vp.DisplayLocked&&Math.Abs((double)vp.CustomScale-page.Scale)<1e-8&&
                    Math.Abs((double)vp.Width-(b[2]-b[0])*page.Scale)<0.01&&
                    Math.Abs((double)vp.Height-(b[3]-b[1])*page.Scale)<0.01,"viewport scale");
            }
        }
    }
}
