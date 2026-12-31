using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;

namespace YamlCreator
{
    /// <summary>Updates the app from its GitHub releases (tags "build-N"), the same way Grabber does.</summary>
    static class Updater
    {
        public const string Releases = "https://github.com/benpaq/yaml-creator/releases";
        const string Setup = "YamlCreatorSetup.exe";

        public static int CurrentBuild
        {
            get { string[] p = AppInfo.Version.Split('.'); int n; return p.Length >= 3 && int.TryParse(p[2], out n) ? n : 0; }
        }

        /// <summary>The newest build number, or 0 when there's no release yet. Throws on network errors.</summary>
        public static int LatestBuild(int timeout)
        {
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
            var request = (HttpWebRequest)WebRequest.Create(Releases + "/latest");
            request.Method = "HEAD";
            request.AllowAutoRedirect = false; // it redirects to .../releases/tag/build-N
            request.UserAgent = "YamlCreator/" + AppInfo.Version;
            // Right after a release GitHub's servers disagree about the newest one for a while. A new connection can reach another server.
            request.KeepAlive = false;
            request.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
            request.Timeout = timeout;
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                Match m = Regex.Match(response.Headers["Location"] ?? "", @"/tag/build-(\d+)$");
                return m.Success ? int.Parse(m.Groups[1].Value) : 0;
            }
        }

        /// <summary>Downloads the installer and starts it. The app should close right after.</summary>
        public static void Install(int build)
        {
            string target = Path.Combine(Path.GetTempPath(), "YamlCreatorSetup-build" + build + ".exe");
            using (var client = new WebClient())
            {
                client.Headers["User-Agent"] = "YamlCreator/" + AppInfo.Version;
                client.DownloadFile(Releases + "/download/build-" + build + "/" + Setup, target);
            }
            bool ok = new FileInfo(target).Length > 500000;
            if (ok) using (FileStream f = File.OpenRead(target)) ok = f.ReadByte() == 'M' && f.ReadByte() == 'Z';
            if (!ok) { File.Delete(target); throw new Exception("The update didn't download properly."); }
            Process.Start(target, "/SILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /RELAUNCH");
        }
    }
}
