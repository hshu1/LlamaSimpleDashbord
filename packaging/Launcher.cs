using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

sealed class Dashboard : Form {
    const int DefaultPort = 5175;
    readonly int port;
    const long MaxLogBytes = 5 * 1024 * 1024;
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly Label status = new Label(), hint = new Label();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly Button open = new Button(), toggle = new Button(), restart = new Button();
    readonly ToolStripMenuItem trayToggle = new ToolStripMenuItem("停止服务");
    readonly System.Windows.Forms.Timer stopTimer = new System.Windows.Forms.Timer();
    Process child;
    HttpWebRequest activeDownload;
    readonly object downloadLock = new object();
    bool ready, exiting, restarting, stopping, preparing, first;
    readonly object logLock = new object();
    string LogPath { get { return Path.Combine(root, @"logs\winllamacppdeck.log"); } }
    string Url { get { return "http://127.0.0.1:" + port + "/"; } }

    static readonly Color BgPrimary = Color.FromArgb(3, 105, 161);
    static readonly Color BgStart = Color.FromArgb(4, 120, 87);
    static readonly Color BgStop = Color.FromArgb(153, 27, 27);
    static readonly Color BgSlate = Color.FromArgb(51, 65, 85);

    [STAThread]
    static void Main() {
        try {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;
        } catch (Exception) { }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new Dashboard()) Application.Run(window);
    }

    void Caption(Label label, string text, int y, float size, Color color) {
        label.SetBounds(28, y, 504, 34);
        label.Text = text;
        label.Font = new Font("Microsoft YaHei UI", size);
        label.ForeColor = color;
        Controls.Add(label);
    }
    void ActionButton(Button button, string text, int x, Color bg, EventHandler click) {
        button.SetBounds(x, 202, 116, 42);
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderSize = 0;
        button.BackColor = bg;
        button.Text = text;
        button.Cursor = Cursors.Hand;
        button.Click += click;
        Controls.Add(button);
    }
    Dashboard() {
        int requestedPort;
        port = int.TryParse(Environment.GetEnvironmentVariable("LLAMA_DESKTOP_PORT"), out requestedPort)
            && requestedPort > 0 && requestedPort <= 65535 ? requestedPort : DefaultPort;
        Text = "winLlamaCppDeck";
        Icon = SystemIcons.Application;
        Font = new Font("Microsoft YaHei UI", 10);
        BackColor = Color.FromArgb(15, 23, 42);
        ForeColor = Color.White;
        ClientSize = new Size(560, 310);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        Caption(new Label(), "LLAMA.CPP    /    LOCAL DASHBOARD", 24, 10, Color.SkyBlue);
        Caption(new Label(), "本地模型控制台", 52, 17, Color.White);
        Caption(status, "", 112, 12, Color.Aquamarine);
        Caption(hint, Url, 148, 10, Color.LightSteelBlue);
        ActionButton(open, "打开控制台", 28, BgPrimary, delegate { Browse(); });
        ActionButton(toggle, "停止服务", 157, BgSlate, delegate { ToggleService(); });
        ActionButton(restart, "重启服务", 286, BgSlate, delegate { RestartService(); });
        ActionButton(new Button(), "查看日志", 415, BgSlate, delegate { OpenLog(); });
        Caption(new Label(), "关闭此窗口会最小化到托盘继续运行；右键托盘图标可完全退出。", 262, 9, Color.LightSteelBlue);
        var menu = new ContextMenuStrip();
        menu.Items.Add("显示启动器", null, delegate { Reveal(); });
        menu.Items.Add("打开控制台", null, delegate { Browse(); });
        menu.Items.Add("默认模型目录", null, delegate { Launch(Path.Combine(root, "models")); });
        menu.Items.Add("查看日志", null, delegate { OpenLog(); });
        trayToggle.Click += delegate { ToggleService(); };
        menu.Items.Add(trayToggle);
        menu.Items.Add("重启服务", null, delegate { RestartService(); });
        menu.Items.Add("退出程序", null, delegate { RequestExit(); });
        tray.Icon = Icon;
        tray.Text = Text;
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += delegate { Reveal(); };
        tray.Visible = true;
        stopTimer.Interval = 15000;
        stopTimer.Tick += delegate {
            stopTimer.Stop();
            try {
                if (child != null && !child.HasExited) {
                    Log("停止服务超时，强制结束子进程");
                    child.Kill();
                }
            } catch (Exception) { }
        };
        Shown += delegate { StartServer(); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if ((!exiting || child != null || preparing) && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
        };
        FormClosed += delegate { stopTimer.Stop(); stopTimer.Dispose(); tray.Dispose(); menu.Dispose(); };
    }
    bool OnUi(Action action) {
        if (IsDisposed || Disposing || !IsHandleCreated) return false;
        try { BeginInvoke(action); return true; }
        catch (ObjectDisposedException) { return false; }
        catch (InvalidOperationException) { return false; }
    }
    void Reveal() { Show(); WindowState = FormWindowState.Normal; Activate(); }
    void Launch(string target) {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch (Exception e) { Reveal(); hint.Text = e.Message; }
    }
    void OpenLog() {
        if (!File.Exists(LogPath)) { Reveal(); hint.Text = "暂无运行日志。"; return; }
        Launch(LogPath);
    }
    void Browse() { if (ready) Launch(Url); else Reveal(); }
    void Log(string line) {
        if (line == null) return;
        lock (logLock) {
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(LogPath));
                var info = new FileInfo(LogPath);
                if (info.Exists && info.Length > MaxLogBytes) {
                    string backup = LogPath + ".1";
                    if (File.Exists(backup)) File.Delete(backup);
                    File.Move(LogPath, backup);
                }
                File.AppendAllText(LogPath, DateTime.Now.ToString("s") + "  " + line + Environment.NewLine);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
    void SetRunningUi() {
        ready = true;
        open.Enabled = true;
        toggle.Enabled = true;
        toggle.Text = "停止服务";
        toggle.BackColor = BgStop;
        trayToggle.Enabled = true;
        trayToggle.Text = "停止服务";
        restart.Enabled = true;
        status.Text = "●  服务运行中";
        status.ForeColor = Color.Aquamarine;
        hint.Text = Url;
    }
    void SetStoppedUi(string message, Color statusColor) {
        ready = false;
        open.Enabled = false;
        toggle.Enabled = true;
        toggle.Text = "启动服务";
        toggle.BackColor = BgStart;
        trayToggle.Enabled = true;
        trayToggle.Text = "启动服务";
        restart.Enabled = false;
        status.Text = "●  服务已停止";
        status.ForeColor = statusColor;
        hint.Text = message;
    }
    void SetBusyUi(string statusText) {
        ready = false;
        open.Enabled = false;
        toggle.Enabled = false;
        toggle.BackColor = BgSlate;
        trayToggle.Enabled = false;
        restart.Enabled = false;
        status.Text = statusText;
        status.ForeColor = Color.Gold;
    }
    void ToggleService() {
        if (exiting || restarting || stopping || preparing) return;
        if (child == null) StartServer();
        else StopChild(false, false);
    }
    void RestartService() {
        if (exiting || restarting || stopping || preparing) return;
        if (child == null) StartServer();
        else StopChild(true, false);
    }
    void RequestExit() {
        if (exiting) return;
        if (preparing) {
            exiting = true;
            AbortDownload();
            return;
        }
        if (child == null) { exiting = true; Close(); return; }
        StopChild(false, true);
    }
    void AbortDownload() {
        lock (downloadLock) {
            try { if (activeDownload != null) activeDownload.Abort(); }
            catch (Exception) { }
        }
    }
    static bool IsCompatibleNode(string nodePath) {
        if (string.IsNullOrEmpty(nodePath) || !File.Exists(nodePath)) return false;
        try {
            var psi = new ProcessStartInfo(nodePath, "-e \"require('node:sqlite'); if (process.arch !== 'x64') process.exit(1);\"") {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using (var p = Process.Start(psi)) {
                if (p == null) return false;
                if (!p.WaitForExit(5000)) {
                    try { p.Kill(); } catch (Exception) { }
                    return false;
                }
                return p.ExitCode == 0;
            }
        } catch (Exception) {
            return false;
        }
    }
    string FindCompatibleNode() {
        string localNode = Path.Combine(root, @"runtime\node.exe");
        if (IsCompatibleNode(localNode)) return localNode;

        if (Environment.GetEnvironmentVariable("LLAMA_SKIP_SYSTEM_NODE") == "1") return null;

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var candidates = new List<string>();
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string rawDir in pathEnv.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) {
            string dir = rawDir.Trim().Trim('"');
            if (dir.Length == 0) continue;
            try {
                string candidate = Path.Combine(dir, "node.exe");
                if (seen.Add(candidate) && File.Exists(candidate)) candidates.Add(candidate);
            } catch (Exception) { }
        }
        string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        if (!string.IsNullOrEmpty(programFiles)) {
            string defaultNode = Path.Combine(programFiles, @"nodejs\node.exe");
            if (seen.Add(defaultNode) && File.Exists(defaultNode)) candidates.Add(defaultNode);
        }

        foreach (string candidate in candidates) {
            if (IsCompatibleNode(candidate)) return candidate;
        }
        return null;
    }
    static string FormatMB(long bytes) {
        return (bytes / (1024.0 * 1024.0)).ToString("0.0") + " MB";
    }
    string FetchText(string url, int timeoutMs) {
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.UserAgent = "winLlamaCppDeck-Launcher/2.0";
        req.AllowAutoRedirect = false;
        req.Timeout = timeoutMs;
        req.ReadWriteTimeout = timeoutMs;
        lock (downloadLock) activeDownload = req;
        try {
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) {
                return reader.ReadToEnd();
            }
        } finally {
            lock (downloadLock) { if (activeDownload == req) activeDownload = null; }
        }
    }
    void DownloadFileWithProgress(string url, string destPath, string mirrorName, string fileName) {
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.UserAgent = "winLlamaCppDeck-Launcher/2.0";
        req.Timeout = 30000;
        req.ReadWriteTimeout = 30000;
        lock (downloadLock) activeDownload = req;
        try {
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var stream = resp.GetResponseStream())
            using (var output = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None)) {
                long total = resp.ContentLength;
                long received = 0;
                byte[] buffer = new byte[65536];
                long lastTick = 0;
                int read;
                while ((read = stream.Read(buffer, 0, buffer.Length)) > 0) {
                    if (exiting || stopping) throw new OperationCanceledException("下载已取消");
                    output.Write(buffer, 0, read);
                    received += read;
                    long now = Environment.TickCount;
                    if (lastTick == 0 || now - lastTick >= 200 || (total > 0 && received >= total)) {
                        lastTick = now;
                        string progressText = total > 0
                            ? string.Format("正在从 {0} 下载 {1} ({2} / {3}, {4}%)", mirrorName, fileName, FormatMB(received), FormatMB(total), (int)(received * 100 / total))
                            : string.Format("正在从 {0} 下载 {1} ({2})", mirrorName, fileName, FormatMB(received));
                        OnUi(delegate { hint.Text = progressText; });
                    }
                }
            }
        } finally {
            lock (downloadLock) { if (activeDownload == req) activeDownload = null; }
        }
    }
    static string ComputeSha256(string filePath) {
        using (var sha = SHA256.Create())
        using (var fs = File.OpenRead(filePath)) {
            byte[] hash = sha.ComputeHash(fs);
            var sb = new StringBuilder(hash.Length * 2);
            foreach (byte b in hash) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }
    }
    string EnsureNodeRuntime() {
        string existing = FindCompatibleNode();
        if (existing != null) {
            Log("检测到可用 Node.js: " + existing);
            return existing;
        }
        if (Environment.GetEnvironmentVariable("LLAMA_NODE_OFFLINE") == "1")
            throw new IOException("离线模式下未找到可用的 Node.js 运行时。");

        string runtimeDir = Path.Combine(root, "runtime");
        Directory.CreateDirectory(runtimeDir);
        string targetExe = Path.Combine(runtimeDir, "node.exe");
        string tempZip = Path.Combine(runtimeDir, "node-runtime.zip.part");
        string tempExe = Path.Combine(runtimeDir, "node.exe.part");

        var mirrors = new List<string[]>();
        string customMirror = Environment.GetEnvironmentVariable("LLAMA_NODE_MIRROR");
        if (!string.IsNullOrEmpty(customMirror)) {
            mirrors.Add(new[] { "自定义镜像", customMirror.TrimEnd('/') });
        }
        mirrors.Add(new[] { "国内镜像 (npmmirror)", "https://npmmirror.com/mirrors/node" });
        mirrors.Add(new[] { "Node.js 官方源", "https://nodejs.org/dist" });

        OnUi(delegate { hint.Text = "正在从 nodejs.org 获取 Node.js 24 官方校验清单..."; });
        string expectedHash, zipName;
        try {
            string shasums = FetchText("https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt", 15000);
            var match = Regex.Match(shasums, @"^([0-9a-fA-F]{64})\s+(node-v24\.\d+\.\d+-win-x64\.zip)\r?$", RegexOptions.Multiline);
            if (!match.Success) throw new IOException("未能解析 Node.js v24 win-x64 下载清单");

            expectedHash = match.Groups[1].Value.ToLowerInvariant();
            zipName = match.Groups[2].Value;
        } catch (WebException ex) {
            if (exiting || stopping) throw new OperationCanceledException("下载已取消");
            throw new IOException("无法获取 Node.js 官方校验清单，请检查网络或手动安装 Node.js 24 (x64)", ex);
        }

        Exception lastError = null;
        foreach (string[] mirror in mirrors) {
            if (exiting || stopping) throw new OperationCanceledException("下载已取消");
            string mirrorName = mirror[0];
            string mirrorBase = mirror[1];
            try {
                OnUi(delegate {
                    status.Text = "●  正在准备 Node.js 运行时";
                    hint.Text = "未检测到 Node.js 24 (x64)，正在从 " + mirrorName + " 下载安装包...";
                });
                Log("尝试从 " + mirrorName + " (" + mirrorBase + ") 下载 Node.js 运行时...");

                string downloadUrl = mirrorBase + "/latest-v24.x/" + zipName;

                if (File.Exists(tempZip)) File.Delete(tempZip);
                if (File.Exists(tempExe)) File.Delete(tempExe);

                DownloadFileWithProgress(downloadUrl, tempZip, mirrorName, zipName);

                OnUi(delegate { hint.Text = "正在校验并解压 Node.js 运行时..."; });
                string actualHash = ComputeSha256(tempZip);
                if (!string.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase)) {
                    throw new IOException("Node.js 安装包 SHA-256 校验失败");
                }

                bool extracted = false;
                using (var archive = ZipFile.OpenRead(tempZip)) {
                    foreach (var entry in archive.Entries) {
                        if (entry.FullName.EndsWith("/node.exe", StringComparison.OrdinalIgnoreCase)) {
                            entry.ExtractToFile(tempExe, true);
                            extracted = true;
                            break;
                        }
                    }
                }
                if (!extracted || !IsCompatibleNode(tempExe)) {
                    throw new IOException("解压后的 node.exe 校验未通过");
                }

                if (File.Exists(targetExe)) File.Delete(targetExe);
                File.Move(tempExe, targetExe);
                try { File.Delete(tempZip); } catch (Exception) { }
                Log("已自动下载并安装 Node.js 运行时: " + targetExe);
                return targetExe;
            } catch (OperationCanceledException) {
                try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch (Exception) { }
                try { if (File.Exists(tempExe)) File.Delete(tempExe); } catch (Exception) { }
                throw;
            } catch (Exception ex) {
                lastError = ex;
                Log("从 " + mirrorName + " 下载 Node.js 失败: " + ex.Message);
                try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch (Exception) { }
                try { if (File.Exists(tempExe)) File.Delete(tempExe); } catch (Exception) { }
            }
        }
        throw new IOException("自动下载 Node.js 失败，请检查网络或手动安装 Node.js 24 (x64): " + (lastError != null ? lastError.Message : "未知错误"));
    }
    void StartServer() {
        restarting = stopping = false;
        preparing = true;
        SetBusyUi("●  正在检测运行环境");
        hint.Text = "正在检查 Node.js 24 (x64) 运行时...";
        try {
            foreach (string dir in new [] {"config", "logs", "models", "llamacpp_cuda"})
                Directory.CreateDirectory(Path.Combine(root, dir));
            first = !File.Exists(Path.Combine(root, @"config\winllamacppdeck.db"));
            if (!File.Exists(Path.Combine(root, @"app\dist\index.html"))) {
                preparing = false;
                throw new IOException("请完整解压发布包，缺少前端文件。");
            }
        } catch (Exception e) {
            preparing = false;
            Log(e.Message);
            Fail(e.Message);
            return;
        }

        ThreadPool.QueueUserWorkItem(delegate {
            try {
                string nodeExe = EnsureNodeRuntime();
                OnUi(delegate {
                    preparing = false;
                    if (exiting) { Close(); return; }
                    if (stopping) {
                        stopping = false;
                        SetStoppedUi("点击“启动服务”可重新启动控制台。", Color.LightSteelBlue);
                        return;
                    }
                    LaunchNodeProcess(nodeExe);
                });
            } catch (OperationCanceledException) {
                OnUi(delegate {
                    preparing = false;
                    if (exiting) Close();
                    else {
                        stopping = false;
                        SetStoppedUi("已取消下载，点击“启动服务”可重试。", Color.LightSteelBlue);
                    }
                });
            } catch (Exception e) {
                Log(e.Message);
                OnUi(delegate {
                    preparing = false;
                    if (exiting) Close();
                    else Fail(e.Message);
                });
            }
        });
    }
    void LaunchNodeProcess(string nodeExe) {
        SetBusyUi("●  正在启动本地服务");
        hint.Text = Url;
        try {
            var info = new ProcessStartInfo(nodeExe, "server/index.js") {
                WorkingDirectory = Path.Combine(root, "app"), UseShellExecute = false,
                CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["NODE_ENV"] = "production";
            info.EnvironmentVariables["PORT"] = port.ToString();
            info.EnvironmentVariables["LLAMA_DESKTOP"] = "1";
            info.EnvironmentVariables["LLAMA_RESTART_INSTANCE"] = "1";
            info.EnvironmentVariables["LLAMA_OPEN_BROWSER"] = "0";
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            var p = new Process { StartInfo = info, EnableRaisingEvents = true };
            p.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                Log(e.Data);
                if (e.Data == "WINLLAMACPPDECK_READY") OnUi(delegate {
                    if (child != p || exiting || restarting || stopping || p.HasExited) return;
                    SetRunningUi();
                    if (Environment.GetEnvironmentVariable("LLAMA_OPEN_BROWSER") != "0")
                        Launch(Url + (first ? "#setup" : ""));
                });
            };
            p.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { Log(e.Data); };
            p.Exited += delegate {
                if (!OnUi(delegate {
                    stopTimer.Stop();
                    p.WaitForExit();
                    bool stoppedCleanly = p.ExitCode == 0;
                    p.Dispose();
                    if (child == p) child = null;
                    if (exiting) Close();
                    else if (restarting) StartServer();
                    else if (stopping) { stopping = false; SetStoppedUi("点击“启动服务”可重新启动控制台。", Color.LightSteelBlue); }
                    else if (stoppedCleanly) { exiting = true; Close(); }
                    else Fail("请检查 " + port + " 端口和运行日志。");
                })) {
                    try { p.Dispose(); } catch (Exception) { }
                }
            };
            p.Start();
            child = p;
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
        } catch (Exception e) { Log(e.Message); Fail(e.Message); }
    }
    void Fail(string message) {
        stopping = restarting = preparing = false;
        SetStoppedUi(message, Color.LightCoral);
        Reveal();
    }
    void StopChild(bool again, bool quitAfter) {
        if (exiting || restarting || stopping) return;
        if (child == null) {
            if (quitAfter) { exiting = true; Close(); }
            else if (again) StartServer();
            return;
        }
        restarting = again;
        exiting = quitAfter;
        stopping = !again && !quitAfter;
        SetBusyUi("●  正在停止服务");
        stopTimer.Stop();
        stopTimer.Start();
        try { child.StandardInput.Close(); }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
    }
}
