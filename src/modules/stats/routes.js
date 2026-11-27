import { Router } from 'express';
import { ROLE_NAMES } from '../../db/models/index.js';
import { authenticate } from '../../middlewares/auth.js';
import { authorize } from '../../middlewares/rbac.js';
import { validate } from '../../middlewares/validate.js';
import { exportQuerySchema } from './validators.js';
import * as controller from './controller.js';

export const statsRouter = Router();

statsRouter.get('/', authenticate, authorize(ROLE_NAMES.admin), controller.summary);

statsRouter.get(
  '/export',
  authenticate,
  authorize(ROLE_NAMES.admin),
  validate(exportQuerySchema, 'query'),
  controller.exportData,
);
