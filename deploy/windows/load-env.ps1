$envRoot = if ($Root) { $Root } else { (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$envFile = Join-Path $envRoot '.env'

if (Test-Path -LiteralPath $envFile) {
    Get-Content -LiteralPath $envFile -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith('#')) {
            $separator = $line.IndexOf('=')
            if ($separator -gt 0) {
                $name = $line.Substring(0, $separator).Trim()
                $value = $line.Substring($separator + 1).Trim().Trim('"')
                if ($name -match '^[A-Za-z_][A-Za-z0-9_]*$') {
                    if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
                        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
                    }
                }
            }
        }
    }
}
