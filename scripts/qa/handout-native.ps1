param([string]$EvidenceDirectory='artifacts/catalog-verification/depth',[switch]$CheckExport)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $EvidenceDirectory).Path
$app=$file=$null
try {
    if ($CheckExport) {
        $app=New-Object -ComObject PowerPoint.Application
        $app.AutomationSecurity=3
        $file=$app.Presentations.Open((Join-Path $root '讲义转成的演示.pptx'),-1,0,0)
        if ($file.Slides.Count -ne 2){throw 'Expected two slides'}
        $first=$file.Slides.Item(1);$second=$file.Slides.Item(2)
        $text1=@($first.Shapes | Where-Object {$_.HasTextFrame -and $_.TextFrame.HasText} | ForEach-Object {$_.TextFrame.TextRange.Text})
        $text2=@($second.Shapes | Where-Object {$_.HasTextFrame -and $_.TextFrame.HasText} | ForEach-Object {$_.TextFrame.TextRange.Text})
        $pictures=@($first.Shapes | Where-Object {$_.Type -eq 13})
        $note1=$first.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text
        $note2=$second.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text
        if ($text1 -notcontains '观察器形' -or $text2 -notcontains '记录釉色' -or $pictures.Count -ne 1 -or -not $note1.Contains('沿器口比较曲线') -or -not $note2.Contains('先请同学描述观察结果。')){throw 'Native editable text, picture or private notes changed'}
        if ($first.Background.Fill.ForeColor.RGB -ne (23 + 42*256 + 50*65536) -or $first.Background.Fill.ForeColor.RGB -ne $second.Background.Fill.ForeColor.RGB){throw 'Selected dark color theme did not reach PowerPoint'}
        $receipt=@{application='Microsoft PowerPoint';version=$app.Version;pages=2;editableText=$true;nativePictures=$pictures.Count;notes=$true;sourceFirstPage=$true;theme=$true}
        $name='讲义转演示-native.json'
    } else {
        $app=New-Object -ComObject Word.Application
        $app.AutomationSecurity=3;$app.DisplayAlerts=0
        $file=$app.Documents.Open((Join-Path $root '陶艺观察讲义.docx'),$false,$true)
        $file.Repaginate()
        $paragraph=$file.Paragraphs.Item(2)
        if ($file.InlineShapes.Count -ne 1 -or $file.Paragraphs.Item(1).OutlineLevel -ne 1 -or $file.Paragraphs.Item(4).OutlineLevel -ne 1 -or $paragraph.FirstLineIndent -ne 36 -or $paragraph.Range.Font.Size -ne 11 -or $file.ComputeStatistics(2) -ne 1){throw 'Word headings, photograph, paragraph format or pagination changed'}
        $file.ExportAsFixedFormat((Join-Path $root '陶艺观察讲义.pdf'),17)
        $receipt=@{application='Microsoft Word';version=$app.Version;nativePictures=1;headings=2;pages=1;bodyPointSize=11;firstLinePoints=36}
        $name='讲义原稿-native.json'
    }
    [IO.File]::WriteAllText((Join-Path $root $name),($receipt|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
    Write-Output ('Verified '+$name)
} finally {
    if ($file){if($CheckExport){$file.Close()}else{$file.Close(0)}}
    if ($app){if($CheckExport){if($app.Presentations.Count -eq 0){$app.Quit()}}else{if($app.Documents.Count -eq 0){$app.Quit()}};[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)}
}
