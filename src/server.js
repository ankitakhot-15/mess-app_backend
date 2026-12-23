const env = require('./config/env');
const app = require('./app');
const logger = require('./utils/logger');
const subscriptionService = require('./services/subscription.service');

const server = app.listen(env.port, () => logger.info(`Mess API running on port ${env.port} (${env.nodeEnv})`));
const pauseMaintenance = setInterval(() => {
  subscriptionService.processDuePauses().catch(subscriptionService.notifyPauseFailure);
}, 60 * 1000);
pauseMaintenance.unref();
subscriptionService.processDuePauses().catch(subscriptionService.notifyPauseFailure);

process.on('unhandledRejection', (e) => logger.error('Unhandled rejection', e));
process.on('SIGTERM', () => {
  clearInterval(pauseMaintenance);
  server.close(() => process.exit(0));
});
