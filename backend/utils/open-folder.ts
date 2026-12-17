import { spawn } from 'node:child_process';

/** Open a directory in the operating system file manager. */
export function openFolderInFileManager(dir: string): void {
  const platform = process.platform;
  let command: string;
  let args: string[];
  if (platform === 'win32') {
    command = 'explorer.exe';
    args = [dir.replace(/\//g, '\\')];
  } else if (platform === 'darwin') {
    command = 'open';
    args = [dir];
  } else {
    command = 'xdg-open';
    args = [dir];
  }
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {
    // The caller already returned; opening a folder is a convenience action.
  });
  child.unref();
}
