# Izi Crawler: Product Spec (draft v0.37)

The screens are described in `docs/screens.md`. The order of the work is in `docs/roadmap.md`.

## Vision

Izi Crawler is a pub crawl companion. At its simplest, it records where the group went. A group can also plan the whole route in advance, use it all night, or anything in between. During the crawl the group has a map, a chat and a view of where everyone is. At the end of the night the app makes a montage of the crawl, and an SOS button is there if someone gets lost.

**Principle:** every feature is optional and available at all times. The app has no modes and does not decide for users how much to use it. How engaged a group is happens on its own, through what they choose to use. The app also doesn't nag: it sends no prompts or reminders to use it more.

## Repo plan

- Fresh start in the existing repo: github.com/Stari89/izi-crawler.
- The existing code is the main inspiration. It moves to `legacy/` when development starts.

## Core concepts

| Concept | Description |
|---|---|
| **Crawl** | One pub crawl session. Its status is `planned`, `active` or `ended`. It has 1..n members. |
| **Admin** | A member who controls a crawl: its settings and observer permissions, who is let in, removing members and messages, and ending it. The crawl creator is the first admin. A crawl can have several, and they are equal. |
| **Member** | A person taking part, with or without an account. A member has a name and an optional photo. Any number of members can use the app, from one person to the whole group. |
| **Account** | Optional. It links a person's devices, so their crawls and routes are on all of them and survive a lost phone. Nothing in the app needs one. |
| **Observer** | Someone who follows a crawl without taking part, through the crawl's observer link. They see what the observer permissions allow. They cannot check in, and cannot send or receive an SOS. The only thing they can do is write in the chat, when an admin allows it. Everyone on the web is an observer. |
| **Observer link** | The one link a crawl has for observers. All observers who open it get the same permissions. |
| **Observer permissions** | One set of rules per crawl, controlled by the admins, saying which kinds of crawl data observers can see. |
| **Venue** | A place the crawl can stop at. It comes from OpenStreetMap or is entered by a user. |
| **Route** | A reusable, ordered list of venues with a name. It belongs to its author and has no date and no members. It is private, shared by link, or public. |
| **Crawl route** | A crawl's own ordered list of planned venues. It is optional, and is copied from a route or built in the crawl. |
| **Check-in** | A member marking the crawl as being at a venue: the venue and a timestamp. A venue the member typed in has the location of the phone that made it, when the phone gave one. |
| **Stop** | One visit by the crawl to a venue. The first check-in there creates it, and it lasts until the next check-in elsewhere. |
| **Chat** | A crawl's message stream: text and photos from members, and log lines the app writes for crawl events. |
| **SOS** | A help request from one member to the rest of the crawl. Its status is `active` or `resolved`. |
| **Montage** | The summary of a crawl, generated when it ends, in the style of Spotify Wrapped. |

## Decisions

### Accounts
- Nobody needs an account. Starting, planning and joining crawls, and making and sharing routes, all work without one.
- Every install of the app has its own identity from the first open. The app asks nothing to create it.
- The identity is made on the device. The server first hears of it when the device has something to send: a name, a crawl, or an invite code the person asks about. An install that only looks around is never registered. Opening an invite link is looking around: the page shows the link's code and "Show the crawl", and nothing is sent before that press. A code typed on "Join a crawl" and sent with "Join" is the asking itself.
- "Delete my data" on Profile deletes the person's data on the server and on the device, and the device starts again with a new identity. Once the server knows the device, it needs a connection.
- With it the person's name goes from every crawl they were in or asked to join, also from what those crawls recorded earlier. The others no longer have them in the crew, and a crawl they started no longer says who started it, an ended one too. Their name stays only on the card of someone who had asked to join a crawl they started ([#111](https://github.com/Stari89/izi-crawler/issues/111)).
- What they checked in stays in those crawls, under nobody's name: the stops, their times and their places are the crawl's, and only who made them goes. The app shows such a check-in as made by "Someone" and never makes a name up for it. (Decided by Damjan, 2 Jan 2027.)
- The app asks for a name and an optional photo, once, when they are first needed: on first starting or joining a crawl, or on first making a route public. The name is required and is 1 to 40 characters; the photo can be skipped. A name changed later shows in the crawls the person is in that are still on; an ended crawl keeps the names it ended with.
- Signing in is optional and adds two things: the same crawls and routes on every device signed in to the account, and a backup. Without an account the device is the only key, and a lost or reset phone (or cleared browser data) loses its crawls and routes for good.
- Signing in on a device that already has crawls and routes adds them to the account. Nothing is thrown away.
- The app offers sign-in on the Profile screen only. It is never a step on the way to something else.

### Joining a crawl
- Nobody joins a crawl straight from an invite. Joining by link, QR code or short code sends a request, for an active and for a planned crawl, and someone in the crawl lets the person in or declines.
- The request carries the person's name and photo, so the app asks for the name first when it has none.
- The crawl has a setting, "Who lets people in", with two values: "Only admins" (the default) and "Any member". An admin can change it while the crawl is on. Someone who was removed from the crawl can only be let back in by an admin, whatever the setting says.
- Whoever may answer gets a push notification. The first answer counts.
- A request reaches only the people who may answer it. The server sends it to nobody else in the crawl, and to nobody at all once it is answered, cancelled or ended. When who may answer changes (the setting, a new admin, an admin who steps down, a member who leaves), the waiting requests follow.
- While waiting, the person sees only the crawl's name, who started it and the member count, as they were when the person asked (a change of "Who lets people in" shows them again as they are then). What they are told when the request ends (declined, or the crawl ended) repeats that and adds nothing newer. "Who started it" is the starter's name while the starter is in the crawl; once the starter has left or was removed, it stays the name they had then. They can cancel the request. A request stays until it is answered or cancelled, or the crawl ends. A person waits in one crawl at a time, and not while they are in a crawl that is on: to ask somewhere else they cancel first, and starting a crawl of their own drops the request. A crawl has room for 20 waiting requests.
- A declined person can ask again. Nothing blocks them, and the chat gets no log line for a declined request. After a decline they are told nothing more about the crawl, not even that it ended.
- The short code is 6 letters and digits, without `0`, `1`, `I` and `O`, which read alike. The server makes it when the crawl's start reaches it. A crawl keeps the one code for as long as it is on; when the crawl ends the code stops working, and a later crawl may get the same one. The link and the QR code carry the same code.
- A device gets 10 wrong codes in a window of 10 minutes, which starts with the first wrong one. After the tenth it is refused, right codes too, until that window has passed.
- This is why an invite in the wrong hands lets nobody in, and why there are no block lists and no replacing of invite codes.

### Ending, leaving and being removed
- A crawl ends when an admin ends it for everyone, or when the last member leaves.
- Leaving means deliberately tapping "leave". Losing connection or a dead battery does not count as leaving.
- **Someone who left keeps the crawl.** It moves to their past crawls, shown as it was when they left until the crawl ends, and they get the montage then. The montage covers the whole crawl, including what happened after they left. They get no more notifications from it and cannot act in it.
- Someone who left and wants back in asks to join like anyone else, and comes back as a plain member.
- **An admin can remove a member.** What the member did stays: check-ins, messages and photos. The chat gets the log line "<Name> was removed".
- **Someone who was removed keeps nothing.** The crawl closes on their device with "You were removed from this crawl". It does not go to their past crawls, and they get no montage.
- A removed person can ask to join again. Only an admin can let them back in, whatever "Who lets people in" says. A reinstalled app is a new identity and gets around this; that is accepted.
- The crawl's code shows them nothing: looking it up answers them as for a wrong code, and counts as one. The join page cannot tell the two apart, so under "Crawl not found" it offers "Ask to join anyway" for every code that was not found. For a code no crawl has the answer is "not found" again, and it counts as one more wrong try.
- While they wait, they see of the crawl only what their removal notice said: its name as it was then. Not who started it, not how many are in it, not a newer name. They are told that an admin answers, then how the request ended, and nothing newer of the crawl. So the one thing asking tells them is that the crawl is still on, and only through a request its admins see. (A request of theirs that was declined still goes from their device when the crawl ends, as anyone's does.) When their ask can leave no request (they are in another crawl, they wait somewhere else, too many people wait), the answer is "not found", as for a wrong code. Every ask of theirs counts as a try on the limit for wrong codes, so asking and cancelling over and over stops after ten in ten minutes.
- Once an admin has let them back in they are a plain member like any other: if they later leave by themselves, they are someone who left.
- A member can only be removed while the crawl is on.
- An admin cannot remove another admin.

### Admins
- A crawl can have several admins. The creator is the first. All admins have the same powers.
- An admin can make any member an admin. The chat gets the log line "<Name> is now an admin". Whoever made them one stays an admin.
- An admin can stop being one, as long as another admin remains. The chat gets "<Name> is no longer an admin".
- Making an admin and stepping down are for a crawl that is on. In an ended crawl the role only passes on, when its last admin deletes their data.
- Admins cannot touch each other: an admin cannot take the role from another admin or remove one from the crawl. An admin stops being one only by stepping down or leaving.
- When the last admin leaves and members remain, the role passes to the member who has been in the crawl longest. The chat gets a log line.
- **When every admin is silent:** nobody needs an account, so an admin's lost or dead phone could leave a crawl without anyone to end it. In an active crawl, when no admin's device has reached the server for 30 minutes, any member can ask to become an admin. The first to ask is the one who can take over. Every admin gets a push notification, "<Name> wants to become an admin", and can answer "I'm still here". If none answers in 10 minutes, the member becomes an admin and the chat gets "<Name> is now an admin". The silent admins stay admins. A phone in a pocket is silent too, which is why the request waits for an answer.

### Sign-in
- **v1:** email and password, Sign in with Google, and Sign in with Apple.
- **Possibly later:** Facebook and other providers.
- **Pluggable providers:** sign-in providers plug in, so adding Facebook or another one later is a configuration and adapter change, not a redesign.
- **Never required:** see Accounts.
- **One account, several sign-in methods:** an account can have several sign-in identities linked to it, for example both Google and Apple, so a user who changes phones or provider keeps their account.

### Location sharing
- Location sharing is off by default.
- **At check-in:** the app reads the location once, to suggest the nearby venue. Until venue search is built it is read only for a place the member names themselves, after the press that checks in, and it becomes that place's pin. Checking in at a place the crawl has been at reads no location. When the phone gives none, or the member does not allow it, the check-in is made all the same and the place has no pin.
- **Live sharing:** each member can turn it on for themselves during a crawl. It is off by default, but the app encourages it. The encouragement comes once, when joining a crawl: the join screen offers the option and explains the benefit ("your crew can find you"). The app does not ask again after that, in keeping with the no-nagging principle.
- **SOS:** the sender's live location is shared automatically until the SOS is resolved.
- The app asks for background location permission when someone joins a crawl, with the reason given as SOS. This means the permission prompt never appears during an emergency.

### Check-in trigger
- Check-in is manual only. The app never suggests or prompts a check-in on its own.
- When a member checks in, the app suggests the nearest venue (with venue search, feature 12; until then the member names the place).
- A check-in counts for the whole crawl. The first check-in at a venue creates a stop. A member who checks in at the current stop is added to it.
- There is no check-out. A stop lasts until the next check-in elsewhere.
- **The same place checked in twice.** Two members with no connection can each check in at the same place without knowing about the other, by entering it by hand or by picking it differently. That makes two stops. The app never merges stops by itself: it does not change the crawl's history on a guess.
- Instead the later stop gets a hint, "Same place as <name>?", when its check-in was made without knowing about the stop before it, that stop is at a different venue, the two places are within 50 m of each other, and no other stop lies between them. The hint sends no push notification and writes no chat line, and observers do not see it.
- The member who made that check-in, while still a member of the crawl, and any admin can then merge the two or say "No, different place". Merging makes the later stop part of the first: its check-ins count as "I'm here too", its photos belong to the first stop, and the first stop keeps its name and its place. The chat log line of the later check-in stays where it is and names the first stop. The crawl, and its montage, count one stop. Saying no removes the hint for everyone.
- A merge can be undone at any time, by the same people. The later stop comes back exactly as it was, and the hint does not return. Nothing is deleted by a merge.
- A merged stop is one stop. Changing its venue changes it as a whole. Undoing a check-in removes that one check-in, and the stop lasts as long as one check-in is left in it.
- With three such check-ins there are two hints, and each is merged on its own. A hint always names the stop that is before it now.
- All of this also works after the crawl has ended, because such check-ins often arrive late. The montage is recomputed.

### Routes
- A route is separate from a crawl. It is a named, ordered list of venues that can be used for any number of crawls.
- **Visibility:** the author sets it to private, shared by link, or public.
- **Editing:** the author can let people who opened the link edit the venues. Everyone else can only view the route, or save their own copy.
- **Access:** route links open in the app only.
- **Public routes:** when someone plans a crawl, the app suggests popular public routes near them on a map. Popularity is the number of crawls started with the route. A public route shows its author's name, and can be reported.
- **In a crawl:** a crawl copies the route it is given. The copy and the saved route then change independently. A crawl route can be saved as a route, and so can the stops of an ended crawl.

### Chat and photos
- Each crawl has one chat for its members, with text and photos.
- The app writes log lines into the chat for crawl events, such as a member joining, a check-in or an SOS. The chat is the crawl's live log.
- All photos of a crawl are sent in the chat. A photo belongs to the stop the crawl was at when it was sent.
- New messages and check-ins send push notifications, and each member can mute a crawl. Muting does not silence a request to join or a request to become an admin: they are few, and each needs an answer. This is the crew talking, so it doesn't break the no-nagging principle.
- Messages and photos written without a connection are kept on the device and sent later (see Without a connection).
- Observers can read the chat when the observer permissions allow it.
- A member can remove their own message or photo, and an admin can remove anyone's, an observer's included. An observer cannot remove a message. A grey line, "Message removed", stays in its place for members and observers. It does not say what was there or who removed it. A removed photo also leaves its stop and the montage. Log lines cannot be removed.
- An admin can also let observers write in the chat. This is off by default. An observer gives a name before the first message, their messages are marked as an observer's, and they can send text only.

### Heading home
- A member can mark themselves as heading home, and then as home safe. The crew sees both.
- The member stays in the crawl and gets the montage. Heading home is not leaving.
- The app offers to share the member's location for the trip.
- The app sends no reminder to mark "home safe", and no alert when a member doesn't.

### Without a connection
Bars are where the signal is worst, so the app keeps working there.

- **The device keeps a copy** of the member's crawls (stops, chat, crew, route), routes, past crawls and montages. Screens open from that copy at once, show the last known state with no connection, and update live with one.
- **A member's own actions work with no connection:** starting an ad-hoc crawl, checking in, sending a message or a photo, "heading home" and "home safe". Each shows on the member's device at once, is kept there, and is sent when the connection returns. The crew sees it then.
- **A member's own settings** work the same way: name, photo, muting a crawl and the location sharing choice.
- **Everything else needs a connection:** planning a crawl, starting a planned crawl, creating, editing, copying or sharing a route, invites, venue search, public routes, live location, crawl settings and observer permissions, editing a crawl's route, changing or undoing a check-in, leaving or ending a crawl, asking to join, cancelling or answering a request, removing a member, making a member an admin, stepping down as an admin, asking to become an admin and answering it, removing a message, merging two stops, undoing a merge and "No, different place", signing in, and everything an observer does. With no connection the app says so plainly and keeps nothing for later.
- **Checking in with no connection:** the member picks from the venues of the crawl's route, the venues of earlier stops, or enters their own. Venue search needs a connection.
- **A crawl started with no connection** gets its invite link and code when the start reaches the server.

Rules for what arrives late:

1. The time something happened counts, not the time it arrived. A check-in made at 22:10 and sent at 23:00 lands at 22:10, so the crew may see a stop appear in the past. A photo belongs to the stop the crawl was at when the photo was taken.
2. Two check-ins made at different venues with no connection both stand: the crawl was at one, then at the other. When the two are really one place, they still both stand, and the crew can merge them (see "Check-in trigger").
3. A wrong clock on a device is corrected by the server.
4. Sending something twice never makes two of it.
5. Something not sent yet is marked "waiting to send" and survives closing the app. If the server refuses it, it stays, with the reason and a way to discard it. Nothing disappears silently.
6. A waiting item can be discarded before it is sent.
7. After a crawl ends, something that happened before the end is accepted whenever it arrives, and the montage is recomputed. Something done after the end is refused, except merging two stops, undoing a merge and "No, different place". Two clocks can differ by half a minute, so something timed up to 30 seconds after the end counts as done at the end.
8. Something that depends on a refused item is refused too.
9. What a removed member had not sent yet for that crawl is not sent. It goes with the crawl, and the line "You were removed from this crawl" covers it. What a member made before leaving is accepted when it arrives, with the same 30 seconds as in rule 7. They are told only whether it was taken, and see it in the crawl once the crawl has ended.

The crew does not see each other with no connection. Each device shows its own actions and the crew's last known state.

### Montage format
- The montage works like Spotify Wrapped: a sequence of full-screen cards that the member taps through, one stat or highlight per card.
- It has a shareable link that opens in the app or in a browser, so people who weren't on the crawl can view it too.
- The server computes the crawl's data and stats, because the montage combines check-ins and photos from all members.
- Later: each card can be exported as an image for sharing on social media. Video comes last.

### Venue data
- Users can always enter their own venues, with a name and a location.
- **The source is OpenStreetMap,** kept in our own database. A worker loads the pubs, bars, beer gardens, nightclubs and cafes of the configured regions from OpenStreetMap extracts into PostGIS and refreshes them weekly. Venue search and "the nearest venue" are our own queries; nothing outside is called when a member searches or checks in. Any other place is entered by hand.
- **Why:** it is free, strong on pubs and bars in Europe, and its licence allows storing the data, which a stop needs. Google Places allows storing only an ID and must be shown on a Google map.
- **A stop keeps its own copy** of the venue's name and place from the moment of the check-in, and so does a route's stop. A later change or removal in OpenStreetMap does not change a crawl's history.
- **The source can be swapped or added to.** A venue has a source and that source's ID, so a second source can be added beside OpenStreetMap, for example Overture Places for regions where OpenStreetMap is thin. The design must not depend on any one provider.
- **What OpenStreetMap asks for:** the line "© OpenStreetMap contributors" where its data shows, and the venues that came from it stay under its licence (ODbL), so that table is given to whoever asks. Our own data (crawls, check-ins, routes, places entered by hand) is separate and stays ours.

### SOS
- **Recipients:** an SOS goes to every other member of the crawl.
- **Acknowledgement:** a member responds by tapping "On my way". Members keep getting notified until at least one of them responds.
- **Sender's view:** the sender sees who is on their way.
- **Resolution:** the sender, or anyone who responded, can mark the SOS as resolved. Location sharing for the SOS then stops.
- **No connection:** the SOS screen says "Not sent yet. No connection." with "Call 112" on top, because calls work without data. The app keeps trying while that screen is open and sends the SOS the moment the connection returns. The sender can cancel.
- **Escalation:** in v1 the app does not contact anyone outside the group. For emergencies, the app shows a button to call the local emergency number (112 in the EU).

### Platforms
- **One app:** the web client is the same app as the native app, built from the same Expo codebase, with the same features, the same data on the device and the same behaviour with no connection. There is no separate web client.
- **Native (iOS and Android):** the only way to take part in a crawl.
- **Web:** the rule is that on the web a user can only be an observer, never a member. Anything that requires membership (creating, joining, checking in, SOS) is unavailable on the web, and so are admin actions, because an admin is a member. **This rule is not built yet:** the app is first built to work the same everywhere, and the rule is added on top later. "(native)" in the feature list below marks what the rule will cover.
- **One browser tab at a time:** only one tab can hold the app's data. The newest tab wins: opening the app in a second tab takes over at once, and the first tab stops and says "Izi Crawler is open in another tab", with "Use it here" to take it back. It comes back to the screen it was on. When the newer tab is closed, the first one carries on by itself. On a phone or a tablet a tab also lets go of the data when it goes to the background and takes it back when it is in front again, with no message and no press (unless another tab in front has the app: then it says so, as above), because those browsers freeze a background tab, and a frozen tab could never hand the data over. Nothing unsent is lost, because it is kept on the device and the tab that holds the data sends it.
- **The browser is a weaker home for data than a phone:** it has no secure storage, it may delete a site's data after a period without visits, and it sends nothing while the page is closed. Signing in matters more there. When a name is saved the app asks the browser to keep the site's data; the browser decides, and some ask the person.
- **Join link:** opens the app if it is installed. If it isn't, the link goes to the app store, and on the web it offers to observe the crawl instead. **Built so far:** the link that is shared is the web app's address with the code, `https://<web app>/join/<CODE>`, because it works for someone without the app; it opens the web app's join page, where the person can ask to join like anywhere else (the web's observer-only rule is not built). That page has the line "Have the app? Open it there", which opens the installed app through its own link, `izicrawler://join/<CODE>`. The web link opening an installed app by itself, and the way to the app store, are not built (#61).

### Observers
- **One link and one set of rules:** each crawl has exactly one observer link. Everyone who opens it sees the same thing.
- **Sharing:** anyone can share the observer link. It is not tied to whoever shared it.
- **Permissions:** only an admin can change what observers see.
- **Live changes:** permissions can change at any point during the crawl, and the change takes effect for observers straight away. To shut observers out completely, an admin hides everything.
- **What can be shown:** observers can potentially see any kind of crawl data, live locations and SOS events included. In v1 the kinds are: route, check-ins, photos, chat, members, live locations and SOS events. "Members" is who is on the crawl, and who is heading home or home safe.
- **Same views as members:** an observer gets the same views of a crawl as a member, without the actions. A view with nothing allowed on it is not shown.
- **Montage:** members, and those who left the crawl, see the whole montage. Anyone else, someone who was removed included, sees it with only the kinds observers were allowed when the crawl ended.
- **Extensibility:** the permission model is a list of data kinds, not fixed fields. Each new feature that produces crawl data registers its own kind, so it can be shown to or hidden from observers.
- **Transparency for members:** members can always see what observers can currently see. The live location sharing toggle states clearly whether observers will see the member's location too.

### Hosting and deployment
- **Docker everywhere:** every backend service runs in a container, defined in Docker Compose. The same images run in staging, beta and production (local development runs the API from source).
- **Environments:** local development (Docker Desktop on each developer's PC), staging and beta. Staging and beta both run on Damjan's mini PC (Ubuntu Server), reached over VPN and SSH.
- **Beta:** production-grade data integrity: tested migrations and nightly backups to the NAS. Downtime is acceptable.
- **Production:** not decided. When the project goes to production, it moves to proper hosting. Because everything is in containers, moving means redeploying the same images there.
- **Portable by design:** all configuration comes from environment variables. Nothing is tied to the mini PC, so production can use managed services (database, object storage) instead of self-hosted containers without changing code.
- **Not used:** the shared hosting at hitrost.net (dko.si). It has no Docker support and no PostgreSQL.

## Features (v1)

### 1. Start a crawl (native)
- The creator becomes the crawl's first admin, and can make other members admins.
- **Ad-hoc:** one tap starts it. The name is optional and there is no plan.
- An admin can name a crawl that is on, and take the name away again. A name is 1 to 40 characters, as a person's.
- A crawl with no name is shown by when it started: the weekday and the part of the day, such as "Friday night". Morning is from 05:00, afternoon from 12:00, and night from 17:00 to 04:59; the hours after midnight belong to the day before, so 01:30 on Saturday is "Friday night". The time is read on the clock of the device that shows the name, so members in different time zones can see different names.
- **One active crawl at a time:** a person is in at most one active crawl. While in one, starting or joining another is not offered. A start made on another device with no connection is refused when it arrives, with the reason "You are already in a crawl".
- **Planned:** set a date and time, choose a saved route or build one on the spot, invite members. An admin starts a planned crawl by hand; nothing starts at the planned time on its own.
- An ad-hoc crawl can gain stops as it goes. A planned crawl can go off-route.
- An admin can change the observer permissions at any time, let people in, and remove a member.
- During a crawl, members have four views: a map (members, the route and its progress), the stops (visited, current and still ahead), the chat, and the crew (where everyone is and how to get back to them). Checking in is one tap away from all four.
- The member who made a check-in, and any admin, can undo it. An undone check-in does not come back.
- The member who made a stop's first check-in (who moved the crew there), and any admin, can change the stop's venue. The stop moves as a whole, to a place the crawl has been or to a new one, and a new place keeps the pin of the old one.
- Both work only while the crawl is on, and only for someone who is a member at that moment.

### 2. Join a crawl (native)
- Ask to join by invite link, QR code or short code. No account is needed. An admin lets the person in, or any member, when the crawl allows that.
- The join screen offers live location sharing, which is off until the member turns it on.

### 3. Check in (native)
- Check in at a venue. The app suggests the nearest venue; the member can also pick one or enter their own. (Built so far: checking in at a place the member names or one the crawl has been at, with and without a connection, "I'm here too" in one tap on the stop the crew is at, the list of stops, in the crawl and on its Past crawl, and where the crew is on the crawl's strip, on Home and on the Crew tab; a stop's own screen with who checked in, undoing a check-in and changing the stop's venue. The nearest venue and picking one come with feature 12.)
- Any member can check in, and the check-in counts for the whole crawl.
- Merge two stops that are the same place, and undo the merge.
- Photos are not part of a check-in. They go to the chat.

### 4. Montage (native and web)
- Generated when the crawl ends.
- A sequence of cards in the style of Spotify Wrapped. Candidate cards:
  - The route on a map.
  - Totals: number of stops, distance walked, duration.
  - A timeline of the stops.
  - The longest stop and the quickest stop.
  - Photo highlights.
  - Who took the most photos, and who checked in the most.
- Only cards with data appear. A crawl with check-ins but no photos still gets a full montage.
- It can be viewed by members, and by those who left, and shared.

### 5. SOS (native)
- Any member can trigger it, for being lost or for an emergency.
- Every other member gets a push notification with the sender's live location. Notifications repeat until someone taps "On my way".
- The sender sees who is on their way.
- The sender's location stays shared until the SOS is resolved, by the sender or by a responder.
- In an emergency the app also shows a button to call the local emergency number (112 in the EU). The app does not replace calling 112.

### 6. Observe a crawl (native and web)
- Follow a crawl through its single observer link, without taking part.
- Write in the chat, when an admin allows it.
- Shows whatever the observer permissions currently allow. A change of permissions applies straight away.
- When the crawl ends, it links to the montage.

### 7. Routes (native)
- Create a route, and add, remove and reorder its venues.
- Share it by link, view-only or editable, or make it public.
- Browse your own routes, routes shared with you, and popular public routes nearby on a map.
- Use a route for a crawl, or save a copy of someone else's.

### 8. Chat (native; observers read, and write if allowed)
- Text and photos between the members of a crawl.
- Log lines for crawl events, written by the app.
- Remove your own message or photo. An admin can remove anyone's.

### 9. Crew and heading home (native)
- See where the crew is and how far each member is from it, and get directions to the current stop.
- Mark yourself as heading home, then as home safe.

## Non-goals (v1)

- Engagement modes, settings or limits.
- Taking part in a crawl from the web.
- A separate web client.
- More than one observer link per crawl, or different permissions for different observers.
- A social feed, posts or public profiles. The legacy app had these; they are dropped. A public route shows its author's name and nothing more.
- Likes, ratings or comments on routes.
- Venue ratings or reviews.
- Splitting tabs or payments.
- SOS escalation outside the crawl group, such as emergency contacts or services.

## Technology (decided)

- **App:** Expo / React Native, one codebase for iOS, Android and the web (Expo web).
- **Backend:** Docker containers, run with Docker Compose.
- **API:** NestJS + TypeORM.
- **Database:** PostgreSQL + PostGIS, instead of the legacy MySQL. PostGIS handles the geo queries properly (nearest venue, distance walked, venues near a point).
- **Real-time:** WebSockets (a NestJS gateway with Socket.IO). Each crawl has a room, and the server filters observer events by the observer permissions.
- **Push notifications:** Expo Push Service (FCM and APNs). SOS repeats are sent by a server-side worker. On iOS they are time-sensitive notifications; critical alerts are not in v1.
- **Background location:** `expo-location` + `expo-task-manager`, sending updates over HTTP while the app is in the background.
- **Map:** MapLibre on all three platforms (`@maplibre/maplibre-react-native` on Android and iOS, MapLibre's browser library on the web), with one dark style file of our own for all of them. Tiles come from OpenFreeMap; the tile source is one address in the configuration, so tiles of our own or a paid provider are a configuration change. Google's and Apple's maps were not chosen: two different looks, and no web.
- **Venues:** OpenStreetMap extracts loaded into PostGIS by a worker (see "Venue data").
- **Photos:** S3-compatible object storage, uploaded directly from the app with presigned URLs. Garage in development, staging and beta (MinIO's free edition was discontinued).
- **Exposure:** subdomains of `izi-crawler.dko.si` (wildcard DNS to the mini PC's static IP, router port forwarding 80/443, Caddy on the host for TLS and reverse proxy). The detailed infrastructure design is kept locally (git-ignored, `docs/superpowers/`) and isn't in the repo.
- **Data on the device:** a SQLite database on the device (and in the browser) that every screen reads from. It holds a copy of what the server sent and an outbox of the member's own unsent actions. The app sends the outbox to the API and asks the API for what changed since its last sync; the WebSocket carries the same changes live. The server stays the single truth and keeps every rule, the observer permissions included. The detailed design is kept locally (`docs/superpowers/`).
- **Repo layout:** a monorepo with workspaces: `apps/mobile`, `apps/api`, `packages/shared`.
- **Auth:** email and password, Google and Apple sign-in (more providers later), JWT access and refresh tokens for accounts, and an identity created on the device for everyone, signed in or not.

## Look

- Dark only. The app is used at night, and the look is built on a dark base.
- React Native Reusables' setup on Uniwind (Tailwind classes, `cn`, `components.json` for later `add`s). The components in `apps/mobile/src/components/ui/` are hand-written and ours to change.
- Colours and fonts are tokens, in `apps/mobile/global.css` and `apps/mobile/src/theme/tokens.ts`. Fonts: Unbounded for titles, Inter for text, JetBrains Mono for small labels.
- The sunset gradient (orange, pink, violet) is an accent only: primary button, centre tab button, the border of one card per screen.
- The SOS red is a gradient (`#FF4A3D` to `#E5173F` to `#C2125C`, 120 degrees); the flat `#E5173F` is for map pins, thin outlines and dots. Both are reserved for SOS. Destructive actions are plain text with a muted icon.

## Investigations (later)

Each is a GitHub issue with the details.

1. **Production hosting** ([#57](https://github.com/Stari89/izi-crawler/issues/57)).

## To define later

Each is a GitHub issue with the details. New ones are opened as issues with the label `decision`, not added here.

1. **Default observer permissions** ([#50](https://github.com/Stari89/izi-crawler/issues/50)).
2. **Public routes: reports, and no routes nearby** ([#52](https://github.com/Stari89/izi-crawler/issues/52)).
3. **Signing out** ([#53](https://github.com/Stari89/izi-crawler/issues/53)).

## Open questions

None at the moment.
