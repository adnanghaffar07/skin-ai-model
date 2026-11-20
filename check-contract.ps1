$ErrorActionPreference = 'Continue'
$base = if ($env:BASE_URL) { $env:BASE_URL.TrimEnd("/") } else { "http://127.0.0.1:$env:PORT" }
$key = $env:AI_SERVICE_KEY
$up = $false
for ($i = 0; $i -lt 15; $i++) {
  try { $r = Invoke-WebRequest -Uri "$base/healthz" -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $up = $true; break } } catch { Start-Sleep -Seconds 1 }
}
if (-not $up) { Write-Host "SERVICE DID NOT START (no /healthz after 30 s)"; exit 1 }
Write-Host "service is up"

function Call($label, $file, $hdr) {
  $body = Get-Content $file -Raw
  $sw = [Diagnostics.Stopwatch]::StartNew()
  try {
    $r = Invoke-WebRequest -Uri "$base/v1/recommendations" -Method POST -ContentType "application/json" -Headers $hdr -Body $body -UseBasicParsing -TimeoutSec 40
    $code = [int]$r.StatusCode; $text = $r.Content
  } catch {
    $code = [int]$_.Exception.Response.StatusCode
    $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream()); $text = $sr.ReadToEnd()
  }
  $sw.Stop()
  Write-Host ("{0}: HTTP {1} in {2} ms" -f $label, $code, $sw.ElapsedMilliseconds)
  if ($code -eq 200) {
    $j = $text | ConvertFrom-Json
    Write-Host ("   basis={0} confidence={1} products={2} refer_to_professional={3}" -f $j.analysis.basis, $j.confidence, @($j.products).Count, $j.safety.refer_to_professional)
    Write-Host ("   model_version={0}" -f $j.model_version)
    Write-Host ("   limitations: {0}" -f ($j.limitations -join ' | '))
    $j.products | ForEach-Object { Write-Host ("   - {0} | {1} ({2}) | {3} {4} | stock={5} | ingredients={6} | {7}" -f $_.category, $_.name, $_.brand, $_.price.amount, $_.price.currency, $_.in_stock, $(if ($_.ingredients) { $_.ingredients.Count } else { 'unknown' }), $_.url); Write-Host ("       picture: {0}" -f $(if ($_.image_url) { $_.image_url } else { 'NONE' })) }
  } else { Write-Host "   $text" }
  return $text
}
$ok = @{ Authorization = "Bearer $key" }
$null = Call "1 scan:null, right key (expect 200)" "docs/examples/scan-null.request.json" $ok
$null = Call "2 scan:findings, right key (expect 200)" "docs/examples/scan-findings.request.json" $ok
$null = Call "3 wrong key (expect 401)" "docs/examples/scan-null.request.json" @{ Authorization = "Bearer wrong-key" }
$null = Call "4 no key (expect 401)" "docs/examples/scan-null.request.json" @{}
$t = Call "5 same request_id again (expect 200, same answer)" "docs/examples/scan-null.request.json" $ok
