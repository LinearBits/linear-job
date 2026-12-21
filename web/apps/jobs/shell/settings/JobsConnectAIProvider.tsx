import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ConnectAIProviderDialog } from '@jobs/shell/resumes/ai/ConnectAIProviderDialog';

export interface OpenConnectAIOptions {
  /** Short sentence explaining why the LLM popup opened. */
  reason?: string;
  /** Runs automatically after the user connects or activates a provider. */
  onConnected?: (providerLabel: string) => void;
}

interface JobsConnectAIContextValue {
  openConnectAi: (opts?: OpenConnectAIOptions) => void;
}

const JobsConnectAIContext = createContext<JobsConnectAIContextValue | null>(null);

/**
 * Provides a single reusable "Connect your LLM" popup anywhere inside Linear Jobs.
 * Any surface (upload, paste, re-parse, tailor, translate, cover letters, answers,
 * mock interviews) can prompt inline and resume the user's pending action immediately
 * once connected, instead of bouncing them away to Settings.
 */
export function JobsConnectAIProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | undefined>(undefined);
  const onConnectedRef = useRef<((providerLabel: string) => void) | undefined>(undefined);

  const openConnectAi = useCallback((opts?: OpenConnectAIOptions) => {
    setReason(opts?.reason);
    onConnectedRef.current = opts?.onConnected;
    setOpen(true);
  }, []);

  const handleClose = useCallback(() => {
    setOpen(false);
    setReason(undefined);
    onConnectedRef.current = undefined;
  }, []);

  const handleConnected = useCallback((providerLabel: string) => {
    const callback = onConnectedRef.current;
    onConnectedRef.current = undefined;
    callback?.(providerLabel);
  }, []);

  const handleOpenSettings = useCallback(() => {
    setOpen(false);
    navigate(`${JOBS_PATHS.settings}#ai-keys`);
  }, [navigate]);

  const value = useMemo(() => ({ openConnectAi }), [openConnectAi]);

  return (
    <JobsConnectAIContext.Provider value={value}>
      {children}
      <ConnectAIProviderDialog
        open={open}
        reason={reason}
        onClose={handleClose}
        onOpenSettings={handleOpenSettings}
        onConnected={handleConnected}
      />
    </JobsConnectAIContext.Provider>
  );
}

/** Opens the app-wide Jobs LLM setup popup, or returns null when rendered outside JobsApp. */
export function useJobsConnectAIOptional(): JobsConnectAIContextValue | null {
  return useContext(JobsConnectAIContext);
}
