import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance, FastifyReply } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { HttpError, id, requireUser } from '../core.js';
import { conflict, invisible, param, visiblePost, write } from './access.js';
import { visibleMessage } from './messages.js';

const maxSize = 12 * 1024 * 1024,
  chunkSize = 192 * 1024;
const unsupported = () => new HttpError(415, 'SOCIAL_FILE_TYPE', '此附件格式或内容暂不支持');
export function sendFile(reply: FastifyReply, file: Record<string, any>) {
  return reply
    .header('Content-Security-Policy', "default-src 'none'; sandbox")
    .header(
      'Content-Disposition',
      (file.mime.startsWith('image/') || file.mime.startsWith('audio/') ? 'inline' : 'attachment') +
        "; filename*=UTF-8''" +
        encodeURIComponent(file.name),
    )
    .type(file.mime)
    .send(file.bytes);
}
async function sanitize(bytes: Buffer, name: string) {
  const ext = name.split('.').pop()?.toLowerCase();
  if (['png', 'jpeg', 'jpg', 'webp'].includes(ext ?? '')) {
    try {
      const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' }),
        metadata = await image.metadata();
      if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '')) throw unsupported();
      const result = await image.rotate().webp({ quality: 90 }).toBuffer();
      return { bytes: result, mime: 'image/webp', name: name.replace(/\.[^.]+$/, '.webp') };
    } catch {
      throw unsupported();
    }
  }
  if (ext === 'txt' && !bytes.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw unsupported();
    }
    return { bytes, mime: 'text/plain', name };
  }
  if (
    ext === 'pdf' &&
    bytes.subarray(0, 5).toString() === '%PDF-' &&
    bytes.subarray(-1024).includes(Buffer.from('%%EOF')) &&
    !/\/(?:JavaScript|JS|Launch|OpenAction|EmbeddedFile)\b/i.test(bytes.toString('latin1'))
  )
    return { bytes, mime: 'application/pdf', name };
  if (
    ext === 'webm' &&
    bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
    bytes.subarray(0, 4096).includes(Buffer.from('A_OPUS'))
  )
    return { bytes, mime: 'audio/webm', name };
  if (
    ext === 'ogg' &&
    bytes.subarray(0, 4).toString() === 'OggS' &&
    bytes.subarray(0, 1024).includes(Buffer.from('OpusHead'))
  )
    return { bytes, mime: 'audio/ogg', name };
  if (
    ext === 'wav' &&
    bytes.subarray(0, 4).toString() === 'RIFF' &&
    bytes.subarray(8, 12).toString() === 'WAVE'
  )
    return { bytes, mime: 'audio/wav', name };
  throw unsupported();
}
export async function ownMedia(db: Queryable, actor: string, items: string[], pictures = false) {
  if (!items.length) return;
  if (
    (
      await db.query(
        "SELECT id FROM social_uploads WHERE id=ANY($1) AND actor=$2 AND ready AND (NOT $3 OR mime LIKE 'image/%')",
        [items, actor, pictures],
      )
    ).rowCount !== items.length
  )
    throw invisible();
}
export function registerSocialFiles(app: FastifyInstance, db: Database) {
  app.post('/v1/social/uploads', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .object({
          name: z
            .string()
            .trim()
            .min(1)
            .max(120)
            .regex(/^[^\\/\x00-\x1f]+\.(?:jpe?g|png|webp|txt|pdf|webm|ogg|wav)$/i),
          size: z.number().int().min(1).max(maxSize),
        })
        .parse(req.body);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['social-upload:' + actor]);
      await tx.query(
        "DELETE FROM social_uploads WHERE actor=$1 AND NOT ready AND touched_at<now()-interval '1 day'",
        [actor],
      );
      const total = (
        await tx.query(
          'SELECT coalesce(sum(greatest(expected_size,octet_length(bytes))),0)::bigint AS n FROM social_uploads WHERE actor=$1',
          [actor],
        )
      ).rows[0]!;
      if (Number(total.n) + b.size > 256 * 1024 * 1024)
        throw new HttpError(413, 'SOCIAL_FILE_LIMIT', '附件存储已达到上限');
      return (
        await tx.query(
          "INSERT INTO social_uploads(actor,name,kind,expected_size) VALUES($1,$2,'attachment',$3) RETURNING id,received",
          [actor, b.name, b.size],
        )
      ).rows[0];
    }),
  );
  app.get('/v1/social/uploads/:id', async (req) => {
    const row = (
      await db.query('SELECT received,ready,name FROM social_uploads WHERE id=$1 AND actor=$2', [
        param(req),
        requireUser(req).id,
      ])
    ).rows[0];
    if (!row) throw invisible();
    return row;
  });
  app.put('/v1/social/uploads/:id', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        b = z
          .object({
            offset: z.number().int().min(0),
            data: z
              .base64()
              .min(4)
              .max(Math.ceil(chunkSize / 3) * 4),
          })
          .parse(req.body);
      const file = (
        await tx.query('SELECT * FROM social_uploads WHERE id=$1 AND actor=$2 FOR UPDATE', [
          key,
          actor,
        ])
      ).rows[0];
      if (!file) throw invisible();
      const bytes = Buffer.from(b.data, 'base64');
      if (!bytes.length || bytes.length > chunkSize || bytes.length + b.offset > file.expected_size)
        throw conflict('附件分片长度无效');
      if (file.ready) return { received: file.received, ready: true };
      if (file.received !== b.offset) {
        if (
          b.offset + bytes.length <= file.received &&
          file.bytes.subarray(b.offset, b.offset + bytes.length).equals(bytes)
        )
          return { received: file.received, ready: false };
        throw conflict('附件续传位置已改变');
      }
      const joined = Buffer.concat([file.bytes, bytes]),
        ready = joined.length === file.expected_size;
      const output = ready
        ? await sanitize(joined, file.name)
        : { bytes: joined, mime: file.mime, name: file.name };
      await tx.query(
        'UPDATE social_uploads SET bytes=$2,mime=$3,name=$4,received=$5,ready=$6,touched_at=now() WHERE id=$1',
        [key, output.bytes, output.mime, output.name, joined.length, ready],
      );
      return { received: joined.length, ready };
    }),
  );
  app.get('/v1/social/rooms/:id/messages/:message/file', async (req, reply) => {
    const actor = requireUser(req).id,
      message = await visibleMessage(db, param(req), param(req, 'message'), actor);
    if (!message.attachment) throw invisible();
    const file = (
      await db.query('SELECT name,mime,bytes FROM social_uploads WHERE id=$1 AND ready', [
        message.attachment,
      ])
    ).rows[0];
    if (!file) throw invisible();
    return sendFile(reply, file);
  });
  app.get('/v1/social/posts/:id/media/:file', async (req, reply) => {
    const p = await visiblePost(db, param(req), req.currentUser?.id ?? null),
      key = param(req, 'file');
    if (!p.media.includes(key)) throw invisible();
    const file = (
      await db.query('SELECT name,mime,bytes FROM social_uploads WHERE id=$1 AND ready', [key])
    ).rows[0];
    if (!file) throw invisible();
    return sendFile(reply, file);
  });
  app.put('/v1/social/me/avatar', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .object({
          image: id.nullable(),
          expectedVersion: z.number().int().positive(),
          crop: z
            .object({
              left: z.number().min(0).max(1),
              top: z.number().min(0).max(1),
              size: z.number().positive().max(1),
            })
            .optional(),
        })
        .parse(req.body);
      let avatar = b.image;
      if (avatar) {
        await ownMedia(tx, actor, [avatar], true);
        const src = (await tx.query('SELECT bytes FROM social_uploads WHERE id=$1', [avatar]))
          .rows[0]!;
        const input = sharp(src.bytes),
          meta = await input.metadata(),
          w = meta.width!,
          h = meta.height!;
        if (b.crop) {
          const side = Math.max(1, Math.round(Math.min(w, h) * b.crop.size)),
            left = Math.round(w * b.crop.left),
            top = Math.round(h * b.crop.top);
          if (left + side > w || top + side > h) throw conflict('头像裁剪范围超出图片');
          input.extract({ left, top, width: side, height: side });
        }
        const bytes = await input.resize(256, 256, { fit: 'cover' }).webp().toBuffer();
        avatar = (
          await tx.query(
            "INSERT INTO social_uploads(actor,name,kind,expected_size,bytes,received,ready,mime) VALUES($1,'avatar.webp','avatar',$2,$3,$2,true,'image/webp') RETURNING id",
            [actor, bytes.length, bytes],
          )
        ).rows[0]!.id;
      }
      if (
        !(
          await tx.query(
            'UPDATE creator_profiles SET avatar_id=$2,version=version+1 WHERE user_id=$1 AND version=$3',
            [actor, avatar, b.expectedVersion],
          )
        ).rowCount
      )
        throw conflict('个人主页版本已更新');
      return { ok: true };
    }),
  );
  app.get('/v1/social/people/:id/avatar', async (req, reply) => {
    const file = (
      await db.query(
        `SELECT a.bytes,a.name,a.mime FROM creator_profiles p JOIN social_uploads a ON a.id=p.avatar_id JOIN users u ON u.id=p.user_id AND u.status='active'
      WHERE p.user_id=$1 AND NOT social_blocked($1,$2) AND (p.discoverable OR p.user_id=$2 OR social_friends($1,$2))`,
        [param(req), req.currentUser?.id ?? null],
      )
    ).rows[0];
    if (!file) throw invisible();
    return sendFile(reply, file);
  });
}
