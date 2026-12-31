import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountRefusal, parseLimitError } from '../engines.ts'
import { refusedAgain, restsUntil, type Refusal } from '../accounts.ts'

test('an engine that ran out of its limit: the account is empty until the time it names', () => {
  const now = new Date('2026-12-11T10:00:00').getTime()
  // Codex, as it really says it (2026-12-11)
  const codex = parseLimitError('You’ve hit your usage limit. To continue using Codex and get access to GPT-5.3-Codex, start a free trial of Plus today (https://chatgpt.com/explore/plus), or try again at Jan 1st, 2027 1:53 PM.', now)
  assert.deepEqual(codex, { limitWeek: 0, resetWeekAt: new Date('2027-01-01T13:53:00').getTime() })
  assert.deepEqual(parseLimitError(`Claude AI usage limit reached|${now / 1000 + 7200}`, now), { limit5h: 0, reset5hAt: now + 7_200_000 })
  assert.deepEqual(parseLimitError('You\'ve hit your limit · resets 1pm (Asia/Jakarta)', now), { limit5h: 0, reset5hAt: new Date('2026-12-11T13:00:00').getTime() })
  // Claude Code as it really says it (2026-12-11): the window is named, so a reset past 5 hours stays the 5-hour one
  assert.deepEqual(parseLimitError("You've hit your 5-hour limit · resets 6pm (Asia/Jakarta)", now), { limit5h: 0, reset5hAt: new Date('2026-12-11T18:00:00').getTime() })
  assert.deepEqual(parseLimitError("You've hit your weekly limit · resets 11am", now), { limitWeek: 0, resetWeekAt: new Date('2026-12-11T11:00:00').getTime() })
  // a reset on the same day: Codex gives the time alone (2026-08-28, 14:31 in its zone; its window said resets_at 18:50)
  const sameDay = (at: string) => `You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at ${at}.`
  assert.deepEqual(parseLimitError(sameDay('6:50 PM'), new Date('2026-08-28T14:31:12').getTime()), { limit5h: 0, reset5hAt: new Date('2026-08-28T18:50:00').getTime() })
  assert.deepEqual(parseLimitError(sameDay('11:09 AM'), now), { limit5h: 0, reset5hAt: new Date('2026-12-11T11:09:00').getTime() })
  // Claude Code's week gives its day, with no year
  const week = (at: string, from: string) => parseLimitError(`You've hit your weekly limit · resets ${at} (Asia/Jakarta)`, new Date(from).getTime())
  assert.deepEqual(week('Nov 17, 9am', '2026-11-14T10:00:00'), { limitWeek: 0, resetWeekAt: new Date('2026-11-17T09:00:00').getTime() })
  assert.deepEqual(week('Jan 2, 4:30pm', '2026-12-30T10:00:00'), { limitWeek: 0, resetWeekAt: new Date('2027-01-02T16:30:00').getTime() })
  // read a second after the minute it names: the limit refills now, not in 5 hours, a day or a year
  const minute = (from: string) => new Date(from).getTime() + 60_000
  for (const said of [sameDay('6:50 PM'), sameDay('Aug 28th, 2026 6:50 PM'), "You've hit your 5-hour limit · resets 6:50pm (Asia/Jakarta)", `Claude AI usage limit reached|${new Date('2026-08-28T18:50:00').getTime() / 1000}`])
    assert.deepEqual(parseLimitError(said, new Date('2026-08-28T18:50:01').getTime()), { limit5h: 0, reset5hAt: minute('2026-08-28T18:50:01') }, said)
  assert.deepEqual(week('Nov 17, 9am', '2026-11-17T09:00:01'), { limitWeek: 0, resetWeekAt: minute('2026-11-17T09:00:01') })
  assert.deepEqual(parseLimitError(sameDay('12:00 AM'), new Date('2026-08-28T23:59:30').getTime()), { limit5h: 0, reset5hAt: new Date('2026-08-29T00:00:00').getTime() })
  assert.deepEqual(parseLimitError("You've hit your 5-hour limit · resets 3am", new Date('2026-08-28T23:30:00').getTime()), { limit5h: 0, reset5hAt: new Date('2026-08-29T03:00:00').getTime() })
  assert.deepEqual(parseLimitError('usage limit', now), { limit5h: 0, reset5hAt: now + 5 * 3_600_000 })
  assert.equal(parseLimitError('Движок завершился с кодом 1: boom', now), undefined)
  assert.equal(parseLimitError(undefined, now), undefined)
})

test('account refusals have safe reasons and exclude local failures', () => {
  assert.equal(accountRefusal('Not logged in · Please run /login'), 'Нужен вход')
  assert.equal(accountRefusal('401 Unauthorized: invalid API key'), 'Нужен вход')
  assert.equal(accountRefusal('Your organization has been disabled'), 'Нет доступа')
  assert.equal(accountRefusal('Your account has been locked. Please contact support.'), 'Нет доступа')
  assert.equal(accountRefusal('Account database is locked'), undefined)
  assert.equal(accountRefusal('File account.json is locked'), undefined)
  assert.equal(accountRefusal('429 Too Many Requests'), 'Исчерпан лимит')
  assert.equal(accountRefusal('EACCES: permission denied, open file'), undefined)
  assert.equal(accountRefusal('No conversation found with session ID'), undefined)
})

test('an account that keeps refusing rests longer each time, up to 6 hours', () => {
  const min = 60_000, unpaid = 'Просрочена оплата'
  let r: Refusal | undefined, now = 1_000 * min
  const rests: number[] = []
  for (let i = 0; i < 9; i++) { r = refusedAgain(r, unpaid, now, now); rests.push((restsUntil(r) - now) / min); assert.equal(r.retryAt, now + 5 * min); now = restsUntil(r) }
  assert.deepEqual(rests, [5, 10, 20, 40, 80, 160, 320, 360, 360])
  // two runs refused at once are one refusal; another reason starts over; a spent quota is asked every 5 minutes
  const one = refusedAgain(undefined, unpaid, now, now)
  assert.equal(refusedAgain(one, unpaid, now - 1, now + 1).times, 1)
  assert.equal(refusedAgain(r, 'Нужен вход', now, now).times, 1)
  assert.equal(restsUntil({ reason: 'Исчерпан лимит', retryAt: now, times: 9 }), now)
})
