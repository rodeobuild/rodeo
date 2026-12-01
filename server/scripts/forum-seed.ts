// Fills a development database with a forum to look at: three accounts (a member, another member and
// one of the Rodeo team), a session for each, and topics in every state the pages show.
//
//   DATA_DIR=/some/scratch/dir ADMIN_EMAILS=admin@rodeo.test node scripts/forum-seed.ts
//
// Start the server with the same DATA_DIR and ADMIN_EMAILS afterwards. To be signed in as one of the
// accounts, set its cookie in the browser's console on the site and reload:
//   document.cookie = "ovx_session=dev-alice; path=/"      (or dev-bob, dev-admin)
// Never for a real server: it refuses to run in production, and on a database that has topics.

import { config } from "../src/config.ts";
import { get, openDatabase, run } from "../src/db.ts";
import { slugOf } from "../../web/src/forum/rules.ts";
import { newToken, sha256Hex } from "../src/util.ts";

if (config.production) throw new Error("forum-seed is for development databases only");
openDatabase();
if ((get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_topics")?.n ?? 0) > 0) throw new Error("this database already has topics");

const HOUR = 3_600_000;
const ago = (hours: number): string => new Date(Date.now() - hours * HOUR).toISOString();

const people = [
  { id: "seed-alice-0000000000a", email: "alice@rodeo.test", name: "Alice Moreau", token: "dev-alice", supporter: false },
  { id: "seed-bob-00000000000b", email: "bob@rodeo.test", name: "Bob Okafor", token: "dev-bob", supporter: true },
  { id: "seed-admin-000000000c", email: "admin@rodeo.test", name: "Cal", token: "dev-admin", supporter: false },
] as const;
for (const p of people) {
  run(
    "INSERT INTO users (id, email, name, avatar_url, created_at, plan, supporter_until) VALUES (?, ?, ?, NULL, ?, 'free', ?)",
    p.id,
    p.email,
    p.name,
    ago(24 * 40),
    p.supporter ? new Date(Date.now() + 300 * 24 * HOUR).toISOString() : null,
  );
  run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", sha256Hex(p.token), p.id, ago(1), new Date(Date.now() + 30 * 24 * HOUR).toISOString());
}
const [alice, bob, admin] = people;

interface Seed {
  readonly category: string;
  readonly title: string;
  readonly by: string;
  readonly hoursAgo: number;
  readonly body: string;
  readonly replies?: readonly { readonly by: string; readonly body: string; readonly answer?: boolean; readonly likes?: readonly string[] }[];
  readonly pinned?: boolean;
  readonly locked?: boolean;
}

const LONG = `I have a set of drawings from 2019 that I need to bring into Rodeo, and most of it works.

## What I did

1. Opened the \`.vwx\` from the start screen
2. Switched to **Top/Plan**
3. Exported with **File › Export › Export DWG…**

The hatches come through, but the line weights look heavier than in the original:

| Class | Original | In the DWG |
| --- | --- | --- |
| Walls | 0.35 | 0.50 |
| Furniture | 0.18 | 0.25 |

> Is there a setting for this, or is it mapped by class?

Here is the script I used to check the classes:

\`\`\`python
import vs
for name in vs.ClassList():
    print(name, vs.GetClLW(name))
\`\`\`

More at https://rodeo.build/guide/import-export if anyone wants to compare.`;

const topics: readonly Seed[] = [
  {
    category: "news",
    title: "Welcome to the Rodeo forum",
    by: admin.id,
    hoursAgo: 200,
    pinned: true,
    body: "This is the place to ask questions, share what you have made and say what Rodeo should do next.\n\nA few things that help:\n\n- Say which file type you are working with\n- A screenshot is worth a paragraph\n- Mark the reply that solved it, so the next person finds it",
    replies: [{ by: alice.id, body: "Glad this exists. Thanks for building Rodeo!", likes: [bob.id, admin.id] }],
  },
  {
    category: "help",
    title: "Line weights look heavier after exporting to DWG",
    by: alice.id,
    hoursAgo: 30,
    body: LONG,
    replies: [
      { by: bob.id, body: "I have seen this too. Which DWG version did you pick?" },
      { by: alice.id, body: "2018. I can try an older one tonight." },
      {
        by: admin.id,
        body: "It is mapped by class. In the export box, set **Line weights** to *As drawn* and they stay at 0.35 and 0.18.\n\nThe default rounds up to the nearest AutoCAD weight, which is what you are seeing.",
        answer: true,
        likes: [alice.id, bob.id],
      },
      { by: alice.id, body: "> set **Line weights** to *As drawn*\n\nThat was it. Thank you!" },
    ],
  },
  {
    category: "ideas",
    title: "Remember the last export settings per drawing",
    by: bob.id,
    hoursAgo: 12,
    body: "Every time I export I set the same five options. It would save a lot of clicks if each drawing kept the settings it was last exported with.",
    replies: [{ by: alice.id, body: "Yes please. Per format too, since my PDF and DWG settings are never the same.", likes: [bob.id] }],
  },
  { category: "showcase", title: "A small timber cabin, modelled and rendered in the browser", by: bob.id, hoursAgo: 50, body: "Two evenings of work. Path traced at 2K, about four minutes on a laptop.\n\nHappy to share the file if anyone wants to pick it apart." },
  { category: "scripts", title: "Python: renumber every door by room", by: alice.id, hoursAgo: 80, body: "Sharing a script that walks the doors and numbers them by the room they open into.\n\n```python\nimport vs\n\ndef renumber():\n    n = 0\n    for door in vs.ObjectsOfType('Door'):\n        n += 1\n        vs.SetRField(door, 'Door', 'ID', f'D{n:03d}')\n```\n\nImprovements welcome." },
  { category: "help", title: "Can I open a Revit family without the project?", by: bob.id, hoursAgo: 3, body: "I only have the `.rfa` files. Do they open on their own?" },
  { category: "general", title: "What are you all using Rodeo for?", by: alice.id, hoursAgo: 100, body: "Curious who is here. I do small residential work, mostly extensions.", replies: [{ by: bob.id, body: "Stage design, mostly lighting plots." }], locked: true },
  { category: "help", title: "A very long title that goes on for a while to see how the list and the topic page wrap it on a narrow screen", by: alice.id, hoursAgo: 150, body: "Just checking how long titles look." },
];

for (const t of topics) {
  const created = ago(t.hoursAgo);
  const topic = get<{ id: number }>(
    "INSERT INTO forum_topics (category, title, slug, author_id, created_at, last_post_at, last_post_by, pinned, locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    t.category,
    t.title,
    slugOf(t.title),
    t.by,
    created,
    created,
    t.by,
    t.pinned ? 1 : 0,
    t.locked ? 1 : 0,
  );
  if (!topic) throw new Error("no topic");
  run("INSERT INTO forum_posts (topic_id, author_id, seq, body, created_at) VALUES (?, ?, 1, ?, ?)", topic.id, t.by, t.body, created);
  run("INSERT INTO forum_watches (topic_id, user_id, token, created_at) VALUES (?, ?, ?, ?)", topic.id, t.by, newToken(), created);
  let seq = 1;
  for (const r of t.replies ?? []) {
    seq++;
    const at = ago(Math.max(0.1, t.hoursAgo - seq * (t.hoursAgo / 8)));
    const post = get<{ id: number }>("INSERT INTO forum_posts (topic_id, author_id, seq, body, created_at, likes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", topic.id, r.by, seq, r.body, at, r.likes?.length ?? 0);
    if (!post) throw new Error("no post");
    for (const who of r.likes ?? []) run("INSERT INTO forum_likes (post_id, user_id, created_at) VALUES (?, ?, ?)", post.id, who, at);
    run("UPDATE forum_topics SET replies = replies + 1, last_post_at = ?, last_post_by = ? WHERE id = ?", at, r.by, topic.id);
    if (r.answer) run("UPDATE forum_topics SET solved_post_id = ? WHERE id = ?", post.id, topic.id);
  }
}

// enough replies on one topic for a second page
const busy = get<{ id: number }>("SELECT id FROM forum_topics WHERE title LIKE 'What are you all%'");
if (busy) {
  for (let seq = 3; seq <= 46; seq++) {
    const at = ago(90 - seq);
    run("INSERT INTO forum_posts (topic_id, author_id, seq, body, created_at) VALUES (?, ?, ?, ?, ?)", busy.id, seq % 2 ? alice.id : bob.id, seq, `Reply number ${seq - 1}, to fill a second page.`, at);
    run("UPDATE forum_topics SET replies = replies + 1, last_post_at = ?, last_post_by = ? WHERE id = ?", at, seq % 2 ? alice.id : bob.id, busy.id);
  }
}

console.log(`Seeded ${topics.length} topics in ${config.dbPath}`);
for (const p of people) console.log(`  ${p.name} <${p.email}>: document.cookie = "ovx_session=${p.token}; path=/"`);
