import { handle } from '@astrojs/cloudflare/handler';
import type { NtuEnv } from './server/ntu/core';
import { runSync } from './server/ntu/service';

export default {
  fetch: handle,
  async scheduled(_event: unknown, env: NtuEnv) {
    try {
      // The saved enable flag, interval and D1 lease gate each run.
      await runSync(env);
    } catch {
      console.error('NTU 定时同步未完成，请在管理中心查看同步状态。');
    }
  },
};
