param([string]$EvidenceDirectory='artifacts/catalog-verification/connected')
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $EvidenceDirectory).Path
$receipt=[ordered]@{}
$word=$doc=$excel=$book=$powerpoint=$deck=$null
try {
  $word=New-Object -ComObject Word.Application
  $word.AutomationSecurity=3
  $word.DisplayAlerts=0
  foreach($item in @('继承样式样稿','陶艺记录原稿','陶艺记录选段排版','陶艺记录选段原件副本','陶艺记录36磅原件副本','开放日参与周报')){
    $doc=$word.Documents.Open((Join-Path $root ($item+'.docx')),$false,$true)
    $doc.Repaginate()
    if($item -eq '继承样式样稿'){
      $p=$doc.Paragraphs.Item(1)
      if($p.Range.Font.Size -ne 16 -or $p.FirstLineIndent -ne 18 -or $p.Alignment -ne 2){throw 'Word sample style inheritance mismatch'}
    } elseif($item -like '陶艺记录*'){
      $p=$doc.Paragraphs | Where-Object {$_.Range.Text.StartsWith('沿器口')} | Select-Object -First 1
      $unchanged=$doc.Paragraphs | Where-Object {$_.Range.Text.StartsWith('保留釉色')} | Select-Object -First 1
      if(!$p -or !$unchanged -or $unchanged.FirstLineIndent -ne 36 -or $unchanged.Range.Characters.First.Font.Size -ne 11 -or $doc.InlineShapes.Count -ne 1 -or $doc.Hyperlinks.Count -ne 1 -or $doc.Hyperlinks.Item(1).Address -ne 'https://example.org/pottery'){throw 'Word text, other paragraph, embedded photograph or link mismatch'}
      if($item -eq '陶艺记录36磅原件副本'){
        if($p.FirstLineIndent -ne 36 -or $doc.OMaths.Count -ne 1 -or $doc.Sections.Count -ne 3){throw 'Expected exact 36 pt indent, three sections and a native equation'}
        $receipt.exactWord=@{selectedIndent=36;sections=3;equations=1}
      }
      if($item -like '陶艺记录选段*'){
        if($p.Range.Characters.First.Font.Size -ne 16 -or $p.FirstLineIndent -ne 18 -or $p.SpaceAfter -ne 12 -or $p.Alignment -ne 2){throw 'Selected paragraph did not inherit the sample in Word'}
        if($item -eq '陶艺记录选段原件副本'){
          $lastFooter=$doc.Sections.Item(3).Footers.Item(1).Range
          if($doc.Sections.Count -ne 3 -or $doc.Tables.Count -ne 1 -or !$doc.Tables.Item(1).Cell(2,2).Range.Text.Contains('半透明') -or $lastFooter.Fields.Count -ne 1 -or !$lastFooter.Fields.Item(1).Code.Text.Contains('PAGE')){throw 'Native original sections, footer fields or table changed'}
          $receipt.originalWord=@{sections=$doc.Sections.Count;tables=1;lastSectionPageField=$true;selectedSize=16;selectedIndent=18;otherSize=11;otherIndent=36;linkedText=1;images=1}
          $doc.ExportAsFixedFormat((Join-Path $root '三节原件选段核对.pdf'),17)
        } else {
        $doc.ExportAsFixedFormat((Join-Path $root '陶艺选段排版核对.pdf'),17)
        $receipt.word=@{application=$word.Version;selectedSize=16;selectedIndent=18;selectedSpaceAfter=12;selectedAlign='right';otherSize=11;otherIndent=36;hyperlinks=1;pictures=1;pages=$doc.ComputeStatistics(2)}
        }
      }
    } else {
      $text=$doc.Content.Text
      if($doc.Tables.Count -ne 1 -or $doc.InlineShapes.Count -ne 1 -or !$text.Contains('有效数值 5') -or !$text.Contains('数量 32') -or $text.Contains('私人回答') -or $text.Contains('隐私样例')){throw 'Word weekly report mismatch'}
      $receipt.weekly=@{participants=5;mean=32;nativeTableRows=$doc.Tables.Item(1).Rows.Count;chartImage=1}
    }
    $doc.Close(0);$doc=$null
  }
  $word.Quit();$word=$null
  $excel=New-Object -ComObject Excel.Application
  $excel.DisplayAlerts=$false
  $excel.AutomationSecurity=3
  $book=$excel.Workbooks.Open((Join-Path $root '登记源表.xlsx'),0,$true)
  $sheet=$book.Worksheets.Item(1)
  if($sheet.Cells.Item(5,4).Value2 -ne 40 -or $sheet.Cells.Item(5,5).HasFormula){throw 'XLSX numeric/text source changed'}
  $sheet.Name='源表'
  $pivotSheet=$book.Worksheets.Add()
  $pivotSheet.Name='透视对照'
  $cache=$book.PivotCaches().Create(1,'源表!R1C1:R5C5')
  $pivot=$cache.CreatePivotTable($pivotSheet.Range('A3'),'IndependentPivot')
  $pivot.PivotFields('组别').Orientation=1
  $pivot.PivotFields('场次').Orientation=2
  $values=$pivot.AddDataField($pivot.PivotFields('数量'),'样本均值',-4106)
  $mean=$pivot.GetPivotData('样本均值').Value2
  $first=$pivot.GetPivotData('样本均值','组别','陶艺','场次','上午').Value2
  if($mean -ne 25 -or $first -ne 25){throw 'Excel grand mean or two-dimensional cell mismatch'}
  $book.SaveAs((Join-Path $root 'Excel原生透视对照.xlsx'),51)
  $receipt.excel=@{application=$excel.Version;initialRecords=4;nativePivotGrandMean=$mean;nativePivotCell=$first;sourceCellD5=40;literalResponse=$true}
  $book.Close($false);$book=$null
  $excel.Quit();$excel=$null
  $powerpoint=New-Object -ComObject PowerPoint.Application
  $powerpoint.AutomationSecurity=3
  $deck=$powerpoint.Presentations.Open((Join-Path $root '开放日参与汇报.pptx'),-1,0,0)
  $charts=@($deck.Slides | ForEach-Object { $_.Shapes | Where-Object {$_.HasChart -eq -1} })
  if($charts.Count -ne 1){throw 'Missing editable PowerPoint chart'}
  $firstTexts=@($deck.Slides.Item(1).Shapes | Where-Object {$_.HasTextFrame -eq -1} | ForEach-Object {$_.TextFrame.TextRange.Text})
  $detailTexts=@($deck.Slides.Item(2).Shapes | Where-Object {$_.HasTextFrame -eq -1} | ForEach-Object {$_.TextFrame.TextRange.Text})
  if('32' -notin $firstTexts -or ($firstTexts -join '') -match 'T\d{2}:|23\.333333' -or '23.33' -notin $detailTexts -or '45' -notin $detailTexts){throw 'Presentation must show a readable aggregate and aligned editable figures'}
  $deck.Slides.Item(2).Export((Join-Path $root 'PowerPoint分组明细.png'),'PNG',1280,720)
  $series=$charts[0].Chart.SeriesCollection(1)
  $values=@($series.Values)
  if($values.Count -ne 2 -or [Math]::Abs([double]$values[0]-70/3) -gt 0.000001 -or [double]$values[1] -ne 45){throw ('PowerPoint chart series mismatch '+($values -join ','))}
  $deck.Slides.Item(1).Export((Join-Path $root 'PowerPoint周报对照.png'),'PNG',1280,720)
  $receipt.powerpoint=@{application=$powerpoint.Version;editableCharts=1;editableSummary=32;detailDisplay='23.33';pages=$deck.Slides.Count;groupA=$values[0];groupB=$values[1]}
  $deck.Close();$deck=$null
  $deck=$powerpoint.Presentations.Open((Join-Path $root '六条报名更新后的原演示.pptx'),-1,0,0)
  $text=@($deck.Slides.Item(1).Shapes | Where-Object {$_.HasTextFrame -eq -1} | ForEach-Object {$_.TextFrame.TextRange.Text})
  $notes=@($deck.Slides.Item(1).NotesPage.Shapes | Where-Object {$_.HasTextFrame -eq -1} | ForEach-Object {$_.TextFrame.TextRange.Text}) -join ' '
  $revisedCharts=@($deck.Slides.Item(1).Shapes | Where-Object {$_.HasChart -eq -1})
  if($deck.Slides.Count -ne 3 -or '40' -notin $text -or $notes -notmatch '策展人现场答疑用的私人讲稿' -or $revisedCharts.Count -ne 1){throw 'Updated presentation lost a slide, a value or the authored notes'}
  $updatedValues=@($revisedCharts[0].Chart.SeriesCollection(1).Values)
  if($updatedValues.Count -ne 2 -or [Math]::Abs([double]$updatedValues[0]-70/3) -gt 0.000001 -or [Math]::Abs([double]$updatedValues[1]-170/3) -gt 0.000001){throw 'Updated PowerPoint chart retained outdated data'}
  $deck.Slides.Item(1).Export((Join-Path $root 'PowerPoint六条报名.png'),'PNG',1280,720)
  $receipt.refreshedPowerPoint=@{application=$powerpoint.Version;editableSummary=40;pages=3;privateNotesRetained=$true;groupA=$updatedValues[0];groupB=$updatedValues[1]}
  [IO.File]::WriteAllText((Join-Path $root 'native.json'),($receipt | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
  Write-Output 'Verified Word, editable Excel PivotTable, and editable PowerPoint chart.'
} finally {
  if($deck){$deck.Close()};if($powerpoint -and $powerpoint.Presentations.Count -eq 0){$powerpoint.Quit()}
  if($book){$book.Close($false)};if($excel -and $excel.Workbooks.Count -eq 0){$excel.Quit()}
  if($doc){$doc.Close(0)};if($word -and $word.Documents.Count -eq 0){$word.Quit()}
}
