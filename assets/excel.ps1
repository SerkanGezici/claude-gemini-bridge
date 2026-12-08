# ADR-0005: one Excel job on the running Excel over COM (Windows PowerShell 5.1; GetActiveObject is not in PowerShell 7).
# Input: one base64 UTF-8 JSON job per stdin line. Output: one JSON line. Never starts Excel.
# Run as a plain file (-File): an encoded command line that builds code at run time is what antivirus behaviour
# detection flags (Kaspersky PDM:Trojan.Win32.Generic killed node.exe for it). ASCII only (PowerShell 5.1).
# -Warm: keep running, one job per line, each answer followed by the end mark (EXCEL-WARM-1).
param([switch]$Warm)

function Invoke-ExcelJob([string]$Job) {
  # Not $A: variable names ignore case, so a [string]$A parameter would turn the parsed $a job back into text.
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  # COM late binding passes the caller's culture as LCID: with tr-TR, NumberFormat reads "#,##0.00" as a Turkish
  # code (Windows PowerShell resets a changed thread culture after each statement). Set it with an explicit en-US LCID.
  $EnUs = [Globalization.CultureInfo]::GetCultureInfo('en-US')
  function SetEn($obj, [string]$prop, $val) { [void]$obj.GetType().InvokeMember($prop, [Reflection.BindingFlags]::SetProperty, $null, $obj, @($val), $EnUs) }
  $a = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Job)) | ConvertFrom-Json
  function Emit($o) { [Console]::Out.Write((ConvertTo-Json -InputObject $o -Depth 8 -Compress)) }
  function Rows($v, [int]$r, [int]$c) {
    $out = New-Object System.Collections.ArrayList
    if ($r * $c -eq 1) { [void]$out.Add(@(,$v)); return ,$out }
    for ($i = 1; $i -le $r; $i++) { $row = New-Object System.Collections.ArrayList
      for ($j = 1; $j -le $c; $j++) { $x = $v[$i, $j]; [void]$row.Add($x) }; [void]$out.Add(@($row)) }
    return ,$out
  }
  function Color([string]$hex) { $h = $hex.TrimStart('#'); if ($h.Length -ne 6) { throw "renk #RRGGBB olmali: $hex" }
    return [Convert]::ToInt32($h.Substring(0,2),16) + 256 * [Convert]::ToInt32($h.Substring(2,2),16) + 65536 * [Convert]::ToInt32($h.Substring(4,2),16) }
  function WorkDir([string]$sub) { $d = Join-Path ([Environment]::GetFolderPath('MyDocuments')) $a.backupFolder
    if ($sub) { $d = Join-Path $d $sub }; [void][IO.Directory]::CreateDirectory($d); return $d }
  function Stamp { (Get-Date).ToString('yyyyMMdd-HHmmss') }
  # ADR-0005 item 2: a copy before the first change to a workbook in this server's life (COM changes skip Undo).
  function Backup($wb, $res) { if (@($a.backedUp) -notcontains $wb.FullName) {
    $ext = [IO.Path]::GetExtension($wb.Name); if (-not $ext) { $ext = '.xlsx' }
    $bp = Join-Path (WorkDir 'yedek') ("{0}-{1}{2}" -f [IO.Path]::GetFileNameWithoutExtension($wb.Name), (Stamp), $ext)
    $wb.SaveCopyAs($bp); $res.backup = $bp } }
  try {
    try { $xl = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application') } catch { throw 'Excel acik degil (ya da baska bir kullanici/yonetici olarak calisiyor).' }
    $wb = $null
    if ($a.workbook) { try { $wb = $xl.Workbooks.Item([string]$a.workbook) } catch { throw "Calisma kitabi bulunamadi: $($a.workbook)" } }
    else { $wb = $xl.ActiveWorkbook }
    if (-not $wb) { throw 'Excel acik ama etkin calisma kitabi yok.' }
    $ws = $null
    if ($a.op -in @('context','read','write','format','table','view','chart','delete','insert')) {
      if ($a.sheet) { try { $ws = $wb.Worksheets.Item([string]$a.sheet) } catch { throw "Sayfa bulunamadi: $($a.sheet)" } } else { $ws = $wb.ActiveSheet }
    }
    $res = [ordered]@{ workbook = $wb.Name; full_name = $wb.FullName }
    switch ($a.op) {
      'context' {
        $res.saved_to_disk = [bool]$wb.Path; $res.unsaved_changes = -not $wb.Saved
        $res.active_sheet = $wb.ActiveSheet.Name
        $res.sheets = @(foreach ($s in $wb.Worksheets) { [ordered]@{ name = $s.Name; used_range = $s.UsedRange.Address($false, $false)
          charts = @(foreach ($co in @($s.ChartObjects())) { "$($co.Name) @ $($co.TopLeftCell.Address($false, $false))" }) } })
        try { $sel = $xl.Selection; $res.selection = $sel.Address($false, $false)
          if ($sel.Count -le 200) { $res.selection_values = Rows $sel.Value2 $sel.Rows.Count $sel.Columns.Count } } catch { $res.selection = $null }
        $u = $ws.UsedRange; $rr = [Math]::Min($u.Rows.Count, 15); $cc = [Math]::Min($u.Columns.Count, 15)
        $head = $u.Cells.Item(1,1).Resize($rr, $cc)
        $res.sheet = $ws.Name; $res.preview_range = $head.Address($false, $false); $res.preview = Rows $head.Value2 $rr $cc
      }
      'read' {
        $r = $ws.Range([string]$a.range)
        if ($r.Areas.Count -gt 1) { throw 'Tek parca aralik ver (virgulle birlesik aralik olmaz).' }
        $u = $ws.UsedRange
        if ($r.Rows.Count -ge 1048576 -or $r.Columns.Count -ge 16384) { $r = $xl.Intersect($r, $u); if (-not $r) { throw 'Aralik bos.' } }
        $n = $r.Rows.Count * $r.Columns.Count
        if ($n -gt $a.maxCells) { throw "Aralik cok buyuk ($n hucre; en cok $($a.maxCells)). Daha kucuk parcalar oku." }
        $res.sheet = $ws.Name; $res.range = $r.Address($false, $false)
        if ($a.as_text) { $out = New-Object System.Collections.ArrayList
          for ($i = 1; $i -le $r.Rows.Count; $i++) { $row = New-Object System.Collections.ArrayList
            for ($j = 1; $j -le $r.Columns.Count; $j++) { [void]$row.Add($r.Cells.Item($i,$j).Text) }; [void]$out.Add(@($row)) }
          $res.values = $out }
        elseif ($a.formulas) { $res.values = Rows $r.Formula $r.Rows.Count $r.Columns.Count }
        else { $res.values = Rows $r.Value2 $r.Rows.Count $r.Columns.Count }
      }
      'write' {
        $vals = @($a.values); $rows = $vals.Count; $cols = 0
        foreach ($v in $vals) { if (@($v).Count -gt $cols) { $cols = @($v).Count } }
        $arr = New-Object 'object[,]' $rows, $cols
        # Plain numbers (12.5) go in as numbers, formulas in English via Formula, anything else (12,5 / 30.11.2026 /
        # %20 / text) as the user would type it in Excel: FormulaLocal, the user's locale.
        $local = New-Object System.Collections.ArrayList
        $inv = [Globalization.CultureInfo]::InvariantCulture
        for ($i = 0; $i -lt $rows; $i++) { $row = @($vals[$i]); for ($j = 0; $j -lt $row.Count; $j++) {
          $sv = [string]$row[$j]
          if ($sv -match '^-?\d+(\.\d+)?([eE][-+]?\d+)?$') { $arr[$i, $j] = [double]::Parse($sv, $inv) }
          elseif ($sv -eq '' -or $sv.StartsWith('=')) { $arr[$i, $j] = $sv }
          else { $arr[$i, $j] = $sv; [void]$local.Add(@($i, $j, $sv)) } } }
        Backup $wb $res
        $t = $ws.Range([string]$a.range).Cells.Item(1,1).Resize($rows, $cols)
        $t.Formula = $arr
        foreach ($c in $local) { $t.Cells.Item($c[0] + 1, $c[1] + 1).FormulaLocal = $c[2] }
        $res.sheet = $ws.Name; $res.written = $t.Address($false, $false)
        $res.result = Rows $t.Value2 $rows $cols
      }
      'format' {
        $r = $ws.Range([string]$a.range)
        if ($a.clear_format) { [void]$r.ClearFormats() }
        if ($a.copy_format_from) {
          # Cell by cell: a source of the same shape maps one to one (E1:E5 -> F1:F5), a single cell or a
          # shorter source repeats its last row/column. Never through the clipboard (it is the user's).
          $src = $ws.Range([string]$a.copy_format_from); $sr = $src.Rows.Count; $sc = $src.Columns.Count
          for ($i = 1; $i -le $r.Rows.Count; $i++) { for ($j = 1; $j -le $r.Columns.Count; $j++) {
            $s1 = $src.Cells.Item([Math]::Min($i, $sr), [Math]::Min($j, $sc)); $d1 = $r.Cells.Item($i, $j)
            $d1.NumberFormatLocal = $s1.NumberFormatLocal; $d1.Font.Bold = $s1.Font.Bold; $d1.Font.Italic = $s1.Font.Italic
            $d1.HorizontalAlignment = $s1.HorizontalAlignment
            if ($s1.Interior.ColorIndex -eq -4142) { $d1.Interior.ColorIndex = -4142 } else { $d1.Interior.Color = $s1.Interior.Color } } } }
        if ($a.number_format) { SetEn $r 'NumberFormat' ([string]$a.number_format) }
        if ($null -ne $a.bold) { $r.Font.Bold = [bool]$a.bold }
        if ($null -ne $a.italic) { $r.Font.Italic = [bool]$a.italic }
        if ($a.font_color) { $r.Font.Color = Color $a.font_color }
        if ($a.fill_color) { if ($a.fill_color -eq 'none') { $r.Interior.ColorIndex = -4142 } else { $r.Interior.Color = Color $a.fill_color } }
        if ($a.align) { $r.HorizontalAlignment = @{ left = -4131; center = -4108; right = -4152 }[[string]$a.align] }
        if ($null -ne $a.wrap) { $r.WrapText = [bool]$a.wrap }
        if ($a.font_size) { $r.Font.Size = [double]$a.font_size }
        if ($a.font_name) { $r.Font.Name = [string]$a.font_name }
        if ($a.valign) { $r.VerticalAlignment = @{ top = -4160; center = -4108; bottom = -4107 }[[string]$a.valign] }
        if ($null -ne $a.indent) { $r.IndentLevel = [int]$a.indent }
        if ($a.row_height) { $r.RowHeight = [double]$a.row_height }
        if ($a.column_width) { $r.ColumnWidth = [double]$a.column_width }
        if ($a.border) {
          # xlEdgeLeft 7, Top 8, Bottom 9, Right 10, InsideVertical 11, InsideHorizontal 12
          $ids = @{ all = @(7,8,9,10,11,12); outline = @(7,8,9,10); inside = @(11,12); top = @(8); bottom = @(9); none = @(7,8,9,10,11,12) }[[string]$a.border]
          $wt = @{ thin = 2; medium = -4138; thick = 4 }[$(if ($a.border_weight) { [string]$a.border_weight } else { 'thin' })]
          foreach ($id in $ids) { try { $b = $r.Borders.Item($id)
            if ($a.border -eq 'none') { $b.LineStyle = -4142 } else { $b.LineStyle = 1; $b.Weight = $wt; if ($a.border_color) { $b.Color = Color $a.border_color } } } catch {} }
        }
        if ($a.autofit) { [void]$r.EntireColumn.AutoFit() }
        $res.sheet = $ws.Name; $res.formatted = $r.Address($false, $false)
      }
      'table' {
        $r = $ws.Range([string]$a.range)
        if ($r.ListObject) { throw "Aralik zaten bir tablonun parcasi: $($r.ListObject.Name)" }
        # Manual fills and font colours sit on top of a table style and hide it.
        $r.Interior.ColorIndex = -4142; $r.Font.ColorIndex = -4105
        $lo = $ws.ListObjects.Add(1, $r, [Type]::Missing, 1)
        if ($a.name) { $lo.Name = [string]$a.name }
        $lo.TableStyle = $(if ($a.style) { [string]$a.style } else { 'TableStyleMedium2' })
        if ($null -ne $a.banded_rows) { $lo.ShowTableStyleRowStripes = [bool]$a.banded_rows }
        if ($null -ne $a.filter_buttons) { $lo.ShowAutoFilterDropDown = [bool]$a.filter_buttons }
        $res.sheet = $ws.Name; $res.table = $lo.Name; $res.range = $lo.Range.Address($false, $false); $res.style = $lo.TableStyle.Name
      }
      'view' {
        $win = $null; foreach ($w in $wb.Windows) { $win = $w; break }
        if ($a.freeze) {
          if ($wb.ActiveSheet.Name -ne $ws.Name) { [void]$ws.Activate() }
          # Unfreezing keeps the split bars; drop them too so 'none' really restores the plain view.
          $win.FreezePanes = $false; $win.Split = $false
          if ($a.freeze -ne 'none') { $c = $ws.Range([string]$a.freeze); $win.SplitColumn = $c.Column - 1; $win.SplitRow = $c.Row - 1; $win.FreezePanes = $true }
          $res.freeze = [string]$a.freeze
        }
        if ($null -ne $a.gridlines) { $win.DisplayGridlines = [bool]$a.gridlines; $res.gridlines = [bool]$a.gridlines }
        $res.sheet = $ws.Name
      }
      'chart' {
        if ($a.name) { foreach ($co in @($ws.ChartObjects())) { if ($co.Name -eq [string]$a.name) { $co.Delete() } } }
        if ($a.delete) { $res.sheet = $ws.Name; $res.deleted = [string]$a.name; break }
        # Range("A1:A4,C1:C4") follows the user's list separator (";" in Turkish Excel); join the parts with Union instead.
        $parts = @(([string]$a.source).Split(',') | ForEach-Object { $ws.Range($_.Trim()) })
        $src = $parts[0]; for ($i = 1; $i -lt $parts.Count; $i++) { $src = $xl.Union($src, $parts[$i]) }
        # xlColumnClustered 51, xlColumnStacked 52, xlBarClustered 57, xlLine 4, xlLineMarkers 65, xlPie 5, xlDoughnut -4120, xlArea 1, xlXYScatter -4169
        $types = @{ column = 51; stacked_column = 52; bar = 57; line = 4; line_markers = 65; pie = 5; doughnut = -4120; area = 1; scatter = -4169 }
        $anchor = $(if ($a.position) { $ws.Range([string]$a.position) } else { $u = $ws.UsedRange; $ws.Cells.Item($u.Row, $u.Column + $u.Columns.Count + 1) })
        $co = $ws.ChartObjects().Add($anchor.Left, $anchor.Top, $(if ($a.width) { [double]$a.width } else { 480 }), $(if ($a.height) { [double]$a.height } else { 288 }))
        if ($a.name) { $co.Name = [string]$a.name }
        $ch = $co.Chart
        # Data first: an empty chart rejects some types (pie). A failed chart is removed, not left half-made.
        try {
          $ch.SetSourceData($src, $(if ($a.series_in -eq 'rows') { 1 } else { 2 }))
          $ch.ChartType = $types[$(if ($a.type) { [string]$a.type } else { 'column' })]
          if ($a.title) { $ch.HasTitle = $true; $ch.ChartTitle.Text = [string]$a.title }
          if ($a.legend -eq 'none') { $ch.HasLegend = $false }
          elseif ($a.legend) { $ch.HasLegend = $true; $ch.Legend.Position = @{ bottom = -4107; right = -4152; top = -4160; left = -4131 }[[string]$a.legend] }
          if ($a.data_labels) { $sc = $ch.SeriesCollection(); for ($i = 1; $i -le $sc.Count; $i++) { $sr = $sc.Item($i); $sr.HasDataLabels = $true
            # Pie/doughnut show shares: percentage instead of the raw value.
            if ($a.type -in @('pie', 'doughnut')) { $dl = $sr.DataLabels(); $dl.ShowPercentage = $true; $dl.ShowValue = $false } } }
        } catch { try { $co.Delete() } catch {}; throw }
        # Never on top of another chart: step right past any chart it overlaps.
        for ($n = 0; $n -lt 20; $n++) {
          $hit = $null
          foreach ($o in @($ws.ChartObjects())) { if ($o.Name -ne $co.Name -and $co.Left -lt $o.Left + $o.Width -and $o.Left -lt $co.Left + $co.Width -and $co.Top -lt $o.Top + $o.Height -and $o.Top -lt $co.Top + $co.Height) { $hit = $o; break } }
          if (-not $hit) { break }
          $co.Left = $hit.Left + $hit.Width + 12
        }
        $res.sheet = $ws.Name; $res.chart = $co.Name; $res.covers = "$($co.TopLeftCell.Address($false, $false)):$($co.BottomRightCell.Address($false, $false))"; $res.series = $ch.SeriesCollection().Count
      }
      'delete' {
        $r = $ws.Range([string]$a.range)
        if ($r.Areas.Count -gt 1) { throw 'Tek parca aralik ver (virgulle birlesik aralik olmaz).' }
        Backup $wb $res
        $full = ([string]$a.range) -match '^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}$|^\$?\d+:\$?\d+$'
        $res.deleted = $r.Address($false, $false)
        # xlShiftToLeft -4159, xlShiftUp -4162
        if ($full) { [void]$r.Delete() } else { [void]$r.Delete($(if ($a.shift -eq 'up') { -4162 } else { -4159 })) }
        $u = $ws.UsedRange; $res.sheet = $ws.Name; $res.used_range = $u.Address($false, $false)
        $hc = [Math]::Min($u.Columns.Count, 15); $res.first_row = Rows $u.Cells.Item(1,1).Resize(1, $hc).Value2 1 $hc
      }
      'insert' {
        $r = $ws.Range([string]$a.range)
        if ($r.Areas.Count -gt 1) { throw 'Tek parca aralik ver (virgulle birlesik aralik olmaz).' }
        Backup $wb $res
        $full = ([string]$a.range) -match '^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}$|^\$?\d+:\$?\d+$'
        # xlShiftToRight -4161, xlShiftDown -4121; xlFormatFromLeftOrAbove 0
        if ($full) { [void]$r.Insert([Type]::Missing, 0) } else { [void]$r.Insert($(if ($a.shift -eq 'down') { -4121 } else { -4161 }), 0) }
        $res.inserted = $ws.Range([string]$a.range).Address($false, $false); $res.sheet = $ws.Name; $res.used_range = $ws.UsedRange.Address($false, $false)
      }
      'add_sheet' {
        $s = $wb.Worksheets.Add([Type]::Missing, $wb.Worksheets.Item($wb.Worksheets.Count)); $s.Name = [string]$a.name
        $res.added = $s.Name
      }
      'save_copy' {
        $p = [string]$a.path
        if (-not $p) { $fn = [string]$a.file_name
          if (-not $fn) { $ext = [IO.Path]::GetExtension($wb.Name); if (-not $ext) { $ext = '.xlsx' }
            $fn = "{0}-{1}{2}" -f [IO.Path]::GetFileNameWithoutExtension($wb.Name), (Stamp), $ext }
          $p = Join-Path (WorkDir '') $fn }
        $wb.SaveCopyAs($p); $res.saved_copy = $p
      }
    }
    Emit $res
  } catch {
    $m = $_.Exception.Message
    if ($m -match '0x800A03EC') { $m = 'Excel bu islemi reddetti (0x800A03EC): aralik, bicim kodu ya da deger gecersiz. Bu adim UYGULANMADI.' }
    if ($m -match '0x800AC472|0x8001010A') { $m = 'Excel su an mesgul (hucre duzenleniyor ya da bir pencere acik). Excel''de Esc''e basip tekrar dene.' }
    Emit ([ordered]@{ error = $m })
  }
}

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
if ($Warm) {
  while ($true) {
    $l = [Console]::In.ReadLine(); if ($null -eq $l) { break }
    try { Invoke-ExcelJob $l.Trim() } catch { [Console]::Out.Write('{"error":"excel: beklenmeyen hata"}') }
    [Console]::Out.Write("`n@@EXCEL-END@@`n"); [Console]::Out.Flush()
  }
} else {
  Invoke-ExcelJob ([Console]::In.ReadLine().Trim())
}
