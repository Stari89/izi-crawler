export type Member = { id: string; name: string; status: string; sharesLocation: boolean };

export type Stop = {
  id: string;
  name: string;
  state: 'visited' | 'current' | 'ahead';
  arrivedAt?: string;
  duration?: string;
  checkedInBy?: string[];
  photoCount?: number;
  distance?: string;
};

export type ChatLine = {
  id: string;
  kind: 'message' | 'photo' | 'log';
  author?: string;
  text: string;
  stopId?: string;
  observer?: boolean;
};

export type MontageCard = { id: string; title: string; body: string };

export type ObserverKind = { label: string; on: boolean };

export type Crawl = {
  id: string;
  name: string;
  when: string;
  admin: string;
  status: 'active' | 'planned' | 'ended';
  joinCode: string;
  members: Member[];
  stops: Stop[];
  chat: ChatLine[];
  montage: MontageCard[];
  crewLine: string;
  nextLine: string;
  // How far the crew is from the user, for the Crew tab strip.
  fromYouLine?: string;
  unreadCount?: number;
  // What observers can see, one entry per kind of data.
  observerKinds: ObserverKind[];
  // The open SOS, if any.
  sos?: { sentLine: string; responderLine: string };
};

export type SavedRoute = {
  id: string;
  name: string;
  author: string;
  timesUsed: number;
  list: 'mine' | 'shared' | 'public';
  stops: { id: string; name: string }[];
};
