// Full pipeline: build tiles, check doors, apply terrain fixes, rebuild, re-check (max 4 passes).
import { execFileSync } from 'node:child_process'
const run = (args) => { try { execFileSync('node', ['--max-old-space-size=8192', ...args], { stdio: 'inherit' }); return 0 } catch (e) { return e.status ?? 1 } }
run(['scripts/build_district.mjs', ...process.argv.slice(2)])
for (let pass = 1; pass <= 4; pass++) {
    console.log(`\n=== door check, pass ${pass}`)
    if (run(['scripts/check_doors.mjs', '--fix']) === 0) { console.log('doors clean'); process.exit(0) }
    run(['scripts/build_district.mjs', ...process.argv.slice(2)])
}
console.log('\n=== final door check')
process.exit(run(['scripts/check_doors.mjs']))
