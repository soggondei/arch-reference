using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

namespace LvLab
{
    internal sealed partial class PlanDrawing
    {
        const string DiffOld="LV616-OLD",DiffNew="LV616-NEW",DiffPin="LV616-PIN",DiffLead="LV616-LEAD",
                     DiffText="LV616-TEXT",DiffFrame="LV616-FRAME";
        const double DiffWidth=32400,DiffStep=960;
        internal PlanDrawing(RevisionInput p)
        {
            originalCount=p.Total;
            Names=new[]{DiffOld,DiffNew,DiffPin,DiffLead,DiffText,DiffFrame};
            colors=new short[]{30,3,1,4,7,8};
        }

        // Handles are local to each DWG. Check their model-space ownership and
        // WCS location before applying the floor registration from the website.
        internal static void CheckRevision(object document,RevisionInput p)
        {
            dynamic doc=document;
            Require((int)doc.ModelSpace.Count==p.Total);
            foreach(var m in p.Marks){
                if(m.Missing)continue;
                try{
                    object value=RedEntity(document,m.Handle);
                    dynamic entity=value;
                    double[] box=RevisionMark.Box(m.Points);
                    int stride,calls=500;
                    string kind=CadReader.EntityKind(value,out stride);
                    // Use the same WCS vertices as the original revision scan.
                    // A horizontal or vertical line may have a zero-area box.
                    if(kind=="line"||(kind=="polyline"&&!(bool)entity.Closed)){
                        double[][] path=CadReader.OpenPath(value,stride,ref calls);
                        Require(path!=null&&path.Length>=2);
                        Require(RevisionMark.Intersects(box,RevisionMark.Box(path.SelectMany(pt=>pt).ToArray())));
                        continue;
                    }
                    object low,high;
                    entity.GetBoundingBox(out low,out high);
                    double[] a=XYArray(low),b=XYArray(high);
                    if(RevisionMark.Intersects(box,new[]{a[0],a[1],b[0],b[1]}))continue;
                    // A right-justified text insertion may be outside its ink box.
                    double[] text=XYArray((object)entity.InsertionPoint);
                    Require(RevisionMark.Intersects(box,new[]{text[0],text[1],text[0],text[1]}));
                }catch(Exception ex){
                    throw new System.IO.InvalidDataException(m.Code+" #"+m.Handle,ex);
                }
            }
        }
        static string DiffCenter(double[] points)
        {
            if(points.Length==0)return "-";
            var b=RevisionMark.Box(points);
            return N((b[0]+b[2])/2)+"   /   "+N((b[1]+b[3])/2);
        }
        void DiffShape(object model,string layer,double[] p)
        {
            if(p.Length==0)return;
            if(p.Length==2){
                double s=layer==DiffOld?125:85,x=p[0],y=p[1];
                Path2(model,layer,new[]{x-s,y,x,y+s,x+s,y,x,y-s},true);
                return;
            }
            if(p.Length>=8&&p[0]==p[p.Length-2]&&p[1]==p[p.Length-1])
                Path2(model,layer,p.Take(p.Length-2).ToArray(),true);
            else Path2(model,layer,p,false);
        }
        void DiffTag(object model,RevisionMark info,double[] p,List<double[]> tags)
        {
            // Attach the leader to a real vertex, not a room centroid that may
            // lie outside a concave plan. Stack tags without hiding each other.
            int k=0;
            for(int i=2;i<p.Length;i+=2)
                if(p[i]<p[k] || (p[i]==p[k]&&p[i+1]>p[k+1]))k=i;
            double x=p[k],y=p[k+1],left=x-2960,right=x-650,bottom=y+460;
            while(tags.Any(t=>t[2]+80>left&&t[0]<right+80&&t[3]+80>bottom&&t[1]<bottom+520))
                bottom+=550;
            tags.Add(new[]{left,bottom,right,bottom+440});
            Box(model,DiffPin,left,bottom,right,bottom+440);
            RedCaption(model,DiffLead,left+105,bottom+132,156,2100,info.Code+"   "+info.Floor+"   "+info.Kind+" "+info.Action);
            Path2(model,DiffPin,new[]{right,bottom+185,x-390,bottom+185,x,y,x-106,y+72,x-22,y+131,x,y},false);
        }
        void DiffPage(object model,RevisionInput before,RevisionInput after,int start,int end,double left,double top,int page,int pages)
        {
            double row=top-2760,bottom=row-(end-start)*DiffStep;
            double[] cols={0,2020,4480,8680,14880,21080,DiffWidth};
            string[] labels={"표식","대상 층","항목 / 처리","기존 중심 X / Y","수정 중심 X / Y","변경 내역"};
            string[] ink={DiffLead,DiffText,DiffText,DiffOld,DiffNew,DiffText};
            Box(model,DiffFrame,left,bottom-1470,left+DiffWidth,top);
            Label(model,DiffLead,left+400,top-480,207,"LV LAB    /    06-16    DWG                                    "+page+" / "+pages);
            Label(model,DiffText,left+400,top-1280,446,"다층 평면도   /   개정 비교");
            Label(model,DiffLead,left+19400,top-550,226,"수정본 기준 좌표    ·    mm     /     면적    ㎡");
            Label(model,DiffText,left+19400,top-1250,254,"검토용 사본    ·    기존 도형 유지");
            Path2(model,DiffLead,new[]{left,row+940,left+DiffWidth,row+940},false);
            for(int j=0;j<labels.Length;j++){
                Label(model,ink[j],left+cols[j]+264,row+337,210,labels[j]);
                if(j>0)Path2(model,DiffFrame,new[]{left+cols[j],row+940,left+cols[j],bottom},false);
            }
            for(int i=start;i<end;i++){
                var a=before.Marks[i];
                var b=after.Marks[i];
                double t=row-(i-start)*DiffStep;
                Path2(model,DiffFrame,new[]{left,t,left+DiffWidth,t},false);
                string[] fields={b.Code,b.Floor,b.Kind+"   /   "+b.Action,DiffCenter(a.Placed(true)),
                    DiffCenter(b.Points),String.IsNullOrWhiteSpace(b.Note)?"-":b.Note};
                for(int j=0;j<fields.Length;j++)
                    RedCaption(model,ink[j],left+cols[j]+264,t-592,223,cols[j+1]-cols[j]-490,fields[j]);
            }
            Path2(model,DiffLead,new[]{left,bottom,left+DiffWidth,bottom},false);
            Label(model,DiffText,left+400,bottom-535,198,"중심 좌표는 층별 정렬 후 표시 범위의 중심입니다.   원본에서 삭제된 도형은 기존 위치에만 표시합니다.");
            Label(model,DiffLead,left+400,bottom-1090,198,"주황   기존     /     초록   수정     /     빨강   변경 위치          표식 번호를 사이트의 개정 비교 결과와 대조하세요.");
        }

        internal void DrawRevision(object application,object document,string path,RevisionInput before,RevisionInput after)
        {
            dynamic d=document,app=application;
            Require(PlanWriter.Owns(document,path)&&(int)d.ModelSpace.Count==originalCount);
            d.Activate();
            if((int)d.ActiveSpace!=1)d.ActiveSpace=1;
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            dynamic layers=d.Layers;
            int count=layers.Count;
            Require(count>0&&count<5000);
            for(int i=0;i<count;i++)Require(!((string)layers.Item(i).Name).StartsWith("LV616-",StringComparison.OrdinalIgnoreCase));
            for(int i=0;i<Names.Length;i++){
                dynamic layer=layers.Add(Names[i]);
                layer.Color=colors[i];
                if(Names[i]==DiffPin)d.ActiveLayer=layer;
            }
            PrepareNotes(document);
            double minY=after.Bounds[1];
            try{
                double[] ext=XYArray((object)d.GetVariable("EXTMIN"));
                if(ext[1]<minY&&Math.Abs(ext[1])<=1e8)minY=ext[1];
            }catch(COMException){}
            object model=d.ModelSpace;
            var tags=new List<double[]>();
            int n=after.Marks.Length;
            for(int i=0;i<n;i++){
                var a=before.Marks[i].Placed(true);
                var b=after.Marks[i].Points;
                DiffShape(model,DiffOld,a);
                DiffShape(model,DiffNew,b);
                DiffTag(model,after.Marks[i],b.Length==0?a:b,tags);
                if(a.Length>0)minY=Math.Min(minY,RevisionMark.Box(a)[1]);
                if(b.Length>0)minY=Math.Min(minY,RevisionMark.Box(b)[1]);
            }
            int pages=n>12?2:1,perPage=(n+pages-1)/pages;
            double span=pages*DiffWidth+(pages-1)*1600;
            double top=minY-12000,left=tags.Average(t=>t[0])-span/2;
            for(int i=0;i<pages;i++)
                DiffPage(model,before,after,i*perPage,Math.Min((i+1)*perPage,n),
                    left+i*(DiffWidth+1600),top,i+1,pages);
            d.Regen(1);
            Require(PlanWriter.Owns((object)app.ActiveDocument,path));
            app.ZoomWindow(P(left-850,top-5050-perPage*DiffStep),P(left+span+850,top+850));
            Require((int)d.ModelSpace.Count==originalCount+checks.Count);
        }
    }
}
