// Folia 启动器：以调试模式启动 Folia（真实 profile），全程无命令行窗口。
// 用 concurrently 起三条命令（等价 npm run dev:electron），但给 electron 加固定 CDP 端口 9223，
// 让 AI 可以随时通过 http://127.0.0.1:9223 连接并控制这个调试程序。
// 清掉 ELECTRON_RUN_AS_NODE（否则 Electron 以纯 Node 模式启动、窗口起不来），
// 把 WorkBuddy 自带的 node 目录加进 PATH。输出写入 launcher/launcher.log，失败弹窗提示。
// 等后续需求都定下来，再改成打包产物（electron-builder）而无需此启动器。
using System.Diagnostics;
using System.Text;
using System.Windows.Forms;

const string nodeRoot = @"C:\Users\zheng\.workbuddy\binaries\node\versions";
const string projectDir = @"F:\Program\Folia";
const string logFile = @"F:\Program\Folia\launcher\launcher.log";
const string cdpPort = "9223";

static void ShowError(string message)
{
    MessageBox.Show(message, "Folia 启动器", MessageBoxButtons.OK, MessageBoxIcon.Error);
}

/*
 * WorkBuddy 升级会换掉 node 的版本目录（22.22.2-6 → 22.23.4-6），写死路径下次就启动不了。
 * 依次试：versions\current 里写的版本 → versions 下版本号最大的那个 → PATH 里的 node。
 */
static string? ResolveNodeDir(string root)
{
    string? HasNode(string? dir) =>
        !string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "node.exe")) ? dir : null;

    try
    {
        var pointer = Path.Combine(root, "current");
        if (File.Exists(pointer))
        {
            var named = HasNode(Path.Combine(root, File.ReadAllText(pointer).Trim()));
            if (named is not null) return named;
        }
    }
    catch
    {
        // current 只是个提示文件，读不到就往下走
    }

    try
    {
        var newest = Directory.GetDirectories(root)
            .Select(dir => (dir, version: Version.TryParse(Path.GetFileName(dir).Split('-')[0], out var parsed) ? parsed : new Version(0, 0)))
            .Where(entry => HasNode(entry.dir) is not null)
            .OrderByDescending(entry => entry.version)
            .Select(entry => entry.dir)
            .FirstOrDefault();
        if (newest is not null) return newest;
    }
    catch
    {
        // 目录不存在（换了机器）时落到 PATH
    }

    foreach (var entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
    {
        var dir = entry.Trim().Trim('"').TrimEnd('\\');
        if (dir.Length > 0 && File.Exists(Path.Combine(dir, "node.exe"))) return dir;
    }
    return null;
}

var nodeDir = ResolveNodeDir(nodeRoot);
if (nodeDir is null)
{
    ShowError($"找不到 node：{nodeRoot} 下没有可用的版本，PATH 里也没有。\n\n请确认 WorkBuddy 的 node 是否装好。");
    return 1;
}
var nodeExe = Path.Combine(nodeDir, "node.exe");

// dev:electron 脚本用 cross-env 设 ELECTRON_DEV=true；这里等价设置
Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", null);
Environment.SetEnvironmentVariable("ELECTRON_DEV", "true");
Environment.SetEnvironmentVariable("FOLIA_WINDOWTOLAYER_PATH", "build/windowtolayer");
Environment.SetEnvironmentVariable("FOLIA_WALLPAPER_HELPER_PATH", "build/folia-wallpaper-helper.exe");
var binDir = projectDir + @"\node_modules\.bin";
var path = Environment.GetEnvironmentVariable("PATH") ?? "";
if (!path.Split(';').Any(p => string.Equals(p.TrimEnd('\\'), nodeDir, StringComparison.OrdinalIgnoreCase)))
    path = nodeDir + ";" + path;
if (!path.Split(';').Any(p => string.Equals(p.TrimEnd('\\'), binDir, StringComparison.OrdinalIgnoreCase)))
    path = binDir + ";" + path;
Environment.SetEnvironmentVariable("PATH", path);

// 三条命令，等价于 dev:electron（.bin 已在 PATH，直接用命令名），electron 带固定 CDP 端口
var concArgs = "-k " +
    "\"vite\" " +
    "\"node dev/sources/build.mjs --watch\" " +
    $"\"wait-on tcp:3000 && electron . --remote-debugging-port={cdpPort}\"";

var psi = new ProcessStartInfo
{
    FileName = nodeExe,
    Arguments = "node_modules/concurrently/dist/bin/index.js " + concArgs,
    WorkingDirectory = projectDir,
    UseShellExecute = false,
    CreateNoWindow = true,
    WindowStyle = ProcessWindowStyle.Hidden,
    RedirectStandardOutput = true,
    RedirectStandardError = true,
    StandardOutputEncoding = Encoding.UTF8,
    StandardErrorEncoding = Encoding.UTF8,
};

try
{
    using var writer = new StreamWriter(new FileStream(logFile, FileMode.Create, FileAccess.Write, FileShare.ReadWrite), Encoding.UTF8) { AutoFlush = true };
    await writer.WriteLineAsync($"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] 启动 Folia（调试模式，真实 profile，CDP 端口 {cdpPort}）");

    using var proc = Process.Start(psi);
    if (proc is null) { ShowError("启动 Folia 失败：进程未能创建。"); return 1; }

    // 过滤掉含凭据的日志行（Netease API 会打印完整 cookie），避免敏感信息落盘
    static async Task LogFiltered(StreamReader reader, StreamWriter writer, string prefix)
    {
        using (reader)
        {
            string? line;
            while ((line = await reader.ReadLineAsync()) is not null)
            {
                if (line.Contains("cookie=", StringComparison.OrdinalIgnoreCase) ||
                    line.Contains("MUSIC_U=", StringComparison.OrdinalIgnoreCase) ||
                    line.Contains("MUSIC_R_U=", StringComparison.OrdinalIgnoreCase))
                {
                    await writer.WriteLineAsync(prefix + "[凭据已省略]");
                    continue;
                }
                await writer.WriteLineAsync(prefix + line);
            }
        }
    }
    var outTask = Task.Run(() => LogFiltered(proc.StandardOutput, writer, ""));
    var errTask = Task.Run(() => LogFiltered(proc.StandardError, writer, "[stderr] "));
    await Task.WhenAll(outTask, errTask);
    await proc.WaitForExitAsync();
    var code = proc.ExitCode;
    await writer.WriteLineAsync($"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] Folia 已退出，代码 {code}");
    return code;
}
catch (Exception ex)
{
    ShowError("启动 Folia 失败：" + ex.Message);
    return 1;
}
