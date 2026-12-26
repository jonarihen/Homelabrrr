import { db } from '../db/client.ts';
import { users } from '../db/schema/index.ts';
import { getAllVMs } from '../proxmox.ts';
import { sanitizePveTag } from './vmTags.ts';

// The tag sync owns every tag that equals a portal username and removes it from
// VMs that user does not own. A new name that matches a tag someone set by hand
// (for backup or automation selection, say) would strip it across the fleet, so
// such a name is refused. Best effort: with Proxmox unreachable there are no
// tags to compare against.
export async function usernameCollidesWithVmTag(username: string): Promise<boolean> {
  const tag = sanitizePveTag(username);
  if (!tag) return false;
  const existingUsers = await db.select({ username: users.username }).from(users);
  // Another account already uses this spelling: its tag is that owner's tag.
  if (existingUsers.some((user) => sanitizePveTag(user.username) === tag)) return false;
  let vms: any[] = [];
  try { vms = await getAllVMs(); } catch { return false; }
  return vms.some((vm) => String(vm.tags || '').split(/[;,]/).map((t) => t.trim()).includes(tag));
}
