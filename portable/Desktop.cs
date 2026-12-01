using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Desktop : Form {
    private readonly string root;
    private readonly Label status;
    private readonly WebView2 view;
    private Process server;
    private bool closing;

    internal Desktop(string root) {
        this.root = root;
        Text = "Pulso";
        BackColor = Color.FromArgb(16, 18, 20);
        ClientSize = new Size(1080, 750);
        MinimumSize = new Size(640, 480);
        StartPosition = FormStartPosition.CenterScreen;
        view = new WebView2 { Dock = DockStyle.Fill, Visible = false, DefaultBackgroundColor = BackColor };
        status = new Label { Text = "Abriendo la sala de juego…", ForeColor = Color.White,
            Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
        Controls.Add(view);
        Controls.Add(status);
        Shown += async delegate { await OpenGame(); };
    }

    private async Task OpenGame() {
        try {
            CoreWebView2Environment.GetAvailableBrowserVersionString();
            var info = Pulso.ServerInfo(root, "--escritorio");
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            server = Process.Start(info);
            var errors = server.StandardError.ReadToEndAsync();
            var ready = server.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(ready, Task.Delay(60000)) != ready)
                throw new Exception("El motor local tardó demasiado en iniciar.");
            string line = await ready;
            if (closing) return;
            int port;
            if (line == null || !line.StartsWith("PULSO ") || !int.TryParse(line.Substring(6), out port)
                    || port < 1 || port > 65535)
                throw new Exception("No se pudo iniciar el motor local. " + (server.HasExited ? await errors : ""));
            var origin = new Uri("http://127.0.0.1:" + port);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "Perfil"));
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            var core = view.CoreWebView2;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.NewWindowRequested += (s, e) => { e.Handled = true; };
            core.NavigationStarting += (s, e) => {
                Uri target;
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) ||
                    target.GetLeftPart(UriPartial.Authority) != origin.GetLeftPart(UriPartial.Authority))
                    e.Cancel = true;
            };
            core.NavigationCompleted += (s, e) => {
                if (e.IsSuccess) { status.Hide(); view.Show(); view.Focus(); }
                else status.Text = "No se pudo cargar la sala. Cierra Pulso y vuelve a abrirlo.";
            };
            server.EnableRaisingEvents = true;
            server.Exited += (s, e) => {
                if (!closing && IsHandleCreated) BeginInvoke((Action)delegate {
                    if (!closing) { view.Hide(); status.Text = "El motor local se ha detenido. Vuelve a abrir Pulso."; status.Show(); }
                });
            };
            core.Navigate(origin.AbsoluteUri);
        } catch (WebView2RuntimeNotFoundException) {
            if (!closing) status.Text = "Instala Microsoft Edge WebView2 Runtime (Evergreen) y vuelve a abrir Pulso.";
        } catch (Exception e) {
            if (!closing) status.Text = "No se pudo abrir Pulso. " + e.Message;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e) {
        closing = true;
        // The server watches this process handle and finishes pending writes on exit.
        if (server != null) {
            server.Dispose();
        }
        base.OnFormClosing(e);
    }
}
