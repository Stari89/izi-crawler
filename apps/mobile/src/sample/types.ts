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

export type Crawl = {
  id: string;
  name: string;
  when: string;
  admin: string;
  joinCode: string;
  members: Member[];
  stops: Stop[];
  chat: ChatLine[];
  montage: MontageCard[];
  crewLine: string;
  nextLine: string;
  // How far the crew is from the user, for the Crew tab strip.
  fromYouLine?: string;
};

export type SavedRoute = {
  id: string;
  name: string;
  author: string;
  timesUsed: number;
  list: 'mine' | 'shared' | 'public';
  stops: { id: string; name: string }[];
};
