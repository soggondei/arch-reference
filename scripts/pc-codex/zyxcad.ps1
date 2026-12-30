# Windows PowerShell 5.1, STA. A single request on stdin, UTF-8 JSON lines on stdout.
# Attach only to an existing instance. Never open files, run commands or change selection.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

function Write-CadRecord([System.Collections.IDictionary]$record) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $record -Compress -Depth 8))
    [Console]::Out.Flush()
}

function Stop-CadRead([string]$code) {
    Write-CadRecord @{kind='error'; code=$code}
    exit 1
}

function Test-CadName([string]$name) {
    return ($name.Length -le 255 -and $name -match '^[^\\/:*?"<>|\x00-\x1f]+\.dwg\z')
}

function Get-CadVariable($document, [string]$key) {
    # Some CAD releases do not expose every variable through ActiveX.
    try { return $document.GetVariable($key) } catch { return $null }
}

function Get-CadStamp($document) {
    $unitCode = Get-CadVariable $document 'INSUNITS'
    return @{
        units = if ($null -ne $unitCode) { [int]$unitCode } else { $null }
        modified = Get-CadVariable $document 'DBMOD'
        seed = (Get-CadVariable $document 'HANDSEED') -join ','
        saved = [bool]$document.Saved
        modelCount = [int]$document.ModelSpace.Count
    }
}

function Assert-CadSnapshot {
    if (-not [string]::Equals([string]$doc.Name, $name, [StringComparison]::Ordinal) -or
        [int]$objects.Count -ne $total) { Stop-CadRead 'changed' }
    if ($selection -and (-not $doc.Active -or [int]$doc.ActiveSpace -ne 1 -or
        [int]$doc.PickfirstSelectionSet.Count -ne $total)) { Stop-CadRead 'changed' }
    $next = Get-CadStamp $doc
    foreach ($key in $stamp.Keys) {
        if ($stamp[$key] -cne $next[$key]) { Stop-CadRead 'changed' }
    }
}

function Get-CadText([string]$text) {
    # Keep source labels. Neither evaluate field expressions nor expose paths.
    if ($text -match '%<|[A-Za-z]:[\\/]|\\\\|://') { return '' }
    $text = $text -replace '\\S2\^\s*;', ([char]178).ToString()
    $text = $text -creplace '\\[AaCcFfHhQqTtWp][^;\\]{0,255};', ''
    $text = $text -creplace '\\[LlOoKk]|%%[uUoO]|[{}]', ''
    $text = $text -creplace '\\[PX~]|[\x00-\x1f]', ' '
    if ($text.Contains('\') -or $text.Contains('%%')) { return '' }
    return $text.Trim()
}

try {
    $line = [Console]::ReadLine()
    if (-not $line -or $line.Length -gt 4096) { Stop-CadRead 'read' }
    $request = ConvertFrom-Json -InputObject $line
    if ($request.op -cnotin @('list','scan')) { Stop-CadRead 'read' }
    try { $app = [Runtime.InteropServices.Marshal]::GetActiveObject('ZYXCAD.Application') }
    catch { Stop-CadRead 'offline' }
    $docs = $app.Documents
    $count = [int]$docs.Count
    $listing = $request.op -ceq 'list'
    $name = [string]$request.name
    $scope = [string]$request.scope
    if (-not $listing -and ((-not (Test-CadName $name)) -or $scope -cnotin @('model','selection'))) {
        Stop-CadRead 'read'
    }
    $doc = $null
    $names = [Collections.Generic.List[object]]::new()
    for ($i = 0; $i -lt $count; $i++) {
        $candidate = $docs.Item($i)
        $title = [string]$candidate.Name
        if (-not (Test-CadName $title)) { continue }
        if ($listing) { $names.Add(@{name=$title}) }
        elseif ([string]::Equals($title, $name, [StringComparison]::Ordinal)) {
            if ($null -ne $doc) { Stop-CadRead 'missing' }
            $doc = $candidate
        }
    }
    if ($listing) {
        $active = ''
        if ($count) {
            $title = [string]$app.ActiveDocument.Name
            if (Test-CadName $title) { $active = $title }
        }
        Write-CadRecord @{kind='list'; active=$active; documents=$names.ToArray()}
        exit 0
    }
    if ($null -eq $doc) { Stop-CadRead 'missing' }
    $selection = $scope -ceq 'selection'
    $model = $doc.ModelSpace
    $objects = $model
    if ($selection) {
        # ZcActiveSpace.zcModelSpace = 1. Never create or modify a selection set.
        if (-not $doc.Active -or [int]$doc.ActiveSpace -ne 1) { Stop-CadRead 'selection' }
        $modelId = [long]$model.ObjectID
        if ($modelId -eq 0) { Stop-CadRead 'selection' }
        $objects = $doc.PickfirstSelectionSet
    }
    $total = [int]$objects.Count
    if ($total -le 0) {
        if ($selection) { Stop-CadRead 'selection' }
        Stop-CadRead 'empty'
    }
    if ($total -gt 100000) { Stop-CadRead 'limit' }
    $stamp = Get-CadStamp $doc
    Write-CadRecord @{kind='begin'; name=$name; scope=$scope; total=$total; units=$stamp.units}

    # EntityType values in ZyxSoft.ZyxCAD.Interop 2026. 3D polylines (2), arcs,
    # open curves, block definitions and external references are not boundaries.
    $types = @{8='circle'; 16='ellipse'; 17='hatch'; 21='text'; 23='polyline'
        24='polyline'; 28='region'; 32='text'}
    $classTypes = @{circle='circle'; ellipse='ellipse'; hatch='hatch'; text='text'
        mtext='text'; polyline='polyline'; lwpolyline='polyline'; '2dpolyline'='polyline'; region='region'}
    $shapes = [Collections.Generic.List[object]]::new()
    $texts = [Collections.Generic.List[object]]::new()
    $selectedHandles = [Collections.Generic.List[string]]::new()
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $failed = $omitted = $skippedOpen = $chars = 0
    $pulse = [Diagnostics.Stopwatch]::StartNew()
    $snapshot = [Diagnostics.Stopwatch]::StartNew()
    for ($i = 0; $i -lt $total; $i++) {
        if ($i -gt 0 -and ($i % 30 -eq 0 -or $pulse.ElapsedMilliseconds -ge 2000)) {
            Write-CadRecord @{kind='progress'; processed=$i}
            $pulse.Restart()
        }
        if ($snapshot.ElapsedMilliseconds -ge 12000) {
            Assert-CadSnapshot
            $snapshot.Restart()
        }
        $entity = $objects.Item($i)
        if ($selection) {
            if ([long]$entity.OwnerID -ne $modelId) { Stop-CadRead 'selection' }
            $handle = [string]$entity.Handle
            $selectedHandles.Add($handle)
        }
        try {
            $entityCode = [int]$entity.EntityType
            $type = $types[$entityCode]
            if ($entityCode -eq 0) {
                $class = [string]$entity.ObjectName -replace '^(Ac|Zc|Zx|Od)Db', ''
                $type = $classTypes[$class]
            }
            if (-not $type) { continue }
            if ($type -eq 'polyline') {
                $closed = $entity.Closed
                if ($closed -isnot [bool]) { $failed++; continue }
                if (-not $closed) { $skippedOpen++; continue }
            } elseif ($type -eq 'ellipse') {
                $start = $entity.StartParameter
                $end = $entity.EndParameter
                if ($null -eq $start -or $null -eq $end) { $failed++; continue }
                $delta = [double]$end - [double]$start
                if (-not ([Math]::Abs($delta - 2 * [Math]::PI) -lt 1e-10)) { $skippedOpen++; continue }
            }
            if ($type -eq 'text') {
                if ($texts.Count -ge 6000) { $omitted++; continue }
                $raw = [string]$entity.TextString
                if ($raw.Length -gt 512) { $omitted++; continue }
                $label = Get-CadText $raw
                if (-not $label -or $chars + $label.Length -gt 1000000) { $omitted++; continue }
            } else {
                if ($shapes.Count -ge 10000) { $omitted++; continue }
                # CAD computes curved segments and native region/hatch islands.
                $area = [double]$entity.Area
                if (-not ($area -gt 0) -or [double]::IsInfinity($area)) { $failed++; continue }
            }
            if (-not $selection) { $handle = [string]$entity.Handle }
            $layer = [string]$entity.Layer
            if ($handle -notmatch '^[0-9a-f]{1,32}\z' -or -not $layer -or $layer.Length -gt 255) {
                $failed++; continue
            }
            if (-not $seen.Add($handle)) { Stop-CadRead 'changed' }
            if ($type -eq 'text') {
                $chars += $label.Length
                $texts.Add(@{handle=$handle; layer=$layer; text=$label})
            } else {
                $shape = @{handle=$handle; layer=$layer; type=$type; area=$area}
                # The XY extents are for a local locator only. Never infer area from them.
                try {
                    $lo = $hi = $null
                    $null = $entity.GetBoundingBox([ref]$lo, [ref]$hi)
                    if ($lo.Length -ge 2 -and $hi.Length -ge 2 -and
                        $lo[0] -lt $hi[0] -and $lo[1] -lt $hi[1] -and
                        [Math]::Abs([double]$lo[0]) -lt 1e18 -and [Math]::Abs([double]$lo[1]) -lt 1e18 -and
                        [Math]::Abs([double]$hi[0]) -lt 1e18 -and [Math]::Abs([double]$hi[1]) -lt 1e18) {
                        $shape.bounds = @([double]$lo[0],[double]$lo[1],[double]$hi[0],[double]$hi[1])
                    }
                } catch { } # A missing locator does not invalidate the native Area.
                $shapes.Add($shape)
            }
        } catch {
            if ($_.Exception.GetBaseException().HResult -in @(-2147418111,-2147417846)) { Stop-CadRead 'busy' }
            $failed++
        }
    }
    Assert-CadSnapshot
    if ($selection) {
        # Replacing a selection with another of equal size leaves Count unchanged.
        $current = $doc.PickfirstSelectionSet
        for ($i = 0; $i -lt $total; $i++) {
            if ([string]$current.Item($i).Handle -cne $selectedHandles[$i]) { Stop-CadRead 'changed' }
            if ($pulse.ElapsedMilliseconds -ge 2000) {
                Write-CadRecord @{kind='progress'; processed=$total}
                $pulse.Restart()
            }
        }
        Assert-CadSnapshot
    }
    Write-CadRecord @{kind='result'; name=$name; scope=$scope; total=$total; units=$stamp.units
        shapes=$shapes.ToArray(); texts=$texts.ToArray()
        skippedOpen=$skippedOpen; failed=$failed; omitted=$omitted}
} catch {
    if ($_.Exception.GetBaseException().HResult -in @(-2147418111,-2147417846)) { Stop-CadRead 'busy' }
    Stop-CadRead 'read'
}
