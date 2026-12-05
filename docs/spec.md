# Izi Crawler: Product Spec (draft v0.15)

## Vision

Izi Crawler is a pub crawl companion. At its simplest, it records where the group went. A group can also plan the whole route in advance, use it all night, or anything in between. At the end of the night the app makes a montage of the crawl, and an SOS button is there if someone gets lost.

**Principle:** every feature is optional and available at all times. The app has no modes and does not decide for users how much to use it. How engaged a group is happens on its own, through what they choose to use. The app also doesn't nag: it sends no prompts or reminders to use it more.

## Repo plan

- Fresh start in the existing repo: github.com/Stari89/izi-crawler.
- The existing code is the main inspiration. It moves to `legacy/` when development starts.

## Core concepts

| Concept | Description |
|---|---|
| **Crawl** | One pub crawl session. Its status is `planned`, `active` or `ended`. It has 1..n members, at least one of whom has an account. |
| **Admin** | The member who controls a crawl's settings, including observer permissions. By default this is the crawl creator. |
| **Member** | A person taking part: a user with an account or a guest. Any number of members can use the app, from one person to the whole group. Taking part requires the native app. |
| **Guest** | A member without an account. Joins from a link or a QR code and gives only a name. Identified by a token stored on the device. |
| **Observer** | Someone who follows a crawl without taking part, through the crawl's observer link. They have read-only access, cannot check in, and cannot send or receive an SOS. They see what the observer permissions allow. Everyone on the web is an observer. |
| **Observer link** | The one link a crawl has for observers. All observers who open it get the same permissions. |
| **Observer permissions** | One set of rules per crawl, controlled by the admin, saying which kinds of crawl data observers can see. |
| **Venue** | A place the crawl can stop at. It comes from an external data source (to be decided) or is entered by a user. |
| **Route** | An optional, ordered list of planned venues. |
| **Check-in** | A visit to a venue: the venue, a timestamp and a location, plus optional photo(s). |
| **SOS** | A help request from one member to the rest of the crawl. Its status is `active` or `resolved`. |
| **Montage** | The summary of a crawl, generated when it ends, in the style of Spotify Wrapped. |

## Decisions

### Accounts
- Every crawl needs at least one member with an account. That is the person who creates it.
- Everyone else can join as a guest, from an invite link, a QR code or a short code. They don't need an account.
- A guest can create an account later and keep their crawls. The guest's device token is linked to the new account.
- When the last member with an account leaves the crawl, the crawl ends. Leaving means deliberately tapping "leave". Losing connection or a dead battery does not count as leaving.

### Sign-in
- **v1:** email and password, Sign in with Google, and Sign in with Apple.
- **Possibly later:** Facebook and other providers.
- **Pluggable providers:** sign-in providers plug in, so adding Facebook or another one later is a configuration and adapter change, not a redesign.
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

### Montage format
- The montage works like Spotify Wrapped: a sequence of full-screen cards that the member taps through, one stat or highlight per card.
- It has a shareable link that opens in the app or in a browser, so guests and people who weren't on the crawl can view it too.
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
- **Escalation:** in v1 the app does not contact anyone outside the group. For emergencies, the app shows a button to call the local emergency number (112 in the EU).

### Platforms
- **One app:** the web client is the same app as the native app, built from the same Expo codebase. There is no separate web client.
- **Native (iOS and Android):** the only way to take part in a crawl, whether as a guest or with an account.
- **Web:** has the same rules and features, with one exception: on the web, a user can only be an observer, never a member. Anything that requires membership (creating, joining, checking in, SOS) is unavailable on the web. Admin actions are unavailable on the web too, because the admin is a member.
- **Join link:** opens the app if it is installed. If it isn't, the link goes to the app store, and on the web it offers to observe the crawl instead.

### Observers
- **One link and one set of rules:** each crawl has exactly one observer link. Everyone who opens it sees the same thing.
- **Sharing:** anyone can share the observer link. It is not tied to whoever shared it.
- **Permissions:** only the admin (the crawl creator) can change what observers see.
- **Live changes:** permissions can change at any point during the crawl, and the change takes effect for observers straight away. To shut observers out completely, the admin hides everything.
- **What can be shown:** observers can potentially see any kind of crawl data, live locations and SOS events included. In v1 the kinds are: route, check-ins, photos, live locations and SOS events.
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
- Starting a crawl requires an account. The creator becomes the crawl's admin.
- **Ad-hoc:** one tap starts it. The name is optional and there is no plan.
- **Planned:** set a date and time, build a route from venues, invite members.
- An ad-hoc crawl can gain stops as it goes. A planned crawl can go off-route.
- The admin can change the observer permissions at any time.

### 2. Join a crawl (native)
- Join by invite link, QR code or short code, either as a guest or with an account.
- The join screen offers live location sharing, which is off until the member turns it on.

### 3. Check in (native)
- Check in at a venue. The app suggests the nearest venue; the member can also pick one or enter their own.
- Photos are optional.
- Any member can check in, and the check-in counts for the whole crawl.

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
- Follow a crawl read-only, through the crawl's single observer link.
- Shows whatever the observer permissions currently allow. A change of permissions applies straight away.
- When the crawl ends, it links to the montage.

## Non-goals (v1)

- Engagement modes, settings or limits.
- Taking part in a crawl from the web.
- A separate web client.
- More than one observer link per crawl, or different permissions for different observers.
- A social feed, posts or public profiles. The legacy app had these; they are dropped.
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
- **Repo layout:** a monorepo with workspaces: `apps/mobile`, `apps/api`, `packages/shared`.
- **Auth:** email and password, Google and Apple sign-in (more providers later), JWT access and refresh tokens for accounts, and device tokens for guests.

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

## Open questions

None at the moment.
