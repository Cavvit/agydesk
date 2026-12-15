# Registers per-extension ProgIDs for AgyDesk so each file type keeps its own
# recognizable file-type icon instead of showing the AgyDesk app icon everywhere.
$ErrorActionPreference = "Stop"

$exe = Join-Path (Split-Path -Parent $PSScriptRoot) "AgyDesk.exe"
$cmd = "`"$exe`" `"%1`""

# Dynamically locate installed icon sources with clean Windows fallbacks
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

$pdfIcon  = if ($wpsIconDll)  { "$wpsIconDll,13" } elseif ($edgeExe) { "$edgeExe,11" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$mdIcon   = if (Test-Path $mdIco) { $mdIco } else { "%SystemRoot%\System32\imageres.dll,-102" }
$txtIcon  = "%SystemRoot%\System32\imageres.dll,-102"
$docxIcon = if ($wordIco)     { "$wordIco,13" } elseif ($wpsIconDll) { "$wpsIconDll,37" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$pptxIcon = if ($pptIco)      { "$pptIco,10" }  elseif ($wpsIconDll) { "$wpsIconDll,38" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$xlsxIcon = if ($xlIco)       { "$xlIco,1" }    elseif ($wpsIconDll) { "$wpsIconDll,39" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$csvIcon  = if ($xlIco)       { "$xlIco,15" }   elseif ($wpsIconDll) { "$wpsIconDll,18" } else { "%SystemRoot%\System32\imageres.dll,-102" }
$htmlIcon = "%SystemRoot%\System32\shell32.dll,-220"
$jsonIcon = "%SystemRoot%\System32\imageres.dll,-102"
$pngIcon  = if ($wpsPhotoDll) { "$wpsPhotoDll,5" }  else { "%SystemRoot%\System32\imageres.dll,-72" }
$jpgIcon  = if ($wpsPhotoDll) { "$wpsPhotoDll,4" }  else { "%SystemRoot%\System32\imageres.dll,-72" }
$webpIcon = if ($wpsPhotoDll) { "$wpsPhotoDll,13" } else { "%SystemRoot%\System32\imageres.dll,-72" }
$gifIcon  = if ($wpsPhotoDll) { "$wpsPhotoDll,2" }  else { "%SystemRoot%\System32\imageres.dll,-72" }
$svgIcon  = "%SystemRoot%\System32\imageres.dll,-72"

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
        $owp = "HKCU:\Software\Classes\$ext\OpenWithProgids"
        New-Item -Path $owp -Force | Out-Null
        Set-ItemProperty -Path $owp -Name $pidName -Value "" -Type String
    }
}

# 3. Hide generic Applications\AgyDesk.exe from Open With so Windows uses per-extension AgyDesk.* ProgIDs
$appPath = "HKCU:\Software\Classes\Applications\AgyDesk.exe"
$appSup  = "$appPath\SupportedTypes"
if (Test-Path $appSup) {
    Remove-Item -Path $appSup -Recurse -Force
}
if (Test-Path $appPath) {
    Set-ItemProperty -Path $appPath -Name "NoOpenWith" -Value "" -Type String
}

# 4. Notify Windows Shell to refresh file associations & icon cache
Add-Type -Namespace Win32 -Name ShellNotify -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto, SetLastError = true)]
public static extern void SHChangeNotify(uint wEventId, uint uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);
"@
[Win32.ShellNotify]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)

Write-Host "Registered $($progIds.Count) per-extension AgyDesk ProgIDs and refreshed Windows Shell icons."
