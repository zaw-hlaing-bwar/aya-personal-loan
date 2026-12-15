export interface Actor {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  branchCode?: string;
}

export const SYSTEM_ACTOR: Actor = { userId: 'SYSTEM', username: 'system', fullName: 'System', roles: [] };

export const actorRef = (a: Actor) => ({ userId: a.userId, name: a.fullName });
