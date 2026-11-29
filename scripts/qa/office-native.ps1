param([string]$EvidenceDirectory = 'artifacts/catalog-verification')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $EvidenceDirectory).Path
$source = Join-Path $root 'office'
$output = Join-Path $root 'office-native'
[void][IO.Directory]::CreateDirectory($output)
$record = [ordered]@{}
$xl = $book = $word = $doc = $ppt = $deck = $reopened = $null
try {
    $xl = New-Object -ComObject Excel.Application
    $xl.DisplayAlerts = $false
    $xl.AutomationSecurity = 3
    $book = $xl.Workbooks.Open((Join-Path $source '公式列与河流图.xlsx'), 0, $true)
    $sheet = $book.Worksheets.Item(1)
    $cell = $sheet.Range('C3')
    $xl.CalculateFull()
    if ($cell.Formula -ne '=SUM(B2:B3)' -or [double]$cell.Value2 -ne 27) { throw 'Excel reference did not match' }
    $record.Excel = @{version=[string]$xl.Version; build=[string]$xl.Build; value=[double]$cell.Value2; formula=$cell.Formula; sheets=$book.Worksheets.Count}
    $book.Close($false)
    $book = $null
    $word = New-Object -ComObject Word.Application
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    $doc = $word.Documents.Open((Join-Path $source '同步验收.docx'), $false, $true)
    $content = $doc.Content.Text
    foreach ($key in @('同步验收','乙稿','甲稿','在线文字','离线文字','回执中断')) {
        if (-not $content.Contains($key)) { throw ('Word text missing '+$key) }
    }
    $record.Word = @{version=[string]$word.Version; build=[string]$word.Build; paragraphs=$doc.Paragraphs.Count; inlineShapes=$doc.InlineShapes.Count; concurrentTextPreserved=$true}
    $doc.Close(0)
    $doc = $null
    $ppt = New-Object -ComObject PowerPoint.Application
    $ppt.DisplayAlerts = 1
    $ppt.AutomationSecurity = 3
    $deck = $ppt.Presentations.Open((Join-Path $source '自由排版验收.pptx'), -1, 0, 0)
    if ($deck.Slides.Count -ne 2) { throw 'PowerPoint slide count changed' }
    $label = @($deck.Slides.Item(1).Shapes | Where-Object { $_.HasTextFrame -and $_.TextFrame.HasText -and $_.TextFrame.TextRange.Text.Contains('画布位置保留') })[0]
    if ($null -eq $label -or [Math]::Abs($label.Rotation-12) -gt .05) { throw 'PowerPoint editable shape geometry changed' }
    $deck.Slides.Item(1).Export((Join-Path $output 'PowerPoint演示第一页.png'),'PNG',1280,720)
    $expectedText = [string]$label.TextFrame.TextRange.Text
    $roundTrip = Join-Path $output 'PowerPoint另存验证.pptx'
    $deck.SaveCopyAs($roundTrip, 24)
    $reopened = $ppt.Presentations.Open($roundTrip, -1, 0, 0)
    $copy = @($reopened.Slides.Item(1).Shapes | Where-Object { $_.HasTextFrame -and $_.TextFrame.HasText -and $_.TextFrame.TextRange.Text -eq $expectedText })[0]
    if ($null -eq $copy -or [Math]::Abs($copy.Width - $label.Width) -gt .05 -or [Math]::Abs($copy.Rotation - $label.Rotation) -gt .05) { throw 'PowerPoint save and reopen changed the shape' }
    $record.PowerPoint = @{version=[string]$ppt.Version; build=[string]$ppt.Build; slides=$deck.Slides.Count; shapeText=$expectedText; left=[double]$label.Left; width=[double]$label.Width; rotation=[double]$label.Rotation; reopened=$true}
    [IO.File]::WriteAllText((Join-Path $output 'results.json'), ($record | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
    Write-Output 'Excel, Word and PowerPoint opened the application exports; native formula, collaborative text and editable slide geometry verified.'
} finally {
    if ($reopened) { $reopened.Close() }
    if ($deck) { $deck.Close() }
    if ($ppt) { if ($ppt.Presentations.Count -eq 0) { $ppt.Quit() }; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ppt) }
    if ($doc) { $doc.Close(0) }
    if ($word) { if ($word.Documents.Count -eq 0) { $word.Quit() }; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) }
    if ($book) { $book.Close($false) }
    if ($xl) { if ($xl.Workbooks.Count -eq 0) { $xl.Quit() }; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($xl) }
}
