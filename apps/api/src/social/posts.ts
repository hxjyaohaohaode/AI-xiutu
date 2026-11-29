import { audiencePresentation, readPresentation, readOfficeBlock } from '@ai-xiutu/contracts';
import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hash, id, requireUser, title } from '../core.js';
import {
  conflict,
  denied,
  ids,
  invisible,
  param,
  tags,
  version,
  visiblePost,
  write,
} from './access.js';
import { ownMedia } from './files.js';
import { referenceView } from './messages.js';

const publication = z.object({
  kind: z.enum(['moment', 'work', 'topic']),
  title: z.string().trim().max(120).default(''),
  body: z.string().trim().max(20000).default(''),
  tags: tags.default([]),
  audience: z.enum(['self', 'public', 'friends', 'selected', 'circle']),
  included: ids.default([]),
  excluded: ids.default([]),
  circle: id.nullable().default(null),
  media: z.array(id).max(9).default([]),
  comments: z.enum(['readers', 'friends', 'closed']).default('readers'),
  state: z.enum(['draft', 'published']).default('published'),
  source: z
    .object({
      kind: z.enum(['document', 'artwork']),
      id,
      version,
      anchor: z.string().max(160).optional(),
    })
    .nullable()
    .default(null),
});
async function validate(tx: Queryable, actor: string, b: z.infer<typeof publication>) {
  if (!b.title && !b.body && !b.media.length) throw conflict('请填写内容或添加图片');
  if (b.kind === 'moment' && (b.circle || !['friends', 'selected', 'self'].includes(b.audience)))
    throw denied();
  if ((b.kind === 'topic' || b.audience === 'circle') && !b.circle) throw denied();
  if (b.audience === 'selected' && !b.included.length) throw conflict('请选择可见好友');
  if (
    b.circle &&
    !(
      await tx.query(
        "SELECT 1 FROM circle_members WHERE circle_id=$1 AND user_id=$2 AND state='active' AND NOT muted FOR SHARE",
        [b.circle, actor],
      )
    ).rowCount
  )
    throw denied();
  for (const target of new Set([...b.included, ...b.excluded]))
    if (!(await tx.query('SELECT 1 WHERE social_friends($1,$2)', [actor, target])).rowCount)
      throw denied();
  await ownMedia(tx, actor, b.media, true);
  if (b.source && !(await referenceView(tx, actor, b.source)).available) throw invisible();
}
const summary = `p.id,p.kind,p.title,p.body,p.tags,p.audience,p.circle_id,p.media,p.author,u.display_name,p.comments,p.state,p.version,p.pinned,p.featured,p.feature_reason,p.published_at,
  (SELECT count(*)::int FROM community_reactions r WHERE r.post_id=p.id AND r.kind='like' AND NOT social_blocked($1,r.actor)
   AND (p.kind<>'moment' OR p.author=$1 OR r.actor=$1 OR r.actor=p.author OR social_friends($1,r.actor))) AS likes,
  EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.kind='like' AND r.actor=$1) AS liked,
  EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.kind='bookmark' AND r.actor=$1) AS bookmarked,
  EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.kind='subscribe' AND r.actor=$1) AS subscribed`;
export function registerPosts(app: FastifyInstance, db: Database) {
  app.get('/v1/social/publication-source', async (req) => {
    const actor = requireUser(req).id,
      b = z
        .object({
          kind: z.enum(['artwork', 'document']),
          id,
          version: z.coerce.number().int().positive(),
        })
        .parse(req.query);
    const ref = await referenceView(db, actor, b);
    if (!ref.available) throw invisible();
    if (b.kind === 'artwork') {
      const v = (
        await db.query('SELECT id FROM revisions WHERE artwork_id=$1 AND version=$2', [
          b.id,
          b.version,
        ])
      ).rows[0];
      if (!v) throw invisible();
      return {
        kind: b.kind,
        title: ref.title,
        version: b.version,
        render: '/v1/artworks/' + b.id + '/revisions/' + v.id + '/render',
      };
    }
    const v = (
      await db.query(
        'SELECT title,body FROM document_versions WHERE document_id=$1 AND version=$2',
        [b.id, b.version],
      )
    ).rows[0];
    if (!v) throw invisible();
    const deck = readPresentation(v.body);
    const excerpt = deck
      ? audiencePresentation(deck)
          .slides.map((s) =>
            [s.name, ...s.elements.flatMap((e) => (e.kind === 'text' ? [e.text] : []))].join('\n'),
          )
          .join('\n\n')
      : v.body
          .split(/\r?\n/)
          .filter(
            (line: string) =>
              !readOfficeBlock(line) && !/^> (?:Formulas|Sheet view|SHA-256) /.test(line),
          )
          .join('\n');
    return { kind: b.kind, title: v.title, version: b.version, excerpt: excerpt.slice(0, 2000) };
  });
  app.get('/v1/social/posts', async (req) => {
    const q = z
      .object({
        feed: z
          .enum([
            'latest',
            'following',
            'moments',
            'mine',
            'saved',
            'circle',
            'profile',
            'subscribed',
          ])
          .default('latest'),
        circle: id.optional(),
        author: id.optional(),
        tag: z.string().max(40).optional(),
        q: z.string().max(100).optional(),
        before: z.iso.datetime({ offset: true }).optional(),
        beforeId: id.optional(),
        limit: z.coerce.number().int().min(1).max(60).default(30),
      })
      .parse(req.query);
    const actor = req.currentUser?.id ?? null;
    if (!['latest', 'circle', 'profile'].includes(q.feed)) requireUser(req);
    if (q.feed === 'profile' && !q.author) throw invisible();
    if (q.feed === 'circle' && !q.circle) throw invisible();
    const { rows } = await db.query(
      `SELECT ${summary} FROM community_posts p JOIN users u ON u.id=p.author WHERE community_visible(p,$1)
      AND CASE $2::text WHEN 'mine' THEN p.author=$1 WHEN 'moments' THEN p.kind='moment' AND p.state='published'
      WHEN 'saved' THEN p.state='published' AND EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.actor=$1 AND r.kind='bookmark')
      WHEN 'subscribed' THEN p.state='published' AND EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.actor=$1 AND r.kind='subscribe')
      WHEN 'circle' THEN p.circle_id=$3 AND p.state='published'
      WHEN 'profile' THEN p.author=$4 AND p.state='published' AND (p.kind='moment' OR EXISTS(SELECT 1 FROM creator_profiles c JOIN profile_works w ON w.actor=c.user_id WHERE w.post_id=p.id AND c.user_id=p.author AND
        (c.work_scope='public' OR p.author=$1 OR (c.work_scope='friends' AND social_friends($1,p.author)))))
      WHEN 'following' THEN p.kind<>'moment' AND p.state='published' AND p.audience='public' AND EXISTS(SELECT 1 FROM creator_follows f WHERE f.actor=$1 AND f.target=p.author)
      ELSE p.kind<>'moment' AND p.state='published' AND p.audience='public' END
      AND ($5::text IS NULL OR $5=ANY(p.tags)) AND ($6::text IS NULL OR strpos(lower(p.title||' '||p.body),lower($6))>0)
      AND ($7::timestamptz IS NULL OR (coalesce(p.published_at,p.created_at),p.id)<($7,coalesce($9::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff')))
      AND ($2 NOT IN ('latest','following') OR NOT EXISTS(SELECT 1 FROM discovery_hidden h WHERE h.actor=$1 AND ((h.kind='post' AND h.value=p.id::text)
        OR (h.kind='author' AND h.value=p.author::text) OR (h.kind='tag' AND h.value=ANY(p.tags)))))
      ORDER BY coalesce(p.published_at,p.created_at) DESC,p.id DESC LIMIT $8`,
      [
        actor,
        q.feed,
        q.circle ?? null,
        q.author ?? null,
        q.tag ?? null,
        q.q || null,
        q.before ?? null,
        q.limit,
        q.beforeId ?? null,
      ],
    );
    return { items: rows };
  });
  app.get('/v1/social/posts/:id', async (req) => {
    const actor = req.currentUser?.id ?? null,
      key = param(req),
      p = await visiblePost(db, key, actor);
    const row = (
      await db.query(
        `SELECT ${summary} FROM community_posts p JOIN users u ON u.id=p.author WHERE p.id=$2 AND community_visible(p,$1)`,
        [actor, key],
      )
    ).rows[0];
    if (!row) throw invisible();
    const replies = (
      await db.query(
        `SELECT c.id,c.parent,c.author,u.display_name,CASE WHEN c.deleted OR c.moderated THEN '' ELSE c.body END body,c.deleted OR c.moderated hidden,c.created_at
      FROM community_comments c JOIN users u ON u.id=c.author AND u.status='active' WHERE c.post_id=$2 AND NOT social_blocked(c.author,$1)
      AND ($3<>'moment' OR $1=$4::uuid OR c.author=$4 OR c.author=$1 OR social_friends(c.author,$1))
      ORDER BY c.created_at,c.id LIMIT 300`,
        [actor, key, p.kind, p.author],
      )
    ).rows;
    const visible = new Set(replies.map((x) => x.id));
    return {
      ...row,
      replies: replies.map((x) => ({ ...x, parent: visible.has(x.parent) ? x.parent : null })),
      source: p.source && actor ? await referenceView(db, actor, p.source) : null,
      ...(actor === p.author ? { included: p.included, excluded: p.excluded } : {}),
    };
  });
  app.post('/v1/social/posts', (req) =>
    write(db, req, async (tx, actor) => {
      const b = publication.extend({ key: id }).parse(req.body),
        signature = hash(JSON.stringify(b));
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'publication:' + actor + b.key,
      ]);
      const prior = (
        await tx.query(
          'SELECT id,version,request_hash FROM community_posts WHERE author=$1 AND request_key=$2',
          [actor, b.key],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== signature) throw conflict('发布编号已用于其他内容');
        return { id: prior.id, version: prior.version };
      }
      await validate(tx, actor, b);
      return (
        await tx.query(
          `INSERT INTO community_posts(author,kind,title,body,tags,audience,included,excluded,circle_id,media,source,comments,state,request_key,request_hash,published_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,CASE WHEN $13='published' THEN now() END) RETURNING id,version`,
          [
            actor,
            b.kind,
            b.title,
            b.body,
            b.tags,
            b.audience,
            b.included,
            b.excluded,
            b.circle,
            b.media,
            b.source,
            b.comments,
            b.state,
            b.key,
            signature,
          ],
        )
      ).rows[0];
    }),
  );
  app.put('/v1/social/posts/:id', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        b = publication.extend({ expectedVersion: version }).parse(req.body),
        p = await visiblePost(tx, key, actor, true);
      if (p.author !== actor) throw denied();
      if (p.version !== b.expectedVersion || p.state === 'withdrawn' || p.kind !== b.kind)
        throw conflict('发布内容或状态已改变');
      await validate(tx, actor, b);
      return (
        await tx.query(
          `UPDATE community_posts SET title=$2,body=$3,tags=$4,audience=$5,included=$6,excluded=$7,circle_id=$8,media=$9,source=$10,
      comments=$11,state=$12,published_at=CASE WHEN $12='published' THEN coalesce(published_at,now()) ELSE NULL END,updated_at=now(),version=version+1
      WHERE id=$1 RETURNING id,version`,
          [
            key,
            b.title,
            b.body,
            b.tags,
            b.audience,
            b.included,
            b.excluded,
            b.circle,
            b.media,
            b.source,
            b.comments,
            b.state,
          ],
        )
      ).rows[0];
    }),
  );
  app.delete('/v1/social/posts/:id', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        p = await visiblePost(tx, key, actor, true);
      if (p.author !== actor) throw denied();
      if (p.version !== z.object({ expectedVersion: version }).parse(req.body).expectedVersion)
        throw conflict('发布内容已更新');
      await tx.query(
        "UPDATE community_posts SET state='withdrawn',version=version+1,updated_at=now() WHERE id=$1",
        [key],
      );
      return { ok: true };
    }),
  );
  app.put('/v1/social/posts/:id/reactions', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        p = await visiblePost(tx, key, actor, true),
        b = z
          .object({ kind: z.enum(['like', 'bookmark', 'subscribe']), enabled: z.boolean() })
          .parse(req.body);
      if (p.state !== 'published' || p.moderated) throw invisible();
      if (b.enabled)
        await tx.query('INSERT INTO community_reactions VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
          key,
          actor,
          b.kind,
        ]);
      else
        await tx.query(
          'DELETE FROM community_reactions WHERE post_id=$1 AND actor=$2 AND kind=$3',
          [key, actor, b.kind],
        );
      return { ok: true };
    }),
  );
  app.post('/v1/social/posts/:id/comments', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        p = await visiblePost(tx, key, actor, true),
        b = z
          .object({ body: z.string().trim().min(1).max(2400), parent: id.optional(), key: id })
          .parse(req.body);
      if (
        p.state !== 'published' ||
        p.moderated ||
        p.comments === 'closed' ||
        (p.comments === 'friends' &&
          p.author !== actor &&
          !(await tx.query('SELECT 1 WHERE social_friends($1,$2)', [actor, p.author])).rowCount)
      )
        throw denied();
      if (
        p.circle_id &&
        !(
          await tx.query(
            "SELECT 1 FROM circle_members WHERE circle_id=$1 AND user_id=$2 AND state='active' AND NOT muted",
            [p.circle_id, actor],
          )
        ).rowCount
      )
        throw denied();
      if (
        b.parent &&
        !(
          await tx.query(
            `SELECT 1 FROM community_comments WHERE id=$1 AND post_id=$2 AND NOT deleted AND NOT moderated AND NOT social_blocked(author,$3)
      AND ($4<>'moment' OR author=$5 OR author=$3 OR social_friends(author,$3))`,
            [b.parent, key, actor, p.kind, p.author],
          )
        ).rowCount
      )
        throw invisible();
      const result = (
        await tx.query(
          `INSERT INTO community_comments(post_id,author,body,parent,client_key) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(post_id,author,client_key) DO UPDATE SET client_key=excluded.client_key WHERE community_comments.body=excluded.body AND community_comments.parent IS NOT DISTINCT FROM excluded.parent RETURNING id`,
          [key, actor, b.body, b.parent ?? null, b.key],
        )
      ).rows[0];
      if (!result) throw conflict('回复编号已使用');
      return result;
    }),
  );
  app.delete('/v1/social/posts/:id/comments/:comment', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req);
      await visiblePost(tx, key, actor, true);
      if (
        !(
          await tx.query(
            "UPDATE community_comments SET body='',deleted=true WHERE id=$1 AND post_id=$2 AND author=$3",
            [param(req, 'comment'), key, actor],
          )
        ).rowCount
      )
        throw invisible();
      return { ok: true };
    }),
  );
  app.get('/v1/social/me/featured', async (req) => {
    const actor = requireUser(req).id;
    return {
      posts: (
        await db.query(
          "SELECT w.post_id FROM profile_works w JOIN community_posts p ON p.id=w.post_id AND p.state='published' WHERE w.actor=$1 ORDER BY w.position",
          [actor],
        )
      ).rows.map((x) => x.post_id),
    };
  });
  app.put('/v1/social/me/featured', (req) =>
    write(db, req, async (tx, actor) => {
      const body = z.object({ posts: ids, expectedVersion: version }).parse(req.body),
        keys = body.posts;
      if (
        !(
          await tx.query(
            'UPDATE creator_profiles SET version=version+1 WHERE user_id=$1 AND version=$2',
            [actor, body.expectedVersion],
          )
        ).rowCount
      )
        throw conflict('个人主页版本已更新');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['portfolio:' + actor]);
      if (
        keys.length !==
        (
          await tx.query(
            "SELECT id FROM community_posts WHERE id=ANY($1) AND author=$2 AND kind='work' AND state='published'",
            [keys, actor],
          )
        ).rowCount
      )
        throw invisible();
      await tx.query('DELETE FROM profile_works WHERE actor=$1', [actor]);
      await tx.query(
        'INSERT INTO profile_works(actor,post_id,position) SELECT $1,k,n FROM unnest($2::uuid[]) WITH ORDINALITY t(k,n)',
        [actor, keys],
      );
      return { ok: true };
    }),
  );
  app.put('/v1/social/me/discovery', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .object({ kind: z.enum(['post', 'author', 'tag']), value: title, hide: z.boolean() })
        .parse(req.body);
      if (b.hide)
        await tx.query('INSERT INTO discovery_hidden VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
          actor,
          b.kind,
          b.value,
        ]);
      else
        await tx.query('DELETE FROM discovery_hidden WHERE actor=$1 AND kind=$2 AND value=$3', [
          actor,
          b.kind,
          b.value,
        ]);
      return { ok: true };
    }),
  );
}
