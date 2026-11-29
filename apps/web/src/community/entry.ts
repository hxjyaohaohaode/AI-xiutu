import type { Source } from './model';
export type SocialEntry = {
  post?: string;
  invite?: string;
  person?: string;
  room?: string;
  publish?: Source;
};
export function socialEntry(hash: string): SocialEntry | null {
  if (!hash.startsWith('#/studio?')) return null;
  const q = new URLSearchParams(hash.slice('#/studio?'.length)),
    post = q.get('post'),
    invite = q.get('groupInvite'),
    person = q.get('person');
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  return post && uuid.test(post)
    ? { post }
    : invite && /^[A-Za-z0-9_-]{43}$/.test(invite)
      ? { invite }
      : person && uuid.test(person)
        ? { person }
        : q.get('community') === '1'
          ? {}
          : null;
}
