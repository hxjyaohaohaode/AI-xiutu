param([string]$EvidenceDirectory='artifacts/catalog-verification/depth',[switch]$CheckExport)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $EvidenceDirectory).Path
$ppt=$deck=$null
try {
    $ppt=New-Object -ComObject PowerPoint.Application
    $ppt.AutomationSecurity=3
    $ppt.DisplayAlerts=1
    if (-not $CheckExport) {
        $deck=$ppt.Presentations.Add(0)
        $deck.PageSetup.SlideWidth=960
        $deck.PageSetup.SlideHeight=540
        foreach ($i in 1,2) {
            $slide=$deck.Slides.Add($i,12)
            $slide.FollowMasterBackground=0
            $slide.Background.Fill.ForeColor.RGB=16118265
            $title=$slide.Shapes.AddTextbox(1,60,55,750,100)
            $title.TextFrame.TextRange.Text=if ($i -eq 1) {'陶艺开放日'} else {'报名与时间'}
            $title.TextFrame.TextRange.Font.Size=46
            $accent=$slide.Shapes.AddShape(1,62,180,350,36)
            $accent.Fill.ForeColor.RGB=6054457
            if ($i -eq 1) {
                $caption=$slide.Shapes.AddTextbox(1,62,295,700,70)
                $caption.TextFrame.TextRange.Text='周六 14:00   陶艺工作室'
                $caption.TextFrame.TextRange.Font.Size=22
                $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text='仅讲者阅读的开场提示'
                $seq=$slide.TimeLine.MainSequence
                $e=$seq.AddEffect($title,10,0,1)
                $e.Timing.Duration=.8
                $e.Timing.TriggerDelayTime=.25
                $e=$seq.AddEffect($accent,1,0,2)
                $e=$seq.AddEffect($accent,10,0,3)
                $e.Exit=-1
                $e.Timing.Duration=.6
                $e.Timing.TriggerDelayTime=.15
                $slide.SlideShowTransition.EntryEffect=1793
                $slide.SlideShowTransition.Speed=2
            }
        }
        $file=Join-Path $root '桌面原稿动画.pptx'
        $deck.SaveAs($file,24)
        $deck.Close();$deck=$null
    } else { $file=Join-Path $root '编辑后动画.pptx' }
    $deck=$ppt.Presentations.Open($file,-1,0,0)
    if($deck.Slides.Count -ne 2){throw 'Slide count changed'}
    $slide=$deck.Slides.Item(1)
    $sequence=$slide.TimeLine.MainSequence
    $expected=if($CheckExport){4}else{3}
    if($sequence.Count -ne $expected){throw "Expected $expected native effects, found $($sequence.Count)"}
    $effects=@()
    foreach($i in 1..$sequence.Count) {
        $fx=$sequence.Item($i)
        $effects += [ordered]@{id=[int]$fx.EffectType;exit=[bool]$fx.Exit;trigger=[int]$fx.Timing.TriggerType;duration=[math]::Round([double]$fx.Timing.Duration,3);delay=[math]::Round([double]$fx.Timing.TriggerDelayTime,3);shape=[int]$fx.Shape.Id}
    }
    if($effects[0].id -ne 10 -or $effects[0].trigger -ne 1 -or $effects[0].exit -or $effects[0].delay -ne .25){throw 'First entrance changed'}
    $duration=if($CheckExport){1.2}else{.8}
    if($effects[0].duration -ne $duration -or $effects[1].id -ne 1 -or $effects[1].trigger -ne 2 -or $effects[2].trigger -ne 3 -or -not $effects[2].exit -or $effects[2].duration -ne .6 -or $effects[2].delay -ne .15){throw 'Native effects do not match timing and triggers'}
    if($effects[1].shape -ne $effects[2].shape -or $effects[0].shape -eq $effects[1].shape){throw 'Wrong native targets'}
    if($CheckExport -and ($effects[3].shape -ne $effects[0].shape -or $effects[3].id -ne 10 -or $effects[3].duration -ne .6 -or $effects[3].trigger -ne 3 -or -not $effects[3].exit)){throw 'Animation brush lost the target or its effect'}
    if($slide.SlideShowTransition.EntryEffect -ne 1793){throw 'Fade through black changed'}
    if($CheckExport) {
        $second=$deck.Slides.Item(2).SlideShowTransition
        if ($second.EntryEffect -eq 0 -or $second.EntryEffect -eq 1793 -or -not [bool]$second.AdvanceOnTime -or [math]::Abs($second.AdvanceTime-7.5) -gt .02){throw 'Second slide lost its individual transition or advance timing'}
    }
    $memo=$slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text
    if(-not $memo.Contains('仅讲者阅读')){throw 'Speaker notes lost'}
    $receipt=[ordered]@{application='Microsoft PowerPoint';version=[string]$ppt.Version;file=[IO.Path]::GetFileName($file);nativeEffects=$effects;entryEffect=[int]$slide.SlideShowTransition.EntryEffect;notes=$true;slideCount=$deck.Slides.Count}
    if($CheckExport){$receipt.secondTransition=[int]$second.EntryEffect;$receipt.secondAdvanceSeconds=$second.AdvanceTime}
    $name=if($CheckExport){'native-roundtrip.json'}else{'native-source.json'}
    [IO.File]::WriteAllText((Join-Path $root $name),($receipt|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
    Write-Output ('Desktop PowerPoint verified '+$sequence.Count+' effects, targets, transitions and speaker notes.')
} finally {
    if($deck){$deck.Close()}
    if($ppt){if($ppt.Presentations.Count -eq 0){$ppt.Quit()};[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ppt)}
}
