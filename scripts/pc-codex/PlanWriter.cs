using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace LvLab
{
    // The open source is never activated, saved, or passed to a mutating method.
    // No browser-supplied path, script, file bytes or CAD command is accepted.
    internal static partial class PlanWriter
    {
        static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        static object Error(string code) { return new {kind="error",code}; }

        static string Digest(string path)
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Length < 64 || info.Length > 256L*1024*1024 ||
                (info.Attributes & FileAttributes.ReparsePoint) != 0) return null;
            using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var hash = SHA256.Create())
            {
                if (f.ReadByte() != 65 || f.ReadByte() != 67 || f.ReadByte() != 49 || f.ReadByte() != 48)
                    return null;
                f.Position = 0;
                return BitConverter.ToString(hash.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
            }
        }

        internal static string Fingerprint(object document)
        {
            try
            {
                dynamic d = document;
                string path = d.FullName;
                if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) ||
                    !String.Equals(Path.GetFileName(path),(string)d.Name,StringComparison.OrdinalIgnoreCase) ||
                    !path.EndsWith(".dwg",StringComparison.OrdinalIgnoreCase) ||
                    Convert.ToInt32(d.GetVariable("INSUNITS"),Inv) != 4) return null;
                // ZYXCAD can report the active viewport's DBMOD for a different,
                // saved background drawing. Always query the actual document.
                if (!(bool)d.Saved) return null;
                return Digest(path);
            }
            catch { return null; } // Older, unsaved or unavailable files remain readable.
        }

        static string Folder()
        {
            string root = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root)) throw new IOException();
            foreach (string part in new[]{"Documents","Codex","LV-LAB-DWG"})
            {
                root = Path.Combine(root,part);
                if ((Directory.CreateDirectory(root).Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException();
            }
            return root;
        }

        static object Find(object documents, string source)
        {
            dynamic docs = documents;
            object result = null;
            int count = docs.Count;
            if (count > 1000) return null;
            for (int i=0; i<count; i++)
            {
                dynamic doc=docs.Item(i);
                if ((string)doc.Name != source) continue;
                if (result != null) return null;
                result=doc;
            }
            return result;
        }

        internal static bool Owns(object drawing, string path)
        {
            try
            {
                dynamic doc=drawing;
                return String.Equals(Path.GetFullPath((string)doc.FullName),path,StringComparison.OrdinalIgnoreCase);
            }
            catch {return false;}
        }

        static object Open(object app, string path)
        {
            dynamic cad=app;
            dynamic doc=cad.Documents.Open(path,false);
            if (!Owns((object)doc,path) || (bool)doc.ReadOnly) throw new IOException();
            return doc;
        }

        sealed class Copy
        {
            internal string Pathname, Final;
            internal PlanDrawing Drawing;
        }

        internal static object Write(string source, object[] plans)
        {
            PlanInput[] batch;
            try {batch=PlanInput.Parse(plans);}
            catch {return Error("invalid");}
            dynamic cad;
            try {cad=Marshal.GetActiveObject("ZYXCAD.Application");}
            catch {return Error("offline");}
            string stage="source",dir=null;
            int published=0;
            try
            {
                object app=cad;
                object original=Find((object)cad.Documents,source);
                if (original==null) return Error("missing");
                if (Fingerprint(original)!=batch[0].Stamp) return Error("stale");
                dynamic basis=original;
                string from=basis.FullName;
                int entities=basis.ModelSpace.Count;
                if (Convert.ToInt32(cad.ActiveDocument.GetVariable("CMDACTIVE"),Inv)!=0) return Error("busy");
                stage="folder";
                string root=Folder();
                string id=DateTime.Now.ToString("yyyyMMdd_HHmmss",Inv)+"_"+Guid.NewGuid().ToString("N").Substring(0,8);
                dir=Path.Combine(root,".building-"+Guid.NewGuid().ToString("N"));
                if ((Directory.CreateDirectory(dir).Attributes & FileAttributes.ReparsePoint)!=0) throw new IOException();
                var copies=new List<Copy>();
                foreach (PlanInput p in batch)
                {
                    string prefix=p.Link!=null?"LV-LAB_Link_":p.Changes!=null?"LV-LAB_Changes_":p.Sheets!=null?"LV-LAB_Revision_":p.Audit!=null?"LV-LAB_Evidence_":p.Bearing!=null?"LV-LAB_Support_":p.Study!=null?"LV-LAB_Volume_":
                        p.Services!=null?"LV-LAB_Coord_":"LV-LAB_Plan_";
                    string file=prefix+id+"_"+p.Plan+".dwg";
                    string path=Path.Combine(dir,file),final=Path.Combine(root,file);
                    if (File.Exists(final)) throw new IOException();
                    stage="copy";
                    using (var input=new FileStream(from,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
                    using (var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                        input.CopyTo(output);
                    if (Digest(path)!=p.Stamp || Fingerprint(original)!=p.Stamp) return Error("stale");
                    stage="open-copy";
                    dynamic copy=Open(app,path);
                    var drawing=new PlanDrawing(p,entities);
                    bool saved=false;
                    try
                    {
                        stage="draw";
                        drawing.Draw(app,(object)copy,path);
                        stage="save-copy";
                        if (!Owns((object)copy,path)) throw new IOException();
                        copy.Save();
                        saved=true;
                    }
                    finally
                    {
                        if (Owns((object)copy,path)) copy.Close(false);
                    }
                    stage="verify";
                    string revised=Digest(path);
                    if (!saved || revised==null || revised==p.Stamp) throw new IOException();
                    copies.Add(new Copy {Pathname=path, Final=final, Drawing=drawing});
                }
                if (Fingerprint(original)!=batch[0].Stamp) return Error("stale");
                var files=new List<object>();
                foreach (Copy c in copies)
                {
                    stage="publish";
                    File.Move(c.Pathname,c.Final); // no overwrite, even on a late collision
                    published++;
                    stage="verify";
                    object result=Open(app,c.Final);
                    c.Drawing.Verify(result,c.Final);
                    files.Add(new {plan=c.Drawing.Input.Plan,name=Path.GetFileName(c.Final),verified=true});
                }
                if (Fingerprint(original)!=batch[0].Stamp) return Error("partial");
                foreach (Copy c in copies)
                {
                    // Only ZYXCAD backup files for this job's disposable working copies.
                    try {File.Delete(Path.ChangeExtension(c.Pathname,".bak"));} catch (IOException) {}
                }
                try {Directory.Delete(dir,false);} catch (IOException) {}
                return new {kind="dwg",files=files.ToArray()};
            }
            catch (Exception e)
            {
                // Keep diagnostic details local, never send CAD paths or messages to the page.
                if (dir!=null) try
                {
                    using (var writer=new StreamWriter(new FileStream(Path.Combine(dir,"failure.txt"),
                        FileMode.CreateNew,FileAccess.Write,FileShare.Read)))
                        writer.WriteLine(stage+" "+e.GetBaseException().HResult.ToString("X8",Inv)+" "+e);
                } catch {}
                return Error(stage=="verify"?"verify":published>0?"partial":"write");
            }
        }
    }
}
