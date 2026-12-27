// The openvwx server: one process serves the API, the live-collaboration socket and the editor.
// Start with `node src/index.ts` (Node 22 runs TypeScript directly). See docs/PLATFORM.md.

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { readdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { registerAccount } from "./account.ts";
import { registerAdmin } from "./admin.ts";
import { registerAdminLog } from "./adminLog.ts";
import { registerAdminPayments } from "./adminPayments.ts";
import { registerAdminStats } from "./adminStats.ts";
import { registerAdminSystem } from "./adminSystem.ts";
import { registerAi } from "./ai.ts";
import { registerAuth, userFromRequest } from "./auth.ts";
import { registerBilling } from "./billing.ts";
import { attachCollab, type CollabDeps } from "./collab.ts";
import { registerComments } from "./comments.ts";
import { config } from "./config.ts";
import { registerCredit } from "./credit.ts";
import { registerConvert } from "./convert.ts";
import { registerGuide } from "./guide.ts";
import { registerLearn } from "./learn.ts";
import { registerBlog } from "./blog.ts";
import { database, get, openDatabase } from "./db.ts";
import { registerEmbed } from "./embed.ts";
import { registerFeedback } from "./feedback.ts";
import { registerForum } from "./forum.ts";
import { registerForumPages } from "./forumPages.ts";
import { registerSend } from "./send.ts";
import { registerSendPages } from "./sendPages.ts";
import { registerSendAdmin } from "./sendAdmin.ts";
import { accessOf, registerFiles, saveRefusal } from "./files.ts";
import { registerGallery } from "./gallery.ts";
import { registerGalleryModeration } from "./galleryModeration.ts";
import { registerGalleryPublish } from "./galleryPublish.ts";
import { startHousekeeping } from "./housekeeping.ts";
import { apiNotFound, cors, csrf, hostSplit, noStore, onError, redirectHosts, requestLog } from "./http.ts";
import { setHub } from "./hub.ts";
import { registerBranches } from "./lineage.ts";
import { attachMcp, registerMcp } from "./mcp/index.ts";
import { registerOAuth } from "./oauth/index.ts";
import { registerMailbox } from "./mailbox.ts";
import { registerMerges } from "./merges.ts";
import { registerRender } from "./render.ts";
import { watchMail } from "./mailHealth.ts";
import { registerReports } from "./reports.ts";
import { registerSeo, startIndexNow } from "./seo.ts";
import { registerSettings } from "./settings.ts";
import { registerSharing } from "./sharing.ts";
import { registerSponsorEnquiry } from "./sponsorEnquiry.ts";
import { registerSponsorWall } from "./sponsorWall.ts";
import { archiveAssets, registerStatic } from "./static.ts";
import { registerUploads } from "./uploads.ts";
import { registerVisits } from "./visits.ts";
import { registerVoice } from "./voice.ts";
import { registerImage } from "./image.ts";

openDatabase();
watchMail();
// Temp files are left behind only by a crash mid-upload.
for (const name of readdirSync(config.tmpDir)) rmSync(join(config.tmpDir, name), { recursive: true, force: true });

const app = new Hono();
app.use("*", redirectHosts);
app.use("*", hostSplit);
app.use("/api/*", cors);
app.use("/api/*", csrf);
app.use("/api/*", noStore);
app.use("/api/*", requestLog);
app.onError(onError);
registerAccount(app);
registerAuth(app);
registerUploads(app);
registerFiles(app);
registerSharing(app);
registerEmbed(app);
registerSeo(app);
registerGallery(app);
registerGalleryPublish(app);
registerGalleryModeration(app);
registerComments(app);
registerBranches(app);
registerMerges(app);
registerBilling(app);
registerSettings(app);
registerFeedback(app);
registerSponsorEnquiry(app);
registerSponsorWall(app);
registerAi(app);
registerVoice(app);
registerImage(app);
registerCredit(app);
registerRender(app);
registerReports(app);
registerVisits(app);
registerAdmin(app);
registerAdminStats(app);
registerAdminPayments(app);
registerAdminLog(app);
registerAdminSystem(app);
registerMailbox(app);
registerMcp(app);
registerOAuth(app);
registerConvert(app);
registerGuide(app);
registerLearn(app);
registerBlog(app);
registerForum(app);
registerForumPages(app);
registerSend(app);
registerSendPages(app);
registerSendAdmin(app);
app.all("/api/*", apiNotFound);
registerStatic(app);

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`openvwx ${config.version} listening on port ${info.port}, public at ${config.publicUrl}`);
}) as Server;

const deps: CollabDeps = {
  db: database(),
  userFromRequest,
  roleOf: (fileId, userId) => accessOf(fileId, userId),
  head: (fileId) => {
    const r = get<{ head_version_id: string | null; collab_seq: number | null; size: number }>(
      "SELECT f.head_version_id, v.collab_seq, f.size FROM files f LEFT JOIN versions v ON v.id = f.head_version_id WHERE f.id = ?",
      fileId,
    );
    return r && r.head_version_id ? { versionId: r.head_version_id, collabSeq: r.collab_seq ?? 0, size: r.size } : null;
  },
  saveRefusal,
};
setHub(attachCollab(server, deps));
attachMcp(server, { userFromRequest });
startHousekeeping();
startIndexNow(config.port);
archiveAssets().catch((e: unknown) => console.error("[assets] could not keep this build's assets:", e));

/** requests being answered: an agent's answer streams for up to a minute, an upload for longer */
let open = 0;
server.on("request", (_req, res) => {
  open++;
  res.once("close", () => open--);
});

/**
 * How long a stop waits for open requests. A deploy starts the new container, then stops this one
 * and kills it 30 s later (Coolify's default grace period), so this leaves a few seconds spare.
 * Until then this server goes on answering: the proxy still sends it requests, and turning them
 * away would fail them. An answer cut off after that is asked again by the editor (agents/llm.ts).
 */
const DRAIN_MS = 25_000;
let stopping = false;

function exit(): void {
  server.close();
  database().close();
  process.exit(0);
}

function shutdown(): void {
  // a second Ctrl+C or SIGTERM: no more waiting
  if (stopping || open === 0) return exit();
  stopping = true;
  const until = Date.now() + DRAIN_MS;
  console.log(`[shutdown] waiting for ${open} open request${open === 1 ? "" : "s"} to finish`);
  const check = (): void => {
    if (open === 0) return exit();
    if (Date.now() < until) return void setTimeout(check, 200);
    console.warn(`[shutdown] ${open} request${open === 1 ? "" : "s"} still open after ${DRAIN_MS / 1000} s, cut off`);
    exit();
  };
  check();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
