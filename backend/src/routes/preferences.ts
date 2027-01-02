import { Router } from 'express';
import { and, count, eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { savedCommands, userPreferences, users } from '../db/schema/index.ts';
import { requireAuth, requireInteractiveSession } from '../middleware/auth.ts';
import { normalizeConsoleSettings } from '../utils/consoleSettings.ts';
import { httpError, sendError } from '../utils/httpError.ts';
import { MAX_SAVED_COMMANDS, savedCommand } from '../utils/savedCommands.ts';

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

// ─── Saved commands ──────────────────────────────────────────────────────────
// Not for API tokens: a token cannot open a console, and must not leave a command
// behind for its owner to run in one either.
router.use('/commands', requireInteractiveSession);

const columns = { id: savedCommands.id, name: savedCommands.name, command: savedCommands.command, run: savedCommands.run };
const mine = (req) => and(eq(savedCommands.id, Number.parseInt(req.params.id, 10) || 0), eq(savedCommands.user_id, req.session.userId));
const commandError = (res, err) => sendError(res, isUniqueViolation(err) ? httpError(409, 'You already have a command with that name') : err);
const unknown = (res) => res.status(404).json({ error: 'That command is gone. Close the list and open it again.' });

router.get('/commands', async (req, res) => {
  res.json(await db.select(columns).from(savedCommands).where(eq(savedCommands.user_id, req.session.userId)).orderBy(savedCommands.name));
});

router.post('/commands', async (req, res) => {
  const user_id = req.session.userId;
  try {
    const values = savedCommand(req.body);
    const saved = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user_id)).for('update');
      const [{ total }] = await tx.select({ total: count() }).from(savedCommands).where(eq(savedCommands.user_id, user_id));
      if (total >= MAX_SAVED_COMMANDS) throw httpError(400, `You can save up to ${MAX_SAVED_COMMANDS} commands. Delete one first.`);
      const [row] = await tx.insert(savedCommands).values({ user_id, ...values }).returning(columns);
      return row;
    });
    res.status(201).json(saved);
  } catch (err) { commandError(res, err); }
});

router.put('/commands/:id', async (req, res) => {
  try {
    const [saved] = await db.update(savedCommands).set(savedCommand(req.body)).where(mine(req)).returning(columns);
    if (!saved) return unknown(res);
    res.json(saved);
  } catch (err) { commandError(res, err); }
});

router.delete('/commands/:id', async (req, res) => {
  const { rowCount } = await db.delete(savedCommands).where(mine(req));
  if (!rowCount) return unknown(res);
  res.json({ ok: true });
});

export default router;
