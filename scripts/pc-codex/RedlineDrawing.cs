using System;
using System.Collections.Generic;
using System.Linq;

namespace LvLab
{
    // Review geometry is additive. The original wall ends, frames, dimensions
    // and sheet labels remain untouched, including those inside an XREF.
    internal sealed partial class PlanDrawing
    {
        static string RedId(RedlineMark mark) { return "R"+mark.Id.ToString("00",Inv); }

        // Bound the printed width of variable identifiers. Keep the complete
        // numeric precision in the table, including half-millimetre offsets.
        void RedCaption(object model,string layer,double x,double y,double height,double width,string value)
        {
            double units=0;
            foreach(char c in value)
            {
                Require(!Char.IsControl(c) && c!='%' && c!='\\');
                units+=c>127?1.58:Char.IsDigit(c) ? .92 : c==' ' ? .55 : 1.23;
            }
            Require(units>0);
            Label(model,layer,x,y,Math.Min(height,width/units),value);
        }

        // The short vertical ticks at the two jambs use the exact WCS
        // locations. Only the dimension line is displaced from the wall.
        void RedBar(object model,string layer,double a,double b,double baseline,double offset)
        {
            double v=baseline+offset, mid=(a+b)/2, t=Math.Sign(offset);
            Path2(model,layer,new[]{a,baseline,a,v,b,v,b,baseline},false);
            Path2(model,layer,new[]{mid,v-55*t,mid,v+70*t},false);
        }

        void RedSource(object model,RedlineMark[] group,List<double[]> badges)
        {
            var p=group[0];
            double x=p.X,y=p.Y;
            bool window=p.Width0>0;
            if(window)
            {
                x=group.Min(m=>m.X+Math.Min(m.Center0-m.Width0/2,m.Center1-m.Width1/2));
                int index=0;
                foreach(var old in group.GroupBy(m=>new{m.Center0,m.Width0}))
                {
                    var q=old.First();
                    double c=q.X+q.Center0;
                    RedBar(model,RedOld,c-q.Width0/2,c+q.Width0/2,q.Y,185+index++*136);
                }
                index=0;
                foreach(var change in group.GroupBy(m=>new{m.Center1,m.Width1}))
                {
                    var q=change.First();
                    double c=q.X+q.Center1;
                    RedBar(model,RedNew,c-q.Width1/2,c+q.Width1/2,q.Y,-188-index++*136);
                }
            }
            else
            {
                // For evidence without a known size, the target is the
                // supporting object, never an invented replacement shape.
                Path2(model,RedPin,new[]{x-100,y,x,y+100,x+100,y,x,y-100},true);
                Path2(model,RedLead,new[]{x-42,y,x+42,y},false);
                Path2(model,RedLead,new[]{x,y-42,x,y+42},false);
            }

            // Several discrepancies may refer to the very same reference
            // interval. Keep one leader and one badge per pair of identifiers.
            var lines=new List<string>();
            foreach(var batch in group.GroupBy(m=>m.Floor))
            {
                var ids=batch.Select(RedId).ToArray();
                for(int i=0;i<ids.Length;i+=2)
                    lines.Add(batch.Key+"   "+String.Join("  ",ids.Skip(i).Take(2).ToArray()));
            }
            double a0=x-2650,b0=x-680,t0=y+550,h=125+lines.Count*255;
            while(badges.Any(b=>b[2]+70>a0 && b[0]<b0+70 && b[3]+70>t0 && b[1]<t0+h+70))
                t0+=h+115;
            badges.Add(new[]{a0,t0,b0,t0+h});
            Box(model,RedPin,a0,t0,b0,t0+h);
            for(int i=0;i<lines.Count;i++)
                RedCaption(model,RedLead,a0+130,t0+h-241-i*255,124,b0-a0-235,lines[i]);
            Path2(model,RedPin,new[]{b0,t0+145,x-450,t0+145,x-42,y+52},false);
            Path2(model,RedPin,new[]{x-155,y+95,x-42,y+52,x-38,y+178},false);
        }

        // The profile is a comparison graphic with a common local scale for
        // the two bars. Real-scale intervals are on the source plan above.
        void RedProfile(object model,RedlineMark m,double x,double y,double width)
        {
            if(m.Width0<=0)
            {
                Label(model,RedLead,x,y+53,172,"원도 근거 위치 표시");
                Label(model,RedText,x,y-294,139,"부재 형상은 원도에서 확인");
                return;
            }
            double a=m.Center0-m.Width0/2,b=m.Center0+m.Width0/2;
            double u=m.Center1-m.Width1/2,v=m.Center1+m.Width1/2;
            double left=Math.Min(a,u),right=Math.Max(b,v);
            double scale=(width-1160)/(right-left);
            Func<double,double> px=z=>x+1010+(z-left)*scale;
            Label(model,RedOld,x,y+140,139,"기존");
            Label(model,RedNew,x,y-343,139,"후보");
            double top=y+210,low=y-263;
            Path2(model,RedFrame,new[]{px(a),top,px(a),low},false);
            Path2(model,RedFrame,new[]{px(b),top,px(b),low},false);
            if(Math.Abs(px(m.Center0)-px(m.Center1))<.01)
                Path2(model,RedLead,new[]{px(m.Center0),top,px(m.Center1),low},false);
            else
                Path2(model,RedLead,new[]{px(m.Center0),top,px(m.Center0),y,px(m.Center1),y,px(m.Center1),low},false);
            RedBar(model,RedOld,px(a),px(b),top-115,115);
            RedBar(model,RedNew,px(u),px(v),low+115,-115);
        }

        const double RedWidth=23900,RedStep=1340;
        void RedPage(object model,RedlineMark[] rows,double x,double y,int page,int pages)
        {
            double table=y-2550, end=table-rows.Length*RedStep, bottom=end-1540;
            Box(model,RedFrame,x,bottom,x+RedWidth,y);
            Path2(model,RedLead,new[]{x,y-1700,x+RedWidth,y-1700},false);
            Label(model,RedLead,x+390,y-480,184,"LV LAB     /     06-15      DWG");
            Label(model,RedText,x+390,y-1260,371,"도면 불일치   /   수정 전후 비교");
            string source=rows.All(m=>m.IsBefore)?"기존값":rows.All(m=>!m.IsBefore)?"후보값":"양쪽 값";
            Label(model,RedLead,x+15040,y-480,170,"사본 근거    "+source+"      /      단위   mm");
            Label(model,RedText,x+21950,y-480,168,page.ToString("00",Inv)+" / "+pages.ToString("00",Inv));
            Label(model,RedText,x+15040,y-1170,200,"검토용 후보     ·     원본 객체 유지");

            double[] cols={0,1660,4360,8480,11180,13880,16600,RedWidth};
            string[] heads={"표식","층 / 도면","부재 / 항목","수정 전","수정 후보","증감","개구 구간    NTS"};
            string[] ink={RedLead,RedText,RedText,RedOld,RedNew,RedText,RedText};
            for(int i=0;i<heads.Length;i++)
            {
                Label(model,ink[i],x+cols[i]+275,table+340,186,heads[i]);
                if(i>0)Path2(model,RedFrame,new[]{x+cols[i],table+850,x+cols[i],end},false);
            }
            for(int i=0;i<rows.Length;i++)
            {
                RedlineMark m=rows[i];
                double t=table-i*RedStep,mid=t-RedStep/2;
                Path2(model,RedFrame,new[]{x,t,x+RedWidth,t},false);
                Box(model,RedPin,x+217,mid-277,x+1443,mid+277);
                RedCaption(model,RedLead,x+432,mid-105,215,897,RedId(m));
                RedCaption(model,RedText,x+cols[1]+270,mid+82,222,2160,m.Floor);
                RedCaption(model,RedLead,x+cols[1]+270,mid-344,162,2160,m.Sheet);
                RedCaption(model,RedText,x+cols[2]+270,mid+82,204,3580,m.Member);
                string item=m.Width0>0&&m.Metric=="X"?"중심 X":m.Metric;
                RedCaption(model,RedLead,x+cols[2]+270,mid-344,166,3580,m.Category+"   /   "+item);
                RedCaption(model,RedOld,x+cols[3]+268,mid-106,227,2180,N(m.Before));
                RedCaption(model,RedNew,x+cols[4]+268,mid-106,227,2180,N(m.After));
                double d=m.After-m.Before;
                RedCaption(model,RedText,x+cols[5]+268,mid-106,227,2180,(d>0?"+":"")+N(d));
                RedProfile(model,m,x+cols[6]+290,mid,RedWidth-cols[6]-530);
            }
            Path2(model,RedLead,new[]{x,end,x+RedWidth,end},false);
            Label(model,RedLead,x+390,end-585,183,"표식 번호는 도면의 지시선과 대응합니다.   증감은 수정 후보에서 기존값을 뺀 값입니다.");
            string hint=rows.Any(m=>m.Width0>0)?"개구 치수는 벽선 기준 추정값입니다.   원점과 개정 이력, 창호 상세도를 확인하세요.":
                "표식은 비교 근거 위치입니다.   원점과 개정 이력, 기준면을 확인하세요.";
            Label(model,RedText,x+390,end-1120,183,hint);
        }

        internal double[] RedlineSketch(object model,RedlineMark[] marks,double[] bounds)
        {
            Require(marks.Length>=1 && marks.Length<=24 && bounds.Length==4);
            var sorted=marks.OrderBy(m=>m.Id).ToArray();
            var badges=new List<double[]>();
            foreach(var g in sorted.GroupBy(m=>new{m.X,m.Y,Opening=m.Width0>0}))
                RedSource(model,g.ToArray(),badges);

            int pages=marks.Length>12?2:1,perPage=(marks.Length+pages-1)/pages;
            double span=pages*RedWidth+(pages-1)*1450.0;
            double left=marks.Average(m=>m.X+(m.Width0>0?m.Center0:0))-span/2;
            double top=Math.Min(bounds[1],marks.Min(m=>m.Y))-12000;
            for(int i=0;i<pages;i++)
                RedPage(model,sorted.Skip(i*perPage).Take(perPage).ToArray(),
                    left+i*(RedWidth+1450),top,i+1,pages);
            return new[]{left-740,top-4090-RedStep*perPage-740,left+span+740,top+740};
        }
    }
}
