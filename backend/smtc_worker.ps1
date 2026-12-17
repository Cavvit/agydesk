$ErrorActionPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$tRas = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$tRasCt = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
$asStreamMethod = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStream', [type[]]@($tRas))

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class WinTitleHelper {
    private delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(int dwProcessId);

    public static List<string> VisibleTitles() {
        var list = new List<string>();
        EnumWindows((hwnd, lp) => {
            if (!IsWindowVisible(hwnd)) return true;
            int len = GetWindowTextLength(hwnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hwnd, sb, sb.Capacity);
            string t = sb.ToString().Trim();
            if (t.Length > 0) list.Add(t);
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static string ExpectedProcName(string appId, string platform) {
        string a = (appId ?? "").ToLowerInvariant();
        if (a.Contains("spotify") || platform == "spotify") return "spotify";
        if (a.Contains("vlc") || platform == "vlc") return "vlc";
        if (a.Contains("applemusic") || platform == "apple") return "applemusic";
        if (a.Contains("msedge") || a.Contains("edge")) return "msedge";
        if (a.Contains("chrome") || a.Contains("cinhimbnkkaeohfgghhklpknlkffjgod")) return "chrome";
        if (a.Contains("firefox")) return "firefox";
        if (a.Contains("brave")) return "brave";
        if (a.Contains("opera")) return "opera";
        if (a.Contains("vivaldi")) return "vivaldi";
        int bang = a.IndexOf('!');
        string basePart = bang > 0 ? a.Substring(0, bang) : a;
        int slash = Math.Max(basePart.LastIndexOf('\\'), basePart.LastIndexOf('/'));
        if (slash >= 0) basePart = basePart.Substring(slash + 1);
        if (basePart.EndsWith(".exe")) basePart = basePart.Substring(0, basePart.Length - 4);
        return basePart;
    }

    private static void FocusHwnd(IntPtr hwnd) {
        AllowSetForegroundWindow(-1);
        if (IsIconic(hwnd)) ShowWindow(hwnd, 9);
        else ShowWindow(hwnd, 5);
        IntPtr fg = GetForegroundWindow();
        uint dummy;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
        uint tgtThread = GetWindowThreadProcessId(hwnd, out dummy);
        uint curThread = GetCurrentThreadId();
        bool attFg = (fgThread != 0 && fgThread != curThread) && AttachThreadInput(curThread, fgThread, true);
        bool attTgt = (tgtThread != 0 && tgtThread != curThread && tgtThread != fgThread) && AttachThreadInput(curThread, tgtThread, true);
        try {
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SwitchToThisWindow(hwnd, true);
        } finally {
            if (attTgt) AttachThreadInput(curThread, tgtThread, false);
            if (attFg) AttachThreadInput(curThread, fgThread, false);
        }
    }

    public static bool FindAndFocus(string appId, string title, string platform) {
        string expProc = ExpectedProcName(appId, platform);
        string tLow = (title ?? "").Trim().ToLowerInvariant();
        string pLow = (platform ?? "").Trim().ToLowerInvariant();
        IntPtr bestHwnd = IntPtr.Zero;
        int bestScore = 0;

        EnumWindows((hwnd, lp) => {
            if (!IsWindowVisible(hwnd)) return true;
            int len = GetWindowTextLength(hwnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hwnd, sb, sb.Capacity);
            string wt = sb.ToString().Trim();
            if (wt.Length == 0) return true;
            string wLow = wt.ToLowerInvariant();

            uint pid = 0;
            GetWindowThreadProcessId(hwnd, out pid);
            string procName = "";
            try {
                if (pid != 0) procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
            } catch {}

            if (procName == "agydesk" || procName == "msedgewebview2" || procName == "powershell" || procName == "pwsh") return true;

            int score = 0;
            bool procMatch = expProc.Length >= 2 && (procName == expProc || procName.Contains(expProc));
            if (procMatch) score += 40;
            if (tLow.Length >= 3 && wLow.Contains(tLow)) score += 100;
            if (pLow == "ytmusic" && wLow.Contains("youtube music")) score += 80;
            else if (pLow == "youtube" && wLow.Contains("youtube")) score += 80;
            else if (pLow == "spotify" && (wLow.Contains("spotify") || procName == "spotify")) score += 80;
            else if (pLow == "soundcloud" && wLow.Contains("soundcloud")) score += 80;

            if (score > bestScore) {
                bestScore = score;
                bestHwnd = hwnd;
            }
            return true;
        }, IntPtr.Zero);

        if (bestScore >= 40 && bestHwnd != IntPtr.Zero) {
            FocusHwnd(bestHwnd);
            return true;
        }
        return false;
    }
}

[StructLayout(LayoutKind.Sequential)]
internal struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Sequential)]
internal struct PROPVARIANT {
    public ushort vt;
    public ushort wReserved1;
    public ushort wReserved2;
    public ushort wReserved3;
    public IntPtr p;
    public IntPtr p2;
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
internal class MMDeviceEnumeratorComObject {}

[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
internal class PolicyConfigClientComObject {}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out uint pcDevices);
    [PreserveSig] int Item(uint nDevice, out IMMDevice ppDevice);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    [PreserveSig] int OpenPropertyStore(uint stgmAccess, out IPropertyStore ppProperties);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    [PreserveSig] int GetState(out uint pdwState);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IPropertyStore {
    [PreserveSig] int GetCount(out uint cProps);
    [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
    [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
}

[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IPolicyConfig {
    [PreserveSig] int GetMixFormat(string a, IntPtr b);
    [PreserveSig] int GetDeviceFormat(string a, int b, IntPtr c);
    [PreserveSig] int ResetDeviceFormat(string a);
    [PreserveSig] int SetDeviceFormat(string a, IntPtr b, IntPtr c);
    [PreserveSig] int GetProcessingPeriod(string a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetProcessingPeriod(string a, IntPtr b);
    [PreserveSig] int GetShareMode(string a, IntPtr b);
    [PreserveSig] int SetShareMode(string a, IntPtr b);
    [PreserveSig] int GetPropertyValue(string a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetPropertyValue(string a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int role);
}

[Guid("ab3d4648-e242-459f-b02f-541c70306324"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
internal interface IAudioPolicyConfigFactory21H2 {
    int M01(); int M02(); int M03(); int M04(); int M05();
    int M06(); int M07(); int M08(); int M09(); int M10();
    int M11(); int M12(); int M13(); int M14(); int M15();
    int M16(); int M17(); int M18(); int M19();
    [PreserveSig] int SetPersistedDefaultAudioEndpoint(uint processId, int flow, int role, IntPtr deviceId);
    [PreserveSig] int GetPersistedDefaultAudioEndpoint(uint processId, int flow, int role, [MarshalAs(UnmanagedType.HString)] out string deviceId);
    [PreserveSig] int ClearAllPersistedApplicationDefaultEndpoints();
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int GetChannelCount(out uint pnChannelCount);
    [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
    [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}

public static class AudioVolHelper {
    private static readonly Guid IID_IAudioEndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");

    private static IAudioEndpointVolume GetEndpoint(string deviceId, out IMMDeviceEnumerator enumerator, out IMMDevice device) {
        enumerator = null;
        device = null;
        enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
        int hr = 0;
        if (!string.IsNullOrEmpty(deviceId)) {
            hr = enumerator.GetDevice(deviceId, out device);
        } else {
            hr = enumerator.GetDefaultAudioEndpoint(0, 1, out device);
            if (hr != 0 || device == null) {
                hr = enumerator.GetDefaultAudioEndpoint(0, 0, out device);
            }
        }
        if (hr != 0 || device == null) return null;
        Guid iid = IID_IAudioEndpointVolume;
        object obj;
        hr = device.Activate(ref iid, 23u, IntPtr.Zero, out obj);
        if (hr != 0 || obj == null) return null;
        return obj as IAudioEndpointVolume;
    }

    private static void ReleaseAll(object a, object b, object c) {
        try { if (a != null) Marshal.ReleaseComObject(a); } catch {}
        try { if (b != null) Marshal.ReleaseComObject(b); } catch {}
        try { if (c != null) Marshal.ReleaseComObject(c); } catch {}
    }

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    public static string[] ListOutputs() {
        IMMDeviceEnumerator en = null;
        IMMDeviceCollection col = null;
        IMMDevice defDev = null;
        try {
            en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            string defId = "";
            if (en.GetDefaultAudioEndpoint(0, 0, out defDev) == 0 && defDev != null) {
                defDev.GetId(out defId);
            }
            if (AudioMirrorHelper.IsActive && AudioMirrorHelper.IsParallel && !string.IsNullOrEmpty(AudioMirrorHelper.SourceId)) {
                defId = AudioMirrorHelper.SourceId;
            }
            if (en.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) return new string[0];
            uint count = 0;
            col.GetCount(out count);
            var list = new System.Collections.Generic.List<string>();
            PROPERTYKEY pkey = new PROPERTYKEY { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
            for (uint i = 0; i < count; i++) {
                IMMDevice d = null;
                IPropertyStore ps = null;
                try {
                    if (col.Item(i, out d) != 0 || d == null) continue;
                    string id = "";
                    d.GetId(out id);
                    string name = id;
                    if (d.OpenPropertyStore(0, out ps) == 0 && ps != null) {
                        PROPVARIANT pv;
                        if (ps.GetValue(ref pkey, out pv) == 0) {
                            if (pv.vt == 31 && pv.p != IntPtr.Zero) name = Marshal.PtrToStringUni(pv.p) ?? id;
                            PropVariantClear(ref pv);
                        }
                    }
                    if (name.IndexOf("VB-Audio Virtual Cable", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                    int pct = -1;
                    int mut = 0;
                    IAudioEndpointVolume ep = null;
                    try {
                        Guid iid = IID_IAudioEndpointVolume;
                        object obj;
                        if (d.Activate(ref iid, 23u, IntPtr.Zero, out obj) == 0 && obj != null) {
                            ep = obj as IAudioEndpointVolume;
                            if (ep != null) {
                                float sc = 0f;
                                bool mu = false;
                                if (ep.GetMasterVolumeLevelScalar(out sc) == 0) {
                                    pct = Math.Max(0, Math.Min(100, (int)Math.Round(sc * 100.0)));
                                }
                                ep.GetMute(out mu);
                                mut = mu ? 1 : 0;
                            }
                        }
                    } catch {} finally {
                        ReleaseAll(ep, null, null);
                    }
                    list.Add(id + "|" + name.Replace("|", " ") + "|" + (id == defId ? "1" : "0") + "|" + pct + "|" + mut);
                } finally {
                    ReleaseAll(ps, d, null);
                }
            }
            return list.ToArray();
        } catch {
            return new string[0];
        } finally {
            ReleaseAll(defDev, col, en);
        }
    }

    [DllImport("combase.dll", PreserveSig = true)]
    private static extern int WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string sourceString, int length, out IntPtr hstring);
    [DllImport("combase.dll", PreserveSig = true)]
    private static extern int WindowsDeleteString(IntPtr hstring);
    [DllImport("combase.dll", PreserveSig = true)]
    private static extern int RoGetActivationFactory(IntPtr activatableClassId, ref Guid iid, [MarshalAs(UnmanagedType.IInspectable)] out object factory);

    private const string MMDEVAPI_PREFIX = @"\\?\SWD#MMDEVAPI#";
    private const string RENDER_SUFFIX = "#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    private static readonly Guid IID_APC21H2 = new Guid("ab3d4648-e242-459f-b02f-541c70306324");

    private static IAudioPolicyConfigFactory21H2 GetPolicyFactory() {
        IntPtr hCls = IntPtr.Zero;
        try {
            const string cls = "Windows.Media.Internal.AudioPolicyConfig";
            if (WindowsCreateString(cls, cls.Length, out hCls) != 0) return null;
            Guid iid = IID_APC21H2;
            object obj;
            if (RoGetActivationFactory(hCls, ref iid, out obj) != 0 || obj == null) return null;
            return obj as IAudioPolicyConfigFactory21H2;
        } catch {
            return null;
        } finally {
            if (hCls != IntPtr.Zero) WindowsDeleteString(hCls);
        }
    }

    private static string UnpackSwdId(string raw) {
        if (string.IsNullOrEmpty(raw)) return "";
        string s = raw;
        if (s.StartsWith(MMDEVAPI_PREFIX, StringComparison.OrdinalIgnoreCase)) s = s.Substring(MMDEVAPI_PREFIX.Length);
        if (s.EndsWith(RENDER_SUFFIX, StringComparison.OrdinalIgnoreCase)) s = s.Substring(0, s.Length - RENDER_SUFFIX.Length);
        return s;
    }

    public static bool SetAppOutput(string appId, string platform, string deviceId) {
        string procName = WinTitleHelper.ExpectedProcName(appId, platform);
        if (string.IsNullOrWhiteSpace(procName)) return false;
        var fac = GetPolicyFactory();
        if (fac == null) return false;
        IntPtr hDev = IntPtr.Zero;
        try {
            if (!string.IsNullOrWhiteSpace(deviceId)) {
                string swd = MMDEVAPI_PREFIX + deviceId.Trim() + RENDER_SUFFIX;
                if (WindowsCreateString(swd, swd.Length, out hDev) != 0) return false;
            }
            var procs = Process.GetProcessesByName(procName);
            bool anyOk = false;
            foreach (var p in procs) {
                try {
                    uint pid = (uint)p.Id;
                    int r1 = fac.SetPersistedDefaultAudioEndpoint(pid, 0, 1, hDev);
                    int r0 = fac.SetPersistedDefaultAudioEndpoint(pid, 0, 0, hDev);
                    if (r1 == 0 || r0 == 0) anyOk = true;
                } catch {} finally {
                    try { p.Dispose(); } catch {}
                }
            }
            return anyOk;
        } catch {
            return false;
        } finally {
            if (hDev != IntPtr.Zero) WindowsDeleteString(hDev);
            ReleaseAll(fac, null, null);
        }
    }

    public static bool ClearAllAppOutputs() {
        var fac = GetPolicyFactory();
        if (fac == null) return false;
        try {
            return fac.ClearAllPersistedApplicationDefaultEndpoints() == 0;
        } catch {
            return false;
        } finally {
            ReleaseAll(fac, null, null);
        }
    }

    public static string GetAppOutput(string appId, string platform) {
        string procName = WinTitleHelper.ExpectedProcName(appId, platform);
        if (string.IsNullOrWhiteSpace(procName)) return "";
        var fac = GetPolicyFactory();
        if (fac == null) return "";
        try {
            var procs = Process.GetProcessesByName(procName);
            string found = "";
            foreach (var p in procs) {
                try {
                    if (string.IsNullOrEmpty(found)) {
                        string raw;
                        if (fac.GetPersistedDefaultAudioEndpoint((uint)p.Id, 0, 1, out raw) == 0 && !string.IsNullOrEmpty(raw)) {
                            found = UnpackSwdId(raw);
                        }
                    }
                } catch {} finally {
                    try { p.Dispose(); } catch {}
                }
            }
            return found;
        } catch {
            return "";
        } finally {
            ReleaseAll(fac, null, null);
        }
    }

    public static bool SetDefaultOutput(string deviceId) {
        if (string.IsNullOrEmpty(deviceId)) return false;
        IPolicyConfig pc = null;
        try {
            pc = (IPolicyConfig)(new PolicyConfigClientComObject());
            int r0 = pc.SetDefaultEndpoint(deviceId, 0);
            int r1 = pc.SetDefaultEndpoint(deviceId, 1);
            int r2 = pc.SetDefaultEndpoint(deviceId, 2);
            return r0 == 0 || r1 == 0 || r2 == 0;
        } catch {
            return false;
        } finally {
            ReleaseAll(pc, null, null);
        }
    }

    public static int[] Get(string deviceId = null) {
        IMMDeviceEnumerator en = null;
        IMMDevice dev = null;
        IAudioEndpointVolume ep = null;
        try {
            ep = GetEndpoint(deviceId, out en, out dev);
            if (ep == null) return null;
            float scalar = 0f;
            bool muted = false;
            if (ep.GetMasterVolumeLevelScalar(out scalar) != 0) return null;
            ep.GetMute(out muted);
            int pct = Math.Max(0, Math.Min(100, (int)Math.Round(scalar * 100.0)));
            return new int[] { pct, muted ? 1 : 0 };
        } catch {
            return null;
        } finally {
            ReleaseAll(ep, dev, en);
        }
    }

    public static int[] Set(int level, int muteMode, string deviceId = null) {
        IMMDeviceEnumerator en = null;
        IMMDevice dev = null;
        IAudioEndpointVolume ep = null;
        try {
            ep = GetEndpoint(deviceId, out en, out dev);
            if (ep == null) return null;
            Guid ctx = Guid.Empty;
            bool curMute = false;
            ep.GetMute(out curMute);

            if (muteMode == 2) {
                ep.SetMute(!curMute, ref ctx);
                curMute = !curMute;
            } else if (muteMode == 1) {
                ep.SetMute(true, ref ctx);
                curMute = true;
            } else if (muteMode == 0) {
                ep.SetMute(false, ref ctx);
                curMute = false;
            }

            if (level >= 0) {
                int clamped = Math.Max(0, Math.Min(100, level));
                ep.SetMasterVolumeLevelScalar(clamped / 100.0f, ref ctx);
                if (clamped > 0 && muteMode < 0 && curMute) {
                    ep.SetMute(false, ref ctx);
                }
            }

            float scalar = 0f;
            bool muted = false;
            ep.GetMasterVolumeLevelScalar(out scalar);
            ep.GetMute(out muted);
            int pct = Math.Max(0, Math.Min(100, (int)Math.Round(scalar * 100.0)));
            return new int[] { pct, muted ? 1 : 0 };
        } catch {
            return null;
        } finally {
            ReleaseAll(ep, dev, en);
        }
    }
}

[Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioClient {
    [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
    [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
    [PreserveSig] int GetStreamLatency(out long phnsLatency);
    [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
    [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
    [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
    [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr eventHandle);
    [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
}

[Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioRenderClient {
    [PreserveSig] int GetBuffer(uint numFramesRequested, out IntPtr ppData);
    [PreserveSig] int ReleaseBuffer(uint numFramesWritten, uint dwFlags);
}

[Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioCaptureClient {
    [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
    [PreserveSig] int ReleaseBuffer(uint numFramesRead);
    [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
}

[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float pfPeak);
}

public static class AudioMirrorHelper {
    [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint uPeriod);
    [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint uPeriod);
    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref PROPVARIANT pvar);

    private static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    private static readonly Guid IID_IAudioRenderClient = new Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2");
    private static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    private static readonly Guid IID_IAudioEndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
    private static readonly Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");
    private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000u;
    private const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000u;
    private const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000u;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2u;

    private static readonly object _sync = new object();
    private static Thread _thread = null;
    private static volatile bool _stopFlag = false;
    private static volatile bool _running = false;
    private static volatile bool _isParallel = false;
    private static volatile int _offsetMs = 0;
    private static string _sourceId = "";
    private static string _targetId = "";
    private static string _prevDefaultId = "";
    private static string _lastError = "";

    public static bool IsActive { get { return _running; } }
    public static bool IsParallel { get { return _isParallel; } }
    public static int OffsetMs { get { return _offsetMs; } }
    public static string SourceId { get { return _sourceId ?? ""; } }
    public static string TargetId { get { return _targetId ?? ""; } }
    public static string LastError { get { return _lastError ?? ""; } }

    public static string[] Status() {
        return new string[] {
            _running ? "1" : "0",
            _sourceId ?? "",
            _targetId ?? "",
            _lastError ?? "",
            _isParallel ? "1" : "0",
            _offsetMs.ToString()
        };
    }

    public static int SetOffsetMs(int ms) {
        if (ms < -60) ms = -60;
        if (ms > 60) ms = 60;
        _offsetMs = ms;
        return _offsetMs;
    }

    private static string GetDeviceName(IMMDevice d) {
        IPropertyStore ps = null;
        try {
            if (d.OpenPropertyStore(0, out ps) == 0 && ps != null) {
                PROPERTYKEY pkey = new PROPERTYKEY { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
                PROPVARIANT pv;
                if (ps.GetValue(ref pkey, out pv) == 0) {
                    string s = (pv.vt == 31 && pv.p != IntPtr.Zero) ? (Marshal.PtrToStringUni(pv.p) ?? "") : "";
                    PropVariantClear(ref pv);
                    return s;
                }
            }
        } catch {} finally {
            try { if (ps != null) Marshal.ReleaseComObject(ps); } catch {}
        }
        return "";
    }

    private static bool IsVbCableName(string name) {
        return !string.IsNullOrEmpty(name) && name.IndexOf("VB-Audio Virtual Cable", StringComparison.OrdinalIgnoreCase) >= 0;
    }

    private static string FindVbCableInput(IMMDeviceEnumerator en) {
        IMMDeviceCollection col = null;
        try {
            if (en.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) return "";
            uint count = 0;
            col.GetCount(out count);
            string fallback = "";
            for (uint i = 0; i < count; i++) {
                IMMDevice d = null;
                try {
                    if (col.Item(i, out d) == 0 && d != null) {
                        string nm = GetDeviceName(d);
                        if (IsVbCableName(nm) && nm.IndexOf("16ch", StringComparison.OrdinalIgnoreCase) < 0 && nm.IndexOf("16 Ch", StringComparison.OrdinalIgnoreCase) < 0) {
                            string id = "";
                            d.GetId(out id);
                            if (nm.IndexOf("CABLE Input", StringComparison.OrdinalIgnoreCase) >= 0) return id ?? "";
                            if (string.IsNullOrEmpty(fallback)) fallback = id ?? "";
                        }
                    }
                } finally {
                    try { if (d != null) Marshal.ReleaseComObject(d); } catch {}
                }
            }
            return fallback;
        } catch {} finally {
            try { if (col != null) Marshal.ReleaseComObject(col); } catch {}
        }
        return "";
    }

    private static string ResolveDefaultId(IMMDeviceEnumerator en) {
        IMMDevice d = null;
        try {
            if (en.GetDefaultAudioEndpoint(0, 0, out d) == 0 && d != null) {
                string id = "";
                d.GetId(out id);
                return id ?? "";
            }
        } catch {} finally {
            try { if (d != null) Marshal.ReleaseComObject(d); } catch {}
        }
        return "";
    }

    private static string PickPhysicalDevice(IMMDeviceEnumerator en, string excludeId) {
        IMMDeviceCollection col = null;
        try {
            if (en.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) return "";
            uint count = 0;
            col.GetCount(out count);
            for (uint i = 0; i < count; i++) {
                IMMDevice d = null;
                try {
                    if (col.Item(i, out d) == 0 && d != null) {
                        string nm = GetDeviceName(d);
                        if (IsVbCableName(nm)) continue;
                        string id = "";
                        d.GetId(out id);
                        if (!string.IsNullOrEmpty(id) && !string.Equals(id, excludeId, StringComparison.OrdinalIgnoreCase)) {
                            return id;
                        }
                    }
                } finally {
                    try { if (d != null) Marshal.ReleaseComObject(d); } catch {}
                }
            }
        } catch {} finally {
            try { if (col != null) Marshal.ReleaseComObject(col); } catch {}
        }
        return "";
    }

    public static void RestoreIfStuckOnCable() {
        lock (_sync) {
            if (_running) return;
            IMMDeviceEnumerator en = null;
            IMMDevice defDev = null;
            try {
                en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
                if (en.GetDefaultAudioEndpoint(0, 0, out defDev) == 0 && defDev != null) {
                    string nm = GetDeviceName(defDev);
                    if (IsVbCableName(nm)) {
                        string phys = PickPhysicalDevice(en, "");
                        if (!string.IsNullOrEmpty(phys)) {
                            AudioVolHelper.SetDefaultOutput(phys);
                        }
                    }
                }
            } catch {} finally {
                try { if (defDev != null) Marshal.ReleaseComObject(defDev); } catch {}
                try { if (en != null) Marshal.ReleaseComObject(en); } catch {}
            }
        }
    }

    private static IAudioClient OpenRenderClient(IMMDeviceEnumerator en, string devId, IntPtr fmtPtr, out IMMDevice dev, out IAudioRenderClient ren, out uint bufFrames) {
        dev = null;
        ren = null;
        bufFrames = 0;
        int hr = en.GetDevice(devId, out dev);
        if (hr != 0 || dev == null) throw new Exception("Hedef ses aygıtı açılamadı (0x" + hr.ToString("X8") + ")");
        Guid iidAC = IID_IAudioClient;
        object oDst;
        hr = dev.Activate(ref iidAC, 23u, IntPtr.Zero, out oDst);
        if (hr != 0 || oDst == null) throw new Exception("Hedef IAudioClient hatası (0x" + hr.ToString("X8") + ")");
        var client = (IAudioClient)oDst;
        long defPer = 100000L, minPer = 30000L;
        try { client.GetDevicePeriod(out defPer, out minPer); } catch {}
        long dstBufHns = Math.Max(150000L, defPer * 2L);
        hr = client.Initialize(0, 0u, dstBufHns, 0L, fmtPtr, IntPtr.Zero);
        if (hr != 0) {
            uint dstFlags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            hr = client.Initialize(0, dstFlags, Math.Max(250000L, dstBufHns), 0L, fmtPtr, IntPtr.Zero);
        }
        if (hr != 0) throw new Exception("Hedef çıkış başlatılamadı (0x" + hr.ToString("X8") + ")");
        client.GetBufferSize(out bufFrames);
        Guid iidRen = IID_IAudioRenderClient;
        object oRen;
        hr = client.GetService(ref iidRen, out oRen);
        if (hr != 0 || oRen == null) throw new Exception("Render servisi alınamadı");
        ren = (IAudioRenderClient)oRen;
        return client;
    }

    private static void WriteToRender(IAudioClient client, IAudioRenderClient ren, uint bufFrames, uint maxPad, uint framesAvail, bool isSilent, float[] samples, int sampleCount, byte[] rawBytes, int byteCount, bool isFloat32) {
        uint curPad = 0;
        if (client.GetCurrentPadding(out curPad) != 0 || bufFrames <= curPad) return;
        uint freeFrames = bufFrames - curPad;
        if (curPad > maxPad || freeFrames < framesAvail) return;
        IntPtr dstData;
        if (ren.GetBuffer(framesAvail, out dstData) != 0) return;
        if (!isSilent && dstData != IntPtr.Zero) {
            if (isFloat32) Marshal.Copy(samples, 0, dstData, sampleCount);
            else Marshal.Copy(rawBytes, 0, dstData, byteCount);
        }
        ren.ReleaseBuffer(framesAvail, isSilent ? AUDCLNT_BUFFERFLAGS_SILENT : 0u);
    }

    public static string Start(string targetDeviceId) {
        lock (_sync) {
            IMMDeviceEnumerator en = null;
            string cableId = "";
            string devAId = "";
            string devBId = (targetDeviceId ?? "").Trim();
            try {
                en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
                cableId = FindVbCableInput(en);
                string curDef = ResolveDefaultId(en);
                if (!string.IsNullOrEmpty(curDef)) {
                    IMMDevice tmpD = null;
                    try {
                        if (en.GetDevice(curDef, out tmpD) == 0 && tmpD != null && !IsVbCableName(GetDeviceName(tmpD))) {
                            devAId = curDef;
                        }
                    } finally {
                        try { if (tmpD != null) Marshal.ReleaseComObject(tmpD); } catch {}
                    }
                }
                if (string.IsNullOrEmpty(devAId)) {
                    devAId = !string.IsNullOrEmpty(_prevDefaultId) ? _prevDefaultId : PickPhysicalDevice(en, "");
                }
                if (string.IsNullOrEmpty(devAId)) return "Varsayılan ses çıkışı bulunamadı";
                if (string.IsNullOrEmpty(devBId) || string.Equals(devBId, devAId, StringComparison.OrdinalIgnoreCase) || string.Equals(devBId, cableId, StringComparison.OrdinalIgnoreCase)) {
                    devBId = PickPhysicalDevice(en, devAId);
                }
                if (string.IsNullOrEmpty(devBId)) return "İkinci bir ses çıkış aygıtı bulunamadı";
            } finally {
                try { if (en != null) Marshal.ReleaseComObject(en); } catch {}
            }

            bool useParallel = !string.IsNullOrEmpty(cableId);
            if (_running &&
                _isParallel == useParallel &&
                string.Equals(_sourceId, devAId, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(_targetId, devBId, StringComparison.OrdinalIgnoreCase)) {
                return "";
            }

            StopLocked(false);

            _prevDefaultId = devAId;
            if (useParallel) {
                AudioVolHelper.SetDefaultOutput(cableId);
                AudioVolHelper.Set(100, 0, cableId);
            }

            _stopFlag = false;
            _lastError = "";
            string initErr = null;
            var ready = new ManualResetEventSlim(false);
            string captureId = useParallel ? cableId : devAId;

            Thread t = new Thread(() => {
                IMMDeviceEnumerator thEn = null;
                IMMDevice srcDev = null;
                IMMDevice dstDevA = null;
                IMMDevice dstDevB = null;
                IAudioClient srcClient = null;
                IAudioClient dstClientA = null;
                IAudioClient dstClientB = null;
                IAudioCaptureClient srcCap = null;
                IAudioRenderClient dstRenA = null;
                IAudioRenderClient dstRenB = null;
                IAudioEndpointVolume srcEpVol = null;
                IAudioMeterInformation srcMeter = null;
                IntPtr srcFmtPtr = IntPtr.Zero;
                bool timerBoosted = false;
                try {
                    try { timerBoosted = (timeBeginPeriod(1u) == 0u); } catch {}
                    thEn = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
                    int hr = thEn.GetDevice(captureId, out srcDev);
                    if (hr != 0 || srcDev == null) throw new Exception("Kaynak ses aygıtı açılamadı (0x" + hr.ToString("X8") + ")");

                    Guid iidAC = IID_IAudioClient;
                    object oSrc;
                    hr = srcDev.Activate(ref iidAC, 23u, IntPtr.Zero, out oSrc);
                    if (hr != 0 || oSrc == null) throw new Exception("Kaynak IAudioClient hatası (0x" + hr.ToString("X8") + ")");
                    srcClient = (IAudioClient)oSrc;

                    hr = srcClient.GetMixFormat(out srcFmtPtr);
                    if (hr != 0 || srcFmtPtr == IntPtr.Zero) throw new Exception("Ses formatı okunamadı (0x" + hr.ToString("X8") + ")");

                    int channels = Marshal.ReadInt16(srcFmtPtr, 2);
                    int sampleRate = Marshal.ReadInt32(srcFmtPtr, 4);
                    int blockAlign = Marshal.ReadInt16(srcFmtPtr, 12);
                    int bitsPerSample = Marshal.ReadInt16(srcFmtPtr, 14);
                    int formatTag = (ushort)Marshal.ReadInt16(srcFmtPtr, 0);
                    bool isFloat32 = (bitsPerSample == 32) && (formatTag == 3 || formatTag == 65534);
                    if (channels <= 0) channels = 2;
                    if (blockAlign <= 0) blockAlign = 8;
                    if (sampleRate <= 0) sampleRate = 48000;

                    if (!useParallel) {
                        try {
                            Guid iidVol = IID_IAudioEndpointVolume;
                            object oVol;
                            if (srcDev.Activate(ref iidVol, 23u, IntPtr.Zero, out oVol) == 0) srcEpVol = oVol as IAudioEndpointVolume;
                            Guid iidMtr = IID_IAudioMeterInformation;
                            object oMtr;
                            if (srcDev.Activate(ref iidMtr, 23u, IntPtr.Zero, out oMtr) == 0) srcMeter = oMtr as IAudioMeterInformation;
                        } catch {}
                    }

                    long srcDefPer = 100000L, srcMinPer = 30000L;
                    try { srcClient.GetDevicePeriod(out srcDefPer, out srcMinPer); } catch {}
                    long srcBufHns = Math.Max(150000L, srcDefPer * 2L);
                    hr = srcClient.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, srcBufHns, 0L, srcFmtPtr, IntPtr.Zero);
                    if (hr != 0) throw new Exception("Loopback başlatılamadı (0x" + hr.ToString("X8") + ")");

                    uint dstBufFramesA = 0, dstBufFramesB = 0;
                    if (useParallel) {
                        dstClientA = OpenRenderClient(thEn, devAId, srcFmtPtr, out dstDevA, out dstRenA, out dstBufFramesA);
                    }
                    dstClientB = OpenRenderClient(thEn, devBId, srcFmtPtr, out dstDevB, out dstRenB, out dstBufFramesB);

                    Guid iidCap = IID_IAudioCaptureClient;
                    object oCap;
                    hr = srcClient.GetService(ref iidCap, out oCap);
                    if (hr != 0 || oCap == null) throw new Exception("Capture servisi alınamadı");
                    srcCap = (IAudioCaptureClient)oCap;

                    if (useParallel && dstClientA != null) {
                        hr = dstClientA.Start();
                        if (hr != 0) throw new Exception("Birincil çıkış başlatılamadı");
                    }
                    hr = dstClientB.Start();
                    if (hr != 0) throw new Exception("İkincil çıkış başlatılamadı");
                    hr = srcClient.Start();
                    if (hr != 0) throw new Exception("Loopback akışı başlatılamadı");

                    _sourceId = devAId;
                    _targetId = devBId;
                    _isParallel = useParallel;
                    _running = true;
                    ready.Set();

                    byte[] copyBuf = new byte[Math.Max(4096, blockAlign * (sampleRate / 10))];
                    float[] floatBuf = new float[Math.Max(1024, (copyBuf.Length / 4) + 16)];
                    float[] outBufA = new float[floatBuf.Length];
                    float[] outBufB = new float[floatBuf.Length];
                    int ringCap = Math.Max(16384, (sampleRate * channels * 120) / 1000);
                    float[] ring = new float[ringCap];
                    int ringWrite = 0;

                    uint maxPadA = useParallel ? (uint)Math.Max(256, Math.Min((int)dstBufFramesA - 64, (sampleRate * 14) / 1000)) : 0u;
                    uint maxPadB = (uint)Math.Max(256, Math.Min((int)dstBufFramesB - 64, (sampleRate * 14) / 1000));
                    bool srcAttenuatesLoopback = false;
                    int attenHits = 0;
                    float curGain = 1.0f;
                    int lastGainCheckTick = Environment.TickCount - 500;

                    while (!_stopFlag) {
                        uint pktFrames = 0;
                        int hrPkt = srcCap.GetNextPacketSize(out pktFrames);
                        if (hrPkt != 0) {
                            if (hrPkt == unchecked((int)0x88890004)) {
                                _lastError = "Ses aygıtı bağlantısı kesildi";
                                break;
                            }
                            Thread.Sleep(2);
                            continue;
                        }
                        if (pktFrames == 0) {
                            Thread.Sleep(1);
                            continue;
                        }
                        if (!useParallel && isFloat32 && srcEpVol != null) {
                            int nowTick = Environment.TickCount;
                            if ((nowTick - lastGainCheckTick) >= 120) {
                                lastGainCheckTick = nowTick;
                                try {
                                    float srcDb = 0f;
                                    if (srcEpVol.GetMasterVolumeLevel(out srcDb) == 0) {
                                        if (srcAttenuatesLoopback && srcDb < -0.5f) {
                                            float g = (float)Math.Pow(10.0, -srcDb / 20.0);
                                            curGain = Math.Max(1.0f, Math.Min(25.0f, g));
                                        } else {
                                            curGain = 1.0f;
                                        }
                                    }
                                } catch {}
                            }
                        }
                        while (pktFrames > 0 && !_stopFlag) {
                            IntPtr srcData;
                            uint framesAvail;
                            uint flags;
                            ulong devPos, qpcPos;
                            int hrGet = srcCap.GetBuffer(out srcData, out framesAvail, out flags, out devPos, out qpcPos);
                            if (hrGet != 0) break;
                            try {
                                if (framesAvail > 0) {
                                    bool isSilent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0;
                                    int byteCount = (int)(framesAvail * (uint)blockAlign);
                                    int sampleCount = byteCount / 4;
                                    if (isFloat32) {
                                        if (floatBuf.Length < sampleCount) {
                                            floatBuf = new float[sampleCount];
                                            outBufA = new float[sampleCount];
                                            outBufB = new float[sampleCount];
                                        }
                                        if (isSilent || srcData == IntPtr.Zero) {
                                            Array.Clear(floatBuf, 0, sampleCount);
                                        } else {
                                            Marshal.Copy(srcData, floatBuf, 0, sampleCount);
                                            if (!useParallel) {
                                                if (!srcAttenuatesLoopback && srcMeter != null && srcEpVol != null) {
                                                    float capPeak = 0f;
                                                    for (int i = 0; i < sampleCount; i += 4) {
                                                        float a = Math.Abs(floatBuf[i]);
                                                        if (a > capPeak) capPeak = a;
                                                    }
                                                    if (capPeak > 0.0005f) {
                                                        float srcPeak = 0f, srcDb = 0f;
                                                        if (srcMeter.GetPeakValue(out srcPeak) == 0 && srcEpVol.GetMasterVolumeLevel(out srcDb) == 0) {
                                                            if (srcPeak > 0.04f && srcDb < -2.5f && capPeak < srcPeak * 0.72f) {
                                                                attenHits++;
                                                                if (attenHits >= 3) {
                                                                    srcAttenuatesLoopback = true;
                                                                    float g = (float)Math.Pow(10.0, -srcDb / 20.0);
                                                                    curGain = Math.Max(1.0f, Math.Min(25.0f, g));
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                                if (curGain > 1.02f) {
                                                    for (int i = 0; i < sampleCount; i++) {
                                                        float v = floatBuf[i] * curGain;
                                                        if (v > 0.99f) v = 0.99f;
                                                        else if (v < -0.99f) v = -0.99f;
                                                        floatBuf[i] = v;
                                                    }
                                                }
                                            }
                                        }

                                        if (useParallel && dstClientA != null && dstRenA != null) {
                                            int offMs = _offsetMs;
                                            if (offMs == 0) {
                                                WriteToRender(dstClientA, dstRenA, dstBufFramesA, maxPadA, framesAvail, isSilent, floatBuf, sampleCount, copyBuf, byteCount, true);
                                                WriteToRender(dstClientB, dstRenB, dstBufFramesB, maxPadB, framesAvail, isSilent, floatBuf, sampleCount, copyBuf, byteCount, true);
                                            } else {
                                                int delaySamples = Math.Min(ringCap - sampleCount - 16, (Math.Abs(offMs) * sampleRate * channels) / 1000);
                                                if (delaySamples < 0) delaySamples = 0;
                                                for (int i = 0; i < sampleCount; i++) {
                                                    ring[ringWrite] = floatBuf[i];
                                                    int rIdx = ringWrite - delaySamples;
                                                    if (rIdx < 0) rIdx += ringCap;
                                                    float delayed = ring[rIdx];
                                                    if (offMs < 0) {
                                                        outBufA[i] = delayed;
                                                        outBufB[i] = floatBuf[i];
                                                    } else {
                                                        outBufA[i] = floatBuf[i];
                                                        outBufB[i] = delayed;
                                                    }
                                                    ringWrite++;
                                                    if (ringWrite >= ringCap) ringWrite = 0;
                                                }
                                                WriteToRender(dstClientA, dstRenA, dstBufFramesA, maxPadA, framesAvail, false, outBufA, sampleCount, copyBuf, byteCount, true);
                                                WriteToRender(dstClientB, dstRenB, dstBufFramesB, maxPadB, framesAvail, false, outBufB, sampleCount, copyBuf, byteCount, true);
                                            }
                                        } else {
                                            WriteToRender(dstClientB, dstRenB, dstBufFramesB, maxPadB, framesAvail, isSilent, floatBuf, sampleCount, copyBuf, byteCount, true);
                                        }
                                    } else {
                                        if (!isSilent && srcData != IntPtr.Zero) {
                                            if (copyBuf.Length < byteCount) copyBuf = new byte[byteCount];
                                            Marshal.Copy(srcData, copyBuf, 0, byteCount);
                                        }
                                        if (useParallel && dstClientA != null && dstRenA != null) {
                                            WriteToRender(dstClientA, dstRenA, dstBufFramesA, maxPadA, framesAvail, isSilent, floatBuf, sampleCount, copyBuf, byteCount, false);
                                        }
                                        WriteToRender(dstClientB, dstRenB, dstBufFramesB, maxPadB, framesAvail, isSilent, floatBuf, sampleCount, copyBuf, byteCount, false);
                                    }
                                }
                            } finally {
                                srcCap.ReleaseBuffer(framesAvail);
                            }
                            if (srcCap.GetNextPacketSize(out pktFrames) != 0) break;
                        }
                    }
                } catch (Exception ex) {
                    initErr = ex.Message;
                    _lastError = ex.Message;
                } finally {
                    _running = false;
                    if (!ready.IsSet) ready.Set();
                    try { if (srcClient != null) srcClient.Stop(); } catch {}
                    try { if (dstClientA != null) dstClientA.Stop(); } catch {}
                    try { if (dstClientB != null) dstClientB.Stop(); } catch {}
                    if (srcFmtPtr != IntPtr.Zero) { try { Marshal.FreeCoTaskMem(srcFmtPtr); } catch {} }
                    if (timerBoosted) { try { timeEndPeriod(1u); } catch {} }
                    try { if (srcEpVol != null) Marshal.ReleaseComObject(srcEpVol); } catch {}
                    try { if (srcMeter != null) Marshal.ReleaseComObject(srcMeter); } catch {}
                    try { if (srcCap != null) Marshal.ReleaseComObject(srcCap); } catch {}
                    try { if (dstRenA != null) Marshal.ReleaseComObject(dstRenA); } catch {}
                    try { if (dstRenB != null) Marshal.ReleaseComObject(dstRenB); } catch {}
                    try { if (srcClient != null) Marshal.ReleaseComObject(srcClient); } catch {}
                    try { if (dstClientA != null) Marshal.ReleaseComObject(dstClientA); } catch {}
                    try { if (dstClientB != null) Marshal.ReleaseComObject(dstClientB); } catch {}
                    try { if (srcDev != null) Marshal.ReleaseComObject(srcDev); } catch {}
                    try { if (dstDevA != null) Marshal.ReleaseComObject(dstDevA); } catch {}
                    try { if (dstDevB != null) Marshal.ReleaseComObject(dstDevB); } catch {}
                    try { if (thEn != null) Marshal.ReleaseComObject(thEn); } catch {}
                }
            });
            t.IsBackground = true;
            t.Priority = ThreadPriority.AboveNormal;
            try { t.SetApartmentState(ApartmentState.MTA); } catch {}
            _thread = t;
            t.Start();

            ready.Wait(2500);
            if (!_running) {
                StopLocked(true);
                return initErr ?? "Çift ses çıkışı başlatılamadı";
            }
            return "";
        }
    }

    private static void StopLocked(bool restoreDefault) {
        _stopFlag = true;
        if (_thread != null) {
            try { _thread.Join(800); } catch {}
            _thread = null;
        }
        bool wasParallel = _isParallel;
        string prevDef = _prevDefaultId;
        _running = false;
        _isParallel = false;
        _sourceId = "";
        _targetId = "";
        if (restoreDefault && wasParallel && !string.IsNullOrEmpty(prevDef)) {
            AudioVolHelper.SetDefaultOutput(prevDef);
        }
    }

    public static void Stop() {
        lock (_sync) {
            StopLocked(true);
            _lastError = "";
        }
    }

    public static void OnDefaultChanged(string newDefaultId) {
        lock (_sync) {
            if (!_running || string.IsNullOrEmpty(newDefaultId)) return;
            if (_isParallel) {
                _prevDefaultId = newDefaultId;
                return;
            }
            string prevSrc = _sourceId;
            string prevDst = _targetId;
            if (string.Equals(newDefaultId, prevSrc, StringComparison.OrdinalIgnoreCase)) return;
            string nextDst = string.Equals(newDefaultId, prevDst, StringComparison.OrdinalIgnoreCase) ? prevSrc : prevDst;
            StopLocked(false);
            if (!string.IsNullOrEmpty(nextDst) && !string.Equals(newDefaultId, nextDst, StringComparison.OrdinalIgnoreCase)) {
                Start(nextDst);
            }
        }
    }
}
"@

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethodDefinition })[0]
$asTaskPlain = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and -not $_.IsGenericMethodDefinition })[0]

function Await-Op($op, $type) {
    $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)).GetAwaiter().GetResult()
}

function Await-Action($op) {
    $asTaskPlain.Invoke($null, @($op)).GetAwaiter().GetResult()
}

$mgr = Await-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

$script:thumbCache = @{}
$script:thumbOrder = New-Object System.Collections.Generic.List[string]
$script:appLastThumb = @{}
$script:platCache = @{}

function Save-ThumbCache($appId, $title, $key, $dataUri) {
    if (-not $dataUri) { return }
    if (-not $script:thumbCache.ContainsKey($key)) {
        $script:thumbOrder.Add($key)
        while ($script:thumbOrder.Count -gt 24) {
            $old = $script:thumbOrder[0]
            $script:thumbOrder.RemoveAt(0)
            $script:thumbCache.Remove($old)
        }
    }
    $script:thumbCache[$key] = $dataUri
    if ($appId) {
        $script:appLastThumb[$appId] = @{ title = $title; data = $dataUri }
    }
}

function Get-ThumbDataUri($thumbRef, $appId, $title, $artist) {
    $key = "$appId|$title|$artist"
    $titleKey = "$appId|$title|"
    if ($script:thumbCache.ContainsKey($key) -and $script:thumbCache[$key]) {
        return $script:thumbCache[$key]
    }
    if ($thumbRef) {
        try {
            $stream = Await-Op ($thumbRef.OpenReadAsync()) $tRasCt
            if ($stream) {
                $net = $asStreamMethod.Invoke($null, @($stream))
                $ms = New-Object System.IO.MemoryStream
                $net.CopyTo($ms)
                $bytes = $ms.ToArray()
                $ms.Dispose()
                $net.Dispose()
                if ($bytes.Length -gt 0 -and $bytes.Length -le 2097152) {
                    $ct = if ($bytes.Length -ge 4 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { 'image/png' } else { 'image/jpeg' }
                    $uri = "data:$ct;base64," + [Convert]::ToBase64String($bytes)
                    Save-ThumbCache $appId $title $key $uri
                    Save-ThumbCache $appId $title $titleKey $uri
                    return $uri
                }
            }
        } catch {}
    }
    if ($script:thumbCache.ContainsKey($titleKey) -and $script:thumbCache[$titleKey]) {
        return $script:thumbCache[$titleKey]
    }
    if ($appId -and $script:appLastThumb.ContainsKey($appId)) {
        $last = $script:appLastThumb[$appId]
        if ($last -and $last.data -and (-not $title -or $last.title -eq $title)) {
            return $last.data
        }
    }
    return ''
}

function Detect-Platform($appId, $title, $artist, $winTitles) {
    $a = ($appId + '').ToLowerInvariant()
    $meta = (($title + ' ' + $artist) + '').ToLowerInvariant()
    if ($a -match 'spotify') { return @('spotify', 'Spotify') }
    if ($a -match 'cinhimbnkkaeohfgghhklpknlkffjgod' -or $a -match 'youtube\s*music') { return @('ytmusic', 'YouTube Music') }
    if ($a -match 'youtube') { return @('youtube', 'YouTube') }
    if ($a -match 'vlc') { return @('vlc', 'VLC') }
    if ($a -match 'soundcloud') { return @('soundcloud', 'SoundCloud') }
    if ($a -match 'applemusic|itunes') { return @('apple', 'Apple Music') }
    $isBrowser = ($a -match 'chrome|msedge|edge|firefox|brave|opera|vivaldi')
    if ($isBrowser) {
        if ($null -eq $winTitles) { $winTitles = [WinTitleHelper]::VisibleTitles() }
        $tLow = ($title + '').ToLowerInvariant()
        foreach ($wt in $winTitles) {
            $wLow = $wt.ToLowerInvariant()
            if ($tLow.Length -ge 3 -and $wLow.Contains($tLow)) {
                if ($wLow -match 'youtube music') { return @('ytmusic', 'YouTube Music') }
                if ($wLow -match 'youtube') { return @('youtube', 'YouTube') }
                if ($wLow -match 'spotify') { return @('spotify', 'Spotify Web') }
                if ($wLow -match 'soundcloud') { return @('soundcloud', 'SoundCloud') }
            }
        }
        foreach ($wt in $winTitles) {
            $wLow = $wt.ToLowerInvariant()
            if ($wLow -match ' - youtube music') { return @('ytmusic', 'YouTube Music') }
            if ($wLow -match ' - youtube') { return @('youtube', 'YouTube') }
            if ($wLow -match 'spotify - web player') { return @('spotify', 'Spotify Web') }
            if ($wLow -match 'soundcloud') { return @('soundcloud', 'SoundCloud') }
        }
        if ($meta -match 'youtube music') { return @('ytmusic', 'YouTube Music') }
        if ($meta -match 'youtube') { return @('youtube', 'YouTube') }
        return @('browser', 'Tarayıcı')
    }
    if ($a.Length -gt 0) { return @('media', 'PC Medya') }
    return @('idle', 'Medya Yok')
}

function Get-StatusObj($targetApp) {
    $sessions = $mgr.GetSessions()
    $cur = $mgr.GetCurrentSession()
    $winTitles = $null
    $list = @()
    $best = $null
    $bestIsPlaying = $false
    $bestThumb = ''
    $matchedTarget = $false

    foreach ($s in $sessions) {
        try {
            $pb = $s.GetPlaybackInfo()
            $st = $pb.PlaybackStatus.ToString()
            $isPlay = ($st -eq 'Playing')
            $props = Await-Op ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $title = ($props.Title + '').Trim()
            $artist = ($props.Artist + '').Trim()
            $album = ($props.AlbumTitle + '').Trim()
            $appId = ($s.SourceAppUserModelId + '').Trim()
            if (-not $title -and -not $artist) { continue }
            $plat = Detect-Platform $appId $title $artist $winTitles
            $pKey = "$appId|$title"
            if ($plat[0] -eq 'browser' -and $title -and $script:platCache.ContainsKey($pKey)) {
                $plat = $script:platCache[$pKey]
            } elseif ($plat[0] -ne 'browser' -and $plat[0] -ne 'idle' -and $title) {
                $script:platCache[$pKey] = $plat
            }
            $thumb = Get-ThumbDataUri $props.Thumbnail $appId $title $artist
            $posMs = 0L
            $durMs = 0L
            try {
                $tl = $s.GetTimelineProperties()
                if ($tl) {
                    $durSec = [Math]::Max(0.0, $tl.EndTime.TotalSeconds)
                    $posSec = [Math]::Max(0.0, $tl.Position.TotalSeconds)
                    if ($isPlay -and $tl.LastUpdatedTime.Year -gt 1970) {
                        $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
                        if ($elapsed -gt 0 -and $elapsed -lt 3600) { $posSec += $elapsed }
                    }
                    if ($durSec -gt 0 -and $posSec -gt $durSec) { $posSec = $durSec }
                    $posMs = [long][Math]::Round($posSec * 1000.0)
                    $durMs = [long][Math]::Round($durSec * 1000.0)
                }
            } catch {}
            $shuf = $null
            $rep = $null
            try {
                if ($null -ne $pb.IsShuffleActive) { $shuf = [bool]$pb.IsShuffleActive }
                if ($null -ne $pb.AutoRepeatMode) { $rep = $pb.AutoRepeatMode.ToString().ToLowerInvariant() }
            } catch {}
            $appOut = ''
            try { $appOut = [AudioVolHelper]::GetAppOutput($appId, $plat[0]) } catch {}
            $item = [ordered]@{
                app = $appId
                platform = $plat[0]
                platform_label = $plat[1]
                title = $title
                artist = $artist
                album = $album
                playing = $isPlay
                status = $st
                shuffle = $shuf
                repeat = $rep
                position_ms = $posMs
                duration_ms = $durMs
                app_output_id = $appOut
            }
            $list += $item
            if ($targetApp -and $appId -eq $targetApp) {
                $best = $item
                $bestThumb = $thumb
                $matchedTarget = $true
            } elseif (-not $matchedTarget) {
                $isCur = ($cur -and $cur.SourceAppUserModelId -eq $appId)
                if (-not $best -or ($isPlay -and -not $bestIsPlaying) -or ($isPlay -eq $bestIsPlaying -and $isCur)) {
                    $best = $item
                    $bestIsPlaying = $isPlay
                    $bestThumb = $thumb
                }
            }
        } catch {}
    }

    $av = Get-AudioVol
    $outs = Get-AudioOutputs
    if ($best) {
        $best['thumbnail'] = $bestThumb
        return [ordered]@{ ok = $true; active = $best; sessions = $list; volume = $av.volume; muted = $av.muted; audio_outputs = $outs; dual_audio = (Get-DualAudioStatus) }
    }
    return [ordered]@{ ok = $true; active = $null; sessions = @(); volume = $av.volume; muted = $av.muted; audio_outputs = $outs; dual_audio = (Get-DualAudioStatus) }
}

function Get-DualAudioStatus {
    try {
        $st = [AudioMirrorHelper]::Status()
        if ($null -ne $st -and $st.Length -ge 6) {
            $off = 0
            [void][int]::TryParse($st[5], [ref]$off)
            return [ordered]@{ active = ($st[0] -eq '1'); source_id = $st[1]; target_id = $st[2]; error = $st[3]; parallel = ($st[4] -eq '1'); offset_ms = $off }
        }
    } catch {}
    return [ordered]@{ active = $false; source_id = ''; target_id = ''; error = ''; parallel = $false; offset_ms = 0 }
}

function Get-AudioOutputs {
    $res = @()
    try {
        $raw = [AudioVolHelper]::ListOutputs()
        foreach ($row in $raw) {
            $parts = ($row + '') -split '\|', 5
            if ($parts.Length -ge 3) {
                $volVal = $null
                $mutVal = $false
                if ($parts.Length -ge 5) {
                    $pv = -1
                    if ([int]::TryParse($parts[3], [ref]$pv) -and $pv -ge 0) { $volVal = $pv }
                    $mutVal = ($parts[4] -eq '1')
                }
                $res += [ordered]@{ id = $parts[0]; name = $parts[1]; is_default = ($parts[2] -eq '1'); volume = $volVal; muted = $mutVal }
            }
        }
    } catch {}
    return ,$res
}

function Get-AudioVol($deviceId = $null) {
    try {
        $v = [AudioVolHelper]::Get($deviceId)
        if ($null -ne $v -and $v.Length -ge 2) {
            return @{ volume = [int]$v[0]; muted = ($v[1] -ne 0) }
        }
    } catch {}
    return @{ volume = $null; muted = $false }
}

$script:RoutedApps = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

function Invoke-ResetAppOutputs($force = $false) {
    $targets = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($a in @($script:RoutedApps)) {
        if ($a) { [void]$targets.Add($a) }
    }
    if ($force) {
        try {
            $sessions = $mgr.GetSessions()
            foreach ($s in $sessions) {
                $appId = ($s.SourceAppUserModelId + '').Trim()
                if (-not $appId) { continue }
                $curOut = ''
                try { $curOut = [AudioVolHelper]::GetAppOutput($appId, '') } catch {}
                if ($curOut) { [void]$targets.Add($appId) }
            }
        } catch {}
    }
    $count = $targets.Count
    if ($count -eq 0 -and -not $force) {
        return [ordered]@{ ok = $true; cleared = 0 }
    }
    foreach ($a in @($targets)) {
        try { [void][AudioVolHelper]::SetAppOutput($a, '', '') } catch {}
    }
    $clearedAll = $false
    try { $clearedAll = [AudioVolHelper]::ClearAllAppOutputs() } catch {}
    $script:RoutedApps.Clear()
    return [ordered]@{ ok = $true; cleared = $count; all = $clearedAll }
}

function Invoke-MediaCmd($action, $targetApp, $positionMs, $deviceId = $null) {
    if ($action -eq 'reset_app_outputs') {
        try { [AudioMirrorHelper]::Stop() } catch {}
        return Invoke-ResetAppOutputs $true
    }
    if ($action -eq 'dual_audio') {
        $mode = ($targetApp + '').Trim().ToLowerInvariant()
        $dstId = ($deviceId + '').Trim()
        if ($mode.StartsWith('offset:')) {
            $ov = 0
            if ([int]::TryParse($mode.Substring(7), [ref]$ov)) {
                [void][AudioMirrorHelper]::SetOffsetMs($ov)
            }
            return [ordered]@{ ok = $true; handled = $true; dual_audio = (Get-DualAudioStatus) }
        }
        if ($mode -eq 'off' -or ($mode -eq 'toggle' -and [AudioMirrorHelper]::IsActive)) {
            [AudioMirrorHelper]::Stop()
            return [ordered]@{ ok = $true; handled = $true; dual_audio = (Get-DualAudioStatus) }
        }
        if ($mode.StartsWith('on:')) {
            $ov = 0
            if ([int]::TryParse($mode.Substring(3), [ref]$ov)) {
                [void][AudioMirrorHelper]::SetOffsetMs($ov)
            }
        }
        $err = [AudioMirrorHelper]::Start($dstId)
        if ($err) {
            return [ordered]@{ ok = $false; handled = $false; error = $err; dual_audio = (Get-DualAudioStatus) }
        }
        return [ordered]@{ ok = $true; handled = $true; dual_audio = (Get-DualAudioStatus) }
    }
    if ($action -eq 'audio_output') {
        $ok = $false
        $newDef = ($targetApp + '').Trim()
        try { $ok = [AudioVolHelper]::SetDefaultOutput($newDef) } catch {}
        if ($ok) {
            try { [AudioMirrorHelper]::OnDefaultChanged($newDef) } catch {}
        }
        return [ordered]@{ ok = $ok; handled = $ok; dual_audio = (Get-DualAudioStatus) }
    }
    if ($action -eq 'app_audio_output') {
        $ok = $false
        $appKey = ($targetApp + '').Trim()
        $devKey = ($deviceId + '').Trim()
        try { $ok = [AudioVolHelper]::SetAppOutput($appKey, '', $devKey) } catch {}
        if ($ok) {
            if ($devKey) { [void]$script:RoutedApps.Add($appKey) } else { [void]$script:RoutedApps.Remove($appKey) }
            return [ordered]@{ ok = $true; handled = $true; app = $targetApp; device_id = $deviceId }
        }
        return [ordered]@{ ok = $false; handled = $false; error = 'Uygulama ses çıkışı değiştirilemedi (aktif ses oturumu bulunamadı)' }
    }
    $sessions = $mgr.GetSessions()
    $target = $null
    if ($targetApp) {
        foreach ($s in $sessions) {
            if ($s.SourceAppUserModelId -eq $targetApp) { $target = $s; break }
        }
    }
    if (-not $target) {
        foreach ($s in $sessions) {
            if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $target = $s; break }
        }
    }
    if (-not $target) { $target = $mgr.GetCurrentSession() }
    if (-not $target) { return [ordered]@{ ok = $false; error = 'Aktif medya oturumu yok' } }

    $res = $false
    switch ($action) {
        'playpause' { $res = Await-Op ($target.TryTogglePlayPauseAsync()) ([bool]) }
        'next'      { $res = Await-Op ($target.TrySkipNextAsync()) ([bool]) }
        'prev'      { $res = Await-Op ($target.TrySkipPreviousAsync()) ([bool]) }
        'shuffle'   {
            $curShuf = $false
            try { $curShuf = [bool]$target.GetPlaybackInfo().IsShuffleActive } catch {}
            $res = Await-Op ($target.TryChangeShuffleActiveAsync(-not $curShuf)) ([bool])
        }
        'repeat'    {
            $curRep = 'none'
            try { $curRep = $target.GetPlaybackInfo().AutoRepeatMode.ToString().ToLowerInvariant() } catch {}
            $nextRep = switch ($curRep) {
                'none'  { [Windows.Media.MediaPlaybackAutoRepeatMode]::List }
                'list'  { [Windows.Media.MediaPlaybackAutoRepeatMode]::Track }
                default { [Windows.Media.MediaPlaybackAutoRepeatMode]::None }
            }
            $res = Await-Op ($target.TryChangeAutoRepeatModeAsync($nextRep)) ([bool])
        }
        'seek'      {
            if ($null -eq $positionMs) { return [ordered]@{ ok = $false; error = 'position_ms gerekli' } }
            $ticks = [long]([Math]::Max(0L, [long]$positionMs) * 10000L)
            $res = Await-Op ($target.TryChangePlaybackPositionAsync($ticks)) ([bool])
        }
        default     { return [ordered]@{ ok = $false; error = "Gecersiz komut: $action" } }
    }
    return [ordered]@{ ok = $true; handled = $res; app = $target.SourceAppUserModelId }
}

function Invoke-MediaOpen($targetApp, $title, $platform) {
    $a = ($targetApp + '').Trim()
    $t = ($title + '').Trim()
    $p = ($platform + '').Trim().ToLowerInvariant()
    try {
        if ([WinTitleHelper]::FindAndFocus($a, $t, $p)) {
            return [ordered]@{ ok = $true; method = 'focus' }
        }
    } catch {}
    try {
        if ($a -match 'spotify' -or $p -eq 'spotify') {
            try { Start-Process 'spotify:'; return [ordered]@{ ok = $true; method = 'uri' } } catch {}
            if ($a -match '!') { Start-Process "shell:AppsFolder\$a"; return [ordered]@{ ok = $true; method = 'aumid' } }
            Start-Process 'https://open.spotify.com'
            return [ordered]@{ ok = $true; method = 'web' }
        }
        if ($a -match '!' -or $a -match '_crx_') {
            Start-Process "shell:AppsFolder\$a"
            return [ordered]@{ ok = $true; method = 'aumid' }
        }
        if ($p -eq 'ytmusic') { Start-Process 'https://music.youtube.com'; return [ordered]@{ ok = $true; method = 'web' } }
        if ($p -eq 'youtube') { Start-Process 'https://www.youtube.com'; return [ordered]@{ ok = $true; method = 'web' } }
        if ($p -eq 'soundcloud') { Start-Process 'https://soundcloud.com'; return [ordered]@{ ok = $true; method = 'web' } }
        if ($a) {
            Start-Process $a
            return [ordered]@{ ok = $true; method = 'launch' }
        }
    } catch {
        return [ordered]@{ ok = $false; error = $_.Exception.Message }
    }
    return [ordered]@{ ok = $false; error = 'Medya uygulaması açılamadı' }
}

function Invoke-VolumeCmd($vol, $muted, $toggleMute, $deviceId = $null) {
    $lvl = -1
    if ($null -ne $vol) {
        try { $lvl = [int][Math]::Max(0, [Math]::Min(100, [int]$vol)) } catch { $lvl = -1 }
    }
    $mMode = -1
    if ($toggleMute -eq $true) {
        $mMode = 2
    } elseif ($null -ne $muted) {
        $mMode = if ([bool]$muted) { 1 } else { 0 }
    }
    $devArg = if ($deviceId) { ($deviceId + '').Trim() } else { $null }
    if (-not $devArg) { $devArg = $null }
    try {
        $v = [AudioVolHelper]::Set($lvl, $mMode, $devArg)
        if ($null -ne $v -and $v.Length -ge 2) {
            return [ordered]@{ ok = $true; volume = [int]$v[0]; muted = ($v[1] -ne 0); device_id = $devArg }
        }
    } catch {
        return [ordered]@{ ok = $false; error = $_.Exception.Message }
    }
    return [ordered]@{ ok = $false; error = 'Ses aygıtı bulunamadı' }
}

try { [AudioMirrorHelper]::RestoreIfStuckOnCable() } catch {}

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if (-not $line) { continue }
    try {
        $req = $line | ConvertFrom-Json
        if ($req.op -eq 'status') {
            $out = Get-StatusObj $req.app
        } elseif ($req.op -eq 'cmd') {
            $out = Invoke-MediaCmd $req.action $req.app $req.position_ms $req.device_id
        } elseif ($req.op -eq 'open') {
            $out = Invoke-MediaOpen $req.app $req.title $req.platform
        } elseif ($req.op -eq 'volume') {
            $out = Invoke-VolumeCmd $req.volume $req.muted $req.toggle_mute $req.device_id
        } elseif ($req.op -eq 'reset_app_outputs') {
            $out = Invoke-ResetAppOutputs ([bool]$req.force)
        } else {
            $out = [ordered]@{ ok = $false; error = 'Bilinmeyen op' }
        }
        [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 5))
    } catch {
        [Console]::Out.WriteLine((@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress))
    }
    [Console]::Out.Flush()
}
