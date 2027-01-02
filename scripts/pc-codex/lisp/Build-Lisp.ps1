# Build the Korean ZYXCAD AX 2026 edition. Run locally on Windows.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
$out = [System.IO.Path]::GetFullPath($Destination)
if ([IO.Path]::GetExtension($out) -ne '.lsp') { throw 'Specify a new .lsp file.' }
$utf8 = [System.Text.UTF8Encoding]::new($false,$true)
$korean = [System.Text.Encoding]::GetEncoding(949,[System.Text.EncoderFallback]::ExceptionFallback,[System.Text.DecoderFallback]::ExceptionFallback)
$parts = foreach ($name in 'geometry.lsp','commands.lsp','clean.lsp','rooms611.lsp','spline613.lsp','curve612.lsp','blocks612.lsp','clip613.lsp','xref613.lsp','detect611.lsp','sync612.lsp','general611.lsp') {
  [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot $name),$utf8).Replace("`r`n","`n")
}
$content = ($parts -join "`n").Replace("`n","`r`n")
$bytes = $korean.GetBytes($content)
$stream = [System.IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
Get-FileHash -LiteralPath $out
