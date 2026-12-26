//   node measure/run.mjs      the numbers in the README, the same at every run
import { measureBookings } from "./bookings.mjs";
import { measureFairness } from "./fairness.mjs";
import { measureSecrets } from "./secrets.mjs";

const percent = (part) => `${(part * 100).toFixed(1)}%`;
console.log("## One weekly task, 4 people, a year, 1,000 circles (an equal share is 25%)");
for (const { name, most, gap, streak, overloaded } of measureFairness()) console.log(`${name.padEnd(24)} busiest person ${percent(most)}   gap ${gap.toFixed(1)} turns   longest run ${streak.toFixed(1)} weeks   someone at 1.5x their share in ${percent(overloaded)} of circles`);
console.log("\n## Random bookings, checked by a second reading of the calendars");
console.log(await measureBookings());
console.log("\n## Attempts to learn or change what is private");
const { tried, leaked, let_in } = await measureSecrets();
console.log({ tried, leaked, let_in });
if (leaked.length || let_in.length) process.exitCode = 1;
