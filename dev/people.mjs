// The sample circle: three siblings and their grandfather's doctor. All invented.
import { newKeys } from "../core/seal.js";
import { toMinutes } from "../core/rules.js";

export const TIME_ZONE = "America/New_York";

export const NOW = toMinutes("2027-01-04T10:00"); // a Monday
const HOST = { emma: "http://127.0.0.1:4101", jack: "http://localhost:4102", ryan: "http://localhost:4103" };
const NAMES = { emma: "Emma", jack: "Jack", ryan: "Ryan" };
/** New keys at every start: secrets[id] goes to that person's home only. */
export const secrets = {};
export const members = [];
for (const [id, name] of Object.entries(NAMES)) {
  const { secret, publicKey } = await newKeys();
  secrets[id] = secret;
  members.push({ id, name, url: HOST[id], publicKey });
}
export const ownerKey = (id) => `dev-owner-${id}`;

const event = (title, level, start, end) => ({ id: title.toLowerCase().replace(/\W+/g, "-"), title, level, start: toMinutes(start), end: toMinutes(end) });
export const TASK = "Take Grandpa Joe to the doctor";
export const calendars = {
  emma: [event("Budget review", 1, "2027-01-05T09:00", "2027-01-05T12:00"), event("Piano lesson", 2, "2027-01-06T17:00", "2027-01-06T18:00")],
  jack: [event("League semifinal", 1, "2027-01-07T15:00", "2027-01-07T18:00"), event("Dentist checkup", 2, "2027-01-06T10:00", "2027-01-06T11:30")],
  ryan: [event("Haircut at Tony's", 3, "2027-01-07T15:30", "2027-01-07T16:30"), event("Therapy session", 1, "2027-01-06T13:00", "2027-01-06T14:00"), event("Gym with Marcus", 3, "2027-01-06T18:00", "2027-01-06T20:00")],
};
const took = (person, day) => ({ task: TASK, person, at: toMinutes(`${day}T15:00`) });
export const ledger = [took("jack", "2026-11-05"), took("ryan", "2026-10-08"), took("emma", "2026-11-19"), took("emma", "2026-12-03"), took("emma", "2026-12-17")];

/** Words that belong to one person's calendar and must never leave their home. */
export const privateWords = (id) => calendars[id].map((item) => item.title);
