import { Router } from 'express';
import { authenticate } from '../middlewares/auth';
import { requireSuperAdmin } from '../middlewares/adminAuth';
import * as demoCallController from '../controllers/demoCallController';

const router = Router();

router.use(authenticate);
router.use(requireSuperAdmin);

router.post('/', demoCallController.initiateDemoCall);

export default router;
