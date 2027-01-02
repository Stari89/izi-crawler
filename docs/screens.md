# Izi Crawler: Screens (draft v0.22)

This is the rough design of the app's screens: what each one holds and where its buttons lead. It is not a visual design. `docs/spec.md` holds the product rules; this document follows it.

The screens were agreed flow by flow on 11 Dec 2026, from wireframes. On 21 Dec 2026 signing in became optional and the app got its behaviour with no connection (see "No connection"), and joining by approval, several admins, removing a member and removing a message were added, and then merging two stops that are the same place. Items marked **(open)** are not decided.

## Screen map

```
Home (Crawls tab │ "Crawl!" button │ Routes tab, profile in the corner)
   │
   ├── Join a crawl ── Join page ── Waiting to be let in ── Location ─────┐
   │                   (first time only)          ▼
   ├── Start a crawl ─────────────────────── Active crawl
   │                                          ├─ Map tab
   │                                          ├─ Stops tab ── Stop
   ├── Plan a crawl ── Planned crawl ── Start ┤  Chat tab
   │        └── Choose a route                ├─ Crew tab ── Heading home
   ├── Routes ── Route ── Share a route       ├─ Check in ── Pick a place
   ├── Past crawl ── Montage                  ├─ SOS (sender / receiver)
   └── Profile ── Sign in / Create account    ├─ Invite
                                              └─ Crawl settings
Observer link ── Observer view ── Montage
```

## Entry

There is no Welcome screen. The app opens on Home and asks nothing first. An invite link on a new install opens the join page.

### Sign in / Create account
- Opened from Profile only. Nothing in the app needs it.
- Continue with Google, continue with Apple, or email and password. "Forgot password?" is here.
- Creating an account is the same screen. It has no name field: the name comes from Profile.
- After signing in, the user is back on Profile.

### Home
- A bottom bar with three items: the Crawls tab, a round gradient button labelled "Crawl!" in the middle, and the Routes tab.
- The profile is an avatar in the top right corner of both tabs: the user's photo, their initial, or a plain person icon before they have a name.
- **Crawls tab:** one big card, then the planned crawls and the past crawls.
- The card changes with the user's situation:
  - in an active crawl: that crawl, with "Back to crawl";
  - waiting to be let into a crawl: that crawl, with "Cancel";
  - on the day of a planned crawl: that crawl, with "Open", and "Start the crawl" for an admin;
  - otherwise: "Start a crawl", in one tap.
- The card's text in each state:
  - active: the label "Live now" with a live dot, the crawl name, the crawl's crew line (for example "Crew is at Lajbah"), and "Back to crawl". Before the first check-in the line is "No stops yet", and while the crawl's start has not reached the server it is "Waiting to send". With no connection the crew line says how old it is, as the crew strip does: "Crew is at Lajbah, as of 22:40";
  - waiting: the label "You asked to join", the crawl name, who started it and the member count (for someone who was removed from that crawl only its name, as it was then), "Waiting for an admin to let you in" (or "Waiting for the crew to let you in" when any member may answer), then "Open", which opens "Waiting to be let in", and "Cancel". Someone who was removed always sees the admin line. When the request was declined, the card's label is "You were not let in", with "Ask again" and a close button. When the crawl ends first, the card disappears. "Cancel", "Ask again" and the close button need a connection: with none they are off and the card says "Needs a connection". While a request waits, Home asks the server for the answer every few seconds, and the card becomes the crawl when the person is let in;
  - today: the label "Today · <time>", the crawl name, a line with the stops and the crew, then "Start the crawl" and "Open" for an admin, or "Open" alone for a member;
  - idle: the label "Tonight", "Going out?", "Start now and invite the crew on the way." and "Start a crawl".
- A crawl whose start the server refused is not a crawl the user is in. It shows as a row above "Planned", with its name, "Not sent: <reason>" and "Discard". It does not block a new start, and the app does not open to it.
- A past crawl's row has its name and the day it ended ("Ended Sat 12 Dec"), and opens "Past crawl".
- On the phones, pulling the Crawls tab down asks the server for anything new. The web has no such gesture and needs none: the app asks when the page comes to the front.
- A group of crawls with no rows loses its heading: "Planned" and "Past" show only when they hold a crawl. With neither, one line says "Planned and past crawls will show up here."
- **"Crawl!" button:** a sheet with "Start a crawl", "Plan a crawl" and "Join a crawl". While the user is in an active crawl, "Start a crawl" and "Join a crawl" are disabled, with the line "You are in a crawl". While a request to join waits they are disabled too, with "You asked to join a crawl": the request is cancelled first, on the card.
- **Routes tab:** see Routes.
- While the user is in an active crawl, the app opens straight to it.
- A crawl the user was removed from disappears from Home, and closes if one of its screens is open. A plain notice at the top of Crawls says so: the crawl's name as it was then, and "You were removed from this crawl". It never says who removed them. With Crawls open and a connection, it appears by itself within a few seconds, as the end of a crawl does. It stays until its close button is pressed, which needs no connection. Someone removed from two crawls has two notices, the newest first; someone an admin let back in has none for that crawl. Anything of theirs for that crawl that was not sent yet goes with it: a check-in that was waiting to send is not sent, also one a try had gone out for.
- Starting a crawl for the first time opens "Who are you?" before Location.
- A crawl that was discarded, or one this device does not hold, shows "Crawl not found". An ended crawl opened by its address, whichever of its screens it names, opens as "Past crawl".

## Joining and inviting

### Join a crawl
- Scan the QR code or type the short code. **Built so far:** the code only. The field takes the 6 characters in any case, with spaces or dashes, and a pasted join link gives its code. "Join" is on once the text is a code, and opens the join page. Scanning comes with the QR code.
- An invite link skips this screen.

### Join page
- Where an invite leads: its link, or its code sent with "Join". It shows the crawl first, so the person knows it is the right one: the label "Live now", its name, who started it and the member count. Then "Ask to join": nobody joins without being let in.
- A link that was only opened, on a device the server does not know yet, shows the link's code and "Show the crawl" first, with the line "Nothing has been sent yet. This asks the server which crawl has the code." The crawl shows after that press. A device the server knows, and a code sent with "Join", show the crawl at once.
- A person with no name is asked for one here, above the button (the title is then "Who are you?"); the button waits for it. A person who has a name sees "You'll ask as <name>."
- Someone who is in a crawl sees "You are in a crawl" and "Back to crawl". Someone who waits to be let in sees "You asked to join this crawl." or, for another crawl, "You asked to join <name>" with "Cancel that request before you ask to join another crawl."; both have "See your request".
- A code no crawl has, and the code of a crawl that has ended, show "Crawl not found". So does the code of a crawl the person was removed from: the page cannot tell them apart. After ten wrong codes in ten minutes the page says "Too many tries. Wait a few minutes.", for a right code too.
- Under "Crawl not found" the page has the line "If you were removed from this crawl, you can still ask to join again. An admin answers." and the button "Ask to join anyway", for every code that was not found. It asks with the name the person has. Someone who was removed then waits on "Waiting to be let in". For any other code the page shows the plain "Crawl not found" again, with no button, and the try counts as one more wrong code. The button needs a connection ("Needs a connection" with none). Too many tries shows the "Too many tries" page; any other answer shows as a line under the button, which stays.
- Looking a code up and asking need a connection. With none the buttons are off with "Needs a connection", and a look-up that got no answer has "Try again".
- When the page is the only screen (a link opened from outside the app, on a phone), it has "Back to Crawls".
- In a browser the page has one more line: "Have the app? Open it there".

### Who are you?
- Asks for a name and an optional photo, once: the first time the user starts or joins a crawl, or makes a route public. The name is required, 1 to 40 characters; the button stays disabled without one. The photo is a round button with a camera icon; skipping it is fine.
- When joining, the name is asked on the join page, under the crawl.
- When starting, there is no crawl to show. The button is "Continue". A user who already has a name skips this screen.
- There is no sign-in on this screen.

### Waiting to be let in
- Opened by "Ask to join". It shows the crawl card again, the line "Waiting for an admin to let you in" (or "Waiting for the crew to let you in" when any member may answer) and "Cancel". Nothing else of the crawl shows. Someone who was removed always sees the admin line, and their card has only the crawl's name as it was when they were removed: not who started it and not the member count. The same goes for their card on Home. The line "You will get a notification." comes with notifications.
- Only Crawls is beneath it: the screens the person asked from are gone.
- The app can be closed while waiting: the request stays, and shows as the card on Home.
- Let in: the screen moves on to Location, with no tap (until Location is built, to the crawl). While the screen is open the app asks the server for the answer every few seconds.
- Declined: the line becomes "You were not let in", with "Ask again" and "Back to Crawls". It names nobody, and the card no longer says "Live now": a declined person is told nothing more of the crawl.
- "Cancel" withdraws the request and goes back to Home.
- When the crawl ends while the request is open, the line becomes "This crawl has ended", with "Back to Crawls". When it ends after a decline, there is nothing left to show: the open screen goes to Crawls.
- Asking, cancelling and the answer all need a connection.

### Location
- Shown once per crawl to everyone who is let into it, and to the person who starts it.
- Offers live location sharing (off by default) and says what observers can see.
- Explains that SOS needs location access. "Continue" brings up the phone's permission prompts, then opens the crawl.
- Refusing the permission doesn't block joining. An SOS then goes out without a location.

### Invite
- Opened from the Crew tab of a crawl, and from the title row of a planned crawl. Any member can open it.
- Join section: the QR code, the short code and "Share join link", which hands the link to the phone's share sheet (a browser without one copies it and says "Link copied"). The QR code comes with its slice. An invite lets nobody in by itself: whoever uses it asks to join, and a line under the code says who lets them in (an admin, or anyone in the crawl).
- A crawl that has ended has no invite: its code stops working, and the screen leads to the past crawl.
- Observer section: "Share observer link", with a line on what observers see now.

## Routes

A route is a reusable list of stops with a name. It has no date and no members.

### Routes
- The second tab of Home. It is also the picker when planning a crawl ("Choose a saved route"), where it opens over the plan with a close button and no bottom bar.
- Three sub-tabs: Nearby, Mine and Shared.
- **Nearby:** a map that starts at the user's location, with public routes drawn on it, and a "Popular here" list below. The map can be panned to look at another town. Popularity is the number of crawls started with the route.
- **Mine:** the user's own routes and "New route".
- **Shared:** routes whose link the user opened.

### Route
- The route on a map and the ordered list of stops.
- The author can add, remove and reorder stops, and rename, share or delete the route. Stops are reordered by dragging a handle and removed with a bin button.
- People who opened an editable link can add, remove and reorder stops. They can't rename, share or delete it.
- Everyone else sees it read-only, with "Save a copy to my routes".
- "Use for a crawl" opens Plan a crawl with the route filled in.
- Someone else's public route shows the author's name and the times used, and has "Report this route". The author's name leads nowhere: there are no profiles.

### Share a route
- Visibility, one choice: only me, people with the link, or everyone (public). The chosen option has the gradient border.
- A separate switch: "People with the link can edit the stops".
- "Share link". The link opens in the app only.
- Making a route public for the first time opens "Who are you?" for a user with no name, because a public route shows its author's name.
- Setting it back to "only me" makes the link stop working and removes the route from the others' lists.

## Planning

### Plan a crawl
- Name, date and time, and the route. Only the date is required.
- Route: "Choose a saved route" or "Build one here". A chosen route shows as a card with a remove button. With nothing chosen, the crawl has no route.
- The crawl gets its own copy of the route. Later changes to the saved route don't reach the crawl, and changes in the crawl don't reach the saved route.

### Planned crawl
- Opened from "Planned" on Home, by the admins and by members who were let in.
- Shows one card with the date, the member count and "Invite", then the route on a map and in a list.
- A "Wants to join" group sits under the card, the same as on the Crew tab. The member count opens the list of members, with the same member's sheet without "Show on the map". "Become an admin" is for an active crawl only.
- An admin has "Start the crawl". Nothing starts or notifies on its own at the planned time.
- The settings open from a gear in the header. They hold the name, the date, the route, "Who lets people in" and the observer permissions (both the same as the active crawl's), "Save as a route", "Stop being an admin" and "Delete". "Delete" has no colour.

## The active crawl

One screen with four tabs and a "Check in" button, in a bottom bar like the one on Home (a round gradient button, labelled "Check in").

### Shared parts
- **Title row:** back to Home, the crawl name, and a red SOS pill in the top right corner. SOS is in the same place on every tab. The name stays on one line. A crawl with no name shows the one made from its start ("Friday night", see the spec), by the clock of the device that shows it. With no connection, a small muted "Offline" pill sits beside the name. An observer sees the name and an "observing" pill, with no back arrow and no SOS.
- **Bottom bar:** Map, Stops, "Check in", Chat (with the unread count), Crew. The places are on the left, the people on the right, and "Check in" is in the middle, on every tab.
- **Crew strip** (Map and Chat): where the crew is, for how long, and the next stop with its distance, for example "Crew is at Lajbah, 35 min, next: Kavarna Rog, 400 m". Tapping it opens the Stops tab. With no connection it shows its age in place of the duration: "Crew is at Lajbah, as of 22:40".
- As built so far (feature 3, slice 4): "Crew is at Lajbah" with "35 min" under it, and no next stop and no distance until routes and the map are built. Before the first stop there is no strip. The age with no connection is the time the device last heard from the server (a sync that sent and fetched everything), or the time the stop began when that is later: a check-in the user made with no connection is newer than anything the server sent. When that was not today the day is named too ("as of Sat 12 Dec, 22:40"). Only the strip and Home's card say their age: the Stops tab's rows and "With the crew" on the Crew tab show the same last known state under the "Offline" pill alone.
- **SOS banner:** while someone else's SOS is open, a red bar sits under the header on every screen that has one (for members; observers get none), with the sender and the distance. A tap opens the SOS receiver screen. The sender sees no banner, because their only screen is "SOS sent". Dev has a "Sample SOS" switch (Off, Theirs, Mine) to show it.

### Map tab
- The map fills the screen, with the crew strip floating over its top. It is dark, in the app's colours, and the same on Android, iOS and the web. A small "© OpenStreetMap contributors" line sits in its corner, as on every map in the app.
- Members who share their location.
- With a route: the route line, split into done and still ahead, and the stops as numbered pins.
- Without a route: the check-ins so far, joined by a line.
- Tapping a venue or a stop pin offers "Check in here".

### Stops tab
- Visited stops, the current one and those still ahead. Without a route, it lists the stops so far.
- The next stop has its own "Check in" button: one tap, with no venue to pick.
- Stops ahead have "Directions", which opens the phone's maps app.
- "Add a stop" opens the place picker.
- Off-route check-ins appear where they happened.
- A check-in that is waiting to send shows its stop dimmed, with a clock icon and "Waiting to send". A check-in that arrives late from another member appears at the time it happened, so a stop can appear earlier in the list.
- A stop that may be the same place as the one before it has the line "Same place as <name>?" under its name. The rule for when is in `docs/spec.md` ("Check-in trigger"). Observers do not see the line.
- As built so far (feature 3, slice 3): the stops so far, the newest first, under the heading "Stops · 3"; "No stops yet" before the first. The stop the crew is at has the gradient border and a live dot. Each row has the place's name, "Arrived 22:10 · Stayed 35 min" ("So far 12 min" on the current stop, by the device's clock), and who checked in, whoever made the stop first: "Ana", "Ana and Bor", "Ana and 2 more", with "You" for the user. Someone who has deleted their data is "Someone". A row opens the Stop screen (slice 5). There are no stops ahead, no "Check in" on a next stop, no "Directions" and no "Add a stop".
- **"I'm here too"** (feature 3, slice 4): the row of the stop the crew is at has the button "I'm here too" for a user who has not checked in there. One tap adds them to the stop, with no screen between, no second stop and no location read; it works with no connection like any check-in. Once they are in the stop the button is gone. If the crew moved on in the moment of the press, nothing is checked in and the tab says "The crew has moved on. You were not checked in." The bar button stays "Check in": without live location the app cannot tell whether the user is at the crew's stop.
- A stop the user made that is waiting to send is dimmed, with the clock icon, "Waiting to send". When the user only added themselves to a stop, the row is not dimmed and says "Your check-in is waiting to send". "Discard" for either is on the Stop screen (slice 5). There, once a try to send it has gone out, "Discard" is off with the line "A try to send it has gone out. It can be discarded only once the server has answered."
- A check-in the server would not take is no stop: nobody else has it. It is a row above the stops with the place's name, "Not sent: <reason>" and "Discard".

### Chat tab
- Text messages and photos from members.
- Log lines written by the app, mixed in: joined, left, was removed, is now an admin, is no longer an admin, checked in ("Ana checked the crew in at Lajbah"), route changed, heading home, home safe, SOS sent, SOS resolved, crawl started, crawl ended.
- Tapping a check-in line shows that stop on the map.
- All photos of the crawl are sent here. A photo belongs to the stop the crawl was at when it was taken.
- New messages and check-ins send a push notification. Each member can mute a crawl.
- A message, photo or check-in line made with no connection appears at once, dimmed, with a clock icon and "Waiting to send". It is sent when the connection returns. A long press offers "Discard".
- A long press on a sent message or photo offers "Remove" to the member who sent it and to admins. An observer cannot remove a message. A grey line, "Message removed", stays in its place for everyone, observers included. It does not say what was there or who removed it. A removed photo also leaves its stop and the montage. Log lines have no "Remove". It needs a connection.
- An item the server refused stays in place with "Not sent: <reason>" (for example "Not sent: the crawl has ended") and "Discard". It is not red.
- With no connection, an observer's message field is replaced by the line "Needs a connection".

### Crew tab
- **Strip:** where the crew is measured from the user ("250 m from you, 3 min walk"), with "Directions".
- **Me:** the location sharing toggle, with the line on what observers see.
- **Wants to join:** shown above the members, to whoever may answer (admins, or every member when the crawl says "Any member"), and only while there are requests. The heading counts them ("Wants to join · 2"), and the Crew tab's icon carries the same count on every tab of the crawl, so someone on the Map sees that a request came. One row per request: the photo or initial, the name, "Decline" and "Let in". Neither asks first: a declined person can ask again. The first answer counts and the row disappears for everyone. The request of someone who was removed earlier shows to admins only, with the small line "Removed earlier" under the name. Both buttons need a connection: with none they are off, with the line "Needs a connection". When the answer came too late the line under the rows says so: "<Name> is no longer waiting: they were answered already, or they cancelled."
- **Members:** one status line each: with the crew, how far away, not sharing, or gone home. As built so far (feature 3, slice 4): a member who has checked in at the stop the crew is at has the line "With the crew" (on the user's own device their own check-in counts before it is sent); nobody else has a line until live location is built. Each has their photo or initial. Admin and low battery show as small labels next to the name. A button shows the member on the Map tab. "Invite" sits next to the heading. Several members can have the Admin label.
- **A member's sheet:** tapping a member opens a sheet with "Show on the map". An admin also gets "Make admin" and "Remove from the crawl", each with a confirmation. Neither shows on another admin. Whoever made someone an admin stays one. The actions have no colour.
  - Each asks first, in the sheet: "Make <Name> an admin?" says what an admin can do and that it cannot be taken back ("only they can stop being an admin"); "Remove <Name> from the crawl?" says the crawl goes from their device and that only an admin can let them back in. Each has its own button and "Cancel".
  - Both need a connection: with none the rows are off, with "Needs a connection". Done, the sheet closes and the Crew tab shows it. The removed member's crawl closes on their device, and their Crawls names it with "You were removed from this crawl".
  - When it cannot be done the sheet says why and stays: the member became an admin in the meantime ("<Name> is an admin now, and an admin cannot be removed."), the member is no longer in the crawl, the person is no admin any more, the crawl has ended, the crawl changed at the same moment ("Try again"), or the server was not reached ("Could not reach the server. If it got through all the same, the crew shows it when you are back online."). When it was done but the device could not read it back yet, the sheet stays and says so ("<Name> was removed. It shows here after the next sync."). It is never sent again by itself.
  - When what the sheet offers changes while it is open (the member leaves, is removed or becomes an admin; the person stops being an admin) it says so in one line and offers only "Close". When the crawl ends or the person is removed, it closes with the crawl's other screens.
  - Until "Show on the map" is built (feature 6) the sheet has only the admin's two actions, so only an admin's rows of members who are no admins open it (they carry a small arrow); every other row is plain. In the browser the sheet is a dialog: the focus moves into it and stays there, Escape or a click beside it closes it, and the focus goes back to the row.
- **Become an admin:** when no admin has been connected for 30 minutes, a row under the heading says "No admin has been around for a while" with "Become an admin". After a tap it reads "<Name> asked to become an admin. Waiting for an admin, 10 min" for everyone. An admin sees a prompt on every screen of the crawl, "<Name> wants to become an admin", with "I'm still here"; a tap ends the request. With no answer in 10 minutes the member becomes an admin, with the chat log line "<Name> is now an admin". The silent admins stay admins.
- The distance and the battery level show only for members who share their location. Both are built together with live location.
- **Bottom:** "I'm heading home" and a gear button (labelled "Crawl settings") that opens Crawl settings.
- With no connection the location sharing toggle still works (it is the member's own setting); positions and distances are the last known ones. "Invite" still opens, except for a crawl started with no connection that has not reached the server: it has no code yet, and the screen says "The invite appears when you are back online."

### Heading home
- "I'm heading home" tells the crew the member left for home. The member stays in the crawl, can still read the chat and gets the montage. It is not "Leave the crawl".
- It offers to share the member's location on the way, on by default, for the trip only.
- The button then becomes "Home safe".
- Both steps appear on the Crew tab and as log lines in the chat.
- Both work with no connection and are sent later, like a check-in.
- The app doesn't remind the member to tap "Home safe" and raises no alarm when they don't.

### Check in
- Opened with the middle button of the bottom bar. A member can also check in from the Stops tab (the next stop) and from the map (a venue or a stop pin).
- A list of nearby venues with the nearest preselected (the selected venue has the gradient border). On a crawl with a route, the next stop comes first when it is nearby.
- "Check in" moves the whole crew: the strip changes to the new stop and the chat gets a log line. The screen says so: "Checking in moves the whole crew."
- **"I'm here too":** when a member is at the crew's current stop and hasn't checked in there, the bar button reads "I'm here too". One tap adds them to the stop, with no screen in between and no second stop. This is also how the Crew tab knows that a member who doesn't share their location is with the crew.
- The member who made a check-in, and any admin, can undo it; the member who made a stop's first check-in, and any admin, can change the stop's venue. Both are done from the Stop screen.
- Later: a "Check in" action outside the app, on Android's ongoing notification and on the app icon.
- There is no check-out. A stop lasts until the next check-in elsewhere.
- No photos on this screen.
- **No connection:** checking in works. The list holds the venues of the crawl's route and of its earlier stops, with the next stop first; "Somewhere else" offers only "Not listed?". The check-in shows at once as waiting to send.
- As built so far (feature 3, slice 3): the heading "Where is the crew?", then the places the crawl has been at, the most recently visited first, each once. The place the crew is at has the pill "crew is here" and is chosen already, and the button then reads "I'm here too": it adds the user to that stop. When the user has checked in there, that row is off with the pill "You are here" and nothing is chosen. Choosing an earlier place and "Check in" moves the crew back there. "Somewhere else" opens Pick a place. A crawl that has been nowhere shows the name field of Pick a place here at once, labelled "The first stop", in place of an empty list. After the check-in the app shows the Stops tab, with Check in no longer beneath it. There are no nearby venues until venue search is built, and the bar button always reads "Check in": "I'm here too" is on this screen and on the current stop's row of the Stops tab.

### Pick a place ("Somewhere else")
- Search the venues (pubs, bars, beer gardens, nightclubs and cafes from OpenStreetMap), pick from the "Nearby" list, or use "Not listed?": enter a name, with a pin at the user's location. The screen says "The pin goes where you are standing."
- The same picker adds stops to a route.
- Until venue search is built (feature 12), only self-entered places and places the crawl already used are offered.
- With no connection the search field is disabled, with the line "Needs a connection". "Not listed?" works.
- As built so far (feature 3, slice 3), for a crawl: only "Not listed?" with the name field (1 to 60 characters), the line "The pin goes where you are standing." and the button "Check in here": one press names the place and checks in. No search field, no "Nearby" and no map. The location is asked for and read only after that press (the button says "Finding where you are..." meanwhile, six seconds at most once the user has answered the phone's question; in a browser the question itself gets 20 seconds more); with no location the check-in is made all the same and the place has no pin. A position the phone knew earlier is used only if it is at most a minute old. When the phone or the browser will not ask about the location any more (the user said no for good), the line reads "The app may not read your location, so the place is saved without a pin." and nothing asks. A name the crawl already has a place for, whatever its capitals, is that place: no second one is made and no location is read. Opened for a route it is still the sample screen.

### Stop
- Opened from the Stops tab. Shows "Arrived", "Stayed" ("So far" on the current stop), who checked in, and the photos sent during the stop (at most six tiles). It names the member who made the check-in.
- "Undo check-in", for the member who made that check-in and for any admin. "Change venue", for the member who made the stop's first check-in and for any admin; the stop moves as a whole and a new place keeps the old pin. A stop that was not visited yet has neither, and a crawl that has ended has neither. Both need a connection.
- A stop whose check-in is waiting to send has "Discard" in their place.
- **Same place?** A stop with the hint shows "Same place as <name>?" with "Merge" and "No, different place", for the member who made the check-in and for any admin. Everyone else sees the line only. "Merge" does not ask to confirm, because it can be undone: the stop disappears from the Stops tab and the app opens the stop it was merged into. "No, different place" removes the hint for everyone. The hint sends no push notification and writes no chat line. A member who made the check-in and has since left the crawl has no actions; an admin handles it.
- **A merged stop** has the line "Includes <the other name>" with "Undo merge", for the same people. Undoing brings the other stop back exactly as it was; the hint does not come back. There is no time limit.
- A merged stop is one stop: "Change venue" changes it as a whole, and "Undo check-in" removes one check-in. The chat log line of the merged-in check-in stays where it is and names this stop.
- All three need a connection.
- As built so far (feature 3, slice 5): the place's name, "Arrived 22:10 · Stayed 35 min" ("So far" on the current stop, and the time alone on the last stop of a crawl the user left), and under "Checked in · 3" one row per person, whoever made the stop first: the name ("You" for the user), "Checked the crew in · 22:10" for the first and "Here too · 22:25" for the others, and "· 2 check-ins" when they checked in there more than once. Someone who has deleted their data is a muted "Someone" with no initial: the check-in stays, with no name. There are no photos yet (feature 4) and nothing about the same place or merging (slice 6).
- **"Undo"** is on a person's row, for that person and for any admin, and takes their newest check-in there. It asks first, in the row: "Undo Bor's check-in?" ("your", or "this" for someone with no name), "It cannot be brought back." (for the user's own: "You can check in again."), with "Undo check-in" and "Cancel". When it was the stop's only check-in the screen says "This stop is no longer there." with "Back"; the same shows when someone else undoes it while the screen is open.
- **"Change venue"** opens a screen of its own: the crawl's other places, and a field for another name (1 to 60 characters). Choosing moves the whole stop and leads back to it. The new name keeps the old pin, and no location is read. A name the crawl already has is that place. The stop's own name typed again, in other capitals too, changes nothing and is not sent: a line says that a place keeps its name as it was first written. A place where only the user's own check-in is, not sent yet, cannot be chosen until it is sent. When the place chosen is the one of the stop before or after, a line says that the two become one stop (the three, when both are there) and that it cannot be undone; there is no second question. A crawl allows a fixed number of venue changes: after that the screen says so, and that it stays so for this crawl.
- With no connection both are off with "Needs a connection". Neither is ever sent again by itself: after no answer the screen says it may have gone through all the same.
- **"Discard"** is here for the user's own check-in that is waiting to send, under their row, with "Waiting to send" (the only place the screen says it); it has no "Undo" until it is sent. The Stops tab and the Past crawl keep the line "Waiting to send" and no longer have that button. A check-in the server did not take is in no stop, so its row with "Discard" stays on the Stops tab and the Past crawl.
- A stop of a crawl that has ended, or that the user left, opens the same screen with no "Undo" and no "Change venue"; of a crawl the user left it shows who had checked in by then.

### Crawl settings
- **Admin:** the name, "Who lets people in" with the two options "Only admins" and "Any member" (one is always selected; "Only admins" at first), one collapsible "Observer permissions" row, closed at first, with a summary line. Opened, it shows "Can see" (one toggle per kind of data: route, check-ins, photos, chat, members, live locations, SOS events) and "Can do" (the switch "Observers can write in the chat"). Then the "Me" group with "Mute notifications", and a group "The crawl" with the four actions "Save as a route", "Leave the crawl", "Stop being an admin" and "End the crawl". The actions have no colour.
- "Stop being an admin" makes that admin a plain member. For the only admin it is disabled, with the line "You are the only admin". It asks first, on the screen: "Stop being an admin?", the line "You stay in the crawl as a member. Only an admin can make you an admin again.", with "Stop being an admin" and "Cancel". It needs a connection ("Needs a connection"). Done, the screen is the other members' read-only one. When another admin stepped down or left in the same moment the screen says "You are the only admin now. Make someone else an admin first."; when it could not be done for another reason (the crawl ended, the server was not reached) it says which.
- The name is saved when the field is left. The field is empty while the crawl has no name of its own, over the name made from its start ("Friday night"); emptying it gives that name back. A name has up to 40 characters.
- "Who lets people in" is saved on the press. Both it and the name are asked of the server and show once its answer has come back through the sync; when they were saved but could not be read back yet, the screen says "Saved. It shows here after the next sync." and shows what the device has until then. A name the server did not take stays in the field and is tried again when the field is left again; it is not sent by itself. Until the crawl's settings have come from the server, both are off with the line "Getting what is set..." When the server refuses (no admin any more, the crawl is gone or has ended) the screen says why.
- Under "Who lets people in": "Someone who was removed can only be let back in by an admin."
- Under "Leave the crawl": "You keep this crawl in your past crawls and get the montage when it ends." Until the montage is built (feature 10) the line ends after "past crawls".
- "Leave the crawl" asks first, on the screen: "Leave the crawl?", a line that the crawl moves to the past crawls as it is now and that coming back means asking to join again, with "Leave the crawl" and "Cancel". The last member is also told "You are the last one here, so this ends the crawl.", and the only admin among several members "You are the only admin: the member who has been here longest becomes one." It needs a connection: with none the row is disabled with "Needs a connection", and when the server is not reached the screen says so and stays; if the server did take the person out and only its answer was lost, the crawl closes as soon as the device hears of it. Leaving leads to Home, where the crawl is under "Past". Only one of the questions in "The crawl" is open at a time.
- Until their features are built, "The crawl" has "Leave the crawl" for every member, and "Stop being an admin" and "End the crawl" for an admin, and no "Me" group.
- **Other members:** the same screen read-only, with the line "Only an admin can change these.", the "Me" group and "Leave the crawl".
- A toggle takes effect for observers at once.
- "End the crawl" asks first, on the screen: "End the crawl?", a line that it ends for everyone, moves to the past crawls and cannot be undone, with "End the crawl" and "Cancel". It ends the crawl for everyone and opens the montage. It is for admins and needs a connection: with none the row is disabled with "Needs a connection", and when the server is not reached the screen says so and stays; if the server did end the crawl and only its answer was lost, the crawl closes as soon as the device hears of it. When the server refuses (the person is no admin any more, or the crawl is gone) the screen says why. Until the montage is built (feature 10), ending leads to Home, where the crawl is under "Past".
- A crawl that ends while one of its screens is open closes there, and the app shows Crawls. The same happens when the user leaves it, and when they are removed from it. What a member sees when another admin ends the crawl is decided with features 2 and 10; until then this holds for everyone.
- When the last admin leaves and others remain, the member who has been in the crawl longest becomes an admin, with the chat log line "<Name> is now an admin". When the last member leaves, the crawl ends.
- A crawl started with no connection that has not reached the server yet has "Discard" in place of "End the crawl". It works with no connection and removes the crawl from the device. Once a try to send the crawl has gone out, "Discard" is off, with a line that says so, until the server has answered.
- With no connection, "Mute notifications" still works. Everything else on the screen is disabled: the name and the two options with the one line "The name and who lets people in need a connection.", each action with "Needs a connection". For a crawl that has not reached the server yet the name and the two options are off in the same way; its "Discard" works.

## SOS

### SOS (sender)
- A round red hold-to-send button in the middle. A white ring runs round it for the 2 seconds it takes, and letting go early empties it and sends nothing.
- At the bottom: "For a real emergency, call. The app does not replace 112." and "Call 112", which opens the dialer.
- With no connection the button still works, and "Call 112" moves to the top of the screen.

### SOS sent (sender)
- A red status card ("Your SOS is on"), a map with the sender's red pin, the list of who is on their way, "I'm fine, end SOS" and "Call 112".
- Until the SOS ends this is the only screen the sender can reach: there is no back arrow or swipe, and every other route leads back here. "I'm fine, end SOS" frees the app.
- **No connection:** the status card reads "Not sent yet. No connection." and is not red, "Call 112" is the first button, and the list of who is on their way is replaced by "The app keeps trying and sends your SOS the moment it can." "Cancel" takes the place of "I'm fine, end SOS". When the SOS goes out, the screen turns into the usual one.

### SOS (receiver)
- Opened from the push notification or the red banner.
- A red card on the gradient names who needs help and says when it was sent and how far away, over a map with the sender's red pin. Then who is on their way, "On my way" and "Open in maps".
- After "On my way", the user joins the list and the button becomes "Mark as resolved", which ends the SOS.

## Observers

### Observer view
- Opened with the observer link, in a browser or in the app, without signing in.
- The same four tabs as the members' crawl screen: Map, Stops, Chat and Crew. Everything that changes the crawl is left out: "Check in", SOS, "Add a stop", "Invite", the settings, the location toggle and "I'm heading home". The one exception is writing in the chat, when an admin allows it.
- The title row shows the crawl name and "observing".
- It updates live. When an admin hides a kind, it disappears at once, and a tab with nothing left to show disappears from the bar.
- What each tab needs:

| Tab | Shown when the admins allow | Notes |
|---|---|---|
| Map | route, check-ins or live locations | It shows whichever of the three are allowed. |
| Stops | route or check-ins | The route gives the stops ahead, the check-ins give the stops visited. |
| Chat | chat | Photos need the photos kind too. Observers never see the "Same place as <name>?" hint. Each log line follows its own kind: check-in lines need check-ins, SOS lines need SOS events, and the joined, left, was removed, admin and heading-home lines need members. "Message removed" shows with the chat kind. |
| Crew | members | Distance, position and battery need live locations too. |

- **Writing in the chat:** a separate switch for the admins, off by default, which needs the chat kind. The observer enters a name before the first message. Their messages are marked "observer" and are text only. With the switch off, the field is replaced by the line "Observers can't write in this crawl."
- The crew strip ("Crew is at Lajbah") needs check-ins.
- An open SOS shows as a banner, with the sender's location, when SOS events are allowed. The sample crawl has SOS events off, so the app shows observers no banner yet.
- With everything hidden: the crawl name and "The crew isn't sharing anything right now."
- Before a planned crawl starts: the name, the date and the route, if allowed.
- After the crawl ends: a short summary and "Watch the montage".
- The web version of this view gets designed later.

## After the crawl

### Montage
- Full-screen cards on the dark background with the orange glow, one stat or highlight each. Tap right for the next, left to go back. A progress bar is on top, with the crawl's name and a close button, and "1 of 3" above each card.
- Every card but the last says "Tap for the next card".
- The last card has "Share the montage", "Watch again" and "Save the route".
- "Save the route" turns the stops actually visited into a route. It needs a connection.
- Members, and those who left the crawl, see everything. Anyone else who opens the montage link, someone who was removed included, sees only the kinds observers were allowed when the crawl ended.

### Past crawl
- Opened from "Past crawls" on Home. Read-only, with one exception: a stop here still offers "Merge", "No, different place" and "Undo merge", because a check-in made with no connection can arrive after the crawl ended. The montage is recomputed. It opens with no connection, from the copy on the device.
- A crawl the user left is listed here too. Until that crawl ends it shows what it held when they left, with "You left this crawl" in place of "Watch the montage"; the montage arrives when the crawl ends. A crawl the user was removed from is not listed.
- As built so far: on Home the row of a crawl the user left says "You left this crawl" where an ended one has the day it ended. Its Past crawl has a "You left this crawl" card in place of "Ended", with the day they left, the members as they were then (without the user) and the line "It is shown as it was when you left. The rest arrives when the crawl ends." Once the crawl has ended, both show it as any ended crawl, with all of it; that arrives with the next sync (when the app comes to the front, or the connection comes back); with Crawls open it comes by itself only while Crawls is asking for news anyway (a request is waiting, or the user is in another crawl). Any other screen of a crawl the user left opens its Past crawl. A crawl that ended because its last member left has nobody to count: its card says "No stops" only.
- An "Ended" card with the summary and "Watch the montage", a map of the stops, and the stops as a numbered timeline (time, duration and photos under each name). A stop opens with its photos.
- As built so far (feature 3, slice 4): the card counts the stops ("3 members · 2 stops"), and under it they are listed under "Stops", the oldest first and numbered, each with the time the crew arrived and how long it stayed ("22:10 · 35 min"; a time has no day). There is no map and there are no photos yet. A stop opens the Stop screen, read-only (slice 5). Of a crawl the user left and that is still on, the stops are those up to the moment they left, and the last has its time only: the device does not know when the crew moved on. It stays so after the crawl has ended until the device has fetched the rest of it. A check-in of the user's own that the server did not take (made with no connection after the crawl had ended, for one) is listed under the card with "Not sent: " and the reason, and "Discard": the crawl's own screens are closed by then. A stop that holds a check-in of the user's own that is still waiting to be sent says so under its row ("Waiting to send", or "Your check-in is waiting to send" on a stop someone else made); its "Discard" is on the Stop screen.
- A crawl with no stops has the card only: the day it ended and "1 member · No stops". Until the montage is built (feature 10) the card has no "Watch the montage".
- The Past crawl of a crawl that is still on opens that crawl.

## Profile

### Profile
- One screen for everyone. The avatar (the photo, or the initial; tapping it sets or changes the photo) and the name field, with "The name and photo your crew sees." There is no bio or public page. Both can be changed with no connection.
- **Not signed in:** a card, "Keep your crawls", with "Sign in to keep your crawls and routes if you lose this phone, and to use them on your other devices." and the buttons "Sign in" and "Create an account". This is the only place the app makes that offer.
- **Not signed in:** also a plain "Delete my data" at the bottom. It asks first, on the screen: "Delete your data?", with "Delete" and "Cancel". It removes the name and the crawls from the device and from the server, and the app is then as on its first open, with a new identity.
- "Delete my data" needs a connection once the server knows the device (it has sent a name or a crawl): with none, the row is disabled with "Needs a connection". When the server is not reached, nothing is deleted and the screen says so. When the request left and no answer came, the screen says "Deleting your data did not finish", nothing more is sent from the device, and the deletion is tried again when the app opens and on the next press.
- **Signed in:** "Sign-in methods" (email, Google, Apple) as rows: "Linked" on a linked method, "Link" on the others. Then an "Account" group with plain "Sign out" and "Delete account". What "Sign out" does to the crawls and routes on the device is **(open)**.
- A small muted line, "Map and venue data © OpenStreetMap contributors", and a small "Dev" link at the bottom.

## Not found

- Shown when a crawl, route or other page does not exist (or the link is wrong): a compass icon, "<What> not found", "It may have ended, or the link is wrong." and "Back to Crawls". Observers get no link. On the join page, for a code that was not found, it also has the line about being removed and "Ask to join anyway" (see "Join page").

## Open in another tab

- On the web only one tab holds the app's data, and the newest tab wins. A tab that lost it shows one full-screen message: "Izi Crawler is open in another tab", the line "It works in one tab at a time. Nothing you did here is lost." and the button "Use it here", which takes it back and stops the other tab. The tab comes back to the screen it was on, with what was typed there. Nothing beneath the message can be reached while it shows.
- When the newer tab is closed, the tab that lost carries on by itself after about a second, with no press. It never takes the data from a tab that has it: of two tabs that wait, one carries on and the other keeps its message.
- On a phone or a tablet a tab that goes to the background lets go of the data at once, and takes it back when it is in front again: the person sees the screen they left, after a moment of blank cover, and no message. It never takes the data from a tab that is in front (two windows side by side on a tablet): after about two seconds of waiting it shows the message above, with "Use it here". A desktop browser does none of this: a tab there keeps the data while it is in the background.
- A tab that took the data while the other tab was still busy shows "Waiting for another tab" ("Izi Crawler is open in another tab, which is still busy. If this stays, close that tab.") until the other lets go. It has no button.
- If the other tab cannot let go of the data at all, the new tab shows the general problem screen, "Izi Crawler could not open its data", with "It may be open in another tab. Close that tab and try again." and "Try again".

## No connection

The rules are in `docs/spec.md` ("Without a connection"). On the screens:

- **"Offline" pill:** small and muted, beside the title on Home and in the crawl's title row, for as long as there is no connection. Nothing pops up.
- **Waiting to send:** something the member did with no connection appears at once, dimmed, with a clock icon and "Waiting to send". A long press offers "Discard". A check-in has a "Discard" button in place of the long press (see "Stops tab").
- **Refused:** an item the server would not take stays where it is, with "Not sent: <reason>" and "Discard". It is not red: red is for SOS.
- **Needs a connection:** a button for something that cannot be done offline is disabled, with the one line "Needs a connection" under it.
- **What still opens:** every screen of the user's own crawls, routes and past crawls, from the copy on the device.

## Loading

- A screen shows what the device already holds at once, and refreshes it in place.
- Skeletons appear only for something the device has never held: a crawl just joined, a route opened from a link, the Nearby tab.
- What the app already knows stays real while loading: titles, the SOS pill, the tab bar.
- SOS works while anything loads.
- Check in and Send are never disabled by loading.
- After about 8 s, a skeleton gives way to "Can't reach the server" with a Retry button.
- The gradient card border is not drawn on a skeleton card.
- With the system "reduce motion" setting on, the shimmer stops (static blocks).

## Open

Each is a GitHub issue with the details. New ones are opened as issues with the label `decision`, not added here.

1. **Default observer permissions** ([#50](https://github.com/Stari89/izi-crawler/issues/50)).
2. **Public routes: reports, and an empty Nearby tab** ([#52](https://github.com/Stari89/izi-crawler/issues/52)).
3. **Signing out** ([#53](https://github.com/Stari89/izi-crawler/issues/53)).

The build order is in `docs/roadmap.md`.
