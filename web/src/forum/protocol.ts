// What the forum's API (server/src/forum.ts, all under /api/forum) answers with. Types only: the
// pages themselves are HTML written by the server (server/src/forumPages.ts), and the page's script
// (main.ts) calls these to post, edit, like, watch and report.
//
//   GET    /api/forum/state?topic=<id>        ForumState      who is signed in, and what they did on that topic
//   POST   /api/forum/topics                  {category,title,body} -> Created
//   PATCH  /api/forum/topics/:id              {title?,category?,pinned?,locked?,solvedPostId?} -> Created
//   POST   /api/forum/topics/:id/posts        {body} -> Created
//   PUT    /api/forum/topics/:id/watch        -> Watching       (DELETE to stop)
//   GET    /api/forum/posts/:id/source        -> PostSource     the markdown as written
//   PATCH  /api/forum/posts/:id               {body} -> Created
//   DELETE /api/forum/posts/:id               -> Deleted        (a topic's first post deletes the topic)
//   PUT    /api/forum/posts/:id/like          -> Liked          (DELETE to take it back)
//   POST   /api/forum/posts/:id/report        {reason} -> {ok:true}
//   POST   /api/forum/preview                 {body} -> Preview
//   POST   /api/forum/images                  the picture's bytes, Content-Type image/png|jpeg|webp|gif -> Uploaded
//   POST   /api/forum/files?private=1         the file's bytes (or X-Upload-Id, see server/src/uploads.ts), X-File-Name -> Attached
//   GET    /api/forum/files                   -> {files: ForumFile[]}         admins: the files members sent
//   DELETE /api/forum/files/:id               -> {ok:true}                     its sender, or an admin
//   DELETE /api/forum/members/:id/posts       -> {topics, replies}            admins: every post of one member
//   GET    /api/forum/reports                 -> {reports: ForumReport[]}     admins
//   POST   /api/forum/reports/:id/resolve     -> {ok:true}                     admins
//
// Every change needs the header X-Requested-With: openvwx (the server's CSRF guard) and a signed-in
// account, the same account as the editor's (/api/auth/..., /api/me). A refusal is {error, code?}
// with a 4xx status; the error is a sentence to show as it is.

/** The signed-in person, as the forum needs them. */
export interface ForumUser {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl: string | null;
  /** the Rodeo team: may pin, lock, edit and delete anything, and reads reports */
  readonly admin: boolean;
}

export interface ForumState {
  readonly user: ForumUser | null;
  /** the sign-in methods this server has */
  readonly auth: { readonly email: boolean; readonly oauth: readonly string[] };
  /** ids of the posts in the asked topic that the user liked (empty when signed out, or no topic asked) */
  readonly liked: readonly number[];
  /** whether the user gets an email when someone replies to the asked topic */
  readonly watching: boolean;
  /** reports waiting for the team (0 for everyone else) */
  readonly openReports: number;
  /** files sent to the team only that nobody on the team has opened yet (0 for everyone else) */
  readonly newFiles: number;
}

/** A topic or post that was made or changed: where to go to see it. */
export interface Created {
  readonly topicId: number;
  readonly postId: number;
  /** the post's address on the site: its topic's page and its anchor */
  readonly path: string;
}

export interface Deleted {
  /** where to go next: the topic, or the forum when the topic went too */
  readonly path: string;
  readonly topicDeleted: boolean;
}

export interface PostSource {
  readonly body: string;
  /** set for a topic's first post: the topic's title and category, which are edited with it */
  readonly title?: string;
  readonly category?: string;
}

export interface Liked {
  readonly likes: number;
  readonly liked: boolean;
}

export interface Watching {
  readonly watching: boolean;
}

export interface Preview {
  readonly html: string;
}

export interface Uploaded {
  /** the picture's address, to write into the post as ![](url) */
  readonly url: string;
}

export interface Attached {
  /** the file's address: everyone's to download once it is in a post, or the sender's and the team's alone */
  readonly url: string;
  /** the link to write into the post */
  readonly markdown: string;
  readonly private: boolean;
}

/** A file a member attached or sent to the team, as the team's list shows it. */
export interface ForumFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly url: string;
  /** only its sender and the Rodeo team can open it */
  readonly private: boolean;
  /** someone on the team has downloaded it */
  readonly opened: boolean;
  readonly sender: string;
  readonly senderId: string | null;
  /** the post it is in: its topic's title and its address */
  readonly topicTitle: string;
  readonly path: string;
  readonly createdAt: string;
}

export interface ForumReport {
  readonly id: number;
  readonly postId: number;
  readonly topicTitle: string;
  /** the reported post's address */
  readonly path: string;
  readonly author: string;
  readonly reporter: string;
  readonly reason: string;
  /** the start of the post, as plain text */
  readonly excerpt: string;
  readonly createdAt: string;
}
