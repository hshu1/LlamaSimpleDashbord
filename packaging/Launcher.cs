using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

sealed class Dashboard : Form {
    const string Url = "http://127.0.0.1:5175/";
    const long MaxLogBytes = 5 * 1024 * 1024;
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly Label status = new Label(), hint = new Label();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly Button open = new Button(), toggle = new Button(), restart = new Button();
    readonly ToolStripMenuItem trayToggle = new ToolStripMenuItem("停止服务");
    readonly System.Windows.Forms.Timer stopTimer = new System.Windows.Forms.Timer();
    Process child;
    bool ready, exiting, restarting, stopping, first;
    readonly object logLock = new object();
    string LogPath { get { return Path.Combine(root, @"logs\dashboard.log"); } }

    static readonly Color BgPrimary = Color.FromArgb(3, 105, 161);
    static readonly Color BgStart = Color.FromArgb(4, 120, 87);
    static readonly Color BgStop = Color.FromArgb(153, 27, 27);
    static readonly Color BgSlate = Color.FromArgb(51, 65, 85);

    [STAThread]
    static void Main() {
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
        Text = "LlamaSimpleDashboard";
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
            if ((!exiting || child != null) && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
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
        if (exiting || restarting || stopping) return;
        if (child == null) StartServer();
        else StopChild(false, false);
    }
    void RestartService() {
        if (exiting || restarting || stopping) return;
        if (child == null) StartServer();
        else StopChild(true, false);
    }
    void RequestExit() {
        if (exiting) return;
        if (child == null) { exiting = true; Close(); return; }
        StopChild(false, true);
    }
    void StartServer() {
        restarting = stopping = false;
        SetBusyUi("●  正在启动本地服务");
        hint.Text = Url;
        try {
            foreach (string dir in new [] {"config", "logs", "models", "llamacpp_cuda"})
                Directory.CreateDirectory(Path.Combine(root, dir));
            first = !File.Exists(Path.Combine(root, @"config\lamma.db"));
            if (!File.Exists(Path.Combine(root, @"app\dist\index.html"))) throw new IOException("请完整解压发布包，缺少前端文件。");
            var info = new ProcessStartInfo(Path.Combine(root, @"runtime\node.exe"), "server/index.js") {
                WorkingDirectory = Path.Combine(root, "app"), UseShellExecute = false,
                CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["NODE_ENV"] = "production";
            info.EnvironmentVariables["PORT"] = "5175";
            info.EnvironmentVariables["LLAMA_DESKTOP"] = "1";
            info.EnvironmentVariables["LLAMA_RESTART_INSTANCE"] = "1";
            info.EnvironmentVariables["LLAMA_OPEN_BROWSER"] = "0";
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            var p = new Process { StartInfo = info, EnableRaisingEvents = true };
            p.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                Log(e.Data);
                if (e.Data == "DASHBOARD_READY") OnUi(delegate {
                    if (child != p || exiting || restarting || stopping || p.HasExited) return;
                    SetRunningUi();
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
                    else Fail("请检查 5175 端口和运行日志。");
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
        stopping = restarting = false;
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
