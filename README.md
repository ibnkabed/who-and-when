# Who & When

**Whose turn is it, and when can we all meet?**

![Emma's page: Ryan can take Grandpa to the doctor](docs/answer.png)

**[Try it: be Emma](https://who-and-when.abdullashammary.workers.dev/grandpa/emma/)**, with nothing to sign up for, or start at the [front page](https://who-and-when.abdullashammary.workers.dev/), or [watch the film](https://youtu.be/S5xnWg1wqug) (1:35).

Emma has taken Grandpa Joe to the doctor three times in a row. She doesn't want to ask again, and she doesn't want to nag. So her agent asks her brothers' agents. Ryan's haircut can move, so his agent answers "maybe". It is his turn, he says yes on his own page, and his haircut moves to the next day. Emma never learns that there was a haircut.

A shared calendar could not do this without showing everyone everything. A vote in the group chat shows who refused, and forgets who carried it last time. Here each person's calendar stays on their own page, and only the answers travel.

It is for any small circle where the same person ends up doing everything: a family with an ageing parent, colleagues who bring breakfast, housemates who cook, friends who can never find an hour. In the United States alone, [63 million people](https://www.aarp.org/press/releases/2025-07-24-new-report-reveals-crisis-point-for-americas-63-million-family-caregivers.html) care for a relative or friend.

## How it works

Each person has their own page with their own private server. Another person's agent hears only one of three words for a time: free, movable, or no.

- Fixed things never move. Flexible things may. Important things may only when the asker asks again.
- Nothing that starts within 24 hours can be moved by an agent.
- Nothing moves before its owner says yes on their own page.
- If someone can't make it after all, only they can say so, and the next person is asked at once.
- The rules pick the person or the times (`core/rules.js`). The AI model only talks.

## Five stories to try

Each story has an address anyone can open, with no sign-up and no AI key: `/grandpa/emma/`, `/breakfast/olivia/`, `/dinner/chloe/`, `/friends/sophie/` and `/team/mia/`. A bar at the top leads to everyone's page, so you can ask as Emma and answer as Ryan. Every visitor gets a circle of their own that nobody else sees. The days follow today's date, and a visit ends after two days (`core/stories.js`).

## With your own people

[The fair turn page](https://who-and-when.abdullashammary.workers.dev/fair/) asks for names and how often each has gone, and answers at once: one person, the reason and the next five turns. It uses the same rule as a circle (`whoseTurn` in `core/rules.js`), runs in the browser and stores nothing.

## On the Open Agentic Web

Every page is an agentic site of its own. It publishes `agent-manifest.json`, `links.json` and two networks: the owner's agent, and the one other people's agents may call. The second has one tool and nothing private in reach.

- One person's agent calls another's across sites, after the visitor agrees on a card.
- The question and the answer travel as `sly_data`, signed and out of the model's sight. No event title ever reaches a model.
- Sending a request is marked irreversible, and the page asks first.
- **Any site may ask whose turn it is.** `https://who-and-when.abdullashammary.workers.dev/fair/fair_turn` is a network of its own with one shared read, `whose_turn`. It takes names or initials and counts, and sees no calendar (`fair/`, `core/fair-files.js`).
- **It asks another team's site.** When a turn is about food, a person's agent can ask [Everyone Eats](https://everyone-eats-table.netlify.app/) whether a dish suits someone. The visitor agrees on a card first, and the request is told to carry no name.
- The visitor's AI key stays in their browser and goes only to the model router.

## When something goes wrong

- Someone's site does not answer: a turn is decided among the others, and a meeting can go on without them.
- Someone says no, or does not reply: ask the next person, or call it off. The same time is not asked of them again.
- Nobody can: ask again and say it matters more, so important things may move too.
- The server cannot be reached: the page stays as it is and keeps trying.
- There is no AI model: every button works without one.

## Measured

`node measure/run.mjs` gives the same numbers at every run. All people in it are invented.

**Who carries it.** One weekly task among four people for a year, in 1,000 simulated circles. An equal share is 25%.

| How the person is chosen | Busiest person's share | Most minus fewest turns | Circles where someone carries 1.5 times their share |
|---|---|---|---|
| Who & When | 26.2% | 1.4 | 0% |
| A fixed rota that skips whoever is busy | 32.1% | 7.3 | 8.0% |
| A vote in the group | 35.8% | 10.5 | 31.3% |
| Whoever says yes first | 38.4% | 12.6 | 47.9% |

This is a simulation, not a study of real families. Each person is busy 10% to 60% of the weeks, voters pick freely among the others who are free, and some people say yes sooner than others (`measure/fairness.mjs`).

**Is the answer right?** 2,000 questions over random calendars, 1,465 of them booked. A second reading of the calendars that shares no code with the rules found no wrong booking, no missed free time and nothing moved that may not move.

**Does anything get out?** 115 attempts by strangers and by members who changed their own copy of the program: no event title got out, and nobody's calendar changed without their yes. What a member can always learn is free, maybe or no for the times they ask about. That is limited to 60 times in a question and 12 questions a day, and the owner sees each one.

## Start a circle

Give your name, a name for the circle and up to four people. You get your own page, with a link to send to each of them. Whoever opens a link sees who invited them, joins, and gets a private page too. A link works once and ends after seven days, and you can cancel it. Only the person who started the circle can invite, and up to five people fit.

Your page remembers you in the browser where you opened it. "Copy my private link" opens it on another phone or computer.

## Your own calendar

Paste a private calendar link from Google Calendar, iCloud or Outlook, or add an `.ics` file from any calendar app. An Android phone that shows a Google account uses the Google link. These links are read-only: when you agree to move something, the page reminds you to move it in your calendar, and stops once the calendar shows it moved. Something you agree to can be added to your calendar with one press.

New events count as fixed until you mark what may move.

## Run the sample circle

Needs Node.js 22.15 or newer. There is nothing to install.

```shell
SCRIPTED=1 npm run dev
npm test
```

The sample circle's links are printed at the start. New circles start at `http://127.0.0.1:4100/` and last until the program stops.

## Host it

The public site runs on Cloudflare Workers, on the free plan. Each circle lives in a Durable Object of its own, so its calendars are in that object's storage and nowhere else (`host/worker.js`). A circle nobody has opened for 180 days is deleted, and a visit to a story after two days.

```shell
npm run publish-site               # what is committed, numbered at the foot of the page
npm run publish-site -- --local    # on this computer, at http://127.0.0.1:8787/
```

Nobody in a circle can see another person's calendar. Whoever runs the site can reach its storage, as with any hosted service, so a circle that wants no one in between can host its own.

`SCRIPTED=1` uses fixed answers in place of an AI model, so no key is needed. All people and events are invented.

## Licence

Apache-2.0 (`LICENSE`). `site/runtime/` is the browser runtime of the Open Agentic Web kit (Apache-2.0, `site/runtime/LICENSE.txt`). `core/vendor/ical.min.js` is ical.js 2.2.1 (MPL-2.0, `core/vendor/ical.LICENSE.txt`). The pictures were made with an image model.
