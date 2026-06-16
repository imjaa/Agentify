import { Router } from 'express';
import { authenticateService, requireScope } from '../middlewares/serviceAuth';
import { triggerCall } from '../controllers/externalCallsController';

const router = Router();

router.post(
  '/',
  authenticateService,
  requireScope('calls:write'),
  triggerCall
);

export default router;
