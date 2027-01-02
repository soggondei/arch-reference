using System;
using System.Linq;

namespace LvLab
{
    // 06-9. Only the measured source contour, frame boxes and deduplication
    // count cross the PC boundary. Recompute quantities in drawing units.
    internal sealed class ChangeDrawing
    {
        internal readonly double[] Bounds;
        internal readonly double[][] Windows;
        internal readonly int Duplicates;
        internal readonly double Net,Storage,AsDrawn,Toilet,Wall,Threshold;
        static void Check(bool ok){PlanInput.Check(ok);}
        static bool Close(double a,double b){return Math.Abs(a-b)<=1.001;}
        internal ChangeDrawing(PlanInput p,object value)
        {
            var data=PlanInput.Fields(value,"bounds","windows","duplicates");
            var bounds=data["bounds"] as object[];
            var items=data["windows"] as object[];
            Check(bounds!=null&&bounds.Length==6&&items!=null&&items.Length<=64);
            double n=PlanInput.Number(data["duplicates"],0,10000);
            Check(n==(int)n);
            Duplicates=(int)n;
            Bounds=bounds.Select(PlanInput.Mm).ToArray();
            Windows=items.Select(PlanInput.Box).ToArray();
            double w=Bounds[0],s=Bounds[1],e=Bounds[2],h=Bounds[3],u=Bounds[4],v=Bounds[5];
            var r=p.Reference;
            var a=p.Stair;
            Check(w<u&&u<r[0]-p.T&&r[3]+p.T<v&&v<h&&e-w<=100000&&h-s<=100000&&
                Close(r[2],e)&&Close(r[1],s)&&a[0]<=w+1&&a[2]<u&&a[1]>v&&a[3]>=h-1&&
                Close(p.Inner[0][0],w));
            double shell=p.Shell;
            for(int i=0;i<Windows.Length;i++)
            {
                var b=Windows[i];
                bool horizontal=Close(b[1],s-shell)&&Close(b[3],s)&&b[0]>=w-1&&b[2]<=e+1||
                    Close(b[1],h)&&Close(b[3],h+shell)&&b[0]>=u-1&&b[2]<=e+1;
                bool vertical=Close(b[0],w-shell)&&Close(b[2],w)&&b[1]>=s-1&&b[3]<=v+1||
                    Close(b[0],e)&&Close(b[2],e+shell)&&b[1]>=s-1&&b[3]<=h+1;
                Check((horizontal&&b[2]-b[0]>b[3]-b[1]||vertical&&b[3]-b[1]>b[2]-b[0])&&
                    !Windows.Take(i).Any(other=>PlanInput.Clash(b,other)));
            }
            double inner=(e-w)*(h-s);
            double rc=(a[2]-w)*(Math.Min(a[3],h)-a[1]);
            double wet=(r[2]-r[0]+p.T)*(r[3]-r[1]+p.T);
            Net=(inner-rc)/1e6;
            Storage=Net-wet/1e6;
            AsDrawn=(inner-(u-w)*(h-v)-wet)/1e6;
            Toilet=PlanInput.Area(r);
            Threshold=p.T*p.OriginalDoor[1]/1e6;
            Wall=wet/1e6-Toilet-Threshold;
            Check(Storage>0&&AsDrawn>0&&Wall>0);
        }
        internal bool SameSource(ChangeDrawing b)
        {
            return Bounds.SequenceEqual(b.Bounds)&&Windows.Length==b.Windows.Length&&
                Windows.SelectMany(x=>x).SequenceEqual(b.Windows.SelectMany(x=>x));
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string Old9="LV69-BEFORE",New9="LV69-AFTER",Window9="LV69-WIN",Door9="LV69-DOOR",
            Note9="LV69-NOTE",Hold9="LV69-CHECK";
        static string Area9(double x){return Math.Round(x,4,MidpointRounding.AwayFromZero).ToString("0.0000",Inv);}
        void ChangeRow(object model,double x,double y,string title,double a,double b)
        {
            Label(model,Note9,x,y,169,title);
            Label(model,Old9,x+3800,y,169,Area9(a));
            Label(model,New9,x+7050,y,169,Area9(b));
            double d=b-a;
            Label(model,Math.Abs(d)<.00005?Note9:Window9,x+10200,y,169,(d>.00005?"+":"")+Area9(d));
        }
        void DrawChanges(object model,double x,double y)
        {
            var p=Input;
            var c=p.Changes;
            var b=c.Bounds;
            var a=p.Reference;
            var r=p.Room;
            var s=p.Stair;
            double w=b[0],z=b[1],e=b[2],h=b[3],u=b[4],v=b[5];
            double left=Math.Min(w-p.Shell,p.Outer.Min(q=>q[0])),right=Math.Max(e+p.Shell,p.Outer.Max(q=>q[0]));
            double top=Math.Max(h+p.Shell,p.Outer.Max(q=>q[1])),low=Math.Min(z-p.Shell,p.Outer.Min(q=>q[1]));
            double scale=Math.Min(12800/(right-left),6410/(top-low));
            Func<double,double> X=t=>x+6200+scale*(t-(left+right)/2);
            Func<double,double> Y=t=>y-4730+scale*(t-(top+low)/2);
            Path2(model,Window9,new[]{x,y+600,x+46400,y+600},false);
            Label(model,Note9,x,y,240,"06-9   /   "+p.Floor+"층 증축 "+p.Plan+"안   /   변경점 중첩");
            Label(model,Old9,x,y-610,146,"원본 내측선·칸막이");
            Label(model,New9,x+4180,y-610,146,"수정 내측선·칸막이");
            Label(model,Window9,x+8540,y-610,146,"수정 외창");
            Label(model,Door9,x+11000,y-610,146,"문 이동");
            Path2(model,Old9,new[]{X(w),Y(z),X(e),Y(z),X(e),Y(h),X(u),Y(h),X(u),Y(v),X(w),Y(v)},true);
            var inner=p.Inner.Select(q=>new[]{X(q[0]),Y(q[1])}).ToArray();
            Ring(model,New9,inner);
            Box(model,Note9,X(s[0]),Y(s[1]),X(s[2]),Y(s[3]));
            foreach(var q in c.Windows)Box(model,Old9,X(q[0]),Y(q[1]),X(q[2]),Y(q[3]));
            foreach(var q in p.Services.Windows)Box(model,Window9,X(q[0]),Y(q[1]),X(q[2]),Y(q[3]));
            for(int i=0;i<2;i++)
            {
                var room=i==0?a:r;
                var door=i==0?p.OriginalDoor:p.Door;
                string layer=i==0?Old9:New9;
                double dy=room[3];
                Box(model,layer,X(room[0]-p.T),Y(room[1]),X(room[0]),Y(dy+p.T));
                Box(model,layer,X(room[0]),Y(dy),X(door[0]),Y(dy+p.T));
                Box(model,layer,X(door[0]+door[1]),Y(dy),X(room[2]),Y(dy+p.T));
                Swing(model,layer,X(door[0]),Y(dy),door[1]*scale,false);
            }
            double px=X(p.OriginalDoor[0]),py=Y(a[3]),qx=X(p.Door[0]),qy=Y(r[3]);
            double len=Math.Sqrt((qx-px)*(qx-px)+(qy-py)*(qy-py));
            if(len>.01)
            {
                double f=Math.Min(.28,170/len),dx=(qx-px)*f,dy=(qy-py)*f;
                Path2(model,Door9,new[]{px,py,qx,qy},false);
                Path2(model,Door9,new[]{qx-dx-dy*.45,qy-dy+dx*.45,qx,qy,qx-dx+dy*.45,qy-dy-dx*.45},false);
            }
            Label(model,Note9,x,y-8650,151,"같은 좌표계 투영   /   실측용 아님   /   NTS");
            Label(model,Note9,x,y-9250,151,"계단실 RC 외곽 고정   /   원본 계단실 마감선은 별도 표시");
            double m=x+15500;
            double area=PlanInput.Area(p.Inner)-PlanInput.Area(p.Inner,s);
            double sill=p.Door[1]*p.T/1e6;
            Label(model,Note9,m,y,232,"실별 면적 비교   /   계단실 RC 외곽 공통 기준   /   m²");
            Label(model,Note9,m,y-900,167,"구분");
            Label(model,Old9,m+3800,y-900,167,"원본");
            Label(model,New9,m+7050,y-900,167,"수정 "+p.Plan+"안");
            Label(model,Window9,m+10200,y-900,167,"증감");
            Path2(model,Window9,new[]{m,y-1190,m+12800,y-1190},false);
            ChangeRow(model,m,y-1870,"창고",c.Storage,p.StorageArea);
            ChangeRow(model,m,y-2720,"화장실",c.Toilet,p.RoomArea);
            ChangeRow(model,m,y-3570,"칸막이벽",c.Wall,area-p.RoomArea-p.StorageArea-sill);
            ChangeRow(model,m,y-4420,"문턱",c.Threshold,sill);
            Path2(model,Window9,new[]{m,y-4850,m+12800,y-4850},false);
            ChangeRow(model,m,y-5500,"실내 배분 합계",c.Net,area);
            Label(model,Note9,m,y-6550,148,"원본 창고   /   계단실 마감선 기준 "+Area9(c.AsDrawn)+" m²");
            Label(model,Note9,m,y-7190,148,"RC 기준 조정분 "+Area9(c.Storage-c.AsDrawn)+" m²   /   실내 배분 비교용");
            Label(model,Hold9,m,y-8270,150,"외곽 축소와 칸막이 이동을 함께 반영   /   법정 면적 산정 제외");
            Label(model,Hold9,m,y-9060,150,"구조 확인 보류   /   천공·시공용 사용 금지");
            double d=x+31100;
            int before=c.Windows.Length,after=p.Services.Windows.Length;
            Label(model,Note9,d,y,232,"창호·문 수량과 위치 변화   /   개소 · mm");
            Label(model,Window9,d,y-970,180,"외창 식별   "+before+"   →   "+after+"     /     식별 수량 증감 "+(after>before?"+":"")+(after-before));
            Label(model,Hold9,d,y-1670,157,before==0?"원본 외창 미검출   /   실제 신설 수량은 창호도 대조 전 보류":"외벽 관통 윤곽 기준   /   실제 수량은 창호도 대조 필요");
            Label(model,Note9,d,y-2410,157,"수정안 창 폭 합계 "+N(p.Services.Windows.Sum(q=>Math.Max(q[2]-q[0],q[3]-q[1])))+"   /   중복 제외 "+c.Duplicates+"개");
            Label(model,Note9,d,y-3070,157,"창틀 한 세트당 1개소   /   중심선·문틀·대조도 중복 제외");
            Label(model,Door9,d,y-4120,180,"출입문 개구부   2   →   2     /     수량 변동 없음");
            Label(model,Note9,d,y-4850,157,"화장실 문   폭 "+N(p.Door[1])+"    ΔX "+N(p.Door[0]-p.OriginalDoor[0])+"    ΔY "+N(r[3]-a[3]));
            Label(model,Note9,d,y-5510,157,"계단실 문   폭 "+N(p.Entry[1])+"    위치 유지");
            Label(model,New9,d,y-6600,165,"칸막이 서측면 ΔX "+N(r[0]-a[0])+"    북측면 ΔY "+N(r[3]-a[3]));
            Label(model,Note9,d,y-7280,157,"남측 내면 ΔY "+N(p.Inner[0][1]-z)+"    화장실 깊이 증감 "+N(r[3]-r[1]-a[3]+a[1]));
            Label(model,Note9,d,y-8260,148,"원본과 수정 평면의 절대 위치 차이   /   06-2 상대 이동량과 구분");
            Label(model,Hold9,d,y-9060,148,"도형 대조용   /   문짝 수량·발주 규격은 별도 확인");
        }
    }
}
