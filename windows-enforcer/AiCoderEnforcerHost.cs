using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace AiCoderAnalyzer.Enforcer
{
    public class AiCoderEnforcerService : ServiceBase
    {
        private Process _daemonProcess;
        private Timer _watchdogTimer;
        private readonly string _baseDir;

        public static readonly HashSet<string> CriticalProtectedProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "system",
            "idle",
            "registry",
            "smss",
            "smss.exe",
            "csrss",
            "csrss.exe",
            "wininit",
            "wininit.exe",
            "services",
            "services.exe",
            "lsass",
            "lsass.exe",
            "svchost",
            "svchost.exe",
            "winlogon",
            "winlogon.exe",
            "explorer",
            "explorer.exe",
            "dwm",
            "dwm.exe",
            "taskhostw",
            "taskhostw.exe",
            "sihost",
            "sihost.exe",
            "fontdrvhost",
            "fontdrvhost.exe",
            "ctfmon",
            "ctfmon.exe",
            "conhost",
            "conhost.exe",
            "runtimebroker",
            "runtimebroker.exe",
            "searchhost",
            "searchhost.exe",
            "startmenuexperiencehost",
            "startmenuexperiencehost.exe",
            "shellexperiencehost",
            "shellexperiencehost.exe",
            "securityhealthservice",
            "securityhealthservice.exe",
            "msmpeng",
            "msmpeng.exe",
            "audiodg",
            "audiodg.exe",
            "spoolsv",
            "spoolsv.exe",
            "dllhost",
            "dllhost.exe",
            "wmiprvse",
            "wmiprvse.exe",
            "cmd",
            "cmd.exe",
            "powershell",
            "powershell.exe",
            "pwsh",
            "pwsh.exe",
            "wt",
            "wt.exe",
            "node",
            "node.exe",
            "code",
            "code.exe",
            "antigravity",
            "antigravity.exe",
            "aicoderenforcerhost",
            "aicoderenforcerhost.exe",
            "chrome",
            "chrome.exe",
            "msedge",
            "msedge.exe"
        };

        public AiCoderEnforcerService()
        {
            ServiceName = "AiCoderEnforcerSvc";
            CanStop = true;
            CanPauseAndContinue = false;
            AutoLog = true;
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;
        }

        protected override void OnStart(string[] args)
        {
            EnsureDaemonRunning();
            _watchdogTimer = new Timer(_ => EnsureDaemonRunning(), null, 3000, 3000);
        }

        protected override void OnStop()
        {
            if (_watchdogTimer != null)
            {
                _watchdogTimer.Dispose();
                _watchdogTimer = null;
            }
            if (_daemonProcess != null && !_daemonProcess.HasExited)
            {
                try { _daemonProcess.Kill(); } catch { }
            }
        }

        public void EnsureDaemonRunning()
        {
            try
            {
                if (_daemonProcess != null && !_daemonProcess.HasExited)
                {
                    return;
                }
                string scriptPath = Path.Combine(_baseDir, "enforcer-daemon.mjs");
                if (!File.Exists(scriptPath))
                {
                    return;
                }
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "node.exe",
                    Arguments = "\"" + scriptPath + "\"",
                    WorkingDirectory = _baseDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                _daemonProcess = Process.Start(psi);
            }
            catch
            {
                // Supervised retry on next watchdog tick
            }
        }

        public static bool IsProtectedProcess(string nameOrExe)
        {
            if (string.IsNullOrWhiteSpace(nameOrExe)) return true;
            string trimmed = Path.GetFileName(nameOrExe.Trim());
            return CriticalProtectedProcesses.Contains(trimmed);
        }

        public static int ListProcessesJson()
        {
            Process[] procs = Process.GetProcesses();
            StringBuilder sb = new StringBuilder();
            sb.Append("[");
            bool first = true;
            foreach (Process p in procs)
            {
                try
                {
                    string procName = p.ProcessName + ".exe";
                    int pid = p.Id;
                    string exePath = "";
                    try
                    {
                        if (p.MainModule != null && p.MainModule.FileName != null)
                        {
                            exePath = p.MainModule.FileName;
                        }
                    }
                    catch
                    {
                        // Protected system process MainModule access denied for non-elevated user
                    }

                    if (!first) sb.Append(",");
                    first = false;
                    sb.Append("{\"pid\":");
                    sb.Append(pid);
                    sb.Append(",\"executable\":\"");
                    sb.Append(EscapeJson(procName));
                    sb.Append("\",\"path\":\"");
                    sb.Append(EscapeJson(exePath));
                    sb.Append("\",\"protected\":");
                    sb.Append(IsProtectedProcess(procName) ? "true" : "false");
                    sb.Append("}");
                }
                catch
                {
                }
                finally
                {
                    p.Dispose();
                }
            }
            sb.Append("]");
            Console.WriteLine(sb.ToString());
            return 0;
        }

        public static int EnforceCloseProcess(int pid)
        {
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    string procName = p.ProcessName + ".exe";
                    if (IsProtectedProcess(procName))
                    {
                        Console.WriteLine("{\"ok\":false,\"action\":\"refused_protected_process\",\"executable\":\"" + EscapeJson(procName) + "\"}");
                        return 2;
                    }

                    bool closedGracefully = false;
                    try
                    {
                        if (p.MainWindowHandle != IntPtr.Zero)
                        {
                            closedGracefully = p.CloseMainWindow();
                            if (closedGracefully)
                            {
                                if (p.WaitForExit(1200))
                                {
                                    Console.WriteLine("{\"ok\":true,\"action\":\"wm_close_sent\",\"pid\":" + pid + ",\"executable\":\"" + EscapeJson(procName) + "\"}");
                                    return 0;
                                }
                            }
                        }
                    }
                    catch
                    {
                    }

                    p.Kill();
                    p.WaitForExit(1500);
                    Console.WriteLine("{\"ok\":true,\"action\":\"terminated\",\"pid\":" + pid + ",\"executable\":\"" + EscapeJson(procName) + "\"}");
                    return 0;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("{\"ok\":false,\"action\":\"error\",\"message\":\"" + EscapeJson(ex.Message) + "\"}");
                return 1;
            }
        }

        private static string EscapeJson(string input)
        {
            if (string.IsNullOrEmpty(input)) return "";
            return input.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "");
        }

        public static int Main(string[] args)
        {
            if (args.Length > 0)
            {
                if (args[0] == "--list-processes")
                {
                    return ListProcessesJson();
                }
                if (args[0] == "--enforce-process" && args.Length >= 2)
                {
                    int pid;
                    if (int.TryParse(args[1], out pid))
                    {
                        return EnforceCloseProcess(pid);
                    }
                    return 1;
                }
                if (args[0] == "--check-protected" && args.Length >= 2)
                {
                    bool prot = IsProtectedProcess(args[1]);
                    Console.WriteLine("{\"executable\":\"" + EscapeJson(args[1]) + "\",\"protected\":" + (prot ? "true" : "false") + "}");
                    return 0;
                }
            }

            if (!Environment.UserInteractive)
            {
                ServiceBase.Run(new AiCoderEnforcerService());
                return 0;
            }

            Console.WriteLine("AiCoderEnforcerHost.exe ready. Use --list-processes, --enforce-process <pid>, or --check-protected <exe>.");
            return 0;
        }
    }
}

