// Grace-window expiry hook (party-line task 10): a retained session
// that finally lapses leaves the line through the same `leave`.
import type { Session, SessionLifecycle } from '../types.js';
import { leave } from './membership.js';

export const partyLineLifecycle: SessionLifecycle = {
  onSessionEnd(session: Session): void {
    leave(session, 'grace expired');
  },
};
