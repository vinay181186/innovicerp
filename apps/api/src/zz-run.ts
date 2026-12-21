import { db } from './db/client';
import { recordProCloseNotices as r } from './modules/production-orders/close-notices';
if (!/localhost:15432/.test(process.env.DATABASE_URL_POOLED ?? '')) throw new Error('not TEST');
const c = 'f77042c6-99db-496b-9d6f-a2f7f72195d4';
console.log('  check x2:', JSON.stringify(await Promise.all([r(db, c), r(db, c)])));
process.exit(0);
