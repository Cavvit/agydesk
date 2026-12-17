# Registers per-extension ProgIDs for AgyDesk so each file type keeps its own
# recognizable file-type icon instead of showing the AgyDesk app icon everywhere.
$ErrorActionPreference = "Stop"

$rootDir = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $rootDir "AgyDesk.exe"
$iconDir = Join-Path $rootDir "assets\file-icons"
$cmd = "`"$exe`" `"%1`""

function Resolve-AgyIcon([string]$icoName, [string]$fallback) {
    $custom = Join-Path $iconDir $icoName
    if (Test-Path $custom) { return "$custom,0" }
    return $fallback
}

# Dynamically locate installed icon sources as fallbacks if custom AgyDesk .ico assets are missing
$wpsIconDll = Get-ChildItem "$env:LOCALAPPDATA\Kingsoft\WPS Office\*\office6\wpsofficeicon.dll" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
$wpsPhotoDll = Get-ChildItem "$env:LOCALAPPDATA\Kingsoft\WPS Office\*\office6\addons\photo\photo.dll" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
$edgeRootExe = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$edgeExe = if (Test-Path $edgeRootExe) { $edgeRootExe } else {
    Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\*\msedge.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
$officeDir = Get-ChildItem "C:\Program Files\Microsoft Office\root\vfs\Windows\Installer\*" -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName "wordicon.exe") } | Select-Object -First 1 -ExpandProperty FullName
$wordIco = if ($officeDir) { Join-Path $officeDir "wordicon.exe" } else { $null }
$pptIco  = if ($officeDir) { Join-Path $officeDir "pptico.exe" } else { $null }
$xlIco   = if ($officeDir) { Join-Path $officeDir "xlicons.exe" } else { $null }
$mdIco = "$env:LOCALAPPDATA\Programs\Obsidian\resources\md.ico"

$pdfFallback  = if ($wpsIconDll)  { "$wpsIconDll,13" } elseif ($edgeExe) { "$edgeExe,11" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$mdFallback   = if (Test-Path $mdIco) { $mdIco } else { "%SystemRoot%\System32\imageres.dll,-102" }
$docxFallback = if ($wordIco)     { "$wordIco,13" } elseif ($wpsIconDll) { "$wpsIconDll,37" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$pptxFallback = if ($pptIco)      { "$pptIco,10" }  elseif ($wpsIconDll) { "$wpsIconDll,38" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$xlsxFallback = if ($xlIco)       { "$xlIco,1" }    elseif ($wpsIconDll) { "$wpsIconDll,39" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$csvFallback  = if ($xlIco)       { "$xlIco,15" }   elseif ($wpsIconDll) { "$wpsIconDll,18" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$pngFallback  = if ($wpsPhotoDll) { "$wpsPhotoDll,5" }  else { "%SystemRoot%\System32\imageres.dll,-72" }
$jpgFallback  = if ($wpsPhotoDll) { "$wpsPhotoDll,4" }  else { "%SystemRoot%\System32\imageres.dll,-72" }
$webpFallback = if ($wpsPhotoDll) { "$wpsPhotoDll,13" } else { "%SystemRoot%\System32\imageres.dll,-72" }
$gifFallback  = if ($wpsPhotoDll) { "$wpsPhotoDll,2" }  else { "%SystemRoot%\System32\imageres.dll,-72" }

$pdfIcon  = Resolve-AgyIcon "agydesk_pdf.ico"  $pdfFallback
$mdIcon   = Resolve-AgyIcon "agydesk_md.ico"   $mdFallback
$txtIcon  = Resolve-AgyIcon "agydesk_txt.ico"  "%SystemRoot%\System32\imageres.dll,-102"
$docxIcon = Resolve-AgyIcon "agydesk_docx.ico" $docxFallback
$pptxIcon = Resolve-AgyIcon "agydesk_pptx.ico" $pptxFallback
$xlsxIcon = Resolve-AgyIcon "agydesk_xlsx.ico" $xlsxFallback
$csvIcon  = Resolve-AgyIcon "agydesk_csv.ico"  $csvFallback
$htmlIcon = Resolve-AgyIcon "agydesk_html.ico" "%SystemRoot%\System32\shell32.dll,-220"
$jsonIcon = Resolve-AgyIcon "agydesk_json.ico" "%SystemRoot%\System32\imageres.dll,-102"
$pngIcon  = Resolve-AgyIcon "agydesk_png.ico"  $pngFallback
$jpgIcon  = Resolve-AgyIcon "agydesk_jpg.ico"  $jpgFallback
$webpIcon = Resolve-AgyIcon "agydesk_webp.ico" $webpFallback
$gifIcon  = Resolve-AgyIcon "agydesk_gif.ico"  $gifFallback
$svgIcon  = Resolve-AgyIcon "agydesk_svg.ico"  "%SystemRoot%\System32\imageres.dll,-72"

$progIds = @{
    "AgyDesk.PDF"  = @{ Name = "PDF Belgesi";           Icon = $pdfIcon;  Exts = @(".pdf") }
    "AgyDesk.MD"   = @{ Name = "Markdown Belgesi";      Icon = $mdIcon;   Exts = @(".md", ".markdown") }
    "AgyDesk.TXT"  = @{ Name = "Metin Belgesi";         Icon = $txtIcon;  Exts = @(".txt") }
    "AgyDesk.DOCX" = @{ Name = "Word Belgesi";          Icon = $docxIcon; Exts = @(".docx", ".doc") }
    "AgyDesk.PPTX" = @{ Name = "PowerPoint Sunusu";     Icon = $pptxIcon; Exts = @(".pptx", ".ppt", ".ppsx") }
    "AgyDesk.XLSX" = @{ Name = "Excel Çalışma Kitabı";  Icon = $xlsxIcon; Exts = @(".xlsx", ".xls", ".xlsm") }
    "AgyDesk.CSV"  = @{ Name = "CSV Dosyası";           Icon = $csvIcon;  Exts = @(".csv") }
    "AgyDesk.HTML" = @{ Name = "HTML Belgesi";          Icon = $htmlIcon; Exts = @(".html", ".htm") }
    "AgyDesk.JSON" = @{ Name = "JSON Dosyası";          Icon = $jsonIcon; Exts = @(".json") }
    "AgyDesk.PNG"  = @{ Name = "PNG Görüntüsü";         Icon = $pngIcon;  Exts = @(".png") }
    "AgyDesk.JPG"  = @{ Name = "JPEG Görüntüsü";        Icon = $jpgIcon;  Exts = @(".jpg", ".jpeg") }
    "AgyDesk.WEBP" = @{ Name = "WebP Görüntüsü";        Icon = $webpIcon; Exts = @(".webp") }
    "AgyDesk.GIF"  = @{ Name = "GIF Görüntüsü";         Icon = $gifIcon;  Exts = @(".gif") }
    "AgyDesk.SVG"  = @{ Name = "SVG Görüntüsü";         Icon = $svgIcon;  Exts = @(".svg") }
}

# 1. Register application capabilities
$capPath = "HKCU:\Software\AgyDesk\Capabilities"
$faPath  = "$capPath\FileAssociations"
New-Item -Path $faPath -Force | Out-Null
Set-ItemProperty -Path $capPath -Name "ApplicationName" -Value "AgyDesk"
Set-ItemProperty -Path $capPath -Name "ApplicationDescription" -Value "AgyDesk Çalışma İstasyonu"
Set-ItemProperty -Path $capPath -Name "ApplicationIcon" -Value "`"$exe`",0"
New-Item -Path "HKCU:\Software\RegisteredApplications" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\RegisteredApplications" -Name "AgyDesk" -Value "Software\AgyDesk\Capabilities"

# 2. Register each per-extension ProgID with its own normal file-type icon
foreach ($pidName in $progIds.Keys) {
    $info = $progIds[$pidName]
    $pidPath = "HKCU:\Software\Classes\$pidName"
    New-Item -Path "$pidPath\DefaultIcon" -Force | Out-Null
    New-Item -Path "$pidPath\Application" -Force | Out-Null
    New-Item -Path "$pidPath\shell\open\command" -Force | Out-Null
    Set-ItemProperty -Path $pidPath -Name "(default)" -Value $info.Name
    Set-ItemProperty -Path "$pidPath\DefaultIcon" -Name "(default)" -Value $info.Icon
    Set-ItemProperty -Path "$pidPath\Application" -Name "ApplicationName" -Value "AgyDesk"
    Set-ItemProperty -Path "$pidPath\Application" -Name "ApplicationDescription" -Value "AgyDesk Çalışma İstasyonu"
    Set-ItemProperty -Path "$pidPath\Application" -Name "ApplicationIcon" -Value "`"$exe`",0"
    Set-ItemProperty -Path "$pidPath\shell\open\command" -Name "(default)" -Value $cmd

    foreach ($ext in $info.Exts) {
        Set-ItemProperty -Path $faPath -Name $ext -Value $pidName
        $owpSubKey = "Software\Classes\$ext\OpenWithProgids"
        $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($owpSubKey)
        if ($k) {
            $k.SetValue($pidName, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None)
            $k.Close()
        }
    }
}

# 3. Only set NoOpenWith on generic Applications\AgyDesk.exe when no extension still uses it as UserChoiceLatest
# (Windows 11 Settings hides any extension whose current UserChoiceLatest ProgID has NoOpenWith!)
$appPath = "HKCU:\Software\Classes\Applications\AgyDesk.exe"
$appSup  = "$appPath\SupportedTypes"
if (Test-Path $appSup) {
    Remove-Item -Path $appSup -Recurse -Force
}
if (Test-Path $appPath) {
    Set-ItemProperty -Path $appPath -Name "FriendlyAppName" -Value "AgyDesk (Eski)" -Type String
    $stillUsed = $false
    Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts' -ErrorAction SilentlyContinue | ForEach-Object {
        $ucl = (Get-ItemProperty "$($_.PSPath)\UserChoiceLatest\ProgId" -ErrorAction SilentlyContinue).ProgId
        if ($ucl -eq 'Applications\AgyDesk.exe') { $stillUsed = $true }
    }
    if ($stillUsed) {
        Remove-ItemProperty -Path $appPath -Name "NoOpenWith" -ErrorAction SilentlyContinue
    } else {
        Set-ItemProperty -Path $appPath -Name "NoOpenWith" -Value "" -Type String
    }
}

# 4. Notify Windows Shell to refresh file associations & icon cache
Add-Type -Namespace Win32 -Name ShellNotify -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto, SetLastError = true)]
public static extern void SHChangeNotify(uint wEventId, uint uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);
"@
[Win32.ShellNotify]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
& "$env:SystemRoot\System32\ie4uinit.exe" -show 2>$null

Write-Host "Registered $($progIds.Count) per-extension AgyDesk ProgIDs and refreshed Windows Shell icons."
