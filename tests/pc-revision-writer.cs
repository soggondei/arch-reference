using System;
using System.Linq;
using System.Collections.Generic;
using System.Web.Script.Serialization;

namespace LvLab{
 public class XLayer{
  public string Name {get;set;}
  public short Color {get;set;}
  public bool LayerOn {get;set;}
  public string FontFile {get;set;}
 }
 public class XLayers{
  public readonly List<XLayer> list=new List<XLayer>();
  public int Count {get{return list.Count;}}
  public XLayer Item(int n){return list[n];}
  public XLayer Item(string name){return list.Find(i=>i.Name==name);}
  public XLayer Add(string name){var l=new XLayer{Name=name,LayerOn=true};list.Add(l);return l;}
 }
 public class XEntity{
  public string ObjectName {get;set;}
  public double[] Normal {get{return new double[]{0,0,1};}}
  public double[] StartPoint {get;set;}
  public double[] EndPoint {get;set;}
  public double Elevation {get{return 0;}}
  public double GetBulge(int i){return 0;}
  public string Handle {get;set;}
  public long OwnerID {get;set;}
  public string Layer {get;set;}
  public int Color {get;set;}
  public double[] Coordinates {get;set;}
  public bool Closed {get;set;}
  public string TextString {get;set;}
  public string StyleName {get;set;}
  public double[] InsertionPoint {get;set;}
  public void GetBoundingBox(out object x,out object y){
   if(ObjectName=="AcDbLine"||ObjectName=="AcDbPolyline")throw new InvalidOperationException("no extents");
   x=new[]{0.0,0.0,0.0};y=new[]{10000.0,6000.0,0};
  }
 }
 public class XModel{
  public List<XEntity> list=new List<XEntity>();
  public long ObjectID {get{return 1000L;}}
  public int Count {get{return list.Count;}}
  public XEntity AddLightWeightPolyline(double[] coords){
   var e=new XEntity{Coordinates=coords,Handle=(list.Count+1).ToString("X"),OwnerID=ObjectID};list.Add(e);return e;
  }
  public XEntity AddText(string text,double[] pos,double size){
   if(!(size>0) || !text.Any())throw new Exception("Bad caption");
   var e=AddLightWeightPolyline(new double[0]);e.InsertionPoint=pos;e.TextString=text;return e;
  }
 }
 public class XDoc {
  public XLayers TextStyles=new XLayers(),Layers=new XLayers();
  public XModel ModelSpace=new XModel();
  public string FullName;
  public int ActiveSpace;
  public XLayer ActiveLayer;
  public XDoc(string name){
    FullName=System.IO.Path.GetFullPath(name);
    Layers.Add("0");
    for(int i=0;i<26;i++){
     var e=ModelSpace.AddLightWeightPolyline(new[]{50.0,0,100,250});
     e.ObjectName="AcDbCircle";
     if(i%5==2){
       e.ObjectName=i==2?"AcDbLine":"AcDbPolyline";
       e.Coordinates=new[]{1000.0,1000,2500,1000};
       e.StartPoint=new[]{1000.0,1000,0};e.EndPoint=new[]{2500.0,1000,0};
     }
    }
  }
  public XEntity HandleToObject(string id){return ModelSpace.list.Single(e=>e.Handle==id);}
  public object GetVariable(string key){if(key=="EXTMIN")return new[]{0.0,-1200,0};if(key=="INSUNITS")return 4;throw new Exception(key);}
  public void Activate(){}
  public void Regen(int n){}
 }
 public class XApp{
  public XDoc ActiveDocument;
  public void ZoomWindow(double[] p,double[] q){if(!(p[1]<q[1]&&p[0]<q[0]))throw new Exception("Invalid window");}
 }
 public class CheckRevision616{
  static int pass=0;
  static void Assert(bool p,string msg){if(!p)throw new Exception(msg);pass++;}
  static object[] Plans(int n,Action<object[],object[]> update){
   var f=new List<object>();
   for(int i=0;i<2;i++){
    var marks=new List<object>();
    for(int j=0;j<n;j++){
     int x=j%5;
     string action=new[]{"추가","삭제","이동","증가","변경"}[x];
     string kind=new[]{"창","문","벽체","실","도형"}[x];
     bool missing=i==x&&x<2;
     var pts=missing?new int[0]:x==2?new[]{1000,1000,2500,1000}:x==3?new[]{50,50,50,80,80,80,80,50,50,50}:new[]{500,500};
     marks.Add(new object[]{j+1,j%2==0?"4F+5F":"B1F",kind,action,missing?"":(j+1).ToString("X"),pts,500,42.75,"거실 1.3 > 2.4 ㎡"});
    }
    f.Add(new{name=i==0?"기존.dwg":"변경.dwg",stamp=new string(i==0?'1':'a',64),total=26,bounds=new[]{0,0,8000,5000},marks=marks.ToArray()});
   }
   var parser=new JavaScriptSerializer{RecursionLimit=10};
   var p=(object[])parser.DeserializeObject(parser.Serialize(f));
   Func<int,object[]> get=i=>(object[])((object[])((Dictionary<string,object>)p[i])["marks"])[0];
   if(update!=null)update(get(0),get(1));
   return p;
  }
  static void Bad(Action<object[],object[]> f){
   bool rejected=false;
   try{RevisionInput.Parse("기존.dwg",Plans(7,f));}catch{rejected=true;}
   Assert(rejected,"Invalid accepted");
  }
  public static int Main(){
   try{return Execute();}
   catch(Exception e){Console.WriteLine("Failure "+e.GetType().Name+" "+e.Message+" "+e.StackTrace);return 1;}
  }
  static int Execute(){
   foreach(int n in new[]{1,7,12,13,24}){
    var p=RevisionInput.Parse("기존.dwg",Plans(n,null));Assert(p[0].Marks.Length==n,"count");
    var original=new XDoc("original.dwg");var revised=new XDoc("revised.dwg");var copy=new XDoc("copy.dwg");
    var app=new XApp{ActiveDocument=copy};
    PlanDrawing.CheckRevision(original,p[0]);
    PlanDrawing.CheckRevision(revised,p[1]);
    if(n>2){
     original.ModelSpace.list[2].StartPoint[1]=1500;
     original.ModelSpace.list[2].EndPoint[1]=1500;
     bool stale=false;
     try{PlanDrawing.CheckRevision(original,p[0]);}catch(System.IO.InvalidDataException){stale=true;}
     Assert(stale,"wrong line location must not be accepted");
    }
    var drawing=new PlanDrawing(p[1]);
    drawing.DrawRevision(app,copy,copy.FullName,p[0],p[1]);
    drawing.Verify(copy,copy.FullName);
    Assert(copy.ActiveLayer.Name=="LV616-PIN","pin");
    Assert(original.ModelSpace.Count==26 && revised.ModelSpace.Count==26,"source preserved");
    Assert(copy.ModelSpace.list.Any(e=>e.Layer=="LV616-NEW"&&e.TextString==null),"green");
    Assert(copy.ModelSpace.list.Any(e=>e.Layer=="LV616-OLD"&&e.TextString==null)== (n>1),"orange");
    if(n>1){
     var x=copy.ModelSpace.list.First(e=>e.Layer=="LV616-OLD").Coordinates;
     Assert(Math.Abs(x[0]-875)<.001 && Math.Abs(x[1]-542.75)<.001,"old point translation");
    }
    var tag=copy.ModelSpace.list.First(e=>e.TextString=="D01");
    tag.TextString="D02";
    bool ok=false;
    try{drawing.Verify(copy,copy.FullName);}catch{ok=true;}
    Assert(ok,"bad copy");
    Console.WriteLine("rows="+n+" entities="+(copy.ModelSpace.Count-26));
   }
   Bad((a,b)=>a[0]=b[0]=2);
   Bad((a,b)=>a[0]=b[0]=0);
   Bad((a,b)=>a[0]=b[0]=100000);
   Bad((a,b)=>a[1]=b[1]="1층\n");
   Bad((a,b)=>a[1]=b[1]="4F+RF+");
   Bad((a,b)=>a[1]="1F");
   Bad((a,b)=>a[2]=b[2]="기둥");
   Bad((a,b)=>a[3]=b[3]="이동");
   Bad((a,b)=>a[4]="1");
   Bad((a,b)=>b[4]="not a handle");
   Bad((a,b)=>b[5]=new object[]{1});
   Bad((a,b)=>b[5]=new object[]{50000,50000});
   Bad((a,b)=>b[5]=new object[132]);
   Bad((a,b)=>a[6]=b[6]=double.NaN);
   Bad((a,b)=>a[7]=b[7]=1e9);
   Bad((a,b)=>a[8]=b[8]="x\\P5");
   Bad((a,b)=>a[8]=b[8]=new string('a',43));
   Bad((a,b)=>a[8]=b[8]="stop%");
   Console.WriteLine(pass+" checks passed");return 0;
  }
 }
}
