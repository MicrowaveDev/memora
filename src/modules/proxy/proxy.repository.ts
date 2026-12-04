import type { PrismaClient } from '../../prisma-client.js';
import type { ProxyStore, SessionSummaryState } from './proxy.types.js';

/** Per-session summary state, stored on the chat_sessions row. */
export class ProxyRepository implements ProxyStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getState(sessionId: string): Promise<SessionSummaryState> {
    const row = await this.prisma.chatSession.findUnique({ where: { id: sessionId } });
    return { summary: row?.summary ?? '', summarizedCount: row?.summarizedCount ?? 0 };
  }

  async setState(sessionId: string, state: SessionSummaryState): Promise<void> {
    await this.prisma.chatSession.upsert({
      where: { id: sessionId },
      create: { id: sessionId, summary: state.summary, summarizedCount: state.summarizedCount },
      update: { summary: state.summary, summarizedCount: state.summarizedCount },
    });
  }
}
