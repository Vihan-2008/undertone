# Undertone media helper.
# Reads the Windows media session (the same one behind the volume flyout's
# media controls) and writes one JSON object per line to stdout.
# Also watches the audio outputs: which one is the Windows default (System audio
# is a loopback of that one) and which are playing sound.
# Reads commands from stdin, one per line: toggle | play | pause | next | prev | seek <milliseconds>
# Exits when stdin closes (the app quit or crashed).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime

# Core Audio through COM: the default render endpoint and each endpoint's peak meter.
$audioOk = $true
try {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace UtAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int Item(int index, out IMMDevice device);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }
  [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetAt(int i, out PropertyKey key);
    [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
  }
  [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float peak);
  }
  [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Explicit)] struct PropVariant {
    [FieldOffset(0)] public short vt;
    [FieldOffset(8)] public IntPtr p;
    [FieldOffset(16)] public IntPtr p2;
  }

  public class Output {
    public string Id;
    public string Name;
    public float Peak;
    public bool IsDefault;
  }

  public static class Outputs {
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant pv);
    static IMMDeviceEnumerator en;
    static PropertyKey nameKey = new PropertyKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };

    // Active render endpoints. Peak is the loudest of three meter reads 15 ms apart.
    public static List<Output> Read() {
      if (en == null) en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
      var list = new List<Output>();
      string defId = null;
      IMMDevice def;
      if (en.GetDefaultAudioEndpoint(0, 1, out def) == 0 && def != null) {
        def.GetId(out defId);
        Marshal.ReleaseComObject(def);
      }
      IMMDeviceCollection col;
      if (en.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) return list;
      int n;
      col.GetCount(out n);
      var meters = new List<IAudioMeterInformation>();
      for (int i = 0; i < n; i++) {
        IMMDevice d;
        if (col.Item(i, out d) != 0 || d == null) continue;
        var o = new Output();
        string id;
        d.GetId(out id);
        o.Id = id;
        o.IsDefault = id == defId;
        o.Name = NameOf(d);
        var iid = typeof(IAudioMeterInformation).GUID;
        object m;
        meters.Add(d.Activate(ref iid, 23, IntPtr.Zero, out m) == 0 ? (IAudioMeterInformation)m : null);
        list.Add(o);
        Marshal.ReleaseComObject(d);
      }
      Marshal.ReleaseComObject(col);
      for (int k = 0; k < 3; k++) {
        if (k > 0) Thread.Sleep(15);
        for (int i = 0; i < list.Count; i++) {
          float p;
          if (meters[i] != null && meters[i].GetPeakValue(out p) == 0 && p > list[i].Peak) list[i].Peak = p;
        }
      }
      foreach (var m2 in meters) if (m2 != null) Marshal.ReleaseComObject(m2);
      return list;
    }

    static string NameOf(IMMDevice d) {
      IPropertyStore ps;
      if (d.OpenPropertyStore(0, out ps) != 0 || ps == null) return "";
      try {
        PropVariant v;
        if (ps.GetValue(ref nameKey, out v) != 0) return "";
        string s = v.vt == 31 ? Marshal.PtrToStringUni(v.p) : "";
        PropVariantClear(ref v);
        return s ?? "";
      } finally { Marshal.ReleaseComObject(ps); }
    }
  }
}
'@
} catch {
  $audioOk = $false
}

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]

function Await($op, [Type]$type, [int]$timeout = 3000) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait($timeout)) { throw "timeout" }
  return $task.Result
}

function Emit($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$tManager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$tProps = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$tStream = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]
$tRAS = [Windows.Storage.Streams.IRandomAccessStream]
$tCTP = [Windows.Storage.Streams.IContentTypeProvider]
$readerCtor = [Windows.Storage.Streams.DataReader].GetConstructor([Type[]]@([Windows.Storage.Streams.IInputStream]))

try {
  $manager = Await ($tManager::RequestAsync()) $tManager 10000
} catch {
  Emit @{ type = 'error'; message = "Media session unavailable: $($_.Exception.Message)" }
  exit 1
}
Emit @{ type = 'ready' }

function Pick-Session {
  $sessions = @($manager.GetSessions())
  if ($sessions.Count -eq 0) { return $null }
  # Prefer whatever is playing; fall back to the system's current session.
  foreach ($s in $sessions) {
    try { if ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $s } } catch {}
  }
  $cur = $manager.GetCurrentSession()
  if ($cur) { return $cur }
  return $sessions[0]
}

function Read-Cover($props) {
  if (-not $props.Thumbnail) { return $null }
  $stream = Await ($props.Thumbnail.OpenReadAsync()) $tStream
  # PowerShell only sees the stream as a bare COM object, so call its
  # interface members through reflection.
  $size = [uint32]$tRAS.GetProperty('Size').GetValue($stream)
  if ($size -eq 0 -or $size -gt 8MB) { return $null }
  $inStream = $tRAS.GetMethod('GetInputStreamAt').Invoke($stream, @([uint64]0))
  $reader = $readerCtor.Invoke(@($inStream))
  $task = $asTaskGeneric.MakeGenericMethod([uint32]).Invoke($null, @($reader.LoadAsync($size)))
  if (-not $task.Wait(3000)) { return $null }
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $mime = [string]$tCTP.GetProperty('ContentType').GetValue($stream)
  if (-not $mime) { $mime = 'image/png' }
  $reader.Dispose()
  return @{ mime = $mime; data = [Convert]::ToBase64String($bytes); size = $size }
}

# Console.In.ReadLineAsync blocks in Windows PowerShell; a StreamReader over
# the raw stdin stream reads on a pool thread instead.
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
$readTask = $stdin.ReadLineAsync()
$lastKey = $null
$lastTimeline = $null
$lastStatus = $null
$coverTries = 0
$coverSize = -1
$trackChangedAt = [DateTime]::UtcNow
$session = $null
$outTick = 0
$outLast = $null
$outLoud = $false
$outLoudSeen = $false
$elseSeen = $false
$elsewhere = @()

while ($true) {
  # Commands
  while ($readTask.IsCompleted) {
    $line = $readTask.Result
    if ($null -eq $line) { exit 0 }
    $cmd = $line.Trim()
    try {
      if ($session) {
        switch ($cmd) {
          'toggle' { $null = Await ($session.TryTogglePlayPauseAsync()) ([bool]) }
          'play'   { $null = Await ($session.TryPlayAsync()) ([bool]) }
          'pause'  { $null = Await ($session.TryPauseAsync()) ([bool]) }
          'next'   { $null = Await ($session.TrySkipNextAsync()) ([bool]) }
          'prev'   { $null = Await ($session.TrySkipPreviousAsync()) ([bool]) }
          { $_ -match '^seek \d{1,9}$' } {
            $ticks = [long]$cmd.Substring(5) * 10000
            # The player's page has already moved; if the player refused, send the real place again.
            if (-not (Await ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]))) { $lastTimeline = $null }
          }
        }
      }
    } catch { Emit @{ type = 'error'; message = "Command '$cmd' failed: $($_.Exception.Message)" } }
    $readTask = $stdin.ReadLineAsync()
  }

  try {
    $session = Pick-Session
    if (-not $session) {
      if ($lastKey -ne '') {
        Emit @{ type = 'none' }
        $lastKey = ''; $lastTimeline = $null; $lastStatus = $null
      }
    } else {
      $props = Await ($session.TryGetMediaPropertiesAsync()) $tProps
      $info = $session.GetPlaybackInfo()
      $status = [string]$info.PlaybackStatus
      $key = "$($session.SourceAppUserModelId)|$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
      $changed = $key -ne $lastKey
      if ($changed) {
        $lastKey = $key
        $coverTries = 0; $coverSize = -1
        $trackChangedAt = [DateTime]::UtcNow
        Emit @{
          type = 'track'; app = [string]$session.SourceAppUserModelId
          title = [string]$props.Title; artist = [string]$props.Artist
          album = [string]$props.AlbumTitle; albumArtist = [string]$props.AlbumArtist
          canPrev = [bool]$info.Controls.IsPreviousEnabled; canNext = [bool]$info.Controls.IsNextEnabled
          canToggle = [bool]$info.Controls.IsPlayPauseToggleEnabled
        }
      }
      $tl = $session.GetTimelineProperties()
      $canSeek = [bool]$info.Controls.IsPlaybackPositionEnabled
      $tlKey = "$status|$canSeek|$($tl.Position.Ticks)|$($tl.EndTime.Ticks)|$($tl.LastUpdatedTime.UtcTicks)"
      if ($changed -or $tlKey -ne $lastTimeline) {
        $lastTimeline = $tlKey
        Emit @{
          type = 'timeline'; status = $status; canSeek = $canSeek
          position = $tl.Position.TotalSeconds; start = $tl.StartTime.TotalSeconds; end = $tl.EndTime.TotalSeconds
          updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds(); now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        }
      }
      # Apps often publish the cover a moment after the title, so look again
      # a few times after each track change.
      $age = ([DateTime]::UtcNow - $trackChangedAt).TotalMilliseconds
      if ($coverTries -lt 5 -and $age -ge (@(0, 700, 1800, 4000, 9000)[$coverTries])) {
        $coverTries++
        try {
          $cover = Read-Cover $props
          if ($cover -and $cover.size -ne $coverSize) {
            $coverSize = $cover.size
            Emit @{ type = 'cover'; key = $key; mime = $cover.mime; data = $cover.data }
          } elseif (-not $cover -and $coverTries -eq 5 -and $coverSize -lt 0) {
            Emit @{ type = 'cover'; key = $key; mime = $null; data = $null }
          }
        } catch {}
      }
    }
  } catch {
    Emit @{ type = 'error'; message = $_.Exception.Message }
    $session = $null
  }

  # Audio outputs, about once a second. Reports the default output, whether it is playing, and
  # the other outputs that play while the default is silent. Each state needs two reads in a row.
  $outTick++
  if ($audioOk -and $outTick % 3 -eq 0) {
    try {
      $outs = @([UtAudio.Outputs]::Read())
      $def = $outs | Where-Object { $_.IsDefault } | Select-Object -First 1
      # 0.01 (-40 dBFS), the same as the others: some outputs hiss at 0.003-0.004 with nothing
      # playing, and that must not count as playing or it hides sound on another output.
      $defLoud = [bool]($def -and $def.Peak -gt 0.01)
      $others = @($outs | Where-Object { -not $_.IsDefault -and $_.Peak -gt 0.01 } | ForEach-Object { $_.Name } | Sort-Object)
      $elseNow = (-not $defLoud) -and $others.Count -gt 0
      if ($defLoud -eq $outLoudSeen) { $outLoud = $defLoud }
      $outLoudSeen = $defLoud
      if ($elseNow -and $elseSeen) { $elsewhere = $others }
      elseif (-not $elseNow -and -not $elseSeen) { $elsewhere = @() }
      $elseSeen = $elseNow
      $defId = if ($def) { [string]$def.Id } else { '' }
      $defName = if ($def) { [string]$def.Name } else { '' }
      $outKey = "$defId|$outLoud|$($elsewhere -join '|')"
      if ($outKey -ne $outLast) {
        $outLast = $outKey
        Emit @{ type = 'output'; id = $defId; name = $defName; loud = $outLoud; elsewhere = @($elsewhere) }
      }
    } catch {}
  }
  Start-Sleep -Milliseconds 350
}
