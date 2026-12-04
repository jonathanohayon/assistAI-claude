// `npm run gate:vox`: the vox launch gates. Exit 1 (loudly) while any is pending.
import { voxLaunchGates } from "./vox-launch-gates";

const gates = voxLaunchGates();
let pending = 0;
for (const [name, items] of Object.entries(gates)) {
  if (items.length === 0) {
    console.log(`PASS  ${name}`);
    continue;
  }
  pending += items.length;
  console.error(`FAIL  ${name}`);
  for (const i of items) console.error(`        - ${i}`);
}
if (pending) {
  console.error(`\nVOX LAUNCH GATE FAILED: ${pending} pending item(s). Vox must not launch until these are resolved.`);
  process.exit(1);
}
console.log("\nvox launch gates: all pass");
