$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$secretPath = Join-Path $projectRoot '.local\admin-code-secret.dpapi'
if (-not (Test-Path -LiteralPath $secretPath)) {
  throw '找不到本机加密的管理密钥。请先运行 scripts/setup-license-admin.ps1。'
}

$encryptedSecret = [System.IO.File]::ReadAllText($secretPath).Trim()
$secureSecret = ConvertTo-SecureString $encryptedSecret
$secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
try {
  $env:ARIA_ADMIN_CODE_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
  Push-Location $projectRoot
  try {
    & node scripts/create-license-code.mjs
    if ($LASTEXITCODE -ne 0) { throw '签发一次性码失败。' }
  } finally {
    Pop-Location
    Remove-Item Env:\ARIA_ADMIN_CODE_SECRET -ErrorAction SilentlyContinue
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
}
