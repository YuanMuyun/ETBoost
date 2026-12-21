param([string]$Action = "shot", [long]$Hwnd = 0, [string]$Out = "", [int]$X = 0, [int]$Y = 0, [string]$Cmd = "")
$ErrorActionPreference = "Stop"
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class ETWin {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  public struct POINT { public int x, y; }
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SetActiveWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId2(IntPtr h, out uint pid);
  public static string ForceFocus(IntPtr h) {
    uint pid = 0;
    uint tid = GetWindowThreadProcessId2(h, out pid);
    uint mytid = GetCurrentThreadId();
    bool att = AttachThreadInput(mytid, tid, true);
    ShowWindow(h, 9);
    System.Threading.Thread.Sleep(120);
    bool fg = SetForegroundWindow(h);
    BringWindowToTop(h);
    SetActiveWindow(h);
    IntPtr f = SetFocus(h);
    System.Threading.Thread.Sleep(200);
    AttachThreadInput(mytid, tid, false);
    IntPtr cur = GetForegroundWindow();
    return "att=" + att + " fg=" + fg + " isFg=" + (cur == h) + " focusSet=" + (f != IntPtr.Zero);
  }
  public static string RealClick(long hwnd, int cx, int cy) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) return "nowindow";
    ForceFocus(h);
    System.Threading.Thread.Sleep(150);
    POINT p; p.x = cx; p.y = cy;
    ClientToScreen(h, ref p);
    SetCursorPos(p.x, p.y);
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0001, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(80);
    mouse_event(0x0001, 1, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(80);
    mouse_event(0x0001, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(110);
    mouse_event(0x0004, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(150);
    IntPtr fg = GetForegroundWindow();
    return "rclick screen " + p.x + "," + p.y + " fgOk=" + (fg == h);
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct PINFO {
    public int pointerType; public uint pointerId; public uint frameId; public uint pointerFlags;
    public IntPtr sourceDevice; public IntPtr hwndTarget;
    public POINT ptPixelLocation; public POINT ptHimetricLocation;
    public POINT ptPixelLocationRaw; public POINT ptHimetricLocationRaw;
    public uint dwTime; public uint historyCount; public int InputState;
    public uint dwKeyStates; public ulong PerformanceCount; public int ButtonChangeType;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct RECTX { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct PTOUCH {
    public PINFO pointerInfo; public uint touchFlags; public uint touchMask;
    public RECTX rcContact; public RECTX rcContactRaw;
    public uint orientation; public uint pressure;
  }
  [DllImport("user32.dll", SetLastError = true)] public static extern bool InitializeTouchInjection(uint maxCount, uint dwMode);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool InjectTouchInput(uint count, PTOUCH[] contacts);
  public static string TouchClick(long hwnd, int cx, int cy) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) return "nowindow";
    POINT p; p.x = cx; p.y = cy;
    ClientToScreen(h, ref p);
    if (!InitializeTouchInjection(1, 1)) return "initfail " + Marshal.GetLastWin32Error();
    PTOUCH ti = new PTOUCH();
    ti.pointerInfo.pointerType = 2;
    ti.pointerInfo.pointerId = 1;
    ti.pointerInfo.pointerFlags = 0x00000002u | 0x00000004u | 0x00010000u;
    POINT q; q.x = p.x; q.y = p.y;
    ti.pointerInfo.ptPixelLocation = q;
    ti.pointerInfo.ptPixelLocationRaw = q;
    ti.pointerInfo.hwndTarget = h;
    ti.touchFlags = 0;
    ti.touchMask = 0x00000001u;
    ti.rcContact.Left = p.x - 2; ti.rcContact.Top = p.y - 2; ti.rcContact.Right = p.x + 2; ti.rcContact.Bottom = p.y + 2;
    ti.rcContactRaw = ti.rcContact;
    ti.pressure = 32000;
    if (!InjectTouchInput(1, new PTOUCH[] { ti })) return "downfail " + Marshal.GetLastWin32Error();
    System.Threading.Thread.Sleep(90);
    ti.pointerInfo.pointerFlags = 0x00000002u | 0x00040000u;
    if (!InjectTouchInput(1, new PTOUCH[] { ti })) return "upfail " + Marshal.GetLastWin32Error();
    System.Threading.Thread.Sleep(120);
    return "touch " + p.x + "," + p.y;
  }
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);
  public static string BringFront(IntPtr h) {
    TopMost(h, true);
    keybd_event(0x12, 0, 0, IntPtr.Zero);
    keybd_event(0x12, 0, 2, IntPtr.Zero);
    System.Threading.Thread.Sleep(150);
    ShowWindow(h, 9);
    System.Threading.Thread.Sleep(150);
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(400);
    IntPtr fg = GetForegroundWindow();
    return "front=" + (fg == h) + " topmost=" + ((GetWindowLong(h, -20) & 0x00000008) != 0);
  }
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  public static string ForceForeground(IntPtr h) {
    TopMost(h, true);
    IntPtr fg = GetForegroundWindow();
    uint fgT = 0; if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out fgT);
    uint myT = GetCurrentThreadId();
    bool att = false;
    if (fgT != 0 && fgT != myT) att = AttachThreadInput(fgT, myT, true);
    ShowWindow(h, 9);
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(200);
    if (att) AttachThreadInput(fgT, myT, false);
    bool top = (GetWindowLong(h, -20) & 0x00000008) != 0;
    return "fg=" + (GetForegroundWindow() == h) + " topmost=" + top + " attached=" + att;
  }
  public static void TopMost(IntPtr h, bool on) { SetWindowPos(h, on ? (IntPtr)(-1) : (IntPtr)(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }
  public static bool MoveResize(IntPtr h, int x, int y, int w, int ht) { return MoveWindow(h, x, y, w, ht, true); }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct RECT { public int L,T,R,B; }
  public static int[] Rect(long hwnd) {
    RECT r; GetWindowRect(new IntPtr(hwnd), out r);
    return new int[] { r.L, r.T, r.R - r.L, r.B - r.T };
  }
  public static List<IntPtr> Windows(uint[] pids) {
    var res = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (Array.IndexOf(pids, p) >= 0 && IsWindowVisible(h) && GetWindowTextLength(h) > 0) res.Add(h);
      return true; }, IntPtr.Zero);
    return res;
  }
  public static string Find(uint[] pids) {
    var sb = new StringBuilder();
    foreach (var h in Windows(pids)) {
      var r = Rect(h.ToInt64());
      RECT c; GetClientRect(h, out c);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      sb.AppendLine(h.ToInt64() + "|" + r[0] + "," + r[1] + "|" + r[2] + "x" + r[3] + "|client " + c.R + "x" + c.B + "|" + t.ToString());
    }
    return sb.ToString();
  }
  public static string Click(long hwnd, int x, int y) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindow(h)) return "nowindow";
    IntPtr lp = (IntPtr)((y << 16) | (x & 0xFFFF));
    SetForegroundWindow(h);
    System.Threading.Thread.Sleep(220);
    PostMessage(h, 0x0200, IntPtr.Zero, lp);
    System.Threading.Thread.Sleep(60);
    PostMessage(h, 0x0201, (IntPtr)1, lp);
    System.Threading.Thread.Sleep(90);
    PostMessage(h, 0x0202, IntPtr.Zero, lp);
    return "click " + x + "," + y;
  }
}
"@
Add-Type -TypeDefinition $src
if ($Action -eq 'exec') {
  if ($Cmd -eq "") { try { $Cmd = (Get-Content (Join-Path $PSScriptRoot 'exec.txt') -Raw -ErrorAction Stop) } catch {} }
  try {
    $res = & cmd.exe /c $Cmd 2>&1 | Out-String
  } catch { $res = "EXEC-ERR: $_" }
  if ($Out -ne "") { try { Set-Content -Path $Out -Value $res -Encoding UTF8 } catch {} }
  Write-Output $res
  exit 0
}
try { [void][ETWin]::SetProcessDPIAware() } catch {}
try { [void][ETWin]::SetProcessDpiAwareness(2) } catch {}
switch ($Action) {
  "find" {
    $pids = [uint32[]]@((Get-Process etalien -ErrorAction SilentlyContinue).Id)
    if ($pids.Count -eq 0) { "noproc" } else { [ETWin]::Find($pids) }
  }
  "shot" {
    Add-Type -AssemblyName System.Drawing
    [void][ETWin]::ShowWindow([IntPtr]$Hwnd, 9)
    Start-Sleep -Milliseconds 350
    $r = [ETWin]::Rect($Hwnd)
    if ($r[2] -le 0 -or $r[3] -le 0) { "badrect" } else {
      $bmp = New-Object System.Drawing.Bitmap($r[2], $r[3])
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $hdc = $g.GetHdc()
      $ok = [ETWin]::PrintWindow([IntPtr]$Hwnd, $hdc, 2)
      $g.ReleaseHdc($hdc)
      $g.Dispose()
      $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      "ok=$ok $($r[2])x$($r[3]) " + (Get-Item $Out).Length
    }
  }
  "capture" {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    [void][ETWin]::ShowWindow([IntPtr]$Hwnd, 9)
    [void][ETWin]::SetForegroundWindow([IntPtr]$Hwnd)
    Start-Sleep -Milliseconds 500
    $r = [ETWin]::Rect($Hwnd)
    if ($r[2] -le 0 -or $r[3] -le 0) { "badrect" } else {
      $bmp = New-Object System.Drawing.Bitmap($r[2], $r[3])
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($r[0], $r[1], 0, 0, (New-Object System.Drawing.Size($r[2], $r[3])))
      $g.Dispose()
      $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      "cap $($r[2])x$($r[3]) " + (Get-Item $Out).Length
    }
  }
  "resize" {
    [void][ETWin]::MoveResize([IntPtr]$Hwnd, $X, $Y, 1400, 900)
    Start-Sleep -Milliseconds 600
    $r = [ETWin]::Rect($Hwnd)
    "resized " + ($r -join ",")
  }
  "max" {
    [void][ETWin]::ShowWindow([IntPtr]$Hwnd, 3)
    Start-Sleep -Milliseconds 900
    $r = [ETWin]::Rect($Hwnd)
    "max " + ($r -join ",")
  }
  "touch" { [ETWin]::TouchClick([IntPtr]$Hwnd, $X, $Y) }
  "rclick" {
    [void][ETWin]::ShowWindow([IntPtr]$Hwnd, 9)
    [void][ETWin]::SetForegroundWindow([IntPtr]$Hwnd)
    Start-Sleep -Milliseconds 420
    [ETWin]::RealClick($Hwnd, $X, $Y)
  }
  "fg" { [ETWin]::BringFront([IntPtr]$Hwnd) }
  "click" { [ETWin]::Click($Hwnd, $X, $Y) }
  default { "unknown action" }
}
