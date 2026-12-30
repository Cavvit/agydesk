<#
.SYNOPSIS
    AgyDesk icin haftalik / aralikli kararli GitHub Release paketi olusturur.
.EXAMPLE
    .\scripts\Yeni_Surum_Yayinla.ps1 -Version "2.1.0" -Notes "- Birlesik temalar`n- Kurulum sihirbazi"
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version,

    [string]$Notes = "Performans, tema ve kararlılık iyileştirmeleri.",
    [switch]$SkipBuild,
    [switch]$Publish
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$CargoToml = Join-Path $RepoRoot "src-rust\Cargo.toml"
$Tag = "v$Version"

Write-Host "=== AgyDesk Surum Yayinlayici ($Tag) ===" -ForegroundColor Cyan

# 1. Cargo.toml surumunu guncelle
$cargoRaw = Get-Content $CargoToml -Raw
$cargoNew = [regex]::Replace($cargoRaw, '(?m)^version\s*=\s*"[^"]+"', "version = `"$Version`"", 1)
if ($cargoNew -ne $cargoRaw) {
    Set-Content -Path $CargoToml -Value $cargoNew -NoNewline
    Write-Host "[1/4] Cargo.toml -> version = $Version" -ForegroundColor Green
} else {
    Write-Host "[1/4] Cargo.toml zaten $Version" -ForegroundColor Yellow
}

# 2. Release build (AgyDesk + agydesk-guard + agydesk-mem + agydesk-notify)
if (-not $SkipBuild) {
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    Write-Host "[2/4] Rust release derleniyor (AgyDesk, agydesk-guard, agydesk-mem, agydesk-notify)..." -ForegroundColor Cyan
    & cargo build --manifest-path $CargoToml --release --bin AgyDesk --bin agydesk-guard --bin agydesk-mem --bin agydesk-notify
    if ($LASTEXITCODE -ne 0) { throw "Cargo build basarisiz oldu!" }
} else {
    Write-Host "[2/4] Build atlandi (-SkipBuild)" -ForegroundColor Yellow
}

$BuiltExe = Join-Path $RepoRoot "src-rust\target\release\AgyDesk.exe"
$BuiltGuardExe = Join-Path $RepoRoot "src-rust\target\release\agydesk-guard.exe"
$BuiltMemExe = Join-Path $RepoRoot "src-rust\target\release\agydesk-mem.exe"
$BuiltNotifyExe = Join-Path $RepoRoot "src-rust\target\release\agydesk-notify.exe"
if (-not (Test-Path $BuiltExe)) { throw "Bulunamadi: $BuiltExe" }
if (-not (Test-Path $BuiltGuardExe)) { throw "Bulunamadi: $BuiltGuardExe" }
if (-not (Test-Path $BuiltMemExe)) { throw "Bulunamadi: $BuiltMemExe" }
if (-not (Test-Path $BuiltNotifyExe)) { throw "Bulunamadi: $BuiltNotifyExe" }

# 3. Temiz dagitim ZIP paketi olustur (kisisel notes/ ve agydesk.db haric)
$DistDir = Join-Path $RepoRoot "dist"
$StageDir = Join-Path $DistDir "AgyDesk-$Tag-win64"
$ZipPath = Join-Path $DistDir "AgyDesk-$Tag-win64.zip"

if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

Copy-Item $BuiltExe (Join-Path $StageDir "AgyDesk.exe")
Copy-Item $BuiltGuardExe (Join-Path $StageDir "agydesk-guard.exe")
Copy-Item $BuiltMemExe (Join-Path $StageDir "agydesk-mem.exe")
Copy-Item $BuiltNotifyExe (Join-Path $StageDir "agydesk-notify.exe")
$DllPath = Join-Path $RepoRoot "WebView2Loader.dll"
if (Test-Path $DllPath) { Copy-Item $DllPath (Join-Path $StageDir "WebView2Loader.dll") }
Copy-Item (Join-Path $RepoRoot "README.md") (Join-Path $StageDir "README.md")
Copy-Item (Join-Path $RepoRoot "frontend") (Join-Path $StageDir "frontend") -Recurse
$SmtcSrc = Join-Path $RepoRoot "backend\smtc_worker.ps1"
if (Test-Path $SmtcSrc) {
    $StageBackend = Join-Path $StageDir "backend"
    New-Item -ItemType Directory -Path $StageBackend -Force | Out-Null
    Copy-Item $SmtcSrc (Join-Path $StageBackend "smtc_worker.ps1")
}

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -CompressionLevel Optimal
Remove-Item $StageDir -Recurse -Force
Write-Host "[3/4] Paket hazir: $ZipPath" -ForegroundColor Green

# 4. GitHub Release yayinla (gh varsa dogrudan, yoksa rehber ver)
$ghCmd = Get-Command gh -ErrorAction SilentlyContinue
if ($Publish -and $ghCmd) {
    Write-Host "[4/4] GitHub Release ($Tag) yayinlaniyor..." -ForegroundColor Cyan
    & gh release create $Tag $ZipPath --title "AgyDesk $Tag" --notes $Notes
    if ($LASTEXITCODE -ne 0) { throw "gh release create basarisiz!" }
    Write-Host "Tamamlandi! Kullanicilar 3 gun icinde (veya manuel kontrolde) $Tag bildirimini alacak." -ForegroundColor Green
} else {
    Write-Host "[4/4] Yayinlamak icin:" -ForegroundColor Yellow
    if ($ghCmd) {
        Write-Host "  gh release create $Tag `"$ZipPath`" --title `"AgyDesk $Tag`" --notes `"$Notes`""
    } else {
        Write-Host "  1) https://github.com/Cavvit/agydesk/releases/new adresini ac"
        Write-Host "  2) Tag: $Tag | Baslik: AgyDesk $Tag"
        Write-Host "  3) $ZipPath dosyasini surukleyip birak ve 'Publish release' de."
    }
}
