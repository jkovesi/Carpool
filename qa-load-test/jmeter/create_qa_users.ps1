# Telekocsi - QA tesztfiokok letrehozasa a JMeter terheleses teszthez
#
# A users.csv (es ha van, booking_users.csv) minden soranak fiokot hoz letre
# a Supabase Admin API-val, megerositett e-maillel (levelet NEM kuld).
# A mar letezo fiokokat kihagyja.
#
# Futtatas a qa-load-test\jmeter mappabol:
#   powershell -ExecutionPolicy Bypass -File .\create_qa_users.ps1
#
# A service_role kulcsot a script bekeri, nem menti sehova.
# Helye: Supabase Dashboard -> Project Settings -> API Keys -> service_role / secret.

param(
    [string[]]$CsvFiles = @("users.csv", "booking_users.csv"),
    [string]$SupabaseHost = "yctezzkwrzncgsvzhbjk.supabase.co"
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$secure = Read-Host "service_role (secret) kulcs" -AsSecureString
$key = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if ([string]::IsNullOrWhiteSpace($key)) { Write-Host "Nincs kulcs, kilepek."; exit 1 }

$key = $key.Trim()
# Uj tipusu kulcs (sb_secret_...): csak az apikey fejlecben mehet, Bearer-kent nem.
# Regi JWT service_role kulcs: apikey + Bearer.
$headers = @{ "apikey" = $key }
if (-not $key.StartsWith("sb_secret_")) { $headers["Authorization"] = "Bearer $key" }
# A PowerShell 5.1 alap User-Agentje "Mozilla/5.0 ..." -> a Supabase bongeszonek nezi
# es tiltja a secret kulcsot. Ezert sajat User-Agentet kuldunk.
$ua = "telekocsi-qa-script/1.0"
$url = "https://$SupabaseHost/auth/v1/admin/users"

$created = 0; $skipped = 0; $failed = 0; $n = 0
foreach ($csv in $CsvFiles) {
    if (-not (Test-Path $csv)) { Write-Host "($csv nincs meg, kihagyva)"; continue }
    foreach ($row in Import-Csv $csv) {
        $email = "$($row.email)".Trim()
        $password = "$($row.password)".Trim()
        if ($email -eq "" -or $email -eq "email") { continue }
        if ($password.Length -lt 6) { Write-Host "HIBA  $email - hianyzo/rovid jelszo a CSV-ben"; $failed++; continue }
        $n++
        # Profil-ellenorzes: username ^[A-Za-z0-9._-]{3,30}$, nev 2-100, telefon 9-15 szamjegy
        $local = ($email.Split("@")[0]) -replace "[^A-Za-z0-9._-]", "_"
        $username = ("QA_" + $local)
        if ($username.Length -gt 30) { $username = $username.Substring(0, 30) }
        $body = @{
            email         = $email
            password      = $password
            email_confirm = $true
            user_metadata = @{
                username  = $username
                full_name = "QA Teszt $n"
                phone     = ("+36 30 000 {0:D4}" -f $n)
            }
        } | ConvertTo-Json -Depth 4
        try {
            Invoke-RestMethod -Method Post -Uri $url -Headers $headers -UserAgent $ua `
                -ContentType "application/json; charset=utf-8" `
                -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
            Write-Host "OK    $email  (felhasznalonev: $username)"
            $created++
        } catch {
            $msg = $_.ErrorDetails.Message
            $status = 0
            if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
            if ($status -eq 422 -or $msg -match "already|exists|registered") {
                Write-Host "MAR VAN  $email"
                $skipped++
            } else {
                Write-Host "HIBA  $email - HTTP $status $msg"
                $failed++
            }
        }
    }
}
$key = $null
Write-Host ""
Write-Host "Kesz: $created letrehozva, $skipped mar letezett, $failed hiba."
