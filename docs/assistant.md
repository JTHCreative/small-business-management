# The assistant (Luna)

Each business has a built-in assistant that answers questions about its own
records. For j+k adventures she is Luna. Her name and tone are settings on the
business (`businesses/{b}.assistant`), so another business can have its own.

## What she can and cannot do

She can **look things up**: money totals, daily sales, orders, stock, best
sellers, ledger entries and upcoming deadlines. She **cannot change anything**;
every tool is read-only.

| Lookup | Who |
|---|---|
| Money summary, daily sales, ledger entries | staff and owners |
| Orders, one order, stock, best sellers | everyone |
| Find events on the web (from the Events page, not the chat) | staff and owners |
| Coming up (deliverables, posts; legal renewals for staff and owners) | everyone |

Viewers are not given the money tools at all, matching the security rules.

## How a question travels

1. The app calls the `askAssistant` function with the business, a conversation
   id and the question.
2. The function checks the person is a member, that the conversation is
   theirs, that no other question is in flight, and that the business is under
   its monthly limit. It then stores the question and an empty reply.
3. It sends the conversation to Claude with the tools. When Claude asks for a
   lookup, the function runs it against Firestore **for the caller's business
   only** and hands the result back. The business is never an input the model
   controls.
4. The reply is written into Firestore as it arrives, so the chat fills in
   live on every device.
5. Token counts are added to `assistantUsage/{YYYY-MM}`.

Code: [`functions/src/luna`](../functions/src/luna). Tests:
[`functions/tests/luna.test.ts`](../functions/tests/luna.test.ts).

## Finding events

**Find events** on the Events page takes a zip code or town, a distance and how
far ahead to look. The `findEvents` function
([`findEvents.ts`](../functions/src/luna/findEvents.ts)) has Claude search the web
for craft fairs, markets and festivals, and shows the list. Nothing is saved until
someone presses **Add**; an event with no known day is added as TBD.

- Owners and staff only, the same people who can add events.
- Only the place, distance and dates are sent. No business records are.
- Every event must link to a page the search really returned, or it is dropped.
  Dates, fees and deadlines are still read off web pages by the assistant, so
  the screen asks people to check the event's own page.
- It reads search results; it does not crawl event sites. There is no VendorsMap
  connection: their terms ask for permission first, and no public API was found.
- Each press counts as one question toward the monthly limit, but costs more than
  an ordinary one: web searches are about 1 cent each (up to 8 per request to
  Claude, and a long search can take up to 3 requests) plus the text read.
- Web search must be allowed in the Anthropic Console (Settings, Capabilities).
  It is on unless someone turned it off.

## Setting it up

The assistant needs an Anthropic API key. It lives in Google Secret Manager and
is never in this repository or in the app.

**Live project** (once one exists):

```bash
firebase functions:secrets:set ANTHROPIC_API_KEY
```

**Local emulators**, to try real answers on your own machine, create the
untracked file `functions/.secret.local` containing one line:

```
ANTHROPIC_API_KEY=your-key-here
```

Without a key the local emulators run in **practice mode**: a scripted
stand-in picks one real lookup from keywords and reads it back, clearly
labelled. It costs nothing and does not understand language. A deployed
project without a key tells the person the assistant is not set up.

## Cost controls

- **Monthly question limit per business.** Default 300; an owner changes it in
  Settings. At the limit the assistant stops until the next month. 0 switches
  it off.
- **Usage per business** is recorded each month and shown to owners in
  Settings with an estimated cost. The estimate uses published per-token
  prices; the Anthropic Console shows the real charge.
- **One question at a time** per conversation, questions capped at 2,000
  characters, and at most 6 rounds of lookups per question.
- Set a spend limit in the Anthropic Console as the backstop.

## Model settings

Defined in [`functions/src/luna/run.ts`](../functions/src/luna/run.ts).

| Setting | Value | Why |
|---|---|---|
| Model | `claude-opus-5-5` | Current default Claude model |
| Effort | `low` | Lookups and short answers; keeps each question cheap. Raise to `medium` if answers seem shallow |
| Fallback | on (`fallbacks: "default"`, beta) | If the model declines a request for a policy reason, the API retries on its fallback model instead of failing |
| Prompt caching | on | The instructions and tool list are identical between questions |

Changing the model or effort is a one-line change. A smaller model would cost
much less per question.

## Known limits

- **Never run against the real Claude API in development.** Everything here was
  tested with stand-ins for the model. The first real question should be
  checked by a person, including that the cost per question is as expected.
- The conversation sent with each question is the last 16 messages as plain
  text; very long chats lose their oldest turns.
- Best sellers reads up to 300 orders and their items per question, which is
  the most expensive lookup in database reads.
- Answers are plain text. Tables and formatting are not rendered.
- She does not write a daily note yet; the Home widget offers shortcuts into
  the chat instead.
