# API contract (implemented baseline)

Base URL: `/v1`; same-origin browser requests use `credentials: 'include'`.
Every mutation requires an exact configured `Origin`. The server uses opaque,
HttpOnly session cookies; it never returns SMS codes, passwords or provider keys.
Errors are `{ "error": { "code": "...", "message": "...", "details": {} } }`.
Dates are ISO-8601; business-object IDs are UUIDs, while `modelId` is an exact provider-model string; numeric points are integers.

## Public and authentication

- `GET /health` -> `{ok:true}` (database checked).
- `GET /v1/modules` -> `{protocolVersion:1,modules}` from the shared `@ai-xiutu/contracts` registry. Modules declare dependencies, input/output resource types, execution/permission/confirmation/persistence requirements, limitations and separate implementation/runtime states. Discovery grants no access to private objects and is not proof of vendor account access. Client model assets remain a client-side runtime gate.
- `GET /v1/editor-contract` -> `{protocolVersion:1,recipeVersions,preferredRecipeVersion:4,coordinates:'source-normalized',colorEncoding:'rgba8-srgb',parameters,curves,limits,notes}`. Numeric descriptors derive directly from the executable editor registries: path, range, step, neutral, integer constraint, supported schema versions, scopes with `scopeMinimumVersion`, and `aiWritable`. The step is an interaction increment; it is not an instruction to quantize all stored floating-point values. v3-only geometry remains outside the AI numeric whitelist.
- `GET /v1/public-config` -> `{brand:{name,tagline,logoAssetId,logoUrl},capabilities:{smsConfigured,providerConfigured,moderationConfigured,aiConfigured,aiUnavailableReason,paymentConfigured:false,imageGenerationConfigured,availableOperations,operationStatus,providerModelCatalog},quota:{period:'month',freeUnits,policyVersion},limits:{maxUploadBytes,maxPixels},media:{serverImport,canonical:'png',maxPixels,maxDimension,maxUploadBytes,maxCanonicalBytes},registrationMode:'open'|'invite'}`. `serverImport` is filtered by the actual installed codecs; it is not a list of formats every browser can decode locally. Capability flags describe configured adapters, not proof of vendor account approval or a completed production acceptance test.
- `GET /v1/public-logo` -> the image explicitly published by the brand configuration. This does not expose arbitrary private asset IDs. `logoUrl` is null until a logo is selected.
- `GET /v1/session` -> `{user:null|{id,displayName,phoneMasked,isOperator,status},spaces:[{id,name,kind,role}]}`.
- `POST /v1/auth/otp` `{phone,purpose:'register'|'reset'|'login'}` -> 202 `{ok:true,message,expiresIn:600}`. Sends to any valid number within durable limits; account eligibility is checked only after proof of the code, avoiding an account-existence delivery oracle. No SMS configuration -> 503 `SMS_NOT_CONFIGURED`. Ambiguous sending -> 503 `SMS_SEND_UNKNOWN`; an actually received code remains usable, without automatic resend.
- `POST /v1/auth/register` `{phone,code,password,displayName,inviteCode?}` -> 201 session response.
- `POST /v1/auth/login` `{phone,password}` -> session response.
- `POST /v1/auth/login-otp` `{phone,code}` -> session response.
- `POST /v1/auth/reset` `{phone,code,newPassword}` -> `{ok:true}`; invalidates all existing sessions.
- `POST /v1/auth/change-password` `{expectedUserId,currentPassword,newPassword}` -> `{ok:true}` with a replacement session cookie. Verifies the password and current account, rate limits attempts, and revokes all previous session tokens in the password update transaction.
- `POST /v1/auth/logout` -> `{ok:true}`.
- Phone may be a Chinese 11-digit mobile number or E.164. Password: 10–128 characters. SMS requires Tencent credentials/template configuration. The server has no fixed administrator account or bypass code.

## Spaces, membership and projects

`Space={id,name,kind:'personal'|'team',role:'owner'|'admin'|'editor'|'reviewer'|'viewer'}`.
`Project={id,spaceId,title,description,version,createdAt,updatedAt,role}`.

- `GET /v1/spaces` -> `{spaces}`.
- `POST /v1/spaces` `{name}` -> 201 `{space}`; creates a team with the caller as owner, without another free monthly grant.
- `GET /v1/spaces/:id/members` -> `{members:[{userId,displayName,phoneMasked,role}]}`.
- `POST /v1/spaces/:id/invitations` `{role:'admin'|'editor'|'reviewer'|'viewer',expiresInDays?:1..30,maxUses?:1..20}` -> 201 `{invitation:{id,code,role,expiresAt,maxUses}}`. The plaintext code is returned once.
- `POST /v1/invitations/accept` `{code}` -> `{space}`.
- `DELETE /v1/spaces/:id/invitations/:invitationId` -> `{ok:true}`.
- `PATCH /v1/spaces/:id/members/:userId` `{role}`; `DELETE` same route -> `{ok:true}`. Owner cannot be silently removed/demoted. Admins cannot elevate or modify owner/admin peers. A non-owner can remove their own membership. Removal revokes invitations that member created and project grants to that member in the space.
- `GET /v1/projects?spaceId=UUID` -> `{projects}`. Omit `spaceId` for all member projects and current reference shares.
- `POST /v1/projects` `{spaceId,title,description?}` -> 201 `{project}`.
- `PUT /v1/me/creative-project` with an empty body -> `{project}`. Gets or creates one private creative project in the signed-in account's personal space; repeated calls from different devices return the same active project. A new conversation or save can use this endpoint without a project picker.
- `GET /v1/projects/:id` -> `{project,assets,artworks}`.
- `PATCH /v1/projects/:id` `{expectedVersion,title?,description?}` -> `{project}`; stale version -> 409 `VERSION_CONFLICT`.
- `DELETE /v1/projects/:id` -> `{ok:true}`; owner/admin only; tombstone blocks all access.

## Assets and immutable artwork revisions

`Asset={id,projectId,name,mime,width,height,bytes,url,thumbnailUrl,provenance,source,createdAt,annotations,annotationVersion,annotationUpdatedAt}`. AI-generated provenance includes `kind:'ai-generated',jobId,modelId,inputHash`. `source` is `upload|generated|sketch|unknown`, derived from recorded provenance rather than a filename. `annotations={title:null|string,tags:string[],capturedAt:null|ISO8601,location:null|{label:string}}` contains user declarations; it is separate from immutable image bytes and technical metadata. `createdAt` is ingestion time; `capturedAt` must explicitly include `Z` or a numeric timezone offset and is never guessed from ingestion time. No EXIF location is extracted or silently included in export.
`Artwork={id,projectId,assetId,title,headVersion,headRevisionId,createdAt,updatedAt}`.
`Revision={id,artworkId,assetId,version,parentId,recipe,label,authorId,createdAt}`. `assetId` is that immutable revision's source, not necessarily the current artwork source. Source snapshots and image-layer references are recorded separately and cannot be rewritten.

- `GET /v1/projects/:id/assets` or `GET /v1/assets?spaceId=UUID` -> `{assets,nextCursor}`. Optional `query` searches the recorded filename, declared title and tags literally and case-insensitively; `source`, `createdFrom` (inclusive), `createdTo` (exclusive), `limit` (1–100, default50) and `cursor` support filtered pagination. Space-wide listing requires actual space membership; project listing also permits a current sharing grant. Cursors preserve microsecond timestamp ordering and are bound to the actor/scope/filters. Changing filters requires a fresh first page; every page rechecks current ACL, including revocation and deletion. This is scoped search, not a global public index.
- `PATCH /v1/assets/:id/annotations` `{expectedVersion,title?,tags?,capturedAt?,location?}` -> `{asset}`. Requires project edit permission and matching `annotationVersion`; stale writes return 409. Title is nullable or1–200 characters, tags are up to20 distinct strings of1–40 characters, location is nullable or a user-entered `{label}` up to200 characters. Nullable fields use `null` to clear; tags use `[]`. Coordinate keys, unknown fields and control characters are rejected. Changes emit `asset.updated`; the operator-visible audit records changed field names/version, not private titles or location values. Image bytes, dimensions and storage hashes remain immutable.
- `POST /v1/projects/:id/assets?source=upload|sketch` multipart, single `file` -> 201 `{asset}`. The optional source defaults to `upload`; `sketch` is an explicit caller declaration. The caller cannot declare AI-generated provenance. Actual supported server codecs are static JPEG/PNG/WebP/AVIF/GIF and single-page TIFF. Bytes/signatures/pixels are checked; APNG, AVIF sequences, multiple frames/pages and unsupported containers are rejected explicitly. Orientation is applied, pixels converted to sRGB PNG and EXIF removed. The raw original, TIFF layers/HDR workflow and original file encoding are not retained. Canonical private files are immutable and only referenced after successful SQL commit. Publication and failure cleanup serialize on the same storage-key transaction lock. A lost COMMIT acknowledgement never authorizes file deletion: cleanup waits for the publishing transaction and queries all asset references; an unavailable check retains private candidates for later reference-aware cleanup. HEIC/RAW/PSD/SVG/BMP are not server import capabilities; a supported browser-local BMP conversion may upload its actual resulting PNG.
- `GET /v1/assets/:id/file` authenticated bytes, current project/share ACL checked on every request; no public local-storage directory.
- `GET /v1/assets/:id/thumbnail` authenticated WebP, longest side at most 512 pixels, preserving aspect ratio and without enlargement. Use `thumbnailUrl` for grids/covers and `url` for original-resolution editing. Every request, including a disk-cache hit, checks the current asset/project/share ACL; cold generation rechecks deletion/permission before delivery. Cached derivatives are private, immutable by source storage key, and published by atomic rename. Original decoding shares the process media slot; a bounded cold-cache queue returns 503 when busy, without substituting another image.
- `DELETE /v1/assets/:id` -> `{ok:true}`. Assets referenced by an artwork, any historical source snapshot, or any historical image layer cannot be removed (`ASSET_IN_USE`). A queued AI job alone does not block deletion of its input asset. AI input references are revalidated before dispatch and publication; deletion invalidates that reference instead of silently substituting another image.
- `POST /v1/assets/:id/copy` `{targetProjectId:UUID,idempotencyKey:UUID}` -> `{asset,copy,replayed,reused}`. First physical asset-record publication returns201; the same committed key or reuse of an existing active source-to-target copy returns200. Source read permission, current source `allowCopy`, source owner/admin status or a current `copy` grant, and target owner/admin/editor permission are required for a new request. The body cannot supply bytes, a storage key, provenance or an actor. Source bytes/dimensions/hash remain immutable; the destination gets its own asset record and annotation snapshot with `provenance.copiedFrom:{assetId,projectId,contentHash}`. Copies share retained canonical storage safely, not an external URL. `copy={id,sourceAssetId,sourceProjectId,targetProjectId,copiedAssetId,createdAt}`.
- `POST /v1/projects/:id/artworks` `{assetId,title,recipe}` -> 201 `{artwork,revision}`. Complete recipe validated by `@ai-xiutu/editor`; first headVersion is 1.
- `GET /v1/artworks?spaceId=UUID` or `?projectId=UUID` -> `{items,nextCursor}`. Returns active saved works, separate from original assets. Accepts title `query` (literal substring), `limit` (1–100, default 60) and `cursor`. Each row includes source dimensions, project title and effective role; every page rechecks current membership or project sharing access.
- `GET /v1/artworks/:id` -> `{artwork,asset,revision}`.
- `PATCH /v1/artworks/:id` `{expectedVersion,title}` -> `{artwork}`; advances revision through a new immutable entry.
- `POST /v1/artworks/:id/revisions` `{expectedVersion,recipe,label?}` -> 201 `{artwork,revision}`. CAS conflict includes `details:{currentVersion}`.
- `GET /v1/artworks/:id/revisions` -> `{revisions}` (latest 100).
- `GET /v1/artworks/:id/revisions/:revisionId` -> `{revision,asset}`. Historical preview must load this source and resolve this revision's layer assets; it must not apply an old recipe to the current artwork source.
- `POST /v1/artworks/:id/restore` `{revisionId,expectedVersion}` -> 201 `{artwork,revision,asset}`. Requires edit ACL and current CAS; appends a new revision containing the old source plus recipe, retaining all intervening history.

### Composition source references

Recipe v3 `imageLayers[].sourceId` must be a UUID identifying an existing,
non-deleted asset in the same project, including disabled layers. Save operations
reject `local:*`, URLs, another project's assets, or deleted IDs before publishing
a revision. The browser must upload extra local layers and replace their temporary
IDs before saving. Known cloud sources, including cloud layers whose local owner
cache is missing, must use the authorized copy endpoint when saved into another
project. A denied copy must never fall back to uploading the already downloaded
file. A cloud UUID may be reused directly only in its current owning project.
`revision_image_layers` records all immutable dependencies;
historical references prevent asset deletion. Project copies remap every image
layer to the destination project's copied assets under its independent ACL.

Asset-copy idempotency is scoped to actor plus UUID and binds the route source
and target project. A changed request under the same key returns409
`IDEMPOTENCY_CONFLICT`. Different keys for the same active source-to-target copy
return that copy without a second asset or storage charge. Source-policy caps
count distinct source assets per source-project/target-project pair, across keys
and actors; a soft-deleted copy still contributes to this distinct-source count.
An explicitly new key may recreate a deleted destination asset and consumes a
new retained asset record. A same-key retry whose original destination is deleted
returns409 `COPY_TARGET_UNAVAILABLE` and does not manufacture a replacement.

A non-owner copy grant binds to one target project on the first successful asset
copy and can copy additional source assets there within policy limits. It cannot
also be consumed as a full-project grant, nor target a second project; a new grant
is needed for that separate operation. Source revocation or `allowCopy:false`
denies **new** copy keys. A **previously committed same-key** replay only reads its
independent destination under current destination edit ACL; it remains available
after source revocation and never performs another copy or capacity reservation.
Losing destination edit access denies that replay. This is intentionally different
from the source permission required to create a new copy.

Local files have no trustworthy remote origin attached to their bytes. The browser
preserves tracked cloud provenance and enforces its copy route, but this system
does not claim it can identify an independently downloaded and re-imported file.

### AI result decisions and source-aware history

- `GET /v1/ai-jobs/:id/decisions` -> `{decisions}` (latest100), current project read ACL.
- `POST /v1/ai-jobs/:id/decisions` requires project edit ACL and an actually completed job. Shared fields are `{protocolVersion:1,idempotencyKey:UUID,action,reason?:1..500 chars}`. Body variants are strict; unsupported fields are rejected.

| action       | Additional fields                                                         | Result                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reject`     | `outputIndex?:0..9` for image results                                     | Immutable non-adoption record. Does not delete the output, change completed job state, or refund settled points.                                  |
| `fork`       | `outputIndex?:0..9,title?`                                                | New artwork from a generated image, or from a parameter proposal and its original source revision.                                                |
| `replace`    | `targetArtworkId,expectedVersion,outputIndex?:0..9` (default0)            | Generated image becomes the target's source with a new neutral v3 revision; prior sources and revisions remain readable.                          |
| `layer`      | `targetArtworkId,expectedVersion,outputIndex?:0..9` (default0)            | Keeps the target's source and edits, migrates to v3 and appends an independently editable candidate image layer, centered with contain placement. |
| `apply-plan` | `targetArtworkId,expectedVersion`                                         | Requires the exact artwork and baseVersion of the proposal; CAS protects against concurrent changes.                                              |
| `save-text`  | `title?,body?:0..100000 chars,targetDocumentId?,expectedDocumentVersion?` | New document, or CAS-protected append to the selected document. Target ID and expected version must be provided together.                         |

The response is `{decision,replayed,artwork?,revision?,asset?,document?}`.
`Decision={id,jobId,projectId,actorId,action,outputIndex:null|number,targetArtworkId:null|UUID,revisionId:null|UUID,documentId:null|UUID,documentVersion:null|number,reason:null|string,contentEdited:boolean,createdAt}`.
First execution returns201; an identical actor+idempotency-key request returns200
with the same saved result snapshot. Reusing a key for different content returns409.
Key comparison includes the job and complete normalized body. Authorization is
rechecked before replays; a formerly authorized client cannot retain access by
reusing an old key. Read-only reviewers and platform operators have no implicit
adoption right. No endpoint directly mutates quota balances.

Image candidates are selected from the completed job's actual output list and
cross-checked against asset provenance. Replacement clears old crop/mask/warp
settings rather than applying them to unrelated new pixels. A stale parameter
proposal can be explicitly forked from its old source, but cannot silently apply
to a newer head. The old `POST /artworks/:id/revisions` remains available for
ordinary manual edits; AI adoption uses the decision endpoint to retain lineage.

`layer` snapshots the candidate asset into `revision_image_layers`; removing the
layer in a later revision does not invalidate its history or permit source
deletion. It preserves existing adjustments and geometry, requires capacity for
another image layer, and checks the v3 base and combined layer pixel budgets.
The decision cannot inject a URL or asset ID. Subsequent user edits can change
the layer placement, blend mode, opacity and mask through ordinary v3 revisions.

If text was manually edited before saving, `contentEdited:true` records that
fact without overwriting the original `job.output`. The edited document is
user-authored content, not a claim that it is unchanged moderated model output.
Audit metadata contains identifiers and the edited flag, not private body text.

## Collaboration and documents

- `GET /v1/projects/:id/comments` -> `{comments:[{id,projectId,artworkId,revisionId,body,anchor,authorId,authorName,resolved,createdAt}]}`.
- `POST /v1/projects/:id/comments` `{body,artworkId?,revisionId?,anchor?:{x:number,y:number}}` -> 201 `{comment}`.
- `PATCH /v1/comments/:id` `{resolved:boolean}` -> `{comment}`; author/editor/admin/owner.
- `GET /v1/projects/:id/tasks` -> `{tasks:[{id,title,description,status:'todo'|'doing'|'done',assigneeId,version,createdAt,updatedAt}]}`.
- `POST /v1/projects/:id/tasks` `{title,description?,assigneeId?}` -> 201 `{task}`.
- `PATCH /v1/tasks/:id` `{expectedVersion,title?,description?,status?,assigneeId?}` -> `{task}`.
- `GET /v1/projects/:id/documents` -> `{documents:[{id,title,body,version,authorId,createdAt,updatedAt}]}`.
- `POST /v1/projects/:id/documents` `{title,body?}` -> 201 `{document}`.
- `PATCH /v1/documents/:id` `{expectedVersion,title?,body?}` -> `{document}`. Plain text, no raw HTML execution.
- `GET /v1/documents/:id/summary-reports` returns report bindings to authorized project readers. Editors create an aggregate document with `POST` on the source, a request ID, the expected revision, title and grouping definition. Only selected group labels, aggregate values, source revision and timestamp enter the report. The binding, filters and underlying records stay private. `POST /v1/documents/:id/refresh-summary` checks both source and report versions, retains surrounding text and rejects manual changes inside the generated section. Export or share the separate report to distribute aggregates. Public document references retain their display title and revision. Shared chart and presentation snapshots omit private source document IDs. Presentation speaker notes and hidden slides remain private.
- `GET /v1/documents/:id/my-sheet-view` reads only the authenticated reader's saved worksheet view. `PUT` takes `{expectedVersion,settings}`, with zero for the first save. The API checks the current document, membership or read grant, field positions and the caller's private view version. Concurrent changes return 409. Personal filters do not change the worksheet version or the public view.
- `POST /v1/documents/:id/form-responses` accepts `{formId,requestId,expectedVersion,answers}` from authenticated members of the document's space when its saved worksheet form is collecting. Answer keys are zero-based destination columns. The API checks visibility rules, field types, bounds, the deadline and response limit under the document lock. A response creates one worksheet revision, audit receipt and change event in the same transaction. The same actor and request ID may replay the identical answers after the document version changes. A changed payload, exhausted capacity, duplicate member under single-response collection, closed form or stale expected version returns 409. Members who can read the worksheet can read collected rows.
- `GET /v1/documents/:id/versions?beforeVersion=N&limit=20` -> `{versions:[{version,title,authorName,createdAt}],nextBeforeVersion}`. Lists descending immutable snapshots for current project editors, admins and owners. `beforeVersion` is exclusive, with a maximum page size of 50.
- `GET /v1/documents/:id/versions/:version` -> `{document}` with the historical title, body and formatting. Loading a snapshot into a draft lets the user save in the normal compare-and-swap path against the current version.
- `GET /v1/documents/:id/live` returns the current prose snapshot with an `epoch` and step `version`. With `?epoch=N&after=M`, it returns bounded, ordered ProseMirror steps, their signed-in actor/client identifiers, the current document revision and a continuation flag. A stale epoch or expired cursor returns a fresh snapshot. All reads require a current project editing role and session.
- `POST /v1/documents/:id/live` accepts `{epoch,version,expectedVersion,clientId,mutationId,steps}` and returns `{epoch,acceptedThrough}`. A batch applies atomically against both versions, produces an immutable document revision, and has an idempotency key bound to the session's actor, document and epoch. Reuse with different bytes fails. A normal save or history restore starts a new epoch. Clients fetch accepted steps before re-sending an uncertain batch.
- `GET /v1/projects/:id/office-audio` lists scoped audio attachments. `POST /v1/projects/:id/office-audio` accepts one WAV, MP3 or Ogg upload under field `file`, up to 8 MiB per clip and 64 MiB per project. `GET /v1/office-audio/:id` serves authenticated range requests. Clips and all image, chart-source and fixed-version document references must belong to the saving project.
- Freeform presentations use a versioned `office-deck-v1` body with 1600 × 900 coordinates. Structured worksheet bodies support an optional, versioned formula map. Canvas and sheet saves use the same `expectedVersion` flow as ordinary file saves. Live step updates apply to prose documents.
- `GET /v1/documents/:id/changes?after=CURSOR&limit=50` provides a pull-based feed of committed versions for one document to signed-in project editors. Omit `after` for the first page. Supply the previous `nextCursor` for later reads. The API binds cursors to the document and checks current project permissions on every request. The chronological `events` contain a stable `eventId`, type, version and creation time. `hasMore` indicates another page. An empty page preserves the cursor. Limit ranges from 1 to 100.
- `GET /v1/events?spaceId=UUID&after=0&waitMs=0` -> `{events:[{seq,type,projectId,entityId,createdAt}],nextCursor}`. Max 20s long-poll, bounded batch. Each poll requires a current session and current membership. Events are persistence notifications.

An editable presentation can optionally store `source: {documentId, version}` in its `office-deck-v1` body. Saving validates that the exact immutable source revision belongs to the same authorized project. Charts independently pin the revision of their own data. Updating their snapshots uses the destination document's normal expected-version save. A private studio link identifies a project and document and opens through ordinary membership checks. Standalone HTML export packages the selected content and has no runtime dependency on that link.

An authorized full project copy gives documents, images and project audio their own destination IDs. References to a source document's current revision point to the new copy at V1. Older chart snapshots keep their recorded values and older document references retain their title and version as a note.

### Private drafts and document collections

`PUT /v1/me/draft-project` opens the actor's private draft folder, using the same folder on subsequent requests. A project collection stores the identity of an existing document. `GET /v1/projects/:id/document-collections` lists references the caller can read at both ends. Editors can collect or remove one using `PUT` or `DELETE /v1/projects/:id/document-collections/:documentId`. Opening a collected document still checks the source project, and subsequent edits save to that document using its expected version.

### Direct calls and project review audio

| Request | Result |
| --- | --- |
| `POST /v1/spaces/:id/calls` | Creates a team call with `memberIds` and an `idempotencyKey`. Select one to five teammates. An optional `linkedProjectId` must identify a live project in this team. All parties open it with their own project permissions. Only the caller is initially accepted. |
| `GET /v1/me/team-calls` | Lists the actor's pending and accepted open calls. `?history=true` includes accessible calls created within the last 30 days, up to 60 records. |
| `POST /v1/team-calls/:id/respond` | Accept or decline an invitation using `state`. Acceptance precedes the separate audio connection. |
| `POST /v1/team-calls/:id/members`, `DELETE /v1/team-calls/:id/members/:userId` | The initiator can invite team members with `memberIds` or remove one. The limit includes pending seats. |
| `DELETE /v1/team-calls/:id` | The initiator ends the room for everyone. Disconnecting an individual audio client leaves the room available until ended or expired. |
| `POST /v1/team-calls/:id/voice/join` | Returns a short-lived, single-use WebSocket ticket bound to the actor, session, route kind and room. Existing project image reviews use `/v1/artworks/:id/team-voice/join`. |
| `POST` or `DELETE /v1/team-calls/:id/voice/agent` | Admit or close the shared AI. Current membership, editor permissions, model availability and team quota are enforced. Each speaker opts into each invitation. A direct call shares no project files, personal memory or artwork preview. |
| `GET /v1/me/voice-receipts/:key` | The paying actor can reconcile a call through its actor-bound receipt with `teamCallId` or `teamArtworkId`. An ambiguous paid dispatch stays pending reconciliation. |

The initial room lifetime is eight hours. Human-to-human audio is independent of AI availability. Presence and participant audio are live-only. Losing team membership withdraws the invitation, including after joining the team again. A call can have six people and one AI. The native browser control starts in listen-only mode and requests microphone access when the user enables it.

## Sharing

- `GET /v1/spaces/:id/sharing-policy` -> `{policy:{allowReference,allowCopy,maxActiveGrants,maxCopyAssets,allowDocumentLinks?}}`. `allowDocumentLinks` (absent = false, schema v33) enables read-only document links for the space.
- `PUT /v1/spaces/:id/sharing-policy` same policy -> `{policy}`; owner/admin.
- `GET /v1/projects/:id/grants` -> `{grants}`; owner/admin.
- `POST /v1/projects/:id/grants` `{targetPhone,mode:'reference'|'copy',expiresInDays?:1..30}` -> 201 `{grant}`; target must already be a registered user. Reference gives read/comment access; copy also permits a one-time explicit copy. Each mode checks its own policy flag independently; disabling reference does not disable an explicitly permitted copy grant.
- `DELETE /v1/projects/:id/grants/:grantId` -> `{ok:true}`; immediate revocation for future source access.
- `POST /v1/projects/:id/copy` `{title?,targetSpaceId?,idempotencyKey?}` -> 201 `{project}`. Destination defaults to the actor's personal space; an explicit team destination requires owner/admin/editor membership. A current source copy grant permits one completed copy; its replay returns the same project. Source owner/admin can copy their own project when `allowCopy` is true, with a required idempotency key of 8–128 characters. Changing destination/body under that key gives 409. The transaction copies assets, current artwork recipes and current documents from one database snapshot, up to the asset cap; comments/tasks/history are not copied. Assets retain immutable canonical bytes, recorded provenance and a snapshot of user annotations under independent destination ACL. Annotation versions start anew in the destination; later source metadata changes do not mutate completed copies. Revocation does not erase a copy already explicitly completed; UI must disclose this.

Full-project copying also records each asset's immediate `copiedFrom` provenance
and remaps every current image-layer source. Its source-grant mode cannot be mixed
with a previously started single-asset-copy grant. A target storage capacity
failure rolls back the complete project, all asset rows and capacity increments.

### Read-only document links (schema v33)

- `GET /v1/documents/:id/sharing` -> `{canManage,linksAllowed,role,access:[{userId,name,role,access:'edit'|'comment'|'view',you}],links}`; any project reader. Access lists space members by display name only (no phone numbers). `links` is empty unless the caller can edit.
- `POST /v1/documents/:id/share-links` `{expiresInDays:1|7|30|90|null,allowDownload:boolean}` -> 201 `{link,token}`; owner/admin/editor, only while the space policy allows document links; at most 10 active links per document. The token (43 base64url chars) is returned once and stored only as a SHA-256 hash.
- `DELETE /v1/documents/:id/share-links/:linkId` -> `{link}`; owner/admin/editor; immediate revocation.
- `GET /v1/shared/documents/:token` (no session) -> `{document:{title,body,formatting?,version,updatedAt},allowDownload,expiresAt}`. Revocation, expiry, document/project deletion and the current space policy are checked on every read; any failure is a uniform 404. Responses carry `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`; 120 reads per IP per minute.
- `GET /v1/shared/documents/:token/assets/:assetId` (no session) -> image thumbnail, only for images embedded in the current document body and owned by the link's project; the link is re-checked after derivative generation. Audio, members, history, comments and other project data are never exposed through a link.
- Creation and revocation are audited (`document.share_link.create|revoke`).

## Retained storage capacity

- `GET /v1/spaces/:id/storage` -> `{storage}`; current space membership required.
- `GET /v1/ops/spaces/:id/storage` -> `{storage}`; operator only, audited metadata access, without granting access to private assets.
- `PUT /v1/ops/spaces/:id/storage` `{expectedVersion,maxBytes,maxAssets,reason}` -> `{storage}`. Operator only, strict full policy update and CAS; stale policy versions return409. `maxBytes` is an integer0…10 TiB, `maxAssets` an integer0…1,000,000; `reason` follows the ordinary required audit-reason rule. Policy updates emit `storage.policy` and audit old/new limits, not image contents. These operator endpoints are implemented; a dedicated capacity-settings panel is not yet included in the web dashboard.

`StorageAccountSummary={spaceId,version,maxBytes,maxAssets,retainedBytes,reservedMediaBytes,retainedAssets,accounting:'retained-logical-assets',softDeleteReclaimsCapacity:false}`.
The initial policy is **1 GiB and1,000 retained asset records per space**, adjustable
through the operator API. Each asset row counts its canonical byte length, including
copies which may share a physical blob. Soft-deleted assets and deleted projects
remain counted; deletion is not a storage-capacity refund. Migration7 backfills
existing retained rows before installing the guard, including deleted records;
already over-limit data is preserved, active data remains readable under its
ordinary ACL, deleted rows remain tombstoned, and new records are blocked.
Lowering limits below existing use similarly does not delete or rewrite data.

A database insert trigger atomically updates one locked space-storage account.
Uploads, AI outputs, full-project copies and single-asset copies all use that same
guard. Exceeding either retained limit returns409 `SPACE_STORAGE_LIMIT`; rollback
also rolls back counters, and reused copies do not reserve again. Immutable asset
content fields prevent changes to byte counts, owner project or storage identity
after insertion. No physical garbage-collection or retention-reclamation job is
implemented; permanent deletion requires a separate reference-aware workflow.

Storage limits are separate from AI points and per-image decode/size budgets.
There is no estimate-based reservation of future generated image bytes before an
external AI dispatch. If storage fills before a billed candidate publishes, the
existing dispatch/unknown-result reconciliation rules still apply; a storage error
does not prove the provider did not charge and does not justify a new automatic call.

## Quota, AI and operations

- `GET /v1/me/entitlements?spaceId=UUID` -> `{spaceId,periodStart,periodEnd,available,held,freeAvailable,purchasedAvailable,lots,usage}`. Personal monthly grant is unique per subject+month, independent of policy version. Team creation does not multiply free quota.
- `GET /v1/support` requires a session and returns `{version,qrUrl,phoneVerified,tiers}`. Each tier sets its amount in cents and service points. `GET /v1/support/wechat-qr` serves a private, uncached PNG. An uploaded QR takes precedence over the configured file; when disabled or missing, the image route returns 404 and `qrUrl` is null.
- `GET /v1/ops/support` returns current settings and version. Operators update them with `PATCH /v1/ops/support` `{expectedVersion,enabled,tiers:[{cents,points}]}`. `PUT /v1/ops/support/qr?expectedVersion=N` accepts one multipart `file` (static PNG, JPEG or WebP, at most 2 MiB) and stores a normalized PNG. `GET /v1/ops/support/qr` previews it even while hidden. Both writes use the same version; stale changes return 409. This permission grants no access to private projects or images.
- `POST /v1/ops/support-grants` requires an operator and accepts `{userId,cents,expectedPoints,expectedVersion?,reference}` after manual WeChat reconciliation. New grants use current configured tiers and credit only the verified user's personal space. The same reference replays the original adjustment without adding credits. Reusing it for another user or tier returns 409. Returns `{adjustmentId,points,replayed,entitlements}`. The endpoint does not contact WeChat or mark a payment or subscription as active.
- `GET /v1/me/usage?spaceId=UUID` -> `{entries}` (latest 100 immutable ledger entries).
- `GET /v1/models` -> `{models,executionEnabled,reason,availableOperations,operationStatus,providerModelCatalog}`. Each model exposes `id,label,provider,operations,enabled,minWidth,maxWidth,minHeight,maxHeight,maxOutputs,unitCost,allowedQualities,imageUnitCosts?,version,pointsPerPlan,runtimeAvailable,runtimeReason,runtimeOperations?,minPixels?,maxPixels?,maxDimension?,parameterCapabilities?,pricing?,batchLimits?`. Integer service points are not currency. Runtime availability requires the corresponding server switches and credentials. OpenAI, Ark and ASR additionally use exact server model allowlists; Qwen text models use the exact enabled operator-catalog ID, approved endpoint, credentials and execution switch, without a separate environment model allowlist. A catalog row alone cannot enable execution. `providerModelCatalog` lists audited OpenAI profiles with `{providerReady:boolean,accountVerified:false,catalogEnabledRequired:true}`, not accounts or enabled billable choices. Ark fixes one output; OpenAI uses the reported output-count, per-image and whole-batch limits. Normalized images must independently fit the moderation byte cap.
- `POST /v1/projects/:id/ai-jobs` -> 202 `{job}` after durable quota reservation. Every operation requires its enabled catalog model, corresponding server switches/credentials and configured moderation; absent readiness fails closed with 503. See the operation-specific bodies below.
- `GET /v1/projects/:id/ai-jobs` returns the 100 newest jobs. Pass `?requestKey=UUID` to recover the signed-in actor’s original job at any age within the project. The filtered response echoes `requestKey`. Both forms require current project access.
- `GET /v1/ops/overview` -> `{counts:{users,spaces,projects,assets,artworks,jobs},pointTotals,capabilities}`.
- `GET /v1/ops/users?query=` -> `{canManageAccounts,users:[{id,displayName,phoneMasked,status,isOperator,managesAccounts,createdAt}]}`. Closed accounts show an anonymized name and an empty phone field.
- `PUT /v1/ops/users/:id/role` `{role:'user'|'operator',expectedRole:'user'|'operator',reason}` -> `{ok,role}`. Account administrators can grant/revoke the operator role for active, phone-verified users. Changes revoke the target's sessions and add an audit entry. Granting the operator role leaves account administrator privileges and project permissions separate. Existing operators become protected account administrators in migration 27.
- `POST /v1/ops/users/:id/close` `{reason}` -> `{ok}`. Account administrators can permanently disable and anonymize an ordinary account, remove sessions and team memberships, revoke sharing and automation grants, and release the phone number. Historical content, accounting, and ownership records are retained. Operator access must be removed first. Team ownership, unsettled quota, and in-progress media imports block closure until resolved.
- `GET /v1/ops/users/:id/entitlements` -> `{user:{id,displayName,phoneMasked,status},spaces:[{id,kind,name,role,entitlements}]}`. Shows that user's personal space and teams they own, with existing quota aggregates/lots/usage; no project content. Pending users without spaces return `[]`. Active verified users receive their due monthly entitlement idempotently. Reading is audited. Use the returned space ID for adjustments, not a manually guessed UUID.
- `PATCH /v1/ops/users/:id` `{status:'active'|'banned',expectedStatus?:'active'|'banned'|'pending',reason}` -> `{user}`. A changed `expectedStatus` returns `409 ACCOUNT_STATUS_CHANGED`. Bans revoke sessions. The route protects operators and closed accounts. Restoring an unverified banned user returns `status:'pending'` for the ordinary SMS activation workflow.
- `GET /v1/ops/overview/breakdown?metric=spaces|projects|assets|artworks|jobs` -> `{groups:[{kind,count}]}`. Project, asset and artwork counts are grouped by space kind. Job counts are grouped by job state. This response contains only aggregate counts and permits operators.
- `POST /v1/ops/users` `{phone,displayName,reason}` -> 201 `{user}` with `status:'pending'`. No fixed password, no auto-consent/verification/free grant; user activates through SMS registration.
- `GET /v1/ops/config` -> `{brand,registrationMode,quota,sharingDefaults,revision}`.
- `PATCH /v1/ops/config` `{brand?,registrationMode?,quota?:{freeUnits},expectedRevision?,reason}` returns the committed config and its new revision. Supply the received revision to reject concurrent edits with 409. Changes are audited and do not create a second grant for the same period.
- `GET /v1/ops/plans` -> `{plans}`.
- `POST /v1/ops/plans` `{name,units,priceCents,expiresAfterDays?:null|number,active,reason}` -> 201 `{plan}`. Display/catalog configuration only; payments disabled, no fake paid orders.
- `PATCH /v1/ops/plans/:id` accepts the same full values and `expectedVersion`. It creates the next immutable version or returns 409 if the supplied version has changed. Older callers may omit `expectedVersion`.
- `GET /v1/ops/models` -> `{models,providerModelCatalog}`; includes runtime descriptors for disabled catalog rows as well.
- `PUT /v1/ops/models/:id` accepts `{expectedVersion,label,provider:'qwen'|'ark'|'openai',operations,enabled,minWidth,maxWidth,minHeight,maxHeight,maxOutputs,unitCost,allowedQualities,imageUnitCosts?,reason}` and returns `{model}` with the saved version. Use `expectedVersion:0` for a new ID and the version read from the catalog for an update. A duplicate create or stale edit returns 409 `MODEL_CONFIG_CHANGED`. OpenAI and Ark allow `generate-image`. Qwen allows `edit-plan`, `generate-text`, and `transcribe`. `maxOutputs` accepts 1…10, subject to the runtime capability. Quality accepts auto/low/medium/high/xhigh/max. `imageUnitCosts` is an optional partial map of these qualities to positive integer points. OpenAI reserves `(imageUnitCosts[quality] ?? unitCost) × n`, at most 100,000 points, from the frozen catalog version. Ark remains single-output. Omitted provider and operations default to Qwen and edit-plan.
- `POST /v1/ops/adjustments` `{spaceId,units,reason,idempotencyKey}` -> `{adjustment,entitlements}`. Positive grant or negative available-point correction, no direct UPDATE balance; cannot consume held points, no cash claim.
- `GET /v1/ops/audit?limit=10&before=` -> `{entries,nextCursor}`. Limit 1–50, default 10. Pass the returned cursor as before to load older records. Entries carry operation metadata.
- `POST /v1/ops/registration-invites` `{maxUses?:1..100,expiresInDays?:1..30,reason}` -> 201 `{invitation:{id,code,expiresAt,maxUses}}`.
- `GET /v1/ops/ai-jobs/unknown` -> `{jobs:[{id,projectId,actorId,modelId,operation,providerRequestId,errorCode,heldUnits,createdAt}]}`; no private prompts or outputs. `providerRequestId` is the actual retained upstream receipt, or null when no receipt was obtained; use it for vendor reconciliation, never invent one.
- `POST /v1/ops/ai-jobs/:id/resolve` `{resolution:'release'|'settle',reason,evidenceRef}` -> `{ok:true,state:'failed',resolution}`. Only a current operator can resolve an unknown result after examining vendor evidence; reason is 10–1000 characters and evidenceRef 3–200. Same resolution is idempotent; conflicting terminal resolution is rejected. The hold is released back to its original lot (or expired bucket) or settled, with an immutable audit record. This does not fabricate an output or retry a vendor call.

### AI request bodies and results

All bodies require a UUID `idempotencyKey` and exact `modelId`. Reusing a key with changed content is a conflict. Prompt length is 1–1500 characters. The body limit is 2 MiB.

| Operation                        | Additional body                                                                                                                | Completed output                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edit-plan` (default if omitted) | `prompt,artworkId,expectedVersion,recipe,parentJobId?` (complete validated v1/v2/v3/v4 recipe)                                 | `{kind:'edit-plan',summary,recipe,artworkId,baseVersion,inputHash}` candidate. New v2/v3/v4 requests additionally return `proposalVersion:2,parameterChanges:[{path,label,before,after,unit}]`: original13 adjustments plus52 registry numeric paths; geometry, curves, local masks and regions remain unchanged. Save explicitly through revision CAS.                             |
| `generate-image`                 | `prompt,width,height,referenceAssetId?` or `referenceAssetIds?`; optional `maskAssetId,markupAssetId,parentJobId,imageOptions,expectedUnits` | `{kind:'image',assetId,artworkId,url,thumbnailUrl,width,height,modelId,images:[{index,assetId,artworkId,url,thumbnailUrl,width,height}],providerOutputFormat?,canonicalFormat?}`. Legacy first-image fields are retained; all output images publish in one transaction.                                                                                                             |
| `generate-text`                  | `prompt,contextDocumentId?,expectedDocumentVersion?,parentJobId?`                                                              | `{kind:'text',title,body,summary}` candidate. A successful same-project parent text is explicitly frozen into this request; selected document version must match. Combined context beyond moderation bounds is rejected, never silently truncated. Adopt through `POST /v1/ai-jobs/:id/decisions` with `action:'save-text'` to preserve the decision and edited-content provenance. |
| `transcribe` | `audioBase64`, optional OpenAI `transcriptionOptions:{language?,prompt?,temperature?,keywords?,languages?,timestamps?}` | `{kind:'transcript',text,noSpeech,segments?,timestamps?}`. Actual PCM16 mono RIFF/WAV, 16 kHz, up to 30 seconds. Options are frozen and checked against the model. Text hints and nonempty result text are moderated. See [model parameters](../../docs/OPENAI-MODELS.md). |

The project document editor accepts a local XLSX, CSV or TSV file. A browser worker reads the file, lets the user select a visible worksheet and A1 range, and sends the selected value snapshot through the ordinary project-document create endpoint. The snapshot records the original file's SHA-256, filename, sheet, range and any count of formula results drawn from stored caches. The original binary stays on the device. Users can edit the resulting project document. Its source digest identifies the selected local file, while the server freezes the actual submitted document body and version for each AI job. Opening another sheet or changing the selection does not send its content to the server. Project permissions, version checks, drafts, uncertain-save handling and document history remain in force.

For XLSX the browser accepts a standard OpenXML workbook up to 4 MiB, 512 archive entries, 16 MiB expanded in total and 4 MiB per entry. It reads at most 32 visible worksheets and 40,000 populated cells. A selected range must have headers, at least two columns and one data row, at most 256 columns and 40,000 cells. Hidden worksheets are excluded. Ranges intersecting hidden rows, columns or merged cells are rejected. A range containing a missing formula cache, Excel error or unsupported numeric precision requires correction in the source. The import stores dates as their displayed text, zero-padded identifiers as text, percentages as numeric series and quoted Excel strings as literal cells. Unicode CSV/TSV accepts UTF-8 and BOM-tagged UTF-16, including quoted delimiters and embedded newlines. Source document size and model context limits still apply.

The reader pins [SheetJS Community Edition's official release](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/). Its [cell model](https://docs.sheetjs.com/docs/csf/cell/), [formula storage](https://docs.sheetjs.com/docs/csf/features/formulae/) and the [OpenXML shared-string format](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/working-with-the-shared-string-table) explain the distinction between stored types, number formats and cached results. In the 0.20.3 release, `parse_ws_xml_data` can synthesize a numeric zero for a missing formula cache. The importer independently reads that sheet with formula parsing disabled before accepting a calculated value. [Pinned source distribution](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz)

The project document editor can attach its saved ID and version directly to the text composer. The caller can replace or clear this source before submission. The API accepts up to 5,000 Unicode code points in the source document and rejects oversized requests before dispatch. The input hash covers the selected content. Source documents and accepted AI text retain the project's existing version history.

Project documents, completed assistant replies and generated text candidates can be downloaded in the browser. DOCX preserves headings, paragraphs and tables. PPTX uses editable slides and tables. A compact quantitative table can also produce native PowerPoint charts. Choosing the current-image cover embeds the rendered JPEG preview (up to 1,024 pixels on its longest side) directly in the file. XLSX uses one worksheet per Markdown, CSV or tab-separated table. The first column supplies chart categories, and each fully numeric series has an editable chart linked to its original cells. Percentages retain a numeric percentage format. Identifiers with leading zeros, high-precision values and formula-like text remain literal strings. Standalone SVG renders labeled comparisons up to 200 points. These exports work on the selected source locally and do not consume model credits.

The source-document workflow follows Microsoft Copilot and Gemini's explicit file references. The separate native data and graphic outputs follow Canva's CSV chart workflow, Gamma's editable PowerPoint export and Apple Numbers' source-cell linkage. [Microsoft](https://support.microsoft.com/en-us/microsoft-365-copilot/prepare-your-presentation-with-microsoft-365-copilot) · [Google](https://support.google.com/docs/answer/14355071) · [Canva](https://www.canva.com/help/ai-charts/) · [Gamma](https://gamma.app/products/presentations) · [Apple](https://support.apple.com/en-sa/guide/numbers-ipad/tan727160fa/ipados)

A PowerPoint cover requires an open artwork and its matching source asset in the document or assistant project. The browser checks the source, recipe, project, artwork version and session again after capture and before downloading. All formats accept up to 100,000 UTF-16 code units of body text. Word accepts 6,000 text lines including table cells. Excel accepts 64 sheets, 40,000 cells, 64 charts and 20,000 chart points per file. Excel and SVG limit repeated chart label text to 1,000,000 UTF-16 code units. PowerPoint accepts 180 slides, table cells of up to 100 Unicode code points, and a total of 1,000,000 UTF-16 code units across repeated slide headings. Exceeding a limit shows an export error.

For image jobs, `expectedUnits` binds the displayed total to the submitted request. An updated quote returns HTTP 409 `IMAGE_QUOTE_CHANGED` before reserving credits.

The OpenAI specialist operations `speak`, `audio-chat`, `web-search`, `embed` and `translate-audio` use the same admission and lifecycle. Each takes its own `options` object. `audio-chat` optionally takes `audioBase64`. `translate-audio` requires `audioBase64` and a target language. Completed results may include text, citations, a vector or an audio download at `GET /v1/ai-jobs/:id/audio`. The download requires verified current project membership. [OpenAI parameter catalog](../../docs/OPENAI-MODELS.md)

`Job={id,projectId,operation,modelId,state,canCancel,inputHash,output,errorCode,reservedUnits,createdAt,updatedAt,prompt?,artworkId?,request,parentJobId,threadId,contextSummary?}`. Authorized project members receive the safe request snapshot; it never includes raw audio, provider credentials or prepared private transport objects. `canCancel` is calculated from current membership, job ownership and queued state; it is a UI affordance, not authorization or proof that no dispatch evidence exists. When continuing an image job with `parentJobId`, the request must explicitly select at least one actual output asset of that successful same-project parent as a reference. A new image task does not require a parent. Edit-plan parents must belong to the same artwork. Thread IDs are server-derived, depth limited to50; no implicit entire-conversation memory is claimed. States remain `queued,running,completed,failed,unknown,cancelled`. All published images and non-empty generated text are moderated before publication. An empty ASR result returns `noSpeech:true` without an empty-string moderation call. Each image batch publishes in one transaction. A partial/malformed/unsafe batch remains unknown with its full hold and any genuine vendor receipt; it is never automatically retried. Audio is removed after processing.

New v2/v3/v4 `edit-plan` requests use a server-derived protocol version; the client cannot select arbitrary tools or a protocol version. The frozen prompt includes only supported global numeric controls, not image pixels or region names/masks. Supplier JSON accepts the13 basic `adjustments` keys plus a `parameters` array of exact52 `V2_TOOLS` paths, with finite/range checks, no duplicates, integer pixel/seed values and one final joint validation of the entire recipe. It cannot add/delete regions, replace masks or write arbitrary JSON paths. `parameterChanges` reports only actual differences with original values for explicit user review; unchanged v2/v3/v4 content is preserved. Input moderation covers the exact transmitted prompt; v2 output moderation covers the complete newly generated summary and validated numeric differences, without resending untouched existing mask data. v1 and pre-existing frozen tasks without `proposalVersion` retain the original13-field protocol and digest. The v2 output-token cap is2800 rather than the old1200; the configured per-request service-point quote remains frozen, and operators must budget its actual model cost. No face recognition or visual analysis is implied.

`imageOptions` uses camelCase and rejects unknown fields. The runtime `parameterCapabilities` describes quality, background, format, compression, count, complexity, references, size, input fidelity, moderation, stream, partial images, SVG and GIF. References use current project permissions and byte hashes. Guides require a transparent PNG matching the first reference and allow a mask or markup. The provider receives the requested format. The editable asset uses canonical PNG. Optional fields include `size:'auto'`, `stream`, `partialImages` (0–3), `svg:{model?,reasoning?:{effort?}}`, `frameCount` (2–16) and `frameDurationMs` (20–655350). See [OpenAI capability matrix](../../packages/multimodal/OPENAI.md) for dependencies and limits.

- `GET /v1/ai-jobs/:id/image-preview` returns the latest audited temporary PNG and `X-Preview-Index` while the job runs. The submitting, currently verified project member can read it. The endpoint returns 404 for an absent, expired or unauthorized preview. It expires within five minutes and is removed at the terminal state.
- `GET /v1/ai-jobs/:id/image-artifacts/:index` serves an authorized completed output's validated SVG attachment or original GIF. The zero-based index is returned in the job's output order. The requesting user needs current verified project membership. SVG is served as an attachment with a sandboxed content policy. Both routes set `private, no-store`.
- Streaming jobs reserve the requested maximum, then settle the final image and received partial-image events in the publication transaction. Unused points return to their original lots. Completed image output includes `chargedUnits` when it reserved partial images. The usage response reports both movements.

### Queued cancellation and disabled-provider recovery

`POST /v1/ai-jobs/:id/cancel` accepts `{reason?:string}` (at most 500 trimmed characters; unknown fields rejected). It remains available when model execution is disabled. The caller needs current project edit permission and must be the original job actor or the space owner/admin. Platform operations permission alone never grants access. The API holds the job row and current membership locks while validating the transition.

Only a `queued` job with a normal held reservation and no existing dispatch journal, prior lease or provider receipt can become `cancelled`. The same transaction releases its original quota allocations, erases any queued raw audio, emits `ai.cancelled` and audits the cancellation. HTTP 200 returns `{job,replayed,quotaReleased:true}` using the same Job DTO. Retrying a completed cancellation is idempotent and creates no second release/audit/event; current ACL is still required. No separate cancellation key is needed because the job ID identifies the single terminal transition. Quota returned to an expired lot remains expired; this is not a cash refund or a new quota grant.

`running`, `unknown` and other terminal states return HTTP 409 `JOB_NOT_QUEUED`, with no release or retry. A restored queued record with dispatch/lease/receipt/abnormal-hold evidence (including unreadable journal evidence) is committed as `unknown`, retaining its hold and receipt, then returns HTTP 409 `CANCELLATION_REQUIRES_RECONCILIATION`. Clients refresh the job after this response and must not automatically retry generation. Operator reconciliation continues through the existing evidence-required `/v1/ops/ai-jobs/:id/resolve` endpoint.

The worker performs one shared stale-lease recovery pass before consulting enabled operations. Even when every provider is disabled, stale `running` jobs from every operation become `unknown`, preserve receipts/reservations and erase raw audio. Recovery never queues or resends them. Restored queued dispatch evidence is also checked before model/permission rejection is allowed to release a hold. Journal/database inconsistency blocks further dispatch; conservative stale recovery still occurs first. Keep the worker process running for maintenance even when no AI model is enabled.

The local dispatch journal and database invariants protect the documented single-machine pilot path. They are not a claim that a geographically independent production financial recovery system, cash payments or service qualifications are complete. Production accounts, region access, billable requests and deployment recovery require separate acceptance testing.

`doctor` derives its required schema version from the exact ordered migration registry used by `migrate`, through `LATEST_SCHEMA_VERSION` / `getSchemaReadiness`. It rejects old, missing-intermediate and newer-than-this-code migration ledgers instead of accepting any version above 2. A successful version check describes recorded migration readiness, not a complete forensic verification of all physical database objects.

### Runtime and persistence constraints

`DATABASE_URL`, a random `SESSION_SECRET` of at least 32 characters, exact comma-separated `APP_ORIGIN`, `STORAGE_DIR`, `PORT` and `HOST` configure the API. `DB_POOL_MAX` bounds connections. `TRUST_PROXY_HOPS` is `0` by default or exactly `1` behind a private single reverse proxy; never expose that trusted-proxy backend port to users. HTTPS origins imply secure cookies. Run migration/bootstrap using the documented commands; the bootstrap CLI requires explicit operator phone/password/name and has no default credentials. Standard photo import defaults to 64,000,000 pixels and 50 MiB. Operators can choose lower limits through `MAX_IMAGE_PIXELS` and `MAX_UPLOAD_BYTES`. Sides are bounded at 16,384; normalized PNG output has a streaming 256 MiB cap.

Sessions and OTPs are stored only as hashes/HMACs, passwords as salted scrypt hashes. Rate buckets are durable SQL rows. Uploads are bounded both while streaming and during decode. All storage instances in one process share a single admission slot, and sharp's per-image thread concurrency is 1; this is not a global multi-process or multi-host admission limit. Deletion tombstones block API access immediately; physical blob reclamation and retention scheduling are not automated, and completed copies can still reference the same immutable storage key. Do not remove shared files without a reference-aware maintenance procedure.

Platform operators can administer users/catalog/policies and audited quota corrections,
but have no automatic permission to read private projects/files/comments/revisions.
Real SMS, model generation, payment, public-service approvals and disaster recovery are
separate capability gates. No credentials are seeded in the repository.

## V4 collaboration, resources, usage and retained media

The implemented V4 routes and lifecycle rules are documented in [API_V4.md](API_V4.md).
They extend this API without removing existing save, sharing, entitlements or quota
adjustment endpoints. Active collaboration leases also guard those existing writes.
Storage responses include `reservedMediaBytes`; retained originals and explicit
authorized copies add logical bytes. Matching proxy hashes never grant original access.

### Document typography and editable project worksheets

Schema 31 adds a nullable `formatting` JSONB field on both `documents` and `document_versions`. The project's ordinary create and update endpoints accept the same optional field. Existing plain documents and clients continue to use the `body` string. Format-only changes use the same edit permission, transaction, expected version, event and immutable version record as text edits. A new request may pass `formatting: null` to clear all styling. The shared [format schema](../../packages/contracts/src/document-format.ts) rejects unknown fields, overlapping spans, invalid fonts and point sizes. An offset outside its own line or inside a surrogate pair returns HTTP 400. The server checks edit permission and expected version before applying a change. Copies include the source document's current formatting in their own first version.

`formatting.layout.watermark` optionally stores the text, direction and opacity for the document's page watermark. It follows the same version and restore rules as typography. A paragraph may carry a durable heading anchor. New local links use that anchor and legacy text-heading links remain readable. A `doc:` link only navigates within the reader's authorized project and never grants access through a public share. These are optional version-1 JSON fields and require no database migration.

A format has `version: 1` and up to 2,048 ordered formatted paragraphs. Each paragraph stores a zero-based line index, optional `align` and `after` (points), and ordered `runs` with exclusive UTF-16 end offsets, optional bold, italic, underline, font and point size. The bounds are 2,048 runs per paragraph and 4,096 per document. Formatting uses whitelisted values. The body carries all text, tabs and blank lines and remains the versioned AI input. An existing plain-text client or an accepted AI replacement can send a changed body without styling. The server retains formatting on identical leading and trailing paragraphs and removes uncertain ranges from replaced paragraphs. A title-only change keeps all formatting.

A saved, imported `sheet-tsv` region opens as a cell grid in the existing document editor. Editing a cell revises the project document. The grid keeps the original workbook filename, SHA-256 and source range alongside the edited snapshot. Original formula caches represent ordinary imported values. The same values drive the chart preview, the version selected for AI, and native Excel/chart exports. The source view allows editing or copying the underlying text. External workbooks remain local. Opening, changing cells or viewing the preview sends no model requests.

### Current sessions and outstanding team invitations

`GET /v1/auth/sessions` returns the current session's creation and expiry timestamps and the number of other valid sessions. `POST /v1/auth/logout-others` accepts `{expectedUserId}` and returns `{revoked}`. It verifies the current identity and retains the presenting session. The account security page exposes both operations. No endpoint returns a session secret or hash.

`GET /v1/spaces/:id/invitations?cursor=<invitation-id>` lists up to 20 currently usable invitations and returns `nextCursor`. Owners see all grantable roles. Administrators see the roles they can manage. Invitation codes are available only when issued. Repeating a revocation is safe. A former member who previously redeemed a code needs a new invitation to join again. A no-op role update preserves invitations.

A business rejection after a correct OTP rolls back the business write and the OTP consumption in the same transaction. When the server returns `details.otpConsumed=false`, the client retains the entered code. Incorrect OTP attempts still count towards the challenge limit.

## 创作社区、即时会话与自由组队

工作台的「消息与协作」使用下列接口。私聊关系、群聊成员、主题社群、招募项目和已有云空间各自授权。会话请求、上传和审批都要求有效会话及允许的来源。

| 入口 | 服务端行为 |
| --- | --- |
| `/v1/social/me`、`people`、`contacts`、`requests` | 发现名片、设置资料范围、申请与回应、备注、仅聊天、关注和双向屏蔽。跨向好友申请归并到同一关系。 |
| `/v1/social/rooms`、`rooms/:id/respond`、`manage`、`links` | 创建私聊和独立群，分别邀请、接受、拒绝、转让群主及撤销短期链接。每次接受邀请时记录可读消息起点。 |
| `rooms/:id/messages`、`personal` | 以房间序号翻页，支持文字、附件名、回复串、`sender` 和 `media` 类型。`day` 或 `month` 配合 IANA `timeZone` 按当地日历检索，省略时使用 UTC。`around` 返回指定可见消息前后的记录，不能与其他过滤条件并用，返回时重新检查入群、清空、屏蔽和撤回边界。发送使用客户端 UUID。修订、草稿有版本前置条件。个人清空与作者撤回分别生效。 |
| `/v1/social/uploads`、`rooms/:id/messages/:message/file`、`posts/:id/media/:file` | 所有者分片续传，完成后检查文件内容，图片重编码并清除元数据。下载时重新检查会话、历史边界、屏蔽、撤回或发布受众。单文件上限 12 MiB。 |
| `PUT /v1/projects/:id/discussion`、`rooms/:id/transfers` | 打开项目成员讨论区。转存笔记、任务或 AI 输入文档需要预览接收人，按消息作者确认，提交时复核内容版本和接收范围。准备 AI 文档后，模型调用继续走原有的模型和预算确认入口。 |
| `/v1/social/publication-source`、`posts`、`circles` | 从指定原件版本准备展示图或正文，图片封面采用已有修订渲染器。朋友圈实时检查好友、排除名单、仅聊天和历史期限。作品、回复、收藏和附件的直接访问均检查当前受众。 |
| `/v1/social/crews`、`applications`、`grants`、`files` | 岗位申请、邀请与本人接受分开。最后一个席位在事务内分配。队长为当前队员单独授权具体文档的读、评或编辑。编辑写入原文档的版本历史。退队、解除授权和队长交接会收回对应访问。 |
| `/v1/social/reports`、`/v1/ops/community-cases` | 举报人选择是否随案提交单条内容摘录。运营只能看到案件证据。复核负责人必须不同于初次处理人。 |

名片、会话创建及后续私信都按当前关系验权。非好友可以在对方允许时提交一条消息请求。同团队的双方也可分别开启团队私聊，任一方关闭即阻止该例外继续发信。会话的通话成员接口只返回仍在会话内且与当前用户共享团队的成员。

项目文件引用保留文件 ID 与版本，对当前读者逐次验权。展示帖的正文和已确认的图片独立保存。通话入口只预选同一团队内本次指定的人，逐人应答及邀请 AI 继续使用团队通话接口。
