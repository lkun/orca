import { gzipSync } from 'node:zlib'

/** Prefix bootstrap variables so payload scripts cannot shadow them. */
export function selfExtractingPowerShellScript(script: string): string {
  const payload = gzipSync(Buffer.from(script, 'utf-8'), { level: 9 }).toString('base64')
  return [
    `$OCCScriptBytes = [Convert]::FromBase64String('${payload}')`,
    '$OCCScriptMemory = New-Object System.IO.MemoryStream -ArgumentList (,$OCCScriptBytes)',
    '$OCCScriptGzip = New-Object System.IO.Compression.GZipStream -ArgumentList $OCCScriptMemory, ([System.IO.Compression.CompressionMode]::Decompress)',
    '$OCCScriptReader = New-Object System.IO.StreamReader -ArgumentList $OCCScriptGzip, ([System.Text.Encoding]::UTF8)',
    '$OCCScriptText = $OCCScriptReader.ReadToEnd()',
    '$OCCScriptReader.Dispose()',
    'Invoke-Expression $OCCScriptText'
  ].join('\n')
}
