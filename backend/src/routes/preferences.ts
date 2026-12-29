import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { userPreferences } from '../db/schema/index.ts';
import { requireAuth } from '../middleware/auth.ts';
import { normalizeConsoleSettings } from '../utils/consoleSettings.ts';

// Personal settings of the signed-in user. Only ever their own row.
const router = Router();
router.use(requireAuth);

export async function getConsoleSettings(userId: number) {
  const [row] = await db.select({ console: userPreferences.console }).from(userPreferences)
    .where(eq(userPreferences.user_id, userId)).limit(1);
  return normalizeConsoleSettings(row?.console);
}

router.get('/console', async (req, res) => {
  res.json(await getConsoleSettings(req.session.userId));
});

router.put('/console', async (req, res) => {
  const settings = normalizeConsoleSettings(req.body);
  const set = { console: settings, updated_at: new Date() };
  await db.insert(userPreferences).values({ user_id: req.session.userId, ...set })
    .onConflictDoUpdate({ target: userPreferences.user_id, set });
  res.json(settings);
});

export default router;
