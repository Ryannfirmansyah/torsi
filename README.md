# Torsi

Maintenance management for a small industrial plant. Torsi knows which machines there are, when each one needs service, who is repairing what, which spare parts are left, and how reliable the plant really is.

![The plant overview: one line per machine for the last 90 days, broken where the machine stopped](docs/plant.png)

I built it to work through the parts of a business system that are easy to get wrong: people acting at the same moment, stock that must balance, schedules that depend on real use, and figures that a manager can trust.

## What it does

- **Machines** have a nameplate, an area, a criticality and, if they have one, an hour meter. A printed QR label opens the machine's page.
- **Services** repeat every so many days or running hours. For running hours, Torsi forecasts the date from recent meter readings. It raises the work order by itself when a service comes close.
- **Work orders** go from report to sign-off. Checklists need an answer for every step, repairs need a cause, and a second person checks the result.
- **Spare parts** are taken from stock on the job. Every change is a line in a ledger.
- **Reliability** shows availability, time between failures, time to repair, causes of downtime and services done on time, for any period, with a CSV export.
- **Three roles**: technicians do the jobs, planners plan and close them, administrators also manage accounts.

Technicians work standing next to a machine, so every page also works on a phone.

![Three phone screens: a technician's jobs, a service checklist and a machine's page](docs/phone.png)

## Run it

You need [Node.js](https://nodejs.org) 22 or newer. Nothing else: without a database server, Torsi uses [PGlite](https://pglite.dev), which is PostgreSQL running inside the Node process.

```bash
npm install
npm run seed   # an invented seafood factory with a year of history
npm run dev
```

Open http://localhost:5173 and pick one of the sample people. Stop the server before you seed again with `npm run seed -- --reset`, because the built-in database can be open in only one process.

To run the production build on one port:

```bash
npm run build
npm start      # http://localhost:4000
```

To use a PostgreSQL server, copy `server/.env.example` to `server/.env` and set `DATABASE_URL`. The tables are created on the first start.

## How it is put together

```
shared/   the words, request rules and response types that both sides use
server/   Fastify API, PostgreSQL through Drizzle
  domain/     schedule, workflow and reliability rules, with no database or HTTP in them
  services/   one file per area, with the queries and transactions
  seed/       the simulated year
web/      React, TanStack Query and hand-written CSS
e2e/      Playwright tests in a real browser
```

Some decisions and the reasons for them:

**The database enforces what must never break.** Stock cannot go below zero, nobody can sign off their own work, and a plan can have only one unfinished work order. These are constraints in [the schema](server/migrations/0001_init.sql), so a bug in the code cannot get past them. The last one also makes raising work orders safe to repeat: two processes can do it at the same time and only one insert wins.

**The server decides which buttons you see.** [`allowedActions`](server/src/domain/workflow.ts) takes a work order and a person and returns what that person may do now. The API checks every change against it and also sends the list to the browser, so the screen and the rules cannot disagree.

**Changes that depend on what is there lock it first.** When two technicians take the same job, the second request waits, sees what the first one did, and gets a clear answer. The same goes for stock, meters, schedules and the last administrator. Locks are always taken in the same order (work order, plan, machine), so two changes never block each other.

**A form knows what it was opened with.** If a technician completes a service while a planner is editing its schedule, saving the form keeps the completed service, or asks the planner to look again if both changed it.

**Services count from when they were done, not from when they were due.** Oil that was changed ten days late is still fresh oil.

**Overlapping reports are one failure.** If two people report the same breakdown, adding both would double the downtime. [`reliability.ts`](server/src/domain/reliability.ts) merges them, for the totals and for the causes. A repair that is still going on counts as downtime but does not affect the average repair time yet.

**The sample data is simulated, not made up row by row.** The [seed](server/src/seed/simulate.ts) moves a clock through a year while the sample people report faults, use parts and close jobs through the same services as the API. The history therefore follows every rule, and the simulation also runs as a test.

## Tests

```bash
npm test            # rules, API and three simulated years
npm run test:e2e    # browser tests, after: npx playwright install chromium
```

The server tests start a fresh database each time. Set `TEST_DATABASE_URL` to run them on a real PostgreSQL server as well. That matters for the tests where many people act at once, because PGlite handles one transaction at a time. CI runs both.

The browser tests take a breakdown from report to sign-off between two people, work through a checklist on a phone, change a schedule while a service is being completed, and check each page with axe for accessibility problems.

## Limits

- One plant per installation.
- When an hour meter is replaced, there is no way yet to tell Torsi that it starts from zero again.
- No email or push messages. People see new work when they open the app.
- Reliability figures count clock hours, not running hours.
- The sample factory, its people and its machine makers are invented.

## License

[MIT](LICENSE)
