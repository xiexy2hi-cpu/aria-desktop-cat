const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const manifest=require('../package.json');
const main=fs.readFileSync(path.join(root,'main.js'),'utf8');
test('published Windows app identity and per-user NSIS data retention remain stable',()=>{
  assert.equal(manifest.name,'desktop-cat');
  assert.equal(manifest.build.productName,'Aria');
  assert.equal(manifest.build.appId,'com.aria.desktopcat');
  assert.equal(manifest.build.nsis.perMachine,false);
  assert.equal(manifest.build.nsis.deleteAppDataOnUninstall,false);
});
test('pair record and stable device identity continue to use the same unversioned userData paths and safeStorage',()=>{
  assert.match(main,/const cuddleCredentialPath\s*=\s*\(\)\s*=>\s*path\.join\(app\.getPath\('userData'\), 'cuddle-credential\.bin'\)/);
  assert.match(main,/const installationIdPath\s*=\s*\(\)\s*=>\s*path\.join\(app\.getPath\('userData'\), 'installation-id'\)/);
  assert.match(main,/safeStorage\.decryptString\(Buffer\.from\(encoded, 'base64'\)\)/);
  assert.match(main,/safeStorage\.encryptString\(JSON\.stringify\(value\)\)/);
  assert.doesNotMatch(main,/app\.setPath\(['"]userData['"]/,
    'Versioned profile paths can silently lose the installed pairing; require an explicit tested migration if changing this');
});
