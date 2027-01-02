using System;
using System.Linq;
using System.Text.RegularExpressions;

namespace LvLab
{
    // 06-20. All submitted coordinates are WCS millimetres. The drawing
    // always uses the independently derived support and survey coordinates.
    internal sealed class ColumnLink
    {
        internal readonly bool Approved;
        internal readonly string Revision,Approval;
        internal readonly double X;
        internal readonly double[] Y;
        internal ColumnLink(PlanInput p,object value)
        {
            var f=PlanInput.Fields(value,"mode","revision","approval","axes");
            var e=p.Audit;
            var s=p.Bearing;
            var mode=f["mode"] as string;
            Revision=f["revision"] as string;
            Approval=f["approval"] as string;
            Approved=mode=="approved";
            PlanInput.Check(e!=null&&s!=null&&Revision!=null&&Approval!=null);
            if(Approved){
                PlanInput.Check(Regex.IsMatch(Revision,@"\A[A-Za-z0-9._-]{1,20}\z")&&
                    Regex.IsMatch(Approval,@"\A[A-Za-z0-9._-]{1,32}\z"));
                // reserveSummary = number of rows, maximum D/C before, maximum D/C after.
                PlanInput.Check(e.Flags[5]==1&&e.Prior.Length==2&&e.Reserve.Length==3&&
                    e.Reserve[1]<=1&&e.Reserve[2]<=1);
            }else PlanInput.Check(mode=="review"&&Revision==""&&Approval=="");
            X=s.X;
            double a=s.Seat[1];
            Y=new[]{a,a+s.Shift,a+1000*e.Axis[0],s.Y};
            var axes=f["axes"] as object[];
            PlanInput.Check(axes!=null&&axes.Length==5);
            for(int i=0;i<5;i++){
                double n=PlanInput.Number(axes[i],-1e10,1e10);
                PlanInput.Check(Math.Abs(n-(i==0?X:Y[i-1]))<=.001);
            }
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string Plan20="LV620-PLAN",Section20="LV620-SECTION",Detail20="LV620-DETAIL",
            Old20="LV620-OLD",New20="LV620-NEW",Dim20="LV620-DIM",Note20="LV620-NOTE",Hold20="LV620-HOLD";
        readonly string[,] linkHandles=new string[3,4];
        double linkOrigin;

        // All three views have identical +Y projection at 1:1. Use separate
        // witness tracks for old and proposed axes, even if A2 has not moved.
        void LinkAxis(object model,int view,int index,double y1,double y2)
        {
            double x=linkOrigin+Input.Link.Y[index];
            var coords=new[]{x,y1,x,y2};
            dynamic axis=((dynamic)model).AddLightWeightPolyline((double[])coords.Clone());
            axis.Closed=false;
            linkHandles[view,index]=(string)axis.Handle;
            Track((object)axis,index%2==0?Old20:New20,delegate(object entity){
                dynamic line=entity;
                Require(!(bool)line.Closed);
                Point((object)line.Coordinates,coords);
            });
        }

        void LinkDimension(object model,int which,double row)
        {
            double a=linkOrigin+Input.Link.Y[which],b=linkOrigin+Input.Link.Y[which+2];
            Path2(model,Dim20,new[]{a,row,b,row},false);
            foreach(double x in new[]{a,b})Path2(model,Dim20,new[]{x-65,row-65,x+65,row+65},false);
            Label(model,Dim20,a-130,row+125,115,which==0?"A2":"A2*");
            Label(model,Dim20,b-130,row+125,115,which==0?"B2":"B2′");
        }

        double[] DrawLink(object model,double left,double top)
        {
            var link=Input.Link;
            var s=Input.Bearing;
            var c=Input.Services.Columns;
            var y=link.Y;
            double west=Input.Outer.Min(v=>v[0]),east=Input.Outer.Max(v=>v[0]);
            double lo=Math.Min(Input.Outer.Min(v=>v[1]),y.Min());
            double hi=Math.Max(Input.Outer.Max(v=>v[1]),y.Max());
            for(int j=2;j<=3;j++){
                lo=Math.Min(lo,c[j][1]); hi=Math.Max(hi,c[j][3]);
                west=Math.Min(west,c[j][0]); east=Math.Max(east,c[j][2]);
            }
            double width=Math.Max(hi-lo+1600,10000);
            linkOrigin=left+width/2-(hi+lo)/2;
            double rail=left+width+500,right=rail+10300;
            string tag="L20-"+Input.Plan+"-02";
            string[] views={"평면","단면","이설 지점 상세"};
            string[] layers={Plan20,Section20,Detail20};
            for(int view=0;view<3;view++){
                string layer=layers[view];
                bool section=view==1;
                // Plan and detail look along +Z. The section uses the same
                // transverse axis and the slab surface as the Z datum.
                double up=view==0?s.X-west:section?Math.Max(Input.Study.Tops[2],Input.Study.Tops[3]):Math.Max(s.X-c[2][0],s.X-c[3][0]);
                double down=view==0?east-s.X:section?0:Math.Max(c[2][2],c[3][2])-s.X;
                double body=Math.Max(3550,up+down);
                double baseY=top-1800-up-(body-up-down)/2;
                double oldRow=top-1320,newRow=top-1800-body-650,bottom=newRow-470;
                Box(model,layer,left,bottom,right,top);
                Path2(model,layer,new[]{rail-250,top,rail-250,bottom},false);
                Label(model,Note20,left+330,top-405,186,"06-20 / "+Input.Plan+"안 / "+views[view]+"    "+tag+" / 0"+(view+1));
                Label(model,Dim20,left+330,top-785,122,"실척 1:1   /   mm   /   오른쪽 +Y   /   "+(section?"위쪽 +Z   /   슬래브 상면 Z 0":"위쪽 -X   /   2축 기준"));
                if(view==0)Ring(model,layer,Input.Outer.Select(p=>new[]{linkOrigin+p[1],baseY+s.X-p[0]}).ToArray());
                Path2(model,layer,new[]{linkOrigin+lo-260,baseY,linkOrigin+hi+260,baseY},false);
                for(int j=2;j<=3;j++){
                    double z0=section?(j==3?s.PostBase:0):s.X-c[j][2];
                    double z1=section?Input.Study.Tops[j]:s.X-c[j][0];
                    Box(model,layer,linkOrigin+c[j][1],baseY+z0,linkOrigin+c[j][3],baseY+z1);
                }
                for(int i=0;i<4;i++){
                    bool old=i%2==0;
                    LinkAxis(model,view,i,old?oldRow:newRow,old?baseY+20:baseY-20);
                }
                LinkDimension(model,0,oldRow);
                LinkDimension(model,1,newRow);
                Label(model,Note20,rail,top-415,165,tag+"   /   WCS   /   2축 X "+N(link.X));
                Label(model,Dim20,rail,top-895,129,"기존 경간 "+N(y[2]-y[0])+"    /    변경 경간 "+N(y[3]-y[1])+" mm");
                Label(model,Old20,rail,top-1360,135,"기존     A2 Y "+N(y[0])+"    /    B2 Y "+N(y[2]));
                Label(model,New20,rail,top-1790,135,"변경     A2* Y "+N(y[1])+"    /    B2′ Y "+N(y[3]));
                Label(model,Dim20,rail,top-2220,132,"이동량   A2 ΔY "+N(y[1]-y[0])+"    /    B2 ΔY "+N(y[3]-y[2])+" mm");
                Label(model,Note20,rail,top-2750,123,section?
                    "기둥 상단 Z   A2* "+N(Input.Study.Tops[2])+"    /    B2′ "+N(Input.Study.Tops[3]):
                    "기둥 외곽 X × Y   A2* "+N(c[2][2]-c[2][0])+" × "+N(c[2][3]-c[2][1])+"    /    B2′ "+N(c[3][2]-c[3][0])+" × "+N(c[3][3]-c[3][1]));
                Label(model,Note20,rail,top-3160,122,"기존은 축선만 표시   /   외곽은 수정안   /   상세 접합부 제외");
                Label(model,Hold20,rail,top-3770,138,link.Approved?"사용자 확인 기록   /   개정 "+link.Revision:"검토 보류   /   구조 승인 근거 미확정");
                Label(model,Hold20,rail,top-4200,122,link.Approved?"사용자 입력 문서번호   "+link.Approval:"구조자료·하부 잔여내력 확인 필요   /   06-7 대조표 참조");
                Label(model,Hold20,rail,top-4740,134,"현장 승인 효력 없음   /   시공용 사용 금지");
                top=bottom-600;
            }
            return new[]{right,top+600};
        }

        void VerifyLink(object document)
        {
            // Read each persisted witness back by handle. Unproject it to
            // the independent source coordinates, then compare every view.
            var s=Input.Bearing;
            var expected=new[]{s.Seat[1],s.Seat[1]+s.Shift,s.Seat[1]+Input.Audit.Axis[0]*1000,s.Y};
            for(int i=0;i<4;i++){
                double first=0;
                for(int view=0;view<3;view++){
                    dynamic axis=((dynamic)document).HandleToObject(linkHandles[view,i]);
                    var coords=(Array)axis.Coordinates;
                    double actual=Convert.ToDouble(coords.GetValue(coords.GetLowerBound(0)),Inv)-linkOrigin;
                    Match(actual,expected[i]);
                    if(view==0)first=actual;else Match(actual,first);
                }
            }
        }
    }
}
