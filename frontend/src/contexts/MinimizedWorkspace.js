import { createContext } from 'react';

export const workspacePath = '/ssh/:workspaceId?';
export const MinimizedWorkspace = createContext(null);
// (vm, { files }) opens a server in the workspace that is minimized, or in the last one.
export const OpenInWorkspace = createContext(null);
