# DICTATE-2: streaming microphone recorder for live dictation (16 kHz, mono, 16-bit PCM).
# Protocol (one line each way): stdin "start" -> stdout "STARTED <mmresult>", then "PCM <base64>" every ~100 ms;
# stdin "stop" -> the remaining audio, then "END". stdin "TYPE <base64 utf-8>" types the text into the foreground
# window (SendInput, Unicode), then "TYPED". stdin closed -> exit. Errors: "ERR <text>".
# Windows waveIn API with polled buffers (no callbacks into PowerShell). ASCII only (PowerShell 5.1).
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class GkRec {
    [StructLayout(LayoutKind.Sequential)]
    struct WaveFormat { public ushort Tag, Channels; public uint Rate, BytesPerSec; public ushort Align, Bits, Size; }
    [StructLayout(LayoutKind.Sequential)]
    struct WaveHdr { public IntPtr Data; public uint Length, Recorded; public IntPtr User; public uint Flags, Loops; public IntPtr Next, Reserved; }

    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInOpen(out IntPtr h, int dev, ref WaveFormat f, IntPtr cb, IntPtr inst, int flags);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, int size);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, int size);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, int size);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInStart(IntPtr h);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInReset(IntPtr h);
    [DllImport("winmm.dll", SetLastError = true)] static extern int waveInClose(IntPtr h);

    const int WAVE_MAPPER = -1, WHDR_DONE = 1, BUFFERS = 8, BYTES = 3200; // 8 x 100 ms
    static readonly int HdrSize = Marshal.SizeOf(typeof(WaveHdr));
    static readonly int FlagsOff = (int)Marshal.OffsetOf(typeof(WaveHdr), "Flags");
    static readonly int RecOff = (int)Marshal.OffsetOf(typeof(WaveHdr), "Recorded");
    static readonly object Gate = new object();
    static TextWriter Out;
    static IntPtr Dev = IntPtr.Zero;
    static IntPtr[] Hdrs;
    static Thread Pump;
    static volatile bool Stopping;
    static int Cur;

    [StructLayout(LayoutKind.Sequential)]
    struct KeybdInput { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct MouseInput { public int Dx, Dy; public uint Data, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion { [FieldOffset(0)] public MouseInput Mi; [FieldOffset(0)] public KeybdInput Ki; }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint Type; public InputUnion U; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, Input[] inputs, int size);

    public static int KeyDelayMs = 20; // Notepad: 8 ms lost a letter, 15 and 25 ms were exact (2 runs each)
    // Types text as Unicode key events into whatever window has the focus (no clipboard, any keyboard layout).
    public static string Type(string text) {
        text = text.Replace("\r", "").Replace("\n", " ");
        if (text.Length == 0) return "TYPED 0";
        // One key (down + up) per call with a short pause: Windows 11 Notepad repeats and drops characters
        // (and shows "?") when a whole sentence arrives as one burst; browsers and terminals did not.
        int size = Marshal.SizeOf(typeof(Input));
        for (int i = 0; i < text.Length; i++) {
            var pair = new Input[2];
            pair[0] = new Input { Type = 1, U = new InputUnion { Ki = new KeybdInput { Scan = text[i], Flags = 4 } } };
            pair[1] = new Input { Type = 1, U = new InputUnion { Ki = new KeybdInput { Scan = text[i], Flags = 4 | 2 } } };
            uint sent = SendInput(2, pair, size);
            if (sent != 2) return "ERR SendInput at " + i + "/" + text.Length + " error " + Marshal.GetLastWin32Error();
            Thread.Sleep(KeyDelayMs);
        }
        return "TYPED " + text.Length;
    }

    public static void Emit(string line) { lock (Gate) { var o = Out ?? Console.Out; o.WriteLine(line); o.Flush(); } }

    public static int Start(TextWriter output) {
        Out = output;
        if (Dev != IntPtr.Zero) return 0;
        var f = new WaveFormat { Tag = 1, Channels = 1, Rate = 16000, BytesPerSec = 32000, Align = 2, Bits = 16, Size = 0 };
        int r = waveInOpen(out Dev, WAVE_MAPPER, ref f, IntPtr.Zero, IntPtr.Zero, 0);
        if (r != 0) { Dev = IntPtr.Zero; return r; }
        Hdrs = new IntPtr[BUFFERS];
        for (int i = 0; i < BUFFERS; i++) {
            var h = new WaveHdr { Data = Marshal.AllocHGlobal(BYTES), Length = BYTES };
            Hdrs[i] = Marshal.AllocHGlobal(HdrSize);
            Marshal.StructureToPtr(h, Hdrs[i], false);
            waveInPrepareHeader(Dev, Hdrs[i], HdrSize);
            waveInAddBuffer(Dev, Hdrs[i], HdrSize);
        }
        Stopping = false;
        Cur = 0;
        r = waveInStart(Dev);
        if (r != 0) { Close(); return r; }
        Pump = new Thread(Loop) { IsBackground = true };
        Pump.Start();
        return 0;
    }

    static bool Drain(int i) {
        if ((Marshal.ReadInt32(Hdrs[i], FlagsOff) & WHDR_DONE) == 0) return false;
        int n = Marshal.ReadInt32(Hdrs[i], RecOff);
        if (n > 0) {
            var buf = new byte[n];
            Marshal.Copy(Marshal.ReadIntPtr(Hdrs[i]), buf, 0, n);
            Emit("PCM " + Convert.ToBase64String(buf));
        }
        return true;
    }

    static void Loop() {
        while (!Stopping) {
            if (Drain(Cur)) {
                Marshal.WriteInt32(Hdrs[Cur], RecOff, 0);
                Marshal.WriteInt32(Hdrs[Cur], FlagsOff, Marshal.ReadInt32(Hdrs[Cur], FlagsOff) & ~WHDR_DONE);
                waveInAddBuffer(Dev, Hdrs[Cur], HdrSize);
                Cur = (Cur + 1) % BUFFERS;
            } else Thread.Sleep(10);
        }
    }

    public static void Stop() {
        if (Dev == IntPtr.Zero) { Emit("END"); return; }
        Stopping = true;
        Pump.Join();
        waveInReset(Dev); // marks every queued buffer done, partial ones included
        // Buffers come back in queue order, starting where the pump stopped.
        for (int k = 0; k < BUFFERS; k++) Drain((Cur + k) % BUFFERS);
        Close();
        Emit("END");
    }

    static void Close() {
        for (int k = 0; k < BUFFERS; k++) {
            waveInUnprepareHeader(Dev, Hdrs[k], HdrSize);
            Marshal.FreeHGlobal(Marshal.ReadIntPtr(Hdrs[k]));
            Marshal.FreeHGlobal(Hdrs[k]);
        }
        waveInClose(Dev);
        Dev = IntPtr.Zero;
    }
}
'@
$out = [Console]::Out
while ($true) {
    $l = [Console]::In.ReadLine()
    if ($null -eq $l) { break }
    try {
        if ($l -eq 'start') { $r = [GkRec]::Start($out); [GkRec]::Emit("STARTED $r") }
        elseif ($l -eq 'stop') { [GkRec]::Stop() }
        elseif ($l.StartsWith('TYPE ')) { $t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($l.Substring(5))); [GkRec]::Emit([GkRec]::Type($t)) }
    } catch { [GkRec]::Emit('ERR ' + ($_.Exception.Message -replace '[\r\n]+', ' ')) }
}
