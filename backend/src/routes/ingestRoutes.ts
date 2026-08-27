import { Router } from 'express';
import { authenticate } from '../middlewares/auth';
import * as ingestController from '../controllers/ingestController';

const router = Router();

// POST /api/ingest — authenticated proxy for frontend events
router.post('/', authenticate, ingestController.handleIngest);

export default router;
