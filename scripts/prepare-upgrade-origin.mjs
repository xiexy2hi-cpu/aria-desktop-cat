// Exactly one previously published source, with only the same three loopback
// transport substitutions used by our normal Windows acceptance harness.
// Never produces or uploads an installer for user distribution.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

assert.equal(process.env.GITHUB_ACTIONS,'true','Only run in isolated CI');
assert.ok(new Set(['refs/heads/test/aria-041-polish','refs/heads/test/aria-gesture-1229']).has(process.env.REF_FOR_LOOPBACK),'Wrong QA branch');
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const published = {
  '0.4.0':'23c6fb6048c620a674b50bf0b346ca472cad70aa',
  '0.4.1':'224c7ac498639a603ef7ce51552a32041f04fe81',
};
assert.ok(Object.hasOwn(published,version),'Not a supported published upgrade baseline');
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),published[version],
  'Wrong published source revision');
const relay='http://127.0.0.1:8791';
function patch(file,pairs) {
  let data=fs.readFileSync(file,'utf8');
  for(const [from,to] of pairs){
    assert.equal(data.split(from).length,2,'Unexpected baseline in '+file);
    data=data.replace(from,to);
  }
  fs.writeFileSync(file,data);
}
patch('main.js',[
  ["const DEFAULT_CUDDLE_RELAY_URL = 'https://aria-cuddle-relay.xiexy2hi.workers.dev';",
   `const DEFAULT_CUDDLE_RELAY_URL = '${relay}';`],
  ["  if (url.protocol !== 'https:' || url.username || url.password) {",
   `  if (url.origin === '${relay}' && !url.username && !url.password && process.argv.includes(ISOLATED_TEST_FLAG)) return url.origin;
  if (url.protocol !== 'https:' || url.username || url.password) {`],
]);
patch('preload.js',[["    url.protocol = 'wss:';",
  `    url.protocol = url.origin === '${relay}' ? 'ws:' : 'wss:';`]]);
patch('renderer/index.html',[['connect-src wss://aria-cuddle-relay.xiexy2hi.workers.dev;','connect-src ws://127.0.0.1:8791;']]);
