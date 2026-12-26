// PyShareSend.exe: what Explorer runs for "Share with PyShare" and "Send to > PyShare".
// Explorer starts one process per selected file, and PyShare.exe needs seconds to unpack itself each time. This one
// passes its paths to the running PyShare and exits; when PyShare is closed, it starts it once with its own paths.
// The Python side of the same hand-over is backend/handoff.py. Compiled by pyshare_installer.iss (C# 5, .NET 4).
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[assembly: AssemblyTitle("Share with PyShare")]
[assembly: AssemblyProduct("PyShare")]
[assembly: AssemblyCompany("Pratik Pattanayak")]

static class PyShareSend
{
    const string AppMutex = @"Global\PyShare_Desktop_App_Mutex";
    const string WindowTitle = "PyShare \u2014 High-Speed File Transfer Studio";

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int MessageBox(IntPtr owner, string text, string title, uint type);

    static int Main(string[] args)
    {
        string[] paths = Array.FindAll(args, a => !a.StartsWith("--") && (File.Exists(a) || Directory.Exists(a)));
        if (paths.Length == 0) return 1;

        bool first = false;
        using (var starter = new Mutex(false, @"Local\PyShareSend"))
        {
            DateTime end = DateTime.UtcNow.AddSeconds(45);
            while (DateTime.UtcNow < end)
            {
                if (AppRuns())
                {
                    if (Send(paths)) { Focus(); return 0; }
                }
                else if (Take(starter))
                {
                    // Of several processes, one starts PyShare. The others keep trying until it answers.
                    try
                    {
                        if (!AppRuns())
                        {
                            first = true;
                            Start(paths);
                            while (!AppRuns() && DateTime.UtcNow < end) Thread.Sleep(100);
                        }
                    }
                    finally { starter.ReleaseMutex(); }
                    if (first) return 0;
                }
                Thread.Sleep(150);
            }
        }
        MessageBox(IntPtr.Zero, "PyShare is not answering, so the files were not shared. Close PyShare from the icon near the clock and try again.", "PyShare", 0x30);
        return 1;
    }

    static bool Take(Mutex mutex)
    {
        try { return mutex.WaitOne(0); }
        catch (AbandonedMutexException) { return true; }
    }

    static bool AppRuns()
    {
        try
        {
            Mutex mutex;
            if (!Mutex.TryOpenExisting(AppMutex, out mutex)) return false;
            mutex.Dispose();
            return true;
        }
        catch (UnauthorizedAccessException) { return true; }   // it runs as administrator
    }

    static void Start(string[] paths)
    {
        var line = new StringBuilder("--share");
        foreach (string path in paths)
            line.Append(" \"").Append(path.EndsWith("\\") ? path + "\\" : path).Append('"');   // a final \ would escape the quote
        Process.Start(new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "PyShare.exe"), line.ToString()) { UseShellExecute = false });
    }

    static bool Send(string[] paths)
    {
        try
        {
            string data = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            string info = File.ReadAllText(Path.Combine(data, "PyShare", "instance.json"));
            string port = Regex.Match(info, "\"port\": *(\\d+)").Groups[1].Value;
            string token = Regex.Match(info, "\"token\": *\"([\\w-]+)\"").Groups[1].Value;
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/share_paths");
            request.Method = "POST";
            request.Proxy = null;
            request.Timeout = 5000;
            request.ContentType = "application/json";
            request.Headers["X-PyShare-App"] = token;
            request.ServicePoint.Expect100Continue = false;
            byte[] body = Encoding.UTF8.GetBytes("{\"paths\":[" + string.Join(",", Array.ConvertAll(paths, Quote)) + "]}");
            using (Stream stream = request.GetRequestStream()) stream.Write(body, 0, body.Length);
            using (var response = (HttpWebResponse)request.GetResponse()) return response.StatusCode == HttpStatusCode.OK;
        }
        catch (Exception) { return false; }   // still starting: the file or the server isn't there yet
    }

    static string Quote(string text)
    {
        var json = new StringBuilder("\"");
        foreach (char c in Path.GetFullPath(text))
        {
            if (c < ' ' || c == '"' || c == '\\' || c > '~') json.Append("\\u").Append(((int)c).ToString("x4"));
            else json.Append(c);
        }
        return json.Append('"').ToString();
    }

    static void Focus()
    {
        IntPtr window = FindWindow(null, WindowTitle);
        if (window == IntPtr.Zero) return;
        ShowWindow(window, 9);   // SW_RESTORE, also out of the tray
        SetForegroundWindow(window);
    }
}
