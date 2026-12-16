// SET Memory for Windows. Built from source for the .NET Framework.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace SetMemory {
    public sealed class Folder : IDisposable {
        public string PathName { get; private set; }
        public string Root { get; private set; }
        readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        readonly UTF8Encoding utf = new UTF8Encoding(false, true);

        static string Hash(string text) {
            using (var h = SHA256.Create())
                return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant();
        }

        public Folder(string pairing, string directory) {
            string[] parts = pairing.Trim().Split(new[]{' '});
            var origin = new Uri(parts[0], UriKind.Absolute);
            if (parts.Length != 2 || !Regex.IsMatch(parts[1], "^setmem_[0-9a-f]{64}$") ||
                origin.GetLeftPart(UriPartial.Authority) != parts[0] || origin.UserInfo.Length != 0 ||
                (origin.Scheme != "https" && !(origin.IsLoopback && origin.Scheme == "http")))
                throw new ArgumentException("Invalid pairing code");
            http.BaseAddress = origin;
            http.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", parts[1]);
            http.Timeout = TimeSpan.FromSeconds(20);
            PathName = Path.GetFullPath(directory).TrimEnd('\\') + "\\";
            Root = Hash(PathName);
        }

        sealed class Entry { public string key {get;set;} public string current {get;set;} public string @base {get;set;} }
        sealed class Result { public Entry[] entries {get;set;} public string markdown {get;set;} }

        async Task<Result> Call(object command) {
            using (var data = new StringContent(json.Serialize(new {root = Root, command}), Encoding.UTF8, "application/json"))
            using (var response = await http.PostAsync("/api/memory-sync", data)) {
                if (response.StatusCode == HttpStatusCode.Forbidden) throw new UnauthorizedAccessException();
                response.EnsureSuccessStatusCode();
                return json.Deserialize<Result>(await response.Content.ReadAsStringAsync());
            }
        }

        static IEnumerable<string> Files(string folder) {
            if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0) yield break;
            foreach (var path in Directory.EnumerateFileSystemEntries(folder)) {
                var attr = File.GetAttributes(path);
                if ((attr & (FileAttributes.Hidden | FileAttributes.ReparsePoint | FileAttributes.System)) != 0 ||
                    Path.GetFileName(path).StartsWith(".") || Path.GetFileName(path) == "node_modules") continue;
                if ((attr & FileAttributes.Directory) != 0) {
                    foreach (var sub in Files(path)) yield return sub;
                } else if (Regex.IsMatch(path, @"\.(md|markdown)$", RegexOptions.IgnoreCase)) yield return path;
            }
        }

        string Read(string file) {
            var info = new FileInfo(file);
            if (info.Length > 1048576 || (info.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
            for (var d=info.Directory; d!=null; d=d.Parent) {
                if ((d.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
                if (String.Equals(d.FullName.TrimEnd('\\')+"\\",PathName,StringComparison.OrdinalIgnoreCase)) break;
            }
            return utf.GetString(File.ReadAllBytes(file));
        }

        // Only existing local file names from the scan can be written.
        public async Task<int> Sync() {
            var entries = (await Call(new { op="list" })).entries.ToDictionary(e=>e.key);
            var issues = new List<object>();
            foreach (string file in Files(PathName)) {
                var key = Hash(file.Substring(PathName.Length).Replace('\\','/'));
                Entry e;
                entries.TryGetValue(key, out e);
                entries.Remove(key);
                try {
                    var raw = Read(file);
                    var prefix = Regex.Match(raw, @"^\uFEFF?(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))?").Value;
                    var markdown = raw.Substring(prefix.Length).Replace("\r\n","\n");
                    if (String.IsNullOrWhiteSpace(markdown) || markdown.Length>200000) throw new IOException();
                    var local = Hash(markdown);
                    if (e != null && e.current == local) {
                        if (e.@base != local) await Call(new {op="ack",key,expected=local});
                    } else if (e == null || e.@base == e.current) {
                        var name = Path.GetFileNameWithoutExtension(file);
                        await Call(new {op="put",key,title=name.Substring(0,Math.Min(name.Length,160)),markdown,
                            expected=e==null ? null : e.@base});
                    } else if (local == e.@base) {
                        var expected = e.current;
                        var next = (await Call(new {op="get",key,expected})).markdown;
                        if (Hash(next)!=expected || Read(file)!=raw) throw new IOException();
                        var temp = Path.Combine(Path.GetDirectoryName(file),".set-"+Guid.NewGuid()+".tmp");
                        try {
                            var output = prefix + (raw.Contains("\r\n") ? next.Replace("\n","\r\n") : next);
                            using(var f = new FileStream(temp,FileMode.CreateNew,FileAccess.Write)) {
                                var bytes = utf.GetBytes(output);
                                f.Write(bytes,0,bytes.Length);
                            }
                            if (Read(file)!=raw) throw new IOException();
                            File.Replace(temp,file,null);
                            if (Read(file)!=output) throw new IOException();
                        } finally { if (File.Exists(temp)) File.Delete(temp); }
                        await Call(new {op="ack",key,expected});
                    } else issues.Add(new {key,reason="conflict"});
                } catch (UnauthorizedAccessException) { throw; }
                  catch { issues.Add(new {key,reason="error"}); }
            }
            foreach (string key in entries.Keys) issues.Add(new {key,reason="missing"});
            await Call(new {op="report",issues=issues.Take(5000).ToArray()});
            return issues.Count;
        }

        public void Dispose() { http.Dispose(); }
    }

    static class App {
        static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SET","Memory");
        static readonly string Startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
        static string Shortcut(string id) { return Path.Combine(Startup,"SET Memory "+id+".lnk"); }
        static string Profile(string id) { return Path.Combine(Home,id+".bin"); }

        static string Pair() {
            using(var window = new Form {Text="Connect SET Memory", ClientSize=new Size(480,252), StartPosition=FormStartPosition.CenterScreen,
                    FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,Font=SystemFonts.MessageBoxFont}) {
                var code = new TextBox { Left=20,Top=48,Width=440,UseSystemPasswordChar=true };
                var box = new CheckBox {Left=20,Top=94,Width=440,Height=40,Text="Install for my Windows account and run at sign-in"};
                var pick = new Button {Left=20,Top=150,Width=440,Height=40,Text="Choose a folder to sync",DialogResult=DialogResult.OK,Enabled=false};
                box.CheckedChanged += delegate {pick.Enabled=box.Checked;};
                window.Controls.AddRange(new Control[] {
                    new Label {Left=20,Top=16,Width=440,Text="Paste the private pairing code from SET."},code,box,pick,
                    new Label {Left=20,Top=205,Width=440,Height=40,Text="Use the SET icon in the notification area to stop or remove sync."}
                });
                if(window.ShowDialog()!=DialogResult.OK)return null;
                using(var select=new FolderBrowserDialog {Description="Choose a dedicated folder for two-way Markdown sync."}) {
                    if(select.ShowDialog()!=DialogResult.OK)return null;
                    var pairing=code.Text.Trim();
                    using(var folder=new Folder(pairing,select.SelectedPath)) {
                        var id=Guid.NewGuid().ToString("N");
                        if(MessageBox.Show("Sync all current and future Markdown files in\n"+folder.PathName+
                            "\nwith "+pairing.Split(new[]{' '})[0]+"?\nSET edits will update these files. Only pair with your own account.",
                            "Confirm two-way sync",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return null;
                        Directory.CreateDirectory(Home);
                        var exe=Path.Combine(Home,"SET-Memory-"+id+".exe");
                        File.Copy(Application.ExecutablePath,exe);
                        File.WriteAllBytes(Profile(id),ProtectedData.Protect(Encoding.UTF8.GetBytes(pairing+"\n"+folder.PathName),null,DataProtectionScope.CurrentUser));
                        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                        dynamic shortcut=shell.CreateShortcut(Shortcut(id));
                        shortcut.TargetPath=exe;
                        shortcut.Arguments=id;
                        shortcut.Save();
                        return id;
                    }
                }
            }
        }

        [STAThread]
        public static void Main(string[] args) {
            Application.EnableVisualStyles();
            try {
                var id=args.Length==0 ? Pair() : args[0];
                if(id==null || !Regex.IsMatch(id,"^[a-f0-9]{32}$"))return;
                var data=Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Profile(id)),null,DataProtectionScope.CurrentUser)).Split(new[]{'\n'});
                using(var folder=new Folder(data[0],data[1]))
                using(var tray=new NotifyIcon {Text="SET Memory",Icon=SystemIcons.Application,Visible=true})
                using(var timer=new Timer {Interval=30000}) {
                    var menu=new ContextMenuStrip();
                    menu.Items.Add(folder.PathName).Enabled=false;
                    menu.Items.Add("Exit until next sign-in",null,delegate {Application.Exit();});
                    menu.Items.Add("Remove from startup and forget connection",null,delegate {
                        File.Delete(Shortcut(id)); File.Delete(Profile(id)); Application.Exit();
                    });
                    tray.ContextMenuStrip=menu;
                    timer.Tick+=async delegate {
                        timer.Stop();
                        try {
                            var count=await Task.Run(()=>folder.Sync());
                            tray.Text=count>0 ? "SET Memory - review notes in SET" : "SET Memory - synced "+DateTime.Now.ToShortTimeString();
                        } catch (UnauthorizedAccessException) {tray.Text="SET Memory - check access in SET";}
                          catch {tray.Text="SET Memory - retrying";}
                        timer.Interval=30000;timer.Start();
                    };
                    timer.Interval=100;timer.Start();
                    Application.Run();
                }
            } catch { MessageBox.Show("Check your pairing code, folder permissions and Windows startup settings.","SET Memory"); }
        }
    }
}
