using System;
using System.Linq;

namespace LvLab
{
    // 06-7. External documents, expressions and free-form notes never enter
    // CAD. Accept only the measured axes, load assumptions, source envelopes,
    // source status and (optionally) a summary from matched engineering rows.
    internal sealed class Evidence
    {
        internal readonly int[] Flags;
        internal readonly double[] Axis,Forces,Reserve,Prior;
        internal readonly double[] A,B;
        internal readonly double Shift,Ratio,Q1,Q2,Total;
        static void Check(bool valid) {PlanInput.Check(valid);}
        static object[] ArrayOf(object input,int length)
        {
            var items=input as object[];
            Check(items!=null&&items.Length==length);
            return items;
        }
        static int Count(object input,int maximum)
        {
            double n=PlanInput.Number(input,0,maximum);
            Check(n==(int)n);
            return (int)n;
        }

        internal Evidence(PlanInput p,object input)
        {
            var values=PlanInput.Fields(input,"flags","axis","forces","reserve","prior");
            var s=p.Bearing;
            Check(s!=null);
            Flags=ArrayOf(values["flags"],6).Select((n,i)=>Count(n,i==4?20000:1)).ToArray();
            // 0-3: title, revision, reinforcement conflicts and missing data.
            // A match requires an actual PDF count and all four flags clear.
            if(Flags[5]==1)Check(Flags[4]>0 && !Flags.Take(4).Any(f=>f!=0));
            Axis=ArrayOf(values["axis"],7).Select((n,i)=>PlanInput.Number(n,.001,i<3?50:100)).ToArray();
            Forces=ArrayOf(values["forces"],4).Select(n=>PlanInput.Number(n,.001,100000)).ToArray();
            var prior=values["prior"] as object[];
            Check(prior!=null && (prior.Length==0 || prior.Length==2));
            Prior=prior.Select(n=>PlanInput.Number(n,.001,100000)).ToArray();
            var reserve=values["reserve"] as object[];
            Check(reserve!=null && (reserve.Length==0 || (reserve.Length==3 && Flags[5]==1)));
            Reserve=reserve.Select(n=>PlanInput.Number(n,0,100000)).ToArray();
            if(Reserve.Length!=0)Check(Count(reserve[0],100000)>0);

            double oldB=Axis[0],newB=Axis[1];
            Shift=s.Shift/1000;
            Check(oldB>newB && newB>=.5 && Math.Abs(newB*1000-s.Shift-s.Span)<.025);
            // The group uplift envelope is rounded on the detail sheet.
            Check(Forces[1]+.051>=Math.Max(Forces[2],Forces[3]));
            Ratio=newB/(newB-Shift);
            // Compare only statics of a continuous two-support line under
            // the SAME projected distributed load in all three states.
            // The split between zones is fixed even as A moves.
            Q1=(1.2*Axis[3]+1.6*Axis[4])*Axis[2];
            Q2=(1.2*Axis[3]+1.6*Axis[5])*Axis[2];
            double w1=Q1*newB,w2=Q2*(oldB-newB);
            Total=w1+w2;
            double moment=w1*newB/2+w2*(oldB+newB)/2;
            B=new[]{moment/oldB,moment/newB,(moment-Total*Shift)/(newB-Shift)};
            A=B.Select(b=>Total-b).ToArray();
        }

        internal bool SameBasis(Evidence other)
        {
            // The arch geometry and any per-plan actions may differ.
            return Flags.SequenceEqual(other.Flags)&&Axis.SequenceEqual(other.Axis)
                &&Forces.SequenceEqual(other.Forces)&&Prior.SequenceEqual(other.Prior);
        }
    }

    internal sealed partial class PlanDrawing
    {
        const string Axis7="LV67-AXIS",Reaction7="LV67-RXN",Ref7="LV67-REF",
            Hold7="LV67-HOLD",Check7="LV67-CHECK";

        // Marks are in a separate diagram, +Y to the right. The fixed load
        // extent is always the original span, including the new overhang.
        void EvidenceSpan(object model,double x,double y,double a,double b)
        {
            var e=Input.Audit;
            double start=Math.Min(0,e.Shift),k=2890/(e.Axis[0]-start);
            double l=x-k*start,r=l+e.Axis[0]*k,split=l+e.Axis[1]*k;
            Path2(model,Ref7,new[]{l,y,r,y},false);
            Path2(model,Ref7,new[]{split,y,split,y+90},false);
            if(a<0) Path2(model,Axis7,new[]{x,y,l,y},false);
            foreach(double p in new[]{l+a*k,l+b*k})
                Path2(model,Axis7,new[]{p,y,p-64,y-112,p+64,y-112},true);
        }

        void ForcesTable(object model,double x,double y)
        {
            var e=Input.Audit;
            var q=e.Axis;
            Label(model,Check7,x,y,176,"06-7   /   R1 수직반력 비교   /   "+Input.Plan+"안");
            Label(model,Axis7,x,y-395,122,"지붕 재하 구간 고정   0 - "+N(q[1])+" - "+N(q[0])+" m   /   +Y 우측   /   부담폭 "+N(q[2])+" m");
            Label(model,Check7,x,y-745,119,"[1]  1.2D + 1.6S    /    D "+N(q[3])+"   S "+N(q[4])+" / "+N(q[5])+" kPa    /    q "+N(e.Q1)+" / "+N(e.Q2)+" kN/m");
            Label(model,Check7,x,y-1145,119,"지점 조합");
            Label(model,Check7,x+1940,y-1145,119,"0 ~ B2   /   NTS");
            Label(model,Check7,x+5130,y-1145,119,"경간 mm");
            Label(model,Reaction7,x+6810,y-1145,119,"A2  kN");
            Label(model,Reaction7,x+8460,y-1145,119,"B2 / B2′  kN");
            string[] names={"01   A2 - B2","02   A2 - B2′","03   A2* - B2′"};
            for(int i=0;i<3;i++)
            {
                double a=i==2?e.Shift:0,b=i==0?q[0]:q[1],row=y-1580-425*i;
                Label(model,Check7,x,row,134,names[i]);
                EvidenceSpan(model,x+1820,row+90,a,b);
                Label(model,Axis7,x+5130,row,135,N((b-a)*1000));
                Label(model,Reaction7,x+6810,row,135,N(e.A[i]));
                Label(model,Reaction7,x+8460,row,135,N(e.B[i]));
            }
            Label(model,Check7,x,y-2845,120,"A2*  dY "+N(e.Shift*1000)+" mm    /    합계 "+N(e.Total)+" kN    /    (+) 하향   (-) 인발");
            Label(model,Ref7,x,y-3200,115,"지붕 단순화 모델   /   철골 자중·외측 처마·가새·집중하중 제외");
            Label(model,Ref7,x,y-3540,115,"상세도 포락값과 합산 금지   /   [1] 반력과 [2] 민감도는 별도 검토");
            Label(model,Check7,x,y-3950,120,"[2]  A-204   A2 인발력  /  수직하중 동일   /   W "+N(q[6])+" kPa");
            Label(model,Reaction7,x,y-4320,123,"각관  "+N(e.Forces[2])+" → "+N(e.Forces[2]*e.Ratio)+" kN     H형강  "+N(e.Forces[3])+" → "+N(e.Forces[3]*e.Ratio)+" kN");
            Label(model,Hold7,x,y-4680,115,"A2만 비교   /   경간비(이설 전/후) "+N(e.Ratio)+" 적용   /   설계용 사용 금지");
        }

        static string Conflict(int flag) {return flag==1?"불일치":"불일치 미검출";}

        void SourcesTable(object model,double x,double y)
        {
            var e=Input.Audit;
            var flags=e.Flags;
            var b=Input.Bearing.Reference;
            Label(model,Check7,x,y,174,"구조자료 대조   /   요구력   /   내력 판정 보류");
            Label(model,Ref7,x,y-370,118,e.Prior.Length==0?"S-601    /    B2 주각 예비 압축력(중력)    /    자료 미제공":
                "S-601    /    B2 주각 예비 압축력(중력)    /    각관 "+N(e.Prior[0])+"    H형강 "+N(e.Prior[1])+" kN");
            Label(model,Check7,x,y-680,121,"A-207   /   주각 포락값   /   강재·하중 조건 상이   /   차감 금지");
            Label(model,Ref7,x,y-995,125,"A2   압축 "+N(e.Forces[0])+"   인발 "+N(e.Forces[1])+"     B2′   압축 "+N(b[0])+"   인발 "+N(b[1])+" kN");
            Label(model,Hold7,x,y-1310,115,"순인발 목표 "+N(b[2])+" kN을 내력으로 사용 금지   /   최댓값·부재군 합산 금지");
            Label(model,Check7,x,y-1680,123,flags[4]==0?"PDF 미첨부   /   도면 인용만 검토":
                "PDF  "+flags[4]+"쪽     /     "+(flags[5]==1?"입력 자료 일치":"일치 미확인"));
            Label(model,flags[0]+flags[1]>0?Hold7:Ref7,x,y-1990,118,
                "현장명   "+Conflict(flags[0])+"      /      개정 이력   "+Conflict(flags[1]));
            Label(model,flags[2]+flags[3]>0?Hold7:Ref7,x,y-2305,118,
                "배근   "+Conflict(flags[2])+"      /      자료 누락   "+(flags[3]==1?"있음":"미검출"));
            Label(model,Check7,x,y-2770,123,"하부 구조체    /    벽체  -  3층 전이부  -  기초");
            if(e.Reserve.Length==0)
            {
                Label(model,Hold7,x,y-3125,122,"잔여내력 미확정   /   동일 조건의 요구력·내력 자료 미확보");
                Label(model,Hold7,x,y-3480,117,"잔여내력 검토 전 부재·층·하중조합 일치 여부 확인");
            }
            else
            {
                double after=e.Reserve[2];
                Label(model,Reaction7,x,y-3125,122,"자료상 D/C   /   "+N(e.Reserve[0])+"건    /    이설 전 "+N(e.Reserve[1])+"    이설 후 "+N(after));
                Label(model,Hold7,x,y-3480,117,(after>=1?"이설 후 D/C 1 이상":"일부 항목만 검토")+"   /   전체 구조 내력 미확정");
            }
            Label(model,Ref7,x,y-3950,115,"서명 원본과 기존 축력·양축 휨모멘트·전단력 확인");
            Label(model,Ref7,x,y-4310,115,"모든 하중조합에 대해 변경 골조·접합부·지점·매트기초 재해석");
            Label(model,Hold7,x,y-4690,134,"검토용    /    천공 금지    /    시공용 사용 금지");
        }

        void DrawEvidence(object model,double left,double right,double top)
        {
            ForcesTable(model,left,top);
            SourcesTable(model,Math.Max(left+10400,right+1100),top);
        }
    }
}
