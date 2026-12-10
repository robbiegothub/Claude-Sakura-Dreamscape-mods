// Windows has no scripting door into the Apple Music app. What it has is the
// system's own media controls (the ones behind the keyboard's media keys and
// the volume flyout): any player that registers there can be read and told to
// play, pause, skip or seek. So on Windows this mod has the song and those
// controls, and nothing of the library.
//
// One PowerShell script, given to Windows PowerShell as it stands. What is
// asked arrives on stdin as plain words (never joined into the script), and
// one line of JSON comes back in the shape the macOS bridge answers in.
// `sources` lists every player Windows has in its media controls, so a
// person can see why the Apple Music app was not found.
const LINES = [
  `$ErrorActionPreference='Stop';`,
  `[Console]::OutputEncoding=[Text.Encoding]::UTF8;`,
  `$ask=@([Console]::In.ReadToEnd().Trim() -split ' ');`,
  `$verb=$ask[0];`,
  `try {`,
  `Add-Type -AssemblyName System.Runtime.WindowsRuntime;`,
  `$asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1;`,
  `function Wait-Op($op,$type) { $task=$asTask.MakeGenericMethod($type).Invoke($null,@($op)); [void]$task.Wait(5000); $task.Result };`,
  `$kind=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime];`,
  `$all=@((Wait-Op ($kind::RequestAsync()) $kind).GetSessions());`,
  `$sources=@($all | ForEach-Object { [string]$_.SourceAppUserModelId });`,
  `$s=$all | Where-Object { $_.SourceAppUserModelId -match 'AppleMusic|iTunes' } | Select-Object -First 1;`,
  `if ($null -eq $s) { @{ running=$false; sources=$sources } | ConvertTo-Json -Compress; exit };`,
  `$done=$true;`,
  `switch ($verb) {`,
  `'status' { }`,
  `'play' { $done=Wait-Op ($s.TryPlayAsync()) ([bool]) }`,
  `'pause' { $done=Wait-Op ($s.TryPauseAsync()) ([bool]) }`,
  `'next' { $done=Wait-Op ($s.TrySkipNextAsync()) ([bool]) }`,
  `'previous' { $done=Wait-Op ($s.TrySkipPreviousAsync()) ([bool]) }`,
  `'seek' { $done=Wait-Op ($s.TryChangePlaybackPositionAsync([long]([double]$ask[1]*10000000))) ([bool]) }`,
  `default { throw ('unknown verb ' + $verb) }`,
  `};`,
  `if (-not $done) { throw 'the Apple Music app did not take that' };`,
  `if ($verb -ne 'status') { Start-Sleep -Milliseconds 400 };`,
  `$out=@{ running=$true; sources=$sources; state='stopped' };`,
  `$status=[string]$s.GetPlaybackInfo().PlaybackStatus;`,
  `if ($status -eq 'Playing') { $out.state='playing' } elseif ($status -eq 'Paused') { $out.state='paused' };`,
  `$props=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime];`,
  `$p=Wait-Op ($s.TryGetMediaPropertiesAsync()) $props;`,
  `if ($null -ne $p -and $p.Title) {`,
  `$artist=[string]$p.Artist; $album=[string]$p.AlbumTitle;`,
  // The Apple Music app files 'artist — album' under the artist, with no album of its own.
  `$cut=$artist.IndexOf(' ' + [char]0x2014 + ' ');`,
  `if ($album -eq '' -and $cut -gt 0) { $album=$artist.Substring($cut+3); $artist=$artist.Substring(0,$cut) };`,
  `$t=$s.GetTimelineProperties();`,
  `$place=$t.Position.TotalMilliseconds; $end=$t.EndTime.TotalMilliseconds;`,
  // The place is as of the last report: a playing song has moved on since.
  `if ($out.state -eq 'playing' -and $t.LastUpdatedTime.Year -gt 2000) { $place=$place + ([DateTimeOffset]::UtcNow - $t.LastUpdatedTime).TotalMilliseconds };`,
  `if ($end -gt 0 -and $place -gt $end) { $place=$end };`,
  `$out.song=@{ id=([string]$p.Title + '|' + $artist); title=[string]$p.Title; artist=$artist; album=$album; durationMs=[long]$end; favorited=$false; available=$true };`,
  `$out.positionMs=[long]$place`,
  `};`,
  `$out | ConvertTo-Json -Compress -Depth 4`,
  `} catch { @{ running=$true; error=[string]$_.Exception.Message } | ConvertTo-Json -Compress }`,
]

/** One line, with no double quote in it: it travels as a single argument. */
export const WINDOWS_BRIDGE = LINES.join(' ')

/** How the script is started: Windows PowerShell, which every Windows has. */
export const WINDOWS_ARGV = ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_BRIDGE] as const
