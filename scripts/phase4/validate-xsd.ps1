# Valideer een proefbestand lokaal tegen een zelf aangewezen, zelfstandig XSD.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$XmlPath,
  [Parameter(Mandatory)][string]$SchemaPath
)
$ErrorActionPreference = 'Stop'
function Get-LocalSamplePath([string]$Path) {
    $file = Get-Item -LiteralPath $Path
    if ($file -isnot [System.IO.FileInfo] -or $file.Length -gt 100000000) {
        throw 'Kies een bestand van maximaal 100 MB.'
    }
    return $file.FullName
}
$xml = Get-LocalSamplePath $XmlPath
$xsd = Get-LocalSamplePath $SchemaPath
$options = [System.Xml.XmlReaderSettings]::new()
$options.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
$options.XmlResolver = $null
$options.MaxCharactersInDocument = 100000000
$options.Schemas.XmlResolver = $null
$reader = [System.Xml.XmlReader]::Create($xsd, $options)
try {
    $schema = [System.Xml.Schema.XmlSchema]::Read($reader, $null)
    [void]$options.Schemas.Add($schema)
    $options.Schemas.Compile()
} finally { $reader.Dispose() }
$options.ValidationType = [System.Xml.ValidationType]::Schema
$options.ValidationFlags = [System.Xml.Schema.XmlSchemaValidationFlags]::ProcessIdentityConstraints
$reader = [System.Xml.XmlReader]::Create($xml, $options)
try {
    [void]$reader.MoveToContent()
    $root = if ($schema.TargetNamespace -like 'urn:iso:std:iso:20022:tech:xsd:camt.053.*') { 'Document' } else { 'auditfile' }
    if ($reader.LocalName -cne $root -or $reader.NamespaceURI -cne $schema.TargetNamespace) {
        throw 'Het bestand en het schema horen niet bij dezelfde versie.'
    }
    while ($reader.Read()) {}
    Write-Output "XSD-controle geslaagd voor $($schema.TargetNamespace)"
} finally { $reader.Dispose() }
