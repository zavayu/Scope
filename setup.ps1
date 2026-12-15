param([switch]$Demo,[switch]$CpuOnly)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force runtime,models | Out-Null
function Get-VerifiedFile($Url,$Target,$Digest) {
    if (Test-Path -LiteralPath $Target) {
        if ((Get-FileHash $Target).Hash -eq $Digest) { return }
        throw "Checksum mismatch for $Target. Move it aside before retrying."
    }
    curl.exe -fL --retry 3 $Url -o "$Target.part"
    if ($LASTEXITCODE -or (Get-FileHash "$Target.part").Hash -ne $Digest) { throw "Download or checksum failed for $Target" }
    Move-Item -LiteralPath "$Target.part" -Destination $Target
}
$variant = "vulkan"
$hash = "cd43faa522a8cfc4d1df5d2434f32ee8bf11f4a843b1f29f3ce44f1f748df22a"
if ($CpuOnly) {
    $variant = "cpu"
    $hash = "a6f064bc6895f5dc9b4f826519fb43fc212c6d4110c5215c53706028c99468bd"
}
Get-VerifiedFile "https://github.com/ggml-org/llama.cpp/releases/download/b8157/llama-b8157-bin-win-$variant-x64.zip" "runtime/$variant.zip" $hash
Expand-Archive "runtime/$variant.zip" runtime -Force
python -m pip install --upgrade --target runtime/python numpy==2.4.2 psutil==7.2.2
if ($LASTEXITCODE) { throw "Python dependency installation failed" }
if ($Demo) {
    Get-VerifiedFile "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf" "models/qwen.gguf" "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
}
Write-Host "Ready. Run python app.py"
