import type { APIRoute } from 'astro';
import { NtuError, safeError } from '../../../../server/ntu/core';
import { failure, readBody, reply } from '../../../../server/ntu/http';
import {
  bindings, overview, runSync, saveSchoolConnection, saveSettings, testIntegration,
} from '../../../../server/ntu/service';

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    return reply(await overview(bindings()));
  } catch (error) {
    return reply({ error: safeError(error) }, 503);
  }
};

export const POST: APIRoute = async ({ locals, request }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    const env = bindings();
    const body = await readBody(request, 30_000);
    switch (body.action) {
      case 'school-save': return reply(await saveSchoolConnection(env, body));
      case 'save': return reply(await saveSettings(env, body));
      case 'sync': return reply(await runSync(env, true));
      case 'read':
        if (typeof body.id !== 'string') throw new NtuError('缺少通知编号。');
        await env.DB.prepare('UPDATE ntu_items SET read_at=? WHERE id=?')
          .bind(new Date().toISOString(), body.id).run();
        return reply({ message: '已标记为已读。' });
      case 'retry-ai':
        await env.DB.prepare("UPDATE ntu_items SET ai_status='pending' WHERE ai_status='failed'").run();
        return reply({ message: '已安排重新生成，将在下一次同步时执行。' });
      case 'courses':
      case 'telegram-test':
      case 'telegram-chats':
      case 'glm-test':
        return reply(await testIntegration(env, body.action));
      default: throw new NtuError('未知操作。');
    }
  } catch (error) {
    return failure(error);
  }
};
