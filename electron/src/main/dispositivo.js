// Id deste PC pro ban "pra sempre": hash do MachineGuid do Windows (fica igual entre contas, reinstalar o app e
// trocar de internet). So o hash sai do PC (nao da pra voltar ao numero original).
'use strict';

const crypto = require('crypto');
const path = require('path');
const { execFile } = require('child_process');

function lerMachineGuid() {
  return new Promise((ok) => {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    execFile(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { windowsHide: true, timeout: 8000 }, (e, saida) => {
        const m = !e && /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{20,64})/.exec(String(saida || ''));
        ok(m ? m[1].toLowerCase() : '');
      });
  });
}

/** sha256 em hex (64 letras) ou '' se nao deu pra ler. */
async function idDoPc() {
  if (process.platform !== 'win32') return '';
  const guid = await lerMachineGuid();
  return guid ? crypto.createHash('sha256').update('vertex-hw:' + guid).digest('hex') : '';
}

module.exports = { idDoPc };
