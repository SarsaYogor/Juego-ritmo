using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Pulso {
    internal static ProcessStartInfo ServerInfo(string root, string flags) {
        return new ProcessStartInfo {
            FileName = Path.Combine(root, @"runtime\python.exe"),
            Arguments = "-I -B app/portable.py " + flags,
            WorkingDirectory = root,
            CreateNoWindow = true,
            UseShellExecute = false
        };
    }

    [STAThread]
    private static int Main(string[] args) {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        try {
            if (args.Length == 1 && args[0] == "--sin-navegador") {
                using (var server = Process.Start(ServerInfo(root, args[0]))) {
                    server.WaitForExit();
                    return server.ExitCode;
                }
            }
            string key;
            using (var sha = SHA256.Create())
                key = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(root.ToUpperInvariant())));
            bool first;
            using (var mutex = new Mutex(true, @"Local\Pulso-" + key, out first)) {
                if (!first) return 0;
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new Desktop(root));
                return 0;
            }
        } catch (Exception error) {
            MessageBox.Show(error.Message, "Pulso", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        return 1;
    }
}
