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
            Label(model,Check7,x,y,176,"06-7   /   R1  VERTICAL REACTIONS   /   PLAN "+Input.Plan);
            Label(model,Axis7,x,y-395,122,"FIXED ROOF STRIP   0 - "+N(q[1])+" - "+N(q[0])+" m   /   +Y RIGHT   /   WIDTH "+N(q[2])+" m");
            Label(model,Check7,x,y-745,119,"[1]  1.2D + 1.6S    /    D "+N(q[3])+"   S "+N(q[4])+" / "+N(q[5])+" kPa    /    q "+N(e.Q1)+" / "+N(e.Q2)+" kN/m");
            Label(model,Check7,x,y-1145,119,"SUPPORTS");
            Label(model,Check7,x+1940,y-1145,119,"0 TO B    /    NTS");
            Label(model,Check7,x+5130,y-1145,119,"SPAN mm");
            Label(model,Reaction7,x+6810,y-1145,119,"A2  kN");
            Label(model,Reaction7,x+8460,y-1145,119,"B / B'  kN");
            string[] names={"01   A2 - B","02   A2 - B'","03   A2* - B'"};
            for(int i=0;i<3;i++)
            {
                double a=i==2?e.Shift:0,b=i==0?q[0]:q[1],row=y-1580-425*i;
                Label(model,Check7,x,row,134,names[i]);
                EvidenceSpan(model,x+1820,row+90,a,b);
                Label(model,Axis7,x+5130,row,135,N((b-a)*1000));
                Label(model,Reaction7,x+6810,row,135,N(e.A[i]));
                Label(model,Reaction7,x+8460,row,135,N(e.B[i]));
            }
            Label(model,Check7,x,y-2845,120,"A2*  dY "+N(e.Shift*1000)+" mm    /    SUM "+N(e.Total)+" kN    /    + DOWN   - UPLIFT");
            Label(model,Ref7,x,y-3200,115,"IDEALISED STRIP ONLY.  NO STEEL SELF-WEIGHT, OUTER EAVE, BRACES OR POINT LOADS.");
            Label(model,Ref7,x,y-3540,115,"DO NOT ADD TO DETAIL ENVELOPES.  MODEL [1] AND SENSITIVITY [2] ARE SEPARATE.");
            Label(model,Check7,x,y-3950,120,"[2]  A-204   A2 UPLIFT  /  FIXED VERTICAL LOADS   /   W "+N(q[6])+" kPa");
            Label(model,Reaction7,x,y-4320,123,"BOX  "+N(e.Forces[2])+"  TO  "+N(e.Forces[2]*e.Ratio)+" kN     H  "+N(e.Forces[3])+"  TO  "+N(e.Forces[3]*e.Ratio)+" kN");
            Label(model,Hold7,x,y-4680,115,"A2 ONLY   /   SCALE BY OLD TO NEW SPAN RATIO "+N(e.Ratio)+"  /  NOT DESIGN ACTIONS");
        }

        static string Conflict(int flag) {return flag==1?"CONFLICT":"NOT FLAGGED";}

        void SourcesTable(object model,double x,double y)
        {
            var e=Input.Audit;
            var flags=e.Flags;
            var b=Input.Bearing.Reference;
            Label(model,Check7,x,y,174,"SOURCES   /   ACTIONS   /   CAPACITY HOLD");
            Label(model,Ref7,x,y-370,118,e.Prior.Length==0?"S-601    /    B2 PRELIMINARY BASE GRAVITY    /    NOT PROVIDED":
                "S-601    /    B2 PRELIMINARY BASE GRAVITY    /    BOX "+N(e.Prior[0])+"    H "+N(e.Prior[1])+" kN");
            Label(model,Check7,x,y-680,121,"A-207   /   BASE ENVELOPES   /   DIFFERENT STEEL AND CASES   /   NO SUBTRACTION");
            Label(model,Ref7,x,y-995,125,"A2   COMP "+N(e.Forces[0])+"   UPLIFT "+N(e.Forces[1])+"     B2'   COMP "+N(b[0])+"   UPLIFT "+N(b[1])+" kN");
            Label(model,Hold7,x,y-1310,115,"TARGET "+N(b[2])+" kN IS NOT A RESISTANCE.   NO COMBINING PEAKS OR MEMBER GROUPS.");
            Label(model,Check7,x,y-1680,123,flags[4]==0?"NO PDF ATTACHED   /   DRAWING REFERENCES ONLY":
                "PDF PAGES  "+flags[4]+"     /     "+(flags[5]==1?"MATCHED INPUT":"NOT MATCHED"));
            Label(model,flags[0]+flags[1]>0?Hold7:Ref7,x,y-1990,118,
                "SITE TITLE   "+Conflict(flags[0])+"      /      REVISION   "+Conflict(flags[1]));
            Label(model,flags[2]+flags[3]>0?Hold7:Ref7,x,y-2305,118,
                "REBAR   "+Conflict(flags[2])+"      /      DATA GAPS   "+(flags[3]==1?"YES":"NOT FLAGGED"));
            Label(model,Check7,x,y-2770,123,"LOWER STRUCTURE    /    WALLS  -  3F TRANSFER  -  FOUNDATION");
            if(e.Reserve.Length==0)
            {
                Label(model,Hold7,x,y-3125,122,"RESERVE UNVERIFIED   /   NO MATCHED DEMAND AND RESISTANCE SET");
                Label(model,Hold7,x,y-3480,117,"MATCH MEMBER, FLOOR AND COMBINATION BEFORE CHECKING REMAINING CAPACITY.");
            }
            else
            {
                double after=e.Reserve[2];
                Label(model,Reaction7,x,y-3125,122,"REPORTED D/C   /   "+N(e.Reserve[0])+" CHECKS    /    BEFORE "+N(e.Reserve[1])+"    AFTER "+N(after));
                Label(model,Hold7,x,y-3480,117,(after>=1?"AT OR ABOVE UNITY":"PARTIAL CHECKS ONLY")+"   /   NO SYSTEM CAPACITY VERIFIED");
            }
            Label(model,Ref7,x,y-3950,115,"VERIFY SIGNED SOURCES, EXISTING AXIAL FORCE, BIAXIAL MOMENTS AND SHEAR.");
            Label(model,Ref7,x,y-4310,115,"REANALYSE THE REVISED FRAME, JOINTS, SUPPORT AND MAT FOR ALL COMBINATIONS.");
            Label(model,Hold7,x,y-4690,134,"REVIEW ONLY    /    NO DRILLING    /    NOT FOR CONSTRUCTION");
        }

        void DrawEvidence(object model,double left,double right,double top)
        {
            ForcesTable(model,left,top);
            SourcesTable(model,Math.Max(left+10400,right+1100),top);
        }
    }
}
