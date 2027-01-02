using System;
using System.Linq;

namespace LvLab
{
    // The PC receives status bits and counts, never CSV text or imported sheet IDs.
    internal sealed class SheetReview
    {
        internal readonly bool Template;
        internal readonly int[] Counts,Marks;
        static int Integer(object value,int max)
        {
            double v=PlanInput.Number(value,0,max);
            PlanInput.Check(v==(int)v);
            return (int)v;
        }
        static int[] Vector(object raw,int max)
        {
            var a=raw as object[];
            PlanInput.Check(a!=null&&a.Length==10);
            return a.Select(x=>Integer(x,max)).ToArray();
        }
        internal SheetReview(object raw)
        {
            var t=PlanInput.Fields(raw,"template","counts","marks");
            Template=Integer(t["template"],1)==1;
            var c=Counts=Vector(t["counts"],100000);
            Marks=Vector(t["marks"],256);
            // expected IDs, actual occurrences, missing IDs, extras, duplicates,
            // site mismatch/unknown, title, revision mismatch/unknown.
            int ids=c[0]-c[2]+c[3];
            PlanInput.Check(c[0]>0&&c[0]<=500&&c[2]<=c[0]&&ids+c[4]<=c[1]&&
                (c[4]>0||ids==c[1])&&c.Skip(4).All(q=>q<=ids));
            PlanInput.Check(Marks.All(v=>(v&1)==0||v==1));
            // Only duplicate occurrences can combine conflicting outcomes.
            PlanInput.Check(Marks.All(v=>((v&4)!=0||((v&24)!=24&&(v&192)!=192))&&
                ((v&2)==0||(v&192)==128)));
            PlanInput.Check(c[3]<=c[9]&&c[5]+c[6]<=ids+c[4]&&c[8]+c[9]<=ids+c[4]);
            if(Template)PlanInput.Check(c[0]==10&&c[8]==0&&c[9]==ids&&
                Marks.All(v=>v==1||(v<256&&(v&2)==0&&(v&128)!=0)));
            int other=c[0]+c[3]-Marks.Count(v=>v!=256);
            PlanInput.Check(other>=0);
            for(int j=0;j<8;j++)
            {
                int n=Marks.Count(v=>(v&(1<<j))!=0);
                PlanInput.Check(n<=c[j+2]&&c[j+2]<=n+other);
            }
        }
        internal bool SameList(SheetReview b)
        {
            return Template==b.Template&&Counts.SequenceEqual(b.Counts)&&Marks.SequenceEqual(b.Marks);
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string List8="LV68-LIST";
        static string ListIssues(int v)
        {
            if(v==256)return "대조 범위 밖";
            if(v==0)return "입력 목록과 일치";
            string[] names={"누락","목록 외","중복","현장 상이","현장 미상","도명 확인","개정 상이","개정 미확인"};
            return String.Join("  /  ",names.Where((t,i)=>(v&(1<<i))!=0));
        }
        void DrawSheetReview(object model,double x,double y)
        {
            var p=Input;
            var a=p.Sheets;
            var c=a.Counts;
            var s=p.Bearing;
            string[] ids={"101","102","103","104","105","203","204","205","206","207"};
            Label(model,Note8,x,y,225,"06-8    /    "+p.Plan+"안    /    도면목록 대조와 변경 표시");
            Label(model,Hold8,x,y-540,148,a.Template?"기본 목록 기준   /   승인 도면목록 미연결":"사용자 목록 기준   /   승인 여부 별도 확인");
            Label(model,Note8,x,y-1040,147,"기준 "+c[0]+"개   /   표제란 "+c[1]+"개   /   누락 "+c[2]+"   /   목록 외 "+c[3]+"   /   중복 "+c[4]);
            Label(model,Note8,x,y-1490,147,"현장 상이 "+c[5]+"   /   현장 미상 "+c[6]+"   /   도명 확인 "+c[7]);
            Label(model,Note8,x,y-1940,147,"개정 불일치 "+c[8]+"   /   개정 미확인 "+c[9]+"   /   도면번호 기준");
            Label(model,List8,x,y-2670,153,"연계 도면번호             대조 결과   /   전체 목록 및 근거는 CSV 참조");
            for(int i=0;i<ids.Length;i++)
            {
                double h=y-3130-i*436;
                Label(model,List8,x,h,155,"A-"+ids[i]);
                Label(model,a.Marks[i]==0?Note8:Hold8,x+2200,h,136,ListIssues(a.Marks[i]));
            }
            double z=x+11250;
            Label(model,Note8,z,y,215,"변경 일람   /   "+p.Floor+"층   /   "+p.Plan+"안   /   mm");
            Label(model,List8,z,y-670,156,"01   평면   /   06-2 기준");
            Label(model,Note8,z,y-1140,141,"서측 벽 ΔX "+N(p.Room[0]-p.Reference[0])+"    북측 벽 ΔY "+N(p.Room[3]-p.Room[1]-p.Reference[3]+p.Reference[1]));
            Label(model,Note8,z,y-1590,141,"출입문 ΔX "+N(p.Door[0]-p.OriginalDoor[0])+"    문 폭 "+N(p.Door[1])+"    증축 "+N(p.Add)+" m²");
            Label(model,List8,z,y-2420,156,"02   2축 평면과 단면   /   동일 지점 투영");
            Label(model,Note8,z,y-2890,141,"A2 → A2*   ΔY "+N(s.Shift)+"     B2 → B2′   ΔY "+N((p.Audit.Axis[1]-p.Audit.Axis[0])*1000));
            Label(model,Note8,z,y-3340,141,"경간   기존 "+N(p.Audit.Axis[0]*1000)+"   →   B2′ 이설 "+N(p.Audit.Axis[1]*1000)+"   →   수정 "+N(s.Span));
            Label(model,List8,z,y-4180,156,"03   B2′ 주각과 하부벽   /   WCS");
            Label(model,Note8,z,y-4650,141,"기둥 중심   X "+N(s.X)+"    Y "+N(s.Y)+"    주각판 상면 Z "+N(s.PostBase));
            Label(model,Note8,z,y-5100,141,"벽체 편심 eY   3~5층 "+N(s.Offset(s.Walls[4]))+"    1~2층 "+N(s.Offset(s.Walls[0])));
            Label(model,Hold8,z,y-6060,143,"도면 개정과 구조계산서 인용 개정은 별도 확인");
            Label(model,Hold8,z,y-6560,143,"원본 유지   /   별도 검토 사본   /   구조 승인·제작·시공용 사용 금지");
            Path2(model,List8,new[]{x,y-7800,x+22200,y-7800},false);
            DrawRevisionViews(model,x,x+22500,y-8660);
            Path2(model,List8,new[]{x,y-14500,x+22200,y-14500},false);
            Label(model,Before8,x,y-15200,160,"기존 지점   /   A2 · B2");
            Label(model,After8,x+7400,y-15200,160,"수정 지점   /   A2* · B2′");
            Label(model,Base8,x+15000,y-15200,160,"주각·하부벽 대조   /   NTS");
            Label(model,Note8,x,y-16100,155,"하중 전달 경로와 반력은 왼쪽 06-6 · 06-7 참조   /   이설 전후의 지점은 같은 좌표축에서 비교");
            Label(model,Hold8,x,y-16800,160,"구조 검토 미확정   /   지점·접합부·기초 재검토   /   기존 RC 천공 금지");
        }
    }
}
