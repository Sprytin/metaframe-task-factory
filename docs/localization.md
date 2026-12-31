# Languages

Every text a person or an agent reads is in `locales/<language>/`, in ICU MessageFormat. The code holds only keys.

## Add a language

1. A line in `locales/languages.json`:

   ```json
   { "code": "de", "name": "Deutsch", "match": ["de"] }
   ```

   - `code`: a BCP 47 tag, also the folder's name. Dates, numbers and plurals follow it.
   - `name`: the language's name in itself, as people choose it.
   - `match`: the browser languages it serves; `de` takes `de-AT` too.
   - `letters`: only for a language with a script of its own, a regular expression for one letter (`\\p{Script=Greek}`). It
     tells which language a task is written in.
2. A copy of `locales/en/` as `locales/de/`, with the values translated. The keys and the names in `{braces}` stay.
   `prompts.json`, what agents are told, may be left out: they get it in English and are told to answer in German.
3. `npm test`. It names every message that is missing, cannot be read, or asks for a parameter nobody gives.
4. `node e2e/walk-languages.ts <folder>` takes pictures of the main screens in every language and says what is cut off.

No code changes. To try a language on a running server without a build, put the same list and folders into a folder of
your own and set `SDLC_LOCALES`: the server speaks it at once, the page after `npm run build` with the files in `locales/`.

Corrections go the same way: change the value in the file, run `npm test`, send a pull request. The Chinese is a draft and
waits for them.

## Write a message

| File | What is in it |
| --- | --- |
| `ui` | the pages |
| `shared` | names both the page and the server say (steps, thinking levels) |
| `server` | errors, answers of the API, the connecting program |
| `events` | records: a task's history, why it waits or failed |
| `templates` | the cycles, agents and skills a new project gets; the language of who creates it |
| `prompts` | what agents are told |

- A key says what is meant: `ui.board.new_task`. Its first part is the file.
  A word with two meanings has two keys, even if one language says both alike: «Вход» is `Sign in` and `Input`.
- A whole sentence is one message. Do not put it together from pieces: the order of words differs.
- Plurals: `{n, plural, one {# task} other {# tasks}}`, with the forms the language has (Russian has `one`, `few`, `many`).
- A choice: `{again, select, true {Try again} other {Start}}`.
- Braces that are meant as braces: `'{'` and `'}'`. An apostrophe is `’`.
- Short, as on the page today: a button that grows by half will not fit.

## In the code

`src/i18n.ts` is the one mechanism for the page (`src/language.ts` loads the files) and the server (`server/lang.ts`).

- `tr('ui.board.new_task', { n })`: the message in the language of now. On the server that is the language of who asks, one
  for each request (`inLang`). Do not call it while a file loads: make a constant of texts a getter or a function.
- `rec('events.…')`: a text that is stored and read later, by others. It is kept in Russian, as all the records before were, and
  `said(text)` shows it in the reader's language: it finds the message the text was made by. So a value in `events.json` stays
  as it is once records were made with it, in Russian and English; a new wording is a new key.
- `isNamed(key, text)`: whether a stored name is this one, in any language.
- `date`, `num`, `byName`, `quoted`: dates, numbers, order and quotes by the language's rules.
- Programs that go to a connected computer (`server/runtime-agent.ts` and what it takes along) have no dictionaries: they speak
  English, and what they say has its message in `events.json`.
- Names people gave (tasks, steps, agents, comments) are never translated.

A string in the code fails `server/test/i18n.test.ts`. If it is not a text for people (a letter table, words looked for in old
records), say why beside it: `// i18n: why`, or `// i18n:off why` … `// i18n:on` around several lines.

An agent is told its task in the language the task is written in; a name or two in Latin letters says nothing, and then it is
the language of the person behind the task. When its role or the project's rules are in another one, it is told to answer in the task's.
