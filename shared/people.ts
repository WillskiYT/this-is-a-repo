/** The regulars. Everything they are and say. */
export const PEOPLE = ['gary', 'dolores', 'finch', 'wes', 'dan', 'brenda'] as const;
export type Person = (typeof PEOPLE)[number];
/** What a customer remembers from the last time tonight. */
export type Memory = 'new' | 'good' | 'mid' | 'late' | 'short' | 'greedy' | 'missed' | 'stood';

export interface Regular {
  name: string;
  /** How well they pay, how low they start (share of the fair price), how patient they are, and the needle and zone when haggling. */
  pay: number; open: number; patience: number; speed: number; zone: number;
  /** The lowest grades they ask for, from F (0) to A (4). */
  picky: [number, number];
  /** Opening the call, by what they remember. */
  call: Record<Memory, string>;
  /** At the door: good candy, bad candy, late, too few boxes. */
  good: string; bad: string; late: string; short: string;
  /** While haggling: you asked well, brilliantly, badly, and their last word. */
  hit: string[]; great: string; miss: string[]; final: string;
  deal: string; walk: string;
  /** For the results in the morning. */
  after: { happy: string; fine: string; angry: string };
}

export const REGULARS: Regular[] = [
  {
    name: 'Gary', pay: 0.95, open: 0.62, patience: 1.25, speed: 0.9, zone: 1.1, picky: [0, 2],
    call: {
      new: "It's Gary. I'm under a sink. I need the blue ones.", good: "Gary again. The sink is winning. Same as before.", mid: "It's Gary. That last box tasted like pipe. Do better.",
      late: "Gary. I'll say the time slowly so you hear it.", short: "Gary. I can count, you know.", greedy: "Gary. I brought a calculator this time.",
      missed: "Oh, now you pick up.", stood: "I waited on that step till my knee went.",
    },
    good: "Now that is a blue bear.", bad: "I've pulled better out of a drain.", late: "I aged on this step.", short: "Where's the rest of it?",
    hit: ["You drive a hard bargain for a person in a bin bag.", "Fine. Plumber's rates.", "My wife can't know about this."], great: "Take it. Take the wallet.", miss: ["No.", "I fix toilets for less.", "Watch it."], final: "That's all the sink money.",
    deal: "Pleasure. I was never here. I live here.", walk: "I'll chew a washer instead.",
    after: { happy: 'fixed your tap without being asked', fine: 'is still under a sink', angry: 'has started chewing washers' },
  },
  {
    name: 'Dolores', pay: 1, open: 0.45, patience: 1.45, speed: 0.8, zone: 0.78, picky: [1, 3],
    call: {
      new: "Hello, dear. It's Dolores. It's for the grandchildren.", good: "It's Dolores. The grandchildren are vibrating. More.", mid: "Dolores. The grandchildren gave that box back.",
      late: "Dolores. I'm eighty-one. Don't be late twice.", short: "Dolores. In my day a box meant a box.", greedy: "It's Dolores. I remember what you did to my pension.",
      missed: "You let it ring, dear. I counted.", stood: "I put my teeth in for you, and you never came.",
    },
    good: "Ooh. Look at the wobble on that.", bad: "I survived a war for this?", late: "The grandchildren are in their forties now, dear.", short: "I asked for more than that, dear.",
    hit: ["You remind me of my third husband.", "Oh, you're naughty.", "I'll skip bingo."], great: "That is how my second husband talked. Here.", miss: ["Speak up, dear. Actually, don't.", "I've buried better salesmen.", "Tut."], final: "That's the last of the biscuit tin.",
    deal: "Lovely. Don't tell the grandchildren they exist.", walk: "I have a shotgun and a bedtime, dear.",
    after: { happy: 'has knitted you a hazmat cosy', fine: 'says you look thin', angry: 'is telling everyone at bingo' },
  },
  {
    name: 'Mr. Finch', pay: 1.4, open: 0.66, patience: 0.8, speed: 1, zone: 0.95, picky: [2, 4],
    call: {
      new: "Finch speaking. I have guests. They have expectations.", good: "Finch. The guests wept. In a good way. Again, please.", mid: "Finch. A guest described the last box as 'brave'.",
      late: "Finch. The invitation said a time. Times are real.", short: "Finch. I counted. Then the butler counted.", greedy: "Finch. I am told I was overcharged. I found it thrilling.",
      missed: "I do not leave messages. I leave impressions.", stood: "I stood at my own door like a coat.",
    },
    good: "Exquisite. Is that a hint of remorse?", bad: "I shall serve this to my enemies.", late: "The soufflé has fallen. So have you.", short: "An intimate portion, I see.",
    hit: ["Vulgar. Go on.", "One does not discuss money. One does it quietly.", "Add it to the bill."], great: "Magnificent nerve. Have it all.", miss: ["I beg your pardon?", "Careful.", "The door is right here."], final: "I shall not go higher. The cuff links stay.",
    deal: "Charmed. Leave by the hedge.", walk: "Good night. Mind the peacock.",
    after: { happy: 'mentioned you in a toast', fine: 'has asked for an invoice', angry: 'has uninvited you from everything' },
  },
  {
    name: 'Wes', pay: 0.82, open: 0.7, patience: 1.5, speed: 0.75, zone: 1.2, picky: [0, 1],
    call: {
      new: "Yo, it's Wes. Movie night. I'm on part nine.", good: "Wes. That stuff made the movie 3D. It isn't.", mid: "It's Wes. The last box was mid. I ate all of it.",
      late: "Wes. You missed the whole second act.", short: "Wes. It said family size. I am the family.", greedy: "Wes. I paid you in coins and I'd do it again.",
      missed: "Bro, I called you. From a landline.", stood: "I paused the movie for you. It logged me out.",
    },
    good: "Whoa. They're looking right at me.", bad: "It's giving expired. I'll take it.", late: "I watched the credits. Twice.", short: "That's a snack, not a night.",
    hit: ["Okay, okay. Rent is a social construct.", "Let me check the couch.", "You're good at this, it's upsetting."], great: "Take my streaming password too.", miss: ["Nah.", "Bro.", "I'm an adult. I have a lamp."], final: "That's literally my bus fare.",
    deal: "Sick. Wanna see part ten? No? Cool.", walk: "I'm just gonna lick the box from last time.",
    after: { happy: 'rated you five stars on a website he made', fine: 'fell asleep during part twelve', angry: 'left a three-paragraph review' },
  },
  {
    name: 'Dan', pay: 1.1, open: 0.8, patience: 0.7, speed: 1.3, zone: 1, picky: [1, 3],
    call: {
      new: "Hello. This is Dan. I am a normal man with a normal phone.", good: "It is Dan. The candy was candy. I would like further candy.", mid: "Dan here. The candy was below the legal... the usual standard.",
      late: "This is Dan. I wrote down when you arrived. For fun.", short: "Dan. The quantity did not match my notes. My diary.", greedy: "Dan. I have kept the receipt. We did not have a receipt.",
      missed: "You did not answer. Noted. I mean, no worries.", stood: "I waited. In a parked car. As people do.",
    },
    good: "Yes. This is certainly some candy. Is this the usual blue?", bad: "This is a crime. Ha. Ha. Figure of speech.", late: "You are late. I have it as twelve minutes. Roughly.", short: "I count fewer. I count everything.",
    hit: ["That is acceptable. Say it closer to my tie.", "I am allowed to spend this.", "Sure. It is not my money. It is my money."], great: "Approved. By me. Dan.", miss: ["Please speak normally.", "Hm. Hold on. No.", "My tie did not like that."], final: "That is the whole budget. My budget. At home.",
    deal: "Thank you, criminal. Friend. Thank you, friend.", walk: "This conversation is over. All of it. Tape and all.",
    after: { happy: 'is enjoying his candy, normally', fine: 'has filed you under F for friend', angry: 'has a whole wall about you, with string' },
  },
  {
    name: 'Brenda', pay: 1.15, open: 0.5, patience: 0.95, speed: 1.15, zone: 0.9, picky: [1, 3],
    call: {
      new: "Hi! Brenda. Life coach. I'm up at two because winners are.", good: "Brenda! Obsessed with your growth. Bring more growth.", mid: "It's Brenda. Let's unpack why that box was bad.",
      late: "Brenda. Late is just early for people who gave up.", short: "Brenda. You under-delivered. How does that feel in your body?", greedy: "Brenda. You negotiated well. I've been furious for an hour.",
      missed: "I sent you an opportunity, and you let it ring.", stood: "I manifested you at my door. You didn't show.",
    },
    good: "Now that is abundance.", bad: "This is what giving up looks like.", late: "I've had a whole breakthrough since you said that time.", short: "Half the boxes. Half the mindset.",
    hit: ["Ooh, boundaries. Love that for you.", "Own it. I hate it.", "I'd charge people for this lesson."], great: "Chills. Take it. Write a book.", miss: ["That's a fear number.", "Let's try that with confidence.", "No is a full sentence."], final: "That's my ceiling, and I don't believe in ceilings.",
    deal: "So proud of us. Mostly me.", walk: "I'm releasing you. With hate.",
    after: { happy: 'is using you as a success story', fine: 'has sent you a webinar link', angry: 'is doing a podcast about you' },
  },
];
