export interface WorkspaceFile {
  id: string;
  path: string;
  size: number;
  modified: string;
  sha256: string;
  role?: string;
}

export interface WorkspaceProps {
  files: WorkspaceFile[];
  file?: WorkspaceFile;
  anchor?: string;
  openFile: (file: WorkspaceFile, anchor?: string) => void;
  readText: (file: WorkspaceFile, signal: AbortSignal) => Promise<string>;
}
