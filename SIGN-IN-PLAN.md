# Divvy: never losing your account, without email (plan, in progress)

Written 5 December 2026. Replaces the email version of this plan; section 9
says why email is parked. The recommended choices in section 2 were approved
the same day. Section 13 says what's built so far.

## 1. The idea in one paragraph

People's groups and money are already safe on Divvy's server. What they lose
is the way to prove who they are. So the plan makes sure that everyone has a
way back in that survives losing their phone, that Divvy itself knows whether
they do, and that on a new phone they're led to it before they can make a
second, empty account. The main way is Face ID or a fingerprint, which Apple
or Google save to the person's own account by themselves. That's the
automatic, WhatsApp-style backup. The second way is the recovery key,
now saved to Notes, Drive, email or WhatsApp with one tap, and used again by
picking that saved file. For the rare person who has lost everything, you (and
later their friends) can let them back in.

## 2. Decisions for you (my recommendation first)

1. **Can new people skip protecting their account?**
   Recommended: no. Setup asks for Face ID, or for saving the key, and there's
   no "Not now". Friends joining from an invite link are asked right after
   joining. For them "Not now" is allowed, and Home keeps a reminder until
   it's done.
2. **Signing out after 180 days unused.**
   Recommended: raise it to 400 days, the most Chrome allows. Divvy is used in
   bursts, a trip and then nothing for months. Without email, being signed out
   is much more serious. The cost: a lost phone that nobody signs out stays
   signed in for longer.
3. **An emergency way for you to let someone back in.**
   Recommended: yes, for now, since you know everyone who uses Divvy. When
   someone has lost everything, you confirm it's them (in person or by phone),
   and I make a one-time 5-minute sign-in code for their account from the
   server. They type it into "Sign in with a code". Their other devices are
   told, and the privacy page says this can happen.
4. **Friends confirm it's you (later).**
   For when Divvy has people you don't know. Recommended: two friends who
   share a group with them confirm. If they share Divvy with only one person,
   one friend plus a 24-hour wait. Their other devices are told and can cancel
   it. This gets its own design plan before it's built.
5. **A "What's new" screen in You.**
   Recommended: yes, as in section 6.

## 3. Rules the finished work must meet

These can each be checked, and each gets a test. They're in `RULES.md`
as G1 to G10 (A was already taken by accessibility), each with its check
and where it stands.

- **G1.** Divvy knows, for every account, whether it has a way back in that
  survives losing the phone. That's Face ID saved to the person's Apple or
  Google account, or a recovery key that has been checked.
- **G2.** Anyone without one sees "Back up your account" on Home, on every
  device, until they have one. The reminder is kept on the server, so it
  never disappears because a browser cleared its storage.
- **G3.** Saving the key takes one tap into the phone's share menu, so it
  can go to Notes, Files, iCloud Drive, Google Drive, Mail or WhatsApp.
  Copying it and saving it as a file still work.
- **G4.** Signing in with the key works by picking the saved file or by
  pasting, both from setup and from You.
- **G5.** On a phone that holds a Divvy passkey, Divvy offers it before the
  person can make a second account.
- **G6.** After signing in on a new phone any other way, Divvy offers to set
  up Face ID there, once.
- **G7.** No update signs anyone out, or changes money, groups or history.
- **G8.** Every way in that works today keeps working.
- **G9.** Any sign-in made for someone else (by you, or later by friends)
  tells the person's other devices, and leaves a record.
- **G10.** Nothing new is stored about anyone beyond what's needed for this.
  No email, no phone number.

## 4. Every situation, and what happens

**New person.** Name, then "Protect your account".
- With Face ID, Divvy checks the phone saved it to iCloud or Google.
- If it didn't (for example, iCloud Keychain is off), Divvy says so in
  plain words and asks them to save the key as well.
- Without Face ID, they save the key through the share menu, usually into
  Notes.

**Friend joining from an invite link.** They join first. Right after, they
get one screen to protect their account. "Not now" is allowed, and Home
reminds them on every device until it's done.

**The 3 people already using Divvy.**
- After the update, each sees a "What's new" message once.
- Anyone without a safe way back gets "Back up your account" on Home.
- Divvy can't tell from the past whether a Face ID was saved to iCloud. So
  "Check my Face ID" in You asks for Face ID once and records the answer. It
  then says "Saved to your Apple account" or "Only on this phone".
- "Check my key" lets them pick or paste the key they saved, to prove it
  still works.

**New phone, with Face ID that was saved to iCloud or Google.**
- They open Divvy. On the welcome screen, or as soon as they start typing a
  name, the phone offers "Sign in with passkey" above the keyboard.
- One look or one touch, and they're back.

**New phone, with the key saved in Notes or Drive.**
- "I already use Divvy", then "Sign in with a recovery key".
- They pick the saved file, or copy the key from Notes and paste it.
- Then Divvy offers Face ID on the new phone, so next time is easier.

**Deleted the home-screen icon, same phone.**
- Safari usually still has their sign-in, so they just add the icon again.
- If not, Face ID or the key works as above.

**Not opened for months.**
- With 400 days (decision 2), most people never notice.
- If they are signed out, Face ID or the key gets them back.

**Made a second account by mistake.** "Combine two accounts" in You, now
also by picking the key file.

**Face ID was only on the old phone and they never saved a key.** This is
what the plan exists to prevent: setup and the Home reminder catch it while
the old phone still works. If it happens anyway, they're treated as "lost
everything".

**Lost everything.** They tap "I can't get in" on the sign-in screen,
which tells them to ask you (decision 3), and later lets them ask friends
(decision 4).

**On a computer.** Usually the passkey from their phone works by scanning a
QR code, which is built into the browser. Otherwise they use "Sign in with a
code" from their phone, which already exists.

## 5. What else this touches (so nothing is forgotten)

- **Setup:** "Not now" goes (decision 1). New: the Face ID check, the share
  menu and picking a file.
- **Welcome screen and invite page:** the passkey offered above the keyboard,
  and "I can't get in".
- **Home, Needs you:** "Back up your account" comes from the server.
- **You:**
  - "Check my Face ID" and "Check my key".
  - The share menu for the key.
  - "Download a backup" renamed "Download my data", because it's a copy you
    can read, not a way back in.
- **Your devices:** each Face ID passkey says "Saved to your Apple account",
  "Saved to your Google account" or "Only on this device".
- **Railway setting:** set the passkey address setting (`DIVVY_RP_ID`)
  explicitly to today's address, so Face ID can never break by accident.
  This changes a live setting, so I'd ask you first.
- **Privacy page and terms:** that you can help someone back in when asked,
  and later that friends can. The terms currently say "we may not be able to
  restore your account".
- **Written records:** RULES (adds them as G1 to G10, and changes P4 if the 180
  days changes), the ASVS security checklist (recovery, session length),
  README and FEATURE-AUDIT.
- **Look and feel:** every new screen in Day and Night, small phones, large
  text, keyboard only and a screen reader. It stays inside the download
  limits in MOTION-SPEC section 7. Any new motion goes into MOTION-SPEC in
  the same PR.
- **Old code that goes away:** the "is the key saved?" flags kept only in the
  browser, and the 5 November date rule in `server/backup.ts`. The server
  record replaces both.

## 6. "What's new" in You

- **Where:** a "What's new" row in You, under About. It has a small dot when
  there's something unread. There's no dot on the tab bar, so it never nags.
- **What:** a short list, newest first. Each item is a title, one or two
  sentences, and at most one button (for example "Back up now").
- **Something important** is also shown once, as a sheet, the next time the
  app opens. Only a few times a year.
- **Things people have to do** go in Home's "Needs you", which is where they
  already look.
- **New people** start with an empty list, not a backlog.
- **Read once, everywhere:** what's been seen is kept on the server, so a
  second device doesn't repeat it.
- **First item:** "Never lose your account: save your key to Notes, or check
  your Face ID is saved."

## 7. Phases (one small PR per item, each with proof)

**Phase 1: Divvy knows who's safe.**
1. Record whether each Face ID passkey is saved to Apple or Google, both when
   it's made and each time it's used. Add "Check my Face ID", and show it in
   Your devices.
2. "Check my key" (pick or paste), recorded on the server.
3. "Back up your account" on Home driven by the server, on every device. The
   browser-only flags go away.
4. Set the passkey address setting in Railway (with your OK).

**Phase 2: saving and using the key.**
1. The share menu on the setup key screen and in You.
2. Sign in by picking the saved file, in setup and in "Combine two accounts".
3. Rename "Download a backup" to "Download my data".

**Phase 3: no second accounts on a new phone.**
1. The passkey offered above the keyboard, on the welcome screen, the name
   step and the invite page.
2. Offer Face ID once after signing in on a new phone with a key or code.

**Phase 4: setup and staying signed in.**
1. Setup without "Not now" (decision 1), and the invite page's version.
2. 400 days (decision 2), with RULES and the security checklist updated.

**Phase 5: tell the people already using Divvy.**
1. The "What's new" screen and its row in You.
2. The one-time sheet.

**Phase 6: your emergency help (decision 3).**
1. "I can't get in" on the sign-in screen, telling people to ask you.
2. A written, step-by-step way for me to make a one-time sign-in code from
   the server once you've confirmed who it is. Their other devices are told,
   and a record is kept.
3. Privacy page and terms updated.

**Phase 7: friends confirm it's you (decision 4).**
1. A design plan first.
2. Then build it. "I can't get in" then offers it too.

Why this order: Divvy has to know who's safe before it can remind the right
people. Saving the key properly comes before setup insists on it. The
existing people are told once everything they're told about works.

## 8. What I can and can't check myself

- **Can check:** everything on the server, every screen, keyboard and screen
  reader, sizes, and passkeys using Edge's built-in pretend Face ID. That
  pretend Face ID can act as saved or not saved to an account, so both cases
  get tested.
- **Can't fully check without a real phone:** what the real share menu lists
  on an iPhone or Android, and iCloud actually copying a passkey to a new
  iPhone. These rely on Apple and Google behaving as documented. I'll test
  everything around them, and say clearly in each PR what wasn't checked on a
  real phone.

## 9. Considered and left out

- **Automatic backups every 3 days.** Nothing is lost on the server, a web
  app can't save to Notes or Drive by itself, and a restored copy wouldn't
  reconnect with friends. Face ID is the automatic backup.
- **Email sign-in.** It would need a web address of Divvy's own (about $10
  to $15 a year) for 3 people today. Parked, not rejected. If you already
  own a web address, it could be used for free later.
- **Saving the key as a photo.** Photos get shown to people, shared and put
  in albums, and the key opens the account.
- **Saving the key in the phone's passwords.** It syncs through the same
  Apple or Google account as Face ID, so it adds little.
- **An App Store app.** Costs money and doesn't solve accounts on its own.

## 10. Costs

None. No new services, no new packages, no fees.

## 11. Risks, said plainly

- **Your emergency help means you can sign into anyone's Divvy.** You already
  can, since you own the database. The plan makes it honest: it's
  written down, announced to their devices and recorded.
- **Friends confirming is a trust trade.** Two friends who lie together could
  let someone into another person's account. That's why there's a second
  friend or a wait, and why it's built last.
- **Removing "Not now" from setup adds a step.** It's one tap for Face ID.
- **400 days** keeps a forgotten phone signed in longer. Any device can still
  be signed out from Your devices.

## 12. Technical notes for future sessions

- **Credential fields:** add `backedUp Boolean?` and `deviceType String?`.
  Fill them from SimpleWebAuthn's `registrationInfo.credentialBackedUp` and
  `credentialDeviceType`, and update `backedUp` from
  `authenticationInfo.credentialBackedUp` on every verified sign-in or proof
  (`server/passkey.ts`). Add `checkedAt DateTime?` on recovery credentials,
  set by "Check my key" (`recoveryKeyMatches`) and by a successful restore.
- **The account's state (built in #228):** `DashboardDto.wayBack`, computed
  on the server by `server/way-back.ts`:
  - `safe`: a passkey the phone says is backed up, or a recovery key shown to
    work (`checkedAt`, or `lastUsedAt` from signing in with it before checks
    existed);
  - `check-face-id`: a passkey whose backup isn't known yet (made before
    #225). One Face ID in Your devices settles it;
  - `check-key`: anything else, including a passkey only on this phone.

  Home's "Back up your account" and You's warning read this. The
  localStorage flags, "I've already saved it" and `server/backup.ts` are
  gone. The sessionStorage stash of a new key during setup stays.
- **Passkey above the keyboard:** SimpleWebAuthn
  `startAuthentication({ optionsJSON, useBrowserAutofill: true })` with
  `autocomplete="username webauthn"` on the field. Abort it when the form is
  submitted or the step changes. Built as `usePasskeyAutofill`
  (`components/identity/passkey-autofill.ts`). Testing it: Edge's pretend
  Face ID refuses the offer at once when it holds no passkey, where a real
  phone keeps it open, so "no passkey" cases use a browser without it. A
  passkey copied to another pretend phone must carry its latest use count
  (`WebAuthn.getCredentials` after each use), or the server rightly refuses
  it as cloned.
- **Share menu:** `navigator.share` with a `divvy-recovery-key.txt` File when
  `navigator.canShare({ files })`. Otherwise share the text. Otherwise fall
  back to the download that exists now.
- **Picking the file:** `<input type="file" accept=".txt,text/plain">`, read
  as text, and find the `dvy_` key with a pattern. Paste stays.
- **Staying signed in:** `SESSION_IDLE_DAYS` in `lib/identity.ts`, 400 since
  Phase 4.2, like the cookie, which rolls forward on use. The housekeeping
  job (`server/jobs.ts`) deletes sessions past it.
- **Emergency help:** a script run on the server through Railway (with the
  person's OK each time) that makes a `DeviceLink` for a chosen person, prints
  only the code, records it and calls `notifyNewDevice`.
- **What's new:** a list in code (`src/lib/whats-new.ts`) plus
  `Person.whatsNewSeenAt`, when they last opened it. An item older than the
  account isn't shown, so new accounts need nothing set. An item marked
  `important` also opens by itself on Home (`components/news-on-open.tsx`).
- **Before each PR,** run CLAUDE.md's checks: browser suites,
  keyboard-check, a11y-tree, long-text, sizes, and the approved pictures in
  Day and Night.

## 13. Progress

- **Phase 1.1, part one (#225):** Divvy records whether each passkey is backed
  up (when it's made and every time it's used), and Your devices shows it, with
  a warning for one that isn't.
- **Phase 1.1, part two (#226):** "Check if it's backed up" in Your devices
  asks the phone with one Face ID, without signing in, for any passkey Divvy
  can't vouch for yet.
- **Phase 1.2 (#227):** "Check your key" in the Recovery key sheet: paste the
  key or choose the saved file, and Divvy says whether it works. A pass is kept
  on the server (`Credential.checkedAt`), and signing in with the key counts.
  The sheet's warning no longer says a new key signs other phones out. The
  file picker (`KeyInput`) is ready for the sign-in screens in Phase 2.
- **Phase 1.3 (#228):** the server decides who sees "Back up your account",
  on Home and in You, on every device: anyone without a backed-up passkey or
  a key shown to work. The browser-only flags, the 5 November date rule and
  "I've already saved it" are gone. Someone who saves the key in setup is
  asked to check it once; signing in with it counts.
- **Phase 1.4:** nothing to change. Railway's `DIVVY_RP_ID` and `DIVVY_ORIGIN`
  were already set to the live address (checked on 5 December by comparing,
  without printing them).
- **Phase 1 done:** the rules are in `RULES.md` as G1 to G10.
- **Phase 2.1 (#231):** "Save to Notes or Files" on the setup key screen and in
  You's Recovery key sheet sends `divvy-recovery-key.txt` to the phone's share
  menu; the words where files can't be shared, and the download where nothing
  can. Hidden without a share menu. Setup's warning says "don't give it to
  anyone". The three buttons stack under 360 pixels wide.
- **Phase 2.2 (#232):** every box that asks for the recovery key also takes the saved
  file, through "Choose the saved file": signing in from setup and from an
  invite, Combine two accounts ("Choose its saved key file") and confirming
  it's you before deleting the account. A key pasted with words around it, as
  copied from a note, works everywhere, and Enter signs in.
- **Phase 2.3 (#233):** "Download a backup" is "Download my data" in You, and says
  it can't be used to sign in. The file is `divvy-my-data-<date>.json`. The
  privacy page and the terms (dated 6 December 2026) say the new name.
- **Phase 2 done.**
- **Phase 3.1 (#234):** a Divvy passkey on the phone (Face ID come across with
  iCloud or Google) is offered above the keyboard in setup's "What's your
  name?" box and the invite page's name box. Picking it signs in instead of
  making a second account; on the invite page they then join as themselves.
  The welcome screen has no typing box for it to appear in, so it keeps its
  "Sign in with fingerprint or face" button. Where the phone holds none,
  nothing shows. Continue, Join and Back take the offer away, even before
  its challenge has arrived on a slow connection; a pick that fails says why
  and it's offered again.
- **Wording pass (December 2026):** every line the plan added to the app was
  read again for plain, normal app wording, and the ones that fell short were
  rewritten. You says "Download your data" (it sat under "Your data" as
  "Download my data"; the file is `divvy-data-<date>.json`) and "Check key".
  Every key box is labelled "Paste your recovery key", with "Choose the file
  you saved" under it ("Choose the other account’s key file" in Combine two
  accounts). The invite page says "I already use Divvy", as the welcome
  screen and the saved key file do. Setup no longer says the same thing twice
  ("don’t give it to anyone" is gone), the reminders in You say why, and the
  privacy page and the terms are dated 7 December 2026. From here on, new text
  gets the same check before its PR.
- **Phase 3.2:** signed in on a new phone with the key or a sign-in code,
  in setup or on an invite page, a phone with Face ID or a fingerprint gets
  one screen: "Skip the key next time" (or "the code"), with "Use Face ID
  or fingerprint" and "Not now". On an invite it comes before Join, under
  the group. It isn't asked again until the next sign-in with a key or code.
  Where the phone already holds the account's passkey, it says so and makes
  no second one.
- **Phase 3 done.**
- **Phase 4.1:** signing up has no "Not now": "Protect your account" offers
  Face ID or the key, and the key screen has no way past it but saving.
  Without Face ID on the phone, it only talks about the key ("Save a
  recovery key", not "instead"). Face ID that the phone didn't save to an
  Apple or Google account gets "Save a recovery key too", which says why
  and leads to the key screen. Someone who has just joined from an invite
  sees the same screens with "Not now" still there, and Home keeps asking.
- **Phase 4.2:** a device now stays signed in until it has gone 400 days
  unused, up from 180, matching the cookie. The privacy page says 400 days
  instead of six months; RULES P4 and the ASVS checklist (3.3.2) say why.
- **Phase 4 done.**
- **Phase 5.1:** "What's new" is the first row in You's About, with a dot
  while something in it is unread. Opening it marks it read on the server
  (`Person.whatsNewSeenAt`), so the dot goes on every phone. The items are in
  `lib/whats-new.ts`; someone whose account is newer than an item doesn't
  see it, so new people start with "Nothing new yet". The first item is
  "Never lose your account", with "Back up now" for anyone not backed up.
  The privacy page now lists what you've read (Activity and What's new).
- **Phase 5.2:** an item marked important opens by itself, once, the next
  time Divvy opens on Home, a moment after Home has settled. It shows what's
  unread, says "You can find this again under You, What’s new.", and counts as
  read on every phone the moment it opens. It waits for the next visit when
  this one began with setup or signing in, or with adding an expense, and it
  never opens over another panel. "Back up now" there, and "Back up your
  account" on Home, now open the recovery key or Your devices in You
  directly, instead of leaving people to find the row further down.
- **Phase 5 done.**
- **Fixed after Phase 4.1:** someone joining from an invite who reloaded on
  "Save a recovery key too" came back on the screen before it, and tapping
  Face ID again said "That didn't work", because the phone already held the
  passkey. Setup now asks the server whether that passkey is saved to Apple
  or Google, and carries on from there.
- **Phase 6.1:** every sign-in screen has "I can't get in": the welcome
  screen once the ways to sign in show (it replaces "Something wrong? Tell
  us" there), the key and code screens, and the invite page's three views.
  It opens the "Something wrong?" form as "Can't get in?", which works
  signed out. It first says how to get a code from another device, then
  asks for a name and how to reach them. Your phone says "Someone can't
  get in". The key screen no longer says an account can't be got back.
- **Fixed after 6.1:** going Back from the key or code screen folded the
  welcome screen's sign-in choices away again, so someone had to tap "I
  already use Divvy" a second time. They now stay open.
- **Phase 6.2:** `LET-IN.md` is the step by step for letting someone back
  in: when it's allowed (you've checked it's them and said go ahead, each
  time), what you do and what I run. `scripts/let-in.mjs`, inside the server's
  container, finds the account and makes a one-time code for it, good for
  5 minutes, typed into "Sign in with a code". It replaces any code not yet
  used, tells the person's devices that have notifications on ("A sign-in
  code was made for your account"), and keeps a record with the reason in a
  new `LetIn` table, marked when the code is used. Deleting the account
  deletes its records; combining accounts keeps them.
- **Phase 6.3:** the privacy page has a new section, "If you can't get in":
  we check it's you outside Divvy, make a code that works once for 5 minutes,
  tell your devices, and keep a record of each code. It also says what "I
  can't get in" collects (a name and how to reach you, used only to get in
  touch) and that the records last as long as the account. The terms no
  longer say only "we may not be able to restore your account": they say to
  tap "I can't get in", and that a code can follow once we've confirmed it's
  you. Both list a sign-in code from another device as a way in.
- **Phase 6 done.**
- **Phase 7.1:** `FRIENDS-PLAN.md`, approved on 8 December 2026. Friends read
  out a code, there's a 1-hour wait even with two of them (24 hours with
  one), and helpers must have been in a group with the person for 30 days.
- **Phase 7.2:** the server side of friends' help, switched off on the live
  site (`DIVVY_FRIENDS_HELP`) until 7.6. Codes, the request on the new phone,
  the waits, "Stop it", the record and the notifications are all in
  `src/server/help.ts`. Two rules changed while building it (FRIENDS-PLAN
  section 12): taking someone out of a group, or deleting one, makes everyone
  else in it need two helpers for 30 days, and only groups the person has
  done something in themselves count.
- **Phase 7.3:** the helper's screen. "Help someone get back in" is in a group's
  settings, and "Help Sam get back in" in the settings on Sam's page under
  Friends. It asks whether you've spoken to them, warns that a message from a
  new number is a common scam, then shows nine digits to read out. Hidden
  while friends' help is switched off.
- **Phase 7.4:** the new phone's screens. "I can't get in" now has "Get back in
  with friends": who to call, a box for the codes, then when you can get in.
  Opened after that, Divvy signs in by itself and offers Face ID. It's there on
  the invite page too. Hidden while friends' help is switched off.
- **Phase 7.5:** the old phone's side. While friends are helping someone in,
  every device signed in to the account has a warning at the top of Home, with
  who's helping, when they can sign in, "Stop it" and "That's me". Hidden while
  friends' help is switched off.
- **Phase 7.6:** friends' help is switched on for everyone. What's new tells
  people about it, the privacy page and terms say how it works and what's kept,
  and RULES (G9, and the new G11 to G13), ASVS, LET-IN.md and the README are up
  to date. That's every phase of this plan.
- **After the plan:** someone let back in with a code made on the server is
  asked to back up their account again, as friends' help already did. Once
  the code is used, an old check of their key stops counting, and the same
  goes when it's used to combine two accounts.
