param([string]$EvidenceDirectory = 'artifacts/catalog-verification/office-native', [switch]$CheckExport)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $EvidenceDirectory).Path
$image = Join-Path $root '陶艺原图.png'
$source = Join-Path $root '外部已有演示.pptx'
$record = [ordered]@{}
$ppt = $deck = $null
try {
    $ppt = New-Object -ComObject PowerPoint.Application
    $ppt.AutomationSecurity = 3
    $ppt.DisplayAlerts = 1
    if ($CheckExport) {
        $deck = $ppt.Presentations.Open((Join-Path $root '外部演示原位修图后.pptx'),-1,0,0)
    } else {
        $deck = $ppt.Presentations.Add(0)
        $deck.PageSetup.SlideWidth = 720
        $deck.PageSetup.SlideHeight = 405
        foreach ($n in 1,2) {
            $slide = $deck.Slides.Add($n,12)
            $label = $slide.Shapes.AddTextbox(1,36,20,600,40)
            $label.TextFrame.TextRange.Text = "陶艺工作坊 第 $n 页"
            $label.TextFrame.TextRange.Font.Size = 24
            $rect = $slide.Shapes.AddShape(1,36,80,35,155)
            $rect.Fill.ForeColor.RGB = 9980973
            $photo = $slide.Shapes.AddPicture($image,0,-1,108,95,330,220)
            $photo.AlternativeText = '陶艺原图'
            if ($n -eq 1) {
                $photo.Rotation = 12
                $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = '仅供演讲者核对陶艺流程'
            }
        }
        $deck.SaveAs($source,24)
        $deck.Close()
        $deck = $ppt.Presentations.Open($source,-1,0,0)
    }
    if ($deck.Slides.Count -ne 2) {throw 'Expected two slides'}
    $frames = @()
    foreach ($n in 1,2) {
        $slide = $deck.Slides.Item($n)
        $pics = @($slide.Shapes | Where-Object {$_.Type -eq 13})
        if ($pics.Count -ne 1) {throw "Expected one editable picture on slide $n"}
        $picture = $pics[0]
        $angle = if ($n -eq 1) {12} else {0}
        if ([Math]::Abs($picture.Rotation-$angle) -gt .05) {throw 'Rotation changed'}
        $normalizedX = [double]$picture.Left/[double]$deck.PageSetup.SlideWidth
        $normalizedY = [double]$picture.Top/[double]$deck.PageSetup.SlideHeight
        $normalizedW = [double]$picture.Width/[double]$deck.PageSetup.SlideWidth
        $normalizedH = [double]$picture.Height/[double]$deck.PageSetup.SlideHeight
        if ([Math]::Abs($normalizedX-108/720) -gt .002 -or [Math]::Abs($normalizedY-95/405) -gt .002 -or [Math]::Abs($normalizedW-330/720) -gt .002 -or [Math]::Abs($normalizedH-220/405) -gt .002) {throw 'Native image frame changed'}
        $frames += @{slide=$n;leftRatio=$normalizedX;topRatio=$normalizedY;widthRatio=$normalizedW;heightRatio=$normalizedH;rotation=$picture.Rotation;shapes=$slide.Shapes.Count}
    }
    $note = $deck.Slides.Item(1).NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text
    if (-not $note.Contains('仅供演讲者核对陶艺流程')) {throw 'Speaker notes lost'}
    $record.speakerNotes = $true
    $record.version = [string]$ppt.Version
    $record.frames = $frames
    $file = if ($CheckExport) {'pptx-roundtrip-native.json'} else {'pptx-source-native.json'}
    [IO.File]::WriteAllText((Join-Path $root $file),($record | ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
    Write-Output ('PowerPoint verified two editable pictures on separate slides: '+$file)
} finally {
    if ($deck) { $deck.Close() }
    if ($ppt) { if ($ppt.Presentations.Count -eq 0) {$ppt.Quit()}; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ppt) }
}
