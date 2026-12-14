param(
  [switch]$Rotate
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$localDirectory = Join-Path $projectRoot '.local'
$secretPath = Join-Path $localDirectory 'admin-code-secret.dpapi'
New-Item -ItemType Directory -Path $localDirectory -Force | Out-Null

if ($Rotate -or -not (Test-Path -LiteralPath $secretPath)) {
  $bytes = New-Object byte[] 32
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
  $plainSecret = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  [Array]::Clear($bytes, 0, $bytes.Length)
  $secureSecret = ConvertTo-SecureString $plainSecret -AsPlainText -Force
  $encryptedSecret = ConvertFrom-SecureString $secureSecret
  [System.IO.File]::WriteAllText($secretPath, $encryptedSecret, [System.Text.Encoding]::UTF8)
} else {
  $encryptedSecret = [System.IO.File]::ReadAllText($secretPath).Trim()
  $secureSecret = ConvertTo-SecureString $encryptedSecret
  $secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
  try {
    $plainSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
  }
}

Push-Location $projectRoot
$previousNpmIgnoreScripts = $env:npm_config_ignore_scripts
$previousNpmPreferOffline = $env:npm_config_prefer_offline
$env:npm_config_ignore_scripts = 'true'
$env:npm_config_prefer_offline = 'true'
try {
  Write-Host '正在将管理密钥安全写入 Cloudflare Worker…'
  $processInfo = New-Object System.Diagnostics.ProcessStartInfo
  $processInfo.FileName = $env:ComSpec
  $processInfo.Arguments = '/d /c "npx --yes --ignore-scripts --package=wrangler@4.173.1 --package=@cloudflare/workerd-windows-64@1.20261208.1 wrangler secret put ADMIN_CODE_SECRET --config cloudflare/wrangler.toml"'
  $processInfo.WorkingDirectory = $projectRoot
  $processInfo.UseShellExecute = $false
  $processInfo.RedirectStandardInput = $true
  $secretProcess = New-Object System.Diagnostics.Process
  $secretProcess.StartInfo = $processInfo
  [void]$secretProcess.Start()
  $secretProcess.StandardInput.WriteLine($plainSecret)
  $secretProcess.StandardInput.Close()
  $secretProcess.WaitForExit()
  if ($secretProcess.ExitCode -ne 0) { throw '写入 Cloudflare Secret 失败。请检查 Wrangler 登录状态后重试。' }

  Write-Host '正在部署配对服务…'
  & npx --yes wrangler deploy --config cloudflare/wrangler.toml
  if ($LASTEXITCODE -ne 0) { throw 'Cloudflare Worker 部署失败。' }
  Write-Host '管理密钥已配置。以后可运行 scripts/create-license-code.ps1 签发一次性码。'
} finally {
  [Environment]::SetEnvironmentVariable('ARIA_ADMIN_CODE_SECRET', $null, 'Process')
  if ($null -eq $previousNpmIgnoreScripts) {
    Remove-Item Env:\npm_config_ignore_scripts -ErrorAction SilentlyContinue
  } else {
    $env:npm_config_ignore_scripts = $previousNpmIgnoreScripts
  }
  if ($null -eq $previousNpmPreferOffline) {
    Remove-Item Env:\npm_config_prefer_offline -ErrorAction SilentlyContinue
  } else {
    $env:npm_config_prefer_offline = $previousNpmPreferOffline
  }
  $plainSecret = $null
  Pop-Location
}
