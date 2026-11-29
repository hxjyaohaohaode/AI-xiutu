param([string]$InputFile, [string]$OutputBook, [string]$Evidence)
$ErrorActionPreference = 'Stop'
$data = Get-Content -LiteralPath $InputFile -Raw -Encoding UTF8 | ConvertFrom-Json
$excel = New-Object -ComObject Excel.Application
$book = $null
try {
    $excel.Visible = $false
    $excel.DisplayAlerts = $false
    $excel.AutomationSecurity = 3
    $book = $excel.Workbooks.Add()
    $sheet = $book.Worksheets.Item(1)
    $sheet.Name = 'Reference'
    $sheet.Range('A1').Value2 = 'Inputs'
    $sheet.Range('B1').Value2 = 'Function'
    $sheet.Range('C1').Value2 = 'Desktop Excel'
    $sheet.Range('D1').Value2 = 'Application'
    for ($i=0; $i -lt $data.values.Count; $i++) {
        $v = $data.values[$i]
        if ($null -eq $v) { continue }
        if ($v -is [string]) { $sheet.Range('A'+($i+2)).Value2=[string]$v }
        else { $sheet.Range('A'+($i+2)).Value2=[double]$v }
    }
    $rows = @()
    for ($i=0; $i -lt $data.cases.Count; $i++) {
        $item=$data.cases[$i]
        $r=$i+2
        $sheet.Range('B'+$r).Value2=[string]$item.name
        $cell=$sheet.Range('C'+$r)
        $cell.Formula2=[string]$item.formula
        $cell.Calculate()
        $application=$sheet.Range('D'+$r)
        if($item.value -is [string]) { $application.NumberFormat='@'; $application.Value2=[string]$item.value }
        else { $application.Value2=[double]$item.value }
        $rows+=@{name=$item.name;formula=$item.formula;value=$cell.Value2;application=$item.value}
    }
    $sheet.Columns('A:D').AutoFit() | Out-Null
    $book.SaveAs($OutputBook,51)
    $json=@{version=[string]$excel.Version;build=[string]$excel.Build;cases=$rows} | ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText($Evidence,$json,[Text.UTF8Encoding]::new($false))
} finally {
    if ($book) { $book.Close($false) }
    $excel.Quit()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
}
