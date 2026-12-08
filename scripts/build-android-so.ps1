$ErrorActionPreference = 'Stop'
Set-Location C:\Users\OOTD\airp-desktop
$ndkbin = Join-Path $env:LOCALAPPDATA 'Android\Sdk\ndk\27.0.12077973\toolchains\llvm\prebuilt\windows-x86_64\bin'
$env:CC_aarch64_linux_android = Join-Path $ndkbin 'aarch64-linux-android24-clang.cmd'
$env:AR_aarch64_linux_android = Join-Path $ndkbin 'llvm-ar.exe'
$env:RANLIB_aarch64_linux_android = Join-Path $ndkbin 'llvm-ranlib.exe'
$env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = Join-Path $ndkbin 'aarch64-linux-android24-clang.cmd'
$env:PATH = $ndkbin + ';' + $env:PATH
$out = Join-Path $env:TEMP 'narra_build.log'
Set-Content -Path $out -Value ("[start] " + (Get-Date).ToString('HH:mm:ss'))
npm run build *>&1 | Add-Content -Path $out
Add-Content -Path $out -Value ("[frontend exit] " + $LASTEXITCODE + " " + (Get-Date).ToString('HH:mm:ss'))
cargo build --release --target aarch64-linux-android --manifest-path src-tauri\Cargo.toml *>&1 | Add-Content -Path $out
Add-Content -Path $out -Value ("[cargo exit] " + $LASTEXITCODE + " " + (Get-Date).ToString('HH:mm:ss'))
