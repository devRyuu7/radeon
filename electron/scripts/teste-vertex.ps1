# Abre a versao de TESTE (Vertex Inc.) sem encostar nos dados do RADEON de verdade.
# Na 1a vez copia %APPDATA%\RADEON para %APPDATA%\RADEON-vertex-teste (o original nunca e alterado)
# e apaga, so na copia, o webhook do Discord e a URL do n8n (o teste nao posta nada de verdade)
# e volta a cor de destaque pro padrao (o laranja novo).
# Com C3D_DATA_DIR o app tambem nao mexe no Blender e nao liga o segundo plano.
$ErrorActionPreference = 'Stop'
$orig  = Join-Path $env:APPDATA 'RADEON'
$teste = Join-Path $env:APPDATA 'RADEON-vertex-teste'

if (-not (Test-Path $teste)) {
  New-Item -ItemType Directory -Force $teste | Out-Null
  if (Test-Path $orig) {
    robocopy $orig $teste /E /XD _electron /NFL /NDL /NJH /NJS /NP | Out-Null
    $cfg = Join-Path $teste 'config.json'
    if (Test-Path $cfg) {
      node -e "const f=process.argv[1],fs=require('fs');const c=JSON.parse(fs.readFileSync(f,'utf8'));c.webhook_url='';c.n8n_url='';c.tema_cor='';fs.writeFileSync(f,JSON.stringify(c,null,2));" $cfg
    }
  }
  Write-Host "Copia de teste criada em $teste"
}

$env:C3D_DATA_DIR = $teste
Set-Location (Split-Path $PSScriptRoot -Parent)
npx electron .
