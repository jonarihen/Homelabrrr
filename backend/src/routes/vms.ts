import { Router } from 'express';
import { requireAuth } from '../middleware/auth.ts';
import listRouter from './vms/list.ts';
import leaseRouter from './vms/lease.ts';
import powerRouter from './vms/power.ts';
import deleteRouter from './vms/delete.ts';
import metricsRouter from './vms/metrics.ts';
import consoleRouter from './vms/console.ts';
import ipManagementRouter from './vms/ipManagement.ts';
import configRouter from './vms/config.ts';
import hardwareRouter from './vms/hardware.ts';
import guestAgentRouter from './vms/guestAgent.ts';
import exposureRouter from './vms/exposure.ts';
import automationRouter from './vms/automation.ts';
import alarmsRouter from './vms/alarms.ts';
import attentionRouter from './vms/attention.ts';
import backupsRouter from './vms/backups.ts';
import backupScheduleRouter from './vms/backupSchedule.ts';
import snapshotsRouter from './vms/snapshots.ts';
import scheduleRouter from './vms/schedule.ts';
import myVlansRouter from './vms/myVlans.ts';
import { validateVmRouteParams } from './vms/shared.ts';

export { vncSessions } from './vms/console.ts';

const router = Router();
router.use(requireAuth);
// Every VM route below is /:node/:vmid[/...] (the list and /my-vlans are
// single-segment and do not match): validate both identifiers once, here.
router.use('/:node/:vmid', validateVmRouteParams);

router.use(listRouter);
router.use(leaseRouter);
router.use(powerRouter);
router.use(deleteRouter);
router.use(metricsRouter);
router.use(consoleRouter);
router.use(ipManagementRouter);
router.use(configRouter);
router.use(hardwareRouter);
router.use(guestAgentRouter);
router.use(exposureRouter);
router.use(automationRouter);
router.use(alarmsRouter);
router.use(attentionRouter);
router.use(backupsRouter);
router.use(backupScheduleRouter);
router.use(snapshotsRouter);
router.use(scheduleRouter);
router.use(myVlansRouter);

export default router;
