# Almostafa customers app: talks to the cloud SQL Server database (built into Windows, nothing to install).
# Reads one JSON request on standard input and writes one JSON answer on standard output.
#   { "action": "protect", "password": "..." }                     -> { "ok": true, "protected": "..." }
#   { "action": "run", "server", "database", "user", "protected",
#     "statements": [ { "sql": "...", "params": { "name": value } } ] } -> { "ok": true, "results": [ [ {row}, ... ], ... ] }
# Any failure -> { "ok": false, "error": "..." }. The password is never written anywhere in plain text:
# on Windows it is kept encrypted for this Windows user only (DPAPI).
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Write-Json($v) {
  if ($null -eq $v -or $v -is [System.DBNull]) { return 'null' }
  if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
  if ($v -is [string] -or $v -is [char] -or $v -is [guid]) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    foreach ($ch in ([string]$v).ToCharArray()) {
      $code = [int]$ch
      if ($ch -eq '"') { [void]$sb.Append('\"') }
      elseif ($ch -eq '\') { [void]$sb.Append('\\') }
      elseif ($code -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
      else { [void]$sb.Append($ch) }
    }
    [void]$sb.Append('"')
    return $sb.ToString()
  }
  if ($v -is [datetime]) { return (Write-Json ($v.ToString('yyyy-MM-dd HH:mm:ss'))) }
  if ($v -is [byte[]]) { return (Write-Json ([Convert]::ToBase64String($v))) }
  if ($v -is [int] -or $v -is [long] -or $v -is [int16] -or $v -is [byte] -or $v -is [decimal] -or $v -is [double] -or $v -is [single]) {
    return ([System.Convert]::ToString($v, [System.Globalization.CultureInfo]::InvariantCulture))
  }
  if ($v -is [System.Collections.IDictionary]) {
    $parts = @()
    foreach ($k in $v.Keys) { $parts += ((Write-Json ([string]$k)) + ':' + (Write-Json $v[$k])) }
    return '{' + ($parts -join ',') + '}'
  }
  if ($v -is [System.Collections.IEnumerable]) {
    $parts = @()
    foreach ($x in $v) { $parts += (Write-Json $x) }
    return '[' + ($parts -join ',') + ']'
  }
  return (Write-Json ([string]$v))
}

function Protect-Secret([string]$plain) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($plain)
  if ([System.Environment]::OSVersion.Platform -eq 'Win32NT') {
    Add-Type -AssemblyName System.Security
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    return 'dpapi:' + [Convert]::ToBase64String($enc)
  }
  # only for the developer tests on Linux; never used on the shop's Windows computers
  return 'plain:' + [Convert]::ToBase64String($bytes)
}

function Unprotect-Secret([string]$s) {
  if ($s.StartsWith('dpapi:')) {
    Add-Type -AssemblyName System.Security
    $enc = [Convert]::FromBase64String($s.Substring(6))
    $bytes = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    return [System.Text.Encoding]::UTF8.GetString($bytes)
  }
  if ($s.StartsWith('plain:') -and [System.Environment]::OSVersion.Platform -ne 'Win32NT') {
    return [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s.Substring(6)))
  }
  throw 'كلمة السر المحفوظة مش مقروءة على الجهاز ده. اكتبها تاني من شاشة الاتصال.'
}

function Add-Param($cmd, [string]$name, $value) {
  $p = $cmd.Parameters.Add('@' + $name, [System.Data.SqlDbType]::NVarChar, -1)
  if ($null -eq $value) { $p.Value = [System.DBNull]::Value; return }
  if ($value -is [bool]) { $p.SqlDbType = [System.Data.SqlDbType]::Bit; $p.Value = $value; return }
  if ($value -is [int] -or $value -is [long]) { $p.SqlDbType = [System.Data.SqlDbType]::BigInt; $p.Size = 0; $p.Value = [long]$value; return }
  if ($value -is [double] -or $value -is [decimal]) {
    if ([math]::Floor([double]$value) -eq [double]$value -and [math]::Abs([double]$value) -lt 9e15) { $p.SqlDbType = [System.Data.SqlDbType]::BigInt; $p.Size = 0; $p.Value = [long]$value }
    else { $p.SqlDbType = [System.Data.SqlDbType]::Float; $p.Size = 0; $p.Value = [double]$value }
    return
  }
  $p.Value = [string]$value
}

try {
  $raw = [Console]::In.ReadToEnd()
  $req = $raw | ConvertFrom-Json
  if ($req.action -eq 'protect') {
    [Console]::Out.Write((Write-Json @{ ok = $true; protected = (Protect-Secret ([string]$req.password)) }))
    exit 0
  }
  if ($req.action -ne 'run') { throw 'طلب غير معروف' }

  $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $b['Data Source'] = [string]$req.server
  $b['Initial Catalog'] = [string]$req.database
  $b['User ID'] = [string]$req.user
  $b['Password'] = (Unprotect-Secret ([string]$req.protected))
  $b['Encrypt'] = $true
  $b['TrustServerCertificate'] = [bool]$req.trustServerCertificate
  $b['Connect Timeout'] = 20
  $b['Application Name'] = 'AlmostafaCustomers'
  $conn = New-Object System.Data.SqlClient.SqlConnection($b.ConnectionString)
  $conn.Open()
  try {
    $results = New-Object System.Collections.ArrayList
    foreach ($st in @($req.statements)) {
      $cmd = $conn.CreateCommand()
      $cmd.CommandText = [string]$st.sql
      $cmd.CommandTimeout = 60
      if ($null -ne $st.params) {
        foreach ($prop in $st.params.PSObject.Properties) { Add-Param $cmd $prop.Name $prop.Value }
      }
      $rows = New-Object System.Collections.ArrayList
      $reader = $cmd.ExecuteReader()
      try {
        do {
          while ($reader.Read()) {
            $row = [ordered]@{}
            for ($i = 0; $i -lt $reader.FieldCount; $i++) {
              $row[$reader.GetName($i)] = if ($reader.IsDBNull($i)) { $null } else { $reader.GetValue($i) }
            }
            [void]$rows.Add($row)
          }
        } while ($reader.NextResult())
      } finally { $reader.Close() }
      [void]$results.Add($rows)
    }
    [Console]::Out.Write('{"ok":true,"results":' + (Write-Json $results) + '}')
  } finally { $conn.Close() }
} catch {
  $msg = $_.Exception.Message
  if ($req -and $req.protected) {
    try { $pw = Unprotect-Secret ([string]$req.protected); if ($pw) { $msg = $msg.Replace($pw, '***') } } catch { }
  }
  [Console]::Out.Write((Write-Json @{ ok = $false; error = $msg }))
  exit 0
}
