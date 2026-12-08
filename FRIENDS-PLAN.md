# Friends confirm it's you: design plan (SIGN-IN-PLAN Phase 7.1)

Written 7 December 2026. The three recommendations in section 5 were approved
on 8 December, and section 12 says what checking the plan against the code
changed. It's decision 4 in `SIGN-IN-PLAN.md`: friends who share a group with someone can
let them back in once that person has lost every other way, so it no longer
depends on you being reachable.

## 1. The idea in one paragraph

Sam has lost his phone and never saved his key. Instead of asking you, he
calls two people he shares a Divvy group with, Priya and Ravi. Each of them
opens Divvy, taps Sam's name and chooses "Help Sam get back in", and reads
Sam a short code. Sam types both codes into his new phone. An hour later he's
signed in, unless someone stops it first: if anyone still has Sam's old
phone, it's told straight away and can stop it. If Sam shares Divvy with only
one person, one code is enough, but the wait is 24 hours. It's how Apple's
"recovery contacts" work, adapted to Divvy's groups.

## 2. Why friends read out a code, not a link

The other common design has the locked-out person send their friends a link.
That's the design scammers love. "Hi, it's Sam, new number, I lost my phone,
can you tap this for me?" is a well-known WhatsApp scam, and a link makes it
one tap. With a code, the friend chooses whose account it's for (they tap
Sam's name themselves), and the code has to be passed on, which happens
naturally on a call or in person. The friend's screen says plainly that a
message from a new number isn't enough.

## 3. Step by step

**On Sam's new phone**
1. "I already use Divvy", then "I can't get in". The sheet that opens now
   has "Get back in with friends" above the message form.
2. It says: "Call someone you've shared a group with for a while. Ask them to
   open the group's settings in Divvy and tap Help someone get back in.
   They'll read you a code."
3. Sam types Priya's code. Divvy says: "That's Priya's code. Now ask one
   more person from your groups for theirs." (With only one person who can
   help, it says instead that there's a 24-hour wait, and when it ends.)
4. Sam types Ravi's code. Divvy says: "You'll be signed in at 16:40. If you
   still have another device signed in, it's been told and can stop this."
5. Sam can close Divvy. When he opens it after 16:40 on the same phone, he's
   in, and Divvy offers Face ID or a new key straight away (as now, after a
   sign-in with a code).

**On Priya's phone**
1. In the group's settings she taps "Help someone get back in" and picks Sam.
   Or on Sam's page under Friends, in its settings, "Help Sam get back in".
2. The sheet says: "Only do this if you've spoken to Sam yourself, on a call
   or in person, and he's lost every way into Divvy. A message from a new
   number isn't enough. That's a common scam."
3. She taps "I've spoken to Sam". A code shows: "Read this to Sam. It works
   once, for the next 15 minutes." Underneath: "Sam's other devices will be
   told."
4. Afterwards she's told whether Sam got back in, or whether it was stopped.

**On Sam's old phone, if anyone still has it**
1. When the first code is typed in, it gets a notification: "Priya is helping
   someone into your account. If that isn't you, open Divvy and stop it."
2. Home shows a card until it's over: "Someone is getting into your account
   with friends' help. They'll be signed in at 16:40." With two buttons:
   "Stop it" and "That's me".
3. "Stop it" cancels it at once. Priya and Ravi are told it was stopped, in
   case someone was pretending to be Sam.

## 4. The rules that keep it safe

- **Who can help:** someone who's in a group with Sam right now, where both
  of them have been members for at least 30 days. Placeholders, deleted
  accounts and Sam himself can't. This stops a stranger who got hold of a
  group's invite link from joining today and vouching tomorrow. The 30 days
  start again when someone rejoins a group, or claims a placeholder in it.
  Only groups Sam has done something in himself count: made it, joined it or
  added to it. Anyone with Sam's friend code can put him in a group, and could
  otherwise do that and wait 30 days.
- **How many:** two different people. If only one person can help, one code
  and a 24-hour wait. If nobody can, Sam asks you, as now (LET-IN.md).
  When someone takes another person out of a group, or deletes the group,
  everyone else who was in it needs two people for the next 30 days, so nobody
  can clear the others away to become the only helper. If Sam needs two and
  only one can help, that friend is told before they make a code, and Sam asks
  you.
- **The codes:** nine digits, easier to hear down a phone than letters. Each is
  for one account only, works once, lasts 15 minutes
  and is stored only as a fingerprint, like every sign-in code. Both codes
  must be for the same account. One person can make at most three a day.
- **The wait:** 1 hour with two codes, 24 hours with one, so a phone that's
  still around has time to stop it.
- **Only the new phone gets in.** The request lives on the phone the codes
  were typed into. A code read out to the wrong person is useless once the
  right phone has used it, and the request can't be moved to another phone.
  It runs out after 48 hours without a second code, or 24 hours after it's
  ready if Sam doesn't open Divvy.
- **One at a time:** one request per account at once. Starting again with a
  new code ends the one before, for when Sam typed the first into the wrong
  browser. After "Stop it", friends can't help with that account for 7 days;
  you still can.
- **No chains:** someone let in by friends in the last 30 days can't help
  anyone else yet, so taking over one account doesn't open the next.
- **Everyone is told** (rule G9): Sam's devices at the first code and when
  it's done, the helpers when it's done or stopped.
- **A record** of each time: whose account, who helped, when, and whether it
  went through or was stopped. `find` in LET-IN.md shows it. One that ran out
  unused is deleted after 30 days.
- **Guessing:** typing codes is limited per address, as "Sign in with a
  code" is now.
- **Nothing new about anyone** (rule G10): who helped and when, nothing else.

## 5. Decisions for you (my recommendation first)

1. **Codes read out, not a link sent.** Recommended: codes, for the reason in
   section 2. The cost: helping takes a call or a visit, not one tap.
2. **A wait even with two friends.** Decision 4 had no wait for two friends.
   Recommended: add a 1-hour wait, because the "new number" scam could fool
   two friends within minutes, and the hour is when Sam's real phone, if he
   still has it, gets to say no. The cost: someone who really is locked out
   waits an hour.
3. **Who can help.** Recommended: in a group together for at least 30 days.
   Shorter lets a new member vouch for someone they barely know; longer
   leaves new groups with nobody.

## 6. What it touches

- **Server:** friend codes, the request on the new phone, the wait, "Stop
  it", the record and the notifications. New routes go into the permission
  table and the bad-input test like every other.
- **Screens:** "Help Sam get back in" on a person's row in a group and on
  their Friends page. "Get back in with friends" in "Can't get in?", the code
  boxes and the waiting screen. The card on Home and its notification. All
  load only when opened, so Home stays inside its download limit
  (MOTION-SPEC 7).
- **Motion:** none new. The sheets and the card move as existing ones do.
- **Words:** every new line goes through the humanizer and the app-writing
  rules, as since 6.1.
- **Written records:** RULES (G9 passes for friends too, plus new rules for
  the above), ASVS 2.5, the privacy page and terms, LET-IN.md (your way stays
  the fallback), a What's new item, and the README.

## 7. Phases (one small PR each, with proof)

Friends' help stays switched off on the live site until 7.6, so nobody can use
it before "Stop it" exists.

1. **7.2 The server.** Codes, requests, the wait, stopping, the record and
   the notifications, with every rule above tested on its own. No screens.
2. **7.3 The helper's side.** "Help Sam get back in" and its code.
3. **7.4 The new phone's side.** "Get back in with friends", typing codes,
   waiting, and signing in.
4. **7.5 The old phone's side.** The notification, the card on Home and
   "Stop it", and telling the helpers.
5. **7.6 The written records, and switching it on.** Privacy page, terms,
   RULES, ASVS, What's new, LET-IN.md and README.

## 8. How it gets checked

- Unit tests for each rule: who can help (29 and 30 days, left the group, a
  placeholder, himself), one code with one helper, two codes for different
  accounts, the same helper twice, an expired code, a used code, the wait,
  stopping it, the 7-day block, the no-chains rule, the record.
- `situations.mjs`, with four phones at once: Sam's new phone, Priya, Ravi
  and Sam's old phone. It runs the whole thing, including "Stop it", a code
  read to the wrong phone, and the one-friend, 24-hour case (with the clock
  moved on).
- The keyboard and screen reader checks, long names and Arabic and Hebrew,
  Day and Night pictures, and download sizes, before each screen PR.

## 9. Considered and left out

- **A link the person sends to friends.** Section 2.
- **Friends voting in the app without talking to them.** Too easy to tap yes
  without thinking.
- **Three or more friends.** Most Divvy groups are small. Two, or one with a
  wait, fits how people use it.
- **Signing out the old phone automatically.** If it's really Sam, his lost
  phone can be removed from Your devices once he's in. If it's not Sam, that
  phone is what stops it.

## 10. Risks, said plainly

- **Two friends could be fooled, or could lie together.** The call, the
  warning, the 30 days, the wait and the notification make it harder, not
  impossible. Your way stays, and the record shows who helped.
- **One person could join a group twice,** with a second account, and after 30
  days count as two. The group sees both join, and Sam's devices are still told.
- **Someone with no other device and no notifications on gets no warning.**
  That's also the person who's genuinely locked out, so the wait is what
  protects them.
- **If the connection drops at the very moment Sam is signed in,** he has to
  start again with new codes. Letting the same request in twice would also let
  someone back in after Sam had removed their device.
- **It's built for later.** Today everyone using Divvy knows you, and your
  way works. This is for when they don't.

## 11. Technical notes for future sessions

- Tables: `HelpCode` (helper, account, code hash, expires, used) and
  `HelpRequest` (account, a hash of the new phone's secret, the two helpers,
  ready at, expires, stopped, done). `HelpRequest` is also the record.
- Who can help: memberships of the account and the helper in the same group,
  both `leftAt` null, both `presentSince ?? joinedAt` at least 30 days ago.
  `Membership.presentSince` is set on rejoining and on claiming a placeholder.
- A group counts only if the account has an activity in it from after its own
  `presentSince ?? joinedAt`, "member.left" aside.
- Whether two are needed: more than one person could help (someone held back by
  the no-chains rule still counts), or `Person.twoHelpersUntil` is in the
  future. Removing someone and deleting a group set it, for everyone in the
  group but whoever did it, when there are at least two others.
- The rules are in `src/server/help.ts`, and its tests take them one by one.
- The switch is `DIVVY_FRIENDS_HELP=1` on the server. Unset, every help route
  answers 404. 7.6 removes it.
- The new phone keeps the request id and secret in local storage. It asks for
  the state when opened and claims the session once `readyAt` has passed
  (`startSession`, then `notifyNewDevice`).
- `DashboardDto` gains the open request, for the card on Home. The
  housekeeping job (`server/jobs.ts`) clears old codes, and requests that ran
  out unused.

## 12. What checking it against the code changed (8 December)

Before building:

- Claiming a placeholder keeps the placeholder's joining date, and rejoining
  keeps the old one. Either would have let a stranger with an invite link pass
  the 30 days at once. Hence "the 30 days start again".
- A group's owner can remove members, and could have made themselves the only
  possible helper. Hence "still counts towards needing two".
- On an iPhone, Safari and the home-screen app don't share storage, so a code
  typed into the wrong one is likely. Hence "starting again ends the one
  before".

While building the server (7.2):

- "Someone who was removed still counts" couldn't be kept as first written:
  removing someone who has no bills deletes their membership row, and deleting
  a group deletes all of them. A date on the person replaced it. Leaving a
  group yourself no longer makes anyone need two, since nobody can make
  someone else leave.
- Being added to a group needs no agreement, so 30 days in one proved nothing.
  Hence "only groups Sam has done something in himself".

While building the helper's screen (7.3):

- The code became nine digits ("482 719 356"), because b, d, p and t sound
  alike on a call. A guessed one doesn't sign anyone in by itself.
- There's no Copy button, so passing it on means saying it.
- In a group it's one row in the group's settings, then a list to pick from,
  rather than a button beside every member's name.

While building the new phone's screens (7.4):

- It's a full screen in setup rather than part of the "Can't get in?" sheet, so
  it can be what Divvy opens on while Sam waits. The invite page leads to the
  same screen, at `/?back-in`.
- The waiting screen says where to come back to ("in this browser", or "from
  your home screen"), since only that one can sign in.
- Signing in any way on that phone forgets the request. Left behind, it would
  have signed the next person straight in after Sam signed out.
- Sam has lost his key, so being let in stops an old check of it counting, and
  Home asks him to back up his account.
- A code can be typed in Arabic or Persian digits.
- Until 7.6, `<html data-friends-help>` tells the signed-out screens whether
  friends' help is on.

While building the old phone's side (7.5):

- "That's me" only hides the card, on that device and for that request, with
  Undo. It doesn't shorten the wait.
- The friends are told by notification, so one with notifications off hears
  nothing. After "Stop it", Divvy therefore asks Sam to call them.
- "Stop it" tapped just too late says it's already over, and to look in Your
  devices for one he doesn't know.
- Important news (What's new opening by itself) waits while the card is there.
