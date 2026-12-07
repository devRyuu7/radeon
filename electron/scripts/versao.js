// Grava versao.json (commit do codigo empacotado) para o atualizador saber de onde partiu.
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
let sha = '';
try { sha = execSync('git rev-parse HEAD', { cwd: __dirname, encoding: 'utf-8' }).trim(); } catch (_) { /* sem git */ }
fs.writeFileSync(path.join(__dirname, '..', 'versao.json'), JSON.stringify({ sha, quando: new Date().toISOString() }, null, 2));
console.log('versao', sha.slice(0, 7) || '(sem git)');
