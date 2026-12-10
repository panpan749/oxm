import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const suites=['test.mjs','amend-test.mjs','actual-layout-test.mjs','background-test.mjs','real-editor-test.mjs','credential-vault-test.mjs','spot-picker-test.mjs','spot-background-test.mjs','auto-amend-test.mjs','auto-background-test.mjs','mobile-position-test.mjs','mobile-background-test.mjs','holding-metrics-test.mjs'];
let failed=0;
for(const suite of suites){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL(suite,import.meta.url))],{encoding:'utf8'});
 if(result.status!==0){failed++;console.error(`FAIL ${suite}\n${result.stdout||''}${result.stderr||''}${result.error?.message||''}`);}
 else console.log(`PASS ${suite}`);
}
console.log(`${suites.length-failed}/${suites.length} suites passed`);
if(failed)process.exitCode=1;
