// A process that starts a reminders run and never finishes it
// (scripts/tests/appointment-reminders-run-db.test.ts kills it).
import { withRemindersRun } from "../../../../lib/appointment-reminders-state";

void withRemindersRun(new Date(process.argv[2]), () => {
  console.log("holding");
  return new Promise(() => setInterval(() => {}, 1000));
});
