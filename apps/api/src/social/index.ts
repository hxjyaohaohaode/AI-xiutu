import type { Database } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { registerContacts } from './contacts.js';
import { registerRooms } from './rooms.js';
import { registerMessages } from './messages.js';
import { registerSocialFiles } from './files.js';
import { registerPosts } from './posts.js';
import { registerCircles } from './circles.js';
import { registerCrews } from './crew.js';
import { registerCrewFiles } from './crew-files.js';
import { registerTransfers } from './transfers.js';
import { registerReports } from './reports.js';
export function registerCommunity(app: FastifyInstance, db: Database) {
  registerContacts(app, db);
  registerRooms(app, db);
  registerMessages(app, db);
  registerSocialFiles(app, db);
  registerPosts(app, db);
  registerCircles(app, db);
  registerCrews(app, db);
  registerCrewFiles(app, db);
  registerTransfers(app, db);
  registerReports(app, db);
}
