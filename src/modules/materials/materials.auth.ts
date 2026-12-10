import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';

const digest = (value: string) => createHash('sha256').update(value).digest();
const validToken = (value?: string): value is string =>
  Boolean(value && /^[A-Za-z0-9_-]{43,256}$/.test(value));

export function materialsAuth(management?: string, search?: string) {
  if (!validToken(management) || !validToken(search) || management === search) {
    throw new Error('Set distinct high-entropy materials management and search tokens.');
  }
  const managementHash = digest(management);
  const searchHash = digest(search);
  return {
    require(header: string | undefined, scope: 'management' | 'search') {
      const subject = digest(/^Bearer ([A-Za-z0-9_-]{43,256})$/i.exec(header ?? '')?.[1] ?? '');
      const canManage = timingSafeEqual(managementHash, subject);
      const canSearch = timingSafeEqual(searchHash, subject);
      if (!canManage && !(scope === 'search' && canSearch)) {
        throw new AppError(
          401,
          'UNAUTHORIZED',
          'A bearer token with the required access is needed.',
        );
      }
    },
  };
}
