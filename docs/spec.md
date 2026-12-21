# Izi Crawler: Product Spec (draft v0.18)

The screens are described in `docs/screens.md`.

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
| **Admin** | The member who controls a crawl's settings, including observer permissions. By default this is the crawl creator. |
| **Member** | A person taking part, with or without an account. A member has a name and an optional photo. Any number of members can use the app, from one person to the whole group. |
| **Account** | Optional. It links a person's devices, so their crawls and routes are on all of them and survive a lost phone. Nothing in the app needs one. |
| **Observer** | Someone who follows a crawl without taking part, through the crawl's observer link. They see what the observer permissions allow. They cannot check in, and cannot send or receive an SOS. The only thing they can do is write in the chat, when the admin allows it. Everyone on the web is an observer. |
| **Observer link** | The one link a crawl has for observers. All observers who open it get the same permissions. |
| **Observer permissions** | One set of rules per crawl, controlled by the admin, saying which kinds of crawl data observers can see. |
| **Venue** | A place the crawl can stop at. It comes from an external data source (to be decided) or is entered by a user. |
| **Route** | A reusable, ordered list of venues with a name. It belongs to its author and has no date and no members. It is private, shared by link, or public. |
| **Crawl route** | A crawl's own ordered list of planned venues. It is optional, and is copied from a route or built in the crawl. |
| **Check-in** | A member marking the crawl as being at a venue: the venue, a timestamp and a location. |
| **Stop** | One visit by the crawl to a venue. The first check-in there creates it, and it lasts until the next check-in elsewhere. |
| **Chat** | A crawl's message stream: text and photos from members, and log lines the app writes for crawl events. |
| **SOS** | A help request from one member to the rest of the crawl. Its status is `active` or `resolved`. |
| **Montage** | The summary of a crawl, generated when it ends, in the style of Spotify Wrapped. |

## Decisions

### Accounts
- Nobody needs an account. Starting, planning and joining crawls, and making and sharing routes, all work without one.
- Every install of the app has its own identity from the first open. The app asks nothing to create it.
- The app asks for a name and an optional photo, once, when they are first needed: on first starting or joining a crawl, or on first making a route public.
- Signing in is optional and adds two things: the same crawls and routes on every device signed in to the account, and a backup. Without an account the device is the only key, and a lost or reset phone (or cleared browser data) loses its crawls and routes for good.
- Signing in on a device that already has crawls and routes adds them to the account. Nothing is thrown away.
- The app offers sign-in on the Profile screen only. It is never a step on the way to something else.

### Ending and leaving a crawl
- A crawl ends when the admin ends it for everyone, or when the last member leaves.
- Leaving means deliberately tapping "leave". Losing connection or a dead battery does not count as leaving.
- When the admin leaves and others remain, the admin role passes to the member who has been in the crawl longest. The chat gets a log line.

### Sign-in
- **v1:** email and password, Sign in with Google, and Sign in with Apple.
- **Possibly later:** Facebook and other providers.
- **Pluggable providers:** sign-in providers plug in, so adding Facebook or another one later is a configuration and adapter change, not a redesign.
- **Never required:** see Accounts.
- **One account, several sign-in methods:** an account can have several sign-in identities linked to it, for example both Google and Apple, so a user who changes phones or provider keeps their account.

### Location sharing
- Location sharing is off by default.
- **At check-in:** the app reads the location once, to suggest the nearby venue.
- **Live sharing:** each member can turn it on for themselves during a crawl. It is off by default, but the app encourages it. The encouragement comes once, when joining a crawl: the join screen offers the option and explains the benefit ("your crew can find you"). The app does not ask again after that, in keeping with the no-nagging principle.
- **SOS:** the sender's live location is shared automatically until the SOS is resolved.
- The app asks for background location permission when someone joins a crawl, with the reason given as SOS. This means the permission prompt never appears during an emergency.

### Check-in trigger
- Check-in is manual only. The app never suggests or prompts a check-in on its own.
- When a member checks in, the app suggests the nearest venue.
- A check-in counts for the whole crawl. The first check-in at a venue creates a stop. A member who checks in at the current stop is added to it.
- There is no check-out. A stop lasts until the next check-in elsewhere.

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
- New messages and check-ins send push notifications, and each member can mute a crawl. This is the crew talking, so it doesn't break the no-nagging principle.
- Messages and photos written without a connection are kept on the device and sent later (see Without a connection).
- Observers can read the chat when the observer permissions allow it.
- The admin can also let observers write in the chat. This is off by default. An observer gives a name before the first message, their messages are marked as an observer's, and they can send text only.

### Heading home
- A member can mark themselves as heading home, and then as home safe. The crew sees both.
- The member stays in the crawl. Heading home is not leaving.
- The app offers to share the member's location for the trip.
- The app sends no reminder to mark "home safe", and no alert when a member doesn't.

### Without a connection
Bars are where the signal is worst, so the app keeps working there.

- **The device keeps a copy** of the member's crawls (stops, chat, crew, route), routes, past crawls and montages. Screens open from that copy at once, show the last known state with no connection, and update live with one.
- **A member's own actions work with no connection:** starting an ad-hoc crawl, checking in, sending a message or a photo, "heading home" and "home safe". Each shows on the member's device at once, is kept there, and is sent when the connection returns. The crew sees it then.
- **A member's own settings** work the same way: name, photo, muting a crawl and the location sharing choice.
- **Everything else needs a connection:** joining a crawl, planning a crawl, starting a planned crawl, creating, editing, copying or sharing a route, invites, venue search, public routes, live location, crawl settings and observer permissions, editing a crawl's route, changing or undoing a check-in, leaving or ending a crawl, signing in, and everything an observer does. With no connection the app says so plainly and keeps nothing for later.
- **Checking in with no connection:** the member picks from the venues of the crawl's route, the venues of earlier stops, or enters their own. Venue search needs a connection.
- **A crawl started with no connection** gets its invite link and code when the start reaches the server.

Rules for what arrives late:

1. The time something happened counts, not the time it arrived. A check-in made at 22:10 and sent at 23:00 lands at 22:10, so the crew may see a stop appear in the past. A photo belongs to the stop the crawl was at when the photo was taken.
2. Two check-ins made at different venues with no connection both stand: the crawl was at one, then at the other.
3. A wrong clock on a device is corrected by the server.
4. Sending something twice never makes two of it.
5. Something not sent yet is marked "waiting to send" and survives closing the app. If the server refuses it, it stays, with the reason and a way to discard it. Nothing disappears silently.
6. A waiting item can be discarded before it is sent.
7. After a crawl ends, something that happened before the end is accepted whenever it arrives, and the montage is recomputed. Something done after the end is refused.
8. Something that depends on a refused item is refused too.

The crew does not see each other with no connection. Each device shows its own actions and the crew's last known state.

### Montage format
- The montage works like Spotify Wrapped: a sequence of full-screen cards that the member taps through, one stat or highlight per card.
- It has a shareable link that opens in the app or in a browser, so people who weren't on the crawl can view it too.
- The server computes the crawl's data and stats, because the montage combines check-ins and photos from all members.
- Later: each card can be exported as an image for sharing on social media. Video comes last.

### Venue data
- Users can always enter their own venues, with a name and a location.
- The external data source still needs a thorough investigation (see Investigations). The design must not depend on any one provider, so the source can be swapped or combined with others later.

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
- **Web:** the rule is that on the web a user can only be an observer, never a member. Anything that requires membership (creating, joining, checking in, SOS) is unavailable on the web, and so are admin actions, because the admin is a member. **This rule is not built yet:** the app is first built to work the same everywhere, and the rule is added on top later. "(native)" in the feature list below marks what the rule will cover.
- **The browser is a weaker home for data than a phone:** it has no secure storage, it may delete a site's data after a period without visits, and it sends nothing while the page is closed. Signing in matters more there.
- **Join link:** opens the app if it is installed. If it isn't, the link goes to the app store, and on the web it offers to observe the crawl instead.

### Observers
- **One link and one set of rules:** each crawl has exactly one observer link. Everyone who opens it sees the same thing.
- **Sharing:** anyone can share the observer link. It is not tied to whoever shared it.
- **Permissions:** only the admin (the crawl creator) can change what observers see.
- **Live changes:** permissions can change at any point during the crawl, and the change takes effect for observers straight away. To shut observers out completely, the admin hides everything.
- **What can be shown:** observers can potentially see any kind of crawl data, live locations and SOS events included. In v1 the kinds are: route, check-ins, photos, chat, members, live locations and SOS events. "Members" is who is on the crawl, and who is heading home or home safe.
- **Same views as members:** an observer gets the same views of a crawl as a member, without the actions. A view with nothing allowed on it is not shown.
- **Montage:** someone who is not a member sees the montage with only the kinds observers were allowed when the crawl ended.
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
- The creator becomes the crawl's admin.
- **Ad-hoc:** one tap starts it. The name is optional and there is no plan.
- **Planned:** set a date and time, choose a saved route or build one on the spot, invite members. The admin starts a planned crawl by hand; nothing starts at the planned time on its own.
- An ad-hoc crawl can gain stops as it goes. A planned crawl can go off-route.
- The admin can change the observer permissions at any time.
- During a crawl, members have four views: a map (members, the route and its progress), the stops (visited, current and still ahead), the chat, and the crew (where everyone is and how to get back to them). Checking in is one tap away from all four.
- The member who made a check-in, and the admin, can change its venue or undo it.

### 2. Join a crawl (native)
- Join by invite link, QR code or short code. No account is needed.
- The join screen offers live location sharing, which is off until the member turns it on.

### 3. Check in (native)
- Check in at a venue. The app suggests the nearest venue; the member can also pick one or enter their own.
- Any member can check in, and the check-in counts for the whole crawl.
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
- It can be viewed by members and shared.

### 5. SOS (native)
- Any member can trigger it, for being lost or for an emergency.
- Every other member gets a push notification with the sender's live location. Notifications repeat until someone taps "On my way".
- The sender sees who is on their way.
- The sender's location stays shared until the SOS is resolved, by the sender or by a responder.
- In an emergency the app also shows a button to call the local emergency number (112 in the EU). The app does not replace calling 112.

### 6. Observe a crawl (native and web)
- Follow a crawl through its single observer link, without taking part.
- Write in the chat, when the admin allows it.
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

1. **External venue data source.** Candidates: OpenStreetMap (Overpass/Nominatim), Google Places, Foursquare, HERE. Compare them on:
   - coverage of pubs and bars, in Ljubljana and more widely;
   - cost;
   - whether the terms allow storing venue data, which the montage and crawl history need;
   - quality of names and opening hours;
   - whether the map tiles fit the provider's terms.
2. **Production hosting:** to be chosen when the project goes to production.

## To define later

1. **Default observer permissions:** what observers see before the admin changes anything.
2. **Removing a member, and handing the admin role to someone else by hand.** (The role passes on by itself when the admin leaves.) An admin with no account who loses their phone leaves the crawl without an admin.
3. **Public routes:** how reports are handled, and what is shown where there are no public routes nearby.
4. **Signing out:** what happens to the crawls and routes on the device.
5. **Two members entering the same venue by hand with no connection:** one stop or two. It depends on the venue data source.

## Open questions

None at the moment.
