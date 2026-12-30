using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace YamlCreator
{
    static class AppInfo { public const string Version = "1.0"; }

    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(args));
        }
    }

    /// <summary>
    /// A window around the same page as the website (the "site" folder next to the exe). The page asks for the few
    /// things a website can't do by posting messages; see Answer.
    /// </summary>
    class MainForm : Form
    {
        const string App = "app.yaml-creator.example", Files = "files.yaml-creator.example";  // .example never exists on the internet
        readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YamlCreator");
        readonly string settingsPath, cache;
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 };
        readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(11, 29, 33) };
        readonly string[] openFiles;
        Dictionary<string, object> settings = new Dictionary<string, object>();

        public MainForm(string[] args)
        {
            openFiles = args;
            cache = Path.Combine(home, "files");
            settingsPath = Path.Combine(home, "settings.json");
            Directory.CreateDirectory(cache);
            try { settings = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(settingsPath)) ?? settings; } catch { }
            Text = "YAML Creator";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            BackColor = Color.FromArgb(11, 29, 33);
            MinimumSize = new Size(900, 600);
            Place();
            Controls.Add(view);
            Load += delegate { Start(); };
            FormClosing += delegate { Remember(); };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { int on = 1; if (DwmSetWindowAttribute(Handle, 20, ref on, 4) != 0) DwmSetWindowAttribute(Handle, 19, ref on, 4); int bar = 0x2E2912; DwmSetWindowAttribute(Handle, 35, ref bar, 4); } catch { }
        }
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        void Place()
        {
            float scale; using (Graphics g = CreateGraphics()) scale = g.DpiX / 96f;
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            Size = new Size(Math.Min(area.Width, (int)(1380 * scale)), Math.Min(area.Height, (int)(920 * scale)));
            StartPosition = FormStartPosition.CenterScreen;
            try
            {
                var b = settings["window"] as IList;
                var r = new Rectangle(Convert.ToInt32(b[0]), Convert.ToInt32(b[1]), Convert.ToInt32(b[2]), Convert.ToInt32(b[3]));
                foreach (Screen s in Screen.AllScreens)
                    if (Rectangle.Intersect(s.WorkingArea, r).Width > 200 && Rectangle.Intersect(s.WorkingArea, r).Height > 100) { StartPosition = FormStartPosition.Manual; Bounds = r; if (Convert.ToBoolean(b[4])) WindowState = FormWindowState.Maximized; break; }
            }
            catch { }
        }
        void Remember()
        {
            Rectangle r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            settings["window"] = new object[] { r.X, r.Y, r.Width, r.Height, WindowState == FormWindowState.Maximized };
            SaveSettings();
        }
        void SaveSettings() { try { File.WriteAllText(settingsPath, json.Serialize(settings)); } catch { } }

        async void Start()
        {
            try
            {
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "web"), null);
                await view.EnsureCoreWebView2Async(environment);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show(this, "YAML Creator needs Microsoft's WebView2, which most PCs already have.\n\nOpen Microsoft's download page?", "YAML Creator", MessageBoxButtons.YesNo) == DialogResult.Yes) Open("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
                Close();
                return;
            }
            catch (Exception e) { MessageBox.Show(this, "The window couldn't start.\n\n" + e.Message, "YAML Creator"); Close(); return; }

            CoreWebView2 web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.AreDevToolsEnabled = AppInfo.Version == "1.0";
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.SetVirtualHostNameToFolderMapping(App, Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "site"), CoreWebView2HostResourceAccessKind.DenyCors);
            web.SetVirtualHostNameToFolderMapping(Files, cache, CoreWebView2HostResourceAccessKind.Allow);
            // Links open in the normal browser. This window only ever shows the app itself.
            web.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; Open(e.Uri); };
            web.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) { if (!Ours(e.Uri)) { e.Cancel = true; Open(e.Uri); } };
            web.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs e) { e.State = e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead ? CoreWebView2PermissionState.Default : CoreWebView2PermissionState.Deny; };
            web.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs e) { if (Ours(e.Source)) Receive(e.WebMessageAsJson); };
            web.NavigationCompleted += delegate { SendOpenFiles(); };
            web.Navigate("https://" + App + "/index.html");
            // The page looks for updates as soon as it opens. If it never does, it may be the page that's broken, so ask from here.
            await Task.Delay(30000);
            if (!pageLooked && !IsDisposed) await OfferUpdate();
        }
        static bool Ours(string uri) { return uri != null && uri.StartsWith("https://" + App + "/", StringComparison.OrdinalIgnoreCase); }

        static void Open(string uri)
        {
            Uri u;
            if (Uri.TryCreate(uri, UriKind.Absolute, out u) && (u.Scheme == "https" || u.Scheme == "http")) try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
        }

        bool sent;
        void SendOpenFiles()
        {
            if (sent) return;
            sent = true;
            var list = new List<object>();
            foreach (string path in openFiles)
            {
                string ext = Path.GetExtension(path).ToLowerInvariant();
                if ((ext == ".yaml" || ext == ".yml" || ext == ".apworld") && File.Exists(path)) list.Add(new Dictionary<string, object> { { "name", Path.GetFileName(path) }, { "b64", Convert.ToBase64String(File.ReadAllBytes(path)) } });
            }
            if (list.Count > 0) Post(new Dictionary<string, object> { { "event", "files" }, { "value", list } });
        }

        void Post(object message) { if (!IsDisposed && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(json.Serialize(message)); }

        async void Receive(string text)
        {
            object id = null;
            try
            {
                var message = json.Deserialize<Dictionary<string, object>>(text);
                id = message["id"];
                var args = (message.ContainsKey("args") ? message["args"] as Dictionary<string, object> : null) ?? new Dictionary<string, object>();
                object result = await Answer((string)message["cmd"], args);
                Post(new Dictionary<string, object> { { "id", id }, { "result", result } });
            }
            catch (Exception e) { if (id != null) Post(new Dictionary<string, object> { { "id", id }, { "error", e.Message } }); }
        }

        static string Str(IDictionary<string, object> d, string key) { object v; return d.TryGetValue(key, out v) ? v as string : null; }
        string SavedFolder { get { return Str(settings, "archipelago"); } }

        object Describe(string path)
        {
            return path == null ? null : new Dictionary<string, object> { { "path", path }, { "version", Folder.Version(path) } };
        }

        async Task<object> Answer(string command, Dictionary<string, object> args)
        {
            switch (command)
            {
                case "info":
                    return new Dictionary<string, object> { { "version", AppInfo.Version }, { "archipelago", Describe(Folder.Find(SavedFolder)) } };
                case "pickFolder":
                    using (var dialog = new FolderBrowserDialog { Description = "Pick your Archipelago folder. It's the one with ArchipelagoLauncher.exe in it.", ShowNewFolderButton = false })
                    {
                        if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                        if (!Folder.Valid(dialog.SelectedPath)) throw new Exception("ArchipelagoLauncher.exe isn't in that folder.");
                        settings["archipelago"] = dialog.SelectedPath;
                        SaveSettings();
                        return Describe(dialog.SelectedPath);
                    }
                case "openFolder":
                {
                    string root = Folder.Find(SavedFolder);
                    if (root != null) Process.Start(new ProcessStartInfo(Folder.Players(root)) { UseShellExecute = true });
                    return true;
                }
                case "open": Open(Str(args, "url")); return true;
                case "download":
                {
                    string url = Str(args, "url"), sha = Str(args, "sha256");
                    string path = await Task.Run(() => Folder.Download(url, sha, cache));
                    return new Dictionary<string, object> { { "url", "https://" + Files + "/" + Path.GetFileName(path) } };
                }
                case "save": return await Save(args);
                case "checkUpdate":
                    pageLooked = true;
                    return new Dictionary<string, object> { { "build", await FindUpdate() }, { "current", Updater.CurrentBuild } };
                case "installUpdate":
                    if (found <= Updater.CurrentBuild) throw new Exception("There's no update to install.");
                    await InstallUpdate();
                    return true;
                default: throw new Exception("The app is older than this page. Update it.");
            }
        }

        async Task<object> Save(Dictionary<string, object> args)
        {
            string root = Folder.Find(SavedFolder);
            if (root == null) throw new Exception("Archipelago's folder wasn't found.");
            var yamls = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (object o in (IEnumerable)args["yamls"]) { var d = (Dictionary<string, object>)o; yamls[Str(d, "name")] = Str(d, "text"); }
            var worlds = new List<Folder.Apworld>();
            foreach (object o in (IEnumerable)args["apworlds"])
            {
                var d = (Dictionary<string, object>)o;
                string b64 = Str(d, "b64");
                worlds.Add(new Folder.Apworld { File = Str(d, "file"), Url = Str(d, "url"), Sha256 = Str(d, "sha256"), Bytes = b64 == null ? null : Convert.FromBase64String(b64) });
            }
            bool clear = args.ContainsKey("clear") && Convert.ToBoolean(args["clear"]);
            Folder.Result r = await Task.Run(() => Folder.Save(root, yamls, worlds, clear, cache));
            var failed = new List<object>();
            foreach (string[] f in r.Failed) failed.Add(new Dictionary<string, object> { { "file", f[0] }, { "why", f[1] } });
            return new Dictionary<string, object> { { "installed", r.Installed }, { "moved", r.Moved }, { "backup", r.Backup }, { "failed", failed } };
        }

        bool pageLooked;  // the page is up and has asked about updates itself
        int found;        // the newest build seen, which is the only one the page can ask to install

        async Task<int> FindUpdate()
        {
            if (Updater.CurrentBuild == 0) throw new Exception("This is a test build, so it doesn't update itself.");
            try { found = await Task.Run(() => Updater.LatestBuild(15000)); }
            catch (Exception) { throw new Exception("Couldn't check for updates. Are you online?"); }
            return found;
        }

        /// <summary>Downloads and starts the installer, then closes. The installer opens the new version.</summary>
        async Task InstallUpdate()
        {
            int build = found;
            try { await Task.Run(() => Updater.Install(build)); }
            catch (WebException) { throw new Exception("The download failed. Check your internet connection."); }
            BeginInvoke((Action)Close);  // after the answer has gone back to the page
        }

        /// <summary>The plain Windows version of the pop-up, for when the page didn't open.</summary>
        async Task OfferUpdate()
        {
            try
            {
                if (await FindUpdate() <= Updater.CurrentBuild) return;
                if (MessageBox.Show(this, "Build " + found + " is out and you have build " + Updater.CurrentBuild + ".\n\nUpdate now? YAML Creator will close and open again by itself.", "An update is available", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) await InstallUpdate();
            }
            catch (Exception) { }  // no internet, most likely. It looks again next time.
        }
    }
}
