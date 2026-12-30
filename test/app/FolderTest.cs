using System;using System.Collections.Generic;using System.IO;using System.Text;using YamlCreator;
static class T{
 static int bad;static void Ok(string n,bool v){Console.WriteLine((v?"ok   ":"FAIL ")+n);if(!v)bad++;}
 static bool Throws(Action a){try{a();return false;}catch(Exception){return true;}}
 static int Main(){
  string root=Path.Combine(Path.GetTempPath(),"ap-"+Guid.NewGuid().ToString("N")),cache=root+"-cache";Directory.CreateDirectory(root);Directory.CreateDirectory(cache);
  Ok("an ordinary folder isn't Archipelago",!Folder.Valid(root));
  File.WriteAllText(Path.Combine(root,"ArchipelagoLauncher.exe"),"x");Ok("the right folder is",Folder.Valid(root)&&Folder.Find(root)==root);
  File.WriteAllText(Path.Combine(root,"Utils.py"),"x\n__version__ = \"0.6.8\"\n");Ok("version",Folder.Version(root)=="0.6.8");
  string players=Path.Combine(root,"Players"),worlds=Path.Combine(root,"custom_worlds");Directory.CreateDirectory(players);
  File.WriteAllText(Path.Combine(players,"Old.yaml"),"old");File.WriteAllText(Path.Combine(players,"Ben.yaml"),"ben v1");File.WriteAllText(Path.Combine(players,"notes.txt"),"keep");
  byte[] zip={(byte)'P',(byte)'K',3,4,9};byte[] zip2={(byte)'P',(byte)'K',3,4,8};
  Func<string,byte[],Folder.Apworld> W=(f,data)=>new Folder.Apworld{File=f,Bytes=data};
  var y=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase){{"Ben.yaml","ben v2 é"},{"Zach.yaml","z"}};
  var r=Folder.Save(root,y,new[]{W("ats.apworld",zip)},false,cache);
  Ok("writes new files",File.ReadAllText(Path.Combine(players,"Ben.yaml"))=="ben v2 é"&&r.Installed==1&&File.Exists(Path.Combine(worlds,"ats.apworld")));
  Ok("no byte order mark",File.ReadAllBytes(Path.Combine(players,"Zach.yaml")).Length==1);
  string b=Path.Combine(root,"YAML Creator backups");string[] kept=Directory.GetFiles(b,"Ben.yaml",SearchOption.AllDirectories);
  Ok("keeps what it replaced",r.Moved==1&&kept.Length==1&&File.ReadAllText(kept[0])=="ben v1");
  Ok("leaves other files alone",File.Exists(Path.Combine(players,"Old.yaml")));
  r=Folder.Save(root,y,new[]{W("ats.apworld",zip)},false,cache);Ok("saving the same again moves nothing",r.Moved==0);
  r=Folder.Save(root,y,new[]{W("ats.apworld",zip2)},true,cache);
  Ok("clearing moves the other YAMLs, and only those",r.Moved==2&&!File.Exists(Path.Combine(players,"Old.yaml"))&&File.Exists(Path.Combine(players,"notes.txt"))&&Directory.GetFiles(b,"Old.yaml",SearchOption.AllDirectories).Length==1);
  foreach(string n in new[]{"../evil.yaml","..\\evil.yaml","C:evil.yaml","evil.exe","con.yaml","a/b.yaml",""}){string m=n;Ok("refuses the name \""+n+"\"",Throws(()=>Folder.Save(root,new Dictionary<string,string>{{m,"x"}},new Folder.Apworld[0],false,cache)));}
  Ok("refuses a bad .apworld name",Throws(()=>Folder.Save(root,y,new[]{W("..\\x.apworld",zip)},false,cache)));
  r=Folder.Save(root,y,new[]{W("bad.apworld",Encoding.ASCII.GetBytes("<html>"))},false,cache);Ok("a file that isn't an .apworld is reported, not installed",r.Failed.Count==1&&!File.Exists(Path.Combine(worlds,"bad.apworld")));
  Ok("only downloads from known places",Folder.AllowedUrl("https://github.com/a/b.apworld")&&!Folder.AllowedUrl("http://github.com/a")&&!Folder.AllowedUrl("https://github.com.evil.example/a")&&!Folder.AllowedUrl("https://github.com@evil.example/a")&&!Folder.AllowedUrl("file:///c:/x"));
  File.WriteAllText(Path.Combine(root,"host.yaml"),"generator:\n  player_files_path: \"Mine\"\n");Ok("follows host.yaml",Folder.Players(root)==Path.Combine(root,"Mine"));
  string h=Folder.Hash(zip);File.WriteAllBytes(Path.Combine(cache,h+".apworld"),zip2);Ok("a damaged cached file isn't trusted",Throws(()=>Folder.Download("https://evil.example/x",h,cache)));
  File.WriteAllBytes(Path.Combine(cache,h+".apworld"),zip);Ok("a good cached file is used",Folder.Download("https://evil.example/x",h,cache).EndsWith(h+".apworld"));
  Directory.Delete(root,true);Directory.Delete(cache,true);Console.WriteLine(bad==0?"ALL OK":bad+" FAILED");return bad;}}
