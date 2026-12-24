// Magarr.exe: what the Start menu, desktop and startup shortcuts run.
// PowerShell is a console program, so Windows 11 shows a terminal for a moment even when a shortcut
// asks for a hidden window. This is a windowless program that starts the same script without one.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("Magarr")]
[assembly: AssemblyProduct("Magarr")]
[assembly: AssemblyVersion("0.1.0.0")]

static class Launcher
{
    static string Quote(string value) { return "\"" + value.Replace("\"", "") + "\""; }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            string folder = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string root = Path.GetFullPath(Path.Combine(folder, "..", ".."));
            string scripts = Path.Combine(root, "scripts") + Path.DirectorySeparatorChar;
            string script = args.Length == 0 ? Path.Combine(scripts, "Open-Magarr.ps1") : args.Length >= 2 && args[0] == "-File" ? Path.GetFullPath(args[1]) : null;
            if (script == null || !script.StartsWith(scripts, StringComparison.OrdinalIgnoreCase) || !script.EndsWith(".ps1", StringComparison.OrdinalIgnoreCase) || !File.Exists(script))
                throw new InvalidOperationException("This Magarr shortcut does not belong to the installation in " + root + ". Run Magarr Setup again.");
            StringBuilder line = new StringBuilder("-NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File " + Quote(script));
            if (args.Length == 0) line.Append(" -AlsoTray");
            for (int index = 2; index < args.Length; index++) line.Append(' ').Append(args[index].StartsWith("-") && args[index].IndexOf(' ') < 0 ? args[index] : Quote(args[index]));
            ProcessStartInfo start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"), line.ToString());
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.WorkingDirectory = root;
            using (Process.Start(start)) { }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Magarr", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
