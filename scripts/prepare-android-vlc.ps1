param([Parameter(Mandatory=$true)][string]$ToolRoot)

$version = '3.6.5'
$aar = Join-Path $ToolRoot "libvlc-all-$version.aar"
$hash = '6A15A1F7ACD0738A31ACCE0C7E5EB6F5F340B62E6B64D8F83DF547DA56A44B47'
if (!(Test-Path -LiteralPath $aar)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://repo.maven.apache.org/maven2/org/videolan/android/libvlc-all/$version/libvlc-all-$version.aar" -OutFile $aar
}
if ((Get-FileHash -LiteralPath $aar).Hash -ne $hash) { throw 'La huella de LibVLC no coincide.' }
$extracted = Join-Path $ToolRoot "libvlc-$version"
New-Item -ItemType Directory -Force -Path $extracted | Out-Null
if (!(Test-Path -LiteralPath "$extracted/lib/arm64-v8a/libvlc.so")) {
    if (!(Test-Path -LiteralPath "$extracted/jni/arm64-v8a/libvlc.so")) {
        & tar.exe -xf $aar -C $extracted classes.jar jni
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo extraer el AAR de LibVLC.' }
    }
    Rename-Item -LiteralPath "$extracted/jni" -NewName lib
}
$extracted
