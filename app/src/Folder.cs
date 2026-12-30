using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace YamlCreator
{
    /// <summary>Finds Archipelago and puts files into it. Anything it would replace is moved to a backup folder first.</summary>
    static class Folder
    {
        const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\{918BA46A-FAB8-460C-9DFF-AE691E1C865B}_is1";
        const long MaxFile = 80L * 1024 * 1024;
        static readonly string[] Hosts = { "github.com", "gitlab.com", "codeberg.org" };

        public static bool Valid(string path)
        {
            try
            {
                return !string.IsNullOrEmpty(path) && Directory.Exists(path) &&
                    (File.Exists(Path.Combine(path, "ArchipelagoLauncher.exe")) || File.Exists(Path.Combine(path, "ArchipelagoGenerate.exe"))
                     || File.Exists(Path.Combine(path, "Launcher.py")));
            }
            catch { return false; }
        }

        public static string Find(string saved)
        {
            if (Valid(saved)) return saved;
            foreach (string root in new[] { Installed("InstallLocation"), Common("Archipelago"), Local("Archipelago") })
                if (Valid(root)) return root.TrimEnd('\\', '/');
            return null;
        }
        static string Common(string name) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), name); }
        static string Local(string name) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", name); }

        static string Installed(string value)
        {
            foreach (RegistryHive hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
                foreach (RegistryView view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
                    try
                    {
                        using (RegistryKey root = RegistryKey.OpenBaseKey(hive, view))
                        using (RegistryKey key = root.OpenSubKey(UninstallKey))
                        {
                            string found = key == null ? null : key.GetValue(value) as string;
                            if (!string.IsNullOrEmpty(found)) return found;
                        }
                    }
                    catch { }
            return null;
        }

        /// <summary>The installed Archipelago's version, or null when it can't be told for sure.</summary>
        public static string Version(string path)
        {
            string source = Path.Combine(path, "Utils.py");
            try
            {
                if (File.Exists(source))
                {
                    Match m = Regex.Match(File.ReadAllText(source), "__version__\\s*=\\s*\"(\\d+\\.\\d+\\.\\d+)\"");
                    if (m.Success) return m.Groups[1].Value;
                }
            }
            catch { }
            string where = Installed("InstallLocation"), version = Installed("DisplayVersion");
            if (where != null && version != null && string.Equals(where.TrimEnd('\\'), path.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                Match m = Regex.Match(version, @"^\d+\.\d+\.\d+");
                if (m.Success) return m.Value;
            }
            return null;
        }

        /// <summary>The folder Archipelago generates from. It can be moved in host.yaml.</summary>
        public static string Players(string root)
        {
            try
            {
                string host = Path.Combine(root, "host.yaml");
                if (File.Exists(host))
                {
                    Match m = Regex.Match(File.ReadAllText(host), "(?m)^\\s+player_files_path:\\s*[\"']?([^\"'\\r\\n#]+)");
                    if (m.Success)
                    {
                        string path = m.Groups[1].Value.Trim();
                        if (path.Length > 0) return Path.IsPathRooted(path) ? path : Path.Combine(root, path);
                    }
                }
            }
            catch { }
            return Path.Combine(root, "Players");
        }

        public class Apworld { public string File; public string Url; public string Sha256; public byte[] Bytes; }
        public class Result
        {
            public int Installed, Moved;
            public string Backup;
            public List<string[]> Failed = new List<string[]>();
        }

        static readonly Regex Reserved = new Regex(@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", RegexOptions.IgnoreCase);
        static string Plain(string name, string pattern)
        {
            if (name == null || name.Length > 160 || name != Path.GetFileName(name) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0
                || name.IndexOfAny(new[] { '/', '\\', ':' }) >= 0 || Reserved.IsMatch(name) || !Regex.IsMatch(name, pattern, RegexOptions.IgnoreCase))
                throw new Exception("“" + name + "” isn't a file name this app will write.");
            return name;
        }

        public static Result Save(string root, IDictionary<string, string> yamls, IList<Apworld> apworlds, bool clear, string cache)
        {
            if (!Valid(root)) throw new Exception("That Archipelago folder isn't there any more.");
            foreach (string name in yamls.Keys) Plain(name, @"\.yaml$");
            foreach (Apworld a in apworlds) Plain(a.File, @"^[\w .+-]+\.apworld$");
            string players = Players(root), worlds = Path.Combine(root, "custom_worlds");
            string backup = Path.Combine(root, "YAML Creator backups", DateTime.Now.ToString("yyyy-MM-dd HH.mm.ss"));
            var result = new Result { Backup = "YAML Creator backups" };
            Directory.CreateDirectory(players);

            if (clear)
                foreach (string old in Directory.GetFiles(players))
                {
                    string ext = Path.GetExtension(old).ToLowerInvariant();
                    if ((ext == ".yaml" || ext == ".yml") && !yamls.ContainsKey(Path.GetFileName(old))) { Retire(old, Path.Combine(backup, "Players")); result.Moved++; }
                }
            foreach (KeyValuePair<string, string> y in yamls)
                if (Put(Path.Combine(players, y.Key), new UTF8Encoding(false).GetBytes(y.Value), Path.Combine(backup, "Players"))) result.Moved++;

            foreach (Apworld a in apworlds)
                try
                {
                    byte[] bytes = a.Bytes ?? File.ReadAllBytes(Download(a.Url, a.Sha256, cache));
                    if (bytes.Length < 4 || bytes[0] != 'P' || bytes[1] != 'K') throw new Exception("It isn't an .apworld file.");
                    Directory.CreateDirectory(worlds);
                    if (Put(Path.Combine(worlds, a.File), bytes, Path.Combine(backup, "custom_worlds"))) result.Moved++;
                    result.Installed++;
                }
                catch (Exception e) { result.Failed.Add(new[] { a.File, e.Message }); }
            return result;
        }

        /// <summary>Writes a file. True when a different file was there and had to be moved to the backup folder.</summary>
        static bool Put(string path, byte[] bytes, string backup)
        {
            bool moved = false;
            if (File.Exists(path))
            {
                if (Same(File.ReadAllBytes(path), bytes)) return false;
                Retire(path, backup);
                moved = true;
            }
            string draft = path + ".tmp";
            File.WriteAllBytes(draft, bytes);
            File.Move(draft, path);
            return moved;
        }
        static void Retire(string path, string backup)
        {
            Directory.CreateDirectory(backup);
            string target = Path.Combine(backup, Path.GetFileName(path));
            for (int n = 2; File.Exists(target); n++) target = Path.Combine(backup, Path.GetFileNameWithoutExtension(path) + " " + n + Path.GetExtension(path));
            File.Move(path, target);
        }
        static bool Same(byte[] a, byte[] b)
        {
            if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }

        public static string Hash(byte[] bytes)
        {
            using (SHA256 sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }

        public static bool AllowedUrl(string url)
        {
            Uri uri;
            return Uri.TryCreate(url, UriKind.Absolute, out uri) && uri.Scheme == "https" && uri.IsDefaultPort && Array.IndexOf(Hosts, uri.Host.ToLowerInvariant()) >= 0;
        }

        /// <summary>Downloads a release file into the cache and checks it against its checksum. Returns its path.</summary>
        public static string Download(string url, string sha256, string cache)
        {
            if (sha256 == null || !Regex.IsMatch(sha256, "^[0-9a-f]{64}$")) throw new Exception("This file has no checksum.");
            string path = Path.Combine(cache, sha256 + ".apworld");
            if (File.Exists(path) && Hash(File.ReadAllBytes(path)) == sha256) return path;
            if (!AllowedUrl(url)) throw new Exception("This app only downloads .apworlds from GitHub, GitLab and Codeberg.");
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; // TLS 1.2
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = "YamlCreator";
            request.Timeout = 30000;
            request.ReadWriteTimeout = 30000;
            using (var memory = new MemoryStream())
            {
                using (WebResponse response = request.GetResponse())
                using (Stream stream = response.GetResponseStream())
                {
                    var buffer = new byte[65536];
                    int n;
                    while ((n = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        memory.Write(buffer, 0, n);
                        if (memory.Length > MaxFile) throw new Exception("The file is too large.");
                    }
                }
                byte[] bytes = memory.ToArray();
                if (Hash(bytes) != sha256) throw new Exception("The download doesn't match its checksum, so it wasn't used.");
                Directory.CreateDirectory(cache);
                string draft = path + "." + Guid.NewGuid().ToString("N");
                File.WriteAllBytes(draft, bytes);
                if (File.Exists(path)) File.Delete(path);
                File.Move(draft, path);
            }
            return path;
        }
    }
}
