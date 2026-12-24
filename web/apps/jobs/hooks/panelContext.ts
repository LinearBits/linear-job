import { createContext } from 'react';

/** What an open sheet or dialog offers to the form inside it. */
export interface PanelContextValue {
  /** Closes the way Escape does; `leave` runs in place of closing. */
  readonly close: (leave?: () => void) => Promise<void>;
  readonly busy: boolean;
  /** Counts one unsaved form inside the panel; returns how to stop counting it. */
  readonly holdUnsaved: () => () => void;
}

export const PanelContext = createContext<PanelContextValue | null>(null);
