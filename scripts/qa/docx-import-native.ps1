param([string]$EvidenceDirectory='artifacts/catalog-verification/office-native', [switch]$CheckExport)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $EvidenceDirectory).Path
$word=$doc=$null
try {
    $word=New-Object -ComObject Word.Application
    $word.AutomationSecurity=3
    $word.DisplayAlerts=0
    if ($CheckExport) {
        $doc=$word.Documents.Open((Join-Path $root '外部配图文档追加后.docx'),$false,$true)
    } else {
        $doc=$word.Documents.Add()
        $doc.Content.Text="陶艺记录`r实拍图在此段之后。`r"
        $end=$doc.Content.End-1
        $at=$doc.Range($end,$end)
        $photo=$doc.InlineShapes.AddPicture((Join-Path $root '陶艺原图.png'),$false,$true,$at)
        $photo.Width=216
        $photo.Height=144
        $source=Join-Path $root '外部配图文档.docx'
        $doc.SaveAs2($source,16)
        $doc.Close(0)
        $doc=$word.Documents.Open($source,$false,$true)
    }
    $expected=if ($CheckExport) {2} else {1}
    if ($doc.InlineShapes.Count -ne $expected -or -not $doc.Content.Text.Contains('实拍图在此段之后。')) {throw 'Word text or inline images missing'}
    $file=if ($CheckExport) {'docx-roundtrip-native.json'} else {'docx-source-native.json'}
    $result=@{inlinePictures=$doc.InlineShapes.Count;paragraphs=$doc.Paragraphs.Count;version=[string]$word.Version}
    [IO.File]::WriteAllText((Join-Path $root $file),($result|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
    Write-Output ('Word verified text and embedded pictures: '+$file)
} finally {
    if ($doc) {$doc.Close(0)}
    if ($word) {if ($word.Documents.Count -eq 0) {$word.Quit()}; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word)}
}
