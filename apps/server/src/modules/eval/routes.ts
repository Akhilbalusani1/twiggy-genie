import { Router } from 'express';
import { evalTokenSchema } from '@twiggy/shared';
import { evalTokenLimit } from '../../middleware/limits';
import { createEvalUser, issueToken } from '../auth/service';

export const evalRoutes = Router();
/** Every call creates a new user with its own profile, cart and orders. */
evalRoutes.post('/token', evalTokenLimit, async (req, res) => {
  const p = evalTokenSchema.parse(req.body);
  const user = await createEvalUser({ city: p.city, area: null, address: '', diet: p.diet, allergens: p.allergens, default_budget: p.budget ?? null });
  res.json({ token: await issueToken(user._id, 'eval') });
});
