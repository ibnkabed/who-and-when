// Five ready circles, so anyone can see Who & When work at once: no sign-up, no AI key.
// Every person and event is invented, and the days follow today's date.
import { DAY, LEVEL } from "./rules.js";

const { FIXED, IMPORTANT, FLEXIBLE } = LEVEL;
const [TUE, THU, FRI, SAT] = [2, 4, 5, 6];
const weekday = (day) => (day + 4) % 7; // day 0 was a Thursday
const clock = (hour) => { const [h, m = 0] = String(hour).split(":").map(Number); return h * 60 + m; };

/** The next such weekday that is at least `ahead` days away. */
const next = (today, wanted, ahead = 2) => { let day = today + ahead; while (weekday(day) !== wanted) day++; return day; };
const at = (day, hour) => day * DAY + clock(hour);
const event = (title, level, day, from, to) => ({ id: `${title.toLowerCase().replace(/\W+/g, "-")}-${day}`, title, level, start: at(day, from), end: at(day, to) });
/** Past turns: {person: [weeks ago, …]}. */
const turns = (task, day, hour, past) => Object.entries(past).flatMap(([person, weeks]) => weeks.map((ago) => ({ task, person, at: at(day - 7 * ago, hour) })));

/**
 * Each story gives {circle, people, calendars, ledger, question, hint, agreed}. The first
 * person is the one who looks. `question` fills the form; `agreed` is a turn they already have.
 */
export const STORIES = {
  grandpa: (today) => {
    const task = "Take Grandpa Joe to the doctor";
    const day = next(today, THU);
    return {
      circle: "Grandpa's team", people: ["Emma", "Jack", "Ryan"],
      hint: "Emma drove Grandpa Joe the last three times. Whose turn is it now? Press Find who.",
      question: { kind: "turn", label: task, day, start: "15:00", end: "17:00" },
      ledger: turns(task, day, 15, { emma: [3, 5, 7], jack: [9], ryan: [13] }),
      calendars: {
        emma: [event("Budget review", FIXED, day - 1, 9, 12), event("Piano lesson", IMPORTANT, day + 1, 17, 18)],
        jack: [event("League semifinal", FIXED, day, 15, 18)],
        ryan: [event("Haircut at Tony's", FLEXIBLE, day, "15:30", "16:30"), event("Therapy session", FIXED, day + 4, 13, 14)],
      },
    };
  },
  breakfast: (today) => {
    const task = "Bring breakfast";
    let day = today + 1;
    while ([0, SAT].includes(weekday(day))) day++;
    return {
      circle: "Breakfast at work", people: ["Olivia", "Ethan", "Grace", "Noah"],
      hint: "Olivia agreed to bring breakfast, and now she is ill. Below, press I can't make it.",
      agreed: { label: task, start: at(day, 8), end: at(day, 9) },
      ledger: turns(task, day, 8, { olivia: [4], ethan: [3], grace: [1, 5], noah: [2] }),
      calendars: {
        olivia: [event("Design review", FIXED, day, 10, 11)],
        ethan: [event("School run", FIXED, day, "7:30", "8:30")],
        grace: [], noah: [event("Swimming", FLEXIBLE, day, 18, 19)],
      },
    };
  },
  dinner: (today) => {
    const task = "Cook dinner";
    const day = next(today, FRI);
    return {
      circle: "The house", people: ["Chloe", "Liam", "Ava", "Mason"],
      hint: "Four people share a kitchen, and nobody wants to keep score. Press Find who.",
      question: { kind: "turn", label: task, day, start: "18:00", end: "20:00" },
      ledger: turns(task, day, 18, { chloe: [4], liam: [5], ava: [1, 3], mason: [2, 6] }),
      calendars: {
        chloe: [event("Climbing", FLEXIBLE, day, "18:30", "19:30")],
        liam: [event("Night shift", FIXED, day, 17, 23)],
        ava: [event("Call home", FLEXIBLE, day, 19, "19:30")], mason: [],
      },
    };
  },
  friends: (today) => {
    const day = next(today, SAT);
    return {
      circle: "Sophie and Daniel", people: ["Sophie", "Daniel"],
      hint: "No free time together that afternoon. Press Find times, then say it matters more.",
      question: { kind: "meeting", label: "Plan the wedding", day, days: 1, hours: "12-17", minutes: 120 },
      ledger: [],
      calendars: {
        sophie: [event("Lunch with Mum", FIXED, day, 12, 13)],
        daniel: [event("Book club", IMPORTANT, day, 13, 16), event("Client call", FIXED, day, 16, 17)],
      },
    };
  },
  team: (today) => {
    const day = next(today, TUE);
    return {
      circle: "Launch team", people: ["Mia", "Lucas", "Zoe", "Henry"],
      hint: "Four busy calendars and one hour to find. Press Find times.",
      question: { kind: "meeting", label: "Plan the launch", day, days: 3, hours: "12-17", minutes: 60 },
      ledger: [],
      calendars: {
        mia: [event("Interviews", FIXED, day, 12, 14)],
        lucas: [event("Factory visit", FIXED, day, 15, 18), event("Training", FIXED, day + 1, 12, 16)],
        zoe: [event("Gym", FLEXIBLE, day + 2, 13, 15)],
        henry: [event("Supplier call", FIXED, day + 2, 12, 13), event("School play", FIXED, day + 2, 15, 18)],
      },
    };
  },
};
