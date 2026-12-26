const fs = require('fs');
let s = fs.readFileSync('prisma/schema.prisma', 'utf8');
const oldAcc = `model FacebookAccount {
  id                 String           @id @default(cuid())
  accountName        String
  metaUserId         String?          @unique
  encryptedAccessToken String?
  tokenExpiresAt     DateTime?
  scopes             String?           // JSON array of granted OAuth scopes
  connectionStatus   String           @default("disconnected") // connected | disconnected | expired | error
  lastSyncedAt       DateTime?
  lastErrorMessage   String?
  createdAt          DateTime         @default(now())
  updatedAt          DateTime         @updatedAt
  pages              FacebookPage[]
  browserSessions    BrowserSession[]
  auditLogs          AuditLog[]
  oauthStates        OAuthState[]

  @@index([connectionStatus])
}`;
const newAcc = oldAcc.replace('  oauthStates        OAuthState[]', '  oauthStates        OAuthState[]\n  publishJobs        PublishJob[]');
if (s.includes(oldAcc)) s = s.replace(oldAcc, newAcc);
const oldPage = `model FacebookPage {
  id                 String            @id @default(cuid())
  accountId          String
  pageId             String
  pageName           String
  category           String?
  profilePictureUrl  String?
  encryptedPageToken String?
  connectionStatus   String            @default("disconnected") // connected | disconnected | expired | error
  lastErrorMessage   String?
  tasksCount         Int               @default(0)
  createdAt          DateTime          @default(now())
  updatedAt          DateTime          @updatedAt
  account            FacebookAccount   @relation(fields: [accountId], references: [id], onDelete: Cascade)
  scheduledPosts     ScheduledPost[]
  publishingHistory  PublishingHistory[]
  automationTasks    AutomationTask[]

  @@unique([accountId, pageId])
  @@index([accountId])
  @@index([connectionStatus])
}`;
const newPage = oldPage.replace('  automationTasks    AutomationTask[]', '  automationTasks    AutomationTask[]\n  publishJobItems    PublishJobItem[]');
if (s.includes(oldPage)) s = s.replace(oldPage, newPage);
const oldMedia = `model MediaFile {
  id               String            @id @default(cuid())
  folderId         String
  filename         String
  originalName     String
  filePath         String            @unique
  mediaType        String            // image | video
  mimeType         String?
  fileSize         Int
  duration         Float?            // seconds, for video
  width            Int?
  height           Int?
  tags             String?           // JSON array string
  description      String?
  publishingStatus String            @default("ready") // ready | draft | scheduled | published | failed
  checksum         String?
  createdAt        DateTime          @default(now())
  updatedAt        DateTime          @updatedAt
  folder           MediaFolder       @relation(fields: [folderId], references: [id], onDelete: Cascade)
  scheduledPosts   ScheduledPost[]
  publishingHistory PublishingHistory[]

  @@index([folderId])
  @@index([mediaType])
  @@index([publishingStatus])
}`;
const newMedia = oldMedia.replace('  publishingHistory PublishingHistory[]', '  publishingHistory PublishingHistory[]\n  publishJobs      PublishJobMedia[]');
if (s.includes(oldMedia)) s = s.replace(oldMedia, newMedia);
const oldHist = `model PublishingHistory {
  id           String       @id @default(cuid())
  pageId       String
  mediaId      String?
  postId       String?      // platform post/reel/story id
  postUrl      String?
  contentType  String
  caption      String?
  publishedAt  DateTime     @default(now())
  status       String       // published | failed
  errorMessage String?
  source       String       @default("manual") // manual | scheduled | automation
  createdAt    DateTime     @default(now())
  page         FacebookPage @relation(fields: [pageId], references: [id], onDelete: Cascade)
  media        MediaFile?   @relation(fields: [mediaId], references: [id], onDelete: SetNull)

  @@index([pageId])
  @@index([publishedAt])
  @@index([status])
}`;
const newHist = `model PublishingHistory {
  id           String       @id @default(cuid())
  pageId       String
  mediaId      String?
  postId       String?      // platform post/reel/story id
  postUrl      String?
  contentType  String
  caption      String?
  publishedAt  DateTime     @default(now())
  status       String       // published | failed
  errorMessage String?
  source       String       @default("manual") // manual | scheduled | automation
  jobItemId    String?
  createdAt    DateTime     @default(now())
  page         FacebookPage @relation(fields: [pageId], references: [id], onDelete: Cascade)
  media        MediaFile?   @relation(fields: [mediaId], references: [id], onDelete: SetNull)
  jobItem      PublishJobItem? @relation(fields: [jobItemId], references: [id], onDelete: SetNull)

  @@index([pageId])
  @@index([publishedAt])
  @@index([status])
  @@index([jobItemId])
}

model PublishJob {
  id                 String          @id @default(cuid())
  accountId          String
  contentType        String          // reel | picture | story
  caption            String?
  hashtags           String?
  status             String          @default("Draft") // Draft | Ready | Uploading | Published | Failed | Cancelled | Requires Manual Action
  scheduledAt        DateTime?
  publishAttemptedAt DateTime?
  completedAt        DateTime?
  lastError          String?
  dedupeKey          String?
  createdBy          String          @default("user")
  createdAt          DateTime        @default(now())
  updatedAt          DateTime        @updatedAt
  account            FacebookAccount @relation(fields: [accountId], references: [id], onDelete: Cascade)
  media              PublishJobMedia[]
  items              PublishJobItem[]

  @@index([accountId])
  @@index([status])
  @@index([contentType])
  @@index([createdAt])
  @@index([dedupeKey])
}

model PublishJobMedia {
  id        String     @id @default(cuid())
  jobId     String
  mediaId   String
  sortOrder Int        @default(0)
  job       PublishJob @relation(fields: [jobId], references: [id], onDelete: Cascade)
  media     MediaFile  @relation(fields: [mediaId], references: [id], onDelete: Cascade)

  @@unique([jobId, mediaId])
  @@index([jobId])
  @@index([mediaId])
}

model PublishJobItem {
  id             String            @id @default(cuid())
  jobId          String
  pageId         String
  status         String            @default("Draft") // Draft | Ready | Uploading | Published | Failed | Cancelled | Requires Manual Action
  platformPostId String?
  postUrl        String?
  errorMessage   String?
  errorCode      String?
  retryCount     Int               @default(0)
  lastAttemptAt  DateTime?
  publishedAt    DateTime?
  createdAt      DateTime          @default(now())
  updatedAt      DateTime          @updatedAt
  job            PublishJob        @relation(fields: [jobId], references: [id], onDelete: Cascade)
  page           FacebookPage      @relation(fields: [pageId], references: [id], onDelete: Cascade)
  history        PublishingHistory[]

  @@unique([jobId, pageId])
  @@index([jobId])
  @@index([pageId])
  @@index([status])
}`;
if (s.includes(oldHist)) s = s.replace(oldHist, newHist);
fs.writeFileSync('prisma/schema.prisma', s);
console.log(JSON.stringify({
  account: s.includes('publishJobs        PublishJob[]'),
  page: s.includes('publishJobItems    PublishJobItem[]'),
  media: s.includes('publishJobs      PublishJobMedia[]'),
  history: s.includes('jobItemId'),
  model: s.includes('model PublishJob {')
}));
