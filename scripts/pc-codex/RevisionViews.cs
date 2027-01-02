using System;
using System.Linq;

namespace LvLab
{
    internal sealed partial class PlanDrawing
    {
        const string Plan8="LV68-PLAN",Section8="LV68-SECT",Base8="LV68-BASE",
            Before8="LV68-OLD",After8="LV68-NEW",Dim8="LV68-DIM",
            Note8="LV68-NOTE",Hold8="LV68-HOLD";

        // Separate review diagrams. Both projections share the WCS Y transform;
        // vertical section scale is independent. No write to the source views.
        void DrawRevisionViews(object model,double left,double right,double top)
        {
            var s=Input.Bearing;
            var columns=Input.Services.Columns;
            double a=s.Seat[1],b=a+1000*Input.Audit.Axis[0];
            double movedA=(columns[2][1]+columns[2][3])/2;
            double lo=Math.Min(a,movedA),hi=b;
            double factor=Math.Min(6000/(hi-lo),Math.Min(820/s.Cap[0],800/s.Cap[1]));
            double centre=(hi+lo)/2;
            Func<double,double> project=y=>left+3500+(y-centre)*factor;
            double xA=project(a),xB=project(b),xa=project(movedA),xb=project(s.Y);
            double y0=top-2350;
            Label(model,Note8,left,top-250,172,"06-8   /   "+Input.Plan+"안   /   2축 기둥 이설 평면");
            Label(model,Dim8,left,top-655,119,"부분 평면   /   오른쪽 +Y   /   위쪽 −X   /   NTS · mm");
            Path2(model,Plan8,new[]{left+220,y0,left+6780,y0},false);
            RevisionSpan(model,left,xA,xB,top-1250,top-1070,"기존 경간 "+N(b-a)+" mm");
            RevisionSpan(model,left,xa,xb,top-3450,top-3780,"수정 경간 "+N(s.Span)+" mm");
            foreach(double x in new[]{xA,xB})
                Path2(model,Before8,new[]{x,y0-180,x,top-1750},false);
            Label(model,Before8,xA-120,top-1640,132,"A2");
            Label(model,Before8,xB-120,top-1640,132,"B2");
            RevisionMove(model,xA,xa,top-1830);
            RevisionMove(model,xB,xb,top-1830);
            Box(model,Base8,xb-s.Cap[1]*factor/2,y0-s.Cap[0]*factor/2,
                xb+s.Cap[1]*factor/2,y0+s.Cap[0]*factor/2);
            for(int i=2;i<=3;i++)
            {
                var c=columns[i];
                Box(model,After8,project(c[1]),y0-(c[2]-s.X)*factor,
                    project(c[3]),y0-(c[0]-s.X)*factor);
            }
            Label(model,After8,xa-320,top-3120,137,"A2*");
            Label(model,After8,xb,top-3120,137,"B2′");
            Label(model,Note8,left,top-4180,120,"WCS   /   2축 X "+N(s.X)+"   /   기존 A2 Y "+N(a));
            Label(model,After8,left,top-4590,122,"A2 → A2*   ΔY "+N(s.Shift)+"     /     B2 → B2′   ΔY "+N(s.Y-b));
            Label(model,Note8,left,top-5000,120,"A2* Y "+N(movedA)+"     /     B2′ Y "+N(s.Y));
            RevisionSection(model,left+7500,top,y=>project(y)+7500,a,b);
            RevisionBase(model,left+15000,top);
        }

        void RevisionSpan(object model,double left,double x0,double x1,double y,double ty,string title)
        {
            Path2(model,Dim8,new[]{x0,y-95,x0,y+95},false);
            Path2(model,Dim8,new[]{x1,y-95,x1,y+95},false);
            Path2(model,Dim8,new[]{x0,y,x1,y},false);
            double halfWidth=title.Length*49+145;
            double x=Math.Max(left,Math.Min((x0+x1)/2-halfWidth,left+7000-2*halfWidth));
            Label(model,Dim8,x,ty,119,title);
        }

        void RevisionMove(object model,double from,double to,double y)
        {
            double arrow=Math.Min(105,Math.Abs(to-from)/3);
            if(arrow<1)return;
            double back=to-Math.Sign(to-from)*arrow;
            Path2(model,Dim8,new[]{from,y,to,y},false);
            Path2(model,Dim8,new[]{back,y+arrow*.65,to,y,back,y-arrow*.65},false);
        }

        void RevisionSection(object model,double x,double top,Func<double,double> project,double a,double b)
        {
            var s=Input.Bearing;
            var v=Input.Study;
            var cap=s.Cap;
            var plate=s.Plate;
            // Only draw a beam with unambiguous, matching surveyed ends.
            var beams=Enumerable.Range(0,v.Beams.Length).Where(i=>{
                var q=v.Beams[i];
                return q[2]>=0 && q[2]+v.Rises[i]>=0 && Math.Abs((q[0]+q[3])/2-s.X)<.025 &&
                    Math.Abs(q[1]-a)<.025 && Math.Abs(q[4]-b)<.025;
            }).ToArray();
            double height=Math.Max(v.Tops[2],v.Tops[3]);
            if(beams.Length==1)
            {
                int i=beams[0];
                height=Math.Max(height,v.Beams[i][5]+Math.Max(0,v.Rises[i]));
            }
            double floor=top-3380,k=Math.Min(2370/height,320/s.Slab);
            Label(model,Note8,x,top-250,172,"2축 단면   /   A2* - B2′");
            Label(model,Dim8,x,top-655,119,"오른쪽 +Y   /   위쪽 +Z   /   슬래브 상면 Z 0   /   NTS · mm");
            foreach(double y in new[]{a,b})
                Path2(model,Before8,new[]{project(y),floor,project(y),top-900},false);
            Box(model,Section8,x+180,floor-s.Slab*k,x+6820,floor);
            if(beams.Length==1)
            {
                int i=beams[0];
                var q=v.Beams[i];
                double start=project(q[1]),end=project(q[4]);
                Path2(model,Section8,new[]{start,floor+q[2]*k,end,floor+(q[2]+v.Rises[i])*k,
                    end,floor+(q[5]+v.Rises[i])*k,start,floor+q[5]*k},true);
            }
            for(int i=2;i<=3;i++)
            {
                var c=Input.Services.Columns[i];
                Box(model,After8,project(c[1]),floor+(i==3?s.PostBase*k:0),project(c[3]),floor+v.Tops[i]*k);
            }
            double low=project(s.Y-plate[1]/2),high=project(s.Y+plate[1]/2);
            double capTop=floor+cap[2]*k,bed=capTop+cap[5]*k;
            Box(model,Base8,project(s.Y-cap[1]/2),floor,project(s.Y+cap[1]/2),capTop);
            Box(model,Base8,low,capTop,high,bed);
            Box(model,Base8,low,bed,high,floor+s.PostBase*k);
            Label(model,Note8,x,top-4180,120,"기둥 상단   /   A2* Z "+N(v.Tops[2])+"     B2′ Z "+N(v.Tops[3]));
            Label(model,Dim8,x,top-4590,120,"주각판 상면 Z "+N(s.PostBase)+"   /   슬래브 T"+N(s.Slab));
            Label(model,Hold8,x,top-5000,120,beams.Length==1?
                "접합부 및 A2* 하부 지지 미확인":"일치하는 보 미확인   /   A2* 하부 지지 미확인");
        }

        void RevisionBase(object model,double x,double top)
        {
            var s=Input.Bearing;
            var cap=s.Cap;
            var p=s.Plate;
            Label(model,Note8,x,top-250,172,"B2′ 주각   /   하부벽 중심 대조");
            Label(model,Dim8,x,top-655,119,"평면 투영   /   오른쪽 +Y   /   eY = 기둥 Y − 벽 중심 Y   /   NTS · mm");
            // Project the same proposed cap and plate on each wall group.
            // The horizontal width is WCS Y, vertical length a local X slice.
            double extent=s.Walls.Max(w=>Support.Width(w)+2*Math.Abs(s.Offset(w)));
            double k=Math.Min(2020/cap[0],2540/Math.Max(cap[1],extent));
            double y=top-2480,half=k*cap[0]/2;
            for(int i=0;i<2;i++)
            {
                var w=s.Walls[i==0?4:0];
                double cx=x+1750+i*3560,wy=cx-s.Offset(w)*k;
                Label(model,Note8,cx-1340,top-1140,122,(i==0?"3~5층":"1~2층")+"   T"+N(Support.Width(w))+"   eY "+N(s.Offset(w)));
                Box(model,Base8,cx-cap[1]*k/2,y-half,cx+cap[1]*k/2,y+half);
                Box(model,Base8,cx-p[1]*k/2,y-p[0]*k/2,cx+p[1]*k/2,y+p[0]*k/2);
                foreach(double edge in new[]{w[1],w[4]})
                {
                    double u=cx+(edge-s.Y)*k;
                    Path2(model,Dim8,new[]{u,y-half-120,u,y+half+120},false);
                }
                if(Math.Abs(wy-cx)>.01)
                    Path2(model,Before8,new[]{wy,y-half-120,wy,y+half+120},false);
                Path2(model,After8,new[]{cx,y-half-230,cx,y+half+230},false);
            }
            Label(model,Base8,x,top-4180,120,"검토용 RC 캡  "+N(cap[0])+" x "+N(cap[1])+" x "+N(cap[2])+"   /   X · Y · Z");
            Label(model,Base8,x,top-4590,120,"주각판  "+N(p[0])+" x "+N(p[1])+" x "+N(p[2])+"   /   X · Y · Z");
            Label(model,Hold8,x,top-5000,120,"구조 협의용   /   내력 판정 보류   /   시공용 사용 금지");
        }
    }
}
