import { Router } from 'express';

import { authenticate } from '../middlewares/auth';
import { requireSuperAdmin } from '../middlewares/adminAuth';
import * as adminConfigController from '../controllers/adminConfigController';

const router = Router();

router.use(authenticate);
router.use(requireSuperAdmin);

router.get('/', adminConfigController.getPlatformConfig);
router.patch('/', adminConfigController.updatePlatformConfig);

export default router;
